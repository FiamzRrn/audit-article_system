'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPage, extractJsonLd, extractFaq } = require('../src/lib/html');
const cheerio = require('cheerio');

function pageHtml({ title = 'Judul Halaman', metaDesc = 'Deskripsi meta yang cukup panjang untuk halaman contoh.', robots = 'index, follow', canonical = 'https://site.example/contoh/', lang = 'id', body = '', head = '', schema = '' } = {}) {
  return `<!doctype html><html lang="${lang}"><head>
    <title>${title}</title>
    ${metaDesc !== null ? `<meta name="description" content="${metaDesc}">` : ''}
    ${robots !== null ? `<meta name="robots" content="${robots}">` : ''}
    ${canonical !== null ? `<link rel="canonical" href="${canonical}">` : ''}
    <meta property="og:title" content="OG ${title}">
    <meta property="og:description" content="${metaDesc || ''}">
    <meta property="og:image" content="https://site.example/img/og.webp">
    <meta property="og:type" content="article">
    ${schema ? `<script type="application/ld+json">${schema}</script>` : ''}
    ${head}
  </head><body>
    <header class="site-header"><nav><a href="/">Beranda</a><a href="/tentang/">Tentang</a></nav></header>
    <main><article class="post">
      <header class="entry-header"><h1>${title}</h1></header>
      <div class="entry-content">${body}</div>
    </article></main>
    <footer><h2>Footer bukan konten</h2><p>Hak cipta 2026.</p></footer>
    <script>var x = "kata script tidak dihitung";</script>
  </body></html>`;
}

test('extractPage mengambil metadata, heading, konten, link, gambar, dan skema', () => {
  const body = `
    <p>Konsultan SEO Jakarta adalah layanan optimasi untuk bisnis lokal. Sekitar 46% pencarian bersifat lokal.</p>
    <h2>Mengapa Konsultan SEO Jakarta Penting?</h2>
    <p>Lihat <a href="/layanan-seo/">halaman layanan</a>, <a href="https://site.example/contoh/">diri sendiri</a>, dan <a href="https://example.org/riset" rel="noopener">riset eksternal</a>.</p>
    <h3>Langkah Audit</h3>
    <ul><li>Periksa indeksasi</li><li>Periksa kecepatan</li></ul>
    <table><tr><th>Paket</th><th>Harga</th></tr><tr><td>Dasar</td><td>Rp 2.000.000</td></tr></table>
    <figure><img src="/img/seo.webp" alt="Ilustrasi SEO"><img src="/img/tanpa-alt.webp"></figure>
    <h2>Pertanyaan yang Sering Diajukan</h2>
    <h3>Berapa lama hasil terlihat?</h3><p>Sekitar 8 sampai 12 minggu.</p>
    <h3>Apakah cocok untuk UMKM?</h3><p>Ya, paket dasar tersedia untuk UMKM.</p>
  `;
  const schema = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Article', headline: 'Judul' },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Beranda' }] },
      { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Berapa lama hasil terlihat?', acceptedAnswer: { '@type': 'Answer', text: '8 sampai 12 minggu.' } }] },
    ],
  });
  const page = extractPage(pageHtml({ title: 'Konsultan SEO Jakarta', body, schema }), 'https://site.example/contoh/');

  assert.equal(page.title, 'Konsultan SEO Jakarta');
  assert.match(page.metaDescription, /^Deskripsi meta/);
  assert.equal(page.metaRobots, 'index, follow');
  assert.equal(page.canonical, 'https://site.example/contoh/');
  assert.equal(page.lang, 'id');
  assert.equal(page.og.title, 'OG Konsultan SEO Jakarta');
  assert.equal(page.og.image, 'https://site.example/img/og.webp');
  assert.equal(page.contentSelectorUsed, '.entry-content');

  // Heading halaman: H1 dari entry-header + H2/H3 konten; heading footer tidak ikut.
  assert.deepEqual(page.headings.map((h) => h.level), [1, 2, 3, 2, 3, 3]);
  assert.ok(!page.headings.some((h) => /Footer bukan konten/.test(h.text)));
  assert.ok(page.headings.some((h) => h.isQuestion), 'heading pertanyaan terdeteksi');

  // Teks konten tidak memuat chrome (nav, footer, script).
  assert.match(page.contentText, /Konsultan SEO Jakarta adalah layanan optimasi/);
  assert.ok(!/Hak cipta/.test(page.contentText));
  assert.ok(!/kata script/.test(page.contentText));
  assert.ok(!/Beranda/.test(page.contentText));

  // Link
  const self = page.links.find((l) => l.resolved === 'https://site.example/contoh/');
  assert.ok(self && self.isInternal && self.isSelf);
  const internal = page.links.find((l) => /\/layanan-seo\/$/.test(l.resolved));
  assert.ok(internal && internal.isInternal && !internal.isSelf);
  const external = page.links.find((l) => l.resolved === 'https://example.org/riset');
  assert.ok(external && external.isExternal && extractRel(external, 'nofollow') === false);

  // Gambar: alt kosong terdeteksi
  assert.equal(page.images.length, 2);
  assert.equal(page.images[0].hasAlt, true);
  assert.equal(page.images[1].hasAlt, false);
  assert.equal(page.images[0].src, '/img/seo.webp');
  assert.equal(page.images[0].resolved, 'https://site.example/img/seo.webp');

  // List & tabel
  assert.equal(page.lists.length, 1);
  assert.ok(page.lists[0].items >= 2);
  assert.equal(page.tables[0].rows, 2);
  assert.equal(page.tables.length, 1);

  // Schema & FAQ
  assert.ok(page.schemaTypes.includes('Article'));
  assert.ok(page.schemaTypes.includes('FAQPage'));
  assert.ok(page.schemaTypes.includes('BreadcrumbList'));
  assert.equal(page.faq.length, 2);
  assert.equal(page.faq[0].question, 'Berapa lama hasil terlihat?');
  assert.match(page.faq[0].answer, /8 sampai 12 minggu/);
  assert.ok(page.wordCount > 30);
});

function extractRel(link, token) {
  return String(link.rel || '').toLowerCase().split(/\s+/).includes(token);
}

test('extractPage: meta description hilang, noindex, canonical null, dan konten tanpa .entry-content', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title>Halaman tanpa konten standar</title>
    <meta name="robots" content="noindex, nofollow">
  </head><body><div class="content"><h1>Judul</h1><p>Halaman dengan selector konten lain dan beberapa kata di dalamnya.</p></div></body></html>`;
  const page = extractPage(html, 'http://site.example/lain/');
  assert.equal(page.metaDescription, '');
  assert.match(page.metaRobots, /noindex/);
  assert.equal(page.canonical, '');
  assert.match(page.contentText, /Halaman dengan selector konten lain/);
  assert.equal(page.og.image, '');
  assert.equal(page.contentSelectorUsed, 'body');
});

test('extractPage: dokumen kosong tidak melempar error', () => {
  const page = extractPage('', 'https://site.example/kosong/');
  assert.equal(page.title, '');
  assert.equal(page.contentText, '');
  assert.equal(page.wordCount, 0);
  assert.deepEqual(page.links, []);
  assert.deepEqual(page.images, []);
  assert.deepEqual(page.faq, []);
  assert.deepEqual(page.headings, []);
});

test('extractFaq: hanya mengambil FAQ setelah heading FAQ dan berhenti di heading setingkat', () => {
  const html = `<!doctype html><html><body><div class="entry-content">
    <h2>Panduan Umum</h2><p>Bukan FAQ.</p>
    <h3>Apakah ini pertanyaan biasa?</h3><p>Bukan bagian FAQ.</p>
    <h2>Pertanyaan yang Sering Diajukan</h2>
    <h3>Pertanyaan satu?</h3><p>Jawaban satu.</p>
    <h3>Pertanyaan dua?</h3><p>Jawaban dua.</p>
    <h3>Pertanyaan tiga?</h3><p>Jawaban tiga.</p>
    <h2>Kesimpulan</h2>
    <h3>Bukan FAQ lagi?</h3><p>Tidak dihitung.</p>
  </div></body></html>`;
  const page = extractPage(html, 'https://site.example/faq/');
  assert.equal(page.faq.length, 3);
  assert.deepEqual(page.faq.map((f) => f.question), ['Pertanyaan satu?', 'Pertanyaan dua?', 'Pertanyaan tiga?']);
  assert.deepEqual(page.faq.map((f) => f.answer), ['Jawaban satu.', 'Jawaban dua.', 'Jawaban tiga.']);
});

test('extractFaq: mendukung heading FAQ bahasa Inggris dan berbagai tingkat heading', () => {
  const html = `<!doctype html><html><body><div class="entry-content">
    <h2>Frequently Asked Questions</h2>
    <h3>Is it free?</h3><p>Yes, for the basic tier.</p>
  </div></body></html>`;
  const $ = cheerio.load(html);
  const faq = extractFaq($, $('.entry-content'));
  assert.equal(faq.length, 1);
  assert.equal(faq[0].question, 'Is it free?');
  assert.equal(faq[0].answer, 'Yes, for the basic tier.');
});

test('extractFaq: tanpa heading FAQ mengembalikan array kosong', () => {
  const html = `<!doctype html><html><body><div class="entry-content">
    <h2>Cara Kerja</h2><h3>Langkah pertama</h3><p>Lakukan riset.</p>
  </div></body></html>`;
  const $ = cheerio.load(html);
  assert.deepEqual(extractFaq($, $('.entry-content')), []);
});

test('extractJsonLd: mengabaikan JSON tidak valid dan membaca @graph bersarang', () => {
  const html = `<html><head>
    <script type="application/ld+json">{ bukan json }</script>
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': ['Organization', 'Brand'], name: 'Contoh' },
        { '@type': 'WebPage', mainEntity: { '@type': 'Article', headline: 'Halo' } },
      ],
    })}</script>
  </head><body></body></html>`;
  const $ = cheerio.load(html);
  const { blocks, schemaTypes } = extractJsonLd($);
  assert.equal(blocks.length, 2, 'blok rusak tetap tercatat untuk bukti');
  assert.equal(blocks[0].error, 'invalid_json');
  assert.equal(blocks[0].parsed, null);
  assert.equal(blocks[1].error, null);
  assert.ok(schemaTypes.includes('Organization'));
  assert.ok(schemaTypes.includes('WebPage'));
  assert.ok(schemaTypes.includes('Article'));
});
