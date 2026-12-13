package com.uit.cinema.showtime.repository;

import com.uit.cinema.showtime.entity.ShowtimeSeat;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public interface ShowtimeSeatRepository extends JpaRepository<ShowtimeSeat, Long> {

    List<ShowtimeSeat> findByShowtimeId(Long showtimeId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM ShowtimeSeat s WHERE s.id = :id")
    Optional<ShowtimeSeat> findByIdForUpdate(@Param("id") Long id);

    Optional<ShowtimeSeat> findByShowtimeIdAndSeatTemplateId(Long showtimeId, Long seatTemplateId);

    @Query("SELECT s FROM ShowtimeSeat s WHERE s.showtimeId = :showtimeId AND s.status = 'AVAILABLE'")
    List<ShowtimeSeat> findAvailableSeats(Long showtimeId);

    @Query("SELECT s FROM ShowtimeSeat s WHERE s.status = :status AND s.holdExpiresAt IS NOT NULL AND s.holdExpiresAt <= :now")
    List<ShowtimeSeat> findExpiredSeatsByStatus(@Param("status") ShowtimeSeat.SeatStatus status, @Param("now") Instant now);

    void deleteByShowtimeId(Long showtimeId);
}
