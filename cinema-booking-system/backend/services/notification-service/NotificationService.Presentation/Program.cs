using CinemaBooking.Shared.Hosting.Extensions;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NotificationService.Application;
using NotificationService.Application.Contracts;
using NotificationService.Infrastructure;
using NotificationService.Presentation.Hubs;
using System.Threading.Tasks;
using NotificationService.Presentation.Middleware;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container.
builder.Services.AddApplicationServices();
builder.Services.AddInfrastructure(builder.Configuration);

builder.Services.AddSignalR();
builder.Services.AddSingleton<IDashboardBroadcaster, DashboardBroadcaster>();
builder.Services.AddSingleton<ISeatStatusBroadcaster, SeatStatusBroadcaster>();
builder.Services.AddTransient<IPushNotificationSender, SignalRPushSender>();
builder.Services.AddControllers();
builder.Services.AddHealthChecks();

// Swagger / OpenAPI
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Notification Service API",
        Version = "v1",
        Description = "Cinema Booking System — Notification Service (Email, SMS, Push)"
    });
    options.AddSecurityDefinition("GatewayAuth", new OpenApiSecurityScheme
    {
        Description = "Provide X-User-Id header (injected by API Gateway)",
        Name = "X-User-Id",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.ApiKey,
        Scheme = "GatewayAuth"
    });
});

// OpenTelemetry Observability
builder.AddCinemaObservability();

// SignalR + JWT Authentication via Shared.Hosting
builder.Services.AddCinemaAuthentication(builder.Configuration, options =>
{
    options.Events.OnMessageReceived = context =>
    {
        var accessToken = context.Request.Query["access_token"];
        var path = context.HttpContext.Request.Path;

        // If the request is for our hub and has a token in the query string, use it
        if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs"))
        {
            context.Token = accessToken;
        }
        return Task.CompletedTask;
    };
});
builder.Services.AddAuthorization();

var app = builder.Build();

app.UseMiddleware<ExceptionHandlingMiddleware>();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c => c.SwaggerEndpoint("/swagger/v1/swagger.json", "Notification Service v1"));
}

app.UseInternalApiSecurity();
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapHub<NotificationHub>("/hubs/notifications");
app.MapHealthChecks("/health");

app.MapGet("/", () => "NotificationService is running!");

app.Run();

public partial class Program { }
