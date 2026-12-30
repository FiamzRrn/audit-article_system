#!/usr/bin/env node
'use strict';

// Generator fixture deterministik untuk audit-article-system.
// Menulis satu folder fixture per situs (site-a, site-b) berisi:
//   site.json, posts.json, categories.json, tags.json, media.json,
//   generator-export.json, live/*.html
//
// Tanggal publish dihitung relatif terhadap `now` (default: sekarang) sehingga
// semua artikel berada di dalam window default 30 +/- 5 hari.

const fs = require('fs');
const path = require('path');
const siteAData = require('./content/site-a');
const siteBData = require('./content/site-b');

const DAY_MS = 86400000;

// ---------------------------------------------------------------------------
// Helper umum
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function atDaysAgo(now, daysAgo, hourUtc = 3, minute = 0) {
  const d = new Date(now);
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - daysAgo * DAY_MS + hourUtc * 3600000 + minute * 60000;
  return new Date(base);
}

function isoNoZ(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, '');
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function writeJson(file, data) {
  writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
}

function mediaPathFor(slug, suffix = '') {
  return `/wp-content/uploads/2025/11/${slug}${suffix}.webp`;
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

function buildJsonLd(spec, ctx) {
  const { site, pageUrl, imageUrl, publishedIso, modifiedIso } = ctx;
  const types = spec.schema === undefined ? ['article', 'breadcrumb', 'faq'] : spec.schema;
  const blocks = [];
  const desc = spec.metaDescription || spec.excerpt || '';
  if (types.includes('article')) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: spec.title,
      description: desc,
      image: [imageUrl],
      datePublished: publishedIso,
      dateModified: modifiedIso,
      author: { '@type': 'Person', name: site.author || 'Tim Redaksi' },
      publisher: {
        '@type': 'Organization',
        name: site.name,
        logo: { '@type': 'ImageObject', url: `${site.url}/wp-content/uploads/2025/11/logo.png` },
      },
      mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl },
    });
  }
  if (types.includes('breadcrumb')) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Beranda', item: `${site.url}/` },
        { '@type': 'ListItem', position: 2, name: spec.breadcrumb || spec.title, item: pageUrl },
      ],
    });
  }
  if (types.includes('faq') && Array.isArray(spec.faq) && spec.faq.length) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: spec.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Render halaman artikel
// ---------------------------------------------------------------------------

function chrome(site) {
  const nav = [
    ['/', 'Beranda'],
    ['/tentang-kami/', 'Tentang Kami'],
    ['/kontak/', 'Kontak'],
  ].map(([href, label]) => `<li><a href="${href}">${esc(label)}</a></li>`).join('');
  return {
    header: `<header class="site-header">
  <div class="wrap">
    <a class="brand" href="/">${esc(site.name)}</a>
    <nav aria-label="Navigasi utama"><ul>${nav}</ul></nav>
  </div>
</header>`,
    footer: `<footer class="site-footer">
  <div class="wrap">
    <p>&copy; 2026 ${esc(site.name)}. Semua hak dilindungi.</p>
  </div>
</footer>`,
  };
}

function faqHtml(faq) {
  if (!Array.isArray(faq) || !faq.length) return '';
  const items = faq.map((f) => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join('\n');
  return `\n<h2>Pertanyaan yang Sering Diajukan</h2>\n${items}`;
}

function renderPageHtml(spec, ctx) {
  const { site, pageUrl, imageUrl, publishedIso, modifiedIso } = ctx;
  const { header, footer } = chrome(site);
  const metaTitle = spec.seoTitle || spec.title;
  const desc = spec.metaDescription === undefined || spec.metaDescription === null ? '' : String(spec.metaDescription);
  const ogTitle = spec.ogTitle !== undefined ? spec.ogTitle : metaTitle;
  const ogDescription = spec.ogDescription !== undefined ? spec.ogDescription : desc;
  const ogImage = spec.ogImage !== undefined ? spec.ogImage : imageUrl;
  const head = [];
  head.push('<meta charset="utf-8">');
  head.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  head.push(`<title>${esc(metaTitle)}</title>`);
  if (desc) head.push(`<meta name="description" content="${esc(desc)}">`);
  if (spec.robots !== null) {
    head.push(`<meta name="robots" content="${esc(spec.robots || 'index, follow, max-snippet:-1, max-image-preview:large')}">`);
  }
  if (spec.canonical !== null) head.push(`<link rel="canonical" href="${esc(spec.canonical || pageUrl)}">`);
  if (spec.og !== false) {
    if (ogTitle) head.push(`<meta property="og:title" content="${esc(ogTitle)}">`);
    if (ogDescription) head.push(`<meta property="og:description" content="${esc(ogDescription)}">`);
    if (ogImage) head.push(`<meta property="og:image" content="${esc(ogImage)}">`);
    head.push('<meta property="og:type" content="article">');
    head.push(`<meta property="og:url" content="${esc(pageUrl)}">`);
  }
  head.push(`<meta property="article:published_time" content="${esc(publishedIso)}">`);
  head.push(`<meta property="article:modified_time" content="${esc(modifiedIso)}">`);
  for (const block of buildJsonLd(spec, ctx)) {
    head.push(`<script type="application/ld+json">${JSON.stringify(block)}</script>`);
  }

  const h1 = spec.h1 === null ? '' : `\n      <h1 class="entry-title">${esc(spec.h1 || spec.title)}</h1>`;
  const content = `${spec.bodyHtml || ''}${faqHtml(spec.faq)}`;
  return `<!doctype html>
<html lang="${esc(spec.lang || site.language || 'id')}">
<head>
  ${head.join('\n  ')}
</head>
<body class="post-template-default single">
${header}
<main id="konten" class="site-main">
  <article class="post">
    <header class="entry-header">${h1}
      <p class="entry-meta">Oleh <span class="author">${esc(site.author || 'Tim Redaksi')}</span> &middot; <time datetime="${esc(publishedIso)}">${esc(isoDate(new Date(publishedIso)))}</time></p>
    </header>
    <div class="entry-content">
${content}
    </div>
  </article>
</main>
${footer}
</body>
</html>
`;
}

function renderSimplePage(site, title, bodyHtml) {
  const { header, footer } = chrome(site);
  return `<!doctype html>
<html lang="${esc(site.language || 'id')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} | ${esc(site.name)}</title>
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${esc(site.url)}/">
</head>
<body>
${header}
<main id="konten" class="site-main">
  <h1>${esc(title)}</h1>
  <div class="entry-content">
${bodyHtml}
  </div>
</main>
${footer}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Tulis satu situs fixture
// ---------------------------------------------------------------------------

function writeSiteFixture(data, targetDir, { now = new Date() } = {}) {
  const { site, categories = [], tags = [], media = [], articles = [], ghostRows = [], gsc = {} } = data;
  const dir = path.resolve(targetDir);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  const categoryById = new Map(categories.map((c) => [Number(c.id), c]));
  const tagById = new Map(tags.map((t) => [Number(t.id), t]));

  const livePages = {};
  const posts = [];
  const exportRows = [];
  const mediaBySlug = new Map();
  const performanceByPath = {};

  for (const spec of articles) {
    const published = atDaysAgo(now, spec.daysAgo, 3, spec.minute || 0);
    const modified = spec.modifiedDaysAgo !== undefined ? atDaysAgo(now, spec.modifiedDaysAgo, 4, 0) : published;
    const publishedIso = published.toISOString();
    const modifiedIso = modified.toISOString();
    const pageUrl = `${site.url}/${spec.slug}/`;
    const imageUrl = `${site.url}${spec.image || mediaPathFor(spec.slug, '-og')}`;
    const ctx = { site, pageUrl, imageUrl, publishedIso, modifiedIso };

    // Data GSC fixture opsional per artikel: { inspect: {...}, search: {...} }.
    const gscSpec = gsc[spec.id] || spec.gsc;
    if (gscSpec) performanceByPath[`/${spec.slug}/`] = gscSpec;

    const html = renderPageHtml(spec, ctx);
    const liveFile = `live/${spec.slug}.html`;
    writeFile(path.join(dir, liveFile), html);

    const liveSpec = spec.live || {};
    if (liveSpec.status && liveSpec.status >= 400) {
      livePages[`/${spec.slug}/`] = { status: liveSpec.status };
    } else {
      livePages[`/${spec.slug}/`] = {
        file: liveFile,
        status: liveSpec.status || 200,
        ...(liveSpec.redirectTo ? { redirectTo: liveSpec.redirectTo, redirectStatus: liveSpec.redirectStatus || 301 } : {}),
        ...(liveSpec.finalUrl ? { finalUrl: liveSpec.finalUrl } : {}),
      };
    }
    // Featured + konten image dianggap tersedia (HTTP 200) di dunia nyata.
    for (const img of [spec.image, mediaPathFor(spec.slug, '-og'), ...(spec.images || [])]) {
      if (!img) continue;
      livePages[img] = { status: 200, contentType: 'image/webp' };
    }

    const catTerms = (spec.categoryIds || [spec.categoryId]).filter(Boolean).map((id) => categoryById.get(Number(id))).filter(Boolean);
    const tagTerms = (spec.tagIds || []).map((id) => tagById.get(Number(id))).filter(Boolean);
    const featured = spec.featuredMediaId ? {
      id: spec.featuredMediaId,
      source_url: imageUrl,
      alt_text: spec.featuredAlt || spec.imageAlt || spec.title,
    } : null;
    if (featured) {
      media.push({ id: featured.id, source_url: featured.source_url, alt_text: featured.alt_text, title: { rendered: spec.title }, media_type: 'image', mime_type: 'image/webp' });
      mediaBySlug.set(spec.slug, featured);
    }

    posts.push({
      id: spec.id,
      date: isoNoZ(published),
      date_gmt: isoNoZ(published),
      modified: isoNoZ(modified),
      modified_gmt: isoNoZ(modified),
      slug: spec.slug,
      status: spec.status || 'publish',
      type: 'post',
      link: pageUrl,
      title: { rendered: esc(spec.title) },
      content: { rendered: `${spec.bodyHtml || ''}${faqHtml(spec.faq)}` },
      excerpt: { rendered: `<p>${esc(spec.excerpt || '')}</p>` },
      author: 1,
      featured_media: featured ? featured.id : 0,
      categories: catTerms.map((c) => Number(c.id)),
      tags: tagTerms.map((t) => Number(t.id)),
      _embedded: {
        'wp:featuredmedia': featured ? [featured] : [],
        'wp:term': [
          ...catTerms.map((c) => ({ id: Number(c.id), name: c.name, slug: c.slug, taxonomy: 'category' })),
          ...tagTerms.map((t) => ({ id: Number(t.id), name: t.name, slug: t.slug, taxonomy: 'post_tag' })),
        ],
      },
    });

    if (spec.generator !== null) {
      const gen = spec.generator || {};
      exportRows.push({
        id: gen.id !== undefined ? gen.id : 7000 + Number(spec.id),
        website_id: 1,
        website_url: site.url,
        wp_post_id: gen.wpPostId !== undefined ? gen.wpPostId : spec.id,
        wp_link: pageUrl,
        keyword: spec.keyword,
        title: spec.title,
        meta_title: spec.seoTitle || spec.title,
        meta_description: spec.metaDescription || '',
        slug: gen.slug !== undefined ? gen.slug : spec.slug,
        status: gen.status || 'published',
        prompt_version: gen.promptVersion || site.promptVersion || '',
        ai_model: gen.aiModel || site.aiModel || '',
        created_at: publishedIso,
        updated_at: modifiedIso,
      });
    }
  }

  for (const row of ghostRows) {
    exportRows.push({
      website_id: 1,
      website_url: site.url,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      ...row,
    });
  }

  // Halaman statis yang ditautkan artikel
  livePages['/'] = { file: 'live/home.html', status: 200 };
  livePages['/tentang-kami/'] = { file: 'live/tentang-kami.html', status: 200 };
  livePages['/kontak/'] = { file: 'live/kontak.html', status: 200 };
  writeFile(path.join(dir, 'live/home.html'), renderSimplePage(site, site.name, `<p>${esc(site.name)} adalah media daring yang membahas strategi pencarian, konten, dan pertumbuhan bisnis digital di Indonesia.</p>\n<p>Redaksi kami menerbitkan panduan praktis setiap minggu untuk pemilik bisnis dan tim pemasaran.</p>`));
  writeFile(path.join(dir, 'live/tentang-kami.html'), renderSimplePage(site, 'Tentang Kami', `<p>Kami adalah tim penulis dan konsultan yang fokus pada optimasi mesin pencari dan konten digital sejak 2018.</p>\n<p>Setiap artikel ditinjau oleh editor berpengalaman sebelum diterbitkan.</p>`));
  writeFile(path.join(dir, 'live/kontak.html'), renderSimplePage(site, 'Kontak', '<p>Kirim pertanyaan atau usulan topik melalui halaman ini.</p>'));

  const siteJson = {
    id: site.id,
    name: site.name,
    url: site.url,
    sourceLabel: site.sourceLabel || site.id,
    generator: site.generator || site.id,
    language: site.language || 'id',
    timezone: site.timezone || 'Asia/Jakarta',
    promptVersion: site.promptVersion || '',
    aiModel: site.aiModel || '',
    source: 'fixture',
    livePages,
  };

  writeJson(path.join(dir, 'site.json'), siteJson);
  writeJson(path.join(dir, 'posts.json'), posts);
  writeJson(path.join(dir, 'categories.json'), categories);
  writeJson(path.join(dir, 'tags.json'), tags);
  writeJson(path.join(dir, 'media.json'), media);
  writeJson(path.join(dir, 'generator-export.json'), { exported_at: now.toISOString(), site: site.id, articles: exportRows });
  writeJson(path.join(dir, 'performance.json'), { generated_at: now.toISOString(), site: site.id, windowDays: 28, byPath: performanceByPath });

  return {
    dir, site: siteJson, posts: posts.length, exportRows: exportRows.length, media: media.length, gscEntries: Object.keys(performanceByPath).length,
  };
}

function buildSiteAFixtures(targetDir, { now = new Date() } = {}) {
  return writeSiteFixture(siteAData, targetDir, { now });
}

function buildSiteBFixtures(targetDir, { now = new Date() } = {}) {
  return writeSiteFixture(siteBData, targetDir, { now });
}

function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : path.join(__dirname, 'wp');
  const nowIdx = args.indexOf('--now');
  const now = nowIdx >= 0 && args[nowIdx + 1] ? new Date(args[nowIdx + 1]) : new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('Nilai --now tidak valid');
  const a = buildSiteAFixtures(path.join(outDir, 'site-a'), { now });
  const b = buildSiteBFixtures(path.join(outDir, 'site-b'), { now });
  process.stdout.write(`Fixture dibuat di ${outDir}\n`);
  process.stdout.write(`- ${a.site.id}: ${a.posts} post, ${a.exportRows} baris generator, ${a.media} media\n`);
  process.stdout.write(`- ${b.site.id}: ${b.posts} post, ${b.exportRows} baris generator, ${b.media} media\n`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`Gagal membuat fixture: ${err.stack || err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  buildSiteAFixtures, buildSiteBFixtures, renderPageHtml, esc, atDaysAgo, isoNoZ, isoDate,
};
