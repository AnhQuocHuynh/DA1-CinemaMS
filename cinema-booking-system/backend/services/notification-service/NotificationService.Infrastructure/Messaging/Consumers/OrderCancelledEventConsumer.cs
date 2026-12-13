using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NotificationService.Application.Contracts;
using NotificationService.Application.Features.Notifications.Commands;
using NotificationService.Application.Messages;
using NotificationService.Domain.Enums;

namespace NotificationService.Infrastructure.Messaging.Consumers;

public class OrderCancelledEventConsumer : RabbitMqConsumerBase<EventEnvelope<OrderCancelledPayload>>
{
    internal const string SeatsUnavailableAfterPaymentReason = "SEATS_UNAVAILABLE_AFTER_PAYMENT";
    internal const string ShowtimeEndedAfterPaymentReason = "SHOWTIME_ENDED_AFTER_PAYMENT";
    internal const string ShowtimeCancelledAfterPaymentReason = "SHOWTIME_CANCELLED_AFTER_PAYMENT";
    internal const string PendingOrderTimeoutReason = "PENDING_ORDER_TIMEOUT";
    internal const string PendingTimeoutReason = "PENDING_TIMEOUT";
    internal const string SeatsChangedReason = "SEATS_CHANGED";

    private readonly IServiceScopeFactory _scopeFactory;

    protected override string ExchangeName => "booking.events";
    protected override string RoutingKey => "order.cancelled";
    protected override string QueueName => "notification.order.cancelled";

    public OrderCancelledEventConsumer(
        IRabbitMqConnectionProvider connectionProvider,
        ILogger<OrderCancelledEventConsumer> logger,
        IServiceScopeFactory scopeFactory) : base(connectionProvider, logger, scopeFactory)
    {
        _scopeFactory = scopeFactory;
    }

    protected internal override async Task ProcessMessageAsync(EventEnvelope<OrderCancelledPayload> message, CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var mediator = scope.ServiceProvider.GetRequiredService<IMediator>();

        var payload = message.Payload;
        var trimmedReason = payload.Reason?.Trim();
        var broadcaster = scope.ServiceProvider.GetService<IDashboardBroadcaster>();
        if (broadcaster != null)
        {
            await broadcaster.BroadcastBookingUpdateAsync(new
            {
                type = "OrderCancelled",
                orderId = payload.OrderId,
                userId = payload.UserId,
                reason = trimmedReason
            });
        }

        var isRefundedCompensation = IsRefundedCompensationReason(trimmedReason);

        string title;
        string body;
        string actionUrl;
        if (isRefundedCompensation)
        {
            title = $"Payment Refunded for Order #{payload.OrderId}";
            body = FormatRefundCompensationReason(trimmedReason);
            actionUrl = $"/user/booking-failed?reason=cancelled&orderId={payload.OrderId}";
        }
        else
        {
            title = $"Reservation Cancelled for Order #{payload.OrderId}";
            body = FormatCancellationReason(trimmedReason);
            actionUrl = "/user/booking-failed?reason=timeout";
        }

        var metadata = new Dictionary<string, object>
        {
            { "orderId", payload.OrderId },
            { "failureReason", body },
            { "actionType", isRefundedCompensation ? "ORDER_REFUNDED_SEATS_UNAVAILABLE" : "ORDER_CANCELLED" },
            { "actionUrl", actionUrl }
        };

        if (!string.IsNullOrWhiteSpace(trimmedReason))
        {
            metadata["reasonCode"] = trimmedReason;
        }

        var pushCommand = new SendNotificationCommand(
            payload.UserId,
            NotificationType.BOOKING_CANCELLED,
            NotificationChannel.PUSH,
            title,
            body,
            metadata
        );

        await mediator.Send(pushCommand, cancellationToken);
    }

    private static bool IsRefundedCompensationReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            return false;
        }

        return string.Equals(reason, SeatsUnavailableAfterPaymentReason, StringComparison.OrdinalIgnoreCase)
            || string.Equals(reason, ShowtimeEndedAfterPaymentReason, StringComparison.OrdinalIgnoreCase)
            || string.Equals(reason, ShowtimeCancelledAfterPaymentReason, StringComparison.OrdinalIgnoreCase);
    }

    private static string FormatRefundCompensationReason(string? reason)
    {
        if (string.Equals(reason, ShowtimeEndedAfterPaymentReason, StringComparison.OrdinalIgnoreCase))
        {
            return "Your payment was received after the showtime had already ended. " +
                   "A full refund is being returned to your original payment method.";
        }

        if (string.Equals(reason, ShowtimeCancelledAfterPaymentReason, StringComparison.OrdinalIgnoreCase))
        {
            return "Your payment was received, but this showtime was cancelled. " +
                   "A full refund is being returned to your original payment method.";
        }

        return "Your payment was received, but the seats were taken after your hold timed out. " +
               "A full refund is being returned to your original payment method.";
    }

    private static string FormatCancellationReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            return "Your seat reservation session has expired. The held seats have been released.";
        }

        var trimmed = reason.Trim();

        if (string.Equals(trimmed, PendingOrderTimeoutReason, StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, PendingTimeoutReason, StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "Pending payment timed out (35 minutes)", StringComparison.OrdinalIgnoreCase))
        {
            return "We didn't receive payment in time, so your reservation expired and the held seats were released.";
        }

        if (string.Equals(trimmed, "Payment initiation timed out (10 minutes)", StringComparison.OrdinalIgnoreCase))
        {
            return "Payment wasn't started within 10 minutes, so your reservation expired and the held seats were released.";
        }

        if (string.Equals(trimmed, SeatsChangedReason, StringComparison.OrdinalIgnoreCase))
        {
            return "This reservation was cancelled because you selected different seats.";
        }

        if (string.Equals(trimmed, "ORDER_CANCELLED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "BOOKING_CANCELLED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "PAYMENT_EXPIRED", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "EXPIRED", StringComparison.OrdinalIgnoreCase))
        {
            return "Your seat reservation expired before payment was completed, and the held seats have been released.";
        }

        if (IsMachineCode(trimmed))
        {
            return "Your seat reservation was cancelled and any held seats have been released.";
        }

        return trimmed;
    }

    private static bool IsMachineCode(string value)
    {
        if (value.Any(char.IsWhiteSpace))
        {
            return false;
        }

        if (value.Contains('_'))
        {
            return true;
        }

        return value.Length >= 3 && value.All(c => (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'));
    }
}
