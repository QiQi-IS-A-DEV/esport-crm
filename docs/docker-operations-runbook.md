# Docker Operations Runbook & Take-Notes

Tài liệu tổng hợp toàn bộ cấu hình Docker đã thiết lập trong dự án, danh sách lệnh vận hành/debug thực tế và các ghi chú (take-notes) rút ra từ những lỗi đã gặp.

---

## 1. Kiến trúc 4 Container trong [docker-compose.yml](../docker-compose.yml)

Project chạy dưới tên Compose stack `esports-crm` gồm 4 service:

| Container | Service | Image / Build | Cổng | Vai trò & Phụ thuộc |
| :--- | :--- | :--- | :--- | :--- |
| `esports-crm-redis` | `redis` | `redis:7-alpine` | `6379/tcp` (nội bộ) | Cache & BullMQ queue (`--maxmemory-policy noeviction`) |
| `esports-crm-server` | `server` | `twentycrm/twenty:${TAG:-latest}` | `3000/tcp` (`expose` nội bộ) | Core Twenty CRM (NestJS + React). Đợi `redis` healthy |
| `esports-crm-worker` | `worker` | `twentycrm/twenty:${TAG:-latest}` | Không mở cổng | Xử lý job nền (`yarn worker:prod`). Đợi `redis` + `server` healthy |
| `esports-crm-portal` | `portal` | Build từ [docker/portal.Dockerfile](../docker/portal.Dockerfile) | `${PORTAL_PORT:-8090}->8080/tcp` | Cổng duy nhất ra ngoài (`backend/` + `frontend/`). Đợi `server` healthy |

> **Volume dùng chung:** `server-local-data` mount vào `/app/packages/twenty-server/.local-storage` trên cả `server` và `worker`. **Không** dùng `docker compose down -v` khi dừng thông thường nếu không muốn xóa dữ liệu lưu cục bộ trong volume này.

---

## 2. Các cấu hình Docker quan trọng đã áp dụng & Lý do

### 2.1. Cô lập `server` nội bộ (`expose: "3000"` thay cho `ports: "3000:3000"`)
- **Lý do 1 (Bảo mật):** `esports-crm-portal` là cổng kiểm soát xác thực, RBAC và phạm vi đội tuyển (`portal_user_scopes`). Nếu mở `:3000` ra host/EC2, người dùng có thể vào thẳng Twenty CRM để xem toàn bộ dữ liệu hoặc vượt quyền.
- **Lý do 2 (Tránh lỗi CORS):** Twenty chỉ nhận một `SERVER_URL` duy nhất (ví dụ `http://localhost:8090`). Nếu trình duyệt mở `:3000` để gọi API `:8090`, Twenty trả `Access-Control-Allow-Origin: *` kèm `Access-Control-Allow-Credentials: true` khiến trình duyệt chặn toàn bộ GraphQL request (`"Welcome to your workspace"`, `"Authentication failed"`, `"An error occurred while checking user existence"`).

### 2.2. `AUTH_COOKIE_ALLOWED_ORIGINS` & Giữ nguyên `Host` qua Proxy
- Twenty v2.71.0 kiểm tra chặt origin trước khi cấp cookie phiên `twenty-session` (`isRequestAllowedToReceiveSessionCookie`):
  - Ở `NODE_ENV=production`, Twenty bỏ qua origin dạng loopback (`localhost`) trong `SERVER_URL` nếu không được khai báo tường minh trong `AUTH_COOKIE_ALLOWED_ORIGINS` hoặc nếu `request.get('host')` không khớp `Origin`.
  - Vì vậy trong [docker-compose.yml](../docker-compose.yml) phải có `AUTH_COOKIE_ALLOWED_ORIGINS=${AUTH_COOKIE_ALLOWED_ORIGINS:-http://localhost:8090}`, đồng thời [twentyProxy.js](../backend/src/proxy/twentyProxy.js) phải **giữ nguyên `Host`** từ trình duyệt thay vì ghi đè thành `server:3000`.

### 2.3. `healthcheck` với `start_period: 45s` cho `esports-crm-server`
- Khi container `server` khởi động lạnh, entrypoint phải chạy kiểm tra DB migration và đăng ký `31` cron jobs (`CronRegisterAllCommand`) vào Supabase trước khi mở cổng `:3000` — tổng thời gian thường mất **60–85 giây**.
- Cấu hình hiện tại:
  ```yaml
  healthcheck:
    test: curl --fail http://localhost:3000/healthz
    interval: 5s
    timeout: 5s
    retries: 30
    start_period: 45s
  ```
- Nhờ `start_period: 45s`, các lần `curl` lỗi `ExitCode: 7` trong 45 giây đầu khởi động không làm container bị đánh dấu `unhealthy` sớm khiến `worker` và `portal` lỗi phụ thuộc.

### 2.4. Tách trách nhiệm `server` vs `worker`
- `worker` cấu hình `DISABLE_DB_MIGRATIONS: "true"` và `DISABLE_CRON_JOBS_REGISTRATION: "true"` để chỉ `server` thực hiện migration và đăng ký cron, tránh khóa bảng/trùng job khi cả hai cùng khởi động.

### 2.5. Kiểm soát Connection Pool cho Supabase Free Tier (tối đa 15 kết nối)
- Tổng số kết nối tối đa mặc định: `server (4) + worker (2) + portal (2) = 8` kết nối, bật `PG_POOL_ALLOW_EXIT_ON_IDLE: "true"` và `PG_POOL_IDLE_TIMEOUT_MS: 10000`.
- **Take-note quan trọng:** Không bật đồng thời cả **Docker Local** và **Docker trên AWS EC2** cùng trỏ về một Supabase Session Pooler; luôn `docker compose down` ở môi trường không sử dụng trước.

### 2.6. Đổi cổng Gateway sang `8090` ở Local (thay vì `8080`)
- Trên Windows host, cổng `8080` thường bị dịch vụ nền khác chiếm dụng. Đặt `PORTAL_PORT=8090` ở Local (container bên trong vẫn chạy `:8080`) và đổi `PORTAL_PORT=80` khi triển khai lên AWS EC2.

---

## 3. Bộ lệnh Docker thao tác hàng ngày (PowerShell / Bash)

### Khởi động, Build & Cập nhật code
```powershell
# Khởi động toàn bộ stack và đợi các container đạt trạng thái healthy
docker compose up -d --wait

# Build lại chỉ riêng Portal Gateway khi sửa code trong backend/ hoặc frontend/
docker compose up -d --build portal

# Build lại toàn bộ stack từ đầu (khi đổi Dockerfile hoặc cấu hình gốc)
docker compose up -d --build --wait
```

### Dừng, Khởi động lại & Dọn dẹp
```powershell
# Dừng và gỡ các container (giữ nguyên volume server-local-data)
docker compose down

# Khởi động lại riêng server khi gặp lỗi trạng thái sau khi máy sleep
docker compose restart server

# Xóa image build cũ không còn dùng để giải phóng dung lượng ổ đĩa
docker image prune -f
```

### Kiểm tra trạng thái, Healthcheck & Logs
```powershell
# Xem trạng thái và cổng của 4 container
docker compose ps

# Xem chi tiết lịch sử healthcheck của server (rất hữu ích khi debug lúc boot)
docker inspect --format "{{json .State.Health}}" esports-crm-server

# Xem logs trực tiếp của từng service
docker logs --tail 80 esports-crm-server
docker logs --tail 40 esports-crm-portal
docker logs --tail 40 esports-crm-worker
docker logs -f esports-crm-portal
```

### Kiểm tra kết nối & chạy lệnh chẩn đoán bên trong Container
```powershell
# Kiểm tra Gateway Healthz từ host
curl http://localhost:8090/portal-api/healthz

# Kiểm tra biến môi trường không nhạy cảm trong container (không in secrets!)
docker exec esports-crm-portal sh -c "env | grep -E 'PORTAL|CRM_'"
```

> **Mẹo PowerShell 5.1 khi dùng `docker exec ... node -e`:**
> Windows PowerShell 5.1 tự động tước dấu ngoặc kép bên trong chuỗi lệnh truyền cho `node -e "..."`, dễ gây `SyntaxError`. Khi cần chạy đoạn Node kiểm tra nhanh DB/API trong `esports-crm-portal`, hãy truyền code qua **here-string (`@' ... '@`)** qua stdin:
> ```powershell
> @'
> console.log('Portal PID check OK');
> '@ | docker exec -i esports-crm-portal node -
> ```

---

## 4. Cấu hình Docker dự phòng Offline

Khi không có Internet để nối Supabase, sử dụng file [docker/docker-compose.local.yml](../docker/docker-compose.local.yml) (chạy stack riêng tên `esports-crm-local` gồm `server`, `worker`, `db` Postgres 16 và `redis` trên cổng `3000`):

```powershell
docker compose -f docker/docker-compose.local.yml up -d
docker compose -f docker/docker-compose.local.yml ps
docker compose -f docker/docker-compose.local.yml down
```

---

## 5. Checklist xử lý nhanh khi Docker báo lỗi

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
| :--- | :--- | :--- |
| `container esports-crm-server is unhealthy` ngay lúc chạy `up -d` | Docker Desktop vừa wake từ chế độ sleep hoặc container cũ còn trạng thái `unhealthy` trước khi kịp boot xong | Chạy `docker compose up -d --wait` hoặc `docker compose restart server` rồi đợi ~60–85s |
| `Bind for 0.0.0.0:8090 failed: port is already allocated` | Cổng trên máy host bị tiến trình khác chiếm | Đổi `PORTAL_PORT` trong `.env` (và cập nhật `SERVER_URL`, `AUTH_COOKIE_ALLOWED_ORIGINS` khớp cổng mới) |
| `esports-crm-portal` báo lỗi kết nối DB (`max client connections reached`) | Đang chạy song song cả Local và EC2 cùng nối vào Supabase Free Tier | Chạy `docker compose down` ở máy không dùng |
| Sửa code `backend/` hoặc `frontend/` nhưng web chưa cập nhật | Image `esports-crm-portal` chưa được rebuild (code được `COPY` vào image trong [portal.Dockerfile](../docker/portal.Dockerfile)) | Chạy `docker compose up -d --build portal` |
