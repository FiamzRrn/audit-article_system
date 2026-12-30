'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { PROJECT_ROOT } = require('./env');
const { toDbValue, nowIso } = require('./util');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  username TEXT,
  app_password_enc TEXT,
  source_label TEXT NOT NULL DEFAULT 'manual',
  language TEXT NOT NULL DEFAULT 'id',
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  gsc_site_url TEXT,
  ga4_property_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_status TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_batches (
  batch_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  options_json TEXT,
  window_from TEXT,
  window_to TEXT,
  site_ids_json TEXT,
  stats_json TEXT,
  cost_usd REAL DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS audited_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  source_label TEXT,
  wp_post_id INTEGER NOT NULL,
  url TEXT,
  slug TEXT,
  title TEXT,
  published_at TEXT,
  modified_at TEXT,
  author TEXT,
  categories_json TEXT,
  tags_json TEXT,
  keyword TEXT,
  meta_title TEXT,
  meta_description TEXT,
  content_html TEXT,
  content_text TEXT,
  content_hash TEXT,
  word_count INTEGER,
  cohort_week TEXT,
  cohort_month TEXT,
  intent TEXT,
  intent_confidence REAL,
  cluster_id TEXT,
  cluster_label TEXT,
  layer1_json TEXT,
  layer2_json TEXT,
  layer3_json TEXT,
  scores_json TEXT,
  total_score REAL,
  action_bucket TEXT,
  priority TEXT,
  effort TEXT,
  overlap_max REAL DEFAULT 0,
  overlap_kind TEXT,
  canonical_target INTEGER,
  top_issues_json TEXT,
  recommendations_json TEXT,
  llm_status TEXT,
  performance_status TEXT,
  gsc_group TEXT,
  index_status TEXT,
  regenerate INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(batch_id, site_id, wp_post_id)
);

CREATE TABLE IF NOT EXISTS audit_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  wp_post_id INTEGER NOT NULL,
  layer INTEGER NOT NULL,
  check_id TEXT NOT NULL,
  area TEXT,
  severity TEXT NOT NULL,
  passed INTEGER NOT NULL,
  message TEXT,
  evidence TEXT,
  recommendation TEXT
);

CREATE TABLE IF NOT EXISTS audit_overlap (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  wp_post_id_a INTEGER NOT NULL,
  wp_post_id_b INTEGER NOT NULL,
  title_sim REAL,
  keyword_sim REAL,
  slug_sim REAL,
  content_shingle_sim REAL,
  content_tfidf_sim REAL,
  overall REAL,
  kind TEXT,
  reason TEXT,
  details_json TEXT
);

CREATE TABLE IF NOT EXISTS audit_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  group_type TEXT NOT NULL,
  group_key TEXT NOT NULL,
  group_label TEXT,
  site_id TEXT,
  count INTEGER,
  avg_score REAL,
  meta_json TEXT
);

CREATE TABLE IF NOT EXISTS llm_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT,
  site_id TEXT,
  wp_post_id INTEGER,
  model TEXT,
  prompt_version TEXT,
  prompt_tokens INTEGER,
  output_tokens INTEGER,
  estimated_cost_usd REAL,
  status TEXT,
  error TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS reconciliation_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  wp_post_id INTEGER,
  generator_article_id INTEGER,
  kind TEXT NOT NULL,
  detail TEXT,
  url TEXT
);

CREATE TABLE IF NOT EXISTS audit_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id TEXT NOT NULL,
  wp_post_id INTEGER NOT NULL,
  batch_id TEXT NOT NULL,
  total_score REAL,
  action_bucket TEXT,
  content_hash TEXT,
  audited_at TEXT NOT NULL,
  UNIQUE(batch_id, site_id, wp_post_id)
);

CREATE INDEX IF NOT EXISTS idx_audited_batch ON audited_articles(batch_id, site_id);
CREATE INDEX IF NOT EXISTS idx_audited_article ON audited_articles(site_id, wp_post_id);
CREATE INDEX IF NOT EXISTS idx_findings_batch ON audit_findings(batch_id, site_id, wp_post_id);
CREATE INDEX IF NOT EXISTS idx_overlap_batch ON audit_overlap(batch_id, site_id);
CREATE INDEX IF NOT EXISTS idx_groups_batch ON audit_groups(batch_id, group_type);
CREATE INDEX IF NOT EXISTS idx_history_article ON audit_history(site_id, wp_post_id);
CREATE INDEX IF NOT EXISTS idx_recon_batch ON reconciliation_findings(batch_id, site_id);
CREATE INDEX IF NOT EXISTS idx_batches_started ON audit_batches(started_at DESC);
`;

// Migrasi ringan untuk database SQLite lama: tambahkan kolom GSC yang belum ada.
function migrateSchema(sqlite) {
  const existing = new Set(sqlite.prepare('PRAGMA table_info(audited_articles)').all().map((r) => r.name));
  const additions = [
    ['gsc_group', 'TEXT'],
    ['index_status', 'TEXT'],
    ['regenerate', 'INTEGER DEFAULT 0'],
  ];
  for (const [name, type] of additions) {
    if (!existing.has(name)) sqlite.exec(`ALTER TABLE audited_articles ADD COLUMN ${name} ${type};`);
  }
}

function resolveDbPath(dbPath) {
  const raw = dbPath || process.env.AUDIT_DB_PATH || path.join(PROJECT_ROOT, 'data', 'audit.db');
  if (raw === ':memory:') return ':memory:';
  return path.isAbsolute(raw) ? raw : path.join(PROJECT_ROOT, raw);
}

function openAuditDb(dbPath) {
  const resolved = resolveDbPath(dbPath);
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const sqlite = new DatabaseSync(resolved);
  if (resolved !== ':memory:') {
    sqlite.exec('PRAGMA journal_mode = WAL;');
  }
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec(SCHEMA_SQL);
  migrateSchema(sqlite);

  function params(list) {
    return (list || []).map((v) => toDbValue(v));
  }

  return {
    path: resolved,
    raw: sqlite,
    run(sql, list = []) {
      const result = sqlite.prepare(sql).run(...params(list));
      return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
    },
    get(sql, list = []) {
      return sqlite.prepare(sql).get(...params(list)) || null;
    },
    all(sql, list = []) {
      return sqlite.prepare(sql).all(...params(list));
    },
    exec(sql) {
      sqlite.exec(sql);
    },
    transaction(fn) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        try { sqlite.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
    },
    close() {
      try { sqlite.close(); } catch { /* ignore */ }
    },
  };
}

// ---------- Helper site ----------

function serializeSite(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    username: row.username || '',
    hasAppPassword: Boolean(row.app_password_enc),
    sourceLabel: row.source_label,
    language: row.language,
    timezone: row.timezone,
    gscSiteUrl: row.gsc_site_url || '',
    ga4PropertyId: row.ga4_property_id || '',
    enabled: Boolean(row.enabled),
    lastStatus: row.last_status || '',
    lastCheckedAt: row.last_checked_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listSites(db) {
  return db.all('SELECT * FROM sites ORDER BY created_at ASC, id ASC');
}

function getSiteRow(db, id) {
  return db.get('SELECT * FROM sites WHERE id = ?', [id]);
}

function upsertSite(db, input, { isUpdate = false } = {}) {
  const now = nowIso();
  if (isUpdate) {
    const existing = getSiteRow(db, input.id);
    if (!existing) return null;
    const next = {
      name: input.name ?? existing.name,
      url: input.url ?? existing.url,
      username: input.username !== undefined ? input.username : existing.username,
      app_password_enc: input.appPasswordEnc !== undefined ? input.appPasswordEnc : existing.app_password_enc,
      source_label: input.sourceLabel ?? existing.source_label,
      language: input.language ?? existing.language,
      timezone: input.timezone ?? existing.timezone,
      gsc_site_url: input.gscSiteUrl !== undefined ? input.gscSiteUrl : existing.gsc_site_url,
      ga4_property_id: input.ga4PropertyId !== undefined ? input.ga4PropertyId : existing.ga4_property_id,
      enabled: input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled,
      updated_at: now,
    };
    db.run(`UPDATE sites SET name=?, url=?, username=?, app_password_enc=?, source_label=?, language=?, timezone=?,
      gsc_site_url=?, ga4_property_id=?, enabled=?, updated_at=? WHERE id=?`,
      [next.name, next.url, next.username, next.app_password_enc, next.source_label, next.language, next.timezone,
        next.gsc_site_url, next.ga4_property_id, next.enabled, next.updated_at, input.id]);
    return getSiteRow(db, input.id);
  }
  db.run(`INSERT INTO sites (id, name, url, username, app_password_enc, source_label, language, timezone,
      gsc_site_url, ga4_property_id, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [
    input.id, input.name, input.url, input.username ?? null, input.appPasswordEnc ?? null,
    input.sourceLabel || 'manual', input.language || 'id', input.timezone || 'Asia/Jakarta',
    input.gscSiteUrl ?? null, input.ga4PropertyId ?? null, input.enabled === false ? 0 : 1, now, now,
  ]);
  return getSiteRow(db, input.id);
}

module.exports = {
  SCHEMA_SQL, resolveDbPath, openAuditDb,
  serializeSite, listSites, getSiteRow, upsertSite,
};
