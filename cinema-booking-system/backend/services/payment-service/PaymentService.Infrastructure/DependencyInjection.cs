using System;
using MassTransit;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using PaymentService.Application.Contracts;
using PaymentService.Application.IntegrationEvents;
using PaymentService.Domain.Interfaces;
using PaymentService.Infrastructure.BackgroundJobs;
using PaymentService.Infrastructure.Data;
using PaymentService.Infrastructure.Gateways;
using PaymentService.Infrastructure.Messaging.Consumers;
using PaymentService.Infrastructure.Messaging;
using PaymentService.Infrastructure.Repositories;
using PaymentService.Infrastructure.Sagas;

namespace PaymentService.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructureServices(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        // --- Database ---
        services.AddDbContext<PaymentDbContext>((provider, options) =>
        {
            var config = provider.GetRequiredService<IConfiguration>();
            var connectionString = config.GetConnectionString("DefaultConnection") 
                ?? Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection");
            options.UseNpgsql(connectionString);
        });

        // --- Repositories ---
        services.AddScoped<IPaymentRepository, PaymentRepository>();
        services.AddScoped<IRefundRepository, RefundRepository>();
        services.AddScoped<ITransactionLogRepository, TransactionLogRepository>();
        services.AddScoped<IUnitOfWork, UnitOfWork>();

        // --- Payment Gateways ---
        services.AddScoped<StripeGateway>();
        services.AddScoped<PayPalGateway>();
        services.AddScoped<CashGateway>();
        services.AddScoped<IPaymentGatewayFactory, PaymentGatewayFactory>();

        // Named HttpClient for PayPal REST calls
        services.AddHttpClient("PayPal", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(30);
        });

        // --- MassTransit: RabbitMQ + EF Core Outbox + Saga ---
        services.AddMassTransit(x =>
        {
            // ── Consumers ──────────────────────────────────────────────────────
            x.AddConsumer<OrderPaidConsumer>();
            x.AddConsumer<OrderCreatedConsumer>();
            x.AddConsumer<OrderCancelledConsumer>();

            // ── Saga (state machine + EF Core persistence) ─────────────────────
            x.AddSagaStateMachine<PaymentStateMachine, PaymentSagaState>()
                .EntityFrameworkRepository(r =>
                {
                    r.ConcurrencyMode = ConcurrencyMode.Optimistic;
                    r.AddDbContext<DbContext, PaymentDbContext>((provider, builder) =>
                    {
                        var config = provider.GetRequiredService<IConfiguration>();
                        var connectionString = config.GetConnectionString("DefaultConnection") 
                            ?? Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection");
                        builder.UseNpgsql(connectionString);
                    });
                });

            // ── Outbox ─────────────────────────────────────────────────────────
            x.AddEntityFrameworkOutbox<PaymentDbContext>(o =>
            {
                o.QueryDelay = TimeSpan.FromSeconds(1);
                o.UsePostgres();
                o.UseBusOutbox();
            });

            // ── Transport: RabbitMQ ────────────────────────────────────────────
            x.UsingRabbitMq((ctx, cfg) =>
            {
                var config = ctx.GetRequiredService<IConfiguration>();
                var host = config["RabbitMQ:HostName"] 
                    ?? Environment.GetEnvironmentVariable("RabbitMQ__HostName") ?? "localhost";
                var portStr = config["RabbitMQ:Port"] 
                    ?? Environment.GetEnvironmentVariable("RabbitMQ__Port") ?? "5672";
                var port = ushort.Parse(portStr);
                var user = config["RabbitMQ:UserName"] 
                    ?? Environment.GetEnvironmentVariable("RabbitMQ__UserName") ?? "guest";
                var pass = config["RabbitMQ:Password"] 
                    ?? Environment.GetEnvironmentVariable("RabbitMQ__Password") ?? "guest";
                var vhost = config["RabbitMQ:VirtualHost"] 
                    ?? Environment.GetEnvironmentVariable("RabbitMQ__VirtualHost") ?? "/";

                cfg.Host(host, port, vhost, h =>
                {
                    h.Username(user);
                    h.Password(pass);
                });

                cfg.ConfigureCustomTopology(ctx);
            });
        });

        // --- Background Workers ---
        services.AddHostedService<PaymentSlotExpirationWorker>();
        services.AddHostedService<RefundRecoveryWorker>();

        return services;
    }
}
