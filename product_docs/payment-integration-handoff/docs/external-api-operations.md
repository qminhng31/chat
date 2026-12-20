# Vận hành External API lịch và booking

Tài liệu nội bộ cho chủ nhà/admin/nhân viên. Đối tác dùng [external-api-cskh.md](external-api-cskh.md) và [external-api-payments.md](external-api-payments.md). Hợp đồng 5.0.0 gồm lịch, giá lịch, booking và QR mock/callback thanh toán external.

## Chuẩn bị hệ thống

Backend dùng các migrations 009–015; cập nhật database của môi trường chạy bằng:

```sh
npm run db:migrate
```

Migration 014 cho phép `agent_user_code` là NULL, không sửa dữ liệu đã có. Request mới từ external có nguồn `API`, hiển thị tên tích hợp khi có; không gán mã chủ key vào `agent_user_code`, `created_by_user_code` hoặc actor của nhật ký. Xác nhận tự động qua API không có mã người duyệt; thao tác duyệt thủ công vẫn ghi nhận nhân viên thực hiện. `integration_clients.owner_user_code` vẫn phục vụ kiểm tra quyền sở hữu khóa.

Giao diện và API đọc cũng hiển thị bản ghi external cũ dưới nguồn API. Nếu chủ hệ thống cho phép xóa mã đã gán trong dữ liệu cũ, chạy riêng lệnh dưới đây sau migration 014. Script chỉ xóa mã gán cho request/booking/nhật ký API; giữ mã người duyệt thực tế và quyền sở hữu khóa. Việc xóa mã lịch sử không thể khôi phục bằng rollback.

```sh
node -r ts-node/register src/db/scripts/clear-api-request-attribution.ts
```

Migration 015 đưa yêu cầu API vào `agent_requests` với nguồn `API` và cùng bộ cấp ID số của yêu cầu nội bộ. `request_api_details.id` tham chiếu chính ID này; phần chi tiết API chỉ giữ dữ liệu đối tác, phiên bản, nội dung và kết quả, không lưu trùng loại/trạng thái/người duyệt/thời gian. Request UUID cũ cùng cache chống trùng và nhật ký trực tiếp của các request đó được xóa trong cùng transaction. Booking, hold và dữ liệu thanh toán được giữ nguyên. Migration dừng và rollback nếu request UUID còn liên kết chứng từ thu/hoàn tiền, để bảo toàn bằng chứng tài chính. Cập nhật backend và chạy migration trước khi tiếp tục nhận request. Dữ liệu request UUID đã xóa không thể phục hồi bằng rollback.

Không còn cột `legacy_id`, bảng ánh xạ hoặc tra cứu bằng UUID cho yêu cầu đặt chỗ. Mọi request mới dùng ID số chung. `meta.requestId` theo dõi HTTP và ID payment/callback vẫn là các định danh riêng.

## Thanh toán mock

Mọi payment được tạo ở trạng thái `PENDING`, provider `MOCK`, trả `qr:{code,imageUrl}`; `imageUrl` là ảnh PNG dạng data URL do Hostami tạo tại chỗ. Chủ nhà/quản lý có thể bấm **Giả lập thanh toán thành công** trên thẻ yêu cầu; đối tác có thể gọi `POST /payments/{paymentId}/mock-pay`. Cả hai cách đều tạo sự kiện `payment.succeeded` để worker gửi đến URL callback đã cấu hình của đối tác. Không cần dịch vụ thanh toán bên ngoài. Quét QR mock không chuyển tiền.

Chạy migration đầy đủ (`npm run db:migrate`) trước khi khởi động backend. Migration 039 chuyển hợp đồng dữ liệu sang mock và giữ các payment/receipt lịch sử. Các migration cũ được giữ để nâng cấp database đã tồn tại.

Nếu cần callback Hostami → đối tác, copy `.env.payment.example` thành `.env.payment.local` và cấu hình:

```dotenv
PAYMENT_CALLBACK_ENCRYPTION_KEY=<base64_32_byte_random_key>
PAYMENT_CALLBACK_ALLOWED_ORIGINS=
```

Tạo khóa một lần bằng `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Giữ khóa ổn định để giải mã signing secret đã lưu. Backend chỉ dùng cổng API hiện có; worker gửi callback từ outbox mỗi 5 giây và retry khi receiver lỗi. Chưa cấu hình callback vẫn tạo và giả lập payment bình thường.

## Đăng ký callback của hệ thống ngoài

1. Đưa [external-api-payments.md](external-api-payments.md), OpenAPI và receiver mẫu cho bên ngoài. Họ xây endpoint nhận POST và gửi URL lại.
2. Thêm **origin chính xác** vào `PAYMENT_CALLBACK_ALLOWED_ORIGINS`, ví dụ `https://partner.example` hoặc local `http://localhost:19100`, rồi restart backend. Nhiều origin phân cách dấu phẩy. Không chấp nhận URL có user/password/fragment; sender không theo redirect. Chỉ cho phép origin người vận hành tin cậy kiểm soát, không thêm tùy ý origin nội bộ/dịch vụ hạ tầng.
3. Chủ nhà/admin dùng JWT Hostami để đăng ký URL của đúng client/nhà:

```http
PUT /api/listings/123/integrations/<clientId>/payment-callback
Authorization: Bearer <HOSTAMI_OWNER_JWT>
Content-Type: application/json

{"url":"https://partner.example/webhooks/hostami/payments","enabled":true}
```

Response trả `signingSecret` **chỉ ở lần PUT**. Bàn giao secret qua kênh riêng cho backend bên ngoài. Mỗi PUT tạo secret mới, kể cả khi chỉ đổi enabled; phải đồng bộ secret mới với receiver. Secret lưu mã hóa AES-256-GCM, không hiển thị ở GET. Có thể tạm tắt bằng PUT `enabled:false`, lưu ý PUT vẫn rotate secret.

`GET /api/listings/{listingId}/integrations/{clientId}/payment-callback` trả cấu hình URL/enabled/configured, không trả secret. Quyền manager xử lý booking không có quyền cấu hình callback. Bảng webhook cũ trong migration 009/010 vẫn giữ trạng thái tắt; tích hợp này dùng bảng callback riêng gắn client + nhà.

Sự kiện thành công tạo trước khi có URL vẫn ở outbox, không tiêu lượt gửi. Đăng ký callback sẽ mở lịch gửi các sự kiện đang chờ. Sau 12 lần lỗi giao nhận, sự kiện là FAILED; xem qua `GET /api/external/v1/listings/{listingId}/payments/{paymentId}` bằng key của đối tác hoặc kiểm tra bảng `external_payment_notifications`. Gửi lại bằng JWT chủ nhà/admin:

```http
POST /api/listings/123/integrations/<clientId>/payment-callback/retry
Authorization: Bearer <HOSTAMI_OWNER_JWT>
Content-Type: application/json

{"eventId":"<notification_UUID>"}
```

API trả 202, giữ event ID/body và đặt lại số lượt gửi. Có thể gửi lại cả event đã DELIVERED, nên receiver phải chống trùng. Không gửi request test chứa thông tin thanh toán tới URL chưa được chủ nhà đăng ký.

Payment mock được ghi nhận trực tiếp trong transaction: payment, receipt, số dư và callback commit cùng nhau. Kiểm tra trạng thái payment/callback khi cần vận hành; không log API key hoặc signing secret.

Mock success ghi nhận tiền; nếu hold chưa thành booking, đối tác nhận callback rồi gọi xác nhận. Nếu nhân viên đã tạo booking `UNPAID`, khoản nhận đủ cọc cập nhật booking đó sang `CONFIRMED`. Tiền đến muộn chỉ ghi tiền và gửi `requiresReview:true`, không lấy lại tồn lịch. Chứng từ mock có `external_payment_id` và mã `MOCK:<paymentId>`, không có nhân viên giả. Không ghi nhận lại cùng khoản tiền bằng PAYMENT_VERIFICATION.

Giá theo ngày/mùa/thứ, sức chứa, số đêm tối thiểu/tối đa và tỷ lệ cọc booking được quản lý bằng chức năng Hostami hiện có. Booking/hold mới lấy tổng giá các đêm từ lịch. Kiểm tra job hết hạn giữ và dọn cache đang hoạt động; đọc lịch và các thao tác chiếm lịch cũng xử lý hold quá hạn.

Dữ liệu có `priceScope:LEGACY_RECORDED` giữ nguyên số tiền đã ghi nhận; sửa metadata không tính lại giá. Duyệt đổi ngày chốt snapshot giá lịch mới. Khi `paidAmount:null`, nhân viên phải đối soát số dư đầu kỳ trước khi ghi thêm nhận/hoàn.

## Cấp và thu hồi khóa

Các endpoint nội bộ dưới base `/api/listings/{listingId}/integrations` dùng **JWT đăng nhập Hostami**, không dùng API key external. Chỉ chủ nhà thực sự hoặc admin đang ACTIVE được quản lý khóa/phân quyền.

| API nội bộ | Input | Output |
| --- | --- | --- |
| `GET /` | Không có | `{listingId,items}` thông tin khóa, không có khóa gốc/hash |
| `POST /` | `name,scopes,rateLimitPerMinute?,expiresAt?` | 201 thông tin tích hợp và `apiKey` chỉ hiển thị lần này |
| `POST /{clientId}/rotate-key` | `{}` | `id,listingId,apiKey` mới; khóa cũ mất hiệu lực |
| `POST /{clientId}/revoke` | `{}` | `id,listingId,enabled:false` hoặc gỡ quyền nhà của khóa cũ dùng nhiều nhà |

Ví dụ tạo khóa cho một nhà:

```json
{
  "name": "Hệ thống CSKH",
  "scopes": ["availability:read", "rates:read", "reservations:read", "reservations:write", "guests:read"],
  "rateLimitPerMinute": 120
}
```

Giới hạn 1–600 request/phút, mặc định 120; expiresAt tùy chọn là ISO datetime tương lai có offset. Bàn giao domain, listingId nội bộ và khóa qua kênh phù hợp. Hostami chỉ lưu hash; GET không hiển thị lại khóa. Khóa mới chỉ cấp cho nhà đang thao tác. Khóa cũ dùng nhiều nhà phải tách thành khóa riêng trước khi rotate; revoke chỉ gỡ quyền nhà tương ứng nếu còn nhà khác.

Quyền `canManageApiBookingRequests` mặc định false và được quản lý trong phần thành viên. Quyền quản lý lịch hiện có không tự cho phép xác nhận tiền. Cấp cho manager cho phép xem và duyệt yêu cầu booking, không quản lý khóa. Thu hồi/khóa tài khoản/thay đổi quyền được kiểm tra lại bằng dữ liệu database lúc duyệt.

## Hàng đợi Yêu cầu chung

Tất cả yêu cầu API xuất hiện trong bảng **Yêu cầu** hiện có cùng yêu cầu đặt/giữ lịch nội bộ. Bộ lọc loại, trạng thái, tìm kiếm và phân trang áp dụng trên toàn bộ danh sách. Chủ nhà/admin có quyền xử lý; quản lý cần quyền **Xử lý yêu cầu API** (`canManageApiBookingRequests`) trong phần thành viên. Quyền này có thể cấp/thu hồi qua endpoint quyền thành viên hiện có. Môi giới chỉ thấy yêu cầu nội bộ của mình, không xem hoặc duyệt yêu cầu API.

Dùng JWT đăng nhập Hostami:

| API | Input | Output |
| --- | --- | --- |
| `GET /api/requests/{listingId}` | `page?`, `limit?` (mặc định 20, tối đa 100), `keyword?`, `requestType?`, `status?`, `scope?` | Một danh sách chung `{page,limit,total,permissions,items}` |
| `GET /api/requests/{listingId}/{requestId}` | ID số chung cho cả yêu cầu nội bộ và API | Chi tiết đúng quyền trong danh sách chung |
| `PATCH /api/requests/{listingId}/{requestId}` | Yêu cầu API cần `If-Match` lấy từ `apiRequest.version` hoặc `apiHold.version` và body duyệt dưới đây | Kết quả xử lý và `message` |

Loại API: PAYMENT_VERIFICATION, DATE_CHANGE, CANCELLATION, TRANSFER, REFUND, EARLY_CHECKIN, LATE_CHECKOUT, HOLD_EXTENSION. Trạng thái API OPEN/RESOLVED được hiển thị và lọc tương ứng PENDING/APPROVED; IN_PROGRESS/REJECTED giữ nguyên. Các dòng đang chờ xử lý có nút **Duyệt** và **Từ chối** ngay trong bảng, theo quyền và trạng thái hiện tại.

Giữ chỗ API loại BOOKING có `apiHold:{version,status,paidAmount,refundedAmount}`. Nhân viên có quyền xử lý API được duyệt/từ chối bằng `action:APPROVE/REJECT`, `If-Match` theo `apiHold.version`, `reviewNote` tối đa 500 ký tự. Duyệt tạo booking `UNPAID` nếu chưa xác minh đủ cọc, vẫn chiếm lịch; tiền đã xác minh đủ cọc cho phép booking `CONFIRMED`. Không nhập số tiền hay mã ngân hàng khi duyệt yêu cầu đặt lịch. Từ chối bắt buộc lý do, ghi request `REJECTED`, hold `CANCELLED` và mở lại đúng các đêm đang giữ; không tự hoàn tiền. Các lần duyệt/từ chối đều ghi người xử lý, thời điểm và ghi chú. Yêu cầu hết hạn, đã xử lý hoặc version cũ không được xử lý lại.

Body duyệt: `action:TAKE_OVER/APPROVE/REJECT`, `reviewNote` 1–1.000 ký tự. TAKE_OVER chỉ tiếp nhận, REJECT ghi từ chối; cả hai không nhận trường tiền/điều khoản duyệt. Chỉ APPROVE thực hiện thay đổi theo loại yêu cầu.

Yêu cầu đặt/giữ lịch nội bộ vẫn dùng `APPROVE/REJECT` và ghi chú tối đa 500 ký tự; từ chối phải có lý do. Duyệt yêu cầu BOOKING tạo booking `UNPAID`. Yêu cầu DEPOSIT_HOLD chưa duyệt giữ tạm `HOLD` trong 24 giờ; duyệt chuyển các đêm còn hạn sang `EXCLUSIVE` (Cọc độc quyền). Mỗi đêm chưa có booking mở lại đúng 48 giờ trước giờ nhận phòng của chính đêm đó, theo giờ Việt Nam. Ví dụ nhà nhận lúc 14:00: đêm 10/12 hết cọc lúc 14:00 ngày 08/12; đêm 11/12 hết cọc lúc 14:00 ngày 09/12. Các đêm đã chuyển thành booking không bị mở lại khi cọc hết hạn.

Trong thời hạn độc quyền, chỉ agent sở hữu cọc được gửi yêu cầu booking lên các đêm đó. API external và agent khác vẫn thấy không trống. Nội bộ đọc `canRequestBooking` trên lịch; bộ chọn ngày booking dùng `/api/listings/{listingId}/availability?requestType=BOOKING`, còn giữ/cọc mới chỉ chọn ngày trống. Yêu cầu booking chờ duyệt giữ nguyên các đêm `EXCLUSIVE`; từ chối/hủy/hết hạn yêu cầu booking không làm mất cọc còn hạn. Hủy cọc cũng hủy yêu cầu booking đang phụ thuộc. Job mỗi phút và các lượt đọc/ghi lịch đều xử lý đêm đến hạn; danh sách cọc hiển thị mốc mở đêm gần nhất. Migration 017 chuyển cọc đã duyệt còn hiệu lực sang quy tắc mới. Sau xử lý, bảng Yêu cầu, Booking, Hold, Cọc lịch, lịch và nhật ký được tải lại cùng nhau.

Endpoint phân quyền riêng `/integrations/staff/{userCode}` đã được thay bằng quyền thành viên. Các endpoint duyệt riêng dưới `/api/listings/{listingId}/integrations/booking-requests` và màn hình riêng đã được gỡ. Hợp đồng external tạo/theo dõi `/api/external/v1/listings/{listingId}/booking-requests` giữ nguyên. Bảng hàng đợi cũ `integration_service_requests` đã được thay bằng `request_api_details`, gắn cùng ID với bản ghi chung trong `agent_requests`; thông tin trạng thái và xử lý chỉ lưu một lần ở hàng đợi chung.

| Loại | Các trường thêm khi APPROVE | Hành vi |
| --- | --- | --- |
| PAYMENT_VERIFICATION | `receivedAmount` (số thực nhận), `bankReference`; `openingPaidAmount?` chỉ cho booking cũ chưa có paidAmount | Ghi chứng từ chống trùng trong nhà; nếu hold còn giữ lịch và đủ cọc ròng thì xác nhận booking |
| REFUND | `refundedAmount` dương (số thực hoàn), `bankReference`; `openingPaidAmount?` chỉ khi số nhận booking cũ chưa biết | Không vượt số khách đề nghị và số tiền đã nhận chưa hoàn; ghi chứng từ, không chuyển tiền hoặc hủy booking |
| DATE_CHANGE | `expectedTotal?` nếu cần xác nhận lại mức giá mới thay giá trong đề nghị | Kiểm tra giá lịch hiện tại và tồn lịch; chuyển cả kỳ trong một transaction |
| HOLD_EXTENSION | `approvedHoldMinutes?` 1–1.440; mặc định theo đề nghị | Gia hạn hold còn hoạt động; không rút ngắn hạn đã có, không sửa giá/cọc |
| CANCELLATION / TRANSFER / EARLY_CHECKIN / LATE_CHECKOUT | Không thêm trường | Thực hiện đúng thay đổi đã yêu cầu sau kiểm tra version/lịch |

Ví dụ duyệt tiền thực nhận:

```json
{
  "action": "APPROVE",
  "reviewNote": "Đã đối chiếu sao kê",
  "receivedAmount": 1000000,
  "bankReference": "BANK-IN-20270110-001"
}
```

Ví dụ ghi nhận đã hoàn:

```json
{
  "action": "APPROVE",
  "reviewNote": "Đã chuyển hoàn và kiểm tra chứng từ",
  "refundedAmount": 400000,
  "bankReference": "BANK-OUT-20270110-001"
}
```

`openingPaidAmount` là tổng tiền đã nhận xác minh trước giao dịch mới của booking lịch sử, không phải số tiền còn lại sau hoàn. Không được thay số dư đã biết; REFUND cộng tổng hoàn riêng. Hệ thống đồng bộ tiền giữa booking và hold liên kết. Mỗi mã giao dịch chỉ ghi một lần trong từng nhà/chiều nhận hoặc hoàn; mỗi yêu cầu chỉ có một chứng từ. Sau một lần hoàn một phần, cần yêu cầu mới cho phần tiếp theo.

Đối soát PAYMENT_REVIEW giữ tồn lịch tới khi nhân viên xử lý. Duyệt nhận một phần vẫn giữ PAYMENT_REVIEW; hoàn tất yêu cầu không đồng nghĩa đã đủ cọc. Tiền đến sau hold EXPIRED/CANCELLED chỉ ghi tiền, không lấy lại tồn lịch. Nếu hold đã liên kết booking, kể cả booking đã hủy, ghi đối soát vào booking đó. Hủy và hoàn là hai thao tác riêng; số tiền còn sau hủy vẫn giữ để quyết định/đối soát hoàn sau.

Version của yêu cầu và version tài nguyên là hai giá trị riêng. Review kiểm tra If-Match của yêu cầu; đổi/hủy/chuyển/gia hạn còn kiểm tra tài nguyên chưa thay đổi từ lúc gửi. Tiền nhận/hoàn dùng số dư hiện hành dưới khóa nhà để tránh cộng trùng hoặc hoàn vượt khi có nhiều yêu cầu; không ghi đè số dư từ payload cũ.

Nhận sớm/trả muộn bảo vệ cả đêm liền trước/sau, phải cân nhắc mức độ chiếm lịch theo đêm. Mô hình chưa có tồn lịch theo giờ. Đổi ngày/hủy trả cả các đêm bảo vệ về trống. Với kỳ đã bắt đầu/kết thúc và bị API từ chối, xử lý trực tiếp trong Hostami theo quyền hiện có.

## Lỗi khi duyệt nội bộ

Các mã sau thuộc API review dùng JWT của nhân viên:

| Code | Cách xử lý |
| --- | --- |
| `REQUEST_STATE_CHANGED` | Yêu cầu đã xử lý; đọc lại trạng thái và kết quả |
| `PAYMENT_ALREADY_RECORDED` / `REFUND_ALREADY_RECORDED` | Kiểm tra mã giao dịch đã ghi, không ghi chứng từ trùng |
| `REFUND_EXCEEDS_PAID` | Đối soát số tiền thực nhận và số đã hoàn trước khi duyệt |
| `STAFF_REVIEW_REQUIRED` | Xác minh `openingPaidAmount` của booking chưa có số dư tiền nhận |
| `STAY_ALREADY_STARTED` / `STAY_ALREADY_ENDED` | Xử lý trực tiếp kỳ ở đã bắt đầu/kết thúc theo quyền trong Hostami |
| `VERSION_CONFLICT` | Đọc lại yêu cầu và tài nguyên; không duyệt dựa trên version cũ |

## Kiểm tra

```sh
npm run build
npm test
npm run test:integrations
npm run test:payments
npm run test:calendar:integration
```

Ba bộ integration cần PostgreSQL; tạo/xóa schema tạm, không tạo booking trong schema vận hành. Bộ payments mô phỏng thanh toán trong database và dùng receiver callback trên localhost. Bao phủ phân quyền nhà, chống đặt trùng, idempotency/version, thay đổi giá, đối soát/hoàn, tiền đến muộn, đổi/hủy, chữ ký callback, retry và hồi quy lịch nội bộ. OpenAPI chứa 19 thao tác external và webhook payment.succeeded; endpoint quản trị nội bộ ở tài liệu này không bàn giao cho đối tác.
