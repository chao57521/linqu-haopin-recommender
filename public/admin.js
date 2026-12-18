'use strict';

const $ = (selector) => document.querySelector(selector);

const TAB_META = {
  dashboard: { title: '经营概览', desc: '查看销售与订单概况' },
  products: { title: '商品管理', desc: '上架、编辑商品、图片视频与运费模板' },
  orders: { title: '订单与发货', desc: '处理订单、核销收款、发货与确认收货' },
  logistics: { title: '物流追踪', desc: '查看发货、修改物流、录入轨迹、实时查询' },
  addresses: { title: '地址库', desc: '管理发货/退货地址与默认地址' },
  shipping: { title: '运费模板', desc: '配置固定/按重/按件计费、包邮门槛与偏远地区加价' },
  carriers: { title: '物流公司', desc: '启用或停用快递公司、调整发货下拉框顺序' },
  payments: { title: '支付回调', desc: '查看支付回调日志、验签结果与支付通道配置' }
};

const LOGISTICS_TEXT = {
  shipped: '已发货',
  in_transit: '运输中',
  delivered: '已签收',
  exception: '派送异常'
};

function escapeHtml(value) {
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

// 管理端 GET 短缓存：重复打开弹窗、切换页签时避免重复请求
const getCache = new Map();

async function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const cacheable = method === 'GET' && path.startsWith('/api/admin/') && !options.force;
  if (cacheable) {
    const hit = getCache.get(path);
    if (hit && Date.now() - hit.at < 4000) return hit.data;
  }
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '请求失败');
  if (cacheable) getCache.set(path, { at: Date.now(), data });
  else if (method !== 'GET') {
    getCache.clear();
    // 任意写操作后清空页签缓存，避免其他页签展示过期数据
    viewState.cache = {};
    viewState.at = {};
  }
  return data;
}

async function uploadFile(file, type = 'image') {
  const form = new FormData();
  form.append(type === 'video' ? 'video' : 'image', file);
  const url = type === 'video' ? '/api/admin/upload/video' : '/api/admin/upload';
  const response = await fetch(url, { method: 'POST', credentials: 'same-origin', body: form });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '上传失败');
  return data.url;
}

function toast(message, tone) {
  const text = String(message == null ? '' : message);
  const kind = tone || (/失败|错误|异常|不能|请先|不足|超出|未/.test(text) ? 'error' : 'info');
  let stack = document.getElementById('toastStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }
  const node = document.createElement('div');
  node.className = `toast toast-${kind}`;
  node.textContent = text;
  stack.appendChild(node);
  requestAnimationFrame(() => node.classList.add('show'));
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 260);
  }, 2600);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('show');
  document.body.classList.add('modal-open');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('show');
  if (!document.querySelector('.modal.show')) document.body.classList.remove('modal-open');
}

// ---------------- 页签渲染：缓存秒开 + 后台刷新 ----------------

const viewState = { tab: 'dashboard', cache: {}, at: {}, seq: 0, prefetching: {}, shown: false };

const loaders = {
  dashboard: loadDashboard,
  products: loadProducts,
  orders: loadOrders,
  logistics: loadLogistics,
  addresses: loadAddresses,
  shipping: loadShippingTemplates,
  carriers: loadCarriers,
  payments: loadPayments
};

function showShell() {
  $('#loginPage').classList.add('hidden');
  $('#adminShell').classList.remove('hidden');
  if (!viewState.shown) {
    viewState.shown = true;
    switchTab('dashboard');
    // 空闲时预取其他页签，让后续切换几乎无等待
    const warm = () => ['orders', 'products', 'logistics', 'shipping', 'addresses', 'carriers', 'payments'].forEach(prefetchTab);
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 2500 });
    else setTimeout(warm, 900);
  } else {
    refreshTab(viewState.tab);
  }
}

function paint(html, animate = true) {
  const box = $('#adminContent');
  if (box.dataset.rendered === html) return;
  box.dataset.rendered = html;
  box.innerHTML = html;
  if (animate) {
    box.classList.remove('tab-enter');
    void box.offsetWidth;
    box.classList.add('tab-enter');
  }
}

function skeleton(tab) {
  if (tab === 'dashboard') {
    return `
      <div class="stat-grid">
        ${Array.from({ length: 7 }).map(() => '<div class="stat-card"><span class="sk sk-line" style="width:52%"></span><strong class="sk sk-num"></strong></div>').join('')}
      </div>
      <div class="panel skeleton-panel">
        <span class="sk sk-line" style="width:28%"></span>
        <span class="sk sk-line" style="width:64%"></span>
        <span class="sk sk-line" style="width:46%"></span>
      </div>`;
  }
  return `
    <div class="table-wrap skeleton-table">
      ${Array.from({ length: 6 }).map(() => `
        <div class="sk-row">
          <span class="sk sk-line" style="width:72%"></span>
          <span class="sk sk-line" style="width:58%"></span>
          <span class="sk sk-line" style="width:48%"></span>
          <span class="sk sk-line" style="width:64%"></span>
        </div>`).join('')}
    </div>`;
}

async function runTab(tab, options = {}) {
  const loader = loaders[tab];
  if (!loader) return;
  const seq = ++viewState.seq;
  const cached = viewState.cache[tab];
  if (cached) {
    paint(cached);
    if (!options.force && Date.now() - (viewState.at[tab] || 0) < 8000) return;
  } else if (!options.force) {
    paint(skeleton(tab), false);
  }
  try {
    const html = await loader();
    if (seq !== viewState.seq) return;
    viewState.cache[tab] = html;
    viewState.at[tab] = Date.now();
    paint(html);
  } catch (error) {
    if (seq !== viewState.seq) return;
    if (!viewState.cache[tab]) paint(`<div class="notice">${escapeHtml(error.message)}</div>`, false);
    else toast(error.message);
  }
}

function refreshTab(tab, options = {}) {
  const target = tab || viewState.tab;
  delete viewState.cache[target];
  delete viewState.at[target];
  return runTab(target, { force: true, ...options });
}

function dropCache(...tabs) {
  tabs.forEach((tab) => {
    delete viewState.cache[tab];
    delete viewState.at[tab];
  });
}

function prefetchTab(tab) {
  if (!tab || !loaders[tab] || viewState.cache[tab] || viewState.prefetching[tab]) return;
  viewState.prefetching[tab] = true;
  Promise.resolve()
    .then(() => loaders[tab]())
    .then((html) => {
      if (html && !viewState.cache[tab]) {
        viewState.cache[tab] = html;
        viewState.at[tab] = Date.now();
      }
    })
    .catch(() => {})
    .finally(() => { viewState.prefetching[tab] = false; });
}

function switchTab(tab) {
  if (!TAB_META[tab]) tab = 'dashboard';
  viewState.tab = tab;
  document.querySelectorAll('.admin-sidebar nav button').forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('#pageTitle').textContent = TAB_META[tab].title;
  $('#pageDesc').textContent = TAB_META[tab].desc;
  $('#addProductButton').classList.toggle('hidden', tab !== 'products');
  $('#addAddressButton').classList.toggle('hidden', tab !== 'addresses');
  $('#addTemplateButton').classList.toggle('hidden', tab !== 'shipping');
  $('#addCarrierButton').classList.toggle('hidden', tab !== 'carriers');
  $('#adminShell').classList.remove('sidebar-open');
  runTab(tab);
}

async function runAction(button, task) {
  if (button && button.dataset.busy) return;
  if (button) {
    button.dataset.busy = '1';
    button.classList.add('is-busy');
    button.disabled = true;
  }
  try {
    return await task();
  } catch (error) {
    toast(error.message);
  } finally {
    if (button) {
      delete button.dataset.busy;
      button.classList.remove('is-busy');
      button.disabled = false;
    }
  }
}

// ---------------- 各页签数据加载（返回 HTML，由 runTab 统一渲染） ----------------

async function loadDashboard() {
  const [data, cloud] = await Promise.all([
    api('/api/admin/dashboard'),
    api('/api/admin/cloud/status').catch(() => null)
  ]);
  const s = data.stats;
  const cloudEnabled = Boolean(cloud && cloud.enabled);
  const cloudText = cloudEnabled
    ? `本地 ${cloud.local.products} 件商品 / ${cloud.local.orders} 笔订单` +
      (cloud.lastSync && cloud.lastSync.at
        ? `，最近同步 ${new Date(cloud.lastSync.at).toLocaleString('zh-CN', { hour12: false })}${cloud.lastSync.ok ? ' 成功' : ` 失败：${escapeHtml(cloud.lastSync.error)}`}`
        : '，尚未同步')
    : '未开启（数据仅保存在本地）';
  return `
    <div class="stat-grid">
      <div class="stat-card tone-red"><span>累计销售额</span><strong>${money(s.revenue)}</strong></div>
      <div class="stat-card tone-gold"><span>今日销售额</span><strong>${money(s.todayRevenue)}</strong></div>
      <div class="stat-card tone-green"><span>已支付订单</span><strong>${s.paidCount}</strong></div>
      <div class="stat-card tone-blue"><span>待支付订单</span><strong>${s.pendingCount}</strong></div>
      <div class="stat-card tone-orange"><span>待发货 / 已发货</span><strong>${s.shippedCount}</strong></div>
      <div class="stat-card tone-dark"><span>已完成订单</span><strong>${s.completedCount || 0}</strong></div>
      <div class="stat-card tone-brown"><span>在售及全部商品</span><strong>${s.productCount}</strong></div>
    </div>
    <div class="panel cloud-panel">
      <div class="panel-head">
        <div class="panel-title">云服务同步 <span class="cloud-badge ${cloudEnabled ? '' : 'off'}">${cloudEnabled ? '已开启' : '未开启'}</span></div>
        ${cloudEnabled ? '<button class="btn btn-ghost btn-small" id="cloudSyncBtn" type="button">立即同步到云端</button>' : ''}
      </div>
      <p class="panel-text">${cloudText}</p>
      <p class="small muted" style="margin:0">商品、订单、物流与设置每次变更后会自动同步到云数据库；重新部署或本地数据丢失时自动从云端恢复。</p>
    </div>
    <div class="panel tip-panel">
      <div class="panel-title">交易规则提示</div>
      <p class="panel-text" style="margin-bottom:0">订单创建后锁定库存，30 分钟未支付会自动取消并归还库存。支付回调具备验签、金额校验与幂等处理，并记录完整日志。</p>
    </div>
  `;
}

async function loadProducts() {
  const data = await api('/api/admin/products');
  if (!data.products.length) return '<div class="notice">暂无商品，点击右上角「新增商品」上架第一件好物。</div>';
  return `
    <div class="table-wrap"><table>
      <thead><tr><th>商品</th><th>售价</th><th>库存</th><th>图库</th><th>运费模板</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        ${data.products.map((product) => `
          <tr>
            <td>
              <div class="cell-product">
                ${product.image_url ? `<img class="table-thumb" src="${escapeHtml(product.image_url)}" alt="">` : ''}
                <div><strong>${escapeHtml(product.name)}</strong><div class="small muted">${escapeHtml(product.slug)} · ${escapeHtml(product.category || '未分类')}</div></div>
              </div>
            </td>
            <td><strong>${money(product.price_cents)}</strong></td>
            <td>${Number(product.stock)}</td>
            <td>${(product.images || []).length} 图${product.video ? ' + 视频' : ''}</td>
            <td>${escapeHtml(product.shipping_template_name || '默认')}</td>
            <td><span class="status-pill ${product.status === 'on' ? 'paid' : ''}">${product.status === 'on' ? '上架' : '下架'}</span></td>
            <td><div class="table-actions">
              <a class="btn btn-ghost btn-small" href="${window.LQShare ? window.LQShare.withShare(`/product.html?slug=${encodeURIComponent(product.slug)}`) : `/product.html?slug=${encodeURIComponent(product.slug)}`}" target="_blank">预览</a>
              <button class="btn btn-ghost btn-small" data-edit="${product.id}" type="button">编辑</button>
              <button class="btn btn-ghost btn-small" data-toggle="${product.id}" data-status="${product.status}" type="button">${product.status === 'on' ? '下架' : '上架'}</button>
              <button class="btn btn-ghost btn-small btn-danger-ghost" data-delete="${product.id}" type="button">删除</button>
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}

async function loadOrders() {
  const data = await api('/api/admin/orders');
  const statusText = {
    pending_payment: '待支付', awaiting_confirmation: '待核销', paid: '待发货',
    shipped: '已发货', completed: '已完成', cancelled: '已取消'
  };
  if (!data.orders.length) return '<div class="notice">暂无订单。前台商城下单后会显示在这里。</div>';
  return `
    <div class="table-wrap"><table>
      <thead><tr><th>订单号</th><th>客户</th><th>金额（含运费）</th><th>支付</th><th>状态</th><th>物流</th><th>操作</th></tr></thead>
      <tbody>
        ${data.orders.map((order) => `
          <tr>
            <td><strong class="mono">${escapeHtml(order.order_no)}</strong><div class="small muted">${escapeHtml(order.created_at)}</div></td>
            <td>${escapeHtml(order.customer_name)}<div class="small muted">${escapeHtml(order.phone)}</div></td>
            <td><strong>${money(order.total_cents)}</strong><div class="small muted">运费 ${money(order.shipping_fee_cents)}</div></td>
            <td>${order.payment_status === 'paid' ? '已支付' : (order.status === 'awaiting_confirmation' ? '待核销' : '未支付')}<div class="small muted">${escapeHtml(order.payment_method === 'wechat_qr' ? '微信收款码' : order.payment_method)}</div></td>
            <td><span class="status-pill ${escapeHtml(order.status)}">${statusText[order.status] || order.status}</span></td>
            <td>${order.shipment ? `<span class="logistics-tag ${escapeHtml(order.shipment.logistics_status || 'shipped')}">${LOGISTICS_TEXT[order.shipment.logistics_status] || '已发货'}</span><div class="small muted">${escapeHtml(order.shipment.companyName || order.shipment.company)}</div>` : '<span class="small muted">未发货</span>'}</td>
            <td><div class="table-actions">
              <button class="btn btn-ghost btn-small" data-order-detail="${escapeHtml(order.order_no)}" type="button">详情</button>
              <button class="btn btn-ghost btn-small btn-danger-ghost" data-delete-order="${escapeHtml(order.order_no)}" type="button">删除</button>
              ${order.payment_method === 'wechat_qr' && order.payment_status !== 'paid' ? `<button class="btn btn-primary btn-small" data-confirm="${escapeHtml(order.order_no)}" type="button">确认收款</button>` : ''}
              ${order.payment_status === 'paid' && order.status !== 'completed' ? `<button class="btn btn-primary btn-small" data-ship="${escapeHtml(order.order_no)}" type="button">${order.shipment ? '修改物流' : '发货'}</button>` : ''}
              ${order.status === 'shipped' ? `<button class="btn btn-ghost btn-small" data-receive="${escapeHtml(order.order_no)}" type="button">确认收货</button>` : ''}
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}

async function loadLogistics() {
  const [data, comp] = await Promise.all([
    api('/api/admin/orders'),
    api('/api/admin/logistics/companies')
  ]);
  const shipped = data.orders.filter((order) => order.shipment);
  const channel = comp.providers.length
    ? `<span class="cloud-badge">实时查询：${comp.providers.map(escapeHtml).join(' + ')}</span>`
    : '<span class="cloud-badge off">未配置查询密钥，展示后台录入轨迹</span>';
  const head = `<div class="panel logistics-summary"><div class="panel-head" style="margin:0"><div class="panel-title">物流追踪 ${channel}</div><span class="small muted">共 ${shipped.length} 笔已发货订单</span></div></div>`;
  if (!shipped.length) return head + '<div class="notice">暂无已发货订单。发货后在「订单与发货」中录入运单号即可。</div>';
  return head + `
    <div class="table-wrap"><table>
      <thead><tr><th>订单号</th><th>收货人</th><th>快递 / 单号</th><th>物流状态</th><th>轨迹数</th><th>操作</th></tr></thead>
      <tbody>
        ${shipped.map((order) => {
          const s = order.shipment;
          return `
          <tr>
            <td><strong class="mono">${escapeHtml(order.order_no)}</strong></td>
            <td>${escapeHtml(order.customer_name)}<div class="small muted">${escapeHtml(order.phone)}</div></td>
            <td>${escapeHtml(s.companyName || s.company)}<div class="small muted mono">${escapeHtml(s.tracking_no)}</div></td>
            <td><span class="logistics-tag ${escapeHtml(s.logistics_status || 'shipped')}">${LOGISTICS_TEXT[s.logistics_status] || '已发货'}</span></td>
            <td>${(s.traces || []).length}</td>
            <td><div class="table-actions">
              <button class="btn btn-ghost btn-small" data-query="${escapeHtml(order.order_no)}" type="button">实时查询</button>
              <button class="btn btn-ghost btn-small" data-ship="${escapeHtml(order.order_no)}" type="button">修改物流</button>
              <button class="btn btn-ghost btn-small" data-trace="${escapeHtml(order.order_no)}" type="button">轨迹</button>
              <button class="btn btn-ghost btn-small" data-order-detail="${escapeHtml(order.order_no)}" type="button">详情</button>
              ${order.status === 'shipped' ? `<button class="btn btn-ghost btn-small" data-receive="${escapeHtml(order.order_no)}" type="button">确认收货</button>` : ''}
            </div></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table></div>`;
}

async function loadAddresses() {
  const data = await api('/api/admin/addresses');
  const usageText = { shipping: '发货地址', return: '退货地址', both: '收发共用' };
  const intro = '<div class="notice">地址库用于统一管理发货、退货与售后地址，设为默认后前台展示与单据打印可优先取用。</div>';
  if (!data.addresses.length) return intro + '<div class="notice">暂无地址，点击右上角「新增地址」添加。</div>';
  return intro + `
    <div class="table-wrap"><table>
      <thead><tr><th>名称</th><th>用途</th><th>联系人</th><th>地址</th><th>默认</th><th>操作</th></tr></thead>
      <tbody>
        ${data.addresses.map((a) => `
          <tr>
            <td><strong>${escapeHtml(a.label || '-')}</strong></td>
            <td>${usageText[a.usage] || a.usage}</td>
            <td>${escapeHtml(a.receiver)}<div class="small muted">${escapeHtml(a.phone)}</div></td>
            <td>${escapeHtml(a.province)} ${escapeHtml(a.city)} ${escapeHtml(a.district)} ${escapeHtml(a.detail)}</td>
            <td>${a.is_default ? '<span class="status-pill paid">默认</span>' : '<span class="small muted">-</span>'}</td>
            <td><div class="table-actions">
              <button class="btn btn-ghost btn-small" data-edit-address="${a.id}" type="button">编辑</button>
              <button class="btn btn-ghost btn-small btn-danger-ghost" data-delete-address="${a.id}" type="button">删除</button>
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>`;
}

async function loadShippingTemplates() {
  const data = await api('/api/admin/shipping/templates');
  const typeText = { free: '全国包邮', fixed: '固定运费', weight: '按重量', quantity: '按件数' };
  return `
    <div class="notice">商品可指定运费模板；未指定时使用默认模板。满额包邮优先级高于按重/按件计费，偏远地区规则会叠加加价。</div>
    <div class="table-wrap"><table>
      <thead><tr><th>模板</th><th>计费方式</th><th>首重费用</th><th>续费</th><th>满额包邮</th><th>地区规则</th><th>默认</th><th>操作</th></tr></thead>
      <tbody>
        ${data.templates.map((t) => `
          <tr>
            <td><strong>${escapeHtml(t.name)}</strong></td>
            <td><span class="status-pill ${t.charge_type === 'free' ? 'paid' : ''}">${typeText[t.charge_type] || t.charge_type}</span></td>
            <td>${money(t.first_fee_cents)} / ${Number(t.first_unit)}</td>
            <td>${money(t.add_fee_cents)} / ${Number(t.add_unit)}</td>
            <td>${t.free_amount_cents > 0 ? money(t.free_amount_cents) : '<span class="small muted">-</span>'}</td>
            <td>${(t.regions || []).length ? t.regions.map((r) => `${escapeHtml(r.province)} +${money(r.extra_fee_cents)}`).join('，') : '<span class="small muted">-</span>'}</td>
            <td>${t.is_default ? '<span class="status-pill paid">默认</span>' : '<span class="small muted">-</span>'}</td>
            <td><div class="table-actions">
              <button class="btn btn-ghost btn-small" data-edit-template="${t.id}" type="button">编辑</button>
              <button class="btn btn-ghost btn-small btn-danger-ghost" data-delete-template="${t.id}" type="button">删除</button>
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>`;
}

async function loadCarriers() {
  const data = await api('/api/admin/logistics/companies');
  const channel = data.providers.length ? data.providers.join(' + ') : '未配置密钥';
  return `
    <div class="notice">物流公司用于发货下拉框与实时查询，停用后前台与发货页将不再显示。当前实时查询通道：${escapeHtml(channel)}。</div>
    <div class="table-wrap"><table>
      <thead><tr><th>代码</th><th>名称</th><th>排序</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        ${data.companies.map((c) => `
          <tr>
            <td><strong class="mono">${escapeHtml(c.code)}</strong></td>
            <td>${escapeHtml(c.name)}</td>
            <td>${Number(c.sort_order)}</td>
            <td>${c.enabled ? '<span class="status-pill paid">启用</span>' : '<span class="status-pill">停用</span>'}</td>
            <td><div class="table-actions">
              <button class="btn btn-ghost btn-small" data-toggle-carrier="${c.id}" data-enabled="${c.enabled}" type="button">${c.enabled ? '停用' : '启用'}</button>
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>`;
}

async function loadPayments() {
  const data = await api('/api/admin/payments/callbacks');
  const modeText = { auto: '自动（有商户参数走真实支付）', demo: '演示支付', live: '正式支付' };
  return `
    <div class="stat-grid">
      <div class="stat-card tone-blue"><span>支付模式</span><strong class="stat-text">${escapeHtml(modeText[data.paymentMode] || data.paymentMode)}</strong></div>
      <div class="stat-card tone-green"><span>微信支付通道</span><strong class="stat-text">${data.providers.wechat ? '已配置' : '未配置'}</strong></div>
      <div class="stat-card tone-gold"><span>支付宝通道</span><strong class="stat-text">${data.providers.alipay ? '已配置' : '未配置'}</strong></div>
    </div>
    <div class="notice">回调日志完整记录验签结果、金额校验与处理结论；支付事件按 provider + 交易号幂等去重。个人微信收款码为人工核销模式，无异步回调。</div>
    <div class="section-title">最近回调</div>
    ${data.callbacks.length === 0 ? '<div class="notice">暂无回调记录。真实支付或演示支付产生回调后会显示在此。</div>' : `
    <div class="table-wrap"><table>
      <thead><tr><th>时间</th><th>通道</th><th>订单号</th><th>事件</th><th>验签</th><th>处理结果</th></tr></thead>
      <tbody>
        ${data.callbacks.map((c) => `
          <tr>
            <td class="small">${escapeHtml(c.created_at)}</td>
            <td>${escapeHtml(c.provider)}</td>
            <td class="mono small">${escapeHtml(c.order_no || '-')}</td>
            <td>${escapeHtml(c.event_type || '-')}</td>
            <td>${c.verified ? '<span class="status-pill paid">通过</span>' : '<span class="status-pill">失败</span>'}</td>
            <td>${escapeHtml(c.result)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>`}`;
}

// ---------------- 商品表单：图库与视频 ----------------

let editingMedia = { images: [], video: null };

function renderGalleryEditor() {
  const box = $('#imageGalleryEditor');
  if (!box) return;
  box.innerHTML = editingMedia.images.map((item, index) => `
    <div class="media-item">
      <img src="${escapeHtml(item.url)}" alt="主图 ${index + 1}">
      <span class="media-index">${index + 1}</span>
      <button type="button" class="media-remove" data-remove-image="${index}" aria-label="移除">x</button>
    </div>
  `).join('');
  const addBtn = $('#addGalleryImageButton');
  if (addBtn) {
    addBtn.disabled = editingMedia.images.length >= 5;
    addBtn.textContent = editingMedia.images.length >= 5 ? '已达 5 张上限' : '+ 添加主图';
  }
  box.querySelectorAll('[data-remove-image]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingMedia.images.splice(Number(btn.dataset.removeImage), 1);
      renderGalleryEditor();
    });
  });
}

function renderVideoEditor() {
  const box = $('#videoEditor');
  if (!box) return;
  if (editingMedia.video) {
    box.innerHTML = `
      <div class="video-item">
        <video src="${escapeHtml(editingMedia.video.url)}" controls preload="metadata"></video>
        <button type="button" class="media-remove" id="removeVideo" aria-label="移除">x</button>
      </div>
    `;
    $('#removeVideo').addEventListener('click', () => {
      editingMedia.video = null;
      renderVideoEditor();
    });
    const addBtn = $('#addVideoButton');
    if (addBtn) { addBtn.disabled = true; addBtn.textContent = '已上传视频'; }
  } else {
    box.innerHTML = '';
    const addBtn = $('#addVideoButton');
    if (addBtn) { addBtn.disabled = false; addBtn.textContent = '+ 上传视频'; }
  }
}

function initMediaEditors() {
  const addImage = $('#addGalleryImageButton');
  if (addImage) addImage.addEventListener('click', () => $('#galleryImageInput').click());
  const imageInput = $('#galleryImageInput');
  if (imageInput) imageInput.addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (editingMedia.images.length >= 5) { toast('最多上传 5 张主图'); return; }
    try {
      toast('正在上传主图…');
      const url = await uploadFile(file, 'image');
      editingMedia.images.push({ type: 'image', url });
      renderGalleryEditor();
      toast('主图已添加，保存商品后生效');
    } catch (error) { toast(error.message); }
    event.target.value = '';
  });

  const addVideo = $('#addVideoButton');
  if (addVideo) addVideo.addEventListener('click', () => $('#videoInput').click());
  const videoInput = $('#videoInput');
  if (videoInput) videoInput.addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      toast('正在上传视频（较大文件请稍候）…');
      const url = await uploadFile(file, 'video');
      editingMedia.video = { type: 'video', url };
      renderVideoEditor();
      toast('视频已上传，保存商品后生效');
    } catch (error) { toast(error.message); }
    event.target.value = '';
  });
}

async function loadTemplateOptions(selectId, selectedId) {
  const select = document.getElementById(selectId);
  if (!select) return;
  try {
    const data = await api('/api/admin/shipping/templates');
    const current = Number(selectedId) || 0;
    select.innerHTML = `<option value="0">默认模板</option>` + data.templates.map((t) => `
      <option value="${t.id}" ${t.id === current ? 'selected' : ''}>${escapeHtml(t.name)}</option>
    `).join('');
  } catch (error) {
    // 保留默认选项
  }
}

async function openProductForm(id) {
  try {
    const data = await api('/api/admin/products');
    const product = id ? data.products.find((item) => item.id === Number(id)) : null;
    const form = $('#productForm');
    form.reset();
    form.elements.id.value = product ? product.id : '';
    editingMedia = { images: [], video: null };
    if (product) {
      Object.keys(product).forEach((key) => {
        if (form.elements[key]) {
          form.elements[key].value = key === 'badges' ? product.badges.join(',') : product[key];
        }
      });
      $('#editorContent').innerHTML = product.description || '';
      editingMedia.images = (product.media || []).filter((m) => m.type === 'image').map((m) => ({ type: 'image', url: m.url }));
      const video = (product.media || []).find((m) => m.type === 'video');
      editingMedia.video = video ? { type: 'video', url: video.url } : null;
    } else {
      form.elements.image_url && (form.elements.image_url.value = '/images/');
      form.elements.category.value = '临朐特产';
      form.elements.origin.value = '山东潍坊临朐';
      form.elements.price_cents.value = '990';
      form.elements.stock.value = '50';
      $('#editorContent').innerHTML = '<p>在这里介绍商品的故事、产地与工艺……</p>';
    }
    await loadTemplateOptions('productShippingTemplate', product ? product.shipping_template_id : 0);
    renderGalleryEditor();
    renderVideoEditor();
    $('#productModalTitle').textContent = product ? '编辑商品' : '新增商品';
    openModal('productModal');
  } catch (error) {
    toast(error.message);
  }
}

function initEditor() {
  const editor = $('#editorContent');
  const toolbar = $('#editorToolbar');
  if (!editor || !toolbar) return;

  toolbar.addEventListener('mousedown', (event) => {
    if (event.target.closest('button')) event.preventDefault();
  });
  toolbar.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-cmd]');
    if (!button) return;
    event.preventDefault();
    editor.focus();
    const cmd = button.dataset.cmd;
    if (cmd === 'insertImage') { $('#editorImageFile').click(); return; }
    if (cmd === 'createLink') {
      const url = window.prompt('输入链接地址（https://...）');
      if (url) document.execCommand('createLink', false, url);
      return;
    }
    if (['h2', 'h3', 'p', 'blockquote'].includes(cmd)) {
      document.execCommand('formatBlock', false, `<${cmd}>`);
      return;
    }
    document.execCommand(cmd, false, null);
  });

  $('#editorImageFile').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      toast('正在上传图片…');
      const url = await uploadFile(file, 'image');
      document.execCommand('insertImage', false, url);
      toast('图片已插入详情');
    } catch (error) { toast(error.message); }
    event.target.value = '';
  });
}

function showOrderDetail(order) {
  $('#orderDetailBody').innerHTML = `
    <div class="order-line"><span>订单号</span><strong>${escapeHtml(order.order_no)}</strong></div>
    <div class="order-line"><span>收货人</span><strong>${escapeHtml(order.customer_name)} ${escapeHtml(order.phone)}</strong></div>
    <div class="order-line"><span>地址</span><span>${escapeHtml(order.province)} ${escapeHtml(order.city)} ${escapeHtml(order.district)} ${escapeHtml(order.address)}</span></div>
    <div class="order-line"><span>运费模板</span><span>${escapeHtml(order.shipping_template_name || '默认')}</span></div>
    <div class="order-line"><span>支付方式</span><span>${escapeHtml(order.payment_method)}</span></div>
    <div class="order-line"><span>支付状态</span><span>${order.payment_status === 'paid' ? `已支付 · ${escapeHtml(order.paid_at || '')}` : '未支付'}</span></div>
    <div style="margin-top:14px"><strong>商品</strong></div>
    ${order.items.map((item) => `
      <div class="order-line"><span>${escapeHtml(item.name_snapshot)} × ${item.quantity}</span><strong>${money(item.price_cents * item.quantity)}</strong></div>
    `).join('')}
    <div class="order-line"><span>商品小计</span><span>${money(order.subtotal_cents)}</span></div>
    <div class="order-line"><span>运费</span><span>${money(order.shipping_fee_cents)}</span></div>
    <div class="order-line"><span>合计</span><strong>${money(order.total_cents)}</strong></div>
    ${order.shipment ? `
      <div class="order-line"><span>物流</span><span>${escapeHtml(order.shipment.companyName || order.shipment.company)} ${escapeHtml(order.shipment.tracking_no)}</span></div>
      <div class="order-line"><span>物流状态</span><span class="logistics-tag ${escapeHtml(order.shipment.logistics_status || 'shipped')}">${LOGISTICS_TEXT[order.shipment.logistics_status] || '已发货'}</span></div>
      ${order.shipment.note ? `<div class="order-line"><span>物流备注</span><span>${escapeHtml(order.shipment.note)}</span></div>` : ''}
      ${(order.shipment.traces || []).length ? `
        <div style="margin-top:14px"><strong>物流轨迹</strong></div>
        <div class="timeline">
          ${order.shipment.traces.map((t) => `
            <div class="timeline-item"><strong>${escapeHtml(t.time)} ${escapeHtml(t.status || '')}</strong>${escapeHtml(t.context)}</div>
          `).join('')}
        </div>
      ` : ''}
    ` : ''}
    <div style="margin-top:14px"><strong>操作记录</strong></div>
    <div class="timeline">
      ${(order.history || []).map((h) => `
        <div class="timeline-item"><strong>${escapeHtml(h.action)} · ${escapeHtml(h.operator)}</strong><span class="small muted">${escapeHtml(h.created_at)}</span>${h.note ? `<div>${escapeHtml(h.note)}</div>` : ''}</div>
      `).join('') || '<div class="small muted">暂无操作记录</div>'}
    </div>
    <div class="table-actions" style="margin-top:18px">
      ${order.payment_status === 'paid' && order.status !== 'completed' ? `<button class="btn btn-primary btn-small" data-ship="${escapeHtml(order.order_no)}" type="button">${order.shipment ? '修改物流' : '发货'}</button>` : ''}
      ${order.shipment ? `<button class="btn btn-ghost btn-small" data-trace="${escapeHtml(order.order_no)}" type="button">录入轨迹</button>` : ''}
      ${order.status === 'shipped' ? `<button class="btn btn-ghost btn-small" data-receive="${escapeHtml(order.order_no)}" type="button">确认收货</button>` : ''}
    </div>
  `;
  openModal('orderDetailModal');
}

async function openShipForm(orderNo) {
  const data = await api('/api/admin/orders');
  const order = data.orders.find((item) => item.order_no === orderNo);
  const comp = await api('/api/logistics/companies');
  const form = $('#shipForm');
  form.reset();
  form.elements.orderNo.value = orderNo;
  const isEdit = Boolean(order && order.shipment);
  form.elements.mode.value = isEdit ? 'edit' : 'ship';
  $('#shipModalTitle').textContent = isEdit ? '修改物流信息' : '填写物流信息';
  $('#shipSubmitButton').textContent = isEdit ? '保存修改' : '确认发货';
  $('#shipCompany').innerHTML = (comp.companies || []).map((c) => `<option value="${escapeHtml(c.code)}">${escapeHtml(c.name)}</option>`).join('');
  if (isEdit) {
    form.elements.company.value = order.shipment.company;
    form.elements.trackingNo.value = order.shipment.tracking_no;
    form.elements.logisticsStatus.value = order.shipment.logistics_status || 'shipped';
    form.elements.note.value = order.shipment.note || '';
  }
  openModal('shipModal');
}

// 地址库表单
async function openAddressForm(id) {
  try {
    const data = await api('/api/admin/addresses');
    const address = id ? data.addresses.find((a) => a.id === Number(id)) : null;
    const form = $('#addressForm');
    form.reset();
    form.elements.id.value = address ? address.id : '';
    if (address) {
      ['label', 'receiver', 'phone', 'province', 'city', 'district', 'detail'].forEach((key) => {
        form.elements[key].value = address[key] || '';
      });
      form.elements.usage.value = address.usage;
      form.elements.is_default.checked = Boolean(address.is_default);
    }
    $('#addressModalTitle').textContent = address ? '编辑地址' : '新增地址';
    openModal('addressModal');
  } catch (error) { toast(error.message); }
}

// 运费模板表单
async function openTemplateForm(id) {
  try {
    const data = await api('/api/admin/shipping/templates');
    const t = id ? data.templates.find((item) => item.id === Number(id)) : null;
    const form = $('#templateForm');
    form.reset();
    renderRegionRules([]);
    form.elements.id.value = t ? t.id : '';
    if (t) {
      ['name', 'charge_type', 'first_fee_cents', 'first_unit', 'add_fee_cents', 'add_unit', 'free_amount_cents'].forEach((key) => {
        form.elements[key].value = t[key];
      });
      form.elements.status.value = t.status;
      form.elements.is_default.checked = Boolean(t.is_default);
      renderRegionRules(t.regions || []);
    } else {
      form.elements.status.value = 'on';
    }
    $('#templateModalTitle').textContent = t ? '编辑运费模板' : '新增运费模板';
    openModal('templateModal');
  } catch (error) { toast(error.message); }
}

function renderRegionRules(regions) {
  const box = $('#regionRules');
  if (!box) return;
  box.innerHTML = regions.map((r, index) => `
    <div class="region-row">
      <input type="text" data-region-province="${index}" placeholder="省份，如 新疆维吾尔自治区" value="${escapeHtml(r.province || '')}">
      <input type="number" min="0" data-region-fee="${index}" placeholder="加价(分)" value="${Number(r.extra_fee_cents || 0)}">
      <button type="button" class="icon-button" data-remove-region="${index}">x</button>
    </div>
  `).join('');
  box.querySelectorAll('[data-remove-region]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inputs = box.querySelectorAll('.region-row');
      const rows = Array.from(inputs).map((row) => ({
        province: row.querySelector('[data-region-province]').value,
        extra_fee_cents: row.querySelector('[data-region-fee]').value
      }));
      rows.splice(Number(btn.dataset.removeRegion), 1);
      renderRegionRules(rows);
    });
  });
}

function collectRegionRules() {
  const box = $('#regionRules');
  if (!box) return [];
  return Array.from(box.querySelectorAll('.region-row')).map((row) => ({
    province: row.querySelector('[data-region-province]').value.trim(),
    extra_fee_cents: Number(row.querySelector('[data-region-fee]').value || 0)
  })).filter((r) => r.province);
}

// 物流公司表单
async function openCarrierForm(id) {
  const form = $('#carrierForm');
  form.reset();
  if (id) {
    try {
      const data = await api('/api/admin/logistics/companies');
      const c = data.companies.find((item) => item.id === Number(id));
      if (c) {
        form.elements.id.value = c.id;
        form.elements.code.value = c.code;
        form.elements.name.value = c.name;
        form.elements.sort_order.value = c.sort_order;
        form.elements.enabled.checked = Boolean(c.enabled);
      }
    } catch (error) { toast(error.message); }
  }
  $('#carrierModalTitle').textContent = id ? '编辑物流公司' : '新增物流公司';
  openModal('carrierModal');
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const session = await api('/api/admin/session');
    if (session.authenticated) showShell();
  } catch (error) { /* 未登录时保持登录页 */ }

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = '登录中…';
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify(values) });
      showShell();
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; button.textContent = original; }
  });

  $('#logoutButton').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch (error) { /* 忽略退出异常 */ }
    $('#adminShell').classList.add('hidden');
    $('#loginPage').classList.remove('hidden');
    viewState.shown = false;
    viewState.cache = {};
    viewState.at = {};
    const box = $('#adminContent');
    box.dataset.rendered = '';
    box.innerHTML = '';
  });

  // 侧边栏导航：点击切换 + 悬浮/聚焦预取
  document.querySelectorAll('.admin-sidebar nav button').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
    button.addEventListener('mouseenter', () => prefetchTab(button.dataset.tab));
    button.addEventListener('focus', () => prefetchTab(button.dataset.tab));
  });

  // 移动端侧边栏抽屉
  const shell = $('#adminShell');
  $('#sidebarToggle').addEventListener('click', () => shell.classList.toggle('sidebar-open'));
  $('#sidebarBackdrop').addEventListener('click', () => shell.classList.remove('sidebar-open'));

  // 点击遮罩 / 按 Esc 关闭弹窗
  document.querySelectorAll('.modal').forEach((modal) => {
    modal.addEventListener('mousedown', (event) => {
      if (event.target === modal) closeModal(modal.id);
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (shell.classList.contains('sidebar-open')) { shell.classList.remove('sidebar-open'); return; }
    const opened = Array.from(document.querySelectorAll('.modal.show')).pop();
    if (opened) closeModal(opened.id);
  });

  initEditor();
  initMediaEditors();
  $('#addProductButton').addEventListener('click', () => openProductForm());
  $('#addAddressButton').addEventListener('click', () => openAddressForm());
  $('#addTemplateButton').addEventListener('click', () => openTemplateForm());
  $('#addCarrierButton').addEventListener('click', () => openCarrierForm());
  $('#addRegionButton').addEventListener('click', () => {
    const box = $('#regionRules');
    const rows = Array.from(box.querySelectorAll('.region-row')).map((row) => ({
      province: row.querySelector('[data-region-province]').value,
      extra_fee_cents: row.querySelector('[data-region-fee]').value
    }));
    rows.push({ province: '', extra_fee_cents: 0 });
    renderRegionRules(rows);
  });

  document.addEventListener('click', async (event) => {
    const cloudSync = event.target.closest('#cloudSyncBtn');
    const edit = event.target.closest('[data-edit]');
    const toggle = event.target.closest('[data-toggle]');
    const remove = event.target.closest('[data-delete]');
    const ship = event.target.closest('[data-ship]');
    const trace = event.target.closest('[data-trace]');
    const receive = event.target.closest('[data-receive]');
    const confirm = event.target.closest('[data-confirm]');
    const deleteOrder = event.target.closest('[data-delete-order]');
    const detail = event.target.closest('[data-order-detail]');
    const query = event.target.closest('[data-query]');
    const editAddress = event.target.closest('[data-edit-address]');
    const deleteAddress = event.target.closest('[data-delete-address]');
    const editTemplate = event.target.closest('[data-edit-template]');
    const deleteTemplate = event.target.closest('[data-delete-template]');
    const toggleCarrier = event.target.closest('[data-toggle-carrier]');

    if (cloudSync) {
      await runAction(cloudSync, async () => {
        cloudSync.textContent = '同步中…';
        try {
          await api('/api/admin/cloud/sync', { method: 'POST' });
          dropCache('dashboard');
          await refreshTab('dashboard');
          toast('已同步到云端');
        } catch (error) {
          cloudSync.textContent = '立即同步到云端';
          throw error;
        }
      });
      return;
    }

    if (edit) openProductForm(edit.dataset.edit);

    if (toggle) {
      await runAction(toggle, async () => {
        const data = await api('/api/admin/products', { force: true });
        const product = data.products.find((p) => p.id === Number(toggle.dataset.toggle));
        if (!product) throw new Error('商品不存在');
        const payload = {
          slug: product.slug, name: product.name, subtitle: product.subtitle || '',
          description: product.description || '', price_cents: product.price_cents,
          original_price_cents: product.original_price_cents || 0, stock: product.stock,
          category: product.category || '', image_url: product.image_url || '',
          origin: product.origin || '', weight_g: product.weight_g || 0,
          badges: product.badges || [],
          status: product.status === 'on' ? 'off' : 'on',
          shipping_template_id: product.shipping_template_id || 0,
          media: (product.media || []).map((m) => ({ type: m.type, url: m.url }))
        };
        await api(`/api/admin/products/${product.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        await refreshTab('products');
        toast(payload.status === 'on' ? '商品已上架' : '商品已下架');
      });
    }

    if (remove && window.confirm('确定删除该商品？历史订单中的商品快照不会受影响。')) {
      await runAction(remove, async () => {
        await api(`/api/admin/products/${remove.dataset.delete}`, { method: 'DELETE' });
        dropCache('dashboard');
        await refreshTab('products');
      });
    }

    if (deleteOrder && window.confirm('确定删除该订单？此操作不可恢复，未支付订单占用的库存会归还。')) {
      await runAction(deleteOrder, async () => {
        await api(`/api/admin/orders/${encodeURIComponent(deleteOrder.dataset.deleteOrder)}`, { method: 'DELETE' });
        dropCache('dashboard', 'logistics');
        await refreshTab('orders');
        toast('订单已删除');
      });
    }

    if (confirm) {
      if (!window.confirm('请确认已在微信中收到该订单的款项，确认后订单将生效并进入待发货。')) return;
      await runAction(confirm, async () => {
        await api(`/api/admin/orders/${encodeURIComponent(confirm.dataset.confirm)}/confirm`, {
          method: 'POST', body: JSON.stringify({ note: '后台人工核销' })
        });
        dropCache('dashboard');
        await refreshTab('orders');
        toast('收款已确认，订单已生效');
      });
    }

    if (ship) openShipForm(ship.dataset.ship);

    if (trace) {
      $('#traceForm').reset();
      $('#traceForm').elements.orderNo.value = trace.dataset.trace;
      openModal('traceModal');
    }

    if (receive) {
      if (!window.confirm('确认已收到货？订单将标记为已完成。')) return;
      await runAction(receive, async () => {
        await api(`/api/admin/orders/${encodeURIComponent(receive.dataset.receive)}/receive`, { method: 'POST', body: '{}' });
        closeModal('orderDetailModal');
        dropCache('dashboard');
        await refreshTab(viewState.tab === 'logistics' ? 'logistics' : 'orders');
        toast('订单已完成');
      });
    }

    if (detail) {
      try {
        const data = await api('/api/admin/orders');
        const order = data.orders.find((item) => item.order_no === detail.dataset.orderDetail);
        if (order) showOrderDetail(order);
      } catch (error) { toast(error.message); }
    }

    if (query) {
      try {
        const data = await api('/api/admin/orders');
        const order = data.orders.find((item) => item.order_no === query.dataset.query);
        if (!order || !order.shipment) { toast('该订单尚未发货'); return; }
        toast('正在查询实时物流…');
        const result = await api('/api/admin/logistics/query', {
          method: 'POST',
          body: JSON.stringify({ company: order.shipment.company, trackingNo: order.shipment.tracking_no })
        });
        toast(result.configured ? `查询完成，共 ${(result.data || []).length} 条轨迹` : (result.message || '未配置查询通道'));
      } catch (error) { toast(error.message); }
    }

    if (editAddress) openAddressForm(editAddress.dataset.editAddress);

    if (deleteAddress && window.confirm('确定删除该地址？')) {
      await runAction(deleteAddress, async () => {
        await api(`/api/admin/addresses/${deleteAddress.dataset.deleteAddress}`, { method: 'DELETE' });
        await refreshTab('addresses');
        toast('地址已删除');
      });
    }

    if (editTemplate) openTemplateForm(editTemplate.dataset.editTemplate);

    if (deleteTemplate && window.confirm('确定删除该运费模板？')) {
      await runAction(deleteTemplate, async () => {
        await api(`/api/admin/shipping/templates/${deleteTemplate.dataset.deleteTemplate}`, { method: 'DELETE' });
        await refreshTab('shipping');
        toast('运费模板已删除');
      });
    }

    if (toggleCarrier) {
      await runAction(toggleCarrier, async () => {
        const enabled = toggleCarrier.dataset.enabled === '1' ? 0 : 1;
        await api(`/api/admin/logistics/companies/${toggleCarrier.dataset.toggleCarrier}/toggle`, {
          method: 'PUT', body: JSON.stringify({ enabled })
        });
        await refreshTab('carriers');
        toast(enabled ? '已启用' : '已停用');
      });
    }
  });

  $('#detectCompanyButton').addEventListener('click', async () => {
    const trackingNo = $('#shipForm').elements.trackingNo.value.trim();
    if (!trackingNo) { toast('请先填写运单号'); return; }
    try {
      const data = await api('/api/logistics/detect', {
        method: 'POST', body: JSON.stringify({ trackingNo })
      });
      if (data.detected) {
        $('#shipForm').elements.company.value = data.detected.code;
        toast(`识别为：${data.detected.name}`);
      } else {
        toast('未能自动识别，请手动选择快递公司');
      }
    } catch (error) { toast(error.message); }
  });

  // 表单提交统一加忙碌态，防止重复提交
  function bindSubmit(formId, handler) {
    const form = document.getElementById(formId);
    if (!form) return;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      if (button && button.dataset.busy) return;
      const original = button ? button.textContent : '';
      if (button) {
        button.dataset.busy = '1';
        button.disabled = true;
        button.textContent = '处理中…';
      }
      try {
        await handler(event, form);
      } catch (error) {
        toast(error.message);
      } finally {
        if (button) {
          delete button.dataset.busy;
          button.disabled = false;
          button.textContent = original;
        }
      }
    });
  }

  bindSubmit('productForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    values.badges = String(values.badges || '').split(',').map((i) => i.trim()).filter(Boolean);
    values.description = $('#editorContent').innerHTML;
    values.shipping_template_id = Number(values.shipping_template_id || 0);
    values.media = [...editingMedia.images, ...(editingMedia.video ? [editingMedia.video] : [])];
    // 封面图取第 1 张主图，兼容列表和购物车缩略图
    values.image_url = editingMedia.images.length ? editingMedia.images[0].url : '/images/logo.svg';
    const id = values.id;
    delete values.id;
    if (id) await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(values) });
    else await api('/api/admin/products', { method: 'POST', body: JSON.stringify(values) });
    closeModal('productModal');
    dropCache('dashboard');
    await refreshTab('products');
    toast('商品已保存');
  });

  bindSubmit('shipForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    const payload = {
      company: values.company, trackingNo: values.trackingNo,
      logisticsStatus: values.logisticsStatus, note: values.note
    };
    const isEdit = values.mode === 'edit';
    await api(`/api/admin/orders/${encodeURIComponent(values.orderNo)}/${isEdit ? 'logistics' : 'ship'}`, {
      method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(payload)
    });
    closeModal('shipModal');
    closeModal('orderDetailModal');
    dropCache('dashboard');
    await refreshTab(viewState.tab === 'logistics' ? 'logistics' : 'orders');
    toast(isEdit ? '物流信息已更新' : '发货信息已保存');
  });

  bindSubmit('traceForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    await api(`/api/admin/orders/${encodeURIComponent(values.orderNo)}/traces`, {
      method: 'POST', body: JSON.stringify({ time: values.time, status: values.status, context: values.context })
    });
    closeModal('traceModal');
    closeModal('orderDetailModal');
    await refreshTab(viewState.tab === 'logistics' ? 'logistics' : 'orders');
    toast('物流轨迹已添加');
  });

  bindSubmit('addressForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    values.is_default = form.elements.is_default.checked;
    const id = values.id;
    delete values.id;
    if (id) await api(`/api/admin/addresses/${id}`, { method: 'PUT', body: JSON.stringify(values) });
    else await api('/api/admin/addresses', { method: 'POST', body: JSON.stringify(values) });
    closeModal('addressModal');
    await refreshTab('addresses');
    toast('地址已保存');
  });

  bindSubmit('templateForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    values.is_default = form.elements.is_default.checked;
    values.regions = collectRegionRules();
    for (const key of ['first_fee_cents', 'first_unit', 'add_fee_cents', 'add_unit', 'free_amount_cents']) {
      values[key] = Number(values[key] || 0);
    }
    const id = values.id;
    delete values.id;
    if (id) await api(`/api/admin/shipping/templates/${id}`, { method: 'PUT', body: JSON.stringify(values) });
    else await api('/api/admin/shipping/templates', { method: 'POST', body: JSON.stringify(values) });
    closeModal('templateModal');
    await refreshTab('shipping');
    toast('运费模板已保存');
  });

  bindSubmit('carrierForm', async (event, form) => {
    const values = Object.fromEntries(new FormData(form).entries());
    values.enabled = form.elements.enabled.checked;
    values.sort_order = Number(values.sort_order || 0);
    const id = values.id;
    delete values.id;
    if (id) toast('物流公司暂不支持修改代码，可停用后新增');
    else await api('/api/admin/logistics/companies', { method: 'POST', body: JSON.stringify(values) });
    closeModal('carrierModal');
    await refreshTab('carriers');
    toast('物流公司已保存');
  });

  document.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => closeModal(button.dataset.closeModal));
  });
});
