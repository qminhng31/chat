# External API — QR mock và callback thanh toán

Hợp đồng **5.0.0**. Base API: `/api/external/v1/listings/{listingId}`. Mọi request dùng `Authorization: Bearer <HOSTAMI_API_KEY>`. Request ghi cần `Idempotency-Key`; retry lỗi mạng giữ nguyên URL, key, body và `If-Match`.

## Luồng

1. Đối tác gọi `POST /holds` sau khi khách đồng ý phương án. Hostami giữ lịch, tạo payment `MOCK/PENDING` cho khoản cọc và trả ảnh QR ngay trong `data.payment.qr`.
2. Chat gửi ảnh QR kèm số tiền và hạn giữ cho khách. QR mock không chuyển tiền.
3. Chủ nhà/quản lý bấm **Giả lập thanh toán thành công** trên thẻ yêu cầu Hostami. Tiền, receipt và callback `payment.succeeded` được ghi cùng transaction, chống ghi trùng.
4. Hostami gửi callback có chữ ký tới chat. Chat lưu inbox trước ACK, đọc lại payment/hold và xác nhận booking khi đủ cọc, hold còn hiệu lực và điều kiện đã đồng ý còn khớp.
5. Chat đọc booking hiện tại rồi báo đã nhận tiền cùng kỳ ở, số khách, tổng tiền và số dư. Chỉ booking `CONFIRMED` chứng minh đã nhận đủ cọc. Tiền đến muộn hoặc dữ kiện lệch chuyển nhân viên, không lấy lại lịch.

## Payment và QR

```json
{
  "id": "c411c976-7347-49e2-9634-75569fcadcee",
  "provider": "MOCK",
  "status": "PENDING",
  "purpose": "DEPOSIT",
  "amount": 1000000,
  "currency": "VND",
  "qr": {
    "code": "HOSTAMI:MOCK:c411c976-7347-49e2-9634-75569fcadcee:VND:1000000",
    "imageUrl": "data:image/png;base64,<PNG bytes>"
  },
  "holdId": "456",
  "reservationId": null,
  "statusUrl": "/api/external/v1/listings/123/payments/c411c976-7347-49e2-9634-75569fcadcee",
  "errorCode": null,
  "createdAt": "2027-01-01T03:00:00.000Z"
}
```

QR gắn với payment ID và số tiền VND, tạo tại chỗ, không gọi dịch vụ ảnh bên ngoài. Các lần đọc/replay cùng payment trả cùng QR. `qr:null` khi payment kết thúc; trạng thái `PENDING/SUCCEEDED/FAILED/CANCELLED/EXPIRED`. Không còn field link thanh toán hoặc trạng thái khởi tạo gateway.

`POST /holds` trả 201 khi tạo mới, 200 khi dùng lại. Cọc 0 trả `payment:null`; gọi `POST /reservations` với version hold mới nhất để tạo booking `UNPAID` đang chiếm lịch, không cần giả lập thu tiền và không thông báo đã nhận tiền.

## Các API thanh toán

| API | Body | Quyền / điều kiện |
| --- | --- | --- |
| `GET /payments/{paymentId}` | — | `reservations:read`; trả payment và `notification` |
| `POST /holds/{holdId}/payments` | `{}` hoặc `{purpose:"DEPOSIT"}` | `reservations:write`, hold hoạt động, `If-Match` |
| `POST /reservations/{reservationId}/payments` | `{purpose:"DEPOSIT"}` hoặc `{purpose:"BALANCE"}` | `reservations:write`, booking UNPAID/CONFIRMED của tích hợp, `If-Match` |
| `POST /payments/{paymentId}/mock-pay` | `{}` | `reservations:write`, `Idempotency-Key`; phục vụ giả lập có xác thực |

Tạo/lấy payment trả `200`, `data:{payment,amountDue}`. Hostami tự tính tiền từ giá/số dư đã xác minh, không nhận amount hoặc trạng thái tiền do đối tác khai. Không còn tiền cần thu trả `payment:null,amountDue:0`. Payment cùng mục đích/số tiền được dùng lại khi còn PENDING; payment khác chưa xử lý trả `PAYMENT_IN_PROGRESS`.

Đổi ngày hold chưa nhận tiền sẽ hủy payment cũ và tạo QR mới. Hủy hold đóng payment đang chờ. Hủy không tự hoàn tiền. Mock payment đã đóng trả `409 PAYMENT_STATE_CHANGED`; lần gọi lại payment đã thành công trả `alreadyPaid:true` và không ghi tiền/callback lần hai.

Nút Hostami gọi `POST /api/requests/{listingId}/{requestId}/mock-pay` bằng JWT, body `{paymentId}`. Chatbot không tự gọi `mock-pay` để khẳng định khách đã trả tiền.

## Callback

Cấu hình theo integration client + listing, xem [external-api-operations.md](external-api-operations.md). Payload: `{id,type:"payment.succeeded",createdAt,data}`; data gồm `listingId,externalId,holdId,reservationId,paymentId,provider:"MOCK",purpose,amount,currency:"VND",status:"SUCCEEDED",requiresReview`.

Headers: `X-Hostami-Event-Id` và `X-Hostami-Signature: t=<unix_seconds>,v1=<hex_hmac>`. Chữ ký là `HMAC-SHA256(signingSecret, t + "." + rawBody)`. Kiểm tra raw bytes, timestamp lệch tối đa 300 giây và so sánh constant-time. Secret callback riêng, không dùng API key.

Receiver commit inbox chống trùng theo event ID rồi trả 204. Timeout 5 giây, mọi 2xx ACK. Tối đa 12 lần gửi, chờ 10s, 20s, 40s… tối đa 1 giờ; retry cùng event/body với timestamp mới. Chưa cấu hình callback không tiêu lượt gửi. Callback lỗi không làm payment thất bại; chat polling `GET /payments/{paymentId}` mỗi 10 giây để khôi phục.

Sau callback, đọc hold hiện tại. Nếu đã có booking thì dùng `reservationId`; nếu hold còn hiệu lực và `depositRemaining:0`, gọi `POST /reservations` với `{holdId}`, `Idempotency-Key` và `If-Match` phiên bản vừa đọc. Timeout retry nguyên request; 412 đọc lại và đánh giá lại trước thao tác mới. Đọc booking để xác minh kết quả trước khi báo khách.
