'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseArgv } = require('../src/cli');
const { ROOT, FIXED_NOW, tmpDir, cleanupTempDirs, silentLogger } = require('./helpers/testUtils');

const CLI = path.join(ROOT, 'src', 'cli.js');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'wp');

function runCli(args, env = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 90000,
    env: { ...process.env, ...env },
  });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

let dir;
test.after(() => cleanupTempDirs());

test('parseArgv: tipe flag boolean/list/angka, camelCase, nilai =, dan flag tidak dikenal', () => {
  const o = parseArgv([
    'audit', '--source', 'fixtures', '--fixtures', 'a,b', '--fixtures=c', '--sites', 'site-a,site-b',
    '--re-audit', '--dry-run=false', '--no-llm', '--window-days', '28', '--max-cost-usd=0.5',
    '--batch-id=b-1', '--quiet', '--skip-performance', '--now', FIXED_NOW,
  ]);
  assert.equal(o._[0], 'audit');
  assert.equal(o.source, 'fixtures');
  assert.deepEqual(o.fixtures, ['a', 'b', 'c']);
  assert.deepEqual(o.sites, ['site-a', 'site-b']);
  assert.equal(o.reAudit, true);
  assert.equal(o.dryRun, false, '--dry-run=false dianggap false');
  assert.equal(o.noLlm, true);
  assert.equal(o.windowDays, 28);
  assert.equal(o.maxCostUsd, 0.5);
  assert.equal(o.batchId, 'b-1');
  assert.equal(o.quiet, true);
  assert.equal(o.skipPerformance, true);
  assert.equal(o.now, FIXED_NOW);
  assert.equal('Help' in o, false);

  assert.throws(() => parseArgv(['audit', '--tidak-ada']), /Opsi tidak dikenal: --tidak-ada/);
  assert.throws(() => parseArgv(['audit', '--window-days', 'abc']), /harus berupa angka/);
  const d = parseArgv(['dashboard', '--port', '5000', '--host', '0.0.0.0']);
  assert.equal(d._[0], 'dashboard');
  assert.equal(d.port, 5000);
  assert.equal(d.host, '0.0.0.0');
});

test('CLI audit mode fixtures: exit 0, ringkasan konsisten, DB & 4 laporan tertulis', () => {
  dir = tmpDir('cli');
  const db = path.join(dir, 'cli.db');
  const reports = path.join(dir, 'reports');
  const r = runCli([
    'audit', '--source', 'fixtures', '--fixtures', FIXTURES, '--no-llm', '--skip-performance',
    '--now', FIXED_NOW, '--db', db, '--reports-dir', reports, '--batch-id', 'cli-batch', '--quiet',
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /=== RINGKASAN AUDIT cli-batch ===/);
  assert.match(r.stdout, /Sumber: fixtures \| Window: 2026-11-24 s\.d\. 2026-12-04/);
  assert.match(r.stdout, /- site-a: status=ok, artikel diaudit=8, dilewati=0, avg=81\.9/);
  assert.match(r.stdout, /- site-b: status=ok, artikel diaudit=3, dilewati=0, avg=86/);
  assert.match(r.stdout, /Total artikel diaudit: 11 \| rata-rata skor: 83/);
  assert.match(r.stdout, /CRITICAL FIX=3 · OPTIMIZE \/ UPDATE=3 · MERGE \/ CONSOLIDATE=1 · PRUNE \/ NOINDEX \/ REDIRECT=2 · HEALTHY \/ KEEP=2/);
  assert.match(r.stdout, /Layer 2 \(LLM\): ok=0, gagal=0, dilewati=11/);
  assert.match(r.stdout, /Rekonsiliasi generator: matched=9, finding=2/);
  assert.match(r.stdout, /AUDIT_SUMMARY\.md/);
  assert.equal(fs.existsSync(db), true);
  for (const f of ['AUDIT_SUMMARY.md', 'articles_audit.json', 'articles_audit.csv', 'GENERATOR_FEEDBACK.md']) {
    assert.ok(fs.existsSync(path.join(reports, 'cli-batch', f)), `${f} ditulis`);
  }
  // batch kedua tanpa --re-audit: semua dilewati, exit 0
  const r2 = runCli([
    'audit', '--source', 'fixtures', '--fixtures', FIXTURES, '--no-llm', '--skip-performance',
    '--now', FIXED_NOW, '--db', db, '--reports-dir', reports, '--batch-id', 'cli-batch-2', '--quiet',
  ]);
  assert.equal(r2.code, 0, r2.stderr);
  assert.match(r2.stdout, /Total artikel diaudit: 0 \| rata-rata skor: -/);
  assert.match(r2.stdout, /- site-a: status=ok, artikel diaudit=0, dilewati=8, avg=-/);
  assert.match(r2.stdout, /- site-b: status=ok, artikel diaudit=0, dilewati=3, avg=-/);
  assert.match(r2.stdout, /skip #108 \(already_audited\)/);
});

test('CLI audit --dry-run: exit 0, tidak membuat DB/laporan; error validasi → exit code dan pesan jelas', () => {
  const db = path.join(dir, 'dry', 'audit.db');
  const reports = path.join(dir, 'dry-reports');
  const r = runCli([
    'audit', '--source', 'fixtures', '--fixtures', FIXTURES, '--dry-run', '--no-llm', '--skip-performance',
    '--now', FIXED_NOW, '--db', db, '--reports-dir', reports, '--batch-id', 'cli-dry', '--quiet',
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /DRY-RUN, tidak ada yang ditulis/);
  assert.match(r.stdout, /Total artikel diaudit: 11/);
  assert.equal(fs.existsSync(path.join(dir, 'dry')), false);
  assert.equal(fs.existsSync(reports), false);

  const bad = runCli(['audit', '--tidak-ada']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /Opsi tidak dikenal: --tidak-ada/);

  const badNum = runCli(['audit', '--window-days', 'tiga-puluh']);
  assert.equal(badNum.code, 2);
  assert.match(badNum.stderr, /harus berupa angka/);

  const noFilter = runCli([
    'audit', '--source', 'fixtures', '--fixtures', FIXTURES, '--sites', 'site-tidak-ada', '--no-llm',
    '--skip-performance', '--now', FIXED_NOW, '--db', path.join(dir, 'none.db'), '--reports-dir', path.join(dir, 'none-out'), '--quiet',
  ]);
  assert.equal(noFilter.code, 1, 'error level batch → exit 1');
  assert.match(noFilter.stderr, /Tidak ada fixture situs yang cocok/);
});

test('CLI report menulis ulang laporan batch yang ada; batch tidak dikenal → exit 1', () => {
  const reports2 = path.join(dir, 'reports-again');
  const ok = runCli([
    'report', '--batch', 'cli-batch', '--db', path.join(dir, 'cli.db'), '--reports-dir', reports2,
  ]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /Laporan batch cli-batch ditulis \(11 artikel\)/);
  assert.ok(fs.existsSync(path.join(reports2, 'cli-batch', 'articles_audit.json')));
  assert.ok(fs.existsSync(path.join(reports2, 'cli-batch', 'AUDIT_SUMMARY.md')));

  const missing = runCli(['report', '--batch', 'tidak-ada', '--db', path.join(dir, 'cli.db'), '--reports-dir', reports2]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /tidak ditemukan|tidak dikenal/i);

  const noBatch = runCli(['report', '--db', path.join(dir, 'cli.db')]);
  assert.equal(noBatch.code, 1);
  assert.match(noBatch.stderr, /--batch/);
});

test('CLI sites: menampilkan site dari config dan status env OK/KOSONG tanpa membocorkan nilai secret', () => {
  const cfg = path.join(dir, 'sites-test.json');
  fs.writeFileSync(cfg, JSON.stringify({
    sites: [
      {
        id: 'demo', name: 'Demo Secret Site', url: 'https://demo.example', sourceLabel: 'gen-x',
        usernameEnv: 'TEST_WP_USER_X', appPasswordEnv: 'TEST_WP_PASS_X', generatorDbEnv: 'TEST_GEN_DB_X', enabled: false,
      },
      {
        id: 'kosong', name: 'Tanpa Kredensial', url: 'https://kosong.example', usernameEnv: 'TEST_WP_USER_KOSONG',
        appPasswordEnv: 'TEST_WP_PASS_KOSONG', enabled: false,
      },
    ],
  }), 'utf8');
  const secretUser = 'user-rahasia-ABC123';
  const secretPass = 'pass-rahasia-XYZ789';
  const secretDb = 'postgres://admin:sangat-rahasia@db.internal:5432/generator';
  const r = runCli(['sites', '--sites-config', cfg], {
    TEST_WP_USER_X: secretUser, TEST_WP_PASS_X: secretPass, TEST_GEN_DB_X: secretDb,
    TEST_WP_USER_KOSONG: '', TEST_WP_PASS_KOSONG: '',
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Config situs: .*sites-test\.json/);
  assert.match(r.stdout, /- demo \| Demo Secret Site \| https:\/\/demo\.example \| enabled=false \| WP user=OK \| app password=OK \| generatorDb=OK/);
  assert.match(r.stdout, /- kosong \| Tanpa Kredensial \| https:\/\/kosong\.example \| enabled=false \| WP user=KOSONG \| app password=KOSONG/);
  const all = `${r.stdout}\n${r.stderr}`;
  for (const secret of [secretUser, secretPass, 'sangat-rahasia', 'postgres://']) {
    assert.equal(all.includes(secret), false, `nilai secret '${secret}' tidak boleh muncul di output`);
  }
});

test('CLI help & perintah tidak dikenal', () => {
  const help = runCli(['--help']);
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /node src\/cli\.js audit \[opsi\]/);
  assert.match(help.stdout, /--all-unaudited/);
  assert.match(help.stdout, /--re-audit/);
  assert.match(help.stdout, /--estimate-only/);
  assert.match(help.stdout, /Tidak ada perubahan otomatis ke WordPress/);
  const unknown = runCli(['terbang']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Perintah tidak dikenal: terbang/);
});

test('audit via CLI dengan LLM --estimate-only tidak memanggil jaringan dan melaporkan estimasi biaya', () => {
  // Tanpa GEMINI_API_KEY dan tanpa jaringan: estimate-only tetap jalan karena tidak memanggil API.
  const db = path.join(dir, 'est.db');
  const reports = path.join(dir, 'est-reports');
  const r = runCli(
    [
      'audit', '--source', 'fixtures', '--fixtures', FIXTURES, '--estimate-only', '--skip-performance',
      '--now', FIXED_NOW, '--db', db, '--reports-dir', reports, '--batch-id', 'cli-est', '--quiet',
    ],
    { GEMINI_API_KEY: '' }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Layer 2 \(LLM\): ok=0, gagal=0, dilewati=11, panggilan artikel=0, biaya=\$0\.0000, estimasi biaya=\$0\.\d{4}/);
  const json = JSON.parse(fs.readFileSync(path.join(reports, 'cli-est', 'articles_audit.json'), 'utf8'));
  assert.equal(json.llmUsage.length, 0, 'tidak ada usage panggilan LLM nyata');
  assert.equal(json.batch.stats.totals.llm.ok, 0);
  assert.ok(json.batch.stats.totals.llm.estimatedCostUsd > 0, 'estimasi biaya tercatat di totals laporan');
  assert.equal(json.articles.every((a) => a.layer2 && a.layer2.status === 'skipped' && /estimasi/i.test(a.layer2.error) && a.layer2.usage.estimated === true), true);
  assert.equal(json.articles.every((a) => a.scores.total === 100 || a.scores.total > 0), true, 'skor tetap dihitung dari Layer 1 (estimasi tidak mengubah skor)');
  assert.equal(fs.existsSync(db), true);
});
