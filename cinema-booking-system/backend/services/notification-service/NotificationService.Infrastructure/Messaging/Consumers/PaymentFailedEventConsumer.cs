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

public class PaymentFailedEventConsumer : RabbitMqConsumerBase<EventEnvelope<PaymentFailedPayload>>
{
    private readonly IServiceScopeFactory _scopeFactory;

    protected override string ExchangeName => "payment.events";
    protected override string RoutingKey => "payment.failed";
    protected override string QueueName => "notification.payment.failed";

    public PaymentFailedEventConsumer(
        IRabbitMqConnectionProvider connectionProvider,
        ILogger<PaymentFailedEventConsumer> logger,
        IServiceScopeFactory scopeFactory) : base(connectionProvider, logger, scopeFactory)
    {
        _scopeFactory = scopeFactory;
    }

    protected internal override async Task ProcessMessageAsync(EventEnvelope<PaymentFailedPayload> message, CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var mediator = scope.ServiceProvider.GetRequiredService<IMediator>();

        var rawReason = message.Payload.Reason?.Trim();
        var reason = FormatPaymentFailureReason(rawReason);

        var metadata = new Dictionary<string, object>
        {
            { "orderId", message.Payload.OrderId },
            { "paymentId", message.Payload.PaymentId ?? 0L },
            { "failureReason", reason },
            { "actionType", "PAYMENT_FAILED" },
            { "actionUrl", $"/user/checkout?orderId={message.Payload.OrderId}" }
        };

        if (!string.IsNullOrWhiteSpace(rawReason))
        {
            metadata["reasonCode"] = rawReason;
        }

        var pushCommand = new SendNotificationCommand(
            message.Payload.UserId,
            NotificationType.PAYMENT_FAILED,
            NotificationChannel.PUSH,
            $"Payment Failed for Order #{message.Payload.OrderId}",
            reason,
            metadata
        );

        await mediator.Send(pushCommand, cancellationToken);
    }

    private static string FormatPaymentFailureReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason)
            || string.Equals(reason, "Unknown failure", StringComparison.OrdinalIgnoreCase))
        {
            return "Payment could not be processed. Your card was declined or transaction timed out.";
        }

        var trimmed = reason.Trim();

        if (string.Equals(trimmed, "insufficient_funds", StringComparison.OrdinalIgnoreCase))
        {
            return "Your card has insufficient funds. Please try another payment method.";
        }

        if (string.Equals(trimmed, "card_declined", StringComparison.OrdinalIgnoreCase))
        {
            return "Your card was declined by the bank. Please try another card or payment method.";
        }

        if (string.Equals(trimmed, "expired_card", StringComparison.OrdinalIgnoreCase))
        {
            return "Your card has expired. Please use a different card or payment method.";
        }

        if (string.Equals(trimmed, "incorrect_cvc", StringComparison.OrdinalIgnoreCase))
        {
            return "The card security code (CVC) was incorrect. Please check your card details and try again.";
        }

        if (string.Equals(trimmed, "processing_error", StringComparison.OrdinalIgnoreCase))
        {
            return "A temporary error occurred while processing your payment. Please try again.";
        }

        if (IsMachineCode(trimmed))
        {
            return "Payment could not be processed. Please try again or choose another payment method.";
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
