using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using PaymentService.Domain.Entities;
using PaymentService.Domain.Enums;
using PaymentService.Infrastructure.Data;
using PaymentService.Infrastructure.Sagas;
using PaymentService.Presentation.Controllers;
using PaymentService.Test.Integration;
using Xunit;

namespace PaymentService.Test.Integration.Controllers;

[Collection("Integration Tests")]
public class RefundsControllerTests : IAsyncLifetime
{
    private readonly HttpClient _client;
    private readonly CustomWebApplicationFactory _factory;

    public RefundsControllerTests(CustomWebApplicationFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
    }

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
        db.Payments.RemoveRange(db.Payments);
        db.Set<PaymentSagaState>().RemoveRange(db.Set<PaymentSagaState>());
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task RequestRefund_ShouldReturnAccepted_WhenPaymentIsCompleted()
    {
        // Arrange
        var payment = new Payment(9201, 201, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("txn_123", "success"); // Needs to be completed to allow refund

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            db.Payments.Add(payment);
            await db.SaveChangesAsync();
        }

        _client.DefaultRequestHeaders.Add("Authorization", "Test 201:user");
        var request = new RequestRefundRequest(200000m, "Customer changed mind");

        // Act
        var response = await _client.PostAsJsonAsync($"/api/payments/{payment.Id}/refund", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Accepted);
    }

    [Fact]
    public async Task RequestRefund_ShouldReturnForbidden_WhenPaymentBelongsToAnotherUser()
    {
        // Arrange
        var payment = new Payment(9205, 205, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("txn_9205", "success");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            db.Payments.Add(payment);
            await db.SaveChangesAsync();
        }

        _client.DefaultRequestHeaders.Add("Authorization", "Test 206:user");
        var request = new RequestRefundRequest(200000m, "Trying to refund someone else's payment");

        // Act
        var response = await _client.PostAsJsonAsync($"/api/payments/{payment.Id}/refund", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task ProcessRefund_ShouldReturnOk_WhenAdminApproves()
    {
        // Arrange
        var payment = new Payment(9202, 202, 100000m, "VND", PaymentMethod.CASH);
        payment.Complete("CASH_456", "success");

        var refund = payment.AddRefund(100000m, "Duplicate order");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            db.Payments.Add(payment);
            await db.SaveChangesAsync();
        }

        _client.DefaultRequestHeaders.Add("Authorization", "Test 203:ADMIN");
        var request = new ProcessRefundRequest(Approve: true);

        // Act
        var response = await _client.PutAsJsonAsync($"/api/payments/refunds/{refund.Id}", request);

        // Assert
        response.EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task ProcessRefund_ShouldReturnForbidden_WhenNotAdmin()
    {
        // Arrange
        _client.DefaultRequestHeaders.Add("Authorization", "Test 204:user");
        var request = new ProcessRefundRequest(Approve: true);

        // Act
        var response = await _client.PutAsJsonAsync("/api/payments/refunds/999", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task RequestRefund_ShouldReturnConflict_WhenStackedPendingRefundsExceedPaymentAmount()
    {
        // Arrange
        var payment = new Payment(9206, 206, 200000m, "VND", PaymentMethod.STRIPE);
        payment.Complete("txn_9206", "success");
        payment.AddRefund(150000m, "First pending refund");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            db.Payments.Add(payment);
            await db.SaveChangesAsync();
        }

        _client.DefaultRequestHeaders.Add("Authorization", "Test 206:user");
        var request = new RequestRefundRequest(100000m, "Second refund exceeds remaining 50k");

        // Act
        var response = await _client.PostAsJsonAsync($"/api/payments/{payment.Id}/refund", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task ProcessRefund_ShouldReturnNotFound_WhenRefundDoesNotExist()
    {
        // Arrange
        _client.DefaultRequestHeaders.Add("Authorization", "Test 203:ADMIN");
        var request = new ProcessRefundRequest(Approve: true);

        // Act
        var response = await _client.PutAsJsonAsync("/api/payments/refunds/999999", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task ProcessRefund_ShouldReturnConflict_WhenRefundIsAlreadyProcessed()
    {
        // Arrange
        var payment = new Payment(9207, 207, 100000m, "VND", PaymentMethod.CASH);
        payment.Complete("CASH_9207", "success");
        var refund = payment.AddRefund(100000m, "Already handled");
        refund.Approve();
        refund.Process();
        payment.MarkAsRefunded();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PaymentDbContext>();
            db.Payments.Add(payment);
            await db.SaveChangesAsync();
        }

        _client.DefaultRequestHeaders.Add("Authorization", "Test 203:ADMIN");
        var request = new ProcessRefundRequest(Approve: true);

        // Act
        var response = await _client.PutAsJsonAsync($"/api/payments/refunds/{refund.Id}", request);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }
}
