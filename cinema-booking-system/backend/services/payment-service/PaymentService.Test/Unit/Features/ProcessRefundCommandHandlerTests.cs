using System.Collections.Generic;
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

public class ProcessRefundCommandHandlerTests
{
    private readonly Mock<IRefundRepository> _refundRepoMock;
    private readonly Mock<IPaymentRepository> _paymentRepoMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly Mock<IPublishEndpoint> _publishEndpointMock;
    private readonly Mock<IPaymentGatewayFactory> _gatewayFactoryMock;
    private readonly Mock<IPaymentGateway> _gatewayMock;
    private readonly ProcessRefundCommandHandler _handler;

    public ProcessRefundCommandHandlerTests()
    {
        _refundRepoMock = new Mock<IRefundRepository>();
        _paymentRepoMock = new Mock<IPaymentRepository>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _publishEndpointMock = new Mock<IPublishEndpoint>();
        _gatewayFactoryMock = new Mock<IPaymentGatewayFactory>();
        _gatewayMock = new Mock<IPaymentGateway>();

        _gatewayFactoryMock
            .Setup(f => f.GetGateway(It.IsAny<PaymentMethod>()))
            .Returns(_gatewayMock.Object);

        _handler = new ProcessRefundCommandHandler(
            _refundRepoMock.Object,
            _paymentRepoMock.Object,
            _unitOfWorkMock.Object,
            _publishEndpointMock.Object,
            _gatewayFactoryMock.Object);
    }

    [Fact]
    public async Task Handle_ApprovePendingRefund_ShouldPersistApprovedBeforeGateway_ThenMarkProcessedPublishAndSave()
    {
        var payment = new Payment(101, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_1", "{}");
        var refund = payment.AddRefund(150000m, "Customer request");

        var events = new List<string>();
        RefundStatus? statusDuringSave1 = null;
        string? keyDuringSave1 = null;

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(10, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Callback(() =>
            {
                if (events.Count == 0)
                {
                    statusDuringSave1 = refund.Status;
                    keyDuringSave1 = refund.IdempotencyKey;
                    events.Add("save1");
                }
                else
                {
                    events.Add("save2");
                }
            })
            .ReturnsAsync(1);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_process_1", 150000m, "VND", "refund:10", It.IsAny<CancellationToken>()))
            .Callback(() => events.Add("gateway"))
            .ReturnsAsync(new RefundResult(true, null, "re_process_10"));

        var result = await _handler.Handle(new ProcessRefundCommand(10, Approve: true), CancellationToken.None);

        Assert.True(result);
        Assert.Equal(new[] { "save1", "gateway", "save2" }, events);
        Assert.Equal(RefundStatus.APPROVED, statusDuringSave1);
        Assert.Equal("refund:10", keyDuringSave1);
        Assert.Equal(RefundStatus.PROCESSED, refund.Status);
        Assert.Equal("re_process_10", refund.GatewayRefundId);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);
        _gatewayMock.Verify(g => g.RefundAsync("pi_process_1", 150000m, "VND", "refund:10", It.IsAny<CancellationToken>()), Times.Once);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<RefundRequested>(r =>
                r.CorrelationId == payment.SagaId &&
                r.PaymentId == payment.Id &&
                r.Amount == 150000m &&
                r.Reason == "Customer request" &&
                r.RefundAlreadyRecorded),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    public async Task Handle_RefundNotFound_ShouldThrowRefundNotFoundException()
    {
        _refundRepoMock
            .Setup(r => r.GetByIdAsync(999, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Refund?)null);

        await Assert.ThrowsAsync<RefundNotFoundException>(() =>
            _handler.Handle(new ProcessRefundCommand(999, Approve: true), CancellationToken.None));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Handle_ProcessedRefund_ShouldThrowInvalidPaymentStateException_WithoutCallingGateway(bool approve)
    {
        var payment = new Payment(102, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_2", "{}");
        var refund = payment.AddRefund(150000m, "Already processed");
        refund.Approve();
        refund.Process("re_done");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(11, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);

        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(new ProcessRefundCommand(11, Approve: approve), CancellationToken.None));

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_ApproveExceedingRemainingCapacity_ShouldThrowInvalidPaymentStateException_WithoutCallingGateway()
    {
        var payment = new Payment(103, 42, 100000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_3", "{}");
        var processed = payment.AddRefund(60000m, "First partial");
        processed.Approve();
        processed.Process();
        payment.MarkAsRefunded();

        var conflicting = new Payment(999, 42, 100000m, "VND", PaymentMethod.STRIPE);
        conflicting.Complete("pi_other", "{}");
        var oversizedRefund = conflicting.AddRefund(50000m, "Conflicting");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(12, It.IsAny<CancellationToken>()))
            .ReturnsAsync(oversizedRefund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(oversizedRefund.PaymentId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(new ProcessRefundCommand(12, Approve: true), CancellationToken.None));

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_GatewayFailure_ShouldThrowPaymentGatewayException_AndLeaveRefundApprovedWithKey()
    {
        var payment = new Payment(104, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_4", "{}");
        var refund = payment.AddRefund(150000m, "Gateway fails");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(13, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_process_4", 150000m, "VND", "refund:13", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(false, "Stripe declined"));

        await Assert.ThrowsAsync<PaymentGatewayException>(() =>
            _handler.Handle(new ProcessRefundCommand(13, Approve: true), CancellationToken.None));

        Assert.Equal(RefundStatus.APPROVED, refund.Status);
        Assert.Equal("refund:13", refund.IdempotencyKey);
        Assert.Null(refund.GatewayRefundId);
        Assert.Equal(PaymentStatus.COMPLETED, payment.Status);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_ResumeInFlightApprovedRefund_ShouldReplaySameKeyAndComplete()
    {
        var payment = new Payment(106, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_6", "{}");
        var refund = payment.AddRefund(150000m, "Stuck approved", "refund:15");
        refund.Approve();

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(15, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_process_6", 150000m, "VND", "refund:15", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(true, null, "re_process_15"));

        var result = await _handler.Handle(new ProcessRefundCommand(15, Approve: true), CancellationToken.None);

        Assert.True(result);
        Assert.Equal(RefundStatus.PROCESSED, refund.Status);
        Assert.Equal("re_process_15", refund.GatewayRefundId);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_RejectApprovedRefund_ShouldThrowInvalidPaymentStateException()
    {
        var payment = new Payment(107, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_7", "{}");
        var refund = payment.AddRefund(150000m, "Already approved", "refund:16");
        refund.Approve();

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(16, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);

        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(new ProcessRefundCommand(16, Approve: false), CancellationToken.None));

        Assert.Equal(RefundStatus.APPROVED, refund.Status);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_RejectPendingRefund_ShouldMarkRejectedAndSaveWithoutGatewayOrPublish()
    {
        var payment = new Payment(105, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_5", "{}");
        var refund = payment.AddRefund(150000m, "Rejected by admin");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(14, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        var result = await _handler.Handle(new ProcessRefundCommand(14, Approve: false), CancellationToken.None);

        Assert.True(result);
        Assert.Equal(RefundStatus.REJECTED, refund.Status);
        Assert.Equal(PaymentStatus.COMPLETED, payment.Status);
        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }
}
