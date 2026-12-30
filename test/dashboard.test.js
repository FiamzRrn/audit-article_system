'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runAudit } = require('../src/audit/engine');
const { startDashboard } = require('../src/dashboard/server');
const {
  FIXED_NOW, tmpDir, cleanupTempDirs, loadConfig, buildFixtures, baseAuditOptions, silentLogger,
} = require('./helpers/testUtils');

const config = loadConfig();
const BATCH = 'dash-batch';

let dir;
let dbPath;
let dash;
let auditRes;

async function getJson(url) {
  const res = await fetch(url);
  const body = await res.json();
  return { res, body };
}

test.before(async () => {
  dir = tmpDir('dash');
  buildFixtures(dir);
  dbPath = path.join(dir, 'dash.db');
  auditRes = await runAudit(
    baseAuditOptions(dir, { dbPath, reportsDir: path.join(dir, 'out'), batchId: BATCH }),
    { config, logger: silentLogger() }
  );
  dash = await startDashboard({ port: 0, host: '127.0.0.1', dbPath });
});

test.after(async () => {
  try { if (dash) await dash.close(); } catch { /* ignore */ }
  try { auditRes?._db?.close(); } catch { /* ignore */ }
  cleanupTempDirs();
});

test('aset statis dashboard tersaji: index, css, dan empat file JS UI', async () => {
  const expect = {
    '/': /<div id="app"|id="batch-select"/,
    '/index.html': /Audit Artikel/,
    '/style.css': /:root|--bg/,
    '/ui.js': /window\.AuditUI/,
    '/views.js': /window\.AuditViews/,
    '/detail.js': /window\.AuditDetail/,
    '/app.js': /fetch\(|api\/batches/,
  };
  for (const [p, re] of Object.entries(expect)) {
    const res = await fetch(`${dash.url}${p}`);
    assert.equal(res.status, 200, `${p} status 200`);
    const text = await res.text();
    assert.match(text, re, `${p} isi sesuai`);
    assert.ok(text.length > 100, `${p} tidak kosong`);
  }
  const css = await fetch(`${dash.url}/style.css`);
  assert.match(css.headers.get('content-type') || '', /text\/css/);
});

test('frontend api() punya timeout AbortController dan pesan error yang jelas (bukan spinner selamanya)', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard', 'ui', 'app.js'), 'utf8');
  assert.match(src, /new AbortController\(\)/);
  assert.match(src, /API_TIMEOUT_MS\s*=\s*25000/);
  assert.match(src, /Permintaan melebihi batas waktu/);
  assert.match(src, /signal:\s*controller \? controller\.signal : undefined/);
  assert.match(src, /data-retry="articles"/);
});

test('loading dashboard memakai skeleton (bukan spinner) untuk ringkasan, artikel, tab lain, dan detail', async () => {
  const root = path.join(__dirname, '..', 'src', 'dashboard', 'ui');
  const uiSrc = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  for (const fn of ['skeletonOverview', 'skeletonArticles', 'skeletonList', 'skeletonDetail']) {
    assert.match(uiSrc, new RegExp(`function ${fn}\\(`), `${fn} tersedia`);
  }
  assert.match(uiSrc, /sk-line/);
  assert.match(css, /\.sk-line\s*\{/);
  assert.match(css, /@keyframes sk-shimmer/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(appSrc, /U\.skeletonOverview\('Memuat ringkasan batch…'\)/);
  assert.match(appSrc, /U\.skeletonArticles\('Memuat artikel…'\)/);
  assert.match(appSrc, /U\.skeletonDetail\('Memuat detail audit…'\)/);
  assert.match(appSrc, /U\.skeletonList\('Memuat pasangan kanibal…'/);
  assert.doesNotMatch(appSrc, /U\.loadingState/, 'app.js tidak lagi memanggil loadingState spinner');
  assert.doesNotMatch(html, /class="spinner"/, 'placeholder awal tidak memakai spinner');
  assert.match(html, /sk-overview/);

  // Render helper skeleton lewat VM (tanpa DOM) untuk memastikan markup valid dan punya aria-busy.
  const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox, { filename: 'ui.js' });
  const U = sandbox.window.AuditUI;
  for (const [name, htmlOut] of [
    ['overview', U.skeletonOverview('Memuat ringkasan batch…')],
    ['articles', U.skeletonArticles('Memuat artikel…')],
    ['list', U.skeletonList('Memuat pasangan kanibal…', 3)],
    ['detail', U.skeletonDetail('Memuat detail audit…')],
  ]) {
    assert.match(htmlOut, /aria-busy="true"/, `${name} aria-busy`);
    assert.match(htmlOut, /class="sk-line/, `${name} berisi sk-line`);
    assert.match(htmlOut, /sr-only/, `${name} punya teks sr-only`);
    assert.doesNotMatch(htmlOut, /spinner/, `${name} tanpa spinner`);
  }
});

test('/api/health, /api/batches, /api/sites: bentuk respons sesuai kontrak UI', async () => {
  const h = await getJson(`${dash.url}/api/health`);
  assert.equal(h.res.status, 200);
  assert.equal(h.body.ok, true);
  assert.equal(h.body.app, 'audit-article-system');
  assert.ok(!Number.isNaN(Date.parse(h.body.time)));

  const b = await getJson(`${dash.url}/api/batches`);
  assert.equal(b.res.status, 200);
  assert.equal(b.body.batches.length, 1);
  const batch = b.body.batches[0];
  assert.equal(batch.batchId, BATCH);
  assert.equal(batch.status, 'completed');
  assert.equal(batch.source, 'fixtures');
  assert.equal(batch.avgScore, 83);
  assert.equal(batch.totals.articlesAudited, 11);
  assert.deepEqual(batch.siteIds.sort(), ['site-a', 'site-b']);
  assert.equal(batch.windowFrom, '2026-11-24');
  assert.equal(batch.windowTo, '2026-12-04');

  const s = await getJson(`${dash.url}/api/sites`);
  assert.equal(s.res.status, 200);
  assert.equal(Array.isArray(s.body.sites), true);
  assert.equal(s.body.sites.length, 2);
  const sa = s.body.sites.find((x) => x.id === 'site-a');
  assert.equal(sa.name, 'Jurnal SEO Nusantara');
  assert.equal(sa.enabled, true);
  assert.ok(!('appPassword' in sa) && !('username' in sa), 'tidak membocorkan kredensial');
});

test('/api/batches/:id/summary: totals, bucket, area, grup (bucket/priority/intent/cluster/cohort/site), topPriorities, overlap, recon, taxonomyFlags', async () => {
  const { res, body } = await getJson(`${dash.url}/api/batches/${BATCH}/summary`);
  assert.equal(res.status, 200);
  assert.equal(body.batch.batchId, BATCH);
  assert.equal(body.batch.status, 'completed');

  const t = body.totals;
  assert.equal(t.articles, 11);
  assert.equal(t.avgScore, 83);
  assert.deepEqual(t.buckets, {
    'CRITICAL FIX': 3, 'MERGE / CONSOLIDATE': 1, 'PRUNE / NOINDEX / REDIRECT': 2, 'OPTIMIZE / UPDATE': 3, 'HEALTHY / KEEP': 2,
  });
  assert.deepEqual(Object.keys(t.scoresByArea), ['technical', 'onPage', 'content', 'geo', 'cluster']);
  for (const area of Object.keys(t.scoresByArea)) assert.equal(typeof t.scoresByArea[area], 'number', `avg area ${area}`);
  assert.equal(t.scoresByArea.onPage, 83.1);
  assert.equal(t.scoresByArea.technical, 94.7);
  assert.ok(Object.values(t.bands).reduce((a, b) => a + b, 0) === 11, 'band skor menjumlah 11');
  assert.equal(t.llm.ok, 0);
  assert.equal(t.llm.failed, 0);
  assert.equal(t.llm.skipped, 11);
  assert.equal(t.llm.costUsd, 0);
  assert.deepEqual(t.llm.byModel, []);
  assert.equal(t.overlaps, 1);
  assert.equal(t.reconciliation, 3);
  assert.equal(t.sites.length, 2);
  const sa = t.sites.find((x) => x.siteId === 'site-a');
  assert.equal(sa.count, 8);
  assert.equal(sa.avgScore, 81.9);
  assert.deepEqual(sa.buckets, {
    'CRITICAL FIX': 3, 'MERGE / CONSOLIDATE': 1, 'PRUNE / NOINDEX / REDIRECT': 1, 'OPTIMIZE / UPDATE': 2, 'HEALTHY / KEEP': 1,
  });

  // groups
  const g = body.groups;
  for (const key of ['bucket', 'priority', 'intent', 'cluster', 'cohortWeek', 'cohortMonth', 'site']) {
    assert.ok(Array.isArray(g[key]) && g[key].length > 0, `groups.${key} terisi`);
    for (const item of g[key]) {
      assert.equal(typeof item.key, 'string', `key ${key}`);
      assert.equal(typeof item.count, 'number');
      assert.equal(typeof item.avgScore, 'number');
      assert.ok(!/undefined|NaN|\[object Object\]/.test(`${item.key} ${item.count} ${item.avgScore}`), `${key} bersih`);
    }
    assert.equal(g[key].reduce((a, x) => a + x.count, 0), 11, `${key} menjumlah 11`);
  }
  const buckets = Object.fromEntries(g.bucket.map((x) => [x.key, x.count]));
  assert.equal(buckets['CRITICAL FIX'], 3);
  assert.equal(buckets['HEALTHY / KEEP'], 2);
  const prio = Object.fromEntries(g.priority.map((x) => [x.key, x.count]));
  assert.deepEqual(prio, { P0: 3, P1: 3, P2: 3, P3: 2 });
  assert.deepEqual(g.site.map((x) => [x.key, x.count]).sort(), [['site-a', 8], ['site-b', 3]]);
  // cluster.id dipakai sebagai key agar cocok dengan filter ?cluster=
  const clusterIds = new Set(auditRes.results.map((r) => r.clusterId));
  for (const c of g.cluster) {
    assert.ok(clusterIds.has(c.key), `key cluster '${c.key}' adalah cluster_id`);
    assert.equal(typeof c.label, 'string');
    assert.ok(c.label.length > 0);
  }
  assert.equal(g.cluster.reduce((a, x) => a + x.count, 0), 11);
  for (const i of g.intent) assert.ok(['transactional', 'commercial', 'informational', 'navigational'].includes(i.key));
  assert.ok(g.cohortWeek.every((x) => /^\d{4}-W\d{2}$/.test(x.key)));
  assert.ok(g.cohortMonth.every((x) => /^\d{4}-\d{2}$/.test(x.key)));

  // top priorities: bukan HEALTHY, urut P0 lalu skor terendah
  assert.ok(body.topPriorities.length >= 7 && body.topPriorities.length <= 10);
  assert.equal(body.topPriorities[0].wpPostId, 108);
  assert.equal(body.topPriorities[0].priority, 'P0');
  assert.equal(body.topPriorities[0].actionBucket, 'CRITICAL FIX');
  assert.ok(body.topPriorities.every((x) => x.actionBucket !== 'HEALTHY / KEEP'));
  for (const x of body.topPriorities) {
    assert.ok(typeof x.topIssue === 'string');
    assert.ok(!/undefined|NaN|\[object Object\]/.test(JSON.stringify(x)));
  }

  // overlaps ringkas & rekonsiliasi & flag taksonomi
  assert.equal(body.overlaps.length, 1);
  assert.equal(body.overlaps[0].overall, 0.7254);
  assert.equal(body.reconciliation.length, 3);
  const kinds = body.reconciliation.map((r) => r.kind).sort();
  assert.deepEqual(kinds, ['ghost_in_generator', 'mismatch', 'orphan_in_wordpress']);
  const flagKinds = body.taxonomyFlags.map((f) => `${f.siteId}:${f.kind}`).sort();
  assert.deepEqual(flagKinds, ['site-a:inconsistent_category', 'site-a:overweight_category', 'site-a:overweight_tag']);
  for (const f of body.taxonomyFlags) {
    assert.equal(typeof f.key, 'string');
    assert.ok(f.key.startsWith(`${f.kind}:`));
    assert.ok(f.count >= 1);
  }
});

test('/api/batches/:id/articles: filter bucket, site, cluster, search, priority, llmStatus, sort, limit/offset, dan pagination total', async () => {
  const base = `${dash.url}/api/batches/${BATCH}/articles`;
  const all = await getJson(`${base}?limit=100`);
  assert.equal(all.res.status, 200);
  assert.equal(all.body.total, 11);
  assert.equal(all.body.articles.length, 11);
  assert.equal(all.body.limit, 100);
  assert.equal(all.body.offset, 0);
  // default sort priority: P0 dulu, skor terendah dulu
  assert.deepEqual(all.body.articles.slice(0, 3).map((a) => a.wpPostId), [108, 103, 107]);
  const a101 = all.body.articles.find((a) => a.wpPostId === 101);
  assert.equal(a101.totalScore, 100);
  assert.equal(a101.actionBucket, 'HEALTHY / KEEP');
  assert.equal(a101.siteId, 'site-a');
  assert.equal(a101.priority, 'P3');
  assert.equal(a101.intent, 'informational');
  assert.equal(a101.reconciliationStatus, 'matched');
  assert.equal(a101.llmStatus, 'skipped');
  for (const a of all.body.articles) {
    assert.ok(!/undefined|NaN|\[object Object\]/.test(JSON.stringify(a)), `artikel ${a.wpPostId} bersih dari undefined/NaN`);
    assert.equal(typeof a.areas.technical, 'number');
  }

  const crit = await getJson(`${base}?bucket=${encodeURIComponent('CRITICAL FIX')}`);
  assert.equal(crit.body.total, 3);
  assert.deepEqual(crit.body.articles.map((a) => a.wpPostId).sort(), [103, 107, 108]);
  const merge = await getJson(`${base}?bucket=${encodeURIComponent('MERGE / CONSOLIDATE')}`);
  assert.equal(merge.body.total, 1);
  assert.equal(merge.body.articles[0].wpPostId, 105);
  assert.equal(merge.body.articles[0].canonicalTarget, 104);

  const siteB = await getJson(`${base}?site=site-b`);
  assert.equal(siteB.body.total, 3);
  assert.ok(siteB.body.articles.every((a) => a.siteId === 'site-b'));

  const clusterId = all.body.articles.find((a) => a.wpPostId === 104).clusterId;
  const cl = await getJson(`${base}?cluster=${encodeURIComponent(clusterId)}`);
  assert.ok(cl.body.total >= 1, 'filter cluster cocok dengan cluster_id dari daftar');
  assert.ok(cl.body.articles.some((a) => a.wpPostId === 104));

  const search = await getJson(`${base}?search=jakarta`);
  assert.equal(search.body.total, 3);
  assert.deepEqual(search.body.articles.map((a) => a.wpPostId).sort(), [101, 104, 105]);
  const searchId = await getJson(`${base}?search=108`);
  assert.equal(searchId.body.total, 1);
  assert.equal(searchId.body.articles[0].wpPostId, 108);

  const p0 = await getJson(`${base}?priority=P0`);
  assert.equal(p0.body.total, 3);
  assert.equal((await getJson(`${base}?intent=navigational`)).body.total, 2);
  assert.equal((await getJson(`${base}?intent=commercial`)).body.total, 0);
  assert.equal((await getJson(`${base}?llmStatus=ok`)).body.total, 0);
  assert.equal((await getJson(`${base}?llmStatus=skipped`)).body.total, 11);
  assert.equal((await getJson(`${base}?minScore=90&maxScore=100`)).body.articles.every((a) => a.totalScore >= 90 && a.totalScore <= 100), true);

  const asc = await getJson(`${base}?sort=score_asc`);
  assert.equal(asc.body.articles[0].wpPostId, 108);
  const desc = await getJson(`${base}?sort=score_desc`);
  assert.equal(desc.body.articles[0].wpPostId, 101);
  const ov = await getJson(`${base}?sort=overlap_desc`);
  assert.deepEqual(ov.body.articles.slice(0, 2).map((a) => a.wpPostId).sort(), [104, 105]);

  const page1 = await getJson(`${base}?limit=5&offset=0`);
  const page2 = await getJson(`${base}?limit=5&offset=5`);
  const page3 = await getJson(`${base}?limit=5&offset=10`);
  assert.equal(page1.body.total, 11);
  assert.equal(page2.body.total, 11);
  assert.equal(page1.body.articles.length, 5);
  assert.equal(page2.body.articles.length, 5);
  assert.equal(page3.body.articles.length, 1);
  const ids = [...page1.body.articles, ...page2.body.articles, ...page3.body.articles].map((a) => a.wpPostId);
  assert.equal(new Set(ids).size, 11, 'pagination tidak duplikat/kehilangan artikel');

  // kombinasi filter
  const combo = await getJson(`${base}?site=site-a&bucket=${encodeURIComponent('CRITICAL FIX')}&sort=score_asc`);
  assert.deepEqual(combo.body.articles.map((a) => a.wpPostId), [108, 103, 107]);

  // limit dibatasi & nilai tidak valid tidak crash
  const capped = await getJson(`${base}?limit=9999`);
  assert.equal(capped.body.limit, 500);
  const weird = await getJson(`${base}?limit=abc&offset=-3&minScore=xx&priority=`);
  assert.equal(weird.res.status, 200);
  assert.equal(weird.body.total, 11);
});

test('/api/batches/:id/articles/:site/:id: detail lengkap #105 dan #103, riwayat, overlap', async () => {
  const { res, body } = await getJson(`${dash.url}/api/batches/${BATCH}/articles/site-a/105`);
  assert.equal(res.status, 200);
  assert.equal(body.batchId, BATCH);
  const a = body.article;
  assert.equal(a.wpPostId, 105);
  assert.equal(a.siteId, 'site-a');
  assert.equal(a.actionBucket, 'MERGE / CONSOLIDATE');
  assert.equal(a.priority, 'P1');
  assert.equal(a.effort, 'medium');
  assert.equal(a.canonicalTarget, 104);
  assert.equal(a.llmStatus, 'skipped');
  assert.equal(a.performanceStatus, 'skipped');
  assert.ok(Array.isArray(a.layer1.checks) && a.layer1.checks.length > 20);
  assert.equal(a.layer2.status, 'skipped');
  assert.equal(a.layer2.error, 'Dinonaktifkan oleh --no-llm');
  assert.equal(a.scores.mergeInfo.target, 104);
  assert.equal(a.reconciliation.status, 'matched');
  assert.deepEqual(a.reconciliation.kinds, []);
  assert.equal(a.reconciliation.generatorArticleId, 7105);
  assert.ok(a.generator && typeof a.generator === 'object');
  assert.ok(a.performance && typeof a.performance === 'object');
  assert.equal(a.comparison, null, 'batch pertama tanpa riwayat sebelumnya');
  assert.ok(a.topIssues.length > 0 && typeof a.topIssues[0].message === 'string');
  assert.ok(Array.isArray(a.recommendations) && a.recommendations.length > 0);
  assert.ok(Array.isArray(a.categories) && a.categories.length > 0);
  assert.ok(a.contentTextExcerpt.length > 0);
  assert.equal(body.overlaps.length, 1);
  assert.equal(body.overlaps[0].overall, 0.7254);
  assert.equal(body.overlaps[0].wpPostIdA + body.overlaps[0].wpPostIdB, 209);
  assert.equal(body.overlaps[0].details.cannibalizing, true);
  assert.equal(body.history.length, 1);
  assert.equal(body.history[0].batchId, BATCH);
  assert.equal(body.history[0].totalScore, 96.4);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(JSON.stringify(body)), 'detail #105 bebas undefined/NaN/[object Object]');

  const d103 = await getJson(`${dash.url}/api/batches/${BATCH}/articles/site-a/103`);
  assert.equal(d103.res.status, 200);
  const a103 = d103.body.article;
  assert.equal(a103.actionBucket, 'CRITICAL FIX');
  assert.equal(a103.priority, 'P0');
  assert.equal(a103.effort, 'high');
  assert.equal(a103.reconciliation.status, 'matched');
  assert.deepEqual(a103.reconciliation.kinds, []);
  assert.equal(a103.reconciliation.generatorArticleId, 7103);
  const failed = a103.layer1.checks.filter((c) => c.applicable && c.passed === false).map((c) => c.id);
  for (const id of ['no_ai_artifacts', 'no_raw_markdown', 'internal_links_valid']) assert.ok(failed.includes(id), `detail #103 memuat ${id}`);
  assert.ok(a103.topIssues.some((i) => i.severity === 'critical' || /Critical/.test(i.message)), 'isu critical muncul di topIssues');
  assert.ok(a103.recommendations.some((r) => /artefak|sisa AI|markdown|link internal/i.test(typeof r === 'string' ? r : r.action || r.message || '')), 'rekomendasi perbaikan tersedia');
  assert.equal(a103.recommendations[0].priority, 'P0');
  assert.ok(!/undefined|NaN|\[object Object\]/.test(JSON.stringify(d103.body)), 'detail #103 bersih');

  const d108 = await getJson(`${dash.url}/api/batches/${BATCH}/articles/site-a/108`);
  assert.equal(d108.res.status, 200);
  assert.equal(d108.body.article.actionBucket, 'CRITICAL FIX');
  assert.match(d108.body.article.layer1.checks.find((c) => c.id === 'http_status_ok').message, /HTTP 404/);

  const d203 = await getJson(`${dash.url}/api/batches/${BATCH}/articles/site-b/203`);
  assert.equal(d203.res.status, 200);
  assert.deepEqual(d203.body.article.reconciliation.kinds, ['mismatch']);
  assert.equal(d203.body.article.actionBucket, 'OPTIMIZE / UPDATE');
});

test('/api/batches/:id/overlaps dan /reconciliation: daftar lengkap dengan judul artikel hasil join', async () => {
  const ov = await getJson(`${dash.url}/api/batches/${BATCH}/overlaps`);
  assert.equal(ov.res.status, 200);
  assert.equal(ov.body.overlaps.length, 1);
  const o = ov.body.overlaps[0];
  assert.equal(o.site_id, 'site-a');
  assert.deepEqual([o.wp_post_id_a, o.wp_post_id_b].sort(), [104, 105]);
  assert.ok(o.title_a && o.title_b, 'judul artikel ikut di-join');
  assert.ok(['OPTIMIZE / UPDATE', 'MERGE / CONSOLIDATE'].includes(o.score_a !== null ? o.bucket_a : o.bucket_a));
  assert.equal(o.kind, 'keyword_cannibalization');
  assert.equal(o.overall, 0.7254);
  assert.ok(o.title_sim > 0 && o.keyword_sim === 1);

  const rc = await getJson(`${dash.url}/api/batches/${BATCH}/reconciliation`);
  assert.equal(rc.res.status, 200);
  assert.equal(rc.body.findings.length, 3);
  const ghost = rc.body.findings.find((f) => f.kind === 'ghost_in_generator');
  assert.equal(ghost.site_id, 'site-a');
  assert.equal(ghost.generator_article_id, 9001);
  assert.equal(ghost.wp_post_id, 99999);
  const orphan = rc.body.findings.find((f) => f.kind === 'orphan_in_wordpress');
  assert.equal(orphan.site_id, 'site-a');
  assert.equal(orphan.wp_post_id, 107);
  const mismatch = rc.body.findings.find((f) => f.kind === 'mismatch');
  assert.equal(mismatch.site_id, 'site-b');
  assert.equal(mismatch.wp_post_id, 203);
  assert.equal(mismatch.generator_article_id, 7203);
  assert.match(mismatch.detail, /Slug generator/);
});

test('404 JSON untuk batch/artikel/endpoint tidak dikenal; SPA fallback mengembalikan index.html', async () => {
  for (const p of [
    '/api/batches/tidak-ada/summary',
    '/api/batches/tidak-ada/articles',
    `/api/batches/${BATCH}/articles/site-a/99999`,
    `/api/batches/${BATCH}/articles/site-x/101`,
    '/api/tidak-ada',
  ]) {
    const res = await fetch(`${dash.url}${p}`);
    assert.equal(res.status, 404, `${p} → 404`);
    const body = await res.json();
    assert.equal(typeof body.error, 'string');
    assert.ok(body.error.length > 0);
  }
  const spa = await fetch(`${dash.url}/batch/apa-saja`);
  assert.equal(spa.status, 200);
  assert.match(spa.headers.get('content-type') || '', /text\/html/);
  assert.match(await spa.text(), /id="batch-select"/);
});

test('dashboard pada DB kosong: batch list kosong & 404 untuk summary, tanpa crash', async () => {
  const emptyDb = path.join(dir, 'empty.db');
  const d2 = await startDashboard({ port: 0, host: '127.0.0.1', dbPath: emptyDb });
  try {
    const list = await getJson(`${d2.url}/api/batches`);
    assert.equal(list.res.status, 200);
    assert.deepEqual(list.body.batches, []);
    const sites = await getJson(`${d2.url}/api/sites`);
    assert.deepEqual(sites.body.sites, []);
    const sm = await fetch(`${d2.url}/api/batches/apa-saja/summary`);
    assert.equal(sm.status, 404);
    const home = await fetch(`${d2.url}/`);
    assert.equal(home.status, 200);
  } finally {
    await d2.close();
  }
});

test('dua batch dalam DB yang sama: daftar batch terbaru dulu, filter & detail terisolasi per batch', async () => {
  const re = await runAudit(
    baseAuditOptions(dir, { dbPath, reportsDir: path.join(dir, 'out'), batchId: 'dash-batch-2', reAudit: true, noLlm: true }),
    { config, logger: silentLogger() }
  );
  try {
    const list = await getJson(`${dash.url}/api/batches`);
    assert.equal(list.body.batches.length, 2);
    assert.equal(list.body.batches[0].batchId, 'dash-batch-2');
    assert.equal(list.body.batches[0].reAudit, true);
    assert.equal(list.body.batches[0].totals.articlesAudited, 11);

    const d = await getJson(`${dash.url}/api/batches/dash-batch-2/articles/site-a/105`);
    assert.equal(d.res.status, 200);
    assert.equal(d.body.article.totalScore, 96.4);
    assert.equal(d.body.history.length, 2, 'riwayat 2 batch untuk artikel yang sama');
    assert.equal(d.body.history[0].batchId, 'dash-batch-2');
    assert.equal(d.body.article.comparison.previousBatchId, BATCH);
    assert.equal(d.body.article.comparison.scoreDelta, 0);
  } finally {
    try { re._db?.close(); } catch { /* ignore */ }
  }
});
