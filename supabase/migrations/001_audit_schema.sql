-- Supabase / PostgreSQL schema untuk audit-article_system
-- Jalankan di Supabase SQL Editor (atau otomatis lewat `node src/cli.js sync-db`).
-- Menyamakan seluruh 9 tabel SQLite lokal (data/audit.db).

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
  cost_usd DOUBLE PRECISION DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS audited_articles (
  id BIGSERIAL PRIMARY KEY,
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
  intent_confidence DOUBLE PRECISION,
  cluster_id TEXT,
  cluster_label TEXT,
  layer1_json TEXT,
  layer2_json TEXT,
  layer3_json TEXT,
  scores_json TEXT,
  total_score DOUBLE PRECISION,
  action_bucket TEXT,
  priority TEXT,
  effort TEXT,
  overlap_max DOUBLE PRECISION DEFAULT 0,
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
  id BIGSERIAL PRIMARY KEY,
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
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  wp_post_id_a INTEGER NOT NULL,
  wp_post_id_b INTEGER NOT NULL,
  title_sim DOUBLE PRECISION,
  keyword_sim DOUBLE PRECISION,
  slug_sim DOUBLE PRECISION,
  content_shingle_sim DOUBLE PRECISION,
  content_tfidf_sim DOUBLE PRECISION,
  overall DOUBLE PRECISION,
  kind TEXT,
  reason TEXT,
  details_json TEXT
);

CREATE TABLE IF NOT EXISTS audit_groups (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL,
  group_type TEXT NOT NULL,
  group_key TEXT NOT NULL,
  group_label TEXT,
  site_id TEXT,
  count INTEGER,
  avg_score DOUBLE PRECISION,
  meta_json TEXT
);

CREATE TABLE IF NOT EXISTS llm_usage (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT,
  site_id TEXT,
  wp_post_id INTEGER,
  model TEXT,
  prompt_version TEXT,
  prompt_tokens INTEGER,
  output_tokens INTEGER,
  estimated_cost_usd DOUBLE PRECISION,
  status TEXT,
  error TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS reconciliation_findings (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  wp_post_id INTEGER,
  generator_article_id INTEGER,
  kind TEXT NOT NULL,
  detail TEXT,
  url TEXT
);

CREATE TABLE IF NOT EXISTS audit_history (
  id BIGSERIAL PRIMARY KEY,
  site_id TEXT NOT NULL,
  wp_post_id INTEGER NOT NULL,
  batch_id TEXT NOT NULL,
  total_score DOUBLE PRECISION,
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
