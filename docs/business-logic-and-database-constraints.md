# Tài liệu Thiết kế Logic Nghiệp vụ & Ràng buộc Dữ liệu (PostgreSQL / Supabase)

Tài liệu này ghi lại chi tiết các quy tắc nghiệp vụ, hàm tự động tính toán và ràng buộc toàn vẹn dữ liệu đã triển khai cho hệ thống **eSports CRM**, phục vụ làm báo cáo đồ án và trả lời phúc đáp.

---

## 1. Bối cảnh & Lý do triển khai ở tầng PostgreSQL (Supabase)

- **Vấn đề:** Ở phiên bản mã nguồn mở tự host (**Twenty CRM Community**), tính năng *Validation Rules* trên giao diện Settings bị khóa theo gói Enterprise (`BillingEntitlementKey.VALIDATION_RULES`), đồng thời các trường dữ liệu mặc định không có tính liên kết (ví dụ nhập `Contract Start Date` và `Contract End Date` vẫn phải tự nhập tay `Contract Duration`, có thể nhập số tiền âm, hoặc chọn người đại diện không thuộc công ty đang gắn).
- **Giải pháp:** Cài đặt trực tiếp tầng **PostgreSQL Functions, Triggers (`BEFORE INSERT OR UPDATE`) và Partial Unique Indexes** ngay trong schema dữ liệu workspace của Twenty CRM trên **Supabase PostgreSQL (`us-east-1`)**.
- **Mã nguồn SQL lưu trữ:** [database/esports-business-logic.sql](../database/esports-business-logic.sql)
- **Vị trí triển khai thực tế trên Supabase:**
  - **Database:** `postgres` (Supabase PostgreSQL Cloud, Region `us-east-1`, kết nối qua Session Pooler port `5432`).
  - **Schema đích:** `workspace_5agrwstdpuqi9zvpqnf34asqx` *(schema riêng do Twenty CRM tự sinh cho workspace `EsportsCRM`, chứa các bảng `opportunity`, `company`, `person`, `_team`, `_player`)*.
  - **Cách đẩy lên Supabase:** Thực thi script [database/esports-business-logic.sql](../database/esports-business-logic.sql) qua kết nối `PG_DATABASE_URL` vào PostgreSQL trên Supabase.
  - **Cách xem lại trên Supabase Dashboard để chụp ảnh minh chứng báo cáo:**
    1. Đăng nhập **Supabase Dashboard** → chọn project `esports-crm`.
    2. Vào **Database → Functions** (chọn schema `workspace_5agrwstdpuqi9zvpqnf34asqx`) → sẽ thấy 5 hàm (`fn_calc_contract_duration`, `fn_trg_esports_*`).
    3. Vào **Database → Triggers** (chọn schema `workspace_5agrwstdpuqi9zvpqnf34asqx`) → sẽ thấy 4 trigger gắn vào `opportunity`, `_player`, `_team`, `person`.
    4. Vào **Database → Indexes** (hoặc **SQL Editor** chạy truy vấn kiểm tra `pg_indexes` / `pg_trigger`) → sẽ thấy 3 unique index (`uq_esports_*`).

---

## 2. Chi tiết các Ràng buộc & Tự động hóa đã cài đặt

### A. Bảng `opportunity` (Cơ hội & Hợp đồng tài trợ)
- **Hàm hỗ trợ:** `fn_calc_contract_duration(start_d date, end_d date)`
- **Trigger:** `trg_esports_opportunity_rules` (`BEFORE INSERT OR UPDATE`) → gọi `fn_trg_esports_opportunity_rules()`

| Quy tắc nghiệp vụ | Cách xử lý kỹ thuật |
| :--- | :--- |
| **1. Tự động tính `Contract Duration`** | Khi `contractStartDate` và `contractEndDate` đều có giá trị hợp lệ, hàm `fn_calc_contract_duration` tự động tính khoảng thời gian (`2 năm`, `4 tháng`, `7 ngày`...) và gán thẳng vào `NEW."contractDuration"` trước khi ghi xuống DB. Nếu xóa 1 trong 2 ngày khi update, `contractDuration` tự xóa về `NULL`. |
| **2. Ràng buộc ngày hợp đồng hợp lệ** | Nếu `contractEndDate < contractStartDate` → chặn thao tác với mã lỗi `ERRCODE = '22P02'`. |
| **3. Giá trị hợp đồng không âm** | Nếu `amountAmountMicros < 0` → chặn thao tác với `ERRCODE = '22P02'`. |
| **4. Liên kết chặt `Point of Contact` ↔ `Company`** | Truy vấn `companyId` của `Person` được chọn làm `pointOfContactId`: nếu `Opportunity.companyId` đang trống thì **tự động điền** theo công ty của người đó; nếu `Opportunity.companyId` đã chọn nhưng khác công ty của người đại diện → chặn lại (`ERRCODE = '22P02'`). |
| **5. Chốt điều kiện sang giai đoạn `Ký Kết` (`PROPOSAL`)** | Khi chuyển/kéo thẻ Kanban từ giai đoạn khác sang **`Ký Kết`** (`OLD.stage IS DISTINCT FROM 'PROPOSAL' AND NEW.stage = 'PROPOSAL'`), bắt buộc phải có đủ: `companyId`, `amountAmountMicros > 0`, `contractStartDate` và `contractEndDate`. |

### B. Bảng `_player` (Tuyển thủ)
- **Trigger:** `trg_esports_player_rules` (`BEFORE INSERT OR UPDATE`) → gọi `fn_trg_esports_player_rules()`
- **Unique Index:** `uq_esports_player_team_nickname`

| Quy tắc nghiệp vụ | Cách xử lý kỹ thuật |
| :--- | :--- |
| **1. Ngày hợp đồng tuyển thủ** | Nếu `contractEndDate < contractStartDate` → chặn (`ERRCODE = '22P02'`). |
| **2. Đồng bộ trạng thái hợp đồng hết hạn** | Nếu `contractEndDate < CURRENT_DATE`: không cho chuyển sang `ACTIVE` (chặn với `22P02`); nếu trạng thái đang là `NULL` hoặc `ACTIVE` thì tự động cập nhật thành `EXPIRED`. |
| **3. Độ tuổi hợp lệ (≥ 14 tuổi)** | Kiểm tra `dateOfBirth <= (CURRENT_DATE - INTERVAL '14 years')::date` và `>= '1970-01-01'`. |
| **4. Định dạng Email** | Kiểm tra `emailPrimaryEmail` theo biểu thức chính quy khi có nhập giá trị. |
| **5. Chống trùng `Nickname` trong cùng đội** | Partial Unique Index trên `("teamId", LOWER(TRIM(nickname)))` với điều kiện `"deletedAt" IS NULL` và `nickname` không rỗng. |

### C. Bảng `_team` (Đội tuyển), `company` (Nhà tài trợ) & `person` (Người đại diện)
- **Trigger Email:** `trg_esports_team_rules` (`_team.contactEmailPrimaryEmail`) và `trg_esports_person_rules` (`person.emailsPrimaryEmail`).
- **Chống trùng tên Đội tuyển & Công ty:**
  - `uq_esports_team_name` trên `_team (LOWER(TRIM(name)))`
  - `uq_esports_company_name` trên `company (LOWER(TRIM(name)))`

---

## 3. Lưu ý kỹ thuật quan trọng (Dùng khi trả lời phúc đáp)

1. **Tại sao dùng `ERRCODE = '22P02'` (`INVALID_TEXT_REPRESENTATION`) và `23505` (`UNIQUE_VIOLATION`)?**
   - Trong mã nguồn `compute-workspace-query-executor-exception.util.js` của Twenty Server, mã `22P02` và `23505` được ánh xạ thành `UserInputError` (HTTP 400 — lỗi nhập liệu người dùng) thay vì ném lỗi `Internal Server Error` (500). Nhờ vậy giao diện Web/Mobile giữ nguyên trạng thái an toàn và hiển thị thông báo từ chối lưu dữ liệu sai.
2. **Tại sao dùng Partial Unique Index loại trừ `''` và `'untitled'` và đặt điều kiện chuyển `Ký Kết` trên `UPDATE`?**
   - Khi người dùng bấm nút **`+ New`** trong giao diện Twenty CRM, hệ thống tạo trước một bản ghi rỗng (hoặc tên tạm `Untitled`) rồi mới cho sửa từng ô theo kiểu inline-editing. Nếu đặt `NOT NULL` cứng hoặc `UNIQUE` không có điều kiện lọc `Untitled`/rỗng, nút `+ New` sẽ bị chặn ngay lập tức. Cách thiết kế trigger + partial index đảm bảo **vừa giữ mượt UX tạo mới của Twenty, vừa chốt chặt toàn vẹn dữ liệu**.
3. **Kết quả kiểm thử đã chạy (11/12/2026):**
   - Tất cả 6 ca kiểm thử ràng buộc (`Amount < 0`, `contractEndDate < contractStartDate`, `Point of Contact` sai `Company`, `Player DOB < 14 tuổi`, trùng tên `Company` không phân biệt hoa/thường/khoảng trắng, kéo sang `Ký Kết` khi thiếu `Amount`) đều bị PostgreSQL chặn đúng mã lỗi (`22P02` / `23505`).
   - Tự động tính `contractDuration` thành công trên 6/6 Opportunity (`7 ngày`, `4 tháng`, `1 năm`, `2 năm`, `3 tháng`, `1 năm`).
