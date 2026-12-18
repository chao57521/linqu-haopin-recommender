'use strict';

// 云服务 publicConfig（由云服务激活流程返回，可安全置于应用源码中）
// endpoint / publishableKey 仅用于服务端云数据库同步，不会下发到浏览器。
// 如需切换环境，可用环境变量 CLOUD_ENDPOINT / CLOUD_PUBLISHABLE_KEY 覆盖。
module.exports = {
  resourceId: 'wbcs_FI7gkcoLVce0fHdgrn4mIt',
  endpoint: 'https://linqu-haopin-shop.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_QGkxq8JLPvUMUEbcmGEK8b_W4m7ZVZU32JIbvuVMR7Hvk3uDy32CO9I'
};
