package com.uit.cinema.showtime.scheduler;

import com.uit.cinema.showtime.repository.ShowtimeRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ShowtimeLifecycleSchedulerTest {

    @Mock
    private ShowtimeRepository showtimeRepository;

    @InjectMocks
    private ShowtimeLifecycleScheduler scheduler;

    @Test
    void advanceShowtimeStatuses_updatesStartedAndEndedShowtimes() {
        when(showtimeRepository.markStartedShowtimes(any(LocalDateTime.class))).thenReturn(2);
        when(showtimeRepository.markEndedShowtimes(any(LocalDateTime.class))).thenReturn(3);

        scheduler.advanceShowtimeStatuses();

        verify(showtimeRepository).markStartedShowtimes(any(LocalDateTime.class));
        verify(showtimeRepository).markEndedShowtimes(any(LocalDateTime.class));
    }
}
