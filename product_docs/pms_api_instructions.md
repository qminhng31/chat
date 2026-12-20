# PMS và QR thanh toán mock

Hợp đồng hiện tại: **5.0.0**. Tài liệu chuẩn ở [external-api-cskh.md](payment-integration-handoff/docs/external-api-cskh.md), [payment](payment-integration-handoff/docs/external-api-payments.md) và [OpenAPI](payment-integration-handoff/src/modules/integrations/openapi.json). Bản handoff đồng bộ với Hostami; không duy trì thêm một hợp đồng rút gọn khác.

## Luồng chatbot

1. Thu kỳ ở, tổng số khách, người đặt và báo giá. Backend tạo phương án để khách đồng ý một lần.
2. Khách đồng ý thì `POST /holds`; Hostami giữ lịch và trả `payment:{provider:"MOCK",status:"PENDING",qr:{code,imageUrl},...}`. `imageUrl` là PNG data URL, không có link thanh toán.
3. Chat lưu QR và gửi ảnh đính kèm cùng số tiền/hạn giữ. QR thử nghiệm không chuyển tiền.
4. Chủ nhà/quản lý bấm **Giả lập thanh toán thành công** trên Hostami. Hostami ghi nhận tiền đúng một lần và gửi callback `payment.succeeded`.
5. Chat xác minh chữ ký, commit inbox trước ACK, đọc lại payment/hold và tự xác nhận booking đủ cọc còn hiệu lực theo phương án đã đồng ý. Chat không tự giả lập khách đã trả tiền.
6. Đọc booking hiện tại rồi thông báo đã nhận tiền, ngày nhận/trả, số khách, tổng tiền và số dư. Tiền muộn hoặc điều kiện lệch chuyển nhân viên.

Cọc 0 trả `payment:null`; tạo booking `UNPAID` vẫn chiếm lịch, không thông báo đã nhận tiền. Booking có cọc chỉ được thông báo hoàn tất khi `CONFIRMED`. Callback lặp, mất callback hoặc timeout không tạo booking/tin nhắn lần hai. Poll payment khoảng 10 giây để khôi phục.

## Cấu hình

Khóa chỉ ở backend: `PMS_LISTING_URL`, `PMS_API_KEY`, `PMS_SCOPES`, `PMS_WRITES_ENABLED`, `PMS_TIMEOUT_MS`, `HOSTAMI_CALLBACK_SECRET`. URL nhà dạng `/api/external/v1/listings/{listingId}`. API dùng Bearer key, request ghi có `Idempotency-Key`; thao tác trên tài nguyên có `If-Match` phiên bản hiện hành. Retry timeout giữ nguyên key/body/version.

Callback chat là `POST /webhooks/hostami/payments`. Bên Hostami cần `PAYMENT_CALLBACK_ENCRYPTION_KEY` và `PAYMENT_CALLBACK_ALLOWED_ORIGINS` chứa origin chat. Đăng ký callback qua API nội bộ bằng JWT chủ nhà/admin và dùng đúng signingSecret Hostami trả về. `npm run pms:callback:setup` thực hiện đăng ký và lưu secret khi được cấp `HOSTAMI_OWNER_TOKEN` và `HOSTAMI_CALLBACK_URL`; restart chat sau đó.

## Phạm vi

Chatbot đọc lịch/giá, báo giá, tạo/sửa/hủy hold, tra cứu booking, sửa trực tiếp số khách/ghi chú/giờ đến và lấy QR cho khoản còn thiếu. Đổi ngày/người đặt, nhận sớm/trả muộn, hủy/hoàn booking và yêu cầu hỗn hợp chuyển nhân viên. API đối soát/yêu cầu duyệt trong Hostami phục vụ nhân viên hoặc tích hợp khác; chatbot không gọi chúng.

Đổi ngày hold chưa nhận tiền đóng payment cũ và trả QR mới; hủy đóng payment chờ. Hủy không tự hoàn tiền. Không đưa ID nội bộ, mã lỗi, tên API hay bytes QR vào lời nhắn khách.
