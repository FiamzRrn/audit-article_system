'use strict';

const { COMPONENTS } = require('../lib/config');
const { round, clamp, pct } = require('../lib/util');

const BUCKETS = {
  HEALTHY: 'HEALTHY / KEEP',
  OPTIMIZE: 'OPTIMIZE / UPDATE',
  MERGE: 'MERGE / CONSOLIDATE',
  PRUNE: 'PRUNE / NOINDEX / REDIRECT',
  CRITICAL: 'CRITICAL FIX',
};

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

function computeLayer1Scores(checks, config) {
  const out = {};
  for (const component of COMPONENTS) {
    const list = (checks || []).filter((c) => c.component === component && c.applicable);
    const applicableWeight = list.reduce((a, c) => a + Number(c.weight || 0), 0);
    const earnedWeight = list.reduce((a, c) => a + (c.passed ? Number(c.weight || 0) : 0), 0);
    out[component] = {
      score: applicableWeight > 0 ? round((earnedWeight / applicableWeight) * 100, 1) : 0,
      earnedWeight: round(earnedWeight, 2),
      applicableWeight: round(applicableWeight, 2),
      applicableCount: list.length,
      passedCount: list.filter((c) => c.passed).length,
      failedCount: list.filter((c) => !c.passed).length,
      hasData: applicableWeight > 0,
    };
  }
  return out;
}

function computeLayer2Scores(layer2Data, config) {
  if (!layer2Data || !layer2Data.scores) return null;
  const out = {};
  for (const [component, dims] of Object.entries(config.layer2Dimensions || {})) {
    let sum = 0;
    let wsum = 0;
    for (const [dim, w] of Object.entries(dims)) {
      const v = Number(layer2Data.scores[dim]);
      if (Number.isFinite(v)) {
        sum += v * Number(w);
        wsum += Number(w);
      }
    }
    if (wsum > 0) out[component] = round(sum / wsum, 1);
  }
  return out;
}

// Gabungkan skor Layer 1 + Layer 2 sesuai bobot komponen dan blend per komponen.
function combineScores({ layer1Checks, layer2Data = null, config }) {
  const l1 = computeLayer1Scores(layer1Checks, config);
  const l2 = computeLayer2Scores(layer2Data, config);
  const areas = {};
  const detail = {};
  let total = 0;
  for (const component of COMPONENTS) {
    const weight = Number(config.weights[component]);
    const blend = config.blend?.[component] || { layer1: 1, layer2: 0 };
    let score = l1[component].score;
    let appliedBlend = { layer1: 1, layer2: 0, layer2Applied: false };
    if (l2 && l2[component] !== undefined && Number(blend.layer2) > 0) {
      const b1 = Number(blend.layer1);
      const b2 = Number(blend.layer2);
      const norm = b1 + b2 || 1;
      score = (b1 / norm) * l1[component].score + (b2 / norm) * l2[component];
      appliedBlend = { layer1: round(b1 / norm, 3), layer2: round(b2 / norm, 3), layer2Applied: true };
    }
    score = round(clamp(score, 0, 100), 1);
    areas[component] = score;
    detail[component] = {
      weight,
      layer1: l1[component].score,
      layer2: l2 && l2[component] !== undefined ? l2[component] : null,
      blend: appliedBlend,
      layer1Counts: {
        applicable: l1[component].applicableCount,
        passed: l1[component].passedCount,
        failed: l1[component].failedCount,
      },
    };
    total += weight * score;
  }
  return { total: round(clamp(total, 0, 100), 1), areas, detail, layer1: l1, layer2: l2 };
}

// Keputusan bucket dasar (sebelum aturan pasangan merge/cannibalization di engine).
function decideBucket({ total, checks = [], layer2 = null, wordCount = 0, config }) {
  const buckets = config.buckets || {};
  const thresholds = config.thresholds || {};
  const failed = checks.filter((c) => c.applicable && c.passed === false);
  const criticals = failed.filter((c) => c.critical);
  const high = failed.filter((c) => c.severity === 'high');
  const mediums = failed.filter((c) => c.severity === 'medium');
  const l2Issues = (layer2 && Array.isArray(layer2.issues)) ? layer2.issues : [];
  const l2High = l2Issues.filter((i) => i.severity === 'high');
  const l2Medium = l2Issues.filter((i) => i.severity === 'medium');
  const healthyMin = Number(buckets.healthyMinScore ?? 85);
  const optimizeMin = Number(buckets.optimizeMinScore ?? 55);
  const pruneBelow = Number(buckets.pruneBelowScore ?? 45);
  const thinWords = Number(thresholds.thinContentWords ?? 600);
  const thinPrune = buckets.thinContentPrune !== false;

  if (criticals.length) {
    return {
      bucket: BUCKETS.CRITICAL, priority: 'P0', effort: criticals.length >= 2 ? 'high' : 'medium',
      reasons: criticals.map((c) => `Critical: ${c.label}`),
    };
  }
  if (thinPrune && wordCount > 0 && wordCount < thinWords) {
    return {
      bucket: BUCKETS.PRUNE, priority: 'P1', effort: 'low',
      reasons: [`Thin content: ${wordCount} kata < ${thinWords}`],
    };
  }
  if (total < pruneBelow) {
    return {
      bucket: BUCKETS.PRUNE, priority: 'P1', effort: 'low',
      reasons: [`Skor total ${total} < ${pruneBelow}`],
    };
  }
  const reasons = [];
  if (total < healthyMin) reasons.push(`Skor total ${total} < ${healthyMin}`);
  if (high.length) reasons.push(`${high.length} temuan high: ${high.map((c) => c.id).join(', ')}`);
  if (mediums.length) reasons.push(`${mediums.length} temuan medium: ${mediums.map((c) => c.id).join(', ')}`);
  if (l2High.length + l2Medium.length) reasons.push(`${l2High.length + l2Medium.length} isu konten dari Layer 2`);
  if (reasons.length) {
    const priority = total < optimizeMin ? 'P1' : 'P2';
    let effort = 'low';
    if (total < optimizeMin || high.length + l2High.length >= 3) effort = 'high';
    else if (high.length > 0 || l2High.length > 0) effort = 'medium';
    return { bucket: BUCKETS.OPTIMIZE, priority, effort, reasons };
  }
  return {
    bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low',
    reasons: [`Skor ${total} >= ${healthyMin} tanpa temuan high/critical`],
  };
}

// Terapkan aturan pasangan merge/cannibalization ke hasil yang sudah punya totalScore & bucket.
// - Sisi lemah  -> MERGE / CONSOLIDATE, canonical_target = artikel kuat (final)
// - Sisi kuat   -> OPTIMIZE / UPDATE (bila sebelumnya HEALTHY atau PRUNE), tetap kanonik
function applyMergeDecisions(results, pairs, config) {
  const byId = new Map(results.map((r) => [r.wpPostId, r]));
  const mergePairs = (pairs || []).filter((p) => p.shouldMerge);
  const weakerOf = new Map(); // weakerId -> { explicitTarget, pair }
  const criticalOverridesMerge = Boolean(config.buckets?.criticalOverridesMerge);

  for (const p of mergePairs) {
    const a = byId.get(p.wpPostIdA);
    const b = byId.get(p.wpPostIdB);
    if (!a || !b) continue;
    let weaker;
    let stronger;
    if (a.totalScore !== b.totalScore) {
      weaker = a.totalScore < b.totalScore ? a : b;
    } else if ((a.wordCount || 0) !== (b.wordCount || 0)) {
      weaker = (a.wordCount || 0) < (b.wordCount || 0) ? a : b;
    } else {
      weaker = a.wpPostId > b.wpPostId ? a : b;
    }
    stronger = weaker === a ? b : a;
    if (criticalOverridesMerge && weaker.bucket === BUCKETS.CRITICAL) continue;
    const existing = weakerOf.get(weaker.wpPostId);
    if (!existing || p.overall > existing.pair.overall) {
      weakerOf.set(weaker.wpPostId, { explicitTarget: stronger.wpPostId, pair: p });
    }
  }

  const resolve = (id) => {
    let cur = id;
    const seen = new Set();
    while (weakerOf.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = weakerOf.get(cur).explicitTarget;
    }
    return cur;
  };

  for (const [id, info] of weakerOf) {
    const r = byId.get(id);
    if (!r) continue;
    const targetId = resolve(id);
    if (targetId !== r.wpPostId) r.canonicalTarget = targetId;
    else r.canonicalTarget = info.explicitTarget;
    r.bucket = BUCKETS.MERGE;
    r.priority = 'P1';
    r.effort = 'medium';
    const target = byId.get(r.canonicalTarget);
    const reason = `Digabung ke artikel #${r.canonicalTarget}${target ? ` (${target.title})` : ''}: kemiripan ${pct(info.pair.overall, 1, 0)}% (${info.pair.kind})`;
    r.reasons = [reason, ...(r.reasons || []).filter((x) => !x.startsWith('Digabung ke artikel'))];
    r.mergeInfo = { target: r.canonicalTarget, overall: info.pair.overall, kind: info.pair.kind };
  }

  const canonicalIds = new Set([...weakerOf.values()].map((info) => resolve(info.explicitTarget)));
  for (const cid of canonicalIds) {
    const r = byId.get(cid);
    if (!r || weakerOf.has(cid)) continue;
    r.canonicalRole = 'canonical_target';
    const weakIds = [...weakerOf.keys()].filter((id) => resolve(id) === cid).map((id) => `#${id}`);
    const note = `Artikel kanonik untuk penggabungan ${weakIds.join(', ')}: perkuat konten dan arahkan link internal`;
    if (r.bucket === BUCKETS.HEALTHY || r.bucket === BUCKETS.PRUNE) {
      const wasHealthy = r.bucket === BUCKETS.HEALTHY;
      r.bucket = BUCKETS.OPTIMIZE;
      r.priority = wasHealthy ? 'P2' : 'P1';
      r.effort = wasHealthy ? 'low' : 'medium';
      r.reasons = [note, ...(r.reasons || [])];
    } else if (!(r.reasons || []).some((x) => x.startsWith('Artikel kanonik'))) {
      r.reasons = [note, ...(r.reasons || [])];
    }
  }
  return results;
}

function buildTopIssues({ checks = [], layer2 = null, reasons = [], limit = 8 }) {
  const issues = [];
  for (const r of reasons || []) issues.push({ layer: 'engine', severity: 'info', message: r });
  const failed = checks
    .filter((c) => c.applicable && c.passed === false)
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.weight - a.weight);
  for (const c of failed) {
    issues.push({
      layer: 1, checkId: c.id, component: c.component, severity: c.severity, critical: c.critical,
      message: `${c.label}: ${c.message}`.trim(), evidence: c.evidence || '',
    });
  }
  for (const i of (layer2 && layer2.issues) || []) {
    issues.push({ layer: 2, dimension: i.dimension, severity: i.severity, message: i.description, evidence: i.evidence || '' });
  }
  return issues.slice(0, limit);
}

function buildRecommendations({ checks = [], layer2 = null, reasons = [], limit = 8 }) {
  const recs = [];
  const seen = new Set();
  const add = (rec) => {
    const key = String(rec.action || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    recs.push(rec);
  };
  for (const r of reasons || []) {
    if (r.startsWith('Digabung ke artikel') || r.startsWith('Artikel kanonik')) add({ source: 'engine', action: r, area: 'structure', priority: 'P1', effort: 'medium' });
  }
  const failed = checks
    .filter((c) => c.applicable && c.passed === false)
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.weight - a.weight);
  for (const c of failed) {
    if (!c.recommendation) continue;
    add({
      source: 'layer1', checkId: c.id, area: c.component, action: c.recommendation,
      priority: c.critical ? 'P0' : (c.severity === 'high' ? 'P1' : (c.severity === 'medium' ? 'P2' : 'P3')),
      effort: ['critical', 'high'].includes(c.severity) ? 'medium' : 'low',
    });
  }
  for (const rec of (layer2 && layer2.recommendations) || []) {
    add({ source: 'layer2', action: rec.action, area: rec.area, priority: rec.priority, effort: rec.effort });
  }
  return recs.slice(0, limit);
}

module.exports = {
  BUCKETS, SEVERITY_ORDER, computeLayer1Scores, computeLayer2Scores, combineScores, decideBucket,
  applyMergeDecisions, buildTopIssues, buildRecommendations,
};
