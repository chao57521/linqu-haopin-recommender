'use strict';

const $ = (selector) => document.querySelector(selector);
const CART_KEY = 'lqhp_cart';

const state = {
  products: [],
  cart: loadCart(),
  pollTimer: null,
  shippingQuote: null,
  selectedTemplateId: 0
};

function loadCart() {
  try {
    const value = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(value) ? value : [];
  } catch (error) {
    return [];
  }
}

function saveCart() {
  localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  renderCart();
}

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

function renderDescription(description) {
  const html = String(description || '');
  if (!/<[a-zA-Z/][^>]*>/.test(html)) return `<p>${escapeHtml(html)}</p>`;
  return html;
}

function toast(message) {
  const node = document.createElement('div');
  node.className = 'notice';
  node.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:100;max-width:90vw;box-shadow:0 12px 30px rgba(0,0,0,.15)';
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 2800);
}

// 安全绑定：元素不存在时静默跳过，使同一脚本可用于首页与商品详情页
function on(selector, event, handler) {
  const el = typeof selector === 'string' ? $(selector) : selector;
  if (el) el.addEventListener(event, handler);
}

function setOverlay(show) {
  const overlay = $('#overlay');
  if (overlay) overlay.classList.toggle('show', Boolean(show));
}

function openDrawer() {
  const drawer = $('#cartDrawer');
  if (drawer) drawer.classList.add('show');
  setOverlay(true);
}

function closeDrawer() {
  const drawer = $('#cartDrawer');
  if (drawer) drawer.classList.remove('show');
  if (!$('.drawer.show') && !document.querySelector('.modal.show')) setOverlay(false);
}

function openModal(id) {
  const modal = $(id);
  if (modal) modal.classList.add('show');
  setOverlay(true);
}

function closeModal(id) {
  const modal = $(id);
  if (modal) modal.classList.remove('show');
  if (!$('.drawer.show') && !document.querySelector('.modal.show')) setOverlay(false);
}

async function loadProducts() {
  try {
    const response = await fetch('/api/products');
    if (!response.ok) throw new Error('商品加载失败');
    const data = await response.json();
    state.products = data.products || [];
    renderProducts();
  } catch (error) {
    const grid = $('#productGrid');
    if (grid) grid.innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

function renderProducts() {
  const grid = $('#productGrid');
  if (!grid) return;
  if (state.products.length === 0) {
    grid.innerHTML = '<div class="notice">暂时没有上架商品，请稍后再来。</div>';
    return;
  }
  grid.innerHTML = state.products.map((product) => `
    <article class="product-card">
      <div class="product-media">
        <img src="${escapeHtml(product.image_url)}" alt="${escapeHtml(product.name)}">
      </div>
      <div class="product-body">
        <div class="product-title-row">
          <h3>${escapeHtml(product.name)}</h3>
          <div class="product-price">${money(product.price_cents)}</div>
        </div>
        <p>${escapeHtml(product.subtitle)}</p>
        <div class="badges">
          ${(product.badges || []).map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`).join('')}
        </div>
        <div class="product-actions" style="justify-content:space-between;align-items:center">
          <span class="muted small">库存 ${Number(product.stock)} 份</span>
          <div class="product-actions">
            <a class="btn btn-ghost btn-small" href="${shareUrl(`/product.html?slug=${encodeURIComponent(product.slug)}`)}">详情</a>
            <button class="btn btn-primary btn-small" data-add="${Number(product.id)}" type="button">加入购物车</button>
          </div>
        </div>
      </div>
    </article>
  `).join('');
}

function addToCart(productId, quantity = 1) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  const existing = state.cart.find((item) => item.productId === productId);
  const nextQty = (existing ? existing.quantity : 0) + quantity;
  if (nextQty > product.stock) {
    toast('库存不足，无法继续添加');
    return;
  }
  if (existing) existing.quantity = nextQty;
  else state.cart.push({
    productId,
    quantity,
    name: product.name,
    price_cents: product.price_cents,
    image_url: product.image_url
  });
  saveCart();
  toast('已加入购物车');
}

function renderCart() {
  const items = state.cart;
  const countNode = $('#cartCount');
  if (countNode) countNode.textContent = String(items.reduce((sum, item) => sum + item.quantity, 0));
  const cartItems = $('#cartItems');
  if (!cartItems) return;
  if (items.length === 0) {
    cartItems.innerHTML = '<p class="muted">购物车还是空的，去挑几份家乡好品吧。</p>';
    const total = $('#cartTotal');
    if (total) total.textContent = money(0);
    return;
  }
  cartItems.innerHTML = items.map((item) => `
    <div class="cart-line">
      <img src="${escapeHtml(item.image_url)}" alt="">
      <div>
        <strong>${escapeHtml(item.name)}</strong>
        <small>${money(item.price_cents)} / 份</small>
        <div class="quantity-control" style="margin-top:6px">
          <button data-dec="${item.productId}" type="button">-</button>
          <span>${item.quantity}</span>
          <button data-inc="${item.productId}" type="button">+</button>
        </div>
      </div>
      <button class="icon-button" data-remove="${item.productId}" type="button" aria-label="移除">x</button>
    </div>
  `).join('');
  const subtotal = items.reduce((sum, item) => sum + item.price_cents * item.quantity, 0);
  const total = $('#cartTotal');
  if (total) total.textContent = money(subtotal);
}

function shareUrl(url) {
  return window.LQShare && window.LQShare.withShare ? window.LQShare.withShare(url) : url;
}

function redirectToOrder(orderNo, phone) {
  window.location.href = shareUrl(`/order.html?orderNo=${encodeURIComponent(orderNo)}&phone=${encodeURIComponent(phone)}`);
}

function finishPaid(orderNo, phone) {
  state.cart = [];
  saveCart();
  if (state.pollTimer) clearInterval(state.pollTimer);
  redirectToOrder(orderNo, phone);
}

function startPolling(orderNo, phone) {
  if (state.pollTimer) clearInterval(state.pollTimer);
  let attempts = 0;
  state.pollTimer = setInterval(async () => {
    attempts += 1;
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
      if (!response.ok) return;
      const data = await response.json();
      if (data.order && data.order.payment_status === 'paid') finishPaid(orderNo, phone);
      if (attempts > 150) {
        clearInterval(state.pollTimer);
        toast('支付状态暂未更新，请稍后在订单查询中查看');
      }
    } catch (error) {
      // 轮询期间网络抖动不打断流程
    }
  }, 2000);
}

function showPaymentResult(result, order, phone) {
  if (result.mode === 'wechat_qr') {
    $('#payModalTitle').textContent = '微信收款码付款';
    $('#payModalBody').innerHTML = `
      <div class="qr-pay-wrap">
        <div class="notice">请截图保存下方收款码，用微信扫一扫付款 <strong>${money(order.total_cents)}</strong></div>
        <img class="qr-pay-image" src="${escapeHtml(result.qrImage)}" alt="微信收款码">
        <div class="small muted">订单号：${escapeHtml(order.order_no)}</div>
        <div class="order-line"><span>应付金额</span><strong>${money(order.total_cents)}</strong></div>
        <button class="btn btn-primary" id="qrClaimButton" type="button" style="width:100%;margin-top:12px">我已完成付款</button>
        <div class="small muted" id="qrClaimHint" style="margin-top:10px;text-align:center">付款后点击上方按钮，商家核销后自动跳转订单页</div>
      </div>
    `;
    openModal('#payModal');
    on('#qrClaimButton', 'click', async () => {
      const button = $('#qrClaimButton');
      button.disabled = true;
      button.textContent = '提交中…';
      try {
        const response = await fetch('/api/pay/qr/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderNo: order.order_no, phone })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '提交失败');
        $('#qrClaimHint').textContent = '已提交付款信息，等待商家确认收款…';
        button.textContent = '已提交，等待确认';
        startPolling(order.order_no, phone);
      } catch (error) {
        toast(error.message);
        button.disabled = false;
        button.textContent = '我已完成付款';
      }
    });
    return;
  }
  if (result.mode === 'qr') {
    $('#payModalTitle').textContent = '微信扫码支付';
    $('#payModalBody').innerHTML = `
      <div class="qr-wrap">
        <img src="${result.qrDataUrl}" alt="支付二维码">
        <div class="muted">请使用微信扫码完成支付，支付后页面会自动跳转。</div>
        <div class="notice">订单号：${escapeHtml(order.order_no)} · 应付 ${money(order.total_cents)}</div>
      </div>
    `;
    openModal('#payModal');
    startPolling(order.order_no, phone);
    return;
  }
  if (result.mode === 'demo') {
    $('#payModalTitle').textContent = '演示支付';
    $('#payModalBody').innerHTML = `
      <div class="notice">${escapeHtml(result.message || '当前为演示支付模式')}</div>
      <div class="order-summary">
        <div class="order-line"><span>订单号</span><strong>${escapeHtml(order.order_no)}</strong></div>
        <div class="order-line"><span>应付金额</span><strong>${money(order.total_cents)}</strong></div>
      </div>
      <button class="btn btn-primary" id="demoPayButton" type="button" style="width:100%">确认支付成功</button>
    `;
    openModal('#payModal');
    on('#demoPayButton', 'click', async () => {
      const response = await fetch('/api/pay/demo/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNo: order.order_no, phone })
      });
      const data = await response.json();
      if (!response.ok) {
        toast(data.error || '支付确认失败');
        return;
      }
      finishPaid(order.order_no, phone);
    });
    return;
  }
  if (result.mode === 'paid') {
    finishPaid(order.order_no, phone);
    return;
  }
  toast(result.error || '支付发起失败');
}

function renderLookupResult(order) {
  const statusText = {
    pending_payment: '待支付',
    awaiting_confirmation: '待核销',
    paid: '已支付，待发货',
    shipped: '已发货',
    completed: '已完成',
    cancelled: '已取消'
  };
  $('#lookupResult').innerHTML = `
    <div style="margin-top:16px">
      <div class="order-line"><span>订单号</span><strong>${escapeHtml(order.order_no)}</strong></div>
      <div class="order-line"><span>订单状态</span><span class="status-pill ${escapeHtml(order.status)}">${statusText[order.status] || order.status}</span></div>
      <div class="order-line"><span>支付状态</span><strong>${order.payment_status === 'paid' ? '已支付' : '未支付'}</strong></div>
      <div class="order-line"><span>商品</span><span>${order.items.map((item) => `${escapeHtml(item.name_snapshot)} x ${item.quantity}`).join('，')}</span></div>
      <div class="order-line"><span>订单金额</span><strong>${money(order.total_cents)}</strong></div>
      ${order.shipment ? `<div class="order-line"><span>物流</span><span>${escapeHtml(order.shipment.companyName || order.shipment.company)} ${escapeHtml(order.shipment.tracking_no)}</span></div>` : ''}
      <a class="btn btn-ghost btn-small" style="margin-top:14px" href="${shareUrl(`/order.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(order.phone)}`)}">查看完整订单</a>
    </div>
  `;
}

async function lookupOrder() {
  const orderNo = $('#lookupOrderNo').value.trim();
  const phone = $('#lookupPhone').value.trim();
  if (!orderNo || !/^1[3-9]\d{9}$/.test(phone)) {
    toast('请填写订单号和正确的手机号');
    return;
  }
  try {
    const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '查询失败');
    renderLookupResult(data.order);
  } catch (error) {
    $('#lookupResult').innerHTML = `<div class="notice" style="margin-top:14px">${escapeHtml(error.message)}</div>`;
  }
}

// 运费试算：结算页根据省份和购物车实时计算
async function refreshShippingQuote() {
  const box = $('#shippingQuote');
  if (!box) return;
  const province = ($('[name="province"]') || {}).value || '';
  if (state.cart.length === 0) {
    box.innerHTML = '';
    return;
  }
  try {
    const response = await fetch('/api/shipping/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: state.cart, province })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '运费试算失败');
    state.shippingQuote = data;
    if (!state.selectedTemplateId) state.selectedTemplateId = data.recommended.templateId;
    const chosen = data.templates.find((t) => t.id === state.selectedTemplateId) || data.recommended;
    box.innerHTML = `
      <div class="quote-head"><strong>运费试算</strong><span>商品小计 ${money(data.subtotalCents)}</span></div>
      <div class="quote-templates">
        ${data.templates.map((t) => `
          <label class="quote-option ${t.id === chosen.id ? 'active' : ''}">
            <input type="radio" name="shipping_template" value="${t.id}" ${t.id === chosen.id ? 'checked' : ''}>
            <span>${escapeHtml(t.name)}</span>
            <strong>${t.feeCents === 0 ? '免运费' : money(t.feeCents)}</strong>
          </label>
        `).join('')}
      </div>
      <div class="quote-detail">${escapeHtml(chosen.detail || '')} · 选择运费模板后按此计费</div>
    `;
    box.querySelectorAll('input[name="shipping_template"]').forEach((input) => {
      input.addEventListener('change', () => {
        state.selectedTemplateId = Number(input.value);
        refreshShippingQuote();
      });
    });
  } catch (error) {
    box.innerHTML = `<div class="small muted">运费试算暂不可用：${escapeHtml(error.message)}</div>`;
  }
}

function submitOrder(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  const phone = String(values.phone || '').trim();
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    toast('请填写正确的手机号');
    return;
  }
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = '提交中...';
  (async () => {
    try {
      const orderResponse = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          shipping_template_id: state.selectedTemplateId,
          items: state.cart.map((item) => ({ productId: item.productId, quantity: item.quantity }))
        })
      });
      const orderData = await orderResponse.json();
      if (!orderResponse.ok) throw new Error(orderData.error || '下单失败');

      const payResponse = await fetch('/api/pay/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNo: orderData.order.order_no,
          phone,
          method: values.payment_method
        })
      });
      const payResult = await payResponse.json();
      if (!payResponse.ok) throw new Error(payResult.error || '支付发起失败');

      closeModal('#checkoutModal');
      showPaymentResult(payResult, orderData.order, phone);
    } catch (error) {
      toast(error.message);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = '提交订单并支付';
    }
  })();
}

document.addEventListener('DOMContentLoaded', () => {
  loadProducts();
  renderCart();

  on('#heroShop', 'click', () => {
    const products = document.getElementById('products');
    if (products) products.scrollIntoView({ behavior: 'smooth' });
  });
  on('#cartButton', 'click', openDrawer);
  on('#closeCart', 'click', closeDrawer);
  on('#overlay', 'click', () => {
    const drawer = $('#cartDrawer');
    if (drawer) drawer.classList.remove('show');
    document.querySelectorAll('.modal.show').forEach((node) => node.classList.remove('show'));
    if (state.pollTimer) clearInterval(state.pollTimer);
    setOverlay(false);
  });

  on('#productGrid', 'click', (event) => {
    const add = event.target.closest('[data-add]');
    if (add) addToCart(Number(add.dataset.add));
  });

  on('#cartItems', 'click', (event) => {
    const inc = event.target.closest('[data-inc]');
    const dec = event.target.closest('[data-dec]');
    const remove = event.target.closest('[data-remove]');
    if (inc) addToCart(Number(inc.dataset.inc));
    if (dec) {
      const item = state.cart.find((entry) => entry.productId === Number(dec.dataset.dec));
      if (item && item.quantity > 1) item.quantity -= 1;
      else state.cart = state.cart.filter((entry) => entry.productId !== Number(dec.dataset.dec));
      saveCart();
    }
    if (remove) {
      state.cart = state.cart.filter((entry) => entry.productId !== Number(remove.dataset.remove));
      saveCart();
    }
  });

  on('#goCheckout', 'click', () => {
    if (state.cart.length === 0) {
      toast('购物车为空');
      return;
    }
    closeDrawer();
    openModal('#checkoutModal');
    refreshShippingQuote();
  });
  on('#closeCheckout', 'click', () => closeModal('#checkoutModal'));
  on('#closePayModal', 'click', () => {
    closeModal('#payModal');
    if (state.pollTimer) clearInterval(state.pollTimer);
  });

  on('[name="province"]', 'change', refreshShippingQuote);
  on('[name="province"]', 'blur', refreshShippingQuote);

  on('#checkoutForm', 'submit', (event) => {
    event.preventDefault();
    submitOrder(event.currentTarget);
  });

  on('#lookupButton', 'click', lookupOrder);

  // 供商品详情页复用的公共 API
  window.LQAPP = {
    state, $, money, escapeHtml, renderDescription, toast, on,
    openModal, closeModal, openDrawer, closeDrawer, addToCart, saveCart,
    refreshShippingQuote, showPaymentResult, finishPaid, startPolling
  };
});
