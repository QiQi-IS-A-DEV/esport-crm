# PostgreSQL cho eSports CRM

Ứng dụng sử dụng schema workspace của Twenty và các bảng `public.portal_*`. Khi tạo môi trường mới, kiểm tra đúng database và workspace trước khi chạy SQL.

## Khởi tạo trên Supabase

1. Chạy [supabase-init.sql](supabase-init.sql) một lần trước khi khởi động Twenty trên dự án Supabase mới. Script chuẩn bị các extension và hàm UUID.
2. Khởi tạo workspace Twenty và các đối tượng eSports. Kiểm tra tên schema, bảng `_team`, `_player` và các trường tùy chỉnh trong workspace đích.
3. Tạo bản sao làm việc của [esports-business-logic.sql](esports-business-logic.sql) ngoài kho mã. Thay các tham chiếu `workspace_…` bằng schema thực tế, rà soát rồi chạy bản đã chỉnh. Tệp gốc chứa tên schema cụ thể của một workspace.
4. Khi Portal khởi động, [schema.js](../backend/src/db/schema.js) tạo các bảng mở rộng và có thể gán phạm vi đội và người phụ trách ban đầu. Xem [mô hình phân quyền](../docs/architecture-and-rbac.md).

## Quy tắc dữ liệu

| Bảng | Ràng buộc chính |
| --- | --- |
| `opportunity` | Kiểm tra giá trị, thời hạn hợp đồng và quan hệ giữa công ty với người liên hệ. Tính thời lượng hợp đồng. |
| `_player` | Kiểm tra tuổi, thông tin tuyển thủ và trùng lặp. |
| `_team`, `company` | Kiểm soát tên trùng sau khi chuẩn hóa khoảng trắng và chữ hoa, chữ thường. |
| `_team`, `person` | Kiểm tra định dạng email. |

Sau khi áp dụng, đối chiếu 5 hàm, 4 trigger và 3 chỉ mục duy nhất có điều kiện với script trong schema đích. Các chỉ mục bỏ qua tên trống hoặc tên tạm để Twenty có thể tạo bản ghi trước khi người dùng nhập đủ thông tin.
