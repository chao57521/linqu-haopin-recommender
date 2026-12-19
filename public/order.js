'use strict';

// 订单详情页：状态进度、物流轨迹查询、金额明细、继续支付与确认收货。
(function () {
  const params = new URLSearchParams(window.location.search);
  const orderNo = params.get('orderNo') || '';
  const phone = params.get('phone') || '';
  const fromPaid = params.get('paid') === '1';

  const PAY_LABELS = { wechat_qr: '微信收款码', wechat: '微信支付', alipay: '支付宝', demo: '演示支付' };
  const LOGISTICS_TEXT = { shipped: '已发货', in_transit: '运输中', delivered: '已签收', exception: '派送异常' };

  const ICONS = {
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.6 4.6L19 7.5"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h11v10H3zM14 10h3.6l2.9 3v3.5H14z"/><circle cx="7" cy="17.6" r="1.6"/><circle cx="17.5" cy="17.6" r="1.6"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/></svg>'
  };

  let order = null;
  let tracking = null;
  let trackingBusy = false;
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
    if (url == null || url === '') return url;
    return window.LQShare && window.LQShare.asset ? window.LQShare.asset(url) : url;
  }

  function shareUrl(url) {
    return window.LQShare && window.LQShare.withShare ? window.LQShare.withShare(url) : url;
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

  function formatTime(value) {
    if (!value) return '—';
    const text = String(value).trim();
    const match = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/);
    if (!match) return text;
    try {
      const date = new Date(`${match[1]}T${match[2]}:${match[3] || '00'}Z`);
      if (Number.isNaN(date.getTime())) return text;
      const pad = (number) => String(number).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    } catch (error) {
      return text;
    }
  }

  function statusMeta(current) {
    const map = {
      pending_payment: { label: '等待买家付款', desc: '订单已创建，请在 30 分钟内完成支付，超时订单将自动取消并归还库存。', tone: 'amber', icon: 'clock' },
      awaiting_confirmation: { label: '等待商家确认收款', desc: '已提交付款信息，商家确认收款后订单将自动变为已支付，并尽快为您安排发货。', tone: 'amber', icon: 'clock' },
      paid: { label: '已支付，待发货', desc: '支付成功，商家正在备货，预计 48 小时内从山东临朐仓发出。', tone: 'green', icon: 'check' },
      shipped: { label: '商家已发货', desc: '包裹已发出，可通过下方物流信息跟踪配送进度，收到货后请确认收货。', tone: 'blue', icon: 'truck' },
      completed: { label: '订单已完成', desc: '您已确认收货，感谢支持临朐好品，期待下次光临。', tone: 'green', icon: 'check' },
      cancelled: { label: '订单已取消', desc: '订单已取消，库存已归还。如仍需购买，请重新下单。', tone: 'gray', icon: 'x' },
      refunded: { label: '订单已退款', desc: '订单款项已退回，如有疑问请联系商家处理。', tone: 'gray', icon: 'x' }
    };
    return map[current] || { label: current || '未知状态', desc: '', tone: 'gray', icon: 'box' };
  }

  function stepsHtml(current) {
    if (current.status === 'cancelled' || current.status === 'refunded') return '';
    let level = 0;
    if (current.status === 'pending_payment' || current.status === 'awaiting_confirmation') level = 1;
    if (current.status === 'paid') level = 2;
    if (current.status === 'shipped') level = 3;
    if (current.status === 'completed') level = 4;
    const labels = ['提交订单', '付款', '发货', '收货完成'];
    return `
      <ol class="order-steps" aria-label="订单进度">
        ${labels.map((label, index) => {
          const step = index + 1;
          let cls = '';
          if (step <= level) cls = 'done';
          if (step === level + 1 && level < 4) cls = 'current';
          return `<li class="order-step ${cls}"><i>${step <= level ? '✓' : step}</i>${label}</li>`;
        }).join('')}
      </ol>
    `;
  }

  function normalizeTraces(list) {
    const seen = new Set();
    const result = [];
    (Array.isArray(list) ? list : []).forEach((item) => {
      if (!item) return;
      const time = String(item.time || '');
      const context = String(item.context || '');
      const status = String(item.status || '');
      if (!time && !context && !status) return;
      const key = `${time}|${status}|${context}`;
      if (seen.has(key)) return;
      seen.add(key);
      result.push({ time, status, context });
    });
    result.sort((a, b) => String(b.time).localeCompare(String(a.time)));
    return result;
  }

  function trackingHtml(current) {
    const shipment = current.shipment;
    if (!shipment) {
      if (current.status === 'paid' || current.status === 'awaiting_confirmation') {
        return `
          <section class="o-card">
            <h2>物流信息</h2>
            <div class="tl-empty">商家正在备货中，发货后可在此查看快递公司、运单号与物流轨迹。</div>
          </section>
        `;
      }
      return '';
    }
    const liveStatus = (tracking && tracking.logisticsStatus) || shipment.logistics_status || 'shipped';
    const traces = tracking && !tracking.error ? normalizeTraces(tracking.data) : normalizeTraces(shipment.traces);
    let note = '';
    if (tracking && tracking.error) note = `物流查询暂不可用：${tracking.error}`;
    else if (tracking && !tracking.configured) note = tracking.message || '当前未配置物流查询密钥，展示商家录入的物流信息。';
    else if (tracking && !traces.length) note = tracking.message || '暂无物流轨迹，请稍后再查询。';
    const insurance = shipment.note ? `<div class="tl-note">商家备注：${esc(shipment.note)}</div>` : '';
    return `
      <section class="o-card">
        <h2>物流信息</h2>
        <div class="track-head">
          <div class="track-company">${esc(shipment.companyName || shipment.company || '快递')}<span class="track-badge ${esc(liveStatus)}">${LOGISTICS_TEXT[liveStatus] || '已发货'}</span></div>
          <button class="btn btn-ghost btn-sm" type="button" data-action="track" id="trackBtn">刷新物流</button>
        </div>
        <div class="track-no">
          运单号：<b>${esc(shipment.tracking_no || '—')}</b>
          ${shipment.tracking_no ? `<button class="copy-chip" type="button" data-action="copy" data-copy="${esc(shipment.tracking_no)}">复制</button>` : ''}
          <span style="margin-left:12px">发货时间：${esc(formatTime(shipment.shipped_at))}</span>
        </div>
        ${traces.length
          ? `<div class="timeline-v2">${traces.map((trace, index) => `
              <div class="tl-item ${index === 0 ? 'latest' : ''}">
                <strong>${esc(trace.time || '')}${trace.status ? ` · ${esc(trace.status)}` : ''}</strong>
                ${esc(trace.context || '')}
              </div>
            `).join('')}</div>`
          : '<div class="tl-empty">暂无物流轨迹，商家发货后会自动同步快递信息。</div>'}
        ${note ? `<div class="tl-note">${esc(note)}</div>` : ''}
        ${insurance}
      </section>
    `;
  }

  function actionsHtml(current) {
    const buttons = [];
    if (current.status === 'pending_payment') {
      buttons.push('<button class="btn btn-primary" type="button" data-action="pay">继续支付</button>');
    } else if (current.status === 'awaiting_confirmation' && current.payment_method === 'wechat_qr') {
      buttons.push('<button class="btn btn-primary" type="button" data-action="pay">查看收款码</button>');
    } else if (current.status === 'shipped') {
      buttons.push('<button class="btn btn-primary" type="button" data-action="receive">确认收货</button>');
    }
    buttons.push('<button class="btn btn-ghost" type="button" data-action="reload">刷新订单</button>');
    buttons.push(`<a class="btn btn-ghost" href="${shareUrl('/#products')}">继续逛逛</a>`);
    return `<div class="o-actions">${buttons.join('')}</div>`;
  }

  function renderOrder() {
    const root = $('#orderRoot');
    if (!root || !order) return;
    document.title = `订单 ${order.order_no} - 临朐好品推荐官`;

    const meta = statusMeta(order.status);
    const paymentLabel = PAY_LABELS[order.payment_method] || order.payment_method || '微信收款码';
    const addressRegion = [order.province, order.city === order.province ? '' : order.city, order.district].filter(Boolean).join(' ');
    const itemsHtml = (order.items || []).map((item) => `
      <div class="o-item">
        <img src="${esc(asset(item.image_url || '/images/logo.svg'))}" alt="${esc(item.name_snapshot)}">
        <div>
          <strong>${esc(item.name_snapshot)}</strong>
          <small>${money(item.price_cents)} × ${item.quantity}</small>
        </div>
        <div class="o-item-total">${money(Number(item.price_cents) * Number(item.quantity))}</div>
      </div>
    `).join('');

    const showSuccessBanner = fromPaid && order.payment_status === 'paid' && order.status !== 'cancelled' && order.status !== 'refunded';
    const waitingPayConfirm = fromPaid && order.payment_status !== 'paid' && order.status === 'pending_payment';
    const cancelledNote = order.status === 'cancelled'
      ? '<div class="order-cancelled-note">订单已取消：超时未支付或已退款订单会自动归还库存，您可以选择其他好物重新下单。</div>'
      : '';
    const paidAtMeta = order.paid_at ? `<div>支付时间<strong>${esc(formatTime(order.paid_at))}</strong></div>` : '';

    root.innerHTML = `
      ${showSuccessBanner ? `
        <div class="order-banner">
          ${ICONS.check}
          <span>支付成功！感谢您的购买，我们会尽快为您安排发货。</span>
        </div>
      ` : ''}
      ${waitingPayConfirm ? `
        <div class="order-banner order-banner-pending" id="payConfirmBanner">
          <span class="spinner"></span>
          <span>正在确认支付结果，请稍候……如您已完成付款，订单状态会自动更新。</span>
        </div>
      ` : ''}

      <section class="order-status-card">
        <div class="order-status-top">
          <div class="order-status-main">
            <span class="order-status-icon tone-${meta.tone}">${ICONS[meta.icon] || ICONS.box}</span>
            <div>
              <h1>${esc(meta.label)}</h1>
              <p>${esc(meta.desc)}</p>
            </div>
          </div>
          <div class="order-meta">
            <div>订单号<strong>${esc(order.order_no)}<button class="copy-chip" type="button" data-action="copy" data-copy="${esc(order.order_no)}">复制</button></strong></div>
            <div>下单时间<strong>${esc(formatTime(order.created_at))}</strong></div>
            ${paidAtMeta}
            <div>支付状态<strong>${order.payment_status === 'paid' ? '已支付' : '未支付'}</strong></div>
          </div>
        </div>
        ${stepsHtml(order)}
        ${cancelledNote}
      </section>

      <div class="order-layout">
        <div class="order-col">
          ${trackingHtml(order)}
          <section class="o-card">
            <h2>商品清单</h2>
            ${itemsHtml}
          </section>
          <section class="o-card">
            <h2>收货信息</h2>
            <div class="o-addr-name">${esc(order.customer_name)}<span>${esc(order.phone)}</span></div>
            <p class="o-addr-text">${esc(addressRegion)} ${esc(order.address)}</p>
            ${order.note ? `<div class="o-addr-note">买家备注：${esc(order.note)}</div>` : ''}
          </section>
        </div>
        <aside class="order-col">
          <section class="o-card">
            <h2>金额明细</h2>
            <div class="o-amounts">
              <div><span>商品小计</span><span>${money(order.subtotal_cents)}</span></div>
              <div><span>运费${order.shipping_template_name ? `（${esc(order.shipping_template_name)}）` : ''}</span><span class="${Number(order.shipping_fee_cents) === 0 ? 'free' : ''}">${Number(order.shipping_fee_cents) === 0 ? '免运费' : money(order.shipping_fee_cents)}</span></div>
              <div><span>支付方式</span><span>${esc(paymentLabel)}</span></div>
              <div class="o-total"><span>实付金额</span>${priceHtml(order.total_cents)}</div>
            </div>
          </section>
          <section class="o-card">
            <h2>需要帮助？</h2>
            <div class="o-help">
              订单与下单手机号绑定，可随时在<a href="${shareUrl('/#lookup')}">订单查询</a>中查看进度。<br>
              如商品或配送遇到问题，请保留订单号与下单手机号，联系商家为您处理。
            </div>
          </section>
        </aside>
      </div>

      ${actionsHtml(order)}
    `;
  }

  function renderTrackingOnly() {
    // 完整重绘即可保持逻辑简单，滚动位置保持不变
    const scrollY = window.scrollY;
    renderOrder();
    window.scrollTo(0, scrollY);
  }

  async function loadTracking(silent) {
    if (!order || !order.shipment || trackingBusy) return;
    trackingBusy = true;
    const button = $('#trackBtn');
    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner"></span>查询中…';
    }
    try {
      const response = await fetch(`/api/logistics/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '物流查询失败');
      tracking = data;
    } catch (error) {
      tracking = { error: error.message || '物流查询失败' };
      if (!silent) toast(error.message || '物流查询失败');
    } finally {
      trackingBusy = false;
      renderTrackingOnly();
    }
  }

  let payCheckTimer = null;
  let payCheckAttempts = 0;

  // 支付宝/微信支付完成后跳回订单页，异步通知可能晚几秒到达，短暂自动轮询刷新状态
  function schedulePayConfirmCheck() {
    if (!fromPaid || !order || order.payment_status === 'paid' || order.status !== 'pending_payment') return;
    if (payCheckTimer || payCheckAttempts >= 10) return;
    payCheckTimer = setTimeout(async () => {
      payCheckTimer = null;
      payCheckAttempts += 1;
      await loadOrder(true);
      if (order && order.payment_status === 'paid') {
        toast('支付成功');
        return;
      }
      schedulePayConfirmCheck();
    }, 2500);
  }

  async function loadOrder(silent) {
    if (!orderNo || !phone) {
      $('#orderRoot').innerHTML = `
        <div class="catalog-empty">
          <strong>缺少订单号或手机号</strong>
          <span>请从订单查询入口进入，或支付完成后自动跳转。</span>
          <a class="btn btn-primary btn-sm" href="${shareUrl('/#lookup')}">去订单查询</a>
        </div>
      `;
      return;
    }
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '订单查询失败');
      order = data.order;
      renderOrder();
      if (order.shipment && !tracking) loadTracking(true);
      schedulePayConfirmCheck();
    } catch (error) {
      if (silent) return;
      $('#orderRoot').innerHTML = `
        <div class="catalog-empty">
          <strong>${esc(error.message || '订单查询失败')}</strong>
          <span>请核对订单号与下单手机号是否正确。</span>
          <a class="btn btn-primary btn-sm" href="${shareUrl('/#lookup')}">重新查询</a>
        </div>
      `;
    }
  }

  async function confirmReceive(button) {
    if (!window.confirm('确认已收到货？订单将标记为已完成。')) return;
    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner"></span>处理中…';
    }
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '操作失败');
      toast('已确认收货，感谢您的支持');
      await loadOrder(true);
    } catch (error) {
      toast(error.message || '操作失败');
      if (button) {
        button.disabled = false;
        button.textContent = '确认收货';
      }
    }
  }

  function openPay() {
    if (!order || !window.LQPay) {
      toast('支付组件加载失败，请刷新页面重试');
      return;
    }
    window.LQPay.open({
      order,
      phone,
      onPaid: () => {
        window.location.href = shareUrl(`/order.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(phone)}&paid=1`);
      },
      onClose: () => loadOrder(true)
    });
  }

  function copyText(text) {
    if (!text) return;
    const done = () => toast('已复制到剪贴板');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      done();
    } catch (error) {
      toast('复制失败，请手动选择复制');
    }
  }

  function bindEvents() {
    const root = $('#orderRoot');
    if (!root) return;
    root.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-action]');
      if (!trigger) return;
      const action = trigger.dataset.action;
      if (action === 'copy') {
        copyText(trigger.dataset.copy || '');
        return;
      }
      if (action === 'track') {
        loadTracking(false);
        return;
      }
      if (action === 'receive') {
        confirmReceive(trigger);
        return;
      }
      if (action === 'pay') {
        openPay();
        return;
      }
      if (action === 'reload') {
        trigger.disabled = true;
        trigger.innerHTML = '<span class="spinner"></span>刷新中…';
        loadOrder(true).then(() => toast('订单已刷新'));
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    loadOrder();
  });
})();
