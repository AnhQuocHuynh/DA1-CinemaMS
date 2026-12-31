package com.uit.cinema.showtime.service;

import com.uit.cinema.showtime.service.contract.ShowtimeSeatsUpdatedEvent;

public interface SeatRealtimePublisher {
    void publishSeatsUpdated(ShowtimeSeatsUpdatedEvent event);
}
