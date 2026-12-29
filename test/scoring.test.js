'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BUCKETS, computeLayer1Scores, computeLayer2Scores, combineScores, decideBucket,
  applyMergeDecisions, buildTopIssues, buildRecommendations,
} = require('../src/audit/scoring');
const { loadConfig } = require('./helpers/testUtils');

const config = loadConfig();

function check(component, weight, passed, extra = {}) {
  return {
    id: extra.id || `${component}-${Math.random().toString(36).slice(2, 8)}`,
    component, label: extra.label || 'Check', weight, severity: extra.severity || 'medium',
    critical: Boolean(extra.critical), passed, applicable: extra.applicable !== false,
    message: extra.message || '', recommendation: extra.recommendation || 'Perbaiki',
  };
}

test('bobot area di config berjumlah 1 dan sesuai spesifikasi', () => {
  assert.deepEqual(config.weights, { technical: 0.25, onPage: 0.25, content: 0.25, geo: 0.15, cluster: 0.1 });
  const sum = Object.values(config.weights).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('computeLayer1Scores: skor area = earned/applicable × 100, check tidak berlaku diabaikan', () => {
  const checks = [
    check('technical', 4, true), check('technical', 1, false), check('technical', 5, false, { applicable: false }),
    check('content', 2, true), check('content', 3, false),
  ];
  const out = computeLayer1Scores(checks, config);
  assert.equal(out.technical.score, 80);
  assert.equal(out.technical.applicableCount, 2);
  assert.equal(out.technical.passedCount, 1);
  assert.equal(out.technical.failedCount, 1);
  assert.equal(out.content.score, 40);
  assert.equal(out.geo.score, 0);
  assert.equal(out.geo.applicableWeight, 0);
});

test('combineScores tanpa Layer 2: total = jumlah berbobot skor Layer 1 tiap area', () => {
  const checks = [
    check('technical', 1, true), check('technical', 1, true),
    check('onPage', 1, true),
    check('content', 1, true), check('content', 1, false),
    check('geo', 1, true),
    check('cluster', 1, true),
  ];
  const res = combineScores({ layer1Checks: checks, layer2Data: null, config });
  assert.deepEqual(res.areas, { technical: 100, onPage: 100, content: 50, geo: 100, cluster: 100 });
  assert.equal(res.total, 87.5);
  assert.equal(res.detail.content.blend.layer2Applied, false);
  assert.equal(res.detail.content.layer2, null);
  assert.equal(res.detail.technical.weight, 0.25);
});

test('combineScores dengan Layer 2: blend per area hanya untuk onPage/content/geo', () => {
  const checks = [
    check('technical', 1, true),
    check('onPage', 1, true),
    check('content', 1, true), check('content', 1, false),
    check('geo', 1, true),
    check('cluster', 1, true),
  ];
  const layer2 = {
    scores: { intent_fit: 80, content_depth: 90, eeat: 70, freshness: 60, tone_language: 50, geo_readiness: 40 },
  };
  const l2 = computeLayer2Scores(layer2, config);
  assert.equal(l2.onPage, 80);
  assert.equal(l2.content, 74); // .4*90 + .3*70 + .2*60 + .1*50
  assert.equal(l2.geo, 40);
  assert.equal(l2.technical, undefined);

  const res = combineScores({ layer1Checks: checks, layer2Data: layer2, config });
  // onPage: .8*100 + .2*80 = 96
  assert.equal(res.areas.onPage, 96);
  // content: .4*50 + .6*74 = 64.4
  assert.equal(res.areas.content, 64.4);
  // geo: .4*100 + .6*40 = 64
  assert.equal(res.areas.geo, 64);
  // technical & cluster tetap Layer 1 murni
  assert.equal(res.areas.technical, 100);
  assert.equal(res.areas.cluster, 100);
  assert.equal(res.detail.technical.blend.layer2Applied, false);
  assert.equal(res.detail.onPage.blend.layer2Applied, true);
  assert.equal(res.detail.onPage.blend.layer1, 0.8);
  assert.equal(res.detail.onPage.blend.layer2, 0.2);
  // total = .25*100 + .25*96 + .25*64.4 + .15*64 + .10*100 = 84.7
  assert.equal(res.total, 84.7);
});

test('decideBucket: critical → CRITICAL FIX P0 (effort medium untuk 1 critical, high untuk ≥2)', () => {
  const one = decideBucket({
    total: 92, config, wordCount: 900,
    checks: [check('technical', 4, false, { critical: true, severity: 'critical', label: 'HTTP 200' }), check('content', 2, true)],
  });
  assert.equal(one.bucket, BUCKETS.CRITICAL);
  assert.equal(one.priority, 'P0');
  assert.equal(one.effort, 'medium');
  assert.ok(one.reasons.some((r) => /Critical: HTTP 200/.test(r)));

  const two = decideBucket({
    total: 92, config, wordCount: 900,
    checks: [
      check('technical', 4, false, { critical: true, severity: 'critical' }),
      check('onPage', 3, false, { critical: true, severity: 'critical' }),
    ],
  });
  assert.equal(two.bucket, BUCKETS.CRITICAL);
  assert.equal(two.effort, 'high');
});

test('decideBucket: thin content → PRUNE P1 low meski skor tinggi', () => {
  const res = decideBucket({ total: 90, config, wordCount: 133, checks: [check('content', 1, true)] });
  assert.equal(res.bucket, BUCKETS.PRUNE);
  assert.equal(res.priority, 'P1');
  assert.equal(res.effort, 'low');
  assert.match(res.reasons[0], /Thin content: 133 kata < 600/);
});

test('decideBucket: skor < 45 → PRUNE; 55–84 dengan temuan → OPTIMIZE; tanpa temuan → HEALTHY', () => {
  const low = decideBucket({ total: 33.7, config, wordCount: 700, checks: [] });
  assert.equal(low.bucket, BUCKETS.PRUNE);
  assert.equal(low.priority, 'P1');

  // total < optimizeMinScore (55) → P1 high
  const veryLow = decideBucket({ total: 52, config, wordCount: 700, checks: [] });
  assert.equal(veryLow.bucket, BUCKETS.OPTIMIZE);
  assert.equal(veryLow.priority, 'P1');
  assert.equal(veryLow.effort, 'high');

  // 1 high → P2 medium
  const oneHigh = decideBucket({ total: 88, config, wordCount: 700, checks: [check('onPage', 3, false, { severity: 'high', id: 'meta_desc_present' })] });
  assert.equal(oneHigh.bucket, BUCKETS.OPTIMIZE);
  assert.equal(oneHigh.priority, 'P2');
  assert.equal(oneHigh.effort, 'medium');

  // 3 high → effort high
  const threeHigh = decideBucket({
    total: 80, config, wordCount: 700,
    checks: [1, 2, 3].map((i) => check('onPage', 2, false, { severity: 'high', id: `h${i}` })),
  });
  assert.equal(threeHigh.bucket, BUCKETS.OPTIMIZE);
  assert.equal(threeHigh.priority, 'P2');
  assert.equal(threeHigh.effort, 'high');

  // hanya low/medium dan skor < 85 → OPTIMIZE P2 low
  const mediumOnly = decideBucket({ total: 80, config, wordCount: 700, checks: [check('content', 1, false, { severity: 'low' })] });
  assert.equal(mediumOnly.bucket, BUCKETS.OPTIMIZE);
  assert.equal(mediumOnly.priority, 'P2');
  assert.equal(mediumOnly.effort, 'low');

  // total >= 85 tanpa temuan high/medium/critical → HEALTHY P3 low
  const healthy = decideBucket({ total: 85, config, wordCount: 700, checks: [check('content', 1, true)] });
  assert.equal(healthy.bucket, BUCKETS.HEALTHY);
  assert.equal(healthy.priority, 'P3');
  assert.equal(healthy.effort, 'low');
});

test('decideBucket: isu high/medium dari Layer 2 dapat memicu OPTIMIZE', () => {
  const res = decideBucket({
    total: 91, config, wordCount: 800, checks: [check('content', 1, true)],
    layer2: { issues: [{ dimension: 'eeat', severity: 'high', description: 'Tidak ada sumber' }] },
  });
  assert.equal(res.bucket, BUCKETS.OPTIMIZE);
  assert.equal(res.priority, 'P2');
  assert.equal(res.effort, 'medium');
  assert.ok(res.reasons.some((r) => /Layer 2/.test(r)));

  const healthy = decideBucket({
    total: 91, config, wordCount: 800, checks: [check('content', 1, true)],
    layer2: { issues: [{ dimension: 'eeat', severity: 'low', description: 'Minor' }] },
  });
  assert.equal(healthy.bucket, BUCKETS.HEALTHY);
});

test('applyMergeDecisions: sisi lemah → MERGE P1 medium dengan canonicalTarget; sisi kuat → OPTIMIZE P2 low', () => {
  const results = [
    { wpPostId: 104, title: 'Jasa SEO Jakarta Profesional', totalScore: 97.5, wordCount: 705, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
    { wpPostId: 105, title: 'Jasa SEO Jakarta Profesional untuk UMKM', totalScore: 96.4, wordCount: 706, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
  ];
  const pairs = [{ wpPostIdA: 105, wpPostIdB: 104, overall: 0.7254, kind: 'keyword_cannibalization', shouldMerge: true }];
  applyMergeDecisions(results, pairs, config);
  const weak = results.find((r) => r.wpPostId === 105);
  const strong = results.find((r) => r.wpPostId === 104);
  assert.equal(weak.bucket, BUCKETS.MERGE);
  assert.equal(weak.priority, 'P1');
  assert.equal(weak.effort, 'medium');
  assert.equal(weak.canonicalTarget, 104);
  assert.deepEqual(weak.mergeInfo, { target: 104, overall: 0.7254, kind: 'keyword_cannibalization' });
  assert.match(weak.reasons[0], /Digabung ke artikel #104/);
  assert.equal(strong.bucket, BUCKETS.OPTIMIZE);
  assert.equal(strong.priority, 'P2');
  assert.equal(strong.effort, 'low');
  assert.equal(strong.canonicalRole, 'canonical_target');
  assert.match(strong.reasons[0], /#105/);
});

test('applyMergeDecisions: kanonik yang sebelumnya PRUNE → OPTIMIZE P1 medium; critical tidak dioverride', () => {
  const results = [
    { wpPostId: 1, title: 'Kuat', totalScore: 60, wordCount: 640, bucket: BUCKETS.PRUNE, priority: 'P1', effort: 'low', reasons: [] },
    { wpPostId: 2, title: 'Lemah', totalScore: 55, wordCount: 620, bucket: BUCKETS.OPTIMIZE, priority: 'P1', effort: 'high', reasons: [] },
    { wpPostId: 3, title: 'Kritis', totalScore: 40, wordCount: 500, bucket: BUCKETS.CRITICAL, priority: 'P0', effort: 'medium', reasons: [] },
    { wpPostId: 4, title: 'Kuat 2', totalScore: 90, wordCount: 800, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
  ];
  const pairs = [
    { wpPostIdA: 1, wpPostIdB: 2, overall: 0.66, kind: 'keyword_cannibalization', shouldMerge: true },
    { wpPostIdA: 3, wpPostIdB: 4, overall: 0.7, kind: 'keyword_cannibalization', shouldMerge: true },
    { wpPostIdA: 1, wpPostIdB: 4, overall: 0.5, kind: 'low_overlap', shouldMerge: false },
  ];
  applyMergeDecisions(results, pairs, config);
  const strong1 = results.find((r) => r.wpPostId === 1);
  const weak2 = results.find((r) => r.wpPostId === 2);
  assert.equal(weak2.bucket, BUCKETS.MERGE);
  assert.equal(weak2.canonicalTarget, 1);
  assert.equal(strong1.canonicalRole, 'canonical_target');
  assert.equal(strong1.bucket, BUCKETS.OPTIMIZE);
  assert.equal(strong1.priority, 'P1');
  assert.equal(strong1.effort, 'medium');
  // Pair 3-4: 3 adalah yang lebih lemah, tapi criticalOverride=false → tetap jadi MERGE dengan target 4
  const weak3 = results.find((r) => r.wpPostId === 3);
  const strong4 = results.find((r) => r.wpPostId === 4);
  assert.equal(weak3.bucket, BUCKETS.MERGE);
  assert.equal(weak3.canonicalTarget, 4);
  assert.equal(strong4.bucket, BUCKETS.OPTIMIZE);
  assert.equal(strong4.canonicalRole, 'canonical_target');

  // criticalOverridesMerge=true → article critical tidak di-merge
  const results2 = [
    { wpPostId: 3, title: 'Kritis', totalScore: 40, wordCount: 500, bucket: BUCKETS.CRITICAL, priority: 'P0', effort: 'medium', reasons: [] },
    { wpPostId: 4, title: 'Kuat 2', totalScore: 90, wordCount: 800, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
  ];
  applyMergeDecisions(results2, [{ wpPostIdA: 3, wpPostIdB: 4, overall: 0.7, kind: 'keyword_cannibalization', shouldMerge: true }], {
    ...config, buckets: { ...config.buckets, criticalOverridesMerge: true },
  });
  assert.equal(results2[0].bucket, BUCKETS.CRITICAL);
  assert.equal(results2[0].canonicalTarget, undefined);
  assert.equal(results2[1].bucket, BUCKETS.HEALTHY);
  assert.equal(results2[1].canonicalRole, undefined);
});

test('applyMergeDecisions: rantai merge A←B←C diselesaikan ke kanonik akhir A', () => {
  const results = [
    { wpPostId: 1, title: 'A', totalScore: 95, wordCount: 800, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
    { wpPostId: 2, title: 'B', totalScore: 90, wordCount: 800, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
    { wpPostId: 3, title: 'C', totalScore: 85, wordCount: 800, bucket: BUCKETS.HEALTHY, priority: 'P3', effort: 'low', reasons: [] },
  ];
  const pairs = [
    { wpPostIdA: 1, wpPostIdB: 2, overall: 0.7, kind: 'keyword_cannibalization', shouldMerge: true },
    { wpPostIdA: 2, wpPostIdB: 3, overall: 0.66, kind: 'keyword_cannibalization', shouldMerge: true },
  ];
  applyMergeDecisions(results, pairs, config);
  const [a, b, c] = results;
  assert.equal(a.canonicalRole, 'canonical_target');
  assert.equal(a.bucket, BUCKETS.OPTIMIZE);
  assert.equal(b.bucket, BUCKETS.MERGE);
  assert.equal(b.canonicalTarget, 1);
  assert.equal(c.bucket, BUCKETS.MERGE);
  assert.equal(c.canonicalTarget, 1);
  assert.equal(c.canonicalRole, undefined);
});

test('buildTopIssues: urut severity critical → high → medium → low, lalu bobot; percakapan alasan engine di depan', () => {
  const checks = [
    check('content', 1, false, { severity: 'low', id: 'low1', label: 'Low', message: 'm' }),
    check('onPage', 3, false, { severity: 'high', id: 'high3', label: 'High 3', message: 'm' }),
    check('onPage', 5, false, { severity: 'high', id: 'high5', label: 'High 5', message: 'm' }),
    check('technical', 4, false, { severity: 'critical', critical: true, id: 'crit', label: 'Crit', message: 'm' }),
    check('geo', 2, true, { id: 'pass' }),
  ];
  const issues = buildTopIssues({ checks, layer2: { issues: [{ dimension: 'eeat', severity: 'medium', description: 'L2 issue' }] }, reasons: ['Alasan engine'], limit: 10 });
  assert.equal(issues[0].message, 'Alasan engine');
  assert.equal(issues[0].layer, 'engine');
  assert.deepEqual(issues.slice(1, 3).map((i) => i.checkId), ['crit', 'high5']);
  assert.equal(issues[3].checkId, 'high3');
  assert.ok(issues.some((i) => i.layer === 2 && i.message === 'L2 issue'));
  assert.equal(buildTopIssues({ checks, reasons: [], limit: 2 }).length, 2);
});

test('buildRecommendations: dedup aksi, prioritas dari severity, sertakan rekomendasi Layer 2', () => {
  const checks = [
    check('technical', 4, false, { severity: 'critical', critical: true, id: 'a', recommendation: 'Perbaiki A' }),
    check('onPage', 3, false, { severity: 'high', id: 'b', recommendation: 'Perbaiki B' }),
    check('content', 1, false, { severity: 'low', id: 'c', recommendation: 'Perbaiki B' }), // duplikat aksi
    check('geo', 1, true, { id: 'd', recommendation: 'Tidak perlu' }),
  ];
  const recs = buildRecommendations({
    checks, reasons: ['Artikel kanonik untuk penggabungan #105: perkuat konten'],
    layer2: { recommendations: [{ action: 'Tambahkan data riset terbaru', area: 'content', priority: 'P2', effort: 'medium' }] },
    limit: 10,
  });
  const actions = recs.map((r) => r.action);
  assert.ok(actions.includes('Perbaiki A'));
  assert.ok(actions.includes('Perbaiki B'));
  assert.equal(actions.filter((a) => a === 'Perbaiki B').length, 1);
  assert.ok(!actions.includes('Tidak perlu'));
  assert.ok(actions.some((a) => /Artikel kanonik/.test(a)));
  assert.ok(actions.includes('Tambahkan data riset terbaru'));
  assert.equal(recs.find((r) => r.action === 'Perbaiki A').priority, 'P0');
  assert.equal(recs.find((r) => r.action === 'Perbaiki B').priority, 'P1');
  assert.equal(recs.find((r) => r.action === 'Tambahkan data riset terbaru').source, 'layer2');
});
