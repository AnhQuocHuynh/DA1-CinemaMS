using System;
using System.Collections.Generic;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using MediatR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using PaymentService.Infrastructure.BackgroundJobs;
using Xunit;

namespace PaymentService.Test.Unit.BackgroundJobs;

public class RefundRecoveryWorkerTests
{
    private readonly Mock<IServiceScopeFactory> _scopeFactoryMock;
    private readonly Mock<IServiceScope> _scopeMock;
    private readonly Mock<IServiceProvider> _serviceProviderMock;
    private readonly Mock<IRefundRepository> _refundRepositoryMock;
    private readonly Mock<IMediator> _mediatorMock;
    private readonly Mock<ILogger<RefundRecoveryWorker>> _loggerMock;
    private readonly IConfiguration _configuration;

    public RefundRecoveryWorkerTests()
    {
        _scopeFactoryMock = new Mock<IServiceScopeFactory>();
        _scopeMock = new Mock<IServiceScope>();
        _serviceProviderMock = new Mock<IServiceProvider>();
        _refundRepositoryMock = new Mock<IRefundRepository>();
        _mediatorMock = new Mock<IMediator>();
        _loggerMock = new Mock<ILogger<RefundRecoveryWorker>>();

        _scopeFactoryMock.Setup(f => f.CreateScope()).Returns(_scopeMock.Object);
        _scopeMock.Setup(s => s.ServiceProvider).Returns(_serviceProviderMock.Object);
        _serviceProviderMock.Setup(p => p.GetService(typeof(IRefundRepository))).Returns(_refundRepositoryMock.Object);
        _serviceProviderMock.Setup(p => p.GetService(typeof(IMediator))).Returns(_mediatorMock.Object);

        _configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                { "Payment:RefundRecoveryIntervalSeconds", "30" },
                { "Payment:RefundStuckThresholdMinutes", "2" }
            })
            .Build();
    }

    private static Refund CreateApprovedRefund(long id, long paymentId, string key)
    {
        var payment = new Payment(paymentId, 42, 100000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_test", "{}");
        var refund = payment.AddRefund(100000m, "Stuck refund", key);
        refund.Approve();

        var idProp = typeof(Refund).GetProperty(nameof(Refund.Id), BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        idProp!.SetValue(refund, id);
        return refund;
    }

    [Fact]
    public async Task ProcessStuckRefundsAsync_WhenNoStuckRefunds_ShouldReturnZero()
    {
        _refundRepositoryMock
            .Setup(r => r.GetStuckApprovedRefundsAsync(It.IsAny<DateTime>(), 50, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Refund>());

        var worker = new RefundRecoveryWorker(_scopeFactoryMock.Object, _loggerMock.Object, _configuration);

        var recovered = await worker.ProcessStuckRefundsAsync();

        recovered.Should().Be(0);
        _mediatorMock.Verify(m => m.Send(It.IsAny<RecoverApprovedRefundCommand>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task ProcessStuckRefundsAsync_ShouldUseConfiguredCutoff_AndDispatchRecoveryCommands()
    {
        DateTime capturedCutoff = DateTime.MinValue;
        var r1 = CreateApprovedRefund(101, 1, "order-refund:1");
        var r2 = CreateApprovedRefund(102, 2, "order-refund:2");

        _refundRepositoryMock
            .Setup(r => r.GetStuckApprovedRefundsAsync(It.IsAny<DateTime>(), 50, It.IsAny<CancellationToken>()))
            .Callback<DateTime, int, CancellationToken>((cutoff, _, _) => capturedCutoff = cutoff)
            .ReturnsAsync(new List<Refund> { r1, r2 });

        _mediatorMock
            .Setup(m => m.Send(It.Is<RecoverApprovedRefundCommand>(c => c.RefundId == 101 || c.RefundId == 102), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var worker = new RefundRecoveryWorker(_scopeFactoryMock.Object, _loggerMock.Object, _configuration);

        var before = DateTime.UtcNow;
        var recovered = await worker.ProcessStuckRefundsAsync();
        var after = DateTime.UtcNow;

        recovered.Should().Be(2);
        capturedCutoff.Should().BeOnOrAfter(before.AddMinutes(-2).AddSeconds(-1));
        capturedCutoff.Should().BeOnOrBefore(after.AddMinutes(-2).AddSeconds(1));
    }

    [Fact]
    public async Task ProcessStuckRefundsAsync_WhenConfigMissing_ShouldDefaultTo2MinutesThreshold()
    {
        DateTime capturedCutoff = DateTime.MinValue;
        var emptyConfig = new ConfigurationBuilder().AddInMemoryCollection().Build();

        _refundRepositoryMock
            .Setup(r => r.GetStuckApprovedRefundsAsync(It.IsAny<DateTime>(), 50, It.IsAny<CancellationToken>()))
            .Callback<DateTime, int, CancellationToken>((cutoff, _, _) => capturedCutoff = cutoff)
            .ReturnsAsync(new List<Refund>());

        var worker = new RefundRecoveryWorker(_scopeFactoryMock.Object, _loggerMock.Object, emptyConfig);

        var before = DateTime.UtcNow;
        await worker.ProcessStuckRefundsAsync();
        var after = DateTime.UtcNow;

        capturedCutoff.Should().BeOnOrAfter(before.AddMinutes(-2).AddSeconds(-1));
        capturedCutoff.Should().BeOnOrBefore(after.AddMinutes(-2).AddSeconds(1));
    }

    [Fact]
    public async Task ProcessStuckRefundsAsync_WhenOneRefundThrows_ShouldContinueRecoveringRemainingRefunds()
    {
        var r1 = CreateApprovedRefund(201, 10, "order-refund:10");
        var r2 = CreateApprovedRefund(202, 20, "order-refund:20");

        _refundRepositoryMock
            .Setup(r => r.GetStuckApprovedRefundsAsync(It.IsAny<DateTime>(), 50, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Refund> { r1, r2 });

        _mediatorMock
            .Setup(m => m.Send(It.Is<RecoverApprovedRefundCommand>(c => c.RefundId == 201), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("Transient DB error"));
        _mediatorMock
            .Setup(m => m.Send(It.Is<RecoverApprovedRefundCommand>(c => c.RefundId == 202), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var worker = new RefundRecoveryWorker(_scopeFactoryMock.Object, _loggerMock.Object, _configuration);

        var recovered = await worker.ProcessStuckRefundsAsync();

        recovered.Should().Be(1);
        _mediatorMock.Verify(m => m.Send(It.Is<RecoverApprovedRefundCommand>(c => c.RefundId == 202), It.IsAny<CancellationToken>()), Times.Once);
    }
}
