using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc;
using Moq;
using NotificationService.Application.Contracts;
using NotificationService.Presentation.Controllers;
using Xunit;

namespace NotificationService.Test.Unit.Presentation.Controllers;

public class InternalRealtimeControllerTests
{
    private readonly Mock<ISeatStatusBroadcaster> _broadcasterMock;
    private readonly InternalRealtimeController _controller;

    public InternalRealtimeControllerTests()
    {
        _broadcasterMock = new Mock<ISeatStatusBroadcaster>();
        _controller = new InternalRealtimeController(_broadcasterMock.Object);
    }

    [Fact]
    public async Task BroadcastSeatsUpdated_WhenValidPayload_ShouldInvokeBroadcasterAndReturnOk()
    {
        var dto = new ShowtimeSeatsUpdatedDto(
            ShowtimeId: 12L,
            Seats: new List<SeatStatusChangeDto> { new(1L, "sold") },
            EventType: "BOOKED",
            OccurredAtUtc: DateTime.UtcNow);

        var result = await _controller.BroadcastSeatsUpdated(dto, CancellationToken.None);

        result.Should().BeOfType<OkObjectResult>();
        _broadcasterMock.Verify(
            b => b.BroadcastSeatsUpdatedAsync(dto, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task BroadcastSeatsUpdated_WhenInvalidPayload_ShouldReturnBadRequest()
    {
        var dto = new ShowtimeSeatsUpdatedDto(
            ShowtimeId: 0L,
            Seats: new List<SeatStatusChangeDto>(),
            EventType: "HELD",
            OccurredAtUtc: DateTime.UtcNow);

        var result = await _controller.BroadcastSeatsUpdated(dto, CancellationToken.None);

        result.Should().BeOfType<BadRequestObjectResult>();
        _broadcasterMock.Verify(
            b => b.BroadcastSeatsUpdatedAsync(It.IsAny<ShowtimeSeatsUpdatedDto>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }
}
