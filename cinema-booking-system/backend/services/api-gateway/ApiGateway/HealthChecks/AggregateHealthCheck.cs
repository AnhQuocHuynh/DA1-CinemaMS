using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace ApiGateway.HealthChecks;

public class AggregateHealthCheck : IHealthCheck
{
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(2);

    private static readonly Dictionary<string, string> ClusterServiceNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ["facility-cluster"] = "facility",
        ["showtime-cluster"] = "showtime",
        ["payment-cluster"] = "payment",
        ["booking-cluster"] = "booking",
        ["catalog-cluster"] = "catalog",
        ["analytics-cluster"] = "analytics",
        ["rental-cluster"] = "rental",
        ["user-profile-cluster"] = "identity",
        ["notification-cluster"] = "notification",
        ["recommendation-cluster"] = "recommendation",
        ["chatbot-cluster"] = "chatbot",
        ["keycloak-cluster"] = "keycloak",
    };

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;

    public AggregateHealthCheck(IHttpClientFactory httpClientFactory, IConfiguration configuration)
    {
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
    }

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        var clustersSection = _configuration.GetSection("ReverseProxy:Clusters");
        var targets = new List<(string ServiceName, string HealthUrl)>();

        foreach (var cluster in clustersSection.GetChildren())
        {
            var address = cluster.GetSection("Destinations")
                .GetChildren()
                .Select(d => d["Address"])
                .FirstOrDefault(a => !string.IsNullOrWhiteSpace(a));

            if (string.IsNullOrWhiteSpace(address))
            {
                continue;
            }

            var healthPath = cluster["HealthCheck:Active:Path"];
            if (string.IsNullOrWhiteSpace(healthPath))
            {
                healthPath = "/health";
            }

            var normalizedPath = healthPath.StartsWith('/') ? healthPath : "/" + healthPath;
            var healthUrl = $"{address.TrimEnd('/')}{normalizedPath}";
            var serviceName = MapServiceName(cluster.Key);
            targets.Add((serviceName, healthUrl));
        }

        if (targets.Count == 0)
        {
            return HealthCheckResult.Healthy("No upstream clusters configured.");
        }

        var client = _httpClientFactory.CreateClient("HealthProbeClient");
        var probeTasks = targets.Select(t => ProbeClusterAsync(client, t.ServiceName, t.HealthUrl, cancellationToken));
        var results = await Task.WhenAll(probeTasks);

        var data = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        var unhealthyCount = 0;

        foreach (var (serviceName, status) in results)
        {
            data[serviceName] = status;
            if (!string.Equals(status, "Healthy", StringComparison.OrdinalIgnoreCase))
            {
                unhealthyCount++;
            }
        }

        if (unhealthyCount == 0)
        {
            return HealthCheckResult.Healthy("All upstream services are healthy.", data);
        }

        return HealthCheckResult.Degraded($"{unhealthyCount} upstream service(s) unreachable.", data: data);
    }

    private static async Task<(string ServiceName, string Status)> ProbeClusterAsync(
        HttpClient client,
        string serviceName,
        string healthUrl,
        CancellationToken cancellationToken)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(ProbeTimeout);
        try
        {
            using var response = await client.GetAsync(healthUrl, cts.Token);
            return (serviceName, response.IsSuccessStatusCode ? "Healthy" : "Unhealthy");
        }
        catch
        {
            return (serviceName, "Unhealthy");
        }
    }

    private static string MapServiceName(string clusterId)
    {
        if (ClusterServiceNames.TryGetValue(clusterId, out var mapped))
        {
            return mapped;
        }
        return clusterId.EndsWith("-cluster", StringComparison.OrdinalIgnoreCase)
            ? clusterId[..^"-cluster".Length]
            : clusterId;
    }
}
