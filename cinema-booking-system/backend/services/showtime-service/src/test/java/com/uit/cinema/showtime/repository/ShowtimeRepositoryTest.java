package com.uit.cinema.showtime.repository;

import com.uit.cinema.showtime.entity.Showtime;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.test.context.ActiveProfiles;

import java.math.BigDecimal;
import java.time.LocalDateTime;

import static org.junit.jupiter.api.Assertions.assertEquals;

@DataJpaTest
@ActiveProfiles("test")
class ShowtimeRepositoryTest {

    @Autowired
    private ShowtimeRepository showtimeRepository;

    @Test
    void lifecycleTransitions_advanceScheduledAndStartedWithoutTouchingCancelled() {
        LocalDateTime now = LocalDateTime.now();

        Showtime shouldStart = showtimeRepository.save(Showtime.builder()
            .roomId(1L)
            .movieId(10L)
            .startTime(now.minusMinutes(15))
            .endTime(now.plusMinutes(90))
            .basePrice(BigDecimal.valueOf(80000))
            .status(Showtime.Status.SCHEDULED)
            .build());

        Showtime scheduledPastEnd = showtimeRepository.save(Showtime.builder()
            .roomId(1L)
            .movieId(10L)
            .startTime(now.minusHours(4))
            .endTime(now.minusHours(2))
            .basePrice(BigDecimal.valueOf(80000))
            .status(Showtime.Status.SCHEDULED)
            .build());

        Showtime startedPastEnd = showtimeRepository.save(Showtime.builder()
            .roomId(1L)
            .movieId(10L)
            .startTime(now.minusHours(3))
            .endTime(now.minusMinutes(10))
            .basePrice(BigDecimal.valueOf(80000))
            .status(Showtime.Status.STARTED)
            .build());

        Showtime cancelledPastEnd = showtimeRepository.save(Showtime.builder()
            .roomId(1L)
            .movieId(10L)
            .startTime(now.minusHours(5))
            .endTime(now.minusHours(3))
            .basePrice(BigDecimal.valueOf(80000))
            .status(Showtime.Status.CANCELLED)
            .build());

        int startedCount = showtimeRepository.markStartedShowtimes(now);
        int endedCount = showtimeRepository.markEndedShowtimes(now);

        assertEquals(1, startedCount);
        assertEquals(2, endedCount);
        assertEquals(Showtime.Status.STARTED, showtimeRepository.findById(shouldStart.getId()).orElseThrow().getStatus());
        assertEquals(Showtime.Status.ENDED, showtimeRepository.findById(scheduledPastEnd.getId()).orElseThrow().getStatus());
        assertEquals(Showtime.Status.ENDED, showtimeRepository.findById(startedPastEnd.getId()).orElseThrow().getStatus());
        assertEquals(Showtime.Status.CANCELLED, showtimeRepository.findById(cancelledPastEnd.getId()).orElseThrow().getStatus());
    }
}
