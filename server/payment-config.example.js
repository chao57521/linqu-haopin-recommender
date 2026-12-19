'use strict';

// 复制本文件为同目录下的 payment-config.js 并填入真实商户参数：
//   cp server/payment-config.example.js server/payment-config.js
// payment-config.js 已加入 .gitignore，不会提交到 GitHub；键名与 .env 环境变量一致，
// 已通过环境变量或 .env 设置的值优先。键值留空会被忽略。
//
// 托管站点（带 sharecode 访问的网关）请保留 APP_SHARE_CODE，回调地址会自动带上分享码，
// 否则微信/支付宝服务器回调会被网关以 403 拦截。

module.exports = {
  APP_BASE_URL: 'https://linqu-haopin-shop.app.workbuddy.host',
  APP_SHARE_CODE: '',
  PAYMENT_MODE: 'live',

  // ===== 微信支付 V3（Native 扫码）=====
  WECHAT_APP_ID: '',
  WECHAT_MCH_ID: '',
  WECHAT_MCH_SERIAL_NO: '',
  // 商户 API 私钥 apiclient_key.pem 的路径（相对项目根目录或绝对路径），或直接粘贴 PEM 内容
  WECHAT_MCH_PRIVATE_KEY_PATH: '',
  WECHAT_MCH_PRIVATE_KEY: '',
  WECHAT_PAY_APIV3_KEY: '',
  // 微信支付公钥 pub_key.pem 的路径（或直接粘贴 PEM 内容）；使用平台证书则填 WECHAT_PAY_PLATFORM_CERT_PATH
  WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH: '',
  WECHAT_PAY_PLATFORM_PUBLIC_KEY: '',
  WECHAT_PAY_PLATFORM_CERT_PATH: '',
  WECHAT_PAY_NOTIFY_URL: '',

  // ===== 支付宝 =====
  ALIPAY_APP_ID: '',
  // 应用私钥（RSA2，PKCS#8 / PKCS#1 均可）与支付宝公钥的路径或 PEM 内容
  ALIPAY_PRIVATE_KEY_PATH: '',
  ALIPAY_PRIVATE_KEY: '',
  ALIPAY_PUBLIC_KEY_PATH: '',
  ALIPAY_PUBLIC_KEY: '',
  // auto / page（电脑网站支付）/ wap（手机网站支付）
  ALIPAY_PRODUCT: 'auto',
  ALIPAY_NOTIFY_URL: '',
  ALIPAY_RETURN_URL: ''
};
