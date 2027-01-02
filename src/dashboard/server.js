'use strict';

const express = require('express');
const path = require('path');
const { openAuditDb } = require('../lib/db');
const { loadConfig } = require('../lib/config');
const { safeJsonParse, round } = require('../lib/util');
const { loadSitesConfig, resolveSite } = require('../lib/config');
const { queueArticleRegeneration } = require('../ingestion/regeneration');
const { GscAdapter } = require('../performance/googleSearchConsole');
const {
  GSC_GROUPS, GSC_GROUP_ORDER, gscGroupLabel, summarizeGscGroups,
} = require('../performance/indexStatus');

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3, '-': 9 };
const BUCKETS = [
  'CRITICAL FIX', 'MERGE / CONSOLIDATE', 'PRUNE / NOINDEX / REDIRECT', 'OPTIMIZE / UPDATE', 'HEALTHY / KEEP',
];

function parseJson(text, fallback) {
  const v = safeJsonParse(text, undefined);
  return v === undefined || v === null ? fallback : v;
}

function avg(list) {
  const nums = list.map(Number).filter((v) => Number.isFinite(v));
  if (!nums.length) return null;
  return round(nums.reduce((a, b) => a + b, 0) / nums.length, 1);
}

function mapBatch(row) {
  if (!row) return null;
  const stats = parseJson(row.stats_json, {});
  return {
    batchId: row.batch_id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status,
    windowFrom: row.window_from,
    windowTo: row.window_to,
    siteIds: parseJson(row.site_ids_json, []),
    options: parseJson(row.options_json, {}),
    stats,
    costUsd: Number(row.cost_usd || 0),
    error: row.error || null,
  };
}

function gscOfRow(row, layer3) {
  const gsc = layer3?.gsc || layer3?.performance?.index || null;
  const gscGroup = row.gsc_group || gsc?.gscGroup || GSC_GROUPS.UNKNOWN;
  return {
    gsc,
    gscGroup,
    gscGroupLabel: gsc?.gscGroupLabel || gscGroupLabel(gscGroup),
    indexStatus: row.index_status || gsc?.indexStatus || 'unknown',
    indexStatusInferred: Boolean(gsc?.indexStatusInferred),
    gscPosition: gsc?.position ?? null,
    gscClicks: gsc?.clicks ?? null,
    gscImpressions: gsc?.impressions ?? null,
    gscCtr: gsc?.ctr ?? null,
    regenerate: row.regenerate !== undefined && row.regenerate !== null ? Boolean(Number(row.regenerate)) : Boolean(gsc?.regenerate),
    regenerateRank: gsc?.regenerateRank ?? null,
    regenerateReason: gsc?.regenerateReason || '',
    coverageState: gsc?.coverageState || '',
    verdict: gsc?.verdict || null,
    lastCrawlTime: gsc?.lastCrawlTime || null,
  };
}

function mapArticleSummary(row) {
  const scores = parseJson(row.scores_json, {});
  const layer3 = parseJson(row.layer3_json, {});
  const topIssues = parseJson(row.top_issues_json, []);
  const g = gscOfRow(row, layer3);
  return {
    wpPostId: row.wp_post_id,
    siteId: row.site_id,
    url: row.url,
    title: row.title,
    slug: row.slug,
    keyword: row.keyword,
    publishedAt: row.published_at,
    wordCount: row.word_count,
    totalScore: row.total_score,
    areas: scores.areas || {},
    actionBucket: row.action_bucket,
    priority: row.priority,
    effort: row.effort,
    intent: row.intent,
    intentConfidence: row.intent_confidence,
    clusterId: row.cluster_id,
    clusterLabel: row.cluster_label,
    cohortWeek: row.cohort_week,
    cohortMonth: row.cohort_month,
    overlapMax: row.overlap_max,
    overlapKind: row.overlap_kind,
    canonicalTarget: row.canonical_target,
    llmStatus: row.llm_status,
    performanceStatus: row.performance_status,
    reconciliationStatus: layer3.reconciliation?.status || null,
    generator: layer3.generator || null,
    categories: parseJson(row.categories_json, []),
    topIssue: topIssues[0]?.message || '',
    sourceLabel: row.source_label,
    gscGroup: g.gscGroup,
    gscGroupLabel: g.gscGroupLabel,
    indexStatus: g.indexStatus,
    indexStatusInferred: g.indexStatusInferred,
    gscPosition: g.gscPosition,
    gscClicks: g.gscClicks,
    gscImpressions: g.gscImpressions,
    gscCtr: g.gscCtr,
    regenerate: g.regenerate,
    regenerateRank: g.regenerateRank,
    regenerateReason: g.regenerateReason,
    coverageState: g.coverageState,
    verdict: g.verdict,
  };
}

function createDashboardApp({ db, config = {} } = {}) {
  if (!db) throw new Error('createDashboardApp membutuhkan db');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const uiDir = path.join(__dirname, 'ui');
  app.use(express.static(uiDir, { index: 'index.html', etag: true, maxAge: 0 }));

  const wrapAsync = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, time: new Date().toISOString(), app: 'audit-article-system', db: db.kind || 'sqlite' });
  });

  app.get('/api/sites', wrapAsync(async (req, res) => {
    const rows = await db.all('SELECT * FROM sites ORDER BY created_at ASC, id ASC');
    res.json({
      sites: rows.map((r) => ({
        id: r.id, name: r.name, url: r.url, sourceLabel: r.source_label, language: r.language,
        enabled: Boolean(r.enabled), lastStatus: r.last_status || null, lastCheckedAt: r.last_checked_at || null,
      })),
    });
  }));

  app.get('/api/batches', wrapAsync(async (req, res) => {
    const rows = await db.all('SELECT * FROM audit_batches ORDER BY started_at DESC, batch_id DESC LIMIT 100');
    res.json({
      batches: rows.map((r) => {
        const b = mapBatch(r);
        return {
          batchId: b.batchId, startedAt: b.startedAt, finishedAt: b.finishedAt, status: b.status,
          windowFrom: b.windowFrom, windowTo: b.windowTo, siteIds: b.siteIds, costUsd: b.costUsd,
          source: b.options.source || 'wordpress', reAudit: Boolean(b.options.reAudit),
          totals: b.stats.totals || null, avgScore: b.stats.avgScore ?? null,
        };
      }),
    });
  }));

  async function getBatchOr404(req, res) {
    const row = await db.get('SELECT * FROM audit_batches WHERE batch_id = ?', [req.params.id]);
    if (!row) {
      res.status(404).json({ error: `Batch '${req.params.id}' tidak ditemukan` });
      return null;
    }
    return mapBatch(row);
  }

  app.get('/api/batches/:id/summary', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    const rows = await db.all(
      `SELECT site_id, wp_post_id, title, url, total_score, action_bucket, priority, intent, cluster_id, cluster_label,
              cohort_week, cohort_month, word_count, overlap_max, canonical_target, llm_status, performance_status,
              gsc_group, index_status, regenerate,
              scores_json, top_issues_json, source_label, layer3_json
         FROM audited_articles WHERE batch_id = ?`, [batch.batchId]
    );
    const overlaps = await db.all('SELECT * FROM audit_overlap WHERE batch_id = ? ORDER BY overall DESC', [batch.batchId]);
    const recon = await db.all('SELECT * FROM reconciliation_findings WHERE batch_id = ? ORDER BY id ASC', [batch.batchId]);
    const taxFlags = await db.all("SELECT * FROM audit_groups WHERE batch_id = ? AND group_type = 'taxonomy_flag' ORDER BY site_id, group_key", [batch.batchId]);
    const usageRaw = await db.all('SELECT model, prompt_version, status, COUNT(*) AS n, SUM(prompt_tokens) AS pin, SUM(output_tokens) AS pout, SUM(estimated_cost_usd) AS cost FROM llm_usage WHERE batch_id = ? GROUP BY model, prompt_version, status', [batch.batchId]);
    const usage = usageRaw.map((u) => ({
      ...u,
      n: Number(u.n || 0),
      pin: Number(u.pin || 0),
      pout: Number(u.pout || 0),
      cost: Number(u.cost || 0),
    }));

    const byKey = (fn) => {
      const map = new Map();
      for (const r of rows) {
        const key = fn(r) || 'unknown';
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(r);
      }
      return map;
    };
    const groupStat = (map) => [...map.entries()].map(([key, list]) => ({ key, count: list.length, avgScore: avg(list.map((r) => r.total_score)) }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

    const scoresByArea = {};
    for (const area of ['technical', 'onPage', 'content', 'geo', 'cluster']) {
      const key = area;
      scoresByArea[area] = avg(rows.map((r) => parseJson(r.scores_json, {}).areas?.[key]));
    }
    const bands = {};
    for (const r of rows) {
      const s = Number(r.total_score);
      const band = s >= 85 ? '>=85' : s >= 70 ? '70-84' : s >= 55 ? '55-69' : s >= 45 ? '45-54' : '<45';
      bands[band] = (bands[band] || 0) + 1;
    }
    const sites = new Map();
    for (const r of rows) {
      if (!sites.has(r.site_id)) sites.set(r.site_id, []);
      sites.get(r.site_id).push(r);
    }
    // Kelompok status index GSC (terindex atas / bawah / tidak terindex / belum diketahui)
    const gscInfo = rows.map((r) => gscOfRow(r, parseJson(r.layer3_json, {})));
    const gscSummary = summarizeGscGroups(gscInfo);
    const topPositionMax = Number(config.performance?.topPositionMax ?? 10);
    const gscGroupStats = GSC_GROUP_ORDER.map((key) => {
      const idx = [];
      for (let i = 0; i < gscInfo.length; i++) if (gscInfo[i].gscGroup === key) idx.push(i);
      return {
        key, label: gscGroupLabel(key, topPositionMax), count: idx.length,
        avgScore: avg(idx.map((i) => rows[i].total_score)),
        regenerateCount: idx.filter((i) => gscInfo[i].regenerate).length,
      };
    });
    // Klaster dikelompokkan berdasarkan cluster_id (bukan label) agar cocok dengan filter ?cluster=<cluster_id>.
    const clusterMap = new Map();
    for (const r of rows) {
      const id = r.cluster_id || 'unknown';
      if (!clusterMap.has(id)) clusterMap.set(id, { key: id, label: r.cluster_label || id, scores: [] });
      clusterMap.get(id).scores.push(r.total_score);
    }
    const clusterGroups = [...clusterMap.values()]
      .map((c) => ({ key: c.key, label: c.label, count: c.scores.length, avgScore: avg(c.scores) }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    const siteStats = [...sites.entries()].map(([siteId, list]) => ({
      siteId, count: list.length, avgScore: avg(list.map((r) => r.total_score)),
      buckets: Object.fromEntries(BUCKETS.map((b) => [b, list.filter((r) => r.action_bucket === b).length])),
    }));
    const priorityRank = (r) => PRIORITY_RANK[r.priority] ?? 9;
    const topPriorities = rows
      .filter((r) => r.action_bucket !== 'HEALTHY / KEEP')
      .sort((a, b) => priorityRank(a) - priorityRank(b) || Number(a.total_score) - Number(b.total_score))
      .slice(0, unionLimit(batch, config.reporting?.topPriorities, 10))
      .map((r) => {
        const issues = parseJson(r.top_issues_json, []);
        return {
          wpPostId: r.wp_post_id, siteId: r.site_id, title: r.title, url: r.url, totalScore: r.total_score,
          actionBucket: r.action_bucket, priority: r.priority, topIssue: issues[0]?.message || '',
        };
      });

    res.json({
      batch,
      totals: {
        articles: rows.length,
        avgScore: avg(rows.map((r) => r.total_score)),
        buckets: Object.fromEntries(BUCKETS.map((b) => [b, rows.filter((r) => r.action_bucket === b).length])),
        scoresByArea, bands,
        llm: {
          ok: rows.filter((r) => r.llm_status === 'ok').length,
          failed: rows.filter((r) => r.llm_status === 'failed').length,
          skipped: rows.filter((r) => r.llm_status !== 'ok' && r.llm_status !== 'failed').length,
          costUsd: batch.costUsd, byModel: usage,
        },
        overlaps: overlaps.length,
        reconciliation: recon.length,
        sites: siteStats,
        gsc: {
          groups: gscSummary.groups,
          regenerate: gscSummary.regenerate,
          status: [...new Set((batch.stats?.sites || []).map((s) => s.performance?.gsc?.status).filter(Boolean))],
        },
      },
      groups: {
        bucket: groupStat(byKey((r) => r.action_bucket)),
        priority: groupStat(byKey((r) => r.priority)),
        intent: groupStat(byKey((r) => r.intent)),
        gscGroup: gscGroupStats,
        cluster: clusterGroups,
        cohortWeek: groupStat(byKey((r) => r.cohort_week)),
        cohortMonth: groupStat(byKey((r) => r.cohort_month)),
        site: groupStat(byKey((r) => r.site_id)),
      },
      topPriorities,
      overlaps: overlaps.slice(0, 50),
      reconciliation: recon,
      taxonomyFlags: taxFlags.map((t) => ({ siteId: t.site_id, key: t.group_key, kind: t.group_label, count: t.count, ...(parseJson(t.meta_json, {})) })),
    });
  }));

  function unionLimit(batch, cfgValue, fallback) {
    const n = Number(batch?.options?.topPriorities ?? cfgValue ?? fallback);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  app.get('/api/batches/:id/articles', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    const q = req.query || {};
    const where = ['batch_id = ?'];
    const params = [batch.batchId];
    const eq = (col, val) => {
      if (val === undefined || val === null || val === '') return;
      where.push(`${col} = ?`);
      params.push(String(val));
    };
    eq('site_id', q.site);
    eq('action_bucket', q.bucket);
    eq('priority', q.priority);
    eq('intent', q.intent);
    eq('cluster_id', q.cluster);
    eq('cohort_week', q.cohortWeek);
    eq('cohort_month', q.cohortMonth);
    eq('llm_status', q.llmStatus);
    if (q.gscGroup !== undefined && q.gscGroup !== '') {
      where.push("COALESCE(gsc_group, 'unknown') = ?");
      params.push(String(q.gscGroup));
    }
    eq('index_status', q.indexStatus);
    if (q.regenerate !== undefined && q.regenerate !== '') {
      const v = String(q.regenerate).toLowerCase();
      if (v === '1' || v === 'true' || v === 'yes' || v === 'ya') where.push('regenerate = 1');
      else if (v === '0' || v === 'false' || v === 'no' || v === 'tidak') where.push('COALESCE(regenerate, 0) = 0');
    }
    if (q.minScore !== undefined && q.minScore !== '' && Number.isFinite(Number(q.minScore))) {
      where.push('total_score >= ?'); params.push(Number(q.minScore));
    }
    if (q.maxScore !== undefined && q.maxScore !== '' && Number.isFinite(Number(q.maxScore))) {
      where.push('total_score <= ?'); params.push(Number(q.maxScore));
    }
    if (q.search) {
      const s = `%${String(q.search).trim().toLowerCase()}%`;
      where.push('(LOWER(title) LIKE ? OR LOWER(url) LIKE ? OR LOWER(keyword) LIKE ? OR LOWER(slug) LIKE ? OR CAST(wp_post_id AS TEXT) = ?)');
      params.push(s, s, s, s, String(q.search).trim());
    }
    const sortMap = {
      score_asc: 'total_score ASC, wp_post_id ASC',
      score_desc: 'total_score DESC, wp_post_id ASC',
      priority: "CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 ELSE 9 END ASC, total_score ASC",
      published_desc: 'published_at DESC',
      published_asc: 'published_at ASC',
      title: 'LOWER(title) ASC',
      overlap_desc: 'overlap_max DESC',
    };
    const orderBy = sortMap[q.sort] || sortMap.priority;
    const limit = Math.min(500, Math.max(1, Number.parseInt(q.limit, 10) || 100));
    const offset = Math.max(0, Number.parseInt(q.offset, 10) || 0);
    const whereSql = where.join(' AND ');
    const total = Number((await db.get(`SELECT COUNT(*) AS n FROM audited_articles WHERE ${whereSql}`, params))?.n || 0);
    // Pilih hanya kolom yang dibutuhkan daftar artikel (hindari content_html/content_text/layer1_json yang besar).
    const listColumns = `site_id, wp_post_id, url, title, slug, keyword, published_at, word_count, total_score,
      scores_json, action_bucket, priority, effort, intent, intent_confidence, cluster_id, cluster_label,
      cohort_week, cohort_month, overlap_max, overlap_kind, canonical_target, llm_status, performance_status,
      layer3_json, top_issues_json, categories_json, source_label, gsc_group, index_status, regenerate`;
    const rows = await db.all(
      `SELECT ${listColumns} FROM audited_articles WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    res.json({ batchId: batch.batchId, total, limit, offset, articles: rows.map(mapArticleSummary) });
  }));

  app.get('/api/batches/:id/articles/:siteId/:wpPostId', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    const wpPostId = Number(req.params.wpPostId);
    const row = await db.get('SELECT * FROM audited_articles WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?', [batch.batchId, req.params.siteId, wpPostId]);
    if (!row) {
      res.status(404).json({ error: 'Artikel tidak ditemukan di batch ini' });
      return;
    }
    const layer1 = parseJson(row.layer1_json, { checks: [], components: {} });
    const layer2 = parseJson(row.layer2_json, null);
    const layer3 = parseJson(row.layer3_json, {});
    const scores = parseJson(row.scores_json, {});
    const overlapRows = await db.all(
      `SELECT o.*, a.title AS title_a, b.title AS title_b, a.action_bucket AS bucket_a, b.action_bucket AS bucket_b, a.total_score AS score_a, b.total_score AS score_b
         FROM audit_overlap o
         LEFT JOIN audited_articles a ON a.batch_id = o.batch_id AND a.site_id = o.site_id AND a.wp_post_id = o.wp_post_id_a
         LEFT JOIN audited_articles b ON b.batch_id = o.batch_id AND b.site_id = o.site_id AND b.wp_post_id = o.wp_post_id_b
        WHERE o.batch_id = ? AND o.site_id = ? AND (o.wp_post_id_a = ? OR o.wp_post_id_b = ?)
        ORDER BY o.overall DESC`,
      [batch.batchId, req.params.siteId, wpPostId, wpPostId]
    );
    const history = await db.all(
      `SELECT h.batch_id, h.total_score, h.action_bucket, h.content_hash, h.audited_at, b.status AS batch_status
         FROM audit_history h LEFT JOIN audit_batches b ON b.batch_id = h.batch_id
        WHERE h.site_id = ? AND h.wp_post_id = ? ORDER BY h.audited_at DESC, h.id DESC LIMIT 12`,
      [req.params.siteId, wpPostId]
    );
    res.json({
      batchId: batch.batchId,
      article: {
        wpPostId: row.wp_post_id, siteId: row.site_id, sourceLabel: row.source_label, url: row.url, slug: row.slug, title: row.title,
        publishedAt: row.published_at, modifiedAt: row.modified_at, author: row.author,
        categories: parseJson(row.categories_json, []), tags: parseJson(row.tags_json, []),
        keyword: row.keyword, metaTitle: row.meta_title, metaDescription: row.meta_description,
        contentHash: row.content_hash, wordCount: row.word_count,
        cohortWeek: row.cohort_week, cohortMonth: row.cohort_month,
        intent: row.intent, intentConfidence: row.intent_confidence, clusterId: row.cluster_id, clusterLabel: row.cluster_label,
        totalScore: row.total_score, actionBucket: row.action_bucket, priority: row.priority, effort: row.effort,
        overlapMax: row.overlap_max, overlapKind: row.overlap_kind, canonicalTarget: row.canonical_target,
        llmStatus: row.llm_status, performanceStatus: row.performance_status, createdAt: row.created_at,
        scores, layer1, layer2, layer3,
        reconciliation: layer3.reconciliation || null, generator: layer3.generator || null,
        performance: layer3.performance || null, comparison: layer3.comparison || null,
        gsc: gscOfRow(row, layer3),
        topIssues: parseJson(row.top_issues_json, []), recommendations: parseJson(row.recommendations_json, []),
        contentTextExcerpt: String(row.content_text || '').slice(0, 1500),
      },
      overlaps: overlapRows.map((o) => ({
        wpPostIdA: o.wp_post_id_a, wpPostIdB: o.wp_post_id_b, titleA: o.title_a, titleB: o.title_b,
        bucketA: o.bucket_a, bucketB: o.bucket_b, scoreA: o.score_a, scoreB: o.score_b,
        titleSim: o.title_sim, keywordSim: o.keyword_sim, slugSim: o.slug_sim,
        contentShingleSim: o.content_shingle_sim, contentTfidfSim: o.content_tfidf_sim,
        overall: o.overall, kind: o.kind, reason: o.reason, details: parseJson(o.details_json, {}),
      })),
      history: history.map((h) => ({
        batchId: h.batch_id, totalScore: h.total_score, actionBucket: h.action_bucket,
        contentHash: h.content_hash, auditedAt: h.audited_at, batchStatus: h.batch_status,
      })),
    });
  }));

  app.post('/api/batches/:id/articles/:siteId/:wpPostId/regenerate', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    const wpPostId = Number(req.params.wpPostId);
    const row = await db.get(
      'SELECT url, title, regenerate FROM audited_articles WHERE batch_id = ? AND site_id = ? AND wp_post_id = ?',
      [batch.batchId, req.params.siteId, wpPostId]
    );
    if (!row) {
      res.status(404).json({ error: 'Artikel tidak ditemukan di batch ini' });
      return;
    }
    if (!row.regenerate) {
      res.status(409).json({ error: 'Artikel ini tidak ditandai perlu regenerasi' });
      return;
    }
    const { sites } = loadSitesConfig();
    const siteDef = sites.find((s) => s.id === req.params.siteId);
    if (!siteDef) {
      res.status(400).json({ error: `Konfigurasi situs '${req.params.siteId}' tidak ditemukan` });
      return;
    }
    const site = resolveSite(siteDef);
    let queueResult;
    try {
      queueResult = await queueArticleRegeneration({
        site,
        wpPostId,
        reason: String(req.body?.reason || `Perlu regenerasi: ${row.title || row.url || `WP #${wpPostId}`}`).trim(),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
      return;
    }

    const gsc = new GscAdapter({ siteUrl: site.gscSiteUrl, env: process.env });
    const indexResult = await gsc.requestIndexing(row.url);
    res.json({
      ok: true,
      queued: queueResult,
      reindex: indexResult.ok
        ? { ok: true, type: 'URL_UPDATED', url: row.url }
        : { ok: false, url: row.url, error: indexResult.error },
    });
  }));

  app.get('/api/batches/:id/overlaps', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    const rows = await db.all(
      `SELECT o.*, a.title AS title_a, b.title AS title_b, a.action_bucket AS bucket_a, b.action_bucket AS bucket_b,
              a.total_score AS score_a, b.total_score AS score_b, a.cluster_label AS cluster_a, b.cluster_label AS cluster_b
         FROM audit_overlap o
         LEFT JOIN audited_articles a ON a.batch_id = o.batch_id AND a.site_id = o.site_id AND a.wp_post_id = o.wp_post_id_a
         LEFT JOIN audited_articles b ON b.batch_id = o.batch_id AND b.site_id = o.site_id AND b.wp_post_id = o.wp_post_id_b
        WHERE o.batch_id = ? ORDER BY o.overall DESC`,
      [batch.batchId]
    );
    res.json({ overlaps: rows });
  }));

  app.get('/api/batches/:id/reconciliation', wrapAsync(async (req, res) => {
    const batch = await getBatchOr404(req, res);
    if (!batch) return;
    res.json({ findings: await db.all('SELECT * FROM reconciliation_findings WHERE batch_id = ? ORDER BY site_id, kind, id', [batch.batchId]) });
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));

  // Fallback SPA
  app.get('*', (req, res) => res.sendFile(path.join(uiDir, 'index.html')));

  // Error handler
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    res.status(500).json({ error: err.message || 'Kesalahan server' });
  });

  return app;
}

async function startDashboard({ port = 4173, host = '127.0.0.1', dbPath = null, configPath = null } = {}) {
  const config = loadConfig(configPath);
  const db = openAuditDb(dbPath);
  const app = createDashboardApp({ db, config });
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once('listening', () => {
      const addr = server.address();
      resolve({
        server, db, app, host, port: typeof addr === 'object' && addr ? addr.port : port,
        url: `http://${host}:${typeof addr === 'object' && addr ? addr.port : port}`,
        close() { return new Promise((r) => server.close(() => { try { db.close(); } catch { /* ignore */ } r(); })); },
      });
    });
    server.once('error', reject);
  });
}

module.exports = { createDashboardApp, startDashboard };
