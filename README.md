# eSports CRM Platform

Hệ thống quản lý quan hệ đối tác, nhà tài trợ, đội tuyển và tuyển thủ eSports xây dựng trên nền tảng **Twenty CRM**, kết hợp **Portal Gateway** tự phát triển bằng Node.js để kiểm soát xác thực, phân quyền theo vai trò (**RBAC**), giới hạn phạm vi dữ liệu theo đội tuyển (**Row-Level Team Scoping**) và quy trình phê duyệt nghiệp vụ trên **Supabase PostgreSQL**.

---

## 1. Kiến trúc tổng quan

Hệ thống vận hành theo mô hình **Single Public Entrypoint (Zero-Trust Gateway)**: chỉ duy nhất container `portal` mở cổng HTTP ra bên ngoài (`8090` ở local, `80` trên AWS EC2). Container `server` (Twenty CRM) chạy nội bộ trong mạng Docker và chỉ mở cho tài khoản `Admin`.

```mermaid
flowchart LR
    Browser["Client Browser"] -->|"HTTP/WS :8090 or :80"| Portal["Portal Gateway (Node.js 22)"]
    Portal -->|"/portal & /portal-api/*"| AuthScope["Auth + RBAC + Team Scope Engine"]
    Portal -->|"Admin Session Only"| Twenty["Twenty CRM Server (:3000 internal)"]
    AuthScope -->|"pg Pool (max 2)"| Supabase[("Supabase PostgreSQL :5432")]
    Twenty -->|"TypeORM Pool (max 4)"| Supabase
    Twenty --> Redis[("Redis 7 Cache/Queue + Sessions")]
    Portal --> Redis
    Worker["Twenty Worker"] --> Supabase
    Worker --> Redis
```

### Tech Stack

| Thành phần | Công nghệ / Phiên bản | Vai trò |
| :--- | :--- | :--- |
| **Portal Backend & Proxy** | Node.js 22 (`node:http`, `pg ^8.13.1`, zero-framework) | Auth (scrypt + HMAC-SHA256), RBAC, Team Scoping, REST API, Reverse Proxy HTTP/WS |
| **Portal Frontend** | Vanilla ES Modules + CSS3 (Twenty Light Minimalist) | Giao diện Workspace theo vai trò, native `<dialog>` modals, zero `innerHTML` |
| **Core CRM Engine** | Twenty CRM (`twentycrm/twenty:latest`, NestJS + React) | Dashboard tổng hợp, Kanban Pipeline, Custom Object Metadata (dành riêng cho Root Admin) |
| **Database** | Supabase PostgreSQL (Session Pooler `:5432`) | Lưu trữ schema workspace Twenty (`workspace_*`), bảng nghiệp vụ `public.portal_*`, Triggers & Partial Unique Indexes |
| **Cache, Queue & Session** | Redis 7 Alpine (`noeviction`) | Cache và hàng đợi của Twenty. Phiên Portal lưu trong Redis, có thể cấu hình Redis riêng qua `PORTAL_REDIS_URL`. [Thực hành với hai Portal](docker/portal-sessions.md) |
| **Container Runtime** | Docker Compose v2 | Điều phối 4 service: `portal`, `server`, `worker`, `redis` |

---

## 2. Cấu trúc dự án

| Thành phần | Mã nguồn |
| --- | --- |
| Portal API, phân quyền và proxy | [backend/src](backend/src) |
| Giao diện theo vai trò | [frontend](frontend) |
| Khởi tạo PostgreSQL và quy tắc nghiệp vụ | [database](database/README.md) |
| Đóng gói và chạy dịch vụ | [Dockerfile](docker/portal.Dockerfile) và [Docker Compose](docker-compose.yml) |

## 3. Ma trận phân quyền nhanh (5 Actors)

| Actor | Giao diện sử dụng | Phạm vi dữ liệu & Quyền hạn chính |
| :--- | :--- | :--- |
| **Admin** | Portal Admin + Twenty CRM | Toàn quyền hệ thống: duyệt Role, đổi Role, khóa/mở tài khoản, gán phạm vi đội tuyển (`portal_user_scopes`), xem Audit Log, dùng Twenty CRM |
| **Team Operations Staff** | Portal Workspace | CRUD Đội tuyển, Tuyển thủ, Hợp đồng & duyệt đơn gia nhập **chỉ trong phạm vi các đội được Admin gán** (chặn `403` ngoài phạm vi) |
| **Partnership Staff** | Portal Workspace | CRUD Nhà tài trợ (`company`), Người đại diện (`person`), Cơ hội hợp tác (`opportunity`) được giao hoặc tự tạo; cập nhật tiến trình đàm phán/hợp đồng |
| **Partnership Manager** | Portal Workspace | Giám sát toàn bộ Pipeline, phân công `Partnership Staff` phụ trách, đánh giá kết quả cơ hội (1–5 sao); xem Team/Player **giới hạn theo đội được phân công** |
| **Player (Tuyển thủ)** | Portal Workspace | Tự đăng ký tài khoản (tự đồng bộ vào `_player`), cập nhật hồ sơ cá nhân, theo dõi hợp đồng, gửi/hủy đơn ứng tuyển vào đội |

> Chi tiết kỹ thuật về kiến trúc bảo mật, cơ chế khóa Twenty CRM cho non-Admin và ma trận phân quyền xem tại [docs/architecture-and-rbac.md](docs/architecture-and-rbac.md).

---

## 4. Khởi chạy nhanh (Local Development)

Nếu đã cài đặt, giữ nguyên `.env` và volume. Xác nhận đúng database trước khi chạy vì Portal có thể khởi tạo bảng và dữ liệu khi khởi động.

### Yêu cầu tiên quyết
- Docker Desktop / Docker Engine + Docker Compose v2
- Kết nối tới Supabase PostgreSQL (**Session Pooler port `5432`**) hoặc dùng bản offline [docker/docker-compose.local.yml](docker/docker-compose.local.yml)

### Các bước chạy

1. Tạo file `.env` từ bản mẫu và cấu hình `ENCRYPTION_KEY` (32-byte base64) cùng `PG_DATABASE_URL`:
   ```powershell
   if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
   ```
2. *(Chỉ chạy 1 lần khi dùng Supabase project mới)* Chạy [database/supabase-init.sql](database/supabase-init.sql) trước khi khởi động Twenty lần đầu, và áp dụng [database/esports-business-logic.sql](database/esports-business-logic.sql) sau khi workspace được khởi tạo.
3. Build và khởi động hệ thống:
   ```powershell
   docker compose up -d --build
   docker compose ps
   ```
   > **Lưu ý khởi động lần đầu:** `esports-crm-server` cần khoảng ~60–85 giây để kiểm tra migration và đăng ký 31 cron jobs trước khi mở cổng `:3000` (`healthcheck` đã cấu hình `start_period: 45s`). Có thể dùng `docker compose up -d --wait` để chờ các container `healthy` hoàn toàn.
4. Kiểm tra trạng thái & truy cập:
   - **Health Check Gateway:** `http://localhost:8090/portal-api/healthz` → `{"status":"ok"}`
   - **Portal Web App (tất cả Role):** `http://localhost:8090/portal`
   - **Twenty CRM (chỉ Root Admin):** mở qua nút **Mở giao diện Twenty CRM ↗** trong Portal sau khi đăng nhập bằng tài khoản `Admin`.

---

### Hiệu năng Portal và Twenty

Portal lưu thông tin workspace trong 60 giây, gộp các truy vấn Admin và đọc phạm vi đội song song với danh sách cơ hội. Portal vẫn xác thực tài khoản và quyền trên từng yêu cầu được bảo vệ. Compose giữ kết nối PostgreSQL nhàn rỗi trong 60 giây cho cả Portal, Twenty Server và Worker.

Xem [cấu hình kết nối và triển khai trên AWS](docs/performance.md) trước khi chạy nhiều máy cùng một Supabase. Bản phát hành Portal không tự thay cấu hình Compose hoặc Parameter Store trên EC2.

## 5. Tài liệu kỹ thuật liên quan

- [Kiến trúc hệ thống, Bảo mật Gateway & Ma trận RBAC](docs/architecture-and-rbac.md)
- [Đặc tả REST API Portal Gateway](docs/api-reference.md)
- [Khởi tạo database và các ràng buộc nghiệp vụ](database/README.md)
