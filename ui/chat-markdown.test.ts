import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderChatMarkdown } from './chat-markdown';

test('renders the Vietnamese quotation with emphasis, paragraphs and a price list', () => {
  const html = renderChatMarkdown(`Dạ Minh, Nhà xác nhận báo giá kỳ **30/11–2/12/2026** cho 6 người lớn và 2 bé (9, 10 tuổi):

- Tổng 2 đêm: **7.000.000đ**
- Cọc: **3.500.000đ**
- Còn lại sau cọc: **3.500.000đ**

Giá lịch đã gồm vệ sinh; báo giá chưa giữ lịch. Vui lòng nhắn **“Xác nhận”** nhé.`);
  assert.match(html, /<strong>30\/11–2\/12\/2026<\/strong>/);
  assert.match(html, /<strong>7\.000\.000đ<\/strong>/);
  assert.match(html, /<strong>“Xác nhận”<\/strong>/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.ok(!html.includes('**'));
});

test('preserves chat line breaks, escapes and incomplete Markdown', () => {
  assert.match(renderChatMarkdown('Dòng một\nDòng hai'), /Dòng một<br>\n?Dòng hai/);
  assert.match(renderChatMarkdown(String.raw`\*\*nguyên văn\*\*`), /\*\*nguyên văn\*\*/);
  assert.ok(!renderChatMarkdown(String.raw`\*\*nguyên văn\*\*`).includes('<strong>'));
  assert.match(renderChatMarkdown('Chưa đóng **in đậm'), /Chưa đóng \*\*in đậm/);
  assert.equal(renderChatMarkdown(''), '');
});

test('supports headings, nested lists, quotes, code, tables and task lists', () => {
  const html = renderChatMarkdown('# Tiêu đề\n\n*nghiêng* và ~~gạch~~\n\n1. Một\n   - Hai\n\n> Trích dẫn\n\n`<b>`\n\n```html\n<script>alert(1)</script>\n```\n\n| Giá | Đêm |\n| --- | --- |\n| 7 triệu | 2 |\n\n- [x] Đã cọc\n- [ ] Còn lại');
  for (const tag of ['h1', 'em', 'del', 'ol', 'ul', 'blockquote', 'code', 'pre', 'table', 'th', 'td']) {
    assert.match(html, new RegExp(`<${tag}(?:>| )`));
  }
  assert.match(html, /class="chat-markdown-table"/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /☑/);
  assert.match(html, /☐/);
});

test('allows web, email and phone links with escaped attributes and safe new tabs', () => {
  const html = renderChatMarkdown('[Cọc](https://example.test/pay?a=1&b=2 "Thanh toán")\nhttps://example.test\n[Email](mailto:hello@example.test)\n[Gọi](tel:+84901234567)');
  assert.match(html, /href="https:\/\/example\.test\/pay\?a=1&amp;b=2" title="Thanh toán"/);
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer nofollow"/g) || []).length, 4);
  assert.match(html, /href="mailto:hello@example\.test"/);
  assert.match(html, /href="tel:\+84901234567"/);
  const escaped = renderChatMarkdown(`[Link](https://example.test '" onclick="alert(1)')`);
  assert.match(escaped, /title="&quot; onclick=&quot;alert\(1\)"/);
});

test('blocks executable URLs and preserves the link label', () => {
  for (const href of ['javascript:alert%281%29', 'JaVaScRiPt:alert%281%29', 'jav&#x61;script:alert%281%29', 'data:text/html,test', 'vbscript:msgbox%281%29', 'file:///etc/passwd', '//example.test', '/relative']) {
    const html = renderChatMarkdown(`[**Nội dung**](${href})`);
    assert.ok(!html.includes('<a '), href);
    assert.match(html, /<strong>Nội dung<\/strong>/);
  }
});

test('displays raw HTML and image labels without injecting elements or loading images', () => {
  const html = renderChatMarkdown('<img src=x onerror="alert(1)">\n\n<script>alert(2)</script>\n\n<iframe src="https://example.test"></iframe>\n\n![Mô tả](https://example.test/tracker.png)');
  assert.ok(!/<(?:img|script|iframe)\b/i.test(html));
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /Mô tả/);
  assert.ok(!html.includes('tracker.png'));
});
