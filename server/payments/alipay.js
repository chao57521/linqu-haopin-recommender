'use strict';

const crypto = require('crypto');
const fs = require('fs');

function loadPem(valueEnv, pathEnv) {
  const inline = process.env[valueEnv];
  if (inline) return inline.replace(/\\n/g, '\n');
  const filePath = process.env[pathEnv];
  if (filePath && fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8');
  return '';
}

function config() {
  const base = process.env.APP_BASE_URL || 'http://localhost:3000';
  return {
    appId: process.env.ALIPAY_APP_ID || '',
    privateKey: loadPem('ALIPAY_PRIVATE_KEY', 'ALIPAY_PRIVATE_KEY_PATH'),
    publicKey: loadPem('ALIPAY_PUBLIC_KEY', 'ALIPAY_PUBLIC_KEY_PATH'),
    notifyUrl: process.env.ALIPAY_NOTIFY_URL || `${base}/api/pay/alipay/notify`,
    returnUrl: process.env.ALIPAY_RETURN_URL || `${base}/order.html`
  };
}

function isConfigured() {
  const c = config();
  return Boolean(c.appId && c.privateKey && c.publicKey);
}

function alipayNow() {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().replace('T', ' ').slice(0, 19);
}

function sortedString(params) {
  return Object.keys(params)
    .filter((key) => key !== 'sign' && key !== 'sign_type')
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
}

function sign(params, privateKey) {
  return crypto
    .createSign('RSA-SHA256')
    .update(sortedString(params), 'utf8')
    .sign(privateKey)
    .toString('base64');
}

function verify(params, publicKey, signature) {
  try {
    return crypto
      .createVerify('RSA-SHA256')
      .update(sortedString(params), 'utf8')
      .verify(publicKey, signature, 'base64');
  } catch (error) {
    return false;
  }
}

async function createWapPay({ orderNo, subject, amountCents }) {
  if (!isConfigured()) throw new Error('支付宝参数未配置完整');
  const c = config();
  const params = {
    app_id: c.appId,
    method: 'alipay.trade.wap.pay',
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: alipayNow(),
    version: '1.0',
    notify_url: c.notifyUrl,
    return_url: c.returnUrl,
    biz_content: JSON.stringify({
      out_trade_no: orderNo,
      total_amount: (amountCents / 100).toFixed(2),
      subject: subject.slice(0, 60),
      product_code: 'QUICK_WAP_WAY'
    })
  };
  params.sign = sign(params, c.privateKey);
  const query = new URLSearchParams(params).toString();
  return {
    provider: 'alipay',
    payUrl: `https://openapi.alipay.com/gateway.do?${query}`
  };
}

function verifyNotify(body) {
  if (!isConfigured()) throw new Error('支付宝参数未配置完整');
  const c = config();
  const params = { ...body };
  const signature = params.sign;
  if (!signature) throw new Error('支付宝回调缺少签名');
  if (!verify(params, c.publicKey, signature)) {
    throw new Error('支付宝回调签名校验失败');
  }
  return params;
}

module.exports = {
  isConfigured,
  createWapPay,
  verifyNotify
};
