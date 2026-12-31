# Supplementary Features Analysis Report

Updated: 2026-12-13  
Branch: `dev`  
Scope: Features beyond the original core ticket-booking workflow (see `docs/ROADMAP.md` §3).

---

## 1. Content Search (`catalog-service`)

- **User problem**: Substring `LIKE` queries required exact word order and exact Vietnamese diacritics, could not search genre names, and gave no indication whether a result matched the title or the plot.
- **Chosen design**:
  - `GET /api/catalog/search` keeps the existing query parameters (`keyword`, `genreId`, `fromDate`, `toDate`, `status`, `page`, `size`) for backward compatibility.
  - When `keyword` is present, `CatalogServiceImpl` loads filtered active movies (`MovieRepository.findActiveMoviesForContentSearch`) and ranks them with `CatalogContentSearchSupport`:
    - Normalizes both query and corpus using Unicode NFD diacritic stripping plus explicit `đ/Đ -> d` folding.
    - Tokenizes the query for order-independent multi-word matching across `title`, `description`, `aiSummary`, `genres`, `director`, and `actors`.
    - Ranks exact/phrase title hits (300) > all-token title hits (240) > plot phrase hits (160) > plot all-token hits (130) > genre hits (90) > cross-field hits (70).
    - Extends `MovieResponse` with `matchedIn` (`title`, `description`, or `genre`) and a centered ~160-character `snippet`.
- **Limits**:
  - In-memory ranking over filtered active movies fits university/regional cinema catalog sizes (tens to hundreds of active titles). Very large catalogs (100k+ titles) should move to PostgreSQL GIN `tsvector` + `unaccent` or OpenSearch.
  - Synonyms and semantic paraphrasing are not handled by lexical search (semantic movie Q&A is handled separately by CineBot `pgvector` RAG).
- **Protecting tests**: `CatalogServiceImplTest` (`search_MatchesPlotOnlyAndReturnsDescriptionSnippet`, `search_RanksTitleMatchAboveDescriptionMatchAndSupportsVietnameseNoDiacritics`, `search_WithKeyword_ReturnsUnifiedResults`).

---

## 2. Private Room Rental (`rental-service`, `showtime-service`, Frontend)

- **User problem**: Customers need to book an entire screening room for private events without colliding with scheduled movie showtimes, while cinema staff/admins need branch-scoped approval, pricing, and revenue reporting.
- **Chosen design**:
  - Dedicated Spring Boot `rental-service` (`:8086`, `cinema_rental_db`) with server-side pricing (`POST /api/rentals/quote`) computed from `rental_room_rates` (or default rate), rounded up to whole hours, with weekend (`1.5x`) and peak-hour (`1.2x`, 18:00–22:00) multipliers.
  - Mutual conflict blocking with a 15-minute turnover buffer: `rental-service` checks `showtime-service` (`/internal/showtimes/rooms/{roomId}/overlaps`), and `showtime-service` checks `rental-service` (`HttpRentalSlotGuard`) before creating showtimes.
  - Approval and cancellation authorization uses zero-hop cinema scoping (`X-Cinema-Id` header forwarded by API Gateway or JWT `cinema_id` claim): `ADMIN` manages all cinemas; `STAFF` manages only their assigned cinema.
  - Reporting endpoint `GET /api/rentals/report` aggregates rental count, confirmed revenue, and breakdowns by room and day; wired to `AdminRentalManagement` and `StaffRentalManagement`.
- **Limits**:
  - Online rental payment confirmation (`POST /api/rentals/{id}/pay/confirm`) is currently gated behind `app.rental.direct-online-confirm-enabled` until `payment-service` adds a dedicated rental payment saga.
  - Rental status push notifications depend on ASP.NET Track B exposing `POST /internal/notifications` (see `docs/ASPNET_TRACK_B_HANDOFF.md`).
- **Protecting tests**: `RentalServiceTest` (40 tests covering pricing, turnover padding, overlap rejection, approve/reject/cancel/refund rules, cinema scope, report, and disabled direct online confirm), `RentalActorResolverTest` (4 tests covering zero-hop `X-Cinema-Id` and JWT claims), and `ShowtimeServiceImplTest` rental overlap guard tests.

---

## 3. Recommendations (`recommendation-service`)

- **User problem**: Users browsing a growing catalog need personalized movie suggestions that work both for cold-start guests and returning viewers with explicit ratings or booking history.
- **Chosen design**:
  - Dual-engine Spring Boot `recommendation-service` (`:8085`):
    - **Neo4j Graph Engine**: consumes `movie.*`, `order.paid`, `order.refunded`, and `review.created` from RabbitMQ (`recommendation.catalog.v1`, `recommendation.booking.v1`) with atomic processed-event markers and stale-timestamp guards. Serves collaborative filtering, similar movies, and popularity fallback.
    - **Uncertainty Top-K Engine** (`cinema_recommendation_db`): stores 1–5 `user_ratings` (also synced from visible `review.created` events) and computes movie feature dissimilarity using catalog metadata (`imdb_rating`, `region`, `director`, `actors`, `genres`) to serve `/api/recommendations/top-k` and `/api/recommendations/predict`.
  - Explicit AMQP bindings (`order.paid`, `order.refunded`, `review.created`) prevent `order.created`/`order.cancelled` from poisoning DLQs.
- **Limits**:
  - Cold-start users with no ratings fall back to Neo4j popular movies; if both Neo4j and bookings are empty, fallback returns an empty list rather than synthetic data.
  - Graph startup defers connectivity and retries schema initialization if Neo4j boots slowly.
- **Protecting tests**: `Neo4jRecommendationGraphStoreTest`, `RecommendationGraphResilienceTest`, `RecommendationEventMessageHandlerTest`, `RecommendationAmqpConfigurationTest`, `UncertaintyRecommendationTest`, `DefaultRecommendationServiceTest` (39 tests total).

---

## 4. Payment Amount Authority & Saga Compensation (`booking-service`, `showtime-service`, `payment-service`)

- **User problem**: Accepting payment amounts from the browser allows price tampering; mismatched hold vs payment timeouts (10m vs 15m) caused zombie `HELD` seats and charged-without-ticket DLQ drops.
- **Chosen design**:
  - Server-side pricing: `booking-service` computes `totalAmount` and `finalAmount` from validated held seats and vouchers; `payment-service` reads the authoritative amount from the order/payment slot rather than trusting client-submitted totals.
  - Direct `POST /api/orders/{id}/pay` is locked for customers by default (`BOOKING_DIRECT_HTTP_PAY_ENABLED=false`) so orders must complete through `payment-service` saga events (`payment.completed` / `payment.failed` / `payment.refunded`).
  - Timeout alignment & self-healing: 10-minute seat hold TTL matches 10-minute payment slot timeout; `showtime-service` self-heals expired `HELD` seats and performs atomic `softLockExpiredHolds` fallback confirmation if seats are still free after Redis TTL expiry.
  - Async compensation: if seats were taken by another user (`SEAT_ALREADY_TAKEN`) when `payment.completed` arrives, `booking-service` cancels the order and emits `order.cancelled` (`SEATS_UNAVAILABLE_AFTER_PAYMENT`) via transactional outbox so `payment-service` refunds asynchronously without DLQ poisoning.
- **Limits**:
  - `payment-service` still needs ASP.NET Track B to move `[AllowAnonymous]` `POST /api/payments/order/{orderId}/refund` to `/internal/payments/order/{orderId}/refund` (Spring `HttpPaymentService` already supports configurable `PAYMENT_REFUND_PATH`).
  - DLQ redrive UI/endpoint is intentionally out of scope for this university project.
- **Protecting tests**: `OrderControllerTest`, `OrderServiceImplTest`, `PaymentServiceImplTest`, `PaymentEventProcessorTest`, `SeatReservationServiceImplTest`, and `PaymentService.Test` (72 unit tests).

---

## 5. Notifications (`notification-service`, Frontend)

- **User problem**: Customers need immediate booking/refund confirmations and real-time UI feedback; admins need live operational awareness.
- **Chosen design**:
  - ASP.NET `notification-service` (`:5004`, MongoDB) consumes RabbitMQ user, order, payment, review, and showtime events.
  - Dispatches real SMTP email via MailKit and real-time in-app push notifications via SignalR (`/hubs/notifications`), routed through API Gateway and connected in `App.tsx` (`notificationHubService` + `NotificationBell`).
- **Limits**:
  - SMS is implemented as `DummySmsSender` (log-only stub; no paid SMS gateway configured).
  - Track B must fix `GET /api/notifications/{id}` ownership validation (IDOR) and add `POST /internal/notifications` for `rental-service`.
- **Protecting tests**: `NotificationService.Test` (70 unit tests passing).

---

## 6. AI Movie/Review Summaries & CineBot RAG (`catalog-service`, `booking-service`, `ai-chatbot-service`)

- **User problem**: Viewers want concise plot and review takeaways plus a bilingual (EN/VI) assistant for FAQs, movie discovery, live showtimes, and booking lookup.
- **Chosen design**:
  - `catalog-service` and `booking-service` call Gemini (`CINEMA_AI_ENABLED=true`, `GEMINI_API_KEY`) to generate and cache movie `aiSummary` and review `aiSummary` + `keywords` (`review_ai_summaries`), degrading gracefully to empty when disabled or unavailable.
  - `ai-chatbot-service` (`:5005`, Python 3.12 FastAPI + PostgreSQL `pgvector 0.8.1` + Redis) provides bilingual RAG over FAQs and movie embeddings (kept in sync via RabbitMQ `catalog.events`), live pre-retrieval from Catalog/Showtime/Recommendation/Booking, L1 Redis + L2 semantic caching, prompt-injection & hallucination guardrails, and SSE streaming to the `CinemaAssistant` widget.
- **Limits**:
  - Requires external `GEMINI_API_KEY` (or `OPENAI_API_KEY` fallback for CineBot) for live generation; falls back to offline deterministic mode / empty summaries without keys.
- **Protecting tests**: `GeminiMovieSummaryClientTest`, `MovieSummaryE2ETest`, `ReviewServiceImplTest`, and `ai-chatbot-service` pytest suite in CI (`run-tests.yml`).
