# Báo cáo tài trợ trên Portal

Gọi `GET /portal-api/reports?year=2026` cùng phiên đăng nhập Portal. Bỏ `year` để dùng năm hiện tại của PostgreSQL. Khi triển khai AWS, gọi đường dẫn tương đối trên cùng tên miền ALB với Portal.

## Phạm vi dữ liệu

| Vai trò | `scope` | Dữ liệu |
| --- | --- | --- |
| Admin và Partnership Manager | `all` | Toàn bộ cơ hội chưa bị xóa trong workspace. |
| Partnership Staff | `mine` | Cơ hội được giao cho mình và cơ hội do mình tạo khi chưa giao cho ai. Khi giao cho người khác, cơ hội đó ra khỏi mọi thống kê của người tạo. |
| Team Operations Staff, Player và Pending Member | — | HTTP 403. |

API trả HTTP 401 khi thiếu phiên và HTTP 400 khi `year` lặp lại hoặc nằm ngoài định dạng bốn chữ số từ 1000 đến 9999. Phần giao diện có thể hiển thị trường `error` trong phản hồi lỗi.

## Cách đọc phản hồi HTTP 200

`asOf` là ngày PostgreSQL tính báo cáo, định dạng `YYYY-MM-DD`. `year` là số nguyên và chỉ chọn năm cho hai biểu đồ tháng và quý. Số liệu tổng quan, hiệu suất và danh sách sắp hết hạn luôn phản ánh trạng thái hiện tại của pipeline.

| Trường | Cách dùng |
| --- | --- |
| `summary` | Chỉ số chung trong phạm vi được xem. |
| `pipelineSummary` | Danh sách năm giai đoạn theo thứ tự hiển thị, mỗi phần tử gồm `stage`, `label`, `count`, `totalUsd`. |
| `signedRevenue.monthly` | 12 phần tử, từ `2026-01` đến `2026-12` khi chọn năm 2026. |
| `signedRevenue.quarterly` | Bốn phần tử, từ `2026-Q1` đến `2026-Q4`. |
| `signedRevenue.yearly` | Mỗi năm có hợp đồng đã ký với ngày bắt đầu xác định, xếp tăng dần. |
| `staffPerformance` | Mỗi dòng gồm `ownerId`, `ownerName` và các trường của `summary`. Nhóm chưa phân công có `ownerId = null`. Sắp xếp theo tổng giá trị đã ký giảm dần. |
| `expiringSponsorships` | Danh sách hợp đồng đã ký còn từ 0 đến 30 ngày, xếp theo hạn gần nhất. Mỗi dòng gồm `id`, `name`, `ownerId`, `contractEndDate` dạng `YYYY-MM-DD` và `daysRemaining`. |

Mỗi điểm của ba biểu đồ có dạng `{"period":"2026-Q1","count":2,"amountUsd":1500.25}`. Tháng và quý trống trả về số 0. Mỗi hợp đồng được tính toàn bộ giá trị một lần theo `contractStartDate`. Đây là giá trị hợp đồng đã ký, chưa xác nhận thu tiền và chưa phân bổ theo từng tháng thực hiện.

### Các trường của summary

| Trường | Ý nghĩa |
| --- | --- |
| `totalCount` | Tổng số cơ hội. |
| `openCount` | Cơ hội ở giai đoạn `NEW`, `SCREENING` hoặc `MEETING`. |
| `signedCount`, `rejectedCount` | Số cơ hội ký kết (`PROPOSAL`) và bị từ chối (`CUSTOMER`) theo quy ước của dự án. |
| `signedRevenueUsd` | Tổng giá trị đã ký bằng USD. PostgreSQL cộng số tiền theo đơn vị một phần triệu USD trước khi chia cho 1.000.000. |
| `conversionRatePct` | 100 × số ký kết / tổng số cơ hội. |
| `winRatePct` | 100 × số ký kết / (số ký kết + số từ chối). |
| `averageScore` | Điểm đánh giá trung bình của cơ hội đã được chấm, loại `PENDING_REVIEW`. |
| `expiringCount` | Số hợp đồng tài trợ tới hạn trong khoảng từ hôm nay đến hết ngày thứ 30. |
| `missingStartDateCount` | Số hợp đồng đã ký thiếu ngày bắt đầu. Chúng vẫn nằm trong tổng quan nhưng không vào biểu đồ theo thời gian. |
| `missingUsdCount` | Số hợp đồng đã ký thiếu số tiền hoặc có mã tiền tệ khác USD hay để trống. Chúng vẫn được đếm, không cộng vào các tổng USD. |

Tỷ lệ và điểm làm tròn đến hai chữ số thập phân, trả về `null` khi chưa có mẫu. Hiển thị dấu “—” khi gặp `null`. Tỷ lệ đã ở đơn vị phần trăm nên chỉ cần thêm dấu %.

## Đối chiếu với thông báo

`GET /portal-api/alerts` trả `EXPIRING_SPONSORSHIPS` cho bộ phận đối tác và Admin. Quản lý xem báo cáo toàn bộ pipeline nhưng chỉ nhận thông báo cần xử lý cho cơ hội chưa gắn đội hoặc gắn đội mình phụ trách. Vì vậy số thông báo của quản lý có thể thấp hơn `summary.expiringCount`.

`EXPIRING_CONTRACTS` dành cho Admin và Team Operations Staff, còn `CONTRACT_EXPIRING` dành cho chính tuyển thủ. Các thông báo này chỉ đếm hợp đồng tuyển thủ `ACTIVE` có ngày kết thúc trong khoảng từ hôm nay đến hết ngày thứ 30.
