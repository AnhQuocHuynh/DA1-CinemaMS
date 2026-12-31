package com.uit.cinema.booking.service;

import com.uit.cinema.booking.config.TicketExpirationProperties;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.service.Impl.TicketExpirationStateService;
import com.uit.cinema.booking.service.Impl.TicketGenerationServiceImpl;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TicketGenerationServiceImplTest {

    @Mock
    private TicketRepository ticketRepository;
    @Mock
    private SeatReservationService seatReservationService;
    @Mock
    private TicketExpirationStateService ticketExpirationStateService;

    private TicketExpirationProperties properties;
    private TicketGenerationServiceImpl ticketService;

    @BeforeEach
    void setUp() {
        properties = new TicketExpirationProperties();
        ticketService = new TicketGenerationServiceImpl(
            ticketRepository,
            seatReservationService,
            properties,
            ticketExpirationStateService
        );
    }

    @Test
    void generateTicket_happyPath_setsCodeAndQrThenSaves() {
        Ticket ticket = Ticket.builder()
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .build();

        when(ticketRepository.save(any(Ticket.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Ticket result = ticketService.generateTicket(ticket);

        assertNotNull(result.getTicketCode());
        assertTrue(result.getTicketCode().startsWith("TK-"));
        assertTrue(result.getTicketCode().length() > 3);
        assertEquals("CINEMA|" + result.getTicketCode() + "|SEAT:55", result.getQrCodeData());
        verify(ticketRepository).save(ticket);
    }

    @Test
    void checkIn_happyPath_marksTicketUsedBeforeEndTime() {
        Order paidOrder = paidOrder(100L);
        Ticket ticket = Ticket.builder()
            .id(1L)
            .order(paidOrder)
            .ticketCode("TK-ABCDEFGH")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-ABCDEFGH")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenReturn(new ShowtimeScheduleView(
            100L, 1L, null, 2L,
            LocalDateTime.now().minusMinutes(10),
            LocalDateTime.now().plusHours(2),
            "STARTED"
        ));
        when(ticketRepository.save(any(Ticket.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Ticket result = ticketService.checkIn("TK-ABCDEFGH");

        assertEquals(Ticket.TicketStatus.CHECKED_IN, result.getStatus());
        assertNotNull(result.getCheckedInAt());
        verify(ticketRepository).save(ticket);
        verify(ticketExpirationStateService, never()).markTicketExpired(any());
    }

    @Test
    void checkIn_whenTicketNotFound_throwsNotFound() {
        when(ticketRepository.findByTicketCode("TK-NOTFOUND")).thenReturn(Optional.empty());

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-NOTFOUND")
        );

        assertEquals(HttpStatus.NOT_FOUND, ex.getStatus());
        assertEquals("TICKET_NOT_FOUND", ex.getErrorCode());
    }

    @Test
    void checkIn_whenTicketNotValid_throwsBadRequest() {
        Ticket ticket = Ticket.builder()
            .id(2L)
            .ticketCode("TK-USED")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.CHECKED_IN)
            .build();

        when(ticketRepository.findByTicketCode("TK-USED")).thenReturn(Optional.of(ticket));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-USED")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("TICKET_NOT_VALID", ex.getErrorCode());
    }

    @Test
    void checkIn_whenAlreadyExpired_throwsTicketExpired() {
        Ticket ticket = Ticket.builder()
            .id(3L)
            .ticketCode("TK-EXPIRED")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.EXPIRED)
            .build();

        when(ticketRepository.findByTicketCode("TK-EXPIRED")).thenReturn(Optional.of(ticket));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-EXPIRED")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("TICKET_EXPIRED", ex.getErrorCode());
    }

    @Test
    void checkIn_whenPastEndTime_lazilyMarksExpiredAndThrowsTicketExpired() {
        Ticket ticket = Ticket.builder()
            .id(4L)
            .order(paidOrder(100L))
            .ticketCode("TK-LATE")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-LATE")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenReturn(new ShowtimeScheduleView(
            100L, 1L, null, 2L,
            LocalDateTime.now().minusDays(28),
            LocalDateTime.now().minusDays(28).plusHours(2),
            "SCHEDULED"
        ));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-LATE")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("TICKET_EXPIRED", ex.getErrorCode());
        assertEquals(Ticket.TicketStatus.EXPIRED, ticket.getStatus());
        verify(ticketExpirationStateService).markTicketExpired(4L);
        verify(ticketRepository, never()).save(any());
    }

    @Test
    void checkIn_whenShowtimeEndedStatus_lazilyMarksExpiredAndThrowsTicketExpired() {
        Ticket ticket = Ticket.builder()
            .id(5L)
            .order(paidOrder(100L))
            .ticketCode("TK-ENDED")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-ENDED")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenReturn(new ShowtimeScheduleView(
            100L, 1L, null, 2L,
            LocalDateTime.now().minusHours(3),
            LocalDateTime.now().plusMinutes(5),
            "ENDED"
        ));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-ENDED")
        );

        assertEquals("TICKET_EXPIRED", ex.getErrorCode());
        verify(ticketExpirationStateService).markTicketExpired(5L);
    }

    @Test
    void checkIn_whenShowtimeCancelled_throwsShowtimeCancelled() {
        Ticket ticket = Ticket.builder()
            .id(6L)
            .order(paidOrder(100L))
            .ticketCode("TK-CANCELLED")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-CANCELLED")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenReturn(new ShowtimeScheduleView(
            100L, 1L, null, 2L,
            LocalDateTime.now().plusHours(1),
            LocalDateTime.now().plusHours(3),
            "CANCELLED"
        ));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-CANCELLED")
        );

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("SHOWTIME_CANCELLED", ex.getErrorCode());
        verify(ticketExpirationStateService, never()).markTicketExpired(any());
    }

    @Test
    void checkIn_whenOrderNotPaid_throwsOrderNotPaid() {
        Order unpaid = Order.builder().id(10L).showtimeId(100L).status(Order.OrderStatus.PENDING).build();
        Ticket ticket = Ticket.builder()
            .id(7L)
            .order(unpaid)
            .ticketCode("TK-UNPAID")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-UNPAID")).thenReturn(Optional.of(ticket));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-UNPAID")
        );

        assertEquals("ORDER_NOT_PAID", ex.getErrorCode());
        verify(seatReservationService, never()).getSchedule(any());
    }

    @Test
    void checkIn_whenShowtimeServiceUnavailable_failsClosed() {
        Ticket ticket = Ticket.builder()
            .id(8L)
            .order(paidOrder(100L))
            .ticketCode("TK-DOWN")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-DOWN")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenThrow(new CustomException(
            "Showtime reservation service is unavailable",
            HttpStatus.SERVICE_UNAVAILABLE,
            "SHOWTIME_RESERVATION_UNAVAILABLE"
        ));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-DOWN")
        );

        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, ex.getStatus());
        assertEquals("SHOWTIME_RESERVATION_UNAVAILABLE", ex.getErrorCode());
        verify(ticketRepository, never()).save(any());
    }

    @Test
    void checkIn_whenStartPlusGraceModeConfigured_rejectsAfterStartGrace() {
        properties.setCheckinCutoffMode("START_PLUS_GRACE");
        properties.setCheckinGraceMinutes(30L);

        Ticket ticket = Ticket.builder()
            .id(9L)
            .order(paidOrder(100L))
            .ticketCode("TK-GRACE")
            .showtimeSeatId(55L)
            .price(new BigDecimal("80.00"))
            .status(Ticket.TicketStatus.VALID)
            .build();

        when(ticketRepository.findByTicketCode("TK-GRACE")).thenReturn(Optional.of(ticket));
        when(seatReservationService.getSchedule(100L)).thenReturn(new ShowtimeScheduleView(
            100L, 1L, null, 2L,
            LocalDateTime.now().minusMinutes(45),
            LocalDateTime.now().plusMinutes(75),
            "STARTED"
        ));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> ticketService.checkIn("TK-GRACE")
        );

        assertEquals("TICKET_EXPIRED", ex.getErrorCode());
        verify(ticketExpirationStateService).markTicketExpired(9L);
    }

    private Order paidOrder(Long showtimeId) {
        return Order.builder()
            .id(10L)
            .userId(20L)
            .showtimeId(showtimeId)
            .status(Order.OrderStatus.PAID)
            .build();
    }
}
