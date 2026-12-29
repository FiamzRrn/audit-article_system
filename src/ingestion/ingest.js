'use strict';

const { todayInTz, addDays, daysBetween, isValidDateStr, startOfUtcDayIso, endOfUtcDayIso } = require('../lib/util');
const { normalizeWpPost } = require('./wordpressClient');
const { extractPage } = require('../lib/html');
const { httpRequest } = require('../lib/http');

// Hitung window publikasi artikel.
// - Default: umur artikel targetAgeDays ± toleranceDays (zona waktu situs).
// - --from/--to: rentang tanggal publish eksplisit.
// - --all-unaudited: semua artikel publish berumur >= targetAgeDays yang belum pernah diaudit.
function computeWindow({
  now = new Date(),
  timezone = 'Asia/Jakarta',
  targetAgeDays = 30,
  toleranceDays = 5,
  from = '',
  to = '',
  allUnaudited = false,
} = {}) {
  const today = todayInTz(timezone, now);
  const target = Number(targetAgeDays);
  const tol = Number(toleranceDays);
  if (from && !isValidDateStr(from)) throw new Error(`--from tidak valid (format YYYY-MM-DD): ${from}`);
  if (to && !isValidDateStr(to)) throw new Error(`--to tidak valid (format YYYY-MM-DD): ${to}`);

  if (from || to) {
    const rangeFrom = from || '2000-01-01';
    const rangeTo = to || today;
    if (rangeFrom > rangeTo) throw new Error(`Rentang tanggal terbalik: ${rangeFrom} > ${rangeTo}`);
    return {
      mode: 'range',
      from: rangeFrom,
      to: rangeTo,
      after: startOfUtcDayIso(rangeFrom).replace('.000Z', ''),
      before: endOfUtcDayIso(rangeTo).replace('.999Z', ''),
      targetAgeDays: target,
      toleranceDays: tol,
      minAgeDays: null,
      today,
      label: `Publish ${rangeFrom} s.d. ${rangeTo}`,
    };
  }

  if (allUnaudited) {
    return {
      mode: 'all_unaudited',
      from: null,
      to: null,
      after: null,
      before: null,
      targetAgeDays: target,
      toleranceDays: tol,
      minAgeDays: target,
      today,
      label: `Semua artikel belum diaudit berumur >= ${target} hari`,
    };
  }

  const rangeFrom = addDays(today, -(target + tol));
  const rangeTo = addDays(today, -(target - tol));
  return {
    mode: 'window',
    from: rangeFrom,
    to: rangeTo,
    after: startOfUtcDayIso(rangeFrom).replace('.000Z', ''),
    before: endOfUtcDayIso(rangeTo).replace('.999Z', ''),
    targetAgeDays: target,
    toleranceDays: tol,
    minAgeDays: null,
    today,
    label: `Publish ${rangeFrom} s.d. ${rangeTo} (umur ${target - tol}–${target + tol} hari)`,
  };
}

function keyOf(siteId, wpPostId) {
  return `${siteId}:${wpPostId}`;
}

function buildLiveUrl(liveBaseUrl, articleUrl) {
  if (!liveBaseUrl) return articleUrl;
  try {
    const src = new URL(articleUrl);
    const base = liveBaseUrl.replace(/\/+$/, '');
    return `${base}${src.pathname}${src.search}`;
  } catch {
    return articleUrl;
  }
}

// Ambil daftar post publish dalam window + normalisasi + filter umur/sudah-audit.
async function ingestSite({
  site,
  source,
  config,
  window,
  existingKeys = new Set(),
  reAudit = false,
  now = new Date(),
  logger = null,
} = {}) {
  const perPage = Number(config.http?.wp?.perPage || 100);
  let listed;
  try {
    listed = await source.listAllPosts({
      status: 'publish',
      after: window.after || undefined,
      before: window.before || undefined,
      perPage,
      embed: true,
    });
  } catch (err) {
    return { ok: false, error: `Gagal mengambil daftar post: ${err.message}`, posts: [], skipped: [], terms: { categories: [], tags: [] } };
  }
  if (!listed || !listed.ok) {
    return { ok: false, error: listed?.error || 'Gagal mengambil daftar post dari WordPress', status: listed?.status, posts: [], skipped: [], terms: { categories: [], tags: [] } };
  }

  const categories = [];
  const tags = [];
  try {
    for (const taxonomy of ['categories', 'tags']) {
      if (typeof source.listTerms === 'function') {
        const res = await source.listTerms(taxonomy);
        if (res && res.ok && Array.isArray(res.terms)) {
          if (taxonomy === 'categories') categories.push(...res.terms);
          else tags.push(...res.terms);
        }
      }
    }
  } catch (err) {
    if (logger) logger.warn(`[${site.id}] Gagal mengambil terms: ${err.message}`);
  }
  const categoriesById = new Map(categories.map((c) => [Number(c.id), { id: Number(c.id), name: c.name || '', slug: c.slug || '' }]));
  const tagsById = new Map(tags.map((t) => [Number(t.id), { id: Number(t.id), name: t.name || '', slug: t.slug || '' }]));

  const posts = [];
  const skipped = [];
  for (const raw of listed.posts || []) {
    const post = normalizeWpPost(raw, { site, categoriesById, tagsById });
    if (!post.wpPostId) continue;
    if (window.mode === 'all_unaudited' && window.minAgeDays !== null) {
      const age = daysBetween(post.publishedAt, now);
      if (age === null || age < window.minAgeDays) {
        skipped.push({ wpPostId: post.wpPostId, title: post.title, url: post.url, reason: 'too_young', ageDays: age === null ? null : Number(age.toFixed(1)) });
        continue;
      }
    }
    if (!reAudit && existingKeys.has(keyOf(site.id, post.wpPostId))) {
      skipped.push({ wpPostId: post.wpPostId, title: post.title, url: post.url, reason: 'already_audited' });
      continue;
    }
    posts.push(post);
  }
  return { ok: true, error: null, posts, skipped, terms: { categories, tags }, totalFromSource: (listed.posts || []).length };
}

// Ambil halaman live (HTML) untuk satu artikel lalu ekstrak dengan cheerio.
async function loadArticlePage({ article, source, site, liveBaseUrl = '', config, logger = null } = {}) {
  const target = buildLiveUrl(liveBaseUrl, article.url);
  const liveCfg = config.http?.live || {};
  let live;
  try {
    if (typeof source.getLive === 'function') {
      live = await source.getLive(target);
    } else {
      live = await httpRequest(target, {
        timeoutMs: liveCfg.timeoutMs || 15000,
        retries: liveCfg.retries ?? 2,
        retryBaseMs: liveCfg.retryBaseMs || 500,
        maxRedirects: 5,
      });
    }
  } catch (err) {
    live = { ok: false, status: 0, body: '', html: '', finalUrl: target, redirects: [], headers: {}, error: err.message };
  }
  const html = live.html !== undefined ? String(live.html || '') : String(live.body || '');
  const headers = live.headers || {};
  const xRobots = headers['x-robots-tag'] || '';
  const finalUrl = live.finalUrl || target;
  let page = null;
  if (html) {
    try {
      page = extractPage(html, finalUrl, { xRobots });
    } catch (err) {
      if (logger) logger.warn(`[${site.id}] Gagal mengekstrak HTML #${article.wpPostId}: ${err.message}`);
      page = null;
    }
  }
  return {
    ok: Boolean(live.ok),
    status: Number(live.status) || 0,
    finalUrl,
    requestedUrl: target,
    redirects: live.redirects || [],
    headers,
    xRobots,
    html,
    page,
    error: live.error || null,
    externalUnverified: Boolean(live.externalUnverified),
  };
}

module.exports = { computeWindow, ingestSite, loadArticlePage, buildLiveUrl, keyOf };
