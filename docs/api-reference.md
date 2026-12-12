# Đặc tả REST API — Portal Gateway (`/portal-api/*`)

Tài liệu đặc tả toàn bộ API được điều phối bởi [backend/src/router.js](../backend/src/router.js).

- **Content-Type:** `application/json; charset=utf-8` (`Cache-Control: no-store`).
- **Xác thực:** Cookie `HttpOnly` ký HMAC (`esports_portal_session`), trừ `/portal-api/whoami` hỗ trợ thêm `Authorization: Bearer <twenty_jwt>` hoặc cookie `tokenPair`.
- **Chống CSRF:** Các phương thức `POST`, `PATCH`, `PUT`, `DELETE` bị chặn với `403` nếu `Sec-Fetch-Site` không thuộc `same-origin`, `same-site`, `none`.

---

## 1. Health & Authentication (`/portal-api/auth/*`)

| Method & Path | Auth / Role | Request Body / Params | Response & Hành vi |
| :--- | :--- | :--- | :--- |
| `GET /portal-api/healthz` | Public | — | `200` `{"status":"ok"}` |
| `GET /portal-api/whoami` | Public | Header `Bearer` hoặc Cookie | `200` `{ authenticated, email, fullName, roleLabel, memberId, defaultCrmPath }` |
| `GET /portal-api/auth/me` | Session | Cookie `esports_portal_session` | `200` Trả thêm `assignedTeams`, `crmRedirectUrl` (chỉ Admin), `enumOptions`. Tự hủy phiên nếu `is_active = false`. |
| `POST /portal-api/auth/login` | Public | `{ email, password }` | `200` Đăng nhập Player hoặc xác thực Twenty CRM (`getLoginTokenFromCredentials`). Chặn `403` nếu bị khóa; trả `isPending: true` nếu là `Pending Member`. |
| `POST /portal-api/auth/register` | Public | `{ fullName, email, password, requestedRole, nickname?, inGameRole? }` | `201` Nếu `Player`: tạo bản ghi `_player` + kích hoạt ngay. Nếu `Team Operations Staff` / `Partnership Staff` / `Partnership Manager`: gọi `signUpInWorkspace` và ghi `portal_role_requests` trạng thái `PENDING`. |
| `POST /portal-api/auth/logout` | Public | — | `200` Hủy session server, xóa cookie + trả `Clear-Site-Data: "cookies", "storage"`. |
| `POST /portal-api/auth/change-password` | Player | `{ currentPassword, newPassword }` | `200` Đổi mật khẩu tài khoản Tuyển thủ (`newPassword >= 8` ký tự) + ghi Audit Log. |
| `GET /portal-api/alerts` | Session | — | `200` Trả danh sách cảnh báo / đầu việc chờ xử lý theo đúng vai trò (`PENDING_APPS`, `EXPIRING_CONTRACTS`, `NEEDS_REVISION`, `PENDING_EVAL`, `ROLE_REQUESTS`). |

---

## 2. Admin Management (`/portal-api/admin/*`)

> Yêu cầu Role: `Admin` (khác Role trả `403`).

| Method & Path | Request Body | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/admin/data` | — | Trả `summary` (`teams`, `players`, `companies`, `opportunities`, `signedRevenueUsd` tính theo `stage = 'PROPOSAL'`, `pendingRoles`, `pendingApps`), `requests`, `members` (kèm `is_active`, `assigned_team_ids`), `playerAccounts`, `teams`, `roles`, `auditLogs`. |
| `POST /portal-api/admin/decide` | `{ requestId?, memberId?, action: "APPROVE" \| "REJECT", roleLabel }` | Duyệt/từ chối yêu cầu đăng ký hoặc đổi Role của thành viên thông qua Twenty `/metadata` (`updateWorkspaceMemberRole`), thu hồi phiên cũ của user đó + ghi `portal_audit_logs`. |
| `POST /portal-api/admin/users/:id/status` | `{ isActive: boolean, notes?: string }` | Khóa (`isActive: false`) hoặc mở khóa tài khoản thành viên; khi khóa sẽ thu hồi ngay các session đang hoạt động của email đó (`revokeSessionsForEmail`). Không cho tự khóa chính mình (`400`). |
| `POST /portal-api/admin/player-accounts/:id/status` | `{ isActive: boolean }` | Khóa hoặc mở khóa tài khoản Tuyển thủ tự đăng ký (`portal_player_accounts`), đồng thời thu hồi phiên đăng nhập hiện hành nếu bị khóa. |
| `PUT /portal-api/admin/users/:id/scopes` | `{ teamIds: uuid[] }` | Cập nhật danh sách đội tuyển được phép xem/quản lý trong `portal_user_scopes` cho thành viên (`:id` là `workspace_member_id`). |

---

## 3. Team Operations (`/portal-api/teams*`, `/portal-api/players*`, `/portal-api/teamops/*`)

### 3.1. Đội tuyển (`/portal-api/teams`)

| Method & Path | Roles cho phép | Quy tắc Phạm vi (Scope) & Validation |
| :--- | :--- | :--- |
| `GET /portal-api/teams` | `Admin`, `Team Operations Staff`, `Partnership Manager`, `Partnership Staff` | `Admin` xem tất cả; các Role khác chỉ nhận các đội trong `portal_user_scopes`, kèm `player_count`, `active_player_count`, `pending_app_count`, `canEdit`. |
| `POST /portal-api/teams` | `Admin`, `Team Operations Staff` | Tạo đội mới (`name` ≥ 2 ký tự, `gameTitle`, `teamStatus`). Nếu người tạo là `Team Operations Staff`, hệ thống tự động thêm đội vừa tạo vào `portal_user_scopes` của người đó. |
| `PATCH /portal-api/teams/:id` | `Admin`, `Team Operations Staff` | Kiểm tra `isTeamAllowed(sess, id)` (`403` nếu ngoài phạm vi). Validate email theo trigger `_team`. |
| `DELETE /portal-api/teams/:id` | `Admin`, `Team Operations Staff` | Soft-delete (`"deletedAt" = now()`). Chặn `409` nếu đội vẫn còn tuyển thủ trực thuộc chưa chuyển đi. |

### 3.2. Tuyển thủ & Hợp đồng (`/portal-api/players`)

| Method & Path | Roles cho phép | Quy tắc Phạm vi & Validation |
| :--- | :--- | :--- |
| `GET /portal-api/players` | `Admin`, `Team Operations Staff`, `Partnership Manager` | Lọc theo `portal_user_scopes` + query `?teamId=<uuid>` (tùy chọn `?includeFreeAgents=true` cho Admin/TeamOps). `Partnership Staff` nhận `403`. |
| `POST /portal-api/players` | `Admin`, `Team Operations Staff` | `Team Operations Staff` bắt buộc chọn `teamId` thuộc phạm vi phụ trách (`403` nếu ngoài scope). Trigger Supabase kiểm tra tuổi ≥ 14, ngày kết thúc ≥ bắt đầu, email hợp lệ, chống trùng IGN trong đội. |
| `PATCH /portal-api/players/:id` | `Admin`, `Team Operations Staff` | Kiểm tra **cả** đội hiện tại lẫn đội đích đều nằm trong phạm vi phụ trách của `Team Operations Staff`. |
| `DELETE /portal-api/players/:id` | `Admin`, `Team Operations Staff` | Soft-delete hồ sơ tuyển thủ thuộc phạm vi đội được giao. |

### 3.3. Duyệt đơn gia nhập đội (`/portal-api/teamops/*`)

| Method & Path | Roles cho phép | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/teamops/data` | `Team Operations Staff`, `Admin` | Lấy danh sách đơn `portal_team_applications`, danh sách tuyển thủ và đội tuyển trong phạm vi được giao. |
| `POST /portal-api/teamops/decide` | `Team Operations Staff`, `Admin` | Body `{ applicationId, action: "APPROVE" \| "REJECT" }`. Chặn `403` nếu đơn không thuộc đội được gán. Khi `APPROVE`, gắn `_player.teamId`, đặt `contractStatus = 'ACTIVE'` và hợp đồng mặc định 1 năm nếu chưa có. |

---

## 4. Partnership Management (`/portal-api/partnership/*`)

### 4.1. Nhà tài trợ & Người đại diện

| Method & Path | Roles cho phép | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/partnership/companies` | `Admin`, `Partnership Staff`, `Partnership Manager` | Trả danh sách `companies` (kèm `owner_name`, `contact_count`, `opp_count`) và `people`. |
| `POST /portal-api/partnership/companies` | `Admin`, `Partnership Staff` | Tạo doanh nghiệp/nhà tài trợ (`partnerType`, `annualRevenueUsd >= 0`). `Partnership Staff` tự động gán `accountOwnerId` là chính mình. |
| `PATCH /portal-api/partnership/companies/:id` | `Admin`, `Partnership Staff` | `Partnership Staff` chỉ sửa được đối tác do mình phụ trách hoặc chưa gán (`403` nếu thuộc nhân viên khác). |
| `DELETE /portal-api/partnership/companies/:id` | `Admin`, `Partnership Staff` | Soft-delete đối tác (`409` nếu còn người đại diện hoặc cơ hội liên kết). |
| `POST /portal-api/partnership/companies/:id/assign-owner` | `Admin`, `Partnership Manager` | Body `{ ownerId }`. Chỉ cho phép phân công thành viên thuộc bộ phận Đối tác hoặc Admin (`400` nếu sai role). |
| `POST /portal-api/partnership/people` | `Admin`, `Partnership Staff` | Tạo người đại diện gắn với `companyId` (kiểm tra doanh nghiệp tồn tại & quyền phụ trách). |
| `PATCH /portal-api/partnership/people/:id` | `Admin`, `Partnership Staff` | Cập nhật thông tin người đại diện. |
| `DELETE /portal-api/partnership/people/:id` | `Admin`, `Partnership Staff` | Soft-delete người đại diện (`409` nếu đang làm `pointOfContactId` cho cơ hội hoạt động). |

### 4.2. Cơ hội hợp tác, Pipeline, Phân công & Đánh giá

| Method & Path | Roles cho phép | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/partnership/opportunities` | `Admin`, `Partnership Staff`, `Partnership Manager` | Trả `opportunities` (kèm thông tin `company`, `contact`, `owner`, `team`, `evaluation_*`, cờ `canEdit`), `pipelineSummary` theo 5 giai đoạn và `staffMembers`. |
| `POST /portal-api/partnership/opportunities` | `Admin`, `Partnership Staff` | Tạo cơ hội mới; trigger PostgreSQL tự tính `contractDuration`, kiểm tra `Point of Contact` thuộc `Company`, giá trị không âm, ngày kết thúc ≥ bắt đầu. |
| `PATCH /portal-api/partnership/opportunities/:id` | `Admin`, `Partnership Staff` | Nếu cơ hội đã gán `ownerId`, chỉ đúng nhân viên đó (hoặc `Admin`) được sửa (`403` nếu đã chuyển giao cho người khác). Khi sửa nội dung cơ hội, `evaluation_status` tự đặt lại về `PENDING_REVIEW` để Manager đánh giá lại. |
| `DELETE /portal-api/partnership/opportunities/:id` | `Admin`, `Partnership Staff` | Soft-delete cơ hội hợp tác (kiểm tra quyền sở hữu) và dọn bản ghi `portal_opportunity_reviews`. |
| `POST /portal-api/partnership/opportunities/:id/assign` | `Admin`, `Partnership Manager` | Body `{ ownerId, teamId? }`. Phân công `Partnership Staff` phụ trách và (tùy chọn) gắn đội tuyển thụ hưởng thuộc phạm vi Manager. |
| `POST /portal-api/partnership/opportunities/:id/evaluate` | `Admin`, `Partnership Manager` | Body `{ evaluationStatus, evaluationScore (1..5), evaluationNote }`. Lưu đánh giá kết quả cơ hội vào `portal_opportunity_reviews`. |

---

## 5. Player Self-Service (`/portal-api/player/*`)

> Yêu cầu Role: `Player`.

| Method & Path | Request Body | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/player/dashboard` | — | Thông tin hợp đồng/đội hiện tại, danh sách đội trạng thái `ACTIVE`/`RECRUITING`, lịch sử đơn ứng tuyển của bản thân. |
| `POST /portal-api/player/profile` | `{ nickname, inGameRole?, phone?, dateOfBirth? }` | Cập nhật hồ sơ `_player` của chính mình (áp dụng kiểm tra tuổi ≥ 14 và unique IGN từ DB trigger). |
| `POST /portal-api/player/apply` | `{ teamId, message? }` | Gửi đơn gia nhập đội (chặn `409` nếu đã có đơn `PENDING` cho cùng đội). |
| `POST /portal-api/player/applications/:id/withdraw` | — | Hủy đơn ứng tuyển đang ở trạng thái `PENDING` của chính tuyển thủ đó. |
