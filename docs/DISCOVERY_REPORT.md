# DISCOVERY REPORT — Fase 0 (Read-Only)

**Project:** `audit-article_system`
**Lokasi induk yang diinspeksi:** `D:\VSCode\SEO and GEO system`
**Tanggal discovery:** 2026-12-29
**Sifat inspeksi:** READ-ONLY. Tidak ada file di folder induk yang diubah. Tidak ada nilai secret/API key/password yang dibaca ke laporan ini; `.env` hanya diperiksa nama variabel dan status terisi/kosong.

---

## 1. Ringkasan Eksekutif

Folder induk berisi **tiga aplikasi generator artikel** (satu prototipe lama, satu single-tenant, satu multi-user produksi), **satu workflow n8n eksperimental**, **satu file referensi dashboard UI**, dan **kumpulan skill penulisan**:

| Folder | Peran | Status |
| --- | --- | --- |
| `generate-article-application_general-usage/` | **Generator utama (produksi, multi-user)** — "Artikelin" dengan Supabase Auth, kuota, auto-indexing | Aktif, commit terakhir 2026-12-29 (`6f1dfe0`) |
| `generate-article-application/` | Versi single-tenant / fork lama (login admin, cookie sesi), fitur hampir sama | Masih dikembangkan, commit terakhir 2026-12-29 (`a9c3c5c`) |
| `studio/` | Prototipe awal paling sederhana (SQLite saja, draft-only) | Legacy / tidak aktif dikembangkan |
| `generate-article-application/SEO and GEO system/n8n/` | Workflow n8n MVP (OpenAI → draft WP) | Eksperimental, manual trigger, non-aktif |
| `skills/` | Referensi gaya penulisan (humanizer, stop-slop, dll.) | Referensi, bukan runtime |
| `stitch-dashboard-export/` | Referensi desain dashboard "Slate Cobalt" (Tailwind) | Referensi UI |
| `PROJECT-UIUX-PROMPT.md` | Spesifikasi UI/UX aplikasi Studio | Referensi |

**Kesimpulan utama:**

1. Semua generator memakai pola yang sama: **Node.js 22.13+ (CommonJS) + Express + Gemini REST API + WordPress REST API (`wp/v2/posts`) dengan Application Password**, database **SQLite lokal (`node:sqlite`) / PostgreSQL (Supabase via `pg`)**.
2. **Semua artikel yang sudah publish tersimpan di database generator** (`articles.wp_post_id`, `wp_link`, `slug`, `keyword`, `title`, `meta_title`, `meta_description`, `content_html`, `seo_score`, `geo_score`, `seo_report`, `status`, `created_at`, `updated_at`) dan di WordPress. Ini cukup untuk rekonsiliasi awal, **tetapi ada gap metadata penting** (lihat Bagian 5).
3. **Tidak ada mekanisme publish yang menyentuh taksonomi WordPress** (category/tag), featured image, schema JSON-LD, atau pencatatan `published_at` di tabel `articles`. Audit sistem baru justru harus mengisi gap ini.
4. Satu-satunya domain WordPress yang disebut di dokumen laporan adalah `randyrahmanhussen.biz.id` (dari `laporan/2026-12-29.md`, konteks uji IndexNow). **Daftar site final perlu konfirmasi Anda.**
5. Ada masalah terbuka yang berdampak langsung ke audit: uji koneksi WordPress pernah mengembalikan **401** (`rest_not_logged_in`) dan kredensial GSC/IndexNow belum lengkap. Auditor harus siap dengan mode degradasi dan diagnostik koneksi.

---

## 2. Peta Folder Induk

```text
D:\VSCode\SEO and GEO system\
├── PROJECT-UIUX-PROMPT.md                  # Spesifikasi UI/UX SEO & GEO Automation Studio
├── audit-article_system\                   # PROJECT KITA (masih kosong sebelum Fase 0)
├── generate-article-application\           # Generator single-tenant (fork vistartexe/generate-article-application)
│   ├── .github\workflows\process-scheduled-articles.yml   # cron tiap 5 menit → /api/cron/process-scheduled
│   ├── api\index.js                        # entry Vercel serverless
│   ├── backend\                            # server.js, db.js, routes\api.js, services\*
│   ├── data\studio.db                      # SQLite lokal (0 baris; kosong)
│   ├── frontend\                           # vanilla HTML/CSS/JS
│   ├── supabase\migrations\                # migrasi SQL
│   └── SEO and GEO system\                 # dokumen rencana + workflow n8n
├── generate-article-application_general-usage\   # Generator produksi multi-user (FiamzRrn/general-ArtikelIn)
│   ├── .github\workflows\process-scheduled-articles.yml
│   ├── api\index.js
│   ├── backend\ (routes, services, middleware, db.js, credentials.js, quota.js)
│   ├── data\studio.db                      # SQLite lokal (artikel uji saja; websites kosong)
│   ├── frontend\                           # vanilla HTML/CSS/JS (light/dark)
│   ├── laporan\                            # arsip laporan kerja harian
│   ├── supabase\migrations\                # 7 migrasi (sumber kebenaran skema produksi)
│   ├── plan.md, README.md
├── skills\                                 # humanizer.skill (zip), stop-slop, taste-skill, marketing skills, dll.
├── stitch-dashboard-export\DashboardSlateCobalt.html   # referensi desain dashboard
└── studio\                                 # prototipe v0 (SQLite, draft-only)
```

Catatan git:
- `generate-article-application` → branch `main`, remote `vistartexe/generate-article-application`.
- `generate-article-application_general-usage` → branch `main`, remote `FiamzRrn/general-ArtikelIn` (upstream ke repo di atas).
- `studio` → bukan repo git.

---

## 3. Profil Tiap Generator

### 3.1 `generate-article-application_general-usage` — Generator Produksi (Multi-User)

**Stack:** Node.js ≥ 22.13 (CommonJS), Express 4, `pg`, `dotenv`, `@supabase/supabase-js` (frontend), Google Gemini REST, WordPress REST API, Vercel serverless + Supabase Postgres/Auth.

**Struktur backend:**
- `backend/server.js` — Express, security headers (CSP, X-Frame-Options, dll.), `/api/health`, validasi env.
- `backend/db.js` — adapter ganda: `pg` Pool bila `DATABASE_URL` ada, `node:sqlite` di `data/studio.db` bila kosong. SQL ditulis dengan placeholder `?` lalu dikonversi ke `$n`.
- `backend/routes/api.js` — semua endpoint `/api/*`, scheduler, publish, quota/rate limit.
- `backend/services/`:
  - `geminiService.js` — generate artikel (prompt hardcoded di fungsi), `verifyKey()`.
  - `seoGeoEngine.js` — 18-check heuristik SEO/GEO saat generate.
  - `wordpressService.js` — `testConnection`, `createDraft(site, article, status)`, `getPost`, `syncYoast`, `isMissingPost`.
  - `similarityService.js` — shingle 5 kata + hash FNV-1a + Jaccard; `content_fp` disimpan di `articles`.
  - `googleSearchConsole.js`, `indexNowService.js`, `indexMonitorService.js` — auto-indexing.
  - `settingsStore.js`, `cryptoVault.js` — kredensial per `owner_id` terenkripsi AES-256-GCM dengan `CREDENTIALS_KEY`.
- `backend/credentials.js` — dekripsi `app_password` WordPress saat dipakai.
- `backend/middleware/auth.js` — verifikasi JWT Supabase (Bearer token).
- `backend/quota.js` — kuota harian + rate limit in-memory.

**Skema database (Postgres/Supabase — sumber kebenaran `supabase/migrations/`):**

| Tabel | Kolom penting | Keterangan |
| --- | --- | --- |
| `websites` | `id`, `owner_id`, `name`, `url`, `username`, `app_password` (terenkripsi), `last_status`, `indexnow_key`, `gsc_site_url`, `gsc_sitemap_url`, `created_at` | Unik `(owner_id, url)` |
| `articles` | `id`, `owner_id`, `website_id`, `keyword`, `title`, `meta_title`, `meta_description`, `slug`, `content_html`, `seo_score`, `geo_score`, `seo_report`, `status`, `wp_post_id`, `wp_link`, `error`, `content_fp`, `needs_refresh`, `created_at`, `updated_at` | Status: `generated`, `draft_wp`, `published`, `failed` |
| `article_jobs` | `id`, `owner_id`, `website_id`, `keyword`, `audience`, `location`, `scheduled_at`, `status`, `generated_article_id`, `published_article_id`, `published_at`, `error` | Status: `queued`, `processing`, `published`, `failed` |
| `user_settings` | `owner_id`, `audience`, `location`, `timezone` (default `Asia/Jakarta`), `posts_per_day`, `daily_generate_limit`, `contact_name`, `contact_phone` | |
| `usage_events` | `owner_id`, `kind`, `article_id`, `tokens_in`, `tokens_out`, `created_at` | Kuota |
| `settings` | `(owner_id, key)` PK, `value` | Kredensial GSC/Gemini terenkripsi |
| `index_submissions` | `owner_id`, `url`, `article_id`, `website_id`, `status` (`pending/submitted/indexed/not_indexed/unavailable`), `submit_state`, `attempts`, `next_check_at`, `last_checked_at`, `coverage_state`, `message` | Antrean pemantauan index |

RLS aktif di semua tabel; `owner_id = auth.uid()`.

**Alur publish (dua jalur):**
1. **Manual/UI:** `POST /api/articles/:id/draft` dengan body `{ website_id, publish: true }` → cek duplikat (`similarityService.findDuplicate`, tolak 409 bila ≥ `SIMILARITY_THRESHOLD`) → `createDraft(site, article, 'publish')` → `articles.status='published'`, `wp_post_id`, `wp_link` → `indexMonitor.afterPublish(...)`. Bila `publish` tidak true → status `draft_wp` (`draft`).
2. **Terjadwal (cron):** `POST /api/cron/process-scheduled` (Bearer `CRON_SECRET` atau user login) → ambil `article_jobs` `queued` yang jatuh tempo → klaim atomik `UPDATE ... status='processing'` → bila belum ada artikel, generate → `createDraft(site, article, 'publish')` → update `articles` (`published`, `wp_post_id`, `wp_link`) dan `article_jobs` (`published`, `published_article_id`, `published_at`) → `indexMonitor.afterPublish(...)`.
- Cron dipanggil GitHub Actions tiap 5 menit ke `/api/cron/process-scheduled`.
- Sinkronisasi balik: `syncMissingWordPressArticles` menghapus baris `articles` + `article_jobs` terkait bila post di WordPress sudah `trash` atau 404 (`rest_post_invalid_id`). **Ini relevan untuk deteksi "Ghost in Generator": data bisa hilang otomatis dari DB generator.**

**Cara menulis ke WordPress (`wordpressService.createDraft`):**
- `POST {base}/wp-json/wp/v2/posts` (fallback `/?rest_route=/wp/v2/posts`) dengan Basic Auth Application Password.
- Body: `title`, `content` (HTML), `slug`, `status`, `excerpt` (= `meta_description`), plus `meta` Yoast: `_yoast_wpseo_focuskw`, `_yoast_wpseo_metadesc`, `_yoast_wpseo_title`. Bila balasan 400, diulang tanpa `meta`.
- Setelah dibuat, `POST wp/v2/posts/{id}` untuk menulis `meta` Yoast (diabaikan bila gagal).
- **Tidak mengirim** `categories`, `tags`, `featured_media`, `author`, maupun schema JSON-LD.
- `User-Agent: SEO-GEO-Studio/1.0`. Semua request dari backend; tidak ada webhook.

**Auto-indexing yang sudah ada (bisa jadi bahan Layer 3):**
- `googleSearchConsole.js` — service account JWT RS256, scope `webmasters`, endpoint **URL Inspection API** (`urlInspection/index:inspect`) dan **Sitemaps** (`webmasters/v3/sites/{site}/sitemaps/{sitemap}`). **Belum ada Search Analytics API** (`searchanalytics.query`) → belum ada impressions/clicks/CTR/position.
- `indexNowService.js` — push URL ke IndexNow (Bing/Yandex/Seznam), butuh file `{key}.txt` di root domain.
- `indexMonitorService.js` — antrean `index_submissions`: `pending → submitted → indexed / not_indexed / unavailable`; coverage `Crawled - currently not indexed` setelah 2 percobaan → `articles.needs_refresh = 1`.
- Kredensial GSC tersimpan per `owner_id` di `settings` (terenkripsi, key internal lihat `settingsStore.js`), fallback env.

**Temuan operasional dari `laporan/2026-12-29.md`:**
- Uji koneksi WordPress mengembalikan **401 `rest_not_logged_in`** (kemungkinan header `Authorization` dibuang hosting / Application Password nonaktif / situs non-HTTPS). Status: dalam penelusuran.
- Berkas verifikasi IndexNow belum diunggah → uji IndexNow 404.
- Service account GSC belum diisi; provider Google OAuth Supabase belum diaktifkan; migrasi `20261229000000_index_channels.sql` dan `20261229000100_index_settings_and_submissions.sql` belum dijalankan di lingkungan publik saat laporan ditulis.
- `.env` lokal: `PORT`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CRON_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DATABASE_SSL`, `HOST`, `CREDENTIALS_KEY` **semua terisi** (nilai tidak dibaca).
- SQLite lokal `data/studio.db`: 2 artikel berstatus `generated` (uji), 0 website, 0 job. **Data produksi ada di Supabase (Postgres) via `DATABASE_URL`.**

---

### 3.2 `generate-article-application` — Generator Single-Tenant

**Stack:** sama (Node 22.13+, Express 4, `bcryptjs`, `pg`, `dotenv`, Gemini REST, WP REST, Supabase/Postgres atau SQLite).

**Perbedaan utama vs general-usage:**
- Auth: `users` table + admin seeding + **cookie sesi HMAC-SHA256** (`backend/authCookie.js`, `SESSION_SECRET`), bukan Supabase Auth. `.env` lokal berisi `PORT`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CRON_SECRET`, `DATABASE_URL` (semua terisi).
- Tanpa `owner_id`; `.env.example`: `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CRON_SECRET`, `INDEXNOW_KEY`, `GSC_SERVICE_ACCOUNT_JSON`, `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY`, `GSC_SITEMAP_URL`, `SIMILARITY_THRESHOLD`.
- `articles` + `article_jobs` + `websites` + `index_submissions` + `settings` (global) + `users`. `index_submissions` di sini punya kolom `url UNIQUE`, `host`, `site_url`, `verdict`, `last_submitted_at`, `last_crawl_at`.
- Gemini API key dikirim via query `?key=` (di general-usage sudah pindah ke header `x-goog-api-key`).
- Prompt Gemini **identik** dengan general-usage (copy yang sama; masih hardcoded, tanpa versi).
- `seoGeoEngine.js` identik.
- `wordpressService.createDraft(site, article, status)` identik.
- `.github/README.md` / `README-ID.md` mendokumentasikan fitur lengkap (18-point heuristic, scheduler 2–4 jam, 06:00–23:00 WIB, maks 3 artikel/hari/website, Yoast sync, auto-indexing, duplicate detection).
- SQLite lokal `data/studio.db` kosong (0 website, 0 artikel, 0 job).
- Ada dokumentasi rencana konten di `SEO and GEO system/seo-geo-auto-content-plan.md` dan workflow n8n.

**Status:** secara arsitektur adalah **versi sebelum multi-user**; kemungkinan jadi cikal bakal `general-usage`. Perlu konfirmasi apakah masih menerima publish produksi atau hanya mirror pengembangan.

---

### 3.3 `studio` — Prototipe Awal

- Node 22.13+, Express 4, `bcryptjs`, `express-session`, `dotenv`, Gemini, SQLite saja (`data/studio.db`).
- Tabel: `users`, `websites`, `articles` (tanpa `article_jobs`, tanpa `owner_id`, tanpa `index_submissions`).
- `wordpressService.createDraft` selalu status `draft` (tidak bisa publish langsung).
- `.env`: `PORT`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL` (terisi semua).
- SQLite lokal: 1 user, 0 website, 0 artikel.
- **Tidak ada bukti produksi. Rekomendasi: tidak diikutsertakan** kecuali Anda menyatakan lain.

---

### 3.4 Workflow n8n (`generate-article-application/SEO and GEO system/n8n/`)

- `seo-geo-mvp-workflow.json`: Manual Trigger → `Sample Content Brief` → OpenAI Chat Completions (`gpt-4o-mini`, JSON object) → validasi JSON → `POST {WORDPRESS_URL}/wp-json/wp/v2/posts` status `draft` (Header Auth Basic) → siapkan ringkasan review manusia.
- Output AI: `title`, `meta_title`, `meta_description`, `slug`, `direct_answer`, `article_markdown`, `faq`, `social_posts`, `thread`, `source_placeholders`.
- Meta yang dikirim ke WP: `seo_title`, `seo_description` (bukan key Yoast).
- README menegaskan: **draft-only, wajib human review & fact-check**; quality gate: angka & klaim, sumber, duplikasi, meta title/description, heading, FAQ, pengalaman brand.
- Credential `OpenAI API` & `Header Auth` masih placeholder. Tidak ada bukti pernah dipakai di produksi.

---

## 4. Standar Kualitas & Aturan Konten yang Diekstrak

### 4.1 Prompt produksi Gemini (sumber: `geminiService.js` di kedua generator — identik)

- Bahasa Indonesia; audiens default `pemilik bisnis dan pemasar`; lokasi default `Indonesia`.
- **Panjang:** artikel utama minimal **700 kata** (di luar FAQ); mesin skor memakai ambang **≥ 600 kata**.
- **Penempatan keyword:** title, awal `meta_title` (maks 60 karakter), `meta_description`, slug (lowercase, tanda hubung), kalimat pertama paragraf pertama, minimal satu `<h2>`. Kepadatan wajar 0,5–2%.
- **Meta description:** target ~150 karakter, maks 155, kalimat lengkap, tanpa `...`/ellipsis/potongan kata. Bila user mengisi `contact_name`/`contact_phone`, `meta_description` dibangun ulang oleh `buildMetaDescription(...)` (lihat `api.js`).
- **Gaya:** langsung ke inti, kalimat aktif dengan pelaku jelas, spesifik, panjang kalimat bervariasi.
- **Larangan:** em dash (`—`); klise `"di era digital"`, `"tidak dapat dipungkiri"`, `"penting untuk dicatat"`, `"dalam dunia yang terus berkembang"`, `"berperan krusial"`, `"memainkan peran penting"`, `delve`, `tapestry`, `pivotal`, `crucial`, `landscape`, `foster`, `testament`, `enhance`, `showcase`; pola `"bukan X, melainkan Y"` (kecuali inti argumen); `"tidak hanya X, tetapi juga Y"` sebagai hiasan; kata sambung berantai (`selain itu`, `oleh karena itu`, `namun demikian`, `pada dasarnya`, `dengan demikian`); daftar tiga secara refleks; paragraf penutup `"Kesimpulannya"`/`"Secara keseluruhan"`; fakta/contoh/pengalaman karangan; frasa samar `"studi menunjukkan"`/`"para ahli berpendapat"`; statistik/angka/sumber karangan; tag `<h1>`; teks placeholder.
- **GEO:** `answer-first` di paragraf pembuka; heading H2/H3 jelas; FAQ **3 pertanyaan** (di-append ke `content_html` sebagai `<h2>FAQ</h2>` + `<h3>pertanyaan</h3><p>jawaban</p>`); minimal **2 link internal** ke domain website; minimal **2 link keluar** ke sumber resmi/terpercaya (hanya domain beranda, tidak mengarang URL dalam).
- **Output JSON:** `{ title, meta_title, meta_description, slug, content_html, faq: [{q, a}] }`.
- **Model default:** `gemini-3.5-flash-lite` (`GEMINI_MODEL`), temperature 0.6, `responseMimeType: application/json`.

### 4.2 Heuristik `seoGeoEngine.js` (18 check berbobot, dijalankan saat generate & edit)

| Check | Bobot |
| --- | --- |
| Meta title ≤ 60 karakter | 10 |
| Meta description 50–155 karakter | 10 |
| Meta description lengkap tanpa ellipsis | 5 |
| Keyword ada di judul | 10 |
| Keyword ada di paragraf pembuka (500 char pertama) | 10 |
| Ada heading H2 | 10 |
| Panjang konten ≥ 600 kata | 10 |
| Slug tidak kosong dan lowercase (`^[a-z0-9-]+$`) | 5 |
| Ada FAQ ≥ 3 (hanya terdeteksi saat generate, karena `faq` array tidak disimpan di DB) | 15 |
| Ada entitas/konteks lokal (Indonesia/Jakarta/lokal) | 10 |
| Tidak ada placeholder (`lorem`, `ipsum`, `[insert`, `TODO`) | 10 |
| Keyword ada di meta description | 5 |
| Keyword ada di slug | 5 |
| Keyword ada di subheading H2/H3 | 5 |
| Kepadatan keyword 0,5–2% | 5 |
| Ada link internal ≥ 2 | 5 |
| Ada link keluar ≥ 2 | 5 |
| Ada gambar (`<img`) | 5 |

`seo_score` dan `geo_score` disimpan di `articles` + detail check di `seo_report` (JSON string). Catatan: `geo_score` dihitung dari subset check (answer-first, FAQ, entitas, panjang, link, gambar) — bukan penilaian kualitas semantik.

### 4.3 Standar dari `skills/` dan rencana konten

- `skills/humanizer.skill` (zip: `humanizer/SKILL.md` + `references/ai-patterns.md`) — aturan "tulis seperti manusia", larangan em dash, "not X, it's Y", daftar tiga refleks, penutup ringkasan, kosakata stok, padding kepentingan, bold berlebihan, emoji, sisa asisten AI.
- `skills/stop-slop-main/SKILL.md` — 8 aturan + quick checks + skoring 5 dimensi (Directness, Rhythm, Trust, Authenticity, Density; di bawah 35/50 revisi).
- `skills/seo-geo-auto-content-plan.md` — GEO: jawaban langsung di awal, heading berbentuk pertanyaan, FAQ, data bersumber jelas, konsisten menyebut brand & penulis; quality gate: cek fakta & angka, cek duplikasi, review manusia, tambahkan pengalaman/data internal (E-E-A-T); waspadai *scaled content abuse*.
- `skills/marketing_skills`, `taste-skill`, `caveman`, `VibeSec` — referensi umum (marketing/AI visibility, frontend, utilitas), bukan aturan produksi generator.

**Implikasi untuk audit:** Layer 1 harus memeriksa item-item 4.1–4.2 secara deterministik (angka & teks), dan Layer 2 menilai hal yang tidak bisa diukur mesin (kedalaman, E-E-A-T, kesesuaian intent, GEO readiness, kesegaran fakta, kesesuaian tone).

---

## 5. Gap Data (Metadata yang Belum Tersimpan / Belum Ditangani Saat Publish)

| # | Gap | Dampak ke Audit | Mitigasi yang Disarankan |
| --- | --- | --- | --- |
| 1 | **`published_at` tidak ada di `articles`**; hanya `article_jobs.published_at` untuk jalur cron. Publish manual via `POST /articles/:id/draft` tidak mencatat waktu publish sama sekali | Window umur 25–35 hari tidak bisa dihitung akurat dari DB | Ambil `date_gmt`/`date` dari WordPress REST API sebagai sumber utama umur artikel; fallback ke `article_jobs.published_at` atau `articles.updated_at` |
| 2 | **`ai_model` dan `prompt_version` tidak disimpan per artikel**; prompt hardcoded di `geminiService.js` (tanpa versi) | `GENERATOR_FEEDBACK.md` tidak bisa mengelompokkan kegagalan per prompt version | Audit menyimpan `prompt_version: "legacy-hardcoded-v1"` (hash isi prompt) + `ai_model` dari config/env; sarankan generator menyimpan keduanya mulai sekarang |
| 3 | **`search_intent` tidak ada** di skema (hanya ada di brief n8n) | Pengelompokan per intent harus diinferensi | Inferensi deterministik dari keyword/judul/struktur (how-to, harga, best, review, dll.) + opsional klasifikasi LLM; siapkan kolom override manual di config |
| 4 | **Topic cluster / pillar tidak ada** | Cluster harus diturunkan dari keyword + similaritas + kategori WP | Buat clustering otomatis (keyword stemming + TF-IDF/kemiripan judul) dan izinkan mapping manual |
| 5 | **Category & tag WordPress tidak pernah dikirim generator** (hanya default WP) | Semua artikel cenderung masuk 1 kategori default; tag kosong | Audit membaca `categories`/`tags` dari WP REST (embed/`_embed` atau endpoint taksonomi); flagging taksonomi kosong/gemuk/duplikat |
| 6 | **Tidak ada featured image / media / alt text yang dikelola** | Cek featured image hampir pasti gagal untuk semua artikel hasil generator | Audit mengecek `featured_media` dan `<img>` di konten; jadikan temuan default (bukan error) dan masukkan ke rekomendasi prompt generator |
| 7 | **Schema/JSON-LD tidak dihasilkan generator** (FAQ hanya HTML) | Kemungkinan besar tidak ada `FAQPage`/`Article` JSON-LD (kecuali dari plugin SEO) | Cek JSON-LD di HTML live; laporkan sebagai temuan GEO/technical |
| 8 | **`meta` Yoast hanya ditulis via field REST `meta`** — butuh plugin yang mendaftarkan key `_yoast_wpseo_*` ke REST; bila 400, fallback tanpa meta | Meta title/description di WP bisa kosong walau DB generator punya | Audit membaca title/meta dari HTML live (`<title>`, `og:description`, `meta name="description"`), bukan hanya dari DB |
| 9 | **`faq` tidak tersimpan terpisah** (hanya di-embed ke `content_html`) | Deteksi FAQ harus parsing HTML | Parser mencari `<h2>FAQ</h2>` + pola Q/A, atau heading pertanyaan; simpan hasil ekstraksi di output audit |
| 10 | **Status/flag otomatis `syncMissingWordPressArticles` menghapus artikel dari DB generator** saat post di-trash/404 | Ghost in Generator bisa hilang jejaknya sebelum audit jalan | Rekonsiliasi sebaiknya dijalankan dari snapshot DB generator (backup/read-only query) + WP; catat ghost dari `articles` yang punya `wp_post_id` tapi WP 404, dan orphan dari WP yang tidak ada di DB |
| 11 | **Tidak ada penanda artikel otomatis vs manual** (di WP atau DB) | Sulit membedakan hasil generator vs editor manusia | Heuristik: ada/tidak di `articles` generator + `content_fp`/`seo_report`; atau klasifikasi dari metadata WP (author, editor). Perlu kolom/flag manual |
| 12 | **Tidak ada riwayat revisi / snapshot konten** | Audit ulang (re-audit) tidak bisa membandingkan apa yang berubah | Audit menyimpan snapshot konten + HTML live hash per batch; re-audit membandingkan skor dan diff |
| 13 | **GSC baru URL Inspection + Sitemaps**, belum ada Search Analytics API; **GA4 belum ada sama sekali** | Layer 3 (impressions/clicks/CTR/position 28 hari) belum tersedia | Buat adapter GSC `searchanalytics.query` (service account yang sama) + adapter GA4; status `not_connected` bila kredensial tidak ada |
| 14 | **`seo_score`/`geo_score` tersimpan hanya skor heuristik saat generate**, bukan kondisi live | Skor tidak mencerminkan halaman yang sudah tayang | Audit menghitung skor baru dari HTML live + konten; skor lama hanya untuk pembanding |
| 15 | **WordPress `content.raw`/`rendered`**: generator menyimpan `content_html` sendiri tanpa shortcode/plugin WP | Konten di WP bisa berbeda dari DB (block editor, plugin, shortcode) | Layer 1 wajib crawl HTML live; DB generator hanya untuk rekonsiliasi metadata & keyword |
| 16 | **`meta_description` bisa ditimpa `buildMetaDescription`** dengan nama+telepon kontak dari `user_settings` | Perlu dicek apakah meta mengandung nomor kontak & apakah itu diinginkan | Cek pada Layer 2 (kualitas meta) dan `GENERATOR_FEEDBACK` |
| 17 | **Tidak ada `published_at`/`wp_post_id` untuk site yang dihapus**; `website_id` ON DELETE SET NULL | artikel orphan tanpa site | Audit menyimpan `site_url` sendiri di config; mapping WP post → site dari daftar config, bukan hanya DB |
| 18 | **URL domain `randyrahmanhussen.biz.id`** hanya penyebutan di laporan; tidak ada daftar resmi site | Tidak tahu site mana yang harus diambil | **Butuh daftar site + kredensial dari Anda (checkpoint)** |

---

## 6. Konvensi Kredensial & Environment (Hanya Nama Variabel)

> Nilai tidak pernah ditampilkan di sini. Yang dicatat hanya nama variabel dan status terisi/kosong di `.env` lokal.

### 6.1 `generate-article-application_general-usage/.env` (terisi semua)

`PORT`, `HOST`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CRON_SECRET`, `DATABASE_URL`, `DATABASE_SSL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CREDENTIALS_KEY`.

Nama lain di `.env.example` (opsional/fallback): `INDEXNOW_KEY`, `INDEXNOW_ENDPOINT`, `INDEXNOW_KEY_LOCATION`, `GSC_SERVICE_ACCOUNT_JSON`, `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY`, `GSC_SITEMAP_URL`, `GSC_SITE_URL`, `SIMILARITY_THRESHOLD` (0.6), `SIMILARITY_COMPARE_LIMIT` (200), `DEFAULT_DAILY_GENERATE_LIMIT` (10), `DEFAULT_POSTS_PER_DAY` (3), `BULK_MAX_KEYWORDS` (10), `RATE_GENERATE_PER_MIN` (6), `RATE_BULK_PER_MIN` (2), `RATE_WRITE_PER_MIN` (30).

### 6.2 `generate-article-application/.env` (terisi semua)

`PORT`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CRON_SECRET`, `DATABASE_URL`.

Nama di `.env.example` lain: `INDEXNOW_KEY`, `GSC_SERVICE_ACCOUNT_JSON`, `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY`, `GSC_SITEMAP_URL`, `SIMILARITY_THRESHOLD`.

### 6.3 `studio/.env` (terisi semua)

`PORT`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL`.

### 6.4 Konvensi yang perlu ditiru oleh `audit-article_system`

- `.env` di root project, `.env.example` lengkap dengan komentar, `.gitignore` ketat (`.env`, `data/`, `node_modules/`, `reports/` bila mengandung data sensitif).
- Nama secret mengikuti pola induk: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GSC_SERVICE_ACCOUNT_JSON` / `GSC_SERVICE_ACCOUNT_EMAIL` / `GSC_PRIVATE_KEY`, `GSC_SITE_URL`, `GSC_SITEMAP_URL`, `GA4_*` (baru), `DATABASE_URL` (jika memakai Postgres), `CREDENTIALS_KEY` (bila menyimpan kredensial di DB).
- **Jangan menyalin nilai `.env` generator ke repo audit.** Audit sebaiknya punya `.env` sendiri; kredensial WordPress per site diisi di config audit (bukan dibaca dari `websites.app_password` generator, karena kolom itu terenkripsi dengan `CREDENTIALS_KEY` milik generator dan folder induk read-only).
- Masking wajib: token/password/Authorization header/query string `key=` tidak boleh muncul di log, laporan, atau output CLI.

---

## 7. Rekomendasi Arsitektur & Tech Stack

Mengikuti ekosistem folder induk (Node 22.13+ CommonJS, Express, `pg`, `node:sqlite`, vanilla frontend, Gemini, WordPress REST, Supabase), stack paling selaras:

| Lapisan | Rekomendasi | Alasan |
| --- | --- | --- |
| Runtime | **Node.js ≥ 22.13, CommonJS**, npm | Sama dengan seluruh generator; `node:sqlite` tersedia native |
| CLI | `node src/cli.js <command>` (tanpa framework CLI berat; boleh `commander`/`yargs` ringan atau parser manual) | Mudah dijadwalkan lewat Task Scheduler/cron/GitHub Actions |
| Database audit | **SQLite lokal `data/audit.db`** (default), opsional Postgres via `DATABASE_URL` (pola adapter ganda seperti `backend/db.js` induk) | Zero-setup, portabel; laporan tetap file-based |
| Akses data generator | **Read-only**: koneksi Postgres terpisah `GENERATOR_DATABASE_URL` (SELECT only, user read-only) atau memakai `DATABASE_URL` generator secara read-only; tidak menulis ke DB generator | Menghindari efek samping ke produksi |
| WordPress | `fetch` native + Application Password (Basic Auth) dari config audit, endpoint `/wp-json/wp/v2/posts`, `/wp/v2/categories`, `/wp/v2/tags`, `/wp/v2/media`; fallback `?rest_route=`; `context=edit` hanya bila perlu | Sama persis dengan `wordpressService.js` |
| Crawl halaman live | `fetch` + parser HTML (disarankan **`cheerio`** atau parser internal ringan) | Untuk meta, heading, JSON-LD, link, gambar, canonical, robots |
| LLM Layer 2 | **Google Gemini REST** (`GEMINI_API_KEY`, `GEMINI_MODEL`, default `gemini-3.5-flash-lite`), header `x-goog-api-key`, `responseMimeType: application/json` + validasi schema (disarankan `zod` atau validator JSON Schema internal) | Sama dengan generator; key bisa dipakai ulang dari `.env` generator bila Anda izinkan (tidak di-hardcode) |
| Layer 3 | Adapter GSC (`searchanalytics.query` + URL Inspection) memakai service account; adapter GA4 (Data API) opsional; interface `PerformanceAdapter` | Memanfaatkan kredensial yang sudah ada di ekosistem |
| Dashboard | **Express + vanilla HTML/CSS/JS** (dark mode, gaya konsisten dengan `frontend/` induk) di `http://localhost:PORT`, membaca SQLite/report | Tidak menambah stack baru (tanpa React/Vite); ringan dan sesuai `PROJECT-UIUX-PROMPT.md` |
| Test | **`node:test` + `node:assert`** (built-in, tanpa dependency) | Sesuai rencana induk (`plan.md` Fase 5) |
| Laporan | Markdown/JSON/CSV di `reports/<batch_id>/` | Sesuai spesifikasi |

**Ketergantungan yang dibutuhkan (minimum):** `express`, `dotenv`, `pg` (opsional bila Postgres), `cheerio`, `zod` (opsional untuk validasi schema). Sisanya native Node (`fetch`, `node:sqlite`, `node:test`, `node:crypto`).

**Diagram alur yang direkomendasikan:**

```mermaid
flowchart LR
  CFG[config/sites.json + .env] --> CLI[CLI audit-article_system]
  CLI --> ING[Ingestion]
  WP[(WordPress REST\n/wp/v2/posts)] --> ING
  GEN[(Generator DB\nPostgres/Supabase read-only)] -. rekonstruksi .-> ING
  ING --> REC[Kohort + Grouping\nsite, waktu, intent, cluster, WP taxonomy]
  ING --> RECON[Deteksi Orphan/Ghost/kanibalisasi]
  REC --> L1[Layer 1 Deterministik\nHTTP, heading, meta, link, media, JSON-LD, artefak AI]
  L1 --> L2[Layer 2 LLM\ngeminiService + prompts/ versioned]
  L1 --> L3[Layer 3 Adapter\nGSC/GA4 opsional]
  L2 --> SCORE[Scoring + Prioritas + Action Bucket]
  L3 --> SCORE
  SCORE --> DB[(data/audit.db)]
  DB --> REP[reports/batch: MD/JSON/CSV]
  DB --> DASH[Dashboard lokal]
  DB --> FB[GENERATOR_FEEDBACK.md]
```

**Rancangan tabel audit (ringkas, detail di Fase 1):**
- `audit_batches` (`batch_id`, `started_at`, `finished_at`, `window_from`, `window_to`, `config_json`)
- `audit_articles` (snapshot per batch + site: `wp_post_id`, `url`, `published_at`, `title`, `slug`, `content_hash`, `raw_json` WordPress, `grouping` fields, `scores` per layer, `action_bucket`, `priority`, `effort`)
- `audit_findings` (layer, code, severity, message, evidence, recommendation)
- `audit_groups` (site, cohort, cluster, intent, taxonomy, action_bucket)
- `audit_overlap` (pasangan artikel, skor kemiripan judul/slug/keyword/isi, rekomendasi merge)
- `audit_runs_idempotency` (`site_id`, `wp_post_id`, `batch_id`, UNIQUE) → mencegah audit ganda pada batch yang sama
- `reconciliation_findings` (orphan/ghost/mismatch)
- Tabel config bobot & threshold ada di `config/audit.config.json`, bukan di DB.

---

## 8. Rekomendasi Cakupan Project & Site (Perlu Konfirmasi)

| Sumber | Rekomendasi | Alasan |
| --- | --- | --- |
| `generate-article-application_general-usage` (Supabase produksi) | **WAJIB diikutsertakan** sebagai sumber rekonsiliasi utama | Generator produksi multi-user; semua artikel terbaru ada di sini |
| `generate-article-application` (single-tenant) | **Opsional / hanya jika masih menerima publish** | Bisa berisi artikel lama; DB produksi bisa jadi cermin dari general-usage |
| `studio` | **Tidak diikutsertakan** | Legacy, SQLite lokal kosong, draft-only |
| n8n workflow | **Tidak diikutsertakan** | Eksperimental, manual trigger, tidak ada data produksi |

---

## 9. Checkpoint — Pertanyaan Konfirmasi Sebelum Fase 1

Mohon konfirmasi poin berikut:

1. **Daftar site WordPress yang diikutsertakan** untuk batch pertama: mohon isi URL + username + Application Password (via `.env`/config lokal, jangan di chat bila tidak nyaman). Apakah benar `randyrahmanhussen.biz.id` salah satunya? Apakah site dikelola lewat `general-usage` saja atau juga `generate-article-application`?
2. **Akses data generator:** Apakah audit boleh membuka koneksi **read-only** ke database Postgres/Supabase generator (butuh `GENERATOR_DATABASE_URL` read-only, idealnya user SELECT-only) untuk rekonsiliasi Orphan/Ghost, atau cukup mulai dari WordPress REST saja (tanpa rekonsiliasi DB)?
3. **Status koneksi WordPress:** Laporan 2026-12-29 menyebut uji WP membalas 401. Apakah sudah diperbaiki? Bila belum, apakah audit tetap mulai dengan mode degradasi (baca halaman publik live + tandai akses REST gagal) sampai kredensial dibenahi?
4. **Gemini API key untuk Layer 2:** Apakah boleh memakai key yang sama dengan generator (diletakkan di `.env` audit sendiri), atau Anda sediakan key baru? Model default `gemini-3.5-flash-lite` — oke?
5. **Kredensial Layer 3 (opsional):** Apakah sudah ada service account GSC dan/atau GA4 yang siap dipakai? Bila belum, sistem akan memakai status `performance_data: "not_connected"`.
6. **Dashboard:** Setuju dengan rekomendasi **Express + vanilla HTML/CSS/JS dark mode** (tanpa React/Vite), atau cukup CLI + file laporan dulu?
7. **Bobot scoring & threshold:** Setuju memakai bobot default (Technical 25%, On-Page SEO 25%, Content Quality 25%, GEO 15%, Cluster/Taxonomy 10%) dan ambang *thin content* 600 kata (mengikuti `seoGeoEngine` induk, dengan catatan prompt meminta ≥ 700 kata)? Apakah ada angka lain yang diinginkan?
8. **Masa window default:** `target_age_days = 30`, `tolerance_days = 5` (25–35 hari) — benar? Zona waktu perhitungan: WIB (`Asia/Jakarta`) atau UTC?
9. **Nama folder/repo** tetap `audit-article_system` di dalam `D:\VSCode\SEO and GEO system\`? (Tidak ada file di folder induk yang akan disentuh.)

---

*Laporan ini dihasilkan dari inspeksi read-only pada 2026-12-29. Semua nilai secret tetap berada di file `.env` masing-masing; tidak ada yang disalin ke dokumen ini.*
