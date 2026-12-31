using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NotificationService.Application.Contracts;
using NotificationService.Application.Messages;

namespace NotificationService.Infrastructure.Messaging.Consumers;

public class OrderCreatedEventConsumer : RabbitMqConsumerBase<EventEnvelope<OrderCreatedPayload>>
{
    private readonly IServiceScopeFactory _scopeFactory;

    protected override string ExchangeName => "booking.events";
    protected override string RoutingKey => "order.created";
    protected override string QueueName => "notification.order.created";

    public OrderCreatedEventConsumer(
        IRabbitMqConnectionProvider connectionProvider,
        ILogger<OrderCreatedEventConsumer> logger,
        IServiceScopeFactory scopeFactory) : base(connectionProvider, logger, scopeFactory)
    {
        _scopeFactory = scopeFactory;
    }

    protected internal override async Task ProcessMessageAsync(EventEnvelope<OrderCreatedPayload> message, CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var broadcaster = scope.ServiceProvider.GetRequiredService<IDashboardBroadcaster>();

        await broadcaster.BroadcastBookingUpdateAsync(new
        {
            type = "OrderCreated",
            orderId = message.Payload.OrderId,
            userId = message.Payload.UserId,
            amount = message.Payload.FinalAmount
        });
    }
}
