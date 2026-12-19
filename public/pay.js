'use strict';

// 统一支付弹层：结算页与订单详情页共用。
// 支持：微信收款码（人工核销）、微信支付（Native 扫码）、演示支付、支付宝跳转；
// 负责 30 分钟倒计时、支付结果轮询、失败重试与支付成功后的回调。
(function () {
  let active = null;
  let toastTimer = null;

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(cents) {
    return `￥${(Number(cents || 0) / 100).toFixed(2)}`;
  }

  function priceHtml(cents) {
    const parts = (Number(cents || 0) / 100).toFixed(2).split('.');
    return `<span class="price"><span class="price-cur">￥</span><span class="price-int">${parts[0]}</span><span class="price-dec">.${parts[1]}</span></span>`;
  }

  function asset(url) {
    return window.LQShare && window.LQShare.asset ? window.LQShare.asset(url) : url;
  }

  function toast(message) {
    let node = $('.shop-toast');
    if (!node) {
      node = document.createElement('div');
      node.className = 'shop-toast';
      node.setAttribute('role', 'status');
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2500);
  }

  function shellHtml(order) {
    return `
      <div class="pay-dialog" role="dialog" aria-modal="true" aria-labelledby="payTitle">
        <button class="pay-close" type="button" aria-label="关闭支付窗口">×</button>
        <div class="pay-steps" aria-hidden="true"><span class="on"></span><span></span></div>
        <div class="pay-head">
          <span class="pay-eyebrow">订单提交成功</span>
          <h2 id="payTitle">正在发起支付…</h2>
          <div class="pay-meta">
            <span>订单号 ${esc(order.order_no)}</span>
            <span class="pay-countdown">剩余 30:00</span>
          </div>
        </div>
        <div class="pay-amount">${priceHtml(order.total_cents)}</div>
        <div class="pay-body" id="payBody"></div>
        <div class="pay-foot"><button class="pay-later" type="button">暂不支付，稍后查看订单</button></div>
      </div>
    `;
  }

  function setTitle(ctx, title) {
    const node = $('#payTitle', ctx.layer);
    if (node) node.textContent = title;
  }

  function setBody(ctx, html) {
    const body = $('#payBody', ctx.layer);
    if (body) body.innerHTML = html;
    return body;
  }

  function renderLoading(ctx) {
    setTitle(ctx, '正在发起支付…');
    setBody(ctx, '<div class="pay-loading"><span class="spinner"></span>正在为您创建支付订单，请稍候…</div>');
  }

  function renderError(ctx, message) {
    setTitle(ctx, '支付发起失败');
    setBody(ctx, `
      <div class="pay-error">${esc(message || '支付发起失败')}</div>
      <p class="pay-note">订单已创建成功，您可以重新发起支付，或稍后在订单详情页继续支付。</p>
      <button class="btn btn-primary" id="payRetryBtn" type="button">重新发起支付</button>
    `);
    const retry = $('#payRetryBtn', ctx.layer);
    if (retry) retry.addEventListener('click', () => createPayment(ctx));
  }

  function renderWechatQr(ctx, result) {
    setTitle(ctx, '微信扫码付款');
    const body = setBody(ctx, `
      <div class="pay-qr-frame"><img src="${esc(asset(result.qrImage || '/images/wechat-qr-code.jpg'))}" alt="微信收款码"></div>
      <p class="pay-tip">请打开微信「扫一扫」，向商家付款 <strong>${money(ctx.order.total_cents)}</strong></p>
      <div class="pay-status ${ctx.claimed ? 'waiting' : ''}" id="payStatus">${ctx.claimed ? '<span class="spinner"></span>已提交付款信息，等待商家确认收款…' : '付款完成后，请点击下方按钮通知商家确认'}</div>
      <button class="btn btn-primary" id="payClaimBtn" type="button" ${ctx.claimed ? 'disabled' : ''}>${ctx.claimed ? '已提交，等待商家确认' : '我已完成付款'}</button>
      <p class="pay-note">商家确认收款后订单自动变为已支付，本页面会自动跳转</p>
    `);
    const claim = $('#payClaimBtn', body);
    if (claim) claim.addEventListener('click', () => handleClaim(ctx));
    if (ctx.expired) applyExpired(ctx);
  }

  function renderQrNative(ctx, result) {
    setTitle(ctx, '微信扫码支付');
    setBody(ctx, `
      <div class="pay-qr-frame"><img src="${esc(result.qrDataUrl || '')}" alt="微信支付二维码"></div>
      <p class="pay-tip">请使用微信「扫一扫」完成支付 <strong>${money(ctx.order.total_cents)}</strong></p>
      <div class="pay-status waiting" id="payStatus"><span class="spinner"></span>等待支付结果，支付成功后自动跳转…</div>
      <p class="pay-note">二维码有效期内请尽快完成支付；手机端可长按识别二维码，或截图后在微信「扫一扫」中从相册识别。</p>
    `);
  }

  function renderDemo(ctx, result) {
    setTitle(ctx, '演示支付');
    const body = setBody(ctx, `
      <div class="pay-demo-box">${esc(result.message || '当前为演示支付模式，点击下方按钮模拟支付成功')}</div>
      <button class="btn btn-primary" id="payDemoBtn" type="button">确认支付成功</button>
      <p class="pay-note">演示支付仅用于测试下单流程，不会产生真实扣款</p>
    `);
    const button = $('#payDemoBtn', body);
    if (button) {
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        button.innerHTML = '<span class="spinner"></span>确认中…';
        try {
          const response = await fetch('/api/pay/demo/confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderNo: ctx.order.order_no, phone: ctx.phone })
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '支付确认失败');
          if (ctx.closed) return;
          showSuccess(ctx);
        } catch (error) {
          if (ctx.closed) return;
          button.disabled = false;
          button.textContent = '确认支付成功';
          const status = $('.pay-status', ctx.layer);
          if (status) {
            status.className = 'pay-status';
            status.textContent = error.message || '支付确认失败';
          }
          toast(error.message || '支付确认失败');
        }
      });
    }
  }

  function renderRedirect(ctx, result) {
    setTitle(ctx, '支付宝付款');
    setBody(ctx, `
      <div class="pay-status waiting"><span class="spinner"></span>正在前往支付宝完成付款…</div>
      <p class="pay-note">若页面没有自动跳转，请点击下方按钮</p>
      <a class="btn btn-primary" href="${esc(result.payUrl || '#')}">前往支付宝付款</a>
    `);
    setTimeout(() => {
      if (!ctx.closed && result.payUrl) window.location.href = result.payUrl;
    }, 350);
  }

  async function handleClaim(ctx) {
    const button = $('#payClaimBtn', ctx.layer);
    const status = $('#payStatus', ctx.layer);
    if (!button || button.disabled || ctx.claiming || ctx.expired) return;
    ctx.claiming = true;
    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span>提交中…';
    try {
      const response = await fetch('/api/pay/qr/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNo: ctx.order.order_no, phone: ctx.phone })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '提交失败');
      if (ctx.closed) return;
      ctx.claimed = true;
      button.textContent = '已提交，等待商家确认';
      if (status) {
        status.className = 'pay-status waiting';
        status.innerHTML = '<span class="spinner"></span>已提交付款信息，等待商家确认收款…';
      }
      startPolling(ctx);
    } catch (error) {
      if (ctx.closed) return;
      ctx.claiming = false;
      button.disabled = false;
      button.textContent = '我已完成付款';
      toast(error.message || '提交失败');
    }
  }

  function startPolling(ctx) {
    if (ctx.pollTimer || ctx.paid || ctx.closed) return;
    ctx.pollTimer = setInterval(async () => {
      if (ctx.closed || ctx.paid || ctx.polling || ctx.expired) return;
      ctx.polling = true;
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(ctx.order.order_no)}?phone=${encodeURIComponent(ctx.phone)}`);
        if (!response.ok) return;
        const data = await response.json();
        if (ctx.closed) return;
        if (data.order && data.order.payment_status === 'paid') showSuccess(ctx);
      } catch (error) {
        // 轮询期间网络抖动忽略
      } finally {
        ctx.polling = false;
      }
    }, 2500);
  }

  function updateCountdown(ctx) {
    const node = $('.pay-countdown', ctx.layer);
    if (!node || ctx.closed) return;
    if (ctx.paid) {
      node.textContent = '已完成';
      return;
    }
    if (ctx.expired) return;
    if (ctx.seconds <= 0) {
      ctx.expired = true;
      node.textContent = '已超时';
      clearInterval(ctx.countdownTimer);
      ctx.countdownTimer = null;
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
      applyExpired(ctx);
      return;
    }
    const minutes = Math.floor(ctx.seconds / 60);
    const seconds = ctx.seconds % 60;
    node.textContent = `剩余 ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    ctx.seconds -= 1;
  }

  function applyExpired(ctx) {
    const status = $('#payStatus', ctx.layer);
    if (status) {
      status.className = 'pay-status';
      status.textContent = '订单支付已超时，系统将自动取消并归还库存，请重新下单。';
    }
    const claim = $('#payClaimBtn', ctx.layer);
    if (claim) claim.disabled = true;
    const demo = $('#payDemoBtn', ctx.layer);
    if (demo) demo.disabled = true;
  }

  function showSuccess(ctx) {
    if (ctx.paid || ctx.closed) return;
    ctx.paid = true;
    clearInterval(ctx.pollTimer);
    ctx.pollTimer = null;
    clearInterval(ctx.countdownTimer);
    ctx.countdownTimer = null;

    const layer = ctx.layer;
    setTitle(ctx, '支付成功');
    const eyebrow = $('.pay-eyebrow', layer);
    if (eyebrow) eyebrow.textContent = '订单已支付';
    const countdown = $('.pay-countdown', layer);
    if (countdown) {
      countdown.style.color = '#23804a';
      countdown.textContent = '已完成';
    }
    const steps = $('.pay-steps', layer);
    if (steps) steps.innerHTML = '<span class="on"></span><span class="on"></span>';
    const close = $('.pay-close', layer);
    if (close) close.style.visibility = 'hidden';
    const foot = $('.pay-foot', layer);
    if (foot) foot.style.display = 'none';
    setBody(ctx, `
      <div class="pay-success-view">
        <span class="pay-success-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.6 4.6L19 7.5"/></svg>
        </span>
        <h3>支付成功</h3>
        <p>${esc(ctx.order.order_no)} · 实付 ${money(ctx.order.total_cents)}</p>
        <p>正在前往订单详情…</p>
      </div>
    `);

    ctx.successTimer = setTimeout(() => {
      if (ctx.closed) return;
      const callback = ctx.opts.onPaid;
      const order = ctx.order;
      teardown();
      if (typeof callback === 'function') callback(order);
    }, 1100);
  }

  async function createPayment(ctx) {
    renderLoading(ctx);
    try {
      const response = await fetch('/api/pay/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNo: ctx.order.order_no,
          phone: ctx.phone,
          method: ctx.order.payment_method || 'wechat_qr'
        })
      });
      const result = await response.json();
      if (ctx.closed) return;
      if (!response.ok) throw new Error(result.error || '支付发起失败');
      ctx.result = result;
      handleResult(ctx, result);
    } catch (error) {
      if (ctx.closed) return;
      renderError(ctx, error.message || '支付发起失败');
    }
  }

  function handleResult(ctx, result) {
    const mode = result && result.mode;
    if (mode === 'wechat_qr') {
      renderWechatQr(ctx, result);
      startPolling(ctx);
      return;
    }
    if (mode === 'qr') {
      renderQrNative(ctx, result);
      startPolling(ctx);
      return;
    }
    if (mode === 'demo') {
      renderDemo(ctx, result);
      return;
    }
    if (mode === 'redirect') {
      renderRedirect(ctx, result);
      return;
    }
    if (mode === 'paid') {
      showSuccess(ctx);
      return;
    }
    renderError(ctx, (result && result.message) || '暂不支持的支付方式');
  }

  function teardown() {
    const ctx = active;
    if (!ctx) return;
    ctx.closed = true;
    active = null;
    clearInterval(ctx.pollTimer);
    clearInterval(ctx.countdownTimer);
    clearTimeout(ctx.successTimer);
    document.removeEventListener('keydown', ctx.onKeydown);
    if (ctx.layer && ctx.layer.parentNode) ctx.layer.parentNode.removeChild(ctx.layer);
    if (!document.querySelector('.pay-layer') && !document.querySelector('.modal.show') && !document.querySelector('.drawer.show')) {
      document.body.classList.remove('modal-open');
    }
  }

  function closeByUser() {
    const ctx = active;
    if (!ctx || ctx.paid) return;
    const onClose = ctx.opts.onClose;
    const order = ctx.order;
    teardown();
    if (typeof onClose === 'function') onClose(order);
  }

  function open(options) {
    if (active) teardown();
    const opts = options || {};
    const order = opts.order;
    if (!order || !order.order_no) {
      toast('缺少订单信息，无法发起支付');
      return;
    }
    const phone = opts.phone || order.phone || '';
    const layer = document.createElement('div');
    layer.className = 'pay-layer';
    layer.id = 'lqPayLayer';
    layer.innerHTML = shellHtml(order);
    document.body.appendChild(layer);
    document.body.classList.add('modal-open');

    const ctx = {
      order, phone, opts, layer,
      closed: false,
      paid: false,
      expired: false,
      claiming: false,
      polling: false,
      pollTimer: null,
      countdownTimer: null,
      successTimer: null,
      seconds: 30 * 60,
      claimed: order.status === 'awaiting_confirmation',
      result: null,
      onKeydown: null
    };
    active = ctx;

    ctx.onKeydown = (event) => {
      if (event.key === 'Escape') closeByUser();
    };
    document.addEventListener('keydown', ctx.onKeydown);
    layer.addEventListener('click', (event) => {
      if (event.target === layer) closeByUser();
    });
    const closeButton = $('.pay-close', layer);
    if (closeButton) closeButton.addEventListener('click', closeByUser);
    const later = $('.pay-later', layer);
    if (later) later.addEventListener('click', closeByUser);

    updateCountdown(ctx);
    ctx.countdownTimer = setInterval(() => updateCountdown(ctx), 1000);
    createPayment(ctx);
  }

  function close() {
    const ctx = active;
    if (!ctx || ctx.paid) return;
    teardown();
  }

  window.LQPay = { open, close, money, priceHtml, toast };
})();
