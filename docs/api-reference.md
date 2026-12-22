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
| `GET /portal-api/readyz` | Public | — | `200` khi đọc được workspace đang hoạt động, tìm thấy 8 bảng Portal, cột lý do, chỉ mục tài khoản và đơn chờ, bảng đội và tuyển thủ, Redis trả PONG và Twenty trả 2xx. `503` nếu chưa sẵn sàng hoặc quá 2,5 giây. |
| `GET /portal-api/reports?year=2026` | Admin, Partnership Manager, Partnership Staff | Năm tùy chọn | [Giá trị đã ký, tỷ lệ ký, hiệu suất và hợp đồng sắp hết hạn](reports.md). |
| `GET /portal-api/whoami` | Public | Header `Bearer` hoặc Cookie | `200` `{ authenticated, email, fullName, roleLabel, memberId, defaultCrmPath }` |
| `GET /portal-api/auth/me` | Session | Cookie `esports_portal_session` | `200` Trả thêm `assignedTeams`, `crmRedirectUrl` (chỉ Admin), `enumOptions`. Tự hủy phiên nếu `is_active = false`. |
| `POST /portal-api/auth/login` | Public | `{ email, password }` | `200` khi đăng nhập hoặc đang chờ (`isPending: true`). Trả `403` nếu bị khóa hoặc bị từ chối (`isRejected: true`). Không tạo phiên cho người đang chờ hoặc bị từ chối. |
| `POST /portal-api/auth/register` | Public | `{ fullName, email, password, requestedRole, nickname?, inGameRole? }` | `201` Player cần nickname, tạo mới và kích hoạt ngay. Nếu email trùng hồ sơ có sẵn trả `409`, liên hệ Admin xác minh thủ công. Ba vai trò nhân viên và quản lý đăng ký qua Twenty và chờ duyệt. |
| `POST /portal-api/auth/logout` | Public | — | `200` Hủy session server, xóa cookie + trả `Clear-Site-Data: "cookies", "storage"`. |
| `POST /portal-api/auth/change-password` | Player | `{ currentPassword, newPassword }` | `200` Đổi mật khẩu tài khoản Tuyển thủ (`newPassword >= 8` ký tự) + ghi Audit Log. |
| `GET /portal-api/alerts` | Session | — | `200` Trả danh sách cảnh báo / đầu việc chờ xử lý theo đúng vai trò (`PENDING_APPS`, `EXPIRING_CONTRACTS`, `NEEDS_REVISION`, `PENDING_EVAL`, `ROLE_REQUESTS`). |

---

## 2. Admin Management (`/portal-api/admin/*`)

> Yêu cầu Role: `Admin` (khác Role trả `403`).

| Method & Path | Request Body | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/admin/data` | — | Trả `summary` (`teams`, `players`, `companies`, `opportunities`, `signedRevenueUsd` tính theo `stage = 'PROPOSAL'`, `pendingRoles`, `pendingApps`), `requests`, `members` (kèm `is_active`, `assigned_team_ids`), `playerAccounts`, `teams`, `roles`, `auditLogs`. |
| `POST /portal-api/admin/decide` | `{ requestId?, memberId?, action: "APPROVE" \| "REJECT", roleLabel? }` | Chọn một ID: requestId cho yêu cầu PENDING (duyệt cần vai trò nhân viên hoặc quản lý, từ chối không cần roleLabel); memberId với APPROVE và roleLabel để đổi quyền riêng. Xử lý lại yêu cầu trả 409. Thu hồi phiên cũ sau quyết định. |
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
| `GET /portal-api/players` | `Admin`, `Team Operations Staff`, `Partnership Manager` | Admin xem tất cả, kể cả tuyển thủ tự do. Hai vai trò còn lại chỉ xem đội được giao, có thể lọc thêm bằng `?teamId=<uuid>`. Team Ops nhận tuyển thủ tự do qua duyệt đơn. |
| `POST /portal-api/players` | `Admin`, `Team Operations Staff` | `Team Operations Staff` bắt buộc chọn `teamId` thuộc phạm vi phụ trách (`403` nếu ngoài scope). Trigger Supabase kiểm tra tuổi ≥ 14, ngày kết thúc ≥ bắt đầu, email hợp lệ, chống trùng IGN trong đội. |
| `PATCH /portal-api/players/:id` | `Admin`, `Team Operations Staff` | Kiểm tra **cả** đội hiện tại lẫn đội đích đều nằm trong phạm vi phụ trách của `Team Operations Staff`. |
| `GET /portal-api/players/:id/history` | Admin, Team Operations trong phạm vi, Player của chính hồ sơ | Trả `history` gồm hành động, đội cũ/mới, hợp đồng trước/sau, lý do và thời điểm. |
| `DELETE /portal-api/players/:id` | `Admin`, `Team Operations Staff` | Xóa mềm, khóa tài khoản liên kết, hủy đơn chờ và thu hồi phiên. |

PATCH nhận `action`: `SIGN` cần contractStartDate và contractEndDate; `RENEW` cần contractEndDate muộn hơn; `TERMINATE` chấm dứt; `EXIT` rời đội; `TRANSFER` cần teamId đích. Có thể gửi reason. Không chuyển/rời đội khi hợp đồng đang hiệu lực. Trạng thái quá hạn được tính khi đọc.

### 3.3. Duyệt đơn gia nhập đội (`/portal-api/teamops/*`)

| Method & Path | Roles cho phép | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/teamops/data` | `Team Operations Staff`, `Admin` | Lấy danh sách đơn `portal_team_applications`, danh sách tuyển thủ và đội tuyển trong phạm vi được giao. |
| `POST /portal-api/teamops/decide` | `Team Operations Staff`, `Admin` | Body `{ applicationId, action: "APPROVE" \| "REJECT", reason? }`. Chỉ duyệt đơn PENDING trong phạm vi. REJECT cần lý do, trả lại qua rejection_reason trong danh sách. APPROVE nhận tuyển thủ tự do, hủy các đơn chờ khác và để trống hợp đồng. |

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
| `PATCH /portal-api/partnership/people/:id` | `Admin`, `Partnership Staff` | Kiểm tra quyền trên cả công ty cũ và mới. Không chuyển liên hệ nếu làm sai liên kết cơ hội. |
| `DELETE /portal-api/partnership/people/:id` | `Admin`, `Partnership Staff` | Soft-delete người đại diện (`409` nếu đang làm `pointOfContactId` cho cơ hội hoạt động). |

### 4.2. Cơ hội hợp tác, Pipeline, Phân công & Đánh giá

| Method & Path | Roles cho phép | Mô tả |
| :--- | :--- | :--- |
| `GET /portal-api/partnership/opportunities` | `Admin`, `Partnership Staff`, `Partnership Manager` | Staff chỉ thấy cơ hội của mình hoặc do mình tạo và chưa gán. Manager xem toàn bộ, chỉ phân công và đánh giá cơ hội chung hoặc trong phạm vi. Dùng `canEdit`, `canAssignAndEvaluate` trên từng dòng. `pipelineSummary` cùng phạm vi danh sách. |
| `POST /portal-api/partnership/opportunities` | `Admin`, `Partnership Staff` | Người liên hệ phải thuộc công ty, giá trị không âm. Khi tạo hoặc sửa ở giai đoạn PROPOSAL cần công ty, giá trị dương và đủ hai ngày, kết thúc ≥ bắt đầu. Trigger tự tính `contractDuration`. |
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
| `POST /portal-api/player/apply` | `{ teamId, message? }` | Chỉ tuyển thủ tự do, không có hợp đồng hiệu lực. Chặn `409` khi có đơn chờ cùng đội hoặc đội ngừng hoạt động. |
| `POST /portal-api/player/applications/:id/withdraw` | — | Hủy đơn ứng tuyển đang ở trạng thái `PENDING` của chính tuyển thủ đó. |
