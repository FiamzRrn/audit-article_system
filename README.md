# Audit Article System

Sistem post-publish untuk mengambil, mengelompokkan, dan mengaudit artikel WordPress berumur sekitar **1 bulan** (default window: **25–35 hari** sejak publish) dengan pendekatan **hybrid**:
- **Layer 1**: 60 check deterministik (teknis, on-page, internal link, media, schema JSON-LD, kebersihan artefak AI, GEO dasar, taksonomi).
- **Layer 2**: Review LLM terstruktur (Google Gemini) tervalidasi Zod schema dengan prompt versioned di `prompts/`.
- **Layer 3** *(opsional)*: Google Search Console & GA4 (graceful degradation dengan status `not_connected`).

> **Aman secara default:** seluruh operasi ke WordPress dan database generator bersifat **READ-ONLY**.

Dokumentasi terkait:
- [docs/DISCOVERY_REPORT.md](docs/DISCOVERY_REPORT.md) — temuan Fase 0 folder induk & gap metadata.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — arsitektur modul, skema SQLite, bobot scoring, dan endpoint API.
- [prompts/README.md](prompts/README.md) — aturan versioning prompt Layer 2.

---

## 1. Prasyarat
- **Node.js ≥ 22.13.0** (menggunakan `node:sqlite` bawaan).
- Dependencies sudah terpasang: `npm install` (di Windows PowerShell jika `npm.ps1` diblokir, jalankan via `cmd /c npm install` atau gunakan `node` langsung untuk CLI/test).

---

## 2. Setup Konfigurasi

### A. Salin & isi `.env`
```bash
cp .env.example .env
```
Variabel penting:
- `WP_SITE_A_USERNAME` & `WP_SITE_A_APP_PASSWORD` — WordPress Application Password (WP Admin → Users → Profile → Application Passwords).
- `GENERATOR_DATABASE_URL` *(opsional)* — Postgres read-only milik generator untuk rekonsiliasi `orphan_in_wordpress` / `ghost_in_generator`. Alternatif tanpa DB: `GENERATOR_EXPORT_FILE`.
- `GEMINI_API_KEY` *(opsional)* — untuk Layer 2. Tanpa key, jalankan dengan `--no-llm`.
- `GSC_*` / `GA4_*` *(opsional)* — untuk Layer 3.
- `CREDENTIALS_KEY` *(opsional / reserved)* — hanya dipakai oleh `src/lib/vault.js` jika ke depan kredensial disimpan terenkripsi di DB. Saat ini kredensial WordPress dibaca langsung dari `.env`.

> Jangan pernah commit `.env`, `config/sites.json`, `data/`, atau `reports/` (semuanya sudah ada di `.gitignore`).

### B. Konfigurasi daftar site (`config/sites.json`)
Salin `config/sites.example.json` ke `config/sites.json` lalu sesuaikan:
- `id`, `name`, `url` (URL WordPress asli)
- `usernameEnv`, `appPasswordEnv` (isi **nama variabel** di `.env`, bukan password)
- `enabled: true` hanya setelah kredensial siap

Cek status konfigurasi & env tanpa membocorkan secret:
```bash
node src/cli.js sites
```

---

## 3. Menjalankan Batch Audit

### Uji cepat dengan fixture (tanpa menyentuh WordPress live)
```bash
node src/cli.js audit --source fixtures --fixtures test/fixtures/wp --no-llm --now 2026-12-29T05:00:00Z
```

### Dry-run (tidak menulis DB/laporan, tidak memanggil LLM/Layer 3)
```bash
node src/cli.js audit --dry-run
```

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
| `--window-days <n>` | Target umur publish (default: `30`). |
| `--tolerance-days <n>` | Toleransi ± hari (default: `5`). |
| `--from <YYYY-MM-DD>` / `--to <YYYY-MM-DD>` | Rentang tanggal publish eksplisit. |
| `--all-unaudited` | Semua artikel publish ≥ 30 hari yang belum pernah diaudit. |
| `--re-audit` | Audit ulang artikel yang sudah pernah diaudit untuk perbandingan skor. |
| `--sites <id,id>` | Filter situs tertentu dari `config/sites.json`. |
| `--no-llm` | Matikan Layer 2 (LLM). |
| `--max-llm <n>` / `--max-cost-usd <n>` | Batas jumlah artikel / biaya LLM per batch. |
| `--skip-performance` | Lewati Layer 3 (GSC/GA4). |
| `--batch-id <id>` | Tentukan ID batch (jalankan ulang ID sama untuk resume). |
| `--help` | Tampilkan semua opsi CLI. |

---

## 4. Membaca Laporan & Dashboard

Setiap batch selesai akan menulis 4 file ke `reports/<batch_id>/`:
1. **`AUDIT_SUMMARY.md`** — ringkasan eksekutif per situs, distribusi action bucket, top prioritas perbaikan, overlap/kanibalisasi, temuan taksonomi, dan rekonsiliasi.
2. **`articles_audit.json`** — data lengkap terkelompok untuk integrasi/skrip lanjutan.
3. **`articles_audit.csv`** — ekspor spreadsheet (UTF-8 BOM, 32 kolom).
4. **`GENERATOR_FEEDBACK.md`** — pola kesalahan berulang per project generator / versi prompt sebagai bahan perbaikan pipeline generator.

Tulis ulang laporan untuk batch yang sudah ada:
```bash
node src/cli.js report --batch <batch_id>
```

Buka dashboard web lokal (dark mode, read-only):
```bash
node src/cli.js dashboard --port 4173
```
Lalu akses `http://127.0.0.1:4173`.

---

## 5. Pengujian Otomatis

Jalankan seluruh unit & integration test:
```bash
node --test "test/*.test.js"
```
*(Di Windows PowerShell, `node --test "test/*.test.js"` menghindari blokir execution policy `npm.ps1`.)*

---

## 6. Deploy Dashboard ke Vercel + Supabase (Postgres)

Dashboard sudah mendukung **Supabase Postgres** secara otomatis saat `DATABASE_URL` diisi (termasuk di Vercel serverless via [api/index.js](api/index.js) & [vercel.json](vercel.json)).

1. **Buat tabel di Supabase**: jalankan [supabase/migrations/001_audit_schema.sql](supabase/migrations/001_audit_schema.sql) di Supabase SQL Editor (atau biarkan perintah `sync-db` membuatnya otomatis).
2. **Set Environment Variables di Vercel Project Settings**:
   - `DATABASE_URL` — connection string Supabase Postgres (disarankan pakai Session/Transaction Pooler untuk serverless).
   - `DATABASE_SSL` — `true` (default).
   - Pastikan **Node.js Version = `22.x`**.
3. **Sinkronkan hasil batch dari lokal ke Supabase**:
   ```bash
   node src/cli.js sync-db
   # atau hanya satu batch tertentu:
   node src/cli.js sync-db --batch <batch_id>
   ```
   Perintah ini idempotent ( aman dijalankan ulang setelah batch baru).

---

## 7. Jadwal Rutin Bulanan / Mingguan

### Linux / macOS (`cron`)
Jalankan setiap tanggal 1 pukul 03:00 WIB (sesuaikan timezone server):
```cron
0 3 1 * * cd /path/to/audit-article_system && /usr/bin/node src/cli.js audit >> logs/audit-cron.log 2>&1
```

### Windows (Task Scheduler)
- Program/script: `C:\Program Files\nodejs\node.exe`
- Add arguments: `src/cli.js audit`
- Start in: `D:\VSCode\SEO and GEO system\audit-article_system`
- Trigger: Monthly (atau Weekly jika ingin memantau window 25–35 hari lebih rapat).

> **Catatan keamanan:** pastikan jika menjalankan koneksi ke WordPress live pertama kali tidak terkena error `401` (`rest_not_logged_in`) seperti yang sempat tercatat di dokumen proyek generator pada Fase 0. Cek dengan `node src/cli.js sites` dan `--dry-run` terlebih dahulu.
