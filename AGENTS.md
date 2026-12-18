# AGENTS.md

Durable rules for agents working in this repository.

## Session Startup
- Read `AGENTS.md` and `docs/SESSION_BOOTSTRAP.md` first.
- Before reading implementation files, run `git status --short --branch` and `git log --oneline --decorate --max-count=8`.
- Use the `Task-To-Files` table in `docs/SESSION_BOOTSTRAP.md` to select only the contract, module, and tests needed for the current task.
- Do not scan the whole repository or read all of `architecture_refactor.md` by default. Read `docs/CONTEXT.md`, `docs/CURRENT_STATE.md`, and detailed contracts only when the bootstrap routes the task there.
- `cinema-booking-system/backend/MIGRATION_STATUS.md` is the current source for migration evidence, blockers, and cutover gates.
- If documentation and targeted code disagree, inspect the narrow implementation and report the mismatch instead of expanding the scan without a reason.

## Repository Scope
- Workspace root: `D:\UNI_DOCS\HK6\DA1\DA1-CinemaMS`.
- Main project directory: `cinema-booking-system/`.
- Current active integration branch: `dev` (latest PR #32; `main` is behind `dev`).
- `cinema-booking-system/backend_legacy/` is the rollback monolith. Traffic has not been cut over.
- `cinema-booking-system/backend/` is the 12-service polyglot microservice stack on `dev`:
  - Spring Boot 3.3 (Java 21): `catalog-service` (`:8081`), `showtime-service` (`:8082`), `booking-service` (`:8083`), `analytics-service` (`:8084`), `recommendation-service` (`:8085`), `rental-service` (`:8086`).
  - ASP.NET Core 9 (C#): `api-gateway` (`:5000`), `identity-service` (`:5001`), `facility-service` (`:5002`), `payment-service` (`:5003`), `notification-service` (`:5004`).
  - Python 3.12 (FastAPI): `ai-chatbot-service` (`:5005` → `:8000`, CineBot `pgvector` RAG).
  - Shared infra in Compose: Keycloak (`:8080`), single PostgreSQL 18 + `pgvector 0.8.1` (`:5432`, 11 logical DBs), Redis 7 (`:6379` & showtime `:6380`), RabbitMQ 3.13 (`:5672/:15672`), Neo4j 5.23 (`:7474/:7687`), MongoDB 6 (`:27017`), Frontend Nginx (`:5173`).
- Feature progress lives in `docs/CURRENT_STATE.md`. Migration gates live in `cinema-booking-system/backend/MIGRATION_STATUS.md`. ASP.NET pending remediation items are tracked in `docs/ASPNET_TRACK_B_HANDOFF.md`. Do not treat `architecture_refactor.md` as proof that a feature is done.

## Collaboration Rules
- Do not commit unless the user explicitly asks.
- Never revert user or teammate changes without explicit approval.
- If unexpected git changes appear, stop and ask before modifying them.
- Prefer `rg`/`rg --files` for search.
- Prefer `apply_patch` for focused file edits.
- Keep Markdown handoff docs concise and factual.

## Backend Rules
- Runnable backend path: `cinema-booking-system/backend_legacy/`.
- Java version: 21. Maven project: `backend_legacy/pom.xml`.
- Backend modules live under `backend_legacy/src/main/java/com/uit/cinema/`: `core`, `iam`, `catalog`, `facility`, `showtime`, `booking`, `admin`, `staff`.
- Use DTOs and MapStruct mappers where they already exist; keep controllers thin and business rules in services.
- Database defaults are in `backend_legacy/src/main/resources/application.yml`: PostgreSQL `localhost:5432/cinema_db`, user `postgres`, password `123`; Redis `localhost:6379`.
- JWT secret in `backend_legacy/src/main/resources/application.yml` now has a valid Base64 default while still allowing `APP_JWT_SECRET` override.
- Existing manual DB patch: `backend_legacy/src/main/resources/DB_PATCH_2026_06_24_STAFF_BOOKING.sql`.
- A seat-map patch may be needed if an existing DB lacks `seat_templates.pathway`; see `docs/CURRENT_STATE.md`.

## Frontend Rules
- Frontend path: `cinema-booking-system/frontend/`.
- Stack: React 18, Vite 5, TypeScript, Zustand, Axios, Tailwind CSS.
- API base is proxied to backend in Vite; dev server defaults to `http://localhost:5173`.
- Keep FE API calls aligned with backend `/api/**` contracts and `frontend/docs/API_DOCS.md`.

## Commands
- Backend tests: `cd cinema-booking-system/backend_legacy; mvn test`.
- Extracted services: `cd cinema-booking-system/backend; mvn clean verify`.
- Backend run: `cd cinema-booking-system/backend_legacy; mvn spring-boot:run`.
- Frontend install/build: `cd cinema-booking-system/frontend; npm ci; npm run build`.
- Frontend dev: `cd cinema-booking-system/frontend; npm run dev`.
- Frontend container: `cinema-booking-system/backend/infrastructure/docker-compose.yml` service `frontend`, host port `5173`. Do not run it together with `npm run dev`.
- Full legacy app Docker compose file exists at `cinema-booking-system/docker-compose-app.yml` but references `./backend`, while the runnable backend is currently under `backend_legacy`; verify before using.
- Extracted service compose: `cd cinema-booking-system/backend; docker compose -f infrastructure/docker-compose.yml config`.

## Known Pitfalls
- `backend/target/` may contain generated classes from extracted service builds and should not be treated as source of truth.
- `backend_legacy/application.yml` comments show encoding mojibake; avoid broad reformatting unless requested.
- Full Docker may conflict with manually started `my-postgres` or `cinema-redis` containers on ports `5432`/`6379`.
- Frontend `npm run lint` may fail if ESLint 9 config is missing; build is the stronger current verification target.
