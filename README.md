# Audit Article System

Sistem post-publish untuk mengambil, mengelompokkan, dan mengaudit artikel WordPress berumur sekitar **1 bulan** (default window: **25–35 hari** sejak publish) dengan pendekatan **hybrid**:
- **Layer 1**: 60 check deterministik (teknis, on-page, internal link, media, schema JSON-LD, kebersihan artefak AI, GEO dasar, taksonomi).
- **Layer 2**: Review LLM terstruktur (Google Gemini) tervalidasi Zod schema dengan prompt versioned di `prompts/`.
- **Layer 3** *(opsional, inti pengelompokan)*: **Google Search Console** — URL Inspection API + Search Analytics — untuk memisahkan artikel **terindex atas**, **terindex bawah**, **tidak terindex**, dan **belum diketahui**, lalu menyusun **antrean regenerasi + index ulang**. GA4 opsional; semuanya *graceful degradation* dengan status `not_connected`.

> **Aman secara default:** seluruh operasi ke WordPress dan database generator bersifat **READ-ONLY**. Tidak ada perubahan otomatis ke WordPress.

Dokumentasi terkait:
- [docs/DISCOVERY_REPORT.md](docs/DISCOVERY_REPORT.md) — temuan Fase 0 folder induk & gap metadata.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — arsitektur modul, skema SQLite, bobot scoring, dan endpoint API.
- [prompts/README.md](prompts/README.md) — aturan versioning prompt Layer 2.

---

## 1. Prasyarat
- **Node.js ≥ 22.13.0** (menggunakan `node:sqlite` bawaan).
- Dependencies sudah terpasang: `npm install` (di Windows PowerShell jika `npm.ps1` diblokir, jalankan `cmd /c npm install` atau `npm.cmd test`).

---

## 2. Setup Konfigurasi

### A. Salin & isi `.env`
```bash
cp .env.example .env
```
Variabel penting (lihat komentar lengkap di `.env.example`):
- `WP_SITE_A_USERNAME` & `WP_SITE_A_APP_PASSWORD` — WordPress Application Password (WP Admin → Users → Profile → Application Passwords).
- **`GSC_SERVICE_ACCOUNT_JSON`** (JSON utuh service account) **atau** `GSC_SERVICE_ACCOUNT_EMAIL` + `GSC_PRIVATE_KEY` — kredensial Google Search Console untuk Layer 3. Aktifkan **Google Search Console API** (dan Google Analytics Data API bila memakai GA4) di Google Cloud project.
- **`GSC_SITE_URL`** — property Search Console, persis seperti di GSC:
  - URL-prefix property: `https://domain.com/` (atau `https://www.domain.com/`)
  - Domain property: `sc-domain:domain.com`
- Tambahkan email service account sebagai **user di property Search Console** (disarankan akses Full/Owner agar URL Inspection API diizinkan).
- `GEMINI_API_KEY` *(opsional)* — untuk Layer 2. Tanpa key, jalankan dengan `--no-llm` atau biarkan LLM `skipped`.
- `DATABASE_URL` + `DATABASE_SSL` *(opsional)* — Supabase Postgres untuk `sync-db` dan dashboard Vercel.
- `GENERATOR_DATABASE_URL` *(opsional)* — Postgres read-only milik generator untuk rekonsiliasi `orphan_in_wordpress` / `ghost_in_generator`. Alternatif tanpa DB: `generatorExportFile` di `config/sites.json`. **Jangan memakai `DATABASE_URL` untuk generator** (dipakai Supabase dashboard).
- `GA4_PROPERTY_ID` / `GA4_SERVICE_ACCOUNT_JSON` *(opsional)* — GA4; service account GSC dipakai ulang bila `GA4_SERVICE_ACCOUNT_JSON` kosong.
- `PORT` *(opsional)* — port dashboard lokal (default 4173).

> Override path seperti `AUDIT_DB_PATH`, `AUDIT_CONFIG_PATH`, `AUDIT_SITES_CONFIG_PATH`, `AUDIT_ENV_FILE`, `AUDIT_DEBUG`, `DASHBOARD_PORT`, `HOST`, `GEMINI_PRICE_*`, `GEMINI_API_BASE_URL`, `CREDENTIALS_KEY` tetap didukung kode bila diperlukan, tetapi tidak dicantumkan di `.env.example` agar sederhana.
>
> Jangan pernah commit `.env`, `config/sites.json`, `data/`, atau `reports/` (semuanya sudah ada di `.gitignore`).

### B. Konfigurasi daftar site (`config/sites.json`)
Salin `config/sites.example.json` ke `config/sites.json` lalu sesuaikan:
- `id`, `name`, `url` (URL WordPress asli)
- `usernameEnv`, `appPasswordEnv` (isi **nama variabel** di `.env`, bukan password)
- `gscSiteUrlEnv: "GSC_SITE_URL"` (atau isi `gscSiteUrl` langsung per situs)
- `generatorDbEnv: "GENERATOR_DATABASE_URL"`
- `enabled: true` hanya setelah kredensial siap (contoh default `false` agar tidak ada request tak sengaja)

Status konfigurasi & kelengkapan env tanpa membocorkan secret:
```bash
node src/cli.js sites
```

---

## 3. Pengelompokan Status Index GSC & Antrean Regenerasi

Layer 3 memanggil **URL Inspection API** (`urlInspection/index:inspect`) dan **Search Analytics API** (`searchanalytics/query`, default 28 hari) per artikel, lalu mengklasifikasikan setiap artikel:

| Kelompok (`gsc_group`) | Syarat | Tindakan |
| --- | --- | --- |
| `indexed_top` — **Terindex — Atas** | Terindex (`verdict` PASS/PARTIAL) **dan** posisi ≤ `performance.topPositionMax` (default 10) **dan** impresi ≥ `performance.minImpressions` (default 1) | Pertahankan, pantau CTR. |
| `indexed_bottom` — **Terindex — Bawah** | Terindex tetapi posisi > ambang, impresi di bawah minimum, atau belum ada impresi | Masuk antrean **regenerasi + index ulang** (prioritas 2). |
| `not_indexed` — **Tidak Terindex** | URL Inspection `verdict` FAIL/NEUTRAL (mis. `Crawled - currently not indexed`, `Not found (404)`) | Masuk antrean **regenerasi + index ulang** (prioritas 1). |
| `unknown` — **Belum diketahui** | GSC belum tersambung, inspeksi gagal, atau data tidak tersedia | Tidak dihukum; tidak masuk antrean regenerasi. |

- Bila URL Inspection tidak tersedia tetapi Search Analytics menunjukkan impresi > 0, artikel disimpulkan terindex (`indexStatusInferred`).
- Bila hanya URL Inspection yang berhasil (Search Analytics tidak bisa diakses), artikel terindex tidak otomatis divonis "tanpa impresi" dan **tidak** masuk antrean regenerasi.
- Jika inspeksi saja yang tersedia dan posisi tidak diketahui, artikel tetap `indexed_bottom` tetapi tanpa vonis regenerasi sampai data peringkat tersedia.
- Ambang dan perilaku dapat diubah di `config/audit.config.json`:
  ```json
  "performance": {
    "enabled": true, "windowDays": 28, "inspectIndexStatus": true,
    "topPositionMax": 10, "minImpressions": 1,
    "regenerate": { "notIndexed": true, "bottom": true }
  }
  ```
- Kelompok GSC **tidak mengubah skor audit 0–100**; ia menjadi filter, kolom laporan, dan antrean kerja.
- Tanpa kredensial GSC, Layer 3 berstatus `not_connected`, semua artikel `unknown`, dan skor tetap dihitung normal.
- Alur tindak lanjut: **regenerasi konten** (perbaiki isu Layer 1/Layer 2 di artikel) → publikasikan ulang → minta pengindeksan ulang (URL Inspection / sitemap) → audit ulang dengan `--re-audit` untuk memverifikasi status index berubah.
- Kuota Google: URL Inspection API ±2.000 query/hari per property dan 600/menit; Search Analytics API memiliki kuota terpisah. Untuk ratusan artikel, jalankan batch secara wajar.

---

## 4. Menjalankan Batch Audit

### Uji cepat dengan fixture (tanpa menyentuh WordPress live)
Fixture `test/fixtures/wp` sudah berisi `performance.json` (data GSC palsu), sehingga pengelompokan GSC bisa didemokan tanpa kredensial Google:
```bash
node src/cli.js audit --source fixtures --fixtures test/fixtures/wp --no-llm --now 2026-12-29T05:00:00Z
```
Hasil yang diharapkan pada fixture: 11 artikel → **terindex atas 3 · terindex bawah 4 · tidak terindex 3 · belum diketahui 1**, dengan **7 artikel** di antrean regenerasi + index ulang (3 tidak terindex, 4 terindex bawah).

### Dry-run (tidak menulis DB/laporan, tidak memanggil LLM/jaringan)
```bash
node src/cli.js audit --dry-run
```
Pada mode fixture dengan `performance.json`, dry-run tetap memakai data GSC palsu di memori tanpa panggilan jaringan.

### Batch live default (artikel berumur 25–35 hari)
```bash
node src/cli.js audit
```

### Estimasi biaya LLM tanpa memanggil API
```bash
node src/cli.js audit --estimate-only
```

### Opsi CLI yang sering dipakai
| Flag | Kegunaan |
| --- | --- |
| `--source fixtures --fixtures <dir>` | Pakai fixture lokal (tanpa WordPress/GSC/GA4). |
| `--dry-run` | Hitung di memori, tidak menulis DB/laporan, tanpa panggilan jaringan/LLM. |
| `--window-days <n>` | Target umur publish (default: `30`). |
| `--tolerance-days <n>` | Toleransi ± hari (default: `5`). |
| `--from <YYYY-MM-DD>` / `--to <YYYY-MM-DD>` | Rentang tanggal publish eksplisit. |
| `--all-unaudited` | Semua artikel publish ≥ 30 hari yang belum pernah diaudit. |
| `--re-audit` | Audit ulang artikel yang sudah pernah diaudit untuk perbandingan skor. |
| `--sites <id,id>` | Filter situs tertentu dari `config/sites.json`. |
| `--no-llm` | Matikan Layer 2 (LLM). |
| `--max-llm <n>` / `--max-cost-usd <n>` | Batas jumlah artikel / biaya LLM per batch. |
| `--skip-performance` | Lewati Layer 3 (GSC/GA4) untuk batch ini — semua artikel `unknown`. |
| `--batch-id <id>` | Tentukan ID batch (jalankan ulang ID sama untuk resume). |
| `--help` | Tampilkan semua opsi CLI. |

Layer 3 berjalan **default** (tanpa `--skip-performance`). Saat kredensial belum ada, panggilan GSC langsung berstatus `not_connected` tanpa menggagalkan batch.

---

## 5. Membaca Laporan & Dashboard

Setiap batch selesai akan menulis 4 file ke `reports/<batch_id>/`:
1. **`AUDIT_SUMMARY.md`** — ringkasan eksekutif per situs, distribusi action bucket, top prioritas, overlap/kanibalisasi, temuan taksonomi, rekonsiliasi, dan **§8 Status Index GSC**: tabel kelompok (atas/bawah/tidak terindex/belum diketahui), status per artikel (verdict, coverage state, posisi, klik, impresi, CTR, crawl terakhir), serta **§8.3 antrean regenerasi & index ulang**.
2. **`articles_audit.json`** — data lengkap terkelompok untuk integrasi/skrip lanjutan, termasuk objek `gsc` per artikel, field datar (`gscGroup`, `indexStatus`, `regenerate`, `regenerateRank`, `regenerateReason`, …), dan `totals.gsc`.
3. **`articles_audit.csv`** — ekspor spreadsheet (UTF-8 BOM, **40 kolom**), termasuk `gsc_group`, `gsc_group_label`, `index_status`, `gsc_position`, `gsc_clicks`, `gsc_impressions`, `regenerate`, `regenerate_reason`.
4. **`GENERATOR_FEEDBACK.md`** — pola kesalahan berulang per project generator / versi prompt, ditambah **antrean regenerasi & index ulang per generator**.

Tulis ulang laporan untuk batch yang sudah ada:
```bash
node src/cli.js report --batch <batch_id>
```

Buka dashboard web lokal (dark mode, read-only):
```bash
node src/cli.js dashboard --port 4173
```
Lalu akses `http://127.0.0.1:4173`. Dashboard menampilkan kartu KPI **Perlu regenerasi + re-index** dan **Terindex atas (GSC)**, distribusi status index GSC di Overview, kolom **Index GSC** di tabel artikel, tab Groups dengan baris `gsc_group`, filter **Status index (GSC)** dan **Regenerasi + re-index**, serta panel status index + rekomendasi regenerasi di detail artikel.

---

## 6. Pengujian Otomatis

Jalankan seluruh unit & integration test:
```bash
node --test "test/*.test.js"
```
atau `npm.cmd test` (Windows PowerShell). Test mencakup klasifikasi GSC (`test/gsc.test.js`), adapter URL Inspection/Search Analytics, integrasi fixture `performance.json`, laporan, dashboard, dan dry-run. *(Di Windows PowerShell, `node --test "test/*.test.js"` menghindari blokir execution policy `npm.ps1`.)*

---

## 7. Deploy Dashboard ke Vercel + Supabase (Postgres)

Dashboard sudah mendukung **Supabase Postgres** secara otomatis saat `DATABASE_URL` diisi (termasuk di Vercel serverless via [api/index.js](api/index.js) & [vercel.json](vercel.json)).

1. **Buat tabel di Supabase**: jalankan [supabase/migrations/001_audit_schema.sql](supabase/migrations/001_audit_schema.sql) dan [supabase/migrations/002_gsc_columns.sql](supabase/migrations/002_gsc_columns.sql) di Supabase SQL Editor (atau biarkan `sync-db` menjalankan semua migrasi otomatis).
2. **Set Environment Variables di Vercel Project Settings**:
   - `DATABASE_URL` — **wajib memakai Connection Pooler Supabase** (IPv4), bukan host direct `db.<ref>.supabase.co` yang hanya IPv6 dan akan gagal di Vercel dengan `ENOTFOUND` / `ENETUNREACH`. Ambil dari **Supabase → Connect → Connection pooling** (mode Transaction, port `6543`), formatnya:
     ```text
     postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
     ```
     Pastikan region pooler cocok dengan region project (mis. `aws-0-ap-southeast-1` atau `aws-1-eu-west-1`; cek di dashboard Supabase bila ragu).
   - `DATABASE_SSL` — `true` (default).
   - Pastikan **Node.js Version = `22.x`**.
3. **Sinkronkan hasil batch dari lokal ke Supabase**:
   ```bash
   node src/cli.js sync-db
   # atau hanya satu batch tertentu:
   node src/cli.js sync-db --batch-id <batch_id>
   ```
   Perintah ini idempotent (aman dijalankan ulang setelah batch baru) dan menyertakan kolom GSC (`gsc_group`, `index_status`, `regenerate`). Setelah mengubah `DATABASE_URL` di Vercel, lakukan **Redeploy** agar environment baru terbaca.

---

## 8. Jadwal Rutin Bulanan / Mingguan

### Linux / macOS (`cron`)
Jalankan setiap tanggal 1 pukul 03:00 WIB (sesuaikan timezone server), lalu `--re-audit` pada jadwal terpisah untuk memverifikasi artikel yang sudah diregenerasi:
```cron
0 3 1 * * cd /path/to/audit-article_system && /usr/bin/node src/cli.js audit >> logs/audit-cron.log 2>&1
```

### Windows (Task Scheduler)
- Program/script: `C:\Program Files\nodejs\node.exe`
- Add arguments: `src/cli.js audit`
- Start in: `D:\VSCode\SEO and GEO system\audit-article_system`
- Trigger: Monthly (atau Weekly jika ingin memantau window 25–35 hari lebih rapat).

> **Catatan keamanan:** pastikan koneksi ke WordPress live tidak terkena error `401` (`rest_not_logged_in`). Cek dengan `node src/cli.js sites` dan `--dry-run` terlebih dahulu. Untuk GSC, pastikan service account sudah ditambahkan sebagai user di property yang sesuai dengan `GSC_SITE_URL`.
