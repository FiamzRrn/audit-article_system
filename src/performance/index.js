'use strict';

const { GscAdapter } = require('./googleSearchConsole');
const { Ga4Adapter } = require('./ga4');
const indexStatus = require('./indexStatus');

// Gabungkan status inspeksi index + search analytics menjadi satu status GSC per artikel.
function combineGscStatus(inspectStatus, searchStatus) {
  const parts = [inspectStatus, searchStatus];
  if (parts.every((s) => s === 'ok')) return 'ok';
  if (parts.some((s) => s === 'ok')) return 'partial';
  if (parts.every((s) => s === 'not_connected')) return 'not_connected';
  return 'error';
}

// Status Layer 3 per artikel dari hasil collectPerformance (bisa 'partial').
function articlePerformanceStatus(perfEntry, perf = {}) {
  const overall = perf.status || 'not_configured';
  if (overall === 'skipped' || overall === 'disabled' || overall === 'not_configured') return overall;
  if (!perfEntry) return overall;
  const g = perfEntry.gsc?.status;
  const a = perfEntry.ga4?.status;
  if (g === 'ok' || a === 'ok') return 'ok';
  if (g === 'partial') return 'partial';
  if (g === 'error' || a === 'error') return 'error';
  return 'not_connected';
}

function normalizePath(url) {
  let pathname = String(url || '/');
  try { pathname = new URL(url).pathname || '/'; } catch { /* biarkan apa adanya */ }
  const p = String(pathname || '/').replace(/\/+$/, '');
  return p || '/';
}

// Data GSC palsu dari fixture (performance.json) agar demo/test tidak butuh kredensial Google.
// Bentuk fixtureData: { byPath: { "/slug/": { inspect: {...}, search: {...} } } }
function buildFixturePerformance({ site = {}, articles = [], fixtureData = null } = {}) {
  const byPath = {};
  for (const [key, val] of Object.entries(fixtureData?.byPath || fixtureData?.byUrl || {})) {
    byPath[normalizePath(key)] = val;
  }
  const byArticle = {};
  const summary = {
    gsc: {
      status: 'not_connected', siteUrl: site.gscSiteUrl || '', reason: null, okCount: 0, partialCount: 0,
      errorCount: 0, inspectOkCount: 0, searchOkCount: 0, error: null, inspectError: null, source: 'fixture',
    },
    ga4: { status: 'not_connected', propertyId: site.ga4PropertyId || '', reason: 'GA4 tidak tersedia di fixture', okCount: 0, errorCount: 0 },
  };
  for (const article of articles) {
    const url = article.finalUrl || article.url;
    const spec = byPath[normalizePath(url)] || null;
    const inspect = spec && spec.inspect
      ? { status: 'ok', data: normalizeInspectData(spec.inspect) }
      : { status: 'not_connected', error: 'URL tidak ada di performance.json fixture' };
    const search = spec && spec.search
      ? { status: 'ok', data: normalizeSearchData(spec.search, configWindowDays(fixtureData)) }
      : { status: 'not_connected', error: 'URL tidak ada di performance.json fixture' };
    const gStatus = combineGscStatus(inspect.status, search.status);
    const error = spec ? null : 'URL tidak ada di performance.json fixture';
    byArticle[article.wpPostId] = {
      gsc: { status: gStatus, siteUrl: site.gscSiteUrl || '', inspect, search, error },
      ga4: { status: 'not_connected', error: 'GA4 tidak tersedia di fixture' },
    };
    if (gStatus === 'ok') summary.gsc.okCount++;
    else if (gStatus === 'partial') summary.gsc.partialCount++;
    if (inspect.status === 'ok') summary.gsc.inspectOkCount++;
    if (search.status === 'ok') summary.gsc.searchOkCount++;
  }
  if (summary.gsc.okCount > 0) summary.gsc.status = (summary.gsc.partialCount > 0 || summary.gsc.errorCount > 0) ? 'partial' : 'ok';
  else if (summary.gsc.partialCount > 0) summary.gsc.status = 'partial';
  const status = summary.gsc.status;
  return {
    status,
    byArticle,
    gsc: summary.gsc,
    ga4: summary.ga4,
    error: status === 'not_connected' ? 'Fixture tidak memiliki performance.json' : null,
    source: 'fixture',
  };
}

function configWindowDays(fixtureData) {
  return Number(fixtureData?.windowDays) || 28;
}

function normalizeInspectData(raw) {
  return {
    verdict: raw.verdict || '',
    coverageState: raw.coverageState || '',
    indexingState: raw.indexingState || '',
    robotsTxtState: raw.robotsTxtState || '',
    pageFetchState: raw.pageFetchState || '',
    lastCrawlTime: raw.lastCrawlTime || null,
    googleCanonical: raw.googleCanonical || null,
    userCanonical: raw.userCanonical || null,
    crawledAs: raw.crawledAs || null,
    sitemap: Array.isArray(raw.sitemap) ? raw.sitemap : [],
    inspectionResultLink: raw.inspectionResultLink || null,
  };
}

function normalizeSearchData(raw, windowDays) {
  return {
    clicks: Number(raw.clicks) || 0,
    impressions: Number(raw.impressions) || 0,
    ctr: Number(raw.ctr) || 0,
    position: Number(raw.position) || 0,
    windowDays,
  };
}

// Layer 3 (opsional): status index (URL Inspection API) + metrik pencarian (Search Analytics)
// + GA4 per artikel. Tanpa kredensial -> not_connected; kegagalan satu artikel tidak menggagalkan batch.
async function collectPerformance({
  site, articles = [], config = {}, env = process.env, fetchImpl = null, logger = null, skipReason = null, now = new Date(),
} = {}) {
  const byArticle = {};
  for (const a of articles) {
    byArticle[a.wpPostId] = {
      gsc: { status: 'not_connected', siteUrl: '', inspect: { status: 'not_connected', error: 'Belum dijalankan' }, search: { status: 'not_connected', error: 'Belum dijalankan' }, error: null },
      ga4: { status: 'not_connected' },
    };
  }
  const empty = {
    status: 'not_connected',
    byArticle,
    gsc: { status: 'not_connected', siteUrl: site.gscSiteUrl || '', reason: '', okCount: 0, partialCount: 0, errorCount: 0, inspectOkCount: 0, searchOkCount: 0 },
    ga4: { status: 'not_connected', propertyId: site.ga4PropertyId || '', reason: '', okCount: 0, errorCount: 0 },
    error: null,
  };
  if (config.performance?.enabled === false) return { ...empty, status: 'disabled', error: 'Layer 3 dinonaktifkan di config' };
  if (skipReason) return { ...empty, status: 'skipped', error: skipReason };

  const days = Number(config.performance?.windowDays || 28);
  const inspectEnabled = config.performance?.inspectIndexStatus !== false;
  const gsc = new GscAdapter({ siteUrl: site.gscSiteUrl, env, fetchImpl, days, now, logger });
  const ga4 = new Ga4Adapter({ propertyId: site.ga4PropertyId, env, fetchImpl, days, now, logger });

  const summary = {
    gsc: {
      status: gsc.status, siteUrl: gsc.siteUrl || '', reason: gsc.reason || null, okCount: 0, partialCount: 0,
      errorCount: 0, inspectOkCount: 0, searchOkCount: 0, error: null, inspectError: null,
    },
    ga4: { status: ga4.status, propertyId: ga4.propertyId || '', reason: ga4.reason || null, okCount: 0, errorCount: 0 },
  };

  for (const article of articles) {
    const url = article.finalUrl || article.url;
    let inspect;
    if (!inspectEnabled) {
      inspect = { status: 'not_connected', error: 'Inspeksi status index dinonaktifkan di config (performance.inspectIndexStatus=false)' };
    } else {
      try {
        inspect = await gsc.inspectUrl(url);
      } catch (err) {
        inspect = { status: 'error', error: err.message || String(err) };
      }
    }
    let search;
    try {
      search = await gsc.fetchForUrl(url);
    } catch (err) {
      search = { status: 'error', error: err.message || String(err) };
    }
    const gStatus = combineGscStatus(inspect.status, search.status);
    const gError = (inspect.status !== 'ok' && inspect.error) || (search.status !== 'ok' && search.error) || null;
    byArticle[article.wpPostId].gsc = {
      status: gStatus, siteUrl: gsc.siteUrl || '', inspect, search,
      error: gStatus === 'ok' ? null : (inspect.status === 'not_connected' && search.status === 'not_connected' ? (inspect.error || search.error || null) : gError),
    };
    if (gStatus === 'ok') summary.gsc.okCount++;
    else if (gStatus === 'partial') summary.gsc.partialCount++;
    else if (gStatus === 'error') { summary.gsc.errorCount++; if (!summary.gsc.error) summary.gsc.error = gError; }
    if (inspect.status === 'ok') summary.gsc.inspectOkCount++;
    else if (inspect.status === 'error' && !summary.gsc.inspectError) summary.gsc.inspectError = inspect.error || null;
    if (search.status === 'ok') summary.gsc.searchOkCount++;

    try {
      const a = await ga4.fetchForUrl(url);
      byArticle[article.wpPostId].ga4 = a;
      if (a.status === 'ok') summary.ga4.okCount++;
      if (a.status === 'error') { summary.ga4.errorCount++; if (!summary.ga4.error && a.error) summary.ga4.error = a.error; }
    } catch (err) {
      byArticle[article.wpPostId].ga4 = { status: 'error', error: err.message };
      summary.ga4.errorCount++;
      if (!summary.ga4.error) summary.ga4.error = err.message;
    }
  }

  // Status adapter yang punya kredensial tetapi gagal total -> error.
  if (summary.gsc.status === 'ok' && summary.gsc.errorCount > 0 && summary.gsc.okCount === 0 && summary.gsc.partialCount === 0) {
    summary.gsc.status = 'error'; summary.gsc.reason = summary.gsc.error || summary.gsc.reason;
  } else if (summary.gsc.status === 'ok' && (summary.gsc.partialCount > 0 || summary.gsc.errorCount > 0)) {
    summary.gsc.status = 'partial';
  }
  if (summary.ga4.status === 'ok' && summary.ga4.errorCount > 0 && summary.ga4.okCount === 0) summary.ga4.status = 'error';

  const statuses = [summary.gsc.status, summary.ga4.status];
  let status = 'not_connected';
  if (statuses.includes('ok')) status = statuses.every((s) => s === 'ok' || s === 'not_connected') ? 'ok' : 'partial';
  else if (statuses.includes('partial')) status = 'partial';
  else if (statuses.includes('error')) status = 'error';

  return { status, byArticle, gsc: summary.gsc, ga4: summary.ga4, error: summary.gsc.reason || summary.ga4.reason || summary.gsc.error || summary.ga4.error || null };
}

module.exports = {
  collectPerformance, GscAdapter, Ga4Adapter, combineGscStatus, articlePerformanceStatus,
  buildFixturePerformance, ...indexStatus,
};
