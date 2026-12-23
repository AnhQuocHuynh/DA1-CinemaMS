using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace CinemaBooking.Shared.Hosting.Middleware;

public class InternalApiSecurityMiddleware
{
    private readonly RequestDelegate _next;
    private readonly IConfiguration _configuration;
    private const string InternalPrefix = "/internal";
    private const string TokenHeader = "X-Internal-Token";

    public InternalApiSecurityMiddleware(RequestDelegate next, IConfiguration configuration)
    {
        _next = next;
        _configuration = configuration;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        if (!context.Request.Path.StartsWithSegments(InternalPrefix, StringComparison.OrdinalIgnoreCase))
        {
            await _next(context);
            return;
        }

        var configuredToken = _configuration["INTERNAL_API_TOKEN"];
        if (string.IsNullOrWhiteSpace(configuredToken))
        {
            configuredToken = _configuration["InternalApi:Token"];
        }
        if (string.IsNullOrWhiteSpace(configuredToken))
        {
            await WriteUnauthorizedResponse(context, "Internal API token is not configured.");
            return;
        }

        if (!context.Request.Headers.TryGetValue(TokenHeader, out var providedToken) ||
            !CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(providedToken.ToString()),
                Encoding.UTF8.GetBytes(configuredToken)))
        {
            await WriteUnauthorizedResponse(context, "Invalid internal token");
            return;
        }

        await _next(context);
    }

    private static async Task WriteUnauthorizedResponse(HttpContext context, string message)
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        context.Response.ContentType = "application/json";
        
        var errorResponse = new
        {
            success = false,
            errorCode = "INTERNAL_TOKEN_INVALID",
            message = message
        };

        await context.Response.WriteAsync(JsonSerializer.Serialize(errorResponse));
    }
}
