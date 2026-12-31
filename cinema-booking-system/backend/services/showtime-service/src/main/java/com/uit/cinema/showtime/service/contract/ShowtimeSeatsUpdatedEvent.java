package com.uit.cinema.showtime.service.contract;

import java.time.Instant;
import java.util.List;

public record ShowtimeSeatsUpdatedEvent(
    Long showtimeId,
    List<SeatStatusChangeEvent> seats,
    String eventType,
    Instant occurredAtUtc
) {
}
