'use strict';

const { slugify, round, pct } = require('../lib/util');

function normName(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function defaultCategorySet(config) {
  const names = config?.taxonomy?.defaultCategoryNames || ['uncategorized', 'tanpa kategori'];
  return new Set(names.map(normName));
}

function isDefaultCategory(cat, defaults) {
  if (!cat) return true;
  const name = normName(cat.name);
  const slug = normName(cat.slug);
  if (defaults.has(name) || defaults.has(slug)) return true;
  return /^uncategorized$/.test(slug) || /^tanpa-kategori$/.test(slug);
}

function primaryCategory(article, defaults) {
  const cats = (article.categories || []).filter((c) => !isDefaultCategory(c, defaults));
  return cats.length ? cats[0] : null;
}

// Analisis taksonomi WordPress: kategori kosong/default, tag kosong/berlebihan/duplikat,
// kategori/tag overweight, dan konsistensi kategori dalam klaster.
function analyzeTaxonomy(articles = [], config = {}) {
  const defaults = defaultCategorySet(config);
  const maxTags = Number(config?.thresholds?.maxTagsPerArticle ?? 8);
  const overweightShare = Number(config?.taxonomy?.overweightShare ?? 0.4);
  const overweightMin = Number(config?.taxonomy?.overweightMinArticles ?? 5);
  const total = articles.length || 1;

  const flagsByArticle = new Map();
  const categoryCounts = new Map();
  const tagCounts = new Map();
  const taxonomyTagNames = new Map(); // normalized name -> Set(slug)
  const uncategorizedArticles = [];
  const noTagArticles = [];
  const excessiveTagArticles = [];
  const duplicateTagArticles = [];

  for (const a of articles) {
    const cats = a.categories || [];
    const tags = a.tags || [];
    const nonDefault = cats.filter((c) => !isDefaultCategory(c, defaults));
    const uncategorized = nonDefault.length === 0;
    for (const c of nonDefault) {
      const key = normName(c.name) || `#${c.id}`;
      categoryCounts.set(key, (categoryCounts.get(key) || 0) + 1);
    }
    const seenTagNames = new Map();
    let duplicateTag = false;
    for (const t of tags) {
      const key = normName(t.name) || t.slug || `#${t.id}`;
      tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
      const slug = slugify(t.name || t.slug || '');
      if (!taxonomyTagNames.has(key)) taxonomyTagNames.set(key, new Set());
      taxonomyTagNames.get(key).add(slug);
      const prev = seenTagNames.get(key);
      if (prev !== undefined) duplicateTag = true;
      seenTagNames.set(key, (prev || 0) + 1);
    }
    const flags = {
      uncategorized,
      tagCount: tags.length,
      hasTags: tags.length >= 2,
      noTags: tags.length === 0,
      excessiveTags: tags.length > maxTags,
      duplicateTag,
      primaryCategory: primaryCategory(a, defaults),
    };
    flagsByArticle.set(a.wpPostId, flags);
    if (uncategorized) uncategorizedArticles.push(a.wpPostId);
    if (flags.noTags) noTagArticles.push(a.wpPostId);
    if (flags.excessiveTags) excessiveTagArticles.push(a.wpPostId);
    if (duplicateTag) duplicateTagArticles.push(a.wpPostId);
  }

  const siteFlags = [];
  for (const [name, count] of [...categoryCounts.entries()].sort((x, y) => y[1] - x[1])) {
    const share = count / total;
    if (count >= overweightMin && share > overweightShare) {
      siteFlags.push({
        kind: 'overweight_category', name, count, share: round(share, 3),
        detail: `Kategori '${name}' dipakai ${count} dari ${total} artikel (${pct(count, total, 0)})`,
      });
    }
  }
  for (const [name, count] of [...tagCounts.entries()].sort((x, y) => y[1] - x[1])) {
    const share = count / total;
    if (count >= overweightMin && share > overweightShare) {
      siteFlags.push({
        kind: 'overweight_tag', name, count, share: round(share, 3),
        detail: `Tag '${name}' dipakai ${count} dari ${total} artikel (${pct(count, total, 0)})`,
      });
    }
  }
  // Duplikat tag: nama sama dengan slug berbeda (mis. "SEO" vs "seo ").
  for (const [name, slugs] of taxonomyTagNames.entries()) {
    if (slugs.size > 1) {
      siteFlags.push({ kind: 'duplicate_tags', name, detail: `Tag '${name}' muncul dengan slug berbeda: ${[...slugs].join(', ')}` });
    }
  }
  if (uncategorizedArticles.length) {
    siteFlags.push({
      kind: 'uncategorized_articles', count: uncategorizedArticles.length, wpPostIds: uncategorizedArticles,
      detail: `${uncategorizedArticles.length} artikel tanpa kategori spesifik (kosong/Uncategorized)`,
    });
  }
  if (noTagArticles.length) {
    siteFlags.push({
      kind: 'empty_tags', count: noTagArticles.length, wpPostIds: noTagArticles,
      detail: `${noTagArticles.length} artikel tanpa tag WordPress`,
    });
  }
  if (excessiveTagArticles.length) {
    siteFlags.push({
      kind: 'excessive_tags', count: excessiveTagArticles.length, wpPostIds: excessiveTagArticles,
      detail: `${excessiveTagArticles.length} artikel memakai lebih dari ${maxTags} tag`,
    });
  }
  if (duplicateTagArticles.length) {
    siteFlags.push({
      kind: 'duplicate_tags_in_article', count: duplicateTagArticles.length, wpPostIds: duplicateTagArticles,
      detail: `${duplicateTagArticles.length} artikel punya tag duplikat di dalam satu post`,
    });
  }

  // Konsistensi kategori per klaster (klaster >= 2 artikel).
  const clusterConsistency = new Map();
  if (Array.isArray(articles) && articles.some((a) => a.clusterId)) {
    const byCluster = new Map();
    for (const a of articles) {
      if (!a.clusterId) continue;
      if (!byCluster.has(a.clusterId)) byCluster.set(a.clusterId, []);
      byCluster.get(a.clusterId).push(a);
    }
    for (const [clusterId, members] of byCluster.entries()) {
      if (members.length < 2) {
        clusterConsistency.set(clusterId, { applicable: false, consistent: true, categories: [] });
        continue;
      }
      let shared = new Set((members[0].categories || []).filter((c) => !isDefaultCategory(c, defaults)).map((c) => normName(c.name)));
      for (const m of members.slice(1)) {
        const mine = new Set((m.categories || []).filter((c) => !isDefaultCategory(c, defaults)).map((c) => normName(c.name)));
        shared = new Set([...shared].filter((c) => mine.has(c)));
      }
      const categoryNames = [...new Set(members.flatMap((m) => (m.categories || []).filter((c) => !isDefaultCategory(c, defaults)).map((c) => c.name)))];
      const consistent = shared.size > 0;
      clusterConsistency.set(clusterId, { applicable: true, consistent, categories: categoryNames });
      if (!consistent) {
        siteFlags.push({
          kind: 'inconsistent_category', clusterId, detail: `Klaster '${clusterId}' memakai kategori berbeda: ${categoryNames.join(', ') || '(tidak ada)'}`,
        });
      }
    }
  }

  return {
    flagsByArticle,
    siteFlags,
    clusterConsistency,
    stats: {
      totalArticles: articles.length,
      uncategorized: uncategorizedArticles.length,
      noTags: noTagArticles.length,
      excessiveTags: excessiveTagArticles.length,
      categories: Object.fromEntries([...categoryCounts.entries()].map(([k, v]) => [k, v])),
      tags: Object.fromEntries([...tagCounts.entries()].map(([k, v]) => [k, v])),
    },
  };
}

module.exports = { analyzeTaxonomy, isDefaultCategory, defaultCategorySet, primaryCategory };
