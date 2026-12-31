using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using NotificationService.Application.Contracts;

namespace NotificationService.Presentation.Hubs;

public class SeatStatusBroadcaster : ISeatStatusBroadcaster
{
    private readonly IHubContext<NotificationHub> _hubContext;
    private readonly ILogger<SeatStatusBroadcaster> _logger;

    public SeatStatusBroadcaster(
        IHubContext<NotificationHub> hubContext,
        ILogger<SeatStatusBroadcaster> logger)
    {
        _hubContext = hubContext;
        _logger = logger;
    }

    public async Task BroadcastSeatsUpdatedAsync(ShowtimeSeatsUpdatedDto update, CancellationToken cancellationToken = default)
    {
        var groupName = NotificationHub.ShowtimeGroup(update.ShowtimeId);
        _logger.LogDebug(
            "Broadcasting {SeatCount} seat update(s) ({EventType}) to group {GroupName}",
            update.Seats.Count,
            update.EventType,
            groupName);

        await _hubContext.Clients
            .Group(groupName)
            .SendAsync("ReceiveSeatStatusChanged", update, cancellationToken);
    }
}
