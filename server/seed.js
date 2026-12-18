'use strict';

require('dotenv').config();

const { initDb, seed, dbPath } = require('./db');

(async () => {
  await initDb();
  seed();
  console.log(`初始化完成：${dbPath}`);
  process.exit(0);
})().catch((error) => {
  console.error('初始化失败:', error);
  process.exit(1);
});
