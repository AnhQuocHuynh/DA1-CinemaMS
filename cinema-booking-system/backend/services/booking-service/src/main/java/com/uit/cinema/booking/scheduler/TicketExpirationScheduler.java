package com.uit.cinema.booking.scheduler;

import com.uit.cinema.booking.config.TicketExpirationProperties;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

/**
 * Periodically transitions un-scanned VALID tickets for ended or cancelled showtimes to EXPIRED.
 * Leaves Order.status (PAID), BOOKED seats, and payment records untouched — never emits order.cancelled.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "booking.ticket.expiration-enabled", havingValue = "true", matchIfMissing = true)
public class TicketExpirationScheduler {

    private final TicketRepository ticketRepository;
    private final SeatReservationService seatReservationService;
    private final TicketExpirationProperties ticketExpirationProperties;

    @Scheduled(
        initialDelayString = "${booking.ticket.expiration-initial-delay-ms:15000}",
        fixedDelayString = "${booking.ticket.expiration-interval-ms:300000}"
    )
    @Transactional
    public int expireOverdueTickets() {
        List<Long> showtimeIds = ticketRepository.findDistinctShowtimeIdsByStatus(Ticket.TicketStatus.VALID);
        if (showtimeIds == null || showtimeIds.isEmpty()) {
            return 0;
        }

        List<ShowtimeScheduleView> schedules;
        try {
            schedules = seatReservationService.findSchedules(showtimeIds);
        } catch (RuntimeException ex) {
            log.warn("Skipping ticket expiration sweep because showtime schedules could not be fetched: {}", ex.getMessage());
            return 0;
        }
        if (schedules == null || schedules.isEmpty()) {
            return 0;
        }

        LocalDateTime now = LocalDateTime.now();
        long graceMinutes = Math.max(0L, ticketExpirationProperties.getExpirationGraceMinutes());
        List<Long> endedShowtimeIds = schedules.stream()
            .filter(s -> isShowtimeEnded(s, now, graceMinutes))
            .map(ShowtimeScheduleView::showtimeId)
            .toList();

        if (endedShowtimeIds.isEmpty()) {
            return 0;
        }

        int expiredCount = ticketRepository.expireValidTicketsByShowtimeIds(endedShowtimeIds);
        if (expiredCount > 0) {
            log.info("Expired {} overdue VALID ticket(s) across {} ended showtime(s)", expiredCount, endedShowtimeIds.size());
        }
        return expiredCount;
    }

    private boolean isShowtimeEnded(ShowtimeScheduleView schedule, LocalDateTime now, long graceMinutes) {
        if (schedule == null) {
            return false;
        }
        if ("ENDED".equalsIgnoreCase(schedule.status()) || "CANCELLED".equalsIgnoreCase(schedule.status())) {
            return true;
        }
        return schedule.endTime() != null && now.isAfter(schedule.endTime().plusMinutes(graceMinutes));
    }
}
