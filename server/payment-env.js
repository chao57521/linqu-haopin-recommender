'use strict';

// 真实支付私有配置加载器：
// 若存在 server/payment-config.js（已在 .gitignore 中忽略，不会提交到 GitHub），
// 将其中的键值写入 process.env；已通过环境变量或 .env 提供的值优先，不会被覆盖。
// 这样线上部署时密钥可随服务端目录上传，而不会进入代码仓库。
const fs = require('fs');
const path = require('path');

function applyLocalPaymentConfig() {
  const file = path.join(__dirname, 'payment-config.js');
  if (!fs.existsSync(file)) return { loaded: false, keys: [] };
  let local;
  try {
    local = require(file);
  } catch (error) {
    console.error('[payment-config] server/payment-config.js 解析失败:', error.message);
    return { loaded: false, keys: [], error: error.message };
  }
  const keys = [];
  Object.keys(local || {}).forEach((key) => {
    const value = local[key];
    if (value === undefined || value === null || value === '') return;
    if (!process.env[key]) {
      process.env[key] = String(value);
      keys.push(key);
    }
  });
  return { loaded: true, keys };
}

module.exports = { applyLocalPaymentConfig };
