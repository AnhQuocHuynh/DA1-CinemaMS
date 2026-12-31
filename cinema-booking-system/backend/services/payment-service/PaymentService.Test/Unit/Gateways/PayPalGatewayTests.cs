using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using PaymentService.Application.Contracts;
using PaymentService.Application.DTOs;
using PaymentService.Infrastructure.Gateways;

namespace PaymentService.Test.Unit.Gateways;

/// <summary>
/// Unit tests for PayPalGateway.
/// These tests verify configuration behavior and parameter validation
/// using a mocked IHttpClientFactory.
/// </summary>
public class PayPalGatewayTests
{
    private static IConfiguration CreateConfig(
        string clientId = "test_client_id",
        string clientSecret = "test_client_secret",
        string mode = "sandbox")
    {
        return new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                { "PayPal:ClientId", clientId },
                { "PayPal:ClientSecret", clientSecret },
                { "PayPal:Mode", mode }
            })
            .Build();
    }

    [Fact]
    public void Constructor_ShouldNotThrow_WhenConfigurationIsValid()
    {
        // Arrange
        var config = CreateConfig();
        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory
            .Setup(f => f.CreateClient("PayPal"))
            .Returns(new HttpClient());

        // Act & Assert
        var exception = Record.Exception(() =>
            new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object));
        Assert.Null(exception);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenTokenIsMissing()
    {
        // Arrange
        var config = CreateConfig();
        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient());

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object);
        var parameters = new Dictionary<string, string>(); // No token

        // Act
        var result = await gateway.VerifyCallbackAsync(parameters);

        // Assert
        Assert.False(result.IsSuccess);
        Assert.Contains("token", result.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenTokenIsEmpty()
    {
        // Arrange
        var config = CreateConfig();
        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient());

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object);
        var parameters = new Dictionary<string, string>
        {
            { "token", "" } // Empty token
        };

        // Act
        var result = await gateway.VerifyCallbackAsync(parameters);

        // Assert
        Assert.False(result.IsSuccess);
    }

    [Fact]
    public async Task InitiateAsync_ShouldReturnFailure_WhenApiCallFails()
    {
        // Arrange — HTTP client that returns 401 Unauthorized
        var config = CreateConfig();
        var fakeHandler = new FakeHttpMessageHandler(HttpStatusCode.Unauthorized, "{\"error\":\"invalid_client\"}");
        var httpClient = new HttpClient(fakeHandler);

        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory.Setup(f => f.CreateClient("PayPal")).Returns(httpClient);

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object);

        var request = new PaymentRequest(
            PaymentId: 1,
            Amount: 180000m,
            Currency: "VND",
            CancelUrl: "https://cancel.com",
            SuccessUrl: "https://success.com");

        // Act
        var result = await gateway.InitiateAsync(request);

        // Assert — should fail gracefully, not throw
        Assert.False(result.IsSuccess);
        Assert.Null(result.RedirectUrl);
        Assert.NotEmpty(result.ErrorMessage!);
    }

    [Fact]
    public async Task InitiateAsync_ShouldReturnFailure_WhenTokenRequestFails()
    {
        // Arrange — token endpoint returns error
        var config = CreateConfig(clientId: "bad_id", clientSecret: "bad_secret");
        var fakeHandler = new FakeHttpMessageHandler(HttpStatusCode.Unauthorized, "{\"error\":\"invalid_client\"}");
        var httpClient = new HttpClient(fakeHandler);

        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory.Setup(f => f.CreateClient("PayPal")).Returns(httpClient);

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object);

        var request = new PaymentRequest(1, 50000m, "VND", "https://cancel.com", "https://success.com");

        // Act
        var result = await gateway.InitiateAsync(request);

        // Assert
        Assert.False(result.IsSuccess);
    }

    // ── Mode selection ────────────────────────────────────────────────────────

    [Theory]
    [InlineData("sandbox")]
    [InlineData("production")]
    public void Gateway_ShouldNotThrow_ForBothModes(string mode)
    {
        // Arrange
        var config = CreateConfig(mode: mode);
        var httpClientFactory = new Mock<IHttpClientFactory>();
        httpClientFactory.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient());

        // Act & Assert
        var exception = Record.Exception(() =>
            new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, httpClientFactory.Object));
        Assert.Null(exception);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnSuccess_WhenCaptureFailsButOrderIsAlreadyCompleted()
    {
        var config = CreateConfig();
        var handler = new DynamicHttpMessageHandler(req =>
        {
            if (req.RequestUri!.AbsolutePath.Contains("/oauth2/token"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"access_token\":\"test_tok\",\"expires_in\":3600}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.Contains("/capture"))
            {
                // Simulate PayPal 422 MAX_NUMBER_OF_PAYMENT_ATTEMPTS_EXCEEDED
                return new HttpResponseMessage(HttpStatusCode.UnprocessableEntity)
                {
                    Content = new StringContent("{\"name\":\"UNPROCESSABLE_ENTITY\",\"details\":[{\"issue\":\"MAX_NUMBER_OF_PAYMENT_ATTEMPTS_EXCEEDED\"}]}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Get && req.RequestUri!.AbsolutePath.Contains("/checkout/orders/"))
            {
                // GET order returns COMPLETED
                var orderJson = @"{
                    ""id"": ""PAYPAL_ORD_123"",
                    ""status"": ""COMPLETED"",
                    ""purchase_units"": [{
                        ""reference_id"": ""999"",
                        ""payments"": {
                            ""captures"": [{
                                ""id"": ""CAPTURE_123"",
                                ""status"": ""COMPLETED""
                            }]
                        }
                    }]
                }";
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(orderJson, Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var httpClient = new HttpClient(handler);
        var factoryMock = new Mock<IHttpClientFactory>();
        factoryMock.Setup(f => f.CreateClient("PayPal")).Returns(httpClient);

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, factoryMock.Object);
        var parameters = new Dictionary<string, string> { { "token", "PAYPAL_ORD_123" } };

        var result = await gateway.VerifyCallbackAsync(parameters);

        Assert.True(result.IsSuccess);
        Assert.Equal("CAPTURE_123", result.TransactionId);
        Assert.Equal("999", parameters["paymentId"]);
    }

    [Fact]
    public async Task VerifyCallbackAsync_ShouldReturnFailure_WhenCaptureFailsAndOrderNotCompleted()
    {
        var config = CreateConfig();
        var handler = new DynamicHttpMessageHandler(req =>
        {
            if (req.RequestUri!.AbsolutePath.Contains("/oauth2/token"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"access_token\":\"test_tok\",\"expires_in\":3600}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.Contains("/capture"))
            {
                return new HttpResponseMessage(HttpStatusCode.UnprocessableEntity)
                {
                    Content = new StringContent("{\"name\":\"UNPROCESSABLE_ENTITY\",\"details\":[{\"issue\":\"PAYER_ACTION_REQUIRED\"}]}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Get && req.RequestUri!.AbsolutePath.Contains("/checkout/orders/"))
            {
                var orderJson = @"{
                    ""id"": ""PAYPAL_ORD_123"",
                    ""status"": ""CREATED""
                }";
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(orderJson, Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var httpClient = new HttpClient(handler);
        var factoryMock = new Mock<IHttpClientFactory>();
        factoryMock.Setup(f => f.CreateClient("PayPal")).Returns(httpClient);

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, factoryMock.Object);
        var parameters = new Dictionary<string, string> { { "token", "PAYPAL_ORD_123" } };

        var result = await gateway.VerifyCallbackAsync(parameters);

        Assert.False(result.IsSuccess);
    }

    [Fact]
    public async Task RefundAsync_ShouldSendPayPalRequestIdHeader_AndReturnGatewayRefundId()
    {
        var config = CreateConfig();
        string? capturedRequestId = null;
        string? capturedPath = null;

        var handler = new DynamicHttpMessageHandler(req =>
        {
            if (req.RequestUri!.AbsolutePath.Contains("/oauth2/token"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"access_token\":\"tok\",\"expires_in\":3600}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.Contains("/refund"))
            {
                capturedPath = req.RequestUri.AbsolutePath;
                if (req.Headers.TryGetValues("PayPal-Request-Id", out var values))
                    capturedRequestId = string.Join(",", values);

                return new HttpResponseMessage(HttpStatusCode.Created)
                {
                    Content = new StringContent("{\"id\":\"PP_REF_999\",\"status\":\"COMPLETED\"}", Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var factoryMock = new Mock<IHttpClientFactory>();
        factoryMock.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient(handler));

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, factoryMock.Object);

        var result = await gateway.RefundAsync("CAP_123", 250000m, "VND", "  order-refund:77  ");

        Assert.True(result.IsSuccess);
        Assert.Equal("PP_REF_999", result.GatewayRefundId);
        Assert.Equal("order-refund:77", capturedRequestId);
        Assert.Contains("/v2/payments/captures/CAP_123/refund", capturedPath);
    }

    [Fact]
    public async Task RefundAsync_ShouldOmitPayPalRequestIdHeader_WhenIdempotencyKeyIsNull()
    {
        var config = CreateConfig();
        bool headerPresent = false;

        var handler = new DynamicHttpMessageHandler(req =>
        {
            if (req.RequestUri!.AbsolutePath.Contains("/oauth2/token"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"access_token\":\"tok\",\"expires_in\":3600}", Encoding.UTF8, "application/json")
                };
            }
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.Contains("/refund"))
            {
                headerPresent = req.Headers.Contains("PayPal-Request-Id");
                return new HttpResponseMessage(HttpStatusCode.Created)
                {
                    Content = new StringContent("{\"id\":\"PP_REF_1000\",\"status\":\"PENDING\"}", Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var factoryMock = new Mock<IHttpClientFactory>();
        factoryMock.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient(handler));

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, factoryMock.Object);

        var result = await gateway.RefundAsync("CAP_124", 10m, "USD");

        Assert.True(result.IsSuccess);
        Assert.Equal("PP_REF_1000", result.GatewayRefundId);
        Assert.False(headerPresent);
    }

    [Fact]
    public async Task RefundAsync_ShouldReturnFailure_WhenPayPalReturnsErrorStatus()
    {
        var config = CreateConfig();
        var handler = new DynamicHttpMessageHandler(req =>
        {
            if (req.RequestUri!.AbsolutePath.Contains("/oauth2/token"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"access_token\":\"tok\",\"expires_in\":3600}", Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.UnprocessableEntity)
            {
                Content = new StringContent("{\"name\":\"UNPROCESSABLE_ENTITY\"}", Encoding.UTF8, "application/json")
            };
        });

        var factoryMock = new Mock<IHttpClientFactory>();
        factoryMock.Setup(f => f.CreateClient("PayPal")).Returns(new HttpClient(handler));

        var gateway = new PayPalGateway(config, NullLogger<PayPalGateway>.Instance, factoryMock.Object);

        var result = await gateway.RefundAsync("CAP_125", 10m, "USD", "order-refund:125");

        Assert.False(result.IsSuccess);
        Assert.Null(result.GatewayRefundId);
        Assert.Contains("UnprocessableEntity", result.ErrorMessage);
    }
}

/// <summary>
/// Fake HTTP message handler for controlling PayPal API responses in tests.
/// </summary>
internal class FakeHttpMessageHandler : HttpMessageHandler
{
    private readonly HttpStatusCode _statusCode;
    private readonly string _responseBody;

    public FakeHttpMessageHandler(HttpStatusCode statusCode, string responseBody)
    {
        _statusCode = statusCode;
        _responseBody = responseBody;
    }

    protected override Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        System.Threading.CancellationToken cancellationToken)
    {
        var response = new HttpResponseMessage(_statusCode)
        {
            Content = new StringContent(_responseBody, System.Text.Encoding.UTF8, "application/json")
        };
        return Task.FromResult(response);
    }
}

internal class DynamicHttpMessageHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _handler;

    public DynamicHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> handler)
    {
        _handler = handler;
    }

    protected override Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        System.Threading.CancellationToken cancellationToken)
    {
        return Task.FromResult(_handler(request));
    }
}
