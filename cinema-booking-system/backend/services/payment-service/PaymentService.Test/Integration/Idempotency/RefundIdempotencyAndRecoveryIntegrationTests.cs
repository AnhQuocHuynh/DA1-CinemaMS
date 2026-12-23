using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using PaymentService.Application.Contracts;
using PaymentService.Application.DTOs;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Infrastructure.BackgroundJobs;
using PaymentService.Infrastructure.Data;
using PaymentService.Infrastructure.Sagas;
using PaymentService.Presentation.Controllers;
using Xunit;

namespace PaymentService.Test.Integration.Idempotency;

[Collection("Integration Tests")]
public class RefundIdempotencyAndRecoveryIntegrationTests : IAsyncLifetime
{
    private readonly WebApplicationFactory<Program> _factory;
    private readonly RecordingPaymentGateway _fakeGateway;

    public RefundIdempotencyAndRecoveryIntegrationTests(CustomWebApplicationFactory baseFactory)
    {
        _fakeGateway = new RecordingPaymentGateway();
        _factory = baseFactory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IPaymentGatewayFactory>();
                services.AddSingleton<IPaymentGatewayFactory>(new FakeGatewayFactory(_fakeGateway));
            });
        });
    }

    public Task InitializeAsync()
    {
        _fakeGateway.Calls.Clear();
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
        db.Refunds.RemoveRange(db.Refunds);
        db.Payments.RemoveRange(db.Payments);
        db.Set<PaymentSagaState>().RemoveRange(db.Set<PaymentSagaState>());
        await db.SaveChangesAsync();
    }

    private HttpClient CreateInternalClient()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Internal-Token", "local-dev-internal-token");
        return client;
    }

    private async Task WaitForSagaStateAsync(Guid correlationId, string expectedState, TimeSpan timeout)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline)
        {
            using var scope = _factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var saga = await db.Set<PaymentSagaState>()
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.CorrelationId == correlationId);

            if (saga?.CurrentState == expectedState)
                return;

            await Task.Delay(250);
        }

        throw new TimeoutException($"Saga {correlationId} did not reach state '{expectedState}' within {timeout}");
    }

    private async Task<Payment> SeedCompletedOnlinePaymentWithSagaAsync(long orderId, decimal amount, PaymentMethod method, string txnId)
    {
        var payment = new Payment(orderId, 42, amount, "VND", method);
        payment.Complete(txnId, "{}");

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
        db.Payments.Add(payment);
        await db.SaveChangesAsync();

        var saga = new PaymentSagaState
        {
            CorrelationId = payment.SagaId,
            CurrentState = "Completed",
            PaymentId = payment.Id,
            OrderId = orderId,
            UserId = payment.UserId,
            Amount = amount,
            Currency = "VND",
            PaymentMethod = method.ToString(),
            TransactionId = txnId,
            CreatedAt = DateTime.UtcNow,
            CompletedAt = DateTime.UtcNow
        };
        db.Set<PaymentSagaState>().Add(saga);
        await db.SaveChangesAsync();

        return payment;
    }

    [Fact]
    public async Task ExecuteOrderRefund_Partial50PercentRetry_ShouldCallGatewayOnce_AndTransitionSagaToRefunded()
    {
        var payment = await SeedCompletedOnlinePaymentWithSagaAsync(8801, 200000m, PaymentMethod.STRIPE, "pi_8801");
        using var client = CreateInternalClient();
        var request = new ExecuteOrderRefundRequest(100000m, "50% window refund");

        var firstResponse = await client.PostAsJsonAsync($"/internal/payments/order/{payment.OrderId}/refund", request);
        var secondResponse = await client.PostAsJsonAsync($"/internal/payments/order/{payment.OrderId}/refund", request);

        firstResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        secondResponse.StatusCode.Should().Be(HttpStatusCode.OK);

        _fakeGateway.Calls.Should().ContainSingle();
        _fakeGateway.Calls.Single().IdempotencyKey.Should().Be("order-refund:8801");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var reloaded = await db.Payments.Include(p => p.Refunds).AsNoTracking().FirstAsync(p => p.Id == payment.Id);
            reloaded.Status.Should().Be(PaymentStatus.PARTIALLY_REFUNDED);
            reloaded.Refunds.Should().ContainSingle();
            var refund = reloaded.Refunds.Single();
            refund.Status.Should().Be(RefundStatus.PROCESSED);
            refund.IdempotencyKey.Should().Be("order-refund:8801");
            refund.GatewayRefundId.Should().Be("gw_ref_order-refund:8801");
        }

        await WaitForSagaStateAsync(payment.SagaId, "Refunded", TimeSpan.FromSeconds(15));
    }

    [Fact]
    public async Task ExecuteOrderRefund_ResumingApprovedInFlightRefund_ShouldReplaySameKeyAndFinalize()
    {
        var payment = await SeedCompletedOnlinePaymentWithSagaAsync(8802, 180000m, PaymentMethod.STRIPE, "pi_8802");

        // Simulate Phase 1 committed before crash/DB error on Phase 2
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var trackedPayment = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment.Id);
            var inFlight = trackedPayment.AddRefund(180000m, "Order cancelled", "order-refund:8802");
            inFlight.Approve();
            await db.SaveChangesAsync();
        }

        using var client = CreateInternalClient();
        var response = await client.PostAsJsonAsync(
            $"/internal/payments/order/{payment.OrderId}/refund",
            new ExecuteOrderRefundRequest(180000m, "Retry after crash"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        _fakeGateway.Calls.Should().ContainSingle();
        _fakeGateway.Calls.Single().IdempotencyKey.Should().Be("order-refund:8802");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var reloaded = await db.Payments.Include(p => p.Refunds).AsNoTracking().FirstAsync(p => p.Id == payment.Id);
            reloaded.Status.Should().Be(PaymentStatus.REFUNDED);
            reloaded.Refunds.Should().ContainSingle();
            var refund = reloaded.Refunds.Single();
            refund.Status.Should().Be(RefundStatus.PROCESSED);
            refund.GatewayRefundId.Should().Be("gw_ref_order-refund:8802");
        }

        await WaitForSagaStateAsync(payment.SagaId, "Refunded", TimeSpan.FromSeconds(15));
    }

    [Fact]
    public async Task RefundRecoveryWorker_ShouldRecoverStuckApprovedRefund_AndTransitionSagaToRefunded()
    {
        var payment = await SeedCompletedOnlinePaymentWithSagaAsync(8803, 150000m, PaymentMethod.PAYPAL, "CAP_8803");
        long refundId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var trackedPayment = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment.Id);
            var inFlight = trackedPayment.AddRefund(150000m, "Crash after gateway", "order-refund:8803");
            inFlight.Approve();
            await db.SaveChangesAsync();
            refundId = inFlight.Id;

            // Backdate updated_at so the recovery worker treats it as stuck (> 2 minutes)
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE refunds SET updated_at = {DateTime.UtcNow.AddMinutes(-5)} WHERE id = {refundId}");
        }

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                { "Payment:RefundRecoveryIntervalSeconds", "60" },
                { "Payment:RefundStuckThresholdMinutes", "2" }
            })
            .Build();

        var worker = new RefundRecoveryWorker(
            _factory.Services.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<RefundRecoveryWorker>.Instance,
            config);

        var recoveredCount = await worker.ProcessStuckRefundsAsync();

        recoveredCount.Should().Be(1);
        _fakeGateway.Calls.Should().ContainSingle();
        _fakeGateway.Calls.Single().IdempotencyKey.Should().Be("order-refund:8803");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var reloaded = await db.Payments.Include(p => p.Refunds).AsNoTracking().FirstAsync(p => p.Id == payment.Id);
            reloaded.Status.Should().Be(PaymentStatus.REFUNDED);
            var refund = reloaded.Refunds.Single(r => r.Id == refundId);
            refund.Status.Should().Be(RefundStatus.PROCESSED);
            refund.GatewayRefundId.Should().Be("gw_ref_order-refund:8803");
        }

        await WaitForSagaStateAsync(payment.SagaId, "Refunded", TimeSpan.FromSeconds(15));
    }

    [Fact]
    public async Task RefundsTable_ShouldEnforceUniqueNonNullIdempotencyKey_AndAllowMultipleNulls()
    {
        var payment = await SeedCompletedOnlinePaymentWithSagaAsync(8804, 500000m, PaymentMethod.STRIPE, "pi_8804");

        // Multiple NULL idempotency keys should be allowed
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var tracked = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment.Id);
            tracked.AddRefund(100000m, "Manual 1");
            tracked.AddRefund(100000m, "Manual 2");
            await db.SaveChangesAsync();
        }

        // Duplicate non-null idempotency key should violate unique index
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var tracked = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment.Id);
            tracked.AddRefund(50000m, "Keyed 1", "dup-key:8804");
            await db.SaveChangesAsync();
        }

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            var tracked = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment.Id);
            tracked.AddRefund(50000m, "Keyed 2", "dup-key:8804");
            var act = async () => await db.SaveChangesAsync();
            await act.Should().ThrowAsync<DbUpdateException>();
        }
    }

    private sealed record GatewayRefundCall(string TransactionId, decimal Amount, string Currency, string? IdempotencyKey);

    private sealed class FakeGatewayFactory : IPaymentGatewayFactory
    {
        private readonly IPaymentGateway _gateway;

        public FakeGatewayFactory(IPaymentGateway gateway)
        {
            _gateway = gateway;
        }

        public IPaymentGateway GetGateway(PaymentMethod method) => _gateway;
    }

    private sealed class RecordingPaymentGateway : IPaymentGateway
    {
        public ConcurrentQueue<GatewayRefundCall> Calls { get; } = new();

        public Task<PaymentInitiationResult> InitiateAsync(PaymentRequest request)
            => Task.FromResult(new PaymentInitiationResult(true, "https://example.test/pay", null, "sess_test"));

        public Task<PaymentVerificationResult> VerifyCallbackAsync(IDictionary<string, string> parameters)
            => Task.FromResult(new PaymentVerificationResult(true, "txn_test", "{}", null));

        public Task<RefundResult> RefundAsync(
            string transactionId,
            decimal amount,
            string currency,
            string? idempotencyKey = null,
            CancellationToken cancellationToken = default)
        {
            Calls.Enqueue(new GatewayRefundCall(transactionId, amount, currency, idempotencyKey));
            return Task.FromResult(new RefundResult(true, null, $"gw_ref_{idempotencyKey ?? transactionId}"));
        }

        public Task<string> GetExistingSessionUrlAsync(string gatewaySessionId, CancellationToken ct = default)
            => Task.FromResult("https://example.test/pay");
    }
}
