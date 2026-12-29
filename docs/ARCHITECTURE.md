# Architecture — `audit-article_system`

Sistem post-publish untuk mengambil, mengelompokkan, dan mengaudit artikel WordPress berumur sekitar 1 bulan (default 25–35 hari). Dirancang **read-only secara default** terhadap WordPress dan database generator di folder induk.

## 1. Gambaran Besar & Alur Pipeline

```mermaid
flowchart LR
  WP[WordPress REST API / Live HTML] --> ING[Ingestion Engine]
  GEN[Generator DB / JSON Export] --> REC[Reconciliation]
  FIX[Mock Fixtures] --> ING
  ING --> REC
  REC --> GRP[Multi-Axis Grouping & Overlap]
  GRP --> L1[Layer 1: 60 Deterministic Checks]
  L1 --> L2[Layer 2: Gemini LLM Review + Zod]
  L2 --> L3[Layer 3: GSC / GA4 Adapter]
  L3 --> SCR[Scoring & Action Buckets]
  SCR --> DB[(SQLite: data/audit.db)]
  DB --> RPT[Reports: MD / JSON / CSV]
  DB --> UI[Local Dashboard UI]
```

**Prinsip arsitektur:**
- **Selaras dengan ekosistem induk**: Node.js ≥ 22.13 (CommonJS), `node:sqlite`, Express 4, `pg`, `dotenv`, Gemini REST API, WordPress REST API (`wp/v2/posts`).
- **Strictly read-only**: Tidak pernah menulis ke WordPress maupun database generator. Tidak ada file di folder induk yang dimodifikasi.
- **Hybrid audit**: Layer 1 deterministik selalu dijalankan lebih dulu untuk hemat token dan mencegah halusinasi LLM; Layer 2 dan Layer 3 bersifat modular dan *graceful degradation*.
- **Idempotent per batch**: Riwayat dicatat per `(batch_id, site_id, wp_post_id)` sehingga batch yang sama aman dijalankan ulang tanpa audit ganda.

## 2. Struktur Modul

| Path | Tanggung Jawab |
| --- | --- |
| `src/cli.js` | Entry CLI: `audit`, `report`, `dashboard`, `sites` dengan validasi flag & `--dry-run`. |
| `src/index.js` | Export terprogram untuk integrasi eksternal. |
| `src/ingestion/` | `wordpressClient.js` (REST API + fallback `/?rest_route=`), `generatorDb.js` (Postgres read-only / JSON export), `fixtureSource.js` (mock situs), `reconcile.js` (`matched`, `orphan_in_wordpress`, `ghost_in_generator`, `mismatch`), `ingest.js` (orkestrasi window tanggal). |
| `src/grouping/` | `cohort.js` (minggu ISO & bulan UTC), `intent.js` (klasifikasi search intent), `cluster.js` (pengelompokan topik TF-IDF/similarity), `taxonomy.js` (audit kategori/tag & konsistensi klaster), `overlap.js` (deteksi duplikat & kanibalisasi), `grouping.js` (agregasi baris `audit_groups`). |
| `src/audit/` | `engine.js` (orkestrasi batch end-to-end), `layer1.js` (60 check deterministik), `patterns.js` (deteksi artefak AI, markdown mentah, placeholder, error PHP), `layer2.js` (runner prompt versioned + 1× repair), `geminiClient.js` (retry/backoff/estimate biaya), `schema.js` (validasi Zod), `scoring.js` (bobot area, action bucket, prioritas, effort, merge chain). |
| `src/performance/` | `googleAuth.js` (JWT RS256 service account), `googleSearchConsole.js` (Search Analytics 28 hari), `ga4.js` (GA4 Data API), `index.js` (adapter modular dengan status `not_connected`). |
| `src/reporting/report.js` | Generator 4 output batch: `AUDIT_SUMMARY.md`, `articles_audit.json`, `articles_audit.csv`, `GENERATOR_FEEDBACK.md`. |
| `src/dashboard/` | `server.js` (Express API read-only + SPA) dan `ui/` (vanilla HTML/CSS/JS dark mode). |
| `src/lib/` | Utilitas inti: `config.js`, `db.js`, `env.js`, `html.js`, `http.js`, `concurrency.js`, `logger.js` (secret masking), `text.js`, `util.js`, `validate.js`, `vault.js` (AES-256-GCM reserved). |
| `prompts/` | Template prompt (`layer2-review.md`) dan JSON Schema (`layer2-review.schema.json`) berversi. |
| `config/` | `audit.config.json` (bobot, threshold, definisi 60 check, limit LLM/HTTP) dan `sites.example.json` / `sites.json`. |

## 3. Skema Database (`data/audit.db` — SQLite)

Menggunakan `node:sqlite` bawaan Node.js 22.13+.

| Tabel | Kunci / Indeks Penting | Isi |
| --- | --- | --- |
| `sites` | `id` PK | Metadata situs dari config (`url`, `source_label`, `language`, `timezone`, status koneksi). |
| `audit_batches` | `batch_id` PK | Metadata eksekusi batch, window tanggal, daftar site, statistik agregat, estimasi biaya LLM. |
| `audited_articles` | `UNIQUE(batch_id, site_id, wp_post_id)` | Data artikel lengkap, kohort, intent, klaster, JSON hasil Layer 1–3, skor per area & total, bucket, prioritas, effort, overlap, rekomendasi. |
| `audit_findings` | `(batch_id, site_id, wp_post_id)` | Baris temuan per check (layer, check_id, area, severity, passed, evidence, recommendation). |
| `audit_overlap` | `(batch_id, site_id)` | Pasangan artikel dengan kemiripan di atas threshold (`title_sim`, `keyword_sim`, `slug_sim`, `content_shingle_sim`, `content_tfidf_sim`, `overall`, `kind`). |
| `audit_groups` | `(batch_id, group_type)` | Agregat multi-axis (bucket, priority, intent, cluster, cohort, kategori, tag, taxonomy flags). |
| `llm_usage` | `batch_id`, `site_id`, `wp_post_id` | Audit trail model, versi prompt, token in/out, estimasi biaya USD, status. |
| `reconciliation_findings` | `(batch_id, site_id)` | Anomali sinkronisasi WP ↔ generator (`orphan_in_wordpress`, `ghost_in_generator`, `mismatch`). |
| `audit_history` | `UNIQUE(batch_id, site_id, wp_post_id)` | Riwayat ringkas skor, bucket, dan `content_hash` untuk perbandingan `--re-audit`. |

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

### Layer 3 — Performance Adapter (Opsional)
- Mendukung **Google Search Console Search Analytics API** dan **GA4 Data API** (default 28 hari).
- Jika kredensial belum terisi, audit tetap berjalan penuh dengan `performance_status = "not_connected"`.

## 5. Endpoint Dashboard API (`src/dashboard/server.js`)

Seluruh endpoint bersifat read-only dan hanya mengambil data dari `data/audit.db`:
- `GET /api/health`
- `GET /api/sites`
- `GET /api/batches`
- `GET /api/batches/:id/summary`
- `GET /api/batches/:id/articles` (filter: `bucket`, `site`, `cluster`, `search`, `priority`, `llmStatus`, `sort`, `limit`, `offset`)
- `GET /api/batches/:id/articles/:siteId/:wpPostId`
- `GET /api/batches/:id/overlaps`
- `GET /api/batches/:id/reconciliation`

## 6. Model Keamanan & Kredensial
- Semua secret (Application Password, `GEMINI_API_KEY`, `GENERATOR_DATABASE_URL`, service account GSC/GA4) hanya dibaca dari environment / `.env`.
- `config/sites.json` hanya menyimpan **nama** environment variable (`usernameEnv`, `appPasswordEnv`), bukan nilainya.
- `src/lib/logger.js` melakukan masking otomatis untuk string/key sensitif di output terminal dan log.
- `src/lib/vault.js` menyediakan helper enkripsi AES-256-GCM (`CREDENTIALS_KEY`) sebagai modul cadangan jika ke depan kredensial perlu disimpan terenkripsi di database lokal; saat ini belum diaktifkan di alur env-only.
- File `.env`, `config/sites.json`, `data/`, dan `reports/` masuk `.gitignore`.
