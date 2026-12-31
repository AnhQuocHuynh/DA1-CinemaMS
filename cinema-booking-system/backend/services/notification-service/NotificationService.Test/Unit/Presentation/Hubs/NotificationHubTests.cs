using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;
using Moq;
using NotificationService.Presentation.Hubs;
using Xunit;

namespace NotificationService.Test.Unit.Presentation.Hubs;

public class NotificationHubTests
{
    private readonly Mock<IGroupManager> _groupsMock;
    private readonly Mock<HubCallerContext> _contextMock;
    private readonly NotificationHub _hub;

    public NotificationHubTests()
    {
        _groupsMock = new Mock<IGroupManager>();
        _contextMock = new Mock<HubCallerContext>();

        _contextMock.Setup(c => c.ConnectionId).Returns("conn-1");
        _contextMock.Setup(c => c.Features).Returns(new FeatureCollection());
        _hub = new NotificationHub
        {
            Groups = _groupsMock.Object,
            Context = _contextMock.Object
        };
    }

    [Fact]
    public async Task JoinAndLeaveShowtimeGroup_ShouldManageShowtimeGroupMembership()
    {
        await _hub.JoinShowtimeGroup(42L);
        await _hub.LeaveShowtimeGroup(42L);

        _groupsMock.Verify(
            g => g.AddToGroupAsync("conn-1", "showtime:42", It.IsAny<CancellationToken>()),
            Times.Once);
        _groupsMock.Verify(
            g => g.RemoveFromGroupAsync("conn-1", "showtime:42", It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task OnConnectedAsync_WhenStaffRole_ShouldJoinUserAndStaffDashboardGroups()
    {
        var identity = new ClaimsIdentity(new[]
        {
            new Claim("userId", "15"),
            new Claim(ClaimTypes.Role, "STAFF")
        }, "TestAuth");
        _contextMock.Setup(c => c.User).Returns(new ClaimsPrincipal(identity));

        await _hub.OnConnectedAsync();

        _groupsMock.Verify(
            g => g.AddToGroupAsync("conn-1", "15", It.IsAny<CancellationToken>()),
            Times.Once);
        _groupsMock.Verify(
            g => g.AddToGroupAsync("conn-1", NotificationHub.StaffDashboardGroup, It.IsAny<CancellationToken>()),
            Times.Once);
    }
}
