**Deploy đè Chat và Hostami lên VPS, tạo lại database**

Quy trình dành cho VPS `201.18.218.236` đang chạy hai dự án theo các tài liệu deployment hiện có. Các lệnh trong tài liệu chưa được chạy trên VPS. Chạy từng khối theo thứ tự; nếu một lệnh lỗi thì dừng và xử lý trước khi chạy tiếp.

**Bước reset xóa vĩnh viễn cả hai database `chat` và `hostami`: tài khoản, nhà, hội thoại, booking, API key và callback đã đăng ký đều mất.** Theo yêu cầu, quy trình này bỏ qua sao lưu database. File môi trường, Nginx/HTTPS và MinIO hiện có tiếp tục được sử dụng. Reset PostgreSQL không xóa các object đã tải lên MinIO; các liên kết đến chúng trong database cũ sẽ mất.

| Thành phần | Hostami | Chat |
| --- | --- | --- |
| Source | `/var/www/hostami` | `/var/www/chat` |
| Linux user / service | `hostami` | `chat` |
| Database / PostgreSQL user | `hostami` / `hostami` | `chat` / `chat` |
| Cấu hình chính | `backend/.env` | `backend/.env.production` |
| Backend | `127.0.0.1:3000` | `127.0.0.1:4100` |
| Website | `https://hostami.accomchatbot.tech` | `https://accomchatbot.tech` |

Chatbox khách: `https://chat.accomchatbot.tech`. File Hostami: `https://files.hostami.accomchatbot.tech`.

**1. Trên Mac: chuyển source của cả hai dự án**

Hostami:

```bash
cd /Users/minhnguyen/Desktop/hostami
rsync -avz \
  --exclude='node_modules' --exclude='dist' --exclude='.angular' \
  --exclude='.env*' --exclude='.evn*' --exclude='.git' \
  --exclude='.agents' --exclude='.codex' --exclude='.aws' \
  --exclude='.DS_Store' --exclude='coverage' \
  --exclude='test-results' --exclude='playwright-report' \
  backend frontend root@201.18.218.236:/var/www/hostami/
```

Chat:

```bash
cd /Users/minhnguyen/Desktop/chat
rsync -avz \
  --exclude='node_modules' --exclude='dist' --exclude='.angular' \
  --exclude='.env*' --exclude='.evn*' --exclude='.git' \
  --exclude='.agents' --exclude='.codex' --exclude='.aws' \
  --exclude='example_system' --exclude='.github' --exclude='.DS_Store' \
  --exclude='coverage' --exclude='test-results' --exclude='playwright-report' \
  ./ root@201.18.218.236:/var/www/chat/
```

Rsync ghi đè file source trùng tên. Không thêm `--delete`: các file cấu hình trên VPS được dùng lại. Không copy `.env` development từ Mac lên VPS.

**2. Trên VPS: kiểm tra và build**

Đăng nhập rồi mở Bash cho các bước tiếp theo:

```bash
ssh root@201.18.218.236
bash
```

Kiểm tra Node 24+, quyền sở hữu và các dịch vụ hiện có:

```bash
node --version
sudo systemctl status chat hostami nginx postgresql --no-pager
sudo chown -R hostami:hostami /var/www/hostami
sudo chown -R chat:chat /var/www/chat
```

Build Hostami backend và frontend:

```bash
cd /var/www/hostami/backend
sudo -u hostami -H npm ci --include=dev
sudo -u hostami -H npm run build

cd /var/www/hostami/frontend
sudo -u hostami -H npm ci --include=dev
sudo -u hostami -H env NG_BUILD_MAX_WORKERS=2 npm run build
```

Build Chat, gồm backend, admin và chatbox:

```bash
cd /var/www/chat
sudo -u chat -H npm ci --include=dev
sudo -u chat -H env NG_BUILD_MAX_WORKERS=2 npm run build
```

Kiểm tra đủ file trước khi reset database:

```bash
test -f /var/www/hostami/backend/dist/server.js
test -f /var/www/hostami/frontend/dist/frontend/browser/index.html
test -f /var/www/chat/backend/dist/server.js
test -f /var/www/chat/admin_system/dist/browser/index.html
test -f /var/www/chat/chatbox/dist/browser/index.html
```

Hostami frontend cần truy cập `fonts.googleapis.com` khi build. Frontend có thể gián đoạn trong lúc build trực tiếp vào thư mục Nginx đang phục vụ; backend gián đoạn khi dừng để reset.

**3. Trên VPS: kiểm tra cấu hình Hostami và chuẩn bị khóa mã hóa callback**

```bash
sudo -u hostami -H nano /var/www/hostami/backend/.env
```

Kiểm tra file đang có dùng đúng cấu hình sau; điền mật khẩu và MinIO credentials thật đang hoạt động:

```dotenv
NODE_ENV=production
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=hostami
DB_USER=hostami
DB_PASSWORD="MAT_KHAU_POSTGRESQL_HOSTAMI_HIEN_CO"
JWT_SECRET="JWT_SECRET_HOSTAMI_HIEN_CO"
MINIO_ENDPOINT=https://files.hostami.accomchatbot.tech
MINIO_REGION=us-east-1
MINIO_BUCKET=hostami
MINIO_ACCESS_KEY="MINIO_ACCESS_KEY_HIEN_CO"
MINIO_SECRET_KEY="MINIO_SECRET_KEY_HIEN_CO"
```

Các giá trị viết hoa trong dấu ngoặc kép là chỗ cần thay, không chép nguyên vào file. PostgreSQL user và mật khẩu không bị xóa khi reset database; dùng lại đúng mật khẩu hiện có. MinIO dùng credentials đã cấp trên VPS, không tạo ngẫu nhiên hai giá trị này.

Nếu cần JWT secret mới cho database mới, chạy `openssl rand -hex 48`. Mỗi backend dùng một secret riêng; không dùng giá trị này làm API key hay callback secret.

Tạo hoặc sửa cấu hình callback:

```bash
sudo -u hostami -H touch /var/www/hostami/backend/.env.payment.local
sudo -u hostami -H nano /var/www/hostami/backend/.env.payment.local
```

File này chỉ cần hai cấu hình sau:

```dotenv
PAYMENT_CALLBACK_ENCRYPTION_KEY="KHOA_BASE64_32_BYTE"
PAYMENT_CALLBACK_ALLOWED_ORIGINS=https://accomchatbot.tech
```

Dùng lại khóa mã hóa hiện có nếu đã cấu hình. Nếu chưa có, tạo bằng:

```bash
openssl rand -base64 32
```

Chép kết quả vào `PAYMENT_CALLBACK_ENCRYPTION_KEY`. Đây là khóa Hostami dùng để mã hóa secret trong database, **không phải** `HOSTAMI_CALLBACK_SECRET` của Chat. Nếu có các origin khác đang dùng, giữ chúng và thêm `https://accomchatbot.tech`, phân cách bằng dấu phẩy. `.env.payment.local` ghi đè `.env`, nên kiểm tra không có cấu hình DB cũ trong file này.

```bash
sudo chmod 600 /var/www/hostami/backend/.env
sudo chmod 600 /var/www/hostami/backend/.env.payment.local
```

**4. Trên VPS: chuẩn bị cấu hình Chat trước khi reset**

```bash
sudo -u chat -H nano /var/www/chat/backend/.env.production
```

Giữ cấu hình DB, JWT và OpenAI đang sử dụng, kiểm tra các dòng sau:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=4100
TRUST_PROXY=loopback
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=chat
DB_USER=chat
DB_PASSWORD="MAT_KHAU_POSTGRESQL_CHAT_HIEN_CO"
JWT_SECRET="JWT_SECRET_CHAT_HIEN_CO"
ALLOWED_ORIGINS=https://accomchatbot.tech,https://chat.accomchatbot.tech
CHATBOX_PUBLIC_URL=https://chat.accomchatbot.tech
DEV_OTP=false
ALLOW_SIGNUP=false
API_KEY="OPENAI_API_KEY_CUA_BAN"
AI_MODEL="MODEL_DANG_DUOC_CAP_QUYEN_SU_DUNG"

PMS_LISTING_URL=
PMS_API_KEY=
PMS_SCOPES=availability:read,rates:read,reservations:read,reservations:write,guests:read
PMS_TIMEOUT_MS=8000
PMS_WRITES_ENABLED=false
HOSTAMI_CALLBACK_SECRET=
```

Đặt rõ bốn giá trị PMS như trên để bỏ cấu hình tích hợp cũ, vì Hostami sắp được reset. Xóa `DB_MIGRATION_USER` và `DB_MIGRATION_PASSWORD` trong cả `.env.production` lẫn `backend/.env` nếu còn từ hướng dẫn cũ; migration và backend ở quy trình này dùng chung PostgreSQL user `chat`.

`API_KEY` là khóa OpenAI, khác `PMS_API_KEY`. Nếu cần khóa OpenAI mới, mở [trang API keys](https://platform.openai.com/api-keys), chọn đúng project và tạo khóa, rồi lưu vào `API_KEY` trên VPS. Dùng model được project cấp quyền; có thể giữ model đang hoạt động. Xem [hướng dẫn chính thức](https://developers.openai.com/api/docs/quickstart).

```bash
sudo chmod 600 /var/www/chat/backend/.env.production
```

**5. Trên VPS: xóa và tạo lại cả hai database**

Chỉ chạy sau khi build thành công và cấu hình đã đúng. Hai PostgreSQL user `hostami` và `chat` phải có sẵn như bảng đầu tài liệu. Các lệnh `dropdb` sau xóa database, không xóa PostgreSQL user; [`--force` ngắt các kết nối đang có](https://www.postgresql.org/docs/current/app-dropdb.html).

```bash
sudo systemctl stop chat hostami

sudo -u postgres dropdb --if-exists --force hostami
sudo -u postgres createdb --owner=hostami hostami

sudo -u postgres dropdb --if-exists --force chat
sudo -u postgres createdb --owner=chat chat
```

Chạy toàn bộ migration cho database mới:

```bash
cd /var/www/hostami/backend
sudo -u hostami -H env NODE_ENV=production npm run db:migrate -- --env production

cd /var/www/chat
sudo -u chat -H npm run db:migrate:production
```

Khởi động và chờ backend sẵn sàng:

```bash
sudo systemctl start hostami chat

curl -f --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3000/health
curl -f --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:4100/health

curl -f https://hostami.accomchatbot.tech/health
curl -f https://accomchatbot.tech/health
curl -f https://chat.accomchatbot.tech/api/health
curl -f https://files.hostami.accomchatbot.tech/minio/health/live
```

Giữ cấu hình Nginx/HTTPS hiện tại; không cài đè file Nginx HTTP mẫu lên cấu hình đã được Certbot sửa. Health Hostami chỉ kiểm tra HTTP; cần đăng nhập/tạo nhà và kiểm tra log để xác nhận DB hoạt động. Health Chat kiểm tra cả PostgreSQL.

**6. Trên trình duyệt: đăng nhập và tạo lại nhà Hostami**

Migration tạo các tài khoản admin sau trên database mới:

| Hệ thống | Mã đăng nhập | Mật khẩu khởi tạo |
| --- | --- | --- |
| Hostami | `00000` — 5 chữ số | `123` |
| Chat | `0000` — 4 chữ số | `123` |

Đổi mật khẩu sau lần đăng nhập đầu. Nếu đã đổi mật khẩu làm phiên đăng nhập hết hạn, đăng nhập lại trước khi lấy JWT ở bước 7.

Trên Hostami:

1. Mở `https://hostami.accomchatbot.tech/login`, đăng nhập admin.
2. Mở `https://hostami.accomchatbot.tech/admin/listings/add` để thêm nhà.
3. Chọn tài khoản chủ nhà và liên hệ đã tồn tại. Để chạy thử trên database mới, có thể dùng tài khoản admin mã `00000` cho cả hai; nếu dùng chủ nhà khác, đăng ký tài khoản tại `/register` trước rồi nhập mã của tài khoản đó.
4. Điền thông tin nhà, ảnh, giá mặc định đủ 7 ngày trong tuần, số khách, số đêm tối thiểu/tối đa, tỷ lệ cọc booking và cọc lịch. Khi kiểm thử callback, chọn cọc booking lớn hơn 0 và cọc lịch nhỏ hơn cọc booking.
5. Sau khi lưu, mở trang chi tiết. Với URL dạng `/admin/listings/123`, `LISTING_ID` nội bộ là `123`. Dùng số ID này, không dùng tên hay mã hiển thị của nhà.

Giá cần được cấu hình cho hôm nay và các ngày sắp tới để script kiểm tra ở bước 9 chạy được.

**7. Lấy JWT đăng nhập Hostami**

Trong tab trình duyệt đã đăng nhập **Hostami**, mở Developer Tools → Application/Storage → Local Storage → `https://hostami.accomchatbot.tech`, sao chép giá trị `access_token`.

JWT này chỉ dùng để gọi API quản trị cấp khóa và đăng ký callback. Không chép nó vào `PMS_API_KEY`. JWT mặc định hết hạn sau khoảng 15 phút; nếu nhận 401 ở API quản trị, đăng nhập/tải lại trang và lấy token mới.

Trở lại phiên Bash trên VPS, nhập ID nhà và JWT. JWT được nhập ẩn:

```bash
umask 077
read -r -p 'Listing ID noi bo Hostami: ' LISTING_ID
read -r -s -p 'JWT admin/chu nha Hostami: ' HOSTAMI_OWNER_JWT
printf '\n'
```

Giữ phiên Bash này cho bước 8 và 10. Nếu mở terminal mới, nhập lại các biến.

**8. Lấy API key mới của Hostami cho Chat**

```bash
curl --fail-with-body --silent --show-error \
  -X POST "https://hostami.accomchatbot.tech/api/listings/${LISTING_ID}/integrations" \
  -H "Authorization: Bearer ${HOSTAMI_OWNER_JWT}" \
  -H 'Content-Type: application/json' \
  --data '{"name":"Accom Chatbot","scopes":["availability:read","rates:read","reservations:read","reservations:write","guests:read"],"rateLimitPerMinute":120}' \
  -o /root/chat-integration.json
```

Chỉ tiếp tục nếu curl thành công. Mở kết quả:

```bash
nano /root/chat-integration.json
```

Lấy hai trường ở cấp ngoài cùng của JSON:

- `id`: UUID tích hợp, dùng làm `CLIENT_ID` khi đăng ký callback.
- `apiKey`: API key cấp cho nhà này, dùng làm `PMS_API_KEY` của Chat. Khóa chỉ được trả khi tạo/thay khóa; GET không lấy lại được khóa gốc.

Sửa cấu hình Chat:

```bash
sudo -u chat -H nano /var/www/chat/backend/.env.production
```

Cập nhật bằng ID và khóa thật:

```dotenv
PMS_LISTING_URL=https://hostami.accomchatbot.tech/api/external/v1/listings/DIEN_LISTING_ID
PMS_API_KEY="DIEN_API_KEY_VUA_NHAN"
PMS_SCOPES=availability:read,rates:read,reservations:read,reservations:write,guests:read
PMS_WRITES_ENABLED=false
```

**9. Kiểm tra kết nối Chat → Hostami**

```bash
cd /var/www/chat
sudo -u chat -H env NODE_ENV=production npm run pms:check -w backend
```

Script chỉ kiểm tra đọc lịch, giá, báo giá và tìm ngày trống; không tạo hold/booking. Các kiểm tra cần `ok:true`; kiểm tra thêm `missingRates:0` và giá/kỳ ở phù hợp. 401 ở API external: kiểm tra `PMS_API_KEY`. 403: kiểm tra đúng nhà và scopes. Thiếu giá hoặc số đêm không hợp lệ: sửa cấu hình nhà Hostami rồi chạy lại.

**10. Đăng ký callback và lấy signing secret**

Trong phiên Bash đã nhập `LISTING_ID` và `HOSTAMI_OWNER_JWT`, nhập UUID trường `id` ở bước 8:

```bash
read -r -p 'Integration client UUID: ' CLIENT_ID

curl --fail-with-body --silent --show-error \
  -X PUT "https://hostami.accomchatbot.tech/api/listings/${LISTING_ID}/integrations/${CLIENT_ID}/payment-callback" \
  -H "Authorization: Bearer ${HOSTAMI_OWNER_JWT}" \
  -H 'Content-Type: application/json' \
  --data '{"url":"https://accomchatbot.tech/webhooks/hostami/payments","enabled":true}' \
  -o /root/chat-callback.json
```

Chỉ tiếp tục nếu curl thành công:

```bash
nano /root/chat-callback.json
```

Lấy nguyên giá trị `signingSecret` Hostami trả về, sau đó sửa Chat:

```bash
sudo -u chat -H nano /var/www/chat/backend/.env.production
```

```dotenv
HOSTAMI_CALLBACK_SECRET="DIEN_SIGNING_SECRET_HOSTAMI_VUA_TRA_VE"
PMS_WRITES_ENABLED=true
```

Mỗi lần PUT đều tạo secret mới. Nếu PUT lại, cập nhật `HOSTAMI_CALLBACK_SECRET` theo response mới và restart Chat. GET cấu hình callback không trả secret. Không dùng `PAYMENT_CALLBACK_ENCRYPTION_KEY`, JWT secret hay API key thay cho signing secret.

Áp dụng cấu hình mới:

```bash
sudo systemctl restart chat
curl -f --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:4100/health
curl -f https://accomchatbot.tech/health
unset HOSTAMI_OWNER_JWT
```

**11. Kiểm tra callback và luồng đặt phòng**

Gửi request thiếu chữ ký để kiểm tra route:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  -X POST https://accomchatbot.tech/webhooks/hostami/payments \
  -H 'Content-Type: application/json' --data '{}'
```

Kỳ vọng **401**. 503: thiếu cấu hình receiver. 404 hoặc HTML: kiểm tra proxy Nginx. 401 chỉ xác nhận route/chặn chữ ký sai; để kiểm tra callback hợp lệ, cần chạy luồng bên dưới.

Đăng nhập Chat tại `https://accomchatbot.tech/login`, tạo tài khoản/CSKH và cấu hình chatbot mới theo nhu cầu. Database mới chưa có cấu hình chatbot cũ. Lưu thông tin tư vấn và dùng link chạy thử từ trang quản trị để mở đúng chatbot trên `chat.accomchatbot.tech`.

Dùng nhà và ngày thử: gửi tin nhắn hỏi lịch/giá, tạo giữ chỗ và nhận QR. Trên Hostami bấm **Giả lập thanh toán thành công** ở yêu cầu tương ứng, rồi xác nhận Chat nhận callback và báo booking đã được xác nhận. Phiên bản này dùng thanh toán MOCK: quét QR không chuyển tiền; thao tác giả lập ghi nhận khoản nhận thử và phát callback.

Nếu lỗi, xem log:

```bash
sudo systemctl status hostami chat --no-pager
sudo journalctl -u hostami -n 100 --no-pager
sudo journalctl -u chat -n 100 --no-pager
```

**Các khóa cần phân biệt**

| Giá trị | Lấy ở đâu | Dùng ở đâu |
| --- | --- | --- |
| Mật khẩu PostgreSQL | Mật khẩu role hiện có trên VPS | `DB_PASSWORD` của từng backend |
| MinIO access/secret key | Credentials MinIO hiện có trên VPS | `.env` Hostami |
| `JWT_SECRET` | Giữ khóa hiện có, hoặc `openssl rand -hex 48` cho DB mới | Riêng từng backend |
| `API_KEY` | OpenAI Platform → API keys | `.env.production` Chat |
| JWT admin/chủ nhà | `access_token` của phiên đăng nhập Hostami | Header Authorization của API quản trị |
| `PMS_API_KEY` | Response POST tạo integration, trường `apiKey` | `.env.production` Chat |
| `PAYMENT_CALLBACK_ENCRYPTION_KEY` | Khóa hiện có, hoặc `openssl rand -base64 32` nếu chưa có | `.env.payment.local` Hostami |
| `HOSTAMI_CALLBACK_SECRET` | Response PUT callback, trường `signingSecret` | `.env.production` Chat |

Các JSON chứa khóa được lưu trong `/root` với quyền riêng nhờ `umask 077`; không đưa chúng vào source, ảnh chụp hay log công khai.
