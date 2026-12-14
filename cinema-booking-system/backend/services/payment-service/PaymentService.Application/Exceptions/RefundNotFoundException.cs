using System;

namespace PaymentService.Application.Exceptions;

public class RefundNotFoundException : Exception
{
    public RefundNotFoundException(long refundId)
        : base($"Refund with ID {refundId} was not found.")
    {
    }
}
