'use strict';

const { db } = require('./db');

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getTemplate(id) {
  return db.prepare('SELECT * FROM shipping_templates WHERE id = ?').get(Number(id) || 0);
}

function defaultTemplate() {
  return db.prepare("SELECT * FROM shipping_templates WHERE is_default = 1 AND status = 'on' LIMIT 1").get()
    || db.prepare("SELECT * FROM shipping_templates WHERE status = 'on' ORDER BY id ASC LIMIT 1").get();
}

// 商品使用自己的运费模板，否则回退到默认模板。
function resolveTemplateForProducts(productIds) {
  const ids = [...new Set(productIds.map(Number))];
  for (const id of ids) {
    const product = db.prepare('SELECT shipping_template_id FROM products WHERE id = ?').get(id);
    if (product && product.shipping_template_id) {
      const template = getTemplate(product.shipping_template_id);
      if (template && template.status === 'on') return template;
    }
  }
  return defaultTemplate();
}

function regionExtra(templateId, province) {
  if (!templateId || !province) return 0;
  const region = db.prepare(
    'SELECT extra_fee_cents FROM shipping_template_regions WHERE template_id = ? AND province = ? LIMIT 1'
  ).get(templateId, String(province).trim());
  return region ? Number(region.extra_fee_cents) : 0;
}

// 按运费模板计算运费。
// lines: [{ product_id, weight_g, quantity }]，subtotalCents 为商品小计，province 为收货省份。
function calculateShipping({ templateId, lines = [], subtotalCents = 0, province = '' }) {
  const template = templateId ? getTemplate(templateId) : defaultTemplate();
  if (!template) {
    return { feeCents: 0, templateId: 0, templateName: '', detail: '未配置运费模板，免运费' };
  }

  const extra = regionExtra(template.id, province);
  const chargeType = template.charge_type;
  const detailParts = [];

  if (chargeType === 'free') {
    return {
      feeCents: 0,
      templateId: template.id,
      templateName: template.name,
      detail: '该运费模板为全国包邮'
    };
  }

  // 满额包邮：小计达到门槛直接免运费（不受区域加价影响，成熟电商通用做法）
  if (template.free_amount_cents > 0 && subtotalCents >= template.free_amount_cents) {
    return {
      feeCents: 0,
      templateId: template.id,
      templateName: template.name,
      detail: `满 ${(template.free_amount_cents / 100).toFixed(2)} 元包邮`
    };
  }

  let feeCents = Number(template.first_fee_cents) || 0;
  detailParts.push(`首重 ${(template.first_fee_cents / 100).toFixed(2)} 元`);

  if (chargeType === 'weight') {
    const totalWeight = lines.reduce((sum, line) => {
      return sum + Math.max(0, Number(line.weight_g) || 0) * Math.max(0, Number(line.quantity) || 0);
    }, 0);
    const firstUnit = Math.max(1, Number(template.first_unit) || 1000);
    const addUnit = Math.max(1, Number(template.add_unit) || 1000);
    if (totalWeight > firstUnit) {
      const extraUnits = Math.ceil((totalWeight - firstUnit) / addUnit);
      feeCents += extraUnits * (Number(template.add_fee_cents) || 0);
      detailParts.push(`续重 ${extraUnits} 个计重单位`);
    }
    detailParts.push(`总重 ${totalWeight} 克`);
  } else if (chargeType === 'quantity') {
    const totalQty = lines.reduce((sum, line) => sum + Math.max(0, Number(line.quantity) || 0), 0);
    const firstUnit = Math.max(1, Number(template.first_unit) || 1);
    const addUnit = Math.max(1, Number(template.add_unit) || 1);
    if (totalQty > firstUnit) {
      const extraUnits = Math.ceil((totalQty - firstUnit) / addUnit);
      feeCents += extraUnits * (Number(template.add_fee_cents) || 0);
      detailParts.push(`续件 ${extraUnits} 个计件单位`);
    }
    detailParts.push(`共 ${totalQty} 件`);
  }

  if (extra > 0) {
    feeCents += extra;
    detailParts.push(`${province}偏远地区加价 ${(extra / 100).toFixed(2)} 元`);
  }

  return {
    feeCents: Math.max(0, Math.round(feeCents)),
    templateId: template.id,
    templateName: template.name,
    detail: detailParts.join('，')
  };
}

// 前端结算页试算运费：根据购物车商品和省份，返回可用模板与试算结果。
function quoteShipping({ items = [], province = '' }) {
  const templates = db.prepare("SELECT * FROM shipping_templates WHERE status = 'on' ORDER BY is_default DESC, id ASC").all();
  const productIds = items.map((item) => Number(item.productId || item.id));
  const subtotalCents = items.reduce((sum, item) => {
    const product = db.prepare('SELECT price_cents FROM products WHERE id = ?').get(Number(item.productId || item.id));
    return sum + (product ? product.price_cents * Math.max(0, Number(item.quantity) || 0) : 0);
  }, 0);
  const lines = items.map((item) => {
    const product = db.prepare('SELECT weight_g FROM products WHERE id = ?').get(Number(item.productId || item.id));
    return { weight_g: product ? product.weight_g : 0, quantity: Number(item.quantity) || 0 };
  });
  const resolved = resolveTemplateForProducts(productIds);
  const main = calculateShipping({ templateId: resolved && resolved.id, lines, subtotalCents, province });
  return {
    subtotalCents,
    recommended: main,
    templates: templates.map((template) => ({
      id: template.id,
      name: template.name,
      chargeType: template.charge_type,
      ...calculateShipping({ templateId: template.id, lines, subtotalCents, province })
    }))
  };
}

module.exports = {
  fail,
  getTemplate,
  defaultTemplate,
  resolveTemplateForProducts,
  calculateShipping,
  quoteShipping
};
