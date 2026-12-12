# Hướng dẫn Triển khai, Tương tác & Thay đổi trên AWS EC2

Tài liệu hướng dẫn chi tiết cách truy cập SSH, cập nhật mã nguồn từ GitHub, chỉnh sửa cấu hình/code trực tiếp và xử lý sự cố trên máy chủ **AWS EC2 (`Ubuntu`)** chạy trong **AWS Academy Learner Lab**.

---

## 1. Thông số Hạ tầng & Quy tắc Quan trọng

| Hạng mục | Cấu hình chuẩn | Lưu ý |
| :--- | :--- | :--- |
| **User & Key SSH** | `ubuntu@<EC2-IP>` với file `esports-crm-key.pem` | Không commit file `.pem` lên Git (đã được `.gitignore` chặn) |
| **Elastic IP đã gắn** | `34.192.148.53` | Nếu vừa Stop/Start Lab AWS Academy, kiểm tra lại trong **EC2 → Instances** xem Elastic IP có còn gắn vào instance không |
| **Security Group Inbound** | Port `22` (SSH — My IP), Port `80` (HTTP — `0.0.0.0/0`) | **Không** mở cổng `3000` (Twenty nội bộ), `6379` (Redis), `5432` (PostgreSQL) |
| **Cổng Web Public** | `PORTAL_PORT=80` | `esports-crm-portal` map `80:8080`, làm Gateway duy nhất |
| **Database Pool** | Supabase Free Tier (tối đa 15 kết nối Session Pooler) | **Phải chạy `docker compose down` ở máy Local trước khi bật Docker trên EC2** |

---

## 2. Kết nối SSH vào EC2 từ Windows PowerShell

```powershell
# Tại thư mục gốc d:\Project\esport-CRM
ssh -i .\esports-crm-key.pem ubuntu@34.192.148.53
```

> **Nếu SSH báo `Connection timed out`:**
> Trong AWS Academy Learner Lab, Lab sẽ tự tạm dừng sau vài giờ không thao tác. Hãy vào **AWS Academy → Start Lab** (đợi đèn xanh) → mở **AWS Console → EC2 → Instances** kiểm tra instance đang `Running` và vẫn giữ IP `34.192.148.53`.
>
> **Nếu SSH báo `WARNING: UNPROTECTED PRIVATE KEY FILE` trên Windows:**
> Chuột phải file `.pem` → **Properties → Security → Advanced → Disable inheritance** và chỉ giữ quyền Read cho user Windows hiện tại.

---

## 3. Triển khai & Cập nhật Code từ GitHub lên EC2

### Lần đầu cài đặt trên EC2 mới
```bash
# 1. Cài Docker & Docker Compose plugin (nếu chưa có)
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
sudo usermod -aG docker ubuntu
# Thoát SSH đăng nhập lại để nhận nhóm docker

# 2. Clone repo từ GitHub
git clone https://github.com/QiQi-IS-A-DEV/esport-crm.git
cd esport-crm

# 3. Tạo .env riêng cho EC2 (KHÔNG copy nguyên SERVER_URL localhost)
cp .env.example .env
nano .env
```

Giá trị bắt buộc phải chỉnh trong `.env` trên EC2:
```dotenv
SERVER_URL=http://34.192.148.53
AUTH_COOKIE_ALLOWED_ORIGINS=http://34.192.148.53
PORTAL_PORT=80
ENCRYPTION_KEY=<giá-trị-32-byte-base64-giống-môi-trường-đã-tạo-DB>
PG_DATABASE_URL=<chuỗi-Supabase-Session-Pooler-port-5432>
```

Khởi động toàn bộ 4 container:
```bash
docker compose up -d --build --wait
docker compose ps
curl -s http://localhost/portal-api/healthz
```

---

### Quy trình cập nhật khi có code mới trên GitHub (FE / BE / Docs)
*(Trước khi chạy trên EC2, đảm bảo máy Local đã `docker compose down` để nhường kết nối Supabase).*

```bash
cd ~/esport-crm

# 1. Lấy code mới nhất từ nhánh main
git pull origin main

# 2. Nếu chỉ sửa backend/ hoặc frontend/: rebuild và khởi động lại riêng portal (nhanh ~5-10s)
docker compose up -d --build portal

# 3. Nếu có thay đổi docker-compose.yml hoặc cấu hình server:
docker compose up -d --build --wait

# 4. Xác nhận trạng thái các container
docker compose ps
```

---

## 4. Thao tác & Chỉnh sửa Trực tiếp trên EC2

### 4.1. Sửa biến môi trường `.env` trên EC2 (đổi IP, đổi Pool, đổi Port)
```bash
cd ~/esport-crm
nano .env
# Lưu file: Ctrl + O -> Enter -> Ctrl + X

# Áp dụng lại .env mới cho các container:
docker compose up -d --wait
```
> **Lưu ý:** Lệnh `docker compose restart` **không** đọc lại `.env` đã sửa; luôn dùng `docker compose up -d --wait` để Compose recreate container với biến môi trường mới.

### 4.2. Chỉnh sửa nhanh file Frontend/Backend trên EC2 (khi test nóng)
> Khuyến nghị: sửa trên máy cá nhân → push GitHub → `git pull` trên EC2 để đồng bộ với đồng đội FE. Trong trường hợp cần hotfix trực tiếp trên EC2:
```bash
cd ~/esport-crm
nano backend/src/modules/auth/authController.js   # ví dụ sửa BE
# hoặc nano frontend/css/theme.css                # ví dụ sửa FE

# Bắt buộc rebuild image portal vì code được COPY vào image
docker compose up -d --build portal
```

### 4.3. Xem Logs, Healthcheck & Debug trên EC2
```bash
# Kiểm tra tình trạng tất cả container
docker compose ps

# Xem log lỗi của Gateway hoặc Twenty Server
docker logs --tail 80 esports-crm-portal
docker logs --tail 80 esports-crm-server
docker logs --tail 50 esports-crm-worker

# Theo dõi log realtime khi test trên trình duyệt
docker logs -f esports-crm-portal

# Kiểm tra chi tiết healthcheck khi server boot lâu
docker inspect --format '{{json .State.Health}}' esports-crm-server
```

### 4.4. Dọn dẹp ổ đĩa EC2 khi build nhiều lần
EC2 miễn phí trong AWS Academy thường có dung lượng EBS hạn chế (20–30GB):
```bash
df -h
docker image prune -f
docker builder prune -f
```

### 4.5. Chạy Script SQL hoặc Kiểm tra DB từ EC2
Không cần cài `psql` trên EC2 — dùng Node hoặc driver `pg` có sẵn trong `esports-crm-portal`:
```bash
docker exec -i esports-crm-portal node -e "
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.PG_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
p.query('SELECT current_database(), now()').then(r => { console.log(r.rows); p.end(); });
"
```

---

## 5. Quy trình Chuyển đổi An toàn giữa Local ↔ EC2

1. **Đang chạy Local → muốn chuyển sang EC2 demo:**
   - Trên máy Windows: `docker compose down`
   - Trên EC2: `git pull origin main && docker compose up -d --build --wait`
2. **Đang chạy EC2 → muốn về Local code tiếp:**
   - Trên EC2: `docker compose down`
   - Trên máy Windows: `docker compose up -d --wait`
