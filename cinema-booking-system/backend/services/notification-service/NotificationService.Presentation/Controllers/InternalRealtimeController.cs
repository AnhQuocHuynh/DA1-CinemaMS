using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using NotificationService.Application.Contracts;

namespace NotificationService.Presentation.Controllers;

[ApiController]
[Route("internal/realtime")]
public class InternalRealtimeController : ControllerBase
{
    private readonly ISeatStatusBroadcaster _seatStatusBroadcaster;

    public InternalRealtimeController(ISeatStatusBroadcaster seatStatusBroadcaster)
    {
        _seatStatusBroadcaster = seatStatusBroadcaster;
    }

    [HttpPost("seats-updated")]
    public async Task<IActionResult> BroadcastSeatsUpdated(
        [FromBody] ShowtimeSeatsUpdatedDto? dto,
        CancellationToken cancellationToken)
    {
        if (dto == null || dto.ShowtimeId <= 0 || dto.Seats == null || dto.Seats.Count == 0)
        {
            return BadRequest(new { success = false, message = "Invalid seat update payload." });
        }

        await _seatStatusBroadcaster.BroadcastSeatsUpdatedAsync(dto, cancellationToken);
        return Ok(new { success = true });
    }
}
