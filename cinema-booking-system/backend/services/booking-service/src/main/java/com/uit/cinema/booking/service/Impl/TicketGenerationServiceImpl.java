package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.config.TicketExpirationProperties;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.service.TicketGenerationService;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.UUID;

/**
 * Tạo mã vé, QR Code và xuất PDF.
 * Tích hợp thư viện QR (ZXing) và PDF (iText / Flying Saucer) ở bước triển khai tiếp theo.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TicketGenerationServiceImpl implements TicketGenerationService {

    private final TicketRepository ticketRepository;
    private final SeatReservationService seatReservationService;
    private final TicketExpirationProperties ticketExpirationProperties;
    private final TicketExpirationStateService ticketExpirationStateService;

    @Override
    @Transactional
    public Ticket generateTicket(Ticket ticket) {
        String code = "TK-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        ticket.setTicketCode(code);
        ticket.setQrCodeData(buildQrData(code, ticket.getShowtimeSeatId()));
        return ticketRepository.save(ticket);
    }

    @Override
    @Transactional
    public Ticket checkIn(String ticketCode) {
        Ticket ticket = ticketRepository.findByTicketCode(ticketCode)
            .orElseThrow(() -> new CustomException("Mã vé không hợp lệ", HttpStatus.NOT_FOUND, "TICKET_NOT_FOUND"));
        if (ticket.getStatus() == Ticket.TicketStatus.EXPIRED) {
            throw new CustomException(
                "Ticket has expired because the showtime has ended",
                HttpStatus.BAD_REQUEST,
                "TICKET_EXPIRED"
            );
        }
        if (ticket.getStatus() != Ticket.TicketStatus.VALID) {
            throw new CustomException("Vé đã được sử dụng hoặc đã hủy", HttpStatus.BAD_REQUEST, "TICKET_NOT_VALID");
        }
        Order order = ticket.getOrder();
        if (order == null || order.getStatus() != Order.OrderStatus.PAID) {
            throw new CustomException("Order is not paid", HttpStatus.BAD_REQUEST, "ORDER_NOT_PAID");
        }

        ShowtimeScheduleView schedule = seatReservationService.getSchedule(order.getShowtimeId());
        if (schedule == null) {
            throw new CustomException(
                "Showtime reservation service is unavailable",
                HttpStatus.SERVICE_UNAVAILABLE,
                "SHOWTIME_RESERVATION_UNAVAILABLE"
            );
        }
        if ("CANCELLED".equalsIgnoreCase(schedule.status())) {
            throw new CustomException("Showtime has been cancelled", HttpStatus.BAD_REQUEST, "SHOWTIME_CANCELLED");
        }

        LocalDateTime cutoff = resolveCheckInCutoff(schedule);
        if ("ENDED".equalsIgnoreCase(schedule.status())
                || (cutoff != null && LocalDateTime.now().isAfter(cutoff))) {
            ticketExpirationStateService.markTicketExpired(ticket.getId());
            ticket.setStatus(Ticket.TicketStatus.EXPIRED);
            throw new CustomException(
                "Ticket has expired because the showtime has ended",
                HttpStatus.BAD_REQUEST,
                "TICKET_EXPIRED"
            );
        }

        ticket.setStatus(Ticket.TicketStatus.CHECKED_IN);
        ticket.setCheckedInAt(LocalDateTime.now());
        log.info("Checked in ticket: {}", ticketCode);
        return ticketRepository.save(ticket);
    }

    private LocalDateTime resolveCheckInCutoff(ShowtimeScheduleView schedule) {
        long graceMinutes = Math.max(0L, ticketExpirationProperties.getCheckinGraceMinutes());
        if ("START_PLUS_GRACE".equalsIgnoreCase(ticketExpirationProperties.getCheckinCutoffMode())) {
            if (schedule.startTime() != null) {
                return schedule.startTime().plusMinutes(graceMinutes);
            }
        }
        return schedule.endTime() != null ? schedule.endTime().plusMinutes(graceMinutes) : null;
    }

    private String buildQrData(String code, Long seatId) {
        return "CINEMA|" + code + "|SEAT:" + seatId;
    }
}
