using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using Moq;
using PaymentService.Application.Contracts;
using PaymentService.Application.DTOs;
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
    public async Task Handle_ApprovePendingRefund_ShouldRefundGatewayMarkProcessedPublishAndSave()
    {
        // Arrange
        var payment = new Payment(101, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_1", "{}");
        var refund = payment.AddRefund(150000m, "Customer request");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(10, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_process_1", 150000m, "VND"))
            .ReturnsAsync(new RefundResult(true, null));

        // Act
        var result = await _handler.Handle(new ProcessRefundCommand(10, Approve: true), CancellationToken.None);

        // Assert
        Assert.True(result);
        Assert.Equal(RefundStatus.PROCESSED, refund.Status);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);
        _gatewayMock.Verify(g => g.RefundAsync("pi_process_1", 150000m, "VND"), Times.Once);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<RefundRequested>(r =>
                r.CorrelationId == payment.SagaId &&
                r.PaymentId == payment.Id &&
                r.Amount == 150000m &&
                r.Reason == "Customer request" &&
                r.RefundAlreadyRecorded),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_RefundNotFound_ShouldThrowRefundNotFoundException()
    {
        // Arrange
        _refundRepoMock
            .Setup(r => r.GetByIdAsync(999, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Refund?)null);

        // Act & Assert
        await Assert.ThrowsAsync<RefundNotFoundException>(() =>
            _handler.Handle(new ProcessRefundCommand(999, Approve: true), CancellationToken.None));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Handle_NonPendingRefund_ShouldThrowInvalidPaymentStateException_WithoutCallingGateway(bool approve)
    {
        // Arrange
        var payment = new Payment(102, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_2", "{}");
        var refund = payment.AddRefund(150000m, "Already processed");
        refund.Approve();
        refund.Process();

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(11, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);

        // Act & Assert
        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(new ProcessRefundCommand(11, Approve: approve), CancellationToken.None));

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_ApproveExceedingRemainingCapacity_ShouldThrowInvalidPaymentStateException_WithoutCallingGateway()
    {
        // Arrange
        var payment = new Payment(103, 42, 100000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_3", "{}");
        var processed = payment.AddRefund(60000m, "First partial");
        processed.Approve();
        processed.Process();
        payment.MarkAsRefunded();

        // Simulate a stale refund whose amount would push total past 100000m if approved
        var conflicting = new Payment(999, 42, 100000m, "VND", PaymentMethod.STRIPE);
        conflicting.Complete("pi_other", "{}");
        var oversizedRefund = conflicting.AddRefund(50000m, "Conflicting");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(12, It.IsAny<CancellationToken>()))
            .ReturnsAsync(oversizedRefund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(oversizedRefund.PaymentId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act & Assert
        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(new ProcessRefundCommand(12, Approve: true), CancellationToken.None));

        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_GatewayFailure_ShouldThrowPaymentGatewayException_AndKeepRefundPending()
    {
        // Arrange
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
            .Setup(g => g.RefundAsync("pi_process_4", 150000m, "VND"))
            .ReturnsAsync(new RefundResult(false, "Stripe declined"));

        // Act & Assert
        await Assert.ThrowsAsync<PaymentGatewayException>(() =>
            _handler.Handle(new ProcessRefundCommand(13, Approve: true), CancellationToken.None));

        Assert.Equal(RefundStatus.PENDING, refund.Status);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_RejectPendingRefund_ShouldMarkRejectedAndSaveWithoutGatewayOrPublish()
    {
        // Arrange
        var payment = new Payment(105, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_process_5", "{}");
        var refund = payment.AddRefund(150000m, "Rejected by admin");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(14, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act
        var result = await _handler.Handle(new ProcessRefundCommand(14, Approve: false), CancellationToken.None);

        // Assert
        Assert.True(result);
        Assert.Equal(RefundStatus.REJECTED, refund.Status);
        Assert.Equal(PaymentStatus.COMPLETED, payment.Status);
        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>()), Times.Never);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }
}
