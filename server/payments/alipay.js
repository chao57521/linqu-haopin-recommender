'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..', '..');

function loadPem(valueEnv, pathEnv) {
  const inline = process.env[valueEnv];
  if (inline) return String(inline).replace(/\\n/g, '\n').trim();
  const filePath = process.env[pathEnv];
  if (!filePath) return '';
  const candidates = path.isAbsolute(filePath)
    ? [filePath]
    : [path.resolve(filePath), path.resolve(ROOT_DIR, filePath)];
  for (const file of candidates) {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  }
  return '';
}

function baseUrl() {
  return String(process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

// 线上托管网关要求所有请求带 sharecode，支付宝服务器回调时不会带 cookie，
// 因此回调地址必须自带 sharecode（通过 APP_SHARE_CODE 或直接配置完整的 ALIPAY_NOTIFY_URL）。
function defaultNotifyUrl() {
  const share = String(process.env.APP_SHARE_CODE || '').trim();
  return `${baseUrl()}/api/pay/alipay/notify${share ? `?sharecode=${encodeURIComponent(share)}` : ''}`;
}

function config() {
  return {
    appId: process.env.ALIPAY_APP_ID || '',
    privateKey: loadPem('ALIPAY_PRIVATE_KEY', 'ALIPAY_PRIVATE_KEY_PATH'),
    publicKey: loadPem('ALIPAY_PUBLIC_KEY', 'ALIPAY_PUBLIC_KEY_PATH'),
    notifyUrl: process.env.ALIPAY_NOTIFY_URL || defaultNotifyUrl(),
    returnUrl: process.env.ALIPAY_RETURN_URL || `${baseUrl()}/order.html`,
    // page = 电脑网站支付；wap = 手机网站支付；auto = 按浏览器 UA 自动选择
    product: String(process.env.ALIPAY_PRODUCT || 'auto').trim().toLowerCase()
  };
}

function isConfigured() {
  const c = config();
  return Boolean(c.appId && c.privateKey && c.publicKey);
}

// 支付宝时间格式：yyyy-MM-dd HH:mm:ss（北京时间）
function alipayTime(date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().replace('T', ' ').slice(0, 19);
}

function alipayNow() {
  return alipayTime(new Date());
}

function chooseProduct(product, userAgent) {
  if (product === 'page' || product === 'wap') return product;
  return /Android|iPhone|iPod|iPad|Mobile|HarmonyOS|Windows Phone/i.test(String(userAgent || ''))
    ? 'wap'
    : 'page';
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

// 支付完成后支付宝同步跳回订单详情页，带上订单号、手机号与已支付标记；
// 是否真正支付成功仍以异步通知与订单查询为准。
function buildReturnUrl({ orderNo, phone, paid = true }) {
  const c = config();
  try {
    const url = new URL(c.returnUrl);
    const share = String(process.env.APP_SHARE_CODE || '').trim();
    if (share && !url.searchParams.get('sharecode')) url.searchParams.set('sharecode', share);
    if (orderNo) url.searchParams.set('orderNo', orderNo);
    if (phone) url.searchParams.set('phone', phone);
    url.searchParams.set('paid', paid ? '1' : '0');
    return url.toString();
  } catch (error) {
    return c.returnUrl;
  }
}

async function createPay({ orderNo, subject, amountCents, phone, userAgent, expiresAt }) {
  if (!isConfigured()) throw new Error('支付宝参数未配置完整');
  const c = config();
  const product = chooseProduct(c.product, userAgent);
  const isWap = product === 'wap';
  const bizContent = {
    out_trade_no: orderNo,
    total_amount: (amountCents / 100).toFixed(2),
    subject: subject.slice(0, 256),
    product_code: isWap ? 'QUICK_WAP_WAY' : 'FAST_INSTANT_TRADE_PAY'
  };
  if (expiresAt instanceof Date && !Number.isNaN(expiresAt.getTime())) {
    bizContent.time_expire = alipayTime(expiresAt);
  }
  if (isWap) {
    bizContent.quit_url = buildReturnUrl({ orderNo, phone, paid: false });
  }
  const params = {
    app_id: c.appId,
    method: isWap ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay',
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: alipayNow(),
    version: '1.0',
    notify_url: c.notifyUrl,
    return_url: buildReturnUrl({ orderNo, phone, paid: true }),
    biz_content: JSON.stringify(bizContent)
  };
  params.sign = sign(params, c.privateKey);
  const query = new URLSearchParams(params).toString();
  return {
    provider: 'alipay',
    product,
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
  if (params.app_id && params.app_id !== c.appId) {
    throw new Error('支付宝回调应用不匹配');
  }
  return params;
}

module.exports = {
  isConfigured,
  createPay,
  verifyNotify,
  // 以下仅供测试与诊断
  config,
  chooseProduct
};
