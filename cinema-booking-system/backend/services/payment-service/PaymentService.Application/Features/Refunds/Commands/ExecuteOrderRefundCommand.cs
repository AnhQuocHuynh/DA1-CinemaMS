using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MassTransit;
using MediatR;
using PaymentService.Application.Contracts;
using PaymentService.Application.DTOs;
using PaymentService.Application.Exceptions;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;

namespace PaymentService.Application.Features.Refunds.Commands;

public record ExecuteOrderRefundCommand(
    long OrderId,
    decimal Amount,
    string Reason,
    string? IdempotencyKey = null) : IRequest<RefundDto>;

public class ExecuteOrderRefundCommandValidator : AbstractValidator<ExecuteOrderRefundCommand>
{
    public ExecuteOrderRefundCommandValidator()
    {
        RuleFor(x => x.OrderId).GreaterThan(0);
        RuleFor(x => x.Amount).GreaterThan(0);
        RuleFor(x => x.Reason).NotEmpty();
    }
}

public class ExecuteOrderRefundCommandHandler : IRequestHandler<ExecuteOrderRefundCommand, RefundDto>
{
    private readonly IPaymentRepository _paymentRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPaymentGatewayFactory _paymentGatewayFactory;
    private readonly IPublishEndpoint? _publishEndpoint;

    public ExecuteOrderRefundCommandHandler(
        IPaymentRepository paymentRepository,
        IUnitOfWork unitOfWork,
        IPaymentGatewayFactory paymentGatewayFactory,
        IPublishEndpoint? publishEndpoint = null)
    {
        _paymentRepository = paymentRepository;
        _unitOfWork = unitOfWork;
        _paymentGatewayFactory = paymentGatewayFactory;
        _publishEndpoint = publishEndpoint;
    }

    public async Task<RefundDto> Handle(ExecuteOrderRefundCommand request, CancellationToken cancellationToken)
    {
        var payment = await _paymentRepository.GetByOrderIdAsync(request.OrderId, cancellationToken);
        if (payment == null)
            throw new PaymentNotFoundException(request.OrderId);

        var idempotencyKey = string.IsNullOrWhiteSpace(request.IdempotencyKey)
            ? $"order-refund:{request.OrderId}"
            : request.IdempotencyKey.Trim();

        var existingByKey = payment.Refunds.FirstOrDefault(r =>
            string.Equals(r.IdempotencyKey, idempotencyKey, StringComparison.Ordinal));

        if (existingByKey is { Status: RefundStatus.PROCESSED })
        {
            return ToDto(existingByKey);
        }

        if (payment.Status == PaymentStatus.REFUNDED)
        {
            var existingRefund = payment.Refunds.LastOrDefault(r => r.Status == RefundStatus.PROCESSED)
                ?? payment.Refunds.LastOrDefault();
            return new RefundDto(
                existingRefund?.Id ?? 0,
                payment.Id,
                existingRefund?.Amount ?? request.Amount,
                existingRefund?.Reason ?? request.Reason,
                existingRefund?.Status ?? RefundStatus.PROCESSED,
                existingRefund?.ProcessedAt,
                existingRefund?.CreatedAt ?? DateTime.UtcNow,
                existingRefund?.GatewayRefundId,
                existingRefund?.IdempotencyKey
            );
        }

        if (payment.Status != PaymentStatus.COMPLETED && payment.Status != PaymentStatus.PARTIALLY_REFUNDED)
            throw new InvalidPaymentStateException($"Cannot refund payment in status {payment.Status}");

        var requiresOnlineGateway = !string.IsNullOrEmpty(payment.TransactionId)
            && payment.PaymentMethod.HasValue
            && payment.PaymentMethod.Value != PaymentMethod.CASH;

        Refund refund;
        if (existingByKey is { Status: RefundStatus.APPROVED })
        {
            refund = existingByKey;
        }
        else
        {
            if (payment.GetProcessedRefundAmount() + request.Amount > payment.Amount)
                throw new InvalidPaymentStateException("Refund amount exceeds remaining refundable payment amount.");

            payment.SupersedePendingRefunds();
            refund = payment.AddRefund(request.Amount, request.Reason, idempotencyKey);
            refund.Approve();

            // Phase 1: persist APPROVED refund + idempotency key BEFORE calling external gateway
            if (requiresOnlineGateway)
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }
        }

        // For online gateways (Stripe/PayPal), execute gateway refund with deterministic idempotency key
        string? gatewayRefundId = null;
        if (requiresOnlineGateway)
        {
            var gateway = _paymentGatewayFactory.GetGateway(payment.PaymentMethod!.Value);
            var refundResult = await gateway.RefundAsync(
                payment.TransactionId!,
                refund.Amount,
                payment.Currency,
                refund.IdempotencyKey,
                cancellationToken);
            if (!refundResult.IsSuccess)
            {
                throw new PaymentGatewayException($"Gateway refund failed: {refundResult.ErrorMessage}");
            }
            gatewayRefundId = refundResult.GatewayRefundId;
        }

        // Phase 2: mark PROCESSED, update payment status, and publish Saga event atomically via outbox
        refund.Process(gatewayRefundId);
        payment.MarkAsRefunded();

        if (_publishEndpoint != null)
        {
            await _publishEndpoint.Publish(new RefundRequested
            {
                CorrelationId = payment.SagaId,
                PaymentId = payment.Id,
                Amount = refund.Amount,
                Reason = refund.Reason,
                RefundAlreadyRecorded = true
            }, cancellationToken);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return ToDto(refund);
    }

    private static RefundDto ToDto(Refund refund) => new(
        refund.Id,
        refund.PaymentId,
        refund.Amount,
        refund.Reason,
        refund.Status,
        refund.ProcessedAt,
        refund.CreatedAt,
        refund.GatewayRefundId,
        refund.IdempotencyKey
    );
}
