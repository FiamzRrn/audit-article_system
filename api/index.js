'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadEnv } = require('../src/lib/env');
const { loadConfig } = require('../src/lib/config');
const { openAuditDb, resolveDbPath } = require('../src/lib/db');
const { getDatabaseUrl, openSupabaseDb } = require('../src/lib/supabaseStore');
const { createDashboardApp } = require('../src/dashboard/server');

loadEnv();

function openServerlessDb() {
  // 1. Utamakan Supabase Postgres bila DATABASE_URL diset (mode produksi Vercel).
  if (getDatabaseUrl()) {
    return openSupabaseDb();
  }

  // 2. Fallback: bila file SQLite disertakan saat deploy, buka (salin ke /tmp bila read-only).
  const configuredPath = resolveDbPath();
  if (fs.existsSync(configuredPath)) {
    try {
      return openAuditDb(configuredPath);
    } catch {
      const tmpPath = path.join(os.tmpdir(), 'audit.db');
      fs.copyFileSync(configuredPath, tmpPath);
      return openAuditDb(tmpPath);
    }
  }

  // 3. Fallback kosong agar dashboard tidak crash EROFS.
  return openAuditDb(':memory:');
}

function sendJson(res, status, payload) {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

async function closeDbQuietly(db) {
  if (!db || typeof db.close !== 'function') return;
  try { await db.close(); } catch { /* abaikan error saat menutup pool */ }
}

function createServerlessHandler({ openDb = openServerlessDb, createApp = null } = {}) {
  return async function handler(req, res) {
    let db = null;
    try {
      db = openDb();
      const app = createApp ? createApp(db) : createDashboardApp({ db, config: loadConfig() });

      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        res.once('finish', finish);
        res.once('close', finish);
        try {
          app(req, res);
        } catch (err) {
          if (settled) return;
          settled = true;
          reject(err);
        }
      });
    } catch (err) {
      sendJson(res, 500, { error: err?.message || 'Kesalahan server' });
    } finally {
      await closeDbQuietly(db);
    }
  };
}

const handler = createServerlessHandler();

module.exports = handler;
module.exports.createServerlessHandler = createServerlessHandler;
