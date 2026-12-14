using MediatR;
using Microsoft.AspNetCore.Mvc;
using PaymentService.Application.DTOs;
using PaymentService.Application.Features.Payments.Queries;
using PaymentService.Application.Features.Refunds.Commands;
using PaymentService.Presentation.Models;

namespace PaymentService.Presentation.Controllers;

/// <summary>
/// Internal-only endpoints — blocked at the API Gateway level.
/// Authenticated via X-Internal-Token header (INTERNAL_API_TOKEN).
/// Used by Booking Service to check payment status and execute order refunds.
/// </summary>
[ApiController]
[Route("internal/payments")]
public class InternalPaymentsController : ControllerBase
{
    private readonly IMediator _mediator;
    public InternalPaymentsController(IMediator mediator)
    {
        _mediator = mediator;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // GET /internal/payments/order/{orderId}/status
    // Returns payment status for Booking Service after payment.completed event
    // ─────────────────────────────────────────────────────────────────────────
    [HttpGet("order/{orderId:long}/status")]
    public async Task<IActionResult> GetPaymentStatus(long orderId)
    {
        var status = await _mediator.Send(new GetPaymentStatusInternalQuery(orderId));
        return Ok(ApiResponse<object>.Ok(new { orderId, status = status.ToString() }));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // POST /internal/payments/order/{orderId}/refund
    // Direct order refund (called internally by booking-service)
    // ─────────────────────────────────────────────────────────────────────────
    [HttpPost("order/{orderId:long}/refund")]
    public async Task<IActionResult> ExecuteOrderRefund(long orderId, [FromBody] ExecuteOrderRefundRequest request)
    {
        var command = new ExecuteOrderRefundCommand(orderId, request.Amount, request.Reason ?? "Order refund requested");
        var refund = await _mediator.Send(command);
        return Ok(ApiResponse<RefundDto>.Ok(refund, "Order refund processed successfully"));
    }
}
