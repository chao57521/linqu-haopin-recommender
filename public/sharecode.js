// 分享链接参数透传：
// 发布后的站点通过 ?sharecode=xxx 访问，网关要求每个请求都带分享码（或已写入的网关 cookie）。
// 在预览面板、新窗口、禁用第三方 cookie 的环境里，子资源请求可能带不上 cookie，
// 这里统一把 sharecode 补到：站内链接、fetch、XMLHttpRequest、动态插入的图片/视频上。
(function () {
  'use strict';

  var STORAGE_KEY = 'lq_sharecode';

  function storageGet() {
    try { return window.sessionStorage.getItem(STORAGE_KEY) || ''; } catch (e) { return ''; }
  }

  function storageSet(value) {
    try { window.sessionStorage.setItem(STORAGE_KEY, value); } catch (e) {}
  }

  function readSharecode() {
    var fromGlobal = typeof window.__LQ_SHARE_CODE__ === 'string' ? window.__LQ_SHARE_CODE__ : '';
    var fromUrl = '';
    try { fromUrl = new URLSearchParams(window.location.search).get('sharecode') || ''; } catch (e) {}
    var code = fromGlobal || fromUrl || storageGet();
    if (code) storageSet(code);
    return code;
  }

  var sharecode = readSharecode();

  function parseSameOrigin(url) {
    try {
      var target = new URL(url, window.location.href);
      if (target.origin !== window.location.origin) return null;
      return target;
    } catch (e) {
      return null;
    }
  }

  function withShare(url) {
    if (!sharecode || !url) return url;
    var target = parseSameOrigin(url);
    if (!target) return url;
    if (!target.searchParams.get('sharecode')) target.searchParams.set('sharecode', sharecode);
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return target.toString();
    return target.pathname + target.search + target.hash;
  }

  // 用于 fetch / XHR / 资源地址：统一返回绝对地址（已补 sharecode）
  function asset(url) {
    if (!sharecode || url == null) return url;
    var s = String(url);
    if (!s || /^(data:|blob:|mailto:|tel:|javascript:|about:)/i.test(s)) return url;
    var target = parseSameOrigin(s);
    if (!target) return url;
    if (!target.searchParams.get('sharecode')) target.searchParams.set('sharecode', sharecode);
    return target.toString();
  }

  window.LQShare = {
    sharecode: sharecode,
    withShare: withShare,
    asset: asset,
    fetchUrl: asset
  };

  // 1) fetch 自动补 sharecode
  if (sharecode && typeof window.fetch === 'function') {
    var nativeFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      try {
        if (typeof input === 'string' || input instanceof URL) {
          input = asset(String(input));
        } else if (input && typeof input === 'object' && input.url) {
          var patched = asset(input.url);
          if (patched !== input.url && typeof Request !== 'undefined') {
            input = new Request(patched, input);
          }
        }
      } catch (e) {}
      return nativeFetch(input, init);
    };
  }

  // 2) XMLHttpRequest 自动补 sharecode
  if (sharecode && window.XMLHttpRequest && XMLHttpRequest.prototype && XMLHttpRequest.prototype.open) {
    var nativeOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      args[1] = asset(url);
      return nativeOpen.apply(this, args);
    };
  }

  // 3) 站内 <a> 点击补 sharecode（含动态渲染出来的链接）
  document.addEventListener('click', function (event) {
    if (!sharecode || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!anchor) return;
    var href = anchor.getAttribute('href');
    if (!href || /^(https?:)?\/\//i.test(href) || href.charAt(0) === '#' || /^(mailto|tel|javascript):/i.test(href)) return;
    if (anchor.hasAttribute('download')) return;
    var next = withShare(href);
    if (next === href) return;
    event.preventDefault();
    if (anchor.target === '_blank') window.open(next, '_blank', 'noopener');
    else window.location.href = next;
  }, true);

  // 4) 动态插入的图片 / 视频 / 音频 / 海报补 sharecode（含 innerHTML 渲染的内容）
  if (sharecode) {
    var MEDIA_SELECTOR = 'img[src],video[src],video[poster],source[src],audio[src]';

    function fixMedia(el) {
      if (!el || el.nodeType !== 1) return;
      ['src', 'poster'].forEach(function (name) {
        if (!el.hasAttribute || !el.hasAttribute(name)) return;
        var value = el.getAttribute(name);
        var next = asset(value);
        if (next && next !== value) el.setAttribute(name, next);
      });
    }

    function fixTree(root) {
      if (!root || root.nodeType !== 1) return;
      fixMedia(root);
      if (root.querySelectorAll) {
        Array.prototype.forEach.call(root.querySelectorAll(MEDIA_SELECTOR), fixMedia);
      }
    }

    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === 'attributes') {
          fixMedia(mutation.target);
          return;
        }
        Array.prototype.forEach.call(mutation.addedNodes || [], fixTree);
      });
    });

    function startObserver() {
      fixTree(document.documentElement);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'poster']
      });
    }

    if (document.documentElement) startObserver();
    else document.addEventListener('DOMContentLoaded', startObserver);
  }
})();
