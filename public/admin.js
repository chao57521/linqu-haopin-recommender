'use strict';

const $ = (selector) => document.querySelector(selector);

const TAB_META = {
  dashboard: { title: '经营概览', desc: '查看销售与订单概况' },
  products: { title: '商品管理', desc: '上架、下架、编辑商品价格与库存' },
  orders: { title: '订单与发货', desc: '处理订单、核销收款、发货与确认收货' },
  logistics: { title: '物流管理', desc: '查看全部发货、修改物流、录入轨迹、跟踪状态' }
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

async function api(path, options = {}) {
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
  return data;
}

async function uploadImage(file) {
  const form = new FormData();
  form.append('image', file);
  const response = await fetch('/api/admin/upload', {
    method: 'POST',
    credentials: 'same-origin',
    body: form
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '图片上传失败');
  return data.url;
}

function toast(message) {
  const node = document.createElement('div');
  node.className = 'notice';
  node.style.cssText = 'position:fixed;right:24px;top:24px;z-index:100;max-width:360px;box-shadow:0 12px 30px rgba(0,0,0,.15)';
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 2800);
}

function openModal(id) {
  document.getElementById(id).classList.add('show');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('show');
}

function showShell() {
  $('#loginPage').classList.add('hidden');
  $('#adminShell').classList.remove('hidden');
  switchTab('dashboard');
}

function switchTab(tab) {
  document.querySelectorAll('.admin-sidebar nav button').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === tab);
  });
  $('#pageTitle').textContent = TAB_META[tab].title;
  $('#pageDesc').textContent = TAB_META[tab].desc;
  $('#addProductButton').classList.toggle('hidden', tab !== 'products');
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'products') loadProducts();
  if (tab === 'orders') loadOrders();
  if (tab === 'logistics') loadLogistics();
}

async function loadDashboard() {
  try {
    const data = await api('/api/admin/dashboard');
    const s = data.stats;
    $('#adminContent').innerHTML = `
      <div class="stat-grid">
        <div class="stat-card"><span>累计销售额</span><strong>${money(s.revenue)}</strong></div>
        <div class="stat-card"><span>今日销售额</span><strong>${money(s.todayRevenue)}</strong></div>
        <div class="stat-card"><span>已支付订单</span><strong>${s.paidCount}</strong></div>
        <div class="stat-card"><span>待支付订单</span><strong>${s.pendingCount}</strong></div>
        <div class="stat-card"><span>待发货/已发货</span><strong>${s.shippedCount}</strong></div>
        <div class="stat-card"><span>已完成订单</span><strong>${s.completedCount || 0}</strong></div>
        <div class="stat-card"><span>在售及全部商品</span><strong>${s.productCount}</strong></div>
      </div>
      <div class="notice">订单创建后锁定库存，30 分钟未支付会自动取消并归还库存。支付回调具备验签与幂等处理。</div>
    `;
  } catch (error) {
    $('#adminContent').innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

async function loadProducts() {
  try {
    const data = await api('/api/admin/products');
    $('#adminContent').innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>商品</th><th>售价</th><th>库存</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          ${data.products.map((product) => `
            <tr>
              <td><strong>${escapeHtml(product.name)}</strong><div class="small muted">${escapeHtml(product.slug)} · ${escapeHtml(product.category)}</div></td>
              <td>${money(product.price_cents)}</td>
              <td>${Number(product.stock)}</td>
              <td><span class="status-pill ${product.status === 'on' ? 'paid' : ''}">${product.status === 'on' ? '上架' : '下架'}</span></td>
              <td><div class="table-actions">
                <button class="btn btn-ghost btn-small" data-edit="${product.id}" type="button">编辑</button>
                <button class="btn btn-ghost btn-small" data-toggle="${product.id}" data-status="${product.status}" type="button">${product.status === 'on' ? '下架' : '上架'}</button>
                <button class="btn btn-ghost btn-small" data-delete="${product.id}" type="button">删除</button>
              </div></td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    `;
  } catch (error) {
    $('#adminContent').innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

async function loadOrders() {
  try {
    const data = await api('/api/admin/orders');
    const statusText = {
      pending_payment: '待支付',
      awaiting_confirmation: '待核销',
      paid: '待发货',
      shipped: '已发货',
      completed: '已完成',
      cancelled: '已取消'
    };
    $('#adminContent').innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>订单号</th><th>客户</th><th>金额</th><th>支付</th><th>状态</th><th>物流</th><th>操作</th></tr></thead>
        <tbody>
          ${data.orders.map((order) => `
            <tr>
              <td><strong>${escapeHtml(order.order_no)}</strong><div class="small muted">${escapeHtml(order.created_at)}</div></td>
              <td>${escapeHtml(order.customer_name)}<div class="small muted">${escapeHtml(order.phone)}</div></td>
              <td>${money(order.total_cents)}</td>
              <td>${order.payment_status === 'paid' ? '已支付' : (order.status === 'awaiting_confirmation' ? '待核销' : '未支付')}<div class="small muted">${escapeHtml(order.payment_method === 'wechat_qr' ? '微信收款码' : order.payment_method)}</div></td>
              <td><span class="status-pill ${escapeHtml(order.status)}">${statusText[order.status] || order.status}</span></td>
              <td>${order.shipment ? `<span class="logistics-tag ${escapeHtml(order.shipment.logistics_status || 'shipped')}">${LOGISTICS_TEXT[order.shipment.logistics_status] || '已发货'}</span><div class="small muted">${escapeHtml(order.shipment.companyName || order.shipment.company)}</div>` : '<span class="small muted">未发货</span>'}</td>
              <td><div class="table-actions">
                <button class="btn btn-ghost btn-small" data-order-detail="${escapeHtml(order.order_no)}" type="button">详情</button>
                <button class="btn btn-ghost btn-small" data-delete-order="${escapeHtml(order.order_no)}" type="button">删除</button>
                ${order.payment_method === 'wechat_qr' && order.payment_status !== 'paid' ? `<button class="btn btn-primary btn-small" data-confirm="${escapeHtml(order.order_no)}" type="button">确认收款</button>` : ''}
                ${order.payment_status === 'paid' && order.status !== 'completed' ? `<button class="btn btn-primary btn-small" data-ship="${escapeHtml(order.order_no)}" type="button">${order.shipment ? '修改物流' : '发货'}</button>` : ''}
                ${order.status === 'shipped' ? `<button class="btn btn-ghost btn-small" data-receive="${escapeHtml(order.order_no)}" type="button">确认收货</button>` : ''}
              </div></td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    `;
  } catch (error) {
    $('#adminContent').innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

async function loadLogistics() {
  try {
    const data = await api('/api/admin/orders');
    const shipped = data.orders.filter((order) => order.shipment);
    $('#adminContent').innerHTML = `
      <div class="notice">共 ${shipped.length} 笔已发货订单。点击「修改物流」可更正快递公司、运单号、状态与备注；点击「轨迹」可录入物流动态，客户在订单页即可看到。</div>
      ${shipped.length === 0 ? '<div class="notice">暂无已发货订单。发货后在「订单与发货」中录入运单号即可。</div>' : `
      <div class="table-wrap"><table>
        <thead><tr><th>订单号</th><th>收货人</th><th>快递 / 单号</th><th>物流状态</th><th>轨迹数</th><th>操作</th></tr></thead>
        <tbody>
          ${shipped.map((order) => {
            const s = order.shipment;
            return `
            <tr>
              <td><strong>${escapeHtml(order.order_no)}</strong></td>
              <td>${escapeHtml(order.customer_name)}<div class="small muted">${escapeHtml(order.phone)}</div></td>
              <td>${escapeHtml(s.companyName || s.company)}<div class="small muted">${escapeHtml(s.tracking_no)}</div></td>
              <td><span class="logistics-tag ${escapeHtml(s.logistics_status || 'shipped')}">${LOGISTICS_TEXT[s.logistics_status] || '已发货'}</span></td>
              <td>${(s.traces || []).length}</td>
              <td><div class="table-actions">
                <button class="btn btn-ghost btn-small" data-ship="${escapeHtml(order.order_no)}" type="button">修改物流</button>
                <button class="btn btn-ghost btn-small" data-trace="${escapeHtml(order.order_no)}" type="button">轨迹</button>
                <button class="btn btn-ghost btn-small" data-order-detail="${escapeHtml(order.order_no)}" type="button">详情</button>
                ${order.status === 'shipped' ? `<button class="btn btn-ghost btn-small" data-receive="${escapeHtml(order.order_no)}" type="button">确认收货</button>` : ''}
              </div></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`}
    `;
  } catch (error) {
    $('#adminContent').innerHTML = `<div class="notice">${escapeHtml(error.message)}</div>`;
  }
}

async function openProductForm(id) {
  try {
    const data = await api('/api/admin/products');
    const product = id ? data.products.find((item) => item.id === Number(id)) : null;
    const form = $('#productForm');
    form.reset();
    form.elements.id.value = product ? product.id : '';
    if (product) {
      Object.keys(product).forEach((key) => {
        if (form.elements[key]) {
          form.elements[key].value = key === 'badges' ? product.badges.join(',') : product[key];
        }
      });
      $('#editorContent').innerHTML = product.description || '';
      $('#imagePreview').src = product.image_url || '/images/logo.svg';
    } else {
      form.elements.image_url.value = '/images/';
      form.elements.category.value = '临朐特产';
      form.elements.origin.value = '山东潍坊临朐';
      form.elements.price_cents.value = '990';
      form.elements.stock.value = '50';
      $('#editorContent').innerHTML = '<p>在这里介绍商品的故事、产地与工艺……</p>';
      $('#imagePreview').src = '/images/logo.svg';
    }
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

    if (cmd === 'insertImage') {
      $('#editorImageFile').click();
      return;
    }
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
      const url = await uploadImage(file);
      document.execCommand('insertImage', false, url);
      toast('图片已插入详情');
    } catch (error) {
      toast(error.message);
    }
    event.target.value = '';
  });

  $('#uploadImageButton').addEventListener('click', () => $('#imageFile').click());
  $('#imageFile').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      toast('正在上传主图…');
      const url = await uploadImage(file);
      $('#imageUrlInput').value = url;
      $('#imagePreview').src = url;
      toast('主图已上传，保存商品后生效');
    } catch (error) {
      toast(error.message);
    }
    event.target.value = '';
  });
}

function showOrderDetail(order) {
  $('#orderDetailBody').innerHTML = `
    <div class="order-line"><span>订单号</span><strong>${escapeHtml(order.order_no)}</strong></div>
    <div class="order-line"><span>收货人</span><strong>${escapeHtml(order.customer_name)} ${escapeHtml(order.phone)}</strong></div>
    <div class="order-line"><span>地址</span><span>${escapeHtml(order.province)} ${escapeHtml(order.city)} ${escapeHtml(order.district)} ${escapeHtml(order.address)}</span></div>
    <div class="order-line"><span>支付方式</span><span>${escapeHtml(order.payment_method)}</span></div>
    <div class="order-line"><span>支付状态</span><span>${order.payment_status === 'paid' ? `已支付 · ${escapeHtml(order.paid_at || '')}` : '未支付'}</span></div>
    <div style="margin-top:14px"><strong>商品</strong></div>
    ${order.items.map((item) => `
      <div class="order-line"><span>${escapeHtml(item.name_snapshot)} × ${item.quantity}</span><strong>${money(item.price_cents * item.quantity)}</strong></div>
    `).join('')}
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

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const session = await api('/api/admin/session');
    if (session.authenticated) showShell();
  } catch (error) {
    // 未登录时保持登录页
  }

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify(values)
      });
      showShell();
    } catch (error) {
      toast(error.message);
    }
  });

  $('#logoutButton').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' });
    $('#adminShell').classList.add('hidden');
    $('#loginPage').classList.remove('hidden');
  });

  document.querySelectorAll('.admin-sidebar nav button').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });

  initEditor();
  $('#addProductButton').addEventListener('click', () => openProductForm());

  document.addEventListener('click', async (event) => {
    const edit = event.target.closest('[data-edit]');
    const toggle = event.target.closest('[data-toggle]');
    const remove = event.target.closest('[data-delete]');
    const ship = event.target.closest('[data-ship]');
    const trace = event.target.closest('[data-trace]');
    const receive = event.target.closest('[data-receive]');
    const confirm = event.target.closest('[data-confirm]');
    const deleteOrder = event.target.closest('[data-delete-order]');
    const detail = event.target.closest('[data-order-detail]');

    if (edit) openProductForm(edit.dataset.edit);

    if (toggle) {
      try {
        await api(`/api/admin/products/${toggle.dataset.toggle}`, {
          method: 'PUT',
          body: JSON.stringify({ status: toggle.dataset.status === 'on' ? 'off' : 'on' })
        });
        await loadProducts();
      } catch (error) {
        toast(error.message);
      }
    }

    if (remove && window.confirm('确定删除该商品？历史订单中的商品快照不会受影响。')) {
      try {
        await api(`/api/admin/products/${remove.dataset.delete}`, { method: 'DELETE' });
        await loadProducts();
      } catch (error) {
        toast(error.message);
      }
    }

    if (deleteOrder && window.confirm('确定删除该订单？此操作不可恢复，未支付订单占用的库存会归还。')) {
      try {
        await api(`/api/admin/orders/${encodeURIComponent(deleteOrder.dataset.deleteOrder)}`, { method: 'DELETE' });
        await loadOrders();
        toast('订单已删除');
      } catch (error) {
        toast(error.message);
      }
    }

    if (confirm) {
      if (!window.confirm('请确认已在微信中收到该订单的款项，确认后订单将生效并进入待发货。')) return;
      try {
        await api(`/api/admin/orders/${encodeURIComponent(confirm.dataset.confirm)}/confirm`, {
          method: 'POST',
          body: JSON.stringify({ note: '后台人工核销' })
        });
        await loadOrders();
        toast('收款已确认，订单已生效');
      } catch (error) {
        toast(error.message);
      }
    }

    if (ship) {
      const orderNo = ship.dataset.ship;
      const data = await api('/api/admin/orders');
      const order = data.orders.find((item) => item.order_no === orderNo);
      const form = $('#shipForm');
      form.reset();
      form.elements.orderNo.value = orderNo;
      const isEdit = Boolean(order && order.shipment);
      form.elements.mode.value = isEdit ? 'edit' : 'ship';
      $('#shipModalTitle').textContent = isEdit ? '修改物流信息' : '填写物流信息';
      $('#shipSubmitButton').textContent = isEdit ? '保存修改' : '确认发货';
      if (isEdit) {
        form.elements.company.value = order.shipment.company;
        form.elements.trackingNo.value = order.shipment.tracking_no;
        form.elements.logisticsStatus.value = order.shipment.logistics_status || 'shipped';
        form.elements.note.value = order.shipment.note || '';
      }
      openModal('shipModal');
    }

    if (trace) {
      $('#traceForm').reset();
      $('#traceForm').elements.orderNo.value = trace.dataset.trace;
      openModal('traceModal');
    }

    if (receive) {
      if (!window.confirm('确认已收到货？订单将标记为已完成。')) return;
      try {
        await api(`/api/admin/orders/${encodeURIComponent(receive.dataset.receive)}/receive`, {
          method: 'POST',
          body: '{}'
        });
        closeModal('orderDetailModal');
        await loadOrders();
        toast('订单已完成');
      } catch (error) {
        toast(error.message);
      }
    }

    if (detail) {
      try {
        const data = await api('/api/admin/orders');
        const order = data.orders.find((item) => item.order_no === detail.dataset.orderDetail);
        if (order) showOrderDetail(order);
      } catch (error) {
        toast(error.message);
      }
    }
  });

  $('#productForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    values.badges = String(values.badges || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    values.description = $('#editorContent').innerHTML;
    const id = values.id;
    delete values.id;
    try {
      if (id) {
        await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(values) });
      } else {
        await api('/api/admin/products', { method: 'POST', body: JSON.stringify(values) });
      }
      closeModal('productModal');
      await loadProducts();
      toast('商品已保存');
    } catch (error) {
      toast(error.message);
    }
  });

  $('#shipForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const payload = {
      company: values.company,
      trackingNo: values.trackingNo,
      logisticsStatus: values.logisticsStatus,
      note: values.note
    };
    try {
      const isEdit = values.mode === 'edit';
      await api(`/api/admin/orders/${encodeURIComponent(values.orderNo)}/${isEdit ? 'logistics' : 'ship'}`, {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify(payload)
      });
      closeModal('shipModal');
      closeModal('orderDetailModal');
      const activeTab = document.querySelector('.admin-sidebar nav button.active');
      const tab = activeTab ? activeTab.dataset.tab : 'orders';
      if (tab === 'logistics') await loadLogistics();
      else await loadOrders();
      toast(isEdit ? '物流信息已更新' : '发货信息已保存');
    } catch (error) {
      toast(error.message);
    }
  });

  $('#traceForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await api(`/api/admin/orders/${encodeURIComponent(values.orderNo)}/traces`, {
        method: 'POST',
        body: JSON.stringify({ time: values.time, status: values.status, context: values.context })
      });
      closeModal('traceModal');
      closeModal('orderDetailModal');
      const activeTab = document.querySelector('.admin-sidebar nav button.active');
      const tab = activeTab ? activeTab.dataset.tab : 'logistics';
      if (tab === 'logistics') await loadLogistics();
      else await loadOrders();
      toast('物流轨迹已添加');
    } catch (error) {
      toast(error.message);
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => closeModal(button.dataset.closeModal));
  });
});
