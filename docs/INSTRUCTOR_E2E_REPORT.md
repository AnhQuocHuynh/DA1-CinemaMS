# Báo cáo Kiểm thử Thực tế (E2E) & Phân tích Tính năng Bổ sung — Cinema Booking System

> **Ngày kiểm thử**: 2026-12-13  
> **Nhánh mã nguồn**: `Spring/debug-n-docs` (dựa trên `dev` `1508da46` + Track A Spring Boot & Docs)  
> **Môi trường chạy thực tế**: Docker Compose (12 Microservices + PostgreSQL 18 `pgvector 0.8.1` + Redis 7 × 2 + RabbitMQ 3.13 + Neo4j 5.23 + MongoDB 6 + Keycloak + React SPA tại `http://localhost:5173`)

---

## 1. Tổng quan Kiến trúc & Kết quả Kiểm thử Tự động

Hệ thống được tái cấu trúc từ Modular Monolith (`backend_legacy/`) sang kiến trúc **Polyglot Microservices (12 services)**:
- **6 Spring Boot 3.3 (Java 21)**: `catalog-service` (`:8081`), `showtime-service` (`:8082`), `booking-service` (`:8083`), `analytics-service` (`:8084`), `recommendation-service` (`:8085`), `rental-service` (`:8086`).
- **5 ASP.NET Core 9 (C#)**: `api-gateway` (`:5000`), `identity-service` (`:5001`), `facility-service` (`:5002`), `payment-service` (`:5003`), `notification-service` (`:5004`).
- **1 Python 3.12 (FastAPI)**: `ai-chatbot-service` (`:5005` → `:8000`, CineBot `pgvector` RAG).

### Bằng chứng Kiểm thử Tự động (chạy trực tiếp ngày 2026-12-13)

| Bộ kiểm thử | Lệnh thực thi | Kết quả | Chi tiết |
|---|---|---|---|
| Spring Boot — `catalog-service` | `mvn -B test -pl services/catalog-service` | **PASS** | 65/65 tests (gồm Content Search tiếng Việt không dấu & ranking) |
| Spring Boot — `showtime-service` | `mvn -B test -pl services/showtime-service` | **PASS** | 62/62 tests (Redis hold, fallback confirm, rental overlap guard) |
| Spring Boot — `booking-service` | `mvn -B test -pl services/booking-service` | **PASS** | 121/121 tests (Payment saga consumers, compensation, khóa `/orders/{id}/pay`) |
| Spring Boot — `analytics-service` | `mvn -B test -pl services/analytics-service` | **PASS** | 18/18 tests (explicit AMQP bindings, `analytics_users` sync) |
| Spring Boot — `recommendation-service` | `mvn -B test -pl services/recommendation-service` | **PASS** | 39/39 tests (Neo4j Testcontainers + Uncertainty Top-K) |
| Spring Boot — `rental-service` | `mvn -B test -pl services/rental-service` | **PASS** | 44/44 tests (zero-hop `X-Cinema-Id`, pricing, report, guard) |
| **Tổng Spring Boot (6 services)** | — | **PASS** | **349/349 tests (0 failures, 0 errors, 0 skipped)** |
| ASP.NET Core Unit Tests (4 services) | `dotnet test --filter "FullyQualifiedName~Unit"` | **PASS** | **302/302 tests** (Facility 45, Identity 115, Payment 72, Notification 70) |

---

## 2. Phân tích Các Tính năng Bổ sung (Theo Kế hoạch Báo cáo Giảng viên)

Chi tiết phân tích kỹ thuật đầy đủ được lưu tại [SUPPLEMENTARY_FEATURES_REPORT.md](./SUPPLEMENTARY_FEATURES_REPORT.md) (theo kế hoạch `docs/ROADMAP.md` §3):

| Tính năng bổ sung | Bài toán & Thiết kế chính | Giới hạn hiện tại | Bằng chứng kiểm thử |
|---|---|---|---|
| **1. Tìm kiếm theo nội dung phim (Content Search)** | Chuẩn hóa Unicode NFD + `đ/Đ → d` trong `CatalogContentSearchSupport`, tách token không phụ thuộc thứ tự từ trên `title`, `description`, `aiSummary`, `genres`, `director`, `actors`; xếp hạng `title > description > genre`; trả `matchedIn` + `snippet`. | Xếp hạng trong bộ nhớ phù hợp danh mục rạp vừa/nhỏ; chưa xử lý từ đồng nghĩa ngữ nghĩa (ngữ nghĩa do CineBot RAG đảm nhiệm). | `CatalogServiceImplTest` + Ảnh `#03` (`tho oi` → `Thỏ ơi!!` #1). |
| **2. Thuê phòng chiếu riêng (Private Room Rental)** | `rental-service` tính giá phía server theo bảng giá phòng + hệ số cuối tuần (`1.5x`) và giờ cao điểm (`1.2x`), đệm chuyển ca 15 phút, chặn trùng lịch hai chiều với `showtime-service`, phân quyền chi nhánh bằng zero-hop `X-Cinema-Id`, báo cáo doanh thu `/api/rentals/report`. | Thanh toán online đang qua feature flag chờ `payment-service` hỗ trợ rental saga; thông báo rental cần ASP.NET Track B mở `POST /internal/notifications`. | `RentalServiceTest` (40) + `RentalActorResolverTest` (4) + Ảnh `#12`, `#24`. |
| **3. Gợi ý phim (Recommendations)** | Kết hợp 2 động cơ: **Neo4j Graph** (collaborative filtering + tương đồng + phổ biến) và **Uncertainty Top-K** (`cinema_recommendation_db` + `user_ratings` đồng bộ từ `review.created`). | Người dùng mới hoàn toàn fallback về phim phổ biến Neo4j. | 39 tests (`Neo4jRecommendationGraphStoreTest`, `UncertaintyRecommendationTest`) + Ảnh `#07`, `#11`. |
| **4. Thẩm quyền giá & Payment Saga** | `booking-service` tự tính giá từ ghế giữ hợp lệ + voucher; khóa `POST /api/orders/{id}/pay` cho customer (`DIRECT_HTTP_PAY_DISABLED`); đồng bộ hold TTL 10 phút, tự chữa zombie hold, fallback confirm và bù trừ hoàn tiền bất đồng bộ qua `order.cancelled`. | `payment-service` cần Track B chuyển `POST /api/payments/order/{orderId}/refund` sang `/internal/...`. | `OrderControllerTest`, `PaymentServiceImplTest`, `SeatReservationServiceImplTest`, 72 unit tests Payment. |
| **5. Thông báo (Notifications)** | `notification-service` (MongoDB) gửi email thật (MailKit) + đẩy real-time qua SignalR (`/hubs/notifications`) nối vào chuông thông báo trên SPA. | SMS dùng `DummySmsSender` (chỉ ghi log); cần Track B vá IDOR ở `GET /api/notifications/{id}`. | 70 unit tests Notification + Ảnh `#07`. |
| **6. AI Tóm tắt & Chatbot CineBot RAG** | Gemini AI tóm tắt nội dung phim (`catalog-service`) và tổng hợp đánh giá (`booking-service`); CineBot (Python FastAPI + `pgvector 0.8.1` + Redis L1/L2 cache) hỗ trợ song ngữ EN/VI + chống prompt-injection/hallucination. | Phụ thuộc `GEMINI_API_KEY` khi sinh văn bản live (không có key thì rơi về chế độ offline/rỗng an toàn). | `GeminiMovieSummaryClientTest`, `MovieSummaryE2ETest` + Ảnh `#04`, `#06`. |

---

## 3. Bảng Tổng hợp Kết quả Kiểm thử Thực tế trên Trình duyệt Chrome (24 Flows)

| # | Luồng / Màn hình | Đường dẫn | Trạng thái | Ghi chú thực tế |
|---|---|---|---|---|
| 01 | Health Check 12 Services | `/health-check` | **PASS (Degraded)** | 11/12 microservices + Redis `Healthy`; riêng probe `keycloak` báo `Unhealthy` (dù OIDC login hoạt động bình thường). |
| 02 | Trang chủ (Guest) | `/` | **PASS** | Hiển thị Hero Banner, Popular Movies, Current Screenings, Featured Showcase từ dữ liệu backend. |
| 03 | Tìm kiếm nội dung không dấu | `/movies/search?q=tho+oi` | **PASS** | Tìm `tho oi` không dấu trả đúng `Thỏ ơi!!` ở vị trí #1. Ghi nhận lỗi nhỏ UI: chuỗi `{{query}}` chưa nội suy ở tiêu đề. |
| 04 | Chi tiết phim + AI Summary + Review | `/movies/4` | **PASS** | Hiển thị đủ metadata, **AI Overview** (115 từ), **Reviews & Ratings** (3.5/5, 10 đánh giá). |
| 05 | Danh sách rạp | `/theaters` | **PASS** | Load 2 rạp thật (`CGV HUNG VUONG PLAZA`, `BETA THU DUC`). |
| 06 | Trợ lý AI CineBot | `/` (Widget) | **PASS** | Nút CineBot mở được, gửi câu hỏi tiếng Việt và nhận phản hồi live tức thì. |
| 07 | Đăng ký Keycloak + Trang chủ Customer | `/login` → `/` | **PASS** | Đăng ký mới `e2ecustomer1`, đăng nhập thành công, hiển thị `Recommended for You` (Top-K Match % / Confidence %) và chuông thông báo. |
| 08 | Sơ đồ ghế (Seat Map) | `/user/booking/1` | **BLOCKED (Data)** | Giao diện Seat Map + Legend render đúng nhưng không có suất chiếu tương lai nào đang mở trong DB (và Admin Save Showtime bị 403). |
| 09 | Thanh toán (Checkout) | `/user/checkout` | **SKIPPED (Empty)** | Không có seat hold do bước 08 không có suất chiếu khả dụng. |
| 10 | Vé của tôi | `/my-tickets` | **PASS** | Render trạng thái rỗng sạch sẽ cho tài khoản mới `e2ecustomer1`. |
| 11 | Đánh giá của tôi | `/my-ratings` | **PASS** | Render đúng giao diện `Movies I rated`. |
| 12 | Thuê phòng chiếu (Customer) | `/room-rental` | **PASS** | Chọn `CGV HUNG VUONG PLAZA` → `Phong A3 (Pathway)`, ngày `2026-12-14` `10:00–12:00` → hiển thị lịch trống và báo giá live `150.000 ₫/hr` → **`300.000 ₫`**. |
| 13 | Giao diện Mobile (`390×844`) | `/` | **PASS** | Layout co giãn mượt ở 390px, thanh `MobileBottomNav` (`Home`, `Search`, `My Tickets`, `Account`) + nút CineBot hiển thị chuẩn. |
| 14 | Staff Dashboard | `/staff/dashboard` | **PASS** | `stafftest` đăng nhập thành công, hiển thị `Today's Overview` và bảng `Recent Bookings`. |
| 15 | Staff Bán vé tại quầy | `/staff/bookings/new` | **PASS** | Đầy đủ bộ chọn phim, suất chiếu, tra cứu SĐT, phương thức thanh toán, voucher và khung chọn ghế. |
| 16 | Staff Tra cứu / Soát vé | `/staff/ticket-lookup` | **PASS** | Hiển thị `TOTAL VALIDATED`, `PENDING CHECK-IN`, `SYSTEM STATUS` và danh sách đơn. |
| 17 | Staff Quản lý thuê phòng | `/staff/rentals` | **FAIL (401)** | UI `Room Rental Operations` render đúng, nhưng API trả `401 User resolution failed` (tài khoản `stafftest` thiếu đồng bộ profile trong `user_profile_db`). |
| 18 | Admin Dashboard (Analytics) | `/admin/dashboard` | **PASS** | `admintest` đăng nhập thành công; hiển thị doanh thu 30 ngày, tỷ lệ lấp đầy, Live Feed, cấu hình phòng. |
| 19 | Admin Quản lý phim | `/admin/movies` | **PASS** | Load đủ 35 phim cùng các nút `Import IMDb`, `Recalculate similarity`, `Manage Genres`, `Add Movie`. |
| 20 | Admin Quản lý rạp & phòng | `/admin/rooms` | **PASS** | Load 2 rạp (173 ghế), bung chi tiết `Phong A3 (Pathway)`, `Phong A1`, `Phong A2` + nút `CONFIGURE SEATS`. |
| 21 | Admin Quản lý suất chiếu | `/admin/showtimes` | **PASS (403 khi lưu)** | Xem danh sách & chạy `Auto-Fill Schedule` tạo 3 suất hợp lệ thành công; khi bấm `Save & Publish` bị `403 Forbidden`. |
| 22 | Admin Bảng giá & Voucher | `/admin/pricing` | **FAIL (403)** | Giao diện render đúng nhưng API tải danh sách pricing/voucher trả `403 Forbidden`. |
| 23 | Admin Phân quyền & Gán rạp | `/admin/permissions` | **PASS** | Load 10 người dùng, **có ngay tài khoản `E2E Customer (e2ecustomer1@cinema.com)` vừa đăng ký** — chứng minh đồng bộ Keycloak → Identity hoạt động thật. |
| 24 | Admin Báo cáo & Quản lý Thuê phòng | `/admin/rentals` | **PASS** | Load 12 đơn thuê, `CONFIRMED REVENUE: 150.240 ₫`, `PENDING REFUNDS: 1`, biểu đồ doanh thu theo phòng (`Phong A1`, `Phong A3`) và nút `Complete Refund`. |

---

## 4. Bằng chứng Ảnh chụp Màn hình (24 Flows Thực tế)

### 4.1. Hệ thống & Cổng Khách (Public / Guest)

#### 01. Health Check 12 Microservices (`/health-check`)
![01 Health Check](./report_screenshots/01_health_check.png)

#### 02. Trang chủ công khai (`/`)
![02 Home Public](./report_screenshots/02_home_public.png)

#### 03. Tìm kiếm nội dung tiếng Việt không dấu (`/movies/search?q=tho+oi`)
![03 Content Search](./report_screenshots/03_content_search.png)

#### 04. Chi tiết phim + AI Overview + Đánh giá (`/movies/4`)
![04 Movie Detail](./report_screenshots/04_movie_detail.png)

#### 05. Danh sách rạp chiếu (`/theaters`)
![05 Theaters](./report_screenshots/05_theaters.png)

#### 06. Trợ lý AI CineBot (`CinemaAssistant` Widget)
![06 CineBot Chat](./report_screenshots/06_cinebot_chat.png)

---

### 4.2. Cổng Khách hàng (Customer — `e2ecustomer1`) & Mobile Responsive

#### 07. Trang chủ sau đăng nhập + Gợi ý phim cá nhân hóa Top-K (`/`)
![07 Customer Home](./report_screenshots/07_customer_home.png)

#### 08. Giao diện Sơ đồ ghế (`/user/booking/1` — trạng thái chưa có suất chiếu mở)
![08 Booking Seat Map](./report_screenshots/08_booking_seat_map.png)

#### 09. Giao diện Checkout (`/user/checkout` — trạng thái rỗng do bước 08)
![09 Checkout](./report_screenshots/09_checkout.png)

#### 10. Quản lý vé của tôi (`/my-tickets`)
![10 My Tickets](./report_screenshots/10_my_tickets.png)

#### 11. Danh sách phim đã đánh giá (`/my-ratings`)
![11 My Ratings](./report_screenshots/11_my_ratings.png)

#### 12. Đặt thuê phòng chiếu riêng & Báo giá tự động (`/room-rental`)
![12 Customer Room Rental](./report_screenshots/12_customer_room_rental.png)

#### 13. Giao diện Mobile `390×844` + `MobileBottomNav` (`/`)
![13 Mobile Responsive](./report_screenshots/13_mobile_responsive.png)

---

### 4.3. Cổng Nhân viên (Staff — `stafftest`)

#### 14. Staff Dashboard (`/staff/dashboard`)
![14 Staff Dashboard](./report_screenshots/14_staff_dashboard.png)

#### 15. Bán vé tại quầy (`/staff/bookings/new`)
![15 Staff Counter Booking](./report_screenshots/15_staff_counter_booking.png)

#### 16. Tra cứu & Soát vé (`/staff/ticket-lookup`)
![16 Staff Ticket Lookup](./report_screenshots/16_staff_ticket_lookup.png)

#### 17. Quản lý thuê phòng chi nhánh (`/staff/rentals` — ghi nhận 401 do thiếu profile `stafftest`)
![17 Staff Rentals](./report_screenshots/17_staff_rentals.png)

---

### 4.4. Cổng Quản trị (Admin — `admintest`)

#### 18. Admin Dashboard — Analytics (`/admin/dashboard`)
![18 Admin Dashboard](./report_screenshots/18_admin_dashboard.png)

#### 19. Quản lý Phim + Import IMDb + Recalculate Similarity (`/admin/movies`)
![19 Admin Movies](./report_screenshots/19_admin_movies.png)

#### 20. Quản lý Rạp & Phòng chiếu (`/admin/rooms`)
![20 Admin Rooms](./report_screenshots/20_admin_rooms.png)

#### 21. Quản lý Suất chiếu (`/admin/showtimes`)
![21 Admin Showtimes](./report_screenshots/21_admin_showtimes.png)

#### 22. Quản lý Giá & Voucher (`/admin/pricing` — ghi nhận 403)
![22 Admin Pricing](./report_screenshots/22_admin_pricing.png)

#### 23. Quản lý Phân quyền & Đồng bộ User Keycloak (`/admin/permissions`)
![23 Admin Permissions](./report_screenshots/23_admin_permissions.png)

#### 24. Quản lý & Báo cáo Doanh thu Thuê phòng (`/admin/rentals`)
![24 Admin Rentals Report](./report_screenshots/24_admin_rentals_report.png)

---

## 5. Các vấn đề thực tế ghi nhận & Hướng xử lý tiếp theo

1. **RBAC `403` cho `admintest` trên `/admin/pricing` và `Save & Publish` của `/admin/showtimes`**: cần kiểm tra role policy giữa `api-gateway` và `booking-service`/`showtime-service` khi `admintest` gửi request (nằm trong phạm vi đồng bộ Auth/Gateway của [ASPNET_TRACK_B_HANDOFF.md](./ASPNET_TRACK_B_HANDOFF.md)).
2. **Đồng bộ profile `stafftest` (`401 User resolution failed` trên `/staff/rentals`)**: tài khoản seed `stafftest` trong Keycloak chưa có bản ghi tương ứng trong `user_profile_db` của `identity-service` và chưa được gán `cinema_id`, khiến Gateway trả `401` khi resolve user ID.
3. **Dữ liệu seed suất chiếu**: chưa có suất chiếu tương lai nào đang mở trong ngày `2026-12-13` nên luồng giữ ghế + checkout chưa có dữ liệu ghế hoạt động.
4. **Lỗi UI nhỏ ở `/movies/search`**: chuỗi dịch `Showing 5 results for "{{query}}"` chưa nội suy biến `query`, và tiêu đề phim `Mission: Impossible` có ký tự mojibake trong DB seed.
5. **Health probe `keycloak`**: báo `Unhealthy` trên Gateway dù Keycloak hoạt động bình thường (do cổng management health `:9000` của Keycloak).
