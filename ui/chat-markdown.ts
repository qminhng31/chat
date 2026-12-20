import { Marked, Renderer } from 'marked';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    // Chat content may contain HTML examples, but cannot supply its own elements.
    html({ text }) { return escapeHtml(text); },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      try {
        if (!['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(href).protocol)) return label;
      } catch { return label; }
      const titleAttribute = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(href)}"${titleAttribute} target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
    },
    // Keep image descriptions without loading arbitrary remote resources.
    image({ text }) { return escapeHtml(text); },
    checkbox({ checked }) { return checked ? '☑ ' : '☐ '; },
    table(token) {
      return `<div class="chat-markdown-table">${Renderer.prototype.table.call(this, token)}</div>`;
    },
  },
});

/** Returns untrusted HTML; bind through Angular's normal [innerHTML] sanitization. */
export function renderChatMarkdown(source: string): string {
  return markdown.parse(source, { async: false });
}
