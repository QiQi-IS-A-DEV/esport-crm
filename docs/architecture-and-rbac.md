# Kiến trúc Hệ thống, Bảo mật Gateway & Phân quyền RBAC

Tài liệu mô tả thiết kế kỹ thuật tầng Gateway, cơ chế xác thực/ủy quyền và mô hình dữ liệu mở rộng của **eSports CRM**.

---

## 1. Nguyên lý kiến trúc Gateway thống nhất

Twenty CRM Community Edition (`twentycrm/twenty:latest`) hỗ trợ phân quyền theo **Object** (`core."objectPermission"`), nhưng không hỗ trợ lọc dữ liệu theo **dòng/đội tuyển** (Row-Level Security theo `portal_user_scopes`) hay quy trình phân công/đánh giá nội bộ giữa `Partnership Manager` và `Partnership Staff`.

Do đó hệ thống áp dụng mô hình **Reverse Proxy Gateway + Scoped Application API**:

1. **Một cổng public duy nhất (`PORTAL_PORT`):** Container `portal` lắng nghe `:8080` trong container (map ra `:8090` ở local hoặc `:80` trên AWS EC2). Container `server` (`twentycrm/twenty`) chỉ dùng `expose: "3000"` nội bộ trên Docker bridge network — không public cổng `:3000` ra host hay Internet.
2. **Cô lập Twenty CRM cho Root Admin:**
   - Trong [backend/src/modules/auth/authController.js](../backend/src/modules/auth/authController.js), chỉ tài khoản có `roleLabel === 'Admin'` mới được cấp `crmRedirectUrl` (`/verify?loginToken=...`).
   - Trong [backend/src/router.js](../backend/src/router.js), mọi route của Twenty CRM (`/`, `/objects/*`, `/object/*`, `/settings/*`, `/verify`, `/graphql`, `/metadata`, `/rest/*`, `/files/*`) đều kiểm tra cookie phiên Portal trước khi proxy:
     - Request trang (`GET`) khi chưa đăng nhập hoặc không phải `Admin` → chuyển hướng `302` về `/portal`.
     - Request API (`/graphql`, `/metadata`, `/rest/*`, `/files/*`) hoặc phương thức ghi khi không phải `Admin` → từ chối `403 Forbidden`.
   - Trong [backend/src/proxy/twentyProxy.js](../backend/src/proxy/twentyProxy.js), `proxyWebSocketUpgrade` kiểm tra phiên `Admin` trước khi nối WebSocket tới `server:3000`, trả `403 Forbidden` và đóng socket nếu không hợp lệ.

---

## 2. Xử lý Proxy & Tương thích Session Cookie Twenty v2.71.0

Khi proxy từ `portal` sang `esports-crm-server`, Twenty CRM áp dụng kiểm tra origin nghiêm ngặt trong `UserSessionService.isRequestAllowedToReceiveSessionCookie` (`is-request-origin-allowed.util.js`):

- Khi `NODE_ENV=production` và origin là loopback (`http://localhost:8090`), Twenty bỏ qua `SERVER_URL` khỏi danh sách allowlist tự động trừ khi origin khớp `request.get('host')` hoặc được liệt kê tường minh trong `AUTH_COOKIE_ALLOWED_ORIGINS`.
- **Giải pháp đã triển khai:**
  1. [twentyProxy.js](../backend/src/proxy/twentyProxy.js) giữ nguyên header `Host` gốc của client (không ghi đè thành `server:3000`) và chuyển tiếp `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For` (khớp cấu hình `TRUST_PROXY` mặc định của Twenty).
  2. [docker-compose.yml](../docker-compose.yml) truyền `AUTH_COOKIE_ALLOWED_ORIGINS=${AUTH_COOKIE_ALLOWED_ORIGINS:-http://localhost:8090}` cho `server`.
  3. HTML trả về cho `Admin` từ Twenty được chèn thêm [crm-bar.css](../frontend/css/crm-bar.css) và [crm-bar.js](../frontend/js/crm-bar.js), theo dõi cả điều hướng SPA (`history.pushState`, `history.replaceState`, `popstate`) để hiển thị thanh định danh (`Tên`, `Role`, `← Workspace`, `Đăng xuất`) ngay sau bước `/verify`.

---

## 3. Luồng Xác thực & Chuyển hướng theo Vai trò

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Portal UI (/portal)
    participant GW as Portal Gateway (backend)
    participant T as Twenty Server (:3000 internal)
    participant DB as Supabase PG

    U->>FE: Nhập Email & Mật khẩu
    FE->>GW: POST /portal-api/auth/login
    GW->>DB: Kiểm tra portal_player_accounts
    alt Tài khoản Player
        GW-->>FE: Set-Cookie esports_portal_session (role=Player)
        FE-->>U: Mở Player Workspace
    else Nhân viên / Quản lý / Admin
        GW->>T: GraphQL getLoginTokenFromCredentials(origin)
        T-->>GW: loginToken
        GW->>DB: Kiểm tra roleTarget & portal_user_status.is_active
        alt Tài khoản bị khóa (is_active = false)
            GW-->>FE: 403 Tài khoản đang bị Admin tạm khóa
        else Pending Member
            GW-->>FE: isPending=true (chờ Admin duyệt)
        else Role đã kích hoạt
            GW->>DB: Nạp portal_user_scopes & ghi portal_audit_logs
            GW-->>FE: Set-Cookie esports_portal_session + crmRedirectUrl (chỉ Admin)
            FE-->>U: Mở Workspace theo Role (Admin có thêm nút Mở Twenty CRM)
        end
    end
```

---

## 4. Ma trận Phân quyền & Phạm vi Dữ liệu (RBAC + Row-Level Scope)

| Tài nguyên / Chức năng | Admin | Team Operations Staff | Partnership Staff | Partnership Manager | Player |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Twenty CRM UI (`/`, `/objects/*`, `/graphql`)** | Full | Blocked (`302`/`403`) | Blocked (`302`/`403`) | Blocked (`302`/`403`) | Blocked (`302`/`403`) |
| **Quản lý User, Role, Khóa tài khoản, Gán đội** | Full | `403` | `403` | `403` | `403` |
| **Audit Log hệ thống** | Read | `403` | `403` | `403` | `403` |
| **Đội tuyển (`_team`)** | CRUD All | CRUD **Scoped Teams** | Read **Scoped Teams** | Read **Scoped Teams** | Read Active/Recruiting |
| **Tuyển thủ & Hợp đồng (`_player`)** | CRUD All | CRUD **Scoped Players** | `403` | Read **Scoped Players** | Read/Update **Self** |
| **Đơn gia nhập đội (`portal_team_applications`)** | Duyệt All | Duyệt **Scoped Teams** | `403` | `403` | Create / Withdraw **Self** |
| **Nhà tài trợ (`company`) & Liên hệ (`person`)** | CRUD All | `403` | CRUD (Owner/Unassigned) | Read + Assign Owner | `403` |
| **Cơ hội hợp tác (`opportunity`)** | CRUD All | `403` | Người phụ trách, hoặc người tạo nếu chưa phân công | Xem tất cả; phân công và đánh giá cơ hội chung hoặc trong phạm vi | `403` |
| **Báo cáo tài trợ** | Tất cả | `403` | Như phạm vi cơ hội | Tất cả | `403` |
| **Lịch sử đội và hợp đồng** | Tất cả | Trong phạm vi đội | `403` | `403` | Cá nhân |

---

## 5. Lược đồ Cơ sở dữ liệu Mở rộng (`public.portal_*`)

Các bảng do [schema.js](../backend/src/db/schema.js) khởi tạo khi Gateway chạy ở [chế độ bootstrap hoặc migrate](../database/README.md), liên kết qua UUID với schema workspace Twenty (`workspace_*`):

| Bảng | Khóa & Cột chính | Mục đích |
| :--- | :--- | :--- |
| `public.portal_role_requests` | `id`, `workspace_member_id`, `email (UNIQUE)`, `requested_role_label`, `status` (`PENDING`/`APPROVED`/`REJECTED`) | Lưu yêu cầu xin cấp quyền của nhân viên/manager tự đăng ký. |
| `public.portal_player_accounts` | `id`, `email (UNIQUE)`, `password_hash` (`scrypt`), `player_id` (`_player.id`) | Tài khoản đăng nhập riêng cho Tuyển thủ, liên kết 1-1 với hồ sơ `_player`. |
| `public.portal_team_applications` | `id`, `player_id`, `team_id`, `message`, `status`, `reviewed_by`, `rejection_reason` | Tối đa một đơn chờ theo cặp tuyển thủ và đội. |
| `public.portal_player_history` | `player_id`, `action`, `from_team_id`, `to_team_id`, `before_contract`, `after_contract`, `actor_email`, `reason`, `created_at` | Lưu thay đổi đội, hợp đồng và xóa hồ sơ qua Portal trong cùng giao dịch. |
| `public.portal_user_scopes` | `workspace_member_id`, `team_id`, `UNIQUE(workspace_member_id, team_id)` | Bảng phân quyền phạm vi đội tuyển (Row-Level Scope) cho Staff & Manager. |
| `public.portal_user_status` | `workspace_member_id (PK)`, `email (UNIQUE)`, `is_active` | Trạng thái khóa/mở khóa tài khoản do Admin quản lý. |
| `public.portal_opportunity_reviews` | `opportunity_id (PK)`, `team_id`, `evaluation_status`, `evaluation_score (1..5)`, `evaluation_note`, `evaluated_by` | Kết quả đánh giá cơ hội và gắn đội tuyển thụ hưởng của `Partnership Manager`. |
| `public.portal_audit_logs` | `id`, `actor_email`, `actor_role`, `action`, `target_type`, `target_id`, `details (jsonb)` | Nhật ký truy vết các thao tác quan trọng trong hệ thống. |

---

## 6. Kiểm soát Bảo mật Tầng Ứng dụng

- **Session & Password:** Mật khẩu Tuyển thủ băm bằng `crypto.scryptSync` với 16-byte random salt và so sánh qua `crypto.timingSafeEqual` ([crypto.js](../backend/src/utils/crypto.js)). Cookie `esports_portal_session` có `HttpOnly; SameSite=Lax; Max-Age=14400` được ký `HMAC-SHA256` bằng `ENCRYPTION_KEY`.
- **CSRF / Fetch Metadata:** Mọi request ghi (`POST`, `PATCH`, `PUT`, `DELETE`) tới `/portal-api/*` đều kiểm tra header `Sec-Fetch-Site` (`same-origin`, `same-site`, `none`) qua `checkFetchMetadata` ([http.js](../backend/src/utils/http.js)).
- **CSP & XSS Prevention:** Áp dụng `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'`. Toàn bộ Frontend render DOM bằng `createElement` + `textContent` (tuyệt đối không dùng `innerHTML`).
- **Phiên dùng chung:** Các Portal cần cùng Redis, `PORTAL_SESSION_PREFIX` và `ENCRYPTION_KEY`. Dữ liệu phiên được mã hóa AES-256-GCM, hết hạn sau 4 giờ. Khi khóa tài khoản hoặc gán vai trò, Portal xóa mã thế hệ trong Redis để vô hiệu hóa các phiên cũ của email đó. Các yêu cầu cần truy xuất phiên trả 503 khi Redis không khả dụng.
- **Đăng xuất:** `POST /portal-api/auth/logout` xóa phiên hiện tại trong Redis, xóa cookie (`esports_portal_session`, `twenty-session`, `tokenPair`) và trả header `Clear-Site-Data: "cookies", "storage"`.
