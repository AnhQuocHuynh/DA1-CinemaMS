package com.uit.cinema.booking.scheduler;

import com.uit.cinema.booking.client.HttpPaymentService;
import com.uit.cinema.booking.config.PendingOrderCleanupProperties;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.service.PaymentService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * Safety-net job that cleans up orphaned PENDING orders older than the configured cutoff
 * (e.g. if an AMQP order.expired/payment.failed event was lost), always checking payment-service first.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "booking.order.pending-cleanup-enabled", havingValue = "true", matchIfMissing = true)
public class PendingOrderCleanupScheduler {

    private static final String CLEANUP_REASON = "PENDING_ORDER_TIMEOUT";
    private static final Set<String> CANCELLABLE_PAYMENT_STATUSES = Set.of(
        "CREATED",
        "PENDING",
        "FAILED",
        "EXPIRED",
        "NOT_FOUND"
    );

    private final OrderRepository orderRepository;
    private final HttpPaymentService httpPaymentService;
    private final PaymentService paymentService;
    private final PendingOrderCleanupProperties properties;

    @Scheduled(
        initialDelayString = "${booking.order.pending-cleanup-initial-delay-ms:60000}",
        fixedDelayString = "${booking.order.pending-cleanup-interval-ms:300000}"
    )
    public int cleanupOrphanedPendingOrders() {
        long timeoutMinutes = Math.max(1L, properties.getPendingCleanupMinutes());
        LocalDateTime cutoff = LocalDateTime.now().minusMinutes(timeoutMinutes);
        List<Order> candidates = orderRepository.findByStatusAndCreatedAtBefore(Order.OrderStatus.PENDING, cutoff);
        if (candidates == null || candidates.isEmpty()) {
            return 0;
        }

        int cancelledCount = 0;
        for (Order order : candidates) {
            if (order == null || order.getId() == null) {
                continue;
            }
            Optional<String> paymentStatusOpt = httpPaymentService.getPaymentStatusByOrderId(order.getId());
            if (paymentStatusOpt.isEmpty()) {
                log.warn("Skipping orphaned PENDING order {} because payment-service status is unavailable", order.getId());
                continue;
            }
            String paymentStatus = paymentStatusOpt.get().trim().toUpperCase();
            if ("COMPLETED".equals(paymentStatus)) {
                log.error(
                    "ALERT: Order {} is still PENDING in booking-service (> {}m old) while payment-service reports COMPLETED — missed payment.completed event requires reconciliation",
                    order.getId(),
                    timeoutMinutes
                );
                continue;
            }
            if (CANCELLABLE_PAYMENT_STATUSES.contains(paymentStatus)) {
                try {
                    paymentService.applyExpiredPayment(order.getId(), null, CLEANUP_REASON);
                    cancelledCount++;
                } catch (Exception ex) {
                    log.warn("Failed to expire orphaned PENDING order {}: {}", order.getId(), ex.getMessage());
                }
            }
        }

        if (cancelledCount > 0) {
            log.info("Cleaned up {} orphaned PENDING order(s) older than {} minutes", cancelledCount, timeoutMinutes);
        }
        return cancelledCount;
    }
}
