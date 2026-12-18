package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.repository.TicketRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class TicketExpirationStateService {

    private final TicketRepository ticketRepository;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markTicketExpired(Long ticketId) {
        if (ticketId == null) {
            return;
        }
        ticketRepository.findById(ticketId).ifPresent(ticket -> {
            if (ticket.getStatus() == Ticket.TicketStatus.VALID) {
                ticket.setStatus(Ticket.TicketStatus.EXPIRED);
                ticketRepository.save(ticket);
            }
        });
    }
}
