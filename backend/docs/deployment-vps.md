# Chạy chatbot cùng VPS với Hostami

Hướng dẫn cho VPS Ubuntu đã chạy Hostami theo tài liệu `/Users/minhnguyen/Desktop/hostami/backend/docs/deployment-vps.md`: Node.js 24+, PostgreSQL, Nginx và Certbot qua snap đã có. Các lệnh bên dưới là hướng dẫn thao tác; chưa được chạy trên VPS.

Nếu cần cập nhật đè cả Chat và Hostami, xóa hai database để làm lại từ đầu và cấp lại API key/callback secret, xem [quy trình deploy lại hai hệ thống](redeploy-chat-hostami.md). Quy trình đó xóa dữ liệu; mục 10 bên dưới dành cho cập nhật giữ dữ liệu.

IP công khai của VPS: `201.18.218.236`. Chạy từng bước và chỉ tiếp tục khi bước trước thành công. Lần cài đầu dùng database `chat` mới, không chuyển database development từ Mac.

## 1. Domain, thư mục và dịch vụ

| Thành phần | Cấu hình |
| --- | --- |
| Quản trị chatbot | `https://accomchatbot.tech` |
| Chatbox khách, link chạy thử | `https://chat.accomchatbot.tech` |
| Backend chatbot | `127.0.0.1:4100`, service `chat`, Linux user `chat` |
| Source chatbot | `/var/www/chat` |
| Database chatbot | `chat`, PostgreSQL user `chat` dùng chung cho migration và backend |
| Cấu hình chatbot | `/var/www/chat/backend/.env.production` |
| PMS hiện có | `https://hostami.accomchatbot.tech`, backend `3000`, service `hostami` |
| File PMS hiện có | `https://files.hostami.accomchatbot.tech`, MinIO `9000` |

Hai hệ thống dùng chung Nginx và PostgreSQL, mỗi hệ thống có database, tài khoản và service riêng. Chatbot lưu ảnh tải lên trong PostgreSQL; ảnh/video giới thiệu lấy từ `/var/www/chat/media`. Không cần thêm MinIO cho chatbot.

Trong DNS zone `accomchatbot.tech`, thêm:

| Loại | Tên | Giá trị |
| --- | --- | --- |
| A | `@` | `201.18.218.236` |
| A | `chat` | `201.18.218.236` |

Giữ các bản ghi `hostami` và `files.hostami` đang chạy. Nếu hai tên mới có AAAA, địa chỉ IPv6 đó cũng cần trỏ đúng VPS. Hai frontend dùng hai hostname vì cả hai đang có base URL `/`.

## 2. Chuẩn bị thư mục và chuyển code

Đăng nhập **VPS**:

```bash
ssh root@201.18.218.236
node --version
command -v node
sudo systemctl status hostami nginx postgresql --no-pager
sudo ss -lntp
```

Xác nhận Node 24+, cổng `4100` đang trống và PMS vẫn hoạt động. Tạo Linux user, thư mục mới:

```bash
id chat || sudo useradd --system --user-group --home-dir /var/www/chat --shell /usr/sbin/nologin chat
sudo install -d -o chat -g chat -m 755 /var/www/chat
```

Trên **Mac**:

```bash
cd /Users/minhnguyen/Desktop/chat
rsync -avz \
  --include='.env.example' --include='.env.production.example' \
  --exclude='node_modules' --exclude='dist' --exclude='.angular' \
  --exclude='.env*' --exclude='.evn*' --exclude='.git' \
  --exclude='.agents' --exclude='.codex' --exclude='.aws' \
  --exclude='example_system' --exclude='.github' --exclude='.DS_Store' \
  --exclude='coverage' --exclude='test-results' --exclude='playwright-report' \
  ./ root@201.18.218.236:/var/www/chat/
```

Đồng bộ cả workspace: `package.json`, lockfile, `backend`, `admin_system`, `chatbox`, `ui`, `media` và tài nguyên chatbot. Không dùng `--delete`. Dependencies và build sẽ được tạo trên VPS.

Trên **VPS**:

```bash
sudo chown -R chat:chat /var/www/chat
cd /var/www/chat
sudo -u chat -H node --version
sudo -u chat -H npm ci --include=dev
sudo -u chat -H env NG_BUILD_MAX_WORKERS=2 npm run build
test -f backend/dist/server.js
test -f admin_system/dist/browser/index.html
test -f chatbox/dist/browser/index.html
```

Hai frontend là file tĩnh do Nginx phục vụ. Chỉ backend cần service Node; cổng dev `4300`/`4301` không dùng trên VPS.

## 3. Tạo database chatbot lần đầu

Dùng PostgreSQL đang có trên VPS. Tạo user và database bằng các lệnh terminal giống hướng dẫn Hostami, với tên `chat`.

Nếu đã có PostgreSQL user `chat` và database `chat` do user này sở hữu, dùng thông tin đó và bỏ qua hai lệnh tạo sau. Nếu mới có user thì chỉ chạy lệnh tạo database.

Nếu chưa có, chạy trực tiếp trong **terminal VPS**:

```bash
sudo -u postgres createuser --pwprompt chat
sudo -u postgres createdb --owner=chat chat
```

Nhập và xác nhận mật khẩu cho PostgreSQL user `chat` khi được hỏi. Cả migration và backend dùng user này với cùng mật khẩu.

Kiểm tra kết nối:

```bash
psql -h 127.0.0.1 -U chat -d chat \
  -c 'SELECT current_database(), current_user;'
```

Nhập mật khẩu PostgreSQL vừa đặt. Kết quả cần có `current_database` và `current_user` đều là `chat`.

Linux user `chat` và PostgreSQL user `chat` là hai tài khoản độc lập, dùng cùng tên cho dễ quản lý. Cấu hình này dùng một PostgreSQL user sở hữu database và các bảng do migration tạo. Không cần chạy `npm run db:setup`, vì script đó dành cho cấu hình tách hai role.

## 4. Điền cấu hình chatbot

Tạo file cấu hình trên **VPS**:

```bash
sudo -u chat -H touch /var/www/chat/backend/.env.production
sudo chmod 600 /var/www/chat/backend/.env.production
sudo -u chat -H nano /var/www/chat/backend/.env.production
```

Điền nội dung sau. Thay các giá trị `DIEN_...` bằng thông tin thật:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=4100
TRUST_PROXY=loopback

DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=chat
DB_USER=chat
DB_PASSWORD="DIEN_MAT_KHAU_POSTGRESQL_CHAT"
DB_POOL_MAX=5

JWT_SECRET="DIEN_SECRET_NGAU_NHIEN_TOI_THIEU_32_KY_TU"
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=14
ALLOWED_ORIGINS=https://accomchatbot.tech,https://chat.accomchatbot.tech
CHATBOX_PUBLIC_URL=https://chat.accomchatbot.tech
DEV_OTP=false
ALLOW_SIGNUP=false

API_KEY="DIEN_OPENAI_API_KEY"
AI_MODEL="DIEN_TEN_MODEL_DUOC_CAP"
AI_TIMEOUT_MS=60000

PMS_LISTING_URL=
PMS_API_KEY=
PMS_SCOPES=availability:read,rates:read,reservations:read,reservations:write,guests:read
PMS_TIMEOUT_MS=8000
PMS_WRITES_ENABLED=false
HOSTAMI_CALLBACK_SECRET=
```

`DB_PASSWORD` điền đúng mật khẩu đã đặt khi chạy `createuser --pwprompt chat` ở bước 3. Migration tự dùng lại `DB_USER` và `DB_PASSWORD`, giống cách Hostami dùng chung kết nối. Khi cập nhật từ bản hướng dẫn cũ, xóa các biến `DB_MIGRATION_USER` và `DB_MIGRATION_PASSWORD` khỏi file cấu hình chatbot nếu đã thêm; kiểm tra cả `.env.production` và `.env` vì production có đọc fallback.

Tạo JWT secret mới cho database mới bằng `openssl rand -hex 48`, rồi điền kết quả vào `JWT_SECRET`. Giữ secret đó khi cập nhật sau này. `API_KEY` và `AI_MODEL` là cấu hình OpenAI mà bạn sử dụng; khóa PMS sẽ được điền ở bước 8.

Ban đầu để ghi PMS tắt và ba biến kết nối PMS trống. Backend có thể khởi động trước để hoàn tất domain/HTTPS. Production đọc `.env.production` trước `.env`; file ở trên đã chứa toàn bộ cấu hình cần thiết.

Chạy migration trên **VPS**, sau khi build đã thành công:

```bash
cd /var/www/chat
sudo -u chat -H npm run db:migrate:production
```

Database mới được áp dụng các migration đến `016_initial_admin`, tạo một admin chatbot mã **`0000`**, mật khẩu **`123`**. Không cần chạy seed; không có CSKH mẫu trên database mới. Mã admin chatbot gồm 4 chữ số, khác mã admin PMS trong tài liệu Hostami.

## 5. Tạo systemd service chatbot

File mẫu có tại `backend/deploy/chat.service`. Mẫu dùng `/usr/bin/node`; xác nhận `command -v node` và kiểm tra `/usr/bin/node --version` trước khi cài. Nếu Node nằm ở đường dẫn khác, sửa `ExecStart` thành đường dẫn Node 24+ mà user `chat` chạy được.

Trên **VPS**:

```bash
/usr/bin/node --version
sudo install -m 644 /var/www/chat/backend/deploy/chat.service /etc/systemd/system/chat.service
sudo systemctl daemon-reload
sudo systemctl enable --now chat
sudo systemctl status chat --no-pager
sudo journalctl -u chat -n 50 --no-pager
curl -f --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:4100/health
```

Health chatbot kiểm tra cả PostgreSQL, trả JSON có `status:ok`, `service:chat-api`, `database:connected`. Nếu chưa đạt bước này, xem log service trước khi cấu hình Nginx.

## 6. Thêm Nginx cho hai domain chatbot

Các file mẫu trong repo:

- `backend/deploy/nginx-chat.conf`: hai server HTTP, mỗi server phục vụ một frontend.
- `backend/deploy/nginx-chat-backend.conf`: proxy `/api/`, `/health` và callback tới cổng `4100`, giữ nguyên đường dẫn và header IP/protocol.

Trên **VPS**, dùng các lệnh sau cho lần cài đầu:

```bash
sudo install -d -m 755 /etc/nginx/snippets
sudo install -m 644 /var/www/chat/backend/deploy/nginx-chat-backend.conf /etc/nginx/snippets/chat-backend.conf
sudo install -m 644 /var/www/chat/backend/deploy/nginx-chat.conf /etc/nginx/sites-available/chat
sudo ln -s /etc/nginx/sites-available/chat /etc/nginx/sites-enabled/chat
sudo nginx -t
sudo systemctl reload nginx
```

Nếu symlink `sites-enabled/chat` đã có thì bỏ qua lệnh tạo symlink. Chỉ reload sau khi `nginx -t` thành công. File site `hostami` hiện có tiếp tục phục vụ hai subdomain PMS.

Proxy dùng `proxy_buffering off` để sự kiện SSE được chuyển tới trình duyệt ngay, timeout đọc 180 giây và giới hạn upload 12 MB. `proxy_pass` không thêm URI phía sau `4100`, nên backend nhận đúng tiền tố `/api/`. [Tài liệu Nginx proxy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html).

Kiểm tra site mới ngay trên **VPS** trước khi có HTTPS:

```bash
curl -f -H 'Host: accomchatbot.tech' http://127.0.0.1/health
curl -f -H 'Host: accomchatbot.tech' http://127.0.0.1/login -o /dev/null
curl -f -H 'Host: chat.accomchatbot.tech' http://127.0.0.1/ -o /dev/null
```

## 7. Cấp HTTPS

Đợi hai bản ghi DNS trỏ đúng VPS, cổng 80/443 truy cập được. Dùng Certbot snap đã có theo tài liệu PMS:

```bash
sudo /snap/bin/certbot --nginx --redirect \
  --cert-name accomchatbot.tech \
  -d accomchatbot.tech \
  -d chat.accomchatbot.tech
sudo nginx -t
sudo /snap/bin/certbot renew --dry-run
```

Lệnh tạo certificate riêng cho hai tên mới. Chỉ cài lại file Nginx HTTP mẫu ở bước 6 khi dựng lần đầu; khi cập nhật code, giữ file Nginx đã được Certbot thêm HTTPS. [Hướng dẫn Certbot cho Nginx](https://certbot.eff.org/instructions?ws=nginx&os=snap).

Kiểm tra:

```bash
curl -f https://accomchatbot.tech/health
curl -f https://chat.accomchatbot.tech/api/health
curl -f https://hostami.accomchatbot.tech/health
curl -f https://files.hostami.accomchatbot.tech/minio/health/live
```

Mở `https://accomchatbot.tech/login`, đăng nhập `0000` / `123`, tải lại trang để kiểm tra refresh cookie qua HTTPS. Mở `https://chat.accomchatbot.tech`, gửi một tin và xác nhận phản hồi AI, sau đó thử nhận hội thoại từ inbox quản trị. Link chạy thử phải dùng `chat.accomchatbot.tech`.

## 8. Kết nối API Hostami

Chọn đúng `listingId` nội bộ Hostami. Dùng API key đã cấp riêng cho nhà với các scope ở bước 4. Nếu đã có khóa đúng nhà và đúng quyền, dùng lại khóa và `clientId` tương ứng.

Nếu cần tạo tích hợp mới, chủ nhà/admin dùng **JWT đăng nhập Hostami** gọi API bên dưới. JWT Hostami và API key external là hai loại thông tin khác nhau. Trên **VPS**, ví dụ với Bash và quyền root:

```bash
umask 077
read -r -p 'Listing ID: ' LISTING_ID
read -r -s -p 'JWT chu nha/admin Hostami: ' HOSTAMI_OWNER_JWT
printf '\n'
curl --fail-with-body --silent --show-error \
  -X POST "https://hostami.accomchatbot.tech/api/listings/${LISTING_ID}/integrations" \
  -H "Authorization: Bearer ${HOSTAMI_OWNER_JWT}" \
  -H 'Content-Type: application/json' \
  --data '{"name":"Accom Chatbot","scopes":["availability:read","rates:read","reservations:read","reservations:write","guests:read"],"rateLimitPerMinute":120}' \
  -o /root/chat-integration.json
```

Response lưu riêng trong `/root/chat-integration.json`, gồm `id` của client và `apiKey` chỉ được hiển thị khi tạo. Dùng editor đọc file này, điền vào `/var/www/chat/backend/.env.production`:

```dotenv
PMS_LISTING_URL=https://hostami.accomchatbot.tech/api/external/v1/listings/DIEN_LISTING_ID
PMS_API_KEY="DIEN_API_KEY_CUA_DUNG_NHA"
PMS_WRITES_ENABLED=false
```

Mặc dù cùng VPS, ví dụ dùng domain HTTPS của PMS để đi qua đúng cấu hình đang vận hành. Không dùng tài khoản/mật khẩu PostgreSQL PMS làm API key.

Kiểm tra chỉ đọc từ **VPS**:

```bash
cd /var/www/chat
sudo -u chat -H env NODE_ENV=production npm run pms:check -w backend
```

Script kiểm tra lịch, giá, báo giá và tìm kỳ ở; không tạo hold/booking. Chỉ tiếp tục khi các kiểm tra báo `ok:true`. `401` cần kiểm tra API key, `403` cần kiểm tra scope/nhà, lỗi báo giá cần kiểm tra lịch giá trong PMS.

## 9. Đăng ký callback thanh toán đúng secret của PMS

Hostami hiện **tự sinh `signingSecret` khi PUT callback**; chatbot cần dùng chính giá trị được trả về. Lệnh `pms:callback:setup` đăng ký callback bằng `HOSTAMI_OWNER_TOKEN`, `HOSTAMI_CALLBACK_URL` và lưu đúng signingSecret Hostami trả về. Có thể dùng script hoặc các bước thủ công dưới đây; mỗi lần đăng ký sẽ đổi secret, cần restart chat sau khi lưu cấu hình.

Trên **VPS**, sửa file của PMS:

```bash
sudo nano /var/www/hostami/backend/.env.payment.local
```

Thêm `https://accomchatbot.tech` vào danh sách `PAYMENT_CALLBACK_ALLOWED_ORIGINS` hiện có, phân cách bằng dấu phẩy. Giữ nguyên các origin khác và `PAYMENT_CALLBACK_ENCRYPTION_KEY` đang sử dụng. Nếu khóa nằm trong `.env`, dùng lại giá trị đó; `.env.payment.local` ghi đè `.env`. Nếu PMS chưa từng có khóa mã hóa callback, tạo một lần bằng `openssl rand -base64 32` và điền kết quả:

```dotenv
PAYMENT_CALLBACK_ENCRYPTION_KEY="KHOA_MA_HOA_HIEN_CO_HOAC_KHOA_MOI_NEU_CHUA_CO"
PAYMENT_CALLBACK_ALLOWED_ORIGINS=https://accomchatbot.tech
```

Ví dụ origin trên áp dụng khi danh sách ban đầu trống. Bảo đảm file thuộc user `hostami`, quyền `600`, rồi restart PMS để nhận cấu hình:

```bash
sudo chown hostami:hostami /var/www/hostami/backend/.env.payment.local
sudo chmod 600 /var/www/hostami/backend/.env.payment.local
sudo systemctl restart hostami
curl -f https://hostami.accomchatbot.tech/health
```

Trong phiên Bash đã có `LISTING_ID`, `HOSTAMI_OWNER_JWT` ở bước 8, nhập đúng client UUID của API key đang sử dụng và đăng ký callback:

```bash
umask 077
read -r -p 'Integration client UUID: ' CLIENT_ID
curl --fail-with-body --silent --show-error \
  -X PUT "https://hostami.accomchatbot.tech/api/listings/${LISTING_ID}/integrations/${CLIENT_ID}/payment-callback" \
  -H "Authorization: Bearer ${HOSTAMI_OWNER_JWT}" \
  -H 'Content-Type: application/json' \
  --data '{"url":"https://accomchatbot.tech/webhooks/hostami/payments","enabled":true}' \
  -o /root/chat-callback.json
```

Dùng editor đọc `signingSecret` trong `/root/chat-callback.json`, chép nguyên giá trị vào cấu hình chatbot. Mỗi lần PUT tạo secret mới; chỉ PUT khi cần và cập nhật receiver theo response mới. Nếu dùng lại API key đã có và mở phiên terminal mới, nhập lại `LISTING_ID` và JWT trước khi chạy lệnh.

```dotenv
HOSTAMI_CALLBACK_SECRET="DIEN_SIGNING_SECRET_HOSTAMI_TRA_VE"
PMS_WRITES_ENABLED=true
```

Restart chatbot:

```bash
sudo systemctl restart chat
sudo systemctl status chat --no-pager
curl -f https://accomchatbot.tech/health
unset HOSTAMI_OWNER_JWT
```

Thử request không có chữ ký để kiểm tra đường dẫn nhận callback:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  -X POST https://accomchatbot.tech/webhooks/hostami/payments \
  -H 'Content-Type: application/json' --data '{}'
```

Kỳ vọng **401**: route đã tới backend và chữ ký sai bị từ chối. `503` cho thấy chưa có callback secret/listing URL. `404`, redirect hoặc HTML cho thấy cần kiểm tra URL và proxy. `401` mới xác minh đường dẫn/chặn chữ ký sai; kiểm thử callback hợp lệ cần thực hiện luồng PMS dưới đây.

Tài liệu PMS hiện tại dùng payment **MOCK**, trả QR mock dạng ảnh PNG. Khi nghiệm thu, dùng nhà/lịch thử và nút **Giả lập thanh toán thành công** trên Hostami; xác nhận callback được nhận, payment được đọc lại và booking đủ điều kiện được xác nhận. Quét QR mock không chuyển tiền; nút thanh toán thành công ghi nhận khoản nhận và phát callback. Đối chiếu `external-api-operations.md` và `external-api-payments.md` trong repo Hostami đang triển khai nếu phiên bản VPS khác phiên bản Mac.

## 10. Cập nhật những lần sau

Trên **Mac**, chạy lại lệnh rsync ở bước 2. Trên **VPS**:

```bash
sudo chown -R chat:chat /var/www/chat
cd /var/www/chat
sudo -u chat -H npm ci --include=dev
sudo -u chat -H env NG_BUILD_MAX_WORKERS=2 npm run build
sudo -u chat -H npm run db:migrate:production
sudo systemctl restart chat
curl -f https://accomchatbot.tech/health
curl -f https://chat.accomchatbot.tech/api/health
```

Giữ `.env.production`, database và secret đang dùng. Không cần cài lại service hoặc Nginx khi chỉ sửa code. Khi sửa Nginx, chạy `sudo nginx -t` rồi `sudo systemctl reload nginx`.

## 11. Log và chẩn đoán

```bash
sudo journalctl -u chat -n 100 --no-pager
sudo journalctl -u chat -f
sudo systemctl status chat hostami nginx --no-pager
```

| Hiện tượng | Kiểm tra |
| --- | --- |
| Backend không khởi động | Log `chat`; Node path; DB credentials; đủ cấu hình PMS nếu bật ghi |
| Nginx 502 | `chat` có chạy không; `curl http://127.0.0.1:4100/health` |
| Nginx 403 file tĩnh | User Nginx cần đọc được file và đi qua `/var/www/chat/.../dist/browser` |
| API 403 nguồn yêu cầu | Domain HTTPS, `ALLOWED_ORIGINS`, `Host`, `X-Forwarded-Proto` và header frontend |
| Refresh đăng nhập không giữ | HTTPS và cookie production; thử tải lại trang sau đăng nhập |
| SSE chậm hoặc ngắt | Proxy buffering, timeout, kết nối trình duyệt và log backend |
| Callback sai chữ ký | Secret lấy từ PUT gần nhất trên PMS, đúng client/listing, đồng hồ VPS và raw body |
| Link chạy thử về localhost | `CHATBOX_PUBLIC_URL=https://chat.accomchatbot.tech`, rồi restart `chat` |

Database chatbot chứa hội thoại, tài khoản và file upload; thư mục `media` chứa ảnh/video giới thiệu. Khi sao lưu hệ thống chatbot, giữ cả database, `media` và file môi trường.
