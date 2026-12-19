'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..', '..');

function loadPem(valueEnv, ...pathEnvs) {
  const inline = process.env[valueEnv];
  if (inline) return String(inline).replace(/\\n/g, '\n').trim();
  for (const pathEnv of pathEnvs) {
    const filePath = process.env[pathEnv];
    if (!filePath) continue;
    const candidates = path.isAbsolute(filePath)
      ? [filePath]
      : [path.resolve(filePath), path.resolve(ROOT_DIR, filePath)];
    for (const file of candidates) {
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    }
  }
  return '';
}

function baseUrl() {
  return String(process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

// 线上托管网关要求所有请求带 sharecode，支付平台服务器回调时不会带 cookie，
// 因此回调地址必须自带 sharecode（通过 APP_SHARE_CODE 或直接配置完整的 *_NOTIFY_URL）。
function defaultNotifyUrl() {
  const share = String(process.env.APP_SHARE_CODE || '').trim();
  return `${baseUrl()}/api/pay/wechat/notify${share ? `?sharecode=${encodeURIComponent(share)}` : ''}`;
}

function config() {
  return {
    appid: process.env.WECHAT_APP_ID || '',
    mchid: process.env.WECHAT_MCH_ID || '',
    serialNo: process.env.WECHAT_MCH_SERIAL_NO || '',
    privateKey: loadPem('WECHAT_MCH_PRIVATE_KEY', 'WECHAT_MCH_PRIVATE_KEY_PATH'),
    apiV3Key: process.env.WECHAT_PAY_APIV3_KEY || '',
    platformPublicKey: loadPem(
      'WECHAT_PAY_PLATFORM_PUBLIC_KEY',
      'WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH',
      'WECHAT_PAY_PLATFORM_CERT_PATH'
    ),
    notifyUrl: process.env.WECHAT_PAY_NOTIFY_URL || defaultNotifyUrl()
  };
}

function isConfigured() {
  const c = config();
  return Boolean(
    c.appid && c.mchid && c.serialNo && c.privateKey && c.apiV3Key && c.platformPublicKey
  );
}

function rsaSign(privateKey, message) {
  return crypto.createSign('RSA-SHA256').update(message, 'utf8').sign(privateKey).toString('base64');
}

function rsaVerify(publicKey, message, signature) {
  try {
    return crypto.createVerify('RSA-SHA256').update(message, 'utf8').verify(publicKey, signature, 'base64');
  } catch (error) {
    return false;
  }
}

function buildAuthorization(method, urlPath, bodyString, c) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${bodyString}\n`;
  const signature = rsaSign(c.privateKey, message);
  // 微信支付 V3 要求各字段以英文逗号分隔
  return `WECHATPAY2-SHA256-RSA2048 ${[
    `mchid="${c.mchid}"`,
    `nonce_str="${nonce}"`,
    `signature="${signature}"`,
    `timestamp="${timestamp}"`,
    `serial_no="${c.serialNo}"`
  ].join(',')}`;
}

// 微信支付 time_expire 需要 RFC3339 格式，如 2026-12-19T18:30:00+08:00
function wechatTime(date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+08:00');
}

async function createNativeOrder({ orderNo, description, amountCents, expiresAt }) {
  if (!isConfigured()) throw new Error('微信支付参数未配置完整');
  const c = config();
  const urlPath = '/v3/pay/transactions/native';
  const payload = {
    appid: c.appid,
    mchid: c.mchid,
    description: description.slice(0, 120),
    out_trade_no: orderNo,
    notify_url: c.notifyUrl,
    amount: {
      total: amountCents,
      currency: 'CNY'
    }
  };
  if (expiresAt instanceof Date && !Number.isNaN(expiresAt.getTime())) {
    payload.time_expire = wechatTime(expiresAt);
  }
  const bodyString = JSON.stringify(payload);
  const response = await fetch('https://api.mch.weixin.qq.com/v3/pay/transactions/native', {
    method: 'POST',
    headers: {
      Authorization: buildAuthorization('POST', urlPath, bodyString, c),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'linqu-haopin/1.0'
    },
    body: bodyString
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.code_url) {
    throw new Error(`微信支付下单失败：${data.message || `HTTP ${response.status}`}`);
  }
  return { provider: 'wechat', codeUrl: data.code_url };
}

function decryptResource(resource, apiV3Key) {
  const ciphertext = Buffer.from(resource.ciphertext, 'base64');
  const authTag = ciphertext.subarray(ciphertext.length - 16);
  const encrypted = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    Buffer.from(apiV3Key, 'utf8'),
    Buffer.from(resource.nonce, 'utf8')
  );
  decipher.setAAD(Buffer.from(resource.associated_data || '', 'utf8'));
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted);
}

function verifyAndDecryptNotify(req) {
  if (!isConfigured()) throw new Error('微信支付参数未配置完整');
  const c = config();
  const timestamp = req.headers['wechatpay-timestamp'];
  const nonce = req.headers['wechatpay-nonce'];
  const signature = req.headers['wechatpay-signature'];
  if (!timestamp || !nonce || !signature || !req.rawBody) {
    throw new Error('微信支付回调报文不完整');
  }
  const raw = req.rawBody.toString('utf8');
  const message = `${timestamp}\n${nonce}\n${raw}\n`;
  if (!rsaVerify(c.platformPublicKey, message, signature)) {
    throw new Error('微信支付回调签名校验失败');
  }
  const envelope = JSON.parse(raw);
  if (!envelope.resource) throw new Error('微信支付回调缺少 resource');
  const data = decryptResource(envelope.resource, c.apiV3Key);
  if (data.mchid && data.mchid !== c.mchid) throw new Error('微信支付回调商户号不匹配');
  if (data.appid && data.appid !== c.appid) throw new Error('微信支付回调应用不匹配');
  return data;
}

module.exports = {
  isConfigured,
  createNativeOrder,
  verifyAndDecryptNotify,
  // 以下仅供测试与诊断
  config,
  buildAuthorization
};
