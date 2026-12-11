using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Interfaces;

namespace PaymentService.Infrastructure.BackgroundJobs;

/// <summary>
/// Background worker that periodically scans for abandoned payment slots in CREATED status
/// (default 10 minutes) and abandoned initiated payments in PENDING status (default 35 minutes).
/// Uses atomic database row claims (ExecuteUpdateAsync) to safely coordinate across
/// multiple horizontal replicas without publishing duplicate expiration messages.
/// </summary>
public class PaymentSlotExpirationWorker : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<PaymentSlotExpirationWorker> _logger;
    private readonly TimeSpan _checkInterval;
    private readonly TimeSpan _slotTimeout;
    private readonly TimeSpan _pendingTimeout;

    public PaymentSlotExpirationWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<PaymentSlotExpirationWorker> logger,
        IConfiguration configuration)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        
        var intervalSeconds = configuration.GetValue("Payment:ExpirationCheckIntervalSeconds", 60);
        var timeoutMinutes = configuration.GetValue("Payment:SlotTimeoutMinutes", 10);
        var pendingTimeoutMinutes = configuration.GetValue("Payment:PendingTimeoutMinutes", 35);

        _checkInterval = TimeSpan.FromSeconds(Math.Max(5, intervalSeconds));
        _slotTimeout = TimeSpan.FromMinutes(Math.Max(1, timeoutMinutes));
        _pendingTimeout = TimeSpan.FromMinutes(Math.Max(1, pendingTimeoutMinutes));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "PaymentSlotExpirationWorker started with interval {Interval}, created timeout {SlotTimeout}, pending timeout {PendingTimeout}",
            _checkInterval, _slotTimeout, _pendingTimeout);

        using var timer = new PeriodicTimer(_checkInterval);

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await ProcessExpiredSlotsAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                // Graceful shutdown requested
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Unexpected error occurred during expired slot processing cycle");
            }
        }

        _logger.LogInformation("PaymentSlotExpirationWorker stopping");
    }

    public async Task<int> ProcessExpiredSlotsAsync(CancellationToken cancellationToken = default)
    {
        using var scope = _scopeFactory.CreateScope();
        var repository = scope.ServiceProvider.GetRequiredService<IPaymentRepository>();
        var publishEndpoint = scope.ServiceProvider.GetRequiredService<IPublishEndpoint>();

        var now = DateTime.UtcNow;
        var createdCutoff = now.Subtract(_slotTimeout);
        var pendingCutoff = now.Subtract(_pendingTimeout);

        var claimedCreated = await repository.ClaimExpiredPaymentsAsync(createdCutoff, 50, cancellationToken)
            ?? new List<(long Id, Guid SagaId)>();
        var claimedPending = await repository.ClaimExpiredPendingPaymentsAsync(pendingCutoff, 50, cancellationToken)
            ?? new List<(long Id, Guid SagaId)>();

        var allClaimed = new List<(long Id, Guid SagaId)>(claimedCreated.Count + claimedPending.Count);
        allClaimed.AddRange(claimedCreated);
        allClaimed.AddRange(claimedPending);

        if (allClaimed.Count > 0)
        {
            _logger.LogInformation(
                "PaymentSlotExpirationWorker claimed {CreatedCount} expired CREATED slot(s) and {PendingCount} expired PENDING payment(s)",
                claimedCreated.Count, claimedPending.Count);

            foreach (var (paymentId, sagaId) in allClaimed)
            {
                _logger.LogInformation(
                    "Publishing PaymentSlotExpired for PaymentId {PaymentId}, SagaId {SagaId}",
                    paymentId, sagaId);

                await publishEndpoint.Publish(new PaymentSlotExpired
                {
                    CorrelationId = sagaId
                }, cancellationToken);
            }
        }

        return allClaimed.Count;
    }
}
