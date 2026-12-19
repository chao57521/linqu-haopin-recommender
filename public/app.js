'use strict';

// 前台商城公共脚本：商品列表、筛选搜索、购物车抽屉、订单查询、首页交互。
// 通过 window.LQAPP 向商品详情页（product.js）暴露公共能力。
(function () {
  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));
  const CART_KEY = 'lqhp_cart';
  const BUYNOW_KEY = 'lqhp_buynow';
  const FREE_SHIPPING_CENTS = 9900;

  const state = {
    products: [],
    cart: loadCart(),
    filter: { category: '全部', keyword: '', sort: 'default' },
    loaded: false,
    loading: false
  };

  let toastTimer = null;

  function loadCart() {
    try {
      const value = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      if (!Array.isArray(value)) return [];
      return value
        .filter((item) => item && item.productId != null && Number(item.quantity) > 0)
        .map((item) => ({
          productId: Number(item.productId),
          quantity: Math.max(1, Number(item.quantity) || 1),
          name: item.name || '商品',
          price_cents: Number(item.price_cents) || 0,
          original_price_cents: Number(item.original_price_cents) || 0,
          image_url: item.image_url || '',
          slug: item.slug || '',
          stock: Number(item.stock) || 0,
          category: item.category || ''
        }));
    } catch (error) {
      return [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    } catch (error) {
      // 存储不可用时仅保留内存态
    }
    renderCart();
  }

  function money(cents) {
    return `￥${(Number(cents || 0) / 100).toFixed(2)}`;
  }

  function priceHtml(cents) {
    const parts = (Number(cents || 0) / 100).toFixed(2).split('.');
    return `<span class="price"><span class="price-cur">￥</span><span class="price-int">${parts[0]}</span><span class="price-dec">.${parts[1]}</span></span>`;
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
    let node = $('#shopToast');
    if (!node) {
      node = document.createElement('div');
      node.id = 'shopToast';
      node.className = 'shop-toast';
      node.setAttribute('role', 'status');
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
  }

  function on(selector, event, handler) {
    const el = typeof selector === 'string' ? $(selector) : selector;
    if (el) el.addEventListener(event, handler);
  }

  function shareUrl(url) {
    return window.LQShare && window.LQShare.withShare ? window.LQShare.withShare(url) : url;
  }

  function asset(url) {
    if (url == null || url === '') return url;
    return window.LQShare && window.LQShare.asset ? window.LQShare.asset(url) : url;
  }

  function setOverlay(show) {
    const overlay = $('#overlay');
    if (overlay) overlay.classList.toggle('show', Boolean(show));
  }

  function openDrawer() {
    const drawer = $('#cartDrawer');
    if (drawer) drawer.classList.add('show');
    setOverlay(true);
    document.body.classList.add('modal-open');
  }

  function closeDrawer() {
    const drawer = $('#cartDrawer');
    if (drawer) drawer.classList.remove('show');
    if (!$('.drawer.show') && !document.querySelector('.modal.show')) {
      setOverlay(false);
      document.body.classList.remove('modal-open');
    }
  }

  function openModal(id) {
    const modal = typeof id === 'string' ? $(id) : id;
    if (modal) modal.classList.add('show');
    setOverlay(true);
    document.body.classList.add('modal-open');
  }

  function closeModal(id) {
    const modal = typeof id === 'string' ? $(id) : id;
    if (modal) modal.classList.remove('show');
    if (!$('.drawer.show') && !document.querySelector('.modal.show')) {
      setOverlay(false);
      document.body.classList.remove('modal-open');
    }
  }

  function scrollToProducts() {
    const node = $('#products');
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------------- 商品 ----------------

  function mergeProducts(items) {
    (Array.isArray(items) ? items : []).forEach((product) => {
      if (!product || product.id == null) return;
      const index = state.products.findIndex((item) => Number(item.id) === Number(product.id));
      if (index >= 0) state.products[index] = Object.assign({}, state.products[index], product);
      else state.products.push(product);
    });
  }

  async function loadProducts() {
    if (state.loading) return;
    state.loading = true;
    try {
      const response = await fetch('/api/products');
      if (!response.ok) throw new Error('商品加载失败');
      const data = await response.json();
      state.products = Array.isArray(data.products) ? data.products : [];
      state.loaded = true;
      renderCategoryChips();
      renderProducts();
    } catch (error) {
      state.loaded = true;
      const grid = $('#productGrid');
      if (grid) {
        grid.innerHTML = `<div class="catalog-empty"><strong>商品加载失败</strong><span>${escapeHtml(error.message)}，请稍后刷新页面重试。</span></div>`;
      }
    } finally {
      state.loading = false;
    }
  }

  function productCategories() {
    const list = [];
    state.products.forEach((product) => {
      if (product.category && !list.includes(product.category)) list.push(product.category);
    });
    return list;
  }

  function renderCategoryChips() {
    const box = $('#categoryChips');
    if (!box) return;
    const categories = ['全部', ...productCategories()];
    if (!categories.includes(state.filter.category)) state.filter.category = '全部';
    box.innerHTML = categories.map((category) => `
      <button class="chip ${category === state.filter.category ? 'active' : ''}" type="button" role="tab" aria-selected="${category === state.filter.category}" data-cat="${escapeHtml(category)}">${escapeHtml(category)}</button>
    `).join('');
  }

  function detailUrl(product) {
    return shareUrl(`/product.html?slug=${encodeURIComponent(product.slug)}`);
  }

  function filteredProducts() {
    let list = state.products.slice();
    const keyword = state.filter.keyword.trim().toLowerCase();
    if (state.filter.category !== '全部') {
      list = list.filter((product) => product.category === state.filter.category);
    }
    if (keyword) {
      list = list.filter((product) => {
        const haystack = [
          product.name, product.subtitle, product.category, product.origin,
          (product.badges || []).join(' ')
        ].join(' ').toLowerCase();
        return haystack.includes(keyword);
      });
    }
    if (state.filter.sort === 'priceAsc') list.sort((a, b) => a.price_cents - b.price_cents);
    if (state.filter.sort === 'priceDesc') list.sort((a, b) => b.price_cents - a.price_cents);
    if (state.filter.sort === 'stock') list.sort((a, b) => Number(b.stock) - Number(a.stock));
    return list;
  }

  function productCard(product, index) {
    const media = Array.isArray(product.media) ? product.media : [];
    const imageCount = media.filter((item) => item.type === 'image').length || (product.image_url ? 1 : 0);
    const hasVideo = media.some((item) => item.type === 'video');
    const badges = Array.isArray(product.badges) ? product.badges : [];
    const discount = Number(product.original_price_cents) > Number(product.price_cents)
      ? Number(product.original_price_cents) - Number(product.price_cents)
      : 0;
    const stock = Number(product.stock) || 0;
    const soldOut = stock <= 0;
    return `
      <article class="p-card" data-product="${product.id}">
        <a class="p-media" href="${detailUrl(product)}" aria-label="查看 ${escapeHtml(product.name)} 详情">
          <img src="${escapeHtml(asset(product.image_url || '/images/logo.svg'))}" alt="${escapeHtml(product.name)}" loading="lazy">
          <div class="p-tags">
            ${badges.slice(0, 2).map((badge, i) => `<span class="p-tag ${i === 0 && index === 0 ? 'hot' : ''}">${escapeHtml(badge)}</span>`).join('')}
          </div>
          ${discount > 0 ? `<span class="p-discount">立省 ${money(discount)}</span>` : ''}
          ${imageCount > 1 || hasVideo ? `<span class="p-media-count">${imageCount} 图${hasVideo ? ' · 视频' : ''}</span>` : ''}
        </a>
        <div class="p-body">
          <div class="p-cat">${escapeHtml(product.category || '临朐特产')} · ${escapeHtml(product.origin || '山东潍坊临朐')}</div>
          <h3><a href="${detailUrl(product)}">${escapeHtml(product.name)}</a></h3>
          <p class="p-sub">${escapeHtml(product.subtitle)}</p>
          <div class="p-price-row">
            ${priceHtml(product.price_cents)}
            ${discount > 0 ? `<span class="p-orig">${money(product.original_price_cents)}</span>` : ''}
          </div>
          <div class="p-stock">${soldOut ? '<span style="color:#a92c22;font-weight:700">暂时售罄</span>' : `库存 ${stock} 份 · 产地直发`}</div>
          <div class="p-actions">
            <a class="btn btn-soft" href="${detailUrl(product)}">查看详情</a>
            <button class="btn btn-primary" type="button" data-add="${product.id}" ${soldOut ? 'disabled' : ''}>${soldOut ? '已售罄' : '加入购物车'}</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderProducts() {
    const grid = $('#productGrid');
    if (!grid) return;
    if (!state.loaded) return;
    const list = filteredProducts();
    const countNode = $('#productCount');
    if (countNode) {
      countNode.textContent = state.filter.keyword
        ? `“${state.filter.keyword}” 共 ${list.length} 件`
        : `共 ${list.length} 件好品`;
    }
    if (list.length === 0) {
      grid.innerHTML = `
        <div class="catalog-empty">
          <strong>没有找到相关好品</strong>
          <span>换个关键词，或看看全部当季好物。</span>
          <button class="btn btn-ghost btn-sm" type="button" data-reset-filter>查看全部好品</button>
        </div>
      `;
      return;
    }
    grid.innerHTML = list.map(productCard).join('');
  }

  function snapshot(product) {
    return {
      name: product.name,
      price_cents: Number(product.price_cents) || 0,
      original_price_cents: Number(product.original_price_cents) || 0,
      image_url: product.image_url || '',
      slug: product.slug || '',
      stock: Number(product.stock) || 0,
      category: product.category || ''
    };
  }

  function bumpCartButton() {
    const button = $('#cartButton');
    if (!button) return;
    button.classList.remove('bump');
    void button.offsetWidth;
    button.classList.add('bump');
  }

  function addToCart(productId, quantity, options) {
    const opts = options || {};
    const product = state.products.find((item) => Number(item.id) === Number(productId));
    if (!product) {
      if (!opts.silent) toast('商品信息加载中，请稍后再试');
      return false;
    }
    const stock = Math.max(0, Number(product.stock) || 0);
    if (stock <= 0) {
      toast('该商品暂时售罄');
      return false;
    }
    const amount = Math.max(1, Number(quantity) || 1);
    const existing = state.cart.find((item) => Number(item.productId) === Number(productId));
    const nextQty = (existing ? Number(existing.quantity) : 0) + amount;
    if (nextQty > stock) {
      toast(`库存仅剩 ${stock} 份，无法继续添加`);
      return false;
    }
    if (existing) {
      existing.quantity = nextQty;
      Object.assign(existing, snapshot(product));
    } else {
      state.cart.push(Object.assign({ productId: Number(product.id), quantity: amount }, snapshot(product)));
    }
    saveCart();
    bumpCartButton();
    if (!opts.silent) toast(`已将「${product.name}」加入购物车`);
    return true;
  }

  function buyNow(productId, quantity) {
    const product = state.products.find((item) => Number(item.id) === Number(productId));
    if (!product) {
      toast('商品信息加载中，请稍后再试');
      return;
    }
    const qty = Math.max(1, Number(quantity) || 1);
    if (qty > Number(product.stock)) {
      toast('库存不足');
      return;
    }
    try {
      sessionStorage.setItem(BUYNOW_KEY, JSON.stringify({ productId: Number(product.id), quantity: qty }));
    } catch (error) {
      // ignore storage errors
    }
    window.location.href = shareUrl('/checkout.html');
  }

  function goCheckout() {
    if (!state.cart.length) {
      toast('购物车还是空的，先挑几件好物吧');
      return;
    }
    try {
      sessionStorage.removeItem(BUYNOW_KEY);
    } catch (error) {
      // ignore storage errors
    }
    window.location.href = shareUrl('/checkout.html');
  }

  // ---------------- 购物车渲染 ----------------

  function renderCart() {
    const items = state.cart;
    const count = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const subtotal = items.reduce((sum, item) => sum + Number(item.price_cents || 0) * Number(item.quantity || 0), 0);

    const countNode = $('#cartCount');
    if (countNode) countNode.textContent = String(count);
    const drawerCount = $('#drawerCount');
    if (drawerCount) drawerCount.textContent = `${count} 件商品`;

    const totalNode = $('#cartTotal');
    if (totalNode) totalNode.innerHTML = priceHtml(subtotal);
    const goButton = $('#goCheckout');
    if (goButton) goButton.disabled = count === 0;

    const ship = $('#cartShip');
    if (ship) {
      if (count === 0) {
        ship.innerHTML = '';
      } else {
        const remain = Math.max(0, FREE_SHIPPING_CENTS - subtotal);
        const percent = Math.min(100, Math.round((subtotal / FREE_SHIPPING_CENTS) * 100));
        ship.innerHTML = remain > 0
          ? `<div>再买 <b>${money(remain)}</b> 即可享满 99 元包邮</div><div class="ship-progress"><i style="width:${percent}%"></i></div>`
          : `<div>已满足 <b>满 99 元包邮</b> 条件，结算时自动免运费</div><div class="ship-progress"><i style="width:100%"></i></div>`;
      }
    }

    const list = $('#cartItems');
    if (!list) return;
    if (items.length === 0) {
      list.innerHTML = `
        <div class="cart-empty">
          <span class="cart-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 4h2.2l2.1 10.6a1.6 1.6 0 0 0 1.6 1.3h8a1.6 1.6 0 0 0 1.6-1.2l1.4-6.4H6.6"/><circle cx="9.6" cy="19.4" r="1.3"/><circle cx="16.6" cy="19.4" r="1.3"/></svg>
          </span>
          <strong>购物车还是空的</strong>
          <span>去挑几份临朐好味吧</span>
          <button class="btn btn-primary btn-sm" type="button" data-cart-shop>去逛逛</button>
        </div>
      `;
      return;
    }
    list.innerHTML = items.map((item) => {
      const nameHtml = item.slug
        ? `<a class="drawer-item-name" href="${shareUrl(`/product.html?slug=${encodeURIComponent(item.slug)}`)}">${escapeHtml(item.name)}</a>`
        : `<span class="drawer-item-name">${escapeHtml(item.name)}</span>`;
      return `
        <div class="drawer-item">
          <img src="${escapeHtml(asset(item.image_url || '/images/logo.svg'))}" alt="${escapeHtml(item.name)}">
          <div>
            ${nameHtml}
            <span class="drawer-item-unit">${money(item.price_cents)} / 份</span>
            <div class="drawer-item-foot">
              <div class="qty">
                <button type="button" data-dec="${item.productId}" aria-label="减少数量">−</button>
                <span>${item.quantity}</span>
                <button type="button" data-inc="${item.productId}" aria-label="增加数量">+</button>
              </div>
              <button class="remove-btn" type="button" data-remove="${item.productId}">移除</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function flashAdded(button) {
    if (!button || button.disabled) return;
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = '已加入 ✓';
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(() => {
      button.textContent = button.dataset.label;
    }, 1000);
  }

  // ---------------- 订单查询 ----------------

  function renderLookupResult(order) {
    const box = $('#lookupResult');
    if (!box) return;
    const statusText = {
      pending_payment: '待支付',
      awaiting_confirmation: '待商家确认',
      paid: '已支付，待发货',
      shipped: '已发货',
      completed: '已完成',
      cancelled: '已取消',
      refunded: '已退款'
    };
    const items = (order.items || []).map((item) => `${escapeHtml(item.name_snapshot)} × ${item.quantity}`).join('、');
    box.innerHTML = `
      <div class="lookup-result">
        <div class="lookup-result-head">
          <strong>${escapeHtml(order.order_no)}</strong>
          <span class="status-pill ${escapeHtml(order.status)}">${statusText[order.status] || escapeHtml(order.status)}</span>
        </div>
        <div class="lookup-row"><span>支付状态</span><span class="val">${order.payment_status === 'paid' ? '已支付' : '未支付'}</span></div>
        <div class="lookup-row"><span>商品</span><span class="val">${items || '—'}</span></div>
        <div class="lookup-row"><span>实付金额</span><span class="val" style="color:var(--shop-red)">${money(order.total_cents)}</span></div>
        ${order.shipment ? `<div class="lookup-row"><span>物流</span><span class="val">${escapeHtml(order.shipment.companyName || order.shipment.company)} ${escapeHtml(order.shipment.tracking_no)}</span></div>` : ''}
        <a class="btn btn-primary btn-sm" href="${shareUrl(`/order.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(order.phone)}`)}">查看订单详情</a>
      </div>
    `;
  }

  async function lookupOrder() {
    const orderInput = $('#lookupOrderNo');
    const phoneInput = $('#lookupPhone');
    const orderNo = orderInput ? orderInput.value.trim() : '';
    const phone = phoneInput ? phoneInput.value.trim() : '';
    const box = $('#lookupResult');
    if (!orderNo || !/^1[3-9]\d{9}$/.test(phone)) {
      toast('请填写订单号和正确的手机号');
      return;
    }
    const button = $('#lookupButton');
    if (button) {
      button.disabled = true;
      button.textContent = '查询中…';
    }
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '查询失败');
      renderLookupResult(data.order);
    } catch (error) {
      if (box) box.innerHTML = `<div class="lookup-error">${escapeHtml(error.message)}</div>`;
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = '查询订单';
      }
    }
  }

  // ---------------- 事件绑定 ----------------

  function bindEvents() {
    on('#cartButton', 'click', openDrawer);
    on('#closeCart', 'click', closeDrawer);
    on('#overlay', 'click', () => {
      closeDrawer();
      $$('.modal.show').forEach((modal) => modal.classList.remove('show'));
      setOverlay(false);
      document.body.classList.remove('modal-open');
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeDrawer();
    });

    on('#goCheckout', 'click', goCheckout);

    on('#cartItems', 'click', (event) => {
      const inc = event.target.closest('[data-inc]');
      const dec = event.target.closest('[data-dec]');
      const remove = event.target.closest('[data-remove]');
      const shop = event.target.closest('[data-cart-shop]');
      if (shop) {
        closeDrawer();
        scrollToProducts();
        return;
      }
      if (inc) {
        addToCart(Number(inc.dataset.inc), 1, { silent: true });
        return;
      }
      if (dec) {
        const item = state.cart.find((entry) => Number(entry.productId) === Number(dec.dataset.dec));
        if (item && item.quantity > 1) {
          item.quantity -= 1;
          saveCart();
        }
        return;
      }
      if (remove) {
        state.cart = state.cart.filter((entry) => Number(entry.productId) !== Number(remove.dataset.remove));
        saveCart();
        toast('已从购物车移除');
      }
    });

    on('#productGrid', 'click', (event) => {
      const add = event.target.closest('[data-add]');
      if (add) {
        if (addToCart(Number(add.dataset.add), 1)) flashAdded(add);
        return;
      }
      const reset = event.target.closest('[data-reset-filter]');
      if (reset) {
        state.filter = { category: '全部', keyword: '', sort: 'default' };
        const input = $('#searchInput');
        if (input) input.value = '';
        const sort = $('#sortSelect');
        if (sort) sort.value = 'default';
        renderCategoryChips();
        renderProducts();
      }
    });

    on('#categoryChips', 'click', (event) => {
      const chip = event.target.closest('[data-cat]');
      if (!chip) return;
      state.filter.category = chip.dataset.cat;
      renderCategoryChips();
      renderProducts();
    });

    on('#sortSelect', 'change', (event) => {
      state.filter.sort = event.target.value;
      renderProducts();
    });

    on('#searchForm', 'submit', (event) => {
      event.preventDefault();
      const input = $('#searchInput');
      const keyword = input ? input.value.trim() : '';
      if ($('#productGrid')) {
        state.filter.keyword = keyword;
        renderCategoryChips();
        renderProducts();
        scrollToProducts();
      } else {
        window.location.href = shareUrl(`/?q=${encodeURIComponent(keyword)}#products`);
      }
    });

    on('#heroShop', 'click', scrollToProducts);
    on('#lookupForm', 'submit', (event) => {
      event.preventDefault();
      lookupOrder();
    });

    const header = $('#shopHeader');
    if (header) {
      const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 8);
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }
  }

  function init() {
    bindEvents();
    renderCart();
    if ($('#productGrid')) {
      const params = new URLSearchParams(window.location.search);
      const keyword = params.get('q') || '';
      if (keyword) {
        state.filter.keyword = keyword;
        const input = $('#searchInput');
        if (input) input.value = keyword;
      }
      loadProducts();
      if (params.get('cart') === '1') {
        setTimeout(() => {
          if (state.cart.length) openDrawer();
        }, 260);
      }
    }
  }

  window.LQAPP = {
    state, $, money, priceHtml, escapeHtml, renderDescription, toast, on, shareUrl, asset,
    openModal, closeModal, openDrawer, closeDrawer, addToCart, buyNow, saveCart,
    renderCart, loadProducts, mergeProducts
  };

  document.addEventListener('DOMContentLoaded', init);
})();
