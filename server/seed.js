'use strict';

require('dotenv').config();

const { seed, dbPath } = require('./db');

seed();
console.log(`初始化完成：${dbPath}`);
process.exit(0);
