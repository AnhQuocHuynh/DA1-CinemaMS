using System;
using System.Linq;
using System.Threading.Tasks;
using MassTransit;
using Microsoft.Extensions.Logging;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using PaymentService.Application.Contracts;

namespace PaymentService.Infrastructure.Sagas;

/// <summary>
/// MassTransit State Machine Saga for the Payment lifecycle.
///
/// State transitions:
///   Initial ──[PaymentInitiated]──► Pending
///   Pending ──[PaymentInitiated (gateway switch)]──► Pending
///   Pending ──[GatewayCallbackReceived (success)]──► Completed
///   Pending ──[GatewayCallbackReceived (failure)]──► Failed
///   Pending ──[CashPaymentConfirmed]──────────────► Completed
///   Completed ──[RefundRequested]─────────────────► Refunded
///
/// The saga is persisted in PostgreSQL via EF Core (payment_saga_states table).
/// All integration event publishing happens inside saga transitions, protected by
/// the EF Core transactional outbox — events are only dispatched after the DB commit.
/// </summary>
public class PaymentStateMachine : MassTransitStateMachine<PaymentSagaState>
{
    private readonly ILogger<PaymentStateMachine> _logger;

    // ── States ─────────────────────────────────────────────────────────────────
    public State Created { get; private set; } = null!;
    public State Pending { get; private set; } = null!;
    public State Completed { get; private set; } = null!;
    public State Failed { get; private set; } = null!;
    public State Refunded { get; private set; } = null!;

    // ── Events ─────────────────────────────────────────────────────────────────
    public Event<OrderSlotReserved> OrderSlotReservedEvent { get; private set; } = null!;
    public Event<PaymentInitiated> PaymentInitiatedEvent { get; private set; } = null!;
    public Event<GatewayCallbackReceived> GatewayCallbackReceivedEvent { get; private set; } = null!;
    public Event<CashPaymentConfirmed> CashPaymentConfirmedEvent { get; private set; } = null!;
    public Event<RefundRequested> RefundRequestedEvent { get; private set; } = null!;
    public Event<PaymentSlotExpired> PaymentSlotExpiredEvent { get; private set; } = null!;

    public PaymentStateMachine(ILogger<PaymentStateMachine> logger)
    {
        _logger = logger;

        // ── State column mapping ────────────────────────────────────────────────
        InstanceState(s => s.CurrentState);

        // ── Event correlation definitions (MassTransit v8 syntax) ──────────────
        // All events carry CorrelationId (= Payment.SagaId) as the saga key
        Event(() => OrderSlotReservedEvent, x => x.CorrelateById(m => m.Message.CorrelationId));
        Event(() => PaymentInitiatedEvent, x => x.CorrelateById(m => m.Message.CorrelationId));
        Event(() => GatewayCallbackReceivedEvent, x => x.CorrelateById(m => m.Message.CorrelationId));
        Event(() => CashPaymentConfirmedEvent, x => x.CorrelateById(m => m.Message.CorrelationId));
        Event(() => RefundRequestedEvent, x => x.CorrelateById(m => m.Message.CorrelationId));
        Event(() => PaymentSlotExpiredEvent, x => x.CorrelateById(m => m.Message.CorrelationId));

        // ── Transitions ─────────────────────────────────────────────────────────

        Initially(
            When(OrderSlotReservedEvent)
                .Then(OnOrderSlotReserved)
                .TransitionTo(Created),

            When(PaymentInitiatedEvent)
                .Then(OnPaymentInitiated)
                .IfElse(ctx => ctx.Message.PaymentMethod == "CASH",
                    cash => cash
                        .ThenAsync(OnCashPaymentInitiated)
                        .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentCompleted>>(new EventEnvelope<PaymentCompleted>
                        {
                            EventType = "payment.completed",
                            Source = "payment-service",
                            Payload = new PaymentCompleted
                            {
                                CorrelationId = ctx.Saga.CorrelationId,
                                PaymentId = ctx.Saga.PaymentId,
                                OrderId = ctx.Saga.OrderId,
                                UserId = ctx.Saga.UserId,
                                Amount = ctx.Saga.Amount,
                                Currency = ctx.Saga.Currency,
                                TransactionId = ctx.Saga.TransactionId ?? string.Empty,
                                PaymentMethod = ctx.Saga.PaymentMethod,
                                PaidAt = ctx.Saga.CompletedAt ?? DateTime.UtcNow
                            }
                        }))
                        .TransitionTo(Completed),
                    other => other
                        .TransitionTo(Pending)));

        During(Created,
            When(PaymentInitiatedEvent)
                .Then(OnPaymentInitiated)
                .IfElse(ctx => ctx.Message.PaymentMethod == "CASH",
                    cash => cash
                        .ThenAsync(OnCashPaymentInitiated)
                        .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentCompleted>>(new EventEnvelope<PaymentCompleted>
                        {
                            EventType = "payment.completed",
                            Source = "payment-service",
                            Payload = new PaymentCompleted
                            {
                                CorrelationId = ctx.Saga.CorrelationId,
                                PaymentId = ctx.Saga.PaymentId,
                                OrderId = ctx.Saga.OrderId,
                                UserId = ctx.Saga.UserId,
                                Amount = ctx.Saga.Amount,
                                Currency = ctx.Saga.Currency,
                                TransactionId = ctx.Saga.TransactionId ?? string.Empty,
                                PaymentMethod = ctx.Saga.PaymentMethod,
                                PaidAt = ctx.Saga.CompletedAt ?? DateTime.UtcNow
                            }
                        }))
                        .TransitionTo(Completed),
                    other => other
                        .TransitionTo(Pending)),

            When(PaymentSlotExpiredEvent)
                .ThenAsync(OnPaymentExpired)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<OrderExpired>>(new EventEnvelope<OrderExpired>
                {
                    EventType = "order.expired",
                    Source = "payment-service",
                    Payload = new OrderExpired
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        Reason = "Payment initiation timed out (10 minutes)"
                    }
                }))
                .Finalize());

        // Pending → Completed (gateway success) or Failed (gateway failure) or Pending (gateway switch)
        During(Pending,
            When(PaymentInitiatedEvent)
                .Then(OnPaymentInitiated)
                .TransitionTo(Pending),

            When(GatewayCallbackReceivedEvent, ctx => ctx.Message.IsSuccess)
                .ThenAsync(OnPaymentSucceeded)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentCompleted>>(new EventEnvelope<PaymentCompleted>
                {
                    EventType = "payment.completed",
                    Source = "payment-service",
                    Payload = new PaymentCompleted
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        Amount = ctx.Saga.Amount,
                        Currency = ctx.Saga.Currency,
                        TransactionId = ctx.Saga.TransactionId ?? string.Empty,
                        PaymentMethod = ctx.Saga.PaymentMethod,
                        PaidAt = ctx.Saga.CompletedAt ?? DateTime.UtcNow
                    }
                }))
                .TransitionTo(Completed),

            When(GatewayCallbackReceivedEvent, ctx => !ctx.Message.IsSuccess)
                .ThenAsync(OnPaymentFailed)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentFailed>>(new EventEnvelope<PaymentFailed>
                {
                    EventType = "payment.failed",
                    Source = "payment-service",
                    Payload = new PaymentFailed
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        Reason = ctx.Saga.FailureReason ?? "Unknown failure",
                        Currency = ctx.Saga.Currency
                    }
                }))
                .TransitionTo(Failed),

            When(CashPaymentConfirmedEvent)
                .ThenAsync(OnCashPaymentConfirmed)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentCompleted>>(new EventEnvelope<PaymentCompleted>
                {
                    EventType = "payment.completed",
                    Source = "payment-service",
                    Payload = new PaymentCompleted
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        Amount = ctx.Saga.Amount,
                        Currency = ctx.Saga.Currency,
                        TransactionId = ctx.Saga.TransactionId ?? string.Empty,
                        PaymentMethod = ctx.Saga.PaymentMethod,
                        PaidAt = ctx.Saga.CompletedAt ?? DateTime.UtcNow
                    }
                }))
                .TransitionTo(Completed),

            When(PaymentSlotExpiredEvent)
                .ThenAsync(OnPaymentExpired)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<OrderExpired>>(new EventEnvelope<OrderExpired>
                {
                    EventType = "order.expired",
                    Source = "payment-service",
                    Payload = new OrderExpired
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        Reason = "Pending payment timed out (35 minutes)"
                    }
                }))
                .Finalize());

        During(Final,
            When(GatewayCallbackReceivedEvent, ctx => ctx.Message.IsSuccess)
                .ThenAsync(OnLatePaymentSucceededAfterExpiration));

        // Completed → Refunded
        During(Completed,
            When(RefundRequestedEvent)
                .ThenAsync(OnRefundRequested)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentRefunded>>(new EventEnvelope<PaymentRefunded>
                {
                    EventType = "payment.refunded",
                    Source = "payment-service",
                    Payload = new PaymentRefunded
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        RefundAmount = ctx.Message.Amount,
                        Reason = ctx.Message.Reason,
                        Currency = ctx.Saga.Currency
                    }
                }))
                .TransitionTo(Refunded));

        // Subsequent partial refunds when saga is already in Refunded
        During(Refunded,
            When(RefundRequestedEvent)
                .ThenAsync(OnRefundRequested)
                .PublishAsync(ctx => ctx.Init<EventEnvelope<PaymentRefunded>>(new EventEnvelope<PaymentRefunded>
                {
                    EventType = "payment.refunded",
                    Source = "payment-service",
                    Payload = new PaymentRefunded
                    {
                        CorrelationId = ctx.Saga.CorrelationId,
                        PaymentId = ctx.Saga.PaymentId,
                        OrderId = ctx.Saga.OrderId,
                        UserId = ctx.Saga.UserId,
                        RefundAmount = ctx.Message.Amount,
                        Reason = ctx.Message.Reason,
                        Currency = ctx.Saga.Currency
                    }
                })));
    }

    // ── Handlers ───────────────────────────────────────────────────────────────

    private void OnOrderSlotReserved(BehaviorContext<PaymentSagaState, OrderSlotReserved> ctx)
    {
        var msg = ctx.Message;
        ctx.Saga.PaymentId = msg.PaymentId;
        ctx.Saga.OrderId = msg.OrderId;
        ctx.Saga.UserId = msg.UserId;
        ctx.Saga.Amount = msg.Amount;
        ctx.Saga.Currency = msg.Currency;
        ctx.Saga.CreatedAt = DateTime.UtcNow;

        _logger.LogInformation(
            "Saga {CorrelationId}: OrderSlotReserved — PaymentId={PaymentId}, OrderId={OrderId}, Amount={Amount}",
            ctx.Saga.CorrelationId, msg.PaymentId, msg.OrderId, msg.Amount);
    }

    private async Task OnPaymentExpired(BehaviorContext<PaymentSagaState, PaymentSlotExpired> ctx)
    {
        ctx.TryGetPayload<IServiceProvider>(out var sp);
        var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;
        var uow = sp?.GetService(typeof(IUnitOfWork)) as IUnitOfWork;

        if (repository != null)
        {
            var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
            if (payment != null && (payment.Status == PaymentStatus.CREATED || payment.Status == PaymentStatus.PENDING))
            {
                payment.Expire();
                if (uow != null)
                    await uow.SaveChangesAsync();
            }
        }

        _logger.LogWarning(
            "Saga {CorrelationId}: Payment {PaymentId} for Order {OrderId} expired after timeout",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, ctx.Saga.OrderId);
    }

    private async Task OnLatePaymentSucceededAfterExpiration(BehaviorContext<PaymentSagaState, GatewayCallbackReceived> ctx)
    {
        var msg = ctx.Message;
        _logger.LogError(
            "ALERT: Late gateway success callback received after expiration for Saga {CorrelationId}, PaymentId={PaymentId}, OrderId={OrderId}, Method={Method}, TransactionId={TxId}, Amount={Amount}",
            ctx.Saga.CorrelationId,
            ctx.Saga.PaymentId,
            ctx.Saga.OrderId,
            msg.PaymentMethod,
            msg.TransactionId,
            ctx.Saga.Amount);

        if (string.IsNullOrWhiteSpace(msg.TransactionId) || !Enum.TryParse<PaymentMethod>(msg.PaymentMethod, true, out var method))
        {
            return;
        }

        ctx.TryGetPayload<IServiceProvider>(out var sp);
        if (sp?.GetService(typeof(IPaymentGatewayFactory)) is not IPaymentGatewayFactory gatewayFactory)
        {
            return;
        }

        try
        {
            var gateway = gatewayFactory.GetGateway(method);
            var idempotencyKey = $"late-expired-refund:{ctx.Saga.OrderId}:{msg.TransactionId}";
            var refundResult = await gateway.RefundAsync(msg.TransactionId, ctx.Saga.Amount, ctx.Saga.Currency, idempotencyKey);
            if (refundResult.IsSuccess)
            {
                _logger.LogInformation(
                    "Auto-refunded late payment after expiration for OrderId={OrderId}, TransactionId={TxId}",
                    ctx.Saga.OrderId,
                    msg.TransactionId);
            }
            else
            {
                _logger.LogError(
                    "Auto-refund failed for late expired payment OrderId={OrderId}, TransactionId={TxId}: {Error}",
                    ctx.Saga.OrderId,
                    msg.TransactionId,
                    refundResult.ErrorMessage);
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(
                ex,
                "Exception while auto-refunding late expired payment OrderId={OrderId}, TransactionId={TxId}",
                ctx.Saga.OrderId,
                msg.TransactionId);
        }
    }

    private void OnPaymentInitiated(BehaviorContext<PaymentSagaState, PaymentInitiated> ctx)
    {
        var msg = ctx.Message;
        ctx.Saga.PaymentId = msg.PaymentId;
        ctx.Saga.OrderId = msg.OrderId;
        ctx.Saga.UserId = msg.UserId;
        ctx.Saga.Amount = msg.Amount;
        ctx.Saga.Currency = msg.Currency;
        ctx.Saga.PaymentMethod = msg.PaymentMethod;
        ctx.Saga.CreatedAt = DateTime.UtcNow;

        _logger.LogInformation(
            "Saga {CorrelationId}: PaymentInitiated — PaymentId={PaymentId}, OrderId={OrderId}, Method={Method}",
            ctx.Saga.CorrelationId, msg.PaymentId, msg.OrderId, msg.PaymentMethod);
    }

    private async Task OnPaymentSucceeded(BehaviorContext<PaymentSagaState, GatewayCallbackReceived> ctx)
    {
        var msg = ctx.Message;
        ctx.Saga.TransactionId = msg.TransactionId;
        ctx.Saga.CompletedAt = DateTime.UtcNow;

        // Update domain Payment entity (via service locator — avoids constructor injection issues in saga)
        ctx.TryGetPayload<IServiceProvider>(out var sp);
        var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;

        if (repository != null)
        {
            var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
            if (payment != null && payment.Status == PaymentStatus.PENDING)
                payment.Complete(msg.TransactionId ?? "N/A", msg.RawResponse);
        }

        _logger.LogInformation(
            "Saga {CorrelationId}: Payment {PaymentId} completed. TransactionId={TxId}",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, msg.TransactionId);
    }

    private async Task OnPaymentFailed(BehaviorContext<PaymentSagaState, GatewayCallbackReceived> ctx)
    {
        var msg = ctx.Message;
        ctx.Saga.FailureReason = msg.ErrorMessage;
        ctx.Saga.CompletedAt = DateTime.UtcNow;

        ctx.TryGetPayload<IServiceProvider>(out var sp);
        var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;

        if (repository != null)
        {
            var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
            if (payment != null && payment.Status == PaymentStatus.PENDING)
                payment.Fail(msg.ErrorMessage);
        }

        _logger.LogWarning(
            "Saga {CorrelationId}: Payment {PaymentId} failed. Reason={Reason}",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, msg.ErrorMessage);
    }

    private async Task OnCashPaymentInitiated(BehaviorContext<PaymentSagaState, PaymentInitiated> ctx)
    {
        var msg = ctx.Message;
        var cashTransactionId = msg.TransactionId ?? $"CASH-{ctx.Saga.OrderId}-{DateTime.UtcNow:yyyyMMddHHmmss}";
        ctx.Saga.TransactionId = cashTransactionId;
        ctx.Saga.CompletedAt = DateTime.UtcNow;

        ctx.TryGetPayload<IServiceProvider>(out var sp);
        var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;

        if (repository != null)
        {
            var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
            if (payment != null && payment.Status == PaymentStatus.PENDING)
                payment.Complete(cashTransactionId, "Cash collected at counter");
        }

        _logger.LogInformation(
            "Saga {CorrelationId}: Cash payment {PaymentId} for Order {OrderId} completed at counter. TransactionId={TxId}",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, ctx.Saga.OrderId, cashTransactionId);
    }

    private async Task OnCashPaymentConfirmed(BehaviorContext<PaymentSagaState, CashPaymentConfirmed> ctx)
    {
        var cashTransactionId = $"CASH-{ctx.Saga.PaymentId}-{DateTime.UtcNow:yyyyMMddHHmmss}";
        ctx.Saga.TransactionId = cashTransactionId;
        ctx.Saga.CompletedAt = DateTime.UtcNow;

        ctx.TryGetPayload<IServiceProvider>(out var sp);
        var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;

        if (repository != null)
        {
            var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
            if (payment != null && payment.Status == PaymentStatus.PENDING)
                payment.Complete(cashTransactionId, $"Cash confirmed by admin userId={ctx.Message.AdminUserId}");
        }

        _logger.LogInformation(
            "Saga {CorrelationId}: Cash payment {PaymentId} confirmed by admin {AdminId}",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, ctx.Message.AdminUserId);
    }

    private async Task OnRefundRequested(BehaviorContext<PaymentSagaState, RefundRequested> ctx)
    {
        if (!ctx.Message.RefundAlreadyRecorded)
        {
            ctx.TryGetPayload<IServiceProvider>(out var sp);
            var repository = sp?.GetService(typeof(IPaymentRepository)) as IPaymentRepository;

            if (repository != null)
            {
                var payment = await repository.GetByIdAsync(ctx.Saga.PaymentId);
                if (payment != null && (payment.Status == PaymentStatus.COMPLETED || payment.Status == PaymentStatus.PARTIALLY_REFUNDED))
                {
                    if (payment.GetCommittedRefundAmount() + ctx.Message.Amount <= payment.Amount)
                    {
                        payment.AddRefund(ctx.Message.Amount, ctx.Message.Reason);
                    }
                }
            }
        }

        _logger.LogInformation(
            "Saga {CorrelationId}: Refund requested for payment {PaymentId}, amount={Amount}, alreadyRecorded={AlreadyRecorded}",
            ctx.Saga.CorrelationId, ctx.Saga.PaymentId, ctx.Message.Amount, ctx.Message.RefundAlreadyRecorded);
    }
}
