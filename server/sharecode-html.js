'use strict';

// 发布站点网关要求请求携带 sharecode（首次访问会写 __wb_rsc cookie）。
// 但预览面板、新窗口、受限的第三方 cookie 环境里，子资源请求（CSS/JS/图片/接口）
// 不一定带得上 cookie，网关会直接返回 403，导致二级页面只显示空白或一直“加载中”。
// 这里在服务端把页面里的站内链接与静态资源 URL 统一补上 sharecode，
// 再配合 public/sharecode.js 给 fetch / XHR / 动态图片补参数，实现无 cookie 也能完整加载。

const fs = require('fs');

function sanitizeSharecode(value) {
  if (typeof value !== 'string') return '';
  const code = value.trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(code) ? code : '';
}

function appendSharecode(url, sharecode) {
  if (!url || url.startsWith('//')) return url;
  if (/^(https?:|data:|blob:|mailto:|tel:|javascript:)/i.test(url)) return url;
  if (/[?&]sharecode=/.test(url)) return url;

  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}sharecode=${encodeURIComponent(sharecode)}${hash}`;
}

function renderHtmlWithShare(filePath, rawSharecode) {
  const sharecode = sanitizeSharecode(rawSharecode);
  let html = fs.readFileSync(filePath, 'utf8');
  if (!sharecode) return html;

  // 给 HTML 里写死的站内 href / src 补 sharecode
  html = html.replace(/\b(href|src)="(\/(?!\/)[^"]*)"/g, (match, attr, url) => {
    return `${attr}="${appendSharecode(url, sharecode)}"`;
  });

  // 注入全局分享码，供前端脚本读取
  const inject = `<script>window.__LQ_SHARE_CODE__=${JSON.stringify(sharecode)};</script>`;
  if (html.includes('</head>')) {
    html = html.replace('</head>', `  ${inject}\n</head>`);
  } else {
    html = `${inject}\n${html}`;
  }
  return html;
}

module.exports = { sanitizeSharecode, appendSharecode, renderHtmlWithShare };
