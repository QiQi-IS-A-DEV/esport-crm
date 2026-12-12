# Hướng dẫn Triển khai (Local & AWS EC2) và Xử lý Sự cố

Tài liệu hướng dẫn cấu hình môi trường, triển khai Docker Compose trên máy cá nhân và máy chủ AWS EC2 kết nối Supabase PostgreSQL.

---

## 1. Quản lý Biến môi trường (`.env`)

Tham khảo file mẫu [.env.example](../.env.example). Không bao giờ commit file `.env` hoặc khóa `*.pem` (đã được [.gitignore](../.gitignore) loại trừ).

| Biến | Giá trị Local | Giá trị AWS EC2 | Ghi chú |
| :--- | :--- | :--- | :--- |
| `TAG` | `latest` | `latest` | Image Twenty CRM (`twentycrm/twenty`) |
| `SERVER_URL` | `http://localhost:8090` | `http://<EC2-IP>` *(hoặc HTTPS domain)* | Phải trùng với URL trình duyệt truy cập Portal Gateway |
| `AUTH_COOKIE_ALLOWED_ORIGINS` | `http://localhost:8090` | `http://<EC2-IP>` *(hoặc HTTPS domain)* | Cho phép Twenty Server cấp `twenty-session` cookie qua proxy |
| `PORTAL_PORT` | `8090` | `80` | Cổng public duy nhất của `esports-crm-portal` |
| `ENCRYPTION_KEY` | `<32-byte base64>` | Giống nhau nếu dùng chung Supabase DB | Khóa mã hóa session & secret của Twenty |
| `PG_DATABASE_URL` | Supabase Session Pooler `:5432` | Supabase Session Pooler `:5432` | Bắt buộc dùng **Session mode** (`5432`), không dùng Transaction mode (`6543`) cho Twenty migrations |
| `PG_POOL_MAX_CONNECTIONS_SERVER` | `4` | `4` | Giới hạn connection pool của `server` |
| `PG_POOL_MAX_CONNECTIONS_WORKER` | `2` | `2` | Giới hạn connection pool của `worker` |
| `PG_POOL_MAX_CONNECTIONS_PORTAL` | `2` | `2` | Giới hạn connection pool của `portal` (mặc định trong `env.js`) |

> **Quy tắc giới hạn kết nối Supabase Free Tier:**
> Supabase Session Pooler hỗ trợ tối đa 15 kết nối đồng thời. Tổng `server (4) + worker (2) + portal (2) = 8` kết nối/môi trường. **Không chạy đồng thời cả Local Docker và AWS EC2 Docker cùng trỏ vào một Supabase DB** — hãy `docker compose down` ở môi trường không dùng trước khi bật môi trường còn lại.

---

## 2. Triển khai Local (Windows / Linux / macOS)

### Chế độ chuẩn (Kết nối Supabase)
```powershell
Copy-Item .env.example .env
# Điền ENCRYPTION_KEY và PG_DATABASE_URL vào .env
docker compose up -d --build --wait
docker compose ps
```

### Chế độ Offline dự phòng (Local PostgreSQL 16)
Khi mất Internet hoặc muốn chạy hoàn toàn cục bộ không qua Supabase, dùng file [docker/docker-compose.local.yml](../docker/docker-compose.local.yml):
```powershell
docker compose -f docker/docker-compose.local.yml up -d
```
*(Lưu ý: bản offline chạy riêng Twenty CRM trên `:3000` với database container `postgres:16` cục bộ).*

---

## 3. Triển khai lên AWS EC2

1. **Cấu hình Security Group trên AWS EC2:**
   - Inbound Port `22` (SSH): chỉ từ IP quản trị (`My IP`).
   - Inbound Port `80` (HTTP) / `443` (HTTPS): mở `0.0.0.0/0` cho giảng viên/người dùng truy cập.
   - **Không mở cổng `3000`, `6379`, `5432` ra Internet** vì các container này giao tiếp nội bộ qua Docker network.
2. **Chuẩn bị trên máy Local trước khi đẩy:**
   ```powershell
   docker compose down
   ```
3. **Đồng bộ mã nguồn & `.env` lên EC2 (`ubuntu@<EC2-IP>`):**
   - Cập nhật `.env` trên EC2 với:
     - `PORTAL_PORT=80`
     - `SERVER_URL=http://<EC2-IP>`
     - `AUTH_COOKIE_ALLOWED_ORIGINS=http://<EC2-IP>`
   - Chạy build & khởi động:
     ```bash
     docker compose up -d --build --wait
     docker compose ps
     curl -s http://localhost/portal-api/healthz
     ```

---

## 4. Xử lý Sự cố Thường gặp (Troubleshooting)

1. **`dependency failed to start: container esports-crm-server is unhealthy`**
   - **Nguyên nhân:** `esports-crm-server` mất ~60–85 giây khi khởi động lạnh để kiểm tra migration và đăng ký 31 cron jobs (`CronRegisterAllCommand`) trước khi lắng nghe cổng `:3000`. Nếu Docker Desktop vừa thức dậy từ chế độ sleep hoặc container trước đó từng bị đánh dấu `unhealthy`, Compose có thể báo lỗi phụ thuộc ngay lập tức.
   - **Khắc phục:** File [docker-compose.yml](../docker-compose.yml) đã cấu hình `start_period: 45s` với `retries: 30`. Khi gặp lỗi này sau khi máy ngủ, chạy:
     ```powershell
     docker compose up -d --wait
     ```
2. **Lỗi xác thực Twenty CRM (`Request origin is not allowed to receive a session cookie`):**
   - Kiểm tra `SERVER_URL` và `AUTH_COOKIE_ALLOWED_ORIGINS` trong `.env` phải khớp chính xác scheme + host + port trên thanh địa chỉ trình duyệt (ví dụ `http://localhost:8090` hoặc `http://<EC2-IP>`).
   - Không mở trực tiếp cổng `:3000` của `server` song song với cổng Gateway `:8090` vì Twenty chỉ nhận một `SERVER_URL`, gây lỗi CORS `Access-Control-Allow-Origin: *` kết hợp `credentials: true`.
3. **Không thấy dữ liệu Team/Player với tài khoản `manager@` hoặc `teamops@`:**
   - Kiểm tra bảng `public.portal_user_scopes` hoặc đăng nhập bằng `Admin` → **Tài khoản & Phân quyền** → bấm **Gán đội** cho nhân viên/manager tương ứng.
