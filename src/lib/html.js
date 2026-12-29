'use strict';

const cheerio = require('cheerio');
const { resolveUrl, hostOf, safeJsonParse, canonicalForm } = require('./util');
const { normalizeWhitespace, countWords, isQuestionHeading } = require('./text');

const CONTENT_SELECTORS = [
  '.entry-content',
  '.post-content',
  '.wp-block-post-content',
  'article',
  'main',
  'body',
];

const CHROME_SELECTOR = 'script,style,noscript,template,svg,form,nav,footer,aside,iframe';
const HEADING_SELECTOR = 'h1,h2,h3,h4,h5,h6';
const PAGE_CHROME_SELECTOR = 'nav,footer,aside,form,[role="navigation"],header.site-header,header#masthead,.site-header,#masthead';

function metaContent($, selector) {
  const el = $(selector).first();
  if (!el.length) return '';
  return normalizeWhitespace(el.attr('content') || '');
}

function linkHref($, selector) {
  const el = $(selector).first();
  return el.length ? String(el.attr('href') || '').trim() : '';
}

function cleanText($el) {
  const clone = $el.clone();
  clone.find('script,style,noscript').remove();
  return normalizeWhitespace(clone.text());
}

function extractHeadings($, selector, scope) {
  const out = [];
  $(selector).each((i, el) => {
    const $el = $(el);
    if (scope === 'page' && $el.closest(PAGE_CHROME_SELECTOR).length) return;
    if (scope === 'content' && $el.closest('nav,footer,aside,form').length) return;
    const tag = (el.tagName || el.name || '').toLowerCase();
    const level = Number(tag.slice(1));
    if (!level) return;
    const text = cleanText($el);
    if (!text) return;
    out.push({ level, text, isQuestion: isQuestionHeading(text) });
  });
  return out;
}

function flattenSchemaTypes(node, types, depth = 0) {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) {
    for (const item of node) flattenSchemaTypes(item, types, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const t = node['@type'];
  if (typeof t === 'string') types.push(t);
  else if (Array.isArray(t)) t.forEach((x) => { if (typeof x === 'string') types.push(x); });
  if (Array.isArray(node['@graph'])) flattenSchemaTypes(node['@graph'], types, depth + 1);
  if (node.mainEntity) flattenSchemaTypes(node.mainEntity, types, depth + 1);
  if (node.itemListElement) flattenSchemaTypes(node.itemListElement, types, depth + 1);
  if (node.mainEntityOfPage && typeof node.mainEntityOfPage === 'object') {
    flattenSchemaTypes(node.mainEntityOfPage, types, depth + 1);
  }
}

function extractJsonLd($) {
  const blocks = [];
  const schemaTypes = [];
  $('script[type="application/ld+json"]').each((i, el) => {
    let raw = $(el).contents().text() || $(el).html() || '';
    raw = raw.replace(/^\s*<!--/, '').replace(/-->\s*$/, '').replace(/^\s*\/\*<!\[CDATA\[\*\//, '').replace(/\/\*\]\]>\*\/\s*$/, '').trim();
    if (!raw) return;
    const parsed = safeJsonParse(raw, null);
    const types = [];
    if (parsed) flattenSchemaTypes(parsed, types);
    blocks.push({ raw: raw.slice(0, 4000), parsed, types: [...new Set(types)], error: parsed ? null : 'invalid_json' });
    schemaTypes.push(...types);
  });
  return { blocks, schemaTypes: [...new Set(schemaTypes)] };
}

// Ambil pasangan tanya-jawab dari bagian FAQ di konten.
function extractFaq($, root) {
  const pairs = [];
  const headings = root.find('h2,h3,h4,h5,h6');
  let faqHeadingEl = null;
  headings.each((i, el) => {
    if (faqHeadingEl) return;
    const text = cleanText($(el));
    if (/^(faq|f\.a\.q|pertanyaan yang sering (diajukan|muncul)|tanya jawab|frequently asked questions?)\b/i.test(text)) {
      faqHeadingEl = el;
    }
  });

  if (faqHeadingEl) {
    const faqLevel = Number((faqHeadingEl.tagName || 'h2').toLowerCase().slice(1)) || 2;
    let current = null;
    $(faqHeadingEl).nextAll().each((i, el) => {
      const tag = (el.tagName || el.name || '').toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        if (level <= faqLevel) return false;
        const text = cleanText($(el));
        if (text) {
          if (current) pairs.push(current);
          current = { question: text, answerParts: [] };
        }
        return undefined;
      }
      if (tag === 'p' || tag === 'div' || tag === 'li') {
        if (current) {
          // div bisa membungkus p; ambil teks langsung hanya bila bukan pembungkus paragraf.
          if (tag === 'div' && $(el).find('p').length) return undefined;
          const text = cleanText($(el));
          if (text) current.answerParts.push(text);
        }
        return undefined;
      }
      if (tag === 'dl') {
        $(el).find('dt').each((j, dt) => {
          if (current) pairs.push(current);
          const dd = $(dt).next('dd');
          current = { question: cleanText($(dt)), answerParts: [cleanText(dd)] };
        });
      }
      return undefined;
    });
    if (current) pairs.push(current);
  }

  return pairs
    .map((p) => ({ question: normalizeWhitespace(p.question), answer: normalizeWhitespace((p.answerParts || []).join(' ')) }))
    .filter((p) => p.question && p.answer);
}

function extractPage(html, pageUrl, options = {}) {
  const $ = cheerio.load(String(html || ''));
  const requestedHost = hostOf(pageUrl);

  // ---------- Head ----------
  const title = normalizeWhitespace($('head title').first().text());
  const metaDescription = metaContent($, 'meta[name="description"]');
  const robotsParts = [];
  $('meta[name="robots"], meta[name="googlebot"]').each((i, el) => {
    const c = normalizeWhitespace($(el).attr('content') || '');
    if (c) robotsParts.push(c);
  });
  const metaRobots = [...new Set(robotsParts.join(', ').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))].join(', ');
  const rawCanonical = linkHref($, 'link[rel="canonical"]');
  const canonical = rawCanonical ? (resolveUrl(rawCanonical, pageUrl) || rawCanonical) : '';
  const lang = String($('html').attr('lang') || '').trim();
  const ogImageRaw = metaContent($, 'meta[property="og:image"]');
  const og = {
    title: metaContent($, 'meta[property="og:title"]'),
    description: metaContent($, 'meta[property="og:description"]'),
    image: ogImageRaw ? (resolveUrl(ogImageRaw, pageUrl) || ogImageRaw) : '',
    type: metaContent($, 'meta[property="og:type"]'),
    url: metaContent($, 'meta[property="og:url"]'),
  };
  const articleModifiedTime = metaContent($, 'meta[property="article:modified_time"]');

  // ---------- Headings (halaman, tanpa chrome navigasi) ----------
  const headings = extractHeadings($, HEADING_SELECTOR, 'page');

  // ---------- Konten utama ----------
  let $content = null;
  let contentSelectorUsed = '';
  for (const selector of CONTENT_SELECTORS) {
    const found = $(selector).first();
    if (found.length) {
      $content = found.clone();
      contentSelectorUsed = selector;
      break;
    }
  }
  if (!$content) {
    $content = $('body').length ? $('body').clone() : $.root().clone();
    contentSelectorUsed = 'root';
  }
  $content.find(CHROME_SELECTOR).remove();

  const contentHtml = $content.html() || '';
  const contentText = normalizeWhitespace($content.text());
  const contentHeadings = extractHeadings($, HEADING_SELECTOR, 'content').filter((h) => h.level >= 2);
  // ^ heading H2-H6 di dalam konten diambil ulang dari root asli agar tidak terpengaruh clone.

  const paragraphNodes = [];
  $content.find('p').each((i, el) => {
    const text = cleanText($(el));
    if (!text) return;
    paragraphNodes.push({ text, words: countWords(text) });
  });
  const paragraphs = paragraphNodes.map((p) => p.text);

  // ---------- Links ----------
  const linkMap = new Map();
  $content.find('a[href]').each((i, el) => {
    const rawHref = String($(el).attr('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel|data|sms):/i.test(rawHref)) return;
    const resolved = resolveUrl(rawHref, pageUrl);
    if (!resolved) return;
    const host = hostOf(resolved);
    const isInternal = Boolean(host) && host === requestedHost;
    const isExternal = Boolean(host) && host !== requestedHost && /^https?:/i.test(resolved);
    if (!isInternal && !isExternal) return;
    const key = resolved.split('#')[0];
    if (linkMap.has(key)) {
      linkMap.get(key).count++;
      return;
    }
    linkMap.set(key, {
      href: rawHref,
      resolved: key,
      text: cleanText($(el)).slice(0, 160),
      rel: String($(el).attr('rel') || '').trim(),
      isInternal,
      isExternal,
      nofollow: /\bnofollow\b/i.test(String($(el).attr('rel') || '')),
      isSelf: canonicalForm(key) === canonicalForm(pageUrl),
      count: 1,
    });
  });
  const links = [...linkMap.values()];

  // ---------- Images ----------
  const images = [];
  $content.find('img').each((i, el) => {
    const $el = $(el);
    let src = String($el.attr('src') || $el.attr('data-src') || $el.attr('data-lazy-src') || '').trim();
    if (!src) {
      const srcset = String($el.attr('data-srcset') || $el.attr('srcset') || '').trim();
      if (srcset) src = srcset.split(',')[0].trim().split(/\s+/)[0];
    }
    if (!src) return;
    const resolved = resolveUrl(src, pageUrl) || src;
    const hasAltAttr = $el.attr('alt') !== undefined;
    const alt = String($el.attr('alt') || '').trim();
    images.push({ src, resolved, alt, hasAltAttr, hasAlt: hasAltAttr && alt.length > 0 });
  });

  // ---------- Struktur tambahan ----------
  const lists = [];
  $content.find('ul,ol').each((i, el) => {
    if ($(el).closest('nav').length) return;
    const items = $(el).children('li').length;
    lists.push({ tag: String(el.tagName || 'ul').toLowerCase(), items, text: cleanText($(el)).slice(0, 300) });
  });
  const tables = [];
  $content.find('table').each((i, el) => {
    tables.push({ rows: $(el).find('tr').length, text: cleanText($(el)).slice(0, 300) });
  });

  // ---------- JSON-LD & FAQ ----------
  const { blocks: jsonLd, schemaTypes } = extractJsonLd($);
  const faq = extractFaq($, $content);
  const questionHeadingCount = contentHeadings.filter((h) => h.isQuestion).length;

  // ---------- Teks halaman penuh (untuk deteksi error rendering dsb.) ----------
  const $bodyClone = $('body').length ? $('body').clone() : $.root().clone();
  $bodyClone.find('script,style,noscript').remove();
  const bodyText = normalizeWhitespace($bodyClone.text());

  // Paragraf duplikat di dalam konten
  const seen = new Map();
  const repeatedParagraphs = [];
  for (const p of paragraphs) {
    if (countWords(p) < 10) continue;
    const key = p.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    if (!key) continue;
    if (seen.has(key)) {
      if (!repeatedParagraphs.includes(p)) repeatedParagraphs.push(p);
    } else {
      seen.set(key, true);
    }
  }

  return {
    url: pageUrl,
    title,
    metaDescription,
    metaRobots,
    xRobots: String(options.xRobots || ''),
    canonical,
    canonicalRaw: rawCanonical,
    lang,
    og,
    articleModifiedTime,
    headings,
    contentHeadings,
    contentSelectorUsed,
    contentHtml,
    contentText,
    wordCount: countWords(contentText),
    paragraphs,
    paragraphNodes,
    links,
    images,
    lists,
    tables,
    jsonLdBlocks: jsonLd,
    schemaTypes,
    faq,
    questionHeadingCount,
    bodyText,
    repeatedParagraphs,
  };
}

module.exports = { extractPage, extractJsonLd, extractFaq };
