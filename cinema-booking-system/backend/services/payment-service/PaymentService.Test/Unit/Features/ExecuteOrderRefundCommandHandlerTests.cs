using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using Moq;
using PaymentService.Application.Contracts;
using PaymentService.Application.Exceptions;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using Xunit;

namespace PaymentService.Test.Unit.Features;

public class ExecuteOrderRefundCommandHandlerTests
{
    private readonly Mock<IPaymentRepository> _paymentRepoMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly Mock<IPaymentGatewayFactory> _gatewayFactoryMock;
    private readonly Mock<IPaymentGateway> _gatewayMock;
    private readonly Mock<IPublishEndpoint> _publishEndpointMock;
    private readonly ExecuteOrderRefundCommandHandler _handler;

    public ExecuteOrderRefundCommandHandlerTests()
    {
        _paymentRepoMock = new Mock<IPaymentRepository>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _gatewayFactoryMock = new Mock<IPaymentGatewayFactory>();
        _gatewayMock = new Mock<IPaymentGateway>();
        _publishEndpointMock = new Mock<IPublishEndpoint>();

        _gatewayFactoryMock
            .Setup(f => f.GetGateway(It.IsAny<PaymentMethod>()))
            .Returns(_gatewayMock.Object);

        _handler = new ExecuteOrderRefundCommandHandler(
            _paymentRepoMock.Object,
            _unitOfWorkMock.Object,
            _gatewayFactoryMock.Object,
            _publishEndpointMock.Object);
    }

    [Fact]
    public async Task Handle_PaymentNotFound_ShouldThrowPaymentNotFoundException()
    {
        var command = new ExecuteOrderRefundCommand(100, 150000m, "Customer cancelled");
        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(100, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Payment?)null);

        await Assert.ThrowsAsync<PaymentNotFoundException>(() =>
            _handler.Handle(command, CancellationToken.None));
    }

    [Fact]
    public async Task Handle_InvalidPaymentStatus_ShouldThrowInvalidPaymentStateException()
    {
        var command = new ExecuteOrderRefundCommand(100, 150000m, "Customer cancelled");
        var payment = new Payment(100, 42, 150000m, "VND", PaymentMethod.STRIPE);

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(100, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(command, CancellationToken.None));
    }

    [Fact]
    public async Task Handle_AlreadyRefunded_ShouldReturnIdempotentlyWithoutCallingGateway()
    {
        var command = new ExecuteOrderRefundCommand(100, 150000m, "SEATS_UNAVAILABLE_AFTER_PAYMENT");
        var payment = new Payment(100, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_123", "{}");
        var refund = payment.AddRefund(150000m, "SEATS_UNAVAILABLE_AFTER_PAYMENT", "order-refund:100");
        refund.Approve();
        refund.Process("re_existing_100");
        payment.MarkAsRefunded();

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(100, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var result = await _handler.Handle(command, CancellationToken.None);

        Assert.NotNull(result);
        Assert.Equal(150000m, result.Amount);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal("re_existing_100", result.GatewayRefundId);
        Assert.Equal("order-refund:100", result.IdempotencyKey);
        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_StripePayment_GatewaySuccess_ShouldPersistApprovedBeforeGateway_ThenMarkProcessedAndPublish()
    {
        var command = new ExecuteOrderRefundCommand(100, 150000m, "Customer cancelled");
        var payment = new Payment(100, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_123", "{}");

        var events = new List<string>();
        RefundStatus? statusDuringSave1 = null;
        string? keyDuringSave1 = null;

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(100, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Callback(() =>
            {
                if (events.Count == 0)
                {
                    var r = payment.Refunds.Single();
                    statusDuringSave1 = r.Status;
                    keyDuringSave1 = r.IdempotencyKey;
                    events.Add("save1");
                }
                else
                {
                    events.Add("save2");
                }
            })
            .ReturnsAsync(1);

        _gatewayMock
            .Setup(g => g.RefundAsync("pi_stripe_123", 150000m, "VND", "order-refund:100", It.IsAny<CancellationToken>()))
            .Callback(() => events.Add("gateway"))
            .ReturnsAsync(new RefundResult(true, null, "re_stripe_100"));

        var result = await _handler.Handle(command, CancellationToken.None);

        Assert.Equal(new[] { "save1", "gateway", "save2" }, events);
        Assert.Equal(RefundStatus.APPROVED, statusDuringSave1);
        Assert.Equal("order-refund:100", keyDuringSave1);

        Assert.Equal(150000m, result.Amount);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal("re_stripe_100", result.GatewayRefundId);
        Assert.Equal("order-refund:100", result.IdempotencyKey);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);

        _gatewayMock.Verify(g => g.RefundAsync("pi_stripe_123", 150000m, "VND", "order-refund:100", It.IsAny<CancellationToken>()), Times.Once);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<RefundRequested>(r =>
                r.CorrelationId == payment.SagaId &&
                r.PaymentId == payment.Id &&
                r.Amount == 150000m &&
                r.Reason == "Customer cancelled" &&
                r.RefundAlreadyRecorded),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    public async Task Handle_CashPayment_ShouldNotCallGatewayAndMarkRefundedInSingleSave()
    {
        var command = new ExecuteOrderRefundCommand(200, 90000m, "Customer cancelled cash order");
        var payment = new Payment(200, 42, 90000m, "VND", PaymentMethod.CASH);
        payment.Complete("CASH_REF", "{}");

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(200, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var result = await _handler.Handle(command, CancellationToken.None);

        Assert.Equal(90000m, result.Amount);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal("order-refund:200", result.IdempotencyKey);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_GatewayRefundFails_ShouldKeepApprovedRefundPersistedAndNotPublish()
    {
        var command = new ExecuteOrderRefundCommand(300, 120000m, "Customer cancelled");
        var payment = new Payment(300, 42, 120000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_fail", "{}");

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(300, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        _gatewayMock
            .Setup(g => g.RefundAsync("pi_stripe_fail", 120000m, "VND", "order-refund:300", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(false, "Card declined or insufficient balance"));

        var ex = await Assert.ThrowsAsync<PaymentGatewayException>(() =>
            _handler.Handle(command, CancellationToken.None));

        Assert.Contains("Gateway refund failed", ex.Message);
        Assert.Equal(PaymentStatus.COMPLETED, payment.Status);
        var refund = Assert.Single(payment.Refunds);
        Assert.Equal(RefundStatus.APPROVED, refund.Status);
        Assert.Equal("order-refund:300", refund.IdempotencyKey);
        Assert.Null(refund.GatewayRefundId);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_ExistingApprovedRefund_ShouldResumeWithSameKeyWithoutCreatingSecondRow()
    {
        var payment = new Payment(305, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_305", "{}");
        var inFlight = payment.AddRefund(150000m, "Order cancelled", "order-refund:305");
        inFlight.Approve();

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(305, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_stripe_305", 150000m, "VND", "order-refund:305", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(true, null, "re_recovered_305"));

        var result = await _handler.Handle(new ExecuteOrderRefundCommand(305, 150000m, "Retry after crash"), CancellationToken.None);

        Assert.Single(payment.Refunds);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal("re_recovered_305", result.GatewayRefundId);
        Assert.Equal("order-refund:305", result.IdempotencyKey);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);
        // Only Phase 2 save — Phase 1 row already existed
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_PartialRefundRetry_ShouldReturnIdempotentlyWithoutSecondGatewayCall()
    {
        var payment = new Payment(306, 42, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_306", "{}");
        var existingPartial = payment.AddRefund(100000m, "50% refund", "order-refund:306");
        existingPartial.Approve();
        existingPartial.Process("re_partial_306");
        payment.MarkAsRefunded();

        Assert.Equal(PaymentStatus.PARTIALLY_REFUNDED, payment.Status);

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(306, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var result = await _handler.Handle(new ExecuteOrderRefundCommand(306, 100000m, "50% refund retry"), CancellationToken.None);

        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal(100000m, result.Amount);
        Assert.Equal("re_partial_306", result.GatewayRefundId);
        Assert.Single(payment.Refunds);
        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_AmountExceedingRemainingBalance_ShouldThrowBeforeCallingGateway()
    {
        var payment = new Payment(400, 42, 100000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_400", "{}");
        var first = payment.AddRefund(60000m, "Partial 1", "order-refund:400:part1");
        first.Approve();
        first.Process("re_400_1");
        payment.MarkAsRefunded();

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(400, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var command = new ExecuteOrderRefundCommand(400, 50000m, "Exceeds remaining 40k", "order-refund:400:part2");

        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(command, CancellationToken.None));

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_PartialRefund_ShouldMarkPartiallyRefunded_AndSetRefundAlreadyRecorded()
    {
        var payment = new Payment(401, 42, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_401", "{}");

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(401, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_stripe_401", 100000m, "VND", "order-refund:401", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(true, null, "re_401"));

        var result = await _handler.Handle(new ExecuteOrderRefundCommand(401, 100000m, "50% window refund"), CancellationToken.None);

        Assert.Equal(PaymentStatus.PARTIALLY_REFUNDED, payment.Status);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal("re_401", result.GatewayRefundId);
        Assert.Single(payment.Refunds);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<RefundRequested>(r =>
                r.CorrelationId == payment.SagaId &&
                r.Amount == 100000m &&
                r.RefundAlreadyRecorded),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    public async Task Handle_WithPreExistingPendingRefund_ShouldSupersedePendingRefundAndProcessOrderRefund()
    {
        var payment = new Payment(402, 42, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_stripe_402", "{}");
        var stalePending = payment.AddRefund(200000m, "Manual pending request");

        _paymentRepoMock
            .Setup(r => r.GetByOrderIdAsync(402, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_stripe_402", 100000m, "VND", "order-refund:402", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(true, null, "re_402"));

        var result = await _handler.Handle(new ExecuteOrderRefundCommand(402, 100000m, "Authoritative 50% order refund"), CancellationToken.None);

        Assert.Equal(RefundStatus.REJECTED, stalePending.Status);
        Assert.Equal(RefundStatus.PROCESSED, result.Status);
        Assert.Equal(PaymentStatus.PARTIALLY_REFUNDED, payment.Status);
        Assert.Equal(2, payment.Refunds.Count);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }
}
