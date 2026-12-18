package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.messaging.PaymentEventOutcome;
import com.uit.cinema.booking.outbox.BookingOutboxEventWriter;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.booking.service.PaymentService;
import com.uit.cinema.booking.service.TicketGenerationService;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.SeatBookingRequest;
import com.uit.cinema.showtime.service.contract.SeatBookingResult;
import com.uit.cinema.showtime.service.contract.SeatReleaseRequest;
import com.uit.cinema.showtime.service.contract.SeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import com.uit.cinema.booking.client.HttpPaymentService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.LocalDateTime;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class PaymentServiceImpl implements PaymentService {

    private static final String SEAT_ALREADY_TAKEN_CODE = "SEAT_ALREADY_TAKEN";
    private static final String SHOWTIME_ENDED_CODE = "SHOWTIME_ENDED";
    private static final String SHOWTIME_CANCELLED_CODE = "SHOWTIME_CANCELLED";
    private static final Set<String> COMPENSATABLE_CONFIRM_ERROR_CODES = Set.of(
        SEAT_ALREADY_TAKEN_CODE,
        SHOWTIME_ENDED_CODE,
        SHOWTIME_CANCELLED_CODE
    );
    private static final String SEATS_UNAVAILABLE_REASON = "SEATS_UNAVAILABLE_AFTER_PAYMENT";
    private static final String SHOWTIME_ENDED_REASON = "SHOWTIME_ENDED_AFTER_PAYMENT";
    private static final String SHOWTIME_CANCELLED_REASON = "SHOWTIME_CANCELLED_AFTER_PAYMENT";

    private final OrderRepository orderRepository;
    private final TicketRepository ticketRepository;
    private final VoucherRepository voucherRepository;
    private final TicketGenerationService ticketGenerationService;
    private final SeatReservationService seatReservationService;
    private final BookingOutboxEventWriter bookingOutboxEventWriter;
    private final HttpPaymentService httpPaymentService;

    @Override
    @Transactional
    public Order processPayment(Long orderId, String paymentMethod, String transactionId) {
        Order order = orderRepository.findById(orderId)
            .orElseThrow(() -> new CustomException("Order not found", HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));

        if (transactionId != null && !transactionId.isBlank()) {
            Order existingTxn = orderRepository.findByPaymentTransactionId(transactionId).orElse(null);
            if (existingTxn != null && existingTxn.getId().equals(orderId) && existingTxn.getStatus() == Order.OrderStatus.PAID) {
                return existingTxn;
            }
            if (existingTxn != null && !existingTxn.getId().equals(orderId)) {
                throw new CustomException("Duplicate transaction id", HttpStatus.CONFLICT, "DUPLICATE_TRANSACTION");
            }
        }

        if (order.getStatus() != Order.OrderStatus.PENDING) {
            throw new CustomException("Order is not pending", HttpStatus.BAD_REQUEST, "INVALID_ORDER_STATUS");
        }

        List<Long> seatIds = parseSeatIds(order.getSeatIdsSnapshot());
        ShowtimeScheduleView showtime = seatReservationService.getSchedule(order.getShowtimeId());
        SeatBookingResult bookingResult = seatReservationService.confirmHeldSeats(
            new SeatBookingRequest(order.getUserId(), order.getShowtimeId(), seatIds)
        );
        Map<Long, SeatView> seatsById = bookingResult.seats().stream()
            .collect(Collectors.toMap(SeatView::seatId, Function.identity()));

        for (Long seatId : seatIds) {
            SeatView seat = seatsById.get(seatId);
            Ticket ticket = Ticket.builder()
                .order(order)
                .showtimeSeatId(seatId)
                .price(seat != null ? seat.price() : BigDecimal.ZERO)
                .status(Ticket.TicketStatus.VALID)
                .build();
            ticketGenerationService.generateTicket(ticket);
        }

        order.setPaymentMethod(paymentMethod);
        order.setPaymentTransactionId(transactionId);
        order.setStatus(Order.OrderStatus.PAID);
        log.info("Order {} paid via {}, txn {}", orderId, paymentMethod, transactionId);
        Order paidOrder = orderRepository.save(order);
        bookingOutboxEventWriter.orderPaid(paidOrder, showtime, seatIds.size());
        if (paidOrder.getUserId() != null && paidOrder.getUserId() > 0L) {
            bookingOutboxEventWriter.emitLoyaltyPointsEarned(
                paidOrder.getUserId(),
                paidOrder.getId(),
                paidOrder.getFinalAmount()
            );
        }
        return paidOrder;
    }

    @Override
    @Transactional
    public Order refund(Long orderId, String reason) {
        Order order = orderRepository.findById(orderId)
            .orElseThrow(() -> new CustomException("Order not found", HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));
        if (order.getStatus() != Order.OrderStatus.PAID) {
            throw new CustomException("Only paid order can be refunded", HttpStatus.BAD_REQUEST, "INVALID_ORDER_STATUS");
        }

        ShowtimeScheduleView showtime = seatReservationService.getSchedule(order.getShowtimeId());
        int refundPercent = calculateRefundPercent(showtime.startTime(), LocalDateTime.now());
        if (refundPercent == 0) {
            throw new CustomException("Refund window has closed", HttpStatus.BAD_REQUEST, "REFUND_WINDOW_CLOSED");
        }

        List<Ticket> tickets = ticketRepository.findByOrderIdOrderByCreatedAtDesc(order.getId());
        for (Ticket ticket : tickets) {
            if (ticket.getStatus() == Ticket.TicketStatus.CHECKED_IN) {
                throw new CustomException("Checked-in ticket cannot be refunded", HttpStatus.BAD_REQUEST, "TICKET_ALREADY_CHECKED_IN");
            }
        }

        BigDecimal refundAmount = order.getFinalAmount()
            .multiply(BigDecimal.valueOf(refundPercent))
            .divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP);

        // Synchronously execute payment refund first. Throws if gateway fails (reverting transaction, preserving seats).
        httpPaymentService.executeOrderRefund(orderId, refundAmount, reason);

        for (Ticket ticket : tickets) {
            ticket.setStatus(Ticket.TicketStatus.REFUNDED);
            ticketRepository.save(ticket);
        }
        List<Long> refundedSeatIds = tickets.stream().map(Ticket::getShowtimeSeatId).toList();
        if (!refundedSeatIds.isEmpty()) {
            seatReservationService.releaseBookedSeats(new SeatReleaseRequest(order.getShowtimeId(), refundedSeatIds));
        }

        order.setStatus(Order.OrderStatus.REFUNDED);
        log.info("Order {} refunded ({}%, amount {}). Reason: {}", orderId, refundPercent, refundAmount, reason);
        Order refundedOrder = orderRepository.save(order);
        bookingOutboxEventWriter.orderRefunded(refundedOrder, tickets.size());
        return refundedOrder;
    }

    @Override
    @Transactional
    public PaymentEventOutcome applyCompletedPayment(
        Long orderId,
        Long userId,
        String paymentMethod,
        String transactionId,
        BigDecimal amount
    ) {
        Order order = orderRepository.findById(orderId).orElse(null);
        if (order == null) {
            return PaymentEventOutcome.ORDER_MISSING;
        }
        assertUserMatches(order, userId);
        warnIfAmountDiffers(order, amount, "payment.completed");
        if (order.getStatus() == Order.OrderStatus.PAID) {
            return PaymentEventOutcome.ALREADY_APPLIED;
        }
        if (order.getStatus() != Order.OrderStatus.PENDING) {
            log.warn("Ignoring payment.completed for order {} in status {}", orderId, order.getStatus());
            return PaymentEventOutcome.IGNORED_STALE;
        }
        try {
            processPayment(orderId, paymentMethod, transactionId);
        } catch (CustomException ex) {
            if (!COMPENSATABLE_CONFIRM_ERROR_CODES.contains(ex.getErrorCode())) {
                throw ex;
            }
            compensateSeatsUnavailableAfterPayment(order, resolveCompensationReason(ex.getErrorCode()));
        }
        return PaymentEventOutcome.APPLIED;
    }

    /**
     * Saga compensation: the customer has been charged but the seats can no longer be confirmed
     * (taken by someone else after the hold expired, or the showtime ended/cancelled before completion).
     * Instead of dead-lettering the event or making a synchronous HTTP call inside the consumer transaction,
     * cancel the order and emit order.cancelled via the transactional outbox so payment-service
     * asynchronously refunds the charge through its Saga.
     */
    private void compensateSeatsUnavailableAfterPayment(Order order, String reason) {
        log.warn("Seats of order {} cannot be confirmed after payment ({}); cancelling order and emitting order.cancelled for async refund",
            order.getId(), reason);
        order.setStatus(Order.OrderStatus.CANCELLED);
        orderRepository.save(order);
        VoucherUsageSupport.restoreVoucherUsage(voucherRepository, order);
        bookingOutboxEventWriter.orderCancelled(order.getId(), order.getUserId(), reason);
    }

    private String resolveCompensationReason(String errorCode) {
        if (SHOWTIME_ENDED_CODE.equals(errorCode)) {
            return SHOWTIME_ENDED_REASON;
        }
        if (SHOWTIME_CANCELLED_CODE.equals(errorCode)) {
            return SHOWTIME_CANCELLED_REASON;
        }
        return SEATS_UNAVAILABLE_REASON;
    }

    @Override
    @Transactional
    public PaymentEventOutcome applyFailedPayment(Long orderId, Long userId, String reason) {
        Order order = orderRepository.findById(orderId).orElse(null);
        if (order == null) {
            return PaymentEventOutcome.ORDER_MISSING;
        }
        assertUserMatches(order, userId);
        if (order.getStatus() == Order.OrderStatus.CANCELLED) {
            return PaymentEventOutcome.ALREADY_APPLIED;
        }
        if (order.getStatus() != Order.OrderStatus.PENDING) {
            log.warn("Ignoring payment.failed for order {} in status {}", orderId, order.getStatus());
            return PaymentEventOutcome.IGNORED_STALE;
        }

        List<Long> seatIds = parseSeatIds(order.getSeatIdsSnapshot());
        seatReservationService.releaseHeldSeats(
            new SeatBookingRequest(order.getUserId(), order.getShowtimeId(), seatIds)
        );
        order.setStatus(Order.OrderStatus.CANCELLED);
        orderRepository.save(order);
        VoucherUsageSupport.restoreVoucherUsage(voucherRepository, order);
        bookingOutboxEventWriter.orderCancelled(order.getId(), order.getUserId(), reason);
        log.info("Order {} cancelled after payment.failed. Reason: {}", orderId, reason);
        return PaymentEventOutcome.APPLIED;
    }

    @Override
    @Transactional
    public PaymentEventOutcome applyRefundedPayment(
        Long orderId,
        Long userId,
        String reason,
        BigDecimal refundAmount
    ) {
        Order order = orderRepository.findById(orderId).orElse(null);
        if (order == null) {
            return PaymentEventOutcome.ORDER_MISSING;
        }
        assertUserMatches(order, userId);
        warnIfAmountDiffers(order, refundAmount, "payment.refunded");
        if (order.getStatus() == Order.OrderStatus.REFUNDED) {
            return PaymentEventOutcome.ALREADY_APPLIED;
        }
        if (order.getStatus() != Order.OrderStatus.PAID) {
            log.warn("Ignoring payment.refunded for order {} in status {}", orderId, order.getStatus());
            return PaymentEventOutcome.IGNORED_STALE;
        }

        List<Ticket> tickets = ticketRepository.findByOrderIdOrderByCreatedAtDesc(order.getId());
        for (Ticket ticket : tickets) {
            if (ticket.getStatus() == Ticket.TicketStatus.CHECKED_IN) {
                throw new CustomException(
                    "Checked-in ticket cannot be refunded",
                    HttpStatus.BAD_REQUEST,
                    "TICKET_ALREADY_CHECKED_IN"
                );
            }
        }
        for (Ticket ticket : tickets) {
            ticket.setStatus(Ticket.TicketStatus.REFUNDED);
            ticketRepository.save(ticket);
        }
        List<Long> refundedSeatIds = tickets.stream().map(Ticket::getShowtimeSeatId).toList();
        if (!refundedSeatIds.isEmpty()) {
            seatReservationService.releaseBookedSeats(new SeatReleaseRequest(order.getShowtimeId(), refundedSeatIds));
        }
        order.setStatus(Order.OrderStatus.REFUNDED);
        Order refundedOrder = orderRepository.save(order);
        bookingOutboxEventWriter.orderRefunded(refundedOrder, tickets.size());
        log.info("Order {} refunded from payment.refunded. Reason: {}", orderId, reason);
        return PaymentEventOutcome.APPLIED;
    }

    @Override
    @Transactional
    public PaymentEventOutcome applyExpiredPayment(Long orderId, Long userId, String reason) {
        Order order = orderRepository.findById(orderId).orElse(null);
        if (order == null) {
            return PaymentEventOutcome.ORDER_MISSING;
        }
        if (userId != null) {
            assertUserMatches(order, userId);
        }
        if (order.getStatus() == Order.OrderStatus.CANCELLED) {
            return PaymentEventOutcome.ALREADY_APPLIED;
        }
        if (order.getStatus() != Order.OrderStatus.PENDING) {
            log.warn("Ignoring order.expired for order {} in status {}", orderId, order.getStatus());
            return PaymentEventOutcome.IGNORED_STALE;
        }

        List<Long> seatIds = parseSeatIds(order.getSeatIdsSnapshot());
        seatReservationService.releaseHeldSeats(
            new SeatBookingRequest(order.getUserId(), order.getShowtimeId(), seatIds)
        );
        order.setStatus(Order.OrderStatus.CANCELLED);
        orderRepository.save(order);
        VoucherUsageSupport.restoreVoucherUsage(voucherRepository, order);
        bookingOutboxEventWriter.orderCancelled(order.getId(), order.getUserId(), reason);
        log.info("Order {} cancelled after order.expired. Reason: {}", orderId, reason);
        return PaymentEventOutcome.APPLIED;
    }

    private void assertUserMatches(Order order, Long userId) {
        // Case 1: Anonymous walk-in counter order (userId == 0L) -> bypass user match validation
        if (order.getSalesChannel() == Order.SalesChannel.COUNTER && Order.ANONYMOUS_USER_ID.equals(order.getUserId())) {
            return;
        }
        // Case 2: Online order or Member Loyalty counter order -> assert userId matches
        if (userId != null && !userId.equals(order.getUserId())) {
            throw new CustomException(
                "Payment userId does not match order owner",
                HttpStatus.CONFLICT,
                "PAYMENT_USER_MISMATCH"
            );
        }
    }

    private void warnIfAmountDiffers(Order order, BigDecimal eventAmount, String eventType) {
        if (eventAmount == null || order.getFinalAmount() == null) {
            return;
        }
        if (eventAmount.compareTo(order.getFinalAmount()) != 0) {
            log.warn(
                "{} amount {} does not match order {} finalAmount {}",
                eventType,
                eventAmount,
                order.getId(),
                order.getFinalAmount()
            );
        }
    }

    private List<Long> parseSeatIds(String snapshot) {
        if (snapshot == null || snapshot.isBlank()) {
            throw new CustomException("Order has no seat snapshot", HttpStatus.BAD_REQUEST, "ORDER_SEAT_SNAPSHOT_EMPTY");
        }
        return List.of(snapshot.split(",")).stream()
            .map(String::trim)
            .filter(s -> !s.isEmpty())
            .map(Long::valueOf)
            .toList();
    }

    private int calculateRefundPercent(LocalDateTime showtimeStart, LocalDateTime now) {
        long hoursToShowtime = Duration.between(now, showtimeStart).toHours();
        if (hoursToShowtime > 24) {
            return 100;
        }
        if (hoursToShowtime >= 4) {
            return 50;
        }
        return 0;
    }
}
