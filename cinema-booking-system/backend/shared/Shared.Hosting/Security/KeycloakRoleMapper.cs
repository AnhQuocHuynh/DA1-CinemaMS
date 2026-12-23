using System.Security.Claims;
using System.Text.Json;

namespace CinemaBooking.Shared.Hosting.Security;

public static class KeycloakRoleMapper
{
    public static readonly IReadOnlySet<string> CanonicalRoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "ADMIN",
        "STAFF",
        "CUSTOMER"
    };

    public static IReadOnlyList<string> ExtractCanonicalRealmRoles(ClaimsPrincipal? principal)
    {
        var realmAccess = principal?.FindFirst("realm_access");
        if (realmAccess == null || string.IsNullOrWhiteSpace(realmAccess.Value))
        {
            return Array.Empty<string>();
        }

        try
        {
            using var doc = JsonDocument.Parse(realmAccess.Value);
            if (!doc.RootElement.TryGetProperty("roles", out var roles) || roles.ValueKind != JsonValueKind.Array)
            {
                return Array.Empty<string>();
            }

            var result = new List<string>();
            foreach (var role in roles.EnumerateArray())
            {
                if (role.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                var roleStr = role.GetString()?.Trim().ToUpperInvariant();
                if (!string.IsNullOrEmpty(roleStr) && CanonicalRoles.Contains(roleStr))
                {
                    result.Add(roleStr);
                }
            }

            return result.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        }
        catch (JsonException)
        {
            return Array.Empty<string>();
        }
    }

    public static void AddCanonicalRoleClaims(ClaimsIdentity identity, ClaimsPrincipal principal)
    {
        foreach (var role in ExtractCanonicalRealmRoles(principal))
        {
            var alreadyHasRole = identity.HasClaim(c =>
                c.Type == ClaimTypes.Role &&
                string.Equals(c.Value, role, StringComparison.OrdinalIgnoreCase));

            if (!alreadyHasRole)
            {
                identity.AddClaim(new Claim(ClaimTypes.Role, role));
            }
        }
    }
}
