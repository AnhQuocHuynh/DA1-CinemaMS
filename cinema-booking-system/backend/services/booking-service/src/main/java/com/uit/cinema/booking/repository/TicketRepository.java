package com.uit.cinema.booking.repository;

import com.uit.cinema.booking.entity.Ticket;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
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

    @Query("SELECT DISTINCT t.order.showtimeId FROM Ticket t WHERE t.status = :status")
    List<Long> findDistinctShowtimeIdsByStatus(@Param("status") Ticket.TicketStatus status);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE Ticket t SET t.status = :expired WHERE t.status = :valid AND t.order.showtimeId IN :showtimeIds")
    int expireTicketsByShowtimeIds(
        @Param("showtimeIds") Collection<Long> showtimeIds,
        @Param("valid") Ticket.TicketStatus valid,
        @Param("expired") Ticket.TicketStatus expired
    );

    default int expireValidTicketsByShowtimeIds(Collection<Long> showtimeIds) {
        if (showtimeIds == null || showtimeIds.isEmpty()) {
            return 0;
        }
        return expireTicketsByShowtimeIds(showtimeIds, Ticket.TicketStatus.VALID, Ticket.TicketStatus.EXPIRED);
    }
}
