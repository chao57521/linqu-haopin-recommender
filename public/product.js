'use strict';

// 商品详情页（二级页面）：画廊（最多 5 张主图 + 1 个视频）、详情、加购、立即购买。
// 依赖 app.js 暴露的 window.LQAPP 提供购物车 / 结算 / 支付能力。
// 注意：必须包在独立作用域内，避免与 app.js 的全局函数（如 money）同名覆盖，
// 否则 App.money 会递归调用自身导致栈溢出、页面只剩“正在加载”。
(function () {
const params = new URLSearchParams(window.location.search);
const slug = params.get('slug') || '';

let product = null;
let galleryIndex = 0;
let App = null;

function app() {
  return window.LQAPP;
}

function esc(value) {
  return (App ? App.escapeHtml : (v) => String(v == null ? '' : v))(value);
}

function money(cents) {
  return App ? App.money(cents) : `￥${(Number(cents || 0) / 100).toFixed(2)}`;
}

async function loadProduct() {
  if (!slug) {
    document.getElementById('productRoot').innerHTML = '<div class="notice">缺少商品标识，请从商城首页进入。</div>';
    return;
  }
  try {
    const response = await fetch(`/api/products/${encodeURIComponent(slug)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '商品加载失败');
    product = data.product;
    // 同步到公共商品列表，供加入购物车使用
    App.state.products = [product, ...App.state.products.filter((p) => p.id !== product.id)];
    render();
  } catch (error) {
    document.getElementById('productRoot').innerHTML = `<div class="notice">${esc(error.message)}</div>`;
  }
}

function galleryItems() {
  const items = [];
  (product.images || []).forEach((url) => items.push({ type: 'image', url }));
  if (product.video && product.video.url) items.push({ type: 'video', url: product.video.url });
  return items;
}

function renderGallery(items) {
  const current = items[galleryIndex] || items[0];
  let stageHtml = '';
  if (current && current.type === 'video') {
    stageHtml = `<video class="gallery-stage" src="${esc(current.url)}" controls playsinline preload="metadata"></video>`;
  } else if (current) {
    stageHtml = `<img class="gallery-stage" src="${esc(current.url)}" alt="${esc(product.name)}">`;
  }
  const thumbs = items.map((item, index) => `
    <button class="gallery-thumb ${index === galleryIndex ? 'active' : ''}" data-gallery-index="${index}" type="button" aria-label="查看第 ${index + 1} 项">
      ${item.type === 'video'
        ? `<video src="${esc(item.url)}" muted preload="metadata"></video><span class="thumb-play">▶</span>`
        : `<img src="${esc(item.url)}" alt="">`}
    </button>
  `).join('');
  return `
    <div class="gallery">
      <div class="gallery-main">${stageHtml}</div>
      <div class="gallery-thumbs">${thumbs}</div>
      <div class="gallery-hint">共 ${items.filter((i) => i.type === 'image').length} 张主图${items.some((i) => i.type === 'video') ? ' · 1 个视频' : ''}，点击切换</div>
    </div>
  `;
}

function render() {
  const crumb = document.getElementById('crumbName');
  if (crumb) crumb.textContent = product.name;

  const items = galleryItems();
  const badges = (product.badges || []).map((b) => `<span class="badge">${esc(b)}</span>`).join('');
  const original = product.original_price_cents
    ? `<span class="original-price">${money(product.original_price_cents)}</span>`
    : '';

  document.getElementById('productRoot').innerHTML = `
    <div class="detail-layout">
      <div class="detail-gallery-col">${renderGallery(items)}</div>
      <div class="detail-info-col">
        <div class="detail-badges">${badges}</div>
        <h1 class="detail-title">${esc(product.name)}</h1>
        <p class="detail-subtitle">${esc(product.subtitle)}</p>
        <div class="detail-price">${money(product.price_cents)} ${original}</div>
        <div class="detail-meta">
          <div><span>产地</span><strong>${esc(product.origin)}</strong></div>
          <div><span>净含量</span><strong>${Number(product.weight_g)} 克</strong></div>
          <div><span>分类</span><strong>${esc(product.category)}</strong></div>
          <div><span>库存</span><strong>${Number(product.stock)} 份</strong></div>
        </div>
        <div class="detail-quantity">
          <span>购买数量</span>
          <div class="quantity-control">
            <button id="qtyMinus" type="button">-</button>
            <span id="qtyValue">1</span>
            <button id="qtyPlus" type="button">+</button>
          </div>
        </div>
        <div class="detail-actions">
          <button class="btn btn-ghost" id="addCartBtn" type="button">加入购物车</button>
          <button class="btn btn-primary" id="buyNowBtn" type="button">立即购买</button>
        </div>
        <div class="detail-service">
          <div>✓ 产地直发，库存实时更新</div>
          <div>✓ 支持微信收款码 / 微信支付 / 支付宝，回调验签保障资金状态</div>
          <div>✓ 运费按模板实时试算，满额包邮</div>
          <div>✓ 发货后可查物流轨迹，订单与手机号绑定</div>
        </div>
      </div>
    </div>
    <section class="detail-description">
      <h2>商品详情</h2>
      <div class="rich-content">${App.renderDescription(product.description)}</div>
    </section>
  `;

  bindDetailEvents();
}

function currentQuantity() {
  const node = document.getElementById('qtyValue');
  return node ? Math.max(1, Number(node.textContent) || 1) : 1;
}

function bindDetailEvents() {
  const minus = document.getElementById('qtyMinus');
  const plus = document.getElementById('qtyPlus');
  if (minus) minus.addEventListener('click', () => {
    let qty = currentQuantity();
    if (qty > 1) document.getElementById('qtyValue').textContent = String(qty - 1);
  });
  if (plus) plus.addEventListener('click', () => {
    let qty = currentQuantity();
    if (qty < Number(product.stock)) document.getElementById('qtyValue').textContent = String(qty + 1);
    else App.toast('库存不足');
  });

  const addBtn = document.getElementById('addCartBtn');
  if (addBtn) addBtn.addEventListener('click', () => {
    App.addToCart(product.id, currentQuantity());
  });

  const buyBtn = document.getElementById('buyNowBtn');
  if (buyBtn) buyBtn.addEventListener('click', () => {
    App.addToCart(product.id, currentQuantity());
    App.openDrawer();
  });

  bindGalleryThumbs();
}

function bindGalleryThumbs() {
  document.querySelectorAll('[data-gallery-index]').forEach((thumb) => {
    thumb.addEventListener('click', () => {
      galleryIndex = Number(thumb.dataset.galleryIndex);
      const wrap = document.querySelector('.detail-gallery-col');
      if (wrap) wrap.innerHTML = renderGallery(galleryItems());
      bindGalleryThumbs();
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  App = app();
  if (!App) {
    document.getElementById('productRoot').innerHTML = '<div class="notice">页面脚本加载异常，请刷新重试。</div>';
    return;
  }
  loadProduct();
});
})();
