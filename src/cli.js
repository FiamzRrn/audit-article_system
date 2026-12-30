#!/usr/bin/env node
'use strict';

const path = require('path');
const { loadEnv } = require('./lib/env');
const { createLogger, maskString } = require('./lib/logger');
const { loadConfig, getConfiguredSites } = require('./lib/config');
const { openAuditDb, resolveDbPath } = require('./lib/db');

const BOOLEAN_FLAGS = new Set([
  'dryRun', 'noLlm', 'estimateOnly', 'allUnaudited', 'reAudit', 'quiet', 'verbose', 'help', 'skipPerformance',
]);
const LIST_FLAGS = new Set(['sites', 'fixtures']);
const NUM_FLAGS = new Set(['windowDays', 'toleranceDays', 'maxLlm', 'maxCostUsd', 'llmDelayMs', 'port']);
const KNOWN_FLAGS = new Set([
  ...BOOLEAN_FLAGS, ...LIST_FLAGS, ...NUM_FLAGS,
  'config', 'sitesConfig', 'db', 'batchId', 'from', 'to', 'batch', 'reportsDir', 'port', 'host', 'liveBase',
  'generatorExport', 'promptFile', 'schemaFile', 'llmModel', 'noColor', 'source', 'now',
]);

function toCamel(kebab) {
  return kebab.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
}

function parseArgv(argv) {
  const options = { _: [] };
  const unknown = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      options._.push(token);
      continue;
    }
    const raw = token.slice(2);
    const eq = raw.indexOf('=');
    let name = eq >= 0 ? raw.slice(0, eq) : raw;
    let value = eq >= 0 ? raw.slice(eq + 1) : undefined;
    const camel = toCamel(name);
    if (!KNOWN_FLAGS.has(camel)) {
      unknown.push(`--${name}`);
      continue;
    }
    if (BOOLEAN_FLAGS.has(camel)) {
      if (value === undefined) value = true;
      else value = !/^(false|0|no)$/i.test(String(value));
      options[camel] = Boolean(value);
      continue;
    }
    if (value === undefined) {
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) value = argv[++i];
      else value = '';
    }
    if (LIST_FLAGS.has(camel)) {
      const parts = String(value).split(',').map((s) => s.trim()).filter(Boolean);
      options[camel] = camel === 'fixtures' ? [...(options[camel] || []), ...parts] : parts;
    } else if (NUM_FLAGS.has(camel)) {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`Nilai --${name} harus berupa angka: ${value}`);
      options[camel] = n;
    } else {
      options[camel] = value;
    }
  }
  if (unknown.length) throw new Error(`Opsi tidak dikenal: ${unknown.join(', ')}. Jalankan dengan --help.`);
  return options;
}

const USAGE = `Audit Article System — post-publish WordPress grouping & audit (read-only)

Pemakaian:
  node src/cli.js audit [opsi]                Jalankan batch audit
  node src/cli.js report --batch <id>         Tulis ulang laporan untuk batch yang ada
  node src/cli.js sync-db [--batch <id>]      Sinkronkan SQLite lokal ke Supabase Postgres (DATABASE_URL)
  node src/cli.js dashboard [--port 4173]     Jalankan dashboard web (dark mode)
  node src/cli.js sites                       Tampilkan situs dari config + status env (tanpa secret)

Opsi audit:
  --source <wordpress|fixtures>   Sumber data (default: wordpress)
  --fixtures <dir[,dir]>          Folder fixture (mode fixtures; boleh folder induk berisi banyak situs)
  --sites <id,id>                 Filter situs dari config/sites.json
  --sites-config <file>           Path config situs (default: config/sites.json)
  --config <file>                 Path config bobot/threshold (default: config/audit.config.json)
  --db <file>                     Path database audit (default: data/audit.db)
  --batch-id <id>                 ID batch (default: audit-YYYYMMDD-<hash>); jalankan ulang ID sama = resume
  --window-days <n>               Target umur artikel (default dari config: 30)
  --tolerance-days <n>            Toleransi ± hari (default dari config: 5)
  --from <YYYY-MM-DD>             Rentang publish eksplisit (mulai)
  --to <YYYY-MM-DD>               Rentang publish eksplisit (selesai)
  --all-unaudited                 Semua artikel publish berumur >= target yang belum pernah diaudit
  --re-audit                      Sertakan artikel yang sudah pernah diaudit (untuk perbandingan sebelum/sesudah)
  --dry-run                       Jalankan tanpa menulis DB/laporan dan tanpa memanggil LLM/Layer 3
  --no-llm                        Matikan Layer 2 (LLM) untuk batch ini
  --estimate-only                 Estimasikan token & biaya Layer 2 tanpa memanggil API
  --max-llm <n>                   Batas jumlah artikel yang direview LLM (default config: 200)
  --max-cost-usd <n>              Batas biaya LLM per batch (default config: 5)
  --prompt-file <file>            Override template prompt Layer 2
  --schema-file <file>            Override schema JSON output Layer 2
  --llm-model <model>             Override model Gemini
  --generator-export <file>       File JSON ekspor generator (pengganti koneksi DB generator)
  --live-base <url>               Override origin untuk fetch halaman live (mis. http://127.0.0.1:8080)
  --reports-dir <dir>             Folder output laporan (default: reports)
  --skip-performance              Lewati Layer 3 (GSC/GA4) untuk batch ini
  --now <iso>                     Override waktu acuan audit (mis. 2026-12-29T05:00:00Z) untuk pengujian
  --quiet                         Kurangi output terminal
  --verbose                       Tampilkan log debug
  --help                          Tampilkan bantuan ini

Keamanan: sistem hanya membaca WordPress & database generator. Tidak ada perubahan otomatis ke WordPress.
`;

function valueOrUndefined(v) {
  return v === '' || v === undefined ? undefined : v;
}

function printAuditSummary(result) {
  const out = [];
  const t = result.stats.totals;
  out.push('');
  out.push(`=== RINGKASAN AUDIT ${result.batchId}${result.dryRun ? ' (DRY-RUN, tidak ada yang ditulis)' : ''} ===`);
  out.push(`Sumber: ${result.source} | Window: ${result.window.from || '-'} s.d. ${result.window.to || '-'}`);
  for (const s of result.siteStats) {
    const buckets = Object.entries(s.buckets || {}).map(([k, v]) => `${k}=${v}`).join(', ') || '-';
    out.push(`- ${s.siteId}: status=${s.status}, artikel diaudit=${s.articlesAudited}, dilewati=${s.skipped.length}, avg=${s.avgScore ?? '-'}, bucket: ${buckets}${s.error ? `, ERROR: ${s.error}` : ''}`);
    for (const sk of s.skipped.slice(0, 5)) out.push(`    skip #${sk.wpPostId} (${sk.reason})${s.skipped.length > 5 ? ' …' : ''}`);
  }
  out.push(`Total artikel diaudit: ${t.articlesAudited} | rata-rata skor: ${result.stats.avgScore ?? '-'}`);
  out.push(`Bucket: ${Object.entries(t.buckets).map(([k, v]) => `${k}=${v}`).join(' · ') || '-'}`);
  out.push(`Layer 2 (LLM): ok=${t.llm.ok}, gagal=${t.llm.failed}, dilewati=${t.llm.skipped}, panggilan artikel=${t.llm.calls}, biaya=$${Number(t.llm.costUsd || 0).toFixed(4)}${t.llm.estimatedCostUsd ? `, estimasi biaya=$${Number(t.llm.estimatedCostUsd).toFixed(4)}` : ''}`);
  out.push(`Layer 3 performa: ${Object.entries(t.performance || {}).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
  const gsc = t.gsc || { groups: {}, regenerate: {} };
  const gg = gsc.groups || {};
  out.push(`Status index GSC: terindex_atas=${gg.indexed_top || 0}, terindex_bawah=${gg.indexed_bottom || 0}, tidak_terindex=${gg.not_indexed || 0}, belum_diketahui=${gg.unknown || 0} | perlu regenerasi + re-index=${(gsc.regenerate || {}).total || 0} (tidak terindex=${(gsc.regenerate || {}).notIndexed || 0}, terindex bawah=${(gsc.regenerate || {}).bottom || 0})`);
  out.push(`Rekonsiliasi generator: ${Object.entries(t.reconciliation || {}).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
  if (!result.dryRun && result.reports) {
    out.push('Laporan:');
    for (const [k, file] of Object.entries(result.reports.files)) out.push(`- ${k}: ${file}`);
  }
  if (result.errors && result.errors.length) {
    out.push('Error:');
    for (const e of result.errors) out.push(`- ${e.siteId || 'batch'}: ${e.error}`);
  }
  out.push('');
  return out.join('\n');
}

async function cmdAudit(options) {
  const { runAudit } = require('./audit/engine');
  const logger = createLogger({ quiet: Boolean(options.quiet), debug: Boolean(options.verbose) });
  const auditOptions = {
    source: options.source || 'wordpress',
    fixtures: options.fixtures || null,
    sites: options.sites || null,
    sitesConfigPath: options.sitesConfig,
    configPath: options.config,
    dbPath: options.db,
    batchId: options.batchId,
    windowDays: options.windowDays,
    toleranceDays: options.toleranceDays,
    from: options.from || '',
    to: options.to || '',
    allUnaudited: Boolean(options.allUnaudited),
    reAudit: Boolean(options.reAudit),
    dryRun: Boolean(options.dryRun),
    noLlm: Boolean(options.noLlm),
    estimateOnly: Boolean(options.estimateOnly),
    maxLlm: options.maxLlm,
    maxCostUsd: options.maxCostUsd,
    llmDelayMs: options.llmDelayMs,
    promptFile: options.promptFile,
    schemaFile: options.schemaFile,
    llmModel: options.llmModel,
    generatorExport: options.generatorExport,
    liveBase: options.liveBase,
    reportsDir: options.reportsDir,
    skipPerformance: Boolean(options.skipPerformance),
    now: options.now,
    quiet: Boolean(options.quiet),
    verbose: Boolean(options.verbose),
  };
  const result = await runAudit(auditOptions, { logger });
  const text = maskString(printAuditSummary(result));
  process.stdout.write(`${text}\n`);
  return result.errors && result.errors.length ? 1 : 0;
}

function cmdReport(options) {
  if (!options.batch) throw new Error('Gunakan --batch <batch_id>');
  const { writeReports } = require('./reporting/report');
  const config = loadConfig(options.config);
  const db = openAuditDb(options.db);
  try {
    const res = writeReports({ batchId: options.batch, db, config, reportsRoot: options.reportsDir || 'reports' });
    process.stdout.write(maskString(`Laporan batch ${options.batch} ditulis (${res.articlesCount} artikel):\n${Object.entries(res.files).map(([k, f]) => `- ${k}: ${f}`).join('\n')}\n`));
    return 0;
  } finally {
    db.close();
  }
}

async function cmdSyncDb(options) {
  const { openSupabaseDb, syncSqliteToSupabase } = require('./lib/supabaseStore');
  const sqliteDb = openAuditDb(options.db);
  const pgDb = openSupabaseDb();
  try {
    const summary = await syncSqliteToSupabase(sqliteDb, pgDb, {
      batchId: options.batch || null,
      ensureSchema: true,
    });
    process.stdout.write(maskString(
      `Sinkronisasi ke Supabase selesai:\n`
      + `- sites=${summary.sites}, batches=${summary.batches}, articles=${summary.articles}, findings=${summary.findings}\n`
      + `- overlaps=${summary.overlaps}, groups=${summary.groups}, llm_usage=${summary.usage}, recon=${summary.recon}, history=${summary.history}\n`
    ));
    return 0;
  } finally {
    sqliteDb.close();
    await pgDb.close();
  }
}

async function cmdDashboard(options) {
  const { startDashboard } = require('./dashboard/server');
  const port = options.port ?? Number(process.env.DASHBOARD_PORT || process.env.PORT || 4173);
  const host = options.host || process.env.HOST || '127.0.0.1';
  const server = await startDashboard({ port, host, dbPath: options.db, configPath: options.config });
  process.stdout.write(`Dashboard audit berjalan di http://${host}:${server.port} (tekan Ctrl+C untuk berhenti)\n`);
  return null; // tetap berjalan sampai dihentikan
}

function cmdSites(options) {
  const { file, sites } = getConfiguredSites({ sitesConfigPath: options.sitesConfig, enabledOnly: false });
  const lines = [];
  lines.push(`Config situs: ${file || '(tidak ada)'}`);
  if (!sites.length) lines.push('Belum ada situs terdaftar.');
  for (const s of sites) {
    lines.push(`- ${s.id} | ${s.name} | ${s.url} | enabled=${s.enabled} | WP user=${s.username ? 'OK' : 'KOSONG'} | app password=${s.appPassword ? 'OK' : 'KOSONG'} | generatorDb=${s.generatorDbUrl ? 'OK' : '-'} | export=${s.generatorExportFile ? 'OK' : '-'} | gsc=${s.gscSiteUrl ? 'OK' : '-'} | ga4=${s.ga4PropertyId ? 'OK' : '-'}${s.configErrors.length ? ` | catatan: ${s.configErrors.join('; ')}` : ''}`);
  }
  process.stdout.write(`${maskString(lines.join('\n'))}\n`);
  return 0;
}

async function main(argv) {
  loadEnv();
  let options;
  try {
    options = parseArgv(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    return 2;
  }
  const command = options._[0] || (options.help ? 'help' : '');
  if (options.help || command === 'help' || !command) {
    process.stdout.write(USAGE);
    return command ? 0 : (options.help ? 0 : 2);
  }
  try {
    if (command === 'audit') return await cmdAudit(options);
    if (command === 'report') return cmdReport(options);
    if (command === 'sync-db') return await cmdSyncDb(options);
    if (command === 'dashboard') return await cmdDashboard(options);
    if (command === 'sites') return cmdSites(options);
    process.stderr.write(`Perintah tidak dikenal: ${command}\n\n${USAGE}`);
    return 2;
  } catch (err) {
    process.stderr.write(`${maskString(`Error: ${err.message || err}`)}\n`);
    if (options.verbose && err.stack) process.stderr.write(`${maskString(err.stack)}\n`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    if (code !== null && code !== undefined) process.exitCode = code;
  }).catch((err) => {
    process.stderr.write(`${maskString(`Fatal: ${err.message || err}`)}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main, parseArgv, printAuditSummary, USAGE };
