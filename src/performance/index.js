'use strict';

const { GscAdapter } = require('./googleSearchConsole');
const { Ga4Adapter } = require('./ga4');

// Layer 3 (opsional): metrik performa GSC + GA4 per artikel. Tanpa kredensial -> not_connected.
async function collectPerformance({
  site, articles = [], config = {}, env = process.env, fetchImpl = null, logger = null, skipReason = null, now = new Date(),
} = {}) {
  const byArticle = {};
  for (const a of articles) byArticle[a.wpPostId] = { gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' } };
  const empty = {
    status: 'not_connected', byArticle, gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' }, error: null,
  };
  if (config.performance?.enabled === false) return { ...empty, status: 'disabled', error: 'Layer 3 dinonaktifkan di config' };
  if (skipReason) return { ...empty, status: 'skipped', error: skipReason };

  const days = Number(config.performance?.windowDays || 28);
  const gsc = new GscAdapter({ siteUrl: site.gscSiteUrl, env, fetchImpl, days, now, logger });
  const ga4 = new Ga4Adapter({ propertyId: site.ga4PropertyId, env, fetchImpl, days, now, logger });

  const summary = {
    gsc: { status: gsc.status, siteUrl: gsc.siteUrl || '', reason: gsc.reason || null, okCount: 0, errorCount: 0 },
    ga4: { status: ga4.status, propertyId: ga4.propertyId || '', reason: ga4.reason || null, okCount: 0, errorCount: 0 },
  };

  for (const article of articles) {
    const url = article.finalUrl || article.url;
    try {
      const g = await gsc.fetchForUrl(url);
      byArticle[article.wpPostId].gsc = g;
      if (g.status === 'ok') summary.gsc.okCount++;
      if (g.status === 'error') { summary.gsc.errorCount++; if (!summary.gsc.error && g.error) summary.gsc.error = g.error; }
    } catch (err) {
      byArticle[article.wpPostId].gsc = { status: 'error', error: err.message };
      summary.gsc.errorCount++;
    }
    try {
      const a = await ga4.fetchForUrl(url);
      byArticle[article.wpPostId].ga4 = a;
      if (a.status === 'ok') summary.ga4.okCount++;
      if (a.status === 'error') { summary.ga4.errorCount++; if (!summary.ga4.error && a.error) summary.ga4.error = a.error; }
    } catch (err) {
      byArticle[article.wpPostId].ga4 = { status: 'error', error: err.message };
      summary.ga4.errorCount++;
    }
  }

  // Status adapter yang punya kredensial tetapi gagal total -> error.
  if (summary.gsc.status === 'ok' && summary.gsc.errorCount > 0 && summary.gsc.okCount === 0) summary.gsc.status = 'error';
  if (summary.ga4.status === 'ok' && summary.ga4.errorCount > 0 && summary.ga4.okCount === 0) summary.ga4.status = 'error';

  const statuses = [summary.gsc.status, summary.ga4.status];
  let status = 'not_connected';
  if (statuses.includes('ok')) status = statuses.every((s) => s === 'ok' || s === 'not_connected') ? 'ok' : 'partial';
  else if (statuses.includes('error')) status = 'error';

  return { status, byArticle, gsc: summary.gsc, ga4: summary.ga4, error: summary.gsc.error || summary.ga4.error || null };
}

module.exports = { collectPerformance, GscAdapter, Ga4Adapter };
