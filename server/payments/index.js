'use strict';

const QRCode = require('qrcode');
const wechat = require('./wechat');
const alipay = require('./alipay');

function paymentMode() {
  return process.env.PAYMENT_MODE || 'auto';
}

function useDemo() {
  const mode = paymentMode();
  if (mode === 'demo') return true;
  if (mode === 'live') return false;
  return !(wechat.isConfigured() || alipay.isConfigured());
}

async function createPayment(order, method) {
  // 个人收款码不依赖商户配置，始终可用，优先于演示支付分支
  if (method === 'wechat_qr' || order.payment_method === 'wechat_qr') {
    return {
      mode: 'wechat_qr',
      provider: 'wechat_qr',
      qrImage: '/images/wechat-qr-code.jpg',
      orderNo: order.order_no,
      amountCents: order.total_cents,
      message: '请使用微信扫描收款码付款，付款后点击“我已完成付款”，商家确认后订单生效'
    };
  }

  if (method === 'demo' || useDemo()) {
    return {
      mode: 'demo',
      provider: 'demo',
      message: '演示支付模式：配置商户参数后自动切换为真实支付',
      demoUrl: `/demo-pay.html?orderNo=${encodeURIComponent(order.order_no)}&phone=${encodeURIComponent(order.phone)}`
    };
  }

  if (method === 'wechat') {
    const result = await wechat.createNativeOrder({
      orderNo: order.order_no,
      description: `临朐好品推荐官订单 ${order.order_no}`,
      amountCents: order.total_cents
    });
    const qrDataUrl = await QRCode.toDataURL(result.codeUrl, {
      width: 360,
      margin: 1,
      color: { dark: '#2b1b16', light: '#ffffff' }
    });
    return { mode: 'qr', provider: 'wechat', qrDataUrl, codeUrl: result.codeUrl };
  }

  if (method === 'alipay') {
    const result = await alipay.createWapPay({
      orderNo: order.order_no,
      subject: '临朐好品推荐官',
      amountCents: order.total_cents
    });
    return { mode: 'redirect', provider: 'alipay', payUrl: result.payUrl };
  }

  throw new Error('不支持的支付方式');
}

function parseNotify(provider, req) {
  if (provider === 'wechat') {
    const data = wechat.verifyAndDecryptNotify(req);
    return {
      orderNo: data.out_trade_no,
      transactionId: data.transaction_id || '',
      paid: data.trade_state === 'SUCCESS',
      raw: data
    };
  }
  if (provider === 'alipay') {
    const data = alipay.verifyNotify(req.body);
    const tradeStatus = data.trade_status;
    return {
      orderNo: data.out_trade_no,
      transactionId: data.trade_no || '',
      paid: tradeStatus === 'TRADE_SUCCESS' || tradeStatus === 'TRADE_FINISHED',
      raw: data
    };
  }
  throw new Error('不支持的支付回调');
}

module.exports = {
  paymentMode,
  useDemo,
  createPayment,
  parseNotify
};
