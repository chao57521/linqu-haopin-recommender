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
  百世: 'baishiwuliu'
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

// 把快递100 的 state 归一化为站点物流状态：shipped / in_transit / delivered / exception
function normalizeState(state) {
  const value = String(state || '').trim();
  if (['3', 'delivered', 'signed', '已签收'].includes(value)) return 'delivered';
  if (['5', 'exception', '疑难', '派送异常'].includes(value)) return 'exception';
  if (['1', '2', '4', 'in_transit', '运输中', '派送中'].includes(value)) return 'in_transit';
  return 'shipped';
}

function isConfigured() {
  return Boolean(process.env.KUAIDI100_CUSTOMER && process.env.KUAIDI100_KEY);
}

async function queryTracking(company, trackingNo) {
  if (!isConfigured()) {
    return {
      configured: false,
      message: '未配置快递100查询密钥，当前展示后台录入的物流轨迹。',
      company,
      companyName: companyName(company),
      trackingNo,
      logisticsStatus: null,
      data: []
    };
  }

  const customer = process.env.KUAIDI100_CUSTOMER;
  const key = process.env.KUAIDI100_KEY;
  const param = JSON.stringify({ com: companyCode(company), num: String(trackingNo).trim() });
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
  return {
    configured: true,
    message: data.message || '',
    company,
    companyName: companyName(company),
    trackingNo,
    state: data.state,
    logisticsStatus: normalizeState(data.state),
    data: Array.isArray(data.data) ? data.data : []
  };
}

module.exports = {
  isConfigured,
  companyCode,
  companyName,
  normalizeState,
  queryTracking,
  COMPANIES,
  COMPANY_CODES
};
