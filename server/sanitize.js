'use strict';

// 商品详情富文本白名单过滤：保留排版标签，去掉脚本、事件、危险协议。
const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'h2', 'h3', 'h4',
  'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'img', 'a', 'hr',
  'figure', 'figcaption'
]);
const ALLOWED_ATTRS = new Set(['href', 'src', 'alt', 'title']);
const DROP_BLOCK = /<\s*(script|style|iframe|object|embed|form|input|button|textarea|select|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DROP_SINGLE = /<\s*(script|style|iframe|object|embed|form|input|button|textarea|select|svg|math)\b[^>]*\/?\s*>/gi;

function escapeText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function plainTextToHtml(text) {
  return String(text)
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeText(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function sanitizeHtml(input) {
  let html = String(input == null ? '' : input).trim();
  if (!html) return '';

  // 纯文本（老数据）转成段落，避免被当成 HTML 解析
  if (!/<[a-zA-Z/][^>]*>/.test(html)) return plainTextToHtml(html);

  html = html.replace(DROP_BLOCK, '').replace(DROP_SINGLE, '');
  html = html.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  html = html.replace(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (match, slash, rawTag, rawAttrs) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    let attrs = '';
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g;
    let found;
    while ((found = attrRe.exec(rawAttrs || '')) !== null) {
      const name = found[1].toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) continue;
      const value = found[2] != null ? found[2] : (found[3] != null ? found[3] : found[4]);
      if (/^(javascript|data|vbscript):/i.test(String(value).trim())) continue;
      attrs += ` ${name}="${escapeAttr(value)}"`;
    }
    return `<${slash}${tag}${attrs}>`;
  });

  return html.trim();
}

module.exports = { sanitizeHtml };
