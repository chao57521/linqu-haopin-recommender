'use strict';

const { db } = require('./db');

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// ---------- 地址库 ----------

function listAddresses() {
  return db.prepare('SELECT * FROM address_book ORDER BY is_default DESC, id ASC').all();
}

function saveAddress(input) {
  const data = {
    label: String(input.label || '').trim(),
    receiver: String(input.receiver || '').trim(),
    phone: String(input.phone || '').trim(),
    province: String(input.province || '').trim(),
    city: String(input.city || '').trim(),
    district: String(input.district || '').trim(),
    detail: String(input.detail || '').trim(),
    usage: ['shipping', 'return', 'both'].includes(input.usage) ? input.usage : 'shipping',
    is_default: input.is_default ? 1 : 0
  };
  if (!data.receiver) throw fail('请填写收发货人姓名');
  if (!/^1[3-9]\d{9}$/.test(data.phone)) throw fail('请填写正确的手机号');
  if (data.detail.length < 5) throw fail('请填写详细地址');

  const save = db.transaction(() => {
    if (data.is_default) {
      db.prepare('UPDATE address_book SET is_default = 0 WHERE usage = ?').run(data.usage);
    }
    if (input.id) {
      db.prepare(`
        UPDATE address_book SET
          label=@label, receiver=@receiver, phone=@phone, province=@province, city=@city,
          district=@district, detail=@detail, usage=@usage, is_default=@is_default,
          updated_at=datetime('now')
        WHERE id=@id
      `).run({ ...data, id: Number(input.id) });
      return db.prepare('SELECT * FROM address_book WHERE id = ?').get(Number(input.id));
    }
    const result = db.prepare(`
      INSERT INTO address_book
        (label, receiver, phone, province, city, district, detail, usage, is_default)
      VALUES
        (@label, @receiver, @phone, @province, @city, @district, @detail, @usage, @is_default)
    `).run(data);
    return db.prepare('SELECT * FROM address_book WHERE id = ?').get(Number(result.lastInsertRowid));
  });
  return save();
}

function deleteAddress(id) {
  const address = db.prepare('SELECT * FROM address_book WHERE id = ?').get(Number(id));
  if (!address) throw fail('地址不存在', 404);
  db.prepare('DELETE FROM address_book WHERE id = ?').run(Number(id));
  return address;
}

// ---------- 运费模板 ----------

function listShippingTemplates() {
  const templates = db.prepare('SELECT * FROM shipping_templates ORDER BY is_default DESC, id ASC').all();
  return templates.map((template) => ({
    ...template,
    regions: db.prepare('SELECT * FROM shipping_template_regions WHERE template_id = ? ORDER BY id ASC').all(template.id)
  }));
}

function saveShippingTemplate(input) {
  const data = {
    name: String(input.name || '').trim(),
    charge_type: ['free', 'fixed', 'weight', 'quantity'].includes(input.charge_type) ? input.charge_type : 'fixed',
    first_fee_cents: Number(input.first_fee_cents || 0),
    first_unit: Number(input.first_unit || 1000),
    add_fee_cents: Number(input.add_fee_cents || 0),
    add_unit: Number(input.add_unit || 1000),
    free_amount_cents: Number(input.free_amount_cents || 0),
    is_default: input.is_default ? 1 : 0,
    status: input.status === 'off' ? 'off' : 'on'
  };
  if (!data.name) throw fail('请填写运费模板名称');
  for (const key of ['first_fee_cents', 'first_unit', 'add_fee_cents', 'add_unit', 'free_amount_cents']) {
    if (!Number.isInteger(data[key]) || data[key] < 0) throw fail(`${key} 必须为非负整数`);
  }

  const save = db.transaction(() => {
    if (data.is_default) db.prepare('UPDATE shipping_templates SET is_default = 0').run();
    let templateId;
    if (input.id) {
      templateId = Number(input.id);
      db.prepare(`
        UPDATE shipping_templates SET
          name=@name, charge_type=@charge_type, first_fee_cents=@first_fee_cents, first_unit=@first_unit,
          add_fee_cents=@add_fee_cents, add_unit=@add_unit, free_amount_cents=@free_amount_cents,
          is_default=@is_default, status=@status, updated_at=datetime('now')
        WHERE id=@id
      `).run({ ...data, id: templateId });
    } else {
      const result = db.prepare(`
        INSERT INTO shipping_templates
          (name, charge_type, first_fee_cents, first_unit, add_fee_cents, add_unit, free_amount_cents, is_default, status)
        VALUES
          (@name, @charge_type, @first_fee_cents, @first_unit, @add_fee_cents, @add_unit, @free_amount_cents, @is_default, @status)
      `).run(data);
      templateId = Number(result.lastInsertRowid);
    }
    if (Array.isArray(input.regions)) {
      db.prepare('DELETE FROM shipping_template_regions WHERE template_id = ?').run(templateId);
      const insertRegion = db.prepare(`
        INSERT INTO shipping_template_regions (template_id, province, extra_fee_cents) VALUES (?, ?, ?)
      `);
      for (const region of input.regions) {
        const province = String(region.province || '').trim();
        if (!province) continue;
        insertRegion.run(templateId, province, Number(region.extra_fee_cents || 0));
      }
    }
    return db.prepare('SELECT * FROM shipping_templates WHERE id = ?').get(templateId);
  });
  return save();
}

function deleteShippingTemplate(id) {
  const templateId = Number(id);
  const template = db.prepare('SELECT * FROM shipping_templates WHERE id = ?').get(templateId);
  if (!template) throw fail('运费模板不存在', 404);
  const used = db.prepare('SELECT COUNT(*) AS count FROM products WHERE shipping_template_id = ?').get(templateId).count;
  if (used > 0) throw fail(`仍有 ${used} 个商品使用该模板，请先修改商品运费设置`);
  const save = db.transaction(() => {
    db.prepare('DELETE FROM shipping_template_regions WHERE template_id = ?').run(templateId);
    db.prepare('DELETE FROM shipping_templates WHERE id = ?').run(templateId);
  });
  save();
  return template;
}

// ---------- 物流公司 ----------

function listLogisticsCompanies() {
  return db.prepare('SELECT * FROM logistics_companies ORDER BY sort_order ASC, id ASC').all();
}

function saveLogisticsCompany(input) {
  const data = {
    code: String(input.code || '').trim(),
    name: String(input.name || '').trim(),
    enabled: input.enabled ? 1 : 0,
    sort_order: Number(input.sort_order || 0)
  };
  if (!data.code || !data.name) throw fail('请填写快递公司代码和名称');
  if (input.id) {
    db.prepare('UPDATE logistics_companies SET code=?, name=?, enabled=?, sort_order=? WHERE id=?')
      .run(data.code, data.name, data.enabled, data.sort_order, Number(input.id));
    return db.prepare('SELECT * FROM logistics_companies WHERE id = ?').get(Number(input.id));
  }
  const result = db.prepare(`
    INSERT INTO logistics_companies (code, name, enabled, sort_order) VALUES (?, ?, ?, ?)
  `).run(data.code, data.name, data.enabled, data.sort_order);
  return db.prepare('SELECT * FROM logistics_companies WHERE id = ?').get(Number(result.lastInsertRowid));
}

function toggleLogisticsCompany(id, enabled) {
  const company = db.prepare('SELECT * FROM logistics_companies WHERE id = ?').get(Number(id));
  if (!company) throw fail('快递公司不存在', 404);
  db.prepare('UPDATE logistics_companies SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, Number(id));
  return db.prepare('SELECT * FROM logistics_companies WHERE id = ?').get(Number(id));
}

// ---------- 支付回调日志 ----------

function logCallback(input) {
  try {
    db.prepare(`
      INSERT OR IGNORE INTO payment_callbacks
        (provider, event_id, order_no, event_type, verified, result, raw_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(input.provider || ''),
      String(input.eventId || ''),
      String(input.orderNo || ''),
      String(input.eventType || ''),
      input.verified ? 1 : 0,
      String(input.result || 'received'),
      JSON.stringify(input.raw || {})
    );
  } catch (error) {
    // 日志失败不能影响支付主流程
    console.error('[callback-log]', error.message);
  }
}

function listCallbacks({ provider = '', limit = 50 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const rows = provider
    ? db.prepare('SELECT * FROM payment_callbacks WHERE provider = ? ORDER BY id DESC LIMIT ?').all(provider, max)
    : db.prepare('SELECT * FROM payment_callbacks ORDER BY id DESC LIMIT ?').all(max);
  return rows.map((row) => ({ ...row, raw: (() => {
    try { return JSON.parse(row.raw_json || '{}'); } catch (error) { return {}; }
  })() }));
}

module.exports = {
  fail,
  listAddresses,
  saveAddress,
  deleteAddress,
  listShippingTemplates,
  saveShippingTemplate,
  deleteShippingTemplate,
  listLogisticsCompanies,
  saveLogisticsCompany,
  toggleLogisticsCompany,
  logCallback,
  listCallbacks
};
