package com.uit.cinema.showtime.service.contract;

public record SeatStatusChangeEvent(
    Long seatId,
    String status,
    Long heldByUserId,
    Long holdTtlSeconds
) {
}
