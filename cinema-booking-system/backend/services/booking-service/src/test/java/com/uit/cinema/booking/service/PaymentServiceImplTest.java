package com.uit.cinema.booking.service;

import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.entity.Voucher;
import com.uit.cinema.booking.messaging.PaymentEventOutcome;
import com.uit.cinema.booking.outbox.BookingOutboxEventWriter;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.booking.service.Impl.PaymentServiceImpl;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.SeatBookingRequest;
import com.uit.cinema.showtime.service.contract.SeatBookingResult;
import com.uit.cinema.showtime.service.contract.SeatReleaseRequest;
import com.uit.cinema.showtime.service.contract.SeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class PaymentServiceImplTest {

    @Mock
    private OrderRepository orderRepository;
    @Mock
    private TicketRepository ticketRepository;
    @Mock
    private VoucherRepository voucherRepository;
    @Mock
    private TicketGenerationService ticketGenerationService;
    @Mock
    private SeatReservationService seatReservationService;
    @Mock
    private BookingOutboxEventWriter bookingOutboxEventWriter;
    @Mock
    private com.uit.cinema.booking.client.HttpPaymentService httpPaymentService;

    @InjectMocks
    private PaymentServiceImpl paymentService;

    @Test
    void processPayment_happyPath_marksOrderPaidAndBooksSeat() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        ShowtimeScheduleView showtime = scheduleInHours(2);

        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.findByPaymentTransactionId("TXN-1")).thenReturn(Optional.empty());
        when(seatReservationService.confirmHeldSeats(any()))
            .thenReturn(new SeatBookingResult(100L, List.of(55L), 1, List.of(new SeatView(55L, new BigDecimal("100.00")))));
        when(seatReservationService.getSchedule(100L)).thenReturn(showtime);
        when(ticketGenerationService.generateTicket(any(Ticket.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Order result = paymentService.processPayment(1L, "VNPAY", "TXN-1");

        assertEquals(Order.OrderStatus.PAID, result.getStatus());
        assertEquals("VNPAY", result.getPaymentMethod());
        assertEquals("TXN-1", result.getPaymentTransactionId());
        verify(seatReservationService).confirmHeldSeats(any());
        verify(ticketGenerationService).generateTicket(any(Ticket.class));
        verify(bookingOutboxEventWriter).orderPaid(order, showtime, 1);
    }

    @Test
    void processPayment_whenOrderNotFound_throwsNotFound() {
        when(orderRepository.findById(1L)).thenReturn(Optional.empty());

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.processPayment(1L, "VNPAY", "TXN-1")
        );

        assertEquals(HttpStatus.NOT_FOUND, ex.getStatus());
        assertEquals("ORDER_NOT_FOUND", ex.getErrorCode());
    }

    @Test
    void processPayment_whenOrderNotPending_throwsBadRequest() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.findByPaymentTransactionId("TXN-1")).thenReturn(Optional.empty());

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.processPayment(1L, "VNPAY", "TXN-1")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("INVALID_ORDER_STATUS", ex.getErrorCode());
    }

    @Test
    void refund_happyPath_marksOrderRefunded() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        Ticket ticket = Ticket.builder()
            .id(9L)
            .order(order)
            .showtimeSeatId(55L)
            .status(Ticket.TicketStatus.VALID)
            .price(BigDecimal.TEN)
            .build();

        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(30));
        when(ticketRepository.findByOrderIdOrderByCreatedAtDesc(1L)).thenReturn(List.of(ticket));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Order result = paymentService.refund(1L, "user request");

        assertEquals(Order.OrderStatus.REFUNDED, result.getStatus());
        assertEquals(Ticket.TicketStatus.REFUNDED, ticket.getStatus());
        verify(httpPaymentService).executeOrderRefund(1L, new BigDecimal("100.00"), "user request");
        verify(seatReservationService).releaseBookedSeats(any(SeatReleaseRequest.class));
        verify(bookingOutboxEventWriter).orderRefunded(order, 1);
    }

    @Test
    void refund_whenOrderNotPaid_throwsBadRequest() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.refund(1L, "user request")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("INVALID_ORDER_STATUS", ex.getErrorCode());
    }

    @Test
    void refund_when4To24Hours_refunds50Percent() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        Ticket ticket = Ticket.builder()
            .id(9L)
            .order(order)
            .showtimeSeatId(55L)
            .status(Ticket.TicketStatus.VALID)
            .price(BigDecimal.TEN)
            .build();

        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(10));
        when(ticketRepository.findByOrderIdOrderByCreatedAtDesc(1L)).thenReturn(List.of(ticket));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Order result = paymentService.refund(1L, "user request");

        assertEquals(Order.OrderStatus.REFUNDED, result.getStatus());
        assertEquals(Ticket.TicketStatus.REFUNDED, ticket.getStatus());
        verify(httpPaymentService).executeOrderRefund(1L, new BigDecimal("50.00"), "user request");
    }

    @Test
    void refund_whenLessThan4Hours_throwsException() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);

        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(2));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.refund(1L, "user request")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("REFUND_WINDOW_CLOSED", ex.getErrorCode());
    }

    @Test
    void applyCompletedPayment_whenPending_marksPaid() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        ShowtimeScheduleView showtime = scheduleInHours(2);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.findByPaymentTransactionId("txn_1")).thenReturn(Optional.empty());
        when(seatReservationService.confirmHeldSeats(any()))
            .thenReturn(new SeatBookingResult(100L, List.of(55L), 1, List.of(new SeatView(55L, new BigDecimal("100.00")))));
        when(seatReservationService.getSchedule(100L)).thenReturn(showtime);
        when(ticketGenerationService.generateTicket(any(Ticket.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(
            1L, 10L, "STRIPE", "txn_1", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.PAID, order.getStatus());
        verify(bookingOutboxEventWriter).orderPaid(order, showtime, 1);
    }

    @Test
    void applyCompletedPayment_whenAlreadyPaid_isIdempotent() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(1L, 10L, "STRIPE", "txn_1", null);

        assertEquals(PaymentEventOutcome.ALREADY_APPLIED, outcome);
        verify(seatReservationService, org.mockito.Mockito.never()).confirmHeldSeats(any());
    }

    @Test
    void applyFailedPayment_whenPending_cancelsAndReleasesHold() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyFailedPayment(1L, 10L, "card declined");

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        verify(seatReservationService).releaseHeldSeats(any(SeatBookingRequest.class));
    }

    @Test
    void applyFailedPayment_whenAlreadyPaid_isIgnored() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        PaymentEventOutcome outcome = paymentService.applyFailedPayment(1L, 10L, "too late");

        assertEquals(PaymentEventOutcome.IGNORED_STALE, outcome);
        verify(seatReservationService, org.mockito.Mockito.never()).releaseHeldSeats(any());
    }

    @Test
    void applyRefundedPayment_skipsRefundWindow() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        Ticket ticket = Ticket.builder()
            .id(9L)
            .order(order)
            .showtimeSeatId(55L)
            .status(Ticket.TicketStatus.VALID)
            .price(BigDecimal.TEN)
            .build();
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(ticketRepository.findByOrderIdOrderByCreatedAtDesc(1L)).thenReturn(List.of(ticket));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyRefundedPayment(
            1L, 10L, "gateway refund", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.REFUNDED, order.getStatus());
        assertEquals(Ticket.TicketStatus.REFUNDED, ticket.getStatus());
        verify(bookingOutboxEventWriter).orderRefunded(order, 1);
        verify(seatReservationService, org.mockito.Mockito.never()).getSchedule(org.mockito.ArgumentMatchers.anyLong());
    }

    @Test
    void applyRefundedPayment_whenCheckedIn_throws() {
        Order order = buildOrder(1L, Order.OrderStatus.PAID);
        Ticket ticket = Ticket.builder()
            .id(9L)
            .order(order)
            .showtimeSeatId(55L)
            .status(Ticket.TicketStatus.CHECKED_IN)
            .price(BigDecimal.TEN)
            .build();
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(ticketRepository.findByOrderIdOrderByCreatedAtDesc(1L)).thenReturn(List.of(ticket));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.applyRefundedPayment(1L, 10L, "gateway refund", null)
        );

        assertEquals("TICKET_ALREADY_CHECKED_IN", ex.getErrorCode());
    }

    @Test
    void applyCompletedPayment_whenUserMismatch_throws() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.applyCompletedPayment(1L, 99L, "STRIPE", "txn_1", null)
        );

        assertEquals("PAYMENT_USER_MISMATCH", ex.getErrorCode());
    }

    @Test
    void applyCompletedPayment_whenOrderMissing_returnsMissing() {
        when(orderRepository.findById(1L)).thenReturn(Optional.empty());

        assertEquals(
            PaymentEventOutcome.ORDER_MISSING,
            paymentService.applyCompletedPayment(1L, 10L, "STRIPE", "txn_1", null)
        );
    }

    @Test
    void applyCompletedPayment_counterOrderAnonymous_bypassesUserMismatch() {
        Order counterOrder = Order.builder()
            .id(2L)
            .userId(Order.ANONYMOUS_USER_ID)
            .showtimeId(100L)
            .seatIdsSnapshot("55")
            .totalAmount(new BigDecimal("100.00"))
            .discountAmount(BigDecimal.ZERO)
            .finalAmount(new BigDecimal("100.00"))
            .status(Order.OrderStatus.PENDING)
            .salesChannel(Order.SalesChannel.COUNTER)
            .build();

        ShowtimeScheduleView showtime = scheduleInHours(2);

        when(orderRepository.findById(2L)).thenReturn(Optional.of(counterOrder));
        when(orderRepository.findByPaymentTransactionId("CASH-TXN-1")).thenReturn(Optional.empty());
        when(seatReservationService.confirmHeldSeats(any()))
            .thenReturn(new SeatBookingResult(100L, List.of(55L), 1, List.of(new SeatView(55L, new BigDecimal("100.00")))));
        when(seatReservationService.getSchedule(100L)).thenReturn(showtime);
        when(ticketGenerationService.generateTicket(any(Ticket.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(2L, 999L, "CASH", "CASH-TXN-1", new BigDecimal("100.00"));

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.PAID, counterOrder.getStatus());
    }

    @Test
    void applyCompletedPayment_whenSeatsTakenAfterPayment_cancelsOrderAndEmitsOrderCancelledForAsyncRefund() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(2));
        when(seatReservationService.confirmHeldSeats(any()))
            .thenThrow(new CustomException("Seat 55 is no longer available", HttpStatus.CONFLICT, "SEAT_ALREADY_TAKEN"));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(
            1L, 10L, "STRIPE", "txn_1", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        verify(bookingOutboxEventWriter).orderCancelled(1L, 10L, "SEATS_UNAVAILABLE_AFTER_PAYMENT");
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
        verify(ticketGenerationService, never()).generateTicket(any(Ticket.class));
        verify(bookingOutboxEventWriter, never()).orderPaid(any(), any(), org.mockito.ArgumentMatchers.anyInt());
    }

    @Test
    void applyCompletedPayment_whenAlreadyCancelledAfterCompensation_ignoresStaleAndDoesNotEmitDuplicateOrderCancelled() {
        Order order = buildOrder(1L, Order.OrderStatus.CANCELLED);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(
            1L, 10L, "STRIPE", "txn_1", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.IGNORED_STALE, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        verify(seatReservationService, never()).confirmHeldSeats(any());
        verify(bookingOutboxEventWriter, never()).orderCancelled(any(), any(), any());
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
    }

    @Test
    void applyRefundedPayment_whenOrderAlreadyCancelledAfterSeatCompensation_ignoresStaleWithoutReleasingSeatsOrCallingGateway() {
        Order order = buildOrder(1L, Order.OrderStatus.CANCELLED);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));

        PaymentEventOutcome outcome = paymentService.applyRefundedPayment(
            1L, 10L, "SEATS_UNAVAILABLE_AFTER_PAYMENT", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.IGNORED_STALE, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        verify(ticketRepository, never()).findByOrderIdOrderByCreatedAtDesc(any());
        verify(seatReservationService, never()).releaseBookedSeats(any());
        verify(bookingOutboxEventWriter, never()).orderRefunded(any(), org.mockito.ArgumentMatchers.anyInt());
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
    }

    @Test
    void applyCompletedPayment_counterOrderAnonymousWhenSeatsTaken_cancelsAndEmitsOrderCancelledWithAnonymousUserId() {
        Order counterOrder = Order.builder()
            .id(2L)
            .userId(Order.ANONYMOUS_USER_ID)
            .showtimeId(100L)
            .seatIdsSnapshot("55")
            .totalAmount(new BigDecimal("100.00"))
            .discountAmount(BigDecimal.ZERO)
            .finalAmount(new BigDecimal("100.00"))
            .status(Order.OrderStatus.PENDING)
            .salesChannel(Order.SalesChannel.COUNTER)
            .build();

        when(orderRepository.findById(2L)).thenReturn(Optional.of(counterOrder));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(2));
        when(seatReservationService.confirmHeldSeats(any()))
            .thenThrow(new CustomException("Seat 55 taken", HttpStatus.CONFLICT, "SEAT_ALREADY_TAKEN"));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(
            2L, 999L, "CASH", "CASH-TXN-2", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, counterOrder.getStatus());
        verify(bookingOutboxEventWriter).orderCancelled(2L, Order.ANONYMOUS_USER_ID, "SEATS_UNAVAILABLE_AFTER_PAYMENT");
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
    }

    @Test
    void applyCompletedPayment_whenSeatsTakenAndOutboxWriterThrows_propagatesException() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(2));
        when(seatReservationService.confirmHeldSeats(any()))
            .thenThrow(new CustomException("Seat 55 taken", HttpStatus.CONFLICT, "SEAT_ALREADY_TAKEN"));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));
        doThrow(new IllegalStateException("Outbox write failed"))
            .when(bookingOutboxEventWriter).orderCancelled(1L, 10L, "SEATS_UNAVAILABLE_AFTER_PAYMENT");

        assertThrows(
            IllegalStateException.class,
            () -> paymentService.applyCompletedPayment(1L, 10L, "STRIPE", "txn_1", new BigDecimal("100.00"))
        );

        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
    }

    @Test
    void applyCompletedPayment_whenOtherSeatErrorOccurs_rethrowsWithoutCancelling() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(2));
        when(seatReservationService.confirmHeldSeats(any()))
            .thenThrow(new CustomException("Seat not found", HttpStatus.NOT_FOUND, "SEAT_NOT_FOUND"));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> paymentService.applyCompletedPayment(1L, 10L, "STRIPE", "txn_1", new BigDecimal("100.00"))
        );

        assertEquals("SEAT_NOT_FOUND", ex.getErrorCode());
        assertEquals(Order.OrderStatus.PENDING, order.getStatus());
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
        verify(bookingOutboxEventWriter, never()).orderCancelled(any(), any(), any());
    }

    @Test
    void applyCompletedPayment_whenShowtimeEnded_compensatesWithOrderCancelled() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        order.setVoucherId(77L);
        Voucher voucher = Voucher.builder().id(77L).usedCount(3).build();
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(seatReservationService.getSchedule(100L)).thenReturn(scheduleInHours(-5));
        when(seatReservationService.confirmHeldSeats(any()))
            .thenThrow(new CustomException("Showtime has already ended", HttpStatus.CONFLICT, "SHOWTIME_ENDED"));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(voucherRepository.findById(77L)).thenReturn(Optional.of(voucher));

        PaymentEventOutcome outcome = paymentService.applyCompletedPayment(
            1L, 10L, "STRIPE", "txn_late", new BigDecimal("100.00")
        );

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        assertEquals(2, voucher.getUsedCount());
        verify(bookingOutboxEventWriter).orderCancelled(1L, 10L, "SHOWTIME_ENDED_AFTER_PAYMENT");
        verify(httpPaymentService, never()).executeOrderRefund(any(), any(), any());
    }

    @Test
    void applyExpiredPayment_restoresVoucherUsageAndCancelsOrder() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        order.setVoucherId(88L);
        Voucher voucher = Voucher.builder().id(88L).usedCount(2).build();
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(voucherRepository.findById(88L)).thenReturn(Optional.of(voucher));

        PaymentEventOutcome outcome = paymentService.applyExpiredPayment(1L, 10L, "PENDING_TIMEOUT");

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(Order.OrderStatus.CANCELLED, order.getStatus());
        assertEquals(1, voucher.getUsedCount());
        verify(seatReservationService).releaseHeldSeats(any(SeatBookingRequest.class));
        verify(bookingOutboxEventWriter).orderCancelled(1L, 10L, "PENDING_TIMEOUT");
    }

    @Test
    void applyFailedPayment_restoresVoucherUsage() {
        Order order = buildOrder(1L, Order.OrderStatus.PENDING);
        order.setVoucherId(89L);
        Voucher voucher = Voucher.builder().id(89L).usedCount(1).build();
        when(orderRepository.findById(1L)).thenReturn(Optional.of(order));
        when(orderRepository.save(any(Order.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(voucherRepository.findById(89L)).thenReturn(Optional.of(voucher));

        PaymentEventOutcome outcome = paymentService.applyFailedPayment(1L, 10L, "card declined");

        assertEquals(PaymentEventOutcome.APPLIED, outcome);
        assertEquals(0, voucher.getUsedCount());
    }

    private ShowtimeScheduleView scheduleInHours(long hours) {
        return new ShowtimeScheduleView(
            100L,
            1L,
            null,
            2L,
            LocalDateTime.now().plusHours(hours),
            LocalDateTime.now().plusHours(hours + 2),
            "SCHEDULED"
        );
    }

    private Order buildOrder(Long id, Order.OrderStatus status) {
        return Order.builder()
            .id(id)
            .userId(10L)
            .showtimeId(100L)
            .seatIdsSnapshot("55")
            .totalAmount(new BigDecimal("100.00"))
            .discountAmount(BigDecimal.ZERO)
            .finalAmount(new BigDecimal("100.00"))
            .status(status)
            .build();
    }
}
