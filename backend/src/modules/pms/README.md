# Rules, PMS và media

Nguồn quy trình là [`product_docs/rules.xlsx`](../../../../product_docs/rules.xlsx). Bản hiện tại có 15 QĐ, 22 TH, 7 PS và 2 TT. Các tài liệu nghiệp vụ cũ chỉ là nguồn tham khảo; runtime dùng bộ rules mới và kiến thức đã được duyệt.

## Nhập và kiểm tra rules

```sh
npm run rules:import
npm run rules:check
npm run db:migrate -w backend
npm run build
npm test
```

Importer dùng Python 3 chuẩn, không cần thư viện Excel bên ngoài. `RULES_PYTHON` chọn interpreter khi cần. Trước khi thay snapshot, importer kiểm tra mã trùng, thứ tự bước, tham chiếu QĐ/TH/PS/TT/TK và quyền công cụ của từng tình huống. Lỗi nhập giữ nguyên bản runtime hiện có. Thêm tình huống mới cần khai báo quyền công cụ trong `backend/scripts/import-rules.py`.

Runtime có ba file trong `backend/resources/chatbot`: `system_prompt.txt`, `scenarios.json`, `knowledge.json`. JSON scenario chứa mã nguồn, sheet, dòng và SHA-256 workbook. Mỗi lượt giữ cùng snapshot. QĐ nằm trong instructions; danh mục TH/PS dùng chọn ID; `get_scenario` nạp toàn bộ quy trình. TT chỉ do backend xử lý. RAG tra kiến thức theo từ khóa hoặc ID chủ đề, không trộn quy trình vào kho tìm kiếm.

Trạng thái giữ tình huống, bước, dữ kiện, TH tạm dừng và TH đã kết thúc khi vào PS. Có thể đi tới bước đã đủ thông tin với `skip_reason`; các điều kiện dữ kiện được kiểm tra. Thay phiên bản rules đặt lại tiến độ và giữ thông tin khách. Hội thoại dùng mã cũ được chuyển về bộ quy trình mới khi đọc, không mất kỳ ở/tổng khách/liên hệ.

## Đặt phòng và thanh toán

1. Chatbot lấy lịch/báo giá; đủ kỳ ở, tổng khách và người đặt thì công cụ lập phương án để server xin đồng ý một lần.
2. Khách đồng ý phương án vừa gửi thì backend tạo hold bằng request/idempotency key đã lưu. Phương án có hạn 10 phút; đây không phải hạn thanh toán. Hạn hold lấy từ PMS.
3. Hold trả payment MOCK/PENDING có `qr:{code,imageUrl}`. Backend lưu ảnh PNG và gửi tệp đính kèm cho chatbox/inbox; không cần dịch vụ QR bên ngoài. Nhân viên bấm thanh toán thành công trên Hostami để ghi tiền và gửi callback.
4. Webhook xác minh HMAC, lưu inbox chống trùng trước ACK. Worker đọc lại payment khi mất callback, đối chiếu giao dịch và kiểm tra đủ cọc/hold còn hiệu lực/hội thoại còn BOT trước khi xác nhận booking. Ngày ở, giá, mức cọc và số khách phải khớp hold đã được đồng ý; thiếu phương án hoặc điều kiện thay đổi thì chuyển nhân viên. Replay một request chưa rõ kết quả vẫn giữ nguyên key/body/version.
5. Chỉ báo đã đặt khi booking hiện tại `CONFIRMED`. Cọc 0 được tạo booking từ phương án hold đã đồng ý; UNPAID vẫn giữ lịch và không được thông báo đã nhận tiền. Thanh toán số dư cập nhật khoản nhận của booking hiện có.
6. `TT-1` ghi chú kết quả thật trong inbox, kể cả khi nhân viên đã tiếp quản. Tiền muộn, dữ kiện lệch hoặc kết quả chưa rõ được chuyển nhân viên; không tự giành lại lịch hay hỏi khách xác nhận thêm.

Các request ghi được lưu trước khi gọi PMS. Timeout giữ nguyên key/body/version; `412` rõ ràng cho phép đọc lại và so điều kiện trước khi thay request. Kết quả chưa rõ được giữ để đối chiếu. Worker kiểm tra lease, phiên và tiếp quản để tránh gửi/ghi trùng.

Mốc đã gửi QR được lưu cùng transaction tạo tin nhắn. Worker chờ phản hồi AI đang chuẩn bị gửi QR; nếu phản hồi bị hủy khi chuyển nhân viên, QR chưa gửi được gửi một lần sau khi hội thoại trở lại BOT. Payment kết thúc không gửi lại QR. Ảnh đã gửi vẫn đọc được trong lịch sử.

Trước khi gửi lại QR, kể cả từ cache hoặc kết quả đã lưu, backend đọc trạng thái hold/booking hiện tại. Payment còn PENDING không chứng minh hold còn hiệu lực; hold hết hạn/đóng hoặc đã có payment thay thế thì không gửi QR cũ. Tiền đến muộn vẫn được giữ để đối soát. Booking UNPAID chỉ được nói không yêu cầu cọc khi depositAmount bằng 0; mức cọc dương được hiển thị cùng thông báo đang chờ xác nhận thanh toán, mức cọc chưa rõ không được suy thành 0.

Chỉ backend được gửi phương án xin đồng ý. Nếu model tự viết lời xin xác nhận trước khi gọi công cụ, runtime giữ lại câu đó và buộc gọi công cụ phù hợp trước khi xuất bản. Một lời đồng ý rõ ràng như “OK”, “Đồng ý ạ” hoặc “Chốt nhé” thực hiện phương án đã gửi, không yêu cầu khách gõ đúng một cụm từ. Hỏi lại cùng phương án chỉ nhắc thông tin cũ, không tạo yêu cầu mới; lời đồng ý sau bản nhắc do server lưu vẫn gắn với cùng thao tác và thời hạn ban đầu. Ghi chú do model viết hoặc dữ kiện người đặt bị PMS ẩn không tạo một hold trùng.

Nếu cọc của hold được tạo khác mức đã duyệt, backend lưu kết quả và chuyển nhân viên, không gửi QR theo điều kiện mới. Payment tương ứng được đánh dấu cần kiểm tra để callback/polling không tự gửi QR hoặc chốt booking, kể cả phương án đặt thêm không cọc.

## Sửa booking và chuyển nhân viên

`TH-7` chỉ sửa trực tiếp số khách trong giới hạn, ghi chú và giờ đến dự kiến. Khi yêu cầu rõ và đủ thông tin, backend gọi PATCH ngay, đọc lại booking, đối chiếu các giá trị đã sửa và báo kết quả; không thêm bước xác nhận riêng. Giá và kỳ ở giữ nguyên. Giờ đến dự kiến không phải phê duyệt nhận sớm.

Đổi ngày/người đặt, nhận sớm/trả muộn, vượt sức chứa hoặc yêu cầu hỗn hợp được ghi chú và chuyển nhân viên ngay. Các tool tạo/hủy booking-request hoặc tự gửi hủy booking đã được gỡ khỏi chatbot. API sửa trực tiếp bất ngờ trả `202` cũng được bàn giao, không tự polling hay báo đã hoàn tất.

`add_internal_note` lưu ghi chú cùng transaction xuất bản phản hồi. `request_human_support` lưu lý do, dữ kiện và phần cần xử lý rồi chuyển hàng đợi; bot dừng khi nhân viên tiếp quản. Hóa đơn VAT thu thông tin công ty/mã số thuế/email và chuyển nhân viên; API hóa đơn cần dịch vụ riêng.

`TT-2` có thao tác **Đồng bộ đặt phòng** trong phần ghi chú inbox cho nhân viên đang phụ trách. Backend đọc lại booking liên kết, lưu một ghi chú cho mỗi phiên bản; không gửi tin bot, thu thêm tiền hay đổi người phụ trách. Không giả định PMS cung cấp webhook sửa booking.

Đặt thêm đêm không cọc (`TH-21`) chỉ tự thực hiện khi PMS trả cọc 0. Nếu cấu hình còn yêu cầu cọc, ghi nhận phương án và chuyển nhân viên; không tự sửa cọc trái hợp đồng PMS.

## Ảnh và video

`TH-11` chỉ gọi `send_all_media`, không tra RAG hoặc hỏi chọn nội dung. Tool đọc mới toàn bộ ảnh/video trong thư mục [`media`](../../../../media), kể cả thư mục con, và gửi tất cả trong một tin. Tệp ẩn, symlink và tệp không phải media được bỏ qua. Thêm media có hiệu lực từ lần gọi tiếp theo.

Tin lưu danh sách đính kèm trong database và SSE; chatbox/inbox hiển thị ảnh có thể mở lớn và video có controls. `GET /api/media/:id` phục vụ đúng tệp có trong manifest, hỗ trợ Range cho video. Đường dẫn tệp không do mô hình cung cấp; URL dùng mã băm và không cho truy cập tệp ngoài thư mục. Trình duyệt có thể mở/tải tệp gốc khi không hỗ trợ codec.

## Cấu hình và giới hạn PMS

```dotenv
PMS_LISTING_URL=https://your-pms.example/api/external/v1/listings/123
PMS_API_KEY=
PMS_SCOPES=availability:read,rates:read,reservations:read,reservations:write,guests:read
PMS_WRITES_ENABLED=false
PMS_TIMEOUT_MS=8000
HOSTAMI_CALLBACK_SECRET=
```

Khóa và callback secret chỉ ở backend. Callback công khai trỏ tới `POST /webhooks/hostami/payments`; HMAC kiểm tra raw body/timestamp trong 300 giây, lưu lỗi trả 503 để Hostami gửi lại. Worker polling payment khoảng 10 giây. Đổi ngày hold chưa nhận tiền đóng payment cũ và trả QR mới; hủy đóng payment đang chờ. Hủy và hoàn tiền là hai nghiệp vụ riêng.

Phiên thử và API AI độc lập không có quyền PMS thật. Quyền ghi cần bật rõ bằng cấu hình. Test dùng database `_test`, giả lập API ngoài. Nghiệm thu dùng nút thanh toán thành công trên Hostami và callback truy cập được từ Hostami.

Hợp đồng: [CSKH](../../../../product_docs/payment-integration-handoff/docs/external-api-cskh.md), [payment](../../../../product_docs/payment-integration-handoff/docs/external-api-payments.md), [OpenAPI](../../../../product_docs/payment-integration-handoff/src/modules/integrations/openapi.json). Migration `015_rules_and_media` thêm đính kèm và ghi chú hệ thống; nhật ký nghiệp vụ và thanh toán cũ được giữ để đối chiếu.

Migration `017_mock_payment_qr` đổi mốc giao ảnh thành `qr_sent_at` và giữ ảnh QR trong lịch sử. Chạy migration trước khi restart. Script `npm run pms:callback:setup` dùng `HOSTAMI_OWNER_TOKEN` và `HOSTAMI_CALLBACK_URL` để đăng ký callback thực sự, lấy signingSecret do Hostami trả và lưu vào cấu hình chat; không tự tạo secret không khớp. Cần cho phép origin webhook trong `PAYMENT_CALLBACK_ALLOWED_ORIGINS` bên Hostami.
