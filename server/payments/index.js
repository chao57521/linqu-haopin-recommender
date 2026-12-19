'use strict';

const crypto = require('crypto');
const QRCode = require('qrcode');
const wechat = require('./wechat');
const alipay = require('./alipay');

// 与 orders.cancelExpiredOrders 保持一致：下单 30 分钟后未支付自动取消并归还库存
const ORDER_TTL_MS = 30 * 60 * 1000;
// 下单请求给支付平台的有效期比本地取消时间略早几秒，避免本地已取消却仍能付款
const PAY_EXPIRE_BUFFER_MS = 5 * 1000;

function paymentMode() {
  return process.env.PAYMENT_MODE || 'auto';
}

// 演示支付仅在显式 PAYMENT_MODE=demo 时可用（用于本地验收）；
// auto / live 模式下不再回退演示支付，避免未配置商户参数时被绕过真实付款。
function useDemo() {
  return paymentMode() === 'demo';
}

function availableMethods() {
  return {
    wechat: wechat.isConfigured(),
    alipay: alipay.isConfigured(),
    wechat_qr: true
  };
}

function paymentError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function orderDeadline(order) {
  const created = Date.parse(`${String(order.created_at || '').replace(' ', 'T')}Z`);
  if (Number.isNaN(created)) return null;
  return new Date(created + ORDER_TTL_MS);
}

async function createPayment(order, method, context = {}) {
  // 个人收款码不依赖商户配置，始终可用
  if (method === 'wechat_qr' || (!method && order.payment_method === 'wechat_qr')) {
    return {
      mode: 'wechat_qr',
      provider: 'wechat_qr',
      qrImage: '/images/wechat-qr-code.jpg',
      orderNo: order.order_no,
      amountCents: order.total_cents,
      message: '请使用微信扫描收款码付款，付款后点击“我已完成付款”，商家确认后订单生效'
    };
  }

  if (method === 'demo') {
    if (!useDemo()) throw paymentError('演示支付仅在 PAYMENT_MODE=demo 时可用，请选择其他支付方式');
    return {
      mode: 'demo',
      provider: 'demo',
      message: '演示支付模式：配置商户参数后自动切换为真实支付',
      demoUrl: `/demo-pay.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(order.phone || '')}`
    };
  }

  const deadline = orderDeadline(order);
  if (deadline && Date.now() >= deadline.getTime()) {
    throw paymentError('订单已超过 30 分钟支付时限，请重新下单');
  }
  const expiresAt = deadline ? new Date(deadline.getTime() - PAY_EXPIRE_BUFFER_MS) : undefined;

  if (method === 'wechat') {
    if (!wechat.isConfigured()) throw paymentError('微信支付尚未配置，请选择其他支付方式');
    const result = await wechat.createNativeOrder({
      orderNo: order.order_no,
      description: `临朐好品推荐官订单 ${order.order_no}`,
      amountCents: order.total_cents,
      expiresAt
    });
    const qrDataUrl = await QRCode.toDataURL(result.codeUrl, {
      width: 360,
      margin: 1,
      color: { dark: '#2b1b16', light: '#ffffff' }
    });
    return { mode: 'qr', provider: 'wechat', qrDataUrl, codeUrl: result.codeUrl };
  }

  if (method === 'alipay') {
    if (!alipay.isConfigured()) throw paymentError('支付宝尚未配置，请选择其他支付方式');
    const result = await alipay.createPay({
      orderNo: order.order_no,
      subject: `临朐好品推荐官订单 ${order.order_no}`,
      amountCents: order.total_cents,
      phone: order.phone || '',
      userAgent: context.userAgent || '',
      expiresAt
    });
    return { mode: 'redirect', provider: 'alipay', payUrl: result.payUrl };
  }

  throw paymentError('不支持的支付方式');
}

function parseNotify(provider, req) {
  if (provider === 'wechat') {
    const data = wechat.verifyAndDecryptNotify(req);
    return {
      provider,
      orderNo: data.out_trade_no,
      transactionId: data.transaction_id || '',
      eventId: data.transaction_id || `${provider}-${data.out_trade_no}`,
      eventType: data.trade_state || '',
      amountCents: data.amount && data.amount.total != null ? Number(data.amount.total) : null,
      paid: data.trade_state === 'SUCCESS',
      raw: data
    };
  }
  if (provider === 'alipay') {
    const data = alipay.verifyNotify(req.body);
    const tradeStatus = data.trade_status;
    return {
      provider,
      orderNo: data.out_trade_no,
      transactionId: data.trade_no || '',
      eventId: data.trade_no || `${provider}-${data.out_trade_no}-${tradeStatus}`,
      eventType: tradeStatus || '',
      amountCents: data.total_amount != null ? Math.round(Number(data.total_amount) * 100) : null,
      paid: tradeStatus === 'TRADE_SUCCESS' || tradeStatus === 'TRADE_FINISHED',
      raw: data
    };
  }
  throw new Error('不支持的支付回调');
}

// 回调事件 ID：用于支付回调日志去重（微信用 transaction_id，支付宝用 trade_no+状态）
function notifyEventId(event, req) {
  return event.eventId || `${event.provider}-${event.orderNo}-${crypto.randomBytes(6).toString('hex')}`;
}

module.exports = {
  paymentMode,
  useDemo,
  availableMethods,
  createPayment,
  parseNotify,
  notifyEventId
};
