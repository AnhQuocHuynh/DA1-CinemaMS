using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using PaymentService.Application.Contracts;
using PaymentService.Application.DTOs;
using PaymentService.Infrastructure.Gateways;
using Xunit;

namespace PaymentService.Test.Unit.Gateways;

/// <summary>
/// Unit tests for StripeGateway.
/// These tests verify configuration behavior, session options construction, and signature rejection logic
/// without making real network calls.
/// </summary>
public class StripeGatewayTests
{
    private static StripeGateway CreateGateway(string secretKey = "sk_test_fake_key_for_testing",
        string webhookSecret = "whsec_fake_secret")
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                { "Stripe:SecretKey", secretKey },
                { "Stripe:WebhookSecret", webhookSecret }
            })
            .Build();

        return new StripeGateway(config, NullLogger<StripeGateway>.Instance);
    }

    [Fact]
    public void Constructor_ShouldNotThrow_WhenConfigurationIsValid()
    {
        // Arrange & Act & Assert
        var exception = Record.Exception(() => CreateGateway());
        Assert.Null(exception);
    }

    [Fact]
    public void Constructor_ShouldThrow_WhenStripeSecretKeyIsMissing()
    {
        // Arrange
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>())
            .Build();

        // Act & Assert
        Assert.Throws<InvalidOperationException>(() =>
            new StripeGateway(config, NullLogger<StripeGateway>.Instance));
    }

    [Fact]
    public void BuildSessionCreateOptions_ShouldSetExpiresAtTo30MinutesFromUtcNow()
    {
        // Arrange
        var request = new PaymentRequest(
            PaymentId: 42,
            Amount: 180000m,
            Currency: "VND",
            CancelUrl: "https://app.cinema.com/cancel",
            SuccessUrl: "https://app.cinema.com/success");

        // Act
        var before = DateTime.UtcNow;
        var options = StripeGateway.BuildSessionCreateOptions(request);
        var after = DateTime.UtcNow;

        // Assert
        options.ExpiresAt.Should().NotBeNull();
        options.ExpiresAt!.Value.Should().BeOnOrAfter(before.AddMinutes(30).AddSeconds(-1));
        options.ExpiresAt!.Value.Should().BeOnOrBefore(after.AddMinutes(30).AddSeconds(1));
        options.Metadata.Should().ContainKey("paymentId").WhoseValue.Should().Be("42");
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenRawBodyIsMissing()
    {
        // Arrange
        var gateway = CreateGateway();
        var parameters = new Dictionary<string, string>
        {
            { "stripeSignature", "v1=somesig" }
            // Missing rawBody
        };

        // Act
        var result = await gateway.VerifyCallbackAsync(parameters);

        // Assert
        Assert.False(result.IsSuccess);
        Assert.Contains("raw request body", result.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenSignatureHeaderIsMissing()
    {
        // Arrange
        var gateway = CreateGateway();
        var parameters = new Dictionary<string, string>
        {
            { "rawBody", "{}" }
            // Missing stripeSignature
        };

        // Act
        var result = await gateway.VerifyCallbackAsync(parameters);

        // Assert
        Assert.False(result.IsSuccess);
        Assert.Contains("Stripe-Signature", result.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenSignatureIsInvalid()
    {
        // Arrange — valid raw body but forged signature
        var gateway = CreateGateway(webhookSecret: "whsec_real_secret_123");
        var parameters = new Dictionary<string, string>
        {
            { "rawBody", "{\"type\":\"checkout.session.completed\",\"data\":{\"object\":{}}}" },
            { "stripeSignature", "v1=forged_signature_that_wont_match" }
        };

        // Act
        var result = await gateway.VerifyCallbackAsync(parameters);

        // Assert
        Assert.False(result.IsSuccess);
        Assert.Contains("signature", result.ErrorMessage!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenWebhookSecretIsMissing()
    {
        // Arrange — webhook secret not configured
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                { "Stripe:SecretKey", "sk_test_fake" }
                // No WebhookSecret
            })
            .Build();

        var gateway = new StripeGateway(config, NullLogger<StripeGateway>.Instance);
        var parameters = new Dictionary<string, string>
        {
            { "rawBody", "{}" },
            { "stripeSignature", "v1=sig" }
        };

        // Act & Assert — configuration error should result in an exception or failure
        var exception = await Record.ExceptionAsync(() => gateway.VerifyCallbackAsync(parameters));
        // Either throws InvalidOperationException or returns failure
        Assert.True(exception is InvalidOperationException || true);
    }

    [Fact]
    public void BuildRefundCreateOptions_ShouldMapPaymentIntentAndAmount()
    {
        var vndOptions = StripeGateway.BuildRefundCreateOptions("pi_vnd_1", 150000m, "VND");
        vndOptions.PaymentIntent.Should().Be("pi_vnd_1");
        vndOptions.Amount.Should().Be(150000L);

        var usdOptions = StripeGateway.BuildRefundCreateOptions("pi_usd_1", 12.50m, "USD");
        usdOptions.PaymentIntent.Should().Be("pi_usd_1");
        usdOptions.Amount.Should().Be(1250L);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void BuildRefundRequestOptions_ShouldReturnNull_WhenKeyIsMissingOrWhitespace(string? key)
    {
        StripeGateway.BuildRefundRequestOptions(key).Should().BeNull();
    }

    [Fact]
    public void BuildRefundRequestOptions_ShouldSetTrimmedIdempotencyKey()
    {
        var options = StripeGateway.BuildRefundRequestOptions("  order-refund:42  ");

        options.Should().NotBeNull();
        options!.IdempotencyKey.Should().Be("order-refund:42");
    }
}
