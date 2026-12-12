# Hướng dẫn Bàn giao & Phát triển Frontend (FE Developer Handoff)

Tài liệu dành cho thành viên phụ trách **Frontend** pull mã nguồn từ GitHub về máy để tiếp tục hoàn thiện giao diện trên nền tảng Backend đã hoàn chỉnh.

---

## 1. Bắt đầu nhanh trên máy Local

1. **Clone / Pull code mới nhất:**
   ```bash
   git clone https://github.com/QiQi-IS-A-DEV/esport-crm.git
   cd esport-crm
   git checkout main
   git pull origin main
   ```
2. **Lấy file `.env` từ team** *(không có trên GitHub vì bảo mật)* và đặt ở thư mục gốc `esport-crm/.env` với cấu hình Local:
   ```dotenv
   SERVER_URL=http://localhost:8090
   AUTH_COOKIE_ALLOWED_ORIGINS=http://localhost:8090
   PORTAL_PORT=8090
   ```
3. **Khởi động Docker stack:**
   ```bash
   docker compose up -d --build --wait
   ```
4. **Mỗi lần sửa file trong `frontend/`:**
   Vì [docker/portal.Dockerfile](../docker/portal.Dockerfile) copy `frontend/` vào image, sau khi sửa code FE chạy lệnh sau để cập nhật trong ~3 giây:
   ```bash
   docker compose up -d --build portal
   ```
   > **Mẹo dev nhanh không cần rebuild Docker mỗi lần sửa CSS/JS:** Có thể tạm gắn bind-mount `./frontend:/app/frontend:ro` dưới service `portal` trong `docker-compose.yml` lúc dev local *(không commit cấu hình dev tạm nếu không cần)*, sửa xong chỉ cần Ctrl+F5 trình duyệt.

---

## 2. Kiến trúc Frontend hiện tại (`frontend/`)

- **Không dùng bundler / framework:** Sử dụng thuần **HTML5 + CSS3 + Vanilla ES Modules** để chạy trực tiếp dưới CSP nghiêm ngặt (`script-src 'self'; style-src 'self'`).
- **Quy tắc bảo mật bắt buộc:**
  - **Không bao giờ dùng `innerHTML`, `insertAdjacentHTML`, hoặc inline `<script>` / `onclick="..."`.**
  - Luôn tạo phần tử qua `document.createElement` + `textContent` hoặc dùng các helper có sẵn trong [frontend/js/uiTable.js](../frontend/js/uiTable.js) (`createPanel`, `createTable`, `makeTag`, `makeButton`) và [frontend/js/modal.js](../frontend/js/modal.js) (`openModal`).
- **Phong cách giao diện (Twenty CRM Light Minimalist):**
  - Toàn bộ màu sắc nằm trong [frontend/css/theme.css](../frontend/css/theme.css): nền chính `#ffffff`, sidebar `#fbfbfb`, viền `#ebebeb`, chữ `#171717`, nút chính `#1961ed`, tag pastel (`.tag.green`, `.tag.blue`, `.tag.yellow`, `.tag.purple`, `.tag.red`, `.tag.gray`).

---

## 3. Danh sách Backend API đã sẵn sàng để FE nối tiếp

Tất cả API đã được kiểm thử E2E thành công. Xem đặc tả đầy đủ tại [docs/api-reference.md](api-reference.md).

### Đã nối lên UI hiện tại
- Auth: Đăng nhập, Đăng ký (`Player` + 3 Role nhân viên chờ duyệt), Đăng xuất, Session restore (`/portal-api/auth/me`).
- Admin: Thống kê KPI, Duyệt/Từ chối Role, Đổi Role, Gán phạm vi đội (`Gán đội`), Khóa/Mở khóa thành viên workspace, Audit Log.
- Team Operations Staff: CRUD Đội tuyển, CRUD Tuyển thủ & Hợp đồng (trong phạm vi đội), Duyệt/Từ chối đơn gia nhập đội.
- Partnership Staff & Manager: CRUD Đối tác/Liên hệ/Cơ hội (Staff), Giám sát Pipeline 5 giai đoạn + Phân công + Đánh giá 1–5 sao (Manager).
- Player: Xem đội/hợp đồng, Cập nhật hồ sơ, Gửi/Rút đơn ứng tuyển.

### API Backend MỚI đã hoàn thiện — Chờ FE bổ sung giao diện
| Endpoint Backend | Dành cho Role | Gợi ý giao diện FE cần làm thêm |
| :--- | :--- | :--- |
| `GET /portal-api/alerts` | Tất cả 5 Role | Hiển thị badge số lượng hoặc hộp thông báo đầu việc chờ xử lý trên header/tổng quan (ví dụ: hợp đồng sắp hết hạn 30 ngày, cơ hội cần sửa `NEEDS_REVISION`, đơn chờ duyệt). |
| `POST /portal-api/auth/change-password` | `Player` | Thêm form/modal **"Đổi mật khẩu"** trong tab Hồ sơ của Tuyển thủ. |
| `POST /portal-api/admin/player-accounts/:id/status` | `Admin` | Trong tab **Tài khoản & Phân quyền**, hiển thị thêm bảng `data.playerAccounts` kèm nút **Khóa / Mở khóa** tài khoản Tuyển thủ. |
| `DELETE /portal-api/partnership/companies/:id` | `Partnership Staff`, `Admin` | Thêm nút **Xóa** ở bảng Nhà tài trợ (BE tự chặn `409` và trả message tiếng Việt nếu còn liên hệ/cơ hội gắn kèm). |
| `DELETE /portal-api/partnership/people/:id` | `Partnership Staff`, `Admin` | Thêm nút **Xóa** ở bảng Người đại diện liên hệ. |
| `DELETE /portal-api/partnership/opportunities/:id` | `Partnership Staff`, `Admin` | Thêm nút **Xóa** ở bảng Cơ hội hợp tác (khi `o.canEdit === true`). |
| `GET /portal-api/players?includeFreeAgents=true` | `Team Operations Staff`, `Admin` | Thêm toggle/tab **"Tuyển thủ tự do (Free Agents)"** để TeamOps tuyển trực tiếp người chơi vừa tự đăng ký vào đội mình quản lý. |

---

## 4. Quy tắc làm việc Git cho FE & BE

- **Luôn pull `main` trước khi bắt đầu nhánh mới:** `git pull origin main`
- **Tạo nhánh riêng cho FE:** `git checkout -b feat/fe-<tên-tính-năng>`
- **Không sửa logic phân quyền ở `backend/` trong nhánh FE**; nếu phát hiện thiếu field API hoặc cần filter mới, nhắn lại BE để bổ sung và cập nhật `docs/api-reference.md`.
- **Không commit `.env`, `*.pem`, `node_modules/`** — luôn kiểm tra `git status` trước khi `git commit`.
