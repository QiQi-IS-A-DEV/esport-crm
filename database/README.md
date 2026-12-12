# Database — SQL Khởi tạo & Ràng buộc Nghiệp vụ (PostgreSQL / Supabase)

Thư mục lưu các script SQL áp dụng trên **Supabase PostgreSQL**:

| File | Thời điểm chạy | Nội dung |
| :--- | :--- | :--- |
| [supabase-init.sql](supabase-init.sql) | 1 lần duy nhất trước khi khởi động Twenty lần đầu | Chuyển extension `unaccent`, `citext` vào schema `public` và tạo cầu nối `public.uuid_generate_v4()` trỏ sang `extensions.uuid_generate_v4()`. |
| [esports-business-logic.sql](esports-business-logic.sql) | Sau khi Twenty khởi tạo workspace schema | Cài đặt 5 PostgreSQL Functions, 4 Triggers (`BEFORE INSERT OR UPDATE`) và 3 Partial Unique Indexes trên `workspace_5agrwstdpuqi9zvpqnf34asqx` (`opportunity`, `_player`, `_team`, `person`, `company`). |

### Lưu ý bổ sung
- Các bảng mở rộng của Portal Gateway (`public.portal_role_requests`, `public.portal_player_accounts`, `public.portal_team_applications`, `public.portal_user_scopes`, `public.portal_user_status`, `public.portal_opportunity_reviews`, `public.portal_audit_logs`) được khởi tạo tự động khi container `portal` chạy [backend/src/db/schema.js](../backend/src/db/schema.js).
- Chi tiết từng hàm, trigger và lý do kỹ thuật xem tại [docs/business-logic-and-database-constraints.md](../docs/business-logic-and-database-constraints.md).
