'use strict';

const fs = require('fs');
const { Client } = require('pg');
const { hostOf, safeJsonParse } = require('../lib/util');

// Integrasi rekonsiliasi generator (opsional, READ-ONLY).
// Dua sumber data:
//   1) Postgres generator via GENERATOR_DATABASE_URL (hanya SELECT, session read-only)
//   2) File JSON hasil ekspor (GENERATOR_EXPORT_FILE / site.generatorExportFile)

function normalizeGeneratorRow(row, sourceLabel = 'export') {
  if (!row || typeof row !== 'object') return null;
  const wpPostId = row.wp_post_id ?? row.wpPostId ?? null;
  return {
    generatorArticleId: row.id ?? row.generator_article_id ?? row.generatorArticleId ?? null,
    websiteId: row.website_id ?? row.websiteId ?? null,
    websiteUrl: row.website_url ?? row.websiteUrl ?? '',
    wpPostId: wpPostId === null || wpPostId === '' ? null : Number(wpPostId),
    wpLink: row.wp_link ?? row.wpLink ?? '',
    keyword: row.keyword || '',
    title: row.title || '',
    metaTitle: row.meta_title ?? row.metaTitle ?? '',
    metaDescription: row.meta_description ?? row.metaDescription ?? '',
    slug: row.slug || '',
    status: String(row.status || '').toLowerCase(),
    promptVersion: row.prompt_version ?? row.promptVersion ?? '',
    aiModel: row.ai_model ?? row.aiModel ?? '',
    contentFp: row.content_fp ?? null,
    needsRefresh: row.needs_refresh ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    source: row.source || sourceLabel,
  };
}

function rowsFromExport(file) {
  if (!file || !fs.existsSync(file)) return null;
  const parsed = safeJsonParse(fs.readFileSync(file, 'utf8'), null);
  if (!parsed) return null;
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.articles)) return parsed.articles;
  if (parsed.articlesBySite && typeof parsed.articlesBySite === 'object') return parsed;
  return null;
}

function exportRowsForSite(data, site) {
  if (!data) return [];
  if (Array.isArray(data)) {
    const hasSiteInfo = data.some((r) => r && (r.site_id || r.siteId || r.website_url || r.websiteUrl));
    if (!hasSiteInfo) return data;
    return data.filter((r) => {
      const sid = r.site_id ?? r.siteId;
      if (sid) return sid === site.id;
      const host = hostOf(r.website_url || r.websiteUrl || r.wp_link || r.wpLink || '');
      return host && host === site.host;
    });
  }
  if (data.articlesBySite) {
    return Array.isArray(data.articlesBySite[site.id]) ? data.articlesBySite[site.id] : [];
  }
  return [];
}

// Baca baris generator untuk satu situs. Tidak pernah melempar error.
async function loadGeneratorRows({ site, exportFile = null, logger = null, ClientImpl = Client } = {}) {
  const file = exportFile || site.generatorExportFile || '';
  // 1) File ekspor (prioritas bila ada karena tidak butuh koneksi).
  if (file) {
    try {
      const data = rowsFromExport(file);
      if (data === null) return { available: false, source: 'export', rows: [], error: `File ekspor generator tidak valid: ${file}` };
      const rows = exportRowsForSite(data, site).map((r) => normalizeGeneratorRow(r, 'export')).filter(Boolean);
      return { available: true, source: 'export', rows, error: null };
    } catch (err) {
      return { available: false, source: 'export', rows: [], error: `Gagal membaca file ekspor generator: ${err.message}` };
    }
  }

  // 2) Postgres read-only.
  const url = site.generatorDbUrl || '';
  if (!url) return { available: false, source: 'none', rows: [], error: null };

  let client = null;
  try {
    client = new ClientImpl({
      connectionString: url,
      connectionTimeoutMillis: 10000,
      options: '-c statement_timeout=15000 -c default_transaction_read_only=on',
    });
    await client.connect();
    let websites = [];
    if (Array.isArray(site.generatorDbWebsiteIds) && site.generatorDbWebsiteIds.length) {
      const ids = site.generatorDbWebsiteIds.map(String);
      const res = await client.query('SELECT id::text AS id, url FROM websites WHERE id::text = ANY($1::text[])', [ids]);
      websites = res.rows;
    } else {
      const res = await client.query('SELECT id::text AS id, url FROM websites');
      websites = res.rows.filter((w) => hostOf(w.url) === site.host);
    }
    if (!websites.length) {
      return { available: true, source: 'db', rows: [], error: 'Situs tidak ditemukan di tabel websites generator' };
    }
    const ids = websites.map((w) => String(w.id));
    const urlById = new Map(websites.map((w) => [String(w.id), w.url]));
    let res;
    try {
      res = await client.query(
        `SELECT id, website_id::text AS website_id, keyword, title, meta_title, meta_description, slug, status,
                wp_post_id, wp_link, created_at, updated_at
           FROM articles WHERE website_id::text = ANY($1::text[])`,
        [ids]
      );
    } catch (colErr) {
      // Fallback bila kolom meta_* tidak ada di versi skema lama.
      res = await client.query(
        `SELECT id, website_id::text AS website_id, keyword, title, slug, status,
                wp_post_id, wp_link, created_at, updated_at
           FROM articles WHERE website_id::text = ANY($1::text[])`,
        [ids]
      );
    }
    const rows = res.rows.map((r) => normalizeGeneratorRow({ ...r, website_url: urlById.get(String(r.website_id)) || '' }, 'db')).filter(Boolean);
    return { available: true, source: 'db', rows, error: null };
  } catch (err) {
    if (logger) logger.warn(`Rekonsiliasi generator (${site.id}) gagal: ${err.message}`);
    return { available: false, source: 'db', rows: [], error: `Koneksi database generator gagal: ${err.message}` };
  } finally {
    if (client) {
      try { await client.end(); } catch { /* ignore */ }
    }
  }
}

module.exports = { loadGeneratorRows, normalizeGeneratorRow, rowsFromExport, exportRowsForSite };
