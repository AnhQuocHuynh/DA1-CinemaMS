using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace NotificationService.Application.Contracts;

public record SeatStatusChangeDto(
    long SeatId,
    string Status,
    long? HeldByUserId = null,
    long? HoldTtlSeconds = null);

public record ShowtimeSeatsUpdatedDto(
    long ShowtimeId,
    IReadOnlyList<SeatStatusChangeDto> Seats,
    string EventType,
    DateTime OccurredAtUtc);

public interface ISeatStatusBroadcaster
{
    Task BroadcastSeatsUpdatedAsync(ShowtimeSeatsUpdatedDto update, CancellationToken cancellationToken = default);
}
