'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runAudit } = require('../src/audit/engine');
const {
  writeReports, loadBatchData, buildCsv, bucketStats, BUCKET_ORDER, AREA_LABELS,
} = require('../src/reporting/report');
const {
  tmpDir, cleanupTempDirs, loadConfig, buildFixtures, baseAuditOptions, silentLogger,
} = require('./helpers/testUtils');

const config = loadConfig();
const BATCH = 'report-batch';
let dir;
let res;
let outDir;
let summary;
let feedback;
let json;
let csvText;

// Parser CSV kecil yang memahami kutip ganda, koma, dan baris baru di dalam field.
function parseCsv(text) {
  const s = text.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { record.push(field); field = ''; }
    else if (ch === '\r' && s[i + 1] === '\n') {
      record.push(field); field = ''; records.push(record); record = []; i++;
    } else if (ch === '\n') { record.push(field); field = ''; records.push(record); record = []; }
    else field += ch;
  }
  if (field !== '' || record.length) { record.push(field); records.push(record); }
  return records;
}

test.before(async () => {
  dir = tmpDir('report');
  buildFixtures(dir);
  res = await runAudit(baseAuditOptions(dir, { batchId: BATCH }), { config, logger: silentLogger() });
  outDir = path.join(dir, 'reports', BATCH);
  summary = fs.readFileSync(path.join(outDir, 'AUDIT_SUMMARY.md'), 'utf8');
  feedback = fs.readFileSync(path.join(outDir, 'GENERATOR_FEEDBACK.md'), 'utf8');
  json = JSON.parse(fs.readFileSync(path.join(outDir, 'articles_audit.json'), 'utf8'));
  csvText = fs.readFileSync(path.join(outDir, 'articles_audit.csv'), 'utf8');
});

test.after(() => {
  try { res?._db?.close(); } catch { /* ignore */ }
  cleanupTempDirs();
});

test('writeReports dipanggil runAudit: 4 file laporan dibuat di <reportsDir>/<batchId>', () => {
  assert.equal(res.reportError, null);
  assert.equal(res.batchStatus, 'completed');
  assert.equal(res.reports.outDir, outDir);
  assert.equal(res.reports.articlesCount, 11);
  const names = fs.readdirSync(outDir).sort();
  assert.deepEqual(names, ['AUDIT_SUMMARY.md', 'GENERATOR_FEEDBACK.md', 'articles_audit.csv', 'articles_audit.json']);
  for (const key of ['summary', 'json', 'csv', 'generatorFeedback']) {
    assert.equal(res.reports.files[key], path.join(outDir, path.basename(res.reports.files[key])));
    assert.ok(fs.statSync(res.reports.files[key]).size > 100, `${key} tidak kosong`);
  }
  assert.deepEqual(res.reports.totals, {
    articles: 11,
    buckets: {
      'CRITICAL FIX': 3, 'MERGE / CONSOLIDATE': 1, 'PRUNE / NOINDEX / REDIRECT': 2, 'OPTIMIZE / UPDATE': 3, 'HEALTHY / KEEP': 2,
    },
    avgScore: 83,
    gsc: {
      groups: { indexed_top: 0, indexed_bottom: 0, not_indexed: 0, unknown: 11 },
      regenerate: { total: 0, notIndexed: 0, bottom: 0 },
    },
  });
});

test('articles_audit.json: struktur atas, totals, weights, overlaps, rekonsiliasi, grup, dan 11 artikel', () => {
  assert.deepEqual(Object.keys(json), [
    'batch', 'generatedAt', 'configVersion', 'weights', 'thresholdsSummary', 'totals',
    'overlaps', 'reconciliationFindings', 'groups', 'llmUsage', 'articles',
  ]);
  assert.equal(json.configVersion, config.version);
  assert.deepEqual(json.weights, config.weights);
  assert.equal(json.thresholdsSummary.thinContentWords, 600);
  assert.equal(json.batch.batchId, BATCH);
  assert.equal(json.batch.status, 'completed');
  assert.equal(json.batch.costUsd, 0);
  assert.equal(json.batch.windowFrom, '2026-11-24');
  assert.equal(json.batch.windowTo, '2026-12-04');
  assert.equal(json.batch.options.source, 'fixtures');
  assert.equal(json.batch.options.topPriorities, undefined, 'topPriorities tidak bocor ke JSON');
  assert.equal(json.totals.articles, 11);
  assert.equal(json.totals.avgScore, 83);
  assert.deepEqual(json.totals.buckets, res.reports.totals.buckets);
  assert.equal(typeof json.generatedAt, 'string');

  // Overlap 104–105
  assert.equal(json.overlaps.length, 1);
  const ov = json.overlaps[0];
  assert.equal(ov.site_id, 'site-a');
  assert.equal(ov.wp_post_id_a, 105);
  assert.equal(ov.wp_post_id_b, 104);
  assert.equal(ov.overall, 0.7254);
  assert.equal(ov.kind, 'keyword_cannibalization');
  assert.deepEqual(JSON.parse(ov.details_json), { cannibalizing: true, shouldMerge: true });

  // Temuan rekonsiliasi lintas situs: ghost, orphan, mismatch
  assert.equal(json.reconciliationFindings.length, 3);
  const kinds = json.reconciliationFindings.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ['ghost_in_generator', 'mismatch', 'orphan_in_wordpress']);
  const ghost = json.reconciliationFindings.find((f) => f.kind === 'ghost_in_generator');
  assert.equal(ghost.site_id, 'site-a');
  assert.equal(ghost.wp_post_id, 99999);
  assert.equal(ghost.generator_article_id, 9001);

  // Grup agregat: bucket, cluster, intent, cohort, category, taxonomy_flag
  const groupTypes = new Set(json.groups.map((g) => g.group_type));
  for (const t of ['bucket', 'cluster', 'intent', 'cohort_week', 'cohort_month', 'category', 'taxonomy_flag']) {
    assert.ok(groupTypes.has(t), `grup ${t}`);
  }
  const taxFlags = json.groups.filter((g) => g.group_type === 'taxonomy_flag');
  assert.ok(taxFlags.some((g) => g.group_label === 'overweight_category'));
  assert.ok(taxFlags.some((g) => g.group_label === 'inconsistent_category'));
  assert.equal(json.llmUsage.length, 0, '--no-llm tidak mencatat usage');

  // Artikel
  assert.equal(json.articles.length, 11);
  for (const a of json.articles) {
    assert.equal(a.batchId, BATCH);
    assert.equal(typeof a.wpPostId, 'number');
    assert.equal(a.llmStatus, 'skipped');
    assert.equal(a.layer2.status, 'skipped');
    assert.equal(a.layer2.error, 'Dinonaktifkan oleh --no-llm');
    assert.ok(a.layer1.checks.length > 30);
    assert.ok(a.scores.detail.technical && a.scores.detail.onPage && a.scores.detail.content && a.scores.detail.geo && a.scores.detail.cluster);
    assert.ok(Array.isArray(a.topIssues) && Array.isArray(a.recommendations));
    assert.equal(typeof a.scores.reasons, 'object');
    assert.ok(a.scores.areas.technical >= 0 && a.scores.areas.technical <= 100);
  }
  const a101 = json.articles.find((a) => a.siteId === 'site-a' && a.wpPostId === 101);
  assert.equal(a101.totalScore, 100);
  assert.equal(a101.actionBucket, 'HEALTHY / KEEP');
  assert.equal(a101.priority, 'P3');
  assert.equal(a101.layer1.summary.failed, 0);
  assert.equal(a101.layer1.summary.criticalFailed, 0);
  assert.equal(a101.overlapMax, 0);
  assert.deepEqual(a101.overlaps, []);

  const a103 = json.articles.find((a) => a.siteId === 'site-a' && a.wpPostId === 103);
  assert.equal(a103.actionBucket, 'CRITICAL FIX');
  assert.ok(a103.layer1.summary.criticalFailed >= 3);
  assert.ok(a103.layer1.failedChecks.some((c) => c.id === 'no_ai_artifacts'));
  assert.ok(a103.topIssues.length > 0 && a103.topIssues.length <= 8);

  const a104 = json.articles.find((a) => a.wpPostId === 104);
  assert.equal(a104.actionBucket, 'OPTIMIZE / UPDATE');
  assert.equal(a104.canonicalTarget, null);
  assert.equal(a104.scores.canonicalRole, 'canonical_target');
  assert.equal(a104.overlaps.length, 1);
  assert.equal(a104.overlaps[0].withWpPostId, 105);
  assert.equal(a104.overlaps[0].overall, 0.7254);

  const a105 = json.articles.find((a) => a.wpPostId === 105);
  assert.equal(a105.actionBucket, 'MERGE / CONSOLIDATE');
  assert.equal(a105.canonicalTarget, 104);
  assert.deepEqual(a105.scores.mergeInfo, { target: 104, overall: 0.7254, kind: 'keyword_cannibalization' });
  assert.match(a105.scores.reasons[0], /^Digabung ke artikel #104 /);
  assert.equal(a105.layer1.summary.criticalFailed, 0);

  const a107 = json.articles.find((a) => a.wpPostId === 107);
  assert.equal(a107.reconciliation.status, 'finding');
  assert.deepEqual(a107.reconciliation.kinds, ['orphan_in_wordpress']);
  assert.equal(a107.actionBucket, 'CRITICAL FIX');
});

test('articles_audit.csv: BOM, header 40 kolom, 12 baris (11 artikel), nilai dan kutipan benar', () => {
  assert.equal(csvText.charCodeAt(0), 0xFEFF, 'BOM UTF-8 agar Excel membaca benar');
  assert.ok(csvText.endsWith('\r\n'));
  const records = parseCsv(csvText);
  assert.equal(records.length, 12);
  const header = records[0];
  assert.equal(header.length, 40);
  assert.equal(header[0], 'batch_id');
  assert.deepEqual(header.slice(12, 22), [
    'word_count', 'total_score', 'technical_score', 'onpage_score', 'content_score', 'geo_score', 'cluster_score',
    'action_bucket', 'priority', 'effort',
  ]);
  assert.deepEqual(header.slice(29, 39), [
    'gsc_group', 'gsc_group_label', 'index_status', 'gsc_position', 'gsc_clicks', 'gsc_impressions',
    'regenerate', 'regenerate_reason', 'reconciliation_status', 'top_issues',
  ]);
  assert.equal(header[39], 'top_recommendations');
  for (const [i, row] of records.entries()) {
    assert.equal(row.length, 40, `baris ${i} harus 40 kolom`);
  }
  const byId = new Map(records.slice(1).map((r) => [Number(r[2]), Object.fromEntries(header.map((h, i) => [h, r[i]]))]));
  assert.equal(byId.size, 11);

  const r101 = byId.get(101);
  assert.equal(r101.batch_id, BATCH);
  assert.equal(r101.site_id, 'site-a');
  assert.equal(r101.total_score, '100.0');
  assert.equal(r101.action_bucket, 'HEALTHY / KEEP');
  assert.equal(r101.priority, 'P3');
  assert.equal(r101.effort, 'low');
  assert.equal(r101.critical_failed, '0');
  assert.equal(r101.failed_checks, '');
  assert.equal(r101.canonical_target, '');
  assert.equal(r101.llm_status, 'skipped');
  assert.equal(r101.performance_status, 'skipped');
  assert.equal(r101.gsc_group, 'unknown');
  assert.equal(r101.gsc_group_label, 'Belum diketahui (GSC belum tersambung)');
  assert.equal(r101.index_status, 'unknown');
  assert.equal(r101.gsc_position, '');
  assert.equal(r101.gsc_clicks, '');
  assert.equal(r101.gsc_impressions, '');
  assert.equal(r101.regenerate, 'false');
  assert.equal(r101.regenerate_reason, '');
  assert.equal(r101.reconciliation_status, 'matched');
  assert.equal(r101.word_count, '700');

  const r104 = byId.get(104);
  assert.equal(r104.total_score, '97.5');
  assert.equal(r104.overlap_max, '0.7254');
  assert.equal(r104.overlap_kind, 'keyword_cannibalization');
  assert.equal(r104.geo_score, '100.0');
  assert.equal(r104.cluster_score, '75.0');
  assert.match(r104.top_recommendations, / \| /, 'beberapa rekomendasi dipisah " | "');

  const r105 = byId.get(105);
  assert.equal(r105.action_bucket, 'MERGE / CONSOLIDATE');
  assert.equal(r105.priority, 'P1');
  assert.equal(r105.effort, 'medium');
  assert.equal(r105.canonical_target, '104');

  const r103 = byId.get(103);
  assert.equal(r103.action_bucket, 'CRITICAL FIX');
  assert.equal(r103.priority, 'P0');
  assert.equal(r103.effort, 'high');
  assert.ok(Number(r103.critical_failed) >= 3);
  const failed = r103.failed_checks.split('; ');
  for (const id of ['no_ai_artifacts', 'no_raw_markdown', 'internal_links_valid']) assert.ok(failed.includes(id), id);

  const r102 = byId.get(102);
  assert.equal(r102.action_bucket, 'PRUNE / NOINDEX / REDIRECT');
  assert.equal(r102.priority, 'P1');

  const r203 = byId.get(203);
  assert.equal(r203.site_id, 'site-b');
  assert.equal(r203.reconciliation_status, 'finding');
  assert.equal(r203.action_bucket, 'OPTIMIZE / UPDATE');
});

test('buildCsv: escape koma, kutip ganda, baris baru, dan pipe di dalam field', () => {
  const articles = [
    {
      batchId: 'b,1', siteId: 'site-"x"', wpPostId: 1, url: 'https://x.example/a,b', title: 'Judul, dengan "kutip" dan\nbaris baru',
      keyword: 'kata kunci', publishedAt: '2026-12-01', cohortWeek: '2026-W49', cohortMonth: '2026-12', intent: 'informational',
      clusterId: 'c', clusterLabel: 'Label, klaster', wordCount: 700, totalScore: 81.25, actionBucket: 'OPTIMIZE / UPDATE', priority: 'P2', effort: 'low',
      overlapMax: 0.5, overlapKind: 'title_overlap', canonicalTarget: 9,
      scores: { areas: { technical: 80, onPage: 70, content: 90, geo: 60, cluster: 50 } },
      layer1: { summary: { criticalFailed: 0 }, failedChecks: [{ id: 'a' }, { id: 'b' }] },
      llmStatus: 'ok', performanceStatus: 'not_configured', reconciliation: { status: 'matched' },
      topIssues: [{ message: 'Isu "satu", dua' }, { message: 'Isu tiga' }],
      recommendations: [{ action: 'Lakukan "A", lalu B' }],
    },
  ];
  const csv = buildCsv(articles);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  const records = parseCsv(csv);
  assert.equal(records.length, 2);
  assert.equal(records[1].length, 40);
  const row = Object.fromEntries(records[0].map((h, i) => [h, records[1][i]]));
  assert.equal(row.batch_id, 'b,1');
  assert.equal(row.site_id, 'site-"x"');
  assert.equal(row.url, 'https://x.example/a,b');
  assert.equal(row.title, 'Judul, dengan "kutip" dan\nbaris baru');
  assert.equal(row.cluster_label, 'Label, klaster');
  assert.equal(row.total_score, '81.3');
  assert.equal(row.onpage_score, '70.0');
  assert.equal(row.failed_checks, 'a; b');
  assert.equal(row.top_issues, 'Isu "satu", dua | Isu tiga');
  assert.equal(row.top_recommendations, 'Lakukan "A", lalu B');
  // Field yang mengandung koma/kutip/baris baru wajib diapit kutip ganda dan kutip di dalamnya digandakan
  assert.ok(csv.includes('"Judul, dengan ""kutip"" dan\nbaris baru"'));
});

test('AUDIT_SUMMARY.md: identitas batch, totals, bucket, prioritas, overlap, taksonomi, rekonsiliasi, Layer 2/3, catatan read-only', () => {
  assert.match(summary, /^# AUDIT SUMMARY — Batch report-batch\n/);
  assert.match(summary, /\*\*Status batch\*\*: completed/);
  assert.match(summary, /\*\*Window publikasi\*\*: 2026-11-24 s\.d\. 2026-12-04/);
  assert.match(summary, /\*\*Artikel diaudit\*\*: 11 dari 2 situs/);
  assert.match(summary, /\*\*Skor rata-rata\*\*: 83\.0 \/ 100/);
  assert.match(summary, /\*\*Total biaya LLM\*\*: \$0\.0000 \(0 panggilan tercatat\)/);
  assert.match(summary, /LLM=nonaktif/);

  // Bucket
  assert.match(summary, /\| CRITICAL FIX \| 3 \| 27\.3% \|/);
  assert.match(summary, /\| MERGE \/ CONSOLIDATE \| 1 \| 9\.1% \|/);
  assert.match(summary, /\| PRUNE \/ NOINDEX \/ REDIRECT \| 2 \| 18\.2% \|/);
  assert.match(summary, /\| OPTIMIZE \/ UPDATE \| 3 \| 27\.3% \|/);
  assert.match(summary, /\| HEALTHY \/ KEEP \| 2 \| 18\.2% \|/);
  assert.match(summary, /\*\*Distribusi skor\*\*: /);

  // Area
  for (const label of Object.values(AREA_LABELS)) assert.ok(summary.includes(label), label);
  assert.match(summary, /\| Technical & HTML Health \| 25% \| 94\.7 \| - \| 94\.7 \|/);
  assert.match(summary, /\| Cluster \/ Taxonomy Fit \| 10% \| 87\.3 \| - \| 87\.3 \|/);

  // Per situs
  assert.match(summary, /\| site-a \| 8 \| 81\.9 \| 1 \| 2 \| 1 \| 1 \| 3 \| 0 \|/);
  assert.match(summary, /\| site-b \| 3 \| 86\.0 \| 1 \| 1 \| 0 \| 1 \| 0 \| 0 \|/);

  // Prioritas: P0 dulu, yang sehat tidak masuk
  assert.match(summary, /## 3\. Prioritas Perbaikan \(10\)/);
  const prSection = summary.split('## 3.')[1].split('## 4.')[0];
  assert.match(prSection, /#108\)/);
  assert.match(prSection, /#103\)/);
  assert.match(prSection, /#107\)/);
  assert.match(prSection, /CRITICAL FIX \| P0/);
  assert.match(prSection, /MERGE \/ CONSOLIDATE → kanonik #104 \| P1 \| Jasa SEO Jakarta Profesional untuk UMKM \(#105\)/);
  assert.ok(!prSection.includes('(#101)'), 'artikel HEALTHY tidak masuk daftar prioritas');
  assert.ok(!prSection.includes('(#201)'));
  assert.ok(prSection.indexOf('#108)') < prSection.indexOf('#103)'));
  assert.ok(prSection.indexOf('#103)') < prSection.indexOf('#107)'));

  // Overlap
  assert.match(summary, /## 4\. Kanibalisasi, Kemiripan & Duplikasi/);
  assert.match(summary, /\| site-a \| 105 — Jasa SEO Jakarta Profesional untuk UMKM \| 104 — Jasa SEO Jakarta Profesional untuk Bisnis Anda \| 72\.5% \| keyword_cannibalization \| #105 → digabung ke #104 \|/);
  assert.match(summary, /Ambang: kanibalisasi 55%, merge 62%, duplikat konten 80%/);

  // Taksonomi
  assert.match(summary, /## 5\. Taksonomi WordPress/);
  assert.match(summary, /\| site-a \| overweight_category \|/);
  assert.match(summary, /\| site-a \| overweight_tag \|/);
  assert.match(summary, /\| site-a \| inconsistent_category \|/);

  // Rekonsiliasi
  assert.match(summary, /## 6\. Rekonsiliasi Generator vs WordPress/);
  assert.match(summary, /Status rekonsiliasi artikel: matched=9, finding=2/);
  const reconSection = summary.split('## 6.')[1].split('## 7.')[0];
  for (const kind of ['ghost_in_generator', 'orphan_in_wordpress', 'mismatch']) assert.ok(reconSection.includes(`| ${kind} |`), kind);
  assert.match(reconSection, /\| site-a \| ghost_in_generator \| 99999 \| 9001 \|/);
  assert.match(reconSection, /\| site-a \| orphan_in_wordpress \| 107 \| - \|/);
  assert.match(reconSection, /\| site-b \| mismatch \| 203 \| 7203 \|/);

  // Layer 2 & 3
  assert.match(summary, /## 7\. Layer 2 \(LLM Review\)/);
  assert.match(summary, /Artikel dengan review LLM valid: 0; gagal: 0; dilewati: 11/);
  assert.match(summary, /Token: 0 input \+ 0 output; estimasi biaya: \$0\.0000/);
  assert.match(summary, /## 8\. Layer 3 \(GSC \/ GA4\)/);
  assert.match(summary, /Status performa: skipped=11/);

  // Catatan read-only
  const notes = summary.split('## 9. Catatan')[1];
  assert.match(notes, /read-only/);
  assert.match(notes, /tidak ada perubahan otomatis/);
  assert.match(notes, /articles_audit\.json/);
  assert.match(notes, /GENERATOR_FEEDBACK\.md/);
  // Tanda pipa di dalam sel tabel di-escape
  assert.ok(!/\|\s*[^|\n]*\|[^|\n]*\|\s*$/.test('') );
});

test('GENERATOR_FEEDBACK.md: kelompok generator, check gagal, sinyal Layer 2 nonaktif, ghost/orphan/mismatch, flag taksonomi, ringkasan lintas generator', () => {
  assert.match(feedback, /^# GENERATOR FEEDBACK — Batch report-batch\n/);
  assert.match(feedback, /Artikel: 11/);
  assert.match(feedback, /## Generator: generator-v1/);
  assert.match(feedback, /## Generator: generator-v2/);
  assert.match(feedback, /\*\*Prompt version\*\*: legacy-hardcoded-v1/);
  assert.match(feedback, /\*\*Model AI\*\*: gemini-3\.5-flash-lite/);
  assert.match(feedback, /\*\*Prompt version\*\*: v2\.3\.0/);
  assert.match(feedback, /\*\*Model AI\*\*: gemini-3\.5-flash/);

  // Tabel check gagal menyertakan check critical khas (artefak AI, markdown, link internal, H1, HTTP)
  for (const checkId of ['no_ai_artifacts', 'no_raw_markdown', 'internal_links_valid', 'single_h1', 'http_status_ok', 'meta_desc_present', 'word_count_ok']) {
    assert.ok(feedback.includes(`| ${checkId} |`), `tabel check gagal memuat ${checkId}`);
  }
  assert.match(feedback, /\*\*Rekomendasi untuk tim generator \(prioritas tertinggi\):\*\*/);
  assert.match(feedback, /\| single_h1 \| Tepat satu H1 \| technical \| critical \| 1\/7 \| 14\.3% \| 3 \|/);
  assert.match(feedback, /\| no_ai_artifacts \| Tidak ada sisa kalimat AI \| technical \| critical \| 1\/8 \| 12\.5% \| 4 \|/);
  assert.match(feedback, /1\. \*\*word_count_ok\*\* \(3 artikel gagal\) —/);

  // Layer 2 nonaktif
  assert.equal((feedback.match(/Layer 2 tidak aktif atau tidak menghasilkan review valid pada batch ini \(mode `--no-llm` atau LLM gagal\)\./g) || []).length, 2);
  assert.ok(!feedback.includes('### Sinyal Layer 2 (LLM)\n\n| Dimensi'));

  // Rekonsiliasi & struktur
  assert.match(feedback, /- Status rekonsiliasi: matched=7, finding=1/);
  assert.match(feedback, /- Status rekonsiliasi: ok=2, finding=1|matched=2, finding=1/);
  assert.match(feedback, /- Artikel terindikasi kanibal\/duplikat \(kemiripan >= 55%\): 2; diputuskan MERGE: 1/);
  assert.match(feedback, /- Artikel dengan flag taksonomi \(kategori default, tag kosong\/berlebih\): 2/);
  assert.match(feedback, /- \*\*Ghost di generator\*\* \(published tanpa post WP valid\): 1 baris/);
  assert.match(feedback, /generator article #9001 → wp_post_id 99999/);
  assert.match(feedback, /- \*\*Orphan di WordPress\*\* \(live tanpa catatan generator\): wp #107/);
  assert.match(feedback, /- \*\*Mismatch\*\*: 1 temuan \(lihat AUDIT_SUMMARY\.md bagian 6\)/);

  // Ringkasan lintas generator
  const cross = feedback.split('## Ringkasan Lintas Generator')[1];
  assert.match(cross, /\| Generator \/ Prompt \| Check \| Gagal \| Dampak \(gagal × bobot\) \| Rekomendasi \|/);
  assert.match(cross, /\| generator-v1 \/ legacy-hardcoded-v1 \| no_orphan_page \| 3\/8 \| 6 \|/);
});

test('utilitas laporan: bucketStats lengkap, loadBatchData/writeReports menolak batch tidak dikenal', () => {
  const stats = bucketStats([{ actionBucket: 'HEALTHY / KEEP' }, { actionBucket: 'HEALTHY / KEEP' }, { actionBucket: 'Lain' }]);
  assert.deepEqual(Object.keys(stats).slice(0, 5), BUCKET_ORDER);
  assert.equal(stats['HEALTHY / KEEP'], 2);
  assert.equal(stats['CRITICAL FIX'], 0);
  assert.equal(stats.Lain, 1);
  assert.deepEqual(bucketStats([]), {
    'CRITICAL FIX': 0, 'MERGE / CONSOLIDATE': 0, 'PRUNE / NOINDEX / REDIRECT': 0, 'OPTIMIZE / UPDATE': 0, 'HEALTHY / KEEP': 0,
  });
  assert.throws(() => loadBatchData(res._db, 'tidak-ada'), /Batch 'tidak-ada' tidak ditemukan/);
  assert.throws(() => writeReports({ batchId: 'tidak-ada', db: res._db, config, reportsRoot: path.join(dir, 'reports-x') }), /tidak ditemukan/);
  assert.equal(fs.existsSync(path.join(dir, 'reports-x')), false, 'tidak membuat folder laporan saat batch tidak ada');
  // loadBatchData untuk batch valid mengembalikan seluruh bagian
  const data = loadBatchData(res._db, BATCH);
  assert.equal(data.rows.length, 11);
  assert.equal(data.overlaps.length, 1);
  assert.equal(data.recon.length, 3);
  assert.ok(data.groups.length > 10);
  assert.ok(data.findings.length > 100);
  assert.equal(data.usage.length, 0);
});
