package com.uit.cinema.showtime.scheduler;

import com.uit.cinema.showtime.repository.ShowtimeRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "showtime.lifecycle.enabled", havingValue = "true", matchIfMissing = true)
public class ShowtimeLifecycleScheduler {

    private final ShowtimeRepository showtimeRepository;

    @Scheduled(
        initialDelayString = "${showtime.lifecycle.initial-delay-ms:5000}",
        fixedDelayString = "${showtime.lifecycle.interval-ms:60000}"
    )
    @Transactional
    public void advanceShowtimeStatuses() {
        LocalDateTime now = LocalDateTime.now();
        int started = showtimeRepository.markStartedShowtimes(now);
        int ended = showtimeRepository.markEndedShowtimes(now);
        if (started > 0 || ended > 0) {
            log.info("Showtime lifecycle tick updated {} started and {} ended showtime(s)", started, ended);
        }
    }
}
