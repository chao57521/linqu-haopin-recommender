'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('./sqlite-compat');
const { COMPANIES } = require('./logistics');

const rootDir = path.join(__dirname, '..');
const dbPath = path.isAbsolute(process.env.DB_PATH || '')
  ? process.env.DB_PATH
  : path.join(rootDir, process.env.DB_PATH || './data/shop.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  original_price_cents INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
  category TEXT NOT NULL DEFAULT '临朐特产',
  image_url TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '山东潍坊临朐',
  weight_g INTEGER NOT NULL DEFAULT 0,
  badges TEXT NOT NULL DEFAULT '[]',
  shipping_template_id INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'on' CHECK(status IN ('on', 'off')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 商品图库：最多 5 张主图 + 1 个视频（参考成熟电商 pms_product_album 设计）
CREATE TABLE IF NOT EXISTS product_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'image' CHECK(type IN ('image', 'video')),
  url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_media_product ON product_media(product_id);

-- 地址库：发货/退货/售后地址统一管理（参考 oms_company_address）
CREATE TABLE IF NOT EXISTS address_book (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL DEFAULT '',
  receiver TEXT NOT NULL,
  phone TEXT NOT NULL,
  province TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL,
  usage TEXT NOT NULL DEFAULT 'shipping' CHECK(usage IN ('shipping', 'return', 'both')),
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 运费模板：固定运费 / 按重量 / 按件数 / 包邮，支持满额包邮
CREATE TABLE IF NOT EXISTS shipping_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  charge_type TEXT NOT NULL DEFAULT 'fixed' CHECK(charge_type IN ('free', 'fixed', 'weight', 'quantity')),
  first_fee_cents INTEGER NOT NULL DEFAULT 800,
  first_unit INTEGER NOT NULL DEFAULT 1000,
  add_fee_cents INTEGER NOT NULL DEFAULT 300,
  add_unit INTEGER NOT NULL DEFAULT 1000,
  free_amount_cents INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'on' CHECK(status IN ('on', 'off')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 运费模板区域规则：偏远地区加价
CREATE TABLE IF NOT EXISTS shipping_template_regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id INTEGER NOT NULL REFERENCES shipping_templates(id) ON DELETE CASCADE,
  province TEXT NOT NULL,
  extra_fee_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shipping_region_tpl ON shipping_template_regions(template_id);

-- 物流公司配置：可启用/停用、排序，供发货下拉框使用
CREATE TABLE IF NOT EXISTS logistics_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 支付通知日志：完整记录回调原始报文、验签结果、处理结论，便于对账排查
CREATE TABLE IF NOT EXISTS payment_callbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL DEFAULT '',
  order_no TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  result TEXT NOT NULL DEFAULT 'received',
  raw_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_callback_order ON payment_callbacks(order_no);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  province TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  subtotal_cents INTEGER NOT NULL,
  shipping_fee_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK(status IN ('pending_payment', 'awaiting_confirmation', 'paid', 'shipped', 'completed', 'cancelled')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('wechat', 'wechat_qr', 'alipay', 'demo')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK(payment_status IN ('unpaid', 'paid', 'refunded')),
  paid_at TEXT,
  shipping_template_id INTEGER NOT NULL DEFAULT 0,
  shipping_template_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  name_snapshot TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  image_url TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS payment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, event_id)
);

CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  company TEXT NOT NULL,
  tracking_no TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'shipped',
  logistics_status TEXT NOT NULL DEFAULT 'shipped',
  note TEXT NOT NULL DEFAULT '',
  tracking_json TEXT NOT NULL DEFAULT '{}',
  shipped_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 订单操作历史：每次发货、改物流、核销、确认收货都留痕（参考成熟电商设计）
CREATE TABLE IF NOT EXISTS order_operate_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  operator TEXT NOT NULL DEFAULT '系统',
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 物流轨迹节点：后台手动录入 + 快递查询 API 查询双来源
CREATE TABLE IF NOT EXISTS shipment_traces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  time TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_history_order ON order_operate_history(order_id);
CREATE INDEX IF NOT EXISTS idx_traces_shipment ON shipment_traces(shipment_id);
`;

const seedProducts = [
  {
    slug: 'shanzhatiao',
    name: '临朐山楂条',
    subtitle: '老果园山楂慢烘成条，酸甜开胃',
    description:
      '选用临朐本地山楂，去核打浆后低温慢烘，保留山楂自然果香。无人工色素，酸甜适中，饭后、办公、旅途都适合。独立小包装，分享更方便。',
    price_cents: 1990,
    original_price_cents: 2990,
    stock: 200,
    category: '果脯蜜饯',
    image_url: '/images/hawthorn-strips.svg',
    origin: '山东潍坊临朐',
    weight_g: 250,
    badges: JSON.stringify(['临朐本地山楂', '无人工色素', '独立包装']),
    status: 'on'
  },
  {
    slug: 'banliren',
    name: '临朐板栗仁',
    subtitle: '当季板栗去壳即食，软糯香甜',
    description:
      '精选临朐山区板栗，当季采收后烘烤去壳，开袋即食。不额外添加蔗糖，口感软糯绵密，适合作为早餐搭配、下午茶和给孩子的小零食。',
    price_cents: 2990,
    original_price_cents: 3990,
    stock: 150,
    category: '坚果炒货',
    image_url: '/images/chestnut-kernels.svg',
    origin: '山东潍坊临朐',
    weight_g: 200,
    badges: JSON.stringify(['当季新栗', '0添加蔗糖', '开袋即食']),
    status: 'on'
  }
];

const defaultShippingTemplates = [
  {
    name: '全国统一运费',
    charge_type: 'fixed',
    first_fee_cents: 800,
    first_unit: 1000,
    add_fee_cents: 0,
    add_unit: 1000,
    free_amount_cents: 9900,
    is_default: 1,
    status: 'on'
  },
  {
    name: '全国包邮',
    charge_type: 'free',
    first_fee_cents: 0,
    first_unit: 1000,
    add_fee_cents: 0,
    add_unit: 1000,
    free_amount_cents: 0,
    is_default: 0,
    status: 'on'
  }
];

let instance = null;

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

// 老数据库升级：orders 表 CHECK 约束新增 wechat_qr / awaiting_confirmation。
// sql.js 不支持 ALTER CHECK，采用重建表并迁移数据的方式；外键在兼容层默认关闭，安全。
function migrateOrders(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'").get();
  if (!row || !row.sql) return;
  if (row.sql.includes('wechat_qr') && row.sql.includes('awaiting_confirmation')) return;
  console.log('[migrate] 升级 orders 表以支持个人收款码');
  db.exec(`
    CREATE TABLE orders_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT UNIQUE NOT NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      province TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      subtotal_cents INTEGER NOT NULL,
      shipping_fee_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment'
        CHECK(status IN ('pending_payment', 'awaiting_confirmation', 'paid', 'shipped', 'completed', 'cancelled')),
      payment_method TEXT NOT NULL CHECK(payment_method IN ('wechat', 'wechat_qr', 'alipay', 'demo')),
      payment_status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK(payment_status IN ('unpaid', 'paid', 'refunded')),
      paid_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO orders_new SELECT
      id, order_no, customer_name, phone, province, city, district, address, note,
      subtotal_cents, shipping_fee_cents, total_cents, status, payment_method,
      payment_status, paid_at, created_at, updated_at
    FROM orders;
    DROP TABLE orders;
    ALTER TABLE orders_new RENAME TO orders;
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone);
  `);
  db.persist();
}

// 老数据库升级：products 新增运费模板字段；orders 新增运费模板快照字段。
function migrateShippingFields(db) {
  let changed = false;
  const productCols = columnNames(db, 'products');
  if (!productCols.includes('shipping_template_id')) {
    console.log('[migrate] products 新增列 shipping_template_id');
    db.exec('ALTER TABLE products ADD COLUMN shipping_template_id INTEGER NOT NULL DEFAULT 0');
    changed = true;
  }
  const orderCols = columnNames(db, 'orders');
  for (const [name, definition] of [
    ['shipping_template_id', 'INTEGER NOT NULL DEFAULT 0'],
    ['shipping_template_name', "TEXT NOT NULL DEFAULT ''"]
  ]) {
    if (!orderCols.includes(name)) {
      console.log(`[migrate] orders 新增列 ${name}`);
      db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
      changed = true;
    }
  }
  if (changed) db.persist();
}

// 老数据库升级：shipments 表新增物流状态/备注/更新时间列，并补齐操作历史、轨迹表。
function migrateLogistics(db) {
  const cols = columnNames(db, 'shipments');
  const additions = [
    ['logistics_status', "TEXT NOT NULL DEFAULT 'shipped'"],
    ['note', "TEXT NOT NULL DEFAULT ''"],
    // sql.js 的 ALTER TABLE 不支持非常量默认值，先用空串，再回填 shipped_at
    ['updated_at', "TEXT NOT NULL DEFAULT ''"]
  ];
  let changed = false;
  for (const [name, definition] of additions) {
    if (!cols.includes(name)) {
      console.log(`[migrate] shipments 新增列 ${name}`);
      db.exec(`ALTER TABLE shipments ADD COLUMN ${name} ${definition}`);
      changed = true;
    }
  }
  if (changed) {
    db.exec("UPDATE shipments SET updated_at = shipped_at WHERE updated_at = '' OR updated_at IS NULL");
    db.persist();
  }
}

async function initDb() {
  if (instance) return instance;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = await openDatabase(dbPath);
  db.exec(SCHEMA);
  migrateOrders(db);
  migrateShippingFields(db);
  migrateLogistics(db);
  db.persist();
  instance = db;
  return db;
}

function getDb() {
  if (!instance) throw new Error('数据库尚未初始化，请先调用 initDb()');
  return instance;
}

function seed() {
  const db = getDb();
  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insert = db.prepare(`
      INSERT INTO products
        (slug, name, subtitle, description, price_cents, original_price_cents, stock,
         category, image_url, origin, weight_g, badges, status)
      VALUES
        (@slug, @name, @subtitle, @description, @price_cents, @original_price_cents, @stock,
         @category, @image_url, @origin, @weight_g, @badges, @status)
    `);
    const insertMany = db.transaction((items) => items.forEach((item) => insert.run(item)));
    insertMany(seedProducts);
  }

  // 初始化商品图库：把预置商品主图作为第 1 张图，示例可再自行上传补充至 5 张
  const mediaCount = db.prepare('SELECT COUNT(*) AS count FROM product_media').get().count;
  if (mediaCount === 0) {
    const products = db.prepare('SELECT id, image_url FROM products').all();
    const insertMedia = db.prepare(`
      INSERT INTO product_media (product_id, type, url, sort_order)
      VALUES (?, 'image', ?, 0)
    `);
    const seedMedia = db.transaction(() => {
      for (const product of products) {
        if (product.image_url) insertMedia.run(product.id, product.image_url);
      }
    });
    seedMedia();
  }

  // 初始化运费模板
  const templateCount = db.prepare('SELECT COUNT(*) AS count FROM shipping_templates').get().count;
  if (templateCount === 0) {
    const insert = db.prepare(`
      INSERT INTO shipping_templates
        (name, charge_type, first_fee_cents, first_unit, add_fee_cents, add_unit, free_amount_cents, is_default, status)
      VALUES
        (@name, @charge_type, @first_fee_cents, @first_unit, @add_fee_cents, @add_unit, @free_amount_cents, @is_default, @status)
    `);
    const seedTemplates = db.transaction(() => defaultShippingTemplates.forEach((item) => insert.run(item)));
    seedTemplates();
  }

  // 初始化物流公司配置
  const companyCount = db.prepare('SELECT COUNT(*) AS count FROM logistics_companies').get().count;
  if (companyCount === 0) {
    const insert = db.prepare(`
      INSERT INTO logistics_companies (code, name, enabled, sort_order) VALUES (?, ?, 1, ?)
    `);
    const seedCompanies = db.transaction(() => {
      COMPANIES.forEach((company, index) => insert.run(company.code, company.name, index));
    });
    seedCompanies();
  }

  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
  if (adminCount === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'Admin@123456';
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(
      username,
      bcrypt.hashSync(password, 10)
    );
  }
  db.persist();
}

// 兼容旧引用：db 是一个惰性代理，方法调用时自动转发到已初始化的实例。
const db = new Proxy({}, {
  get(_target, prop) {
    if (!instance) throw new Error('数据库尚未初始化，请先调用 initDb()');
    const value = instance[prop];
    return typeof value === 'function' ? value.bind(instance) : value;
  }
});

module.exports = { db, initDb, getDb, seed, dbPath, rootDir };
