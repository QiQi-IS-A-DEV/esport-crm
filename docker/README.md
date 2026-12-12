# Docker — Cấu hình Build & Triển khai Container

Thư mục chứa các file cấu hình Docker phụ trợ cho [docker-compose.yml](../docker-compose.yml):

| File | Mục đích |
| :--- | :--- |
| [portal.Dockerfile](portal.Dockerfile) | Đóng gói `esports-crm-portal` từ image `node:22-alpine`: cài production dependencies của [backend/package.json](../backend/package.json), copy [backend/src](../backend/src/server.js) và [frontend](../frontend/index.html), expose cổng `8080`. |
| [docker-compose.local.yml](docker-compose.local.yml) | Cấu hình dự phòng chạy offline hoàn toàn bằng `postgres:16` cục bộ khi không có kết nối tới Supabase. |

### Lệnh thường dùng (tại thư mục gốc)

```powershell
# Khởi động stack chính kết nối Supabase (4 container)
docker compose up -d --build --wait

# Chạy bản offline local Postgres
docker compose -f docker/docker-compose.local.yml up -d
```

Xem chi tiết triển khai AWS EC2 và troubleshooting tại [docs/deployment-guide.md](../docs/deployment-guide.md).
