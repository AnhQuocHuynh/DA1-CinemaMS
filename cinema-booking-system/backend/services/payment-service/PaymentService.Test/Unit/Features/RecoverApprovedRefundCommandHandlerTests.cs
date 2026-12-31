using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using PaymentService.Application.Contracts;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using Xunit;

namespace PaymentService.Test.Unit.Features;

public class RecoverApprovedRefundCommandHandlerTests
{
    private readonly Mock<IRefundRepository> _refundRepoMock;
    private readonly Mock<IPaymentRepository> _paymentRepoMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly Mock<IPaymentGatewayFactory> _gatewayFactoryMock;
    private readonly Mock<IPaymentGateway> _gatewayMock;
    private readonly Mock<IPublishEndpoint> _publishEndpointMock;
    private readonly RecoverApprovedRefundCommandHandler _handler;

    public RecoverApprovedRefundCommandHandlerTests()
    {
        _refundRepoMock = new Mock<IRefundRepository>();
        _paymentRepoMock = new Mock<IPaymentRepository>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _gatewayFactoryMock = new Mock<IPaymentGatewayFactory>();
        _gatewayMock = new Mock<IPaymentGateway>();
        _publishEndpointMock = new Mock<IPublishEndpoint>();

        _gatewayFactoryMock
            .Setup(f => f.GetGateway(It.IsAny<PaymentMethod>()))
            .Returns(_gatewayMock.Object);

        _handler = new RecoverApprovedRefundCommandHandler(
            _refundRepoMock.Object,
            _paymentRepoMock.Object,
            _unitOfWorkMock.Object,
            _gatewayFactoryMock.Object,
            NullLogger<RecoverApprovedRefundCommandHandler>.Instance,
            _publishEndpointMock.Object);
    }

    [Fact]
    public async Task Handle_ApprovedOnlineRefund_ShouldReplayPersistedKeyMarkProcessedAndPublish()
    {
        var payment = new Payment(801, 42, 180000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_recover_801", "{}");
        var refund = payment.AddRefund(180000m, "Crash recovery", "order-refund:801");
        refund.Approve();

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(21, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("pi_recover_801", 180000m, "VND", "order-refund:801", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(true, null, "re_recovered_801"));

        var recovered = await _handler.Handle(new RecoverApprovedRefundCommand(21), CancellationToken.None);

        Assert.True(recovered);
        Assert.Equal(RefundStatus.PROCESSED, refund.Status);
        Assert.Equal("re_recovered_801", refund.GatewayRefundId);
        Assert.Equal(PaymentStatus.REFUNDED, payment.Status);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<RefundRequested>(r =>
                r.CorrelationId == payment.SagaId &&
                r.PaymentId == payment.Id &&
                r.Amount == 180000m &&
                r.RefundAlreadyRecorded),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_MissingOrNonApprovedRefund_ShouldReturnFalseWithoutGatewayCall()
    {
        _refundRepoMock
            .Setup(r => r.GetByIdAsync(999, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Refund?)null);

        Assert.False(await _handler.Handle(new RecoverApprovedRefundCommand(999), CancellationToken.None));

        var payment = new Payment(802, 42, 100000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_recover_802", "{}");
        var pending = payment.AddRefund(100000m, "Still pending");

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(22, It.IsAny<CancellationToken>()))
            .ReturnsAsync(pending);

        Assert.False(await _handler.Handle(new RecoverApprovedRefundCommand(22), CancellationToken.None));
        _gatewayMock.Verify(g => g.RefundAsync(It.IsAny<string>(), It.IsAny<decimal>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_GatewayReplayFails_ShouldReturnFalseAndKeepRefundApproved()
    {
        var payment = new Payment(803, 42, 150000m, "VND", PaymentMethod.PAYPAL);
        payment.Complete("CAP_803", "{}");
        var refund = payment.AddRefund(150000m, "PayPal retry", "order-refund:803");
        refund.Approve();

        _refundRepoMock
            .Setup(r => r.GetByIdAsync(23, It.IsAny<CancellationToken>()))
            .ReturnsAsync(refund);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);
        _gatewayMock
            .Setup(g => g.RefundAsync("CAP_803", 150000m, "VND", "order-refund:803", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RefundResult(false, "Temporary timeout"));

        var recovered = await _handler.Handle(new RecoverApprovedRefundCommand(23), CancellationToken.None);

        Assert.False(recovered);
        Assert.Equal(RefundStatus.APPROVED, refund.Status);
        Assert.Equal(PaymentStatus.COMPLETED, payment.Status);
        _publishEndpointMock.Verify(p => p.Publish(It.IsAny<RefundRequested>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
}
