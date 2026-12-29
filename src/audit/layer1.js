'use strict';

const { checkDefsFor, COMPONENTS } = require('../lib/config');
const {
  tokenizeWords, keywordTokens, keywordDensity, detectLanguage, countWords, splitSentences, normalizeWhitespace,
} = require('../lib/text');
const { canonicalForm, truncate, round } = require('../lib/util');
const {
  AI_ARTIFACT_PATTERNS, RAW_MARKDOWN_PATTERNS, PLACEHOLDER_PATTERNS, RENDERING_ERROR_PATTERNS, findFirst, snippet,
} = require('./patterns');

const ARTICLE_SCHEMA_TYPES = ['article', 'blogposting', 'newsarticle', 'techarticle', 'scholarlyarticle', 'report'];
const CITABLE_PATTERNS = [
  /\b\d+(?:[.,]\d+)?\s?%/,
  /\bRp\s?\d/,
  /\b(?:19|20)\d{2}\b/,
  /\b\d+(?:[.,]\d+)?\s*(?:juta|ribu|miliar|triliun|million|billion|pengguna|users|responden|respondents|tahun|years?)\b/i,
  /\b(?:menurut|berdasarkan|data dari|riset|survei|studi|source|according to)\b[^.]{0,80}\d/i,
];
const ANSWER_FIRST_FLUFF = /^(dalam artikel ini|di era|pada era|seiring dengan|apakah anda|tahukah anda|in today|in this article|pernahkah anda)\b/i;

function tokenSet(text) {
  return new Set(tokenizeWords(text));
}

function containsAllKeywordTokens(text, keyword) {
  const kw = keywordTokens(keyword);
  if (!kw.length) return false;
  const tokens = tokenSet(text);
  return kw.every((t) => tokens.has(t));
}

function safeDecode(text) {
  try { return decodeURIComponent(String(text || '')); } catch { return String(text || ''); }
}

function summarize(checks, component) {
  const list = checks.filter((c) => c.component === component && c.applicable);
  const applicableWeight = list.reduce((a, c) => a + c.weight, 0);
  const earnedWeight = list.reduce((a, c) => a + (c.passed ? c.weight : 0), 0);
  return {
    applicableWeight: round(applicableWeight, 2),
    earnedWeight: round(earnedWeight, 2),
    score: applicableWeight > 0 ? round((earnedWeight / applicableWeight) * 100, 1) : 0,
    applicableCount: list.length,
    passedCount: list.filter((c) => c.passed).length,
    failedCount: list.filter((c) => !c.passed).length,
    notApplicableCount: checks.filter((c) => c.component === component && !c.applicable).length,
  };
}

// Jalankan seluruh check Layer 1 (deterministik) berdasarkan konfigurasi.
function runLayer1(ctx, config) {
  const checks = [];
  const article = ctx.article || {};
  const page = ctx.page || null;
  const live = ctx.live || {};
  const site = ctx.site || {};
  const thresholds = config.thresholds || {};
  const expectedLang = String(site.language || 'id').toLowerCase();
  const keyword = String(ctx.keyword || article.keyword || '').trim();
  const contentText = page ? String(page.contentText || '') : String(article.contentText || '');
  const wordCount = page ? page.wordCount : countWords(contentText);
  const linkResults = ctx.linkResults || {};

  function defsFor(component) {
    const defs = checkDefsFor(config, component);
    function put(id, passed, message = '', evidence = '', applicable = true) {
      const def = defs.get(id);
      if (!def) throw new Error(`Layer 1 memanggil check id yang tidak ada di config (${component}): ${id}`);
      const isApplicable = Boolean(applicable);
      checks.push({
        id: def.id,
        component: def.component,
        label: def.label,
        weight: def.weight,
        severity: def.severity || 'medium',
        critical: Boolean(def.critical),
        passed: isApplicable ? Boolean(passed) : null,
        applicable: isApplicable,
        message: message || '',
        evidence: evidence ? truncate(String(evidence), 320) : '',
        recommendation: def.recommendation || '',
      });
    }
    function markAllNotApplicable(reason) {
      for (const [id, def] of defs) {
        checks.push({
          id, component: def.component, label: def.label, weight: def.weight, severity: def.severity || 'medium',
          critical: Boolean(def.critical), passed: null, applicable: false, message: reason,
          evidence: '', recommendation: def.recommendation || '',
        });
      }
    }
    return { defs, put, markAllNotApplicable };
  }

  // ======================= TECHNICAL =======================
  {
    const { put, defs } = defsFor('technical');
    const evaluated = new Set();
    const status = Number(live.status || 0);
    const finalUrl = live.finalUrl || page?.url || article.url || '';
    const redirects = Array.isArray(live.redirects) ? live.redirects : [];

    put('http_status_ok', live.ok === true && status >= 200 && status < 300,
      live.ok ? `HTTP ${status}` : `HTTP ${status || 'tanpa respons'}${live.error ? ` — ${live.error}` : ''}`,
      finalUrl);
    evaluated.add('http_status_ok');

    if (status > 0) {
      put('no_redirect', redirects.length === 0,
        redirects.length ? `${redirects.length} redirect terdeteksi` : 'Tidak ada redirect',
        redirects.map((r) => `${r.status} ${r.from} → ${r.to}`).join(' | ') || finalUrl);
      put('https', /^https:/i.test(finalUrl), /^https:/i.test(finalUrl) ? 'Memakai HTTPS' : `URL final bukan HTTPS: ${finalUrl}`, finalUrl);
    } else {
      put('no_redirect', false, 'Tidak dapat diverifikasi (tidak ada respons)', '', false);
      put('https', false, 'Tidak dapat diverifikasi (tidak ada respons)', '', false);
    }
    evaluated.add('no_redirect'); evaluated.add('https');

    if (!page) {
      for (const id of defs.keys()) {
        if (evaluated.has(id)) continue;
        put(id, false, 'Halaman live tidak dapat diambil/diekstrak', '', false);
      }
      // Artefak tetap bisa dipindai dari konten WordPress (bila ada).
      for (const [id, patterns, label] of [
        ['no_ai_artifacts', AI_ARTIFACT_PATTERNS, 'artefak AI'],
        ['no_raw_markdown', RAW_MARKDOWN_PATTERNS, 'markdown mentah'],
        ['no_placeholders', PLACEHOLDER_PATTERNS, 'placeholder'],
      ]) {
        const hit = findFirst(contentText, patterns);
        const existing = checks.find((c) => c.id === id);
        if (existing) {
          existing.applicable = true;
          existing.passed = !hit;
          existing.message = hit ? `${label}: ${hit.label}` : `Tidak ada ${label} di konten WordPress`;
          existing.evidence = hit ? hit.evidence : '';
        }
      }
      const repExisting = checks.find((c) => c.id === 'no_repeated_paragraphs');
      if (repExisting) { repExisting.applicable = false; repExisting.passed = null; repExisting.message = 'Halaman live tidak dapat diambil'; }
      const errExisting = checks.find((c) => c.id === 'no_rendering_errors');
      if (errExisting) { errExisting.applicable = false; errExisting.passed = null; errExisting.message = 'Halaman live tidak dapat diambil'; }
    } else {
      // canonical
      put('canonical_present', Boolean(page.canonical), page.canonical ? 'Canonical ditemukan' : 'Tag canonical tidak ada', page.canonical || '');
      if (page.canonical) {
        const a = canonicalForm(page.canonical);
        const b = canonicalForm(page.url || finalUrl);
        put('canonical_matches', a === b, a === b ? 'Canonical cocok dengan URL halaman' : 'Canonical tidak cocok dengan URL halaman', `canonical: ${page.canonical} | halaman: ${page.url || finalUrl}`);
      } else {
        put('canonical_matches', false, 'Canonical tidak ada', '', false);
      }

      // indexable
      const robotsRaw = [page.metaRobots, page.xRobots].filter(Boolean).join(', ');
      const noindex = /(?:^|[,\s])(noindex|none)(?:$|[,\s])/i.test(robotsRaw);
      put('indexable', !noindex, noindex ? `Halaman diblokir dari indeks (robots: ${robotsRaw})` : (robotsRaw ? `Robots: ${robotsRaw}` : 'Tidak ada direktif noindex'), robotsRaw);

      // lang
      const langAttr = String(page.lang || '').toLowerCase();
      const langOk = Boolean(langAttr) && langAttr.split(/[-_]/)[0] === expectedLang;
      put('lang_attr', langOk, langAttr ? `lang="${page.lang}"` : 'Atribut lang pada <html> tidak ada', page.lang || '');
      const det = detectLanguage(contentText);
      if (det.language !== 'unknown' && expectedLang === 'id') {
        put('lang_matches_content', det.language === 'id', det.language === 'id' ? `Terdeteksi bahasa Indonesia (rasio stopword ${det.idRatio})` : `Konten terdeteksi bukan bahasa Indonesia (rasio stopword ID ${det.idRatio})`, '');
      } else {
        put('lang_matches_content', false, det.language === 'unknown' ? 'Teks terlalu pendek untuk deteksi bahasa' : 'Deteksi bahasa otomatis hanya untuk bahasa Indonesia', '', false);
      }

      // headings
      const headings = page.headings || [];
      const h1s = headings.filter((h) => h.level === 1);
      put('single_h1', h1s.length === 1, h1s.length === 1 ? 'Tepat satu H1' : `Ditemukan ${h1s.length} H1`, h1s.map((h) => h.text).join(' | '));
      let jump = null;
      let prev = null;
      for (const h of headings) {
        if (prev !== null && h.level > prev + 1) { jump = { from: prev, to: h.level, text: h.text }; break; }
        prev = h.level;
      }
      put('heading_hierarchy', !jump, jump ? `Lompatan heading H${jump.from} → H${jump.to}` : 'Urutan heading berurutan', jump ? `${jump.text}` : '');
      const firstH1 = headings.findIndex((h) => h.level === 1);
      const firstH2 = headings.findIndex((h) => h.level === 2);
      if (firstH1 >= 0 && firstH2 >= 0) {
        put('h1_before_h2', firstH1 < firstH2, firstH1 < firstH2 ? 'H1 muncul sebelum H2 pertama' : 'H2 muncul sebelum H1', `H1 ke-${firstH1 + 1}, H2 ke-${firstH2 + 1}`);
      } else {
        put('h1_before_h2', false, 'H1 atau H2 tidak ditemukan', '', false);
      }
      const h2s = headings.filter((h) => h.level === 2);
      put('h2_present', h2s.length >= 1, `${h2s.length} H2 ditemukan`, h2s.slice(0, 4).map((h) => h.text).join(' | '));

      // structured data
      const types = page.schemaTypes || [];
      const lowerTypes = types.map((t) => String(t).toLowerCase());
      put('structured_data_present', types.length > 0, types.length ? `JSON-LD: ${types.join(', ')}` : 'Tidak ada JSON-LD', types.join(', '));
      if (types.length) {
        const hasArticle = lowerTypes.some((t) => ARTICLE_SCHEMA_TYPES.includes(t));
        put('structured_data_article', hasArticle, hasArticle ? 'Schema Article/BlogPosting ditemukan' : 'Schema Article/BlogPosting tidak ditemukan', types.join(', '));
        put('structured_data_faq', lowerTypes.includes('faqpage'), lowerTypes.includes('faqpage') ? 'Schema FAQPage ditemukan' : 'Schema FAQPage tidak ditemukan', types.join(', '));
        put('structured_data_breadcrumb', lowerTypes.includes('breadcrumblist'), lowerTypes.includes('breadcrumblist') ? 'Schema BreadcrumbList ditemukan' : 'Schema BreadcrumbList tidak ditemukan', types.join(', '));
      } else {
        put('structured_data_article', false, 'Tidak ada JSON-LD', '', false);
        put('structured_data_faq', false, 'Tidak ada JSON-LD', '', false);
        put('structured_data_breadcrumb', false, 'Tidak ada JSON-LD', '', false);
      }

      // artefak konten
      const aiHit = findFirst(contentText, AI_ARTIFACT_PATTERNS);
      put('no_ai_artifacts', !aiHit, aiHit ? `Sisa kalimat AI: ${aiHit.label}` : 'Tidak ada sisa kalimat AI', aiHit ? aiHit.evidence : '');
      const mdHit = findFirst(contentText, RAW_MARKDOWN_PATTERNS);
      put('no_raw_markdown', !mdHit, mdHit ? `Markdown mentah: ${mdHit.label}` : 'Tidak ada markdown mentah', mdHit ? mdHit.evidence : '');
      const phHit = findFirst(contentText, PLACEHOLDER_PATTERNS);
      put('no_placeholders', !phHit, phHit ? `Placeholder: ${phHit.label}` : 'Tidak ada placeholder', phHit ? phHit.evidence : '');

      const repeated = page.repeatedParagraphs || [];
      put('no_repeated_paragraphs', repeated.length === 0, repeated.length ? `${repeated.length} paragraf berulang` : 'Tidak ada paragraf berulang', repeated[0] || '');

      const errHit = findFirst(page.bodyText || '', RENDERING_ERROR_PATTERNS);
      put('no_rendering_errors', !errHit, errHit ? `Error rendering: ${errHit.label}` : 'Tidak ada error rendering di halaman', errHit ? errHit.evidence : '');
    }
  }

  // ======================= ON-PAGE =======================
  {
    const { put, defs } = defsFor('onPage');
    if (!page) {
      for (const [id, def] of defs) {
        checks.push({
          id, component: def.component, label: def.label, weight: def.weight, severity: def.severity || 'medium',
          critical: Boolean(def.critical), passed: null, applicable: false, message: 'Halaman live tidak dapat diambil/diekstrak',
          evidence: '', recommendation: def.recommendation || '',
        });
      }
    } else {
      const title = String(page.title || '');
      put('title_present', title.length > 0, title ? 'Title tag ada' : 'Title tag kosong', title);
      if (title) {
        const min = Number(thresholds.metaTitleMin ?? 30);
        const max = Number(thresholds.metaTitleMax ?? 60);
        put('title_length', title.length >= min && title.length <= max, `Title ${title.length} karakter (target ${min}–${max})`, title);
      } else {
        put('title_length', false, 'Title kosong', '', false);
      }

      const metaDesc = String(page.metaDescription || '');
      put('meta_desc_present', metaDesc.length > 0, metaDesc ? 'Meta description ada' : 'Meta description tidak ada', metaDesc);
      if (metaDesc) {
        const dmin = Number(thresholds.metaDescMin ?? 50);
        const dmax = Number(thresholds.metaDescMax ?? 155);
        put('meta_desc_length', metaDesc.length >= dmin && metaDesc.length <= dmax, `Meta description ${metaDesc.length} karakter (target ${dmin}–${dmax})`, metaDesc);
        const complete = /[.!?]$/.test(metaDesc) && !/(\.\.\.|…)$/.test(metaDesc);
        put('meta_desc_complete', complete, complete ? 'Meta description berupa kalimat lengkap' : 'Meta description tidak diakhiri tanda baca / terpotong ellipsis', metaDesc.slice(-60));
      } else {
        put('meta_desc_length', false, 'Meta description tidak ada', '', false);
        put('meta_desc_complete', false, 'Meta description tidak ada', '', false);
      }

      const slug = safeDecode(article.slug || '');
      const maxSlug = Number(thresholds.slugMaxLength ?? 75);
      const slugClean = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= maxSlug;
      put('slug_clean', slugClean, slug ? `Slug: ${slug} (${slug.length} karakter)` : 'Slug kosong', slug);
      if (keyword) {
        const slugTokens = new Set(slug.split('-').filter(Boolean));
        const kw = keywordTokens(keyword);
        const inSlug = kw.length > 0 && kw.every((t) => slugTokens.has(t));
        put('slug_keyword', inSlug, inSlug ? 'Keyword ada di slug' : 'Keyword tidak lengkap di slug', `slug: ${slug}`);
      } else {
        put('slug_keyword', false, 'Keyword tidak diketahui', '', false);
      }

      // keyword di title
      if (keyword) {
        const inTitle = containsAllKeywordTokens(title, keyword);
        put('keyword_in_title', inTitle, inTitle ? 'Keyword ada di title' : 'Keyword tidak ada di title', title);
      } else {
        put('keyword_in_title', false, 'Keyword tidak diketahui', '', false);
      }

      // keyword di paragraf pertama
      if (keyword) {
        const firstP = (page.paragraphs && page.paragraphs[0]) || String(contentText).split(/\s+/).slice(0, 100).join(' ');
        const inFirst = containsAllKeywordTokens(firstP, keyword);
        put('keyword_in_first_paragraph', inFirst, inFirst ? 'Keyword ada di paragraf pembuka' : 'Keyword tidak ditemukan di paragraf pembuka', truncate(firstP, 160));
      } else {
        put('keyword_in_first_paragraph', false, 'Keyword tidak diketahui', '', false);
      }

      // keyword di H2/H3
      if (keyword) {
        const h23 = (page.headings || []).filter((h) => h.level === 2 || h.level === 3);
        const hit = h23.find((h) => containsAllKeywordTokens(h.text, keyword));
        put('keyword_in_h2', Boolean(hit), hit ? `Keyword ada di subjudul: ${hit.text}` : 'Keyword tidak ada di H2/H3', hit ? hit.text : '');
      } else {
        put('keyword_in_h2', false, 'Keyword tidak diketahui', '', false);
      }

      // densitas keyword
      if (keyword && page.wordCount > 0) {
        const density = keywordDensity(contentText, keyword) * 100;
        const dMin = Number(thresholds.keywordDensityMin ?? 0.3);
        const dMax = Number(thresholds.keywordDensityMax ?? 2.5);
        const ok = density >= dMin && density <= dMax;
        put('keyword_density_ok', ok, `Kepadatan keyword ${density.toFixed(2)}% (target ${dMin}–${dMax}%)`, '');
      } else {
        put('keyword_density_ok', false, 'Keyword atau teks tidak tersedia', '', false);
      }

      if (keyword && metaDesc) {
        const inMeta = containsAllKeywordTokens(metaDesc, keyword);
        put('keyword_in_meta_desc', inMeta, inMeta ? 'Keyword ada di meta description' : 'Keyword tidak ada di meta description', metaDesc);
      } else {
        put('keyword_in_meta_desc', false, 'Keyword atau meta description tidak tersedia', '', false);
      }

      // link
      const internal = (page.links || []).filter((l) => l.isInternal && !l.isSelf);
      const external = (page.links || []).filter((l) => l.isExternal);
      const minInternal = Number(thresholds.minInternalLinks ?? 2);
      const minExternal = Number(thresholds.minExternalLinks ?? 2);
      put('internal_links_min', internal.length >= minInternal, `${internal.length} link internal (min ${minInternal})`, internal.slice(0, 4).map((l) => l.resolved).join(' | '));
      put('external_links_min', external.length >= minExternal, `${external.length} link keluar (min ${minExternal})`, external.slice(0, 4).map((l) => l.resolved).join(' | '));

      const linkCheck = config.http?.linkCheck || {};
      const internalMap = linkResults.internal;
      if (linkCheck.enabled !== false && internal.length > 0 && internalMap) {
        const broken = internal.filter((l) => {
          const r = internalMap.get(canonicalForm(l.resolved));
          return r && r.ok === false;
        });
        put('internal_links_valid', broken.length === 0,
          broken.length ? `${broken.length} link internal rusak` : `${internal.length} link internal valid`,
          broken.slice(0, 4).map((l) => `${l.resolved} (${internalMap.get(canonicalForm(l.resolved))?.status ?? '?'})`).join(' | '));
      } else {
        put('internal_links_valid', false, internal.length === 0 ? 'Tidak ada link internal untuk dicek' : 'Pengecekan link dinonaktifkan', '', false);
      }
      const externalMap = linkResults.external;
      if (linkCheck.enabled !== false && linkCheck.checkExternal !== false && external.length > 0 && externalMap) {
        const broken = external.filter((l) => {
          const r = externalMap.get(canonicalForm(l.resolved));
          return r && r.ok === false;
        });
        put('external_links_valid', broken.length === 0,
          broken.length ? `${broken.length} link eksternal rusak/timeout` : `${external.length} link eksternal valid`,
          broken.slice(0, 4).map((l) => `${l.resolved} (${externalMap.get(canonicalForm(l.resolved))?.status ?? '?'})`).join(' | '));
      } else {
        put('external_links_valid', false, external.length === 0 ? 'Tidak ada link eksternal untuk dicek' : 'Pengecekan link eksternal dinonaktifkan', '', false);
      }

      // gambar
      const images = page.images || [];
      if (images.length) {
        const missingAlt = images.filter((img) => !img.hasAlt);
        put('images_alt_complete', missingAlt.length === 0,
          missingAlt.length ? `${missingAlt.length} dari ${images.length} gambar tanpa alt text` : `Semua ${images.length} gambar punya alt text`,
          missingAlt.slice(0, 3).map((i) => i.src).join(' | '));
        const imageMap = linkResults.images;
        if (imageMap) {
          const brokenImgs = images.filter((img) => {
            const r = imageMap.get(canonicalForm(img.resolved));
            return r && r.ok === false;
          });
          put('images_valid', brokenImgs.length === 0,
            brokenImgs.length ? `${brokenImgs.length} URL gambar rusak` : `${images.length} URL gambar valid`,
            brokenImgs.slice(0, 3).map((i) => `${i.src} (${imageMap.get(canonicalForm(i.resolved))?.status ?? '?'})`).join(' | '));
        } else {
          put('images_valid', false, 'Pengecekan gambar tidak tersedia', '', false);
        }
      } else {
        put('images_alt_complete', false, 'Tidak ada gambar di konten', '', false);
        put('images_valid', false, 'Tidak ada gambar di konten', '', false);
      }

      const fm = article.featuredMedia;
      const hasFeatured = Boolean(fm && (fm.sourceUrl || fm.id));
      put('featured_image_set', hasFeatured, hasFeatured ? 'Featured image tersedia' : 'Featured image tidak diset', fm ? (fm.sourceUrl || `media #${fm.id}`) : '');

      const og = page.og || {};
      const ogMissing = ['title', 'description', 'image'].filter((k) => !og[k]);
      put('og_complete', ogMissing.length === 0, ogMissing.length ? `Open Graph belum lengkap: ${ogMissing.join(', ')}` : 'Open Graph lengkap', og.image || '');

      const peerCount = Number(ctx.peerCount || 1);
      if (peerCount >= 2) {
        const inbound = Number(ctx.inboundCount || 0);
        put('no_orphan_page', inbound >= 1, inbound >= 1 ? `Ditautkan dari ${inbound} artikel lain` : 'Tidak ada artikel lain yang menautkan halaman ini (orphan)', '');
      } else {
        put('no_orphan_page', false, 'Butuh minimal 2 artikel dalam batch untuk menilai orphan', '', false);
      }
    }
  }

  // ======================= CONTENT =======================
  {
    const { put } = defsFor('content');
    const thin = Number(thresholds.thinContentWords ?? 600);
    const recommended = Number(thresholds.recommendedWords ?? 700);
    put('word_count_ok', wordCount >= thin, `${wordCount} kata (min ${thin})`, '');
    put('word_count_recommended', wordCount >= recommended, `${wordCount} kata (disarankan ${recommended}+)`, '');

    if (page) {
      const nodes = page.paragraphNodes || [];
      if (nodes.length) {
        const longest = nodes.reduce((a, b) => (b.words > a.words ? b : a), nodes[0]);
        const maxP = Number(thresholds.maxParagraphWords ?? 150);
        put('paragraph_length_ok', longest.words <= maxP, `Paragraf terpanjang ${longest.words} kata (maks ${maxP})`, longest.text);
      } else {
        put('paragraph_length_ok', false, 'Tidak ada paragraf untuk dinilai', '', false);
      }
    } else {
      put('paragraph_length_ok', false, 'Halaman live tidak tersedia', '', false);
    }

    const sentences = splitSentences(contentText);
    if (sentences.length >= 2) {
      const maxS = Number(thresholds.maxSentenceWords ?? 40);
      let longest = { text: '', words: 0 };
      for (const s of sentences) {
        const w = countWords(s);
        if (w > longest.words) longest = { text: s, words: w };
      }
      put('sentence_length_ok', longest.words <= maxS, `Kalimat terpanjang ${longest.words} kata (maks ${maxS})`, longest.text);
    } else {
      put('sentence_length_ok', false, 'Teks terlalu pendek untuk dinilai', '', false);
    }

    const peerCount = Number(ctx.peerCount || 1);
    if (peerCount >= 2) {
      const dupTh = Number(config.buckets?.duplicateContentThreshold ?? 0.8);
      const contentMax = Number(ctx.overlap?.contentMax || 0);
      put('duplicate_content_low', contentMax < dupTh, `Kemiripan konten tertinggi ${(contentMax * 100).toFixed(0)}% (ambang duplikat ${(dupTh * 100).toFixed(0)}%)`, ctx.overlap?.contentMaxPartner ? `Mirip dengan artikel #${ctx.overlap.contentMaxPartner}` : '');
    } else {
      put('duplicate_content_low', false, 'Butuh minimal 2 artikel dalam batch', '', false);
    }

    if (page) {
      const faqCount = (page.faq || []).length;
      put('faq_visible', faqCount >= 1, faqCount >= 1 ? `${faqCount} tanya-jawab FAQ terdeteksi` : 'Bagian FAQ tidak ditemukan di konten', '');
    } else {
      put('faq_visible', false, 'Halaman live tidak tersedia', '', false);
    }
  }

  // ======================= GEO =======================
  {
    const { put, defs } = defsFor('geo');
    if (!page) {
      for (const [id, def] of defs) {
        checks.push({
          id, component: def.component, label: def.label, weight: def.weight, severity: def.severity || 'medium',
          critical: Boolean(def.critical), passed: null, applicable: false, message: 'Halaman live tidak dapat diambil/diekstrak',
          evidence: '', recommendation: def.recommendation || '',
        });
      }
    } else {
      const firstP = (page.paragraphNodes && page.paragraphNodes[0]) || null;
      if (firstP) {
        const hasKw = keyword ? containsAllKeywordTokens(firstP.text, keyword) : false;
        const fluff = ANSWER_FIRST_FLUFF.test(firstP.text);
        const ok = firstP.words >= 12 && firstP.words <= 150 && hasKw && !fluff;
        let msg = 'Jawaban langsung di paragraf pembuka';
        if (!ok) {
          if (firstP.words < 12) msg = `Paragraf pembuka terlalu pendek (${firstP.words} kata)`;
          else if (fluff) msg = 'Paragraf pembuka diawali basa-basi, bukan jawaban langsung';
          else if (!hasKw) msg = 'Paragraf pembuka belum memuat keyword utama';
          else msg = 'Paragraf pembuka terlalu panjang untuk jawaban langsung';
        }
        put('answer_first', ok, msg, firstP.text);
      } else {
        put('answer_first', false, 'Tidak ada paragraf di konten', '', false);
      }

      const minFaq = Number(thresholds.minFaqQuestions ?? 3);
      const faqCount = (page.faq || []).length;
      put('faq_section', faqCount >= minFaq, `${faqCount} tanya-jawab FAQ (min ${minFaq})`, (page.faq || []).slice(0, 3).map((f) => f.question).join(' | '));

      const qHeadings = (page.contentHeadings || []).filter((h) => h.isQuestion);
      put('question_headings', qHeadings.length >= 1, qHeadings.length ? `${qHeadings.length} heading berbentuk pertanyaan` : 'Tidak ada heading berbentuk pertanyaan', qHeadings.slice(0, 3).map((h) => h.text).join(' | '));

      const lists = (page.lists || []).filter((l) => l.items >= 2);
      const tables = page.tables || [];
      put('has_list_or_table', lists.length > 0 || tables.length > 0, `${lists.length} list, ${tables.length} tabel`, '');

      const first300 = String(contentText).split(/\s+/).slice(0, 300).join(' ');
      const defMatch = /\b(adalah|merupakan|ialah|yaitu)\b/i.exec(first300);
      put('entity_definition', Boolean(defMatch), defMatch ? `Definisi entitas ditemukan ("${defMatch[0]}")` : 'Tidak ada definisi entitas ("X adalah ...") di 300 kata pertama', defMatch ? snippet(first300, defMatch.index, defMatch[0].length, 50) : '');

      let cited = null;
      for (const re of CITABLE_PATTERNS) {
        const m = re.exec(contentText);
        if (m) { cited = { match: m[0], index: m.index }; break; }
      }
      put('citable_data', Boolean(cited), cited ? `Data/sumber bisa dikutip ditemukan ("${cited.match}")` : 'Tidak ada angka/data/sumber yang bisa dikutip', cited ? snippet(contentText, cited.index, cited.match.length) : '');
    }
  }

  // ======================= CLUSTER / TAXONOMY =======================
  {
    const { put } = defsFor('cluster');
    const flags = ctx.taxonomy || { uncategorized: true, tagCount: 0, hasTags: false, excessiveTags: false };
    const maxTags = Number(thresholds.maxTagsPerArticle ?? 8);
    const catNames = (article.categories || []).map((c) => c.name).filter(Boolean);
    put('wp_category_assigned', !flags.uncategorized, flags.uncategorized ? 'Tanpa kategori spesifik (kosong/Uncategorized)' : `Kategori: ${catNames.join(', ')}`, catNames.join(', '));
    const tagCount = Number(flags.tagCount || 0);
    put('wp_tags_present', tagCount >= 2, `${tagCount} tag WordPress`, (article.tags || []).map((t) => t.name).join(', '));
    put('tags_not_excessive', tagCount <= maxTags, `${tagCount} tag (maks ${maxTags})`, '');

    const peerCount = Number(ctx.peerCount || 1);
    const cluster = ctx.cluster || { size: 1, consistent: true };
    if (peerCount >= 2) {
      put('cluster_size_ok', cluster.size >= 2, cluster.size >= 2 ? `Klaster berisi ${cluster.size} artikel` : 'Klaster topik hanya berisi artikel ini', ctx.cluster.label || '');
      if (cluster.size >= 2) {
        put('cluster_category_consistent', cluster.consistent !== false, cluster.consistent !== false ? 'Kategori konsisten dalam klaster' : `Kategori tidak konsisten dalam klaster: ${(cluster.categories || []).join(', ')}`, (cluster.categories || []).join(', '));
      } else {
        put('cluster_category_consistent', false, 'Klaster hanya berisi satu artikel', '', false);
      }
      const cannibal = ctx.overlap?.cannibalPairs || [];
      if (cannibal.length) {
        const top = cannibal[0];
        put('no_cannibalization', false, `Terindikasi kanibalisasi dengan ${cannibal.length} artikel (terkuat #${top.otherId}, skor ${(top.overall * 100).toFixed(0)}%)`, top.reason);
      } else {
        put('no_cannibalization', true, 'Tidak ada indikasi kanibalisasi keyword/konten', '');
      }
    } else {
      put('cluster_size_ok', false, 'Butuh minimal 2 artikel dalam batch', '', false);
      put('cluster_category_consistent', false, 'Butuh minimal 2 artikel dalam batch', '', false);
      put('no_cannibalization', false, 'Butuh minimal 2 artikel dalam batch', '', false);
    }
  }

  const components = {};
  for (const component of COMPONENTS) components[component] = summarize(checks, component);
  return { checks, components, wordCount, textLength: contentText.length };
}

module.exports = { runLayer1, summarize, containsAllKeywordTokens, CITABLE_PATTERNS };
