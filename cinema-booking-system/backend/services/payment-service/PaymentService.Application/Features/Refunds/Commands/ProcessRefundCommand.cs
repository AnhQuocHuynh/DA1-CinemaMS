using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using MediatR;
using PaymentService.Application.Contracts;
using PaymentService.Application.Exceptions;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;

namespace PaymentService.Application.Features.Refunds.Commands;

public record ProcessRefundCommand(long RefundId, bool Approve) : IRequest<bool>;

public class ProcessRefundCommandHandler : IRequestHandler<ProcessRefundCommand, bool>
{
    private readonly IRefundRepository _refundRepository;
    private readonly IPaymentRepository _paymentRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPublishEndpoint _publishEndpoint;
    private readonly IPaymentGatewayFactory _paymentGatewayFactory;

    public ProcessRefundCommandHandler(
        IRefundRepository refundRepository,
        IPaymentRepository paymentRepository,
        IUnitOfWork unitOfWork,
        IPublishEndpoint publishEndpoint,
        IPaymentGatewayFactory paymentGatewayFactory)
    {
        _refundRepository = refundRepository;
        _paymentRepository = paymentRepository;
        _unitOfWork = unitOfWork;
        _publishEndpoint = publishEndpoint;
        _paymentGatewayFactory = paymentGatewayFactory;
    }

    public async Task<bool> Handle(ProcessRefundCommand request, CancellationToken cancellationToken)
    {
        var refund = await _refundRepository.GetByIdAsync(request.RefundId, cancellationToken);
        if (refund == null)
            throw new RefundNotFoundException(request.RefundId);

        if (!request.Approve)
        {
            if (refund.Status != RefundStatus.PENDING)
                throw new InvalidPaymentStateException($"Refund {request.RefundId} is in status {refund.Status} and cannot be rejected.");

            refund.Reject();
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }

        if (refund.Status != RefundStatus.PENDING && refund.Status != RefundStatus.APPROVED)
            throw new InvalidPaymentStateException($"Refund {request.RefundId} is in status {refund.Status} and cannot be processed.");

        var payment = await _paymentRepository.GetByIdAsync(refund.PaymentId, cancellationToken);
        if (payment == null)
            throw new PaymentNotFoundException(refund.PaymentId);

        var targetRefund = payment.Refunds.FirstOrDefault(r => r.Id == refund.Id && refund.Id != 0) ?? refund;

        try
        {
            payment.ValidateApprovalCapacity(targetRefund);
        }
        catch (InvalidOperationException ex)
        {
            throw new InvalidPaymentStateException(ex.Message);
        }

        if (!payment.PaymentMethod.HasValue)
            throw new InvalidPaymentStateException("Payment has no payment method recorded.");

        if (string.IsNullOrEmpty(payment.TransactionId))
            throw new InvalidPaymentStateException("Payment has no transaction ID.");

        // Phase 1: persist APPROVED + deterministic idempotency key BEFORE calling external gateway
        var needsPhaseOneSave = false;
        if (string.IsNullOrWhiteSpace(targetRefund.IdempotencyKey))
        {
            targetRefund.SetIdempotencyKey($"refund:{request.RefundId}");
            needsPhaseOneSave = true;
        }

        if (targetRefund.Status == RefundStatus.PENDING)
        {
            targetRefund.Approve();
            needsPhaseOneSave = true;
        }

        if (needsPhaseOneSave)
        {
            await _unitOfWork.SaveChangesAsync(cancellationToken);
        }

        var gateway = _paymentGatewayFactory.GetGateway(payment.PaymentMethod.Value);
        var refundResult = await gateway.RefundAsync(
            payment.TransactionId,
            targetRefund.Amount,
            payment.Currency,
            targetRefund.IdempotencyKey,
            cancellationToken);

        if (!refundResult.IsSuccess)
            throw new PaymentGatewayException($"Gateway refund failed: {refundResult.ErrorMessage}");

        // Phase 2: mark PROCESSED, update payment status, and publish Saga event atomically via outbox
        targetRefund.Process(refundResult.GatewayRefundId);
        payment.MarkAsRefunded();

        // Publish RefundRequested → saga transitions Completed → Refunded → publishes PaymentRefunded
        await _publishEndpoint.Publish(new RefundRequested
        {
            CorrelationId = payment.SagaId,
            PaymentId = payment.Id,
            Amount = targetRefund.Amount,
            Reason = targetRefund.Reason,
            RefundAlreadyRecorded = true
        }, cancellationToken);

        await _unitOfWork.SaveChangesAsync(cancellationToken);
        return true;
    }
}
