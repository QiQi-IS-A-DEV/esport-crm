# Tài liệu Kỹ thuật — eSports CRM

Danh mục tài liệu thiết kế, đặc tả kỹ thuật và hướng dẫn vận hành của dự án:

| Tài liệu | Nội dung chính |
| :--- | :--- |
| [architecture-and-rbac.md](architecture-and-rbac.md) | Kiến trúc Gateway 1 cổng, cô lập Twenty CRM cho Root Admin, cơ chế Reverse Proxy (`Host`/CORS), bảo mật phiên & CSRF, lược đồ CSDL `public.portal_*` và ma trận RBAC 5 Actor. |
| [api-reference.md](api-reference.md) | Đặc tả toàn bộ endpoint REST `/portal-api/*`: Auth, Admin, Team Operations (Teams/Players/Applications), Partnership (Companies/People/Opportunities/Assign/Evaluate) và Player. |
| [deployment-guide.md](deployment-guide.md) | Quy trình cấu hình `.env`, chạy Local với Docker Compose, triển khai lên AWS EC2 (`Security Group`, giới hạn Pool Supabase 15 kết nối), chế độ Offline Postgres và xử lý sự cố thường gặp. |
| [aws-ec2-guide.md](aws-ec2-guide.md) | Hướng dẫn thao tác trực tiếp trên AWS EC2 (SSH, `git pull`, sửa `.env`/code nóng, xem logs, dọn ổ đĩa và chuyển đổi Local ↔ EC2). |
| [docker-operations-runbook.md](docker-operations-runbook.md) | Ghi chú chi tiết toàn bộ thao tác Docker: giải thích cấu hình 4 container, `start_period`, cô lập cổng `:3000`, lệnh debug/logs/exec trong PowerShell 5.1 và checklist xử lý lỗi. |
| [frontend-handoff.md](frontend-handoff.md) | Tài liệu bàn giao cho thành viên FE: hướng dẫn pull/chạy local, quy tắc bảo mật DOM/CSP, danh sách API mới đã sẵn sàng để nối UI và quy trình Git. |
| [business-logic-and-database-constraints.md](business-logic-and-database-constraints.md) | Thiết kế PostgreSQL Functions, `BEFORE INSERT OR UPDATE` Triggers và Partial Unique Indexes trên schema workspace Twenty CRM phục vụ toàn vẹn dữ liệu và tài liệu báo cáo. |
