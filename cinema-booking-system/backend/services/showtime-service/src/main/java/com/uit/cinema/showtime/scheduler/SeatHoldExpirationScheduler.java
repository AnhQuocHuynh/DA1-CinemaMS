package com.uit.cinema.showtime.scheduler;

import com.uit.cinema.showtime.entity.ShowtimeSeat;
import com.uit.cinema.showtime.repository.ShowtimeSeatRepository;
import com.uit.cinema.showtime.service.SeatHoldPolicy;
import com.uit.cinema.showtime.service.SeatRealtimePublisher;
import com.uit.cinema.showtime.service.contract.SeatStatusChangeEvent;
import com.uit.cinema.showtime.service.contract.ShowtimeSeatsUpdatedEvent;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "showtime.hold-cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class SeatHoldExpirationScheduler {

    private final ShowtimeSeatRepository showtimeSeatRepository;
    private final RedisTemplate<String, Object> redisTemplate;
    private final SeatRealtimePublisher seatRealtimePublisher;

    @Scheduled(
        initialDelayString = "${showtime.hold-cleanup.initial-delay-ms:10000}",
        fixedDelayString = "${showtime.hold-cleanup.interval-ms:15000}"
    )
    @Transactional
    public int expireOverdueHolds() {
        Instant now = Instant.now();
        List<ShowtimeSeat> candidates = showtimeSeatRepository.findExpiredSeatsByStatus(ShowtimeSeat.SeatStatus.HELD, now);
        if (candidates == null || candidates.isEmpty()) {
            return 0;
        }

        List<ShowtimeSeat> expiredSeats = new ArrayList<>();
        for (ShowtimeSeat seat : candidates) {
            if (hasActiveRedisHold(seat.getShowtimeId(), seat.getId())) {
                continue;
            }
            seat.setStatus(ShowtimeSeat.SeatStatus.AVAILABLE);
            seat.setHeldByUserId(null);
            seat.setHoldExpiresAt(null);
            expiredSeats.add(seat);
        }

        if (expiredSeats.isEmpty()) {
            return 0;
        }

        showtimeSeatRepository.saveAll(expiredSeats);

        Map<Long, List<ShowtimeSeat>> byShowtime = expiredSeats.stream()
            .filter(seat -> seat.getShowtimeId() != null)
            .collect(Collectors.groupingBy(ShowtimeSeat::getShowtimeId));

        for (Map.Entry<Long, List<ShowtimeSeat>> entry : byShowtime.entrySet()) {
            List<SeatStatusChangeEvent> changes = entry.getValue().stream()
                .map(seat -> new SeatStatusChangeEvent(seat.getId(), "available", null, null))
                .toList();
            if (seatRealtimePublisher != null && !changes.isEmpty()) {
                seatRealtimePublisher.publishSeatsUpdated(
                    new ShowtimeSeatsUpdatedEvent(entry.getKey(), changes, "EXPIRED", now)
                );
            }
        }

        log.info("Expired {} overdue seat hold(s) across {} showtime(s)", expiredSeats.size(), byShowtime.size());
        return expiredSeats.size();
    }

    private boolean hasActiveRedisHold(Long showtimeId, Long seatId) {
        if (showtimeId == null || seatId == null || redisTemplate == null) {
            return false;
        }
        try {
            Long ttl = redisTemplate.getExpire(SeatHoldPolicy.holdKey(showtimeId, seatId));
            return ttl != null && ttl > 0;
        } catch (DataAccessException exception) {
            log.warn("Redis unavailable while verifying hold expiry for showtime {} seat {}", showtimeId, seatId);
            return false;
        }
    }
}
