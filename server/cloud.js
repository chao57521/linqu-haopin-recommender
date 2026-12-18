'use strict';

// 云数据库同步层：
// 1) 本地 SQLite（sql.js 单文件）仍是实时读写层，保证现有同步事务逻辑不变；
// 2) 每次商品 / 订单 / 配置写入成功后，防抖地把全量快照镜像到云数据库
//    （shop_products / shop_orders / shop_config）；
// 3) 服务启动时若本地库为空（例如容器重建、磁盘丢失），自动从云数据库恢复。

const cloudConfig = require('./cloud-config');

let client = null;
let lastSync = { at: '', ok: null, error: '', products: 0, orders: 0 };
let debounceTimer = null;
let chain = Promise.resolve();

function isEnabled() {
  return process.env.CLOUD_SYNC !== 'off' && Boolean(cloudConfig.endpoint && cloudConfig.publishableKey);
}

function getClient() {
  if (!client) {
    const { createWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk');
    client = createWorkBuddyCloud({
      endpoint: process.env.CLOUD_ENDPOINT || cloudConfig.endpoint,
      oauthRelayBaseUrl: cloudConfig.oauthRelayBaseUrl,
      publishableKey: process.env.CLOUD_PUBLISHABLE_KEY || cloudConfig.publishableKey
    });
  }
  return client;
}

function toIso(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return text.replace(' ', 'T') + 'Z';
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function fromIso(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

function nowSqlite() {
  const { db } = require('./db');
  return db.prepare("SELECT datetime('now') AS value").get().value;
}

function localSnapshot() {
  const { db } = require('./db');

  const products = db.prepare('SELECT * FROM products ORDER BY id ASC').all().map((row) => {
    const media = db
      .prepare('SELECT type, url, sort_order FROM product_media WHERE product_id = ? ORDER BY sort_order ASC, id ASC')
      .all(row.id);
    const images = media.filter((item) => item.type === 'image').map((item) => item.url);
    const video = media.find((item) => item.type === 'video') || null;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      subtitle: row.subtitle || '',
      description: row.description || '',
      price_cents: row.price_cents,
      original_price_cents: row.original_price_cents || 0,
      stock: row.stock,
      category: row.category || '',
      image_url: row.image_url || '',
      origin: row.origin || '',
      weight_g: row.weight_g || 0,
      badges: parseJson(row.badges, []),
      status: row.status,
      shipping_template_id: row.shipping_template_id || 0,
      images,
      video: video ? { type: 'video', url: video.url, sort_order: video.sort_order } : null,
      media: media.map((item) => ({ type: item.type, url: item.url, sort_order: item.sort_order })),
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at)
    };
  });

  const orders = db.prepare('SELECT * FROM orders ORDER BY id ASC').all().map((row) => {
    const items = db
      .prepare('SELECT product_id, name_snapshot, price_cents, quantity, image_url FROM order_items WHERE order_id = ? ORDER BY id ASC')
      .all(row.id);
    const shipmentRow = db.prepare('SELECT * FROM shipments WHERE order_id = ?').get(row.id);
    let shipment = null;
    if (shipmentRow) {
      const traces = db
        .prepare('SELECT time, status, context, source, created_at FROM shipment_traces WHERE shipment_id = ? ORDER BY id ASC')
        .all(shipmentRow.id);
      shipment = {
        company: shipmentRow.company,
        tracking_no: shipmentRow.tracking_no,
        status: shipmentRow.status,
        logistics_status: shipmentRow.logistics_status,
        note: shipmentRow.note || '',
        tracking: parseJson(shipmentRow.tracking_json, {}),
        shipped_at: toIso(shipmentRow.shipped_at),
        updated_at: toIso(shipmentRow.updated_at),
        created_at: toIso(shipmentRow.created_at),
        traces: traces.map((trace) => ({
          time: trace.time,
          status: trace.status,
          context: trace.context,
          source: trace.source,
          created_at: toIso(trace.created_at)
        }))
      };
    }
    const history = db
      .prepare('SELECT operator, action, note, status, created_at FROM order_operate_history WHERE order_id = ? ORDER BY id ASC')
      .all(row.id)
      .map((item) => ({ ...item, created_at: toIso(item.created_at) }));

    return {
      order_no: row.order_no,
      customer_name: row.customer_name,
      phone: row.phone,
      province: row.province || '',
      city: row.city || '',
      district: row.district || '',
      address: row.address,
      note: row.note || '',
      subtotal_cents: row.subtotal_cents,
      shipping_fee_cents: row.shipping_fee_cents || 0,
      total_cents: row.total_cents,
      status: row.status,
      payment_method: row.payment_method,
      payment_status: row.payment_status,
      paid_at: toIso(row.paid_at),
      shipping_template_id: row.shipping_template_id || 0,
      shipping_template_name: row.shipping_template_name || '',
      items,
      shipment,
      history,
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at)
    };
  });

  const config = {
    addresses: db.prepare('SELECT * FROM address_book ORDER BY id ASC').all().map((item) => ({
      ...item,
      created_at: toIso(item.created_at),
      updated_at: toIso(item.updated_at)
    })),
    shippingTemplates: db.prepare('SELECT * FROM shipping_templates ORDER BY id ASC').all().map((template) => ({
      ...template,
      created_at: toIso(template.created_at),
      updated_at: toIso(template.updated_at),
      regions: db
        .prepare('SELECT province, extra_fee_cents FROM shipping_template_regions WHERE template_id = ? ORDER BY id ASC')
        .all(template.id)
    })),
    logisticsCompanies: db.prepare('SELECT * FROM logistics_companies ORDER BY sort_order ASC, id ASC').all().map((item) => ({
      ...item,
      created_at: toIso(item.created_at)
    }))
  };

  return { products, orders, config };
}

async function upsertRows(table, rows, conflictColumn) {
  if (rows.length === 0) return;
  const { error } = await getClient().database.from(table).upsert(rows, { onConflict: conflictColumn });
  if (error) throw new Error(`${table} 写入失败：${error.message}`);
}

async function removeStale(table, keyColumn, cloudRows, localKeys, label) {
  const stale = (cloudRows || [])
    .map((row) => row[keyColumn])
    .filter((value) => !localKeys.has(typeof value === 'number' ? value : String(value)));
  if (stale.length === 0) return;
  const { error } = await getClient().database.from(table).delete().in(keyColumn, stale);
  if (error) throw new Error(`清理云端${label}失败：${error.message}`);
}

async function pushSnapshot() {
  const database = getClient().database;
  const snapshot = localSnapshot();

  await upsertRows('shop_products', snapshot.products, 'id');
  const { data: cloudProducts, error: productReadError } = await database.from('shop_products').select('id');
  if (productReadError) throw new Error(`读取云端商品失败：${productReadError.message}`);
  await removeStale('shop_products', 'id', cloudProducts, new Set(snapshot.products.map((item) => item.id)), '商品');

  await upsertRows('shop_orders', snapshot.orders, 'order_no');
  const { data: cloudOrders, error: orderReadError } = await database.from('shop_orders').select('order_no');
  if (orderReadError) throw new Error(`读取云端订单失败：${orderReadError.message}`);
  await removeStale('shop_orders', 'order_no', cloudOrders, new Set(snapshot.orders.map((item) => item.order_no)), '订单');

  const { error: configError } = await database
    .from('shop_config')
    .upsert({ key: 'shop', value: snapshot.config, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (configError) throw new Error(`shop_config 写入失败：${configError.message}`);

  return { products: snapshot.products.length, orders: snapshot.orders.length };
}

// 串行执行的同步入口，避免并发写冲突
function runSync(reason = 'manual') {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  chain = chain.then(async () => {
    try {
      const result = await pushSnapshot();
      lastSync = {
        at: new Date().toISOString(),
        ok: true,
        error: '',
        products: result.products,
        orders: result.orders
      };
      console.log(`[cloud] 已同步云数据库（商品 ${result.products}，订单 ${result.orders}，${reason}）`);
    } catch (error) {
      lastSync = { at: new Date().toISOString(), ok: false, error: error.message, products: 0, orders: 0 };
      console.error('[cloud] 同步失败：', error.message);
    }
  });
  return chain;
}

function scheduleSync(delay = 600) {
  if (!isEnabled()) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    runSync('自动');
  }, delay);
  if (debounceTimer.unref) debounceTimer.unref();
}

function restoreProductRow(row) {
  const { db } = require('./db');
  const createdAt = fromIso(row.created_at) || nowSqlite();
  const updatedAt = fromIso(row.updated_at) || createdAt;
  db.prepare(`
    INSERT INTO products
      (id, slug, name, subtitle, description, price_cents, original_price_cents, stock,
       category, image_url, origin, weight_g, badges, shipping_template_id, status, created_at, updated_at)
    VALUES
      (@id, @slug, @name, @subtitle, @description, @price_cents, @original_price_cents, @stock,
       @category, @image_url, @origin, @weight_g, @badges, @shipping_template_id, @status, @created_at, @updated_at)
  `).run({
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    subtitle: row.subtitle || '',
    description: row.description || '',
    price_cents: Number(row.price_cents || 0),
    original_price_cents: Number(row.original_price_cents || 0),
    stock: Number(row.stock || 0),
    category: row.category || '临朐特产',
    image_url: row.image_url || '',
    origin: row.origin || '山东潍坊临朐',
    weight_g: Number(row.weight_g || 0),
    badges: JSON.stringify(Array.isArray(row.badges) ? row.badges : []),
    shipping_template_id: Number(row.shipping_template_id || 0),
    status: row.status === 'off' ? 'off' : 'on',
    created_at: createdAt,
    updated_at: updatedAt
  });

  const media = Array.isArray(row.media) && row.media.length
    ? row.media
    : (Array.isArray(row.images) ? row.images : []).map((url, index) => ({ type: 'image', url, sort_order: index }));
  const insertMedia = db.prepare('INSERT INTO product_media (product_id, type, url, sort_order) VALUES (?, ?, ?, ?)');
  media.forEach((item, index) => {
    if (!item || !item.url) return;
    insertMedia.run(Number(row.id), item.type === 'video' ? 'video' : 'image', String(item.url), Number(item.sort_order ?? index));
  });
}

function restoreOrderRow(row) {
  const { db } = require('./db');
  const createdAt = fromIso(row.created_at) || nowSqlite();
  const updatedAt = fromIso(row.updated_at) || createdAt;
  const result = db.prepare(`
    INSERT INTO orders
      (order_no, customer_name, phone, province, city, district, address, note,
       subtotal_cents, shipping_fee_cents, total_cents, status, payment_method, payment_status,
       paid_at, shipping_template_id, shipping_template_name, created_at, updated_at)
    VALUES
      (@order_no, @customer_name, @phone, @province, @city, @district, @address, @note,
       @subtotal_cents, @shipping_fee_cents, @total_cents, @status, @payment_method, @payment_status,
       @paid_at, @shipping_template_id, @shipping_template_name, @created_at, @updated_at)
  `).run({
    order_no: row.order_no,
    customer_name: row.customer_name,
    phone: row.phone,
    province: row.province || '',
    city: row.city || '',
    district: row.district || '',
    address: row.address,
    note: row.note || '',
    subtotal_cents: Number(row.subtotal_cents || 0),
    shipping_fee_cents: Number(row.shipping_fee_cents || 0),
    total_cents: Number(row.total_cents || 0),
    status: row.status || 'pending_payment',
    payment_method: row.payment_method || 'wechat_qr',
    payment_status: row.payment_status || 'unpaid',
    paid_at: row.paid_at ? fromIso(row.paid_at) : null,
    shipping_template_id: Number(row.shipping_template_id || 0),
    shipping_template_name: row.shipping_template_name || '',
    created_at: createdAt,
    updated_at: updatedAt
  });
  const orderId = Number(result.lastInsertRowid);

  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, name_snapshot, price_cents, quantity, image_url)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const item of Array.isArray(row.items) ? row.items : []) {
    insertItem.run(
      orderId,
      Number(item.product_id || 0),
      item.name_snapshot || '',
      Number(item.price_cents || 0),
      Number(item.quantity || 1),
      item.image_url || ''
    );
  }

  if (row.shipment && row.shipment.company) {
    const shipment = row.shipment;
    const shipmentResult = db.prepare(`
      INSERT INTO shipments (order_id, company, tracking_no, status, logistics_status, note, tracking_json, shipped_at, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      shipment.company,
      shipment.tracking_no || '',
      shipment.status || 'shipped',
      shipment.logistics_status || 'shipped',
      shipment.note || '',
      JSON.stringify(shipment.tracking || {}),
      fromIso(shipment.shipped_at) || createdAt,
      fromIso(shipment.updated_at) || createdAt,
      fromIso(shipment.created_at) || createdAt
    );
    const shipmentId = Number(shipmentResult.lastInsertRowid);
    const insertTrace = db.prepare(
      'INSERT INTO shipment_traces (shipment_id, time, status, context, source, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const trace of Array.isArray(shipment.traces) ? shipment.traces : []) {
      insertTrace.run(
        shipmentId,
        trace.time || '',
        trace.status || '',
        trace.context || '',
        trace.source || 'manual',
        fromIso(trace.created_at) || createdAt
      );
    }
  }

  const insertHistory = db.prepare(
    'INSERT INTO order_operate_history (order_id, operator, action, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const item of Array.isArray(row.history) ? row.history : []) {
    insertHistory.run(
      orderId,
      item.operator || '系统',
      item.action || '',
      item.note || '',
      item.status || '',
      fromIso(item.created_at) || createdAt
    );
  }
}

function restoreConfig(config) {
  const { db } = require('./db');
  if (!config || typeof config !== 'object') return;

  if (db.prepare('SELECT COUNT(*) AS count FROM address_book').get().count === 0) {
    const insert = db.prepare(`
      INSERT INTO address_book
        (id, label, receiver, phone, province, city, district, detail, usage, is_default, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of Array.isArray(config.addresses) ? config.addresses : []) {
      insert.run(
        Number(item.id),
        item.label || '',
        item.receiver || '',
        item.phone || '',
        item.province || '',
        item.city || '',
        item.district || '',
        item.detail || '',
        item.usage || 'shipping',
        Number(item.is_default || 0),
        fromIso(item.created_at) || nowSqlite(),
        fromIso(item.updated_at) || nowSqlite()
      );
    }
  }

  if (db.prepare('SELECT COUNT(*) AS count FROM shipping_templates').get().count === 0) {
    const insertTemplate = db.prepare(`
      INSERT INTO shipping_templates
        (id, name, charge_type, first_fee_cents, first_unit, add_fee_cents, add_unit, free_amount_cents, is_default, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRegion = db.prepare(
      'INSERT INTO shipping_template_regions (template_id, province, extra_fee_cents, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const item of Array.isArray(config.shippingTemplates) ? config.shippingTemplates : []) {
      const createdAt = fromIso(item.created_at) || nowSqlite();
      insertTemplate.run(
        Number(item.id),
        item.name || '',
        item.charge_type || 'fixed',
        Number(item.first_fee_cents || 0),
        Number(item.first_unit || 1000),
        Number(item.add_fee_cents || 0),
        Number(item.add_unit || 1000),
        Number(item.free_amount_cents || 0),
        Number(item.is_default || 0),
        item.status === 'off' ? 'off' : 'on',
        createdAt,
        fromIso(item.updated_at) || createdAt
      );
      for (const region of Array.isArray(item.regions) ? item.regions : []) {
        insertRegion.run(Number(item.id), region.province || '', Number(region.extra_fee_cents || 0), createdAt);
      }
    }
  }

  if (db.prepare('SELECT COUNT(*) AS count FROM logistics_companies').get().count === 0) {
    const insert = db.prepare(
      'INSERT INTO logistics_companies (id, code, name, enabled, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const item of Array.isArray(config.logisticsCompanies) ? config.logisticsCompanies : []) {
      insert.run(
        Number(item.id),
        item.code || '',
        item.name || '',
        Number(item.enabled ?? 1),
        Number(item.sort_order || 0),
        fromIso(item.created_at) || nowSqlite()
      );
    }
  }
}

// 本地为空时从云数据库恢复；在任何本地写入 / seed 之前调用
async function restoreIfEmpty() {
  if (!isEnabled()) return { restored: false, reason: 'disabled' };
  const { db } = require('./db');
  const localProducts = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  const localOrders = db.prepare('SELECT COUNT(*) AS count FROM orders').get().count;
  if (localProducts > 0 || localOrders > 0) return { restored: false, reason: 'local-not-empty' };

  let cloud;
  try {
    const database = getClient().database;
    const [productsRes, ordersRes, configRes] = await Promise.all([
      database.from('shop_products').select('*').order('id', { ascending: true }),
      database.from('shop_orders').select('*').order('created_at', { ascending: true }),
      database.from('shop_config').select('*').eq('key', 'shop').maybeSingle()
    ]);
    if (productsRes.error) throw new Error(productsRes.error.message);
    if (ordersRes.error) throw new Error(ordersRes.error.message);
    if (configRes.error) throw new Error(configRes.error.message);
    cloud = { products: productsRes.data || [], orders: ordersRes.data || [], config: configRes.data ? configRes.data.value : null };
  } catch (error) {
    console.error('[cloud] 读取云端数据失败：', error.message);
    return { restored: false, reason: 'cloud-error', error: error.message };
  }

  if (cloud.products.length === 0 && cloud.orders.length === 0 && !cloud.config) {
    return { restored: false, reason: 'cloud-empty' };
  }

  const restore = db.transaction(() => {
    restoreConfig(cloud.config);
    cloud.products.forEach(restoreProductRow);
    cloud.orders.forEach(restoreOrderRow);
  });
  restore();
  db.persist();
  console.log(`[cloud] 已从云数据库恢复：商品 ${cloud.products.length}，订单 ${cloud.orders.length}`);
  return { restored: true, products: cloud.products.length, orders: cloud.orders.length };
}

function status() {
  let local = { products: 0, orders: 0 };
  try {
    const { db } = require('./db');
    local = {
      products: db.prepare('SELECT COUNT(*) AS count FROM products').get().count,
      orders: db.prepare('SELECT COUNT(*) AS count FROM orders').get().count
    };
  } catch (error) {
    // 数据库尚未初始化时返回 0
  }
  return {
    enabled: isEnabled(),
    resourceId: cloudConfig.resourceId,
    lastSync,
    local
  };
}

module.exports = {
  isEnabled,
  runSync,
  scheduleSync,
  restoreIfEmpty,
  status,
  localSnapshot
};
