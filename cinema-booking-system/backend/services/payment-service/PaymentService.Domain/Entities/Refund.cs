using System;
using PaymentService.Domain.Enums;

namespace PaymentService.Domain.Entities;

public class Refund
{
    public long Id { get; private set; }
    public long PaymentId { get; private set; }
    public decimal Amount { get; private set; }
    public string Reason { get; private set; } = string.Empty;
    public RefundStatus Status { get; private set; } = RefundStatus.PENDING;
    public string? IdempotencyKey { get; private set; }
    public string? GatewayRefundId { get; private set; }
    public DateTime? ProcessedAt { get; private set; }
    public DateTime CreatedAt { get; private set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; private set; }

    protected Refund() { } // EF Core

    internal Refund(long paymentId, decimal amount, string reason, string? idempotencyKey = null)
    {
        PaymentId = paymentId;
        Amount = amount;
        Reason = reason;
        IdempotencyKey = string.IsNullOrWhiteSpace(idempotencyKey) ? null : idempotencyKey.Trim();
        Status = RefundStatus.PENDING;
        CreatedAt = DateTime.UtcNow;
        UpdatedAt = CreatedAt;
    }

    public void SetIdempotencyKey(string idempotencyKey)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey))
            throw new InvalidOperationException("Idempotency key cannot be empty.");

        var normalized = idempotencyKey.Trim();
        if (!string.IsNullOrEmpty(IdempotencyKey) && !string.Equals(IdempotencyKey, normalized, StringComparison.Ordinal))
            throw new InvalidOperationException("Refund idempotency key is already set to a different value.");

        IdempotencyKey = normalized;
        UpdatedAt = DateTime.UtcNow;
    }

    public void Approve()
    {
        if (Status != RefundStatus.PENDING)
            throw new InvalidOperationException("Only pending refunds can be approved.");

        Status = RefundStatus.APPROVED;
        UpdatedAt = DateTime.UtcNow;
    }

    public void Process(string? gatewayRefundId = null)
    {
        if (Status != RefundStatus.APPROVED && Status != RefundStatus.PENDING)
            throw new InvalidOperationException("Only pending or approved refunds can be processed.");

        Status = RefundStatus.PROCESSED;
        if (!string.IsNullOrWhiteSpace(gatewayRefundId))
            GatewayRefundId = gatewayRefundId.Trim();
        ProcessedAt = DateTime.UtcNow;
        UpdatedAt = DateTime.UtcNow;
    }

    public void Reject()
    {
        if (Status != RefundStatus.PENDING)
            throw new InvalidOperationException("Only pending refunds can be rejected.");

        Status = RefundStatus.REJECTED;
        ProcessedAt = DateTime.UtcNow;
        UpdatedAt = DateTime.UtcNow;
    }
}
