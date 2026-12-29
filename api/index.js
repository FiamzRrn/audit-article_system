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

let cachedApp = null;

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

function getApp() {
  if (!cachedApp) {
    const config = loadConfig();
    const db = openServerlessDb();
    cachedApp = createDashboardApp({ db, config });
  }
  return cachedApp;
}

module.exports = (req, res) => getApp()(req, res);
