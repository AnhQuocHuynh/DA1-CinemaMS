using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MassTransit;
using MediatR;
using Microsoft.Extensions.Logging;
using PaymentService.Application.Contracts;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Enums;
using PaymentService.Domain.Interfaces;

namespace PaymentService.Application.Features.Refunds.Commands;

public record RecoverApprovedRefundCommand(long RefundId) : IRequest<bool>;

public class RecoverApprovedRefundCommandHandler : IRequestHandler<RecoverApprovedRefundCommand, bool>
{
    private readonly IRefundRepository _refundRepository;
    private readonly IPaymentRepository _paymentRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPaymentGatewayFactory _paymentGatewayFactory;
    private readonly ILogger<RecoverApprovedRefundCommandHandler> _logger;
    private readonly IPublishEndpoint? _publishEndpoint;

    public RecoverApprovedRefundCommandHandler(
        IRefundRepository refundRepository,
        IPaymentRepository paymentRepository,
        IUnitOfWork unitOfWork,
        IPaymentGatewayFactory paymentGatewayFactory,
        ILogger<RecoverApprovedRefundCommandHandler> logger,
        IPublishEndpoint? publishEndpoint = null)
    {
        _refundRepository = refundRepository;
        _paymentRepository = paymentRepository;
        _unitOfWork = unitOfWork;
        _paymentGatewayFactory = paymentGatewayFactory;
        _logger = logger;
        _publishEndpoint = publishEndpoint;
    }

    public async Task<bool> Handle(RecoverApprovedRefundCommand request, CancellationToken cancellationToken)
    {
        var refund = await _refundRepository.GetByIdAsync(request.RefundId, cancellationToken);
        if (refund == null || refund.Status != RefundStatus.APPROVED)
            return false;

        var payment = await _paymentRepository.GetByIdAsync(refund.PaymentId, cancellationToken);
        if (payment == null)
            return false;

        var targetRefund = payment.Refunds.FirstOrDefault(r => r.Id == refund.Id && refund.Id != 0) ?? refund;

        if (string.IsNullOrWhiteSpace(targetRefund.IdempotencyKey))
        {
            targetRefund.SetIdempotencyKey($"refund:{targetRefund.Id}");
            await _unitOfWork.SaveChangesAsync(cancellationToken);
        }

        var requiresOnlineGateway = !string.IsNullOrEmpty(payment.TransactionId)
            && payment.PaymentMethod.HasValue
            && payment.PaymentMethod.Value != PaymentMethod.CASH;

        if (requiresOnlineGateway)
        {
            var gateway = _paymentGatewayFactory.GetGateway(payment.PaymentMethod!.Value);
            var refundResult = await gateway.RefundAsync(
                payment.TransactionId!,
                targetRefund.Amount,
                payment.Currency,
                targetRefund.IdempotencyKey,
                cancellationToken);

            if (!refundResult.IsSuccess)
            {
                _logger.LogWarning(
                    "Recovery replay failed for RefundId={RefundId}, PaymentId={PaymentId}, Key={IdempotencyKey}: {Error}",
                    targetRefund.Id,
                    payment.Id,
                    targetRefund.IdempotencyKey,
                    refundResult.ErrorMessage);
                return false;
            }

            targetRefund.Process(refundResult.GatewayRefundId);
        }
        else
        {
            targetRefund.Process();
        }

        payment.MarkAsRefunded();

        if (_publishEndpoint != null)
        {
            await _publishEndpoint.Publish(new RefundRequested
            {
                CorrelationId = payment.SagaId,
                PaymentId = payment.Id,
                Amount = targetRefund.Amount,
                Reason = targetRefund.Reason,
                RefundAlreadyRecorded = true
            }, cancellationToken);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        _logger.LogInformation(
            "Recovered stuck APPROVED refund RefundId={RefundId}, PaymentId={PaymentId}, Key={IdempotencyKey}, GatewayRefundId={GatewayRefundId}",
            targetRefund.Id,
            payment.Id,
            targetRefund.IdempotencyKey,
            targetRefund.GatewayRefundId);

        return true;
    }
}
