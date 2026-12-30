'use strict';

// Klasifikasi status index & peringkat GSC per artikel.
// Tujuan utama sistem: memisahkan artikel menjadi
//   1) terindex & berada di posisi atas (≤ topPositionMax),
//   2) terindex tetapi di bawah (posisi > topPositionMax / belum ada impresi),
//   3) tidak terindex,
//   4) belum diketahui (GSC belum tersambung / inspeksi gagal).
// Artikel pada kelompok (2) dan (3) masuk antrean regenerasi.

const { round } = require('../lib/util');

const GSC_GROUPS = {
  INDEXED_TOP: 'indexed_top',
  INDEXED_BOTTOM: 'indexed_bottom',
  NOT_INDEXED: 'not_indexed',
  UNKNOWN: 'unknown',
};

// Urutan tampilan: dari yang sehat ke yang bermasalah, lalu yang belum diketahui.
const GSC_GROUP_ORDER = [
  GSC_GROUPS.INDEXED_TOP, GSC_GROUPS.INDEXED_BOTTOM, GSC_GROUPS.NOT_INDEXED, GSC_GROUPS.UNKNOWN,
];

const INDEX_STATUS = {
  INDEXED: 'indexed',
  NOT_INDEXED: 'not_indexed',
  UNKNOWN: 'unknown',
};

// Label default (topPositionMax = 10). Untuk ambang lain pakai gscGroupLabel(group, topPositionMax).
const GSC_GROUP_LABELS = {
  indexed_top: 'Terindex — Atas (posisi ≤ 10)',
  indexed_bottom: 'Terindex — Bawah (posisi > 10 / tanpa impresi)',
  not_indexed: 'Tidak Terindex',
  unknown: 'Belum diketahui (GSC belum tersambung)',
};

const GSC_GROUP_SHORT = {
  indexed_top: 'Atas',
  indexed_bottom: 'Bawah',
  not_indexed: 'Tidak terindex',
  unknown: 'Belum diketahui',
};

function gscGroupLabel(group, topPositionMax) {
  const max = Number.isFinite(Number(topPositionMax)) ? Number(topPositionMax) : 10;
  if (group === GSC_GROUPS.INDEXED_TOP) return `Terindex — Atas (posisi ≤ ${max})`;
  if (group === GSC_GROUPS.INDEXED_BOTTOM) return `Terindex — Bawah (posisi > ${max} / tanpa impresi)`;
  return GSC_GROUP_LABELS[group] || GSC_GROUP_LABELS[GSC_GROUPS.UNKNOWN];
}

function normalizeVerdict(v) {
  return String(v || '').trim().toUpperCase();
}

// Terjemahkan hasil URL Inspection API (indexStatusResult) menjadi status index.
// verdict: PASS/PARTIAL = terindex, FAIL/NEUTRAL = tidak terindex.
function classifyInspection(inspect) {
  const empty = {
    indexStatus: INDEX_STATUS.UNKNOWN, verdict: null, coverageState: '', indexingState: '',
    lastCrawlTime: null, googleCanonical: null, userCanonical: null, pageFetchState: '', robotsTxtState: '',
    reason: inspect?.error || 'Data inspeksi URL GSC tidak tersedia',
  };
  if (!inspect || inspect.status !== 'ok' || !inspect.data) return empty;
  const d = inspect.data;
  const verdict = normalizeVerdict(d.verdict) || null;
  const coverageState = String(d.coverageState || '').trim();
  let indexStatus = INDEX_STATUS.UNKNOWN;
  if (verdict === 'PASS' || verdict === 'PARTIAL') indexStatus = INDEX_STATUS.INDEXED;
  else if (verdict === 'FAIL' || verdict === 'NEUTRAL') indexStatus = INDEX_STATUS.NOT_INDEXED;
  else if (coverageState) {
    // Fallback bila verdict kosong: "Submitted and indexed" / "Indexed, not submitted in sitemap" → terindex.
    const positive = /^(submitted and indexed|indexed)/i.test(coverageState) && !/not indexed/i.test(coverageState);
    indexStatus = positive ? INDEX_STATUS.INDEXED : INDEX_STATUS.NOT_INDEXED;
  }
  return {
    indexStatus,
    verdict,
    coverageState,
    indexingState: String(d.indexingState || ''),
    lastCrawlTime: d.lastCrawlTime || null,
    googleCanonical: d.googleCanonical || null,
    userCanonical: d.userCanonical || null,
    pageFetchState: String(d.pageFetchState || ''),
    robotsTxtState: String(d.robotsTxtState || ''),
    reason: coverageState || (verdict ? `Verdict GSC: ${verdict}` : 'Status index tidak diketahui'),
  };
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Klasifikasi satu artikel dari entri performa GSC.
// entry.gsc: { status, inspect: {status, data, error}, search: {status, data, error}, error }
// (bentuk lama { status:'ok', data:{...} } tetap didukung sebagai search analytics).
function classifyPerformance(entry, config = {}) {
  const perfCfg = config.performance || {};
  const topPositionMax = Number.isFinite(Number(perfCfg.topPositionMax)) ? Number(perfCfg.topPositionMax) : 10;
  const minImpressions = Number.isFinite(Number(perfCfg.minImpressions)) ? Number(perfCfg.minImpressions) : 1;
  const windowDays = Number.isFinite(Number(perfCfg.windowDays)) ? Number(perfCfg.windowDays) : 28;
  const regenCfg = perfCfg.regenerate || {};

  const gsc = entry?.gsc || null;
  const inspect = gsc?.inspect || null;
  const search = gsc?.search || (gsc && gsc.data ? { status: gsc.status, data: gsc.data, error: gsc.error || null } : null);

  const ins = classifyInspection(inspect);
  const searchData = search && search.status === 'ok' && search.data ? search.data : null;
  const position = searchData && Number(searchData.position) > 0 ? round(Number(searchData.position), 1) : null;
  const impressions = searchData ? Math.max(0, Math.round(Number(searchData.impressions) || 0)) : null;
  const clicks = searchData ? Math.max(0, Math.round(Number(searchData.clicks) || 0)) : null;
  const ctr = searchData && Number.isFinite(Number(searchData.ctr)) ? round(Number(searchData.ctr), 4) : null;

  let indexStatus = ins.indexStatus;
  let indexStatusInferred = false;
  // Bila URL Inspection tidak tersedia tetapi Search Analytics menunjukkan impresi,
  // halaman pasti sudah terindex (disimpulkan dari data pencarian).
  if (indexStatus === INDEX_STATUS.UNKNOWN && impressions !== null && impressions > 0) {
    indexStatus = INDEX_STATUS.INDEXED;
    indexStatusInferred = true;
  }

  // Search Analytics tidak tersedia (mis. hanya URL Inspection yang berhasil).
  const searchAvailable = Boolean(searchData);
  const hasImpressions = searchAvailable && impressions !== null && impressions >= minImpressions && position !== null;

  let gscGroup;
  if (indexStatus === INDEX_STATUS.NOT_INDEXED) gscGroup = GSC_GROUPS.NOT_INDEXED;
  else if (indexStatus === INDEX_STATUS.INDEXED) {
    gscGroup = hasImpressions && position <= topPositionMax ? GSC_GROUPS.INDEXED_TOP : GSC_GROUPS.INDEXED_BOTTOM;
  } else gscGroup = GSC_GROUPS.UNKNOWN;

  let regenerate = false;
  let regenerateRank = null;
  let regenerateReason = '';
  if (gscGroup === GSC_GROUPS.NOT_INDEXED && regenCfg.notIndexed !== false) {
    regenerate = true;
    regenerateRank = 1;
    regenerateReason = `Tidak terindex${ins.coverageState ? ` (${ins.coverageState})` : ''} — tulis ulang artikel lalu ajukan index ulang.`;
  } else if (gscGroup === GSC_GROUPS.INDEXED_BOTTOM && regenCfg.bottom !== false) {
    if (!searchAvailable) {
      // Terindex tetapi data peringkat belum tersedia: jangan salah vonis "tanpa impresi".
      regenerate = false;
      regenerateReason = 'Terindex, tetapi data peringkat GSC belum tersedia — jalankan ulang saat Search Analytics dapat diakses.';
    } else {
      regenerate = true;
      regenerateRank = 2;
      regenerateReason = hasImpressions
        ? `Terindex tetapi posisi ${position} di bawah ${topPositionMax} — perkuat konten lalu ajukan index ulang.`
        : `Terindex tetapi belum ada impresi dalam ${windowDays} hari terakhir — perkuat konten lalu ajukan index ulang.`;
    }
  }

  return {
    gscStatus: gsc?.status || 'not_connected',
    indexStatus,
    indexStatusInferred,
    verdict: ins.verdict,
    coverageState: ins.coverageState,
    indexReason: ins.reason,
    indexingState: ins.indexingState,
    lastCrawlTime: ins.lastCrawlTime,
    googleCanonical: ins.googleCanonical,
    userCanonical: ins.userCanonical,
    position,
    clicks,
    impressions,
    ctr,
    windowDays,
    topPositionMax,
    minImpressions,
    gscGroup,
    gscGroupLabel: gscGroupLabel(gscGroup, topPositionMax),
    regenerate,
    regenerateRank,
    regenerateReason,
  };
}

// Hitung ringkasan jumlah artikel per kelompok GSC + jumlah yang perlu diregenerasi.
function summarizeGscGroups(articles = []) {
  const groups = Object.fromEntries(GSC_GROUP_ORDER.map((g) => [g, 0]));
  const regenerate = { total: 0, notIndexed: 0, bottom: 0 };
  for (const a of articles) {
    const g = a.gscGroup && groups[a.gscGroup] !== undefined ? a.gscGroup : GSC_GROUPS.UNKNOWN;
    groups[g] += 1;
    if (a.regenerate) {
      regenerate.total += 1;
      if (g === GSC_GROUPS.NOT_INDEXED) regenerate.notIndexed += 1;
      else if (g === GSC_GROUPS.INDEXED_BOTTOM) regenerate.bottom += 1;
    }
  }
  return { groups, regenerate };
}

module.exports = {
  GSC_GROUPS, GSC_GROUP_ORDER, GSC_GROUP_LABELS, GSC_GROUP_SHORT, INDEX_STATUS,
  gscGroupLabel, classifyInspection, classifyPerformance, summarizeGscGroups,
};
