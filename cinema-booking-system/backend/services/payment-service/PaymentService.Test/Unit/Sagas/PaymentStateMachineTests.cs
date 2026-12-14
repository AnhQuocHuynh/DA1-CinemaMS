using System;
using System.Linq;
using System.Threading.Tasks;
using MassTransit;
using MassTransit.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Application.Contracts;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using PaymentService.Infrastructure.Sagas;
using Xunit;

namespace PaymentService.Test.Unit.Sagas;

/// <summary>
/// Unit tests for PaymentStateMachine using MassTransit's in-memory test harness.
/// 
/// The harness runs the full state machine in-process with no external dependencies,
/// verifying state transitions and published events without RabbitMQ or PostgreSQL.
/// </summary>
public class PaymentStateMachineTests : IAsyncLifetime
{
    private readonly ITestHarness _harness;
    private readonly ISagaStateMachineTestHarness<PaymentStateMachine, PaymentSagaState> _sagaHarness;

    public PaymentStateMachineTests()
    {
        var services = new ServiceCollection();

        services.AddMassTransitTestHarness(x =>
        {
            x.AddSagaStateMachine<PaymentStateMachine, PaymentSagaState>()
                .InMemoryRepository();
        });

        services.AddSingleton(typeof(ILogger<>), typeof(NullLogger<>));

        var provider = services.BuildServiceProvider();

        _harness = provider.GetRequiredService<ITestHarness>();
        _sagaHarness = _harness.GetSagaStateMachineHarness<PaymentStateMachine, PaymentSagaState>();
    }

    public async Task InitializeAsync() => await _harness.Start();

    public async Task DisposeAsync() => await _harness.Stop();

    private static Guid NewCorrelation() => Guid.NewGuid();

    // ── Initial → Pending ─────────────────────────────────────────────────────

    [Fact]
    public async Task PaymentInitiated_ShouldTransitionSagaToPending()
    {
        // Arrange
        var correlationId = NewCorrelation();

        // Act
        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1001,
            OrderId = 2001,
            UserId = 42,
            Amount = 180000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });

        // Assert — saga instance exists and is in Pending state
        await AssertSagaInState(correlationId, "Pending");
    }

    // ── Pending → Pending (gateway switch) ────────────────────────────────────

    [Fact]
    public async Task PaymentInitiated_WhenAlreadyInPending_ShouldUpdatePaymentMethodAndRemainPending()
    {
        // Arrange — initial initiation with PAYPAL
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1007,
            OrderId = 2007,
            UserId = 42,
            Amount = 180000m,
            Currency = "VND",
            PaymentMethod = "PAYPAL"
        });

        await AssertSagaInState(correlationId, "Pending");

        // Act — user switches payment method to STRIPE
        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1007,
            OrderId = 2007,
            UserId = 42,
            Amount = 180000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });

        await Task.Delay(50);

        // Assert — saga stays in Pending and updates PaymentMethod to STRIPE
        await AssertSagaInState(correlationId, "Pending");
        var sagaInstance = _sagaHarness.Sagas.Contains(correlationId);
        Assert.NotNull(sagaInstance);
        Assert.Equal("STRIPE", sagaInstance.PaymentMethod);
    }

    // ── Created → Finalized (10-minute expiration) ────────────────────────────

    [Fact]
    public async Task PaymentSlotExpired_WhenCreated_ShouldPublishOrderExpiredWith10MinuteReason()
    {
        // Arrange
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new OrderSlotReserved
        {
            CorrelationId = correlationId,
            PaymentId = 1008,
            OrderId = 2008,
            UserId = 42,
            Amount = 120000m,
            Currency = "VND"
        });

        await AssertSagaInState(correlationId, "Created");
        await Task.Delay(50);

        // Act
        await _harness.Bus.Publish(new PaymentSlotExpired
        {
            CorrelationId = correlationId
        });

        // Assert — OrderExpired published with 10-minute timeout reason
        await Task.Delay(50);
        Assert.True(await _harness.Published.Any<EventEnvelope<OrderExpired>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.Reason == "Payment initiation timed out (10 minutes)"));
    }

    // ── Pending → Finalized (35-minute abandoned payment expiration) ──────────

    [Fact]
    public async Task PaymentSlotExpired_WhenPending_ShouldPublishOrderExpiredWith35MinuteReason()
    {
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1009,
            OrderId = 2009,
            UserId = 42,
            Amount = 140000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });

        await AssertSagaInState(correlationId, "Pending");
        await Task.Delay(50);

        await _harness.Bus.Publish(new PaymentSlotExpired
        {
            CorrelationId = correlationId
        });

        await Task.Delay(50);
        await AssertSagaInState(correlationId, "Final");
        Assert.True(await _harness.Published.Any<EventEnvelope<OrderExpired>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.OrderId == 2009 &&
                 m.Context.Message.Payload.Reason == "Pending payment timed out (35 minutes)"));
    }

    [Fact]
    public async Task GatewayCallbackSucceeded_WhenAlreadyFinalizedExpired_ShouldNotPublishPaymentCompleted()
    {
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1010,
            OrderId = 2010,
            UserId = 42,
            Amount = 140000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });

        await AssertSagaInState(correlationId, "Pending");
        await Task.Delay(50);

        await _harness.Bus.Publish(new PaymentSlotExpired { CorrelationId = correlationId });
        await AssertSagaInState(correlationId, "Final");
        await Task.Delay(50);

        await _harness.Bus.Publish(new GatewayCallbackReceived
        {
            CorrelationId = correlationId,
            PaymentMethod = "STRIPE",
            IsSuccess = true,
            TransactionId = "pi_late_after_expire"
        });

        await Task.Delay(50);
        Assert.False(await _harness.Published.Any<EventEnvelope<PaymentCompleted>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId));
    }

    // ── Pending → Completed (success callback) ────────────────────────────────

    [Fact]
    public async Task GatewayCallbackSucceeded_ShouldTransitionToCompleted_AndPublishPaymentCompleted()
    {
        // Arrange
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1002,
            OrderId = 2002,
            UserId = 42,
            Amount = 90000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });

        await Task.Delay(50); // Allow saga to process PaymentInitiated

        // Act
        await _harness.Bus.Publish(new GatewayCallbackReceived
        {
            CorrelationId = correlationId,
            PaymentMethod = "STRIPE",
            IsSuccess = true,
            TransactionId = "pi_test123",
            RawResponse = "{}"
        });

        // Assert — state = Completed
        await AssertSagaInState(correlationId, "Completed");

        // Assert — PaymentCompleted was published
        Assert.True(await _harness.Published.Any<EventEnvelope<PaymentCompleted>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.TransactionId == "pi_test123"));
    }

    // ── Pending → Failed (failure callback) ───────────────────────────────────

    [Fact]
    public async Task GatewayCallbackFailed_ShouldTransitionToFailed_AndPublishPaymentFailed()
    {
        // Arrange
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1003,
            OrderId = 2003,
            UserId = 42,
            Amount = 70000m,
            Currency = "VND",
            PaymentMethod = "PAYPAL"
        });

        await Task.Delay(50);

        // Act
        await _harness.Bus.Publish(new GatewayCallbackReceived
        {
            CorrelationId = correlationId,
            PaymentMethod = "PAYPAL",
            IsSuccess = false,
            ErrorMessage = "insufficient_funds"
        });

        // Assert — state = Failed
        await AssertSagaInState(correlationId, "Failed");

        // Assert — PaymentFailed was published with the correct reason
        Assert.True(await _harness.Published.Any<EventEnvelope<PaymentFailed>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.Reason == "insufficient_funds"));
    }

    // ── Initial/Created → Completed (cash instant settlement) ────────────────

    [Fact]
    public async Task PaymentInitiated_Cash_ShouldTransitionDirectlyToCompleted_AndPublishPaymentCompleted()
    {
        // Arrange
        var correlationId = NewCorrelation();

        // Act — staff initiates cash payment at counter
        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1004,
            OrderId = 2004,
            UserId = 42,
            Amount = 60000m,
            Currency = "VND",
            PaymentMethod = "CASH",
            TransactionId = "CASH-2004-20261010"
        });

        // Assert — state transitions directly to Completed without waiting for manual confirmation
        await AssertSagaInState(correlationId, "Completed");

        // Assert — PaymentCompleted was published immediately with preserved UserId and TransactionId
        Assert.True(await _harness.Published.Any<EventEnvelope<PaymentCompleted>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.PaymentMethod == "CASH" &&
                 m.Context.Message.Payload.TransactionId == "CASH-2004-20261010"));
    }

    // ── Completed → Refunded ──────────────────────────────────────────────────

    [Fact]
    public async Task RefundRequested_WhenCompleted_ShouldTransitionToRefunded_AndPublishPaymentRefunded()
    {
        // Arrange — complete a saga first
        var correlationId = NewCorrelation();

        await _harness.Bus.Publish(new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1005,
            OrderId = 2005,
            UserId = 42,
            Amount = 150000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        });
        await Task.Delay(50);

        await _harness.Bus.Publish(new GatewayCallbackReceived
        {
            CorrelationId = correlationId,
            PaymentMethod = "STRIPE",
            IsSuccess = true,
            TransactionId = "pi_refund_test"
        });
        await Task.Delay(50);

        // Act — request refund
        await _harness.Bus.Publish(new RefundRequested
        {
            CorrelationId = correlationId,
            PaymentId = 1005,
            Amount = 150000m,
            Reason = "Customer changed mind"
        });

        // Assert — state = Refunded
        await AssertSagaInState(correlationId, "Refunded");

        // Assert — PaymentRefunded published
        Assert.True(await _harness.Published.Any<EventEnvelope<PaymentRefunded>>(
            m => m.Context.Message.Payload.CorrelationId == correlationId &&
                 m.Context.Message.Payload.Reason == "Customer changed mind"));
    }

    [Fact]
    public async Task RefundRequested_WhenAlreadyRecordedOnPartiallyRefundedPayment_ShouldNotDuplicateRefundRow_AndShouldSupportSecondPartialRefund()
    {
        // Arrange — dedicated harness with mocked IPaymentRepository
        var payment = new Payment(2050, 42, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_partial_2050", "{}");

        var paymentRepoMock = new Mock<IPaymentRepository>();
        paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var services = new ServiceCollection();
        services.AddSingleton(typeof(ILogger<>), typeof(NullLogger<>));
        services.AddSingleton(paymentRepoMock.Object);
        services.AddMassTransitTestHarness(x =>
        {
            x.AddSagaStateMachine<PaymentStateMachine, PaymentSagaState>()
                .InMemoryRepository();
        });

        await using var provider = services.BuildServiceProvider(true);
        var harness = provider.GetRequiredService<ITestHarness>();
        var sagaHarness = harness.GetSagaStateMachineHarness<PaymentStateMachine, PaymentSagaState>();

        await harness.Start();
        try
        {
            await harness.Bus.Publish(new PaymentInitiated
            {
                CorrelationId = payment.SagaId,
                PaymentId = payment.Id,
                OrderId = payment.OrderId,
                UserId = payment.UserId,
                Amount = payment.Amount,
                Currency = payment.Currency,
                PaymentMethod = "STRIPE"
            });
            await Task.Delay(50);

            await harness.Bus.Publish(new GatewayCallbackReceived
            {
                CorrelationId = payment.SagaId,
                PaymentMethod = "STRIPE",
                IsSuccess = true,
                TransactionId = "pi_partial_2050"
            });
            await Task.Delay(50);

            // Simulate handler recording first 50% partial refund (100k)
            var firstRefund = payment.AddRefund(100000m, "First 50%");
            firstRefund.Approve();
            firstRefund.Process();
            payment.MarkAsRefunded();
            Assert.Equal(PaymentStatus.PARTIALLY_REFUNDED, payment.Status);

            // Act 1 — publish RefundRequested with RefundAlreadyRecorded = true
            await harness.Bus.Publish(new RefundRequested
            {
                CorrelationId = payment.SagaId,
                PaymentId = payment.Id,
                Amount = 100000m,
                Reason = "First 50%",
                RefundAlreadyRecorded = true
            });

            var deadline = DateTime.UtcNow.AddSeconds(3);
            while (DateTime.UtcNow < deadline)
            {
                if (sagaHarness.Sagas.Select(s => s.CorrelationId == payment.SagaId && s.CurrentState == "Refunded").Any())
                    break;
                await Task.Delay(50);
            }

            Assert.Single(payment.Refunds);
            Assert.True(await harness.Published.Any<EventEnvelope<PaymentRefunded>>(
                m => m.Context.Message.Payload.CorrelationId == payment.SagaId &&
                     m.Context.Message.Payload.RefundAmount == 100000m));

            // Act 2 — handler records second 50% refund while saga is already in Refunded
            var secondRefund = payment.AddRefund(100000m, "Remaining 50%");
            secondRefund.Approve();
            secondRefund.Process();
            payment.MarkAsRefunded();

            await harness.Bus.Publish(new RefundRequested
            {
                CorrelationId = payment.SagaId,
                PaymentId = payment.Id,
                Amount = 100000m,
                Reason = "Remaining 50%",
                RefundAlreadyRecorded = true
            });

            await Task.Delay(100);

            Assert.Equal(2, payment.Refunds.Count);
            Assert.True(await harness.Published.Any<EventEnvelope<PaymentRefunded>>(
                m => m.Context.Message.Payload.CorrelationId == payment.SagaId &&
                     m.Context.Message.Payload.RefundAmount == 100000m &&
                     m.Context.Message.Payload.Reason == "Remaining 50%"));
        }
        finally
        {
            await harness.Stop();
        }
    }

    // ── Duplicate PaymentInitiated — idempotent ───────────────────────────────

    [Fact]
    public async Task DuplicatePaymentInitiated_ShouldNotCreateDuplicateSagaInstances()
    {
        // Arrange
        var correlationId = NewCorrelation();

        var initiated = new PaymentInitiated
        {
            CorrelationId = correlationId,
            PaymentId = 1006,
            OrderId = 2006,
            UserId = 42,
            Amount = 80000m,
            Currency = "VND",
            PaymentMethod = "STRIPE"
        };

        // Act — publish twice
        await _harness.Bus.Publish(initiated);
        await _harness.Bus.Publish(initiated);

        await Task.Delay(100);

        // Assert — only one saga instance exists
        var instances = _sagaHarness.Sagas.Select(s => s.CorrelationId == correlationId).ToList();
        Assert.Single(instances);
    }

    // ── Callback on non-existent saga ─────────────────────────────────────────

    [Fact]
    public async Task GatewayCallback_ForUnknownCorrelationId_ShouldNotPublishEvent()
    {
        // Arrange — use a random CorrelationId that was never initiated
        var unknownCorrelationId = Guid.NewGuid();

        // Act
        await _harness.Bus.Publish(new GatewayCallbackReceived
        {
            CorrelationId = unknownCorrelationId,
            PaymentMethod = "STRIPE",
            IsSuccess = true,
            TransactionId = "pi_orphan"
        });

        await Task.Delay(100);

        // Assert — no PaymentCompleted published for an unknown saga
        Assert.False(await _harness.Published.Any<EventEnvelope<PaymentCompleted>>(
            m => m.Context.Message.Payload.CorrelationId == unknownCorrelationId));
    }

    // ── Helper ────────────────────────────────────────────────────────────────

    private async Task AssertSagaInState(Guid correlationId, string expectedState, int timeoutMs = 3000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            // Query the in-memory saga repository directly
            var instances = _sagaHarness.Sagas
                .Select(s => s.CorrelationId == correlationId && s.CurrentState == expectedState)
                .ToList();
            if (instances.Count > 0)
                return;
            await Task.Delay(50);
        }
        Assert.Fail($"Saga {correlationId} did not reach state '{expectedState}' within {timeoutMs}ms.");
    }
}
