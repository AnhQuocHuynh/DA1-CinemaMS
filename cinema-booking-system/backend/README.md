# Cinema Backend Services

This folder is the microservice stack. `../backend_legacy` remains the rollback monolith until cutover gates pass. Feature progress is in `../../docs/CURRENT_STATE.md`.

## Current Status

- `services/catalog-service` (`:8081`) owns catalog data: movies, genres, events, Gemini AI summaries, IMDb sync/bulk import, and ranked diacritic-insensitive content search (`GET /api/catalog/search`).
- `services/facility-service` (`:5002`, DB `facility_db`) is the ASP.NET cinema, room, and seat-template service. Contract changes belong to the ASP.NET owner; see `../docs/architecture.md`.
- `services/showtime-service` (`:8082`) owns showtimes, showtime seats, Redis 10m seat holds (with zombie-hold self-healing and fallback confirmation), and rental overlap guards.
- `services/booking-service` (`:8083`) owns orders, tickets, vouchers, reviews (with Gemini AI review insights), staff counter booking/dashboard (`/api/staff/**` with `X-Cinema-Id` isolation), payment event consumers, and async `order.cancelled` compensation. Direct `POST /api/orders/{id}/pay` is disabled for customers by default (`BOOKING_DIRECT_HTTP_PAY_ENABLED=false`).
- `services/analytics-service` (`:8084`) maintains a PostgreSQL dashboard read model through durable, idempotent RabbitMQ projections (`order.paid`, `order.refunded`, `movie.*`).
- `services/recommendation-service` (`:8085`) serves Neo4j-backed popular, similar, personalized, and hybrid recommendations plus PostgreSQL `user_ratings` uncertainty Top-K (`cinema_recommendation_db`).
- `services/rental-service` (`:8086`, DB `cinema_rental_db`) owns private room rental quotes, requests, approval/rejection (zero-hop `X-Cinema-Id` staff scoping), payment confirmation, cancellation, room rates, and reports.
- `identity-service` (`:5001`), `payment-service` (`:5003`), `notification-service` (`:5004`, MongoDB), and `api-gateway` (`:5000`) are ASP.NET services in this tree.
- `services/ai-chatbot-service` (`:5005` → `:8000`, DB `ai_chatbot_db` with `pgvector 0.8.1`) is the Python 3.12 FastAPI CineBot RAG service.
- Spring `CINEMA_SECURITY_JWT_ENABLED` still defaults to `false` in Compose. The gateway validates Keycloak tokens.
- `../backend_legacy` remains the rollback source. Traffic has not been cut over.

## Verify

From `cinema-booking-system/backend`:

```powershell
& ..\..\.codex-tools\apache-maven-3.9.9\bin\mvn.cmd clean verify
```

If Maven is available globally, `mvn clean verify` is enough.

Runtime smoke test after services are running:

```powershell
.\infrastructure\smoke-test.ps1
```

To build/start the Docker stack and then smoke test it:

```powershell
.\infrastructure\smoke-test.ps1 -StartCompose
```

Add `-StopCompose` when the script should tear the stack down after the checks.

To verify RabbitMQ delivery, duplicate handling, stale-event ordering, Analytics
projection, and Recommendation projection in one disposable evidence flow:

```powershell
.\infrastructure\event-flow-smoke.ps1 -StartCompose -StopCompose
```

## Run Services With Docker

From `cinema-booking-system/backend`:

```powershell
docker compose -f infrastructure\docker-compose.yml up --build
```

That stack includes `cinema-frontend` at `http://localhost:5173`. The image bakes the gateway URL `http://localhost:5000/api` and Keycloak `http://localhost:8080`. Rebuild the frontend image after changing `API_GATEWAY_PORT` or `KC_PORT`. Stop `npm run dev` before starting the container, because both use port `5173`.

Catalog API:

- Service: `http://localhost:8081`
- Health: `http://localhost:8081/actuator/health`
- Database: `localhost:5432/cinema_catalog_db`

Facility API:

- Service: `http://localhost:5002`
- Health: `http://localhost:5002/health`
- Database: `localhost:5432/facility_db`

Showtime API:

- Service: `http://localhost:8082`
- Health: `http://localhost:8082/actuator/health`
- Database: `localhost:5432/cinema_showtime_db`
- Redis: `localhost:6380`

Booking API:

- Service: `http://localhost:8083`
- Health: `http://localhost:8083/actuator/health`
- Database: `localhost:5432/cinema_booking_db`

Analytics API:

- Service: `http://localhost:8084`
- Health: `http://localhost:8084/actuator/health`
- Database: `localhost:5432/cinema_analytics_db`

Recommendation API:

- Service: `http://localhost:8085`
- Health: `http://localhost:8085/actuator/health`

The microservices share a single PostgreSQL 18 container on host port `5432`. `init-multiple-databases.sql` creates `cinema_catalog_db`, `cinema_showtime_db`, `cinema_booking_db`, `cinema_analytics_db`, `keycloak_db`, `user_profile_db`, `payment_db`, and `facility_db`. Notification uses MongoDB. Showtime Redis uses host port `6380`. Shared Redis is on `6379`. Gateway is `http://localhost:5000`. Identity is `5001`, Payment `5003`, Notification `5004`, Keycloak `8080`.

Internal service-to-service endpoints under `/internal/**` require `X-Internal-Token`. For local Docker, set `INTERNAL_API_TOKEN` or use the documented dev default `local-dev-internal-token`.

## Keycloak Integration

Catalog, Showtime, Booking, Analytics, and Recommendation can validate Keycloak
JWTs directly as OAuth2 Resource Servers. Facility, Identity, Payment,
Notification, and the gateway validate JWTs in ASP.NET.

Keycloak and the gateway are in Compose. Spring JWT enforcement stays opt-in.
Configure the Spring services with:

- `CINEMA_SECURITY_JWT_ENABLED=true`
- `KEYCLOAK_ISSUER_URI`: exact canonical realm issuer from the token `iss`
- `KEYCLOAK_AUDIENCE`: required backend audience, default `cinema-api`
- `KEYCLOAK_JWK_SET_URI`: optional internal JWKS backchannel URL when containers
  cannot reach discovery through the canonical issuer hostname

When JWT enforcement is enabled, the services validate signature, issuer,
audience, expiry, and not-before time. Keycloak realm roles map only `ADMIN`,
`STAFF`, and `CUSTOMER` to Spring `ROLE_*` authorities; system roles and legacy
`USER` are ignored. Booking, Showtime seat holds, and personalized
Recommendation use the signed numeric `user_id` claim and reject conflicting
body, query, path, or transitional header values.

Compose still defaults `CINEMA_SECURITY_JWT_ENABLED` to `false`. Turn it on
only after the gateway forwards the original bearer token and the real-token
suite passes. See `../docs/authentication_integration_contract.md`.

RabbitMQ is declared at `localhost:5672` (management UI `http://localhost:15672`). Docker enables the Catalog and Booking outbox relays with the `cinema` user; set `RABBITMQ_PASSWORD` outside local development. Local service runs leave `OUTBOX_DISPATCHER_ENABLED=false` unless a reachable broker and the matching exchanges are configured.

Catalog uses `SHOWTIME_SERVICE_URL` to create and delete event showtimes through Showtime internal command endpoints.
Facility uses `SHOWTIME_SERVICE_URL` to call Showtime internal guard endpoints before destructive cinema/room deactivation.
Booking uses `CATALOG_SERVICE_URL`, `FACILITY_SERVICE_URL`, and `SHOWTIME_SERVICE_URL` for read enrichment and seat-reservation state transitions.

## Run Catalog Service Locally

Start PostgreSQL with database `cinema_catalog_db`, then run:

```powershell
cd services\catalog-service
& ..\..\..\.codex-tools\apache-maven-3.9.9\bin\mvn.cmd spring-boot:run
```

Override connection settings with:

- `SPRING_DATASOURCE_URL`
- `SPRING_DATASOURCE_USERNAME`
- `SPRING_DATASOURCE_PASSWORD`
- `SERVER_PORT`
- `INTERNAL_API_TOKEN`
- `SHOWTIME_SERVICE_URL` for Catalog event showtime sync and Facility destructive-delete validation

Facility is the ASP.NET service on port `5002`, database `facility_db`. Do not apply the Spring local-run pattern to it. `cinema_facility_db` remains only in `infrastructure/migrations/rehearsal-fixture.sql`.

## Contracts

- OpenAPI drafts: `shared/contracts/catalog-service.openapi.yml`, `shared/contracts/facility-service.openapi.yml`, `shared/contracts/showtime-service.openapi.yml`, `shared/contracts/booking-service.openapi.yml`
- Event contracts: `shared/events/README.md` (Catalog, Booking, and Payment consumer contract)

Contracts are versioned before wiring consumers so downstream services can be migrated without direct repository access.

Catalog and Booking write domain events into local `outbox_events` tables in the same transaction as the domain change. Their opt-in relay publishes pending rows to durable topic exchanges and retries failures with exponential backoff; rows that fail ten times become `FAILED` for manual inspection. The relay is at-least-once, so consumers must deduplicate on the envelope `eventId`.

## Data Migration

Guarded export/restore scripts and rollback notes live in `infrastructure/migrations/`. Run them only against a copied legacy database first; the scripts are not a cutover by themselves.
Use `-DryRun` on export/restore scripts before touching real databases, and run `infrastructure\migrations\verify-service-counts.ps1` before any route switch. Verification compares row counts, order-independent content fingerprints, and owned ID-sequence state so the first post-cutover write cannot reuse an existing ID.

The complete migration procedure can be rehearsed against an isolated PostgreSQL
fixture on host port `55432` without touching existing databases:

```powershell
.\infrastructure\migrations\migration-rehearsal.ps1
```
