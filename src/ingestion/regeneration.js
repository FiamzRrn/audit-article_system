'use strict';

const { Client } = require('pg');

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function parseIdentifier(value, label) {
  const parts = String(value || '').trim().split('.').map((v) => v.trim());
  if (!parts.length || parts.length > 2 || parts.some((v) => !IDENTIFIER.test(v))) {
    throw new Error(`${label} tidak valid`);
  }
  return parts.map((v) => `"${v}"`).join('.');
}

function normalizeRegenerationConfig(site) {
  const raw = site?.raw?.regeneration || site?.regeneration || {};
  if (!raw.enabled) throw new Error('Regenerasi database belum diaktifkan untuk situs ini');
  const table = parseIdentifier(raw.table || raw.articleTable, 'Tabel artikel generator');
  const wpPostIdColumn = parseIdentifier(raw.wpPostIdColumn, 'Kolom wp_post_id generator');
  const statusColumn = parseIdentifier(raw.statusColumn, 'Kolom status generator');
  const pendingStatus = String(raw.pendingStatus || 'regeneration_pending').trim();
  if (!pendingStatus) throw new Error('Nilai status antrean regenerasi wajib diisi');
  const reasonColumn = raw.reasonColumn ? parseIdentifier(raw.reasonColumn, 'Kolom alasan generator') : null;
  const requestedAtColumn = raw.requestedAtColumn ? parseIdentifier(raw.requestedAtColumn, 'Kolom waktu regenerasi') : null;
  return { table, wpPostIdColumn, statusColumn, pendingStatus, reasonColumn, requestedAtColumn };
}

async function queueArticleRegeneration({ site, wpPostId, reason = '' }) {
  if (!site?.generatorDbUrl) throw new Error('GENERATOR_DATABASE_URL belum dikonfigurasi untuk situs ini');
  const cfg = normalizeRegenerationConfig(site);
  const setParts = [`${cfg.statusColumn} = $1`];
  const values = [cfg.pendingStatus];
  let nextParam = values.length + 1;
  if (cfg.reasonColumn) {
    setParts.push(`${cfg.reasonColumn} = $${nextParam}`);
    values.push(String(reason || '').trim().slice(0, 2000));
    nextParam++;
  }
  if (cfg.requestedAtColumn) {
    setParts.push(`${cfg.requestedAtColumn} = NOW()`);
  }
  values.push(Number(wpPostId));
  const whereParam = nextParam;
  const client = new Client({ connectionString: site.generatorDbUrl });
  try {
    await client.connect();
    const result = await client.query(
      `UPDATE ${cfg.table} SET ${setParts.join(', ')} WHERE ${cfg.wpPostIdColumn} = $${whereParam} RETURNING ${cfg.wpPostIdColumn}`,
      values
    );
    if (!result.rows.length) throw new Error(`Artikel WP #${wpPostId} tidak ditemukan di database generator`);
    return { queued: true, wpPostId: Number(wpPostId), pendingStatus: cfg.pendingStatus };
  } finally {
    await client.end().catch(() => {});
  }
}

module.exports = { normalizeRegenerationConfig, queueArticleRegeneration };
