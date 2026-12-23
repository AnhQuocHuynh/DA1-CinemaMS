using System;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace NotificationService.Presentation.Hubs;

[Authorize]
public class NotificationHub : Hub
{
    public const string StaffDashboardGroup = "staff-dashboard";

    public static string ShowtimeGroup(long showtimeId) => $"showtime:{showtimeId}";

    /// <summary>
    /// When a client connects, join a group named after their userId
    /// (and the staff dashboard group for STAFF/ADMIN users).
    /// </summary>
    public override async Task OnConnectedAsync()
    {
        var userId = GetUserId();

        if (!string.IsNullOrEmpty(userId))
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, userId);
        }

        if (IsStaffOrAdmin())
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, StaffDashboardGroup);
        }

        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        var userId = GetUserId();

        if (!string.IsNullOrEmpty(userId))
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, userId);
        }

        if (IsStaffOrAdmin())
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, StaffDashboardGroup);
        }

        await base.OnDisconnectedAsync(exception);
    }

    public async Task JoinShowtimeGroup(long showtimeId)
    {
        if (showtimeId > 0)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, ShowtimeGroup(showtimeId));
        }
    }

    public async Task LeaveShowtimeGroup(long showtimeId)
    {
        if (showtimeId > 0)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, ShowtimeGroup(showtimeId));
        }
    }

    private bool IsStaffOrAdmin()
    {
        return Context.User?.IsInRole("STAFF") == true
            || Context.User?.IsInRole("ADMIN") == true;
    }

    private string? GetUserId()
    {
        var header = Context.GetHttpContext()?.Request.Headers["X-User-Id"].ToString();
        if (!string.IsNullOrWhiteSpace(header))
        {
            return header;
        }

        return Context.User?.FindFirst("userId")?.Value 
            ?? Context.User?.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? Context.User?.FindFirst("sub")?.Value;
    }
}
