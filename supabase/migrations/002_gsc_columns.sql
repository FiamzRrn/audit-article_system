-- Migrasi untuk database Supabase yang sudah dibuat dengan 001 sebelum kolom GSC ditambahkan.
-- Aman dijalankan berulang (IF NOT EXISTS).

ALTER TABLE audited_articles ADD COLUMN IF NOT EXISTS gsc_group TEXT;
ALTER TABLE audited_articles ADD COLUMN IF NOT EXISTS index_status TEXT;
ALTER TABLE audited_articles ADD COLUMN IF NOT EXISTS regenerate INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_audited_gsc_group ON audited_articles(batch_id, gsc_group);
CREATE INDEX IF NOT EXISTS idx_audited_regenerate ON audited_articles(batch_id, regenerate);
