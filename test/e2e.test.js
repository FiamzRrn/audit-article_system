'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runAudit } = require('../src/audit/engine');
const {
  FIXED_NOW, tmpDir, cleanupTempDirs, loadConfig, buildFixtures, baseAuditOptions, silentLogger, mockGeminiClient, geminiSuccess, validLayer2Data,
} = require('./helpers/testUtils');

const config = loadConfig();
const FIXED_NOW_MS = new Date(FIXED_NOW).getTime();
const SITE_A_IDS = [101, 102, 103, 104, 105, 106, 107, 108];

let dir;
let main;
let fx;

function audit(opts = {}, deps = {}) {
  return runAudit(baseAuditOptions(dir, opts), { config, logger: silentLogger(), ...deps });
}

function closeRes(res) {
  try { res?._db?.close(); } catch { /* ignore */ }
}

function byKey(results) {
  const map = new Map();
  for (const r of results) map.set(`${r.siteId}:${r.wpPostId}`, r);
  return map;
}

function one(results, siteId, wpPostId) {
  const r = results.find((x) => x.siteId === siteId && x.wpPostId === wpPostId);
  assert.ok(r, `hasil untuk ${siteId} #${wpPostId} harus ada`);
  return r;
}

function failedIds(r) {
  return r.layer1.checks.filter((c) => c.applicable && c.passed === false).map((c) => c.id).sort();
}

test.before(async () => {
  dir = tmpDir('e2e');
  fx = buildFixtures(dir);
  main = await audit({ dbPath: path.join(dir, 'main.db'), reportsDir: path.join(dir, 'out') });
});

test.after(() => {
  closeRes(main);
  cleanupTempDirs();
});

// --------------------------------------------------------------------------- batch utama

test('batch utama: 11 artikel dari 2 situs, statistik totals/situs, laporan, dan DB konsisten', () => {
  assert.equal(main.batchId, 'test-batch');
  assert.equal(main.dryRun, false);
  assert.equal(main.source, 'fixtures');
  assert.equal(main.batchStatus, 'completed');
  assert.deepEqual(main.errors, []);
  assert.equal(main.results.length, 11);
  assert.deepEqual(main.skipped, []);
  assert.equal(main.window.from, '2026-11-24');
  assert.equal(main.window.to, '2026-12-04');

  const t = main.stats.totals;
  assert.equal(t.articlesAudited, 11);
  assert.equal(t.articlesFromSource, 11);
  assert.equal(t.skipped, 0);
  assert.equal(t.avgScore, 83);
  assert.equal(main.stats.avgScore, 83);
  assert.deepEqual(t.buckets, {
    'CRITICAL FIX': 3, 'MERGE / CONSOLIDATE': 1, 'PRUNE / NOINDEX / REDIRECT': 2, 'OPTIMIZE / UPDATE': 3, 'HEALTHY / KEEP': 2,
  });
  assert.deepEqual(t.llm, { ok: 0, failed: 0, skipped: 11, calls: 0, costUsd: 0, estimatedCostUsd: 0 });
  assert.deepEqual(t.performance, { skipped: 11 });
  assert.deepEqual(t.reconciliation, { matched: 9, finding: 2 });
  assert.deepEqual(main.llm, { calls: 0, costUsd: 0, estimatedCostUsd: 0, model: 'gemini-3.5-flash-lite', promptVersion: '1.0.0' });

  // Site stats
  assert.equal(main.siteStats.length, 2);
  const sa = main.siteStats.find((s) => s.siteId === 'site-a');
  const sb = main.siteStats.find((s) => s.siteId === 'site-b');
  assert.equal(sa.status, 'ok');
  assert.equal(sa.articlesFromSource, 8);
  assert.equal(sa.articlesAudited, 8);
  assert.equal(sa.avgScore, 81.9);
  assert.deepEqual(sa.window, {
    mode: 'window', from: '2026-11-24', to: '2026-12-04', today: '2026-12-29', label: 'Publish 2026-11-24 s.d. 2026-12-04 (umur 25–35 hari)',
  });
  assert.deepEqual(sa.reconciliation.summary, { matched: 7, mismatch: 0, ghost_in_generator: 1, orphan_in_wordpress: 1, outsideWindow: 0 });
  assert.equal(sa.reconciliation.findings, 2);
  assert.equal(sa.performance.status, 'skipped');
  assert.equal(sb.status, 'ok');
  assert.equal(sb.articlesAudited, 3);
  assert.equal(sb.avgScore, 86);
  assert.deepEqual(sb.reconciliation.summary, { matched: 2, mismatch: 1, ghost_in_generator: 0, orphan_in_wordpress: 0, outsideWindow: 0 });
  assert.equal(sb.reconciliation.findings, 1);

  // Laporan batch utama
  const outDir = path.join(dir, 'out', 'test-batch');
  assert.equal(main.reports.outDir, outDir);
  for (const f of ['AUDIT_SUMMARY.md', 'articles_audit.json', 'articles_audit.csv', 'GENERATOR_FEEDBACK.md']) {
    assert.ok(fs.existsSync(path.join(outDir, f)), `${f} ada`);
  }

  // Isi database
  const db = main._db;
  assert.equal(db.get('SELECT status, cost_usd FROM audit_batches WHERE batch_id = ?', ['test-batch']).status, 'completed');
  assert.equal(db.all('SELECT * FROM audited_articles WHERE batch_id = ?', ['test-batch']).length, 11);
  assert.equal(db.all('SELECT * FROM audit_history WHERE batch_id = ?', ['test-batch']).length, 11);
  assert.equal(db.all('SELECT * FROM audit_overlap WHERE batch_id = ?', ['test-batch']).length, 1);
  assert.equal(db.all('SELECT * FROM reconciliation_findings WHERE batch_id = ?', ['test-batch']).length, 3);
  assert.equal(db.all('SELECT * FROM llm_usage WHERE batch_id = ?', ['test-batch']).length, 0);
  const bucketGroups = db.all("SELECT group_key, site_id FROM audit_groups WHERE batch_id = ? AND group_type = 'bucket'", ['test-batch']);
  assert.equal(bucketGroups.length, 8, '5 bucket site-a + 3 bucket site-b (hanya bucket terisi)');
  assert.equal(new Set(bucketGroups.map((g) => g.group_key)).size, 5, 'lima jenis bucket');
  const findings = db.get('SELECT COUNT(*) AS n FROM audit_findings WHERE batch_id = ?', ['test-batch']).n;
  assert.ok(findings > 150, `temuan Layer 1 tersimpan: ${findings}`);
  const failedFindings = db.all("SELECT * FROM audit_findings WHERE batch_id = ? AND passed = 0 AND layer = 1", ['test-batch']);
  assert.ok(failedFindings.some((f) => f.wp_post_id === 103 && f.check_id === 'no_ai_artifacts' && f.severity === 'critical'));
  // tidak ada temuan untuk check not-applicable (mis. http_status_ok pada artikel normal tetap applicable & lolos)
  assert.ok(failedFindings.every((f) => f.site_id && f.wp_post_id > 0));
  // audit_groups taxonomy_flag
  const taxFlags = db.all("SELECT group_label, count FROM audit_groups WHERE batch_id = ? AND group_type = 'taxonomy_flag' ORDER BY group_label", ['test-batch']);
  assert.deepEqual(taxFlags.map((g) => g.group_label).sort(), ['inconsistent_category', 'overweight_category', 'overweight_tag']);
});

test('site-a: #101 sehat sempurna, #102 thin→PRUNE, #103 artefak AI→CRITICAL P0 high', () => {
  const siteA = main.results.filter((r) => r.siteId === 'site-a');
  assert.deepEqual(siteA.map((r) => r.wpPostId).sort((a, b) => a - b), SITE_A_IDS);
  // urutan hasil mengikuti urutan post dari sumber (tanggal publish menaik)
  assert.deepEqual(siteA.map((r) => r.wpPostId), [108, 107, 106, 105, 104, 103, 102, 101]);
  for (const r of siteA) {
    assert.equal(r.performanceStatus, 'skipped');
    assert.equal(r.layer2.status, 'skipped');
    assert.equal(r.layer2.error, 'Dinonaktifkan oleh --no-llm');
    assert.equal(r.llmStatus, 'skipped');
    assert.equal(r.reconciliation.status === 'matched' || r.reconciliation.status === 'finding', true);
  }

  const r101 = one(main.results, 'site-a', 101);
  assert.equal(r101.totalScore, 100);
  assert.equal(r101.bucket, 'HEALTHY / KEEP');
  assert.equal(r101.actionBucket, 'HEALTHY / KEEP');
  assert.equal(r101.priority, 'P3');
  assert.equal(r101.effort, 'low');
  assert.deepEqual(failedIds(r101), []);
  assert.deepEqual(r101.scores.areas, { technical: 100, onPage: 100, content: 100, geo: 100, cluster: 100 });
  assert.equal(r101.keyword, 'konsultan seo jakarta');
  assert.equal(r101.wordCount, 700);
  assert.equal(r101.reconciliation.status, 'matched');
  assert.equal(r101.reconciliation.generatorArticleId, 7101);
  assert.equal(r101.canonicalTarget, null);
  assert.equal(r101.overlapMax, 0);

  const r102 = one(main.results, 'site-a', 102);
  assert.equal(r102.actionBucket, 'PRUNE / NOINDEX / REDIRECT');
  assert.equal(r102.priority, 'P1');
  assert.equal(r102.effort, 'low');
  assert.ok(r102.wordCount < 600, `#102 hanya ${r102.wordCount} kata`);
  const f102 = failedIds(r102);
  for (const id of ['word_count_ok', 'word_count_recommended', 'faq_visible', 'faq_section', 'question_headings', 'has_list_or_table', 'entity_definition', 'citable_data', 'structured_data_faq', 'structured_data_breadcrumb', 'keyword_in_h2', 'internal_links_min', 'external_links_min', 'no_orphan_page', 'cluster_size_ok']) {
    assert.ok(f102.includes(id), `#102 gagal ${id}`);
  }
  assert.equal(r102.layer1.components.content.failedCount > 0, true);
  assert.equal(r102.reconciliation.status, 'matched');

  const r103 = one(main.results, 'site-a', 103);
  assert.equal(r103.actionBucket, 'CRITICAL FIX');
  assert.equal(r103.priority, 'P0');
  assert.equal(r103.effort, 'high', '≥ 2 critical gagal → effort high');
  const f103 = failedIds(r103);
  for (const id of ['no_ai_artifacts', 'no_raw_markdown', 'internal_links_valid', 'keyword_in_h2', 'no_orphan_page', 'word_count_ok', 'word_count_recommended', 'citable_data', 'cluster_size_ok']) {
    assert.ok(f103.includes(id), `#103 gagal ${id}`);
  }
  assert.equal(f103.includes('no_placeholders'), false);
  const critical = r103.layer1.checks.filter((c) => c.applicable && c.passed === false && c.critical).map((c) => c.id).sort();
  assert.ok(critical.length >= 3, `critical gagal: ${critical.join(',')}`);
  for (const id of ['no_ai_artifacts', 'no_raw_markdown', 'internal_links_valid']) assert.ok(critical.includes(id));
  assert.equal(critical.length, 3, 'tiga temuan critical: artefak AI, markdown mentah, link internal rusak');
  assert.equal(r103.layer1.checks.find((c) => c.id === 'internal_links_valid').critical, true);
  assert.ok(r103.totalScore < 85, `skor #103 ${r103.totalScore}`);
  assert.equal(r103.overlapMax, 0);
  assert.ok(r103.topIssues[0].message.includes('Critical:'), 'isu critical tampil paling atas');
  assert.ok(Array.isArray(r103.recommendations) && r103.recommendations.length > 0);

  const r106 = one(main.results, 'site-a', 106);
  assert.equal(r106.actionBucket, 'OPTIMIZE / UPDATE');
  assert.equal(r106.priority, 'P2');
  assert.equal(r106.effort, 'medium', 'ada temuan high → effort medium');
  const f106 = failedIds(r106);
  assert.ok(f106.includes('meta_desc_present'));
  assert.ok(f106.includes('images_alt_complete'));
  assert.ok(f106.includes('og_complete'));
  assert.ok(f106.includes('faq_visible'));
  assert.ok(f106.includes('faq_section'));
  assert.ok(f106.includes('structured_data_faq'));
  assert.ok(f106.includes('cluster_size_ok'));
  assert.equal(f106.includes('meta_desc_length'), false, 'meta description kosong → check panjang tidak berlaku');
  assert.equal(r106.totalScore, 88.8);
  assert.match(r106.metaDescription, /^$/);
});

test('site-a: #104 kanonik OPTIMIZE P2 low, #105 MERGE P1 medium, #107 orphan+single H1, #108 live 404', () => {
  const r104 = one(main.results, 'site-a', 104);
  const r105 = one(main.results, 'site-a', 105);
  assert.equal(r104.actionBucket, 'OPTIMIZE / UPDATE');
  assert.equal(r104.priority, 'P2');
  assert.equal(r104.effort, 'low');
  assert.equal(r104.canonicalRole, 'canonical_target');
  assert.equal(r104.canonicalTarget, null);
  assert.equal(r104.totalScore, 97.5);
  assert.equal(r104.overlapMax, 0.7254);
  assert.equal(r104.overlapKind, 'keyword_cannibalization');
  assert.ok(failedIds(r104).includes('no_cannibalization'));
  assert.equal(r104.scores.detail.cluster.layer1 < 100, true);
  assert.equal(r104.layer1.checks.find((c) => c.id === 'no_cannibalization').message.includes('#105'), true);
  assert.ok(r104.reasons.some((x) => /Artikel kanonik untuk penggabungan #105/.test(x)));

  assert.equal(r105.actionBucket, 'MERGE / CONSOLIDATE');
  assert.equal(r105.priority, 'P1');
  assert.equal(r105.effort, 'medium');
  assert.equal(r105.canonicalTarget, 104);
  assert.equal(r105.canonicalRole || null, null);
  assert.equal(r105.totalScore, 96.4);
  assert.equal(r105.overlapMax, 0.7254);
  assert.deepEqual(r105.mergeInfo, { target: 104, overall: 0.7254, kind: 'keyword_cannibalization' });
  assert.equal(r105.scores.mergeInfo.target, 104);
  assert.match(r105.reasons[0], /^Digabung ke artikel #104 \(Jasa SEO Jakarta Profesional untuk Bisnis Anda\): kemiripan 73% \(keyword_cannibalization\)/);
  assert.ok(failedIds(r105).includes('no_cannibalization'));
  assert.ok(failedIds(r105).includes('no_orphan_page'));
  assert.equal(r105.keyword, 'jasa seo jakarta');
  assert.equal(r104.keyword, 'jasa seo jakarta');

  const r107 = one(main.results, 'site-a', 107);
  assert.equal(r107.actionBucket, 'CRITICAL FIX');
  assert.equal(r107.priority, 'P0');
  assert.equal(r107.effort, 'medium', 'hanya 1 critical gagal → effort medium');
  assert.equal(r107.totalScore, 93.6);
  const crit107 = r107.layer1.checks.filter((c) => c.applicable && c.passed === false && c.critical).map((c) => c.id);
  assert.deepEqual(crit107, ['single_h1']);
  assert.match(r107.layer1.checks.find((c) => c.id === 'single_h1').message, /0 H1/);
  assert.equal(r107.reconciliation.status, 'finding');
  assert.deepEqual(r107.reconciliation.kinds, ['orphan_in_wordpress']);
  assert.equal(r107.reconciliation.generatorArticleId, null);
  assert.match(r107.reconciliation.detail, /tidak ada baris yang cocok/);

  const r108 = one(main.results, 'site-a', 108);
  assert.equal(r108.actionBucket, 'CRITICAL FIX');
  assert.equal(r108.priority, 'P0');
  assert.equal(r108.effort, 'medium');
  assert.equal(r108.totalScore, 33.7);
  const crit108 = r108.layer1.checks.filter((c) => c.applicable && c.passed === false && c.critical).map((c) => c.id);
  assert.deepEqual(crit108, ['http_status_ok']);
  const httpCheck = r108.layer1.checks.find((c) => c.id === 'http_status_ok');
  assert.match(httpCheck.message, /HTTP 404/);
  assert.equal(r108.layer1.checks.find((c) => c.id === 'word_count_ok').passed, false, 'halaman 404 → word count 0');
  assert.equal(r108.layer1.checks.find((c) => c.id === 'answer_first').applicable, false);
  assert.equal(r108.reconciliation.status, 'matched', 'post ada di WP & generator walau halaman live 404');
});

test('site-b: #201 HEALTHY, #202 thin PRUNE, #203 OPTIMIZE P2 dengan mismatch; tiga temuan rekonsiliasi lengkap', () => {
  const siteB = main.results.filter((r) => r.siteId === 'site-b');
  assert.deepEqual(siteB.map((r) => r.wpPostId).sort((a, b) => a - b), [201, 202, 203]);

  const r201 = one(main.results, 'site-b', 201);
  assert.equal(r201.actionBucket, 'HEALTHY / KEEP');
  assert.equal(r201.priority, 'P3');
  assert.equal(r201.totalScore, 96.2);
  assert.deepEqual(failedIds(r201), ['word_count_recommended'], 'hanya gagal rekomendasi panjang (low)');
  assert.equal(r201.keyword, 'digital marketing agency');
  assert.equal(r201.reconciliation.status, 'matched');
  assert.equal(r201.reconciliation.generatorArticleId, 7201);

  const r202 = one(main.results, 'site-b', 202);
  assert.equal(r202.actionBucket, 'PRUNE / NOINDEX / REDIRECT');
  assert.equal(r202.priority, 'P1');
  assert.equal(r202.effort, 'low');
  assert.ok(r202.wordCount < 600, `#202 hanya ${r202.wordCount} kata`);
  const f202 = failedIds(r202);
  for (const id of ['word_count_ok', 'keyword_density_ok', 'keyword_in_h2']) assert.ok(f202.includes(id), `#202 gagal ${id}`);

  const r203 = one(main.results, 'site-b', 203);
  assert.equal(r203.actionBucket, 'OPTIMIZE / UPDATE');
  assert.equal(r203.priority, 'P2');
  assert.equal(r203.effort, 'low');
  assert.equal(r203.totalScore, 93.8);
  assert.ok(failedIds(r203).includes('no_orphan_page'));
  assert.ok(failedIds(r203).includes('entity_definition'));
  assert.equal(r203.keyword, 'harga digital marketing');
  assert.equal(r203.reconciliation.status, 'finding');
  assert.deepEqual(r203.reconciliation.kinds, ['mismatch']);
  assert.equal(r203.reconciliation.generatorArticleId, 7203);
  assert.match(r203.reconciliation.detail, /Slug generator 'harga-jasa-digital-marketing' berbeda dengan slug WordPress 'harga-digital-marketing-umkm'/);

  // Temuan rekonsiliasi per situs
  const saRecon = main.siteStats.find((s) => s.siteId === 'site-a').reconciliation;
  assert.equal(saRecon.status, 'ok');
  assert.equal(saRecon.source, 'export');
  assert.equal(main.results.find((r) => r.wpPostId === 108).reconciliation.status, 'matched');
});

// --------------------------------------------------------------------------- idempotensi, re-audit, dry-run

test('idempotensi: batch kedua pada DB yang sama melewati 11 artikel (already_audited), 0 diaudit', async () => {
  const before = main._db.get('SELECT COUNT(*) AS n FROM audited_articles').n;
  const second = await audit({ dbPath: path.join(dir, 'main.db'), reportsDir: path.join(dir, 'out'), batchId: 'test-batch-2' });
  try {
    assert.equal(second.batchStatus, 'completed');
    assert.equal(second.results.length, 0);
    assert.equal(second.stats.totals.articlesAudited, 0);
    assert.equal(second.stats.totals.skipped, 11);
    assert.equal(second.stats.totals.articlesFromSource, 11);
    assert.equal(second.skipped.length, 11);
    assert.equal(second.skipped.every((s) => s.reason === 'already_audited'), true);
    assert.deepEqual(second.skipped.map((s) => s.wpPostId).sort((a, b) => a - b), [101, 102, 103, 104, 105, 106, 107, 108, 201, 202, 203]);
    assert.equal(second._db.get('SELECT COUNT(*) AS n FROM audited_articles').n, before, 'tidak ada baris baru');
    assert.equal(second._db.get("SELECT COUNT(*) AS n FROM audited_articles WHERE batch_id = 'test-batch-2'").n, 0);
    const t = second.stats.totals;
    assert.equal(t.llm.skipped, 0, 'tidak ada artikel diproses → tidak ada status LLM');
    assert.equal(second.stats.sites.every((s) => s.status === 'ok' && s.articlesAudited === 0 && s.skipped.length > 0), true);
    // Laporan batch kosong tetap dibuat
    const outDir = path.join(dir, 'out', 'test-batch-2');
    assert.ok(fs.existsSync(path.join(outDir, 'AUDIT_SUMMARY.md')));
    const json = JSON.parse(fs.readFileSync(path.join(outDir, 'articles_audit.json'), 'utf8'));
    assert.equal(json.articles.length, 0);
    assert.equal(json.totals.articles, 0);
    assert.match(fs.readFileSync(path.join(outDir, 'AUDIT_SUMMARY.md'), 'utf8'), /Artikel diaudit\*\*: 0 dari 0 situs/);
    const csv = fs.readFileSync(path.join(outDir, 'articles_audit.csv'), 'utf8');
    assert.equal(csv.trim().split('\r\n').length, 1, 'CSV hanya header');
  } finally { closeRes(second); }
});

test('--re-audit: 11 artikel diaudit ulang di batch baru + riwayat perbandingan terisi', async () => {
  const re = await audit({ dbPath: path.join(dir, 'main.db'), reportsDir: path.join(dir, 'out'), batchId: 'test-batch-re', reAudit: true });
  try {
    assert.equal(re.results.length, 11);
    assert.equal(re.stats.totals.skipped, 0);
    assert.equal(re.stats.totals.articlesAudited, 11);
    assert.equal(re.skipped.length, 0);
    assert.equal(re._db.get("SELECT COUNT(*) AS n FROM audited_articles WHERE batch_id = 'test-batch-re'").n, 11);
    assert.equal(re._db.get('SELECT COUNT(*) AS n FROM audit_history').n, 22, 'riwayat batch utama + re-audit');
    const r101 = one(re.results, 'site-a', 101);
    assert.equal(r101.totalScore, 100);
    assert.deepEqual(r101.comparison.previousBatchId, 'test-batch');
    assert.equal(r101.comparison.previousScore, 100);
    assert.equal(r101.comparison.previousBucket, 'HEALTHY / KEEP');
    assert.equal(r101.comparison.scoreDelta, 0);
    assert.equal(r101.comparison.bucketChanged, false);
    const r105 = one(re.results, 'site-a', 105);
    assert.equal(r105.comparison.previousBucket, 'MERGE / CONSOLIDATE');
    assert.equal(r105.comparison.bucketChanged, false);
    assert.equal(r105.actionBucket, 'MERGE / CONSOLIDATE');
    assert.equal(r105.canonicalTarget, 104);
    // batch lama tidak tersentuh
    assert.equal(re._db.get("SELECT COUNT(*) AS n FROM audited_articles WHERE batch_id = 'test-batch'").n, 11);
    // perbandingan ikut tersimpan di laporan JSON batch re-audit
    const json = JSON.parse(fs.readFileSync(path.join(dir, 'out', 'test-batch-re', 'articles_audit.json'), 'utf8'));
    const j101 = json.articles.find((a) => a.siteId === 'site-a' && a.wpPostId === 101);
    assert.equal(j101.comparison.previousBatchId, 'test-batch');
  } finally { closeRes(re); }
});

test('--dry-run: tidak menulis DB/laporan apa pun, tidak memanggil LLM, dan tidak mengubah DB yang sudah ada', async () => {
  const dryDb = path.join(dir, 'dry', 'audit.db');
  const dryReports = path.join(dir, 'dry-reports');
  const client = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  let fetchCalls = 0;
  const dry = await audit(
    { dbPath: dryDb, reportsDir: dryReports, batchId: 'dry-fresh', dryRun: true, noLlm: false, skipPerformance: false },
    { geminiClient: client, fetchImpl: async () => { fetchCalls++; throw new Error('tidak boleh ada panggilan jaringan saat dry-run'); } }
  );
  try {
    assert.equal(dry.dryRun, true);
    assert.equal(dry.batchStatus, 'completed');
    assert.equal(dry.results.length, 11, 'audit tetap dihitung di memori');
    assert.equal(byKey(dry.results).get('site-a:105').actionBucket, 'MERGE / CONSOLIDATE');
    assert.equal(byKey(dry.results).get('site-a:101').totalScore, 100);
    assert.equal(dry._db, null);
    assert.equal(fs.existsSync(dryDb), false, 'file DB tidak dibuat');
    assert.equal(fs.existsSync(path.dirname(dryDb)), false, 'folder DB tidak dibuat');
    assert.equal(fs.existsSync(dryReports), false, 'folder laporan tidak dibuat');
    assert.equal(dry.reports, null);
    assert.equal(client.calls.length, 0, 'LLM tidak dipanggil');
    assert.equal(fetchCalls, 0, 'tidak ada request jaringan');
    assert.equal(dry.results.every((r) => r.layer2.status === 'skipped' && r.layer2.error === 'Dry-run: panggilan LLM tidak dilakukan'), true);
    // Dry-run tidak memanggil jaringan, tetapi data GSC palsu dari performance.json fixture
    // tetap dipakai untuk mengelompokkan artikel (terindex atas/bawah/tidak terindex).
    assert.equal(dry.results.every((r) => r.performanceStatus === 'ok' || r.performanceStatus === 'not_connected'), true);
    assert.equal(dry.siteStats.every((s) => s.performance.status === 'ok' && s.performance.source === 'fixture'), true);
    assert.deepEqual(dry.stats.totals.gsc.groups, { indexed_top: 3, indexed_bottom: 4, not_indexed: 3, unknown: 1 });
  } finally { closeRes(dry); }

  // Dry-run pada DB yang sudah ada: read-only, tidak menambah batch/baris
  const dbPath = path.join(dir, 'main.db');
  const beforeBatches = main._db.get('SELECT COUNT(*) AS n FROM audit_batches').n;
  const beforeRows = main._db.get('SELECT COUNT(*) AS n FROM audited_articles').n;
  const dry2 = await audit({ dbPath, reportsDir: path.join(dir, 'out'), batchId: 'dry-existing', dryRun: true, reAudit: true });
  try {
    assert.equal(dry2.results.length, 11);
    assert.ok(byKey(dry2.results).get('site-a:101').comparison, 'perbandingan dibaca dari DB read-only');
    assert.equal(dry2.results.find((r) => r.wpPostId === 101 && r.siteId === 'site-a').comparison.previousBatchId, 'test-batch-re');
    assert.equal(fs.existsSync(path.join(dir, 'out', 'dry-existing')), false);
  } finally { closeRes(dry2); }
  // buka koneksi read-only baru untuk memastikan tidak ada perubahan
  const { DatabaseSync } = require('node:sqlite');
  const check = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM audit_batches').get().n, beforeBatches);
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM audited_articles').get().n, beforeRows);
  assert.equal(check.prepare("SELECT COUNT(*) AS n FROM audit_batches WHERE batch_id = 'dry-existing'").get().n, 0);
  check.close();
});

// --------------------------------------------------------------------------- filter situs & fixtures

test('--sites site-b hanya mengaudit 3 artikel; --fixtures satu folder situs & parent dir keduanya bekerja', async () => {
  const res = await audit({ dbPath: path.join(dir, 'sites.db'), reportsDir: path.join(dir, 'out'), batchId: 'only-b', sites: ['site-b'] });
  try {
    assert.equal(res.results.length, 3);
    assert.equal(res.siteStats.length, 1);
    assert.equal(res.siteStats[0].siteId, 'site-b');
    assert.equal(res.results.every((r) => r.siteId === 'site-b'), true);
    assert.equal(res.stats.totals.articlesFromSource, 3);
    assert.equal(res.window.from, '2026-11-24');
    assert.equal(res.window.to, '2026-12-04');
  } finally { closeRes(res); }

  // --fixtures menunjuk folder satu situs (site-a)
  const single = await audit({ dbPath: path.join(dir, 'single.db'), reportsDir: path.join(dir, 'out'), batchId: 'single-a', fixtures: path.join(dir, 'site-a') });
  try {
    assert.equal(single.results.length, 8);
    assert.equal(single.siteStats.length, 1);
    assert.equal(single.siteStats[0].siteId, 'site-a');
    assert.equal(single.results.every((r) => r.siteId === 'site-a'), true);
    assert.equal(single.stats.totals.articlesAudited, 8);
    assert.equal(single.stats.totals.skipped, 0);
    assert.equal(single.stats.totals.buckets['CRITICAL FIX'], 3);
  } finally { closeRes(single); }

  // --fixtures berupa array folder situs
  const arr = await audit({ dbPath: path.join(dir, 'arr.db'), reportsDir: path.join(dir, 'out'), batchId: 'arr', fixtures: [path.join(dir, 'site-a'), path.join(dir, 'site-b')] });
  try {
    assert.equal(arr.results.length, 11);
    assert.deepEqual(arr.siteStats.map((s) => s.siteId).sort(), ['site-a', 'site-b']);
  } finally { closeRes(arr); }

  // filter --sites yang tidak cocok → error jelas, batch gagal rapi (tanpa crash)
  await assert.rejects(
    () => audit({ dbPath: path.join(dir, 'none.db'), reportsDir: path.join(dir, 'out'), batchId: 'none', sites: ['site-z'] }),
    /Tidak ada fixture situs yang cocok dengan filter --sites/
  );
});

test('--sites site-a di mode fixtures: 8 artikel; folder fixtures tidak dikenal → error jelas', async () => {
  const res = await audit({ dbPath: path.join(dir, 'a-only.db'), reportsDir: path.join(dir, 'out'), batchId: 'only-a', sites: ['site-a'] });
  try {
    assert.equal(res.results.length, 8);
    assert.deepEqual(res.siteStats.map((s) => s.siteId), ['site-a']);
  } finally { closeRes(res); }
  await assert.rejects(
    () => audit({ dbPath: path.join(dir, 'x.db'), fixtures: path.join(dir, 'tidak-ada') }),
    /Folder fixture tidak ditemukan/
  );
});

// --------------------------------------------------------------------------- variasi window

test('window: --window-days 32 --tolerance-days 2 → umur 30–34 hari (4 artikel site-a), --window-days 28 --tolerance-days 0 → 1 artikel', async () => {
  const wide = await audit({ dbPath: path.join(dir, 'win1.db'), reportsDir: path.join(dir, 'out'), batchId: 'win-32-2', windowDays: 32, toleranceDays: 2 });
  try {
    assert.equal(wide.siteStats.find((s) => s.siteId === 'site-a').window.from, '2026-11-25');
    assert.equal(wide.siteStats.find((s) => s.siteId === 'site-a').window.to, '2026-11-29');
    assert.match(wide.siteStats.find((s) => s.siteId === 'site-a').window.label, /umur 30–34 hari/);
    assert.deepEqual(wide.results.map((r) => r.wpPostId).sort((a, b) => a - b), [105, 106, 107, 108]);
    assert.equal(wide.siteStats.find((s) => s.siteId === 'site-b').articlesAudited, 0);
    assert.equal(wide.siteStats.find((s) => s.siteId === 'site-b').articlesFromSource, 0);
    // #105 tetap MERGE meski hanya sebagian artikel window yang dianalisis? #104 tidak ada → tidak ada pasangan kanibal
    const r105 = one(wide.results, 'site-a', 105);
    assert.notEqual(r105.actionBucket, 'MERGE / CONSOLIDATE', 'tanpa #104 di window, #105 tidak dipaksa merge');
    assert.equal(r105.overlapMax, 0);
  } finally { closeRes(wide); }

  const narrow = await audit({ dbPath: path.join(dir, 'win2.db'), reportsDir: path.join(dir, 'out'), batchId: 'win-28-0', windowDays: 28, toleranceDays: 0 });
  try {
    assert.equal(narrow.siteStats.find((s) => s.siteId === 'site-a').window.from, '2026-12-01');
    assert.equal(narrow.siteStats.find((s) => s.siteId === 'site-a').window.to, '2026-12-01');
    // 2026-12-01: #103 (site-a) dan #202 (site-b)
    assert.deepEqual(narrow.results.map((r) => `${r.siteId}:${r.wpPostId}`).sort(), ['site-a:103', 'site-b:202']);
    assert.equal(narrow.results.find((r) => r.wpPostId === 103).actionBucket, 'CRITICAL FIX');
    assert.equal(narrow.results.find((r) => r.wpPostId === 202).actionBucket, 'PRUNE / NOINDEX / REDIRECT');
    assert.equal(narrow.siteStats.find((s) => s.siteId === 'site-b').articlesAudited, 1);
  } finally { closeRes(narrow); }
});

test('window: --from/--to rentang eksplisit dan validasi tanggal terbalik/tidak valid', async () => {
  const ranged = await audit({ dbPath: path.join(dir, 'range.db'), reportsDir: path.join(dir, 'out'), batchId: 'range', from: '2026-11-30', to: '2026-12-01' });
  try {
    assert.equal(ranged.results.length, 4);
    assert.deepEqual(ranged.results.map((r) => `${r.siteId}:${r.wpPostId}`).sort(), ['site-a:103', 'site-a:104', 'site-b:201', 'site-b:202']);
    const sa = ranged.siteStats.find((s) => s.siteId === 'site-a');
    assert.equal(sa.window.mode, 'range');
    assert.equal(sa.window.from, '2026-11-30');
    assert.equal(sa.window.to, '2026-12-01');
    assert.equal(sa.window.label, 'Publish 2026-11-30 s.d. 2026-12-01');
    assert.equal(ranged.window.from, '2026-11-30');
    assert.equal(ranged.window.to, '2026-12-01');
    // rekonsiliasi dihitung relatif terhadap window: 201 matched, 203 di luar window (bukan orphan/ghost)
    assert.equal(one(ranged.results, 'site-b', 201).reconciliation.status, 'matched');
    assert.equal(one(ranged.results, 'site-b', 202).reconciliation.status, 'matched');
    // Satu-satunya temuan: ghost generator #9001 (post 99999 memang tidak ada); artikel di luar window tidak dianggap ghost/orphan
    const findings = ranged._db.all("SELECT * FROM reconciliation_findings WHERE batch_id = 'range'");
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, 'ghost_in_generator');
    assert.equal(findings[0].site_id, 'site-a');
    assert.equal(findings[0].generator_article_id, 9001);
    const sbRecon = ranged.siteStats.find((s) => s.siteId === 'site-b').reconciliation;
    assert.equal(sbRecon.summary.mismatch, 0, 'mismatch #203 di luar window' );
    assert.equal(sbRecon.summary.matched, 2);
  } finally { closeRes(ranged); }

  // Hanya --from: sampai hari ini
  const fromOnly = await audit({ dbPath: path.join(dir, 'range2.db'), reportsDir: path.join(dir, 'out'), batchId: 'range-from', from: '2026-12-02' });
  try {
    assert.deepEqual(fromOnly.results.map((r) => r.wpPostId).sort((a, b) => a - b), [101, 102, 203]);
    assert.equal(fromOnly.window.from, '2026-12-02');
    assert.equal(fromOnly.window.to, '2026-12-29', 'batas atas default = hari ini (zona waktu situs)');
  } finally { closeRes(fromOnly); }

  // Tanggal tidak valid → site error (graceful) dan batch completed_with_errors, bukan crash
  const bad = await audit({ dbPath: path.join(dir, 'range3.db'), reportsDir: path.join(dir, 'out'), batchId: 'range-bad', from: '2026-13-99' });
  try {
    assert.equal(bad.batchStatus, 'completed_with_errors');
    assert.equal(bad.results.length, 0);
    assert.equal(bad.errors.length, 2);
    assert.match(bad.errors[0].error, /--from tidak valid/);
    assert.ok(bad.siteStats.every((s) => s.status === 'error'));
    assert.ok(fs.existsSync(path.join(dir, 'out', 'range-bad', 'AUDIT_SUMMARY.md')));
    assert.match(fs.readFileSync(path.join(dir, 'out', 'range-bad', 'AUDIT_SUMMARY.md'), 'utf8'), /Catatan error per situs/);
  } finally { closeRes(bad); }
});

test('window: --all-unaudited hanya artikel berumur ≥ targetAgeDays; artikel lebih muda dilewati (too_young)', async () => {
  const res = await audit({ dbPath: path.join(dir, 'all.db'), reportsDir: path.join(dir, 'out'), batchId: 'all-31', allUnaudited: true, windowDays: 31, toleranceDays: 0 });
  try {
    assert.equal(res.results.length, 3);
    assert.deepEqual(res.results.map((r) => r.wpPostId).sort((a, b) => a - b), [106, 107, 108]);
    const sa = res.siteStats.find((s) => s.siteId === 'site-a');
    assert.equal(sa.window.mode, 'all_unaudited');
    assert.equal(sa.window.label, 'Semua artikel belum diaudit berumur >= 31 hari');
    assert.equal(sa.articlesFromSource, 8);
    assert.equal(sa.articlesAudited, 3);
    const skipped = res.skipped.filter((s) => s.siteId === 'site-a');
    assert.equal(skipped.length, 5);
    assert.equal(skipped.every((s) => s.reason === 'too_young'), true);
    assert.deepEqual(skipped.map((s) => s.wpPostId).sort((a, b) => a - b), [101, 102, 103, 104, 105]);
    // umur #105 = 30,06 hari < 31 → dilewati; #106 = 31,07 hari → diaudit
    assert.ok(skipped.find((s) => s.wpPostId === 105).ageDays < 31 && skipped.find((s) => s.wpPostId === 105).ageDays > 30);
    const sb = res.siteStats.find((s) => s.siteId === 'site-b');
    assert.equal(sb.articlesAudited, 0);
    assert.equal(sb.skipped.length, 3);
    assert.equal(sb.skipped.every((s) => s.reason === 'too_young'), true);
    assert.equal(res.window.from, null, 'mode all-unaudited tidak punya rentang tanggal');
    assert.equal(res.window.to, null);
  } finally { closeRes(res); }

  // semua artikel (umur ≥ 26 hari)
  const all = await audit({ dbPath: path.join(dir, 'all2.db'), reportsDir: path.join(dir, 'out'), batchId: 'all-26', allUnaudited: true, windowDays: 26 });
  try {
    assert.equal(all.results.length, 11);
    assert.equal(all.skipped.length, 0);
  } finally { closeRes(all); }
});

test('--now menggeser window: tanpa artikel di rentang → batch selesai dengan 0 artikel dan laporan tetap valid', async () => {
  const future = await audit({ dbPath: path.join(dir, 'fut.db'), reportsDir: path.join(dir, 'out'), batchId: 'future', now: '2027-02-01T05:00:00Z' });
  try {
    assert.equal(future.batchStatus, 'completed');
    assert.equal(future.results.length, 0);
    assert.equal(future.stats.totals.articlesAudited, 0);
    assert.equal(future.siteStats.every((s) => s.status === 'ok' && s.articlesAudited === 0 && s.skipped.length === 0), true);
    const sa = future.siteStats.find((s) => s.siteId === 'site-a');
    assert.equal(sa.window.from, '2026-12-28');
    assert.equal(sa.window.to, '2027-01-07');
    assert.equal(sa.window.today, '2027-02-01');
    assert.equal(future.window.from, '2026-12-28');
    const outDir = path.join(dir, 'out', 'future');
    assert.ok(fs.existsSync(path.join(outDir, 'AUDIT_SUMMARY.md')));
    assert.ok(fs.existsSync(path.join(outDir, 'GENERATOR_FEEDBACK.md')));
    const json = JSON.parse(fs.readFileSync(path.join(outDir, 'articles_audit.json'), 'utf8'));
    assert.equal(json.articles.length, 0);
    assert.equal(json.totals.articles, 0);
    assert.equal(json.batch.status, 'completed');
    assert.match(fs.readFileSync(path.join(outDir, 'AUDIT_SUMMARY.md'), 'utf8'), /Semua artikel di batch ini berstatus HEALTHY|Artikel diaudit\*\*: 0/);
    assert.match(fs.readFileSync(path.join(outDir, 'GENERATOR_FEEDBACK.md'), 'utf8'), /Tidak ada check Layer 1 yang gagal/);
  } finally { closeRes(future); }
});

test('sanity fixture: waktu now tetap dan jumlah post fixture sesuai harapan', () => {
  assert.equal(fx.siteA.posts, 8);
  assert.equal(fx.siteB.posts, 3);
  assert.equal(fx.siteA.exportRows, 8);
  assert.equal(fx.siteB.exportRows, 3);
  assert.ok(Number.isFinite(FIXED_NOW_MS));
  // #105 berumur 30,06 hari pada now tetap
  const age = (FIXED_NOW_MS - new Date('2026-11-29T03:35:00Z').getTime()) / 86400000;
  assert.ok(age > 30 && age < 30.1, `umur #105 ${age}`);
});
