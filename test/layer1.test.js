'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPage } = require('../src/lib/html');
const { canonicalForm } = require('../src/lib/util');
const { runLayer1, summarize, containsAllKeywordTokens } = require('../src/audit/layer1');
const { loadConfig } = require('./helpers/testUtils');

const config = loadConfig();
const PAGE_URL = 'https://site.example/konsultan-seo-jakarta/';
const KEYWORD = 'konsultan seo jakarta';
const SLUG = 'konsultan-seo-jakarta';
const TITLE = 'Konsultan SEO Jakarta untuk Bisnis Lokal';
const META = 'Konsultan SEO Jakarta membantu bisnis lokal naik ke halaman satu Google lewat audit teknis dan strategi konten yang terukur.';

const FILLER_SENTENCES = [
  'Pendekatan ini membantu bisnis memahami pasar dan pengguna dengan lebih baik.',
  'Setiap proses disusun berdasarkan data dan pengalaman di lapangan.',
  'Hasilnya terlihat pada kualitas konten serta struktur halaman yang lebih rapi.',
  'Tim akan meninjau laporan secara berkala untuk menjaga arah pekerjaan.',
  'Dengan begitu, keputusan berikutnya dapat diambil berdasarkan bukti yang jelas.',
];

function fillerParagraphs(count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const parts = [];
    for (let j = 0; j < 5; j++) {
      const sentence = FILLER_SENTENCES[(i + j) % FILLER_SENTENCES.length];
      const lead = j === 0 ? `Pada tahap ${i + 1}, ` : '';
      parts.push(lead + sentence.charAt(0).toLowerCase() + sentence.slice(1));
    }
    out.push(`<p>${parts.join(' ')}</p>`);
  }
  return out.join('\n');
}

function defaultBody() {
  return `
    <p>Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.</p>
    <h2>Mengapa Konsultan SEO Jakarta Penting untuk Bisnis Lokal?</h2>
    <p>Pelajari <a href="/layanan-seo/">layanan SEO</a> dan <a href="/audit-teknis/">audit teknis</a> yang tersedia untuk membantu tim Anda.</p>
    <p>Rujukan eksternal mencakup <a href="https://example.org/riset">riset pasar</a> dan <a href="https://example.com/data">data industri</a> yang relevan.</p>
    <ul><li>Audit teknis menyeluruh</li><li>Riset kata kunci</li><li>Laporan bulanan</li></ul>
    <figure><img src="/img/tim-seo.jpg" alt="Tim konsultan SEO Jakarta sedang berdiskusi"></figure>
    ${fillerParagraphs(12)}
    <h2>Pertanyaan yang Sering Diajukan</h2>
    <h3>Berapa lama hasil konsultan SEO Jakarta terlihat?</h3>
    <p>Hasil biasanya terlihat dalam 8 sampai 12 minggu setelah perbaikan teknis selesai dilakukan.</p>
    <h3>Apakah layanan cocok untuk UMKM?</h3>
    <p>Ya, paket dasar tersedia untuk usaha kecil dan menengah dengan anggaran terbatas.</p>
    <h3>Bagaimana cara memulai kerja sama?</h3>
    <p>Anda dapat menghubungi tim melalui halaman kontak untuk menjadwalkan konsultasi awal.</p>`;
}

function defaultSchema() {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Article', headline: TITLE },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Beranda' }] },
      { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Berapa lama hasilnya?' }] },
    ],
  });
}

function buildHtml({
  title = TITLE, metaDesc = META, robots = 'index, follow', canonical = PAGE_URL, lang = 'id',
  og = true, schema = defaultSchema(), body = defaultBody(), footer = '<footer><p>Hak cipta 2026.</p></footer>',
  extraHead = '', extraBody = '',
} = {}) {
  return `<!doctype html><html lang="${lang}"><head>
    <title>${title}</title>
    ${metaDesc !== null ? `<meta name="description" content="${metaDesc}">` : ''}
    ${robots !== null ? `<meta name="robots" content="${robots}">` : ''}
    ${canonical !== null ? `<link rel="canonical" href="${canonical}">` : ''}
    ${og ? `<meta property="og:title" content="${title}"><meta property="og:description" content="${META}"><meta property="og:image" content="https://site.example/img/og.jpg">` : ''}
    ${schema ? `<script type="application/ld+json">${schema}</script>` : ''}
    ${extraHead}
  </head><body>
    <header class="site-header"><nav><a href="/">Beranda</a><a href="/tentang-kami/">Tentang</a></nav></header>
    <main><article class="post">
      <header class="entry-header"><h1>${TITLE}</h1></header>
      <div class="entry-content">${body}${extraBody}</div>
    </article></main>
    ${footer}
  </body></html>`;
}

function okMap(urls) {
  return new Map(urls.map((u) => [canonicalForm(u), { ok: true, status: 200 }]));
}

function defaultLinkResults() {
  return {
    internal: okMap(['https://site.example/layanan-seo/', 'https://site.example/audit-teknis/']),
    external: okMap(['https://example.org/riset', 'https://example.com/data']),
    images: okMap(['https://site.example/img/tim-seo.jpg']),
  };
}

function makeCtx(html, overrides = {}) {
  const url = overrides.url || PAGE_URL;
  const page = overrides.page !== undefined ? overrides.page : extractPage(html, url);
  const live = overrides.live || { ok: true, status: 200, finalUrl: url, redirects: [], error: null };
  return {
    site: { language: 'id' },
    article: {
      wpPostId: 101, slug: overrides.slug !== undefined ? overrides.slug : SLUG, url,
      categories: [{ id: 1, name: 'SEO', slug: 'seo' }],
      tags: [{ id: 1, name: 'SEO', slug: 'seo' }, { id: 2, name: 'Jakarta', slug: 'jakarta' }],
      featuredMedia: { id: 55, sourceUrl: 'https://site.example/img/featured.jpg' },
      ...(overrides.article || {}),
    },
    page,
    live,
    keyword: overrides.keyword !== undefined ? overrides.keyword : KEYWORD,
    peerCount: overrides.peerCount !== undefined ? overrides.peerCount : 3,
    inboundCount: overrides.inboundCount !== undefined ? overrides.inboundCount : 2,
    overlap: overrides.overlap || { max: 0, kind: null, cannibalPairs: [], mergePairs: [], contentMax: 0, contentMaxPartner: null },
    cluster: overrides.cluster || { size: 2, label: 'Konsultan / Seo / Jakarta', consistent: true, categories: ['SEO'], id: 'cluster-konsultan-seo-jakarta' },
    taxonomy: overrides.taxonomy || { uncategorized: false, tagCount: 2, hasTags: true, excessiveTags: false },
    linkResults: overrides.linkResults !== undefined ? overrides.linkResults : defaultLinkResults(),
  };
}

function checksOf(res) {
  const map = {};
  for (const c of res.checks) map[c.id] = c;
  return map;
}

function failedIds(res) {
  return res.checks.filter((c) => c.applicable && c.passed === false).map((c) => c.id).sort();
}

// ---------------------------------------------------------------------------

test('halaman sehat: semua check yang berlaku lolos dan semua check config terpanggil', () => {
  const res = runLayer1(makeCtx(buildHtml()), config);
  const map = checksOf(res);
  assert.deepEqual(failedIds(res), []);
  assert.ok(res.wordCount >= 700, `wordCount ${res.wordCount} harus >= 700`);
  const totalDefs = Object.values(config.layer1Checks).reduce((a, list) => a + list.length, 0);
  assert.equal(res.checks.length, totalDefs, 'setiap check di config dipanggil tepat satu kali');
  assert.equal(new Set(res.checks.map((c) => c.id)).size, totalDefs, 'tidak ada id check ganda');
  for (const component of Object.keys(config.layer1Checks)) {
    assert.equal(res.components[component].score, 100, `skor ${component} harus 100`);
    assert.equal(res.components[component].failedCount, 0);
  }
  // check kunci yang diharapkan lolos
  for (const id of ['http_status_ok', 'indexable', 'single_h1', 'heading_hierarchy', 'canonical_matches', 'title_length',
    'meta_desc_complete', 'keyword_in_title', 'keyword_in_first_paragraph', 'internal_links_valid', 'external_links_valid',
    'images_alt_complete', 'images_valid', 'no_orphan_page', 'word_count_ok', 'word_count_recommended', 'faq_visible',
    'faq_section', 'answer_first', 'question_headings', 'has_list_or_table', 'entity_definition', 'citable_data',
    'wp_category_assigned', 'wp_tags_present', 'cluster_size_ok', 'cluster_category_consistent', 'no_cannibalization',
    'no_ai_artifacts', 'no_raw_markdown', 'no_placeholders', 'no_rendering_errors', 'lang_matches_content', 'og_complete']) {
    assert.equal(map[id].passed, true, `${id} seharusnya lolos: ${map[id].message}`);
    assert.equal(map[id].applicable, true, `${id} seharusnya berlaku`);
  }
  assert.equal(containsAllKeywordTokens('Konsultan SEO Jakarta', KEYWORD), true);
  assert.equal(containsAllKeywordTokens('SEO Jakarta', KEYWORD), false);
});

test('artefak AI, markdown mentah, placeholder, dan error rendering terdeteksi sebagai kegagalan critical', () => {
  const body = defaultBody()
    + '<p>Tentu, berikut artikelnya tentang optimasi website yang bisa Anda gunakan.</p>'
    + '<p>**Catatan penting:** baca juga ## panduan lengkap di [sini](https://example.org/panduan).</p>'
    + '<p>Hubungi kami di [insert nama kota] untuk jadwal survei.</p>';
  const html = buildHtml({ body, extraBody: '<p>Fatal error: Uncaught Error: Call to undefined function di /var/www/html/wp-content/themes/x.php on line 12</p>' });
  // Error rendering ada di bodyText (di luar .entry-content) → tetap terdeteksi lewat pemindaian halaman.
  const html2 = buildHtml({ body }).replace('<footer><p>Hak cipta 2026.</p></footer>', '<footer><p>Hak cipta 2026.</p></footer><aside>There has been a critical error on this website.</aside>');
  const map = checksOf(runLayer1(makeCtx(html2), config));
  assert.equal(map.no_ai_artifacts.passed, false);
  assert.equal(map.no_ai_artifacts.critical, true);
  assert.match(map.no_ai_artifacts.message, /Sisa kalimat AI/);
  assert.match(map.no_ai_artifacts.evidence, /berikut artikelnya/i);
  assert.equal(map.no_raw_markdown.passed, false);
  assert.equal(map.no_raw_markdown.critical, true);
  assert.match(map.no_raw_markdown.message, /Markdown mentah/);
  assert.equal(map.no_placeholders.passed, false);
  assert.equal(map.no_placeholders.critical, true);
  assert.match(map.no_placeholders.message, /Placeholder/);
  assert.equal(map.no_rendering_errors.passed, false);
  assert.equal(map.no_rendering_errors.critical, true);
  assert.match(map.no_rendering_errors.message, /Error rendering/);

  // Varian: hanya alert WordPress di footer, tanpa artefak lain.
  const onlyErr = buildHtml().replace('<footer><p>Hak cipta 2026.</p></footer>', '<footer>There has been a critical error on this website.</footer>');
  const m2 = checksOf(runLayer1(makeCtx(onlyErr), config));
  assert.equal(m2.no_rendering_errors.passed, false);
  assert.equal(m2.no_ai_artifacts.passed, true);
  assert.equal(m2.no_raw_markdown.passed, true);
  assert.equal(m2.no_placeholders.passed, true);
  // html dengan fatal error di konten juga terdeteksi
  const inContent = checksOf(runLayer1(makeCtx(html), config));
  assert.equal(inContent.no_rendering_errors.passed, false);
});

test('on-page: title/meta/slug/keyword yang buruk menghasilkan kegagalan sesuai severity', () => {
  const html = buildHtml({
    title: '', metaDesc: null, canonical: 'https://site.example/url-lain/',
    lang: 'en',
  });
  const ctx = makeCtx(html, {
    slug: 'Konsultan_SEO_Jakarta_Profesional_Untuk_Bisnis_Lokal_Di_Jakarta_Selatan',
    keyword: 'konsultan seo jakarta',
  });
  const map = checksOf(runLayer1(ctx, config));
  assert.equal(map.title_present.passed, false);
  assert.equal(map.title_present.critical, true);
  assert.equal(map.title_present.applicable, true);
  assert.equal(map.title_length.applicable, false, 'title_length tidak berlaku saat title kosong');
  assert.equal(map.meta_desc_present.passed, false);
  assert.equal(map.meta_desc_present.severity, 'high');
  assert.equal(map.meta_desc_length.applicable, false, 'meta description kosong → check panjang tidak berlaku');
  assert.equal(map.meta_desc_complete.applicable, false);
  assert.equal(map.keyword_in_meta_desc.applicable, false);
  assert.equal(map.keyword_in_meta_desc.passed, null);
  assert.equal(map.slug_clean.passed, false, 'slug uppercase/underscore/terlalu panjang');
  assert.equal(map.slug_keyword.passed, false);
  assert.equal(map.keyword_in_title.applicable, true);
  assert.equal(map.keyword_in_title.passed, false, 'title kosong → keyword tidak ada');
  assert.equal(map.lang_attr.passed, false, 'lang=en padahal situs id');
});

test('on-page: keyword tidak ada di meta description, H2/H3, dan paragraf pembuka', () => {
  const body = `
    <p>Layanan ini membantu perusahaan tumbuh melalui strategi digital yang terukur dan berbasis data lapangan.</p>
    <h2>Strategi Pemasaran Digital</h2>
    <p>Lihat <a href="/layanan-seo/">layanan</a> dan <a href="/audit-teknis/">audit</a>, serta <a href="https://example.org/riset">riset</a> dan <a href="https://example.com/data">data</a>.</p>
    <figure><img src="/img/tim-seo.jpg" alt="Tim sedang berdiskusi"></figure>
    ${fillerParagraphs(13)}
    <h2>Pertanyaan yang Sering Diajukan</h2>
    <h3>Berapa lama prosesnya?</h3><p>Sekitar 8 minggu.</p>
    <h3>Apakah ada laporan?</h3><p>Ada laporan bulanan.</p>
    <h3>Bagaimana cara memulai?</h3><p>Hubungi tim kami.</p>`;
  const html = buildHtml({ body, metaDesc: 'Layanan optimasi mesin pencari untuk bisnis lokal yang ingin tumbuh lebih cepat tahun ini.' });
  const map = checksOf(runLayer1(makeCtx(html), config));
  assert.equal(map.keyword_in_meta_desc.passed, false);
  assert.equal(map.keyword_in_h2.passed, false);
  assert.equal(map.keyword_in_first_paragraph.passed, false);
  assert.equal(map.keyword_in_first_paragraph.severity, 'high');
  assert.equal(map.keyword_in_title.passed, true);
  assert.equal(map.answer_first.passed, false, 'paragraf pembuka tanpa keyword juga gagal answer_first');
  assert.match(map.answer_first.message, /belum memuat keyword/);
});

test('on-page: meta description terlalu panjang tanpa tanda baca dan canonical hilang/tidak cocok', () => {
  const longDesc = `${'Konsultan SEO Jakarta membantu bisnis lokal tumbuh melalui strategi konten dan audit teknis yang terukur '.repeat(2)}dan seterusnya`;
  const map = checksOf(runLayer1(makeCtx(buildHtml({ metaDesc: longDesc, canonical: 'https://site.example/lain/' })), config));
  assert.equal(map.meta_desc_length.passed, false);
  assert.equal(map.meta_desc_complete.passed, false);
  assert.equal(map.canonical_present.passed, true);
  assert.equal(map.canonical_matches.passed, false);
  assert.match(map.canonical_matches.evidence, /canonical:/);

  const mapNoCanon = checksOf(runLayer1(makeCtx(buildHtml({ canonical: null })), config));
  assert.equal(mapNoCanon.canonical_present.passed, false);
  assert.equal(mapNoCanon.canonical_present.severity, 'high');
  assert.equal(mapNoCanon.canonical_matches.applicable, false);
});

test('indexable: noindex di meta robots atau X-Robots-Tag menggagalkan check critical', () => {
  const meta = checksOf(runLayer1(makeCtx(buildHtml({ robots: 'noindex, follow' })), config));
  assert.equal(meta.indexable.passed, false);
  assert.equal(meta.indexable.critical, true);
  assert.match(meta.indexable.message, /noindex/i);

  const html = buildHtml({ robots: null });
  const page = extractPage(html, PAGE_URL, { xRobots: 'none' });
  const xr = checksOf(runLayer1(makeCtx(html, { page }), config));
  assert.equal(xr.indexable.passed, false);
  assert.match(xr.indexable.evidence, /none/i);
});

test('heading: tanpa H1, dua H1, lompatan level, dan H2 sebelum H1 terdeteksi', () => {
  // Tanpa H1 (hanya H2 dst)
  const noH1 = buildHtml().replace(/<h1>[^<]*<\/h1>/, '');
  const m1 = checksOf(runLayer1(makeCtx(noH1), config));
  assert.equal(m1.single_h1.passed, false);
  assert.match(m1.single_h1.message, /0 H1/);
  assert.equal(m1.h1_before_h2.applicable, false, 'tanpa H1 check h1_before_h2 tidak berlaku');
  assert.equal(m1.h1_before_h2.passed, null);

  // Dua H1
  const twoH1 = buildHtml().replace('<h2>Pertanyaan yang Sering Diajukan</h2>', '<h1>Judul Kedua</h1><h2>Pertanyaan yang Sering Diajukan</h2>');
  const m2 = checksOf(runLayer1(makeCtx(twoH1), config));
  assert.equal(m2.single_h1.passed, false);
  assert.match(m2.single_h1.message, /2 H1/);

  // Lompatan H1 → H3 (tanpa H2 di antaranya)
  const jump = buildHtml().replace('<h2>Mengapa Konsultan SEO Jakarta Penting untuk Bisnis Lokal?</h2>', '<h3>Mengapa Konsultan SEO Jakarta Penting untuk Bisnis Lokal?</h3>');
  const m3 = checksOf(runLayer1(makeCtx(jump), config));
  assert.equal(m3.heading_hierarchy.passed, false);
  assert.equal(m3.heading_hierarchy.severity, 'high');
  assert.match(m3.heading_hierarchy.message, /H1 → H3|H1 . H3|Lompatan heading/);

  // H2 muncul sebelum H1 (H1 diletakkan setelah konten)
  const lateH1 = `<!doctype html><html lang="id"><head><title>${TITLE}</title><meta name="description" content="${META}"><link rel="canonical" href="${PAGE_URL}"></head><body><main><div class="entry-content"><h2>Subjudul Awal</h2><p>Konsultan SEO Jakarta adalah layanan untuk bisnis lokal dengan data 46% pengguna.</p><h1>${TITLE}</h1></div></main></body></html>`;
  const m4 = checksOf(runLayer1(makeCtx(lateH1), config));
  assert.equal(m4.h1_before_h2.passed, false);
  assert.equal(m4.single_h1.passed, true);
});

test('link: link internal rusak → critical, link eksternal rusak → high, orphan & inbound', () => {
  const linkResults = defaultLinkResults();
  linkResults.internal.set(canonicalForm('https://site.example/layanan-seo/'), { ok: false, status: 404 });
  linkResults.external.set(canonicalForm('https://example.com/data'), { ok: false, status: 500 });
  linkResults.images.set(canonicalForm('https://site.example/img/tim-seo.jpg'), { ok: false, status: 404 });
  const map = checksOf(runLayer1(makeCtx(buildHtml(), { linkResults, inboundCount: 0 }), config));
  assert.equal(map.internal_links_valid.passed, false);
  assert.equal(map.internal_links_valid.critical, true);
  assert.match(map.internal_links_valid.message, /1 link internal rusak/);
  assert.match(map.internal_links_valid.evidence, /layanan-seo\/ \(404\)/);
  assert.equal(map.external_links_valid.passed, false);
  assert.equal(map.external_links_valid.severity, 'high');
  assert.match(map.external_links_valid.message, /1 link eksternal rusak/);
  assert.equal(map.images_valid.passed, false);
  assert.match(map.images_valid.message, /1 URL gambar rusak/);
  assert.equal(map.no_orphan_page.passed, false);
  assert.equal(map.no_orphan_page.severity, 'medium');
  assert.match(map.no_orphan_page.message, /orphan/i);

  // peerCount 1 → no_orphan_page & check klaster tidak berlaku
  const single = checksOf(runLayer1(makeCtx(buildHtml(), { peerCount: 1, inboundCount: 0 }), config));
  assert.equal(single.no_orphan_page.applicable, false);
  assert.equal(single.cluster_size_ok.applicable, false);
  assert.equal(single.duplicate_content_low.applicable, false);
});

test('gambar: tanpa gambar → check gambar tidak berlaku; gambar tanpa alt → gagal medium', () => {
  const noImg = defaultBody().replace(/<figure>.*?<\/figure>/, '');
  const m1 = checksOf(runLayer1(makeCtx(buildHtml({ body: noImg })), config));
  assert.equal(m1.images_alt_complete.applicable, false);
  assert.equal(m1.images_valid.applicable, false);

  const noAlt = defaultBody().replace('alt="Tim konsultan SEO Jakarta sedang berdiskusi"', '');
  const m2 = checksOf(runLayer1(makeCtx(buildHtml({ body: noAlt })), config));
  assert.equal(m2.images_alt_complete.passed, false);
  assert.match(m2.images_alt_complete.message, /1 dari 1 gambar tanpa alt/);
  assert.equal(m2.images_valid.passed, true);
});

test('thin content: artikel 133 kata gagal word_count_ok (high) dan word_count_recommended', () => {
  const body = `
    <p>Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal. Menurut data riset, 46% pencarian memiliki niat lokal.</p>
    <h2>Mengapa Konsultan SEO Jakarta Penting?</h2>
    <p>Pelajari <a href="/layanan-seo/">layanan SEO</a> dan <a href="/audit-teknis/">audit teknis</a>, serta <a href="https://example.org/riset">riset</a> dan <a href="https://example.com/data">data</a>.</p>
    <figure><img src="/img/tim-seo.jpg" alt="Tim konsultan"></figure>
    <p>Artikel pendek ini hanya membahas dasar optimasi tanpa kedalaman materi yang cukup untuk bersaing.</p>`;
  const res = runLayer1(makeCtx(buildHtml({ body, schema: defaultSchema() })), config);
  const map = checksOf(res);
  assert.ok(res.wordCount < 200, `wordCount ${res.wordCount}`);
  assert.equal(map.word_count_ok.passed, false);
  assert.equal(map.word_count_ok.severity, 'high');
  assert.equal(map.word_count_recommended.passed, false);
  assert.equal(map.faq_visible.passed, false);
  assert.equal(map.faq_section.passed, false);
  assert.equal(map.question_headings.passed, true, 'H2 "Mengapa ... Penting?" tetap heading pertanyaan');
});

test('GEO: answer_first gagal untuk pembuka basa-basi / terlalu pendek / tanpa keyword; FAQ < 3 gagal', () => {
  const fluff = defaultBody().replace('Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.',
    'Dalam artikel ini kita akan membahas Konsultan SEO Jakarta dan strategi optimasi untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal.');
  const mFluff = checksOf(runLayer1(makeCtx(buildHtml({ body: fluff })), config));
  assert.equal(mFluff.answer_first.passed, false);
  assert.match(mFluff.answer_first.message, /basa-basi/);

  const shortFirst = defaultBody().replace('Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.',
    'Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.');
  // Paragraf di atas 18 kata → masih lolos; buat yang benar-benar pendek:
  const veryShort = defaultBody().replace('Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.',
    'Konsultan SEO Jakarta adalah layanan optimasi dan 46% pencarian bersifat lokal.');
  const mShort = checksOf(runLayer1(makeCtx(buildHtml({ body: veryShort })), config));
  assert.equal(mShort.answer_first.passed, false);
  assert.match(mShort.answer_first.message, /terlalu pendek/);
  const mOk = checksOf(runLayer1(makeCtx(buildHtml({ body: shortFirst })), config));
  assert.equal(mOk.answer_first.passed, true);

  // FAQ hanya 2 → faq_visible pass, faq_section gagal
  const twoFaq = defaultBody().replace(/<h3>Bagaimana cara memulai kerja sama\?<\/h3>\s*<p>[^<]*<\/p>/, '');
  const mFaq = checksOf(runLayer1(makeCtx(buildHtml({ body: twoFaq })), config));
  assert.equal(mFaq.faq_visible.passed, true);
  assert.equal(mFaq.faq_section.passed, false);
  assert.match(mFaq.faq_section.message, /2 tanya-jawab FAQ \(min 3\)/);

  // Tanpa list & tabel → has_list_or_table gagal
  const noList = defaultBody().replace(/<ul>.*?<\/ul>/, '');
  const mList = checksOf(runLayer1(makeCtx(buildHtml({ body: noList })), config));
  assert.equal(mList.has_list_or_table.passed, false);

  // Tanpa angka/data & definisi → entity_definition / citable_data gagal
  const noFacts = defaultBody()
    .replace('Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal yang ingin naik ke halaman satu Google. Menurut data riset, 46% pencarian memiliki niat lokal sehingga strategi ini penting.',
      'Konsultan SEO Jakarta membantu tim pemasaran menata konten dan struktur situs agar mudah dipahami pembaca serta mesin pencari. Pendekatan kerja dilakukan bertahap mulai dari peninjauan menyeluruh hingga penyusunan rencana perbaikan.')
    .replace('Hasil biasanya terlihat dalam 8 sampai 12 minggu setelah perbaikan teknis selesai dilakukan.', 'Hasil biasanya terlihat setelah perbaikan teknis selesai dilakukan secara bertahap.');
  const mFacts = checksOf(runLayer1(makeCtx(buildHtml({ body: noFacts })), config));
  assert.equal(mFacts.entity_definition.passed, false);
  assert.equal(mFacts.citable_data.passed, false);
});

test('structured data: tanpa JSON-LD → gagal medium, turunan tidak berlaku; schema tanpa Article/FAQ menurunkan skor terkait', () => {
  const html = buildHtml({ schema: null });
  const m1 = checksOf(runLayer1(makeCtx(html), config));
  assert.equal(m1.structured_data_present.passed, false);
  assert.equal(m1.structured_data_article.applicable, false);
  assert.equal(m1.structured_data_faq.applicable, false);
  assert.equal(m1.structured_data_breadcrumb.applicable, false);

  const onlyBreadcrumb = JSON.stringify({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [] });
  const m2 = checksOf(runLayer1(makeCtx(buildHtml({ schema: onlyBreadcrumb })), config));
  assert.equal(m2.structured_data_present.passed, true);
  assert.equal(m2.structured_data_article.passed, false);
  assert.equal(m2.structured_data_faq.passed, false);
  assert.equal(m2.structured_data_breadcrumb.passed, true);
});

test('organisasi & bahasa: OG tidak lengkap, featured image kosong, tag berlebihan, kategori default', () => {
  const html = buildHtml({
    og: true,
  }).replace('<meta property="og:image" content="https://site.example/img/og.jpg">', '');
  const ctx = makeCtx(html, {
    article: {
      featuredMedia: null, categories: [{ id: 9, name: 'Uncategorized', slug: 'uncategorized' }],
      tags: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, name: `Tag ${i + 1}`, slug: `tag-${i + 1}` })),
    },
    taxonomy: { uncategorized: true, tagCount: 9, hasTags: true, excessiveTags: true },
  });
  const map = checksOf(runLayer1(ctx, config));
  assert.equal(map.og_complete.passed, false);
  assert.match(map.og_complete.message, /image/);
  assert.equal(map.featured_image_set.passed, false);
  assert.equal(map.wp_category_assigned.passed, false);
  assert.equal(map.wp_category_assigned.severity, 'high');
  assert.equal(map.wp_tags_present.passed, true);
  assert.equal(map.tags_not_excessive.passed, false);
  assert.match(map.tags_not_excessive.message, /9 tag/);
});

test('klaster: ukuran 1 → cluster_size_ok gagal & konsistensi tidak berlaku; kategori tidak konsisten & kanibalisasi gagal', () => {
  const single = checksOf(runLayer1(makeCtx(buildHtml(), { cluster: { size: 1, label: 'X', consistent: true, categories: [] } }), config));
  assert.equal(single.cluster_size_ok.passed, false);
  assert.equal(single.cluster_category_consistent.applicable, false);
  assert.equal(single.no_cannibalization.passed, true, 'tanpa pasangan kanibal → lolos selama peerCount >= 2');

  const alongside = checksOf(runLayer1(makeCtx(buildHtml(), {
    cluster: { size: 3, label: 'X', consistent: false, categories: ['SEO', 'Teknis'] },
    overlap: {
      max: 0.7254, kind: 'keyword_cannibalization', contentMax: 0.4, contentMaxPartner: 105,
      cannibalPairs: [{ otherId: 105, overall: 0.7254, kind: 'keyword_cannibalization', reason: '73% gabungan' }],
      mergePairs: [],
    },
  }), config));
  assert.equal(alongside.cluster_size_ok.passed, true);
  assert.equal(alongside.cluster_category_consistent.passed, false);
  assert.match(alongside.cluster_category_consistent.message, /SEO, Teknis/);
  assert.equal(alongside.no_cannibalization.passed, false);
  assert.match(alongside.no_cannibalization.message, /#105/);
});

test('duplicate_content_low: konten sangat mirip (≥ 0.8) dengan artikel lain gagal; di bawah ambang lolos', () => {
  const dup = checksOf(runLayer1(makeCtx(buildHtml(), {
    overlap: { max: 0.9, kind: 'content_duplicate', contentMax: 0.92, contentMaxPartner: 205, cannibalPairs: [], mergePairs: [] },
  }), config));
  assert.equal(dup.duplicate_content_low.passed, false);
  assert.match(dup.duplicate_content_low.evidence, /#205/);

  const low = checksOf(runLayer1(makeCtx(buildHtml(), {
    overlap: { max: 0.5, kind: 'low_overlap', contentMax: 0.3, contentMaxPartner: 205, cannibalPairs: [], mergePairs: [] },
  }), config));
  assert.equal(low.duplicate_content_low.passed, true);
});

test('halaman live tidak tersedia (404): http_status_ok critical gagal, check halaman lain tidak berlaku, artefak tetap dipindai', () => {
  const ctx = makeCtx('', {
    page: null,
    live: { ok: false, status: 404, finalUrl: PAGE_URL, redirects: [], error: 'HTTP 404' },
    article: { contentText: 'Teks cadangan dari WordPress. Sebagai AI, saya tidak dapat membuat artikel ini.' },
  });
  const res = runLayer1(ctx, config);
  const map = checksOf(res);
  assert.equal(map.http_status_ok.passed, false);
  assert.equal(map.http_status_ok.critical, true);
  assert.match(map.http_status_ok.message, /HTTP 404/);
  assert.equal(map.no_redirect.passed, true, 'tidak ada redirect pada respons 404');
  assert.equal(map.https.passed, true, 'URL final tetap HTTPS');
  assert.equal(map.no_ai_artifacts.applicable, true);
  assert.equal(map.no_ai_artifacts.passed, false);
  assert.equal(map.no_raw_markdown.passed, true);
  assert.equal(map.no_placeholders.passed, true);
  assert.equal(map.no_rendering_errors.applicable, false);
  assert.equal(map.title_present.applicable, false);
  assert.equal(map.answer_first.applicable, false);
  assert.equal(map.internal_links_valid.applicable, false);
  assert.equal(map.word_count_ok.passed, false, 'konten cadangan < 600 kata');
  assert.equal(map.internal_links_min.applicable, false);
});

test('summarize menghitung check applicable/passed/failed per komponen', () => {
  const checks = [
    { component: 'technical', applicable: true, passed: true, weight: 2, severity: 'low', critical: false },
    { component: 'technical', applicable: true, passed: false, weight: 1, severity: 'high', critical: false },
    { component: 'technical', applicable: false, passed: null, weight: 5, severity: 'low', critical: false },
    { component: 'geo', applicable: true, passed: false, weight: 2, severity: 'medium', critical: false },
  ];
  const s = summarize(checks, 'technical');
  assert.equal(s.applicableCount, 2);
  assert.equal(s.passedCount, 1);
  assert.equal(s.failedCount, 1);
  assert.ok(Math.abs(s.score - 66.7) < 1e-9);
  assert.equal(s.notApplicableCount, 1);
  assert.equal(s.applicableWeight, 3);
  assert.equal(s.earnedWeight, 2);
});
