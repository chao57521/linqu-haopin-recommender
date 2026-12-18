'use strict';

const crypto = require('crypto');

const COMPANY_CODES = {
  shunfeng: 'shunfeng',
  顺丰: 'shunfeng',
  sf: 'shunfeng',
  yuantong: 'yuantong',
  圆通: 'yuantong',
  zhongtong: 'zhongtong',
  中通: 'zhongtong',
  yunda: 'yunda',
  韵达: 'yunda',
  shentong: 'shentong',
  申通: 'shentong',
  jd: 'jd',
  京东: 'jd',
  ems: 'ems',
  postal: 'ems',
  youzhengguonei: 'youzhengguonei',
  邮政: 'youzhengguonei'
};

function companyCode(company) {
  const key = String(company || '').trim().toLowerCase();
  return COMPANY_CODES[key] || COMPANY_CODES[company] || 'auto';
}

function isConfigured() {
  return Boolean(process.env.KUAIDI100_CUSTOMER && process.env.KUAIDI100_KEY);
}

async function queryTracking(company, trackingNo) {
  if (!isConfigured()) {
    return {
      configured: false,
      message: '未配置快递100查询密钥，当前展示后台录入的发货状态。',
      company,
      trackingNo,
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
    trackingNo,
    state: data.state,
    data: Array.isArray(data.data) ? data.data : []
  };
}

module.exports = { isConfigured, companyCode, queryTracking, COMPANY_CODES };
