# Frontend — Web UI Phong cách Twenty CRM

Giao diện người dùng của **EsportsCRM Workspace**, sử dụng **HTML5, CSS3 và Vanilla ES Modules** (không cần bundler, chạy trực tiếp dưới chính sách `Content-Security-Policy: script-src 'self'`).

---

## 1. Cấu trúc Thư mục (`frontend/`)

| File | Vai trò |
| :--- | :--- |
| [index.html](index.html) | Khung màn hình Đăng nhập/Đăng ký, App Shell 2 cột (Sidebar trái + Nội dung chính) và hộp thoại `<dialog id="app-modal">`. |
| [css/theme.css](css/theme.css) | Design tokens theo phong cách sáng tối giản của Twenty CRM (`#ffffff`, `#fbfbfb`, `#ebebeb`, `#1961ed`), badge pastel, form & input states (`:user-invalid`). |
| [css/auth.css](css/auth.css) | Bố cục thẻ đăng nhập/đăng ký, tabs và radio chọn vai trò. |
| [css/dashboard.css](css/dashboard.css) | Sidebar `216px`, topbar `48px`, KPI cards, bảng dữ liệu compact và modal `<dialog>`. |
| [css/crm-bar.css](css/crm-bar.css) | Giao diện thanh pill nổi `#esports-user-bar` khi Root Admin mở Twenty CRM. |
| [js/api.js](js/api.js) | Wrapper `fetch` (`getJson`, `postJson`, `patchJson`, `putJson`, `delJson`), status banner và định dạng enum/tiền USD/ngày. |
| [js/validation.js](js/validation.js) | Điều hướng tab bàn phím (`ArrowLeft`/`ArrowRight`), nút ẩn/hiện mật khẩu và validation inline. |
| [js/modal.js](js/modal.js) | Bộ dựng form modal động trên `<dialog>` (`text`, `select`, `checkboxes`, `textarea`, `date`, `number`). |
| [js/uiTable.js](js/uiTable.js) | Tạo bảng, thẻ `tag`, nút và `panel-card` hoàn toàn bằng `document.createElement` + `textContent` (chống XSS, không dùng `innerHTML`). |
| [js/auth.js](js/auth.js) | Xử lý submit form Đăng nhập, Đăng ký (ẩn/hiện trường Tuyển thủ) và Đăng xuất. |
| [js/main.js](js/main.js) | Khởi tạo ứng dụng, khôi phục phiên `/portal-api/auth/me`, dựng menu sidebar theo Role và hiển thị nút `Mở giao diện Twenty CRM ↗` riêng cho `Admin`. |
| [js/crm-bar.js](js/crm-bar.js) | Script chèn vào Twenty CRM: theo dõi điều hướng SPA (`pushState`/`replaceState`/`popstate`), điều hướng về `/portal` nếu không phải `Admin` và cung cấp nút `← Workspace` / `Đăng xuất`. |
| [js/views/adminView.js](js/views/adminView.js) | Giao diện `Admin`: Tổng quan KPI, duyệt Role, đổi Role, gán phạm vi đội (`Gán đội`), khóa/mở tài khoản, Audit Log. |
| [js/views/teamopsView.js](js/views/teamopsView.js) | Giao diện Đội tuyển, Tuyển thủ/Hợp đồng và Duyệt đơn gia nhập đội (tự động ẩn nút sửa/xóa khi ở chế độ chỉ đọc của `Partnership Manager`). |
| [js/views/partnershipView.js](js/views/partnershipView.js) | Giao diện Pipeline 5 giai đoạn, Cơ hội hợp tác, Nhà tài trợ & Người đại diện (kèm modal `Phân công` và `Đánh giá` cho Manager). |
| [js/views/playerView.js](js/views/playerView.js) | Giao diện Tuyển thủ: xem đội & hợp đồng, sửa hồ sơ cá nhân, gửi/hủy đơn ứng tuyển. |
