#!/usr/bin/env node
'use strict';

/*
 * 支付配置向导（支付宝 / 微信支付）
 *
 * 用法：node scripts/pay-setup.js            —— 交互式填资料，生成 server/payment-config.js
 *       node scripts/pay-setup.js --check    —— 只检查现有配置是否完整可用
 *
 * 说明：
 *  - 生成的文件 server/payment-config.js 已在 .gitignore 中，不会提交到 GitHub。
 *  - 每一项都可以输入 s 跳过，随时可以再次运行本向导补全。
 *  - 密钥只写在本机文件里，向导不会把任何内容发送到网络。
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const readline = require('readline/promises');

const ROOT_DIR = path.join(__dirname, '..');
const CONFIG_FILE = path.join(ROOT_DIR, 'server', 'payment-config.js');
const DEFAULT_BASE_URL = 'https://linqu-haopin-shop.app.workbuddy.host';
const DEFAULT_SHARE_CODE = 'BWDWWXKKJ5';
const CHECK_ONLY = process.argv.includes('--check');
const CAN_PICK_FILE = process.platform === 'darwin';
const IS_TTY = process.stdout.isTTY;

// ---------- 输出样式 ----------
const paint = (code) => (text) => (IS_TTY ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const bold = paint('1');
const dim = paint('2');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');
const cyan = paint('36');

function title(text) {
  console.log('\n' + cyan('━'.repeat(60)));
  console.log(cyan(bold('  ' + text)));
  console.log(cyan('━'.repeat(60)));
}

function mask(value, keepStart = 3, keepEnd = 3) {
  const s = String(value || '');
  if (!s) return '（空）';
  if (s.length <= keepStart + keepEnd + 2) return s[0] + '***' + s[s.length - 1];
  return `${s.slice(0, keepStart)}…${s.slice(-keepEnd)}`;
}

// ---------- 读取已有配置 ----------
function loadExisting() {
  if (!fs.existsSync(CONFIG_FILE)) return {};
  try {
    const resolved = require.resolve(CONFIG_FILE);
    delete require.cache[resolved];
    const data = require(CONFIG_FILE);
    return data && typeof data === 'object' ? data : {};
  } catch (error) {
    console.log(yellow(`已存在的配置文件读取失败（${error.message}），将在向导中重新生成。`));
    return {};
  }
}

// ---------- 密钥格式识别 ----------
function wrapBase64(base64, label) {
  const lines = base64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
}

function cleanRaw(input) {
  return String(input || '')
    .replace(/^\uFEFF/, '')
    .replace(/\\n/g, '\n')
    .trim();
}

// 私钥：接受 PEM 文本，也接受支付宝密钥工具给出的纯 Base64 字符串
function normalizePrivateKey(input) {
  const s = cleanRaw(input);
  if (!s) return { ok: false, message: '内容为空' };
  if (/-----BEGIN/i.test(s)) {
    if (/ENCRYPTED/i.test(s)) {
      return { ok: false, message: '这个私钥有密码保护（ENCRYPTED），无法直接使用。请换用没有密码的私钥（apiclient_key.pem 或密钥工具直接生成的私钥）' };
    }
    try {
      const key = crypto.createPrivateKey(s);
      return { ok: true, value: key.export({ type: 'pkcs8', format: 'pem' }), label: '私钥格式正确，可以使用' };
    } catch (error) {
      return { ok: false, message: '私钥内容不完整或格式不对。请确认从 BEGIN 到 END 的内容全部复制了，没有漏行' };
    }
  }
  const bare = s.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(bare) || bare.length < 200) {
    return { ok: false, message: '这看起来不像私钥（内容太短或含有不能识别的字符）。请重新复制完整的私钥文字' };
  }
  for (const label of ['PRIVATE KEY', 'RSA PRIVATE KEY']) {
    try {
      const key = crypto.createPrivateKey(wrapBase64(bare, label));
      return { ok: true, value: key.export({ type: 'pkcs8', format: 'pem' }), label: '私钥格式正确，可以使用' };
    } catch (error) {
      /* 尝试下一种格式 */
    }
  }
  return { ok: false, message: '识别不出这是有效的私钥，可能没有复制完整。请重新复制粘贴（要包含全部字符）' };
}

// 公钥：接受 PEM 文本 / 证书文件，也接受纯 Base64 字符串
function normalizePublicKey(input) {
  const s = cleanRaw(input);
  if (!s) return { ok: false, message: '内容为空' };
  if (/-----BEGIN/i.test(s)) {
    try {
      const key = crypto.createPublicKey(s);
      return { ok: true, value: key.export({ type: 'spki', format: 'pem' }), label: '公钥格式正确，可以使用' };
    } catch (error) {
      return { ok: false, message: '公钥内容不完整或格式不对。请确认从 BEGIN 到 END 的内容全部复制了' };
    }
  }
  const bare = s.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(bare) || bare.length < 100) {
    return { ok: false, message: '这看起来不像公钥（内容太短或含有不能识别的字符）。请重新复制完整的公钥文字' };
  }
  for (const label of ['PUBLIC KEY', 'RSA PUBLIC KEY']) {
    try {
      const key = crypto.createPublicKey(wrapBase64(bare, label));
      return { ok: true, value: key.export({ type: 'spki', format: 'pem' }), label: '公钥格式正确，可以使用' };
    } catch (error) {
      /* 尝试下一种格式 */
    }
  }
  return { ok: false, message: '识别不出这是有效的公钥。注意这里要的是支付宝给你的「支付宝公钥」，不是你自己生成的「应用公钥」' };
}

// ---------- 小工具 ----------
function isFile(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch (error) {
    return false;
  }
}

function cleanPathInput(raw) {
  let s = String(raw || '').trim();
  if (/^(['"]).*\1$/.test(s)) s = s.slice(1, -1);
  s = s.replace(/\\ /g, ' ').replace(/\\([()&[\]{}])/g, '$1');
  if (s.startsWith('file://')) {
    try {
      s = decodeURIComponent(new URL(s).pathname);
    } catch (error) {
      /* 保持原样 */
    }
  }
  if (s.startsWith('~/')) s = path.join(process.env.HOME || '', s.slice(2));
  return s;
}

function pickFile(promptText) {
  const script = [
    `set chosenFile to choose file with prompt ${JSON.stringify(promptText)} default location (path to downloads folder)`,
    'POSIX path of chosenFile'
  ].join('\n');
  try {
    const out = execFileSync('osascript', ['-e', script], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10 * 60 * 1000
    });
    return String(out).trim();
  } catch (error) {
    // 用户点了「取消」（AppleScript 错误 -128）或无法弹出窗口，返回空串，由调用方继续询问
    return '';
  }
}

// 去掉用户复制时可能带上的首尾空白、引号
function tidyValue(raw) {
  return String(raw || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

// ---------- 校验器 ----------
function idValidator(label, pattern, example, minMaxText) {
  return (raw) => {
    const v = tidyValue(raw);
    if (!pattern.test(v)) {
      return { ok: false, message: `格式不对，${label}应该是${minMaxText}（例如 ${example}）。你输入的看起来是「${mask(v)}」` };
    }
    return { ok: true, value: v, label: `已记下：${mask(v)}` };
  };
}

const validateAlipayAppId = idValidator('AppID', /^\d{10,20}$/, '2021000000000000', '一串 16 位左右的数字');
const validateWechatMchId = idValidator('商户号', /^\d{8,12}$/, '1900000001', '一串 10 位左右的数字');
const validateWechatAppId = idValidator('AppID', /^wx[0-9a-fA-F]{16}$/, 'wx1234567890abcdef', 'wx 开头的 18 位字母数字');

function validateSerial(raw, rawPath) {
  let s = tidyValue(raw);
  // 允许直接选 apiclient_cert.pem 证书文件，自动读出序列号
  const p = cleanPathInput(rawPath && isFile(cleanPathInput(rawPath)) ? rawPath : s);
  if (isFile(p)) {
    try {
      const content = fs.readFileSync(p, 'utf8');
      if (/BEGIN CERTIFICATE/.test(content)) {
        const serial = new crypto.X509Certificate(content).serialNumber;
        if (/^[0-9A-Fa-f]+$/.test(serial)) {
          return { ok: true, value: serial.toUpperCase(), label: `已从证书文件读出序列号：${mask(serial.toUpperCase())}` };
        }
      }
    } catch (error) {
      return { ok: false, message: `读取证书文件失败：${error.message}` };
    }
    return { ok: false, message: '这个文件里没有找到证书。请选 apiclient_cert.pem，或者直接粘贴序列号' };
  }
  if (/^[0-9A-Fa-f]{20,64}$/.test(s)) {
    return { ok: true, value: s.toUpperCase(), label: `已记下：${mask(s.toUpperCase())}` };
  }
  if (s.includes('/') || s.includes('\\')) {
    return { ok: false, message: '没有找到这个文件，请重新选择或粘贴序列号' };
  }
  return { ok: false, message: '格式不对：证书序列号是一串 40 位左右的数字+字母（没有空格）。也可以直接选择 apiclient_cert.pem 文件，我来自动读取' };
}

function validateApiV3Key(raw) {
  const v = tidyValue(raw).replace(/\s+/g, '');
  if (v.length !== 32 || !/^[A-Za-z0-9]+$/.test(v)) {
    return { ok: false, message: `APIv3 密钥必须是正好 32 位的数字+英文字母（你输入了 ${v.length} 位）。如果设置时少了或多了，请到商户平台重新设置一个 32 位的` };
  }
  return { ok: true, value: v, label: '32 位，格式正确' };
}

function validatePrivateKeyInput(raw, rawPath) {
  const result = normalizePrivateKey(raw);
  return result;
}

function validatePublicKeyInput(raw) {
  return normalizePublicKey(raw);
}

function validateAlipayProduct(raw) {
  const v = tidyValue(raw).toLowerCase();
  if (!['auto', 'page', 'wap'].includes(v)) {
    return { ok: false, message: '只能填 auto、page 或 wap；不确定就直接回车跳过（默认 auto）' };
  }
  return { ok: true, value: v, label: v === 'auto' ? '自动（电脑用电脑网站支付，手机用手机网站支付）' : v === 'page' ? '固定使用电脑网站支付' : '固定使用手机网站支付' };
}

// ---------- 向导问答 ----------
let rl;

/**
 * 询问一项。
 * spec = {
 *   label, hint, kind: 'text' | 'file',
 *   existing, display, validate, filePrompt
 * }
 */
async function askField(spec) {
  let current = spec.existing ? String(spec.existing) : '';
  const display = spec.display || ((v) => mask(v));
  for (;;) {
    console.log('');
    console.log(bold('▶ ' + spec.label));
    console.log(dim('  ' + spec.hint));
    if (current) {
      console.log(dim(`  当前已填：${display(current)}  —— 直接回车保持不变；输入 - 清除后重填`));
    } else if (spec.kind === 'file') {
      if (CAN_PICK_FILE) {
        console.log(dim('  操作：直接按回车 → 弹出文件选择窗口；也可以把文件拖进这个窗口后回车；输入 s 跳过'));
      } else {
        console.log(dim('  操作：把文件拖进这个窗口（或粘贴文件路径）后回车；输入 s 跳过'));
      }
    } else {
      console.log(dim('  操作：粘贴（右键 / Cmd+V）后回车；输入 s 跳过'));
    }
    let raw;
    try {
      raw = (await rl.question(cyan('  > '))).trim();
    } catch (error) {
      console.log('\n\n输入已中断，没有改动任何文件。');
      process.exit(1);
    }

    if (raw === '') {
      if (current) return current;
      if (spec.kind === 'file') {
        if (!CAN_PICK_FILE) {
          console.log(red('  ✗ ' + '还可以把文件拖进这个窗口，或者粘贴文件路径，然后回车'));
          continue;
        }
        const picked = pickFile(spec.filePrompt || '请选择文件');
        if (!picked) {
          console.log(yellow('  没有选择文件。再按一次回车重新打开选择窗口，或者输入 s 跳过'));
          continue;
        }
        if (!isFile(picked)) {
          console.log(red('  ✗ 找不到这个文件：' + picked));
          continue;
        }
        let content;
        try {
          content = fs.readFileSync(picked, 'utf8');
        } catch (error) {
          console.log(red('  ✗ 读取文件失败：' + error.message));
          continue;
        }
        const result = spec.validate(content, picked);
        if (!result.ok) {
          console.log(red('  ✗ ' + result.message));
          continue;
        }
        console.log(green('  ✓ ' + (result.label || '已读取 ' + path.basename(picked))));
        return result.value;
      }
      console.log(dim('  （已跳过）'));
      return '';
    }

    if (raw === '-') {
      current = '';
      console.log(dim('  已清除，请重新输入（或输入 s 跳过）'));
      continue;
    }
    if (raw.toLowerCase() === 's') {
      if (current) console.log(dim('  （已跳过，保留原值）'));
      return current;
    }

    // 直接输入了文件路径（或把文件拖了进来）
    const maybePath = cleanPathInput(raw);
    let content = raw;
    let pathArg = '';
    if (isFile(maybePath)) {
      try {
        content = fs.readFileSync(maybePath, 'utf8');
        pathArg = maybePath;
      } catch (error) {
        console.log(red('  ✗ 读取文件失败：' + error.message));
        continue;
      }
    } else if (spec.kind === 'file' && !/BEGIN|^[A-Za-z0-9+/=\s]{100,}$/.test(raw)) {
      console.log(red(`  ✗ 没有找到这个文件：${maybePath}。请重新把它拖进这个窗口，或按回车用窗口选择`));
      continue;
    }

    const result = spec.validate(content, pathArg || raw);
    if (!result.ok) {
      console.log(red('  ✗ ' + result.message));
      if (spec.retryHint) console.log(dim('  ' + spec.retryHint));
      continue;
    }
    console.log(green('  ✓ ' + (result.label || '格式正确')));
    return result.value;
  }
}

// ---------- 保存配置 ----------
function buildConfigFile(out) {
  const data = {
    APP_BASE_URL: out.baseUrl,
    APP_SHARE_CODE: out.shareCode,
    PAYMENT_MODE: 'live',
    WECHAT_APP_ID: out.wechat.appId,
    WECHAT_MCH_ID: out.wechat.mchId,
    WECHAT_MCH_SERIAL_NO: out.wechat.serialNo,
    WECHAT_MCH_PRIVATE_KEY: out.wechat.privateKey,
    WECHAT_PAY_APIV3_KEY: out.wechat.apiV3Key,
    WECHAT_PAY_PLATFORM_PUBLIC_KEY: out.wechat.platformPublicKey,
    ALIPAY_APP_ID: out.alipay.appId,
    ALIPAY_PRIVATE_KEY: out.alipay.privateKey,
    ALIPAY_PUBLIC_KEY: out.alipay.publicKey,
    ALIPAY_PRODUCT: out.alipay.product || 'auto'
  };
  const header = [
    "'use strict';",
    '',
    '// 本文件由 scripts/pay-setup.js 生成，包含支付密钥，请勿分享或提交到 GitHub。',
    '// 已列在 .gitignore 中（server/payment-config.js）。',
    '// 需要修改时：重新双击项目根目录的「配置支付.command」，或运行 node scripts/pay-setup.js',
    '',
    'module.exports = {'
  ];
  const body = Object.keys(data).map((key) => `  ${key}: ${JSON.stringify(data[key] || '')},`);
  const footer = ['};', ''];
  return [...header, ...body, ...footer].join('\n');
}

function saveConfig(out) {
  const content = buildConfigFile(out);
  fs.writeFileSync(CONFIG_FILE, content, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(CONFIG_FILE, 0o600);
  } catch (error) {
    /* 忽略 chmod 失败 */
  }
}

// ---------- 自检（--check） ----------
async function runCheck() {
  const lines = [];
  const say = (s) => {
    lines.push(s);
    console.log(s);
  };
  say('');
  title('自检结果');
  if (!fs.existsSync(CONFIG_FILE)) {
    say(red('✗ 还没有配置文件：server/payment-config.js'));
    say(dim('  请先运行：node scripts/pay-setup.js（或双击「配置支付.command」）'));
    return false;
  }
  const { applyLocalPaymentConfig } = require(path.join(ROOT_DIR, 'server', 'payment-env'));
  const loaded = applyLocalPaymentConfig();
  const wechat = require(path.join(ROOT_DIR, 'server', 'payments', 'wechat'));
  const alipay = require(path.join(ROOT_DIR, 'server', 'payments', 'alipay'));
  const w = wechat.config();
  const a = alipay.config();
  let ok = true;

  say(`配置文件：${loaded.loaded ? green('已读取') : red('读取失败')}  ${dim(CONFIG_FILE)}`);
  say(`支付模式：${bold(process.env.PAYMENT_MODE || 'auto')}`);

  // 微信支付
  const wMissing = [];
  if (!w.appid) wMissing.push('AppID');
  if (!w.mchid) wMissing.push('商户号');
  if (!w.serialNo) wMissing.push('证书序列号');
  if (!w.privateKey) wMissing.push('商户 API 私钥 apiclient_key.pem');
  if (!w.apiV3Key) wMissing.push('APIv3 密钥');
  if (!w.platformPublicKey) wMissing.push('微信支付公钥 pub_key.pem');
  if (!wMissing.length) {
    let signOk = true;
    try {
      const header = wechat.buildAuthorization('POST', '/v3/pay/transactions/native', '{}', w);
      signOk = /^WECHATPAY2-SHA256-RSA2048 mchid="\d+",/.test(header);
    } catch (error) {
      signOk = false;
    }
    say(`${green('✅')} 微信支付（电脑扫码 Native 支付）：参数完整${signOk ? '，签名自测通过' : red('，但签名自测失败')}`);
    say(dim(`   商户号 ${mask(w.mchid, 3, 3)} · AppID ${mask(w.appid, 4, 4)} · 序列号 ${mask(w.serialNo, 4, 4)} · APIv3 密钥 ${w.apiV3Key.length} 位`));
    if (!signOk) ok = false;
  } else {
    ok = false;
    say(`${red('⚠')} 微信支付：还缺 ${wMissing.join('、')}`);
  }
  if (w.apiV3Key && w.apiV3Key.length !== 32) {
    ok = false;
    say(red(`   ✗ APIv3 密钥长度是 ${w.apiV3Key.length} 位，必须正好 32 位`));
  }

  // 支付宝
  const aMissing = [];
  if (!a.appId) aMissing.push('AppID');
  if (!a.privateKey) aMissing.push('应用私钥');
  if (!a.publicKey) aMissing.push('支付宝公钥');
  if (!aMissing.length) {
    let signOk = true;
    let signError = '';
    try {
      const result = await alipay.createPay({
        orderNo: 'SELFCHECK' + Date.now(),
        subject: '自检',
        amountCents: 1,
        phone: '13800138000',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000)
      });
      signOk = /^https:\/\/openapi\.alipay\.com\/gateway\.do\?/.test(result.payUrl) && /[?&]sign=/.test(result.payUrl);
      if (!signOk) signError = '生成的支付链接不完整';
    } catch (error) {
      signOk = false;
      signError = error.message;
    }
    say(`${green('✅')} 支付宝（${a.product === 'wap' ? '手机网站支付' : a.product === 'page' ? '电脑网站支付' : '电脑/手机自动'}）：参数完整${signOk ? '，签名自测通过' : red('，但签名自测失败：' + signError)}`);
    say(dim(`   AppID ${mask(a.appId, 4, 4)}`));
    if (!signOk) ok = false;
  } else {
    ok = false;
    say(`${red('⚠')} 支付宝：还缺 ${aMissing.join('、')}`);
  }

  // 回调地址
  if (w.platformPublicKey || w.mchid) say(dim(`   微信回调地址：${w.notifyUrl}`));
  if (a.appId) say(dim(`   支付宝回调地址：${a.notifyUrl}`));
  const share = String(process.env.APP_SHARE_CODE || '').trim();
  if (/workbuddy\.host$/.test(new URL(process.env.APP_BASE_URL || DEFAULT_BASE_URL).hostname) && !share) {
    ok = false;
    say(red('   ✗ APP_SHARE_CODE 为空：线上托管网关会拦截支付平台回调，请设置 APP_SHARE_CODE（站点链接里的 sharecode 值）'));
  }

  say('');
  if (ok) {
    say(green('✅ 全部检查通过。配置已经可以使用，请告诉助手「支付配置填好了」，由助手重新部署上线并实测。'));
  } else if (wMissing.length === 6 && aMissing.length === 3) {
    say(yellow('两个渠道都还没有配置。运行向导填入资料后再检查。'));
  } else {
    say(yellow('还差一些资料（见上面 ⚠ 项）。重新运行向导可以只补缺的部分：已有内容直接回车保持不变。'));
  }
  return ok;
}

// ---------- 主流程 ----------
async function main() {
  if (CHECK_ONLY) {
    const ok = await runCheck();
    process.exitCode = ok ? 0 : 1;
    return;
  }

  const existing = loadExisting();
  const out = {
    baseUrl: existing.APP_BASE_URL || DEFAULT_BASE_URL,
    shareCode: existing.APP_SHARE_CODE || DEFAULT_SHARE_CODE,
    wechat: {
      appId: existing.WECHAT_APP_ID || '',
      mchId: existing.WECHAT_MCH_ID || '',
      serialNo: existing.WECHAT_MCH_SERIAL_NO || '',
      privateKey: existing.WECHAT_MCH_PRIVATE_KEY || '',
      apiV3Key: existing.WECHAT_PAY_APIV3_KEY || '',
      platformPublicKey: existing.WECHAT_PAY_PLATFORM_PUBLIC_KEY || ''
    },
    alipay: {
      appId: existing.ALIPAY_APP_ID || '',
      privateKey: existing.ALIPAY_PRIVATE_KEY || '',
      publicKey: existing.ALIPAY_PUBLIC_KEY || '',
      product: existing.ALIPAY_PRODUCT || 'auto'
    }
  };

  console.log('');
  console.log(bold(cyan('   临朐好品 · 支付配置向导（支付宝 / 微信支付）')));
  console.log('');
  console.log('  这个向导只做一件事：把你从支付宝、微信支付后台拿到的资料，');
  console.log('  写到本机的支付配置文件里：server/payment-config.js');
  console.log('  ' + dim('（这份文件只保存在你这台电脑上，不会上传到 GitHub，也不会发到网上）'));
  console.log('');
  console.log(bold('  你需要准备的东西（没有的去后台拿，不想弄的先跳过）：'));
  console.log('  ' + bold('支付宝') + '（网址 open.alipay.com）：AppID、应用私钥、支付宝公钥');
  console.log('  ' + bold('微信支付') + '（网址 pay.weixin.qq.com）：商户号、AppID、证书序列号、');
  console.log('           APIv3 密钥、apiclient_key.pem 文件、pub_key.pem 文件');
  console.log('');
  console.log(dim('  · 每一项都能输入 s 跳过，先填一部分也行，之后随时可以再运行这个向导补全。'));
  console.log(dim('  · 拿资料时在后台找不到的地方，直接截图问助手（不要把密钥文字发给别人）。'));
  console.log('');

  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => {
    console.log('\n\n已取消，没有改动任何文件。');
    process.exit(1);
  });

  try {
    await rl.question(dim('  准备好了就按回车开始（Ctrl+C 随时退出）... '));
  } catch (error) {
    console.log('\n已取消，没有改动任何文件。');
    process.exit(1);
  }

  // ========== 第 1 段：支付宝 ==========
  title('第 1 段 / 共 2 段：支付宝');

  out.alipay.appId = await askField({
    label: '① 支付宝 AppID',
    hint: '在哪里找：open.alipay.com 登录 → 控制台 → 我的应用（或「网页/移动应用」）→ 点开你的应用 → 应用详情页上方那串 16 位左右的数字（一般 2021 开头）。复制粘贴进来。',
    kind: 'text',
    existing: out.alipay.appId,
    display: (v) => mask(v, 4, 4),
    validate: validateAlipayAppId
  });

  out.alipay.privateKey = await askField({
    label: '② 应用私钥',
    hint: '在哪里找：用「支付宝开放平台密钥工具」生成的私钥（一大段字母数字，一般 MIIE 开头，没有头尾的 BEGIN/END 也可以）。\n    可以粘贴文字；也可以直接回车，在弹出的窗口里选择保存私钥的文件。\n    ' + yellow('不是「支付宝公钥」，也不是你的登录密码。'),
    kind: 'text',
    existing: out.alipay.privateKey,
    display: () => '已保存（格式正确的私钥）',
    validate: validatePrivateKeyInput,
    retryHint: '如果一直识别不出来，可以重新打开「支付宝开放平台密钥工具」生成一对新密钥，再上传新的应用公钥、重新获取支付宝公钥。'
  });

  out.alipay.publicKey = await askField({
    label: '③ 支付宝公钥',
    hint: '在哪里找：open.alipay.com → 你的应用 → 开发设置 → 接口加签方式 → 「查看」/「设置」→ 公钥模式下可以看到或下载「支付宝公钥」。\n    ' + yellow('注意：要的是「支付宝公钥」，不是你自己上传的「应用公钥」。'),
    kind: 'text',
    existing: out.alipay.publicKey,
    display: () => '已保存（格式正确的公钥）',
    validate: validatePublicKeyInput
  });

  out.alipay.product = await askField({
    label: '④ 支付宝用哪种支付（可跳过）',
    hint: '默认 auto：电脑访问自动用「电脑网站支付」，手机访问自动用「手机网站支付」。\n    如果你的应用只签约了其中一种，就填 page（只电脑）或 wap（只手机）；不确定就输入 s 跳过。',
    kind: 'text',
    existing: out.alipay.product === 'auto' ? '' : out.alipay.product,
    display: (v) => v,
    validate: validateAlipayProduct
  }) || 'auto';

  // ========== 第 2 段：微信支付 ==========
  title('第 2 段 / 共 2 段：微信支付（电脑扫码付款）');

  out.wechat.mchId = await askField({
    label: '⑤ 商户号',
    hint: '在哪里找：pay.weixin.qq.com 登录 → 账户中心 → 商户信息 → 「商户号」，一串 10 位左右的数字（一般 1 开头）。',
    kind: 'text',
    existing: out.wechat.mchId,
    display: (v) => mask(v, 3, 3),
    validate: validateWechatMchId
  });

  out.wechat.appId = await askField({
    label: '⑥ 商户号绑定的 AppID',
    hint: '在哪里找：pay.weixin.qq.com → 产品中心 → AppID账号管理 → 「我关联的 AppID」里 wx 开头的那串。\n    这里必须是已经和商户号「关联」的公众号 / 小程序 / 开放平台应用的 AppID；如果列表是空的，说明还没绑定，需要先绑定。',
    kind: 'text',
    existing: out.wechat.appId,
    display: (v) => mask(v, 4, 4),
    validate: validateWechatAppId
  });

  out.wechat.serialNo = await askField({
    label: '⑦ 商户 API 证书序列号',
    hint: '在哪里找：pay.weixin.qq.com → 账户中心 → API安全 → API证书「管理证书」页面里的「证书序列号」。\n    ' + dim('更省事：直接回车，在弹出的窗口里选 apiclient_cert.pem（证书文件），我来自动读出序列号。'),
    kind: 'text',
    existing: out.wechat.serialNo,
    display: (v) => mask(v, 4, 4),
    validate: validateSerial
  });

  out.wechat.privateKey = await askField({
    label: '⑧ 商户 API 私钥（apiclient_key.pem 文件）',
    hint: '在哪里找：申请 API 证书时下载的证书压缩包，解压后里面的 apiclient_key.pem。\n    ' + dim('直接按回车后，在窗口里选中它即可。'),
    kind: 'file',
    existing: out.wechat.privateKey,
    display: () => '已保存（格式正确的私钥）',
    validate: validatePrivateKeyInput,
    filePrompt: '请选择微信支付商户 API 私钥文件 apiclient_key.pem',
    retryHint: '如果找不到 apiclient_key.pem：到商户平台 → 账户中心 → API安全 → API证书 → 查看/申请，用「证书工具」重新申请，压缩包里就有它。'
  });

  out.wechat.apiV3Key = await askField({
    label: '⑨ APIv3 密钥（32 位密码）',
    hint: '在哪里找： pay.weixin.qq.com → 账户中心 → API安全 → 「APIv3密钥」→ 设置。\n    ' + yellow('如果以前设置过但忘记了：看不到，只能重新设置一个新的 32 位密码（数字+字母），设置完把新的填到这里。') + '\n    ' + dim('示例（不要照抄）：7kQ2mX9pL4vR8sT1wY3nB6cD0fG5hJ2a'),
    kind: 'text',
    existing: out.wechat.apiV3Key,
    display: (v) => `${v.length} 位已保存`,
    validate: validateApiV3Key
  });

  out.wechat.platformPublicKey = await askField({
    label: '⑩ 微信支付公钥（pub_key.pem 文件）',
    hint: '在哪里找：pay.weixin.qq.com → 账户中心 → API安全 → 「微信支付公钥」/「申请公钥」→ 下载，文件名是 pub_key.pem。\n    ' + dim('老商户如果这里看到的是「平台证书」，选 wechatpay_开头的那个 .pem 证书文件也可以。'),
    kind: 'file',
    existing: out.wechat.platformPublicKey,
    display: () => '已保存（格式正确的公钥）',
    validate: validatePublicKeyInput,
    filePrompt: '请选择微信支付公钥文件 pub_key.pem（或平台证书 wechatpay_*.pem）',
    retryHint: '如果后台只有「平台证书」没有「微信支付公钥」，可以点「申请公钥」下载 pub_key.pem，或者直接选平台证书 .pem 文件。'
  });

  // ========== 汇总确认 ==========
  title('请核对一下（按回车保存）');
  const row = (name, value) => console.log(`  ${name}${dim(value)}`);
  console.log(bold('  支付宝'));
  row('  AppID：', out.alipay.appId ? mask(out.alipay.appId, 4, 4) : '（未填，跳过）');
  row('  应用私钥：', out.alipay.privateKey ? '已填' : '（未填，跳过）');
  row('  支付宝公钥：', out.alipay.publicKey ? '已填' : '（未填，跳过）');
  row('  支付产品：', out.alipay.product || 'auto');
  console.log(bold('  微信支付'));
  row('  商户号：', out.wechat.mchId ? mask(out.wechat.mchId, 3, 3) : '（未填，跳过）');
  row('  AppID：', out.wechat.appId ? mask(out.wechat.appId, 4, 4) : '（未填，跳过）');
  row('  证书序列号：', out.wechat.serialNo ? mask(out.wechat.serialNo, 4, 4) : '（未填，跳过）');
  row('  API 私钥：', out.wechat.privateKey ? '已填' : '（未填，跳过）');
  row('  APIv3 密钥：', out.wechat.apiV3Key ? `${out.wechat.apiV3Key.length} 位已填` : '（未填，跳过）');
  row('  微信支付公钥：', out.wechat.platformPublicKey ? '已填' : '（未填，跳过）');
  console.log(dim(`  站点地址：${out.baseUrl}（sharecode=${out.shareCode}）`));
  console.log('');

  let confirm = 'y';
  try {
    confirm = (await rl.question('  保存到 server/payment-config.js 吗？直接回车 = 保存，输入 n = 不保存： ')).trim().toLowerCase();
  } catch (error) {
    confirm = 'n';
  }
  rl.close();
  if (confirm === 'n' || confirm === 'no') {
    console.log(yellow('\n  已取消，没有改动任何文件。'));
    return;
  }

  saveConfig(out);
  console.log(green(`\n  ✅ 已保存：${CONFIG_FILE}`));

  // 起一个干净的子进程做自检，避免当前进程缓存影响结果
  console.log('');
  const child = spawnSync(process.execPath, [__filename, '--check'], { stdio: 'inherit' });
  const allGood = child.status === 0;

  console.log('');
  if (allGood) {
    console.log(bold(green('  下一步：回到对话窗口，对助手说一声「支付配置填好了」。')));
    console.log('  助手会帮你重新部署上线，并真实下单验证支付宝和微信支付。');
  } else {
    console.log(bold(yellow('  配置已保存，但还有资料没填完。')));
    console.log('  重新运行本向导（双击「配置支付.command」）可以只补缺的部分，已填的内容直接回车保持不变。');
  }
  console.log('');
}

main().catch((error) => {
  console.error('\n向导出错：' + (error && error.stack ? error.stack : error));
  process.exit(1);
});
