package com.uit.cinema.showtime.scheduler;

import com.uit.cinema.showtime.entity.ShowtimeSeat;
import com.uit.cinema.showtime.repository.ShowtimeSeatRepository;
import com.uit.cinema.showtime.service.SeatHoldPolicy;
import com.uit.cinema.showtime.service.SeatRealtimePublisher;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.RedisTemplate;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SeatHoldExpirationSchedulerTest {

    @Mock
    private ShowtimeSeatRepository showtimeSeatRepository;

    @Mock
    private RedisTemplate<String, Object> redisTemplate;

    @Mock
    private SeatRealtimePublisher seatRealtimePublisher;

    @InjectMocks
    private SeatHoldExpirationScheduler scheduler;

    @Test
    void expireOverdueHolds_releasesExpiredSeatsWithoutActiveRedisKeyAndPublishesExpired() {
        ShowtimeSeat expiredSeat = ShowtimeSeat.builder()
            .id(10L)
            .showtimeId(5L)
            .status(ShowtimeSeat.SeatStatus.HELD)
            .heldByUserId(99L)
            .holdExpiresAt(Instant.now().minusSeconds(60))
            .build();

        ShowtimeSeat stillInRedis = ShowtimeSeat.builder()
            .id(11L)
            .showtimeId(5L)
            .status(ShowtimeSeat.SeatStatus.HELD)
            .heldByUserId(100L)
            .holdExpiresAt(Instant.now().minusSeconds(5))
            .build();

        when(showtimeSeatRepository.findExpiredSeatsByStatus(eq(ShowtimeSeat.SeatStatus.HELD), any()))
            .thenReturn(List.of(expiredSeat, stillInRedis));
        when(redisTemplate.getExpire(SeatHoldPolicy.holdKey(5L, 10L))).thenReturn(-2L);
        when(redisTemplate.getExpire(SeatHoldPolicy.holdKey(5L, 11L))).thenReturn(45L);

        int count = scheduler.expireOverdueHolds();

        assertEquals(1, count);
        assertEquals(ShowtimeSeat.SeatStatus.AVAILABLE, expiredSeat.getStatus());
        assertNull(expiredSeat.getHeldByUserId());
        assertNull(expiredSeat.getHoldExpiresAt());
        assertEquals(ShowtimeSeat.SeatStatus.HELD, stillInRedis.getStatus());
        verify(showtimeSeatRepository).saveAll(List.of(expiredSeat));
        verify(seatRealtimePublisher).publishSeatsUpdated(argThat(event ->
            event.showtimeId().equals(5L)
                && "EXPIRED".equals(event.eventType())
                && event.seats().size() == 1
                && event.seats().get(0).seatId().equals(10L)
                && "available".equals(event.seats().get(0).status())
        ));
    }

    @Test
    void expireOverdueHolds_whenNoCandidates_doesNothing() {
        when(showtimeSeatRepository.findExpiredSeatsByStatus(eq(ShowtimeSeat.SeatStatus.HELD), any()))
            .thenReturn(List.of());

        int count = scheduler.expireOverdueHolds();

        assertEquals(0, count);
        verify(showtimeSeatRepository, never()).saveAll(any());
        verify(seatRealtimePublisher, never()).publishSeatsUpdated(any());
    }
}
