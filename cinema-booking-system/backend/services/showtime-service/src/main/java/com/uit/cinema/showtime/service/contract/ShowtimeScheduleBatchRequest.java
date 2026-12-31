package com.uit.cinema.showtime.service.contract;

import java.util.List;

/**
 * Batch request for loading multiple showtime schedules in a single internal call.
 */
public record ShowtimeScheduleBatchRequest(List<Long> showtimeIds) {
}
