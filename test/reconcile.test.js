'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileSite, FINDING_LABELS } = require('../src/ingestion/reconcile');
const { normalizeGeneratorRow } = require('../src/ingestion/generatorDb');

const SITE = { id: 'site-a', promptVersion: 'v2.3.0', aiModel: 'gemini-3.5-flash' };

function wp(id, slug, extra = {}) {
  return { wpPostId: id, slug, url: `https://site-a.example/${slug}/`, title: `Judul ${id}`, status: 'publish', ...extra };
}

function row(extra = {}) {
  return {
    generatorArticleId: 7100, wpPostId: null, slug: '', status: 'published', keyword: '', title: '',
    promptVersion: '', aiModel: '', wpLink: '', ...extra,
  };
}

function generator(rows) {
  return { available: true, source: 'export', rows, error: null };
}

test('matched: baris generator cocok dengan wp_post_id, slug, dan status publish', async () => {
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [wp(101, 'konsultan-seo-jakarta-panduan-lengkap'), wp(102, 'tips-seo')],
    generator: generator([
      row({ generatorArticleId: 7101, wpPostId: 101, slug: 'konsultan-seo-jakarta-panduan-lengkap', status: 'published', keyword: 'konsultan seo jakarta', promptVersion: 'v2.4.0', aiModel: 'gemini-3.5-flash', title: 'Panduan SEO' }),
      row({ generatorArticleId: 7102, wpPostId: 102, slug: 'tips-seo', status: 'publish', keyword: 'tips seo' }),
    ]),
  });
  assert.equal(res.status, 'ok');
  assert.equal(res.source, 'export');
  assert.equal(res.error, null);
  assert.deepEqual(res.findings, []);
  assert.deepEqual(res.summary, { matched: 2, mismatch: 0, ghost_in_generator: 0, orphan_in_wordpress: 0, outsideWindow: 0 });
  const a = res.byWpPostId[101];
  assert.equal(a.status, 'matched');
  assert.deepEqual(a.kinds, []);
  assert.equal(a.generatorArticleId, 7101);
  assert.equal(a.keyword, 'konsultan seo jakarta');
  assert.equal(a.promptVersion, 'v2.4.0', 'promptVersion dari baris generator diutamakan');
  assert.equal(a.aiModel, 'gemini-3.5-flash');
  assert.equal(a.generatorStatus, 'published');
  assert.equal(a.title, 'Panduan SEO');
  // baris 102 tanpa promptVersion/aiModel → fallback ke site
  assert.equal(res.byWpPostId[102].promptVersion, 'v2.3.0');
  assert.equal(res.byWpPostId[102].aiModel, 'gemini-3.5-flash');
  assert.equal(res.byWpPostId[102].generatorStatus, 'publish');
});

test('orphan_in_wordpress: artikel WordPress tanpa baris generator', async () => {
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [wp(101, 'konsultan-seo-jakarta-panduan-lengkap'), wp(107, 'audit-teknis-website')],
    generator: generator([row({ generatorArticleId: 7101, wpPostId: 101, slug: 'konsultan-seo-jakarta-panduan-lengkap', keyword: 'konsultan seo jakarta' })]),
  });
  assert.equal(res.summary.matched, 1);
  assert.equal(res.summary.orphan_in_wordpress, 1);
  assert.equal(res.findings.length, 1);
  const f = res.findings[0];
  assert.equal(f.kind, 'orphan_in_wordpress');
  assert.equal(f.wpPostId, 107);
  assert.equal(f.generatorArticleId, null);
  assert.match(f.detail, /tidak ada baris yang cocok/);
  assert.equal(f.url, 'https://site-a.example/audit-teknis-website/');
  assert.equal(f.slug, 'audit-teknis-website');
  const info = res.byWpPostId[107];
  assert.equal(info.status, 'finding');
  assert.deepEqual(info.kinds, ['orphan_in_wordpress']);
  assert.equal(info.keyword, '');
  assert.equal(FINDING_LABELS.orphan_in_wordpress !== undefined, true);
});

test('mismatch: slug berbeda, status belum published, dan beberapa baris untuk wp_post_id sama', async () => {
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [wp(203, 'harga-digital-marketing-umkm'), wp(204, 'artikel-status'), wp(205, 'artikel-ganda')],
    generator: generator([
      row({ generatorArticleId: 7203, wpPostId: 203, slug: 'harga-jasa-digital-marketing', status: 'published', keyword: 'harga digital marketing' }),
      row({ generatorArticleId: 7204, wpPostId: 204, slug: 'artikel-status', status: 'draft', keyword: 'status' }),
      row({ generatorArticleId: 7205, wpPostId: 205, slug: 'artikel-ganda', status: 'published' }),
      row({ generatorArticleId: 7206, wpPostId: 205, slug: 'artikel-ganda', status: 'published' }),
    ]),
  });
  assert.equal(res.summary.mismatch, 3);
  assert.equal(res.findings.filter((f) => f.kind === 'mismatch').length, 3, 'artikel 205 dengan dua alasan tetap satu temuan');

  const f203 = res.findings.find((f) => f.wpPostId === 203);
  assert.equal(f203.generatorArticleId, 7203);
  assert.match(f203.detail, /Slug generator 'harga-jasa-digital-marketing' berbeda dengan slug WordPress 'harga-digital-marketing-umkm'/);
  assert.equal(res.byWpPostId[203].status, 'finding');
  assert.deepEqual(res.byWpPostId[203].kinds, ['mismatch']);
  assert.equal(res.byWpPostId[203].keyword, 'harga digital marketing', 'keyword tetap diambil dari baris langsung');

  const f204 = res.findings.find((f) => f.wpPostId === 204);
  assert.match(f204.detail, /Status generator 'draft' padahal artikel sudah publish/);
  assert.equal(res.byWpPostId[204].generatorStatus, 'draft');

  const f205 = res.findings.filter((f) => f.wpPostId === 205);
  assert.equal(f205.length, 1, 'satu artikel dengan dua alasan mismatch digabung jadi satu temuan');
  assert.match(f205[0].detail, /2 baris generator menunjuk wp_post_id yang sama \(id: 7205, 7206\)/);
});

test('mismatch lewat slug: baris generator ber-wp_post_id kosong dengan slug yang sama', async () => {
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [wp(301, 'panduan-lengkap')],
    generator: generator([row({ generatorArticleId: 8101, wpPostId: null, slug: 'panduan-lengkap', status: 'published', keyword: 'panduan' })]),
  });
  assert.equal(res.summary.mismatch, 1);
  assert.equal(res.summary.orphan_in_wordpress, 0);
  const f = res.findings[0];
  assert.equal(f.kind, 'mismatch');
  assert.equal(f.generatorArticleId, 8101);
  assert.match(f.detail, /slug sama tetapi wp_post_id kosong \(WP: 301\)/);
  assert.equal(res.byWpPostId[301].status, 'finding');
});

test('ghost_in_generator: published di generator tetapi post hilang (404), wp_post_id kosong, atau status WP bukan publish', async () => {
  const posts = {
    99999: { ok: false, missing: true, status: 404, post: null, message: 'not found' },
    88888: { ok: true, status: 200, post: { id: 88888, status: 'draft' }, missing: false },
    77777: { ok: true, status: 200, post: { id: 77777, status: 'publish' }, missing: false },
  };
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [wp(101, 'konsultan-seo-jakarta-panduan-lengkap')],
    generator: generator([
      row({ generatorArticleId: 7101, wpPostId: 101, slug: 'konsultan-seo-jakarta-panduan-lengkap', keyword: 'konsultan seo jakarta' }),
      row({ generatorArticleId: 9001, wpPostId: 99999, slug: 'artikel-hilang-di-wordpress', keyword: 'artikel ghost', wpLink: 'https://site-a.example/artikel-hilang/' }),
      row({ generatorArticleId: 9002, wpPostId: 88888, slug: 'masih-draft', status: 'published' }),
      row({ generatorArticleId: 9003, wpPostId: 77777, slug: 'di-luar-window', status: 'published' }),
      row({ generatorArticleId: 9004, wpPostId: null, slug: 'tanpa-wp-id', keyword: 'tanpa id' }),
      row({ generatorArticleId: 9005, wpPostId: null, slug: 'belum-tayang', status: 'draft' }),
      row({ generatorArticleId: 9006, wpPostId: 66666, slug: 'belum-terbit', status: 'scheduled' }),
    ]),
    getPost: async (id) => posts[id] || { ok: false, missing: false, status: 0, message: 'timeout' },
  });
  assert.equal(res.summary.matched, 1);
  assert.equal(res.summary.outsideWindow, 1, 'post publish di luar window bukan ghost');
  assert.equal(res.summary.ghost_in_generator, 3);
  const ghost = res.findings.filter((f) => f.kind === 'ghost_in_generator');
  assert.equal(ghost.length, 3);
  const g9001 = ghost.find((f) => f.generatorArticleId === 9001);
  assert.equal(g9001.wpPostId, 99999);
  assert.match(g9001.detail, /post tidak ditemukan di WordPress \(404\)/);
  assert.equal(g9001.url, 'https://site-a.example/artikel-hilang/');
  assert.equal(g9001.keyword, 'artikel ghost');
  assert.match(ghost.find((f) => f.generatorArticleId === 9002).detail, /status di WordPress 'draft'/);
  const g9004 = ghost.find((f) => f.generatorArticleId === 9004);
  assert.equal(g9004.wpPostId, null);
  assert.match(g9004.detail, /wp_post_id kosong/);
  // 9005 (draft) diabaikan, 9006 (scheduled) tidak dianggap published → bukan ghost
  assert.equal(ghost.find((f) => f.generatorArticleId === 9005), undefined);
  assert.equal(ghost.find((f) => f.generatorArticleId === 9006), undefined);
  // ghost tidak mengisi byWpPostId
  assert.equal(res.byWpPostId[99999], undefined);
});

test('ghost: kegagalan verifikasi ke WordPress (getPost melempar error) dilaporkan sebagai ghost, tanpa duplikasi', async () => {
  let calls = 0;
  const res = await reconcileSite({
    site: SITE,
    wpArticles: [],
    generator: generator([
      row({ generatorArticleId: 1, wpPostId: 500, slug: 'a', status: 'published' }),
      row({ generatorArticleId: 2, wpPostId: 501, slug: 'b', status: 'published' }),
    ]),
    getPost: async () => { calls++; throw new Error('koneksi ditolak'); },
  });
  assert.equal(calls, 2);
  assert.equal(res.summary.ghost_in_generator, 2);
  assert.match(res.findings[0].detail, /verifikasi ke WordPress gagal: koneksi ditolak/);

  // tanpa getPost → langsung ghost berdasarkan daftar window
  const resNoGet = await reconcileSite({
    site: SITE, wpArticles: [],
    generator: generator([row({ generatorArticleId: 3, wpPostId: 600, slug: 'c', status: 'published' })]),
  });
  assert.equal(resNoGet.summary.ghost_in_generator, 1);
  assert.match(resNoGet.findings[0].detail, /tidak ada di daftar post WordPress/);
});

test('sumber generator tidak tersedia / error: semua artikel berstatus sumber, tanpa temuan', async () => {
  const res1 = await reconcileSite({
    site: SITE, wpArticles: [wp(1, 'a'), wp(2, 'b')],
    generator: { available: false, source: 'none', rows: [], error: null },
  });
  assert.equal(res1.status, 'not_configured');
  assert.equal(res1.findings.length, 0);
  assert.equal(res1.byWpPostId[1].status, 'not_configured');
  assert.deepEqual(res1.byWpPostId[2].kinds, []);

  const res2 = await reconcileSite({
    site: SITE, wpArticles: [wp(1, 'a')],
    generator: { available: false, source: 'postgres', rows: [], error: 'koneksi postgres gagal' },
  });
  assert.equal(res2.status, 'error');
  assert.equal(res2.error, 'koneksi postgres gagal');
  assert.equal(res2.byWpPostId[1].status, 'error');
  assert.equal(res2.byWpPostId[1].detail, 'koneksi postgres gagal');
});

test('normalizeGeneratorRow: memetakan kolom snake_case/camelCase dan menormalkan wp_post_id', () => {
  const fromDb = normalizeGeneratorRow({
    id: 10, website_id: 2, website_url: 'https://x.example', wp_post_id: '123', wp_link: 'https://x.example/a',
    keyword: 'kw', title: 'T', meta_title: 'MT', meta_description: 'MD', slug: 'a', status: 'Published',
    prompt_version: 'v1', ai_model: 'gemini', created_at: '2026-01-01', updated_at: '2026-01-02',
  });
  assert.equal(fromDb.generatorArticleId, 10);
  assert.equal(fromDb.websiteId, 2);
  assert.equal(fromDb.wpPostId, 123);
  assert.equal(fromDb.status, 'published');
  assert.equal(fromDb.promptVersion, 'v1');
  assert.equal(fromDb.aiModel, 'gemini');
  assert.equal(fromDb.createdAt, '2026-01-01');
  assert.equal(fromDb.updatedAt, '2026-01-02');

  const camel = normalizeGeneratorRow({ id: 11, wpPostId: '', wpLink: 'u', metaTitle: 'mt', metaDescription: 'md', promptVersion: 'v2', aiModel: 'm' });
  assert.equal(camel.wpPostId, null);
  assert.equal(camel.metaTitle, 'mt');
  assert.equal(camel.metaDescription, 'md');
  assert.equal(camel.promptVersion, 'v2');
  assert.equal(normalizeGeneratorRow(null), null);
  assert.equal(normalizeGeneratorRow('bukan objek'), null);
});
