'use strict';

const { buildTfIdf, cosineMaps } = require('../lib/text');
const { slugify } = require('../lib/util');

function docText(article) {
  const kw = String(article.keyword || '');
  const title = String(article.title || '');
  const body = String(article.contentText || '').slice(0, 1500);
  // Keyword diberi bobot lebih agar klaster mengikuti topik target, bukan sekadar gaya bahasa.
  return `${kw} ${kw} ${kw} ${title} ${title} ${body}`;
}

function topTermsOf(indices, vectors, limit) {
  const sum = new Map();
  for (const i of indices) {
    for (const [term, weight] of vectors[i]) {
      sum.set(term, (sum.get(term) || 0) + weight);
    }
  }
  return [...sum.entries()]
    .filter(([term]) => term.length >= 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}

function titleCase(term) {
  return String(term || '').replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// Agglomerative average-linkage clustering atas cosine TF-IDF.
function clusterArticles(articles = [], config = {}) {
  const threshold = Number(config?.cluster?.similarityThreshold ?? 0.32);
  const topN = Number(config?.cluster?.topTerms ?? 3);
  const vectors = buildTfIdf(articles.map(docText));
  const n = articles.length;
  const sim = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    sim[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const s = cosineMaps(vectors[i], vectors[j]);
      sim[i][j] = s;
      sim[j][i] = s;
    }
  }

  let clusters = Array.from({ length: n }, (_, i) => [i]);
  if (n > 1) {
    while (true) {
      let bestI = -1;
      let bestJ = -1;
      let bestAvg = -1;
      for (let a = 0; a < clusters.length; a++) {
        for (let b = a + 1; b < clusters.length; b++) {
          let sum = 0;
          let count = 0;
          for (const i of clusters[a]) {
            for (const j of clusters[b]) {
              sum += sim[i][j];
              count++;
            }
          }
          const avg = count ? sum / count : 0;
          if (avg > bestAvg) {
            bestAvg = avg;
            bestI = a;
            bestJ = b;
          }
        }
      }
      if (bestI < 0 || bestAvg < threshold) break;
      clusters[bestI] = clusters[bestI].concat(clusters[bestJ]);
      clusters.splice(bestJ, 1);
    }
  }

  // Urutkan klaster berdasarkan anggota pertama agar ID deterministik.
  clusters = clusters
    .map((members) => members.sort((x, y) => x - y))
    .sort((a, b) => a[0] - b[0]);

  const usedIds = new Set();
  return clusters.map((members, idx) => {
    const terms = topTermsOf(members, vectors, topN);
    const label = terms.length ? terms.map(titleCase).join(' / ') : `Klaster ${idx + 1}`;
    let baseId = `cluster-${slugify(terms.join('-')) || `umum-${idx + 1}`}`;
    let clusterId = baseId;
    let suffix = 2;
    while (usedIds.has(clusterId)) {
      clusterId = `${baseId}-${suffix++}`;
    }
    usedIds.add(clusterId);
    return {
      clusterId,
      clusterLabel: label,
      topTerms: terms,
      size: members.length,
      memberIndices: members,
    };
  });
}

module.exports = { clusterArticles, docText };
