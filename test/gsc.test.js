'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  GSC_GROUPS, GSC_GROUP_ORDER, INDEX_STATUS, gscGroupLabel,
  classifyInspection, classifyPerformance, summarizeGscGroups,
} = require('../src/performance/indexStatus');
const { GscAdapter } = require('../src/performance/googleSearchConsole');
const { collectPerformance, combineGscStatus, buildFixturePerformance, articlePerformanceStatus } = require('../src/performance');
const { clearTokenCache } = require('../src/performance/googleAuth');
const { runAudit } = require('../src/audit/engine');
const { startDashboard } = require('../src/dashboard/server');
const {
  FIXED_NOW, tmpDir, cleanupTempDirs, loadConfig, buildFixtures, baseAuditOptions, silentLogger,
} = require('./helpers/testUtils');

const config = loadConfig();
test.after(() => cleanupTempDirs());

function jsonResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    text: async () => text,
  };
}

function inspectOk(overrides = {}) {
  return {
    status: 'ok',
    data: {
      verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED',
      lastCrawlTime: '2026-12-20T03:00:00Z', ...overrides,
    },
  };
}

function searchOk(overrides = {}) {
  return { status: 'ok', data: { clicks: 10, impressions: 100, ctr: 0.1, position: 4.2, windowDays: 28, ...overrides } };
}

// ------------------------------------------------------------------ unit: indexStatus

test('classifyInspection: verdict PASS/PARTIAL terindex, FAIL/NEUTRAL tidak terindex, fallback coverageState, error -> unknown', () => {
  assert.equal(classifyInspection(inspectOk()).indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: 'PARTIAL' })).indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: 'FAIL', coverageState: 'Crawled - currently not indexed' })).indexStatus, INDEX_STATUS.NOT_INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' })).indexStatus, INDEX_STATUS.NOT_INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: '', coverageState: 'Submitted and indexed' })).indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: '', coverageState: 'Indexed, not submitted in sitemap' })).indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(classifyInspection(inspectOk({ verdict: '', coverageState: 'Discovered - currently not indexed' })).indexStatus, INDEX_STATUS.NOT_INDEXED);
  const missing = classifyInspection({ status: 'not_connected', error: 'belum diatur' });
  assert.equal(missing.indexStatus, INDEX_STATUS.UNKNOWN);
  assert.equal(missing.reason, 'belum diatur');
  assert.equal(classifyInspection(null).indexStatus, INDEX_STATUS.UNKNOWN);
  assert.equal(classifyInspection({ status: 'error', error: 'HTTP 403' }).indexStatus, INDEX_STATUS.UNKNOWN);
});

test('classifyPerformance: terindex atas, terindex bawah, tidak terindex, belum diketahui + alasan regenerasi', () => {
  const top = classifyPerformance({ gsc: { status: 'ok', inspect: inspectOk(), search: searchOk({ position: 3.2, impressions: 1500 }) } }, config);
  assert.equal(top.gscGroup, GSC_GROUPS.INDEXED_TOP);
  assert.equal(top.indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(top.regenerate, false);
  assert.equal(top.position, 3.2);
  assert.equal(top.impressions, 1500);
  assert.equal(top.clicks, 10);
  assert.equal(top.topPositionMax, 10);
  assert.match(top.gscGroupLabel, /Terindex — Atas \(posisi ≤ 10\)/);

  const bottom = classifyPerformance({ gsc: { status: 'ok', inspect: inspectOk(), search: searchOk({ position: 18.4, impressions: 240 }) } }, config);
  assert.equal(bottom.gscGroup, GSC_GROUPS.INDEXED_BOTTOM);
  assert.equal(bottom.regenerate, true);
  assert.equal(bottom.regenerateRank, 2);
  assert.match(bottom.regenerateReason, /posisi 18\.4 di bawah 10/);
  assert.match(bottom.regenerateReason, /index ulang/);

  const noImp = classifyPerformance({ gsc: { status: 'ok', inspect: inspectOk(), search: searchOk({ position: 0, impressions: 0, clicks: 0 }) } }, config);
  assert.equal(noImp.gscGroup, GSC_GROUPS.INDEXED_BOTTOM);
  assert.equal(noImp.position, null);
  assert.equal(noImp.regenerate, true);
  assert.match(noImp.regenerateReason, /belum ada impresi/);

  const notIndexed = classifyPerformance({
    gsc: { status: 'ok', inspect: inspectOk({ verdict: 'FAIL', coverageState: 'Crawled - currently not indexed' }), search: { status: 'not_connected', error: 'x' } },
  }, config);
  assert.equal(notIndexed.gscGroup, GSC_GROUPS.NOT_INDEXED);
  assert.equal(notIndexed.indexStatus, INDEX_STATUS.NOT_INDEXED);
  assert.equal(notIndexed.regenerate, true);
  assert.equal(notIndexed.regenerateRank, 1);
  assert.match(notIndexed.regenerateReason, /Tidak terindex \(Crawled - currently not indexed\)/);
  assert.equal(notIndexed.impressions, null);

  const unknown = classifyPerformance({ gsc: { status: 'not_connected', inspect: { status: 'not_connected' }, search: { status: 'not_connected' } } }, config);
  assert.equal(unknown.gscGroup, GSC_GROUPS.UNKNOWN);
  assert.equal(unknown.indexStatus, INDEX_STATUS.UNKNOWN);
  assert.equal(unknown.regenerate, false);
  assert.equal(unknown.regenerateReason, '');

  const none = classifyPerformance(null, config);
  assert.equal(none.gscGroup, GSC_GROUPS.UNKNOWN);
  assert.equal(none.gscStatus, 'not_connected');
});

test('classifyPerformance: inferensi terindex dari impresi, inspeksi saja tanpa Search Analytics, dan ambang config', () => {
  // Inspeksi gagal/absen tetapi ada impresi -> pasti terindex (disimpulkan).
  const inferred = classifyPerformance({
    gsc: { status: 'partial', inspect: { status: 'error', error: 'HTTP 403' }, search: searchOk({ impressions: 50, position: 5 }) },
  }, config);
  assert.equal(inferred.indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(inferred.indexStatusInferred, true);
  assert.equal(inferred.gscGroup, GSC_GROUPS.INDEXED_TOP);

  // Hanya URL Inspection yang berhasil (Search Analytics belum bisa diakses): jangan vonis "tanpa impresi".
  const inspectOnly = classifyPerformance({
    gsc: { status: 'partial', inspect: inspectOk(), search: { status: 'error', error: 'HTTP 403' } },
  }, config);
  assert.equal(inspectOnly.gscGroup, GSC_GROUPS.INDEXED_BOTTOM);
  assert.equal(inspectOnly.regenerate, false);
  assert.match(inspectOnly.regenerateReason, /data peringkat GSC belum tersedia/);

  // Ambang dapat diatur: posisi 12 dianggap atas bila topPositionMax=15, dan minImpressions=100.
  const custom = { performance: { topPositionMax: 15, minImpressions: 100, windowDays: 14, regenerate: { notIndexed: true, bottom: true } } };
  const cfgTop = classifyPerformance({ gsc: { status: 'ok', inspect: inspectOk(), search: searchOk({ position: 12, impressions: 500 }) } }, custom);
  assert.equal(cfgTop.gscGroup, GSC_GROUPS.INDEXED_TOP);
  assert.equal(cfgTop.topPositionMax, 15);
  assert.match(cfgTop.gscGroupLabel, /posisi ≤ 15/);
  const lowImp = classifyPerformance({ gsc: { status: 'ok', inspect: inspectOk(), search: searchOk({ position: 2, impressions: 20 }) } }, custom);
  assert.equal(lowImp.gscGroup, GSC_GROUPS.INDEXED_BOTTOM);

  // Regenerate dapat dimatikan per kelompok.
  const noRegen = { performance: { regenerate: { notIndexed: false, bottom: false } } };
  const off = classifyPerformance({
    gsc: { status: 'ok', inspect: inspectOk({ verdict: 'FAIL', coverageState: 'Crawled - currently not indexed' }), search: searchOk({ position: 20 }) },
  }, noRegen);
  assert.equal(off.gscGroup, GSC_GROUPS.NOT_INDEXED);
  assert.equal(off.regenerate, false);
  assert.equal(off.regenerateRank, null);

  // Bentuk lama { status:'ok', data:{...} } (search analytics saja) tetap didukung.
  const legacy = classifyPerformance({ gsc: { status: 'ok', data: { clicks: 1, impressions: 10, ctr: 0.1, position: 7 } } }, config);
  assert.equal(legacy.indexStatus, INDEX_STATUS.INDEXED);
  assert.equal(legacy.indexStatusInferred, true);
  assert.equal(legacy.gscGroup, GSC_GROUPS.INDEXED_TOP);
});

test('summarizeGscGroups + gscGroupLabel: hitungan kelompok dan antrean regenerasi', () => {
  const articles = [
    { gscGroup: 'indexed_top', regenerate: false },
    { gscGroup: 'indexed_top', regenerate: false },
    { gscGroup: 'indexed_bottom', regenerate: true },
    { gscGroup: 'not_indexed', regenerate: true },
    { gscGroup: 'not_indexed', regenerate: true },
    { gscGroup: 'unknown', regenerate: false },
    { regenerate: false },
  ];
  const s = summarizeGscGroups(articles);
  assert.deepEqual(s.groups, { indexed_top: 2, indexed_bottom: 1, not_indexed: 2, unknown: 2 });
  assert.deepEqual(s.regenerate, { total: 3, notIndexed: 2, bottom: 1 });
  assert.deepEqual(GSC_GROUP_ORDER, ['indexed_top', 'indexed_bottom', 'not_indexed', 'unknown']);
  assert.equal(gscGroupLabel('unknown', 10), 'Belum diketahui (GSC belum tersambung)');
  assert.match(gscGroupLabel('not_indexed', 10), /Tidak Terindex/);
});

test('combineGscStatus & articlePerformanceStatus: status gabungan inspeksi + search analytics', () => {
  assert.equal(combineGscStatus('ok', 'ok'), 'ok');
  assert.equal(combineGscStatus('ok', 'not_connected'), 'partial');
  assert.equal(combineGscStatus('not_connected', 'ok'), 'partial');
  assert.equal(combineGscStatus('not_connected', 'not_connected'), 'not_connected');
  assert.equal(combineGscStatus('error', 'ok'), 'partial');
  assert.equal(combineGscStatus('error', 'error'), 'error');
  assert.equal(articlePerformanceStatus({ gsc: { status: 'ok' }, ga4: { status: 'not_connected' } }, { status: 'ok' }), 'ok');
  assert.equal(articlePerformanceStatus({ gsc: { status: 'partial' }, ga4: { status: 'not_connected' } }, { status: 'partial' }), 'partial');
  assert.equal(articlePerformanceStatus({ gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' } }, { status: 'ok' }), 'not_connected');
  assert.equal(articlePerformanceStatus({ gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' } }, { status: 'skipped' }), 'skipped');
});

// ------------------------------------------------------------------ unit: adapter & collector

function makeServiceAccountEnv(siteUrl = 'https://site-a.example/') {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return {
    GSC_SITE_URL: siteUrl,
    GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'audit-bot@uji.iam.gserviceaccount.com', private_key: privateKey }),
  };
}

test('GscAdapter.inspectUrl: not_connected tanpa kredensial; sukses memanggil URL Inspection API dengan body benar; error HTTP', async () => {
  const noCreds = new GscAdapter({ siteUrl: 'https://site-a.example/', env: {}, fetchImpl: async () => { throw new Error('tidak boleh fetch'); } });
  const r0 = await noCreds.inspectUrl('https://site-a.example/a/');
  assert.equal(r0.status, 'not_connected');
  assert.match(r0.error, /GSC site URL belum diisi|Kredensial service account GSC/);

  const env = makeServiceAccountEnv();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('/urlInspection/index:inspect')) {
      const inspectionUrl = JSON.parse(init.body).inspectionUrl;
      if (inspectionUrl.endsWith('/error/')) return jsonResponse(403, { error: { message: 'Permission denied' } });
      return jsonResponse(200, {
        inspectionResult: {
          inspectionResultLink: 'https://search.google.com/search-console/inspect?x',
          indexStatusResult: {
            verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED',
            robotsTxtState: 'ALLOWED', pageFetchState: 'SUCCESSFUL', lastCrawlTime: '2026-12-20T03:00:00Z',
            googleCanonical: 'https://site-a.example/a/', userCanonical: 'https://site-a.example/a/',
            crawledAs: 'MOBILE', sitemap: ['https://site-a.example/sitemap.xml'],
          },
        },
      });
    }
    return jsonResponse(200, { rows: [] });
  };
  const adapter = new GscAdapter({ siteUrl: 'https://site-a.example/', env, fetchImpl, now: new Date(FIXED_NOW) });
  assert.equal(adapter.status, 'ok');
  adapter._token = { token: 'tok-uji', expiresAt: Date.now() + 3600000 };
  const ok = await adapter.inspectUrl('https://site-a.example/a/');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.data.verdict, 'PASS');
  assert.equal(ok.data.coverageState, 'Submitted and indexed');
  assert.equal(ok.data.googleCanonical, 'https://site-a.example/a/');
  assert.equal(seen[0].url, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect');
  assert.equal(seen[0].method, 'POST');
  assert.deepEqual(seen[0].body, { inspectionUrl: 'https://site-a.example/a/', siteUrl: 'https://site-a.example/', languageCode: 'id' });
  assert.equal(seen[0].headers.Authorization, 'Bearer tok-uji');
  // Cache: panggilan kedua untuk URL sama tidak memanggil jaringan lagi.
  const before = seen.length;
  const cached = await adapter.inspectUrl('https://site-a.example/a/');
  assert.equal(cached.status, 'ok');
  assert.equal(seen.length, before);

  const err = await adapter.inspectUrl('https://site-a.example/error/');
  assert.equal(err.status, 'error');
  assert.match(err.error, /GSC inspect HTTP 403/);
  clearTokenCache();
});

test('collectPerformance: menggabungkan URL Inspection + Search Analytics per artikel, status ok/partial/error, data siap diklasifikasi', async () => {
  const env = makeServiceAccountEnv();
  const tokenCalls = [];
  const fetchImpl = async (url, init) => {
    const body = init.body ? (String(init.body).startsWith('{') ? JSON.parse(init.body) : init.body) : '';
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenCalls.push(String(body).slice(0, 60));
      return jsonResponse(200, { access_token: 'tok-kolektor', expires_in: 3600 });
    }
    if (url.includes('/urlInspection/index:inspect')) {
      const target = body.inspectionUrl;
      if (target.includes('/cannot-inspect/')) return jsonResponse(403, { error: { message: 'Permission denied' } });
      if (target.includes('/not-indexed/')) {
        return jsonResponse(200, { inspectionResult: { indexStatusResult: { verdict: 'FAIL', coverageState: 'Crawled - currently not indexed' } } });
      }
      return jsonResponse(200, { inspectionResult: { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-12-20T03:00:00Z' } } });
    }
    if (url.includes('/searchAnalytics/query')) {
      const target = body.dimensionFilterGroups[0].filters[0].expression;
      if (target.includes('/cannot-inspect/')) return jsonResponse(403, { error: { message: 'Forbidden' } });
      if (target.includes('/not-indexed/')) return jsonResponse(200, { rows: [] });
      if (target.includes('/top/')) return jsonResponse(200, { rows: [{ metrics: [96, 1500, 0.064, 3.2] }] });
      return jsonResponse(200, { rows: [{ metrics: [3, 240, 0.0125, 18.4] }] });
    }
    return jsonResponse(404, {});
  };
  const site = { id: 'site-a', url: 'https://site-a.example', gscSiteUrl: 'https://site-a.example/', ga4PropertyId: '' };
  const articles = [
    { wpPostId: 1, url: 'https://site-a.example/top/' },
    { wpPostId: 2, url: 'https://site-a.example/not-indexed/' },
    { wpPostId: 3, url: 'https://site-a.example/bottom/' },
    { wpPostId: 4, url: 'https://site-a.example/cannot-inspect/' },
  ];
  const perf = await collectPerformance({ site, articles, config, env, fetchImpl, logger: silentLogger(), now: new Date(FIXED_NOW) });
  assert.equal(perf.gsc.okCount, 3, '3 artikel punya inspeksi + search sukses');
  assert.equal(perf.gsc.inspectOkCount, 3);
  assert.equal(perf.gsc.searchOkCount, 3);
  assert.equal(perf.gsc.errorCount, 1, '1 artikel gagal total (inspect + search sama-sama error)');
  assert.equal(perf.gsc.partialCount, 0);
  assert.equal(perf.status, 'partial', '3 artikel sukses, 1 gagal total -> status batch partial');
  assert.equal(perf.gsc.status, 'partial');
  assert.equal(perf.ga4.status, 'not_connected');

  const e1 = perf.byArticle[1];
  assert.equal(e1.gsc.status, 'ok');
  assert.equal(e1.gsc.inspect.status, 'ok');
  assert.equal(e1.gsc.search.status, 'ok');
  assert.equal(e1.gsc.search.data.position, 3.2);
  const c1 = classifyPerformance(e1, config);
  assert.equal(c1.gscGroup, 'indexed_top');
  assert.equal(c1.regenerate, false);

  const e2 = perf.byArticle[2];
  assert.equal(e2.gsc.status, 'ok');
  const c2 = classifyPerformance(e2, config);
  assert.equal(c2.gscGroup, 'not_indexed');
  assert.equal(c2.regenerate, true);
  assert.equal(c2.regenerateRank, 1);

  const c3 = classifyPerformance(perf.byArticle[3], config);
  assert.equal(c3.gscGroup, 'indexed_bottom');
  assert.equal(c3.regenerate, true);
  assert.equal(c3.position, 18.4);

  const e4 = perf.byArticle[4];
  assert.equal(e4.gsc.status, 'error', 'inspect + search sama-sama gagal -> error');
  const c4 = classifyPerformance(e4, config);
  assert.equal(c4.gscGroup, 'unknown');

  // skipReason -> status skipped, semua artikel not_connected, klasifikasi unknown tanpa regenerasi.
  const skipped = await collectPerformance({ site, articles, config, env, fetchImpl: async () => { throw new Error('tidak boleh'); }, skipReason: 'Dinonaktifkan oleh opsi', now: new Date(FIXED_NOW) });
  assert.equal(skipped.status, 'skipped');
  assert.equal(classifyPerformance(skipped.byArticle[1], config).gscGroup, 'unknown');
  assert.equal(articlePerformanceStatus(skipped.byArticle[1], skipped), 'skipped');
  clearTokenCache();
});

// ------------------------------------------------------------------ integrasi: fixtures + GSC palsu

let dir;
let dbPath;
let auditRes;
let dash;
let gscDb;

const GSC_BATCH = 'gsc-batch';

test.before(async () => {
  dir = tmpDir('gsc');
  buildFixtures(dir);
  dbPath = path.join(dir, 'gsc.db');
  auditRes = await runAudit(baseAuditOptions(dir, {
    dbPath, reportsDir: path.join(dir, 'out'), batchId: GSC_BATCH, skipPerformance: false,
  }), { config, logger: silentLogger() });
  gscDb = require('../src/lib/db').openAuditDb(dbPath);
  dash = await startDashboard({ port: 0, host: '127.0.0.1', dbPath });
});

test.after(async () => {
  if (dash) await dash.close();
  try { gscDb?.close(); } catch { /* ignore */ }
  try { auditRes?._db?.close(); } catch { /* ignore */ }
  cleanupTempDirs();
});

test('fixture performance.json dipakai tanpa jaringan: engine mengklasifikasi 11 artikel ke atas/bawah/tidak terindex/belum diketahui', () => {
  const r = new Map(auditRes.results.map((x) => [x.wpPostId, x]));
  assert.equal(auditRes.reportError, null);
  assert.equal(auditRes.results.length, 11);

  // 101 & 104 (site-a), 201 (site-b) terindex di posisi atas.
  for (const id of [101, 104, 201]) {
    assert.equal(r.get(id).gscGroup, 'indexed_top', `#${id}`);
    assert.equal(r.get(id).indexStatus, 'indexed');
    assert.equal(r.get(id).regenerate, false);
  }
  assert.equal(r.get(101).gsc.position, 3.2);
  assert.equal(r.get(101).gsc.impressions, 1500);
  assert.equal(r.get(101).gsc.clicks, 96);
  assert.equal(r.get(101).gsc.ctr, 0.064);
  assert.equal(r.get(101).gsc.verdict, 'PASS');
  assert.equal(r.get(101).gsc.coverageState, 'Submitted and indexed');
  assert.equal(r.get(101).performanceStatus, 'ok');

  // 103, 105, 203 terindex bawah (posisi > 10); 107 terindex tanpa impresi.
  for (const id of [103, 105, 107, 203]) {
    assert.equal(r.get(id).gscGroup, 'indexed_bottom', `#${id}`);
    assert.equal(r.get(id).regenerate, true, `#${id} masuk antrean regenerasi`);
    assert.equal(r.get(id).regenerateRank, 2);
  }
  assert.match(r.get(103).regenerateReason, /posisi 18\.4 di bawah 10/);
  assert.match(r.get(107).regenerateReason, /belum ada impresi/);
  assert.equal(r.get(107).gsc.position, null);
  assert.equal(r.get(107).gsc.impressions, 0);

  // 102, 108, 202 tidak terindex.
  for (const id of [102, 108, 202]) {
    assert.equal(r.get(id).gscGroup, 'not_indexed', `#${id}`);
    assert.equal(r.get(id).indexStatus, 'not_indexed');
    assert.equal(r.get(id).regenerate, true);
    assert.equal(r.get(id).regenerateRank, 1);
    assert.match(r.get(id).regenerateReason, /^Tidak terindex \(.+\) — tulis ulang artikel lalu ajukan index ulang\.$/);
  }
  assert.match(r.get(102).regenerateReason, /Crawled - currently not indexed/);
  assert.match(r.get(202).regenerateReason, /Crawled - currently not indexed/);
  assert.match(r.get(108).regenerateReason, /Not found \(404\)/);
  assert.equal(r.get(108).gsc.coverageState, 'Not found (404)');

  // 106 tidak punya entri GSC -> belum diketahui, tetapi tidak masuk antrean regenerasi.
  assert.equal(r.get(106).gscGroup, 'unknown');
  assert.equal(r.get(106).indexStatus, 'unknown');
  assert.equal(r.get(106).regenerate, false);
  assert.equal(r.get(106).gsc.regenerateReason, '');
  assert.equal(r.get(106).performanceStatus, 'not_connected');

  // Layer 3 performance JSON menyimpan klasifikasi.
  assert.equal(r.get(102).layer3.performance.index.gscGroup, 'not_indexed');
  assert.equal(r.get(102).layer3.gsc.gscGroup, 'not_indexed');
  assert.equal(r.get(102).layer3.performance.gscStatus, 'ok');

  // Statistik totals & situs.
  assert.deepEqual(auditRes.stats.totals.gsc.groups, { indexed_top: 3, indexed_bottom: 4, not_indexed: 3, unknown: 1 });
  assert.deepEqual(auditRes.stats.totals.gsc.regenerate, { total: 7, notIndexed: 3, bottom: 4 });
  const sa = auditRes.siteStats.find((s) => s.siteId === 'site-a');
  assert.deepEqual(sa.gsc.groups, { indexed_top: 2, indexed_bottom: 3, not_indexed: 2, unknown: 1 });
  const sb = auditRes.siteStats.find((s) => s.siteId === 'site-b');
  assert.deepEqual(sb.gsc.groups, { indexed_top: 1, indexed_bottom: 1, not_indexed: 1, unknown: 0 });
  assert.equal(sa.performance.source, 'fixture');
  assert.equal(sa.performance.status, 'ok');
});

test('persistensi GSC: kolom audited_articles, audit_groups gsc_group, dan laporan MD/JSON/CSV/feedback konsisten', () => {
  // Kolom DB
  const row = gscDb.get("SELECT gsc_group, index_status, regenerate FROM audited_articles WHERE batch_id = ? AND site_id = 'site-a' AND wp_post_id = 102", [GSC_BATCH]);
  assert.deepEqual({ ...row }, { gsc_group: 'not_indexed', index_status: 'not_indexed', regenerate: 1 });
  const topRow = gscDb.get("SELECT gsc_group, index_status, regenerate FROM audited_articles WHERE batch_id = ? AND site_id = 'site-b' AND wp_post_id = 201", [GSC_BATCH]);
  assert.deepEqual({ ...topRow }, { gsc_group: 'indexed_top', index_status: 'indexed', regenerate: 0 });

  // audit_groups: baris gsc_group per situs + label
  const groups = gscDb.all("SELECT site_id, group_key, group_label, count, meta_json FROM audit_groups WHERE batch_id = ? AND group_type = 'gsc_group' ORDER BY site_id, group_key", [GSC_BATCH]);
  const keyed = Object.fromEntries(groups.map((g) => [`${g.site_id}:${g.group_key}`, g]));
  assert.equal(keyed['site-a:indexed_top'].count, 2);
  assert.equal(keyed['site-a:indexed_bottom'].count, 3);
  assert.equal(keyed['site-a:not_indexed'].count, 2);
  assert.equal(keyed['site-a:unknown'].count, 1);
  assert.equal(keyed['site-b:indexed_top'].count, 1);
  assert.match(keyed['site-a:indexed_top'].group_label, /Terindex — Atas/);
  assert.equal(JSON.parse(keyed['site-a:not_indexed'].meta_json).regenerateCount, 2);

  // Laporan
  const outDir = auditRes.reports.outDir;
  const summary = fs.readFileSync(path.join(outDir, 'AUDIT_SUMMARY.md'), 'utf8');
  assert.match(summary, /## 8\. Layer 3 \(GSC \/ GA4\) — Status Index & Peringkat/);
  assert.match(summary, /### 8\.1 Pengelompokan Status Index \(Google Search Console\)/);
  assert.match(summary, /\| Terindex — Atas \(posisi ≤ 10\) \| 3 \| 27\.3% \|/);
  assert.match(summary, /\| Terindex — Bawah \(posisi > 10 \/ tanpa impresi\) \| 4 \| 36\.4% \|/);
  assert.match(summary, /\| Tidak Terindex \| 3 \| 27\.3% \|/);
  assert.match(summary, /\| Belum diketahui \(GSC belum tersambung\) \| 1 \| 9\.1% \|/);
  assert.match(summary, /### 8\.2 Status Index per Artikel/);
  assert.match(summary, /#101 Konsultan SEO Jakarta/);
  assert.match(summary, /Crawled - currently not indexed/);
  assert.match(summary, /### 8\.3 Antrean Regenerasi & Index Ulang/);
  assert.match(summary, /Artikel yang perlu diregenerasi lalu diajukan index ulang: \*\*7\*\* \(tidak terindex: 3, terindex bawah: 4\)/);
  const regenSection = summary.split('### 8.3')[1].split('## 9.')[0];
  assert.match(regenSection, /#102 /);
  assert.match(regenSection, /#108 /);
  assert.match(regenSection, /#107 /);
  assert.match(regenSection, /#203 /);
  assert.ok(!/#106 /.test(regenSection), '#106 unknown tidak masuk antrean regenerasi');
  assert.ok(regenSection.indexOf('#102 ') < regenSection.indexOf('#103 '), 'tidak terindex (prioritas 1) tampil sebelum terindex bawah');

  const json = JSON.parse(fs.readFileSync(path.join(outDir, 'articles_audit.json'), 'utf8'));
  assert.deepEqual(json.totals.gsc, {
    groups: { indexed_top: 3, indexed_bottom: 4, not_indexed: 3, unknown: 1 },
    regenerate: { total: 7, notIndexed: 3, bottom: 4 },
  });
  const a102 = json.articles.find((a) => a.siteId === 'site-a' && a.wpPostId === 102);
  assert.equal(a102.gscGroup, 'not_indexed');
  assert.equal(a102.gscGroupLabel, 'Tidak Terindex');
  assert.equal(a102.indexStatus, 'not_indexed');
  assert.equal(a102.regenerate, true);
  assert.equal(a102.regenerateRank, 1);
  assert.match(a102.regenerateReason, /Tulis ulang|tulis ulang/);
  assert.equal(a102.gsc.verdict, 'FAIL');
  assert.equal(a102.gsc.coverageState, 'Crawled - currently not indexed');
  assert.equal(a102.performance.index.gscGroup, 'not_indexed');
  const a101 = json.articles.find((a) => a.siteId === 'site-a' && a.wpPostId === 101);
  assert.equal(a101.gscGroup, 'indexed_top');
  assert.equal(a101.gsc.position, 3.2);
  assert.equal(a101.regenerate, false);
  const a106 = json.articles.find((a) => a.wpPostId === 106);
  assert.equal(a106.gscGroup, 'unknown');
  assert.equal(a106.gsc.gscGroup, 'unknown');
  assert.equal(a106.gsc.indexStatus, 'unknown');
  assert.equal(a106.regenerate, false);

  const feedback = fs.readFileSync(path.join(outDir, 'GENERATOR_FEEDBACK.md'), 'utf8');
  assert.match(feedback, /### Antrean Regenerasi & Index Ulang \(GSC\)/);
  assert.match(feedback, /Perlu diregenerasi lalu diajukan index ulang: \*\*5\*\* artikel \(tidak terindex: 2, terindex bawah: 3\)/);
  assert.match(feedback, /- #102 — .*\[Tidak Terindex\].*Crawled - currently not indexed/);
  assert.match(feedback, /Antrean regenerasi lintas generator: \*\*7\*\* artikel/);

  // CSV: baris #101 & #102
  const csv = fs.readFileSync(path.join(outDir, 'articles_audit.csv'), 'utf8');
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  const header = lines[0].split(',');
  const col = (name) => header.indexOf(name);
  const line101 = lines.find((l) => l.startsWith(`${GSC_BATCH},site-a,101,`));
  const cells101 = line101.split(',');
  assert.equal(cells101[col('gsc_group')], 'indexed_top');
  assert.equal(cells101[col('index_status')], 'indexed');
  assert.equal(cells101[col('gsc_position')], '3.2');
  assert.equal(cells101[col('gsc_clicks')], '96');
  assert.equal(cells101[col('gsc_impressions')], '1500');
  assert.equal(cells101[col('regenerate')], 'false');
  const line102 = lines.find((l) => l.startsWith(`${GSC_BATCH},site-a,102,`));
  const cells102 = line102.split(',');
  assert.equal(cells102[col('gsc_group')], 'not_indexed');
  assert.equal(cells102[col('index_status')], 'not_indexed');
  assert.equal(cells102[col('gsc_position')], '');
  assert.equal(cells102[col('regenerate')], 'true');
  assert.match(line102, /tidak terindex|crawled/i);
});

test('dashboard GSC: /summary totals.gsc + groups.gscGroup, filter ?gscGroup & ?regenerate, detail artikel', async () => {
  const getJson = async (p) => {
    const res = await fetch(`${dash.url}${p}`);
    return { res, body: await res.json() };
  };
  const sum = await getJson(`/api/batches/${GSC_BATCH}/summary`);
  assert.equal(sum.res.status, 200);
  assert.deepEqual(sum.body.totals.gsc.groups, { indexed_top: 3, indexed_bottom: 4, not_indexed: 3, unknown: 1 });
  assert.deepEqual(sum.body.totals.gsc.regenerate, { total: 7, notIndexed: 3, bottom: 4 });
  assert.deepEqual(sum.body.totals.gsc.status, ['ok']);
  const gscGroup = sum.body.groups.gscGroup;
  assert.deepEqual(gscGroup.map((g) => g.key), ['indexed_top', 'indexed_bottom', 'not_indexed', 'unknown']);
  const counts = Object.fromEntries(gscGroup.map((g) => [g.key, g.count]));
  assert.deepEqual(counts, { indexed_top: 3, indexed_bottom: 4, not_indexed: 3, unknown: 1 });
  for (const g of gscGroup) {
    assert.equal(typeof g.label, 'string');
    assert.ok(g.label.length > 0);
    assert.equal(typeof g.avgScore, 'number');
  }
  assert.equal(gscGroup.find((g) => g.key === 'not_indexed').regenerateCount, 3);

  const base = `${dash.url}/api/batches/${GSC_BATCH}/articles`;
  const all = await (await fetch(`${base}?limit=100`)).json();
  assert.equal(all.total, 11);
  const a102 = all.articles.find((a) => a.wpPostId === 102);
  assert.equal(a102.gscGroup, 'not_indexed');
  assert.equal(a102.gscGroupLabel, 'Tidak Terindex');
  assert.equal(a102.indexStatus, 'not_indexed');
  assert.equal(a102.regenerate, true);
  assert.equal(a102.regenerateRank, 1);
  assert.match(a102.regenerateReason, /tidak terindex/i);
  assert.equal(a102.coverageState, 'Crawled - currently not indexed');
  assert.equal(a102.verdict, 'FAIL');
  assert.equal(a102.gscPosition, null, 'tidak terindex tidak punya posisi');
  assert.equal(a102.gscImpressions, 0);
  const a101 = all.articles.find((a) => a.wpPostId === 101);
  assert.equal(a101.gscGroup, 'indexed_top');
  assert.equal(a101.gscPosition, 3.2);
  assert.equal(a101.gscClicks, 96);
  assert.equal(a101.gscImpressions, 1500);
  assert.equal(a101.regenerate, false);

  const notIdx = await (await fetch(`${base}?gscGroup=not_indexed`)).json();
  assert.deepEqual(notIdx.articles.map((a) => a.wpPostId).sort(), [102, 108, 202]);
  const top = await (await fetch(`${base}?gscGroup=indexed_top`)).json();
  assert.deepEqual(top.articles.map((a) => a.wpPostId).sort(), [101, 104, 201]);
  const bottom = await (await fetch(`${base}?gscGroup=indexed_bottom`)).json();
  assert.deepEqual(bottom.articles.map((a) => a.wpPostId).sort(), [103, 105, 107, 203]);
  const unknown = await (await fetch(`${base}?gscGroup=unknown`)).json();
  assert.deepEqual(unknown.articles.map((a) => a.wpPostId), [106]);
  const regen = await (await fetch(`${base}?regenerate=1&limit=100`)).json();
  assert.deepEqual(regen.articles.map((a) => a.wpPostId).sort(), [102, 103, 105, 107, 108, 202, 203]);
  const noRegen = await (await fetch(`${base}?regenerate=0&limit=100`)).json();
  assert.deepEqual(noRegen.articles.map((a) => a.wpPostId).sort(), [101, 104, 106, 201]);
  const combo = await (await fetch(`${base}?site=site-b&gscGroup=indexed_bottom`)).json();
  assert.deepEqual(combo.articles.map((a) => a.wpPostId), [203]);

  const detail = await getJson(`/api/batches/${GSC_BATCH}/articles/site-a/102`);
  assert.equal(detail.res.status, 200);
  assert.equal(detail.body.article.gsc.gscGroup, 'not_indexed');
  assert.equal(detail.body.article.gsc.regenerate, true);
  assert.equal(detail.body.article.gsc.verdict, 'FAIL');
  assert.equal(detail.body.article.gsc.regenerateRank, 1);
  assert.match(detail.body.article.performance.index.regenerateReason, /Tulis ulang|tulis ulang/);
  const detailTop = await getJson(`/api/batches/${GSC_BATCH}/articles/site-b/201`);
  assert.equal(detailTop.body.article.gsc.gscGroup, 'indexed_top');
  assert.equal(detailTop.body.article.gsc.regenerate, false);
});

test('engine: data GSC palsu tetap dipakai saat --dry-run dengan fixture tanpa panggilan jaringan; skipPerformance mengabaikan fixture GSC', async () => {
  let fetchCalls = 0;
  const dry = await runAudit(baseAuditOptions(dir, {
    dbPath: path.join(dir, 'dry.db'), batchId: 'gsc-dry', dryRun: true, skipPerformance: false,
  }), { config, logger: silentLogger(), fetchImpl: async () => { fetchCalls++; throw new Error('tidak boleh fetch'); } });
  assert.equal(fetchCalls, 0);
  const byId = new Map(dry.results.map((x) => [x.wpPostId, x]));
  assert.equal(byId.get(102).gscGroup, 'not_indexed');
  assert.equal(byId.get(106).gscGroup, 'unknown');
  assert.equal(dry.stats.totals.gsc.regenerate.total, 7);
  assert.equal(fs.existsSync(path.join(dir, 'dry.db')), false, 'dry-run tidak menulis DB');

  const skipped = await runAudit(baseAuditOptions(dir, {
    dbPath: path.join(dir, 'skip.db'), batchId: 'gsc-skip', skipPerformance: true,
  }), { config, logger: silentLogger() });
  assert.deepEqual(skipped.stats.totals.gsc.groups, { indexed_top: 0, indexed_bottom: 0, not_indexed: 0, unknown: 11 });
  assert.equal(skipped.stats.totals.gsc.regenerate.total, 0);
  for (const r of skipped.results) {
    assert.equal(r.performanceStatus, 'skipped');
    assert.equal(r.gscGroup, 'unknown');
    assert.equal(r.regenerate, false);
  }
  try { skipped._db?.close(); } catch { /* ignore */ }
});

test('buildFixturePerformance: URL tak dikenal -> not_connected, tanpa data -> status not_connected', () => {
  const site = { gscSiteUrl: 'https://site-a.example/' };
  const articles = [{ wpPostId: 1, url: 'https://site-a.example/ada/' }, { wpPostId: 2, url: 'https://site-a.example/tidak-ada/' }];
  const perf = buildFixturePerformance({
    site, articles,
    fixtureData: { windowDays: 28, byPath: { '/ada/': { inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed' }, search: { clicks: 2, impressions: 20, ctr: 0.1, position: 5 } } } },
  });
  assert.equal(perf.status, 'ok');
  assert.equal(perf.source, 'fixture');
  assert.equal(perf.byArticle[1].gsc.status, 'ok');
  assert.equal(perf.byArticle[2].gsc.status, 'not_connected');
  assert.equal(classifyPerformance(perf.byArticle[2], config).gscGroup, 'unknown');

  const empty = buildFixturePerformance({ site, articles: [articles[1]], fixtureData: { byPath: {} } });
  assert.equal(empty.status, 'not_connected');
  assert.match(empty.error, /performance\.json/);
});
