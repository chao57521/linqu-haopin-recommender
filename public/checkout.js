'use strict';

// 确认订单页：地址簿（省市区三级联动、智能识别、标签、默认地址）、
// 配送方式与运费试算、商品清单、支付方式、订单摘要与提交。
(function () {
  const CART_KEY = 'lqhp_cart';
  const BUYNOW_KEY = 'lqhp_buynow';
  const ADDR_KEY = 'lqhp_addresses';
  const SEL_KEY = 'lqhp_selected_address';
  const REGIONS = Array.isArray(window.LQ_REGIONS) ? window.LQ_REGIONS : [];

  const PAY_HINTS = {
    wechat_qr: '使用微信扫描收款码付款后，点击“我已完成付款”，商家在微信确认收款后订单自动生效。',
    wechat: '提交订单后将生成微信支付二维码，使用微信扫码即可完成付款。',
    alipay: '提交订单后将跳转支付宝完成付款，支付成功后自动返回订单详情。',
    demo: '演示支付用于测试下单流程，不会产生真实扣款。'
  };

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  const state = {
    mode: 'cart',
    products: [],
    items: [],
    addresses: [],
    selectedAddressId: null,
    editingAddressId: null,
    quote: null,
    quoteLoading: false,
    quoteError: '',
    quoteSeq: 0,
    quoteTimer: null,
    selectedTemplateId: 0,
    paymentMethod: 'wechat_qr',
    payInfo: null,
    submitting: false
  };

  let toastTimer = null;

  // ---------------- 基础工具 ----------------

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
    const code = window.LQShare && window.LQShare.sharecode;
    if (!code) return url;
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin) return url;
    if (!target.searchParams.get('sharecode')) target.searchParams.set('sharecode', code);
    return target.pathname + target.search + target.hash;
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
    toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
  }

  function on(selector, event, handler) {
    const el = typeof selector === 'string' ? $(selector) : selector;
    if (el) el.addEventListener(event, handler);
  }

  // ---------------- 本地存储 ----------------

  function readJSON(storage, key, fallback) {
    try {
      const value = JSON.parse(storage.getItem(key) || 'null');
      return value == null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function readCart() {
    const list = readJSON(localStorage, CART_KEY, []);
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && item.productId != null && Number(item.quantity) > 0)
      .map((item) => ({ productId: Number(item.productId), quantity: Math.max(1, Number(item.quantity) || 1) }));
  }

  function readBuyNow() {
    const data = readJSON(sessionStorage, BUYNOW_KEY, null);
    if (!data || data.productId == null || !(Number(data.quantity) > 0)) return null;
    return { productId: Number(data.productId), quantity: Math.max(1, Number(data.quantity) || 1) };
  }

  function clearBuyNow() {
    try { sessionStorage.removeItem(BUYNOW_KEY); } catch (error) { /* ignore */ }
  }

  function readAddresses() {
    const list = readJSON(localStorage, ADDR_KEY, []);
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && item.name && item.phone && item.province && item.city && item.district && item.detail)
      .map((item) => ({
        id: String(item.id || ('a' + Math.random().toString(36).slice(2, 9))),
        name: String(item.name),
        phone: String(item.phone),
        province: String(item.province),
        city: String(item.city),
        district: String(item.district),
        detail: String(item.detail),
        tag: item.tag ? String(item.tag) : '家',
        isDefault: Boolean(item.isDefault)
      }));
  }

  function persistAddresses() {
    try { localStorage.setItem(ADDR_KEY, JSON.stringify(state.addresses)); } catch (error) { /* ignore */ }
  }

  function saveSelected(id) {
    try {
      if (id) localStorage.setItem(SEL_KEY, String(id));
      else localStorage.removeItem(SEL_KEY);
    } catch (error) { /* ignore */ }
  }

  function fullAddress(addr) {
    return [addr.province, addr.city && addr.city !== addr.province ? addr.city : '', addr.district, addr.detail]
      .filter(Boolean)
      .join(' ');
  }

  // ---------------- 商品与清单 ----------------

  async function fetchProducts() {
    const response = await fetch('/api/products');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '商品信息加载失败');
    state.products = Array.isArray(data.products) ? data.products : [];
  }

  function buildItems(rawItems) {
    state.items = (rawItems || []).map((raw) => {
      const product = state.products.find((item) => Number(item.id) === Number(raw.productId));
      const quantity = Math.max(1, Math.min(99, Number(raw.quantity) || 1));
      if (!product) return { productId: Number(raw.productId), quantity, product: null, valid: false };
      const stock = Math.max(0, Number(product.stock) || 0);
      return {
        productId: Number(product.id),
        quantity: stock > 0 ? Math.min(quantity, stock) : quantity,
        product,
        valid: stock > 0
      };
    });
  }

  function validItems() {
    return state.items.filter((item) => item.valid && item.product);
  }

  function lineTotal(item) {
    return item.product ? Number(item.product.price_cents || 0) * item.quantity : 0;
  }

  function subtotalCents() {
    return validItems().reduce((sum, item) => sum + lineTotal(item), 0);
  }

  function syncItemsToStorage() {
    const cart = state.items
      .filter((item) => item.product)
      .map((item) => ({
        productId: item.product.id,
        quantity: item.quantity,
        name: item.product.name,
        price_cents: item.product.price_cents,
        original_price_cents: item.product.original_price_cents || 0,
        image_url: item.product.image_url,
        slug: item.product.slug,
        stock: item.product.stock,
        category: item.product.category
      }));
    try {
      if (state.mode === 'buynow') {
        const first = state.items.find((item) => item.product);
        if (first) sessionStorage.setItem(BUYNOW_KEY, JSON.stringify({ productId: first.product.id, quantity: first.quantity }));
        else sessionStorage.removeItem(BUYNOW_KEY);
      } else {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
      }
    } catch (error) { /* ignore */ }
  }

  function renderItems() {
    const box = $('#checkoutItems');
    if (!box) return;
    const hint = $('#itemsCountHint');
    const count = validItems().reduce((sum, item) => sum + item.quantity, 0);
    if (hint) hint.textContent = count > 0 ? `共 ${count} 件商品` : '';
    box.innerHTML = state.items.map((item) => {
      if (!item.product) {
        return `
          <div class="co-item">
            <span></span>
            <div class="co-item-main">
              <span class="co-item-name">商品已下架</span>
              <span class="co-item-sub">该商品已不可购买，请移除后重新挑选</span>
              <div class="co-item-controls">
                <button type="button" class="co-item-remove" data-qty="remove" data-id="${item.productId}">移除</button>
              </div>
            </div>
            <div class="co-item-price">—</div>
          </div>
        `;
      }
      const product = item.product;
      const stock = Math.max(0, Number(product.stock) || 0);
      return `
        <div class="co-item" data-item="${product.id}">
          <img src="${esc(asset(product.image_url || '/images/logo.svg'))}" alt="${esc(product.name)}">
          <div class="co-item-main">
            <a class="co-item-name" href="${shareUrl(`/product.html?slug=${encodeURIComponent(product.slug)}`)}">${esc(product.name)}</a>
            <span class="co-item-sub">${money(product.price_cents)} / 份 · ${stock > 0 ? `库存 ${stock} 份` : '暂时售罄'}</span>
            <div class="co-item-controls">
              <div class="qty">
                <button type="button" data-qty="dec" data-id="${product.id}" aria-label="减少数量" ${item.quantity <= 1 ? 'disabled' : ''}>−</button>
                <span>${item.quantity}</span>
                <button type="button" data-qty="inc" data-id="${product.id}" aria-label="增加数量" ${item.quantity >= stock ? 'disabled' : ''}>+</button>
              </div>
              ${state.mode === 'cart' ? `<button type="button" class="co-item-remove" data-qty="remove" data-id="${product.id}">移除</button>` : ''}
            </div>
          </div>
          <div class="co-item-price">${money(lineTotal(item))}</div>
        </div>
      `;
    }).join('');
  }

  function showLayout() {
    const content = $('#checkoutContent');
    if (content) content.classList.remove('hidden');
    const empty = $('#checkoutEmpty');
    if (empty) empty.classList.add('hidden');
    const bar = $('#checkoutMobileBar');
    if (bar) bar.style.display = '';
  }

  function showEmpty(title, text) {
    const content = $('#checkoutContent');
    if (content) content.classList.add('hidden');
    const empty = $('#checkoutEmpty');
    if (empty) empty.classList.remove('hidden');
    const titleNode = $('#checkoutEmptyTitle');
    if (titleNode) titleNode.textContent = title;
    const textNode = $('#checkoutEmptyText');
    if (textNode) textNode.textContent = text;
    const bar = $('#checkoutMobileBar');
    if (bar) bar.style.display = 'none';
  }

  async function reloadProductsForItems() {
    try {
      await fetchProducts();
      buildItems(state.items.map((item) => ({ productId: item.productId, quantity: item.quantity })));
      if (!state.items.some((item) => item.valid)) {
        syncItemsToStorage();
        showEmpty('购物车里的商品已不可购买', '商品可能已下架或售罄，去商城看看其他当季好物吧。');
        return;
      }
      syncItemsToStorage();
      showLayout();
      renderItems();
      updateSummary();
      refreshShipping();
    } catch (error) {
      // 保留当前展示
    }
  }

  // ---------------- 地址簿 ----------------

  function currentAddress() {
    return state.addresses.find((item) => String(item.id) === String(state.selectedAddressId)) || null;
  }

  function initAddressSelection() {
    state.addresses = readAddresses();
    let stored = '';
    try { stored = localStorage.getItem(SEL_KEY) || ''; } catch (error) { stored = ''; }
    let selected = state.addresses.find((item) => String(item.id) === stored);
    if (!selected) selected = state.addresses.find((item) => item.isDefault) || state.addresses[0] || null;
    state.selectedAddressId = selected ? selected.id : null;
    saveSelected(state.selectedAddressId || '');
  }

  function renderAddresses() {
    const list = $('#addressList');
    if (!list) return;
    if (!state.addresses.length) {
      list.innerHTML = `
        <div class="addr-empty" style="grid-column:1/-1">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-4.4 7-11a7 7 0 1 0-14 0c0 6.6 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>
          <div>还没有收货地址，请填写下方表单新增。保存后会自动设为默认地址，下次下单直接选用。</div>
        </div>
      `;
      return;
    }
    list.innerHTML = state.addresses.map((addr) => {
      const selected = String(addr.id) === String(state.selectedAddressId);
      return `
        <div class="addr-card ${selected ? 'selected' : ''}" data-address="${esc(addr.id)}" role="button" tabindex="0" aria-pressed="${selected}">
          <div class="addr-top">
            <span class="addr-tag">${esc(addr.tag || '家')}</span>
            <span class="addr-name">${esc(addr.name)}</span>
            <span class="addr-phone">${esc(addr.phone)}</span>
            ${addr.isDefault ? '<span class="addr-default">默认</span>' : ''}
          </div>
          <p class="addr-text">${esc(fullAddress(addr))}</p>
          <div class="addr-actions">
            <button class="addr-action" type="button" data-action="edit" data-id="${esc(addr.id)}">编辑</button>
            <button class="addr-action danger" type="button" data-action="delete" data-id="${esc(addr.id)}">删除</button>
          </div>
        </div>
      `;
    }).join('') + `
      <button class="addr-add" type="button" data-action="add">
        <b>+</b>新增收货地址
      </button>
    `;
  }

  function selectAddress(id) {
    const addr = state.addresses.find((item) => String(item.id) === String(id));
    if (!addr) return;
    state.selectedAddressId = addr.id;
    saveSelected(addr.id);
    if (isAddressFormOpen()) closeAddressForm();
    renderAddresses();
    refreshShipping();
  }

  function deleteAddress(id) {
    const addr = state.addresses.find((item) => String(item.id) === String(id));
    if (!addr) return;
    if (!window.confirm(`确认删除「${addr.name}」的收货地址吗？`)) return;
    state.addresses = state.addresses.filter((item) => String(item.id) !== String(id));
    if (addr.isDefault && state.addresses.length) state.addresses[0].isDefault = true;
    if (String(state.selectedAddressId) === String(id)) {
      const next = state.addresses.find((item) => item.isDefault) || state.addresses[0] || null;
      state.selectedAddressId = next ? next.id : null;
      saveSelected(state.selectedAddressId || '');
    }
    if (state.editingAddressId && String(state.editingAddressId) === String(id)) closeAddressForm();
    persistAddresses();
    renderAddresses();
    refreshShipping();
    toast('地址已删除');
    if (!state.addresses.length) openAddressForm();
  }

  function isAddressFormOpen() {
    const wrap = $('#addressFormWrap');
    return Boolean(wrap && !wrap.classList.contains('hidden'));
  }

  function hideAddressError() {
    const node = $('#addressError');
    if (node) {
      node.textContent = '';
      node.classList.add('hidden');
    }
  }

  function showAddressError(message) {
    const node = $('#addressError');
    if (!node) return;
    node.textContent = message;
    node.classList.remove('hidden');
  }

  function openAddressForm(addr) {
    state.editingAddressId = addr ? addr.id : null;
    const title = $('#addressFormTitle');
    if (title) title.textContent = addr ? '编辑收货地址' : '新增收货地址';
    $('#addrName').value = addr ? addr.name : '';
    $('#addrPhone').value = addr ? addr.phone : '';
    $('#addrDetail').value = addr ? addr.detail : '';
    $('#addrDefault').checked = addr ? Boolean(addr.isDefault) : state.addresses.length === 0;
    const tag = addr && addr.tag ? addr.tag : '家';
    $$('input[name="tag"]').forEach((input) => { input.checked = input.value === tag; });
    const smart = $('#smartText');
    if (smart) smart.value = '';
    hideAddressError();
    fillProvinces(addr ? addr.province : '', addr ? addr.city : '', addr ? addr.district : '');
    const wrap = $('#addressFormWrap');
    if (wrap) wrap.classList.remove('hidden');
    setTimeout(() => {
      try { if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (error) { /* ignore */ }
      const nameInput = $('#addrName');
      if (nameInput && !addr) {
        try { nameInput.focus({ preventScroll: true }); } catch (error) { /* ignore */ }
      }
    }, 40);
  }

  function closeAddressForm() {
    state.editingAddressId = null;
    const wrap = $('#addressFormWrap');
    if (wrap) wrap.classList.add('hidden');
    hideAddressError();
  }

  // ---------------- 省市区三级联动 ----------------

  function fillProvinces(province, city, district) {
    const pSelect = $('#addrProvince');
    if (!pSelect) return;
    pSelect.innerHTML = '<option value="">省份</option>' + REGIONS.map((prov) => `<option value="${esc(prov[0])}">${esc(prov[0])}</option>`).join('');
    pSelect.value = REGIONS.some((prov) => prov[0] === province) ? province : '';
    fillCities(pSelect.value, city || '', district || '');
  }

  function fillCities(province, city, district) {
    const cSelect = $('#addrCity');
    if (!cSelect) return;
    const prov = REGIONS.find((item) => item[0] === province);
    const cities = prov && Array.isArray(prov[1]) ? prov[1] : [];
    cSelect.innerHTML = '<option value="">城市</option>' + cities.map((item) => `<option value="${esc(item[0])}">${esc(item[0])}</option>`).join('');
    cSelect.value = cities.some((item) => item[0] === city) ? city : '';
    cSelect.disabled = !province;
    fillDistricts(province, cSelect.value, district || '');
  }

  function fillDistricts(province, city, district) {
    const dSelect = $('#addrDistrict');
    if (!dSelect) return;
    const prov = REGIONS.find((item) => item[0] === province);
    const cityObj = prov && Array.isArray(prov[1]) ? prov[1].find((item) => item[0] === city) : null;
    const districts = cityObj && Array.isArray(cityObj[1]) ? cityObj[1] : [];
    dSelect.innerHTML = '<option value="">区县</option>' + districts.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
    dSelect.value = districts.includes(district) ? district : '';
    dSelect.disabled = !city;
  }

  // ---------------- 智能识别收货信息 ----------------

  function normalizeText(value) {
    return String(value || '')
      .replace(/\u3000/g, ' ')
      .replace(/[，,；;、\n\r\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function provinceAliases(name) {
    const aliases = [name];
    const short = name.replace(/(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治区|省|市)$/, '');
    if (short && short !== name && short.length >= 2) aliases.push(short);
    return aliases;
  }

  function cityAliases(name) {
    const aliases = [name];
    const short = name.replace(/(自治州|地区|盟|市)$/, '');
    if (short && short !== name && short.length >= 2) aliases.push(short);
    if (short.includes('族')) {
      const cut = short.replace(/(?:蒙古族|藏族|回族|维吾尔族|朝鲜族|土家族|苗族|彝族|壮族|侗族|布依族|哈尼族|傣族|傈僳族|白族|哈萨克族|柯尔克孜族|黎族|羌族|景颇族|撒拉族|东乡族|保安族|裕固族|纳西族|拉祜族|佤族|瑶族|畲族|水族|仫佬族|毛南族|仡佬族|锡伯族|塔吉克族|怒族|独龙族|普米族|德昂族|阿昌族|基诺族|布朗族|达斡尔族|鄂温克族|鄂伦春族|赫哲族|满族)$/, '');
      if (cut && cut !== short && cut.length >= 2 && !aliases.includes(cut)) aliases.push(cut);
    }
    return aliases;
  }

  function districtAliases(name) {
    const aliases = [name];
    const short = name.replace(/(自治县|自治旗|林区|特区|新区|区|县|市|旗)$/, '');
    if (short && short !== name && short.length >= 2) aliases.push(short);
    return aliases;
  }

  function cleanRecipient(value) {
    return String(value || '')
      .replace(/^(收件人|收货人|联系人|姓名)\s*[:：]?\s*/, '')
      .replace(/^[\s:：,，、]+|[\s:：,，、]+$/g, '')
      .trim()
      .slice(0, 20);
  }

  function bestPrefixMatch(text, candidates, aliasFn) {
    let bestAlias = '';
    let matched = '';
    candidates.forEach((candidate) => {
      aliasFn(candidate).forEach((alias) => {
        if (alias.length > bestAlias.length && text.startsWith(alias)) {
          bestAlias = alias;
          matched = candidate;
        }
      });
    });
    return { alias: bestAlias, matched };
  }

  function parseSmartAddress(rawText) {
    const text = normalizeText(rawText);
    if (!text) return null;
    const result = { name: '', phone: '', province: '', city: '', district: '', detail: '' };

    const phoneMatch = text.match(/1[3-9]\d{9}/);
    if (phoneMatch) result.phone = phoneMatch[0];
    let rest = text.replace(/1[3-9]\d{9}/, ' ').replace(/\s+/g, ' ').trim();

    let provHit = null;
    REGIONS.forEach((prov) => {
      provinceAliases(prov[0]).forEach((alias) => {
        const idx = rest.indexOf(alias);
        if (idx >= 0 && (!provHit || idx < provHit.idx || (idx === provHit.idx && alias.length > provHit.alias.length))) {
          provHit = { idx, alias, prov };
        }
      });
    });

    if (!provHit) {
      const tokens = rest.split(' ').filter(Boolean);
      if (tokens.length >= 2) {
        result.name = cleanRecipient(tokens[0]);
        result.detail = tokens.slice(1).join(' ');
      } else if (tokens.length === 1) {
        result.detail = tokens[0];
      }
      return result;
    }

    const prov = provHit.prov;
    const before = rest.slice(0, provHit.idx).trim();
    let after = rest.slice(provHit.idx + provHit.alias.length).trim();
    result.province = prov[0];

    if (before) {
      const cleaned = before.replace(/^(收件人|收货人|联系人|姓名)\s*[:：]?\s*/, '').trim();
      const tokens = cleaned.split(' ').filter(Boolean);
      result.name = cleanRecipient(tokens[tokens.length - 1] || '');
    }

    const cities = Array.isArray(prov[1]) ? prov[1] : [];
    let cityObj = null;

    // 1) 城市名从剩余文本开头匹配
    for (const city of cities) {
      const hit = bestPrefixMatch(after, [city[0]], cityAliases);
      if (hit.matched) {
        cityObj = city;
        result.city = city[0];
        after = after.slice(hit.alias.length).trim();
        break;
      }
    }

    // 2) 区县匹配
    if (cityObj) {
      const districts = Array.isArray(cityObj[1]) ? cityObj[1] : [];
      const hit = bestPrefixMatch(after, districts, districtAliases);
      if (hit.matched) {
        result.district = hit.matched;
        after = after.slice(hit.alias.length).trim();
      }
    } else {
      // 用户省略了城市，直接写区县：在该省所有区县里找
      for (const city of cities) {
        const districts = Array.isArray(city[1]) ? city[1] : [];
        const hit = bestPrefixMatch(after, districts, districtAliases);
        if (hit.matched) {
          cityObj = city;
          result.city = city[0];
          result.district = hit.matched;
          after = after.slice(hit.alias.length).trim();
          break;
        }
      }
    }

    // 3) 直辖市只有唯一城市时自动补全
    if (!result.city && cities.length === 1) {
      result.city = cities[0][0];
      const districts = Array.isArray(cities[0][1]) ? cities[0][1] : [];
      const hit = bestPrefixMatch(after, districts, districtAliases);
      if (hit.matched && !result.district) {
        result.district = hit.matched;
        after = after.slice(hit.alias.length).trim();
      }
    }

    result.detail = after.trim();

    // 4) 姓名写在地址末尾时的兜底：如“...民主路 88 号 张三”
    if (!result.name && result.detail) {
      const tokens = result.detail.split(' ').filter(Boolean);
      if (tokens.length >= 2) {
        const last = tokens[tokens.length - 1];
        if (/^[\u4e00-\u9fa5]{2,4}$/.test(last) && !/[路街巷号栋幢单元室层楼村镇乡区县市省]/.test(last)) {
          result.name = last;
          result.detail = tokens.slice(0, -1).join(' ');
        }
      }
    }
    return result;
  }

  function handleSmartParse() {
    const input = $('#smartText');
    const raw = input ? input.value : '';
    if (!raw.trim()) {
      toast('请先粘贴一段收货信息');
      return;
    }
    const parsed = parseSmartAddress(raw);
    if (!parsed || (!parsed.province && !parsed.phone && !parsed.detail)) {
      toast('没有识别到有效的收货信息，请检查后重试');
      return;
    }
    if (parsed.name) $('#addrName').value = parsed.name;
    if (parsed.phone) $('#addrPhone').value = parsed.phone;
    if (parsed.province) fillProvinces(parsed.province, parsed.city || '', parsed.district || '');
    if (parsed.detail) $('#addrDetail').value = parsed.detail;
    hideAddressError();
    const missing = [];
    if (!parsed.name) missing.push('收货人');
    if (!parsed.phone) missing.push('手机号');
    if (!parsed.province) missing.push('所在地区');
    if (!parsed.detail) missing.push('详细地址');
    if (missing.length) toast(`已识别部分信息，请补全：${missing.join('、')}`);
    else toast('已识别并填写，请核对后保存');
  }

  function readAddressForm() {
    const checkedTag = $('input[name="tag"]:checked');
    return {
      name: $('#addrName').value.trim(),
      phone: $('#addrPhone').value.trim(),
      province: $('#addrProvince').value,
      city: $('#addrCity').value,
      district: $('#addrDistrict').value,
      detail: $('#addrDetail').value.trim(),
      tag: checkedTag ? checkedTag.value : '家',
      isDefault: $('#addrDefault').checked
    };
  }

  function validateAddress(data) {
    if (!data.name) return '请填写收货人姓名';
    if (!/^1[3-9]\d{9}$/.test(data.phone)) return '请填写正确的 11 位手机号';
    if (!data.province) return '请选择省份';
    if (!data.city) return '请选择城市';
    if (!data.district) return '请选择区县';
    if (data.detail.length < 5) return '请填写详细地址（至少 5 个字，包含街道、门牌号等）';
    return '';
  }

  function handleSaveAddress(event) {
    event.preventDefault();
    const data = readAddressForm();
    const error = validateAddress(data);
    if (error) {
      showAddressError(error);
      toast(error);
      return;
    }
    let target = null;
    if (state.editingAddressId) {
      const index = state.addresses.findIndex((item) => String(item.id) === String(state.editingAddressId));
      if (index >= 0) {
        state.addresses[index] = Object.assign({}, state.addresses[index], data);
        target = state.addresses[index];
      }
    }
    if (!target) {
      target = Object.assign({ id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }, data);
      state.addresses.push(target);
    }
    if (data.isDefault) state.addresses.forEach((item) => { item.isDefault = String(item.id) === String(target.id); });
    if (!state.addresses.some((item) => item.isDefault)) state.addresses[0].isDefault = true;
    state.selectedAddressId = target.id;
    saveSelected(target.id);
    persistAddresses();
    state.editingAddressId = null;
    const wrap = $('#addressFormWrap');
    if (wrap) wrap.classList.add('hidden');
    hideAddressError();
    renderAddresses();
    toast('地址已保存，已为您选中');
    refreshShipping();
  }

  // ---------------- 配送与运费 ----------------

  function chosenTemplate() {
    if (!state.quote) return null;
    const templates = Array.isArray(state.quote.templates) ? state.quote.templates : [];
    return templates.find((item) => Number(item.id) === Number(state.selectedTemplateId))
      || state.quote.recommended
      || templates[0]
      || null;
  }

  function scheduleQuote() {
    clearTimeout(state.quoteTimer);
    state.quoteTimer = setTimeout(() => refreshShipping(), 220);
  }

  async function refreshShipping() {
    clearTimeout(state.quoteTimer);
    const addr = currentAddress();
    const hint = $('#deliveryRegionHint');
    if (!addr) {
      state.quote = null;
      state.quoteLoading = false;
      state.quoteError = '';
      if (hint) hint.textContent = '选择收货地址后自动计算运费';
      renderShipping();
      updateSummary();
      return;
    }
    if (hint) {
      const regionParts = [addr.province, addr.city && addr.city !== addr.province ? addr.city : '', addr.district].filter(Boolean);
      hint.innerHTML = `配送至：<b>${esc(regionParts.join(' '))}</b>`;
    }

    const items = validItems();
    if (!items.length) {
      state.quote = null;
      renderShipping();
      updateSummary();
      return;
    }
    const seq = ++state.quoteSeq;
    state.quoteLoading = true;
    state.quoteError = '';
    if (!state.quote) renderShipping();
    try {
      const response = await fetch('/api/shipping/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
          province: addr.province
        })
      });
      const data = await response.json();
      if (seq !== state.quoteSeq) return;
      if (!response.ok) throw new Error(data.error || '运费计算失败');
      state.quote = data;
      state.quoteLoading = false;
      state.quoteError = '';
      const ids = (data.templates || []).map((item) => Number(item.id));
      if (!ids.includes(Number(state.selectedTemplateId))) {
        state.selectedTemplateId = Number(data.recommended && data.recommended.templateId) || ids[0] || 0;
      }
      renderShipping();
      updateSummary();
    } catch (error) {
      if (seq !== state.quoteSeq) return;
      state.quote = null;
      state.quoteLoading = false;
      state.quoteError = error.message || '运费计算失败';
      renderShipping();
      updateSummary();
    }
  }

  function renderShipping() {
    const box = $('#shippingOptions');
    if (!box) return;
    const addr = currentAddress();
    if (!addr) {
      box.innerHTML = '<div class="ship-placeholder">请先选择或填写收货地址，系统将按地区为您计算运费。</div>';
      return;
    }
    if (!state.quote) {
      if (state.quoteLoading) {
        box.innerHTML = '<div class="ship-placeholder"><span class="spinner"></span>正在根据收货地址计算运费…</div>';
        return;
      }
      if (state.quoteError) {
        box.innerHTML = `<div class="ship-placeholder">运费计算失败：${esc(state.quoteError)}<br><button class="btn btn-ghost btn-sm" type="button" id="retryQuoteBtn" style="margin-top:8px">重新计算</button></div>`;
        const retry = $('#retryQuoteBtn');
        if (retry) retry.addEventListener('click', refreshShipping);
        return;
      }
      box.innerHTML = '<div class="ship-placeholder">选择收货地址后自动计算运费。</div>';
      return;
    }
    const templates = Array.isArray(state.quote.templates) ? state.quote.templates : [];
    if (!templates.length) {
      box.innerHTML = '<div class="ship-placeholder">暂未配置可用的运费模板，请联系商家。</div>';
      return;
    }
    const chosen = chosenTemplate();
    const recommendedId = state.quote.recommended ? Number(state.quote.recommended.templateId) : 0;
    box.innerHTML = `<div class="ship-list">${templates.map((template) => {
      const selected = chosen && Number(template.id) === Number(chosen.id);
      const fee = Number(template.feeCents) || 0;
      const recommended = Number(template.id) === recommendedId;
      return `
        <label class="ship-option ${selected ? 'selected' : ''}">
          <input type="radio" name="shipping_template" value="${template.id}" ${selected ? 'checked' : ''}>
          <span class="ship-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h11v10H3zM14 10h3.6l2.9 3v3.5H14z"/><circle cx="7" cy="17.6" r="1.6"/><circle cx="17.5" cy="17.6" r="1.6"/></svg>
          </span>
          <span class="ship-info">
            <strong>${esc(template.name)}${recommended ? ' · 推荐' : ''}</strong>
            <span>${esc(template.detail || '快递配送，预计 2-4 天送达')}</span>
          </span>
          <span class="ship-fee ${fee === 0 ? 'free' : ''}">${fee === 0 ? '免运费' : money(fee)}</span>
        </label>
      `;
    }).join('')}</div>`;
    $$('input[name="shipping_template"]', box).forEach((input) => {
      input.addEventListener('change', () => {
        state.selectedTemplateId = Number(input.value);
        renderShipping();
        updateSummary();
      });
    });
  }

  // ---------------- 汇总与支付方式 ----------------

  function updateSummary() {
    const items = validItems();
    const count = items.reduce((sum, item) => sum + item.quantity, 0);
    const subtotal = subtotalCents();
    const template = chosenTemplate();
    const shipping = template ? Number(template.feeCents) || 0 : null;
    const total = subtotal + (shipping || 0);

    const countNode = $('#sumCount');
    if (countNode) countNode.textContent = `${count} 件`;
    const subtotalNode = $('#sumSubtotal');
    if (subtotalNode) subtotalNode.textContent = money(subtotal);

    const shippingNode = $('#sumShipping');
    if (shippingNode) {
      if (!currentAddress()) {
        shippingNode.textContent = '待计算';
        shippingNode.classList.remove('free');
      } else if (!template) {
        shippingNode.textContent = state.quoteLoading ? '计算中…' : '待计算';
        shippingNode.classList.remove('free');
      } else if (shipping === 0) {
        shippingNode.textContent = '免运费';
        shippingNode.classList.add('free');
      } else {
        shippingNode.textContent = money(shipping);
        shippingNode.classList.remove('free');
      }
    }

    const totalHtml = priceHtml(total);
    const totalNode = $('#sumTotal');
    if (totalNode) totalNode.innerHTML = totalHtml;
    const mobileTotal = $('#mobileTotal');
    if (mobileTotal) mobileTotal.innerHTML = totalHtml;

    const hint = $('#itemsCountHint');
    if (hint) hint.textContent = count > 0 ? `共 ${count} 件商品` : '';
  }

  function setPaymentMethod(method) {
    state.paymentMethod = method;
    $$('.pay-option').forEach((label) => label.classList.toggle('selected', label.dataset.pay === method));
    const input = $(`.pay-option[data-pay="${method}"] input`);
    if (input && !input.disabled) input.checked = true;
    const hint = $('#paymentHint');
    if (hint) hint.textContent = PAY_HINTS[method] || '';
  }

  // 按后端真实支付配置动态展示支付方式：
  // 已配置真实微信/支付宝时隐藏“个人收款码”，默认选中真实通道；都未配置时保留收款码。
  function applyPaymentMethods(info) {
    const methods = (info && info.methods) || {};
    const hasReal = Boolean(methods.wechat || methods.alipay);
    const visible = {
      wechat_qr: !hasReal,
      wechat: Boolean(methods.wechat),
      alipay: Boolean(methods.alipay)
    };
    $$('.pay-option[data-pay]').forEach((label) => {
      const key = label.dataset.pay;
      if (key === 'demo') return;
      const show = key in visible ? visible[key] : true;
      label.style.display = show ? '' : 'none';
      const input = label.querySelector('input');
      if (input) input.disabled = !show;
    });
    const grid = $('#paymentOptions');
    if (grid) grid.style.setProperty('--pay-cols', String(Math.min(Math.max(Object.keys(visible).filter((key) => visible[key]).length, 1), 3)));
    const order = ['wechat', 'alipay', 'wechat_qr'];
    const preferred = order.find((key) => visible[key] && $(`.pay-option[data-pay="${key}"]`));
    if (!preferred) return;
    // “推荐”角标跟随默认支付方式
    const badge = $('.pay-badge');
    const target = $(`.pay-option[data-pay="${preferred}"]`);
    if (badge && target && badge.parentElement !== target) target.appendChild(badge);
    setPaymentMethod(preferred);
  }

  async function loadPaymentMethods() {
    try {
      const response = await fetch('/api/pay/methods');
      if (!response.ok) throw new Error('支付方式加载失败');
      const info = await response.json();
      state.payInfo = info;
      applyPaymentMethods(info);
      return info;
    } catch (error) {
      setPaymentMethod('wechat_qr');
      return null;
    }
  }

  function addDemoOption() {
    const box = $('#paymentOptions');
    if (!box || $('.pay-option[data-pay="demo"]')) return;
    const label = document.createElement('label');
    label.className = 'pay-option';
    label.dataset.pay = 'demo';
    label.innerHTML = `
      <input type="radio" name="payment_method" value="demo">
      <span class="pay-radio"></span>
      <span class="pay-logo qr"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M3.5 10h17M7 14.5h3.5"/></svg></span>
      <span class="pay-text"><strong>演示支付</strong><span>测试流程，无真实扣款</span></span>
    `;
    box.appendChild(label);
  }

  function setStep(step) {
    $$('.checkout-steps li').forEach((item) => {
      const current = Number(item.dataset.step);
      item.classList.toggle('done', current < step);
      item.classList.toggle('active', current === step);
    });
  }

  function setSubmitting(busy) {
    state.submitting = busy;
    ['#submitOrderBtn', '#mobileSubmitBtn'].forEach((selector) => {
      const button = $(selector);
      if (!button) return;
      button.disabled = busy;
      button.textContent = busy ? '正在提交订单…' : '提交订单';
    });
  }

  function showSummaryError(message) {
    const node = $('#summaryError');
    if (!node) return;
    if (!message) {
      node.textContent = '';
      node.classList.add('hidden');
    } else {
      node.textContent = message;
      node.classList.remove('hidden');
    }
  }

  function clearPurchasedStorage() {
    try {
      if (state.mode === 'buynow') sessionStorage.removeItem(BUYNOW_KEY);
      else localStorage.removeItem(CART_KEY);
    } catch (error) { /* ignore */ }
  }

  function goOrder(order) {
    window.location.href = shareUrl(`/order.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(order.phone || '')}`);
  }

  async function submitOrder() {
    if (state.submitting) return;
    showSummaryError('');
    const addr = currentAddress();
    if (!addr) {
      toast('请先选择或填写收货地址');
      openAddressForm();
      return;
    }
    if (state.items.some((item) => !item.valid)) {
      toast('部分商品已下架或售罄，请移除后再提交');
      return;
    }
    const items = validItems();
    if (!items.length) {
      toast('没有可结算的商品');
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(addr.phone)) {
      toast('收货地址中的手机号有误，请修改后再提交');
      return;
    }
    if (addr.detail.length < 5) {
      toast('收货地址不够详细，请修改后再提交');
      return;
    }

    if (!state.quote || !chosenTemplate()) {
      await refreshShipping();
    }
    const template = chosenTemplate();
    if (!template) {
      const message = state.quoteError || '运费尚未计算完成，请稍后重试';
      toast(message);
      showSummaryError(message);
      return;
    }

    setSubmitting(true);
    try {
      const noteInput = $('#orderNote');
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: addr.name,
          phone: addr.phone,
          province: addr.province,
          city: addr.city,
          district: addr.district,
          address: addr.detail,
          note: noteInput ? noteInput.value.trim() : '',
          payment_method: state.paymentMethod,
          shipping_template_id: Number(template.id),
          items: items.map((item) => ({ productId: item.productId, quantity: item.quantity }))
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '下单失败');
      const order = data.order;
      clearPurchasedStorage();
      setStep(2);
      setSubmitting(false);
      if (window.LQPay && typeof window.LQPay.open === 'function') {
        window.LQPay.open({
          order,
          phone: addr.phone,
          onPaid: () => {
            window.location.href = shareUrl(`/order.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(addr.phone)}&paid=1`);
          },
          onClose: () => goOrder(order)
        });
      } else {
        goOrder(order);
      }
    } catch (error) {
      const message = error.message || '下单失败';
      toast(message);
      showSummaryError(message);
      setSubmitting(false);
      if (/库存|下架/.test(message)) await reloadProductsForItems();
    }
  }

  // ---------------- 事件绑定与初始化 ----------------

  function openPolicy() {
    const modal = $('#policyModal');
    if (modal) modal.classList.add('show');
  }

  function closePolicy() {
    const modal = $('#policyModal');
    if (modal) modal.classList.remove('show');
  }

  function bindStaticEvents() {
    on('#addAddressBtn', 'click', () => openAddressForm());
    on('#smartParseBtn', 'click', handleSmartParse);
    const smartText = $('#smartText');
    if (smartText) {
      smartText.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          handleSmartParse();
        }
      });
    }
    on('#addressForm', 'submit', handleSaveAddress);
    on('#cancelAddressBtn', 'click', () => {
      if (!state.addresses.length) {
        toast('请先填写并保存收货地址');
        return;
      }
      closeAddressForm();
    });
    ['#addrName', '#addrPhone', '#addrDetail', '#addrProvince', '#addrCity', '#addrDistrict'].forEach((selector) => {
      const node = $(selector);
      if (node) node.addEventListener('input', hideAddressError);
    });
    on('#addrProvince', 'change', () => fillCities($('#addrProvince').value, '', ''));
    on('#addrCity', 'change', () => fillDistricts($('#addrProvince').value, $('#addrCity').value, ''));

    on('#addressList', 'click', (event) => {
      const action = event.target.closest('[data-action]');
      if (action) {
        event.stopPropagation();
        const type = action.dataset.action;
        if (type === 'add') {
          openAddressForm();
          return;
        }
        const id = action.dataset.id;
        if (type === 'edit') {
          const addr = state.addresses.find((item) => String(item.id) === String(id));
          if (addr) openAddressForm(addr);
          return;
        }
        if (type === 'delete') {
          deleteAddress(id);
          return;
        }
      }
      const card = event.target.closest('.addr-card');
      if (card) selectAddress(card.dataset.address);
    });
    on('#addressList', 'keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.classList && event.target.classList.contains('addr-card')) {
        event.preventDefault();
        selectAddress(event.target.dataset.address);
      }
    });

    on('#checkoutItems', 'click', (event) => {
      const button = event.target.closest('[data-qty]');
      if (!button) return;
      const type = button.dataset.qty;
      const id = Number(button.dataset.id);
      const item = state.items.find((entry) => Number(entry.productId) === id);
      if (!item) return;
      if (type === 'inc') {
        if (!item.product) return;
        if (item.quantity >= Number(item.product.stock)) {
          toast('已达到库存上限');
          return;
        }
        item.quantity += 1;
      } else if (type === 'dec') {
        if (item.quantity <= 1) return;
        item.quantity -= 1;
      } else if (type === 'remove') {
        state.items = state.items.filter((entry) => Number(entry.productId) !== id);
      }
      syncItemsToStorage();
      if (!state.items.length) {
        showEmpty(state.mode === 'buynow' ? '商品已取消' : '购物车还是空的', '去挑选几份临朐好味吧。');
        return;
      }
      renderItems();
      updateSummary();
      scheduleQuote();
    });

    on('#paymentOptions', 'change', (event) => {
      if (event.target && event.target.name === 'payment_method') setPaymentMethod(event.target.value);
    });

    on('#submitOrderBtn', 'click', submitOrder);
    on('#mobileSubmitBtn', 'click', submitOrder);

    on('#policyLink', 'click', (event) => {
      event.preventDefault();
      openPolicy();
    });
    on('#closePolicy', 'click', closePolicy);
    on('#policyModal', 'click', (event) => {
      if (event.target === $('#policyModal')) closePolicy();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePolicy();
    });
  }

  async function init() {
    bindStaticEvents();
    fillProvinces('', '', '');
    const payInfo = await loadPaymentMethods();
    const allowDemo = Boolean(payInfo && payInfo.paymentMode === 'demo');
    if (new URLSearchParams(window.location.search).get('demo') === '1' && allowDemo) addDemoOption();

    const buy = readBuyNow();
    if (buy) {
      state.mode = 'buynow';
    } else {
      state.mode = 'cart';
    }
    let rawItems = buy ? [buy] : readCart();

    try {
      await fetchProducts();
    } catch (error) {
      showEmpty('商品信息加载失败', error.message || '请稍后刷新页面重试。');
      return;
    }
    buildItems(rawItems);

    // 立即购买商品失效时自动回退到购物车
    if (state.mode === 'buynow' && !state.items.some((item) => item.valid)) {
      clearBuyNow();
      const cartRaw = readCart();
      if (cartRaw.length) {
        state.mode = 'cart';
        rawItems = cartRaw;
        buildItems(rawItems);
      }
    }

    if (!state.items.length || !state.items.some((item) => item.valid)) {
      if (state.mode === 'buynow') {
        showEmpty('商品已下架或售罄', '这件好物暂时无法购买，去商城看看其他当季好物吧。');
      } else {
        showEmpty('购物车还是空的', '先去挑选几份临朐好味，再回来结算吧。');
      }
      return;
    }

    showLayout();
    syncItemsToStorage();
    initAddressSelection();
    renderAddresses();
    renderItems();
    updateSummary();

    if (!state.addresses.length) {
      openAddressForm();
    } else if (currentAddress()) {
      refreshShipping();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
