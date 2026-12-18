'use strict';

const crypto = require('crypto');

// 快递100 公司与中文名映射（下拉框数据源，按常用度排序）
const COMPANIES = [
  { code: 'shunfeng', name: '顺丰速运' },
  { code: 'zhongtong', name: '中通快递' },
  { code: 'yuantong', name: '圆通速递' },
  { code: 'yunda', name: '韵达快递' },
  { code: 'shentong', name: '申通快递' },
  { code: 'jd', name: '京东物流' },
  { code: 'ems', name: 'EMS' },
  { code: 'youzhengguonei', name: '邮政包裹' },
  { code: 'jtexpress', name: '极兔速递' },
  { code: 'debangwuliu', name: '德邦快递' },
  { code: 'baishiwuliu', name: '百世快递' },
  { code: 'sfkuayue', name: '顺丰快运' }
];

const COMPANY_CODES = {
  shunfeng: 'shunfeng',
  顺丰: 'shunfeng',
  顺丰速运: 'shunfeng',
  sf: 'shunfeng',
  yuantong: 'yuantong',
  圆通: 'yuantong',
  圆通速递: 'yuantong',
  zhongtong: 'zhongtong',
  中通: 'zhongtong',
  中通快递: 'zhongtong',
  yunda: 'yunda',
  韵达: 'yunda',
  韵达快递: 'yunda',
  shentong: 'shentong',
  申通: 'shentong',
  申通快递: 'shentong',
  jd: 'jd',
  京东: 'jd',
  京东物流: 'jd',
  ems: 'ems',
  postal: 'ems',
  youzhengguonei: 'youzhengguonei',
  邮政: 'youzhengguonei',
  邮政包裹: 'youzhengguonei',
  jtexpress: 'jtexpress',
  极兔: 'jtexpress',
  极兔速递: 'jtexpress',
  debangwuliu: 'debangwuliu',
  德邦: 'debangwuliu',
  德邦快递: 'debangwuliu',
  baishiwuliu: 'baishiwuliu',
  百世: 'baishiwuliu',
  sfkuayue: 'sfkuayue',
  顺丰快运: 'sfkuayue'
};

function companyCode(company) {
  const key = String(company || '').trim().toLowerCase();
  return COMPANY_CODES[key] || COMPANY_CODES[company] || 'auto';
}

function companyName(company) {
  const code = companyCode(company);
  const found = COMPANIES.find((item) => item.code === code);
  return found ? found.name : String(company || '其他快递');
}

// 把快递查询接口的 state 归一化为站点物流状态
function normalizeState(state) {
  const value = String(state || '').trim();
  if (['3', 'delivered', 'signed', '已签收'].includes(value)) return 'delivered';
  if (['5', 'exception', '疑难', '派送异常'].includes(value)) return 'exception';
  if (['1', '2', '4', 'in_transit', '运输中', '派送中'].includes(value)) return 'in_transit';
  return 'shipped';
}

// 自动识别快递公司：快递100 免费探测接口
async function detectCompany(trackingNo) {
  if (!process.env.KUAIDI100_CUSTOMER || !process.env.KUAIDI100_KEY) return null;
  try {
    const response = await fetch('https://www.kuaidi100.com/autonumber/autoComNum', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ text: String(trackingNo).trim() }).toString()
    });
    const data = await response.json().catch(() => ({}));
    const auto = data.auto && data.auto[0];
    return auto ? { code: auto.comCode, name: companyName(auto.comCode) } : null;
  } catch (error) {
    return null;
  }
}

function configuredProviders() {
  const providers = [];
  if (process.env.KUAIDI100_CUSTOMER && process.env.KUAIDI100_KEY) providers.push('kuaidi100');
  if (process.env.KUAIDI100_AUTO === '1' || process.env.KUAIDIAUTO_KEY) providers.push('kuaidiauto');
  return providers;
}

function isConfigured() {
  return configuredProviders().length > 0;
}

// 快递100 实时查询
async function queryKuaidi100(company, trackingNo) {
  const customer = process.env.KUAIDI100_CUSTOMER;
  const key = process.env.KUAIDI100_KEY;
  const code = companyCode(company);
  const param = JSON.stringify({ com: code, num: String(trackingNo).trim() });
  const sign = crypto.createHash('md5').update(param + key + customer).digest('hex').toUpperCase();
  const body = new URLSearchParams({ customer, sign, param }).toString();

  const response = await fetch('https://poll.kuaidi100.com/poll/query.do', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error('物流接口返回格式异常');
  }
  if (!response.ok) throw new Error(`物流查询失败：${data.message || response.status}`);
  // 快递100 查询失败时 result=false，通过 message 返回原因
  if (data.result === false && data.message) {
    return { ok: false, message: data.message, data: [] };
  }
  const state = data.state;
  return {
    ok: true,
    provider: 'kuaidi100',
    state,
    logisticsStatus: normalizeState(state),
    data: Array.isArray(data.data) ? data.data : []
  };
}

// 快递鸟即时查询（需 KUAIDINIAO_EBILL / KUAIDINIAO_APPKEY）
async function queryKuaidiNiao(company, trackingNo) {
  const ebusinessId = process.env.KUAIDINIAO_EBILL;
  const appKey = process.env.KUAIDINIAO_APPKEY;
  const requestType = process.env.KUAIDINIAO_REQUEST_TYPE || '1002';
  const code = companyCode(company);
  if (code === 'auto') throw new Error('快递鸟查询需要明确快递公司代码');
  const requestData = { CustomerName: '', OrderCode: '', ShipperCode: code.toUpperCase(), LogisticCode: String(trackingNo).trim() };
  const dataSign = crypto.createHash('md5')
    .update(JSON.stringify(requestData) + appKey + ebusinessId)
    .digest('base64');
  const body = new URLSearchParams({
    EBusinessID: ebusinessId,
    RequestType: requestType,
    DataSign: encodeURIComponent(dataSign),
    DataType: '2'
  }).toString();
  const endpoint = process.env.KUAIDINIAO_SANDBOX === '1'
    ? 'http://sandboxapi.kdniao.com:8080/kdniaosandbox/gateway/exterfaceInvoke.json'
    : 'https://api.kdniao.com/Ebusiness/EbusinessOrderHandle.aspx';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await response.json().catch(() => ({}));
  if (!data.Success) return { ok: false, message: data.Reason || '快递鸟查询失败', data: [] };
  const traces = (data.Traces || []).slice().reverse().map((trace) => ({
    time: trace.AcceptTime,
    status: '',
    context: trace.AcceptStation
  }));
  return {
    ok: true,
    provider: 'kuaidiniao',
    state: data.State,
    logisticsStatus: normalizeState(data.State),
    data: traces
  };
}

// 统一查询入口：按配置顺序尝试各通道，失败时返回未配置提示，前端仍展示后台录入轨迹。
async function queryTracking(company, trackingNo) {
  const fallback = {
    configured: isConfigured(),
    message: '未配置快递查询密钥，当前展示后台录入的物流轨迹。',
    company,
    companyName: companyName(company),
    trackingNo,
    logisticsStatus: null,
    data: []
  };

  const providers = configuredProviders();
  if (providers.length === 0) return fallback;

  let lastMessage = '';
  for (const provider of providers) {
    try {
      const result = provider === 'kuaidi100'
        ? await queryKuaidi100(company, trackingNo)
        : await queryKuaidiNiao(company, trackingNo);
      if (result.ok) {
        return {
          configured: true,
          provider: result.provider,
          message: result.message || '',
          company,
          companyName: companyName(company),
          trackingNo,
          state: result.state,
          logisticsStatus: result.logisticsStatus,
          data: result.data
        };
      }
      lastMessage = result.message || '';
    } catch (error) {
      lastMessage = error.message;
    }
  }
  return {
    ...fallback,
    message: lastMessage ? `实时查询未成功：${lastMessage}。当前展示后台录入的物流轨迹。` : fallback.message
  };
}

module.exports = {
  isConfigured,
  configuredProviders,
  detectCompany,
  companyCode,
  companyName,
  normalizeState,
  queryTracking,
  COMPANIES,
  COMPANY_CODES
};
