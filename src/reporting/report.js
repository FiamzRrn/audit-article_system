'use strict';

const fs = require('fs');
const path = require('path');
const { resolveFromRoot } = require('../lib/config');
const { safeJsonParse, round, nowIso } = require('../lib/util');
const {
  GSC_GROUPS, GSC_GROUP_ORDER, gscGroupLabel, summarizeGscGroups,
} = require('../performance/indexStatus');

const BUCKET_ORDER = [
  'CRITICAL FIX', 'MERGE / CONSOLIDATE', 'PRUNE / NOINDEX / REDIRECT', 'OPTIMIZE / UPDATE', 'HEALTHY / KEEP',
];
const AREA_LABELS = {
  technical: 'Technical & HTML Health',
  onPage: 'On-Page SEO & Internal Linking',
  content: 'Content Quality & Artifact Cleanliness',
  geo: 'GEO Readiness',
  cluster: 'Cluster / Taxonomy Fit',
};

function fmtScore(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  return Number(v).toFixed(1);
}

function mdCell(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function mdTable(headers, rows) {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function parseJson(text, fallback) {
  if (text === null || text === undefined) return fallback;
  const out = safeJsonParse(text, undefined);
  return out === undefined ? fallback : out;
}

function loadBatchData(db, batchId) {
  const batch = db.get('SELECT * FROM audit_batches WHERE batch_id = ?', [batchId]);
  if (!batch) throw new Error(`Batch '${batchId}' tidak ditemukan di database audit`);
  const rows = db.all('SELECT * FROM audited_articles WHERE batch_id = ? ORDER BY site_id ASC, total_score DESC, wp_post_id ASC', [batchId]);
  const findings = db.all('SELECT * FROM audit_findings WHERE batch_id = ? ORDER BY id ASC', [batchId]);
  const overlaps = db.all('SELECT * FROM audit_overlap WHERE batch_id = ? ORDER BY overall DESC, wp_post_id_a ASC', [batchId]);
  const recon = db.all('SELECT * FROM reconciliation_findings WHERE batch_id = ? ORDER BY id ASC', [batchId]);
  const groups = db.all('SELECT * FROM audit_groups WHERE batch_id = ? ORDER BY group_type ASC, count DESC', [batchId]);
  const usage = db.all('SELECT * FROM llm_usage WHERE batch_id = ? ORDER BY id ASC', [batchId]);
  return { batch, rows, findings, overlaps, recon, groups, usage };
}

function buildArticleRecords(data) {
  const overlapsByArticle = new Map();
  for (const p of data.overlaps) {
    for (const id of [p.wp_post_id_a, p.wp_post_id_b]) {
      if (!overlapsByArticle.has(`${p.site_id}:${id}`)) overlapsByArticle.set(`${p.site_id}:${id}`, []);
      overlapsByArticle.get(`${p.site_id}:${id}`).push({
        withWpPostId: p.wp_post_id_a === id ? p.wp_post_id_b : p.wp_post_id_a,
        overall: p.overall, kind: p.kind, reason: p.reason,
        titleSim: p.title_sim, keywordSim: p.keyword_sim, slugSim: p.slug_sim,
        contentShingleSim: p.content_shingle_sim, contentTfidfSim: p.content_tfidf_sim,
      });
    }
  }
  return data.rows.map((r) => {
    const layer1 = parseJson(r.layer1_json, { checks: [], components: {} });
    const layer2 = parseJson(r.layer2_json, null);
    const layer3 = parseJson(r.layer3_json, {});
    const scores = parseJson(r.scores_json, {});
    const checks = Array.isArray(layer1.checks) ? layer1.checks : [];
    const performance = layer3.performance || null;
    const gsc = layer3.gsc || performance?.index || null;
    const gscGroup = gsc?.gscGroup || 'unknown';
    return {
      batchId: r.batch_id,
      siteId: r.site_id,
      sourceLabel: r.source_label || '',
      wpPostId: r.wp_post_id,
      url: r.url,
      slug: r.slug,
      title: r.title,
      publishedAt: r.published_at,
      modifiedAt: r.modified_at,
      author: r.author,
      categories: parseJson(r.categories_json, []),
      tags: parseJson(r.tags_json, []),
      keyword: r.keyword,
      metaTitle: r.meta_title,
      metaDescription: r.meta_description,
      contentHash: r.content_hash,
      wordCount: r.word_count,
      cohortWeek: r.cohort_week,
      cohortMonth: r.cohort_month,
      intent: r.intent,
      intentConfidence: r.intent_confidence,
      clusterId: r.cluster_id,
      clusterLabel: r.cluster_label,
      totalScore: r.total_score === null ? null : round(r.total_score, 1),
      actionBucket: r.action_bucket,
      priority: r.priority,
      effort: r.effort,
      overlapMax: r.overlap_max,
      overlapKind: r.overlap_kind,
      canonicalTarget: r.canonical_target,
      llmStatus: r.llm_status,
      performanceStatus: r.performance_status,
      gsc: gsc || null,
      gscGroup,
      gscGroupLabel: gsc?.gscGroupLabel || gscGroupLabel(gscGroup),
      indexStatus: gsc?.indexStatus || 'unknown',
      indexStatusInferred: Boolean(gsc?.indexStatusInferred),
      gscStatus: gsc?.gscStatus || null,
      gscPosition: gsc?.position ?? null,
      gscClicks: gsc?.clicks ?? null,
      gscImpressions: gsc?.impressions ?? null,
      gscCtr: gsc?.ctr ?? null,
      regenerate: Boolean(gsc?.regenerate),
      regenerateRank: gsc?.regenerateRank ?? null,
      regenerateReason: gsc?.regenerateReason || '',
      scores: {
        total: scores.total ?? (r.total_score === null ? null : round(r.total_score, 1)),
        areas: scores.areas || {},
        detail: scores.detail || {},
        reasons: scores.reasons || [],
        mergeInfo: scores.mergeInfo || null,
        canonicalRole: scores.canonicalRole || null,
      },
      layer1: {
        components: layer1.components || {},
        summary: checks.reduce((acc, c) => {
          if (c.applicable) {
            acc.applicable++;
            if (c.passed) acc.passed++; else acc.failed++;
            if (c.critical && c.passed === false) acc.criticalFailed++;
          }
          return acc;
        }, { applicable: 0, passed: 0, failed: 0, criticalFailed: 0 }),
        failedChecks: checks.filter((c) => c.applicable && c.passed === false),
        checks,
      },
      layer2: layer2 ? {
        status: layer2.status, error: layer2.error || null, data: layer2.data || null,
        usage: layer2.usage || null,
      } : null,
      layer3: layer3 || {},
      reconciliation: layer3.reconciliation || null,
      generator: layer3.generator || null,
      performance,
      comparison: layer3.comparison || null,
      topIssues: parseJson(r.top_issues_json, []),
      recommendations: parseJson(r.recommendations_json, []),
      overlaps: overlapsByArticle.get(`${r.site_id}:${r.wp_post_id}`) || [],
      createdAt: r.created_at,
    };
  });
}

function bucketStats(articles) {
  const counts = Object.fromEntries(BUCKET_ORDER.map((b) => [b, 0]));
  for (const a of articles) {
    const b = a.actionBucket || 'UNKNOWN';
    counts[b] = (counts[b] || 0) + 1;
  }
  return counts;
}

function avg(values) {
  const list = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!list.length) return null;
  return round(list.reduce((a, b) => a + b, 0) / list.length, 1);
}

function pctText(n, total) {
  if (!total) return '0%';
  return `${((n / total) * 100).toFixed(1)}%`;
}

function scoreBand(score) {
  if (score === null || score === undefined) return 'unknown';
  if (score >= 85) return '>=85 (sehat)';
  if (score >= 70) return '70-84';
  if (score >= 55) return '55-69';
  if (score >= 45) return '45-54';
  return '<45';
}

// ---------- AUDIT_SUMMARY.md ----------

function buildSummaryMarkdown({ data, articles, topPositionMax = 10 }) {
  const { batch, groups, recon, usage } = data;
  const options = parseJson(batch.options_json, {});
  const stats = parseJson(batch.stats_json, {});
  const total = articles.length;
  const sites = [...new Set(articles.map((a) => a.siteId))];
  const buckets = bucketStats(articles);
  const avgScore = avg(articles.map((a) => a.totalScore));
  const lines = [];

  lines.push(`# AUDIT SUMMARY — Batch ${batch.batch_id}`);
  lines.push('');
  lines.push(`- **Status batch**: ${batch.status}`);
  lines.push(`- **Mulai**: ${batch.started_at || '-'}`);
  lines.push(`- **Selesai**: ${batch.finished_at || '-'}`);
  lines.push(`- **Window publikasi**: ${batch.window_from || '-'} s.d. ${batch.window_to || '-'}`);
  lines.push(`- **Sumber data**: ${options.source || '-'}${options.fixtures ? ` (${[].concat(options.fixtures).join(', ')})` : ''}`);
  lines.push(`- **Opsi**: re-audit=${options.reAudit ? 'ya' : 'tidak'}, all-unaudited=${options.allUnaudited ? 'ya' : 'tidak'}, LLM=${options.noLlm ? 'nonaktif' : (options.estimateOnly ? 'estimasi saja' : 'aktif')}${options.targetAgeDays ? `, target umur=${options.targetAgeDays}±${options.toleranceDays} hari` : ''}`);
  lines.push(`- **Artikel diaudit**: ${total} dari ${sites.length} situs`);
  lines.push(`- **Skor rata-rata**: ${fmtScore(avgScore)} / 100`);
  lines.push(`- **Total biaya LLM**: $${Number(batch.cost_usd || 0).toFixed(4)} (${usage.length} panggilan tercatat)`);
  lines.push('');

  // Skor & bucket
  lines.push('## 1. Ringkasan Skor & Action Bucket');
  lines.push('');
  lines.push(mdTable(
    ['Action Bucket', 'Jumlah', 'Persentase', 'Arti'],
    [
      ['CRITICAL FIX', buckets['CRITICAL FIX'], pctText(buckets['CRITICAL FIX'], total), 'Ada temuan critical (HTTP error, noindex, H1, artefak AI, link internal rusak, error rendering). Perbaiki segera.'],
      ['MERGE / CONSOLIDATE', buckets['MERGE / CONSOLIDATE'], pctText(buckets['MERGE / CONSOLIDATE'], total), 'Sisi lemah pasangan kanibal/duplikat. Gabungkan ke artikel kanonik lalu redirect/noindex.'],
      ['PRUNE / NOINDEX / REDIRECT', buckets['PRUNE / NOINDEX / REDIRECT'], pctText(buckets['PRUNE / NOINDEX / REDIRECT'], total), 'Thin content (< ambang kata) atau skor sangat rendah. Pertimbangkan hapus/noindex/redirect.'],
      ['OPTIMIZE / UPDATE', buckets['OPTIMIZE / UPDATE'], pctText(buckets['OPTIMIZE / UPDATE'], total), 'Perlu perbaikan on-page, konten, GEO, atau penguatan sebagai artikel kanonik.'],
      ['HEALTHY / KEEP', buckets['HEALTHY / KEEP'], pctText(buckets['HEALTHY / KEEP'], total), 'Skor >= 85 tanpa temuan high/critical. Pertahankan.'],
    ]
  ));
  lines.push('');

  const bands = {};
  for (const a of articles) {
    const b = scoreBand(a.totalScore);
    bands[b] = (bands[b] || 0) + 1;
  }
  lines.push(`**Distribusi skor**: ${Object.entries(bands).sort().map(([k, v]) => `${k}: ${v}`).join(' · ') || '-'}`);
  lines.push('');

  // Skor per area
  const areaRows = Object.keys(AREA_LABELS).map((area) => {
    const l1 = avg(articles.map((a) => a.scores?.detail?.[area]?.layer1));
    const l2 = avg(articles.map((a) => a.scores?.detail?.[area]?.layer2));
    const finalAvg = avg(articles.map((a) => a.scores?.areas?.[area]));
    const weight = articles[0]?.scores?.detail?.[area]?.weight;
    return [AREA_LABELS[area], weight !== undefined ? `${Math.round(weight * 100)}%` : '-', fmtScore(l1), l2 === null ? '-' : fmtScore(l2), fmtScore(finalAvg)];
  });
  lines.push('### Skor Rata-rata per Area');
  lines.push('');
  lines.push(mdTable(['Area', 'Bobot', 'Layer 1 (rules)', 'Layer 2 (LLM)', 'Skor akhir'], areaRows));
  lines.push('');

  // Per situs
  lines.push('## 2. Ringkasan per Situs');
  lines.push('');
  const siteRows = sites.map((siteId) => {
    const list = articles.filter((a) => a.siteId === siteId);
    const b = bucketStats(list);
    return [
      siteId, list.length, fmtScore(avg(list.map((a) => a.totalScore))),
      b['HEALTHY / KEEP'], b['OPTIMIZE / UPDATE'], b['MERGE / CONSOLIDATE'], b['PRUNE / NOINDEX / REDIRECT'], b['CRITICAL FIX'],
      list.filter((a) => a.llmStatus === 'ok').length,
    ];
  });
  lines.push(mdTable(['Situs', 'Artikel', 'Avg skor', 'Healthy', 'Optimize', 'Merge', 'Prune', 'Critical', 'LLM ok'], siteRows));
  const siteErrors = (stats.sites || []).filter((s) => s.error && s.status !== 'ok');
  if (siteErrors.length) {
    lines.push('');
    lines.push('**Catatan error per situs**:');
    for (const s of siteErrors) lines.push(`- ${s.siteId}: ${s.error}`);
  }
  lines.push('');

  // Prioritas
  lines.push(`## 3. Prioritas Perbaikan (${Math.min(Number(options.topPriorities || 10), total)})`);
  lines.push('');
  const priorityRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const notHealthy = articles
    .filter((a) => a.actionBucket !== 'HEALTHY / KEEP')
    .sort((a, b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || (a.totalScore ?? 0) - (b.totalScore ?? 0) || a.wpPostId - b.wpPostId);
  const topN = notHealthy.slice(0, Number(options.topPriorities || 10));
  if (!topN.length) {
    lines.push('Semua artikel di batch ini berstatus HEALTHY / KEEP.');
  } else {
    const rows = topN.map((a, i) => {
      const issue = (a.topIssues || [])[0]?.message || '-';
      const rec = (a.recommendations || [])[0]?.action || '-';
      const extra = a.canonicalTarget ? ` → kanonik #${a.canonicalTarget}` : '';
      return [i + 1, a.siteId, fmtScore(a.totalScore), `${a.actionBucket}${extra}`, a.priority || '-', `${a.title || '(tanpa judul)'} (#${a.wpPostId})`, issue, rec];
    });
    lines.push(mdTable(['#', 'Situs', 'Skor', 'Bucket', 'Prioritas', 'Artikel', 'Isu utama', 'Rekomendasi utama'], rows));
  }
  lines.push('');

  // Kanibalisasi & duplikasi
  lines.push('## 4. Kanibalisasi, Kemiripan & Duplikasi');
  lines.push('');
  if (!data.overlaps.length) {
    lines.push('Tidak ada pasangan artikel yang melewati ambang kemiripan minimal.');
  } else {
    const byKey = new Map(articles.map((a) => [`${a.siteId}:${a.wpPostId}`, a]));
    const rows = data.overlaps.map((p) => {
      const a = byKey.get(`${p.site_id}:${p.wp_post_id_a}`);
      const b = byKey.get(`${p.site_id}:${p.wp_post_id_b}`);
      let decision = '-';
      if (a && b) {
        if (a.actionBucket === 'MERGE / CONSOLIDATE' && a.canonicalTarget === b.wpPostId) decision = `#${a.wpPostId} → digabung ke #${b.wpPostId}`;
        else if (b.actionBucket === 'MERGE / CONSOLIDATE' && b.canonicalTarget === a.wpPostId) decision = `#${b.wpPostId} → digabung ke #${a.wpPostId}`;
        else decision = 'Pantau / bedakan target keyword';
      }
      return [
        p.site_id, `${p.wp_post_id_a} — ${a?.title || ''}`, `${p.wp_post_id_b} — ${b?.title || ''}`,
        `${(Number(p.overall) * 100).toFixed(1)}%`, p.kind, decision,
      ];
    });
    lines.push(mdTable(['Situs', 'Artikel A', 'Artikel B', 'Kemiripan', 'Jenis', 'Keputusan'], rows));
    lines.push('');
    lines.push('Ambang: kanibalisasi 55%, merge 62%, duplikat konten 80% (5-word shingle). Skor gabungan = 30% judul + 25% keyword + 15% slug + 20% shingle konten + 10% TF-IDF konten.');
  }
  lines.push('');

  // Taksonomi
  lines.push('## 5. Taksonomi WordPress');
  lines.push('');
  const taxGroups = groups.filter((g) => g.group_type === 'taxonomy_flag');
  if (!taxGroups.length) {
    lines.push('Tidak ada temuan taksonomi (kategori kosong/overweight, tag kosong/berlebih/duplikat, kategori tidak konsisten).');
  } else {
    lines.push(mdTable(['Situs', 'Jenis', 'Detail'], taxGroups.map((g) => [g.site_id || '-', g.group_label || g.group_key, parseJson(g.meta_json, {})?.detail || ''])));
  }
  lines.push('');

  // Rekonsiliasi generator
  lines.push('## 6. Rekonsiliasi Generator vs WordPress');
  lines.push('');
  const reconStatuses = {};
  for (const a of articles) {
    const st = a.reconciliation?.status || 'not_configured';
    reconStatuses[st] = (reconStatuses[st] || 0) + 1;
  }
  lines.push(`Status rekonsiliasi artikel: ${Object.entries(reconStatuses).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
  lines.push('');
  if (!recon.length) {
    lines.push('Tidak ada temuan rekonsiliasi (ghost/orphan/mismatch).');
  } else {
    lines.push(mdTable(
      ['Situs', 'Jenis', 'WP Post ID', 'Generator Article ID', 'Detail', 'URL'],
      recon.map((f) => [f.site_id, f.kind, f.wp_post_id ?? '-', f.generator_article_id ?? '-', f.detail || '', f.url || '']),
    ));
  }
  lines.push('');

  // Layer 2
  lines.push('## 7. Layer 2 (LLM Review)');
  lines.push('');
  const llmOk = articles.filter((a) => a.llmStatus === 'ok');
  const llmFailed = articles.filter((a) => a.llmStatus === 'failed');
  const llmSkipped = articles.filter((a) => a.llmStatus === 'skipped' || !a.llmStatus);
  const tokensIn = usage.reduce((s, u) => s + Number(u.prompt_tokens || 0), 0);
  const tokensOut = usage.reduce((s, u) => s + Number(u.output_tokens || 0), 0);
  lines.push(`- Artikel dengan review LLM valid: ${llmOk.length}; gagal: ${llmFailed.length}; dilewati: ${llmSkipped.length}`);
  lines.push(`- Token: ${tokensIn} input + ${tokensOut} output; estimasi biaya: $${Number(batch.cost_usd || 0).toFixed(4)}`);
  if (llmOk.length) {
    const dims = ['intent_fit', 'content_depth', 'eeat', 'geo_readiness', 'freshness', 'tone_language'];
    const rows = dims.map((d) => [d, fmtScore(avg(llmOk.map((a) => a.layer2?.data?.scores?.[d])))]);
    lines.push('');
    lines.push(mdTable(['Dimensi LLM', 'Rata-rata'], rows));
    const sugg = {};
    for (const a of llmOk) {
      const s = a.layer2?.data?.suggested_bucket || 'UNKNOWN';
      sugg[s] = (sugg[s] || 0) + 1;
    }
    lines.push('');
    lines.push(`Saran bucket dari LLM (bukan keputusan final): ${Object.entries(sugg).map(([k, v]) => `${k}=${v}`).join(' · ')}`);
  }
  if (llmFailed.length) {
    lines.push('');
    lines.push('**Kegagalan LLM** (audit tetap selesai dengan skor Layer 1):');
    for (const a of llmFailed.slice(0, 10)) lines.push(`- ${a.siteId} #${a.wpPostId}: ${a.layer2?.error || 'gagal'}`);
  }
  lines.push('');

  // Layer 3
  lines.push('## 8. Layer 3 (GSC / GA4) — Status Index & Peringkat');
  lines.push('');
  const perfCounts = {};
  for (const a of articles) perfCounts[a.performanceStatus || 'not_configured'] = (perfCounts[a.performanceStatus || 'not_configured'] || 0) + 1;
  lines.push(`Status performa: ${Object.entries(perfCounts).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
  lines.push('');

  const gscSummary = summarizeGscGroups(articles);
  lines.push('### 8.1 Pengelompokan Status Index (Google Search Console)');
  lines.push('');
  lines.push(mdTable(
    ['Kelompok GSC', 'Jumlah', 'Persentase', 'Arti & tindakan'],
    [
      [gscGroupLabel(GSC_GROUPS.INDEXED_TOP, topPositionMax), gscSummary.groups.indexed_top, pctText(gscSummary.groups.indexed_top, total), 'Terindex dan posisi rata-rata di ambang atas — pertahankan, pantau CTR.'],
      [gscGroupLabel(GSC_GROUPS.INDEXED_BOTTOM, topPositionMax), gscSummary.groups.indexed_bottom, pctText(gscSummary.groups.indexed_bottom, total), 'Terindex tetapi posisi di bawah ambang / belum ada impresi — kandidat regenerasi + ajukan index ulang.'],
      [gscGroupLabel(GSC_GROUPS.NOT_INDEXED, topPositionMax), gscSummary.groups.not_indexed, pctText(gscSummary.groups.not_indexed, total), 'Verdict URL Inspection FAIL/NEUTRAL — tulis ulang artikel, perbaiki kualitas, lalu ajukan index ulang.'],
      [gscGroupLabel(GSC_GROUPS.UNKNOWN, topPositionMax), gscSummary.groups.unknown, pctText(gscSummary.groups.unknown, total), 'GSC belum tersambung / inspeksi gagal — belum bisa dikelompokkan.'],
    ]
  ));
  lines.push('');
  const gscNotices = (stats.sites || [])
    .map((s) => s.performance?.gsc)
    .filter((g) => g && g.status !== 'ok')
    .map((g) => `${g.status}${g.reason ? ` (${g.reason})` : ''}${g.error ? ` — ${g.error}` : ''}`);
  if (gscNotices.length) {
    lines.push(`Catatan koneksi GSC: ${[...new Set(gscNotices)].join(' · ')}.`);
    lines.push('');
  }
  if (total > 0 && gscSummary.groups.unknown === total) {
    lines.push('Semua artikel belum diketahui status index-nya (Layer 3 dilewati/dry-run atau kredensial GSC belum tersambung). Isi `GSC_SITE_URL` + kredensial service account GSC lalu jalankan tanpa `--skip-performance`.');
    lines.push('');
  }
  const gscKnown = articles.filter((a) => a.gscGroup && a.gscGroup !== GSC_GROUPS.UNKNOWN);
  if (gscKnown.length) {
    const order = { indexed_top: 0, indexed_bottom: 1, not_indexed: 2, unknown: 3 };
    const knownSorted = gscKnown.slice().sort((a, b) => (order[a.gscGroup] ?? 9) - (order[b.gscGroup] ?? 9) || (a.gscPosition ?? 1e9) - (b.gscPosition ?? 1e9) || a.wpPostId - b.wpPostId);
    lines.push('### 8.2 Status Index per Artikel (dari GSC)');
    lines.push('');
    lines.push(mdTable(
      ['Situs', 'Artikel', 'Kelompok GSC', 'Verdict', 'Coverage state', 'Posisi', 'Klik', 'Impresi', 'CTR', 'Crawl terakhir'],
      knownSorted.map((a) => [
        a.siteId, `#${a.wpPostId} ${a.title || ''}`, a.gscGroupLabel, a.gsc?.verdict || '-', a.gsc?.coverageState || '-',
        a.gscPosition ?? '-', a.gscClicks ?? '-', a.gscImpressions ?? '-',
        a.gscCtr === null || a.gscCtr === undefined ? '-' : `${(Number(a.gscCtr) * 100).toFixed(2)}%`,
        a.gsc?.lastCrawlTime || '-',
      ])
    ));
    lines.push('');
  }

  lines.push('### 8.3 Antrean Regenerasi & Index Ulang');
  lines.push('');
  const regen = articles
    .filter((a) => a.regenerate)
    .sort((a, b) => (a.regenerateRank ?? 9) - (b.regenerateRank ?? 9) || (a.gscPosition ?? 1e9) - (b.gscPosition ?? 1e9) || (a.totalScore ?? 0) - (b.totalScore ?? 0) || a.wpPostId - b.wpPostId);
  lines.push(`Artikel yang perlu diregenerasi lalu diajukan index ulang: **${regen.length}** (tidak terindex: ${gscSummary.regenerate.notIndexed}, terindex bawah: ${gscSummary.regenerate.bottom}).`);
  lines.push('');
  if (regen.length) {
    lines.push(mdTable(
      ['#', 'Situs', 'Artikel', 'Kelompok GSC', 'Verdict / coverage', 'Posisi', 'Impresi', 'Skor', 'Alasan & tindakan'],
      regen.map((a, i) => [
        i + 1, a.siteId, `#${a.wpPostId} ${a.title || '(tanpa judul)'}`, a.gscGroupLabel,
        a.gsc?.coverageState || a.gsc?.verdict || '-', a.gscPosition ?? '-', a.gscImpressions ?? '-', fmtScore(a.totalScore),
        a.regenerateReason || '-',
      ])
    ));
    lines.push('');
    lines.push('Alur tindak lanjut: regenerasi konten (perbaiki isu di §3 + rekomendasi artikel) → publikasikan ulang → minta pengindeksan ulang lewat URL Inspection / sitemap → audit ulang (`--re-audit`) untuk memastikan status index berubah.');
  } else {
    lines.push('Tidak ada artikel dalam antrean regenerasi (belum ada data GSC atau semua artikel terindex di posisi atas).');
  }
  lines.push('');
  lines.push('Pengelompokan memakai URL Inspection API (`verdict`/`coverageState`) + Search Analytics (posisi, impresi, klik) dengan ambang `performance.topPositionMax` dan `performance.minImpressions`. Tanpa kredensial GSC/GA4, Layer 3 berstatus `not_connected`, semua artikel `unknown`, dan skor audit tidak terpengaruh.');
  lines.push('');

  lines.push('## 9. Catatan');
  lines.push('');
  lines.push('- Sistem ini **read-only** terhadap WordPress dan database generator; tidak ada perubahan otomatis yang diterapkan.');
  lines.push('- Deteksi orphan (`no_orphan_page`) dihitung dari link internal antar artikel dalam batch yang sama, bukan seluruh arsip situs.');
  lines.push('- Keputusan bucket final memakai aturan deterministik (Layer 1 + skor + aturan merge). `suggested_bucket` dari LLM hanya referensi.');
  lines.push('- Semua temuan ada di `articles_audit.json` dan `articles_audit.csv`; umpan balik generator ada di `GENERATOR_FEEDBACK.md`.');
  lines.push('');
  return lines.join('\n');
}

// ---------- GENERATOR_FEEDBACK.md ----------

function buildGeneratorFeedbackMarkdown({ data, articles }) {
  const { batch } = data;
  const lines = [];
  lines.push(`# GENERATOR FEEDBACK — Batch ${batch.batch_id}`);
  lines.push('');
  lines.push(`Dibuat: ${nowIso()} · Artikel: ${articles.length}`);
  lines.push('');
  lines.push('Dokumen ini merangkum pola kegagalan artikel hasil generator untuk umpan balik perbaikan prompt/template/pipeline generator.');
  lines.push('');

  // Kelompokkan berdasarkan generator + prompt version + model.
  const groups = new Map();
  for (const a of articles) {
    const g = a.generator || {};
    const key = [g.generator || a.sourceLabel || 'unknown', g.promptVersion || 'unknown', g.aiModel || 'unknown'].join(' | ');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const multiSite = new Set(articles.map((a) => a.siteId)).size > 1;
  const allRecs = [];

  for (const [key, list] of groups) {
    const [generator, promptVersion, aiModel] = key.split(' | ');
    const total = list.length;
    const buckets = bucketStats(list);
    lines.push(`## Generator: ${generator}`);
    lines.push('');
    lines.push(`- **Prompt version**: ${promptVersion}`);
    lines.push(`- **Model AI**: ${aiModel}`);
    lines.push(`- **Situs**: ${[...new Set(list.map((a) => a.siteId))].join(', ')}`);
    lines.push(`- **Artikel**: ${total} · **Skor rata-rata**: ${fmtScore(avg(list.map((a) => a.totalScore)))}`);
    lines.push(`- **Bucket**: ${BUCKET_ORDER.map((b) => `${b} ${buckets[b] || 0}`).join(' · ')}`);
    lines.push('');

    // Failing checks
    const checkAgg = new Map();
    for (const a of list) {
      const checks = a.layer1?.checks || [];
      for (const c of checks) {
        if (!c.applicable) continue;
        if (!checkAgg.has(c.id)) {
          checkAgg.set(c.id, {
            id: c.id, label: c.label, component: c.component, severity: c.severity, critical: c.critical,
            weight: c.weight, recommendation: c.recommendation, applicable: 0, failed: 0, failedArticles: [],
          });
        }
        const agg = checkAgg.get(c.id);
        agg.applicable++;
        if (c.passed === false) {
          agg.failed++;
          agg.failedArticles.push(a.wpPostId);
        }
      }
    }
    const failing = [...checkAgg.values()]
      .filter((c) => c.failed > 0)
      .sort((x, y) => (y.failed * y.weight) - (x.failed * x.weight) || y.failed - x.failed || x.id.localeCompare(y.id));

    lines.push('### Check Layer 1 yang Gagal (urut dampak = jumlah gagal × bobot)');
    lines.push('');
    if (!failing.length) {
      lines.push('Tidak ada check Layer 1 yang gagal untuk kelompok ini.');
    } else {
      lines.push(mdTable(
        ['Check ID', 'Label', 'Area', 'Severity', 'Gagal', '% gagal', 'Bobot hilang', 'Rekomendasi perbaikan'],
        failing.map((c) => [
          c.id, c.label, c.component, c.critical ? 'critical' : c.severity, `${c.failed}/${c.applicable}`,
          pctText(c.failed, c.applicable), round(c.failed * c.weight, 1), c.recommendation || '',
        ]),
      ));
      lines.push('');
      lines.push('**Rekomendasi untuk tim generator (prioritas tertinggi):**');
      for (const c of failing.slice(0, 7)) {
        lines.push(`${failing.indexOf(c) + 1}. **${c.id}** (${c.failed} artikel gagal) — ${c.recommendation || c.label}`);
      }
      for (const c of failing.slice(0, 5)) {
        allRecs.push({ key: `${generator} / ${promptVersion}`, id: c.id, failed: c.failed, total, impact: c.failed * c.weight, weight: c.weight, recommendation: c.recommendation });
      }
    }
    lines.push('');

    // LLM feedback
    const llmOk = list.filter((a) => a.layer2?.status === 'ok' && a.layer2?.data);
    if (llmOk.length) {
      const dimCounts = new Map();
      const dimScores = new Map();
      for (const a of llmOk) {
        for (const [dim, val] of Object.entries(a.layer2.data.scores || {})) {
          dimScores.set(dim, [...(dimScores.get(dim) || []), Number(val)]);
        }
        for (const issue of a.layer2.data.issues || []) {
          if (!dimCounts.has(issue.dimension)) dimCounts.set(issue.dimension, { high: 0, medium: 0, low: 0 });
          dimCounts.get(issue.dimension)[issue.severity] = (dimCounts.get(issue.dimension)[issue.severity] || 0) + 1;
        }
      }
      lines.push('### Sinyal Layer 2 (LLM)');
      lines.push('');
      lines.push(mdTable(
        ['Dimensi', 'Rata-rata skor', 'Isu high', 'Isu medium', 'Isu low'],
        [...dimScores.entries()].map(([dim, vals]) => {
          const c = dimCounts.get(dim) || {};
          return [dim, fmtScore(avg(vals)), c.high || 0, c.medium || 0, c.low || 0];
        }),
      ));
      const topRecs = [];
      for (const a of llmOk) {
        for (const rec of a.layer2.data.recommendations || []) {
          const keyRec = rec.action.toLowerCase().replace(/\s+/g, ' ').trim();
          if (!topRecs.some((r) => r.key === keyRec)) topRecs.push({ key: keyRec, ...rec, count: 1 });
        }
      }
      if (topRecs.length) {
        lines.push('');
        lines.push('Contoh rekomendasi spesifik dari LLM (unik, lintas artikel):');
        for (const r of topRecs.slice(0, 5)) lines.push(`- [${r.priority}/${r.effort}/${r.area}] ${r.action}`);
      }
      lines.push('');
    } else {
      lines.push('### Sinyal Layer 2 (LLM)');
      lines.push('');
      lines.push('Layer 2 tidak aktif atau tidak menghasilkan review valid pada batch ini (mode `--no-llm` atau LLM gagal).');
      lines.push('');
    }

    // Rekonsiliasi & klaster
    const recon = {};
    for (const a of list) {
      const k = a.reconciliation?.status || 'not_configured';
      recon[k] = (recon[k] || 0) + 1;
    }
    const merges = list.filter((a) => a.actionBucket === 'MERGE / CONSOLIDATE').length;
    const cannibal = list.filter((a) => a.overlapMax >= 0.55).length;
    lines.push('### Rekonsiliasi & Struktur');
    lines.push('');
    lines.push(`- Status rekonsiliasi: ${Object.entries(recon).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    lines.push(`- Artikel terindikasi kanibal/duplikat (kemiripan >= 55%): ${cannibal}; diputuskan MERGE: ${merges}`);
    const taxFlags = list.filter((a) => (a.layer3?.taxonomyFlags || []).length > 0).length;
    if (taxFlags) lines.push(`- Artikel dengan flag taksonomi (kategori default, tag kosong/berlebih): ${taxFlags}`);
    const ghost = (data.recon || []).filter((f) => f.kind === 'ghost_in_generator');
    if (ghost.length) {
      lines.push(`- **Ghost di generator** (published tanpa post WP valid): ${ghost.length} baris`);
      for (const g of ghost.slice(0, 10)) lines.push(`  - generator article #${g.generator_article_id ?? '-'} → wp_post_id ${g.wp_post_id ?? '-'}: ${g.detail}`);
    }
    const orphan = (data.recon || []).filter((f) => f.kind === 'orphan_in_wordpress');
    if (orphan.length) lines.push(`- **Orphan di WordPress** (live tanpa catatan generator): ${orphan.slice(0, 10).map((o) => `wp #${o.wp_post_id}`).join(', ')}`);
    const mismatch = (data.recon || []).filter((f) => f.kind === 'mismatch');
    if (mismatch.length) lines.push(`- **Mismatch**: ${mismatch.length} temuan (lihat AUDIT_SUMMARY.md bagian 6)`);
    lines.push('');

    // Antrean regenerasi & index ulang (GSC)
    const gscAgg = summarizeGscGroups(list);
    const regenList = list
      .filter((a) => a.regenerate)
      .sort((a, b) => (a.regenerateRank ?? 9) - (b.regenerateRank ?? 9) || (a.totalScore ?? 0) - (b.totalScore ?? 0) || a.wpPostId - b.wpPostId);
    lines.push('### Antrean Regenerasi & Index Ulang (GSC)');
    lines.push('');
    lines.push(`- Kelompok GSC: ${GSC_GROUP_ORDER.map((g) => `${g}=${gscAgg.groups[g] || 0}`).join(' · ')}`);
    if (!regenList.length) {
      lines.push('- Tidak ada artikel yang masuk antrean regenerasi (atau data GSC belum tersedia pada batch ini).');
    } else {
      lines.push(`- Perlu diregenerasi lalu diajukan index ulang: **${regenList.length}** artikel (tidak terindex: ${gscAgg.regenerate.notIndexed}, terindex bawah: ${gscAgg.regenerate.bottom})`);
      for (const a of regenList.slice(0, 15)) {
        lines.push(`  - #${a.wpPostId} — ${a.title || '(tanpa judul)'} [${a.gscGroupLabel}${a.gscPosition !== null && a.gscPosition !== undefined ? `, posisi ${a.gscPosition}` : ''}] ${a.regenerateReason || ''}`);
      }
      if (regenList.length > 15) lines.push(`  - … dan ${regenList.length - 15} artikel lainnya (lihat AUDIT_SUMMARY.md §8.3)`);
    }
    lines.push('');
  }

  lines.push('## Ringkasan Lintas Generator');
  lines.push('');
  if (!allRecs.length) {
    lines.push('Tidak ada check Layer 1 yang gagal.');
  } else {
    allRecs.sort((a, b) => b.impact - a.impact);
    lines.push(mdTable(
      ['Generator / Prompt', 'Check', 'Gagal', 'Dampak (gagal × bobot)', 'Rekomendasi'],
      allRecs.slice(0, 10).map((r) => [r.key, r.id, `${r.failed}/${r.total}`, round(r.impact, 1), r.recommendation || '']),
    ));
  }
  lines.push('');
  const allGsc = summarizeGscGroups(articles);
  const allRegen = articles.filter((a) => a.regenerate);
  lines.push(`Antrean regenerasi lintas generator: **${allRegen.length}** artikel (tidak terindex: ${allGsc.regenerate.notIndexed}, terindex bawah: ${allGsc.regenerate.bottom}); kelompok GSC: ${GSC_GROUP_ORDER.map((g) => `${g}=${allGsc.groups[g] || 0}`).join(' · ')}.`);
  lines.push('');
  return lines.join('\n');
}

// ---------- CSV ----------

function buildCsv(articles) {
  const headers = [
    'batch_id', 'site_id', 'wp_post_id', 'url', 'title', 'keyword', 'published_at',
    'cohort_week', 'cohort_month', 'intent', 'cluster_id', 'cluster_label', 'word_count',
    'total_score', 'technical_score', 'onpage_score', 'content_score', 'geo_score', 'cluster_score',
    'action_bucket', 'priority', 'effort', 'overlap_max', 'overlap_kind', 'canonical_target',
    'critical_failed', 'failed_checks', 'llm_status', 'performance_status',
    'gsc_group', 'gsc_group_label', 'index_status', 'gsc_position', 'gsc_clicks', 'gsc_impressions',
    'regenerate', 'regenerate_reason', 'reconciliation_status',
    'top_issues', 'top_recommendations',
  ];
  const rows = articles.map((a) => {
    const areas = a.scores?.areas || {};
    return [
      a.batchId, a.siteId, a.wpPostId, a.url, a.title, a.keyword, a.publishedAt,
      a.cohortWeek, a.cohortMonth, a.intent, a.clusterId, a.clusterLabel, a.wordCount,
      fmtScore(a.totalScore), fmtScore(areas.technical), fmtScore(areas.onPage), fmtScore(areas.content), fmtScore(areas.geo), fmtScore(areas.cluster),
      a.actionBucket, a.priority, a.effort, a.overlapMax, a.overlapKind, a.canonicalTarget ?? '',
      a.layer1?.summary?.criticalFailed ?? 0,
      (a.layer1?.failedChecks || []).map((c) => c.id).join('; '),
      a.llmStatus, a.performanceStatus,
      a.gscGroup || 'unknown', a.gscGroupLabel || '', a.indexStatus || 'unknown',
      a.gscPosition ?? '', a.gscClicks ?? '', a.gscImpressions ?? '',
      a.regenerate ? 'true' : 'false', a.regenerateReason || '',
      a.reconciliation?.status || '',
      (a.topIssues || []).slice(0, 3).map((i) => i.message).join(' | '),
      (a.recommendations || []).slice(0, 3).map((r) => r.action).join(' | '),
    ].map(csvCell).join(',');
  });
  return `\uFEFF${[headers.join(','), ...rows].join('\r\n')}\r\n`;
}

// ---------- Tulis laporan ----------

function writeReports({ batchId, db, config = {}, reportsRoot = 'reports' } = {}) {
  const data = loadBatchData(db, batchId);
  const articles = buildArticleRecords(data);
  const root = resolveFromRoot(reportsRoot);
  const outDir = path.join(root, batchId);
  fs.mkdirSync(outDir, { recursive: true });

  const options = parseJson(data.batch.options_json, {});
  const generatedAt = nowIso();

  const jsonPayload = {
    batch: {
      batchId: data.batch.batch_id,
      status: data.batch.status,
      startedAt: data.batch.started_at,
      finishedAt: data.batch.finished_at,
      windowFrom: data.batch.window_from,
      windowTo: data.batch.window_to,
      options: { ...options, topPriorities: undefined },
      stats: parseJson(data.batch.stats_json, {}),
      costUsd: Number(data.batch.cost_usd || 0),
    },
    generatedAt,
    configVersion: config.version || null,
    weights: config.weights || {},
    thresholdsSummary: config.thresholds || {},
    totals: {
      articles: articles.length,
      buckets: bucketStats(articles),
      avgScore: avg(articles.map((a) => a.totalScore)),
      gsc: summarizeGscGroups(articles),
    },
    overlaps: data.overlaps,
    reconciliationFindings: data.recon,
    groups: data.groups,
    llmUsage: data.usage,
    articles,
  };

  const files = {
    summary: path.join(outDir, 'AUDIT_SUMMARY.md'),
    json: path.join(outDir, 'articles_audit.json'),
    csv: path.join(outDir, 'articles_audit.csv'),
    generatorFeedback: path.join(outDir, 'GENERATOR_FEEDBACK.md'),
  };
  const topPositionMax = Number.isFinite(Number(config.performance?.topPositionMax)) ? Number(config.performance.topPositionMax) : 10;
  fs.writeFileSync(files.summary, buildSummaryMarkdown({ data, articles, topPositionMax }), 'utf8');
  fs.writeFileSync(files.json, `${JSON.stringify(jsonPayload, null, 2)}\n`, 'utf8');
  fs.writeFileSync(files.csv, buildCsv(articles), 'utf8');
  fs.writeFileSync(files.generatorFeedback, buildGeneratorFeedbackMarkdown({ data, articles }), 'utf8');
  return { outDir, files, articlesCount: articles.length, totals: jsonPayload.totals };
}

module.exports = {
  writeReports, loadBatchData, buildArticleRecords, buildSummaryMarkdown, buildGeneratorFeedbackMarkdown,
  buildCsv, bucketStats, BUCKET_ORDER, AREA_LABELS,
};
