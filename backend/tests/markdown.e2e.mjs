import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const now = '2026-11-25T12:00:00.000Z';
const user = { id: 1, code: '0000', fullName: 'CSKH', email: 'markdown@example.test', phone: '0900000000', role: 'ADMIN', status: 'ACTIVE', dob: null, gender: null, createdAt: now, avatarUrl: null };
const quotation = `Dạ Minh, Nhà xác nhận báo giá kỳ **30/11–2/12/2026** cho 6 người lớn và 2 bé (9, 10 tuổi):

- Tổng 2 đêm: **7.000.000đ**
- Cọc: **3.500.000đ**
- Còn lại sau cọc: **3.500.000đ**

Giá lịch đã gồm vệ sinh; báo giá chưa giữ lịch. Nếu Bạn đồng ý để Nhà tạo giữ chỗ và gửi link thanh toán cọc, vui lòng nhắn **“Xác nhận”** nhé.`;
const richText = `## Thông tin

*Nghiêng* và ~~gạch~~, \`mã\`.

> Báo giá tham khảo

1. Một
   - Hai

[Thanh toán](https://example.test/pay?a=1&b=2 '" onclick="window.markdownXss=1')

[Không an toàn](javascript:alert%281%29)

<img src=x onerror="window.markdownXss=1">

<script>window.markdownXss=1</script>

![Mô tả ảnh](https://example.test/tracker.png)

\`\`\`html
<script>${'mã dài '.repeat(30)}</script>
\`\`\`

| Loại phòng | Thứ hai | Thứ ba | Thứ tư | Thứ năm | Thứ sáu |
| --- | --- | --- | --- | --- | --- |
| Phòng gia đình | 1.000.000đ | 1.000.000đ | 1.000.000đ | 1.000.000đ | 1.500.000đ |

- [x] Đã cọc
- [ ] Còn lại`;
const pendingBody = '**Xác nhận**\nDòng tiếp theo';
const fixtures = [];
let browser;

function fixture(mode) {
  const directory = path.join(root, mode === 'widget' ? 'chatbox/dist/browser' : 'admin_system/dist/browser');
  const streams = new Set();
  const state = {
    cursor: 0, releaseSend: null, submitted: [],
    conversation: { id: 'markdown', visitorName: 'Minh', status: 'OPEN', mode: 'HUMAN', lastSequence: 4, lastPreview: 'Báo giá', lastMessageAt: now, createdAt: now, revision: 1, stateVersion: 1, assignedUserId: 1, assignedName: user.fullName, waitingSince: null, handoffReason: null, closedAt: null, botPending: false, trialId: null, requestedOutsideHours: false, nextShiftAt: null, handoffNotice: null },
  };
  const message = (id, sequence, senderType, body, clientMessageId = id) => ({ id, conversationId: 'markdown', sequence, clientMessageId, senderType, senderUserId: senderType === 'STAFF' ? 1 : null, senderName: senderType === 'VISITOR' ? 'Minh' : 'Nhà', body, createdAt: now });
  state.messages = [
    message('visitor-1', 1, 'VISITOR', 'Tôi muốn **đặt phòng**.\nDòng thứ hai.'),
    message('staff-2', 2, 'STAFF', '*CSKH* trả lời [Gọi Nhà](tel:+84901234567).'),
    message('bot-3', 3, 'BOT', quotation),
    message('bot-4', 4, 'BOT', richText),
  ];
  state.messages[3].attachments = [
    { id:'fixture-image-1',kind:'image',name:'Nhà Ao.png',mimeType:'image/png',size:68,url:'/api/media/fixture-image-1' },
    { id:'fixture-image-2',kind:'image',name:'Phòng ngủ.png',mimeType:'image/png',size:68,url:'/api/media/fixture-image-2' },
    { id:'fixture-video',kind:'video',name:'Tham quan nhà.mp4',mimeType:'video/mp4',size:10,url:'/api/media/fixture-video' },
  ];
  const json = (res, body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const snapshot = older => ({ conversation: state.conversation, messages: older ? [message('older', 0, 'BOT', '**Tin cũ** vẫn có định dạng')] : state.messages, hasMore: !older, cursor: String(state.cursor) });
  const addMessage = item => {
    state.messages.push(item);
    state.conversation = { ...state.conversation, revision: state.conversation.revision + 1, lastSequence: item.sequence };
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
      if (p === '/api/auth/config') return json(res, { devOtp: false, allowSignup: false, userCodeLength: 4 });
      if (p === '/api/auth/refresh') return json(res, { accessToken: 'test-session', user });
      if (p === '/api/chatbot/settings') return json(res, { settings: { name: 'Nhà', greeting: 'Xin chào', suggestedQuestions: [] } });
      if (p === '/api/widget/sessions') return json(res, { token: 'a'.repeat(96), conversationId: 'markdown', expiresAt: '2099-12-31T00:00:00.000Z' });
      if (p === '/api/widget/events' || p === '/api/conversations/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(': connected\n\n'); streams.add(res); req.on('close', () => streams.delete(res)); return;
      }
      if (p === '/api/conversations') return json(res, { conversations: [state.conversation], total: 1, page: 1, pageSize: 30, nextCursor: null, cursor: String(state.cursor), counts: { all: 1, waiting: 0, accepted: 1, mine: 1, bot: 0, closed: 0 } });
      if (p === '/api/conversations/markdown/notes') return json(res, { notes: [], hasMore: false });
      if (p === '/api/widget/conversation' || (p === '/api/conversations/markdown/messages' && req.method === 'GET')) return json(res, snapshot(url.searchParams.has('before')));
      if (p === '/api/widget/messages' || (p === '/api/conversations/markdown/messages' && req.method === 'POST')) {
        let raw = ''; for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw); state.submitted.push(body);
        if (state.submitted.length === 1) {
          await new Promise(resolve => { state.releaseSend = resolve; });
          return json(res, { message: 'Thử gửi lại tin nhắn' }, 503);
        }
        const item = message('sent', state.conversation.lastSequence + 1, mode === 'widget' ? 'VISITOR' : 'STAFF', body.body, body.clientMessageId);
        addMessage(item); return json(res, { message: item, replayed: false, conversation: state.conversation }, 201);
      }
      if(p.startsWith('/api/media/fixture-image-')){
        res.writeHead(200,{'Content-Type':'image/png'});
        res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1cAAAAASUVORK5CYII=','base64'));return;
      }
      if(p==='/api/media/fixture-video'){res.writeHead(200,{'Content-Type':'video/mp4'});res.end('0123456789');return;}
      if (p.startsWith('/api/')) return json(res, { message: 'Missing fixture: ' + p }, 404);
      let file = path.join(directory, decodeURIComponent(p)), data;
      try { data = await readFile(file); } catch { file = path.join(directory, 'index.html'); data = await readFile(file); }
      res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream' }); res.end(data);
    } catch (error) { json(res, { message: error.message }, 500); }
  });
  state.publish = () => {
    const item = message('live', state.conversation.lastSequence + 1, 'BOT', '**Tin trực tiếp**\nĐã nhận qua SSE');
    addMessage(item);
    const frame = `id: ${++state.cursor}\nevent: message.created\ndata: ${JSON.stringify({ conversation: state.conversation, message: item })}\n\n`;
    for (const stream of streams) stream.write(frame);
  };
  state.server = server;
  state.close = async () => { state.releaseSend?.(); for (const stream of streams) stream.end(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  fixtures.push(state); return state;
}

async function scenario(mode, width) {
  const state = fixture(mode);
  await new Promise(resolve => state.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + state.server.address().port;
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'vi-VN' });
  const page = await context.newPage(), errors = [], remoteImages = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().includes('tracker.png')) remoteImages.push(request.url()); });
  try {
    await page.goto(origin + (mode === 'widget' ? '/' : '/inbox?view=all&conversation=markdown'));
    const quote = page.locator('[data-message-id="bot-3"] .chat-markdown');
    await expect(quote.locator('strong')).toHaveText(['30/11–2/12/2026', '7.000.000đ', '3.500.000đ', '3.500.000đ', '“Xác nhận”']);
    await expect(quote.locator('li')).toHaveCount(3);
    expect(await quote.textContent()).not.toContain('**');
    expect(await quote.evaluate(node => getComputedStyle(node).whiteSpace)).toBe('normal');
    expect(await quote.locator('strong').first().evaluate(node => getComputedStyle(node).fontWeight)).toBe('700');
    expect(await quote.locator('ul').evaluate(node => getComputedStyle(node).listStyleType)).toBe('disc');
    await expect(page.locator('[data-message-id="visitor-1"] strong')).toHaveText('đặt phòng');
    await expect(page.locator('[data-message-id="visitor-1"] br')).toHaveCount(1);
    await expect(page.locator('[data-message-id="staff-2"] em')).toHaveText('CSKH');
    const rich = page.locator('[data-message-id="bot-4"] .chat-markdown');
    await expect(rich.locator('h2')).toHaveText('Thông tin');
    await expect(rich.locator('table tbody tr')).toHaveCount(1);
    await expect(rich.locator('blockquote')).toContainText('Báo giá');
    await expect(rich.locator('a')).toHaveCount(1);
    await expect(rich.locator('a')).toHaveAttribute('href', 'https://example.test/pay?a=1&b=2');
    await expect(rich.locator('a')).toHaveAttribute('target', '_blank');
    await expect(rich.locator('a')).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(rich.locator('a')).toHaveAttribute('title', '" onclick="window.markdownXss=1');
    await expect(rich.locator('img, script, iframe, [onclick], [onerror], a[href^="javascript:"]')).toHaveCount(0);
    await expect(rich.locator('pre code')).toContainText('<script>');
    expect(await rich.locator('pre').evaluate(node => getComputedStyle(node).whiteSpace)).toBe('pre');
    expect(await page.evaluate(() => window.markdownXss)).toBeUndefined();
    expect(remoteImages).toEqual([]);
    const gallery=page.locator('[data-message-id="bot-4"] app-chat-media');
    await expect(gallery.locator('figure')).toHaveCount(3);
    await expect(gallery.locator('img')).toHaveCount(2);
    await expect(gallery.locator('video')).toHaveCount(1);
    await expect(gallery.locator('video')).toHaveAttribute('controls','');
    await expect(gallery.locator('video')).toHaveAttribute('preload','none');
    await gallery.locator('img').first().scrollIntoViewIfNeeded();
    await expect.poll(()=>gallery.locator('img').first().evaluate(img=>img.naturalWidth)).toBe(1);
    if(width===390)await gallery.screenshot({path:`/private/tmp/chat-media-${mode}.png`});

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390) {
      expect(await rich.locator('.chat-markdown-table').evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
      await page.locator('[data-message-id="bot-3"]').screenshot({ path: `/private/tmp/chat-markdown-${mode}.png` });
    }

    await page.getByRole('button', { name: 'Tải tin nhắn cũ hơn', exact: true }).click();
    await expect(page.locator('[data-message-id="older"] strong')).toHaveText('Tin cũ');
    await expect(quote.locator('li')).toHaveCount(3);
    const connection = page.locator(mode === 'widget' ? '.chat-window' : '.inbox');
    await expect(connection).toHaveAttribute('data-connection', 'connected');
    state.publish();
    await expect(page.locator('[data-message-id="live"] strong')).toHaveText('Tin trực tiếp');

    await page.getByRole('textbox', { name: mode === 'widget' ? 'Tin nhắn' : 'Trả lời khách', exact: true }).fill(pendingBody);
    await page.getByRole('button', { name: 'Gửi tin nhắn', exact: true }).click();
    await expect(page.locator('.pending .chat-markdown strong')).toHaveText('Xác nhận');
    await expect.poll(() => typeof state.releaseSend).toBe('function');
    expect(state.submitted[0].body).toBe(pendingBody);
    state.releaseSend();
    await page.getByRole('button', { name: 'Gửi lại', exact: true }).click();
    await expect(page.locator('[data-message-id="sent"] strong')).toHaveText('Xác nhận');
    await expect(page.locator('.pending')).toHaveCount(0);
    expect(state.submitted[1].body).toBe(pendingBody);
    expect(state.submitted[1].clientMessageId).toBe(state.submitted[0].clientMessageId);
    expect(state.messages.find(item => item.id === 'bot-3').body).toBe(quotation);
    expect(errors).toEqual([]);
    console.log(`PASS ${mode} ${width}px: history, live messages, pending/retry, Markdown, complete media gallery and safe rendering`);
  } finally { await context.close(); }
}

try {
  const chrome = process.env.CHROME_PATH || (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
  for (const mode of ['widget', 'admin']) for (const width of [1440, 390]) await scenario(mode, width);
  console.log('4 Markdown/media browser scenarios passed');
} finally {
  await browser?.close();
  for (const state of fixtures) await state.close();
}
