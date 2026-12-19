'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const auth = require('../auth');
const orders = require('../orders');
const payments = require('../payments');
const logistics = require('../logistics');
const shipping = require('../shipping');
const settings = require('../settings');
const upload = require('../upload');
const cloud = require('../cloud');

const router = express.Router();

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function verifyOrderPhone(order, phone) {
  if (!order) {
    const error = new Error('订单不存在');
    error.statusCode = 404;
    throw error;
  }
  if (!phone || String(phone).trim() !== order.phone) {
    const error = new Error('手机号与订单不匹配');
    error.statusCode = 403;
    throw error;
  }
  return order;
}

// ---------------- 前台：商品 ----------------

router.get('/products', (req, res) => {
  res.json({ products: orders.listProducts(true) });
});

router.get('/products/:slug', (req, res, next) => {
  try {
    const product = orders.getProductBySlug(req.params.slug);
    if (!product || product.status !== 'on') {
      const error = new Error('商品不存在或已下架');
      error.statusCode = 404;
      throw error;
    }
    res.json({ product });
  } catch (error) {
    next(error);
  }
});

// 运费试算：结算页根据购物车和省份实时计算
router.post('/shipping/quote', (req, res, next) => {
  try {
    const { items = [], province = '' } = req.body || {};
    res.json(shipping.quoteShipping({ items, province }));
  } catch (error) {
    next(error);
  }
});

// ---------------- 前台：订单与支付 ----------------

router.post('/orders', (req, res, next) => {
  try {
    const order = orders.createOrder(req.body || {});
    res.status(201).json({ order });
  } catch (error) {
    next(error);
  }
});

router.get('/orders/:orderNo', (req, res, next) => {
  try {
    const order = verifyOrderPhone(
      orders.getOrderByNo(req.params.orderNo),
      req.query.phone
    );
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

// 当前可用的支付方式（供结算页按真实配置动态展示）
router.get('/pay/methods', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    paymentMode: payments.paymentMode(),
    demo: payments.useDemo(),
    methods: payments.availableMethods()
  });
});

router.post('/pay/create', asyncRoute(async (req, res) => {
  const { orderNo, phone, method } = req.body || {};
  const order = verifyOrderPhone(orders.getOrderByNo(orderNo), phone);
  if (order.payment_status === 'paid') {
    return res.json({ mode: 'paid', message: '订单已支付' });
  }
  if (order.status === 'cancelled') {
    return res.status(400).json({ error: '订单已取消，请重新下单' });
  }
  const result = await payments.createPayment(order, method || order.payment_method || 'wechat_qr', {
    userAgent: req.headers['user-agent'] || ''
  });
  return res.json(result);
}));

router.post('/pay/demo/confirm', (req, res, next) => {
  try {
    if (payments.paymentMode() !== 'demo') {
      const error = new Error('演示支付仅在 PAYMENT_MODE=demo 时可用');
      error.statusCode = 403;
      throw error;
    }
    const { orderNo, phone } = req.body || {};
    const order = verifyOrderPhone(orders.getOrderByNo(orderNo), phone);
    const result = orders.markOrderPaid(orderNo, 'demo', `demo-${orderNo}`, { mode: 'demo' });
    res.json({ order: result.order, alreadyPaid: result.alreadyPaid });
  } catch (error) {
    next(error);
  }
});

router.post('/pay/qr/claim', (req, res, next) => {
  try {
    const { orderNo, phone } = req.body || {};
    const order = verifyOrderPhone(orders.getOrderByNo(orderNo), phone);
    const result = orders.claimQrPayment(order.order_no);
    res.json({ order: result.order, alreadyClaimed: Boolean(result.alreadyClaimed || result.alreadyPaid) });
  } catch (error) {
    next(error);
  }
});

// 支付回调：微信 V3。验签 -> 金额校验 -> 幂等落库 -> 记录回调日志
router.post('/pay/wechat/notify', asyncRoute(async (req, res) => {
  let event = null;
  try {
    event = payments.parseNotify('wechat', req);
    const eventId = payments.notifyEventId(event, req);
    const order = orders.getOrderByNo(event.orderNo);
    const amountMatched = !event.amountCents || !order || event.amountCents === order.total_cents;
    if (!amountMatched) {
      settings.logCallback({
        provider: 'wechat', eventId, orderNo: event.orderNo, eventType: event.eventType,
        verified: true, result: 'amount_mismatch', raw: event.raw
      });
      console.error('[notify] 微信回调金额不一致', { orderNo: event.orderNo, expected: order && order.total_cents, got: event.amountCents });
      return res.status(200).json({ code: 'FAIL', message: '金额不一致' });
    }
    if (event.paid) orders.markOrderPaid(event.orderNo, 'wechat', event.transactionId, event.raw);
    settings.logCallback({
      provider: 'wechat', eventId, orderNo: event.orderNo, eventType: event.eventType,
      verified: true, result: event.paid ? 'paid' : `ignored:${event.eventType}`, raw: event.raw
    });
    return res.status(200).json({ code: 'SUCCESS', message: '成功' });
  } catch (error) {
    settings.logCallback({
      provider: 'wechat', eventId: event && event.eventId, orderNo: event && event.orderNo,
      eventType: event && event.eventType, verified: false, result: `error:${error.message}`, raw: event ? event.raw : {}
    });
    return res.status(401).json({ code: 'FAIL', message: error.message });
  }
}));

// 支付回调：支付宝。验签 -> 金额校验 -> 幂等落库 -> 记录回调日志
router.post('/pay/alipay/notify', asyncRoute(async (req, res) => {
  let event = null;
  try {
    event = payments.parseNotify('alipay', req);
    const eventId = payments.notifyEventId(event, req);
    const order = orders.getOrderByNo(event.orderNo);
    const amountMatched = !event.amountCents || !order || event.amountCents === order.total_cents;
    if (!amountMatched) {
      settings.logCallback({
        provider: 'alipay', eventId, orderNo: event.orderNo, eventType: event.eventType,
        verified: true, result: 'amount_mismatch', raw: event.raw
      });
      return res.status(200).type('text/plain').send('failure');
    }
    if (event.paid) orders.markOrderPaid(event.orderNo, 'alipay', event.transactionId, event.raw);
    settings.logCallback({
      provider: 'alipay', eventId, orderNo: event.orderNo, eventType: event.eventType,
      verified: true, result: event.paid ? 'paid' : `ignored:${event.eventType}`, raw: event.raw
    });
    return res.status(200).type('text/plain').send('success');
  } catch (error) {
    settings.logCallback({
      provider: 'alipay', eventId: event && event.eventId, orderNo: event && event.orderNo,
      eventType: event && event.eventType, verified: false, result: `error:${error.message}`, raw: event ? event.raw : req.body || {}
    });
    return res.status(200).type('text/plain').send('failure');
  }
}));

// ---------------- 前台：物流查询 ----------------

router.get('/logistics/companies', (req, res) => {
  const configured = logistics.isConfigured();
  let companies = [];
  try {
    const saved = settings.listLogisticsCompanies().filter((item) => item.enabled);
    if (saved.length) {
      companies = saved.map((item) => ({ code: item.code, name: item.name }));
    }
  } catch (error) {
    companies = [];
  }
  if (!companies.length) companies = logistics.COMPANIES;
  res.json({ companies, configured, providers: logistics.configuredProviders() });
});

// 自动识别快递公司（根据运单号探测）
router.post('/logistics/detect', asyncRoute(async (req, res) => {
  const { trackingNo } = req.body || {};
  if (!trackingNo) return res.status(400).json({ error: '请填写运单号' });
  const detected = await logistics.detectCompany(trackingNo);
  res.json({ detected });
}));

router.get('/logistics/:orderNo', asyncRoute(async (req, res) => {
  const order = verifyOrderPhone(
    orders.getOrderByNo(req.params.orderNo),
    req.query.phone
  );
  if (!order.shipment) {
    return res.json({
      configured: logistics.isConfigured(),
      message: '商家尚未发货，请耐心等待。',
      logisticsStatus: null,
      data: []
    });
  }
  const manualTraces = (order.shipment.traces || []).map((trace) => ({
    time: trace.time,
    status: trace.status,
    context: trace.context,
    source: trace.source
  }));
  const result = await logistics.queryTracking(
    order.shipment.company,
    order.shipment.tracking_no
  );
  if (result.configured) orders.saveTracking(order.order_no, result);
  const apiTraces = Array.isArray(result.data) ? result.data : [];
  // 合并：API 轨迹 + 后台手动录入，按时间倒序，去重
  const merged = [...apiTraces, ...manualTraces];
  result.logisticsStatus = order.shipment.logistics_status;
  result.data = merged;
  result.manualCount = manualTraces.length;
  return res.json(result);
}));

// ---------------- 后台：认证 ----------------

router.post('/admin/login', (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(String(username || ''));
    if (!admin || !bcrypt.compareSync(String(password || ''), admin.password_hash)) {
      const error = new Error('用户名或密码错误');
      error.statusCode = 401;
      throw error;
    }
    auth.setAdminCookie(res, admin);
    res.json({ ok: true, username: admin.username });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/session', (req, res) => {
  const admin = auth.readAdmin(req);
  res.json({ authenticated: Boolean(admin), admin });
});

router.post('/admin/logout', (req, res) => {
  auth.clearAdminCookie(res);
  res.json({ ok: true });
});

router.get('/admin/dashboard', auth.requireAdmin, (req, res) => {
  res.json({ stats: orders.dashboardStats() });
});

// ---------------- 后台：上传 ----------------

router.post('/admin/upload', auth.requireAdmin, upload.parse, (req, res, next) => {
  try {
    const url = upload.saveUpload(req.file);
    res.status(201).json({ url, filename: url.split('/').pop() });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/upload/video', auth.requireAdmin, upload.parseVideo, (req, res, next) => {
  try {
    const url = upload.saveVideo(req.file);
    res.status(201).json({ url, filename: url.split('/').pop() });
  } catch (error) {
    next(error);
  }
});

// ---------------- 后台：商品 ----------------

router.get('/admin/products', auth.requireAdmin, (req, res) => {
  res.json({ products: orders.listProducts(false) });
});

router.post('/admin/products', auth.requireAdmin, (req, res, next) => {
  try {
    res.status(201).json({ product: orders.saveProduct(req.body || {}) });
  } catch (error) {
    next(error);
  }
});

router.put('/admin/products/:id', auth.requireAdmin, (req, res, next) => {
  try {
    const product = orders.saveProduct({ ...req.body, id: Number(req.params.id) });
    res.json({ product });
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/products/:id', auth.requireAdmin, (req, res, next) => {
  try {
    orders.deleteProduct(Number(req.params.id));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------- 后台：订单 ----------------

router.get('/admin/orders', auth.requireAdmin, (req, res) => {
  res.json({ orders: orders.listOrders() });
});

router.post('/admin/orders/:orderNo/confirm', auth.requireAdmin, (req, res, next) => {
  try {
    const { note } = req.body || {};
    const result = orders.confirmQrPayment(req.params.orderNo, note);
    res.json({ order: result.order, alreadyPaid: Boolean(result.alreadyPaid) });
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/orders/:orderNo', auth.requireAdmin, (req, res, next) => {
  try {
    orders.deleteOrder(req.params.orderNo);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/orders/:orderNo/ship', auth.requireAdmin, (req, res, next) => {
  try {
    const { company, trackingNo, note, logisticsStatus } = req.body || {};
    const order = orders.shipOrder(req.params.orderNo, company, trackingNo, { note, logisticsStatus });
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

// 修改物流（已发货订单可反复修改公司/单号/状态/备注），独立入口
router.put('/admin/orders/:orderNo/logistics', auth.requireAdmin, (req, res, next) => {
  try {
    const order = orders.updateShipment(req.params.orderNo, req.body || {});
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

// 后台手动录入物流轨迹节点
router.post('/admin/orders/:orderNo/traces', auth.requireAdmin, (req, res, next) => {
  try {
    const order = orders.addShipmentTrace(req.params.orderNo, req.body || {});
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

// 后台直接确认收货（shipped -> completed）
router.post('/admin/orders/:orderNo/receive', auth.requireAdmin, (req, res, next) => {
  try {
    const result = orders.confirmReceive(req.params.orderNo);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// 用户凭手机号确认收货
router.post('/orders/:orderNo/receive', (req, res, next) => {
  try {
    const { phone } = req.body || {};
    const order = verifyOrderPhone(orders.getOrderByNo(req.params.orderNo), phone);
    const result = orders.confirmReceive(order.order_no);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// ---------------- 后台：地址库 ----------------

router.get('/admin/addresses', auth.requireAdmin, (req, res) => {
  res.json({ addresses: settings.listAddresses() });
});

router.post('/admin/addresses', auth.requireAdmin, (req, res, next) => {
  try {
    res.status(201).json({ address: settings.saveAddress(req.body || {}) });
  } catch (error) {
    next(error);
  }
});

router.put('/admin/addresses/:id', auth.requireAdmin, (req, res, next) => {
  try {
    res.json({ address: settings.saveAddress({ ...req.body, id: Number(req.params.id) }) });
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/addresses/:id', auth.requireAdmin, (req, res, next) => {
  try {
    settings.deleteAddress(Number(req.params.id));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------- 后台：运费模板 ----------------

router.get('/admin/shipping/templates', auth.requireAdmin, (req, res) => {
  res.json({ templates: settings.listShippingTemplates() });
});

router.post('/admin/shipping/templates', auth.requireAdmin, (req, res, next) => {
  try {
    res.status(201).json({ template: settings.saveShippingTemplate(req.body || {}) });
  } catch (error) {
    next(error);
  }
});

router.put('/admin/shipping/templates/:id', auth.requireAdmin, (req, res, next) => {
  try {
    res.json({ template: settings.saveShippingTemplate({ ...req.body, id: Number(req.params.id) }) });
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/shipping/templates/:id', auth.requireAdmin, (req, res, next) => {
  try {
    settings.deleteShippingTemplate(Number(req.params.id));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------- 后台：物流公司配置 ----------------

router.get('/admin/logistics/companies', auth.requireAdmin, (req, res) => {
  res.json({
    companies: settings.listLogisticsCompanies(),
    configured: logistics.isConfigured(),
    providers: logistics.configuredProviders()
  });
});

router.post('/admin/logistics/companies', auth.requireAdmin, (req, res, next) => {
  try {
    res.status(201).json({ company: settings.saveLogisticsCompany(req.body || {}) });
  } catch (error) {
    next(error);
  }
});

router.put('/admin/logistics/companies/:id/toggle', auth.requireAdmin, (req, res, next) => {
  try {
    const enabled = Boolean((req.body || {}).enabled);
    res.json({ company: settings.toggleLogisticsCompany(Number(req.params.id), enabled) });
  } catch (error) {
    next(error);
  }
});

// 后台手动触发实时物流查询（可核验密钥配置是否正确）
router.post('/admin/logistics/query', auth.requireAdmin, asyncRoute(async (req, res) => {
  const { company, trackingNo } = req.body || {};
  if (!company || !trackingNo) return res.status(400).json({ error: '请填写快递公司和运单号' });
  const result = await logistics.queryTracking(company, trackingNo);
  res.json(result);
}));

// ---------------- 后台：支付回调日志 ----------------

router.get('/admin/payments/callbacks', auth.requireAdmin, (req, res) => {
  res.json({
    callbacks: settings.listCallbacks({ provider: req.query.provider, limit: req.query.limit }),
    paymentMode: payments.paymentMode(),
    providers: {
      wechat: require('../payments/wechat').isConfigured(),
      alipay: require('../payments/alipay').isConfigured()
    }
  });
});

// ---------------- 后台：云服务同步 ----------------

router.get('/admin/cloud/status', auth.requireAdmin, (req, res) => {
  res.json(cloud.status());
});

router.post('/admin/cloud/sync', auth.requireAdmin, asyncRoute(async (req, res) => {
  await cloud.runSync('手动');
  res.json(cloud.status());
}));

module.exports = router;
