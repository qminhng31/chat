# Lộ trình phát triển hệ thống chatbot

**Mục tiêu:** hệ thống chatbot CSKH cho khách sạn, gồm backend chung và hai frontend: quản trị và chatbox.

**Đã có:** nền tảng tài khoản, nhắn tin/SSE, inbox và tiếp quản, ghi chú/lịch sử trạng thái, thiết lập chatbot, giờ trực Việt Nam, bốn nhóm tài liệu và phiên chạy thử độc lập. Chatbox vận hành và phiên thử cùng gọi API OpenAI thật bằng cấu hình backend, có lịch sử hội thoại, timeout, retry và chuyển CSKH khi lỗi. Đặc tả và cách chạy ở `system_doc.md`.

| Mốc | Trạng thái và nội dung |
|---|---|
| 1. Nền tảng | Đã có backend, quản trị, chatbox, DB, migration và tài khoản Admin/CSKH. |
| 2. Nhắn tin | Đã có lưu tin, SSE, lịch sử, inbox, chống trùng và gửi lại. |
| 3. Tiếp quản CSKH | Đã có hàng đợi chung, một người phụ trách, ghi chú nội bộ, kết thúc và trả bot. |
| 4. AI và kiến thức | Đã nối API thật và ngữ cảnh hội thoại. Tiếp theo: cấu hình hướng dẫn/nghiệp vụ, xử lý tài liệu và RAG. |
| 5. Cấu hình và chạy thử | Đã có thiết lập, tài liệu, snapshot riêng, link chatbox và áp dụng lên bản vận hành. |
| 6. Nghiệp vụ khách sạn | Tiếp theo: nối nguồn phòng trống, báo giá, xác nhận đặt phòng và chống booking trùng. |

Cấu hình nghiệp vụ/model được thiết lập sau khi hoàn tất kết nối API. Mỗi tính năng đi theo thứ tự dữ liệu/API → giao diện → kiểm tra toàn bộ luồng.

Các phần mở rộng: triển khai nhiều khách hàng, MFA, gửi email/SMS, nhiều kênh nhắn tin, phân công tự động và thống kê vận hành.
