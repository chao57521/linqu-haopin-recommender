// 分享链接参数透传：发布后的站点通过 ?sharecode=xxx 访问，
// 站内跳转到二级页面（商品详情、订单页、后台）时若丢失该参数，网关会返回 403「链接不完整」。
// 本脚本统一把 sharecode 带到所有站内链接与脚本跳转上。
(function () {
  var STORAGE_KEY = 'lq_sharecode';

  function readSharecode() {
    try {
      var fromUrl = new URLSearchParams(window.location.search).get('sharecode');
      if (fromUrl) {
        try { window.sessionStorage.setItem(STORAGE_KEY, fromUrl); } catch (e) {}
        return fromUrl;
      }
      try { return window.sessionStorage.getItem(STORAGE_KEY) || ''; } catch (e) { return ''; }
    } catch (e) {
      return '';
    }
  }

  var sharecode = readSharecode();

  function withShare(url) {
    if (!sharecode || !url) return url;
    try {
      var target = new URL(url, window.location.href);
      if (target.origin !== window.location.origin) return url;
      if (!target.searchParams.get('sharecode')) target.searchParams.set('sharecode', sharecode);
      return target.pathname + target.search + target.hash;
    } catch (e) {
      return url;
    }
  }

  window.LQShare = { sharecode: sharecode, withShare: withShare };

  // 统一拦截站内 <a> 点击（含动态渲染出来的链接），补全 sharecode 后再跳转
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
})();
