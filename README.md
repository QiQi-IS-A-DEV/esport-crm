# Hệ thống eSports CRM (Twenty CRM + AWS EC2 + Supabase)

Dự án xây dựng và triển khai hệ thống quản lý quan hệ đối tác, nhà tài trợ, đội tuyển và tuyển thủ eSports trên nền tảng CRM mã nguồn mở **Twenty CRM** (React Frontend + NestJS Backend), đóng gói bằng **Docker** và triển khai trên **AWS Academy (EC2)** kết hợp **Supabase (PostgreSQL)** và **Redis**.

## 1. Cấu trúc thư mục dự án

```text
esport-CRM/
├── docker-compose.yml               # Cấu hình chuẩn Cloud: FE+BE Server + Worker + Redis nối thẳng Supabase
├── .env                             # Biến môi trường thực tế (được .gitignore chặn, KHÔNG đẩy lên GitHub)
├── .env.example                     # File cấu hình mẫu (an toàn để đẩy lên GitHub)
├── .gitignore                       # Chặn file nhạy cảm (.env, khóa SSH *.pem...)
├── deploy/
│   └── docker-compose.local.yml     # Bản dự phòng chạy Offline bằng Postgres 16 local
├── scripts/                         # Script khởi tạo dữ liệu mẫu eSports (Đội tuyển, Tuyển thủ, Nhà tài trợ)
├── docs/                            # Sơ đồ kiến trúc, kịch bản kiểm thử 4 Actor và tài liệu báo cáo
└── README.md                        # Tài liệu tổng quan & hướng dẫn vận hành
```

> **Lưu ý về Frontend (FE) & Backend (BE):**
> Dự án kế thừa **Twenty CRM** thông qua Docker image `twentycrm/twenty`. Image này đóng gói sẵn cả **Frontend (React)** và **Backend (NestJS REST/GraphQL API + Worker)** trong cùng hệ thống container.

## 2. Hướng dẫn khởi chạy

1. Tạo file `.env` từ bản mẫu `.env.example`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Điền `ENCRYPTION_KEY` (chuỗi random 32-byte base64) và `PG_DATABASE_URL` (**Supabase Session Pooler — port 5432**) vào file `.env`.
3. Khởi động toàn bộ hệ thống:
   ```powershell
   docker compose up -d
   docker compose ps
   ```
4. Truy cập trình duyệt:
   - **Giao diện CRM (Frontend):** `http://localhost:3000` *(hoặc địa chỉ IP/Domain AWS EC2 khi deploy)*
   - **Kiểm tra Backend Health:** `http://localhost:3000/healthz`
