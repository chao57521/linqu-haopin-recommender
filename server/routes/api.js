'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const auth = require('../auth');
const orders = require('../orders');
const payments = require('../payments');
const logistics = require('../logistics');
const upload = require('../upload');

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

router.post('/pay/create', asyncRoute(async (req, res) => {
  const { orderNo, phone, method } = req.body || {};
  const order = verifyOrderPhone(orders.getOrderByNo(orderNo), phone);
  if (order.payment_status === 'paid') {
    return res.json({ mode: 'paid', message: '订单已支付' });
  }
  if (order.status === 'cancelled') {
    return res.status(400).json({ error: '订单已取消，请重新下单' });
  }
  const result = await payments.createPayment(order, method || order.payment_method || 'demo');
  return res.json(result);
}));

router.post('/pay/demo/confirm', (req, res, next) => {
  try {
    if (payments.paymentMode() === 'live') {
      const error = new Error('正式支付模式下不可使用演示支付');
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

router.post('/pay/wechat/notify', asyncRoute(async (req, res) => {
  try {
    const event = payments.parseNotify('wechat', req);
    if (event.paid) {
      orders.markOrderPaid(event.orderNo, 'wechat', event.transactionId, event.raw);
    }
    return res.status(200).json({ code: 'SUCCESS', message: '成功' });
  } catch (error) {
    return res.status(401).json({ code: 'FAIL', message: error.message });
  }
}));

router.post('/pay/alipay/notify', asyncRoute(async (req, res) => {
  try {
    const event = payments.parseNotify('alipay', req);
    if (event.paid) {
      orders.markOrderPaid(event.orderNo, 'alipay', event.transactionId, event.raw);
      return res.status(200).type('text/plain').send('success');
    }
    return res.status(200).type('text/plain').send('failure');
  } catch (error) {
    return res.status(200).type('text/plain').send('failure');
  }
}));

router.get('/logistics/companies', (req, res) => {
  res.json({ companies: logistics.COMPANIES, configured: logistics.isConfigured() });
});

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

router.post('/admin/upload', auth.requireAdmin, upload.parse, (req, res, next) => {
  try {
    const url = upload.saveUpload(req.file);
    res.status(201).json({ url, filename: url.split('/').pop() });
  } catch (error) {
    next(error);
  }
});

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

module.exports = router;
