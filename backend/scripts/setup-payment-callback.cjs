const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const backendDirectory = path.resolve(__dirname, '..');
const localPath = path.join(backendDirectory, '.env');
const productionPath = path.join(backendDirectory, '.env.production');
const target = fs.existsSync(productionPath) ? productionPath : localPath;
const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
const settings = { ...(fs.existsSync(localPath) ? dotenv.parse(fs.readFileSync(localPath)) : {}), ...dotenv.parse(current), ...process.env };

async function main() {
  if (!settings.HOSTAMI_OWNER_TOKEN) throw new Error('Cần HOSTAMI_OWNER_TOKEN (JWT chủ nhà/admin Hostami) để đăng ký callback.');
  const listing = new URL(settings.PMS_LISTING_URL || '');
  const match = /^(.*)\/external\/v1\/listings\/([1-9]\d*)\/?$/.exec(listing.pathname);
  if (!match || !settings.PMS_API_KEY) throw new Error('Cần PMS_LISTING_URL và PMS_API_KEY hợp lệ.');
  const callback = settings.HOSTAMI_CALLBACK_URL || (settings.NODE_ENV !== 'production' ?
    `http://127.0.0.1:${settings.PORT || 4100}/webhooks/hostami/payments` : '');
  if (!callback) throw new Error('Cần HOSTAMI_CALLBACK_URL là URL webhook công khai của chat.');
  const endpoint = listing.origin + match[1] + '/listings/' + match[2] + '/integrations';
  async function request(url, method = 'GET', body) {
    const response = await fetch(url, { method, redirect:'error', signal:AbortSignal.timeout(8000),
      headers:{Authorization:`Bearer ${settings.HOSTAMI_OWNER_TOKEN}`,'Content-Type':'application/json'},
      ...(body ? {body:JSON.stringify(body)} : {}) });
    if (!response.ok) throw new Error(`Hostami trả HTTP ${response.status}. Kiểm tra JWT/quyền chủ nhà và PAYMENT_CALLBACK_ALLOWED_ORIGINS.`);
    return response.json();
  }
  const clients = await request(endpoint);
  const matches = clients.items.filter(client => client.keyPrefix === settings.PMS_API_KEY.slice(0,17) && client.enabled);
  if (matches.length !== 1) throw new Error('Không xác định được một integration đang bật khớp PMS_API_KEY của nhà.');
  const registered = await request(endpoint + '/' + matches[0].id + '/payment-callback', 'PUT', {url:callback,enabled:true});
  if (!registered.signingSecret) throw new Error('Hostami chưa trả signingSecret.');
  const entry = 'HOSTAMI_CALLBACK_SECRET=' + registered.signingSecret;
  const updated = /^\s*HOSTAMI_CALLBACK_SECRET\s*=.*$/m.test(current) ? current.replace(/^\s*HOSTAMI_CALLBACK_SECRET\s*=.*$/m,entry) :
    current + (current && !current.endsWith('\n') ? '\n' : '') + entry + '\n';
  fs.writeFileSync(target, updated, {mode:0o600});
  fs.chmodSync(target, 0o600);
  console.log('Đã đăng ký callback trên Hostami và lưu signing secret tương ứng. Restart backend chat để áp dụng.');
}
main().catch(error => { console.error(error.message); process.exitCode=1; });
