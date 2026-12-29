'use strict';

const {
  titleSimilarity, keywordSimilarity, jaccardTokens, shingleSet, jaccardSets, buildTfIdf, cosineMaps,
} = require('../lib/text');
const { round, pct } = require('../lib/util');

const DEFAULT_WEIGHTS = { title: 0.3, keyword: 0.25, slug: 0.15, contentShingle: 0.2, contentTfidf: 0.1 };

function classifyKind({ overall, keywordSim, contentShingleSim, hasKeywords, ov }) {
  const duplicateThreshold = Number(ov.duplicateThreshold ?? 0.8);
  const cannibalThreshold = Number(ov.cannibalizationThreshold ?? 0.55);
  const keywordStrong = Number(ov.keywordCannibalThreshold ?? 0.85);
  if (contentShingleSim >= duplicateThreshold) return 'content_duplicate';
  if (hasKeywords && keywordSim >= keywordStrong && overall >= 0.3) return 'keyword_cannibalization';
  if (hasKeywords && keywordSim >= 0.6 && overall >= cannibalThreshold) return 'keyword_cannibalization';
  if (overall >= cannibalThreshold) return 'title_overlap';
  return 'low_overlap';
}

// Hitung kemiripan berpasangan (cannibalization / duplikasi) untuk semua artikel dalam satu situs.
function computeOverlaps(articles = [], config = {}) {
  const ov = config.overlap || {};
  const rawWeights = { ...DEFAULT_WEIGHTS, ...(ov.weights || {}) };
  const weightSum = Object.values(rawWeights).reduce((a, b) => a + b, 0) || 1;
  const weights = Object.fromEntries(Object.entries(rawWeights).map(([k, v]) => [k, Number(v) / weightSum]));
  const cannibalThreshold = Number(ov.cannibalizationThreshold ?? 0.55);
  const mergeThreshold = Number(ov.mergeThreshold ?? 0.62);
  const duplicateThreshold = Number(ov.duplicateThreshold ?? 0.8);
  const minScore = Number(ov.minScoreToReport ?? 0.45);
  const keywordStrong = Number(ov.keywordCannibalThreshold ?? 0.85);
  const shingleSize = Number(ov.shingleSize ?? 5);

  const n = articles.length;
  const texts = articles.map((a) => String(a.contentText || ''));
  const tfidf = buildTfIdf(texts);
  const shingles = texts.map((t) => shingleSet(t, shingleSize));

  const pairs = [];
  const byArticle = new Map();
  for (const a of articles) {
    byArticle.set(a.wpPostId, {
      max: 0, kind: null, topPair: null, cannibalPairs: [], mergePairs: [],
    });
  }

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = articles[i];
      const b = articles[j];
      const titleSim = titleSimilarity(a.title || '', b.title || '');
      const kwA = String(a.keyword || '').trim();
      const kwB = String(b.keyword || '').trim();
      const hasKeywords = Boolean(kwA && kwB);
      const keywordSim = hasKeywords ? keywordSimilarity(kwA, kwB) : 0;
      const slugSim = jaccardTokens(String(a.slug || '').replace(/-/g, ' '), String(b.slug || '').replace(/-/g, ' '));
      const contentShingleSim = jaccardSets(shingles[i], shingles[j]);
      const contentTfidfSim = cosineMaps(tfidf[i], tfidf[j]);
      const overall = weights.title * titleSim + weights.keyword * keywordSim + weights.slug * slugSim
        + weights.contentShingle * contentShingleSim + weights.contentTfidf * contentTfidfSim;

      const kind = classifyKind({ overall, keywordSim, contentShingleSim, hasKeywords, ov });
      const cannibalizing = overall >= cannibalThreshold || kind === 'content_duplicate'
        || (hasKeywords && keywordSim >= keywordStrong && overall >= 0.3);
      const shouldMerge = overall >= mergeThreshold || kind === 'content_duplicate' || contentShingleSim >= duplicateThreshold;
      const reported = overall >= minScore || cannibalizing;

      const pair = {
        wpPostIdA: a.wpPostId,
        wpPostIdB: b.wpPostId,
        titleA: a.title || '',
        titleB: b.title || '',
        titleSim: round(titleSim, 4),
        keywordSim: round(keywordSim, 4),
        slugSim: round(slugSim, 4),
        contentShingleSim: round(contentShingleSim, 4),
        contentTfidfSim: round(contentTfidfSim, 4),
        overall: round(overall, 4),
        kind,
        cannibalizing,
        shouldMerge,
        reason: `${pct(overall, 1, 0)} gabungan (judul ${pct(titleSim, 1, 0)}, keyword ${pct(keywordSim, 1, 0)}, slug ${pct(slugSim, 1, 0)}, konten ${pct(contentShingleSim, 1, 0)})`,
        reported,
      };

      if (!reported) continue;
      pairs.push(pair);

      for (const [selfId, otherId] of [[a.wpPostId, b.wpPostId], [b.wpPostId, a.wpPostId]]) {
        const state = byArticle.get(selfId);
        if (pair.overall > state.max) {
          state.max = pair.overall;
          state.kind = pair.kind;
          state.topPair = { otherId, overall: pair.overall, kind: pair.kind, reason: pair.reason };
        }
        if (pair.cannibalizing) {
          state.cannibalPairs.push({
            otherId, overall: pair.overall, kind: pair.kind, keywordSim: pair.keywordSim,
            contentShingleSim: pair.contentShingleSim, shouldMerge: pair.shouldMerge, reason: pair.reason,
          });
        }
        if (pair.shouldMerge) {
          state.mergePairs.push({ otherId, overall: pair.overall, kind: pair.kind, contentShingleSim: pair.contentShingleSim });
        }
      }
    }
  }

  pairs.sort((x, y) => y.overall - x.overall || x.wpPostIdA - y.wpPostIdA || x.wpPostIdB - y.wpPostIdB);
  for (const state of byArticle.values()) {
    state.max = round(state.max, 4);
    state.cannibalPairs.sort((x, y) => y.overall - x.overall);
    state.mergePairs.sort((x, y) => y.overall - x.overall);
  }
  return { pairs, byArticle, weights, thresholds: { cannibalization: cannibalThreshold, merge: mergeThreshold, duplicate: duplicateThreshold } };
}

module.exports = { computeOverlaps, classifyKind, DEFAULT_WEIGHTS };
