'use strict';

const { slugify } = require('../lib/util');

// Rekonsiliasi tiga arah: WordPress (post yang di-fetch di window) vs database generator.
// Jenis temuan:
//   ghost_in_generator   : generator mencatat status published, tetapi post tidak ada / 404 / tidak publish di WP
//   orphan_in_wordpress  : artikel live di WP, tetapi tidak ada baris generator yang cocok
//   mismatch             : baris generator ada, tetapi slug/status tidak sinkron (atau duplikat)
//   matched              : sinkron

const FINDING_LABELS = {
  ghost_in_generator: 'Ghost di generator (published tanpa post WP yang valid)',
  orphan_in_wordpress: 'Orphan di WordPress (live tanpa catatan generator)',
  mismatch: 'Mismatch data generator vs WordPress',
  matched: 'Sinkron',
};

function normalizeWpId(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function reconcileSite({ site, wpArticles = [], generator, getPost = null, logger = null } = {}) {
  const sourceStatus = generator && generator.available ? 'ok' : (generator && generator.error ? 'error' : 'not_configured');
  const out = {
    status: sourceStatus,
    source: generator?.source || 'none',
    error: generator?.error || null,
    findings: [],
    byWpPostId: {},
    summary: { matched: 0, mismatch: 0, ghost_in_generator: 0, orphan_in_wordpress: 0, outsideWindow: 0 },
  };
  if (sourceStatus !== 'ok') {
    for (const wp of wpArticles) {
      out.byWpPostId[wp.wpPostId] = { status: sourceStatus, kinds: [], generatorArticleId: null, detail: generator?.error || null };
    }
    return out;
  }

  const rows = (generator.rows || []).map((r) => ({ ...r, wpPostId: normalizeWpId(r.wpPostId) }));
  const byWpId = new Map();
  const bySlug = new Map();
  for (const row of rows) {
    if (row.wpPostId !== null) {
      if (!byWpId.has(row.wpPostId)) byWpId.set(row.wpPostId, []);
      byWpId.get(row.wpPostId).push(row);
    }
    if (row.slug) {
      const key = slugify(row.slug);
      if (!bySlug.has(key)) bySlug.set(key, []);
      bySlug.get(key).push(row);
    }
  }

  const wpIdSet = new Set(wpArticles.map((a) => a.wpPostId));

  // 1) Evaluasi setiap artikel WP di window.
  for (const wp of wpArticles) {
    const wpSlugKey = slugify(wp.slug || '');
    const direct = byWpId.get(wp.wpPostId) || [];
    const kinds = [];
    const details = [];
    let generatorArticleId = null;

    if (direct.length === 0) {
      const slugRows = (bySlug.get(wpSlugKey) || []).filter((r) => r.wpPostId === null || r.wpPostId !== wp.wpPostId);
      if (slugRows.length) {
        generatorArticleId = slugRows[0].generatorArticleId;
        kinds.push('mismatch');
        details.push(`Generator punya baris dengan slug sama tetapi wp_post_id ${slugRows[0].wpPostId === null ? 'kosong' : slugRows[0].wpPostId} (WP: ${wp.wpPostId})`);
      } else {
        kinds.push('orphan_in_wordpress');
        details.push('Artikel live di WordPress tetapi tidak ada baris yang cocok di database generator');
      }
    } else {
      const row = direct[0];
      generatorArticleId = row.generatorArticleId;
      if (direct.length > 1) {
        kinds.push('mismatch');
        details.push(`${direct.length} baris generator menunjuk wp_post_id yang sama (id: ${direct.map((r) => r.generatorArticleId).join(', ')})`);
      }
      if (row.slug && wpSlugKey && slugify(row.slug) !== wpSlugKey) {
        kinds.push('mismatch');
        details.push(`Slug generator '${row.slug}' berbeda dengan slug WordPress '${wp.slug}'`);
      }
      if (row.status && !['published', 'publish'].includes(row.status)) {
        kinds.push('mismatch');
        details.push(`Status generator '${row.status}' padahal artikel sudah publish di WordPress`);
      }
    }

    if (!kinds.length) {
      const row = direct[0];
      out.byWpPostId[wp.wpPostId] = {
        status: 'matched',
        kinds: [],
        generatorArticleId: row.generatorArticleId,
        detail: null,
        keyword: row.keyword || '',
        promptVersion: row.promptVersion || site.promptVersion || '',
        aiModel: row.aiModel || site.aiModel || '',
        generatorStatus: row.status || '',
        title: row.title || '',
      };
      out.summary.matched++;
      continue;
    }

    const uniqueKinds = [...new Set(kinds)];
    const detail = details.join('; ');
    const row = direct[0] || null;
    out.byWpPostId[wp.wpPostId] = {
      status: 'finding',
      kinds: uniqueKinds,
      generatorArticleId,
      detail,
      keyword: row?.keyword || '',
      promptVersion: row?.promptVersion || site.promptVersion || '',
      aiModel: row?.aiModel || site.aiModel || '',
      generatorStatus: row?.status || '',
      title: row?.title || '',
    };
    for (const kind of uniqueKinds) {
      out.summary[kind] = (out.summary[kind] || 0) + 1;
      out.findings.push({
        wpPostId: wp.wpPostId,
        generatorArticleId,
        kind,
        detail,
        url: wp.url || '',
        slug: wp.slug || '',
      });
    }
  }

  // 2) Ghost: baris generator published yang tidak terpetakan ke artikel WP di window.
  for (const row of rows) {
    const isPublished = ['published', 'publish'].includes(row.status);
    if (!isPublished) continue;
    if (row.wpPostId !== null && wpIdSet.has(row.wpPostId)) continue; // sudah dievaluasi di atas

    let reason = '';
    if (row.wpPostId === null) {
      reason = 'Generator mencatat published tetapi wp_post_id kosong';
    } else if (typeof getPost === 'function') {
      let check;
      try {
        check = await getPost(row.wpPostId);
      } catch (err) {
        check = { ok: false, missing: false, status: 0, message: err.message };
      }
      if (check && check.ok && check.post) {
        const st = String(check.post.status || '').toLowerCase();
        if (['publish', 'future', 'private', 'draft', 'pending'].includes(st) && st === 'publish') {
          // Post publish tetapi di luar window yang di-fetch: bukan ghost.
          out.summary.outsideWindow++;
          continue;
        }
        if (st !== 'publish') {
          reason = `Generator mencatat published (wp_post_id ${row.wpPostId}) tetapi status di WordPress '${st}'`;
        }
      } else if (check && check.missing) {
        reason = `Generator mencatat published (wp_post_id ${row.wpPostId}) tetapi post tidak ditemukan di WordPress (404)`;
      } else {
        reason = `Generator mencatat published (wp_post_id ${row.wpPostId}) tetapi verifikasi ke WordPress gagal: ${check?.message || 'tidak diketahui'}`;
      }
      if (!reason) continue;
    } else {
      reason = `Generator mencatat published (wp_post_id ${row.wpPostId}) tetapi tidak ada di daftar post WordPress`;
    }

    // Hindari duplikasi dengan temuan mismatch/orphan untuk wp_post_id yang sama.
    const dup = out.findings.some((f) => f.kind === 'ghost_in_generator' && f.generatorArticleId === row.generatorArticleId && f.wpPostId === row.wpPostId);
    if (dup) continue;
    out.summary.ghost_in_generator++;
    out.findings.push({
      wpPostId: row.wpPostId,
      generatorArticleId: row.generatorArticleId,
      kind: 'ghost_in_generator',
      detail: reason,
      url: row.wpLink || '',
      slug: row.slug || '',
      keyword: row.keyword || '',
      title: row.title || '',
      promptVersion: row.promptVersion || site.promptVersion || '',
      aiModel: row.aiModel || site.aiModel || '',
      generatorStatus: row.status || '',
    });
    if (logger) logger.warn(`[${site.id}] Ghost di generator: article #${row.generatorArticleId} wp_post_id=${row.wpPostId}`);
  }

  return out;
}

module.exports = { reconcileSite, FINDING_LABELS };
