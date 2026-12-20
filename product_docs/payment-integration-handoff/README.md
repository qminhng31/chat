# Hostami — bộ bàn giao tích hợp payment external (5.0.0)

Bắt đầu tại [docs/external-api-payments.md](docs/external-api-payments.md).

- API lịch/booking: [docs/external-api-cskh.md](docs/external-api-cskh.md).
- OpenAPI 3.1: [src/modules/integrations/openapi.json](src/modules/integrations/openapi.json).
- Request mẫu: [docs/external-api.http](docs/external-api.http).
- Receiver Node.js/PostgreSQL: [docs/examples/payment-callback-receiver.mjs](docs/examples/payment-callback-receiver.mjs).

Hold trả QR mock dạng ảnh PNG để gửi cho khách. Chủ nhà bấm thanh toán thành công trên Hostami để phát callback. Đối tác triển khai POST endpoint nhận callback, gửi URL cho Hostami, nhận API key Hostami và signing secret qua kênh riêng. Callback thành công là đã nhận tiền; worker của đối tác vẫn cần đọc hold và gọi xác nhận booking theo tài liệu.

## Chạy receiver mẫu

Yêu cầu Node.js 20+ và PostgreSQL phía đối tác. Trong database phía đối tác, tạo bảng:

```sql
CREATE TABLE hostami_payment_inbox (
  id uuid PRIMARY KEY,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
```

Cài dependency bằng `npm install`. Cấu hình các biến môi trường `DATABASE_URL`, `HOSTAMI_CALLBACK_SECRET`, `PORT` (mặc định 19100), rồi chạy `npm run receiver`.

Endpoint mẫu: `POST /webhooks/hostami/payments`. Receiver xác minh nguyên bytes body và lưu inbox trước khi ACK. Đội triển khai bổ sung worker xử lý inbox, đối chiếu thông tin thanh toán với đơn của mình và gọi Hostami xác nhận booking. Khi chạy local, URL localhost chỉ dùng được trên chính máy đó; bàn giao URL mà backend Hostami truy cập được.
