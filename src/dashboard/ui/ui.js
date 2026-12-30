/* Helper UI bersama untuk dashboard (tanpa dependensi eksternal). */
(function () {
  'use strict';

  const BUCKET_CLASS = {
    'CRITICAL FIX': 'critical',
    'MERGE / CONSOLIDATE': 'merge',
    'PRUNE / NOINDEX / REDIRECT': 'prune',
    'OPTIMIZE / UPDATE': 'optimize',
    'HEALTHY / KEEP': 'healthy',
  };
  const BUCKETS = ['CRITICAL FIX', 'MERGE / CONSOLIDATE', 'PRUNE / NOINDEX / REDIRECT', 'OPTIMIZE / UPDATE', 'HEALTHY / KEEP'];
  const BUCKET_SHORT = {
    'CRITICAL FIX': 'CRITICAL FIX',
    'MERGE / CONSOLIDATE': 'MERGE',
    'PRUNE / NOINDEX / REDIRECT': 'PRUNE',
    'OPTIMIZE / UPDATE': 'OPTIMIZE',
    'HEALTHY / KEEP': 'HEALTHY',
  };
  const BUCKET_COLORS = {
    'CRITICAL FIX': '#f87171',
    'MERGE / CONSOLIDATE': '#c084fc',
    'PRUNE / NOINDEX / REDIRECT': '#fbbf24',
    'OPTIMIZE / UPDATE': '#38bdf8',
    'HEALTHY / KEEP': '#34d399',
  };
  const AREAS = ['technical', 'onPage', 'content', 'geo', 'cluster'];
  const AREA_LABELS = {
    technical: 'Technical',
    onPage: 'On-Page',
    content: 'Content',
    geo: 'GEO',
    cluster: 'Cluster',
  };

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  }

  function toNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }

  function fmtScore(v) {
    const n = toNum(v);
    return Number.isFinite(n) ? n.toFixed(1) : '-';
  }

  function fmtAreaScore(v) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return '-';
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  function fmtNum(v) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return '-';
    return n.toLocaleString('id-ID');
  }

  function fmtPct(v) {
    const n = toNum(v);
    return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : '-';
  }

  function fmtUsd(v) {
    const n = toNum(v);
    return Number.isFinite(n) ? `$${n.toFixed(4)}` : '$0.0000';
  }

  function fmtDate(v) {
    if (!v) return '-';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    try {
      return d.toLocaleString('id-ID', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return d.toISOString();
    }
  }

  function fmtDateShort(v) {
    if (!v) return '-';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    try {
      return d.toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: '2-digit' });
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function bucketClass(bucket) { return BUCKET_CLASS[bucket] || 'neutral'; }

  function bucketBadge(bucket) {
    if (!bucket) return '<span class="muted">-</span>';
    return `<span class="badge ${bucketClass(bucket)}">${esc(bucket)}</span>`;
  }

  function bucketBadgeShort(bucket) {
    if (!bucket) return '<span class="muted">-</span>';
    return `<span class="badge ${bucketClass(bucket)}" title="${esc(bucket)}">${esc(BUCKET_SHORT[bucket] || bucket)}</span>`;
  }

  // Kelompok status index GSC (lihat src/performance/indexStatus.js)
  const GSC_GROUPS = ['indexed_top', 'indexed_bottom', 'not_indexed', 'unknown'];
  const GSC_CLASS = { indexed_top: 'healthy', indexed_bottom: 'optimize', not_indexed: 'critical', unknown: 'neutral' };
  const GSC_SHORT = {
    indexed_top: 'Terindex · Atas',
    indexed_bottom: 'Terindex · Bawah',
    not_indexed: 'Tidak terindex',
    unknown: 'Belum diketahui',
  };
  const GSC_COLORS = { indexed_top: '#34d399', indexed_bottom: '#38bdf8', not_indexed: '#f87171', unknown: '#64748b' };

  function gscClass(group) { return GSC_CLASS[group] || 'neutral'; }

  function gscBadge(group, label) {
    const g = GSC_CLASS[group] ? group : 'unknown';
    return `<span class="badge ${GSC_CLASS[g]}" title="${esc(label || GSC_SHORT[g])}">${esc(GSC_SHORT[g])}</span>`;
  }

  function gscLabel(group) { return GSC_SHORT[group] || GSC_SHORT.unknown; }

  function priorityBadge(p) {
    if (!p) return '<span class="muted">-</span>';
    const cls = /^P[0-3]$/.test(p) ? p.toLowerCase() : 'neutral';
    return `<span class="badge ${cls}">${esc(p)}</span>`;
  }

  function severityBadge(sev) {
    const s = String(sev || 'low').toLowerCase();
    return `<span class="badge sev-${esc(s)}">${esc(s.toUpperCase())}</span>`;
  }

  function scoreClass(v) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return '';
    if (n >= 85) return 's-high';
    if (n >= 70) return 's-mid';
    if (n >= 50) return 's-low';
    return 's-bad';
  }

  function scoreChip(v) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return '<span class="score">-</span>';
    return `<span class="score ${scoreClass(n)}">${esc(fmtScore(n))}</span>`;
  }

  function scoreColor(v) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return 'var(--panel-3)';
    if (n >= 85) return 'var(--healthy)';
    if (n >= 70) return 'var(--accent)';
    if (n >= 50) return 'var(--prune)';
    return 'var(--critical)';
  }

  function areaBars(areas) {
    const a = areas || {};
    const html = AREAS.map((key) => {
      const val = toNum(a[key]);
      const pct = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
      return `<span class="mini-bar" title="${esc(AREA_LABELS[key])}: ${esc(fmtAreaScore(val))}"><i style="height:${pct}%;background:${scoreColor(val)}"></i></span>`;
    }).join('');
    return `<span class="mini-bars" aria-label="Skor per area">${html}</span>`;
  }

  function barRow(label, value, max, cls) {
    const n = toNum(value);
    const m = toNum(max) || 100;
    const pct = Number.isFinite(n) && m > 0 ? Math.max(0, Math.min(100, (n / m) * 100)) : 0;
    return `<div class="bar-row"><div class="bar-label" title="${esc(label)}">${esc(label)}</div><div class="bar-track"><div class="bar-fill ${esc(cls || '')}" style="width:${pct}%"></div></div><div class="bar-val">${esc(fmtAreaScore(n))}</div></div>`;
  }

  function loadingState(text) {
    return `<div class="state"><div class="spinner"></div><div>${esc(text || 'Memuat…')}</div></div>`;
  }

  function emptyState(icon, title, sub) {
    return `<div class="state"><div class="big" aria-hidden="true">${esc(icon || '∅')}</div><div><b>${esc(title || 'Tidak ada data')}</b></div>${sub ? `<div>${esc(sub)}</div>` : ''}</div>`;
  }

  function errorState(message, retryAttr) {
    return `<div class="state error"><div class="big" aria-hidden="true">!</div><div><b>Gagal memuat data</b></div><div>${esc(message || 'Kesalahan tidak diketahui')}</div>${retryAttr ? `<button class="btn" type="button" ${retryAttr}>Coba lagi</button>` : ''}</div>`;
  }

  function debounce(fn, ms) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function truncate(text, max) {
    const s = String(text === null || text === undefined ? '' : text);
    if (s.length <= max) return s;
    return `${s.slice(0, Math.max(0, max - 1))}…`;
  }

  window.AuditUI = {
    BUCKETS, BUCKET_SHORT, BUCKET_COLORS, AREAS, AREA_LABELS,
    GSC_GROUPS, GSC_COLORS, GSC_SHORT,
    esc, toNum, fmtScore, fmtAreaScore, fmtNum, fmtPct, fmtUsd, fmtDate, fmtDateShort,
    bucketClass, bucketBadge, bucketBadgeShort, priorityBadge, severityBadge,
    gscClass, gscBadge, gscLabel,
    scoreClass, scoreChip, scoreColor, areaBars, barRow, loadingState, emptyState, errorState,
    debounce, truncate,
  };
})();
