# Demo quản trị CLB trên Twenty và Portal

## Admin · Twenty CRM

Mở Twenty CRM từ Portal, chọn **Tổng quan CLB → Tài trợ và đội hình**. Dùng cùng một ví dụ từ đầu đến cuối:

1. **Giá trị đã ký** gồm 3 cơ hội, tổng 91.250,75 USD. **Đang theo đuổi** gồm 4 cơ hội ở bước tiếp cận, gửi đề xuất và đàm phán, tổng 80.425,25 USD. Hai cơ hội bị từ chối trị giá 8.300 USD chỉ nằm trong biểu đồ tất cả cơ hội. Ba nhóm cộng lại bằng 179.976 USD tại thời điểm cấu hình. Giá trị đã ký chưa chứng minh tiền đã thu.
2. **Doanh nghiệp đối tác → ASUS ROG**. Trần Minh Đức đại diện ASUS; Võ Khánh Linh là nhân viên CLB quản lý quan hệ. Một doanh nghiệp có nhiều đại diện, mỗi đại diện có thể liên quan đến nhiều cơ hội.
3. **Tài trợ Chính ASUS ROG 2026–2027**. Mở cơ hội từ doanh nghiệp hoặc đại diện. Xem người phụ trách riêng của cơ hội, 60.000 USD, giai đoạn ký kết, thời hạn và quyền lợi. Thay người quản lý doanh nghiệp không tự chuyển giao các cơ hội.
4. **Đội thụ hưởng → GAM Esports → Tuyển thủ → Đỗ Duy Khánh (Levi)**. Một đội nhận nhiều tài trợ và có nhiều tuyển thủ. Hợp đồng thi đấu thuộc hồ sơ tuyển thủ; điều khoản tài trợ thuộc cơ hội. Đội thụ hưởng để trống nghĩa là chung CLB. Trạng thái hợp đồng trống nghĩa là chưa ghi nhận.
5. **Công việc** dùng để giao việc; **Ghi chú** lưu thông tin trao đổi. Mở mục ASUS ROG và xem các hồ sơ liên quan. Ghi chú là bản chụp quyền lợi khi tạo, điều khoản hiện hành nằm ở cơ hội.

## Các vai trò · Portal

| Vai trò | Thao tác minh họa |
| --- | --- |
| Nhân viên đối tác | Võ Khánh Linh mở ASUS ROG, xem đại diện, mở cơ hội và đối chiếu đội. Báo cáo cá nhân chỉ tính cơ hội trong phạm vi của nhân viên. |
| Quản lý đối tác | Chọn Giám sát & đánh giá → Có quyền xử lý. Quản lý GAM xem xét cơ hội ASUS. Đánh giá nội bộ khác với giai đoạn ký kết. |
| Vận hành đội | Mở GAM, xem đội hình, thời hạn hợp đồng và đơn gia nhập trong phạm vi được giao. |
| Tuyển thủ | Xem hồ sơ, hợp đồng của mình hoặc tìm đội và ứng tuyển khi đủ điều kiện. |

Khi đổi giao diện, tải lại danh sách để lấy dữ liệu mới. Sửa nội dung, nhân viên hoặc đội của cơ hội đã đánh giá sẽ đưa cơ hội về chờ đánh giá và xóa điểm, nhận xét cũ. Demo chỉ đọc nếu muốn giữ kết quả.

## Cấu hình dành riêng cho workspace demo

[configureTwentyDemo.js](../backend/src/db/configureTwentyDemo.js) chỉ chạy thủ công trên workspace đã định danh. Sao lưu cả core, schema workspace và bảng đánh giá trước khi áp dụng trên bản khôi phục cùng phiên bản Twenty. Lệnh chạy trong thư mục dự án:

```sh
docker compose exec portal node src/db/configureTwentyDemo.js
docker compose exec server node dist/command/command.js cache:flat-cache-invalidate --all-metadata -w 595ddc77-5e12-4da6-ac13-56d7bd35d009
```

Cấu hình tạo quan hệ opportunity.teamId ↔ team.opportunities và đồng bộ với portal_opportunity_reviews.team_id qua hai trigger. Lần đầu gán sáu cơ hội mẫu theo ID; chạy lại sẽ áp dụng lại nhãn, bố cục và bộ lọc. Không đổi tên trường API. Mã PROPOSAL là ký kết và CUSTOMER là từ chối theo quy ước riêng của workspace này.
