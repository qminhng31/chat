# Đặc tả hệ thống chatbot

Hệ thống chatbot chăm sóc khách hàng cho khách sạn, gồm một backend dùng chung cho giao diện quản trị và chatbox. Tài liệu này mô tả chức năng hiện có; định hướng sản phẩm đầy đủ nằm trong `product_docs/admin_system.md` và `product_docs/admin_system.pdf`.

## 1. Nền tảng và cách chạy

| Thư mục | Công nghệ và trách nhiệm | Địa chỉ local |
|---|---|---|
| `backend` | Node.js 24+, Express 5, TypeScript, Knex, PostgreSQL; API, xác thực, worker, migration | `http://127.0.0.1:4100` |
| `admin_system` | Angular 21; quản trị, inbox CSKH, cấu hình chatbot | `http://127.0.0.1:4300` |
| `chatbox` | Angular 21; chat của khách và chat trong phiên chạy thử | `http://127.0.0.1:4301` |

Ba ứng dụng dùng npm workspaces, build và chạy độc lập. Hai frontend gọi cùng API qua proxy `/api`. Kiểu dữ liệu công khai và bộ đọc SSE được dùng chung từ `backend/src/modules/*/contracts.ts` và `backend/client/chat-client.ts`.

```bash
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Có thể chạy riêng bằng `npm run dev:backend`, `npm run dev:admin`, `npm run dev:chatbox`. Cấu hình backend nằm trong `backend/.env`; mẫu biến môi trường ở `backend/.env.example`. `ALLOWED_ORIGINS` quy định các frontend được truy cập. `CHATBOX_PUBLIC_URL` là địa chỉ công khai để tạo link chạy thử; mặc định lấy origin cuối của `ALLOWED_ORIGINS`.

PostgreSQL phải chạy trước API. Với môi trường local dùng container `postgres-db` có sẵn, mở Docker Desktop rồi chạy `docker start postgres-db` trước `npm run dev`. Nếu frontend báo `ECONNREFUSED 127.0.0.1:4100`, kiểm tra log backend và `http://127.0.0.1:4100/health`; frontend build xong chưa có nghĩa là API đã sẵn sàng. Backend in địa chỉ database khi kết nối, giới hạn mỗi lần kết nối PostgreSQL trong 5 giây và in nguyên nhân khi khởi động thất bại. Sau khi khắc phục database, chạy lại `npm run dev` (hoặc nhấn Enter trong terminal của `npm run dev:backend` để khởi động lại watcher).

Khi dựng máy mới, cấp kết nối quản trị PostgreSQL qua `ADMIN_DATABASE_URL` rồi chạy `npm run db:setup`. Script cấp phát database và role theo cấu hình; mặc định là `chat`, `chat_test`, `chat_owner` và `chat_app`. Có thể dùng `node backend/scripts/setup-db.cjs --reference-env example_system/backend/.env` để lấy kết nối quản trị của môi trường mẫu mà không sao chép secret ứng dụng.

### Database

- `DB_NAME`: dữ liệu ứng dụng; độc lập với database của `example_system`.
- Database kiểm thử có hậu tố `_test`, cấu hình riêng trong `backend/.env.test`.
- `DB_MIGRATION_USER` và `DB_MIGRATION_PASSWORD` tùy chọn; khi không đặt, migration dùng lại `DB_USER` và `DB_PASSWORD` của API. Với cấu hình tách hai role do `db:setup` tạo, role API không có quyền DDL hoặc sửa/xóa audit. Hướng dẫn VPS dùng một PostgreSQL user `chat` cho cả hai kết nối và chỉ khai báo `DB_USER=chat` cùng `DB_PASSWORD`, giống cách Hostami cấu hình. User này sở hữu database `chat` và có quyền DDL. Migration thu hồi quyền UPDATE/DELETE thông thường trên audit của role API; owner vẫn có quyền cấp lại các quyền này. Tên database/role của môi trường đang có được giữ để tiếp tục dùng dữ liệu hiện tại.
- Migration nằm trong `backend/src/db/migrations`, gồm tài khoản, mã người dùng tự chọn, nhắn tin, tác vụ tài khoản, tiếp quản/AI, thiết lập chatbot và môi trường chạy thử.
- Tài khoản: `users`, `auth_sessions`, `account_verifications`, `auth_rate_limits`, `user_avatars`, `audit_events`.
- Nhắn tin: `chat_visitors`, `conversations`, `messages`, `chat_event_clock`, `conversation_events`, `internal_notes`, `ai_jobs`.
- Cấu hình: `chatbot_settings`, `chatbot_settings_history`, `chatbot_trials`, `chatbot_documents`, `chatbot_document_versions`, `chatbot_assets`.
- Ảnh và tệp đính kèm lưu trong PostgreSQL. Secret nằm trong các file môi trường riêng, không ghi vào tài liệu.

### Tài khoản khởi tạo

| Vai trò | Mã | Email | SĐT | Mật khẩu khởi tạo |
|---|---|---|---|---|
| Admin | `0000` | `admin@chat.local` | `0900000001` | `123` |

Migration `016_initial_admin` khởi tạo một tài khoản Admin, không tạo CSKH mẫu. Nếu mã `0000` đã tồn tại, migration một lần đặt lại mật khẩu thành `123`, kích hoạt quyền Admin và thu hồi phiên cũ. Những lần chạy migration tiếp theo không đặt lại mật khẩu. `db:seed` chỉ bổ sung Admin khi chưa có, giữ nguyên mật khẩu đã đổi.

### Chạy production trên VPS

```bash
cp backend/.env.production.example backend/.env.production
# Điền ALLOWED_ORIGINS và CHATBOX_PUBLIC_URL theo domain HTTPS thực tế.
NG_BUILD_MAX_WORKERS=2 npm run build
npm run db:migrate:production
npm run start:production
```

Production đọc `backend/.env.production` trước rồi lấy các biến còn thiếu từ `backend/.env`; biến do tiến trình cấp có độ ưu tiên cao nhất. `start:production` đặt `NODE_ENV=production` rõ ràng. `DEV_OTP` chỉ điều khiển hiển thị mã ở development/test, không chặn khởi động production. Đăng ký công khai luôn đóng ở production.

Hai frontend gọi `/api` cùng origin. Reverse proxy cần chuyển nguyên `Host`, đặt `X-Forwarded-Proto` theo kết nối HTTPS và `X-Forwarded-For` theo IP khách; cấu hình `TRUST_PROXY=loopback` mặc định chỉ tin proxy local. Có thể đặt danh sách IP/CIDR cụ thể hoặc `false`. API nhận origin của chính request hoặc origin được liệt kê trong `ALLOWED_ORIGINS`, đồng thời vẫn yêu cầu `X-Requested-With: chat` cho thao tác thay đổi.

Khi kết nối Hostami hiện tại, đăng ký URL callback `https://<domain>/webhooks/hostami/payments` trên PMS rồi lấy `signingSecret` được trả về để điền `HOSTAMI_CALLBACK_SECRET`. Mỗi PUT callback trên Hostami tạo secret mới. `pms:callback:setup` chỉ tạo secret cục bộ, không đăng ký hoặc đồng bộ secret vào PMS. Production bật ghi PMS cần đủ `PMS_LISTING_URL`, `PMS_API_KEY`, `HOSTAMI_CALLBACK_SECRET` trước khi khởi động. Webhook vẫn xác minh chữ ký HMAC của raw body, timestamp và listing. Hướng dẫn chạy cùng VPS, cấu hình Nginx/systemd và kết nối PMS nằm trong [deployment-vps.md](backend/docs/deployment-vps.md).

## 2. Tài khoản và quyền truy cập

- Mã người dùng là chuỗi đúng **4 chữ số**, cho phép số 0 đầu. Người đăng ký hoặc Admin tạo CSKH tự chọn mã chưa sử dụng; mã được ràng buộc duy nhất trong DB.
- Đăng nhập bằng mã, email hoặc số điện thoại Việt Nam; đăng xuất và tự khôi phục đăng nhập bằng refresh cookie.
- Đăng ký công khai chỉ mở khi `ALLOW_SIGNUP=true`, xác minh email và SĐT rồi tạo vai trò **AGENT**. Người đăng ký không tự chọn quyền Admin.
- Quên mật khẩu đối chiếu họ tên/email/SĐT, xác minh hai kênh, đặt mật khẩu mới và thu hồi các phiên cũ.
- Menu tài khoản: **Ảnh đại diện → Thông tin cá nhân → Thiết bị đăng nhập → Đổi mật khẩu → Đăng xuất**. Các tác vụ mở bằng dialog; không có tab tài khoản/thiết bị trên sidebar.
- Hồ sơ mặc định chỉ xem, bấm Sửa để đổi họ tên, ngày sinh, giới tính và liên hệ. Đổi email/SĐT cần OTP của kênh đổi; lưu hồ sơ và liên hệ cùng transaction.
- Ảnh đại diện nhận PNG/JPG/WebP tối đa 5 MB ở trình duyệt, chuyển JPEG cạnh dài tối đa 512 px; API nhận nhị phân tối đa 2 MB và chỉ cho chủ tài khoản đọc ảnh.
- Mật khẩu không được rỗng; ngoài yêu cầu có ít nhất một ký tự, không có quy định về độ dài hoặc nội dung: chấp nhận khoảng trắng, Unicode và mật khẩu dài; cho phép dùng lại mật khẩu hiện tại. Phần xác nhận phải khớp khi đăng ký, đổi hoặc đặt lại mật khẩu.
- Đổi mật khẩu yêu cầu mật khẩu hiện tại. Công tắc **Đăng xuất trên các thiết bị còn lại** mặc định tắt mỗi lần mở; chỉ khi bật mới thu hồi các phiên khác, giữ phiên đang dùng. Đổi mật khẩu và thu hồi phiên được thực hiện cùng transaction. Người dùng vẫn có thể xem/đăng xuất từng phiên hoặc tất cả phiên khác ở phần Thiết bị đăng nhập.
- Admin tìm kiếm, tạo, khóa/mở khóa CSKH. Khóa tài khoản thu hồi phiên ngay; mở khóa cần đăng nhập lại.
- Backend kiểm tra vai trò, trạng thái tài khoản và phiên đăng nhập ở từng thao tác. Có giới hạn tần suất, kiểm tra origin/header cho thao tác thay đổi và audit.
- Access token giữ trong bộ nhớ frontend, hạn mặc định 15 phút. Refresh token trong cookie HttpOnly, DB chỉ giữ hash, xoay token mỗi lần refresh; hạn mặc định 14 ngày.
- Bước kiểm tra OTP chấp nhận chuỗi từ 1 đến 64 chữ số bất kỳ cho mỗi kênh, không đối chiếu mã đã sinh. Vẫn kiểm tra đúng phiên, mục đích, chủ tài khoản, thời hạn 10 phút và trạng thái đã sử dụng; phải hoàn tất các kênh cần xác minh. `DEV_OTP=true` chỉ hiển thị mã ở development/test, production không trả mã. Chưa nối dịch vụ gửi email/SMS hoặc MFA.

### Thông báo thao tác

Các thao tác của người dùng trong admin dùng chung thông báo nổi ở góc trên bên phải: nền xanh bạc hà `#eef8f3`, góc vuông, nút × sát góc và đường đếm ngược ở cạnh dưới. Biểu tượng và đường đếm ngược màu xanh khi thành công, đỏ khi lỗi; tự đóng sau 5 giây, không hiện số giây. Thông báo mới thay thông báo trước và tính lại thời gian.

| Nhóm | Thao tác có thông báo |
|---|---|
| Hội thoại | Nhận, tiếp quản, trả hàng đợi, trả bot, kết thúc, gửi tin nhắn, thêm ghi chú nội bộ |
| Nhân viên | Tạo tài khoản, khóa và mở khóa |
| Chatbot và phiên thử | Lưu/hủy thiết lập, tạo phiên, áp dụng và đóng phiên, sao chép link |
| Tài liệu | Tải tệp lên, thêm, cập nhật, gỡ, khôi phục phiên bản và bắt đầu tải tệp về |
| Tài khoản | Đăng nhập/đăng xuất, đăng ký, yêu cầu/xác minh OTP, khôi phục mật khẩu, lưu hồ sơ/ảnh/mật khẩu, đăng xuất thiết bị |

Thông báo xuất hiện khi thao tác có kết quả, giữ được qua chuyển trang và vẫn xem/đóng được khi dialog đang mở. Lỗi tại form vẫn có chi tiết để sửa; tin nhắn gửi lỗi vẫn giữ thao tác gửi lại. Chỉ có một thông báo đang hiển thị cho mỗi trình duyệt.

## 3. Hội thoại, AI và CSKH

### Luồng xử lý

1. Khách mở chatbox, tạo phiên riêng và bắt đầu hội thoại ở chế độ **BOT**. AI trả lời qua API OpenAI; chatbox dùng ba chấm chuyển động trong bong bóng khi chờ trả lời.
2. Khách nhắn chính xác **`nv`** để yêu cầu nhân viên; bỏ qua hoa/thường và khoảng trắng đầu/cuối. Không có nút gặp nhân viên trên chatbox. Hội thoại chuyển **WAITING_HUMAN**, khách vẫn gửi thêm được khi chờ.
3. CSKH nhận hội thoại để chuyển **HUMAN**. Mỗi hội thoại chỉ có một người phụ trách. Chỉ người phụ trách được trả lời và đổi trạng thái; Admin có thể xác nhận **Tiếp quản** để thay người phụ trách. Tài khoản nội bộ có thể thêm ghi chú vào hội thoại đang mở mà không cần nhận hoặc tiếp quản; thêm thành công không hiện thông báo.
4. Người phụ trách có thể **Trả hàng đợi**, **Trả lại bot** hoặc **Kết thúc**. Trả lại bot chỉ xử lý các tin khách gửi tiếp theo. Tiếp quản hoặc đóng hội thoại hủy phản hồi AI đang chờ.
5. Khách có thể bấm **Kết thúc hội thoại** hoặc nhắn chính xác **`kt`**. Lệnh không phân biệt hoa/thường, được lưu một lần và đóng hội thoại cùng transaction, không gọi AI. Hội thoại đã kết thúc khóa ô gửi; khách có thể bắt đầu hội thoại mới.

### Inbox và giao diện

- Hội thoại xuất hiện sau tin đầu tiên hoặc yêu cầu tiếp quản. Thanh phân loại nền xám nhạt gồm năm tab **Tất cả / Chờ / Đã nhận / Chatbot / Đã đóng** trên một hàng. Tab đang chọn có nền trắng, viền mảnh và chữ đậm; không có gạch chân, viền chia ô hoặc badge số. Chờ, Đã nhận và Chatbot hiển thị số lượng dạng `(1)` sau nhãn, kể cả `(0)`. Riêng Chờ có chấm đỏ khi số lượng lớn hơn 0. Nhãn không xuống dòng; thanh cuộn ngang khi số lượng quá dài. Có thể chuyển tab bằng phím mũi tên trái/phải, Home và End. Đã nhận gồm hội thoại đang mở do bất kỳ nhân viên nào phụ trách; Đã đóng gồm hội thoại đã kết thúc; Chờ gồm hội thoại đang chờ nhân viên; Chatbot gồm hội thoại đang mở do chatbot phụ trách. Bộ lọc được giữ khi tải lại hoặc điều hướng tiến/lùi. Khi hội thoại đang mở đổi trạng thái và không còn thuộc tab hiện tại, giao diện tự chuyển sang tab tương ứng, giữ hội thoại, nội dung và bản nháp. Áp dụng cả thay đổi trực tiếp từ hệ thống; tab Tất cả giữ nguyên. Chuyển tab tự động cập nhật URL và không thêm bước lịch sử; thao tác chọn tab hoặc hội thoại khác của người dùng được ưu tiên. Ô tìm kiếm nằm phía trên thanh phân loại, danh sách cuộn tải thêm thay vì chia trang. Tải lịch sử cũ 50 tin/lần.
- Inbox sử dụng toàn bộ vùng nội dung. Trạng thái nằm trong badge nhỏ căn sát mép phải ở danh sách: Chatbot dùng cùng màu tab đang chọn ở sidebar chính (`--shell-active`), chờ tiếp nhận đỏ sẫm `#b42318`, đã tiếp nhận xanh lá, đã kết thúc xám. Header tin nhắn không có badge; màu nền header đổi theo cùng bốn trạng thái, chữ trắng trên nền Chatbot/đỏ/xanh và chữ tối trên nền xám. Badge dùng Oracle Sans/Inter 10px, nét 700, không giãn chữ, viết hoa toàn bộ; cao 18px, góc bo 4px, chữ hạ nhẹ 1px trong khung. Avatar khách luôn giữ màu nền, màu chữ và viền trung tính, không đổi theo màu header. Người phụ trách nằm cạnh mã hội thoại dưới tên khách; header không hiện dòng lý do và thời gian chờ tiếp nhận. Công cụ hội thoại nằm cùng header tên khách; ô trả lời chỉ hiện khi đã nhận hội thoại đang mở.
- Các ô nhập văn bản, mật khẩu và nội dung nhiều dòng không có nút × xóa nhanh. Người dùng sửa hoặc xóa nội dung trực tiếp bằng bàn phím; các nút tìm kiếm, hiện/ẩn mật khẩu và gửi tin vẫn được giữ.
- Cột bên phải có hai tab **Ghi chú** và **Lịch sử trạng thái**, mặc định mở ở cửa sổ từ 1200 px. Màn hình nhỏ tự thu lại và có nút mở; lựa chọn đóng thủ công được nhớ theo tài khoản trong tab trình duyệt. Chuyển tab giữ bản nháp ghi chú. Ghi chú và lịch sử xếp từ cũ đến mới, mỗi lần vào trang hoặc tải lại đều tự cuộn xuống mục mới nhất; vị trí đọc chỉ được nhớ riêng theo hội thoại và tab trong cùng lượt mở trang. Mỗi mục lịch sử có thời điểm (UTC+7), người thực hiện, trạng thái trước/sau, thay đổi người phụ trách và lý do nếu có; tải thêm 50 mục/lần.
- AI và nhân viên cùng nằm bên phải trong admin: AI hiển thị tên **AI chatbot** cho cả tin cũ và mới, nền xanh nhạt `#d6e5e5`; nhân viên nền tối. Trên chatbox, cả hai dùng cùng màu phía trái và không hiện tên người gửi; tin khách ở phía phải. Lời chào in đậm. Header chỉ hiện tên chatbot; bỏ banner phiên thử, danh sách ngôn ngữ, hướng dẫn Enter/Shift + Enter và thời gian/nhãn đã gửi bên ngoài bong bóng. Trạng thái lỗi và gửi lại vẫn hiển thị khi cần.
- Sidebar chính nền than `#1e1e1e`, sát mép trái và tràn hết chiều cao cửa sổ, khung ngoài vuông; icon nét mảnh và mục chọn nền xám bo tròn; chưa có logo. Thu gọn rộng 80 px, mở rộng 212 px; chữ menu 14 px. Tổng quan mặc định mở; Inbox, Cấu hình chatbot và Nhân viên CSKH mặc định thu gọn. Hover hoặc di chuyển focus bàn phím mở tạm, không đẩy nội dung sang phải; rời sidebar sẽ thu lại. Trước khi bấm nút dưới cùng lần đầu, mỗi mục luôn dùng mặc định riêng. Sau lần ghim mở hoặc thu gọn đầu tiên, trạng thái người dùng chọn được dùng chung cho tất cả mục trong phiên hiện tại; các lần bấm tiếp theo cập nhật cùng trạng thái chung. Tải lại trang trở về mặc định. Trên điện thoại dùng menu trượt, có thể đóng bằng nút dưới cùng, Escape hoặc chạm nền ngoài. Header teal nhạt `#d6e5e5` cao 56 px, font Inter. Điều hướng tiến/lùi có lịch sử riêng từng tab.
- Tất cả tài khoản nội bộ được xem hội thoại thật và ghi chú. Hội thoại chạy thử chỉ phục vụ kiểm tra chatbot, tách khỏi inbox và SSE của đội ngũ CSKH.

### Tin nhắn và cập nhật trực tiếp

- Mỗi phiên khách có token/hội thoại riêng, hạn 7 ngày. Trình duyệt lưu phiên để tải lại vẫn giữ lịch sử; DB chỉ lưu hash token. Hai khách không đọc được dữ liệu của nhau.
- Tin tối đa 4.000 ký tự, hiển thị dạng văn bản, hỗ trợ xuống dòng. Có trạng thái đang gửi/đã gửi/lỗi, gửi lại và xóa tin chưa gửi; tin chờ giữ theo tài khoản/hội thoại trong trình duyệt. Đã gửi nghĩa là DB đã lưu, chưa có xác nhận đã đọc.
- `clientMessageId` chống trùng khi gửi lại; cùng mã nhưng nội dung khác bị từ chối. Khóa hàng hội thoại giữ thứ tự sequence khi gửi đồng thời.
- Gửi và tải lịch sử bằng REST; cập nhật mới bằng SSE qua fetch. Tin, trạng thái và sự kiện được lưu cùng transaction; cursor có thứ tự theo commit.
- SSE hỗ trợ phát bù theo cursor, heartbeat và kiểm tra lại quyền. Backend quét sự kiện mỗi 1,5 giây để hỗ trợ nối lại hoặc restart API. Thu hồi phiên/hết hạn sẽ ngắt stream.
- Ghi chú lưu riêng, chống trùng bằng `clientNoteId`, chỉ phát nội bộ. Widget không nhận ghi chú hoặc metadata nội bộ. Thao tác trạng thái dùng `expectedVersion` để ngăn màn hình cũ ghi đè.
- Mọi thay đổi trạng thái/phụ trách từ nhân viên, khách, chatbot hoặc hệ thống được lưu cùng transaction vào `audit_events` với action `CONVERSATION_STATE_CHANGED`; tài khoản API không có quyền sửa/xóa audit. Sự kiện `status-history.created` chỉ phát cho nhân viên. Thao tác bị từ chối hoặc gửi lại không sinh lịch sử trùng. Lịch sử bắt đầu ghi nhận khi tính năng được triển khai, không suy diễn các thay đổi cũ chưa đủ dữ liệu.

### Kết nối AI

- Tích hợp ở `backend/src/modules/conversations/ai.service.ts` dùng OpenAI Responses API với `API_KEY` và `AI_MODEL` trong `backend/.env`. Khóa API chỉ được sử dụng tại backend.
- `POST /api/ai/respond` nhận `{message, history?}`, trả `{provider:'openai', action:'REPLY'|'HANDOFF', text}`. Lệnh chính xác `nv` chuyển CSKH tại ứng dụng, không cần gọi model.
- Worker gửi tối đa 30 tin trước tin đang xử lý, theo đúng thứ tự và chỉ trong hội thoại đó. Nội dung từng tin và câu hỏi hiện tại được giữ nguyên; không rút gọn theo ngân sách token hoặc giới hạn bốn lượt. Tin AI của lượt trước được đặt theo tin nguồn ngay cả khi khách gửi nhanh. Lịch sử gốc trong DB giữ nguyên.
- Không gửi ghi chú nội bộ, tên/ID người dùng, metadata hoặc tin tương lai; bản vận hành và phiên thử tách biệt. Kiểm tra lại trạng thái hội thoại/phiên trước khi gọi để bỏ job đã bị hủy.
- Runtime dùng `system_prompt.txt`, `scenarios.json`, `knowledge.json` trong `backend/resources/chatbot`. Nguồn quy trình là `product_docs/rules.xlsx`, nhập bằng `npm run rules:import`, kiểm tra bằng `npm run rules:check`: 15 QĐ, 22 TH, 7 PS và 2 TT. Mã nguồn/sheet/dòng/SHA-256 đi cùng snapshot. Instructions chứa QĐ và danh mục TH/PS; `get_scenario` nạp toàn bộ các bước. TT do backend xử lý. State giữ bước, dữ kiện, TH tạm dừng và TH kết thúc khi vào PS; giữ dữ kiện hội thoại cũ khi chuyển bộ rules. RAG chỉ tra kiến thức đã duyệt, không trộn quy trình. PMS bị chặn nếu chưa nạp đúng tình huống, thiếu dữ kiện hoặc vượt quyền.
- Độ suy luận, giới hạn token đầu ra và mức chi tiết câu trả lời dùng mặc định của provider/model. Ứng dụng không truyền `reasoning`, `max_output_tokens` hoặc `text.verbosity`. Nếu provider báo không thể hoàn tất do giới hạn hoặc bộ lọc nội dung, chuyển CSKH thay vì gọi lại cùng request.
- Backend ghi log provider/model, response ID, số token đầu vào/đầu ra, cached input, reasoning và số tin lịch sử khi API trả thống kê. Không ghi nội dung tin hoặc API key.
- `AI_TIMEOUT_MS` mặc định 60.000 ms, từ 1.000 đến 120.000 ms. Lease dài hơn timeout 30 giây để tránh hai worker cùng gọi một job còn hiệu lực. Request đặt `store:true` để xem input/output trong OpenAI Platform → Logs → Responses. Lịch sử hội thoại vẫn do ứng dụng quản lý.
- Tin khách ở BOT tạo job bền vững cùng transaction. Lỗi tạm thời thử tối đa ba lần, nghỉ tăng dần và tôn trọng `Retry-After`; lỗi cấu hình/quyền truy cập chuyển CSKH ngay. Chuyển hàng đợi theo giờ trực của đúng môi trường. Nội dung lỗi/khóa API không được phát ra tin nhắn khách.
- Trước khi xuất bản, worker kiểm tra lại phiên, trạng thái hội thoại và lease. Tiếp quản, kết thúc hoặc đóng phiên thử hủy phản hồi đang chờ; chạy lại không tạo tin trùng. Không có câu trả lời cố định thay thế khi API lỗi.

### PMS và QR mock

Chatbot lấy báo giá, xin khách đồng ý phương án rồi tạo hold. Hostami trả QR mock dưới dạng ảnh PNG; chat gửi ảnh đính kèm cùng số tiền và hạn giữ. Nhân viên bấm thanh toán thành công trên Hostami để ghi tiền và gửi callback có chữ ký tới `POST /webhooks/hostami/payments`. Chat lưu inbox chống trùng, đối chiếu payment/hold, chốt booking khi đủ cọc và còn hiệu lực, rồi gửi xác nhận đã nhận tiền kèm kỳ ở, số khách, tổng tiền và số dư. Polling khôi phục khi mất callback; tiền muộn hoặc dữ kiện lệch chuyển nhân viên. Booking cọc 0 có thể UNPAID và vẫn giữ lịch, không thông báo đã nhận tiền. Hủy và hoàn tiền là hai việc riêng. Xem [PMS README](backend/src/modules/pms/README.md); migration `017_mock_payment_qr` lưu ảnh QR và mốc gửi.

TH-7 sửa trực tiếp số khách trong giới hạn, ghi chú và giờ đến dự kiến: gọi API khi đủ dữ kiện, đọc lại rồi báo kết quả, không hỏi xác nhận thêm. Thay đổi cần duyệt hoặc yêu cầu hỗn hợp được ghi chú và chuyển nhân viên ngay; chatbot không tạo booking-request. TT-2 hỗ trợ nhân viên chủ động đồng bộ booking liên kết vào ghi chú, không tự gửi tin hoặc tạo thanh toán.

TH-11 chỉ gọi `send_all_media`, gửi toàn bộ ảnh/video trong thư mục `media` và thư mục con. Tin có đính kèm được lưu cùng message/SSE và hiển thị ở cả chatbox/inbox; endpoint media dùng manifest, không nhận đường dẫn tùy ý và hỗ trợ video Range. `add_internal_note` và handoff lưu ghi chú thật trong inbox. Migration `015_rules_and_media` đã thêm dữ liệu đính kèm và ghi chú hệ thống. Hóa đơn VAT và đặt thêm đêm không cọc khi PMS chưa hỗ trợ được chuyển nhân viên theo rules.

Các kiểm thử tự động dùng fixture riêng, không cần API key thật. Khi đổi `backend/.env`, nạp lại backend để áp dụng cấu hình mới.

## 4. Cấu hình chatbot

Chỉ Admin được chỉnh. `/chatbot` có bốn tab ngang: **Thiết lập**, **Tài liệu**, **Phiên chạy thử**, **Lịch sử thay đổi**. Tab bar nền trắng cao 64 px, tab chọn có gạch chân tối, màn hình nhỏ cuộn ngang theo `design.md`. Nội dung bắt đầu ngay dưới tab bar, không có khối tiêu đề, nhãn trạng thái và mô tả lặp ở phía trên. Bản đang vận hành và phiên thử có cùng giao diện chỉnh sửa; phiên thử có khối thông tin riêng ở đầu trang và khối link chatbox bên dưới.

### Thiết lập

| Trường | Quy tắc |
|---|---|
| Tên chatbot | Bắt buộc, tối đa 80 ký tự |
| Logo | PNG/JPG/WebP tối đa 5 MB ở trình duyệt; chuyển thành WebP thu nhỏ để lưu cấu hình |
| Lời chào | Bắt buộc, tối đa 1.000 ký tự |
| Ngôn ngữ | Ít nhất một: Việt, Anh, Trung, Nhật, Hàn |
| Câu hỏi gợi ý | Tối đa 8 câu, mỗi câu 120 ký tự; không trùng, có thêm/xóa/đổi thứ tự |
| Giờ trực | Bảy ngày trong tuần; bật/tắt ngày, giờ bắt đầu và kết thúc riêng |

- Giờ trực cố định Việt Nam, không có trường múi giờ. Ca có thể qua đêm; bắt đầu bằng kết thúc nghĩa là trực 24 giờ. Mặc định trực cả tuần để có thể tiếp quản bất kỳ lúc nào.
- Trong giờ: yêu cầu chờ kết nối nhân viên. Ngoài giờ: vẫn giữ hàng đợi và thông báo chưa có thời gian phản hồi cụ thể; giờ bắt đầu ca tiếp theo không phải cam kết tiếp quản. Theo cập nhật của chủ nhà, chatbot không hứa mốc phản hồi. Tin khẩn cấp từ AI giữ nguyên số liên hệ, không bị thay bằng thông báo ngoài giờ.
- Thiết lập chia thành năm mục ở sidebar: Nhận diện chatbot, Lời chào, Ngôn ngữ hỗ trợ, Câu hỏi gợi ý và Giờ trực. Chọn mục để hiện nội dung tương ứng; chuyển mục giữ bản nháp. Chatbox dùng bảng màu cố định của giao diện; cấu hình và phiên thử không có tùy chọn màu. Không có phần xem trước chatbox.
- Không có thanh cuối form, thông tin trạng thái lưu/cập nhật, nút Cấu hình mặc định hoặc Hoàn tác. Cặp nút **Hủy thay đổi / Lưu thiết lập** nằm ở cuối sidebar các mục thiết lập, theo thứ tự trái sang phải, chỉ hiện khi có thay đổi. Hủy khôi phục toàn bộ bản nháp về cấu hình đã lưu, bao gồm các mục khác; không gửi thay đổi lên server. Cảnh báo khi rời trang có bản nháp. Lưu bản thật áp dụng trực tiếp; lưu phiên chỉ đổi phiên.
- Lưu thiết lập dùng thông báo chung của admin, áp dụng cho bản thật và phiên chạy thử; thông báo không chiếm chỗ trong nội dung form.
- Lịch sử thay đổi là tab riêng, hiển thị danh sách phiên bản và nội dung chi tiết, có tải thêm và tải lại.
- `expectedRevision` chống ghi đè đồng thời. Lưu không thay đổi không tạo phiên bản thừa. Lịch sử có người, thời điểm, nội dung trước/sau và dấu thay đổi tài liệu.
- Chatbox tải cấu hình đã lưu khi mở hoặc tải lại. Ngôn ngữ hiện là cấu hình/nhãn hỗ trợ; chưa được tự động chuyển thành hướng dẫn cho model.

### Tài liệu

Bốn mục cố định, không có chức năng thêm mục:

1. **Quy tắc xử lý**.
2. **Thông tin chung**.
3. **Các hạng phòng**.
4. **Chính sách, quy định**.

Các mục tài liệu hiển thị trong sidebar dọc, cùng khung với nội dung, mục đang chọn có nền đậm và chữ trắng; màn hình nhỏ dùng ô chọn cùng kiểu. Không hiển thị số lượng. Mỗi mục chứa nhiều nội dung. Mỗi hạng phòng có tên, thông tin và ảnh riêng. Nội dung gồm tiêu đề tối đa 120 ký tự, văn bản tối đa 20.000 ký tự, tối đa 12 tệp. Cần có văn bản hoặc tệp đính kèm.

- Tệp hỗ trợ PDF, TXT, PNG, JPG, WebP, tối đa 10 MB/tệp; backend kiểm tra loại và dấu hiệu định dạng. Chỉ Admin được tải tệp.
- Nút **Thêm tài liệu** dùng chung cho mọi mục, kể cả Các hạng phòng, chỉ nằm ở đầu mục và không lặp trong trạng thái rỗng. Thêm, chỉnh, thay tệp, xem ảnh, tải về, gỡ nội dung; có trạng thái xử lý/lỗi và bản đang sử dụng. Lưu lỗi giữ nguyên bản hiện tại.
- Mỗi lần lưu tạo phiên bản; xem lịch sử và khôi phục thành phiên bản mới. Gỡ nội dung không xóa lịch sử hoặc tệp gốc.
- Tài liệu của từng môi trường được lưu riêng. Bản sao có thể tham chiếu cùng tệp bất biến; chỉnh sửa/thay tệp tạo tham chiếu mới, không thay dữ liệu môi trường khác.
- Hệ thống lưu và quản lý nội dung/tệp; chưa trích xuất PDF, OCR, chia đoạn, embedding hoặc RAG. AI đã gọi API thật nhưng chưa tự tra các tài liệu này; cấu hình kiến thức và nghiệp vụ sẽ được thiết lập tiếp.

### Phiên chạy thử

- Tab **Phiên chạy thử** mở `/chatbot/trials`. Danh sách rỗng hiển thị **Chưa có phiên chạy thử nào**. Nút tạo chỉ nằm ở đầu danh sách, không lặp trong trạng thái rỗng; màn danh sách không có nút quay lại riêng. Tạo phiên yêu cầu tên tối đa 120 ký tự rồi thêm vào danh sách.
- Khi tạo, sao chép toàn bộ thiết lập, giờ trực và tài liệu đang vận hành trong một transaction. Có nhiều phiên đồng thời, mỗi phiên có cấu hình và hội thoại riêng; không đồng bộ ngược/xuôi sau khi tạo.
- Bấm phiên mở `/chatbot/trials/:id`; tab ngoài luôn chọn **Phiên chạy thử**. Thứ tự hiển thị: **Thông tin phiên → Link chatbox → Cấu hình phiên**. Khối thông tin gồm tên, trạng thái, người tạo, thời điểm tạo, hoạt động gần nhất, hạn tự đóng dự kiến và nút Áp dụng cấu hình. Link chatbox có Copy/Mở nằm trong khối riêng bên dưới. Phần cấu hình chỉ có hai tab nội bộ **Thiết lập / Tài liệu**, không có lịch sử thay đổi của phiên. Chuyển tab nội bộ hoặc tải lại vẫn giữ phạm vi phiên, không tạo phiên lồng. Chọn tab ngoài Thiết lập/Tài liệu/Lịch sử chuyển sang bản đang vận hành; bấm tab ngoài Phiên chạy thử để về danh sách. Có link readonly, nút **Copy** và mở chatbox để test chatbot.
- Link dạng `<CHATBOX_PUBLIC_URL>/?trial=<UUID>`. Chatbox giữ giao diện bình thường, hiện tên/thông tin phiên và tải đúng cấu hình của phiên. Mỗi trình duyệt giữ token riêng theo phiên; URL/API không chấp nhận token của môi trường khác.
- Người có link được chat thử với chatbot, không được sửa/áp dụng cấu hình. Phiên thử không có inbox cho nhân viên; API của CSKH từ chối xem, nhận, ghi chú và nhắn thủ công vào hội thoại thử. Inbox/SSE thật không chứa hội thoại thử.
- **Áp dụng cấu hình** yêu cầu lưu bản nháp trước, xác nhận sao chép toàn bộ thiết lập và tài liệu lên bản thật. API kiểm tra revision của cả phiên và bản thật.
- Áp dụng và đóng phiên cùng transaction: thành công mới đóng; lỗi/xung đột giữ nguyên cả hai. Các phiên khác giữ nguyên. Phiên đóng không sửa, áp dụng hoặc chat tiếp được; AI đang chờ bị hủy, SSE báo đóng và chatbox khóa ô gửi.
- Phiên tự đóng sau **30 ngày liên tục** không thay đổi hoặc truy cập giao diện cấu hình/chatbox. Truy cập thực tế tính lại hạn 30 ngày; xem danh sách, heartbeat, polling nền và xử lý AI không gia hạn.
- Worker kiểm tra hết hạn mỗi phút; API từ chối phiên hết hạn ngay, không chờ worker. Đóng do áp dụng (`APPLIED`) hoặc hết hạn (`EXPIRED`) chỉ đổi trạng thái, không xóa lịch sử.
- Danh sách có tên, người/thời điểm tạo, lần hoạt động gần nhất, hạn dự kiến hoặc thời điểm đóng, lý do đóng; tải 20 phiên/trang. Phiên đóng còn hiển thị thông tin, link hết hiệu lực.

## 5. API chính

Mở `http://127.0.0.1:4100/api-docs/` ở development/test để xem danh sách **Method / API**. Mỗi lần mở trang, backend đọc các router đang đăng ký, kể cả router lồng của phiên thử; không phải duy trì danh sách endpoint thủ công. Trang chỉ liệt kê, không có Swagger hoặc chức năng gọi thử. Production không mở trang này.

| Nhóm | API và chức năng |
|---|---|
| Xác thực/tài khoản | `/api/auth/*` (gồm `/api/auth/sessions`), `/api/users/me`, `/api/users/me/avatar`, `/api/admin/users/*` |
| Widget thật | `POST /api/widget/sessions`; `GET /api/widget/conversation`; `POST /api/widget/messages`, `/handoff`, `/close`; `GET /api/widget/events` |
| Inbox | `GET /api/conversations` với `q`, `view`, `before`; `GET /api/conversations/events`; lịch sử/gửi tin `/api/conversations/:id/messages` |
| Tiếp quản/ghi chú/lịch sử | `POST /api/conversations/:id/claim`, `/release`, `/return-to-bot`, `/close`; `GET/POST /api/conversations/:id/notes`; `GET /api/conversations/:id/status-history?before=<id>` |
| Cấu hình thật | `GET /api/chatbot/settings` công khai; `GET/PUT /api/admin/chatbot/settings`; lịch sử `/settings/history` và `/settings/history/:id` |
| Tài liệu | `GET/POST /api/admin/chatbot/documents`; `PUT/DELETE /documents/:id`; `GET /documents/:id/history`; `POST /documents/:id/restore`; upload `POST /documents/assets`, tải `GET /documents/assets/:id` |
| Phiên thử | `GET/POST /api/admin/chatbot/trials`; cấu hình, tài liệu và lịch sử dưới `/api/admin/chatbot/trials/:trialId/*`; `POST /api/admin/chatbot/trials/:trialId/apply` |
| Chatbox thử | `GET /api/trials/:trialId/settings`; cùng API widget dưới `/api/trials/:trialId/widget/*` |
| AI | `POST /api/ai/respond` với `{message, history?}`; cần tài khoản nội bộ |
| Callback thanh toán | `POST /webhooks/hostami/payments`; raw JSON body, `X-Hostami-Event-Id` và chữ ký HMAC `X-Hostami-Signature` |

Các request thay đổi của frontend gửi `X-Requested-With: chat`. API nội bộ dùng bearer access token; widget dùng bearer visitor token của đúng môi trường. Upload tài liệu dùng nhị phân `application/octet-stream`, `X-File-Name` (URI-encoded) và `X-File-Type`.

## 6. Kiểm thử và phạm vi hiện tại

```bash
NG_BUILD_MAX_WORKERS=2 npm run build
NODE_ENV=test npm run db:migrate -w backend
npm test
npm run test:e2e
```

Kiểm thử API kiểm tra tài khoản, quyền, OTP, token, tin nhắn/SSE, thứ tự và chống trùng, tiếp quản, AI worker, giờ trực, tài liệu, sao chép/áp dụng/đóng phiên thử và cách ly dữ liệu. Kiểm thử Chrome chạy các luồng tài khoản, inbox/chatbox, mất mạng/gửi lại, restart API, cấu hình, tài liệu, phiên thử và responsive.

Hai bộ kiểm thử chỉ đặt lại database được chỉ định trong `backend/.env.test` (bắt buộc hậu tố `_test`), không chạy đồng thời. `test:e2e` tự chọn cổng và chạy ba server riêng rồi dọn dẹp; không dừng server đang phát triển. Chrome mặc định ở đường dẫn ứng dụng macOS, có thể đặt `CHROME_PATH`. Ảnh QA lưu tại `/private/tmp/chat-qa/`.

Hệ thống phục vụ một đơn vị, có AI cho chatbox vận hành và phiên thử, quy trình theo scenario, kiến thức theo chủ đề và tích hợp PMS/payment. Phân công tự động, thống kê vận hành đầy đủ, dịch vụ email/SMS và triển khai nhiều khách hàng là các phần tiếp theo. Kiểm thử tự động giả lập API ngoài; kiểm thử toàn luồng QR mock cần Hostami và cấu hình callback. Ứng dụng không có chế độ trả câu mẫu dự phòng.
