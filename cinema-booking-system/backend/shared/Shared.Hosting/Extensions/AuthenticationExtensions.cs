using CinemaBooking.Shared.Hosting.Security;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using System.Security.Claims;

namespace CinemaBooking.Shared.Hosting.Extensions;

public static class AuthenticationExtensions
{
    public static IServiceCollection AddCinemaAuthentication(
        this IServiceCollection services,
        IConfiguration configuration,
        Action<JwtBearerOptions>? configureOptions = null)
    {
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options =>
            {
                options.Authority = configuration["Jwt:Authority"];
                options.Audience = configuration["Jwt:Audience"];
                options.RequireHttpsMetadata = configuration.GetValue<bool>("Jwt:RequireHttpsMetadata");
                
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuerSigningKey = true,
                    ValidateIssuer = true,
                    ValidIssuer = configuration["Jwt:ValidIssuer"] ?? configuration["Jwt:Authority"],
                    ValidateAudience = true,
                    ValidateLifetime = true,
                    NameClaimType = "preferred_username",
                    RoleClaimType = ClaimTypes.Role
                };
                
                options.Events = new JwtBearerEvents
                {
                    OnTokenValidated = context =>
                    {
                        var identity = context.Principal?.Identity as ClaimsIdentity;
                        if (identity == null) return Task.CompletedTask;

                        // 1. Map canonical Keycloak realm roles to standard Role claims
                        KeycloakRoleMapper.AddCanonicalRoleClaims(identity, context.Principal!);

                        // 2. Prefer signed user_id JWT claim; fall back to Gateway-injected X-User-Id during transition
                        string? resolvedUserId = null;
                        var signedUserId = context.Principal?.FindFirst("user_id")?.Value;
                        context.Request.Headers.TryGetValue("X-User-Id", out var userIdValues);
                        var headerUserId = userIdValues.ToString().Trim();

                        if (long.TryParse(signedUserId, out var parsedSigned) && parsedSigned > 0)
                        {
                            resolvedUserId = parsedSigned.ToString();
                            if (!string.IsNullOrEmpty(headerUserId) &&
                                !string.Equals(headerUserId, resolvedUserId, StringComparison.Ordinal))
                            {
                                context.Fail("X-User-Id does not match the signed user_id claim.");
                                return Task.CompletedTask;
                            }
                        }
                        else if (!string.IsNullOrEmpty(headerUserId) &&
                                 long.TryParse(headerUserId, out var parsedHeader) &&
                                 parsedHeader > 0)
                        {
                            // Transitional Gateway mapping — service ports must not be exposed publicly in production.
                            resolvedUserId = parsedHeader.ToString();
                        }

                        if (resolvedUserId != null)
                        {
                            identity.AddClaim(new Claim("internal_user_id", resolvedUserId));

                            var existingNameId = identity.FindFirst(ClaimTypes.NameIdentifier);
                            if (existingNameId != null)
                            {
                                identity.RemoveClaim(existingNameId);
                            }
                            identity.AddClaim(new Claim(ClaimTypes.NameIdentifier, resolvedUserId));
                        }

                        return Task.CompletedTask;
                    }
                };

                configureOptions?.Invoke(options);
            });
            
        services.AddAuthorization();
        
        return services;
    }
}
