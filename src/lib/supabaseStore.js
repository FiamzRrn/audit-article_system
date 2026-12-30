'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { PROJECT_ROOT } = require('./env');
const { defaultLogger } = require('./logger');

const MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'supabase', 'migrations');

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function toPostgresSql(sql) {
  let pos = 0;
  return String(sql).replace(/\?/g, () => `$${++pos}`);
}

function getDatabaseUrl(explicitUrl) {
  return String(explicitUrl || process.env.DATABASE_URL || '').trim();
}

function openSupabaseDb(explicitUrl) {
  const connectionString = getDatabaseUrl(explicitUrl);
  if (!connectionString) {
    throw new Error('DATABASE_URL belum diset. Isi connection string Supabase Postgres di .env atau environment Vercel.');
  }
  const queryTimeoutMs = positiveInt(process.env.DATABASE_QUERY_TIMEOUT_MS, 15000);
  const pool = new Pool({
    connectionString,
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    max: Number(process.env.DATABASE_POOL_MAX || 5),
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 15000,
    query_timeout: queryTimeoutMs,
    statement_timeout: queryTimeoutMs,
  });
  // Cegah proses crash karena error koneksi idle (mis. pooler menutup koneksi saat serverless dibekukan).
  pool.on('error', (err) => {
    defaultLogger.warn('Koneksi idle Postgres bermasalah:', err?.message || err);
  });

  return {
    kind: 'postgres',
    path: 'supabase:postgres',
    pool,
    async get(sql, params = []) {
      const result = await pool.query(toPostgresSql(sql), params);
      return result.rows[0] || null;
    },
    async all(sql, params = []) {
      const result = await pool.query(toPostgresSql(sql), params);
      return result.rows;
    },
    async run(sql, params = []) {
      const result = await pool.query(toPostgresSql(sql), params);
      return { changes: Number(result.rowCount || 0), lastInsertRowid: result.rows[0]?.id ?? null };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

async function ensureSupabaseSchema(pgDb) {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await pgDb.exec(sql);
  }
}

async function insertBatchRows(client, table, columns, rows) {
  if (!rows.length) return 0;
  const chunkSize = 100;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const params = [];
    const tuples = chunk.map((row) => {
      const placeholders = columns.map((col) => {
        params.push(row[col] === undefined ? null : row[col]);
        return `$${params.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}`;
    await client.query(sql, params);
    inserted += chunk.length;
  }
  return inserted;
}

const SITE_COLS = [
  'id', 'name', 'url', 'username', 'app_password_enc', 'source_label',
  'language', 'timezone', 'gsc_site_url', 'ga4_property_id', 'enabled',
  'last_status', 'last_checked_at', 'created_at', 'updated_at',
];

const BATCH_COLS = [
  'batch_id', 'started_at', 'finished_at', 'status', 'options_json',
  'window_from', 'window_to', 'site_ids_json', 'stats_json', 'cost_usd', 'error',
];

const ARTICLE_COLS = [
  'batch_id', 'site_id', 'source_label', 'wp_post_id', 'url', 'slug', 'title',
  'published_at', 'modified_at', 'author', 'categories_json', 'tags_json',
  'keyword', 'meta_title', 'meta_description', 'content_html', 'content_text',
  'content_hash', 'word_count', 'cohort_week', 'cohort_month', 'intent',
  'intent_confidence', 'cluster_id', 'cluster_label', 'layer1_json',
  'layer2_json', 'layer3_json', 'scores_json', 'total_score', 'action_bucket',
  'priority', 'effort', 'overlap_max', 'overlap_kind', 'canonical_target',
  'top_issues_json', 'recommendations_json', 'llm_status', 'performance_status',
  'gsc_group', 'index_status', 'regenerate', 'created_at',
];

const FINDING_COLS = [
  'batch_id', 'site_id', 'wp_post_id', 'layer', 'check_id', 'area',
  'severity', 'passed', 'message', 'evidence', 'recommendation',
];

const OVERLAP_COLS = [
  'batch_id', 'site_id', 'wp_post_id_a', 'wp_post_id_b', 'title_sim',
  'keyword_sim', 'slug_sim', 'content_shingle_sim', 'content_tfidf_sim',
  'overall', 'kind', 'reason', 'details_json',
];

const GROUP_COLS = [
  'batch_id', 'group_type', 'group_key', 'group_label', 'site_id',
  'count', 'avg_score', 'meta_json',
];

const USAGE_COLS = [
  'batch_id', 'site_id', 'wp_post_id', 'model', 'prompt_version',
  'prompt_tokens', 'output_tokens', 'estimated_cost_usd', 'status', 'error', 'created_at',
];

const RECON_COLS = [
  'batch_id', 'site_id', 'wp_post_id', 'generator_article_id', 'kind', 'detail', 'url',
];

const HISTORY_COLS = [
  'site_id', 'wp_post_id', 'batch_id', 'total_score', 'action_bucket',
  'content_hash', 'audited_at',
];

async function syncSqliteToSupabase(sqliteDb, pgDb, { batchId = null, ensureSchema = true } = {}) {
  if (ensureSchema) {
    await ensureSupabaseSchema(pgDb);
  }

  const batches = batchId
    ? sqliteDb.all('SELECT * FROM audit_batches WHERE batch_id = ?', [batchId])
    : sqliteDb.all('SELECT * FROM audit_batches ORDER BY started_at ASC');

  if (batchId && !batches.length) {
    throw new Error(`Batch '${batchId}' tidak ditemukan di SQLite lokal`);
  }

  const sites = sqliteDb.all('SELECT * FROM sites ORDER BY id ASC');
  const client = await pgDb.pool.connect();
  const summary = { sites: 0, batches: 0, articles: 0, findings: 0, overlaps: 0, groups: 0, usage: 0, recon: 0, history: 0 };

  try {
    await client.query('BEGIN');

    for (const s of sites) {
      const vals = SITE_COLS.map((c) => (s[c] === undefined ? null : s[c]));
      const placeholders = SITE_COLS.map((_, i) => `$${i + 1}`).join(', ');
      const updates = SITE_COLS.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
      await client.query(
        `INSERT INTO sites (${SITE_COLS.join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updates}`,
        vals
      );
      summary.sites += 1;
    }

    for (const b of batches) {
      const bid = b.batch_id;
      const bVals = BATCH_COLS.map((c) => (b[c] === undefined ? null : b[c]));
      const bPlaceholders = BATCH_COLS.map((_, i) => `$${i + 1}`).join(', ');
      const bUpdates = BATCH_COLS.filter((c) => c !== 'batch_id').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
      await client.query(
        `INSERT INTO audit_batches (${BATCH_COLS.join(', ')}) VALUES (${bPlaceholders}) ON CONFLICT (batch_id) DO UPDATE SET ${bUpdates}`,
        bVals
      );
      summary.batches += 1;

      // Replace batch child rows idempotently.
      for (const table of ['audited_articles', 'audit_findings', 'audit_overlap', 'audit_groups', 'llm_usage', 'reconciliation_findings', 'audit_history']) {
        await client.query(`DELETE FROM ${table} WHERE batch_id = $1`, [bid]);
      }

      summary.articles += await insertBatchRows(client, 'audited_articles', ARTICLE_COLS, sqliteDb.all('SELECT * FROM audited_articles WHERE batch_id = ?', [bid]));
      summary.findings += await insertBatchRows(client, 'audit_findings', FINDING_COLS, sqliteDb.all('SELECT * FROM audit_findings WHERE batch_id = ?', [bid]));
      summary.overlaps += await insertBatchRows(client, 'audit_overlap', OVERLAP_COLS, sqliteDb.all('SELECT * FROM audit_overlap WHERE batch_id = ?', [bid]));
      summary.groups += await insertBatchRows(client, 'audit_groups', GROUP_COLS, sqliteDb.all('SELECT * FROM audit_groups WHERE batch_id = ?', [bid]));
      summary.usage += await insertBatchRows(client, 'llm_usage', USAGE_COLS, sqliteDb.all('SELECT * FROM llm_usage WHERE batch_id = ?', [bid]));
      summary.recon += await insertBatchRows(client, 'reconciliation_findings', RECON_COLS, sqliteDb.all('SELECT * FROM reconciliation_findings WHERE batch_id = ?', [bid]));
      summary.history += await insertBatchRows(client, 'audit_history', HISTORY_COLS, sqliteDb.all('SELECT * FROM audit_history WHERE batch_id = ?', [bid]));
    }

    await client.query('COMMIT');
    return summary;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  getDatabaseUrl,
  openSupabaseDb,
  ensureSupabaseSchema,
  syncSqliteToSupabase,
  toPostgresSql,
};
