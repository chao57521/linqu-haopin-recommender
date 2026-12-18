'use strict';

// 用 sql.js（纯 WASM）模拟 better-sqlite3 的 API，避免原生模块在跨平台环境无法编译/加载的问题。
// 业务代码只依赖：db.exec / db.pragma / db.prepare(sql).get|all|run / db.transaction(fn) /
// result.changes / result.lastInsertRowid，这里全部兼容。

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

function rowToObject(columns, values) {
  const row = {};
  for (let i = 0; i < columns.length; i += 1) row[columns[i]] = values[i];
  return row;
}

let saveTimer = null;

function createCompatDatabase(sqlDb, dbPath) {
  function persist() {
    if (!dbPath) return;
    try {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true });
      const data = Buffer.from(sqlDb.export());
      const tmp = `${dbPath}.tmp`;
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, dbPath);
    } catch (error) {
      console.error('[sqlite] 持久化失败:', error.message);
    }
  }

  function schedulePersist() {
    // 合并短时间内的多次写入，降低磁盘 IO；进程退出前强制落盘。
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persist();
    }, 50);
    if (saveTimer.unref) saveTimer.unref();
  }

  function queryAll(sql, params) {
    const stmt = sqlDb.prepare(sql);
    try {
      if (params !== undefined) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(rowToObject(stmt.getColumnNames(), stmt.get()));
      return rows;
    } finally {
      stmt.free();
    }
  }

  function run(sql, params) {
    sqlDb.run(sql, params === undefined ? [] : params);
    schedulePersist();
    return {
      changes: sqlDb.getRowsModified(),
      lastInsertRowid: queryAll('SELECT last_insert_rowid() AS id')[0].id
    };
  }

  function prepare(sql) {
    return {
      get(...args) {
        const params = normalizeParams(args);
        return queryAll(sql, params)[0] || undefined;
      },
      all(...args) {
        const params = normalizeParams(args);
        return queryAll(sql, params);
      },
      run(...args) {
        return run(sql, normalizeParams(args));
      }
    };
  }

  function normalizeParams(args) {
    if (args.length === 0) return [];
    if (args.length === 1 && typeof args[0] === 'object' && args[0] !== null && !Array.isArray(args[0])) {
      // 命名参数对象：sql.js 要求键名带 @ 前缀（与 SQL 中的 @name 对应）
      const obj = {};
      for (const [key, value] of Object.entries(args[0])) {
        obj[key.startsWith('@') ? key : `@${key}`] = value;
      }
      return obj;
    }
    return args;
  }

  function transaction(fn) {
    return (...args) => {
      sqlDb.run('SAVEPOINT wb_tx');
      try {
        const result = fn(...args);
        sqlDb.run('RELEASE SAVEPOINT wb_tx');
        schedulePersist();
        return result;
      } catch (error) {
        sqlDb.run('ROLLBACK TO SAVEPOINT wb_tx');
        sqlDb.run('RELEASE SAVEPOINT wb_tx');
        throw error;
      }
    };
  }

  const db = {
    prepare,
    run,
    transaction,
    exec(sql) {
      sqlDb.exec(sql);
      schedulePersist();
    },
    pragma(name) {
      // 这些 pragma 在 sql.js 里是默认行为或无需设置，安全忽略。
      void name;
      return undefined;
    },
    persist
  };

  return db;
}

async function openDatabase(dbPath) {
  const SQL = await initSqlJs();
  let sqlDb;
  if (dbPath && fs.existsSync(dbPath)) {
    const file = fs.readFileSync(dbPath);
    sqlDb = new SQL.Database(new Uint8Array(file));
  } else {
    sqlDb = new SQL.Database();
  }
  return createCompatDatabase(sqlDb, dbPath);
}

module.exports = { openDatabase };
