using System.Threading;
using System.Threading.Tasks;
using Moq;
using PaymentService.Application.Exceptions;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;
using Xunit;

namespace PaymentService.Test.Unit.Features;

public class RequestRefundCommandHandlerTests
{
    private readonly Mock<IPaymentRepository> _paymentRepoMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly RequestRefundCommandHandler _handler;

    public RequestRefundCommandHandlerTests()
    {
        _paymentRepoMock = new Mock<IPaymentRepository>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _handler = new RequestRefundCommandHandler(_paymentRepoMock.Object, _unitOfWorkMock.Object);
    }

    [Fact]
    public async Task Handle_OwnerRequestsRefund_ShouldSucceedAndSave()
    {
        // Arrange
        var payment = new Payment(101, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_owner_1", "{}");
        var command = new RequestRefundCommand(payment.Id, 150000m, "Changed plans", RequesterUserId: 42, IsAdmin: false);

        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act
        var result = await _handler.Handle(command, CancellationToken.None);

        // Assert
        Assert.NotNull(result);
        Assert.Equal(150000m, result.Amount);
        Assert.Equal("Changed plans", result.Reason);
        Assert.Equal(RefundStatus.PENDING, result.Status);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_NonOwnerRequestsRefund_ShouldThrowForbiddenAccessException()
    {
        // Arrange
        var payment = new Payment(102, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_other_1", "{}");
        var command = new RequestRefundCommand(payment.Id, 150000m, "Not my payment", RequesterUserId: 99, IsAdmin: false);

        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act & Assert
        await Assert.ThrowsAsync<ForbiddenAccessException>(() =>
            _handler.Handle(command, CancellationToken.None));

        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_AdminRequestsRefundForAnotherUser_ShouldSucceed()
    {
        // Arrange
        var payment = new Payment(103, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_admin_1", "{}");
        var command = new RequestRefundCommand(payment.Id, 150000m, "Admin-initiated refund", RequesterUserId: 1, IsAdmin: true);

        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act
        var result = await _handler.Handle(command, CancellationToken.None);

        // Assert
        Assert.NotNull(result);
        Assert.Equal(150000m, result.Amount);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_PaymentNotFound_ShouldThrowPaymentNotFoundException()
    {
        // Arrange
        var command = new RequestRefundCommand(999, 150000m, "Missing payment", RequesterUserId: 42, IsAdmin: false);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(999, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Payment?)null);

        // Act & Assert
        await Assert.ThrowsAsync<PaymentNotFoundException>(() =>
            _handler.Handle(command, CancellationToken.None));
    }

    [Fact]
    public async Task Handle_WhenPaymentIsNotCompleted_ShouldThrowInvalidPaymentStateException()
    {
        // Arrange
        var payment = new Payment(104, 42, 150000m, "VND", PaymentMethod.STRIPE);
        var command = new RequestRefundCommand(payment.Id, 150000m, "Not completed", RequesterUserId: 42, IsAdmin: false);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act & Assert
        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(command, CancellationToken.None));
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenPendingRefundsExceedRemainingBalance_ShouldThrowInvalidPaymentStateException()
    {
        // Arrange
        var payment = new Payment(105, 42, 150000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("pi_pending_1", "{}");
        payment.AddRefund(100000m, "First pending request");

        var command = new RequestRefundCommand(payment.Id, 60000m, "Over-request", RequesterUserId: 42, IsAdmin: false);
        _paymentRepoMock
            .Setup(r => r.GetByIdAsync(payment.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(payment);

        // Act & Assert
        await Assert.ThrowsAsync<InvalidPaymentStateException>(() =>
            _handler.Handle(command, CancellationToken.None));
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
}
