# ASP.NET Track B Handoff — Pending Security & Runtime Fixes

Updated: 2026-12-13  
Branch: `dev`  
Owner: ASP.NET Core 9 workstream (`Shared.Hosting`, `api-gateway`, `facility-service`, `identity-service`, `payment-service`, `notification-service`)

Spring Boot Track A changes are complete and backward-compatible with the current ASP.NET services. Complete the 6 items below independently, then flip the matching Spring/Compose flags noted at the end.

---

## 1. `Shared.Hosting` (`backend/shared/Shared.Hosting/`)

- **`Middleware/InternalApiSecurityMiddleware.cs`**:
  - Reverse token lookup precedence on line 28 from `_configuration["InternalApi:Token"] ?? _configuration["INTERNAL_API_TOKEN"]` to `_configuration["INTERNAL_API_TOKEN"] ?? _configuration["InternalApi:Token"]` so environment overrides are not shadowed by `appsettings.json`.
  - Replace `string.Equals` on line 36 with constant-time `CryptographicOperations.FixedTimeEquals` (Auth Contract §9.3).
- **`Extensions/AuthenticationExtensions.cs`**:
  - Filter Keycloak `realm_access.roles` to canonical application roles only (`ADMIN`, `STAFF`, `CUSTOMER`); ignore system roles (`offline_access`, `uma_authorization`, `default-roles-*`) and `USER`.
  - Prefer signed JWT `user_id` claim when present; reject or ignore conflicting caller-supplied `X-User-Id` headers on direct service calls (Auth Contract §14 #3/#5).

## 2. `api-gateway` (`backend/services/api-gateway/ApiGateway/`)

- **`Middleware/KeycloakUserIdResolutionMiddleware.cs`**:
  - Strip `X-Internal-Token` alongside `X-User-Id`, `X-Keycloak-Id`, `X-User-Roles`, `X-User-Email`, and `X-Cinema-Id` (Auth Contract §7).
  - Return `503 Service Unavailable` instead of `401 Unauthorized` when user-profile resolution fails due to downstream unavailability (Auth Contract §12).
- **`Program.cs`**:
  - Remove verbose `[JWT DEBUG]` `LogWarning` statements (Auth Contract §13).
  - Filter mapped `realm_access.roles` to canonical `ADMIN`, `STAFF`, `CUSTOMER`.
  - Use `ConfigurationOptions.Parse(redisConnectionString)` with `AbortOnConnectFail = false` for Redis startup resilience.
- Add an `ApiGateway.Test` project covering route policies, `/internal/**` blocking, header stripping, and health aggregation.

## 3. `facility-service` (`backend/services/facility-service/`)

- **`infrastructure/docker-compose.yml`**:
  - Add `ServiceUrls__ShowtimeService=http://showtime-service:8082` to `facility-service` environment (currently falls back to `http://localhost:5001` from `appsettings.json`, causing room/cinema delete guards to fail inside Docker).
- **`FacilityService.Presentation/Program.cs`**:
  - Parse Redis connection string with `AbortOnConnectFail = false` (or lazy factory) so startup and Testcontainers integration tests do not throw `RedisConnectionException`.
- **`FacilityService.Presentation/appsettings.json`**:
  - Fix typos: `"Audience": "cinema-api"` (was `"cinema_api"`) and `"RequireHttpsMetadata": false` (was `"RequireHttpsData": ""`).

## 4. `payment-service` (`backend/services/payment-service/`)

- **`PaymentService.Presentation/Controllers/RefundsController.cs` → `InternalPaymentsController.cs`**:
  - **Critical**: Remove `[AllowAnonymous]` `POST /api/payments/order/{orderId}/refund` from public `RefundsController` and move it to `InternalPaymentsController` at `POST /internal/payments/order/{orderId}/refund` (protected by `InternalApiSecurityMiddleware` and blocked externally by Gateway).
  - Once moved, set `PAYMENT_REFUND_PATH=/internal/payments/order/{orderId}/refund` on `booking-service` in Compose (Spring `HttpPaymentService` already supports this env var).
- **`infrastructure/docker-compose.yml`**:
  - Pass `INTERNAL_API_TOKEN=${INTERNAL_API_TOKEN:-local-dev-internal-token}` to `payment-service`.
- **`PaymentService.Presentation/Program.cs`**:
  - Restrict CORS instead of `AllowAnyOrigin()`.
- *(Follow-up)* Wire online room rental payments through `payment-service` (server-computed amount from `rental-service`), then set `APP_RENTAL_DIRECT_ONLINE_CONFIRM_ENABLED=false` on `rental-service`.

## 5. `notification-service` (`backend/services/notification-service/`)

- **`NotificationService.Presentation/Controllers/NotificationsController.cs`**:
  - **Critical IDOR fix**: On `GET /api/notifications/{id}`, enforce `result.UserId == currentUserId || User.IsInRole("ADMIN")`; return `403 Forbid` otherwise.
- **`NotificationService.Presentation/Program.cs` + new `InternalNotificationsController.cs`**:
  - Register `app.UseInternalApiSecurity()` and unify JWT role filtering with `Shared.Hosting`.
  - Expose `POST /internal/notifications` (protected by `X-Internal-Token`) so `rental-service` (`HttpRentalNotifier`) can persist rental status notifications without `401 Unauthorized`.
  - Once exposed, set `NOTIFICATION_CREATE_PATH=/internal/notifications` on `rental-service` in Compose.
- **`infrastructure/docker-compose.yml`**:
  - Pass `INTERNAL_API_TOKEN=${INTERNAL_API_TOKEN:-local-dev-internal-token}` to `notification-service`.

## 6. `identity-service` (`backend/services/identity-service/`)

- **`infrastructure/docker-compose.yml`**:
  - Pass `INTERNAL_API_TOKEN=${INTERNAL_API_TOKEN:-local-dev-internal-token}` to `identity-service`.
- *(Optional cleanup)* `rental-service` no longer calls `GET /internal/users/{id}/cinema-scope` (now uses zero-hop `X-Cinema-Id`). Keep or deprecate after confirming no other caller uses it.
