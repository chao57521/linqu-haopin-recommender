'use strict';

const crypto = require('crypto');
const { db } = require('./db');
const { sanitizeHtml } = require('./sanitize');

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function generateOrderNo() {
  const time = Date.now().toString().slice(-10);
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LQ${time}${random}`;
}

function parseBadges(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function productRow(row) {
  if (!row) return null;
  return { ...row, badges: parseBadges(row.badges) };
}

function listProducts(onlyOn = true) {
  const sql = `SELECT * FROM products ${onlyOn ? "WHERE status = 'on'" : ''} ORDER BY id ASC`;
  return db.prepare(sql).all().map(productRow);
}

function getProductById(id) {
  return productRow(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
}

function getProductBySlug(slug) {
  return productRow(db.prepare('SELECT * FROM products WHERE slug = ?').get(slug));
}

function saveProduct(input) {
  const data = {
    slug: String(input.slug || '').trim(),
    name: String(input.name || '').trim(),
    subtitle: String(input.subtitle || '').trim(),
    description: sanitizeHtml(input.description),
    price_cents: Number(input.price_cents),
    original_price_cents: Number(input.original_price_cents || 0),
    stock: Number(input.stock),
    category: String(input.category || '临朐特产').trim(),
    image_url: String(input.image_url || '').trim(),
    origin: String(input.origin || '山东潍坊临朐').trim(),
    weight_g: Number(input.weight_g || 0),
    badges: JSON.stringify(Array.isArray(input.badges) ? input.badges : []),
    status: input.status === 'off' ? 'off' : 'on'
  };

  if (!data.slug || !data.name) throw fail('商品标识和名称不能为空');
  if (!Number.isInteger(data.price_cents) || data.price_cents < 0) throw fail('售价必须为非负整数分');
  if (!Number.isInteger(data.stock) || data.stock < 0) throw fail('库存必须为非负整数');

  if (input.id) {
    db.prepare(`
      UPDATE products SET
        slug=@slug, name=@name, subtitle=@subtitle, description=@description,
        price_cents=@price_cents, original_price_cents=@original_price_cents,
        stock=@stock, category=@category, image_url=@image_url, origin=@origin,
        weight_g=@weight_g, badges=@badges, status=@status,
        updated_at=datetime('now')
      WHERE id=@id
    `).run({ ...data, id: Number(input.id) });
    return getProductById(Number(input.id));
  }

  const result = db.prepare(`
    INSERT INTO products
      (slug, name, subtitle, description, price_cents, original_price_cents, stock,
       category, image_url, origin, weight_g, badges, status)
    VALUES
      (@slug, @name, @subtitle, @description, @price_cents, @original_price_cents, @stock,
       @category, @image_url, @origin, @weight_g, @badges, @status)
  `).run(data);
  return getProductById(Number(result.lastInsertRowid));
}

function deleteProduct(id) {
  const product = getProductById(id);
  if (!product) throw fail('商品不存在', 404);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  return product;
}

function getOrderByNo(orderNo) {
  const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) return null;
  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(order.id);
  const shipmentRow = db.prepare('SELECT * FROM shipments WHERE order_id = ?').get(order.id);
  let shipment = null;
  if (shipmentRow) {
    shipment = {
      ...shipmentRow,
      tracking: (() => {
        try {
          return JSON.parse(shipmentRow.tracking_json || '{}');
        } catch (error) {
          return {};
        }
      })()
    };
  }
  return { ...order, items, shipment };
}

function createOrder(payload) {
  const name = String(payload.customer_name || '').trim();
  const phone = String(payload.phone || '').trim();
  const address = String(payload.address || '').trim();
  const method = ['wechat', 'wechat_qr', 'alipay', 'demo'].includes(payload.payment_method)
    ? payload.payment_method
    : 'wechat_qr';

  if (!name) throw fail('请填写收货人姓名');
  if (!/^1[3-9]\d{9}$/.test(phone)) throw fail('请填写正确的手机号');
  if (address.length < 5) throw fail('请填写详细收货地址');
  if (!Array.isArray(payload.items) || payload.items.length === 0) throw fail('购物车为空');

  const merged = new Map();
  for (const item of payload.items) {
    const productId = Number(item.productId);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw fail('商品数量不合法');
    }
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }

  const orderNo = generateOrderNo();
  const create = db.transaction(() => {
    let subtotal = 0;
    const lines = [];

    for (const [productId, quantity] of merged.entries()) {
      const product = getProductById(productId);
      if (!product || product.status !== 'on') throw fail('部分商品已下架，请刷新后重试');
      if (product.stock < quantity) throw fail(`${product.name} 库存不足`);
      const changed = db
        .prepare("UPDATE products SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND stock >= ?")
        .run(quantity, productId, quantity).changes;
      if (changed !== 1) throw fail(`${product.name} 库存不足，请刷新后重试`);
      subtotal += product.price_cents * quantity;
      lines.push({
        product_id: productId,
        name_snapshot: product.name,
        price_cents: product.price_cents,
        quantity,
        image_url: product.image_url
      });
    }

    const shippingFee = subtotal >= 9900 ? 0 : 800;
    const result = db.prepare(`
      INSERT INTO orders
        (order_no, customer_name, phone, province, city, district, address, note,
         subtotal_cents, shipping_fee_cents, total_cents, payment_method)
      VALUES
        (@order_no, @customer_name, @phone, @province, @city, @district, @address, @note,
         @subtotal_cents, @shipping_fee_cents, @total_cents, @payment_method)
    `).run({
      order_no: orderNo,
      customer_name: name,
      phone,
      province: String(payload.province || '').trim(),
      city: String(payload.city || '').trim(),
      district: String(payload.district || '').trim(),
      address,
      note: String(payload.note || '').trim(),
      subtotal_cents: subtotal,
      shipping_fee_cents: shippingFee,
      total_cents: subtotal + shippingFee,
      payment_method: method
    });

    const orderId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO order_items
        (order_id, product_id, name_snapshot, price_cents, quantity, image_url)
      VALUES
        (@order_id, @product_id, @name_snapshot, @price_cents, @quantity, @image_url)
    `);
    for (const line of lines) insertItem.run({ ...line, order_id: orderId });
  });

  create();
  return getOrderByNo(orderNo);
}

function markOrderPaid(orderNo, provider, transactionId = '', payload = {}) {
  const update = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
    if (!order) throw fail('订单不存在', 404);
    if (order.payment_status === 'paid') return { alreadyPaid: true, order: getOrderByNo(orderNo) };

    db.prepare(`
      UPDATE orders
      SET status='paid', payment_status='paid', paid_at=datetime('now'), updated_at=datetime('now')
      WHERE id = ? AND payment_status != 'paid'
    `).run(order.id);

    db.prepare(`
      INSERT OR IGNORE INTO payment_events
        (order_id, provider, event_id, event_type, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(order.id, provider, transactionId || `${provider}-${orderNo}`, 'paid', JSON.stringify(payload));

    return { alreadyPaid: false, order: getOrderByNo(orderNo) };
  });
  return update();
}

// 个人收款码：用户扫码付款后声明已付款，订单进入待核销状态（此时尚未确认收款）
function claimQrPayment(orderNo) {
  const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) throw fail('订单不存在', 404);
  if (order.payment_method !== 'wechat_qr') throw fail('该订单不是收款码支付');
  if (order.payment_status === 'paid') return { alreadyPaid: true, order: getOrderByNo(orderNo) };
  if (order.status === 'awaiting_confirmation') return { alreadyClaimed: true, order: getOrderByNo(orderNo) };
  if (order.status === 'cancelled') throw fail('订单已取消，请重新下单');

  db.prepare("UPDATE orders SET status = 'awaiting_confirmation', updated_at = datetime('now') WHERE id = ?")
    .run(order.id);
  db.prepare(`
    INSERT OR IGNORE INTO payment_events (order_id, provider, event_id, event_type, payload_json)
    VALUES (?, 'wechat_qr', ?, 'claimed', ?)
  `).run(order.id, `claim-${orderNo}`, JSON.stringify({ at: new Date().toISOString() }));
  return { alreadyClaimed: false, order: getOrderByNo(orderNo) };
}

// 后台核销：商家在微信确认收到款项后，手动确认收款，订单转为已支付
function confirmQrPayment(orderNo, note = '') {
  const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) throw fail('订单不存在', 404);
  if (order.payment_method !== 'wechat_qr') throw fail('该订单不是收款码支付');
  if (order.payment_status === 'paid') return { alreadyPaid: true, order: getOrderByNo(orderNo) };

  const result = markOrderPaid(orderNo, 'wechat_qr', `manual-${orderNo}`, {
    mode: 'wechat_qr',
    note: String(note || '').trim()
  });
  return result;
}

// 删除订单及其关联记录；未支付订单归还占用的库存
function deleteOrder(orderNo) {
  const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) throw fail('订单不存在', 404);
  const remove = db.transaction(() => {
    if (order.payment_status !== 'paid' && order.status !== 'cancelled') {
      const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
      for (const item of items) {
        db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(item.quantity, item.product_id);
      }
    }
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(order.id);
    db.prepare('DELETE FROM payment_events WHERE order_id = ?').run(order.id);
    db.prepare('DELETE FROM shipments WHERE order_id = ?').run(order.id);
    db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
  });
  remove();
  return order;
}

function shipOrder(orderNo, company, trackingNo) {
  const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) throw fail('订单不存在', 404);
  if (order.payment_status !== 'paid') throw fail('未支付订单不能发货');
  if (!company || !trackingNo) throw fail('请填写快递公司和运单号');

  db.prepare(`
    INSERT INTO shipments (order_id, company, tracking_no)
    VALUES (?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET
      company=excluded.company,
      tracking_no=excluded.tracking_no,
      status='shipped',
      shipped_at=datetime('now')
  `).run(order.id, String(company).trim(), String(trackingNo).trim());
  db.prepare("UPDATE orders SET status='shipped', updated_at=datetime('now') WHERE id = ?").run(order.id);
  return getOrderByNo(orderNo);
}

function saveTracking(orderNo, tracking) {
  const order = db.prepare('SELECT id FROM orders WHERE order_no = ?').get(orderNo);
  if (!order) return;
  db.prepare('UPDATE shipments SET tracking_json = ?, status = ? WHERE order_id = ?').run(
    JSON.stringify(tracking || {}),
    tracking && Array.isArray(tracking.data) && tracking.data.length ? 'shipped' : 'shipped',
    order.id
  );
}

function listOrders() {
  const orders = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  return orders.map((order) => getOrderByNo(order.order_no));
}

function dashboardStats() {
  const productCount = db.prepare('SELECT COUNT(*) AS value FROM products').get().value;
  const orderCount = db.prepare('SELECT COUNT(*) AS value FROM orders').get().value;
  const paidCount = db.prepare("SELECT COUNT(*) AS value FROM orders WHERE payment_status='paid'").get().value;
  const pendingCount = db.prepare("SELECT COUNT(*) AS value FROM orders WHERE status='pending_payment'").get().value;
  const shippedCount = db.prepare("SELECT COUNT(*) AS value FROM orders WHERE status='shipped'").get().value;
  const revenue = db.prepare("SELECT COALESCE(SUM(total_cents),0) AS value FROM orders WHERE payment_status='paid'").get().value;
  const todayRevenue = db.prepare(`
    SELECT COALESCE(SUM(total_cents),0) AS value
    FROM orders WHERE payment_status='paid' AND date(paid_at) = date('now')
  `).get().value;
  return { productCount, orderCount, paidCount, pendingCount, shippedCount, revenue, todayRevenue };
}

function cancelExpiredOrders() {
  const expired = db.prepare(`
    SELECT id, order_no FROM orders
    WHERE status='pending_payment' AND created_at < datetime('now', '-30 minutes')
  `).all();
  if (expired.length === 0) return 0;

  const cancel = db.transaction(() => {
    for (const order of expired) {
      const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
      for (const item of items) {
        db.prepare('UPDATE products SET stock = stock + ?, updated_at = datetime(\'now\') WHERE id = ?')
          .run(item.quantity, item.product_id);
      }
      db.prepare("UPDATE orders SET status='cancelled', updated_at=datetime('now') WHERE id = ?").run(order.id);
    }
  });
  cancel();
  return expired.length;
}

module.exports = {
  fail,
  listProducts,
  getProductById,
  getProductBySlug,
  saveProduct,
  deleteProduct,
  getOrderByNo,
  createOrder,
  markOrderPaid,
  claimQrPayment,
  confirmQrPayment,
  deleteOrder,
  shipOrder,
  saveTracking,
  listOrders,
  dashboardStats,
  cancelExpiredOrders
};
