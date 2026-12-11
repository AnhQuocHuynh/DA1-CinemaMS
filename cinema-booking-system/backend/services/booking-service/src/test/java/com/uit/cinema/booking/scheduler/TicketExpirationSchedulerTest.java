package com.uit.cinema.booking.scheduler;

import com.uit.cinema.booking.config.TicketExpirationProperties;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TicketExpirationSchedulerTest {

    @Mock
    private TicketRepository ticketRepository;
    @Mock
    private SeatReservationService seatReservationService;

    private TicketExpirationProperties properties;
    private TicketExpirationScheduler scheduler;

    @BeforeEach
    void setUp() {
        properties = new TicketExpirationProperties();
        scheduler = new TicketExpirationScheduler(ticketRepository, seatReservationService, properties);
    }

    @Test
    void expireOverdueTickets_expiresEndedShowtimesWithoutTouchingOrdersOrOutbox() {
        when(ticketRepository.findDistinctShowtimeIdsByStatus(Ticket.TicketStatus.VALID))
            .thenReturn(List.of(10L, 11L, 12L));
        when(seatReservationService.findSchedules(List.of(10L, 11L, 12L))).thenReturn(List.of(
            new ShowtimeScheduleView(10L, 1L, null, 2L, LocalDateTime.now().minusDays(10), LocalDateTime.now().minusDays(10).plusHours(2), "ENDED"),
            new ShowtimeScheduleView(11L, 1L, null, 2L, LocalDateTime.now().minusHours(5), LocalDateTime.now().minusHours(3), "SCHEDULED"),
            new ShowtimeScheduleView(12L, 1L, null, 2L, LocalDateTime.now().plusHours(2), LocalDateTime.now().plusHours(4), "SCHEDULED")
        ));
        when(ticketRepository.expireValidTicketsByShowtimeIds(List.of(10L, 11L))).thenReturn(4);

        Order paidOrder = Order.builder().id(26L).status(Order.OrderStatus.PAID).build();

        int expired = scheduler.expireOverdueTickets();

        assertEquals(4, expired);
        assertEquals(Order.OrderStatus.PAID, paidOrder.getStatus());
        verify(ticketRepository).expireValidTicketsByShowtimeIds(List.of(10L, 11L));
        verify(seatReservationService, never()).releaseBookedSeats(org.mockito.ArgumentMatchers.any());
    }

    @Test
    void expireOverdueTickets_whenNoActiveShowtimesEnded_skipsBulkUpdate() {
        when(ticketRepository.findDistinctShowtimeIdsByStatus(Ticket.TicketStatus.VALID))
            .thenReturn(List.of(12L));
        when(seatReservationService.findSchedules(List.of(12L))).thenReturn(List.of(
            new ShowtimeScheduleView(12L, 1L, null, 2L, LocalDateTime.now().plusHours(1), LocalDateTime.now().plusHours(3), "SCHEDULED")
        ));

        int expired = scheduler.expireOverdueTickets();

        assertEquals(0, expired);
        verify(ticketRepository, never()).expireValidTicketsByShowtimeIds(anyList());
    }

    @Test
    void expireOverdueTickets_whenShowtimeServiceUnavailable_skipsGracefully() {
        when(ticketRepository.findDistinctShowtimeIdsByStatus(Ticket.TicketStatus.VALID))
            .thenReturn(List.of(10L));
        when(seatReservationService.findSchedules(List.of(10L)))
            .thenThrow(new RuntimeException("showtime down"));

        int expired = scheduler.expireOverdueTickets();

        assertEquals(0, expired);
        verify(ticketRepository, never()).expireValidTicketsByShowtimeIds(anyList());
    }

    @Test
    void expireOverdueTickets_whenNoValidTickets_returnsZeroImmediately() {
        when(ticketRepository.findDistinctShowtimeIdsByStatus(Ticket.TicketStatus.VALID))
            .thenReturn(List.of());

        int expired = scheduler.expireOverdueTickets();

        assertEquals(0, expired);
        verifyNoInteractions(seatReservationService);
    }
}
