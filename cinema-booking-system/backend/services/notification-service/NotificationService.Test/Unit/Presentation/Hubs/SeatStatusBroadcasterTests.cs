using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Moq;
using NotificationService.Application.Contracts;
using NotificationService.Presentation.Hubs;
using Xunit;

namespace NotificationService.Test.Unit.Presentation.Hubs;

public class SeatStatusBroadcasterTests
{
    private readonly Mock<IHubContext<NotificationHub>> _hubContextMock;
    private readonly Mock<IHubClients> _clientsMock;
    private readonly Mock<IClientProxy> _clientProxyMock;
    private readonly Mock<ILogger<SeatStatusBroadcaster>> _loggerMock;
    private readonly SeatStatusBroadcaster _sut;

    public SeatStatusBroadcasterTests()
    {
        _hubContextMock = new Mock<IHubContext<NotificationHub>>();
        _clientsMock = new Mock<IHubClients>();
        _clientProxyMock = new Mock<IClientProxy>();
        _loggerMock = new Mock<ILogger<SeatStatusBroadcaster>>();

        _hubContextMock.Setup(h => h.Clients).Returns(_clientsMock.Object);
        _clientsMock.Setup(c => c.Group("showtime:42")).Returns(_clientProxyMock.Object);

        _sut = new SeatStatusBroadcaster(_hubContextMock.Object, _loggerMock.Object);
    }

    [Fact]
    public async Task BroadcastSeatsUpdatedAsync_ShouldSendReceiveSeatStatusChangedToShowtimeGroup()
    {
        var dto = new ShowtimeSeatsUpdatedDto(
            ShowtimeId: 42L,
            Seats: new List<SeatStatusChangeDto>
            {
                new(101L, "holding", 7L, 600L)
            },
            EventType: "HELD",
            OccurredAtUtc: DateTime.UtcNow);

        await _sut.BroadcastSeatsUpdatedAsync(dto, CancellationToken.None);

        _clientsMock.Verify(c => c.Group("showtime:42"), Times.Once);
        _clientProxyMock.Verify(cp => cp.SendCoreAsync(
            "ReceiveSeatStatusChanged",
            It.Is<object?[]>(args => args != null && args.Length == 1 && ReferenceEquals(args[0], dto)),
            It.IsAny<CancellationToken>()), Times.Once);
    }
}
