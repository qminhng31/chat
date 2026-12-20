# External API — lịch, giá lịch và booking

Hợp đồng **5.0.0**, gồm 19 thao tác đang được backend đăng ký tại `/api/external/v1`. Mọi thao tác thuộc một nhà. Thanh toán mock và callback được mô tả đầy đủ trong [external-api-payments.md](external-api-payments.md).

```text
/api/external/v1/listings/{listingId}
```

`listingId` là ID nhà nội bộ Hostami do chủ nhà cung cấp. Chỉ gửi ID này trong URL. API key được cấp quyền riêng cho nhà. Hostami là nguồn dữ liệu chuẩn về tồn lịch, giá các đêm và booking.

Tài liệu dành cho đối tác: [Hướng dẫn sử dụng](external-api-cskh.md). Đặc tả máy đọc: [OpenAPI 3.1](../src/modules/integrations/openapi.json). Ví dụ chạy: [external-api.http](external-api.http). Cấp khóa và duyệt yêu cầu: [Vận hành nội bộ](external-api-operations.md).

## Phạm vi

API chỉ phục vụ xem lịch và tình trạng, đọc giá lịch, báo giá, tìm ngày trống trong một nhà, giữ chỗ, xác nhận booking và xử lý đổi ngày, chuyển người đặt, hủy, đối soát thanh toán, hoàn tiền, nhận sớm/trả muộn.

Thông tin nhà, ảnh/video, tiện ích, dịch vụ, phụ phí, giá trẻ em và nội dung tư vấn thuộc tài liệu riêng. Không có API external quản lý các nội dung này, cấu hình CSKH, yêu cầu hỗ trợ chung, danh sách booking, tìm nhà toàn hệ thống, chỉnh giá hay khóa lịch tùy ý.

## Quy ước

- Header `Authorization: Bearer <apiKey>`; body JSON, tối đa 64 KiB.
- Ngày `YYYY-MM-DD`, múi giờ `Asia/Ho_Chi_Minh`; nhận/trả theo khoảng `[checkIn, checkOut)`. Lịch/giá `from/to` gồm cả hai đầu.
- Phạm vi đặt từ hôm nay tới hôm nay + 365 ngày, còn phải thỏa giới hạn số đêm và sức chứa đang cấu hình của nhà.
- Tiền là số nguyên VND, từ 0 đến 9.000.000.000.000. `totalPrice` mới chỉ bằng tổng giá các đêm; `guestCount` kiểm tra sức chứa, không tính thêm tiền.
- Giá hiệu lực: giá riêng ngày `OVERRIDE`, rồi giá mùa `SEASON`, rồi giá thứ mặc định `DEFAULT`. `amount:null`, `source:NONE` là chưa có giá. Báo giá/giữ lịch không dùng giá 0 thay cho giá thiếu.
- Cọc lấy tỷ lệ 0–100% trong cấu hình booking hiện có của nhà: `ceil(totalPrice × depositPercent / 100)`; giữ cố định khi tạo hold. Không tự đặt tỷ lệ hay phụ phí mặc định.
- Thành công `{ "data": ..., "meta": { "requestId": "..." } }`; lỗi `{ "error": { "code": "...", "message": "...", "details": ... }, "meta": { "requestId": "..." } }`.
- ID trả về là chuỗi. `X-Request-Id` nhận tối đa 64 ký tự chữ/số và `._:-`, hoặc Hostami tự sinh. Response có `Cache-Control: no-store`.
- Mọi request ghi cần `Idempotency-Key` (1–128 ký tự chữ/số và `._:-`). Lưu kết quả 24 giờ theo tích hợp + nhà. Retry giữ nguyên method, URL, body và `If-Match`; đổi nội dung phải dùng khóa mới. Replay có `Idempotency-Replayed:true` và kết quả lịch sử; đọc lại tài nguyên để biết hiện trạng.
- Sửa/hủy, xác nhận booking và tạo yêu cầu xử lý cần `If-Match: "<version>"`. Với yêu cầu xử lý, dùng version của hold/booking đích. GET tài nguyên trả `ETag` cùng version. Sai version trả 412; thiếu/sai định dạng trả 428.
- `externalId` là mã nghiệp vụ đối tác (1–128 ký tự), duy nhất theo loại tài nguyên + tích hợp + nhà. Cùng mã và cùng nội dung trả tài nguyên hiện tại, khác nội dung trả 409; không tái sử dụng mã cho một lần đặt mới.

## Các API

Các đường dẫn sau đều nối vào URL nhà phía trên. Trường có `?` là tùy chọn. Các body từ chối trường ngoài hợp đồng.

| Method | Đường dẫn | Tác dụng | Input | Output |
| --- | --- | --- | --- | --- |
| GET | `/availability` | Đọc tình trạng từng đêm | Query `from`, `to` | 200: `listingId,from,to,currency,days[{date,status,available,holdUntil}]` |
| GET | `/rates` | Đọc giá từng đêm | Query `from`, `to` | 200: `listingId,from,to,currency,days[{date,amount,source}]` |
| POST | `/quotes` | Kiểm tra lịch và tính giá kỳ lưu trú | `checkIn,checkOut,guestCount?` | 200: Quote; không giữ tồn lịch |
| POST | `/availability/search` | Gợi ý ngày trống trong nhà này | `from,to,nights,guestCount?,limit?,weekdays?` | 200: `suggestions[Quote],unresolved[{checkIn,code,details}],checkedAt,listingId` |
| POST | `/holds` | Giữ lịch tạm có hạn | `externalId,checkIn,checkOut,guestCount,guest{name,phone},expectedTotal,durationMinutes?,note?` | 201 tạo / 200 mã cũ: Hold |
| GET | `/holds/{holdId}` | Đọc hold của tích hợp | ID trong URL | 200: Hold |
| PATCH | `/holds/{holdId}` | Sửa hold đang `HOLD` | Một hoặc nhiều `checkIn?,checkOut?,guestCount?,guest?,note?,expectedTotal?,durationMinutes?` | 200: Hold phiên bản mới |
| POST | `/holds/{holdId}/cancel` | Bỏ hold chưa gửi đối soát | `{}` | 200: Hold `CANCELLED`, trả lịch trống |
| POST | `/reservations` | Xác nhận booking từ hold | `holdId`; If-Match của hold | 201 tạo / 200 đã có: Reservation |
| POST | `/reservations/lookup` | Tra cứu đúng một booking trong nhà | `identity{name,phone}`, `reservationId?` hoặc `externalId?`, `checkIn?` | 200: Reservation; 404 không khớp; 409 nhiều kết quả |
| GET | `/reservations/{reservationId}` | Đọc booking do tích hợp tạo | ID trong URL | 200: Reservation |
| PATCH | `/reservations/{reservationId}` | Sửa dữ liệu booking hoặc xin đổi ngày | Metadata: `note?,guestCount?,arrivalTime?,identity?,expectedTotal?`; đổi ngày: `externalId,identity,checkIn?/checkOut?,expectedTotal,reason?` | 200: Reservation nếu sửa metadata; 202: BookingRequest nếu xin đổi ngày (200 nếu yêu cầu cũ) |
| POST | `/reservations/{reservationId}/cancel` | Xin hủy booking | `externalId,identity,reason?` | 202 yêu cầu mới / 200 yêu cầu cũ: BookingRequest |
| POST | `/booking-requests` | Gửi yêu cầu đối soát/đổi/hủy/hoàn | `externalId,kind,summary`, đúng một `holdId/reservationId`, `identity` nếu booking, `requested?` theo bảng dưới | 202 mới / 200 mã cũ: BookingRequest |
| GET | `/booking-requests/{requestId}` | Theo dõi kết quả xử lý | ID số trong URL | 200: BookingRequest của tích hợp |
| POST | `/holds/{holdId}/payments` | Tạo/lấy lại checkout cọc | `purpose?:DEPOSIT`, If-Match hold | 200: `{payment,amountDue}`; 202 khi đang init |
| POST | `/reservations/{reservationId}/payments` | Thu cọc hoặc số dư | `purpose:DEPOSIT/BALANCE`, If-Match booking | 200: `{payment,amountDue}`; 202 khi đang init |
| GET | `/payments/{paymentId}` | Tra cứu/đối soát payment | UUID payment Hostami | 200: Payment và trạng thái callback |

Tìm ngày trống: `nights` 1–30; `limit` 1–5, mặc định 5; phạm vi tối đa 42 ngày lịch (`to ≤ from + 41`); toàn bộ kỳ lưu trú phải nằm trong `from/to`, tức `checkOut ≤ to`. `weekdays` lọc thứ của ngày nhận, thứ Hai=1, Chủ nhật=7. `unresolved` ghi các kỳ thiếu giá; kết quả rỗng không tự đồng nghĩa toàn bộ phạm vi đã hết phòng.

Hold: mặc định 30 phút, có thể chọn 15; nhận hôm nay/ngày mai luôn 15 phút. PATCH chỉ cho `durationMinutes:15` để rút ngắn, không gia hạn. Đổi ngày cần `expectedTotal` theo giá lịch hiện tại, kiểm tra và chuyển tồn lịch trong cùng transaction; thất bại giữ nguyên lịch cũ. Sửa số khách/ghi chú không tính lại giá. Gia hạn cần `HOLD_EXTENSION` và nhân viên duyệt.

Mọi thanh toán dùng `MOCK`. `POST /holds` tạo payment `PENDING` cho cọc, trả `payment.qr:{code,imageUrl}` để đối tác gửi ảnh QR cho khách. `imageUrl` là PNG data URL; quét QR không ghi nhận tiền. Bấm **Giả lập thanh toán thành công** trên thẻ yêu cầu hoặc gọi `POST /payments/{paymentId}/mock-pay` để ghi nhận tiền và gửi callback `payment.succeeded` đến URL đã cấu hình của đối tác; đối tác đọc lại hold và gọi `POST /reservations` để xác nhận booking. Cọc 0 trả `payment:null`.

`POST /reservations` chỉ thành công khi tiền thực nhận sau hoàn đã được mock hoặc nhân viên xác minh đủ cọc của hold. Nếu cọc bằng 0, đối tác có thể xác nhận hold đang hoạt động trực tiếp. Riêng luồng đối soát thủ công: khi nhân viên duyệt nhận đủ cọc, Hostami tự tạo booking; đọc lại hold lấy `reservationId`. API không chấp nhận `paid:true` hay dữ liệu khách gửi để tự xác nhận. Không gửi thêm đối soát thủ công cho giao dịch đã được mock ghi nhận.

Metadata không đổi giá. Không gộp đổi ngày/hủy với sửa metadata. Booking từ kênh khác phải tra cứu và gửi danh tính khớp khi sửa/tạo yêu cầu; GET trực tiếp chỉ dành cho booking của tích hợp. Thay tên/số điện thoại người đặt cần yêu cầu `TRANSFER`.

## Yêu cầu xử lý booking

Input chung: `externalId`, `kind`, `summary` (1–1.000 ký tự), đúng một ID hold hoặc booking. Dùng `If-Match` của tài nguyên đó; booking luôn cần danh tính người đặt hiện tại. `requested` chỉ nhận trường tương ứng loại yêu cầu.

| `kind` | Tài nguyên | `requested` | Kết quả khi nhân viên APPROVE |
| --- | --- | --- | --- |
| `PAYMENT_VERIFICATION` | Hold hoặc booking | `amountReported?`, `transferReference?`, `evidenceReference?` | Ghi tiền thực nhận; hold còn hiệu lực và đủ cọc được xác nhận booking |
| `DATE_CHANGE` | Booking | `checkIn,checkOut,expectedTotal` | Chuyển lịch theo giá lịch mới; giữ tiền đã nhận/đã hoàn |
| `CANCELLATION` | Hold hoặc booking | Không có | Hủy và giải phóng đúng phần tồn lịch thuộc tài nguyên |
| `REFUND` | Hold hoặc booking | `amount` > 0 | Ghi số tiền nhân viên xác nhận đã hoàn, không vượt số tiền chưa hoàn |
| `TRANSFER` | Booking | `guest{name,phone}` | Chuyển danh tính người đặt |
| `HOLD_EXTENSION` | Hold `HOLD` | `holdMinutes` 1–1.440 | Gia hạn giữ, không sửa giá/cọc |
| `EARLY_CHECKIN` | Booking | `time` định dạng `HH:mm` | Ghi giờ nhận sớm và bảo vệ tồn lịch đêm liền trước |
| `LATE_CHECKOUT` | Booking | `time` định dạng `HH:mm` | Ghi giờ trả muộn và bảo vệ tồn lịch đêm liền sau |

Yêu cầu có trạng thái `OPEN → IN_PROGRESS → RESOLVED/REJECTED` (có thể từ OPEN đi thẳng đến trạng thái cuối). Chỉ nhân viên được phân quyền trên nhà mới duyệt. HTTP 202 nghĩa là đã tiếp nhận, chưa hoàn tất thay đổi. `RESOLVED` nghĩa là thao tác đã xử lý; vẫn phải đọc hold/booking để biết trạng thái và số tiền hiện tại. Đối soát cọc thiếu có thể đã RESOLVED nhưng hold vẫn PAYMENT_REVIEW.

Gửi đối soát cho hold đang hoạt động chuyển hold sang `PAYMENT_REVIEW`, không tự hết hạn cho tới khi nhân viên quyết định. Trả lời từ chối đối soát cuối cùng khi chưa ghi nhận tiền sẽ đưa hold về thời hạn 15 phút; nếu đã có tiền, cần xử lý hủy rõ ràng. Hold hết hạn/hủy vẫn tiếp nhận đối soát tiền đến muộn, chỉ ghi nhận tiền; không lấy lại lịch đã bán cho khách khác. Hold đã có booking sẽ đối soát vào booking đó.

Hủy không tự hoàn tiền. Hoàn tiền không tự hủy hoặc giải phóng lịch, và API không chuyển tiền qua ngân hàng. Nhân viên thực hiện/kiểm tra giao dịch rồi ghi chứng từ riêng. Mã giao dịch được chống ghi trùng trong từng nhà, riêng chiều nhận và chiều hoàn. Hoàn từng phần được phép; phần còn lại cần yêu cầu mới.

Nhận sớm/trả muộn dùng tồn lịch theo **đêm**, không bán theo giờ. Duyệt sẽ chặn cả đêm liền kề nếu trống; không tự quyết định phụ phí. Đổi ngày/hủy giải phóng cả phần bảo vệ này. Không tự duyệt nhận sớm/đổi/hủy kỳ đã bắt đầu; trả muộn hỗ trợ kỳ đang ở nếu chưa qua ngày trả. Các trường hợp còn lại cần nhân viên xử lý trực tiếp trong hệ thống.

## Các đối tượng trả về

**Quote:** `listingId,checkIn,checkOut,nights,guestCount?`, `available,unavailableDates[{date,status}]`, `nightlyRates[{date,amount}]`, `totalPrice,currency,priceScope,depositAmount,depositPercent?,balanceAfterDeposit,quotedAt`. Báo giá chỉ phản ánh thời điểm đọc, không giữ chỗ. Quote trong Hold là giá đã chốt của hold, không phải lần kiểm tra lịch mới.

**Hold:** `id,listingId,externalId,status,version,expiresAt,reservationId,paidAmount,refundedAmount,netPaidAmount,depositRemaining,quote`; thêm `guest,note` khi có `guests:read`. Trạng thái `HOLD/PAYMENT_REVIEW/CONFIRMED/CANCELLED/EXPIRED`; `expiresAt` là hạn đã ghi nhận; chỉ HOLD đang đếm hạn, PAYMENT_REVIEW có giá trị null. `reservationId` có thể vẫn tồn tại khi hold liên kết đã hủy.

**Reservation:** `id,listingId,externalId,source,status,checkIn,checkOut,version,totalPrice,currency,priceScope,depositAmount,paidAmount,refundedAmount,netPaidAmount,balanceDue,overpaidAmount,guestCount,arrivalTime,approvedCheckInTime,approvedCheckOutTime,stage,createdAt,updatedAt`; thêm `guest,note` khi có `guests:read`. `status=UNPAID/CONFIRMED/CANCELLED`. Booking chưa nhận thanh toán (kể cả cọc bằng 0) là `UNPAID` và vẫn chiếm lịch; nhân viên xác nhận đã thanh toán hoặc giả lập thanh toán thành công mới chuyển sang `CONFIRMED`. Booking đã xác minh đủ cọc trước khi tạo trả `CONFIRMED`. `stage=PRE_STAY/IN_HOUSE/POST_STAY/CANCELLED` suy ra từ ngày và trạng thái, không chứng minh khách đã check-in thực tế. Booking kênh khác trả `externalId:null`.

Chỉ dùng ID số trong hàng đợi chung; không hỗ trợ UUID hoặc bí danh UUID cũ.

**BookingRequest:** `id` là chuỗi ID số của hàng đợi chung, `listingId,externalId,kind,status,version,holdId,reservationId,resolution,result,payload,createdAt,updatedAt`. `payload` là yêu cầu gửi; thiếu `guests:read` sẽ ẩn danh tính, tóm tắt và chứng cứ riêng tư; `resolution:null`. `result` là `{receivedAmount,bankReference}`, `{refundedAmount,bankReference}` hoặc `{expiresAt}` tùy thao tác, các thao tác khác có thể `null`.

Chỉ ghi tiền thuộc booking lưu trú; phí dịch vụ ngoài phạm vi được đối soát riêng. Tài chính: `paidAmount` là tổng tiền đã xác minh nhận, `refundedAmount` là tổng đã xác minh hoàn; `netPaidAmount = paidAmount - refundedAmount`; `balanceDue = max(0,totalPrice - netPaidAmount)`; `overpaidAmount = max(0,netPaidAmount - totalPrice)`. Booking cũ chưa xác định tiền nhận/giá trả `null`, không suy diễn thành 0. Snapshot mới `priceScope:CALENDAR_ONLY`; booking/hold cũ `LEGACY_RECORDED` giữ nguyên tổng tiền đã ghi nhận, không tính lại phụ phí cũ. Sửa metadata không thay đổi số tiền này; đổi ngày được duyệt sẽ chốt snapshot giá lịch mới.

## Quyền và giới hạn gọi

| Scope | Quyền |
| --- | --- |
| `availability:read` | Xem tình trạng; kết hợp `rates:read` để báo giá/tìm ngày |
| `rates:read` | Đọc giá lịch; kết hợp `availability:read` để báo giá/tìm ngày |
| `reservations:read` | Đọc hold, booking và yêu cầu do tích hợp tạo |
| `reservations:write` | Giữ, xác nhận, sửa và gửi yêu cầu xử lý; gồm kết quả giá của thao tác |
| `guests:read` | Hiện thông tin người đặt/ghi chú; kết hợp `reservations:read` để tra cứu |

Mặc định **120 request/phút/API key**, chủ nhà có thể đặt 1–600. Các endpoint dùng chung bộ đếm, và khóa cũ có nhiều quyền nhà cũng dùng chung bộ đếm. Mỗi request đi qua xác thực với API key hợp lệ, kể cả polling/retry idempotent và lỗi quyền sau xác thực, đều tính vào hạn mức. Cửa sổ là phút cố định trên máy chủ; không cộng dồn lượt chưa dùng.

Response trả `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (Unix giây). Quá hạn trả 429 với `Retry-After` là số giây cần chờ. Đọc các header thực tế thay vì mặc định cố định 120. Poll yêu cầu mỗi 5–10 giây, giãn khi chờ lâu; dừng ở trạng thái cuối. Gộp đọc lịch theo khoảng ngày; dùng lại dữ liệu trong cùng lượt tư vấn nhưng kiểm tra lại trước khi giữ/đổi.

## Xử lý lỗi

| HTTP / code | Cách xử lý |
| --- | --- |
| 400 `VALIDATION_ERROR`, `INVALID_DATE_RANGE`, `INVALID_ID` | Sửa input, không retry nguyên lỗi |
| 400 `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_JSON` | Bổ sung header hoặc JSON đúng |
| 401 `INVALID_API_KEY` | Kiểm tra khóa, hạn sử dụng và trạng thái; liên hệ chủ nhà |
| 403 `INSUFFICIENT_SCOPE` | Chủ nhà cấp đúng quyền |
| 404 `LISTING_NOT_FOUND`, `HOLD_NOT_FOUND`, `RESERVATION_NOT_FOUND`, `REQUEST_NOT_FOUND` | Kiểm tra ID nhà, quyền, tài nguyên/danh tính |
| 404 `ENDPOINT_NOT_FOUND` | Endpoint không thuộc hợp đồng |
| 409 `RATES_NOT_CONFIGURED`, `DEPOSIT_NOT_CONFIGURED` | Nhân viên bổ sung giá/cấu hình booking trong Hostami rồi đọc lại |
| 409 `PRICE_CHANGED` | Hiển thị `details.currentTotal`, khách xác nhận lại trước request mới |
| 409 `AVAILABILITY_CHANGED` | Đọc lại lịch, đề xuất ngày khác |
| 409 `HOLD_STATE_CHANGED`, `RESERVATION_CANCELLED` | Đọc lại tài nguyên, chọn thao tác phù hợp |
| 409 `PAYMENT_VERIFICATION_REQUIRED` | Giả lập thanh toán hoặc gửi đối soát thủ công; không ghi nhận cùng khoản tiền hai lần |
| 409 `RESERVATION_AMBIGUOUS` | Thêm `checkIn` hoặc `reservationId` để xác định một booking |
| 409 `EXTERNAL_ID_CONFLICT`, `IDEMPOTENCY_CONFLICT` | Dùng mã mới cho một thao tác mới; không đổi payload khi retry |
| 409 `PRICE_OUT_OF_RANGE`, `LISTING_DISABLED` | Nhân viên kiểm tra giá hoặc trạng thái hoạt động của nhà |
| 412 `VERSION_CONFLICT` | GET/lookup lại; đánh giá lại thao tác, gửi khóa mới với version mới |
| 413 `PAYLOAD_TOO_LARGE`; 428 `VERSION_REQUIRED` | Giảm body; gửi If-Match dạng `"1"` |
| 429 `RATE_LIMITED` | Chờ theo Retry-After; retry thao tác ghi với khóa cũ |
| 500 `INTERNAL_ERROR` / mất kết nối | Retry có backoff; giữ khóa cũ, không tạo booking lần hai |
