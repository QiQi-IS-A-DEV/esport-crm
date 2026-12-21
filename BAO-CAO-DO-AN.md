# EsportsCRM | Nội dung báo cáo đồ án

[Portal AWS](http://esports-crm-alb-1991715648.us-east-1.elb.amazonaws.com/portal) · [Portal còn hoạt động](http://esports-crm-alb-1991715648.us-east-1.elb.amazonaws.com/portal-api/healthz) · [Dịch vụ sẵn sàng](http://esports-crm-alb-1991715648.us-east-1.elb.amazonaws.com/portal-api/readyz) · [Frontend](frontend/) · [Backend](backend/src/)

Bản thực nghiệm 21/12/2026. Demo phụ thuộc phiên AWS Academy, dùng HTTP. Chỉ sử dụng dữ liệu và mật khẩu thử nghiệm. Không cần tài khoản để mở màn hình đăng nhập và hai liên kết trạng thái. Các màn hình nghiệp vụ cần đúng vai trò.

## 1. Bài toán và mục tiêu

Một tổ chức eSports cần biết ai đang thuộc đội nào, hợp đồng nào sắp hết hạn và ai phụ trách từng cơ hội tài trợ. Nếu lưu riêng trên nhiều bảng tính, thay đổi nhân sự khó đối chiếu với cơ hội thương mại. EsportsCRM tập trung hai quy trình vào một workspace Twenty CRM, phân quyền qua Portal và thử khả năng phục hồi khi một máy ứng dụng ngừng chạy.

## 2. Ai dùng hệ thống?

| Vai trò | Nghiệp vụ tiêu biểu | Phạm vi |
| --- | --- | --- |
| Player | Hồ sơ, hợp đồng, gửi và rút đơn | Cá nhân |
| Team Operations Staff | Đội, tuyển thủ, quyết định nhận người | Đội được giao |
| Partnership Staff | Nhà tài trợ, người liên hệ, cập nhật cơ hội | Theo phân công và quyền từng bản ghi |
| Partnership Manager | Phân công, đánh giá, yêu cầu sửa | Theo phạm vi quản lý |
| Admin | Duyệt quyền, khóa tài khoản, gán đội, xem nhật ký, mở Twenty | Toàn hệ thống |

Player đăng ký được kích hoạt ngay. Nhân viên và quản lý cần Admin duyệt. Pending Member là trạng thái chờ, không phải vai trò vận hành. Menu giúp chọn chức năng; [backend](backend/src/utils/scope.js) mới là nơi kiểm tra quyền và phạm vi dữ liệu.

## 3. Từ ứng tuyển đến quản lý hợp đồng

Tuyển thủ chọn đội và gửi lời nhắn → đơn chờ xử lý → nhân viên phụ trách nhận hoặc từ chối → tuyển thủ xem kết quả. Trong lúc chờ, người gửi có thể rút đơn. Dữ liệu hồ sơ, đội và thời hạn hợp đồng hỗ trợ việc rà soát đội hình. Duyệt đơn và ký hợp đồng là hai nghiệp vụ riêng.

**Hình minh họa:** đặt cạnh nhau lịch sử đơn của Player và danh sách đơn của Team Operations. Dùng cùng một tên đội giả để khán giả theo dõi.

## 4. Từ nhà tài trợ đến cơ hội ký kết

Ví dụ minh họa: một doanh nghiệp đề xuất tài trợ giải đấu. Nhân viên tạo hồ sơ doanh nghiệp, chọn người liên hệ và ghi giá trị cơ hội. Quản lý phân công, đánh giá hoặc yêu cầu chỉnh sửa. Phân biệt giá trị cơ hội với doanh thu đã ký.

[Quy tắc SQL](database/esports-business-logic.sql) kiểm tra người liên hệ thuộc đúng doanh nghiệp, ngày kết thúc không trước ngày bắt đầu và giá trị không âm. Khi chuyển sang Ký Kết cần có doanh nghiệp, số tiền dương và đủ hai mốc ngày. Đây là quy tắc trong mã nguồn; việc áp dụng phụ thuộc schema của workspace.

## 5. Kiến trúc ứng dụng

```mermaid
flowchart LR
  U[Trình duyệt] --> ALB[Application Load Balancer]
  subgraph ASG["Auto Scaling Group · 2 máy"]
    C["EC2 · us-east-1a"]
    D["EC2 · us-east-1b"]
  end
  ALB --> C
  ALB --> D
  C & D --> PG[(Supabase PostgreSQL)]
  C & D --> R[(Redis trên một EC2)]
  C & D --> S[S3]
  P[SSM Parameter Store] -.-> C & D
```

Mỗi EC2 ứng dụng chạy ba container: Portal Node.js phục vụ HTML/CSS/JavaScript và API, Twenty Server xử lý CRM, Worker xử lý tác vụ nền. Portal chuyển tiếp truy cập Twenty cho Admin. PostgreSQL lưu nghiệp vụ, Redis lưu phiên dùng chung và phục vụ Twenty, S3 lưu tệp. Máy mới lấy cấu hình từ SecureString khi khởi động. [Cấu hình triển khai](docker/compose.aws.yml).

## 6. Mô hình dữ liệu và phiên

- Workspace Twenty: đội – tuyển thủ; doanh nghiệp – người liên hệ – cơ hội. Một đội có nhiều tuyển thủ; một doanh nghiệp có thể có nhiều người liên hệ và cơ hội.
- [Các bảng Portal](backend/src/db/schema.js): tài khoản tuyển thủ, yêu cầu cấp quyền, phạm vi đội, đơn gia nhập, đánh giá cơ hội, trạng thái tài khoản và nhật ký.
- [Phiên](backend/src/modules/auth/sessionStore.js): trình duyệt giữ cookie HttpOnly chứa mã phiên đã ký. Các máy đọc cùng dữ liệu phiên mã hóa trong Redis, hạn 4 giờ. Vì vậy đổi máy phục vụ không đòi hỏi tạo lại phiên. Redis gặp sự cố vẫn ảnh hưởng cả hai máy.

## 7. Máy mới vào cụm như thế nào?

ASG đặt min / desired / max = 2 / 2 / 2. Mục tiêu là tự thay máy hỏng, chưa thử tự tăng số máy theo tải. Launch Template v2 khởi tạo máy từ AMI. Máy chạy ở chế độ replica để tránh tự migration đồng thời. ASG dùng kiểm tra EC2; ALB quyết định đích nhận tải. EC2 InService chưa chứng minh ứng dụng sẵn sàng.

`healthz` cho biết tiến trình Portal phản hồi. [readyz](backend/src/readiness.js) kiểm tra PostgreSQL và các bảng cần thiết, Twenty và Redis; không kiểm tra đọc/ghi S3. Một lần gọi qua ALB chỉ phản ánh máy phục vụ yêu cầu đó.

## 8. Bằng chứng phân tải và giữ phiên

| Thí nghiệm | Quan sát | Kết luận trong phạm vi đo |
| --- | --- | --- |
| Hai máy A và B nhận tải | 20/20 thành công, A nhận 11, B nhận 9 | Cả hai nhận yêu cầu; có thể đọc và hủy phiên chéo |
| Rút A có kiểm soát | 10/10 yêu cầu đúng phiên trên B | Phiên vẫn dùng được khi chuyển máy |
| Dừng B đột ngột khi B và C nhận tải | 782/801 đúng phiên, 16 quá hạn, 3 HTTP 502 | Có gián đoạn từng yêu cầu; không quan sát phản hồi sai phiên |

A, B, C, D là tên quy ước theo các giai đoạn. Cặp cuối là C và D. Hai bài đầu dùng mẫu nhỏ, không phải benchmark tải lớn.

## 9. Biểu đồ phục hồi khi dừng B

Ngày 21/12/2026 lúc 17:33:48 UTC, dừng B khi chưa rút khỏi ALB. Từ A gửi một GET `/portal-api/auth/me` mỗi giây với cùng cookie thử nghiệm Pending, timeout 4 giây. Đọc trạng thái mỗi 5 giây. Mẫu này đo phiên, chưa đo ghi dữ liệu hay toàn bộ thao tác người dùng.

| Mốc từ lúc dừng | Sự kiện để vẽ dòng thời gian |
| --- | --- |
| 13–41 giây | 16 yêu cầu quá hạn xen kẽ phản hồi đúng |
| Khoảng 130 giây | ASG bắt đầu loại B; ba máy thay thế đầu bị vai trò vocareum chấm dứt theo CloudTrail, chưa rõ nguyên nhân |
| 215, 312 và 675 giây | Mỗi mốc ghi nhận một lỗi 502, chưa xác định nguyên nhân |
| Khoảng 490 giây | Máy thay thế thứ tư được tạo tại us-east-1b |
| 785–800 giây | C và D cùng Healthy trong 4 lần đọc liên tiếp |

**Thông điệp chính:** 97,63% yêu cầu đúng phiên trong lần đo này. Tối đa hai yêu cầu lỗi liên tiếp. Khoảng 13 phút 05 giây để khôi phục đủ hai máy, không phải 13 phút mất dịch vụ. Không suy ra SLA năm hay khả năng chịu mất toàn AZ từ một lần dừng EC2.

## 10. Demo và hướng phát triển

**Demo 3 phút:** giới thiệu Portal và 5 vai trò (30 giây); dùng tài khoản thử Player và Team Operations minh họa cùng một đơn (60 giây); dùng dữ liệu mẫu trình bày cơ hội và đánh giá (45 giây); kết thúc bằng sơ đồ và dòng thời gian phục hồi (45 giây). Nếu lab tắt, dùng ảnh chụp đã che email, tên thật và thông tin tài khoản. Không cần tái hiện sự cố trực tiếp.

**Giới hạn:** Redis vẫn là một máy đơn, chưa kiểm chứng chuyển dự phòng PostgreSQL, chưa có HTTPS trên đường dẫn lab. Ưu tiên tiếp theo: giảm thời gian phát hiện lỗi, điều tra 502, thử dự phòng dữ liệu và kiểm tra trên thiết bị di động.

### Phạm vi frontend để tiếp tục làm việc

Bản GitHub bổ sung Thông báo → màn hình xử lý theo vai trò, Admin → Đơn xin gia nhập đội, Player → Hồ sơ → Đổi mật khẩu. Các bổ sung này đã kiểm tra với dữ liệu giả lập cho Player và Admin, chưa triển khai lên AMI của demo AWS.

| Phần | Mã nguồn | Nội dung còn cần rà soát |
| --- | --- | --- |
| Menu và thông báo | [main.js](frontend/js/main.js), [API](frontend/js/api.js) | Đối chiếu thông báo bằng tài khoản thật của ba vai trò nhân viên và quản lý |
| Đội và tuyển thủ | [teamopsView](frontend/js/views/teamopsView.js), [playerView](frontend/js/views/playerView.js) | Trạng thái không có đội mở, tránh gửi đơn lặp |
| Tài trợ và quản trị | [partnershipView](frontend/js/views/partnershipView.js), [adminView](frontend/js/views/adminView.js) | Lọc danh sách dài, kiểm tra bảng trên màn hình nhỏ |
| Giao diện chung | [HTML](frontend/index.html), [CSS](frontend/css/), [modal](frontend/js/modal.js) | Kiểm tra bàn phím, lỗi mạng và phiên hết hạn |

Các đường dẫn API đang dùng nằm trong [router](backend/src/router.js). Mã frontend là ES modules do Portal phục vụ ở /portal, dùng chung origin với /portal-api. Bản AWS sử dụng image có sẵn trong AMI; đẩy GitHub không tự cập nhật demo.
