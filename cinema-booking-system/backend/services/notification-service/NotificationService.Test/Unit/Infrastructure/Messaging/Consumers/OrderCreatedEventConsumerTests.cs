using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using NotificationService.Application.Contracts;
using NotificationService.Application.Messages;
using NotificationService.Infrastructure.Messaging;
using NotificationService.Infrastructure.Messaging.Consumers;
using Xunit;

namespace NotificationService.Test.Unit.Infrastructure.Messaging.Consumers;

public class OrderCreatedEventConsumerTests
{
    private readonly Mock<IRabbitMqConnectionProvider> _connectionProviderMock;
    private readonly Mock<ILogger<OrderCreatedEventConsumer>> _loggerMock;
    private readonly Mock<IServiceScopeFactory> _scopeFactoryMock;
    private readonly Mock<IServiceScope> _scopeMock;
    private readonly Mock<IServiceProvider> _serviceProviderMock;
    private readonly Mock<IDashboardBroadcaster> _broadcasterMock;
    private readonly OrderCreatedEventConsumer _consumer;

    public OrderCreatedEventConsumerTests()
    {
        _connectionProviderMock = new Mock<IRabbitMqConnectionProvider>();
        _loggerMock = new Mock<ILogger<OrderCreatedEventConsumer>>();
        _scopeFactoryMock = new Mock<IServiceScopeFactory>();
        _scopeMock = new Mock<IServiceScope>();
        _serviceProviderMock = new Mock<IServiceProvider>();
        _broadcasterMock = new Mock<IDashboardBroadcaster>();

        _scopeFactoryMock.Setup(s => s.CreateScope()).Returns(_scopeMock.Object);
        _scopeMock.Setup(s => s.ServiceProvider).Returns(_serviceProviderMock.Object);
        _serviceProviderMock.Setup(sp => sp.GetService(typeof(IDashboardBroadcaster))).Returns(_broadcasterMock.Object);

        _consumer = new OrderCreatedEventConsumer(
            _connectionProviderMock.Object,
            _loggerMock.Object,
            _scopeFactoryMock.Object);
    }

    [Fact]
    public async Task ProcessMessageAsync_ShouldBroadcastBookingUpdate()
    {
        var envelope = new EventEnvelope<OrderCreatedPayload>
        {
            EventId = Guid.NewGuid(),
            EventType = "order.created",
            Source = "booking-service",
            OccurredAt = DateTime.UtcNow,
            SchemaVersion = 1,
            Payload = new OrderCreatedPayload(202L, 42L, 170000m, 0m, 170000m)
        };

        await _consumer.ProcessMessageAsync(envelope, CancellationToken.None);

        _broadcasterMock.Verify(b => b.BroadcastBookingUpdateAsync(It.IsAny<object>()), Times.Once);
    }
}
