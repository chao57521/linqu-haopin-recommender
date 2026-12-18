'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { seed } = require('./db');
const apiRoutes = require('./routes/api');
const { cancelExpiredOrders } = require('./orders');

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

app.use('/api', apiRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

app.get(['/admin', '/admin/*'], (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

app.use(express.static(publicDir, { index: 'index.html' }));

app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((error, req, res, next) => {
  console.error('[error]', error);
  const status = error.statusCode || 500;
  res.status(status).json({
    error: status === 500 ? '服务器内部错误' : error.message
  });
});

seed();

const cleanupTimer = setInterval(() => {
  try {
    const count = cancelExpiredOrders();
    if (count > 0) console.log(`[cleanup] 已取消 ${count} 笔超时未支付订单并归还库存`);
  } catch (error) {
    console.error('[cleanup]', error.message);
  }
}, 60 * 1000);
cleanupTimer.unref();

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`临朐好品推荐官已启动：http://localhost:${port}`);
  console.log(`后台管理：http://localhost:${port}/admin`);
});
