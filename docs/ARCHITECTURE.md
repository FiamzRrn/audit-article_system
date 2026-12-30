# Architecture — `audit-article_system`

Sistem post-publish untuk mengambil, mengelompokkan, dan mengaudit artikel WordPress berumur sekitar 1 bulan (default 25–35 hari). Fokus pengelompokan: **status index Google Search Console** — terindex atas, terindex bawah, tidak terindex, belum diketahui — beserta **antrean regenerasi + index ulang**. Dirancang **read-only secara default** terhadap WordPress dan database generator di folder induk.

## 1. Gambaran Besar & Alur Pipeline

```mermaid
flowchart LR
  WP[WordPress REST API / Live HTML] --> ING[Ingestion Engine]
  GEN[Generator DB / JSON Export] --> REC[Reconciliation]
  FIX[Mock Fixtures + performance.json] --> ING
  ING --> REC
  REC --> L1[Layer 1: 60 Deterministic Checks]
  L1 --> L2[Layer 2: Gemini LLM Review + Zod]
  GSC[GSC URL Inspection + Search Analytics] --> L3[Layer 3: Performance Adapter]
  GA4[GA4 Data API opsional] --> L3
  FIX -. data GSC palsu .-> L3
  L2 --> L3
  L3 --> CLS[Klasifikasi Index GSC + Antrean Regenerasi]
  CLS --> GRP[Multi-Axis Grouping & Overlap]
  GRP --> SCR[Scoring & Action Buckets]
  SCR --> DB[(SQLite: data/audit.db)]
  DB --> RPT[Reports: MD / JSON / CSV / Generator Feedback]
  DB --> UI[Local Dashboard UI]
  DB -->|sync-db| PG[(Supabase Postgres / Vercel)]
```

**Prinsip arsitektur:**
- **Selaras dengan ekosistem induk**: Node.js ≥ 22.13 (CommonJS), `node:sqlite`, Express 4, `pg`, `dotenv`, Gemini REST API, WordPress REST API (`wp/v2/posts`).
- **Strictly read-only**: Tidak pernah menulis ke WordPress maupun database generator. Tidak ada file di folder induk yang dimodifikasi.
- **Hybrid audit**: Layer 1 deterministik selalu dijalankan lebih dulu untuk hemat token dan mencegah halusinasi LLM; Layer 2 dan Layer 3 bersifat modular dan *graceful degradation*.
- **GSC sebagai inti pengelompokan**: hasil Layer 3 menentukan kelompok index dan antrean regenerasi, tetapi **tidak mengubah skor 0–100**.
- **Idempotent per batch**: Riwayat dicatat per `(batch_id, site_id, wp_post_id)` sehingga batch yang sama aman dijalankan ulang tanpa audit ganda.

## 2. Struktur Modul

| Path | Tanggung Jawab |
| --- | --- |
| `src/cli.js` | Entry CLI: `audit`, `report`, `dashboard`, `sites`, `sync-db` dengan validasi flag & `--dry-run`. |
| `src/index.js` | Export terprogram untuk integrasi eksternal. |
| `src/ingestion/` | `wordpressClient.js` (REST API + fallback `/?rest_route=`), `generatorDb.js` (Postgres read-only / JSON export), `fixtureSource.js` (mock situs + `performance.json`), `reconcile.js` (`matched`, `orphan_in_wordpress`, `ghost_in_generator`, `mismatch`), `ingest.js` (orkestrasi window tanggal). |
| `src/grouping/` | `cohort.js` (minggu ISO & bulan UTC), `intent.js` (klasifikasi search intent), `cluster.js` (pengelompokan topik TF-IDF/similarity), `taxonomy.js` (audit kategori/tag & konsistensi klaster), `overlap.js` (deteksi duplikat & kanibalisasi), `grouping.js` (agregasi baris `audit_groups`, termasuk `gsc_group`). |
| `src/audit/` | `engine.js` (orkestrasi batch end-to-end), `layer1.js` (60 check deterministik), `patterns.js` (deteksi artefak AI, markdown mentah, placeholder, error PHP), `layer2.js` (runner prompt versioned + 1× repair), `geminiClient.js` (retry/backoff/estimate biaya), `schema.js` (validasi Zod), `scoring.js` (bobot area, action bucket, prioritas, effort, merge chain). |
| `src/performance/` | `googleAuth.js` (JWT RS256 service account + cache token), `googleSearchConsole.js` (`GscAdapter`: URL Inspection `inspectUrl()` + Search Analytics `fetchForUrl()`), `ga4.js` (GA4 Data API), **`indexStatus.js`** (`classifyInspection`, `classifyPerformance`, `summarizeGscGroups`, `GSC_GROUPS`, label), `index.js` (`collectPerformance`, `combineGscStatus`, `articlePerformanceStatus`, `buildFixturePerformance`, status `not_connected`). |
| `src/reporting/report.js` | Generator 4 output batch: `AUDIT_SUMMARY.md` (§8 status index GSC + antrean regenerasi), `articles_audit.json`, `articles_audit.csv` (40 kolom), `GENERATOR_FEEDBACK.md` (termasuk antrean regenerasi per generator). |
| `src/dashboard/` | `server.js` (Express API read-only + SPA; Postgres/Supabase opsional) dan `ui/` (vanilla HTML/CSS/JS dark mode: KPI & distribusi GSC, filter GSC/regenerate, detail status index). |
| `src/lib/` | Utilitas inti: `config.js`, `db.js` (skema SQLite + migrasi kolom GSC), `supabaseStore.js` (sync ke Postgres), `env.js`, `html.js`, `http.js`, `concurrency.js`, `logger.js` (secret masking), `text.js`, `util.js`, `validate.js`, `vault.js` (AES-256-GCM reserved). |
| `prompts/` | Template prompt (`layer2-review.md`) dan JSON Schema (`layer2-review.schema.json`) berversi. |
| `config/` | `audit.config.json` (bobot, threshold, definisi 60 check, limit LLM/HTTP, blok `performance`) dan `sites.example.json` / `sites.json`. |
| `supabase/migrations/` | `001_audit_schema.sql` (skema awal + kolom GSC), `002_gsc_columns.sql` (ALTER idempoten untuk database yang sudah ada). |
| `test/fixtures/wp/` | Fixture deterministik per situs termasuk `performance.json` (data GSC palsu keyed per path URL). |

## 3. Skema Database (`data/audit.db` — SQLite)

Menggunakan `node:sqlite` bawaan Node.js 22.13+. `openAuditDb()` menjalankan migrasi ringan (`PRAGMA table_info` + `ALTER TABLE`) agar database lama otomatis mendapat kolom GSC.

| Tabel | Kunci / Indeks Penting | Isi |
| --- | --- | --- |
| `sites` | `id` PK | Metadata situs dari config (`url`, `source_label`, `language`, `timezone`, status koneksi). |
| `audit_batches` | `batch_id` PK | Metadata eksekusi batch, window tanggal, daftar site, statistik agregat (termasuk `gsc`), estimasi biaya LLM. |
| `audited_articles` | `UNIQUE(batch_id, site_id, wp_post_id)` | Data artikel lengkap, kohort, intent, klaster, JSON hasil Layer 1–3, skor per area & total, bucket, prioritas, effort, overlap, rekomendasi, **`gsc_group`, `index_status`, `regenerate`**. |
| `audit_findings` | `(batch_id, site_id, wp_post_id)` | Baris temuan per check (layer, check_id, area, severity, passed, evidence, recommendation). |
| `audit_overlap` | `(batch_id, site_id)` | Pasangan artikel dengan kemiripan di atas threshold (`title_sim`, `keyword_sim`, `slug_sim`, `content_shingle_sim`, `content_tfidf_sim`, `overall`, `kind`). |
| `audit_groups` | `(batch_id, group_type)` | Agregat multi-axis: `bucket`, `priority`, `intent`, `cluster`, `cohort_week`, `cohort_month`, `category`, `taxonomy_flag`, dan **`gsc_group`** (meta berisi `wpPostIds`, `regenerateCount`). |
| `llm_usage` | `batch_id`, `site_id`, `wp_post_id` | Audit trail model, versi prompt, token in/out, estimasi biaya USD, status. |
| `reconciliation_findings` | `(batch_id, site_id)` | Anomali sinkronisasi WP ↔ generator (`orphan_in_wordpress`, `ghost_in_generator`, `mismatch`). |
| `audit_history` | `UNIQUE(batch_id, site_id, wp_post_id)` | Riwayat ringkas skor, bucket, dan `content_hash` untuk perbandingan `--re-audit`. |

Kolom GSC di `audited_articles` (SQLite & Postgres):
- `gsc_group` — `indexed_top` | `indexed_bottom` | `not_indexed` | `unknown`
- `index_status` — `indexed` | `not_indexed` | `unknown`
- `regenerate` — `1`/`0`, artikel masuk antrean regenerasi + index ulang

Detail lengkap klasifikasi (posisi, klik, impresi, CTR, verdict, coverageState, lastCrawlTime, alasan) disimpan di `layer3_json.gsc` dan `layer3_json.performance.index`.

## 4. Model Audit, Bobot Scoring & Action Bucket

### Bobot Area (configurable di `config/audit.config.json`)
| Area | Bobot | Blend Layer 1 / Layer 2 | Check Layer 1 |
| --- | --- | --- | --- |
| Technical & HTML Health | 25% | 100% / 0% | 21 check |
| On-Page SEO & Internal Linking | 25% | 80% / 20% | 21 check |
| Content Quality & Artifact Cleanliness | 25% | 40% / 60% | 6 check |
| GEO Readiness | 15% | 40% / 60% | 6 check |
| Cluster / Taxonomy Fit | 10% | 100% / 0% | 6 check |
| **Total** | **100%** | — | **60 check** |

Jika Layer 2 dimatikan (`--no-llm`) atau gagal untuk suatu artikel, sistem otomatis memakai skor Layer 1 sebagai dasar agar seluruh pipeline tetap selesai.

### Aturan Action Bucket & Prioritas
- `CRITICAL FIX` (`P0`, effort `medium` untuk 1 isu kritis, `high` untuk ≥ 2) — kegagalan fatal (HTTP bukan 200, `noindex`, tidak ada/ganda `H1`, artefak AI bocor, markdown mentah, placeholder, error rendering, link internal rusak).
- `MERGE / CONSOLIDATE` (`P1`, effort `medium`) — overlap ≥ `mergeThreshold` (`0.62`) atau duplikat tinggi; sisi lebih kuat menjadi canonical target (`OPTIMIZE / UPDATE`).
- `PRUNE / NOINDEX / REDIRECT` (`P1`, effort `low`) — *thin content* (< 600 kata bila `thinContentPrune: true`) atau skor total < `pruneBelowScore` (`45`).
- `OPTIMIZE / UPDATE` (`P1–P3`) — skor `55–84` dengan temuan atau isu high/medium dari Layer 2.
- `HEALTHY / KEEP` (`P3`/`-`) — skor ≥ `healthyMinScore` (`85`) tanpa temuan kritis/overlap merge.

### Layer 3 — GSC Index Grouping & Antrean Regenerasi

Sumber data per artikel:
1. **URL Inspection API** — `POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect` body `{ inspectionUrl, siteUrl, languageCode: 'id' }`; dibaca `inspectionResult.indexStatusResult` (`verdict`, `coverageState`, `indexingState`, `lastCrawlTime`, `googleCanonical`, `userCanonical`, `pageFetchState`, `robotsTxtState`). Hasil di-cache per URL dalam satu run.
2. **Search Analytics API** — `POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query`, filter `page = url`, default 28 hari (`endDate = hari ini UTC - 2`), menghasilkan `clicks`, `impressions`, `ctr`, `position`.
3. **GA4 Data API** *(opsional)* — tidak memengaruhi klasifikasi GSC.

Status gabungan GSC per artikel (`combineGscStatus`): `ok` (inspeksi + search sukses), `partial` (salah satu sukses), `error` (keduanya gagal), `not_connected` (kredensial/property belum diatur).

Klasifikasi (`src/performance/indexStatus.js`):

| Kondisi | `index_status` | `gsc_group` | `regenerate` |
| --- | --- | --- | --- |
| `verdict` PASS/PARTIAL (fallback `coverageState` positif) + posisi ≤ `topPositionMax` + impresi ≥ `minImpressions` | `indexed` | `indexed_top` | `false` |
| Terindex, tetapi posisi > ambang / impresi < minimum / belum ada impresi / hanya hasil inspeksi tanpa data peringkat | `indexed` | `indexed_bottom` | `true` (prioritas 2) — kecuali Search Analytics tidak tersedia |
| `verdict` FAIL/NEUTRAL (atau `coverageState` negatif) | `not_indexed` | `not_indexed` | `true` (prioritas 1) |
| Inspeksi gagal/absen dan tidak ada impresi; atau belum tersambung | `unknown` | `unknown` | `false` |

- Jika inspeksi gagal/absen tetapi Search Analytics menunjukkan `impressions > 0`, artikel disimpulkan terindex (`indexStatusInferred = true`).
- Ambang di `config/audit.config.json`: `performance.windowDays` (28), `performance.inspectIndexStatus` (true), `performance.topPositionMax` (10), `performance.minImpressions` (1), `performance.regenerate.notIndexed` (true), `performance.regenerate.bottom` (true).
- Tanpa `GSC_SITE_URL` atau kredensial service account, `GscAdapter` berstatus `not_connected` tanpa request jaringan; semua artikel `unknown`; skor audit tidak terpengaruh.
- Mode fixture dengan `performance.json` memakai `buildFixturePerformance()` (data GSC palsu per path, tanpa jaringan) sehingga demo/test tetap bisa mengelompokkan artikel dan menguji antrean regenerasi.
- Kegagalan satu artikel tidak menggagalkan batch (status `partial`/`error` dicatat di ringkasan).
- Kuota Google: URL Inspection API ±2.000 query/hari per property dan 600/menit; Search Analytics API kuota terpisah.

**Antrean regenerasi**: artikel dengan `regenerate=true` diurutkan `regenerateRank` (1 = tidak terindex, 2 = terindex bawah), lalu posisi, skor, dan ID. Muncul di `AUDIT_SUMMARY.md` §8.3, `GENERATOR_FEEDBACK.md`, JSON/CSV, dashboard (KPI, filter, detail), dan ringkasan CLI. Skor/bucket tetap dihitung oleh Layer 1/2 seperti biasa; regenerasi adalah lapisan keputusan konten berikutnya.

## 5. Endpoint Dashboard API (`src/dashboard/server.js`)

Seluruh endpoint bersifat read-only dan mengambil data dari SQLite lokal atau Postgres (`DATABASE_URL`):
- `GET /api/health`
- `GET /api/sites`
- `GET /api/batches`
- `GET /api/batches/:id/summary` — termasuk `totals.gsc` (`groups`, `regenerate`, `status`) dan `groups.gscGroup` (urut `indexed_top` → `indexed_bottom` → `not_indexed` → `unknown`, dengan `label`, `count`, `avgScore`, `regenerateCount`).
- `GET /api/batches/:id/articles` — filter: `bucket`, `site`, `gscGroup`, `indexStatus`, `regenerate` (`1`/`0`), `cluster`, `search`, `priority`, `llmStatus`, `sort`, `limit`, `offset`; item berisi `gscGroup`, `gscGroupLabel`, `indexStatus`, `gscPosition`, `gscClicks`, `gscImpressions`, `gscCtr`, `regenerate`, `regenerateRank`, `regenerateReason`, `coverageState`, `verdict`.
- `GET /api/batches/:id/articles/:siteId/:wpPostId` — termasuk objek `gsc` (klasifikasi lengkap) dan `performance.index`.
- `GET /api/batches/:id/overlaps`
- `GET /api/batches/:id/reconciliation`

## 6. Model Keamanan & Kredensial

- Semua secret (Application Password, `GEMINI_API_KEY`, `GSC_SERVICE_ACCOUNT_JSON` / `GSC_SERVICE_ACCOUNT_EMAIL` + `GSC_PRIVATE_KEY`, `DATABASE_URL`, `GENERATOR_DATABASE_URL`, service account GA4) hanya dibaca dari environment / `.env`.
- `.env.example` sengaja ringkas dan fokus pada kredensial: aplikasi (`PORT`), WordPress, GSC, LLM, Supabase, dan DB generator. Variabel override lanjutan (`AUDIT_*`, `DASHBOARD_PORT`, `HOST`, `GEMINI_PRICE_*`, `GEMINI_API_BASE_URL`, `GA4_*`, `CREDENTIALS_KEY`) tetap didukung kode tetapi tidak dicantumkan di contoh.
- **`DATABASE_URL` vs `GENERATOR_DATABASE_URL`**: `DATABASE_URL` hanya untuk Supabase dashboard/`sync-db`; database generator di-resolve dari `def.generatorDbEnv || 'GENERATOR_DATABASE_URL'` dan tidak pernah jatuh ke `DATABASE_URL`.
- `config/sites.json` hanya menyimpan **nama** environment variable (`usernameEnv`, `appPasswordEnv`, `gscSiteUrlEnv`, `generatorDbEnv`), bukan nilainya.
- Service account GSC: aktifkan Search Console API, lalu tambahkan email service account sebagai user di property Search Console yang sesuai dengan `GSC_SITE_URL`.
- `src/lib/logger.js` melakukan masking otomatis untuk string/key sensitif di output terminal dan log.
- `src/lib/vault.js` menyediakan helper enkripsi AES-256-GCM (`CREDENTIALS_KEY`) sebagai modul cadangan; saat ini alur utama env-only.
- File `.env`, `config/sites.json`, `data/`, `reports/`, `logs/` masuk `.gitignore`.
