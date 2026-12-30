'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const {
  loadConfig, getConfiguredSites, resolveFromRoot,
} = require('../lib/config');
const { openAuditDb, resolveDbPath, getSiteRow, upsertSite } = require('../lib/db');
const { createLogger } = require('../lib/logger');
const { WordPressClient } = require('../ingestion/wordpressClient');
const { FixtureSource } = require('../ingestion/fixtureSource');
const { loadGeneratorRows, normalizeGeneratorRow } = require('../ingestion/generatorDb');
const { reconcileSite } = require('../ingestion/reconcile');
const {
  computeWindow, ingestSite, loadArticlePage, keyOf,
} = require('../ingestion/ingest');
const { groupSiteArticles, buildGroupRows } = require('../grouping/grouping');
const { runLayer1 } = require('./layer1');
const {
  combineScores, decideBucket, applyMergeDecisions, buildTopIssues, buildRecommendations, BUCKETS,
} = require('./scoring');
const { loadPromptTemplate, loadOutputSchema } = require('./schema');
const { runLayer2 } = require('./layer2');
const { GeminiClient } = require('./geminiClient');
const {
  collectPerformance, buildFixturePerformance, articlePerformanceStatus,
  classifyPerformance, summarizeGscGroups, GSC_GROUP_ORDER, gscGroupLabel,
} = require('../performance');
const { writeReports } = require('../reporting/report');
const { httpRequest } = require('../lib/http');
const { mapLimit, sleep } = require('../lib/concurrency');
const {
  canonicalForm, slugify, sha256, nowIso, hashShort, round, todayInTz, safeJsonParse,
} = require('../lib/util');

function parseJsonSafe(text, fallback) {
  const out = safeJsonParse(text, undefined);
  return out === undefined || out === null ? fallback : out;
}

function resolveSitesForRun({ options, env, logger }) {
  const wanted = Array.isArray(options.sites) && options.sites.length ? new Set(options.sites) : null;
  if (options.source === 'fixtures') {
    const dirs = Array.isArray(options.fixtures) ? options.fixtures : (options.fixtures ? [options.fixtures] : []);
    if (!dirs.length) throw new Error('Mode fixtures membutuhkan --fixtures <folder>');
    const siteDirs = [];
    for (const rawDir of dirs) {
      const dir = resolveFromRoot(rawDir);
      if (!fs.existsSync(dir)) throw new Error(`Folder fixture tidak ditemukan: ${dir}`);
      if (fs.existsSync(path.join(dir, 'site.json'))) {
        siteDirs.push(dir);
      } else {
        const subs = fs.readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'site.json')))
          .map((d) => path.join(dir, d.name))
          .sort();
        siteDirs.push(...subs);
      }
    }
    if (!siteDirs.length) throw new Error('Tidak ada fixture situs (site.json) ditemukan');
    const sites = [];
    for (const dir of siteDirs) {
      let src;
      try {
        src = new FixtureSource(dir);
      } catch (err) {
        logger.warn(`Fixture dilewati (${dir}): ${err.message}`);
        continue;
      }
      const s = src.site;
      sites.push({
        id: s.id, name: s.name, url: s.url, host: new URL(s.url).host, username: s.username, appPassword: s.appPassword,
        sourceLabel: s.sourceLabel, generator: s.generator, promptVersion: s.promptVersion, aiModel: s.aiModel,
        language: s.language, timezone: s.timezone, liveBaseUrl: s.liveBaseUrl || '', generatorDbUrl: '',
        generatorDbWebsiteIds: [], generatorExportFile: '', gscSiteUrl: s.gscSiteUrl || '', ga4PropertyId: s.ga4PropertyId || '',
        enabled: true, configErrors: [], fixtureDir: dir, isFixture: true,
      });
    }
    const filtered = wanted ? sites.filter((s) => wanted.has(s.id)) : sites;
    if (!filtered.length) throw new Error(`Tidak ada fixture situs yang cocok dengan filter --sites`);
    return { sites: filtered, sitesConfigFile: null };
  }
  const { file, sites } = getConfiguredSites({ sitesConfigPath: options.sitesConfigPath, env, enabledOnly: true, ids: options.sites || null });
  if (!sites.length) {
    throw new Error('Tidak ada situs aktif di config/sites.json. Salin config/sites.example.json, isi situs dengan enabled=true, dan lengkapi environment variable kredensial.');
  }
  return { sites, sitesConfigFile: file };
}

function loadExistingAuditedKeys(db) {
  const keys = new Set();
  if (!db) return keys;
  try {
    const rows = db.all('SELECT site_id, wp_post_id FROM audited_articles');
    for (const r of rows) keys.add(keyOf(r.site_id, r.wp_post_id));
  } catch { /* tabel belum ada */ }
  return keys;
}

function openReadOnlyDb(dbPath) {
  if (!fs.existsSync(dbPath)) return null;
  try {
    const sqlite = new DatabaseSync(dbPath, { readOnly: true });
    return {
      raw: sqlite,
      get(sql, list = []) { return sqlite.prepare(sql).get(...list) || null; },
      all(sql, list = []) { return sqlite.prepare(sql).all(...list); },
      close() { try { sqlite.close(); } catch { /* ignore */ } },
    };
  } catch {
    return null;
  }
}

function defaultBatchId(sites, now, timezone) {
  const day = todayInTz(timezone || 'Asia/Jakarta', now).replace(/-/g, '');
  return `audit-${day}-${hashShort(sites.map((s) => s.id).join(','), 6)}`;
}

function deriveKeyword(article) {
  const fromSlug = String(article.slug || '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (fromSlug) return fromSlug;
  return String(article.title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function runLinkChecks({ source, site, pages, articles, config, logger, fetchImpl = null }) {
  const linkCfg = config.http?.linkCheck || {};
  const enabled = linkCfg.enabled !== false;
  const result = { internal: null, external: null, images: null };
  if (!enabled) return result;

  const internalUrls = new Map();
  const externalUrls = new Map();
  const imageUrls = new Map();
  for (const article of articles) {
    const info = pages.get(article.wpPostId);
    const page = info?.page;
    if (!page) continue;
    for (const link of page.links || []) {
      if (link.isInternal && !link.isSelf) {
        if (!internalUrls.has(canonicalForm(link.resolved))) internalUrls.set(canonicalForm(link.resolved), link.resolved);
      } else if (link.isExternal && linkCfg.checkExternal !== false) {
        if (!externalUrls.has(canonicalForm(link.resolved))) externalUrls.set(canonicalForm(link.resolved), link.resolved);
      }
    }
    for (const img of page.images || []) {
      if (img.resolved && /^https?:/i.test(img.resolved)) {
        if (!imageUrls.has(canonicalForm(img.resolved))) imageUrls.set(canonicalForm(img.resolved), img.resolved);
      }
    }
  }

  const maxPerArticle = Number(linkCfg.maxLinksPerArticle || 30);
  const cap = (map) => new Map([...map.entries()].slice(0, Math.max(maxPerArticle * Math.max(articles.length, 1), 60)));

  async function checkOne(url) {
    try {
      if (typeof source.getLive === 'function') {
        const res = await source.getLive(url);
        return { ok: Boolean(res.ok), status: Number(res.status) || 0, finalUrl: res.finalUrl || url, error: res.error || null, unverified: Boolean(res.externalUnverified) };
      }
      const res = await httpRequest(url, {
        method: 'GET', readBody: false, timeoutMs: linkCfg.timeoutMs || 8000, retries: linkCfg.retries ?? 1,
        retryBaseMs: 400, maxRedirects: 5, fetchImpl: fetchImpl || undefined,
      });
      return { ok: Boolean(res.ok), status: Number(res.status) || 0, finalUrl: res.finalUrl || url, error: res.error || null };
    } catch (err) {
      return { ok: false, status: 0, finalUrl: url, error: err.message };
    }
  }

  async function checkMap(urlMap) {
    const entries = [...cap(urlMap).entries()];
    const out = new Map();
    const concurrency = Math.max(1, Number(linkCfg.maxConcurrency || 4));
    const results = await mapLimit(entries, concurrency, async ([, url]) => ({ url, res: await checkOne(url) }));
    for (let i = 0; i < entries.length; i++) {
      const [key, url] = entries[i];
      const r = results[i];
      out.set(key, r && r.ok ? { url, ...r.value.res } : { url, ok: false, status: 0, error: r?.error?.message || 'gagal' });
    }
    return out;
  }

  const [internal, external, images] = await Promise.all([checkMap(internalUrls), checkMap(externalUrls), checkMap(imageUrls)]);
  result.internal = internal;
  result.external = external;
  result.images = images;
  if (logger) logger.debug(`[${site.id}] Cek link: ${internal.size} internal, ${external.size} eksternal, ${images.size} gambar`);
  return result;
}

function emptyTotals() {
  return {
    articlesAudited: 0, articlesFromSource: 0, skipped: 0, buckets: {},
    llm: { ok: 0, failed: 0, skipped: 0, calls: 0, costUsd: 0, estimatedCostUsd: 0 },
    performance: {}, reconciliation: {},
    gsc: summarizeGscGroups([]),
  };
}

function countBy(obj, key) {
  const k = key || 'unknown';
  obj[k] = (obj[k] || 0) + 1;
}

function buildSiteGroupRows({ db, batchId, siteId, newResults, taxonomyFlags, topPositionMax = 10 }) {
  // Gabungkan artikel lama (resume batch yang sama) + hasil baru agar agregat selalu lengkap.
  const union = new Map();
  if (db) {
    const rows = db.all('SELECT wp_post_id, title, total_score, action_bucket, priority, intent, cohort_week, cohort_month, cluster_id, cluster_label, categories_json, canonical_target, gsc_group, regenerate, layer3_json FROM audited_articles WHERE batch_id = ? AND site_id = ?', [batchId, siteId]);
    for (const r of rows) {
      const l3 = parseJsonSafe(r.layer3_json, {});
      const gscGroup = r.gsc_group || l3?.performance?.index?.gscGroup || l3?.gsc?.gscGroup || 'unknown';
      const regenerate = r.regenerate !== null && r.regenerate !== undefined ? Boolean(Number(r.regenerate)) : Boolean(l3?.gsc?.regenerate);
      union.set(r.wp_post_id, {
        wpPostId: r.wp_post_id, title: r.title, totalScore: r.total_score, bucket: r.action_bucket, priority: r.priority,
        intent: r.intent, cohortWeek: r.cohort_week, cohortMonth: r.cohort_month, clusterId: r.cluster_id, clusterLabel: r.cluster_label,
        categories: parseJsonSafe(r.categories_json, []), canonicalTarget: r.canonical_target,
        gscGroup, gscGroupLabel: gscGroupLabel(gscGroup, topPositionMax), regenerate,
      });
    }
  }
  for (const r of newResults) {
    union.set(r.wpPostId, {
      wpPostId: r.wpPostId, title: r.title, totalScore: r.totalScore, bucket: r.actionBucket, priority: r.priority,
      intent: r.intent, cohortWeek: r.cohortWeek, cohortMonth: r.cohortMonth, clusterId: r.clusterId, clusterLabel: r.clusterLabel,
      categories: r.categories, canonicalTarget: r.canonicalTarget,
      gscGroup: r.gscGroup || r.gsc?.gscGroup || 'unknown',
      gscGroupLabel: r.gsc?.gscGroupLabel || gscGroupLabel(r.gscGroup || 'unknown', topPositionMax),
      regenerate: Boolean(r.regenerate),
    });
  }
  return buildGroupRows([...union.values()], { siteId, taxonomyFlags });
}

async function runAudit(options = {}, deps = {}) {
  const quiet = options.quiet !== undefined ? options.quiet : !deps.logger;
  const logger = deps.logger || createLogger({ quiet: Boolean(quiet) });
  const env = deps.env || process.env;
  const config = deps.config || loadConfig(options.configPath);
  const now = options.now ? new Date(options.now) : new Date();
  const sourceMode = options.source === 'fixtures' ? 'fixtures' : 'wordpress';
  const dryRun = Boolean(options.dryRun);
  const usesInjectedClient = Boolean(deps.geminiClient);
  const fetchImpl = deps.fetchImpl || null;

  const { sites, sitesConfigFile } = resolveSitesForRun({ options, env, logger });
  const dbPath = resolveDbPath(options.dbPath);
  let db = deps.db || null;
  let roDb = null;
  if (!db) {
    if (dryRun) roDb = openReadOnlyDb(dbPath);
    else db = openAuditDb(dbPath);
  }
  const readDb = db || roDb;
  const existingKeys = loadExistingAuditedKeys(readDb);

  const batchId = options.batchId || defaultBatchId(sites, now, config.timezone);
  const targetAgeDays = options.windowDays !== undefined && options.windowDays !== null ? Number(options.windowDays) : Number(config.window.targetAgeDays);
  const toleranceDays = options.toleranceDays !== undefined && options.toleranceDays !== null ? Number(options.toleranceDays) : Number(config.window.toleranceDays);
  const windowOptions = {
    now, targetAgeDays, toleranceDays, from: options.from || '', to: options.to || '', allUnaudited: Boolean(options.allUnaudited),
  };

  // Prompt & schema Layer 2 (dimuat dari folder prompts/, bukan hardcode).
  const promptFile = options.promptFile || config.llm?.promptFile || 'prompts/layer2-review.md';
  const schemaFile = options.schemaFile || config.llm?.schemaFile || 'prompts/layer2-review.schema.json';
  const promptTemplate = loadPromptTemplate(promptFile);
  const { schema: outputSchema } = loadOutputSchema(schemaFile);
  const llmEnabled = config.llm?.enabled !== false;
  const apiKey = options.geminiApiKey || deps.apiKey || env.GEMINI_API_KEY || '';
  const llmModel = options.llmModel || env.GEMINI_MODEL || config.llm?.model || 'gemini-3.5-flash-lite';
  const priceInputPerMTok = Number(env.GEMINI_PRICE_INPUT_PER_MTOK || config.llm?.priceInputPerMTok || 0.1);
  const priceOutputPerMTok = Number(env.GEMINI_PRICE_OUTPUT_PER_MTOK || config.llm?.priceOutputPerMTok || 0.4);
  const geminiClient = deps.geminiClient || new GeminiClient({
    apiKey, model: llmModel, timeoutMs: Number(config.llm?.timeoutMs || 45000), retries: Number(config.llm?.retries ?? 2),
    retryBaseMs: Number(config.llm?.retryBaseMs || 2000), priceInputPerMTok, priceOutputPerMTok,
    estimateCharsPerToken: Number(config.llm?.estimateCharsPerToken || 4), logger, fetchImpl: deps.geminiFetchImpl || null,
  });
  const maxLlmArticles = options.maxLlm !== undefined && options.maxLlm !== null
    ? Number(options.maxLlm) : Number(config.llm?.maxArticlesPerBatch ?? 200);
  const maxCostUsd = options.maxCostUsd !== undefined && options.maxCostUsd !== null
    ? Number(options.maxCostUsd) : Number(config.llm?.maxEstimatedCostUsd ?? 5);
  const llmDelayMs = options.llmDelayMs !== undefined
    ? Number(options.llmDelayMs) : (usesInjectedClient ? 0 : Number(config.llm?.delayMs || 0));
  const estimateOnly = Boolean(options.estimateOnly);
  const baseLlmSkipReason = options.noLlm
    ? 'Dinonaktifkan oleh --no-llm'
    : (!llmEnabled ? 'Layer 2 dinonaktifkan di config (llm.enabled=false)' : (dryRun ? 'Dry-run: panggilan LLM tidak dilakukan' : null));

  const llmState = { articles: 0, costUsd: 0, estimatedCostUsd: 0, lastCallAt: 0 };

  const totals = emptyTotals();
  const siteStats = [];
  const allResults = [];
  const allSkipped = [];
  const runErrors = [];

  const batchOptions = {
    source: sourceMode, fixtures: options.fixtures || null, sites: sites.map((s) => s.id),
    targetAgeDays, toleranceDays, from: options.from || null, to: options.to || null,
    allUnaudited: Boolean(options.allUnaudited), reAudit: Boolean(options.reAudit), dryRun, noLlm: Boolean(options.noLlm || !llmEnabled),
    estimateOnly, maxLlm: maxLlmArticles, liveBase: options.liveBase || null, promptVersion: promptTemplate.version,
    promptFile: promptTemplate.file ? path.relative(process.cwd(), promptTemplate.file) : promptFile, topPriorities: Number(config.reporting?.topPriorities || 10),
    generatedAt: now.toISOString(),
  };

  // Siapkan baris batch (resume: baris lama dipertahankan).
  if (db && !dryRun) {
    const existing = db.get('SELECT * FROM audit_batches WHERE batch_id = ?', [batchId]);
    if (!existing) {
      db.run(`INSERT INTO audit_batches (batch_id, started_at, status, options_json, window_from, window_to, site_ids_json, stats_json, cost_usd)
              VALUES (?, ?, 'running', ?, ?, ?, ?, ?, 0)`,
      [batchId, nowIso(), JSON.stringify(batchOptions), null, null, JSON.stringify(sites.map((s) => s.id)), JSON.stringify({ totals, sites: [] })]);
    } else {
      db.run("UPDATE audit_batches SET status = 'running', finished_at = NULL, error = NULL, options_json = ?, site_ids_json = ? WHERE batch_id = ?",
        [JSON.stringify(batchOptions), JSON.stringify(sites.map((s) => s.id)), batchId]);
    }
  }
  if (!db && !dryRun) db = openAuditDb(dbPath);
  // Simpan metadata situs (tanpa kredensial) agar dashboard & audit berikutnya tahu situs mana yang pernah diproses.
  if (db && !dryRun) {
    try {
      for (const site of sites) {
        const exists = Boolean(getSiteRow(db, site.id));
        upsertSite(db, {
          id: site.id, name: site.name, url: site.url, sourceLabel: site.sourceLabel || 'manual',
          language: site.language || 'id', timezone: site.timezone || config.timezone || 'Asia/Jakarta', enabled: site.enabled !== false,
        }, { isUpdate: exists });
      }
    } catch (err) {
      logger.warn(`Gagal menyimpan metadata situs: ${err.message}`);
    }
  }

  logger.info(`Batch ${batchId} | sumber=${sourceMode} | situs=${sites.map((s) => s.id).join(', ')} | mode=${dryRun ? 'dry-run' : (options.reAudit ? 're-audit' : 'normal')}${baseLlmSkipReason ? ` | LLM: ${baseLlmSkipReason}` : ''}`);

  for (const site of sites) {
    const siteStat = {
      siteId: site.id, siteName: site.name, url: site.url, status: 'ok', error: null, window: null,
      articlesFromSource: 0, articlesAudited: 0, avgScore: null, buckets: {},
      skipped: [], llm: { ok: 0, failed: 0, skipped: 0 }, reconciliation: null, performance: null,
      gsc: summarizeGscGroups([]),
    };
    siteStats.push(siteStat);
    let source = null;
    let window = null;
    try {
      window = computeWindow({ ...windowOptions, timezone: site.timezone || config.timezone || 'Asia/Jakarta' });
      siteStat.window = { mode: window.mode, from: window.from, to: window.to, label: window.label, today: window.today };
      if (site.configErrors && site.configErrors.length) {
        throw new Error(`Konfigurasi situs belum lengkap: ${site.configErrors.join('; ')}`);
      }
      if (site.isFixture) {
        source = new FixtureSource(site.fixtureDir);
      } else {
        source = new WordPressClient({
          baseUrl: site.url, username: site.username, appPassword: site.appPassword,
          httpConfig: config.http?.wp || {}, logger, fetchImpl: deps.fetchImpl || null,
        });
      }
      const conn = await source.testConnection();
      if (!conn.ok) throw new Error(conn.message || `Koneksi ke sumber gagal (status ${conn.status})`);

      const ing = await ingestSite({
        site, source, config, window, existingKeys, reAudit: Boolean(options.reAudit), now, logger,
      });
      if (!ing.ok) throw new Error(ing.error || 'Gagal mengambil daftar artikel');
      siteStat.articlesFromSource = Number(ing.totalFromSource || 0);
      for (const sk of ing.skipped) {
        siteStat.skipped.push(sk);
        allSkipped.push({ siteId: site.id, ...sk });
      }
      totals.articlesFromSource += siteStat.articlesFromSource;
      totals.skipped += ing.skipped.length;
      if (!ing.posts.length) {
        logger.info(`[${site.id}] ${window.label}: tidak ada artikel baru untuk diaudit (${ing.skipped.length} dilewati).`);
        siteStat.window.label = window.label;
        continue;
      }

      // Rekonsiliasi generator
      let generator;
      if (site.isFixture && !options.generatorExport) {
        const rows = typeof source.generatorRows === 'function' ? source.generatorRows() : null;
        generator = rows
          ? { available: true, source: 'export', rows: rows.map((r) => normalizeGeneratorRow(r, 'export')).filter(Boolean), error: null }
          : { available: false, source: 'none', rows: [], error: null };
      } else {
        generator = await loadGeneratorRows({ site, exportFile: options.generatorExport || null, logger });
      }
      const recon = await reconcileSite({
        site,
        wpArticles: ing.posts.map((a) => ({ wpPostId: a.wpPostId, slug: a.slug, url: a.url, title: a.title, status: a.status })),
        generator, getPost: (id) => source.getPost(id), logger,
      });
      siteStat.reconciliation = { status: recon.status, source: recon.source, summary: recon.summary, error: recon.error, findings: recon.findings.length };

      // Halaman live + ekstraksi
      const pages = new Map();
      const liveBaseUrl = options.liveBase !== undefined ? options.liveBase : (site.liveBaseUrl || '');
      await mapLimit(ing.posts, 4, async (article) => {
        const info = await loadArticlePage({ article, source, site, liveBaseUrl, config, logger });
        pages.set(article.wpPostId, info);
        if (!info.ok) logger.warn(`[${site.id}] Halaman live #${article.wpPostId} (${article.url}) gagal: HTTP ${info.status}${info.error ? ` — ${info.error}` : ''}`);
      });

      // Cek link & gambar (cache per URL unik)
      const linkResults = await runLinkChecks({ source, site, pages, articles: ing.posts, config, logger, fetchImpl: deps.fetchImpl || null });

      // Peta inbound link internal antar artikel batch
      const articleIndexByUrl = new Map(ing.posts.map((a) => [canonicalForm(a.url), a.wpPostId]));
      const inbound = new Map();
      for (const article of ing.posts) {
        const page = pages.get(article.wpPostId)?.page;
        if (!page) continue;
        for (const link of page.links || []) {
          if (!link.isInternal || link.isSelf) continue;
          const targetId = articleIndexByUrl.get(canonicalForm(link.resolved));
          if (targetId === undefined || targetId === article.wpPostId) continue;
          if (!inbound.has(targetId)) inbound.set(targetId, new Set());
          inbound.get(targetId).add(article.wpPostId);
        }
      }

      // Pengelompokan: cohort, intent, klaster, overlap, taksonomi
      const keywords = new Map();
      for (const article of ing.posts) {
        const recInfo = recon.byWpPostId[article.wpPostId];
        keywords.set(article.wpPostId, String(recInfo?.keyword || '').trim() || deriveKeyword(article));
      }
      const grouped = groupSiteArticles(ing.posts.map((a) => ({
        wpPostId: a.wpPostId, slug: a.slug, title: a.title, keyword: keywords.get(a.wpPostId),
        contentText: pages.get(a.wpPostId)?.page?.contentText || a.contentText || '',
        categories: a.categories || [], tags: a.tags || [], publishedAt: a.publishedAt,
      })), { config });

      // Layer 3 performa (opsional): URL Inspection + Search Analytics GSC + GA4.
      // Mode fixtures dengan performance.json memakai data GSC palsu (tanpa jaringan) agar
      // pengelompokan terindex atas/bawah/tidak terindex bisa didemokan tanpa kredensial Google.
      const perfArticles = ing.posts.map((a) => ({ wpPostId: a.wpPostId, url: a.url, finalUrl: pages.get(a.wpPostId)?.finalUrl || a.url }));
      const fixturePerfData = site.isFixture && source && source.performance && typeof source.performance === 'object'
        ? source.performance : null;
      let perf;
      if (fixturePerfData && !options.skipPerformance && config.performance?.enabled !== false) {
        perf = buildFixturePerformance({ site, articles: perfArticles, fixtureData: fixturePerfData });
      } else {
        perf = await collectPerformance({
          site, articles: perfArticles, config, env, fetchImpl: deps.fetchImpl || null, logger, now,
          skipReason: dryRun ? 'Dry-run: Layer 3 tidak dihubungi' : (options.skipPerformance ? 'Dinonaktifkan oleh opsi' : null),
        });
      }
      siteStat.performance = { status: perf.status, gsc: perf.gsc, ga4: perf.ga4, error: perf.error, source: perf.source || 'live' };

      // Layer 1 + Layer 2 + skor per artikel
      const siteResults = [];
      for (const article of ing.posts) {
        const id = article.wpPostId;
        const pageInfo = pages.get(id) || { ok: false, status: 0, page: null, finalUrl: article.url, redirects: [], error: 'tidak diproses' };
        const g = grouped.byId.get(id);
        const recInfo = recon.byWpPostId[id] || { status: recon.status, kinds: [], generatorArticleId: null, detail: recon.error };
        const keyword = keywords.get(id);
        const overlapState = g.overlapState || { max: 0, kind: null, cannibalPairs: [], mergePairs: [] };

        const ctx = {
          article,
          page: pageInfo.page,
          live: { ok: pageInfo.ok, status: pageInfo.status, finalUrl: pageInfo.finalUrl, redirects: pageInfo.redirects, error: pageInfo.error },
          keyword,
          site,
          peerCount: ing.posts.length,
          inboundCount: inbound.get(id)?.size || 0,
          overlap: {
            max: overlapState.max, kind: overlapState.kind, cannibalPairs: overlapState.cannibalPairs || [],
            mergePairs: overlapState.mergePairs || [], contentMax: g.overlapContentMax || 0, contentMaxPartner: g.overlapContentMaxPartner || null,
          },
          cluster: {
            size: g.clusterSize || 1, label: g.clusterLabel || '', consistent: g.clusterConsistent !== false,
            categories: g.clusterCategories || [], id: g.clusterId,
          },
          taxonomy: g.taxonomyFlags || {},
          linkResults,
        };
        const layer1 = runLayer1(ctx, config);

        // Layer 2
        let skipReason = baseLlmSkipReason;
        if (!skipReason && !estimateOnly) {
          if (llmState.articles >= maxLlmArticles) skipReason = `Batas maksimum artikel LLM (${maxLlmArticles}) tercapai`;
          else if (llmState.costUsd >= maxCostUsd) skipReason = `Batas biaya LLM ($${maxCostUsd}) tercapai`;
        }
        if (!skipReason && !estimateOnly && llmDelayMs > 0 && llmState.lastCallAt > 0) {
          const wait = llmDelayMs - (Date.now() - llmState.lastCallAt);
          if (wait > 0) await sleep(wait);
        }
        const layer2 = await runLayer2({
          article, page: pageInfo.page, keyword, intent: g.intent, clusterLabel: g.clusterLabel,
          checks: layer1.checks, layer1Scores: layer1.components, site, config, promptTemplate, outputSchema,
          apiKey, model: llmModel, client: usesInjectedClient ? geminiClient : undefined, skipReason, now, logger,
          estimateOnly, priceInputPerMTok, priceOutputPerMTok, fetchImpl: deps.geminiFetchImpl || null,
          temperature: options.llmTemperature,
        });
        if (estimateOnly) {
          llmState.estimatedCostUsd = round(llmState.estimatedCostUsd + Number(layer2.usage?.costUsd || 0), 6);
        } else if (layer2.status === 'ok' || layer2.status === 'failed') {
          llmState.articles += 1;
          llmState.costUsd = round(llmState.costUsd + Number(layer2.usage?.costUsd || 0), 6);
          llmState.lastCallAt = Date.now();
        }

        const layer2Data = layer2.status === 'ok' ? layer2.data : null;
        const combined = combineScores({ layer1Checks: layer1.checks, layer2Data, config });
        const decision = decideBucket({
          total: combined.total, checks: layer1.checks, layer2: layer2Data, wordCount: layer1.wordCount, config,
        });

        const contentText = pageInfo.page?.contentText || article.contentText || '';
        const contentHtml = pageInfo.page?.contentHtml || article.contentHtml || '';
        const generatorInfo = {
          generator: site.generator, promptVersion: recInfo.promptVersion || site.promptVersion || '',
          aiModel: recInfo.aiModel || site.aiModel || '', status: recInfo.status,
          kinds: recInfo.kinds || [], generatorArticleId: recInfo.generatorArticleId ?? null, detail: recInfo.detail || null,
          source: generator.source || 'none',
        };
        const perfEntry = perf.byArticle[id] || null;
        // Klasifikasi GSC: terindex atas / terindex bawah / tidak terindex / belum diketahui
        // + keputusan regenerate (tulis ulang lalu ajukan index ulang).
        const gsc = classifyPerformance(perfEntry, config);
        const performance = {
          status: articlePerformanceStatus(perfEntry, perf),
          overall: perf.status,
          source: perf.source || 'live',
          gscStatus: gsc.gscStatus,
          index: gsc,
          gsc: perfEntry?.gsc || null,
          ga4: perfEntry?.ga4 || null,
        };

        let comparison = null;
        if (readDb) {
          try {
            const prev = readDb.get(
              `SELECT h.batch_id, h.total_score, h.action_bucket, h.audited_at FROM audit_history h
                WHERE h.site_id = ? AND h.wp_post_id = ? AND h.batch_id <> ? ORDER BY h.audited_at DESC, h.id DESC LIMIT 1`,
              [site.id, id, batchId]
            );
            if (prev) {
              comparison = {
                previousBatchId: prev.batch_id, previousScore: prev.total_score === null ? null : round(prev.total_score, 1),
                previousBucket: prev.action_bucket,
                scoreDelta: prev.total_score === null ? null : round(combined.total - Number(prev.total_score), 1),
                bucketChanged: prev.action_bucket !== decision.bucket, previousAuditedAt: prev.audited_at,
              };
            }
          } catch { /* riwayat belum ada */ }
        }

        const taxonomyFlags = [];
        if (g.taxonomyFlags?.uncategorized) taxonomyFlags.push('uncategorized');
        if (g.taxonomyFlags?.noTags) taxonomyFlags.push('no_tags');
        if (g.taxonomyFlags?.excessiveTags) taxonomyFlags.push('excessive_tags');
        if (g.taxonomyFlags?.duplicateTag) taxonomyFlags.push('duplicate_tag');
        if (g.clusterConsistent === false) taxonomyFlags.push('inconsistent_cluster_category');

        const result = {
          siteId: site.id, sourceLabel: site.sourceLabel, wpPostId: id, url: article.url, finalUrl: pageInfo.finalUrl,
          slug: article.slug, title: article.title, publishedAt: article.publishedAt, modifiedAt: article.modifiedAt,
          author: article.author === null || article.author === undefined ? null : String(article.author),
          categories: article.categories || [], tags: article.tags || [],
          keyword, metaTitle: pageInfo.page?.title || '', metaDescription: pageInfo.page?.metaDescription || '',
          contentHtml, contentText, contentHash: sha256(contentText), wordCount: layer1.wordCount,
          cohortWeek: g.cohortWeek, cohortMonth: g.cohortMonth, intent: g.intent, intentConfidence: g.intentConfidence,
          clusterId: g.clusterId, clusterLabel: g.clusterLabel,
          layer1, layer2: { status: layer2.status, data: layer2.data || null, error: layer2.error || null, usage: layer2.usage, estimated: Boolean(layer2.estimated) },
          layer2Data,
          layer3: { reconciliation: { status: recInfo.status, kinds: recInfo.kinds || [], generatorArticleId: recInfo.generatorArticleId ?? null, detail: recInfo.detail ?? null, source: generator.source || 'none', error: generator.error || null }, generator: generatorInfo, performance, gsc, comparison, taxonomyFlags },
          reconciliation: { status: recInfo.status, kinds: recInfo.kinds || [], generatorArticleId: recInfo.generatorArticleId ?? null, detail: recInfo.detail ?? null, source: generator.source || 'none', error: generator.error || null },
          generator: generatorInfo, performance, gsc, comparison, taxonomyFlags,
          gscGroup: gsc.gscGroup, gscGroupLabel: gsc.gscGroupLabel, indexStatus: gsc.indexStatus,
          regenerate: gsc.regenerate, regenerateRank: gsc.regenerateRank, regenerateReason: gsc.regenerateReason,
          scores: { total: combined.total, areas: combined.areas, detail: combined.detail, layer1: combined.layer1, layer2: combined.layer2, reasons: decision.reasons },
          totalScore: combined.total, bucket: decision.bucket, priority: decision.priority, effort: decision.effort,
          reasons: decision.reasons, canonicalTarget: null,
          overlapMax: overlapState.max, overlapKind: overlapState.kind, overlapState,
          llmStatus: layer2.status, performanceStatus: performance.status, createdAt: nowIso(),
        };
        siteResults.push(result);
      }

      // Aturan pasangan merge / kanibal
      applyMergeDecisions(siteResults, grouped.pairs, config);
      for (const r of siteResults) {
        r.actionBucket = r.bucket;
        // Keputusan merge dapat mengubah bucket final; perbandingan riwayat harus memakai bucket final.
        if (r.comparison) r.comparison.bucketChanged = r.comparison.previousBucket !== r.actionBucket;
        r.canonicalTarget = r.canonicalTarget ?? null;
        r.scores.reasons = r.reasons;
        if (r.mergeInfo) r.scores.mergeInfo = r.mergeInfo;
        if (r.canonicalRole) r.scores.canonicalRole = r.canonicalRole;
        r.topIssues = buildTopIssues({ checks: r.layer1.checks, layer2: r.layer2Data, reasons: r.reasons, limit: 8 });
        r.recommendations = buildRecommendations({ checks: r.layer1.checks, layer2: r.layer2Data, reasons: r.reasons, limit: 8 });
      }

      // Statistik situs
      siteStat.articlesAudited = siteResults.length;
      for (const r of siteResults) {
        countBy(siteStat.buckets, r.actionBucket);
        if (r.llmStatus === 'ok') siteStat.llm.ok++;
        else if (r.llmStatus === 'failed') siteStat.llm.failed++;
        else siteStat.llm.skipped++;
      }
      const siteScores = siteResults.map((r) => r.totalScore).filter((v) => Number.isFinite(v));
      siteStat.avgScore = siteScores.length ? round(siteScores.reduce((a, b) => a + b, 0) / siteScores.length, 1) : null;
      siteStat.gsc = summarizeGscGroups(siteResults);

      // Persistensi (idempoten per batch_id + site_id + wp_post_id)
      if (db && !dryRun) {
        db.transaction(() => {
          for (const r of siteResults) {
            db.run('DELETE FROM audited_articles WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?', [batchId, site.id, r.wpPostId]);
            db.run('DELETE FROM audit_findings WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?', [batchId, site.id, r.wpPostId]);
            db.run('DELETE FROM audit_history WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?', [batchId, site.id, r.wpPostId]);
            db.run('DELETE FROM llm_usage WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?', [batchId, site.id, r.wpPostId]);

            db.run(`INSERT INTO audited_articles (
                batch_id, site_id, source_label, wp_post_id, url, slug, title, published_at, modified_at, author,
                categories_json, tags_json, keyword, meta_title, meta_description, content_html, content_text, content_hash, word_count,
                cohort_week, cohort_month, intent, intent_confidence, cluster_id, cluster_label,
                layer1_json, layer2_json, layer3_json, scores_json, total_score, action_bucket, priority, effort,
                overlap_max, overlap_kind, canonical_target, top_issues_json, recommendations_json,
                llm_status, performance_status, gsc_group, index_status, regenerate, created_at
              ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              batchId, site.id, site.sourceLabel, r.wpPostId, r.url, r.slug, r.title, r.publishedAt, r.modifiedAt, r.author,
              JSON.stringify(r.categories), JSON.stringify(r.tags), r.keyword, r.metaTitle, r.metaDescription, r.contentHtml, r.contentText, r.contentHash, r.wordCount,
              r.cohortWeek, r.cohortMonth, r.intent, r.intentConfidence, r.clusterId, r.clusterLabel,
              JSON.stringify({ checks: r.layer1.checks, components: r.layer1.components, wordCount: r.layer1.wordCount }),
              JSON.stringify({ status: r.layer2.status, data: r.layer2.data, error: r.layer2.error, usage: r.layer2.usage }),
              JSON.stringify(r.layer3),
              JSON.stringify({ total: r.scores.total, areas: r.scores.areas, detail: r.scores.detail, reasons: r.scores.reasons, mergeInfo: r.mergeInfo || null, canonicalRole: r.canonicalRole || null }),
              r.totalScore, r.actionBucket, r.priority, r.effort,
              r.overlapMax, r.overlapKind, r.canonicalTarget, JSON.stringify(r.topIssues), JSON.stringify(r.recommendations),
              r.llmStatus, r.performanceStatus, r.gscGroup || 'unknown', r.indexStatus || 'unknown', r.regenerate ? 1 : 0, r.createdAt,
            ]);

            for (const c of r.layer1.checks) {
              if (!c.applicable) continue;
              db.run(`INSERT INTO audit_findings (batch_id, site_id, wp_post_id, layer, check_id, area, severity, passed, message, evidence, recommendation)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
              [batchId, site.id, r.wpPostId, 1, c.id, c.component, c.severity, c.passed ? 1 : 0, c.message, c.evidence, c.recommendation]);
            }
            db.run(`INSERT INTO audit_history (site_id, wp_post_id, batch_id, total_score, action_bucket, content_hash, audited_at)
                    VALUES (?,?,?,?,?,?,?)`,
            [site.id, r.wpPostId, batchId, r.totalScore, r.actionBucket, r.contentHash, r.createdAt]);
            const usage = r.layer2.usage || {};
            if ((usage.attempts || 0) > 0) {
              db.run(`INSERT INTO llm_usage (batch_id, site_id, wp_post_id, model, prompt_version, prompt_tokens, output_tokens, estimated_cost_usd, status, error, created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
              [batchId, site.id, r.wpPostId, usage.model || llmModel, usage.promptVersion || promptTemplate.version, usage.promptTokens || 0, usage.outputTokens || 0, usage.costUsd || 0, r.layer2.status, r.layer2.error || null, r.createdAt]);
            }
          }
          const newIds = new Set(siteResults.map((r) => r.wpPostId));
          for (const p of grouped.pairs) {
            if (!p.reported) continue;
            if (!newIds.has(p.wpPostIdA) && !newIds.has(p.wpPostIdB)) continue;
            db.run(`DELETE FROM audit_overlap WHERE batch_id = ? AND site_id = ? AND ((wp_post_id_a = ? AND wp_post_id_b = ?) OR (wp_post_id_a = ? AND wp_post_id_b = ?))`,
              [batchId, site.id, p.wpPostIdA, p.wpPostIdB, p.wpPostIdB, p.wpPostIdA]);
            db.run(`INSERT INTO audit_overlap (batch_id, site_id, wp_post_id_a, wp_post_id_b, title_sim, keyword_sim, slug_sim, content_shingle_sim, content_tfidf_sim, overall, kind, reason, details_json)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [batchId, site.id, p.wpPostIdA, p.wpPostIdB, p.titleSim, p.keywordSim, p.slugSim, p.contentShingleSim, p.contentTfidfSim, p.overall, p.kind, p.reason,
              JSON.stringify({ cannibalizing: p.cannibalizing, shouldMerge: p.shouldMerge })]);
          }
          // Rekonsiliasi: idempoten per temuan
          for (const f of recon.findings) {
            db.run(`DELETE FROM reconciliation_findings WHERE batch_id = ? AND site_id = ? AND kind = ? AND COALESCE(wp_post_id, -1) = ? AND COALESCE(generator_article_id, -1) = ?`,
              [batchId, site.id, f.kind, f.wpPostId ?? -1, f.generatorArticleId ?? -1]);
            db.run(`INSERT INTO reconciliation_findings (batch_id, site_id, wp_post_id, generator_article_id, kind, detail, url)
                    VALUES (?,?,?,?,?,?,?)`,
            [batchId, site.id, f.wpPostId ?? null, f.generatorArticleId ?? null, f.kind, f.detail || '', f.url || '']);
          }
          // Grup agregat (semua artikel batch untuk situs ini)
          const groupRows = buildSiteGroupRows({
            db, batchId, siteId: site.id, newResults: siteResults, taxonomyFlags: grouped.taxonomy.siteFlags || [],
            topPositionMax: Number(config.performance?.topPositionMax ?? 10),
          });
          for (const gr of groupRows) {
            db.run('DELETE FROM audit_groups WHERE batch_id = ? AND site_id = ? AND group_type = ? AND group_key = ?', [batchId, site.id, gr.groupType, gr.groupKey]);
            db.run(`INSERT INTO audit_groups (batch_id, group_type, group_key, group_label, site_id, count, avg_score, meta_json)
                    VALUES (?,?,?,?,?,?,?,?)`,
            [batchId, gr.groupType, gr.groupKey, gr.groupLabel, site.id, gr.count, gr.avgScore, JSON.stringify(gr.meta || {})]);
          }
          for (const flag of grouped.taxonomy.siteFlags) {
            const groupKey = `${flag.kind}:${flag.name || flag.clusterId || (flag.wpPostIds ? flag.wpPostIds.length : '')}`;
            db.run('DELETE FROM audit_groups WHERE batch_id = ? AND site_id = ? AND group_type = ? AND group_key = ?', [batchId, site.id, 'taxonomy_flag', groupKey]);
            db.run(`INSERT INTO audit_groups (batch_id, group_type, group_key, group_label, site_id, count, avg_score, meta_json)
                    VALUES (?,?,?,?,?,?,?,?)`,
            [batchId, 'taxonomy_flag', groupKey, flag.kind, site.id, Number(flag.count || 1), null, JSON.stringify(flag)]);
          }
        });
      }

      siteResults.forEach((r) => allResults.push(r));
      totals.articlesAudited += siteResults.length;
      for (const r of siteResults) {
        countBy(totals.buckets, r.actionBucket);
        countBy(totals.performance, r.performanceStatus);
        countBy(totals.reconciliation, r.reconciliation.status);
        if (r.llmStatus === 'ok') totals.llm.ok++;
        else if (r.llmStatus === 'failed') totals.llm.failed++;
        else totals.llm.skipped++;
      }
      totals.llm.calls = llmState.articles;
      totals.llm.costUsd = llmState.costUsd;
      totals.llm.estimatedCostUsd = llmState.estimatedCostUsd;

      logger.info(`[${site.id}] Diaudit ${siteResults.length} artikel | rata-rata skor ${siteStat.avgScore} | bucket ${Object.entries(siteStat.buckets).map(([k, v]) => `${k}=${v}`).join(', ')} | GSC ${GSC_GROUP_ORDER.map((g) => `${g}=${siteStat.gsc.groups[g] || 0}`).join(', ')} (regenerate=${siteStat.gsc.regenerate.total}) | rekonsiliasi=${recon.status}${recon.findings.length ? ` (${recon.findings.length} temuan)` : ''} | LLM ok=${siteStat.llm.ok} gagal=${siteStat.llm.failed} lewat=${siteStat.llm.skipped}`);
    } catch (err) {
      siteStat.status = 'error';
      siteStat.error = err.message || String(err);
      runErrors.push({ siteId: site.id, error: siteStat.error });
      logger.error(`[${site.id}] Gagal: ${siteStat.error}`);
    }
  }

  const scoreAll = allResults.map((r) => r.totalScore).filter((v) => Number.isFinite(v));
  const avgScore = scoreAll.length ? round(scoreAll.reduce((a, b) => a + b, 0) / scoreAll.length, 1) : null;
  totals.avgScore = avgScore;
  totals.articlesAudited = allResults.length;
  totals.gsc = summarizeGscGroups(allResults);
  const stats = {
    totals, avgScore, llm: { ...totals.llm },
    sites: siteStats, skipped: allSkipped, errors: runErrors,
    promptVersion: promptTemplate.version, model: llmModel, generatedAt: nowIso(),
  };

  const windowFrom = siteStats.map((s) => s.window?.from).filter(Boolean).sort()[0] || null;
  const windowTo = siteStats.map((s) => s.window?.to).filter(Boolean).sort().slice(-1)[0] || null;
  const batchStatus = runErrors.length ? 'completed_with_errors' : 'completed';

  let reports = null;
  let reportError = null;
  if (db && !dryRun) {
    // Tandai batch selesai lebih dulu agar laporan (JSON) membaca status final, bukan 'running'.
    db.run('UPDATE audit_batches SET finished_at = ?, status = ?, window_from = ?, window_to = ?, stats_json = ?, cost_usd = ?, error = ? WHERE batch_id = ?',
      [nowIso(), batchStatus, windowFrom, windowTo, JSON.stringify(stats), llmState.costUsd, runErrors.map((e) => `${e.siteId || 'batch'}: ${e.error}`).join(' | ') || null, batchId]);
    try {
      reports = writeReports({ batchId, db, config, reportsRoot: options.reportsDir || 'reports' });
    } catch (err) {
      reportError = err.message || String(err);
      runErrors.push({ siteId: null, error: `Gagal menulis laporan: ${reportError}` });
      stats.errors = runErrors;
      logger.error(`Gagal menulis laporan: ${reportError}`);
      db.run('UPDATE audit_batches SET status = ?, stats_json = ?, error = ? WHERE batch_id = ?',
        ['completed_with_errors', JSON.stringify(stats), runErrors.map((e) => `${e.siteId || 'batch'}: ${e.error}`).join(' | ') || null, batchId]);
    }
  }

  if (roDb) roDb.close();
  return {
    batchId, dryRun, source: sourceMode, sitesConfigFile, batchStatus: reportError ? 'completed_with_errors' : batchStatus,
    window: { from: windowFrom, to: windowTo }, stats, siteStats, results: allResults, skipped: allSkipped,
    errors: runErrors, reports, reportError,
    llm: { calls: llmState.articles, costUsd: llmState.costUsd, estimatedCostUsd: llmState.estimatedCostUsd, model: llmModel, promptVersion: promptTemplate.version },
    config, _db: db,
  };
}

module.exports = { runAudit, resolveSitesForRun, deriveKeyword, buildSiteGroupRows };
