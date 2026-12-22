# Hiệu năng Portal, Twenty và Supabase

## Vị trí và độ trễ

Kiến trúc AWS của dự án đặt EC2 và Supabase Session Pooler (5432) tại us-east-1. Hai Availability Zone khác nhau trong cùng vùng vẫn phù hợp. Khi cấp máy mới, đối chiếu vùng EC2 với vùng của dự án Supabase. Cấu hình S3 không quyết định vị trí PostgreSQL.

Trước thay đổi, từ máy phát triển tới Supabase, mở kết nối mất khoảng 2,1 giây và mỗi lần SELECT 1 mất 257–261 ms trên kết nối có sẵn. Đây là số liệu tại máy phát triển, không phải số liệu EC2. Giữ kết nối giúp giảm số lần mở lại, không loại bỏ thời gian truyền qua mạng. Chạy ứng dụng trên EC2 cùng vùng để giảm độ trễ giữa ứng dụng và PostgreSQL.

## Thay đổi trong Portal

- Mỗi tiến trình lưu ID, tên và schema của workspace duy nhất trong 60 giây. Các yêu cầu đồng thời dùng chung lần đọc khi hết hạn. Nếu đọc thất bại, yêu cầu sau sẽ thử lại. Khi đổi workspace, khởi động lại Portal để xóa dữ liệu lưu tạm ngay.
- Khi đăng ký nhân viên, Portal đọc trực tiếp mã mời. Mỗi yêu cầu bảo vệ vẫn kiểm tra phiên Redis, tài khoản và quyền hiện hành. Kiểm tra sẵn sàng vẫn truy vấn database.
- GET /portal-api/admin/data gửi 8 câu SELECT trong 3 lần gọi PostgreSQL: 6 câu cố định đi cùng nhau, 2 câu có tham số đi riêng. Giữ mọi giá trị đầu vào bên ngoài nhóm SQL cố định.
- Khi liệt kê cơ hội, yêu cầu đọc phạm vi đội chạy song song với truy vấn cơ hội và nhân viên. Kết quả vẫn đợi đủ quyền trước khi trả về.

## Ngân sách kết nối

| Biến | Compose phát triển | AWS mỗi máy |
| --- | ---: | ---: |
| PG_POOL_IDLE_TIMEOUT_MS | 60000 | 60000 |
| PG_POOL_MAX_CONNECTIONS_PORTAL | 3 | 2 |
| PG_POOL_MAX_CONNECTIONS_SERVER | 3 | 2 |
| PG_POOL_MAX_CONNECTIONS_WORKER | 1 | 1 |

Đây là giới hạn cho từng pool. Twenty có thể mở pool riêng cho core và workspace. Với hai pool ở cả server và worker, hai máy AWS có thể cần tới 2 × (2 + 2 × 2 + 2 × 1) = 16 kết nối, chưa kể máy phát triển, máy thay thế và công cụ quản trị. Xem hạn mức Session Pooler thực tế trong Supabase trước khi áp dụng. Nếu chỉ có 15 chỗ, không coi cấu hình này là vừa đủ cho hai máy chạy hết tải. Tách database phát triển, giảm số worker trùng lặp hoặc tăng hạn mức nếu cần. Theo dõi hàng đợi worker, lỗi hết kết nối và độ trễ lúc cao điểm trước khi tăng từng giới hạn.

## Áp dụng và hoàn tác

1. Máy phát triển: đối chiếu các biến PG_POOL trong .env với [.env.example](../.env.example). Giá trị đã đặt sẽ ghi đè mặc định. Từ thư mục gốc, chạy `docker compose up -d --build server worker portal`. Không cần xóa volume.
2. AWS: [quy trình CD](../docker/cd/README.md) thay image Portal. Với máy đã chạy, lưu phiên bản SecureString hiện tại của /esports-crm/replica/v1. Cập nhật riêng bốn khóa trong bảng bằng giá trị chuỗi, giữ các khóa khác. Không in nội dung tham số vào log. Có thể giữ Compose hiện hữu nếu đã chuyển tiếp các biến này; không chép đè tag image đang triển khai.
3. Đợi hoàn tất đợt phát hành. Lần lượt rút từng máy khỏi target group, chờ hết kết nối, khởi động lại dịch vụ esports-crm để nạp cấu hình qua start-replica.py. Kiểm tra /portal-api/readyz trên máy, đăng ký lại và chờ ALB báo healthy trước khi chuyển sang máy tiếp theo. Dừng nếu không có máy khác khỏe. Cập nhật mẫu cấp máy mới nếu dùng bản Compose đóng gói riêng.
4. Đo cùng một màn hình trong Network của trình duyệt khi vừa mở, tải lại sau 15 giây và sau hơn 60 giây. So sánh thời gian chờ phản hồi, số lỗi và số kết nối Supabase ở cùng mức tải. Tách kết quả local và AWS.
5. Nếu cần hoàn tác, khôi phục các biến trước đó trong .env hoặc phiên bản SecureString đã lưu và áp dụng lại từng máy. Nếu trước đây dùng mặc định cũ, đặt rõ timeout 10000 và giới hạn Portal/Server/Worker là 2/4/2. Hoàn tác image Portal riêng nếu cần. Không cần migration cho thay đổi hiệu năng này.
