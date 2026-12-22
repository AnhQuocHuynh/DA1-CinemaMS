using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Interfaces;

namespace PaymentService.Infrastructure.BackgroundJobs;

/// <summary>
/// Background worker that periodically scans for refunds stuck in APPROVED (in-flight) status
/// after a crash or transient database failure.
/// Replays each refund using its persisted IdempotencyKey so gateways return the original refund
/// without double-refunding, then transitions the refund to PROCESSED and emits the Saga event.
/// </summary>
public class RefundRecoveryWorker : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<RefundRecoveryWorker> _logger;
    private readonly TimeSpan _checkInterval;
    private readonly TimeSpan _stuckThreshold;

    public RefundRecoveryWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<RefundRecoveryWorker> logger,
        IConfiguration configuration)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;

        var intervalSeconds = configuration.GetValue("Payment:RefundRecoveryIntervalSeconds", 60);
        var thresholdMinutes = configuration.GetValue("Payment:RefundStuckThresholdMinutes", 2);

        _checkInterval = TimeSpan.FromSeconds(Math.Max(5, intervalSeconds));
        _stuckThreshold = TimeSpan.FromMinutes(Math.Max(1, thresholdMinutes));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "RefundRecoveryWorker started with interval {Interval}, stuck threshold {Threshold}",
            _checkInterval, _stuckThreshold);

        using var timer = new PeriodicTimer(_checkInterval);

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await ProcessStuckRefundsAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Unexpected error occurred during stuck refund recovery cycle");
            }
        }

        _logger.LogInformation("RefundRecoveryWorker stopping");
    }

    public async Task<int> ProcessStuckRefundsAsync(CancellationToken cancellationToken = default)
    {
        using var scope = _scopeFactory.CreateScope();
        var refundRepository = scope.ServiceProvider.GetRequiredService<IRefundRepository>();
        var mediator = scope.ServiceProvider.GetRequiredService<IMediator>();

        var cutoff = DateTime.UtcNow.Subtract(_stuckThreshold);
        var stuckRefunds = await refundRepository.GetStuckApprovedRefundsAsync(cutoff, 50, cancellationToken)
            ?? new List<Refund>();

        if (stuckRefunds.Count == 0)
            return 0;

        _logger.LogInformation(
            "RefundRecoveryWorker found {Count} stuck APPROVED refund(s) older than {Cutoff:O}",
            stuckRefunds.Count, cutoff);

        var recoveredCount = 0;
        foreach (var refund in stuckRefunds)
        {
            try
            {
                var recovered = await mediator.Send(new RecoverApprovedRefundCommand(refund.Id), cancellationToken);
                if (recovered)
                    recoveredCount++;
            }
            catch (Exception ex)
            {
                _logger.LogError(
                    ex,
                    "Error recovering stuck APPROVED refund RefundId={RefundId}, PaymentId={PaymentId}",
                    refund.Id,
                    refund.PaymentId);
            }
        }

        return recoveredCount;
    }
}
