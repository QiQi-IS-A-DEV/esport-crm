# Backend — Portal API & Reverse Proxy Gateway

Backend của cổng Web App thống nhất, viết bằng **Node.js 22 (`node:http`)** và driver PostgreSQL `pg`, chia tách theo mô hình Single-Responsibility Modules (mỗi file chỉ xử lý một nhóm nghiệp vụ).

---

## 1. Cấu trúc Module (`backend/src/`)

| File / Thư mục | Trách nhiệm |
| :--- | :--- |
| [src/server.js](src/server.js) | Khởi tạo HTTP server, gắn WebSocket upgrade proxy và gọi `initPortalSchema()` khi boot. |
| [src/router.js](src/router.js) | Định tuyến `/portal-api/*` (hỗ trợ `:id` params), phục vụ static UI `/portal` & `/portal-assets/*`, kiểm tra Fetch Metadata CSRF và chặn mọi route Twenty CRM nếu không phải `Admin`. |
| [src/config/env.js](src/config/env.js) | Nạp biến môi trường (`PORTAL_PORT`, `CRM_INTERNAL_URL`, `PG_CONFIG`), định nghĩa `ROLES`, `STAFF_ROLES` và `ENUM_OPTIONS`. |
| [src/db/pool.js](src/db/pool.js) | Quản lý kết nối `pg.Pool` (`max: 2` mặc định) và truy vấn `core.workspace` (`getWorkspaceMeta()`). |
| [src/db/schema.js](src/db/schema.js) | Khởi tạo 7 bảng `public.portal_*` (`CREATE TABLE IF NOT EXISTS`) và nạp seed phạm vi đội tuyển (`portal_user_scopes`) + phân công mẫu lần đầu. |
| [src/utils/crypto.js](src/utils/crypto.js) | Hash mật khẩu bằng `scryptSync` + salt ngẫu nhiên và ký/xác thực token phiên `HMAC-SHA256` bằng `timingSafeEqual`. |
| [src/utils/http.js](src/utils/http.js) | Thiết lập Security Headers (`CSP`, `X-Frame-Options`, `nosniff`), đọc JSON body giới hạn 32KB, parse cookie, kiểm tra `Sec-Fetch-Site` và `isUuid`. |
| [src/utils/twentyClient.js](src/utils/twentyClient.js) | Gọi GraphQL `/metadata` tới Twenty Server nội bộ, lấy thông tin thành viên + role từ `workspaceMember` / `roleTarget`. |
| [src/utils/scope.js](src/utils/scope.js) | Middleware `requireAuth(req, res, allowedRoles)` (kiểm tra khóa tài khoản), `getAllowedTeamIds(sess)`, `isTeamAllowed(sess, teamId)` và ghi `logAudit()`. |
| [src/modules/auth/](src/modules/auth/authController.js) | `sessionStore.js` (lưu phiên trong bộ nhớ + `revokeSessionsForEmail`) và `authController.js` (`login`, `register`, `logout`, `me`, `whoami`). |
| [src/modules/admin/](src/modules/admin/adminController.js) | Tổng quan KPI, duyệt Role, đổi Role Twenty, khóa/mở tài khoản (`is_active`), gán phạm vi đội (`portal_user_scopes`) và Audit Log. |
| [src/modules/teamops/](src/modules/teamops/teamsController.js) | `teamsController.js` (CRUD `_team`), `playersController.js` (CRUD `_player` + hợp đồng), `teamopsController.js` (duyệt đơn gia nhập đội) — tất cả đều ép scope đội. |
| [src/modules/partnership/](src/modules/partnership/opportunitiesController.js) | `companiesController.js` (CRUD `company` & `person` + gán owner) và `opportunitiesController.js` (Pipeline, tạo/cập nhật cơ hội, phân công Staff & đánh giá kết quả). |
| [src/modules/player/](src/modules/player/playerController.js) | Dashboard tuyển thủ, cập nhật hồ sơ cá nhân, ứng tuyển vào đội (chặn đội Inactive/đã gia nhập) và rút đơn (`WITHDRAWN`). |
| [src/modules/common/](src/modules/common/alertsController.js) | API `GET /portal-api/alerts` tổng hợp thông báo/việc cần xử lý theo vai trò của người dùng đang đăng nhập. |
| [src/proxy/twentyProxy.js](src/proxy/twentyProxy.js) | Reverse Proxy HTTP & WebSocket cho `Admin`, giữ nguyên header `Host` + `X-Forwarded-*` và chèn `crm-bar` vào HTML Twenty. |

---

## 2. Chạy độc lập trong Container

Backend được đóng gói qua [docker/portal.Dockerfile](../docker/portal.Dockerfile) và khởi chạy bằng `node src/server.js`.
Xem đặc tả chi tiết từng API tại [docs/api-reference.md](../docs/api-reference.md).
