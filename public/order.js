'use strict';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const orderNo = params.get('orderNo') || '';
const phone = params.get('phone') || '';

function money(cents) {
  return `￥${(Number(cents || 0) / 100).toFixed(2)}`;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusLabel(status) {
  return {
    pending_payment: '待支付',
    awaiting_confirmation: '待商家核销',
    paid: '已支付，待发货',
    shipped: '已发货',
    completed: '已完成',
    cancelled: '已取消'
  }[status] || status;
}

const LOGISTICS_TEXT = {
  shipped: '已发货',
  in_transit: '运输中',
  delivered: '已签收',
  exception: '派送异常'
};

function toast(message) {
  const node = document.createElement('div');
  node.className = 'notice';
  node.style.cssText = 'position:fixed;right:24px;top:24px;z-index:100;max-width:360px;box-shadow:0 12px 30px rgba(0,0,0,.15)';
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 2800);
}

function renderOrder(order) {
  $('#orderSubtitle').textContent = `订单号 ${order.order_no} · 下单时间 ${order.created_at}`;
  const items = order.items.map((item) => `
    <div class="order-line">
      <span>${escapeHtml(item.name_snapshot)} × ${item.quantity}</span>
      <strong>${money(item.price_cents * item.quantity)}</strong>
    </div>
  `).join('');

  const shipment = order.shipment;
  const logisticsBlock = shipment ? `
    <div class="order-summary">
      <div class="order-line"><span>快递公司</span><strong>${escapeHtml(shipment.companyName || shipment.company)}</strong></div>
      <div class="order-line"><span>运单号</span><strong>${escapeHtml(shipment.tracking_no)}</strong></div>
      <div class="order-line"><span>物流状态</span><span class="logistics-tag ${escapeHtml(shipment.logistics_status || 'shipped')}">${LOGISTICS_TEXT[shipment.logistics_status] || '已发货'}</span></div>
      <div class="order-line"><span>发货时间</span><span>${escapeHtml(shipment.shipped_at)}</span></div>
      ${shipment.note ? `<div class="order-line"><span>商家备注</span><span>${escapeHtml(shipment.note)}</span></div>` : ''}
      <button class="btn btn-ghost btn-small" id="trackButton" type="button" style="margin-top:12px">刷新物流轨迹</button>
      <div id="trackingResult">
        ${(shipment.traces || []).length ? `
          <div class="timeline" style="margin-top:12px">
            ${shipment.traces.map((t) => `
              <div class="timeline-item"><strong>${escapeHtml(t.time)} ${escapeHtml(t.status || '')}</strong>${escapeHtml(t.context)}</div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    </div>
  ` : '';

  const receiveBlock = order.status === 'shipped' ? `
    <div class="order-summary">
      <div class="notice">已收到货并确认无误？确认后订单将完成。</div>
      <button class="btn btn-primary" id="receiveButton" type="button" style="margin-top:12px">确认收货</button>
    </div>
  ` : '';

  $('#orderRoot').innerHTML = `
    <div class="order-summary">
      <div class="order-line"><span>订单状态</span><span class="status-pill ${escapeHtml(order.status)}">${statusLabel(order.status)}</span></div>
      <div class="order-line"><span>支付状态</span><strong>${order.payment_status === 'paid' ? '已支付' : '未支付'}</strong></div>
      <div class="order-line"><span>收货人</span><strong>${escapeHtml(order.customer_name)} ${escapeHtml(order.phone)}</strong></div>
      <div class="order-line"><span>收货地址</span><span>${escapeHtml(order.province)} ${escapeHtml(order.city)} ${escapeHtml(order.district)} ${escapeHtml(order.address)}</span></div>
      ${order.note ? `<div class="order-line"><span>备注</span><span>${escapeHtml(order.note)}</span></div>` : ''}
    </div>
    <div class="order-summary"><strong>商品清单</strong>${items}
      <div class="order-line"><span>商品小计</span><span>${money(order.subtotal_cents)}</span></div>
      <div class="order-line"><span>运费${order.shipping_template_name ? `（${escapeHtml(order.shipping_template_name)}）` : ''}</span><span>${order.shipping_fee_cents === 0 ? '免运费' : money(order.shipping_fee_cents)}</span></div>
      <div class="order-line"><span>实付金额</span><strong style="color:var(--red);font-size:20px">${money(order.total_cents)}</strong></div>
    </div>
    ${logisticsBlock}
    ${receiveBlock}
    <a class="btn btn-primary" href="/">继续逛逛</a>
  `;

  const receiveButton = $('#receiveButton');
  if (receiveButton) {
    receiveButton.addEventListener('click', async () => {
      if (!window.confirm('确认已收到货？订单将标记为已完成。')) return;
      receiveButton.disabled = true;
      receiveButton.textContent = '处理中...';
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}/receive`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '操作失败');
        await loadOrder();
      } catch (error) {
        toast(error.message);
        receiveButton.disabled = false;
        receiveButton.textContent = '确认收货';
      }
    });
  }

  const trackButton = $('#trackButton');
  if (trackButton) {
    trackButton.addEventListener('click', async () => {
      trackButton.disabled = true;
      trackButton.textContent = '查询中...';
      try {
        const response = await fetch(`/api/logistics/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '物流查询失败');
        const traces = Array.isArray(data.data) ? data.data : [];
        $('#trackingResult').innerHTML = `
          <div class="notice" style="margin-top:12px">${escapeHtml(data.message || (traces.length ? '最新物流如下' : '暂无物流轨迹，请稍后再查'))}</div>
          <div class="timeline">
            ${traces.slice().reverse().map((item) => `
              <div class="timeline-item"><strong>${escapeHtml(item.time || '')} ${escapeHtml(item.status || '')}</strong>${escapeHtml(item.context || '')}</div>
            `).join('')}
          </div>
        `;
      } catch (error) {
        $('#trackingResult').innerHTML = `<div class="notice" style="margin-top:12px">${escapeHtml(error.message)}</div>`;
      } finally {
        trackButton.disabled = false;
        trackButton.textContent = '刷新物流轨迹';
      }
    });
  }
}

async function loadOrder() {
  if (!orderNo || !phone) {
    $('#orderRoot').innerHTML = '<div class="notice">缺少订单号或手机号，请从订单查询入口进入。</div>';
    return;
  }
  try {
    const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '订单查询失败');
    renderOrder(data.order);
  } catch (error) {
    $('#orderRoot').innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

loadOrder();
