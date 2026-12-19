'use strict';

// 商品详情页：画廊（最多 5 张主图 + 1 个视频）、规格参数、加购与立即购买。
// 依赖 app.js 暴露的 window.LQAPP；整个脚本包裹在 IIFE 中，避免污染全局作用域。
(function () {
  const App = window.LQAPP;
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('slug') || '';

  let product = null;
  let related = [];
  let galleryIndex = 0;
  let quantity = 1;

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function esc(value) {
    return App ? App.escapeHtml(value) : String(value == null ? '' : value);
  }

  function money(cents) {
    return App ? App.money(cents) : `￥${(Number(cents || 0) / 100).toFixed(2)}`;
  }

  function priceHtml(cents) {
    return App ? App.priceHtml(cents) : money(cents);
  }

  function asset(url) {
    if (url == null || url === '') return url;
    if (App && typeof App.asset === 'function') return App.asset(url);
    return window.LQShare && window.LQShare.asset ? window.LQShare.asset(url) : url;
  }

  function showError(message) {
    const root = $('#productRoot');
    if (!root) return;
    root.innerHTML = `
      <div class="catalog-empty">
        <strong>${esc(message)}</strong>
        <span>可以返回商城看看其他当季好物。</span>
        <a class="btn btn-primary btn-sm" href="${App ? App.shareUrl('/#products') : '/#products'}">返回商城</a>
      </div>
    `;
  }

  async function loadProduct() {
    if (!slug) {
      showError('缺少商品标识');
      return;
    }
    try {
      const response = await fetch(`/api/products/${encodeURIComponent(slug)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '商品加载失败');
      product = data.product;
      try {
        const listResponse = await fetch('/api/products');
        if (listResponse.ok) {
          const listData = await listResponse.json();
          const all = Array.isArray(listData.products) ? listData.products : [];
          related = all.filter((item) => Number(item.id) !== Number(product.id)).slice(0, 3);
          App.mergeProducts([product, ...related]);
        } else {
          App.mergeProducts([product]);
        }
      } catch (error) {
        App.mergeProducts([product]);
      }
      render();
    } catch (error) {
      showError(error.message || '商品加载失败');
    }
  }

  function galleryItems() {
    const items = [];
    const images = Array.isArray(product.images) && product.images.length
      ? product.images
      : (product.image_url ? [product.image_url] : []);
    images.forEach((url) => items.push({ type: 'image', url }));
    if (product.video && product.video.url) items.push({ type: 'video', url: product.video.url });
    return items;
  }

  function renderGallery(items) {
    const current = items[galleryIndex] || items[0];
    let stageHtml = '';
    if (current && current.type === 'video') {
      stageHtml = `<video src="${esc(asset(current.url))}" controls playsinline preload="metadata"></video>`;
    } else if (current) {
      stageHtml = `<img src="${esc(asset(current.url))}" alt="${esc(product.name)}">`;
    }
    const imagesCount = items.filter((item) => item.type === 'image').length;
    const hasVideo = items.some((item) => item.type === 'video');
    const badge = Array.isArray(product.badges) && product.badges[0] ? product.badges[0] : '产地直发';
    return `
      <div class="gallery-box">
        <div class="gallery-stage-wrap">
          ${stageHtml}
          <span class="gallery-badge">${esc(badge)}</span>
          <span class="gallery-count">${galleryIndex + 1} / ${items.length}</span>
          ${items.length > 1 ? `
            <button class="gallery-nav prev" type="button" data-gallery-nav="-1" aria-label="上一张">‹</button>
            <button class="gallery-nav next" type="button" data-gallery-nav="1" aria-label="下一张">›</button>
          ` : ''}
        </div>
      </div>
      <div class="gallery-thumbs-v2">
        ${items.map((item, index) => `
          <button class="g-thumb ${index === galleryIndex ? 'active' : ''}" type="button" data-gallery-index="${index}" aria-label="查看第 ${index + 1} 个${item.type === 'video' ? '视频' : '主图'}">
            ${item.type === 'video'
              ? `<video src="${esc(asset(item.url))}" muted preload="metadata"></video><span class="thumb-play">▶</span>`
              : `<img src="${esc(asset(item.url))}" alt="">`}
          </button>
        `).join('')}
      </div>
      <div class="gallery-tip">共 ${imagesCount} 张主图${hasVideo ? ' · 1 个视频' : ''} · 点击缩略图切换</div>
    `;
  }

  function bindGalleryEvents() {
    const wrap = $('#pdpGallery');
    if (!wrap) return;
    wrap.querySelectorAll('[data-gallery-index]').forEach((thumb) => {
      thumb.addEventListener('click', () => {
        galleryIndex = Number(thumb.dataset.galleryIndex) || 0;
        wrap.innerHTML = renderGallery(galleryItems());
        bindGalleryEvents();
      });
    });
    wrap.querySelectorAll('[data-gallery-nav]').forEach((button) => {
      button.addEventListener('click', () => {
        const items = galleryItems();
        if (!items.length) return;
        galleryIndex = (galleryIndex + Number(button.dataset.galleryNav) + items.length) % items.length;
        wrap.innerHTML = renderGallery(items);
        bindGalleryEvents();
      });
    });
  }

  function render() {
    const crumb = $('#crumbName');
    if (crumb) crumb.textContent = product.name;
    document.title = `${product.name} - 临朐好品推荐官`;

    const stock = Number(product.stock) || 0;
    const soldOut = stock <= 0;
    if (quantity > stock && stock > 0) quantity = stock;
    const items = galleryItems();
    const badges = (product.badges || []).map((badge) => `<span class="pdp-badge">${esc(badge)}</span>`).join('');
    const original = Number(product.original_price_cents);
    const saving = original > Number(product.price_cents) ? original - Number(product.price_cents) : 0;
    const weight = Number(product.weight_g) > 0 ? `${Number(product.weight_g)} 克` : '—';

    const specs = [
      ['商品名称', product.name],
      ['商品分类', product.category || '临朐特产'],
      ['产地', product.origin || '山东潍坊临朐'],
      ['净含量', weight],
      ['包装方式', '独立小包装 / 袋装'],
      ['储存方式', '阴凉干燥处密封保存，开袋后请尽快食用'],
      ['库存状态', soldOut ? '暂时售罄' : `现货 ${stock} 份`]
    ];

    const relatedHtml = related.length ? `
      <section class="related">
        <div class="section-head-v2">
          <div>
            <span class="eyebrow-v2">You May Also Like</span>
            <h2>猜你喜欢</h2>
          </div>
        </div>
        <div class="related-grid">
          ${related.map((item) => `
            <a class="related-card" href="${App.shareUrl(`/product.html?slug=${encodeURIComponent(item.slug)}`)}">
              <img src="${esc(asset(item.image_url))}" alt="${esc(item.name)}" loading="lazy">
              <span class="rel-body">
                <strong>${esc(item.name)}</strong>
                <small>${esc(item.subtitle)}</small>
                ${priceHtml(item.price_cents)}
              </span>
            </a>
          `).join('')}
        </div>
      </section>
    ` : '';

    const root = $('#productRoot');
    root.innerHTML = `
      <div class="pdp">
        <div class="pdp-gallery" id="pdpGallery">${renderGallery(items)}</div>
        <div class="pdp-info">
          <div class="pdp-badges">${badges}</div>
          <h1 class="pdp-title">${esc(product.name)}</h1>
          <p class="pdp-sub">${esc(product.subtitle)}</p>
          <div class="pdp-price-banner">
            ${priceHtml(product.price_cents)}
            ${saving > 0 ? `<span class="orig-price">${money(original)}</span><span class="pdp-save">立省 ${money(saving)}</span>` : ''}
          </div>
          <div class="pdp-facts">
            <div class="pdp-fact"><span>产地</span><strong>${esc(product.origin || '山东潍坊临朐')}</strong></div>
            <div class="pdp-fact"><span>净含量</span><strong>${esc(weight)}</strong></div>
            <div class="pdp-fact"><span>分类</span><strong>${esc(product.category || '临朐特产')}</strong></div>
            <div class="pdp-fact"><span>库存</span><strong>${soldOut ? '暂时售罄' : `${stock} 份`}</strong></div>
          </div>
          <div class="pdp-buy">
            <span class="pdp-buy-label">购买数量</span>
            <div class="qty">
              <button id="qtyMinus" type="button" aria-label="减少数量" ${quantity <= 1 || soldOut ? 'disabled' : ''}>−</button>
              <span id="qtyValue">${quantity}</span>
              <button id="qtyPlus" type="button" aria-label="增加数量" ${soldOut || quantity >= stock ? 'disabled' : ''}>+</button>
            </div>
            <span class="pdp-stock">${soldOut ? '暂时售罄，补货中' : `现货 <b>${stock}</b> 份 · 48 小时内发货`}</span>
          </div>
          <div class="pdp-actions">
            <button class="btn btn-ghost" id="addCartBtn" type="button" ${soldOut ? 'disabled' : ''}>加入购物车</button>
            <button class="btn btn-primary" id="buyNowBtn" type="button" ${soldOut ? 'disabled' : ''}>${soldOut ? '暂时售罄' : '立即购买'}</button>
          </div>
          <div class="pdp-service">
            <div><span class="tick">✓</span>产地直发：山东临朐仓发货，库存实时更新</div>
            <div><span class="tick">✓</span>满 99 元包邮，结算页自动按地址计算运费</div>
            <div><span class="tick">✓</span>支持微信收款码 / 微信支付 / 支付宝，支付状态可查</div>
            <div><span class="tick">✓</span>发货后可查物流轨迹，订单与手机号绑定</div>
          </div>
        </div>
      </div>

      <section class="pdp-tabs">
        <div class="pdp-tabbar" role="tablist" aria-label="商品信息">
          <button class="pdp-tab active" type="button" role="tab" aria-selected="true" data-tab="detail">商品详情</button>
          <button class="pdp-tab" type="button" role="tab" aria-selected="false" data-tab="specs">规格参数</button>
          <button class="pdp-tab" type="button" role="tab" aria-selected="false" data-tab="service">购买与售后</button>
        </div>
        <div class="pdp-panel active" data-panel="detail">
          <div class="rich-content">${App.renderDescription(product.description)}</div>
        </div>
        <div class="pdp-panel" data-panel="specs">
          <table class="spec-table">
            <tbody>
              ${specs.map((row) => `<tr><th>${esc(row[0])}</th><td>${esc(row[1])}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="pdp-panel" data-panel="service">
          <div class="service-grid">
            <div class="service-tile">
              <strong><i>1</i>正品保障</strong>
              <p>所有商品均由临朐本地货源直供，页面展示的产地、规格与实物一致。</p>
            </div>
            <div class="service-tile">
              <strong><i>2</i>发货与配送</strong>
              <p>默认 48 小时内发货，满 99 元包邮；发货后可在订单详情查看物流轨迹。</p>
            </div>
            <div class="service-tile">
              <strong><i>3</i>售后无忧</strong>
              <p>收到商品如有破损或质量问题，请保留包装并联系商家，我们会尽快为您处理。</p>
            </div>
          </div>
        </div>
      </section>

      ${relatedHtml}

      <div class="pdp-mobile-bar">
        <div class="m-price"><small>好品价</small>${priceHtml(product.price_cents)}</div>
        <button class="btn btn-ghost" id="mobileAddBtn" type="button" ${soldOut ? 'disabled' : ''}>加入购物车</button>
        <button class="btn btn-primary" id="mobileBuyBtn" type="button" ${soldOut ? 'disabled' : ''}>立即购买</button>
      </div>
    `;

    bindEvents();
  }

  function updateQuantity(next) {
    const stock = Number(product.stock) || 0;
    if (next < 1) next = 1;
    if (next > stock) {
      App.toast(`库存仅剩 ${stock} 份`);
      next = stock;
    }
    quantity = next;
    const valueNode = $('#qtyValue');
    if (valueNode) valueNode.textContent = String(quantity);
    const minus = $('#qtyMinus');
    const plus = $('#qtyPlus');
    if (minus) minus.disabled = quantity <= 1;
    if (plus) plus.disabled = quantity >= stock;
  }

  function bindEvents() {
    bindGalleryEvents();

    const minus = $('#qtyMinus');
    const plus = $('#qtyPlus');
    if (minus) minus.addEventListener('click', () => updateQuantity(quantity - 1));
    if (plus) plus.addEventListener('click', () => updateQuantity(quantity + 1));

    const addBtn = $('#addCartBtn');
    const buyBtn = $('#buyNowBtn');
    const mobileAdd = $('#mobileAddBtn');
    const mobileBuy = $('#mobileBuyBtn');

    const handleAdd = (button) => {
      if (App.addToCart(product.id, quantity) && button) {
        if (!button.dataset.label) button.dataset.label = button.textContent;
        button.textContent = '已加入 ✓';
        clearTimeout(button._timer);
        button._timer = setTimeout(() => {
          button.textContent = button.dataset.label;
        }, 1100);
      }
    };
    if (addBtn) addBtn.addEventListener('click', () => handleAdd(addBtn));
    if (mobileAdd) mobileAdd.addEventListener('click', () => handleAdd(mobileAdd));
    if (buyBtn) buyBtn.addEventListener('click', () => App.buyNow(product.id, quantity));
    if (mobileBuy) mobileBuy.addEventListener('click', () => App.buyNow(product.id, quantity));

    document.querySelectorAll('.pdp-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        document.querySelectorAll('.pdp-tab').forEach((item) => {
          const isActive = item === tab;
          item.classList.toggle('active', isActive);
          item.setAttribute('aria-selected', String(isActive));
        });
        document.querySelectorAll('.pdp-panel').forEach((panel) => {
          panel.classList.toggle('active', panel.dataset.panel === target);
        });
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!App) {
      showError('页面脚本加载异常，请刷新重试');
      return;
    }
    loadProduct();
  });
})();
