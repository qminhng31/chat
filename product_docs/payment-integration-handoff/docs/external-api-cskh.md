## 1. Thông tin cần nhận

Tài liệu áp dụng cho 19 thao tác external của hợp đồng 5.0.0. Đội triển khai payment/callback đọc thêm [external-api-payments.md](external-api-payments.md), gồm receiver mẫu và hợp đồng chữ ký. Chủ nhà cung cấp domain API, `listingId` nội bộ Hostami và API key. URL nhà:

```text
https://<domain>/api/external/v1/listings/{listingId}
```

Mọi request gửi:

```http
Authorization: Bearer <apiKey>
Content-Type: application/json
```

Giữ API key tại máy chủ của hệ thống CSKH. Các quyền cần dùng: `availability:read`, `rates:read`, `reservations:read`, `reservations:write`, `guests:read`. Nếu chủ nhà cấp ít quyền hơn, chỉ dùng các chức năng tương ứng.

Thông tin nhà, ảnh, tiện ích, dịch vụ, giá trẻ em và nội dung tư vấn lấy từ tài liệu riêng. Hostami trả giá lịch và quản lý booking. Giá Hostami không tự cộng phụ phí từ tài liệu đó; không gửi các trường phụ phí/giá trẻ em vào API.

## 2. Các quy tắc cần nhớ

Ngày dạng `YYYY-MM-DD`, theo giờ Việt Nam. Nhận ngày 10, trả ngày 12 nghĩa là dùng đêm 10 và 11; không chiếm đêm 12. Tiền là số nguyên VND.

`totalPrice` của báo giá mới bằng tổng giá các đêm trên lịch. `guestCount` là tổng số khách, dùng kiểm tra sức chứa và ghi nhận booking, không làm tăng giá. Cọc tính từ tỷ lệ booking của nhà; API trả `depositAmount` để dùng trực tiếp.

Đọc lịch hoặc lấy báo giá chưa giữ chỗ. Chỉ được báo khách đã giữ lịch khi `POST /holds` thành công; chỉ báo đã đặt khi booking trả trạng thái `CONFIRMED`. Hold `CONFIRMED` nghĩa là đã chuyển thành booking, cần đọc booking để biết đã thanh toán hay còn `UNPAID`. HTTP 202 là đã gửi yêu cầu, cần đợi nhân viên xử lý.

Các request ghi cần `Idempotency-Key` riêng, ví dụ UUID. Khi lỗi mạng hoặc timeout, gửi lại **cùng khóa, URL, body và If-Match**. Hostami lưu kết quả 24 giờ, giúp không đặt/ghi nhận hai lần. `externalId` là mã nghiệp vụ phía CSKH, không dùng lại cho một yêu cầu khác. `Idempotency-Replayed:true` là kết quả lần trước; đọc lại tài nguyên nếu cần trạng thái mới.

Trước khi sửa/hủy, xác nhận booking hoặc gửi yêu cầu xử lý, lấy `version` của hold/booking rồi gửi:

```http
If-Match: "1"
```

Nếu 412, đọc lại và đánh giá lại thao tác; gửi yêu cầu mới với khóa idempotency mới và version mới. Khi tạo `/booking-requests`, version là của **hold/booking đích**.

## 3. Danh sách API

Đường dẫn tương đối với URL nhà. `?` là trường tùy chọn. Body từ chối các trường không nằm trong hợp đồng.

| API | Input | Kết quả sử dụng |
| --- | --- | --- |
| `GET /availability?from=...&to=...` | Ngày bắt đầu/kết thúc, gồm cả hai đầu | `days[].date,status,available,holdUntil` |
| `GET /rates?from=...&to=...` | Khoảng ngày như trên | `days[].date,amount,source`; amount null là chưa có giá |
| `POST /quotes` | `checkIn,checkOut,guestCount?` | Tổng giá lịch, cọc, giá từng đêm, có trống không |
| `POST /availability/search` | `from,to,nights,guestCount?,limit?,weekdays?` | Tối đa 5 khoảng ngày trống có giá trong nhà này |
| `POST /holds` | `externalId,checkIn,checkOut,guestCount,guest{name,phone},expectedTotal,durationMinutes?,note?` | Hold có ID, version, hạn giữ và báo giá đã chốt |
| `GET /holds/{holdId}` | ID hold | Trạng thái, version, tiền nhận/hoàn và reservationId nếu đã đặt |
| `PATCH /holds/{holdId}` | Các trường cần sửa: `checkIn?,checkOut?,guestCount?,guest?,note?,expectedTotal?,durationMinutes?` | Hold mới; chỉ sửa khi trạng thái HOLD |
| `POST /holds/{holdId}/cancel` | `{}` | Bỏ giữ, trả lịch trống; chỉ khi HOLD |
| `POST /reservations` | `holdId`, If-Match của hold | Booking đã xác nhận nếu đủ cọc được đối soát hoặc cọc bằng 0 |
| `POST /reservations/lookup` | `identity{name,phone}`, `reservationId?` hoặc `externalId?`, `checkIn?` | Đúng một booking theo danh tính; không trả danh sách |
| `GET /reservations/{reservationId}` | ID booking do tích hợp tạo | Tình trạng, kỳ ở, giá lịch đã ghi nhận, số dư, version |
| `PATCH /reservations/{reservationId}` | `note?,guestCount?,arrivalTime?,identity?,expectedTotal?`; hoặc xin đổi ngày với `externalId,identity,checkIn?/checkOut?,expectedTotal,reason?` | 200 sửa metadata; 202 tạo yêu cầu đổi ngày |
| `POST /reservations/{reservationId}/cancel` | `externalId,identity,reason?` | Yêu cầu hủy chờ duyệt |
| `POST /booking-requests` | Body theo mục 7 | Yêu cầu đối soát/đổi/hủy/hoàn chờ duyệt |
| `GET /booking-requests/{requestId}` | ID số của hàng đợi chung | Trạng thái xử lý, kết quả, reservationId |
| `POST /holds/{holdId}/payments` | `purpose?:DEPOSIT`, If-Match hold | `{payment,amountDue}`; khởi tạo/lấy lại checkout cọc |
| `POST /reservations/{reservationId}/payments` | `purpose:DEPOSIT/BALANCE`, If-Match booking | `{payment,amountDue}`; thu khoản còn thiếu |
| `GET /payments/{paymentId}` | UUID payment Hostami | Trạng thái payment và gửi callback |

Phạm vi lịch và đặt từ hôm nay đến hôm nay + 365 ngày, đồng thời thỏa giới hạn số đêm/sức chứa của nhà. Search: `nights` 1–30, `limit` 1–5 mặc định 5, `to ≤ from+41 ngày`, cả kỳ ở phải nằm trong khoảng nên `checkOut ≤ to`. `weekdays` lọc thứ ngày nhận (thứ Hai=1, Chủ nhật=7). Kiểm tra `unresolved` nếu có kỳ thiếu giá; không kết luận hết phòng chỉ từ một danh sách gợi ý rỗng.

## 4. Kiểm tra lịch và báo giá

```http
POST /quotes
```

```json
{
  "checkIn": "2027-01-10",
  "checkOut": "2027-01-12",
  "guestCount": 8
}
```

Ví dụ kết quả khi mỗi đêm 1.000.000đ và tỷ lệ cọc 50%:

```json
{
  "data": {
    "listingId": "123",
    "checkIn": "2027-01-10",
    "checkOut": "2027-01-12",
    "nights": 2,
    "guestCount": 8,
    "available": true,
    "unavailableDates": [],
    "totalPrice": 2000000,
    "currency": "VND",
    "priceScope": "CALENDAR_ONLY",
    "depositPercent": 50,
    "depositAmount": 1000000,
    "balanceAfterDeposit": 1000000,
    "nightlyRates": [
      { "date": "2027-01-10", "amount": 1000000 },
      { "date": "2027-01-11", "amount": 1000000 }
    ],
    "quotedAt": "2026-11-22T03:00:00.000Z"
  },
  "meta": { "requestId": "quote-demo-01" }
}
```

`available:false` đi cùng `unavailableDates`. Tình trạng từng đêm:

| Status | Ý nghĩa |
| --- | --- |
| `AVAILABLE` | Trống tại thời điểm kiểm tra |
| `HOLD` | Đang giữ hoặc chờ đối soát; holdUntil null có thể là giữ chờ nhân viên xử lý |
| `EXCLUSIVE` | Agent cọc độc quyền; không bán qua API. Đêm chưa có booking mở lại 48 giờ trước giờ nhận phòng của chính đêm đó |
| `UNPAID` | Booking chưa thanh toán, vẫn chiếm lịch và không thể đặt trùng |
| `BOOKED` | Đã có booking xác nhận |
| `BLOCKED` | Chủ nhà khóa hoặc lịch đang được bảo vệ cho booking |
| `UNAVAILABLE` | Chưa có tồn lịch để bán |

Nguồn giá `OVERRIDE/SEASON/DEFAULT/NONE`. Thiếu giá trả `RATES_NOT_CONFIGURED` khi báo giá/giữ; nhờ nhân viên bổ sung giá rồi gọi lại. Không tự dùng giá 0 hoặc tự điền giá từ nội dung chat.

## 5. Giữ và xác nhận booking

Sau khi khách đồng ý giá, tạo giữ:

```http
POST /holds
Idempotency-Key: crm-hold-001
```

```json
{
  "externalId": "CRM-HOLD-001",
  "checkIn": "2027-01-10",
  "checkOut": "2027-01-12",
  "guestCount": 8,
  "guest": { "name": "Nguyễn Văn A", "phone": "0901234567" },
  "expectedTotal": 2000000,
  "durationMinutes": 30
}
```

Lưu `data.id`, `data.version`, `data.expiresAt` và `data.quote`. Nếu giá đã đổi, 409 `PRICE_CHANGED` trả giá mới; hỏi khách xác nhận lại trước một lần giữ mới. Nếu trùng lịch, đọc lại và gợi ý ngày khác.

Hold mặc định 30 phút, tùy chọn 15; ngày nhận hôm nay/ngày mai luôn 15 phút. Hết hạn tự trả lịch trống. PATCH có thể đổi ngày với `expectedTotal` mới, cập nhật khách/ghi chú hoặc rút ngắn bằng `durationMinutes:15`; gia hạn phải xin nhân viên.

Response tạo hold có payment `MOCK` và `payment.qr:{code,imageUrl}`. `imageUrl` là ảnh PNG dạng data URL để gửi cho khách. Quét QR không ghi nhận tiền. Bấm **Giả lập thanh toán thành công** trên thẻ yêu cầu hoặc gọi `POST /payments/{paymentId}/mock-pay` có xác thực và `Idempotency-Key`. Hostami ghi nhận tiền và gửi callback `payment.succeeded` đến URL đã cấu hình của đối tác; đối tác đọc lại hold lấy version mới rồi gọi `POST /reservations` để xác nhận booking. Thanh toán không tự gia hạn hold. Chi tiết ở [external-api-payments.md](external-api-payments.md).

Nếu dùng đối soát thủ công, không gửi thêm cho cùng khoản tiền đã giả lập thành công:

```http
POST /booking-requests
Idempotency-Key: crm-payment-001
If-Match: "1"
```

```json
{
  "externalId": "CRM-PAYMENT-001",
  "kind": "PAYMENT_VERIFICATION",
  "holdId": "456",
  "summary": "Khách gửi chứng từ chuyển cọc",
  "requested": {
    "amountReported": 1000000,
    "transferReference": "BANK-REFERENCE-FROM-CUSTOMER",
    "evidenceReference": "crm:attachment-001"
  }
}
```

Response 202 trả BookingRequest có `id` là chuỗi số giống ID trong hàng đợi chung. Chỉ chấp nhận ID số; request UUID cũ được xóa khi chạy migration 015. Lưu ID rồi `GET /booking-requests/{requestId}` mỗi 5–10 giây. Hold đang hiệu lực chuyển sang `PAYMENT_REVIEW`, được giữ để nhân viên kiểm tra, chưa xác nhận đặt. Nhân viên chỉ ghi số tiền đã thực nhận sau đối soát; nhận đủ cọc sẽ tạo booking. Đọc lại hold lấy `reservationId`, sau đó đọc booking để xác nhận với khách. Một yêu cầu đối soát RESOLVED có thể mới nhận một phần tiền, hold vẫn PAYMENT_REVIEW.

Cọc bằng 0: có thể `POST /reservations` với `{"holdId":"456"}`, Idempotency-Key và If-Match hiện tại của hold để xác nhận trực tiếp. Với cọc dương, endpoint này yêu cầu đủ tiền đã đối soát; không nhận cờ tự xác minh thanh toán từ CSKH.

Bỏ giữ khi còn HOLD: `POST /holds/456/cancel` với `{}`, Idempotency-Key và If-Match hiện tại. Khi PAYMENT_REVIEW, gửi yêu cầu `CANCELLATION` để nhân viên xử lý. Tiền đến sau khi hold hết hạn/hủy vẫn gửi đối soát được, nhưng không tự lấy lại lịch hoặc tạo booking.

## 6. Tra cứu và cập nhật booking

Nếu khách không nhớ ID booking:

```http
POST /reservations/lookup
```

```json
{
  "identity": { "name": "Nguyễn Văn A", "phone": "0901234567" },
  "checkIn": "2027-01-10"
}
```

Cần cả tên và điện thoại người đặt; Hostami chuẩn hóa tên và số điện thoại Việt Nam. Có thể bổ sung `reservationId` hoặc `externalId` (mã booking thuộc tích hợp). Không tìm thấy trả 404; nhiều kết quả trả 409 `RESERVATION_AMBIGUOUS`, cần hỏi thêm ngày nhận/ID. Có thể tra booking từ kênh khác trong cùng nhà; GET trực tiếp chỉ đọc booking của tích hợp.

Sửa số khách/ghi chú/giờ dự kiến đến:

```http
PATCH /reservations/789
Idempotency-Key: crm-details-001
If-Match: "1"
```

```json
{
  "guestCount": 10,
  "arrivalTime": "20:00",
  "note": "Khách dự kiến tới lúc 20 giờ"
}
```

Trả 200 với version mới và giữ nguyên giá booking. Booking từ kênh khác phải thêm `identity` khớp. `arrivalTime` là giờ dự kiến, không phải phê duyệt nhận sớm/trả muộn. Đổi người đặt dùng TRANSFER; không tự sửa tên/điện thoại bằng PATCH.

## 7. Đổi, hủy, hoàn tiền và ngoại lệ lịch

Dùng `POST /booking-requests`, Idempotency-Key, If-Match của hold/booking; body chung:

```json
{
  "externalId": "CRM-REFUND-001",
  "kind": "REFUND",
  "reservationId": "789",
  "identity": { "name": "Nguyễn Văn A", "phone": "0901234567" },
  "summary": "Khách đề nghị hoàn 500.000đ",
  "requested": { "amount": 500000 }
}
```

Chọn đúng một `holdId` hoặc `reservationId`. Với booking luôn có `identity` người đặt hiện tại. Các loại hỗ trợ:

| kind | Tài nguyên | requested |
| --- | --- | --- |
| `PAYMENT_VERIFICATION` | Hold/booking | `amountReported?,transferReference?,evidenceReference?` |
| `DATE_CHANGE` | Booking | `checkIn,checkOut,expectedTotal` |
| `CANCELLATION` | Hold/booking | Bỏ trường requested |
| `REFUND` | Hold/booking | `amount` dương |
| `TRANSFER` | Booking | `guest{name,phone}` mới |
| `HOLD_EXTENSION` | Hold đang HOLD | `holdMinutes` 1–1.440 |
| `EARLY_CHECKIN` | Booking | `time`, ví dụ `"10:00"` |
| `LATE_CHECKOUT` | Booking | `time`, ví dụ `"15:00"` |

Chỉ gửi trường `requested` đúng loại yêu cầu trong bảng.

Đổi ngày cũng có thể dùng PATCH booking với `externalId,identity,checkIn,checkOut,expectedTotal,reason?`; hủy dùng POST `/reservations/{id}/cancel` với `externalId,identity,reason?`. Không gộp đổi/hủy với sửa số khách/ghi chú. Các cách này đều tạo yêu cầu chờ duyệt.

Theo dõi `OPEN` (chờ), `IN_PROGRESS` (nhân viên đang xử lý), `RESOLVED` (đã xử lý), `REJECTED` (từ chối). Khi trạng thái cuối, đọc `resolution/result` rồi đọc lại hold/booking. Chưa duyệt đổi/hủy thì kỳ đặt cũ vẫn giữ nguyên. Khi đổi được duyệt, Hostami kiểm tra lịch và chốt giá các đêm mới, giữ nguyên tiền nhận/hoàn đã xác minh; nếu chênh giá cần thu thêm hoặc hoàn riêng.

Hủy booking chỉ giải phóng lịch. Hoàn tiền chỉ ghi nhận tiền nhân viên đã chuyển/đối soát, không tự hủy và không chuyển tiền qua ngân hàng. Có thể hoàn một phần; chỉ coi đã hoàn khi yêu cầu RESOLVED và `result.refundedAmount` ghi số tiền đã xác nhận, kiểm tra lại số dư booking. Không hứa hoàn ngay dựa trên việc API tiếp nhận yêu cầu.

Nhận sớm/trả muộn phải chờ duyệt. Vì tồn lịch tính theo đêm, nhân viên duyệt sẽ bảo vệ cả đêm liền trước/sau nếu trống; không tự tính phụ phí dịch vụ. Kỳ đã bắt đầu/kết thúc có các giới hạn xử lý; khi API báo cần xử lý trực tiếp, chuyển nhân viên.

## 8. Các trường kết quả cần dùng

Mọi thành công nằm trong `data`; mã lần gọi nằm ở `meta.requestId` và header X-Request-Id.

- **Hold:** `id,status,version,expiresAt,reservationId,quote,paidAmount,refundedAmount,netPaidAmount,depositRemaining`, thông tin khách/ghi chú nếu có quyền. Trạng thái HOLD, PAYMENT_REVIEW, CONFIRMED, CANCELLED hoặc EXPIRED.
- **Booking:** `id,status,version,checkIn,checkOut,totalPrice,priceScope,depositAmount,paidAmount,refundedAmount,netPaidAmount,balanceDue,overpaidAmount,guestCount,arrivalTime,approvedCheckInTime,approvedCheckOutTime,stage`, cùng khách/ghi chú nếu có quyền. Status UNPAID (chưa thanh toán), CONFIRMED (đã đặt sau xác nhận thanh toán) hoặc CANCELLED.
- **Yêu cầu:** `id,kind,status,version,holdId,reservationId,resolution,result,payload`. Result nhận tiền là `receivedAmount,bankReference`; hoàn tiền là `refundedAmount,bankReference`; gia hạn là `expiresAt`.

Chỉ ghi tiền thuộc booking lưu trú; tiền dịch vụ ngoài phạm vi theo dõi riêng. `paidAmount` là tổng thực nhận đã xác minh, `refundedAmount` là tổng đã hoàn; `netPaidAmount` là thực nhận trừ hoàn. `balanceDue` là tiền còn thiếu, `overpaidAmount` là tiền thừa so với totalPrice. Số tiền chưa biết ở booking cũ trả `null`, không dùng như 0. `priceScope:LEGACY_RECORDED` giữ số tiền lịch sử của booking/hold cũ; không diễn giải thành báo giá lịch mới. `CALENDAR_ONLY` là giá lịch theo hợp đồng này.

`stage` suy ra từ ngày (PRE_STAY/IN_HOUSE/POST_STAY/CANCELLED), không chứng minh khách đã nhận phòng thực tế. Thiếu `guests:read` thì không có guest/note; yêu cầu cũng ẩn danh tính, tóm tắt/chứng cứ riêng tư và resolution.

## 9. Giới hạn gọi và lỗi

Mặc định 120 lượt/phút/API key, có thể được chủ nhà cấu hình khác. Toàn bộ endpoint, polling và retry dùng chung hạn mức; cửa sổ theo phút máy chủ. Header `RateLimit-Limit` là hạn mức, `RateLimit-Remaining` là số lượt còn, `RateLimit-Reset` là Unix giây reset. Quá hạn trả 429, chờ số giây trong `Retry-After`. Poll mỗi 5–10 giây, giãn khi chờ lâu và dừng khi đã xử lý; gộp đọc lịch/giá theo khoảng ngày.

| Lỗi | Cách xử lý |
| --- | --- |
| 400 | Sửa input/JSON, kiểm tra Idempotency-Key; không gửi trường ngoài hợp đồng |
| 401/403 | Kiểm tra khóa/quyền với chủ nhà |
| 404 | Kiểm tra nhà, ID và danh tính; không suy đoán booking khác |
| 409 PRICE_CHANGED | Khách xác nhận lại giá hiện tại trước thao tác mới |
| 409 AVAILABILITY_CHANGED | Đọc lại lịch, đề xuất ngày khác |
| 409 RATES_NOT_CONFIGURED / DEPOSIT_NOT_CONFIGURED | Nhân viên bổ sung trong Hostami, sau đó đọc lại |
| 409 PAYMENT_VERIFICATION_REQUIRED | Giả lập thanh toán hoặc gửi đối soát và đợi kết quả; không ghi nhận trùng |
| 409 LISTING_DISABLED / PRICE_OUT_OF_RANGE | Nhờ nhân viên kiểm tra trạng thái nhà hoặc giá trên lịch |
| 409 HOLD_STATE_CHANGED / RESERVATION_CANCELLED | Đọc lại tài nguyên để chọn thao tác phù hợp |
| 409 EXTERNAL_ID_CONFLICT / IDEMPOTENCY_CONFLICT | Mã đã dùng cho nội dung khác; dùng mã mới cho việc mới |
| 409 RESERVATION_AMBIGUOUS | Hỏi thêm ngày nhận hoặc ID booking |
| 412 / 428 | Đọc version mới / bổ sung If-Match đúng dạng `"1"` |
| 413 | Body vượt 64 KiB, giảm nội dung |
| 429 | Chờ Retry-After rồi gọi lại |
| 500 hoặc lỗi mạng | Retry có backoff và cùng Idempotency-Key; không tạo mã booking mới để thử lại |

Khi cần hỗ trợ kỹ thuật, gửi `requestId`, endpoint, mã lỗi và thời điểm gọi. Không gửi API key.
