package com.uit.cinema.booking.repository;

import com.uit.cinema.booking.entity.Ticket;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

@Repository
public interface TicketRepository extends JpaRepository<Ticket, Long> {

    Optional<Ticket> findByTicketCode(String ticketCode);

    List<Ticket> findByOrderUserIdOrderByCreatedAtDesc(Long userId);

    List<Ticket> findByOrderIdOrderByCreatedAtDesc(Long orderId);

    long countByOrderIdIn(Collection<Long> orderIds);

    long countByOrderIdInAndStatus(Collection<Long> orderIds, Ticket.TicketStatus status);

    long countByCreatedAtBetween(java.time.LocalDateTime start, java.time.LocalDateTime end);

    long countByCreatedAtBetweenAndStatus(java.time.LocalDateTime start, java.time.LocalDateTime end, Ticket.TicketStatus status);

    long countByStatus(Ticket.TicketStatus status);

    List<Ticket> findTop20ByOrderByCreatedAtDesc();
}
