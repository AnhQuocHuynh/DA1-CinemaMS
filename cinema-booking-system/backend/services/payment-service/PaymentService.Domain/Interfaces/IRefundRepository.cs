using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using PaymentService.Domain.Entities;

namespace PaymentService.Domain.Interfaces;

public interface IRefundRepository
{
    Task<Refund?> GetByIdAsync(long id, CancellationToken cancellationToken = default);
    Task<Refund?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken cancellationToken = default);
    Task<IEnumerable<Refund>> GetByPaymentIdAsync(long paymentId, CancellationToken cancellationToken = default);
    Task<List<Refund>> GetStuckApprovedRefundsAsync(DateTime cutoff, int batchSize = 50, CancellationToken cancellationToken = default);
    Task AddAsync(Refund refund, CancellationToken cancellationToken = default);
}
