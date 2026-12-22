# Thực hành: một phiên, hai Portal

Mở PowerShell tại thư mục dự án. Cần Docker Desktop đang chạy và các dịch vụ server, redis của dự án đang hoạt động. Hai Portal tạm dùng chung Redis local với tiền tố riêng và kết nối Supabase hiện có. Mỗi Portal giới hạn một kết nối, không chạy migration. Đăng nhập vẫn ghi nhật ký thật. Chỉ dùng tài khoản demo đã có.

## Tạo hai Portal

```powershell
Set-Location D:\Project\esport-CRM
docker compose ps
docker compose build portal
docker compose run -d --rm --no-deps --name hq-portal-a -p 127.0.0.1:8091:8080 -e PORTAL_DB_MODE=replica -e PG_POOL_MAX_CONNECTIONS_PORTAL=1 -e PORTAL_SESSION_PREFIX=hq:demo:v1 -e PORTAL_REDIS_URL=redis://redis:6379 portal
docker compose run -d --rm --no-deps --name hq-portal-b -p 127.0.0.1:8092:8080 -e PORTAL_DB_MODE=replica -e PG_POOL_MAX_CONNECTIONS_PORTAL=1 -e PORTAL_SESSION_PREFIX=hq:demo:v1 -e PORTAL_REDIS_URL=redis://redis:6379 portal
```

Chỉ làm tiếp khi cả hai URL dưới đây trả về ready:

```powershell
Invoke-RestMethod http://127.0.0.1:8091/portal-api/readyz
Invoke-RestMethod http://127.0.0.1:8092/portal-api/readyz
```

Nếu trả 503, kiểm tra Redis, Twenty, cấu hình kết nối và giới hạn Supabase. Dừng hai Portal tạm nếu thiếu kết nối. Không gửi cookie hoặc nội dung .env.

## Chuyển từ A sang B

1. Dùng cửa sổ riêng tư, đăng nhập bằng tài khoản tuyển thủ demo tại [Portal A](http://127.0.0.1:8091/portal). Không đăng ký mới.
2. Mở [phiên tại B](http://127.0.0.1:8092/portal-api/auth/me) trong tab cùng cửa sổ. Mong đợi `authenticated: true`. Cookie dùng chung theo tên máy, vì vậy giữ nguyên 127.0.0.1 trên cả hai cổng.
3. Chạy `docker stop hq-portal-a` rồi tải lại tab B. B vẫn phải trả về `authenticated: true`. Mở [Portal B](http://127.0.0.1:8092/portal) và đăng xuất. Tải lại trang thông tin phiên ở B, mong đợi `authenticated: false`.
4. Chạy `docker stop hq-portal-b`. Các container tạm tự xóa khi dừng. Nếu dừng sớm, dừng cả A và B. Không dùng docker compose down.

Đây là bài thực hành chuyển phiên giữa hai tiến trình trên một máy. Khi triển khai hai EC2, cấu hình cả hai trỏ tới cùng Redis qua mạng riêng, cùng tiền tố và cùng khóa. Tên redis trong Docker Compose chỉ trỏ tới dịch vụ của máy đó. Người dùng cần đăng nhập lại một lần khi chuyển từ bản cũ lưu phiên trong RAM.
