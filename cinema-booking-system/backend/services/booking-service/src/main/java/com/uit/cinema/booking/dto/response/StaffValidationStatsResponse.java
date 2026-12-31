package com.uit.cinema.booking.dto.response;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StaffValidationStatsResponse {
    private long totalValidated;
    private long pendingCheckIns;
    private long expiredTickets;
    private long totalBookings;
    private int validatorsOnline;
    private long validatedDelta;
    private int validatedDeltaPercent;
}
