'use strict';

require('dotenv').config();
require('./payment-env').applyLocalPaymentConfig();

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { initDb, seed } = require('./db');
const apiRoutes = require('./routes/api');
const { cancelExpiredOrders } = require('./orders');
const cloud = require('./cloud');
const { sanitizeSharecode, renderHtmlWithShare } = require('./sharecode-html');

const app = express();
const publicDir = path.join(__dirname, '..', 'public');

app.disable('x-powered-by');

app.use(express.json({
  limit: '1mb',
  verify: (req, res, buffer) => {
    req.rawBody = Buffer.from(buffer);
  }
}));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// 任何写操作成功后，防抖地把最新数据镜像到云数据库
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      if (res.statusCode < 400) cloud.scheduleSync();
    });
  }
  next();
});

app.use('/api', apiRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

// 后台上传的商品图片，明确声明静态目录（目录在 upload.js 加载时自动创建）
app.use('/uploads', express.static(path.join(publicDir, 'uploads'), {
  fallthrough: true,
  setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=86400')
}));

// 带 sharecode 访问页面时，把分享码注入页面内所有站内资源地址，
// 避免预览面板/新窗口等拿不到网关 cookie 的环境里 CSS、JS、接口全部 403。
const SHARE_PAGES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/product.html': 'product.html',
  '/checkout.html': 'checkout.html',
  '/order.html': 'order.html',
  '/admin': 'admin.html',
  '/admin.html': 'admin.html',
  '/demo-pay.html': 'demo-pay.html'
};

app.get(Object.keys(SHARE_PAGES), (req, res, next) => {
  const sharecode = sanitizeSharecode(String(req.query.sharecode || ''));
  if (!sharecode) return next();
  const file = SHARE_PAGES[req.path];
  try {
    const html = renderHtmlWithShare(path.join(publicDir, file), sharecode);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(html);
  } catch (error) {
    next(error);
  }
});

app.get(['/admin', '/admin/*'], (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

app.use(express.static(publicDir, { index: 'index.html' }));

app.get('*', (req, res) => {
  const sharecode = sanitizeSharecode(String(req.query.sharecode || ''));
  const file = path.join(publicDir, 'index.html');
  if (sharecode) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.type('html').send(renderHtmlWithShare(file, sharecode));
  }
  res.sendFile(file);
});

app.use((error, req, res, next) => {
  console.error('[error]', error);
  const status = error.statusCode || 500;
  res.status(status).json({
    error: status === 500 ? '服务器内部错误' : error.message
  });
});

async function start() {
  await initDb();

  // 本地库为空（例如重新部署 / 容器重建）时，先从云数据库恢复数据，再执行 seed
  try {
    const restored = await cloud.restoreIfEmpty();
    if (restored.restored) {
      console.log(`[cloud] 启动恢复完成：商品 ${restored.products}，订单 ${restored.orders}`);
    }
  } catch (error) {
    console.error('[cloud] 启动恢复异常：', error.message);
  }

  seed();

  // 启动时把本地最新状态同步到云端（幂等）
  await cloud.runSync('启动');

  const cleanupTimer = setInterval(() => {
    try {
      const count = cancelExpiredOrders();
      if (count > 0) {
        console.log(`[cleanup] 已取消 ${count} 笔超时未支付订单并归还库存`);
        cloud.scheduleSync();
      }
    } catch (error) {
      console.error('[cleanup]', error.message);
    }
  }, 60 * 1000);
  cleanupTimer.unref();

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`临朐好品推荐官已启动：http://localhost:${port}`);
    console.log(`后台管理：http://localhost:${port}/admin`);
  });
}

start().catch((error) => {
  console.error('[startup] 服务启动失败:', error);
  process.exit(1);
});
