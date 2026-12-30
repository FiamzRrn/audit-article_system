'use strict';

const { cohortsFor } = require('./cohort');
const { detectIntent } = require('./intent');
const { clusterArticles } = require('./cluster');
const { computeOverlaps } = require('./overlap');
const { analyzeTaxonomy, isDefaultCategory, defaultCategorySet } = require('./taxonomy');
const { round } = require('../lib/util');
const { gscGroupLabel } = require('../performance/indexStatus');

// Orkestrasi pengelompokan satu situs:
// cohort (minggu/bulan) -> intent -> klaster topik -> overlap/kanibal -> taksonomi.
function groupSiteArticles(articles = [], { config = {} } = {}) {
  const defaults = defaultCategorySet(config);
  const enriched = articles.map((a) => {
    const co = cohortsFor(a.publishedAt);
    const intent = detectIntent({ keyword: a.keyword, title: a.title, contentText: a.contentText }, config);
    return {
      ...a,
      cohortWeek: co.week,
      cohortMonth: co.month,
      intent: intent.intent,
      intentConfidence: intent.confidence,
      intentScores: intent.scores,
      clusterId: null,
      clusterLabel: null,
      clusterSize: 1,
      clusterTopTerms: [],
      overlapMax: 0,
      overlapKind: null,
    };
  });

  // Klaster topik
  const clusters = clusterArticles(enriched, config);
  for (const cluster of clusters) {
    for (const idx of cluster.memberIndices) {
      enriched[idx].clusterId = cluster.clusterId;
      enriched[idx].clusterLabel = cluster.clusterLabel;
      enriched[idx].clusterSize = cluster.size;
      enriched[idx].clusterTopTerms = cluster.topTerms;
    }
  }

  // Overlap / kanibalisasi
  const overlap = computeOverlaps(enriched, config);
  for (const a of enriched) {
    const state = overlap.byArticle.get(a.wpPostId) || { max: 0, kind: null, cannibalPairs: [], mergePairs: [], topPair: null };
    a.overlapMax = state.max;
    a.overlapKind = state.kind;
    a.overlapState = state;
    const contentPairs = state.cannibalPairs.filter((p) => p.contentShingleSim !== undefined);
    if (contentPairs.length) {
      const top = contentPairs.reduce((x, y) => (y.contentShingleSim > x.contentShingleSim ? y : x), contentPairs[0]);
      a.overlapContentMax = top.contentShingleSim;
      a.overlapContentMaxPartner = top.otherId;
    } else {
      a.overlapContentMax = 0;
      a.overlapContentMaxPartner = null;
    }
    const cat = (a.categories || []).find((c) => !isDefaultCategory(c, defaults));
    a.primaryCategory = cat ? cat.name : null;
  }

  // Taksonomi (termasuk konsistensi kategori per klaster)
  const taxonomy = analyzeTaxonomy(enriched, config);
  for (const a of enriched) {
    const flags = taxonomy.flagsByArticle.get(a.wpPostId) || {};
    const cc = taxonomy.clusterConsistency.get(a.clusterId) || { applicable: false, consistent: true, categories: [] };
    a.taxonomyFlags = flags;
    a.clusterConsistent = cc.consistent !== false;
    a.clusterCategories = cc.categories || [];
  }

  const byId = new Map(enriched.map((a) => [a.wpPostId, a]));
  return { articles: enriched, byId, pairs: overlap.pairs, overlap, clusters, taxonomy };
}

// Bangun baris audit_groups (agregat untuk dashboard & laporan).
// results: [{ wpPostId, totalScore, bucket, priority, intent, cohortWeek, cohortMonth, clusterId, clusterLabel, categories, generator }]
function buildGroupRows(results = [], { siteId = null, taxonomyFlags = null, topPositionMax = 10 } = {}) {
  const rows = [];
  const defs = [
    ['bucket', (r) => r.bucket || r.actionBucket || 'UNKNOWN', (k) => k],
    ['priority', (r) => r.priority || '-', (k) => k],
    ['intent', (r) => r.intent || 'unknown', (k) => k],
    ['cohort_week', (r) => r.cohortWeek || 'unknown', (k) => k],
    ['cohort_month', (r) => r.cohortMonth || 'unknown', (k) => k],
    ['cluster', (r) => r.clusterId || 'unknown', (k, list) => list[0].clusterLabel || k],
    ['category', (r) => primaryCatName(r.categories) || '(tanpa kategori)', (k) => k],
  ];
  // Kelompok status index GSC hanya dibuat bila data GSC tersedia pada hasil.
  if (results.some((r) => r.gscGroup)) {
    defs.push([
      'gsc_group',
      (r) => r.gscGroup || 'unknown',
      (k, list) => list[0].gscGroupLabel || gscGroupLabel(k, topPositionMax),
    ]);
  }
  for (const [groupType, keyFn, labelFn] of defs) {
    const map = new Map();
    for (const r of results) {
      const key = keyFn(r);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    }
    for (const [key, list] of map.entries()) {
      const scores = list.map((r) => Number(r.totalScore)).filter((v) => Number.isFinite(v));
      const avgScore = scores.length ? round(scores.reduce((a, b) => a + b, 0) / scores.length, 1) : null;
      const meta = { count: list.length };
      if (groupType === 'bucket') {
        meta.priorities = [...new Set(list.map((r) => r.priority).filter(Boolean))];
      }
      if (groupType === 'cluster') {
        meta.wpPostIds = list.map((r) => r.wpPostId);
      }
      if (groupType === 'gsc_group') {
        meta.wpPostIds = list.map((r) => r.wpPostId);
        meta.regenerateCount = list.filter((r) => r.regenerate).length;
      }
      rows.push({
        groupType, groupKey: String(key), groupLabel: labelFn(key, list), siteId, count: list.length, avgScore, meta,
      });
    }
  }
  for (const flag of taxonomyFlags || []) {
    rows.push({
      groupType: 'taxonomy_flag',
      groupKey: `${flag.kind}:${flag.name || flag.clusterId || (flag.wpPostIds ? flag.wpPostIds.length : '')}`,
      groupLabel: flag.kind,
      siteId,
      count: Number(flag.count || 1),
      avgScore: null,
      meta: flag,
    });
  }
  return rows;
}

function primaryCatName(categories) {
  const list = Array.isArray(categories) ? categories : [];
  const name = list.map((c) => String(c.name || '')).find((n) => n && !/^(uncategorized|tanpa kategori|umum)$/i.test(n));
  return name || (list[0]?.name || '');
}

module.exports = { groupSiteArticles, buildGroupRows };
