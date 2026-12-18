'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const rootDir = path.join(__dirname, '..');
const dbPath = path.isAbsolute(process.env.DB_PATH || '')
  ? process.env.DB_PATH
  : path.join(rootDir, process.env.DB_PATH || './data/shop.db');

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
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
  status TEXT NOT NULL DEFAULT 'on' CHECK(status IN ('on', 'off')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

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
    CHECK(status IN ('pending_payment', 'paid', 'shipped', 'completed', 'cancelled')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('wechat', 'alipay', 'demo')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK(payment_status IN ('unpaid', 'paid', 'refunded')),
  paid_at TEXT,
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
  tracking_json TEXT NOT NULL DEFAULT '{}',
  shipped_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
`);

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

function seed() {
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

  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
  if (adminCount === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'Admin@123456';
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(
      username,
      bcrypt.hashSync(password, 10)
    );
  }
}

module.exports = { db, seed, dbPath, rootDir };
