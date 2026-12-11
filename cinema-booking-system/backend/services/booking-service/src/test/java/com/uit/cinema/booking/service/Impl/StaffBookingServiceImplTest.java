package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.dto.request.StaffCounterBookingRequest;
import com.uit.cinema.booking.dto.response.OrderResponse;
import com.uit.cinema.booking.dto.response.StaffDashboardSummaryResponse;
import com.uit.cinema.booking.dto.response.StaffValidationStatsResponse;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.mapper.OrderResponseMapper;
import com.uit.cinema.booking.outbox.BookingOutboxEventWriter;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.booking.security.AuthenticatedUserIdResolver;
import com.uit.cinema.booking.service.TicketGenerationService;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.facility.service.FacilityReadService;
import com.uit.cinema.facility.service.contract.FacilityRoomView;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.SeatBookingRequest;
import com.uit.cinema.showtime.service.contract.SeatBookingResult;
import com.uit.cinema.showtime.service.contract.SeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class StaffBookingServiceImplTest {

    @Mock
    private OrderRepository orderRepository;
    @Mock
    private TicketRepository ticketRepository;
    @Mock
    private VoucherRepository voucherRepository;
    @Mock
    private SeatReservationService seatReservationService;
    @Mock
    private TicketGenerationService ticketGenerationService;
    @Mock
    private BookingOutboxEventWriter bookingOutboxEventWriter;
    @Mock
    private OrderResponseMapper orderResponseMapper;
    @Mock
    private FacilityReadService facilityReadService;
    @Mock
    private AuthenticatedUserIdResolver authenticatedUserIdResolver;

    private StaffBookingServiceImpl staffBookingService;

    @BeforeEach
    void setUp() {
        staffBookingService = new StaffBookingServiceImpl(
                orderRepository,
                ticketRepository,
                voucherRepository,
                seatReservationService,
                ticketGenerationService,
                bookingOutboxEventWriter,
                orderResponseMapper,
                facilityReadService,
                authenticatedUserIdResolver
        );
    }

    @Test
    void createCounterBooking_Success() {
        StaffCounterBookingRequest request = StaffCounterBookingRequest.builder()
                .showtimeId(10L)
                .seatIds(List.of(101L, 102L))
                .customerName("Nguyen Van A")
                .customerPhone("0901234567")
                .paymentMethod("CASH")
                .build();

        ShowtimeScheduleView schedule = new ShowtimeScheduleView(
                10L, 1L, null, 1L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE"
        );
        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.empty());
        when(seatReservationService.getSchedule(10L)).thenReturn(schedule);

        List<SeatView> seats = List.of(
                new SeatView(101L, BigDecimal.valueOf(80000)),
                new SeatView(102L, BigDecimal.valueOf(80000))
        );
        when(seatReservationService.confirmHeldSeats(any(SeatBookingRequest.class)))
                .thenReturn(new SeatBookingResult(10L, List.of(101L, 102L), 2, seats));

        Order savedOrder = Order.builder()
                .id(1L)
                .userId(Order.ANONYMOUS_USER_ID)
                .showtimeId(10L)
                .customerName("Nguyen Van A")
                .customerPhone("0901234567")
                .salesChannel(Order.SalesChannel.COUNTER)
                .createdByStaffId(99L)
                .totalAmount(BigDecimal.valueOf(160000))
                .discountAmount(BigDecimal.ZERO)
                .finalAmount(BigDecimal.valueOf(160000))
                .status(Order.OrderStatus.PAID)
                .build();
        when(orderRepository.save(any(Order.class))).thenReturn(savedOrder);

        OrderResponse expectedResponse = OrderResponse.builder()
                .id(1L)
                .customerName("Nguyen Van A")
                .finalAmount(BigDecimal.valueOf(160000))
                .build();
        when(orderResponseMapper.toResponse(savedOrder)).thenReturn(expectedResponse);

        OrderResponse result = staffBookingService.createCounterBooking(request, 99L);

        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo(1L);
        assertThat(result.getCustomerName()).isEqualTo("Nguyen Van A");

        verify(seatReservationService).confirmHeldSeats(argThat(r ->
                r.userId().equals(99L) && r.showtimeId().equals(10L) && r.seatIds().equals(List.of(101L, 102L))
        ));
        verify(ticketGenerationService, times(2)).generateTicket(any(Ticket.class));
        verify(bookingOutboxEventWriter).orderPaid(eq(savedOrder), eq(schedule), eq(2));
    }

    @Test
    void getStaffDashboardSummary_Success() {
        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.empty());
        when(orderRepository.countByCreatedAtBetween(any(), any())).thenReturn(5L, 2L);
        when(ticketRepository.countByCreatedAtBetween(any(), any())).thenReturn(10L, 13L);

        Order order = Order.builder().id(1L).createdAt(LocalDateTime.now()).build();
        when(orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(any(), any())).thenReturn(List.of(order));

        StaffDashboardSummaryResponse summary = staffBookingService.getStaffDashboardSummary();

        assertThat(summary.getTodayBookings()).isEqualTo(5L);
        assertThat(summary.getTotalTicketsSold()).isEqualTo(10L);
        assertThat(summary.getBookingsDelta()).isEqualTo(3L);
        assertThat(summary.getTicketsDelta()).isEqualTo(-3L);
        assertThat(summary.getPeakHour()).isNotEqualTo("N/A");
    }

    @Test
    void createCounterBooking_WhenSaveFails_CompensatesBookedSeats() {
        StaffCounterBookingRequest request = StaffCounterBookingRequest.builder()
                .showtimeId(10L)
                .seatIds(List.of(101L))
                .customerName("Nguyen Van A")
                .paymentMethod("CASH")
                .build();

        ShowtimeScheduleView schedule = new ShowtimeScheduleView(
                10L, 1L, null, 1L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE"
        );
        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.empty());
        when(seatReservationService.getSchedule(10L)).thenReturn(schedule);
        when(seatReservationService.confirmHeldSeats(any(SeatBookingRequest.class)))
                .thenReturn(new SeatBookingResult(10L, List.of(101L), 1, List.of(new SeatView(101L, BigDecimal.valueOf(80000)))));
        when(orderRepository.save(any(Order.class))).thenThrow(new RuntimeException("Database error"));

        assertThrows(RuntimeException.class, () -> staffBookingService.createCounterBooking(request, 99L));

        verify(seatReservationService).releaseBookedSeats(argThat(r ->
                r.showtimeId().equals(10L) && r.seatIds().contains(101L)
        ));
    }

    @Test
    void createCounterBooking_StaffDifferentCinema_ThrowsForbidden() {
        StaffCounterBookingRequest request = StaffCounterBookingRequest.builder()
                .showtimeId(10L)
                .seatIds(List.of(101L))
                .paymentMethod("CASH")
                .build();

        ShowtimeScheduleView schedule = new ShowtimeScheduleView(
                10L, 1L, null, 5L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE"
        );
        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.of(2L));
        when(seatReservationService.getSchedule(10L)).thenReturn(schedule);
        when(facilityReadService.findRoom(5L))
                .thenReturn(Optional.of(new FacilityRoomView(5L, "Room 5", 9L, "Cinema 9")));

        CustomException ex = assertThrows(CustomException.class, () -> staffBookingService.createCounterBooking(request, 99L));

        assertThat(ex.getStatus().value()).isEqualTo(403);
        assertThat(ex.getErrorCode()).isEqualTo("STAFF_CINEMA_MISMATCH");
        verify(seatReservationService, never()).confirmHeldSeats(any());
    }

    @Test
    void getStaffDashboardSummary_CinemaScoped_FiltersByStaffCinema() {
        Order myOrder = Order.builder().id(1L).showtimeId(10L).createdAt(LocalDateTime.now()).build();
        Order otherOrder = Order.builder().id(2L).showtimeId(20L).createdAt(LocalDateTime.now()).build();
        Order yesterdayMyOrder = Order.builder().id(3L).showtimeId(10L).createdAt(LocalDateTime.now().minusDays(1)).build();

        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.of(2L));
        when(orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(any(), any()))
                .thenReturn(List.of(myOrder, otherOrder), List.of(yesterdayMyOrder));
        when(seatReservationService.findSchedule(10L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(10L, 1L, null, 100L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(seatReservationService.findSchedule(20L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(20L, 1L, null, 200L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(facilityReadService.findRoom(100L))
                .thenReturn(Optional.of(new FacilityRoomView(100L, "Room A", 2L, "Cinema 2")));
        when(facilityReadService.findRoom(200L))
                .thenReturn(Optional.of(new FacilityRoomView(200L, "Room B", 9L, "Cinema 9")));
        when(ticketRepository.countByOrderIdIn(List.of(1L))).thenReturn(3L);
        when(ticketRepository.countByOrderIdIn(List.of(3L))).thenReturn(1L);

        StaffDashboardSummaryResponse summary = staffBookingService.getStaffDashboardSummary();

        assertThat(summary.getTodayBookings()).isEqualTo(1L);
        assertThat(summary.getTotalTicketsSold()).isEqualTo(3L);
        assertThat(summary.getBookingsDelta()).isEqualTo(0L);
        assertThat(summary.getTicketsDelta()).isEqualTo(2L);
    }

    @Test
    void getValidationStats_ComputesYesterdayDeltaAndScopesByCinema() {
        Order myOrder = Order.builder().id(1L).showtimeId(10L).createdAt(LocalDateTime.now()).build();
        Order otherOrder = Order.builder().id(2L).showtimeId(20L).createdAt(LocalDateTime.now()).build();
        Order yesterdayMyOrder = Order.builder().id(3L).showtimeId(10L).createdAt(LocalDateTime.now().minusDays(1)).build();

        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.of(2L));
        when(orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(any(), any()))
                .thenReturn(List.of(myOrder, otherOrder), List.of(yesterdayMyOrder));
        when(seatReservationService.findSchedule(10L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(10L, 1L, null, 100L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(seatReservationService.findSchedule(20L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(20L, 1L, null, 200L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(facilityReadService.findRoom(100L))
                .thenReturn(Optional.of(new FacilityRoomView(100L, "Room A", 2L, "Cinema 2")));
        when(facilityReadService.findRoom(200L))
                .thenReturn(Optional.of(new FacilityRoomView(200L, "Room B", 9L, "Cinema 9")));
        when(ticketRepository.countByOrderIdInAndStatus(List.of(1L), Ticket.TicketStatus.CHECKED_IN)).thenReturn(6L);
        when(ticketRepository.countByOrderIdInAndStatus(List.of(3L), Ticket.TicketStatus.CHECKED_IN)).thenReturn(4L);
        when(ticketRepository.countByOrderIdInAndStatus(List.of(1L), Ticket.TicketStatus.VALID)).thenReturn(2L);
        when(ticketRepository.countByOrderIdInAndStatus(List.of(1L), Ticket.TicketStatus.EXPIRED)).thenReturn(1L);

        StaffValidationStatsResponse stats = staffBookingService.getValidationStats();

        assertThat(stats.getTotalValidated()).isEqualTo(6L);
        assertThat(stats.getPendingCheckIns()).isEqualTo(2L);
        assertThat(stats.getExpiredTickets()).isEqualTo(1L);
        assertThat(stats.getTotalBookings()).isEqualTo(1L);
        assertThat(stats.getValidatedDelta()).isEqualTo(2L);
        assertThat(stats.getValidatedDeltaPercent()).isEqualTo(50);
    }

    @Test
    void getValidationBookings_ReturnsBookingsWithBkPrefix() {
        Order order = Order.builder()
                .id(42L)
                .showtimeId(10L)
                .customerName("Jane Doe")
                .status(Order.OrderStatus.PAID)
                .tickets(List.of(
                        Ticket.builder().ticketCode("TK-TEST1").status(Ticket.TicketStatus.VALID).build()
                ))
                .build();
        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.empty());
        when(orderRepository.findByStatusOrderByCreatedAtDesc(Order.OrderStatus.PAID))
                .thenReturn(List.of(order));
        when(orderResponseMapper.toResponse(order))
                .thenReturn(OrderResponse.builder().id(42L).displayTitle("Movie 1").build());

        var result = staffBookingService.getValidationBookings(10);

        assertThat(result).hasSize(1);
        assertThat(result.get(0).getId()).isEqualTo("#BK-42");
        assertThat(result.get(0).getCustomerName()).isEqualTo("Jane Doe");
        assertThat(result.get(0).getStatus()).isEqualTo("pending");
    }

    @Test
    void getTodayBookings_And_ValidationBookings_FilterByStaffCinemaBeforeLimit() {
        Order otherOrder = Order.builder().id(10L).showtimeId(20L).status(Order.OrderStatus.PAID).createdAt(LocalDateTime.now()).build();
        Order myOrder = Order.builder().id(11L).showtimeId(10L).status(Order.OrderStatus.PAID).createdAt(LocalDateTime.now()).build();

        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.of(2L));
        when(seatReservationService.findSchedule(10L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(10L, 1L, null, 100L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(seatReservationService.findSchedule(20L))
                .thenReturn(Optional.of(new ShowtimeScheduleView(20L, 1L, null, 200L, LocalDateTime.now(), LocalDateTime.now().plusHours(2), "ACTIVE")));
        when(facilityReadService.findRoom(100L))
                .thenReturn(Optional.of(new FacilityRoomView(100L, "Room A", 2L, "Cinema 2")));
        when(facilityReadService.findRoom(200L))
                .thenReturn(Optional.of(new FacilityRoomView(200L, "Room B", 9L, "Cinema 9")));
        when(orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(any(), any()))
                .thenReturn(List.of(otherOrder, myOrder));
        when(orderRepository.findByStatusOrderByCreatedAtDesc(Order.OrderStatus.PAID))
                .thenReturn(List.of(otherOrder, myOrder));
        when(orderResponseMapper.toResponse(myOrder))
                .thenReturn(OrderResponse.builder().id(11L).displayTitle("Scoped Movie").seatIds(List.of(1L)).build());

        var todayList = staffBookingService.getTodayBookings(1);
        var validationList = staffBookingService.getValidationBookings(1);

        assertThat(todayList).singleElement().extracting("id").isEqualTo("#BK-11");
        assertThat(validationList).singleElement().extracting("id").isEqualTo("#BK-11");
    }

    @Test
    void getValidationBookings_MapsPendingValidatedExpiredAndCancelledStatuses() {
        Order futurePending = Order.builder()
                .id(1L).showtimeId(10L).status(Order.OrderStatus.PAID)
                .tickets(List.of(Ticket.builder().ticketCode("TK-1").status(Ticket.TicketStatus.VALID).build()))
                .build();
        Order pastValid = Order.builder()
                .id(2L).showtimeId(20L).status(Order.OrderStatus.PAID)
                .tickets(List.of(Ticket.builder().ticketCode("TK-2").status(Ticket.TicketStatus.VALID).build()))
                .build();
        Order persistedExpired = Order.builder()
                .id(3L).showtimeId(20L).status(Order.OrderStatus.PAID)
                .tickets(List.of(Ticket.builder().ticketCode("TK-3").status(Ticket.TicketStatus.EXPIRED).build()))
                .build();
        Order checkedIn = Order.builder()
                .id(4L).showtimeId(10L).status(Order.OrderStatus.PAID)
                .tickets(List.of(Ticket.builder().ticketCode("TK-4").status(Ticket.TicketStatus.CHECKED_IN).build()))
                .build();
        Order refunded = Order.builder()
                .id(5L).showtimeId(10L).status(Order.OrderStatus.PAID)
                .tickets(List.of(Ticket.builder().ticketCode("TK-5").status(Ticket.TicketStatus.REFUNDED).build()))
                .build();

        when(authenticatedUserIdResolver.currentStaffCinemaId()).thenReturn(Optional.empty());
        when(orderRepository.findByStatusOrderByCreatedAtDesc(Order.OrderStatus.PAID))
                .thenReturn(List.of(futurePending, pastValid, persistedExpired, checkedIn, refunded));
        when(seatReservationService.findSchedules(any())).thenReturn(List.of(
                new ShowtimeScheduleView(10L, 1L, null, 1L, LocalDateTime.now().plusHours(1), LocalDateTime.now().plusHours(3), "SCHEDULED"),
                new ShowtimeScheduleView(20L, 1L, null, 1L, LocalDateTime.now().minusDays(28), LocalDateTime.now().minusDays(28).plusHours(2), "ENDED")
        ));
        when(orderResponseMapper.toResponse(any(Order.class))).thenAnswer(inv -> {
            Order o = inv.getArgument(0);
            return OrderResponse.builder().id(o.getId()).displayTitle("Movie").build();
        });

        var result = staffBookingService.getValidationBookings(20);

        assertThat(result).extracting("id", "status").containsExactly(
                org.assertj.core.groups.Tuple.tuple("#BK-1", "pending"),
                org.assertj.core.groups.Tuple.tuple("#BK-2", "expired"),
                org.assertj.core.groups.Tuple.tuple("#BK-3", "expired"),
                org.assertj.core.groups.Tuple.tuple("#BK-4", "validated"),
                org.assertj.core.groups.Tuple.tuple("#BK-5", "cancelled")
        );
    }
}
