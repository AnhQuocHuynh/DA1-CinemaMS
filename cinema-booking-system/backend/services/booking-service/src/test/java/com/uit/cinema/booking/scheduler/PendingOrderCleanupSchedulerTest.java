package com.uit.cinema.booking.scheduler;

import com.uit.cinema.booking.client.HttpPaymentService;
import com.uit.cinema.booking.config.PendingOrderCleanupProperties;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.messaging.PaymentEventOutcome;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.service.PaymentService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class PendingOrderCleanupSchedulerTest {

    @Mock
    private OrderRepository orderRepository;
    @Mock
    private HttpPaymentService httpPaymentService;
    @Mock
    private PaymentService paymentService;

    private PendingOrderCleanupProperties properties;
    private PendingOrderCleanupScheduler scheduler;

    @BeforeEach
    void setUp() {
        properties = new PendingOrderCleanupProperties();
        scheduler = new PendingOrderCleanupScheduler(orderRepository, httpPaymentService, paymentService, properties);
    }

    @Test
    void cleanupOrphanedPendingOrders_cancelsUnpaidAndSkipsCompletedOrUnavailable() {
        Order unpaidPending = Order.builder().id(1L).status(Order.OrderStatus.PENDING).build();
        Order completedMissed = Order.builder().id(2L).status(Order.OrderStatus.PENDING).build();
        Order paymentDown = Order.builder().id(3L).status(Order.OrderStatus.PENDING).build();
        Order missingPayment = Order.builder().id(4L).status(Order.OrderStatus.PENDING).build();

        when(orderRepository.findByStatusAndCreatedAtBefore(eq(Order.OrderStatus.PENDING), any(LocalDateTime.class)))
            .thenReturn(List.of(unpaidPending, completedMissed, paymentDown, missingPayment));
        when(httpPaymentService.getPaymentStatusByOrderId(1L)).thenReturn(Optional.of("PENDING"));
        when(httpPaymentService.getPaymentStatusByOrderId(2L)).thenReturn(Optional.of("COMPLETED"));
        when(httpPaymentService.getPaymentStatusByOrderId(3L)).thenReturn(Optional.empty());
        when(httpPaymentService.getPaymentStatusByOrderId(4L)).thenReturn(Optional.of("NOT_FOUND"));
        when(paymentService.applyExpiredPayment(1L, null, "PENDING_ORDER_TIMEOUT")).thenReturn(PaymentEventOutcome.APPLIED);
        when(paymentService.applyExpiredPayment(4L, null, "PENDING_ORDER_TIMEOUT")).thenReturn(PaymentEventOutcome.APPLIED);

        int cancelled = scheduler.cleanupOrphanedPendingOrders();

        assertEquals(2, cancelled);
        verify(paymentService).applyExpiredPayment(1L, null, "PENDING_ORDER_TIMEOUT");
        verify(paymentService).applyExpiredPayment(4L, null, "PENDING_ORDER_TIMEOUT");
        verify(paymentService, never()).applyExpiredPayment(eq(2L), any(), any());
        verify(paymentService, never()).applyExpiredPayment(eq(3L), any(), any());
    }
}
