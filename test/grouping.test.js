'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeOverlaps, classifyKind, DEFAULT_WEIGHTS } = require('../src/grouping/overlap');
const { clusterArticles, docText } = require('../src/grouping/cluster');
const { detectIntent } = require('../src/grouping/intent');
const { analyzeTaxonomy, isDefaultCategory, defaultCategorySet } = require('../src/grouping/taxonomy');
const { groupSiteArticles, buildGroupRows } = require('../src/grouping/grouping');
const { isoWeek, monthOf, cohortsFor } = require('../src/grouping/cohort');
const { loadConfig } = require('./helpers/testUtils');

const config = loadConfig();

const BODY_SEO = 'Jasa SEO Jakarta membantu bisnis lokal menaikkan peringkat di mesin pencari melalui audit teknis, riset kata kunci, dan pembuatan konten yang relevan. Tim bekerja berdasarkan data pencarian dan meninjau hasil setiap bulan agar strategi tetap tepat sasaran. Setiap paket mencakup laporan berkala, rekomendasi perbaikan struktur situs, serta pendampingan untuk tim pemasaran internal perusahaan.';
const BODY_LOGO_2 = 'Identitas merek yang kuat dimulai dari simbol yang mudah diingat. Konsultan visual kami merancang konsep berdasarkan nilai perusahaan, target pasar, dan karakter industri. Hasil akhir diserahkan lengkap dengan panduan warna, tipografi, serta aturan penggunaan agar tampilan tetap konsisten di semua kanal komunikasi.';
const BODY_LOGO = 'Jasa desain logo membuat identitas visual yang unik untuk usaha kecil dan menengah. Proses dimulai dari diskusi kebutuhan merek, sketsa konsep, revisi terbatas, hingga penyerahan berkas final dalam berbagai format. Desainer memastikan logo tetap terbaca jelas di kemasan, kartu nama, media sosial, dan papan nama toko.';

function seoArticle(id, overrides = {}) {
  return {
    wpPostId: id,
    slug: 'jasa-seo-jakarta-profesional',
    title: 'Jasa SEO Jakarta Profesional untuk Bisnis Lokal',
    keyword: 'jasa seo jakarta',
    contentText: BODY_SEO,
    categories: [{ id: 1, name: 'SEO', slug: 'seo' }],
    tags: [{ id: 1, name: 'SEO', slug: 'seo' }, { id: 2, name: 'Jakarta', slug: 'jakarta' }],
    publishedAt: '2026-11-30T03:00:00Z',
    ...overrides,
  };
}

function logoArticle(id, overrides = {}) {
  return {
    wpPostId: id,
    slug: 'jasa-desain-logo',
    title: 'Jasa Desain Logo untuk UMKM',
    keyword: 'jasa desain logo',
    contentText: BODY_LOGO,
    categories: [{ id: 2, name: 'Desain', slug: 'desain' }],
    tags: [{ id: 3, name: 'Desain', slug: 'desain' }, { id: 4, name: 'Logo', slug: 'logo' }],
    publishedAt: '2026-12-02T03:00:00Z',
    ...overrides,
  };
}

test('overlap: artikel identik → content_duplicate, overall 1, merge & kanibal', () => {
  const articles = [seoArticle(1), seoArticle(2, { slug: 'jasa-seo-jakarta-profesional-umkm', title: 'Jasa SEO Jakarta Profesional untuk UMKM' })];
  const res = computeOverlaps(articles, config);
  assert.equal(res.pairs.length, 1);
  const p = res.pairs[0];
  assert.equal(p.kind, 'content_duplicate');
  assert.equal(p.contentShingleSim, 1);
  assert.equal(p.contentTfidfSim, 1);
  assert.equal(p.keywordSim, 1);
  assert.equal(p.titleSim, 0.5714, 'judul 4 dari 7 token sama');
  assert.ok(p.overall > 0.8 && p.overall < 1, `overall ${p.overall}`);
  assert.ok(p.slugSim > 0.7 && p.slugSim < 1);
  assert.equal(p.shouldMerge, true);
  assert.equal(p.cannibalizing, true);
  assert.equal(p.reported, true);
  assert.equal(res.byArticle.get(1).max, p.overall);
  assert.equal(res.byArticle.get(1).kind, 'content_duplicate');
  assert.equal(res.byArticle.get(1).mergePairs.length, 1);
  assert.equal(res.byArticle.get(1).cannibalPairs[0].otherId, 2);
});

test('overlap: keyword sama tapi konten berbeda → keyword_cannibalization, bukan duplikat', () => {
  const otherText = 'Panduan memilih konsultan pencarian untuk perusahaan dagang mencakup penilaian portofolio klien, kejelasan kontrak, kecepatan komunikasi, dan laporan bulanan yang mudah dipahami manajemen. Pastikan penyedia menjelaskan metode kerja tanpa janji peringkat instan.';
  const res = computeOverlaps([
    seoArticle(1),
    seoArticle(2, { slug: 'konsultan-seo-jakarta', title: 'Konsultan SEO Jakarta Terpercaya', contentText: otherText }),
  ], config);
  assert.equal(res.pairs.length, 1);
  const p = res.pairs[0];
  assert.equal(p.keywordSim, 1);
  assert.ok(p.titleSim < 0.8);
  assert.equal(p.kind, 'keyword_cannibalization');
  assert.ok(p.cannibalizing);
  assert.ok(p.contentShingleSim < 0.5);
  // Ambang merge 0.62: cek konsistensi dengan overall
  assert.equal(p.shouldMerge, p.overall >= 0.62);
});

test('overlap: artikel topik berbeda tidak dilaporkan dan byArticle max 0', () => {
  const res = computeOverlaps([seoArticle(1), logoArticle(2)], config);
  assert.equal(res.pairs.length, 0);
  assert.equal(res.byArticle.get(1).max, 0);
  assert.equal(res.byArticle.get(2).kind, null);
  assert.deepEqual(res.byArticle.get(1).mergePairs, []);
  assert.ok(Math.abs(res.weights.title - 0.3) < 1e-9);
  assert.ok(Math.abs(res.weights.keyword - 0.25) < 1e-9);
  assert.ok(Math.abs(res.weights.slug - 0.15) < 1e-9);
  assert.ok(Math.abs(res.weights.contentShingle - 0.2) < 1e-9);
  assert.ok(Math.abs(res.weights.contentTfidf - 0.1) < 1e-9);
  assert.equal(res.thresholds.cannibalization, 0.55);
  assert.equal(res.thresholds.merge, 0.62);
  assert.equal(res.thresholds.duplicate, 0.8);
  assert.deepEqual(DEFAULT_WEIGHTS, { title: 0.3, keyword: 0.25, slug: 0.15, contentShingle: 0.2, contentTfidf: 0.1 });
});

test('overlap: bobot kustom dinormalisasi dan artikel tanpa keyword tidak dianggap kanibal keyword', () => {
  const res = computeOverlaps(
    [seoArticle(1, { keyword: '' }), seoArticle(2, { keyword: '' })],
    { ...config, overlap: { ...config.overlap, weights: { title: 2, keyword: 2, slug: 2, contentShingle: 2, contentTfidf: 2 } } },
  );
  const p = res.pairs[0];
  assert.equal(p.keywordSim, 0);
  assert.equal(p.kind, 'content_duplicate', 'tanpa keyword, duplikat konten tetap terdeteksi dari shingle');
  assert.equal(res.weights.title, 0.2);
});

test('classifyKind: aturan ambang duplikat, kanibalisasi keyword, dan tumpang tindih judul', () => {
  const ov = config.overlap;
  assert.equal(classifyKind({ overall: 0.85, keywordSim: 0.2, contentShingleSim: 0.8, hasKeywords: true, ov }), 'content_duplicate');
  assert.equal(classifyKind({ overall: 0.35, keywordSim: 0.9, contentShingleSim: 0.1, hasKeywords: true, ov }), 'keyword_cannibalization');
  assert.equal(classifyKind({ overall: 0.6, keywordSim: 0.65, contentShingleSim: 0.2, hasKeywords: true, ov }), 'keyword_cannibalization');
  assert.equal(classifyKind({ overall: 0.6, keywordSim: 0.3, contentShingleSim: 0.2, hasKeywords: true, ov }), 'title_overlap');
  assert.equal(classifyKind({ overall: 0.4, keywordSim: 0.3, contentShingleSim: 0.2, hasKeywords: true, ov }), 'low_overlap');
  assert.equal(classifyKind({ overall: 0.5, keywordSim: 0.95, contentShingleSim: 0.1, hasKeywords: false, ov }), 'low_overlap');
});

test('cluster: artikel satu topik bergabung, topik berbeda terpisah, ID deterministik', () => {
  const articles = [
    { keyword: 'jasa seo jakarta', title: 'Jasa SEO Jakarta Profesional', contentText: BODY_SEO },
    { keyword: 'jasa seo jakarta', title: 'Jasa SEO Jakarta untuk UMKM', contentText: `${BODY_SEO} Konsultasi awal gratis untuk usaha kecil.` },
    { keyword: 'jasa desain logo', title: 'Jasa Desain Logo UMKM', contentText: BODY_LOGO },
    { keyword: 'jasa desain logo', title: 'Jasa Desain Logo Murah', contentText: `${BODY_LOGO} Revisi konsep hingga tiga kali.` },
    { keyword: 'jasa desain logo', title: 'Desain Logo Perusahaan', contentText: BODY_LOGO.replace('usaha kecil dan menengah', 'perusahaan jasa dan dagang') },
  ];
  const clusters = clusterArticles(articles, config);
  assert.equal(clusters.length, 2);
  const sizes = clusters.map((c) => c.size).sort((a, b) => a - b);
  assert.deepEqual(sizes, [2, 3]);
  const seoCluster = clusters.find((c) => c.memberIndices.includes(0));
  assert.deepEqual(seoCluster.memberIndices, [0, 1]);
  assert.ok(seoCluster.clusterId.startsWith('cluster-'));
  assert.ok(seoCluster.clusterLabel.length > 0);
  assert.ok(seoCluster.topTerms.length >= 1 && seoCluster.topTerms.length <= 3);
  for (const c of clusters) assert.equal(c.memberIndices.length, c.size);

  // deterministik saat urutan masukan sama
  assert.deepEqual(clusterArticles(articles, config).map((c) => c.clusterId), clusters.map((c) => c.clusterId));
  // artikel tunggal
  const single = clusterArticles([articles[0]], config);
  assert.equal(single.length, 1);
  assert.equal(single[0].size, 1);
  assert.deepEqual(clusterArticles([], config), []);
});

test('docText: keyword diberi bobot 3x, judul 2x, lalu 1500 karakter pertama konten', () => {
  const text = docText({ keyword: 'seo jakarta', title: 'Judul Artikel', contentText: 'isi konten' });
  assert.equal(text, 'seo jakarta seo jakarta seo jakarta Judul Artikel Judul Artikel isi konten');
  const long = docText({ keyword: 'k', title: 't', contentText: 'x'.repeat(5000) });
  assert.equal(long.length, 'k k k t t '.length + 1500);
});

test('detectIntent: aturan kata kunci menentukan intent dan confidence', () => {
  assert.equal(detectIntent({ keyword: 'jasa pembuatan website murah', title: 'Jasa Pembuatan Website Murah', contentText: '' }).intent, 'transactional');
  assert.equal(detectIntent({ keyword: 'apa itu seo', title: 'Apa Itu SEO?', contentText: '' }).intent, 'informational');
  assert.equal(detectIntent({ keyword: 'review hosting terbaik', title: 'Review Hosting Terbaik', contentText: '' }).intent, 'commercial');
  assert.equal(detectIntent({ keyword: 'login akun portal resmi', title: 'Login Akun', contentText: '' }).intent, 'navigational');

  const info = detectIntent({ keyword: 'tips seo', title: 'Tips SEO untuk Pemula', contentText: 'Pelajari cara kerja optimasi mesin pencari.' });
  assert.equal(info.intent, 'informational');
  assert.ok(info.confidence >= 0.35 && info.confidence <= 1);
  assert.equal(info.source, 'rules');
  assert.ok(info.scores.informational > 0);

  const fallback = detectIntent({ keyword: 'xyz abc', title: 'Tanpa Pola', contentText: 'Kalimat netral tanpa kata kunci khusus.' });
  assert.equal(fallback.intent, 'informational');
  assert.equal(fallback.confidence, 0.3);
  assert.equal(fallback.source, 'default');
});

test('cohort: minggu ISO dan bulan dihitung dalam UTC', () => {
  assert.equal(isoWeek('2026-11-30T03:00:00Z'), '2026-W49');
  assert.equal(isoWeek('2026-12-02T23:59:59Z'), '2026-W49');
  assert.equal(isoWeek('2026-12-07T00:00:00Z'), '2026-W50');
  assert.equal(isoWeek('2026-01-01T00:00:00Z'), '2026-W01');
  assert.equal(isoWeek('invalid'), null);
  assert.equal(monthOf('2026-11-30T23:30:00Z'), '2026-11');
  assert.equal(monthOf('2026-12-01T00:00:00Z'), '2026-12');
  assert.deepEqual(cohortsFor('2026-12-02T03:00:00Z'), { week: '2026-W49', month: '2026-12' });
  assert.deepEqual(cohortsFor(undefined), { week: null, month: null });
});

test('taxonomy: kategori default terdeteksi; kategori/tag overweight dan inkonsistensi klaster dilaporkan', () => {
  const defaults = defaultCategorySet(config);
  assert.equal(isDefaultCategory({ name: 'Uncategorized', slug: 'uncategorized' }, defaults), true);
  assert.equal(isDefaultCategory({ name: 'Tanpa Kategori', slug: 'tanpa-kategori' }, defaults), true);
  assert.equal(isDefaultCategory({ name: 'Umum', slug: 'umum' }, defaults), true);
  assert.equal(isDefaultCategory({ name: 'SEO', slug: 'seo' }, defaults), false);
  assert.equal(isDefaultCategory(null, defaults), true);

  // 6 artikel kategori SEO + tag "seo" → overweight (count 6 ≥ 5, share 100% > 40%)
  const articles = Array.from({ length: 6 }, (_, i) => seoArticle(i + 1, { categories: [{ id: 1, name: 'SEO', slug: 'seo' }] }));
  const res = analyzeTaxonomy(articles, config);
  const kinds = res.siteFlags.map((f) => f.kind);
  assert.ok(kinds.includes('overweight_category'));
  assert.ok(kinds.includes('overweight_tag'));
  const catFlag = res.siteFlags.find((f) => f.kind === 'overweight_category');
  assert.equal(catFlag.name, 'seo');
  assert.equal(catFlag.count, 6);
  assert.equal(catFlag.share, 1);
  assert.equal(res.flagsByArticle.get(1).uncategorized, false);
  assert.equal(res.flagsByArticle.get(1).hasTags, true);
  assert.equal(res.flagsByArticle.get(1).excessiveTags, false);
  assert.equal(res.flagsByArticle.get(1).primaryCategory.name, 'SEO');
});

test('taxonomy: artikel tanpa kategori/tag, tag berlebihan, dan tag duplikat dalam satu artikel', () => {
  const manyTags = Array.from({ length: 9 }, (_, i) => ({ id: i + 10, name: `Topik ${i + 1}`, slug: `topik-${i + 1}` }));
  const articles = [
    { wpPostId: 1, categories: [], tags: [] },
    { wpPostId: 2, categories: [{ id: 9, name: 'Uncategorized', slug: 'uncategorized' }], tags: [] },
    { wpPostId: 3, categories: [{ id: 2, name: 'Desain', slug: 'desain' }], tags: manyTags },
    { wpPostId: 4, categories: [{ id: 2, name: 'Desain', slug: 'desain' }], tags: [{ id: 5, name: 'Logo', slug: 'logo' }, { id: 5, name: 'Logo', slug: 'logo' }] },
  ];
  const res = analyzeTaxonomy(articles, config);
  const byKind = Object.fromEntries(res.siteFlags.map((f) => [f.kind, f]));
  assert.deepEqual(byKind.uncategorized_articles.wpPostIds, [1, 2]);
  assert.equal(byKind.uncategorized_articles.count, 2);
  assert.deepEqual(byKind.empty_tags.wpPostIds, [1, 2]);
  assert.deepEqual(byKind.excessive_tags.wpPostIds, [3]);
  assert.deepEqual(byKind.duplicate_tags_in_article.wpPostIds, [4]);
  assert.equal(res.flagsByArticle.get(1).uncategorized, true);
  assert.equal(res.flagsByArticle.get(2).uncategorized, true);
  assert.equal(res.flagsByArticle.get(3).excessiveTags, true);
  assert.equal(res.flagsByArticle.get(3).tagCount, 9);
  assert.equal(res.flagsByArticle.get(4).duplicateTag, true);
  assert.equal(res.flagsByArticle.get(4).hasTags, true);
  // tidak overweight karena hanya 2 dari 4 artikel memakai kategori desain
  assert.equal(byKind.overweight_category, undefined);
});

test('taxonomy: konsistensi kategori per klaster (harus berbagi ≥1 kategori non-default)', () => {
  const articles = [
    { wpPostId: 1, clusterId: 'cluster-a', categories: [{ id: 1, name: 'SEO', slug: 'seo' }, { id: 2, name: 'Teknis', slug: 'teknis' }], tags: [] },
    { wpPostId: 2, clusterId: 'cluster-a', categories: [{ id: 1, name: 'SEO', slug: 'seo' }], tags: [] },
    { wpPostId: 3, clusterId: 'cluster-b', categories: [{ id: 1, name: 'SEO', slug: 'seo' }], tags: [] },
    { wpPostId: 4, clusterId: 'cluster-b', categories: [{ id: 3, name: 'Bisnis', slug: 'bisnis' }], tags: [] },
    { wpPostId: 5, clusterId: 'cluster-c', categories: [], tags: [] },
  ];
  const res = analyzeTaxonomy(articles, config);
  assert.equal(res.clusterConsistency.get('cluster-a').consistent, true);
  assert.equal(res.clusterConsistency.get('cluster-b').consistent, false);
  assert.equal(res.clusterConsistency.get('cluster-c').applicable, false);
  const inconsistent = res.siteFlags.filter((f) => f.kind === 'inconsistent_category');
  assert.equal(inconsistent.length, 1);
  assert.equal(inconsistent[0].clusterId, 'cluster-b');
  assert.match(inconsistent[0].detail, /SEO, Bisnis/);
});

test('groupSiteArticles: mengisi cohort, intent, klaster, overlap, dan flag taksonomi per artikel', () => {
  const articles = [
    seoArticle(104, { publishedAt: '2026-12-01T03:00:00Z' }),
    seoArticle(105, {
      slug: 'jasa-seo-jakarta-profesional-umkm', title: 'Jasa SEO Jakarta Profesional untuk UMKM',
      contentText: `${BODY_SEO} Layanan khusus untuk usaha mikro.`, publishedAt: '2026-12-02T03:00:00Z',
    }),
    logoArticle(106),
    logoArticle(107, { slug: 'desain-logo-perusahaan', title: 'Desain Logo Perusahaan', contentText: BODY_LOGO_2, categories: [{ id: 2, name: 'Desain', slug: 'desain' }, { id: 1, name: 'SEO', slug: 'seo' }] }),
  ];
  const grouped = groupSiteArticles(articles, { config });
  assert.equal(grouped.articles.length, 4);
  const byId = grouped.byId;
  assert.equal(byId.get(104).intent, 'transactional');
  assert.equal(byId.get(106).cohortWeek, '2026-W49');
  assert.equal(byId.get(106).cohortMonth, '2026-12');
  assert.equal(byId.get(104).clusterId, byId.get(105).clusterId, '104 & 105 satu klaster');
  assert.ok(byId.get(104).clusterSize >= 2);
  assert.notEqual(byId.get(104).clusterId, byId.get(106).clusterId);
  assert.ok(byId.get(104).overlapMax > 0.62, `overlapMax ${byId.get(104).overlapMax}`);
  assert.equal(byId.get(104).overlapKind, 'content_duplicate');
  assert.ok(byId.get(104).overlapContentMax > 0.9 && byId.get(104).overlapContentMax < 1);
  assert.equal(byId.get(104).overlapContentMaxPartner, 105);
  assert.ok(grouped.pairs.some((p) => (p.wpPostIdA === 104 && p.wpPostIdB === 105) && p.shouldMerge));
  assert.ok(byId.get(106).overlapMax < 0.55, 'topik desain logo tidak kanibal dengan artikel SEO');
  assert.equal(byId.get(104).primaryCategory, 'SEO');
  assert.equal(byId.get(106).primaryCategory, 'Desain');
  assert.ok(byId.get(106).clusterId);

  // Taxonomy flags per artikel: 106 (Desain) vs 107 (Desain+SEO) → berbagi Desain → konsisten
  assert.equal(byId.get(106).clusterConsistent, true);
  assert.equal(typeof byId.get(104).taxonomyFlags, 'object');
  assert.equal(byId.get(104).taxonomyFlags.uncategorized, false);
  assert.ok(Array.isArray(grouped.taxonomy.siteFlags));
});

test('groupSiteArticles: klaster dengan kategori tidak berbagi menandai artikel clusterConsistent=false', () => {
  const articles = [
    logoArticle(201, { categories: [{ id: 2, name: 'Desain', slug: 'desain' }] }),
    logoArticle(202, { slug: 'jasa-desain-logo-murah', title: 'Jasa Desain Logo Murah', categories: [{ id: 5, name: 'Bisnis', slug: 'bisnis' }] }),
  ];
  const grouped = groupSiteArticles(articles, { config });
  assert.equal(grouped.byId.get(201).clusterId, grouped.byId.get(202).clusterId);
  assert.equal(grouped.byId.get(201).clusterConsistent, false);
  assert.equal(grouped.byId.get(202).clusterConsistent, false);
  const flag = grouped.taxonomy.siteFlags.find((f) => f.kind === 'inconsistent_category');
  assert.ok(flag);
  assert.equal(flag.clusterId, grouped.byId.get(201).clusterId);
});

test('buildGroupRows: agregat bucket/priority/intent/klaster/cohort/kategori + baris flag taksonomi', () => {
  const results = [
    { wpPostId: 1, totalScore: 90, bucket: 'HEALTHY / KEEP', priority: 'P3', intent: 'transactional', cohortWeek: '2026-W49', cohortMonth: '2026-12', clusterId: 'cluster-a', clusterLabel: 'Jasa / Seo', categories: [{ name: 'SEO' }] },
    { wpPostId: 2, totalScore: 80, bucket: 'OPTIMIZE / UPDATE', priority: 'P2', intent: 'transactional', cohortWeek: '2026-W49', cohortMonth: '2026-12', clusterId: 'cluster-a', clusterLabel: 'Jasa / Seo', categories: [{ name: 'SEO' }] },
    { wpPostId: 3, totalScore: 50, bucket: 'PRUNE / NOINDEX / REDIRECT', priority: 'P1', intent: 'informational', cohortWeek: '2026-W50', cohortMonth: '2026-12', clusterId: 'cluster-b', clusterLabel: 'Tips', categories: [{ name: 'Uncategorized' }] },
  ];
  const flags = [{ kind: 'overweight_category', name: 'seo', count: 2, share: 0.667, detail: 'x' }];
  const rows = buildGroupRows(results, { siteId: 'site-a', taxonomyFlags: flags });
  const of = (type) => rows.filter((r) => r.groupType === type);

  const bucket = of('bucket');
  assert.equal(bucket.length, 3);
  const healthy = bucket.find((r) => r.groupKey === 'HEALTHY / KEEP');
  assert.equal(healthy.count, 1);
  assert.equal(healthy.avgScore, 90);
  assert.deepEqual(healthy.meta.priorities, ['P3']);
  assert.equal(healthy.siteId, 'site-a');

  assert.equal(of('cluster').find((r) => r.groupKey === 'cluster-a').count, 2);
  assert.equal(of('cluster').find((r) => r.groupKey === 'cluster-a').groupLabel, 'Jasa / Seo');
  assert.deepEqual(of('cluster').find((r) => r.groupKey === 'cluster-a').meta.wpPostIds, [1, 2]);
  assert.equal(of('cluster').find((r) => r.groupKey === 'cluster-a').avgScore, 85);

  assert.equal(of('intent').find((r) => r.groupKey === 'transactional').count, 2);
  assert.equal(of('cohort_week').find((r) => r.groupKey === '2026-W49').count, 2);
  assert.equal(of('cohort_month').find((r) => r.groupKey === '2026-12').count, 3);
  assert.equal(of('category').find((r) => r.groupKey === 'SEO').count, 2);
  assert.ok(of('category').find((r) => r.groupKey === 'Uncategorized'));

  const flagRows = of('taxonomy_flag');
  assert.equal(flagRows.length, 1);
  assert.equal(flagRows[0].groupLabel, 'overweight_category');
  assert.equal(flagRows[0].count, 2);
  assert.equal(flagRows[0].meta.share, 0.667);
  assert.equal(rows.every((r) => r.siteId === 'site-a'), true);
});
