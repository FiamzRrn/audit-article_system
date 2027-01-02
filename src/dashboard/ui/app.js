/* Dashboard Audit Artikel — controller SPA (vanilla JS, tanpa CDN). */
(function () {
  'use strict';

  const U = window.AuditUI;
  const V = window.AuditViews;
  const TABS = ['overview', 'articles', 'overlaps', 'reconciliation', 'taxonomy', 'groups'];
  const API = {
    batches: '/api/batches',
    summary: (id) => `/api/batches/${encodeURIComponent(id)}/summary`,
    articles: (id) => `/api/batches/${encodeURIComponent(id)}/articles`,
    article: (id, site, post) => `/api/batches/${encodeURIComponent(id)}/articles/${encodeURIComponent(site)}/${encodeURIComponent(post)}`,
    regenerate: (id, site, post) => `/api/batches/${encodeURIComponent(id)}/articles/${encodeURIComponent(site)}/${encodeURIComponent(post)}/regenerate`,
    overlaps: (id) => `/api/batches/${encodeURIComponent(id)}/overlaps`,
    recon: (id) => `/api/batches/${encodeURIComponent(id)}/reconciliation`,
  };

  const state = {
    batches: [],
    batchId: null,
    summary: null,
    tab: 'overview',
    filters: {},
    offset: 0,
    limit: 50,
    articlesData: null,
    articlesLoaded: false,
    overlapsLoaded: false,
    reconLoaded: false,
    seq: { articles: 0, overlaps: 0, recon: 0, summary: 0, detail: 0 },
  };

  const $ = (sel) => document.querySelector(sel);
  const el = {
    batchSelect: $('#batch-select'),
    refreshBtn: $('#refresh-btn'),
    conn: $('#connection-status'),
    tabs: $('#tabs'),
    modal: $('#article-modal'),
    modalTitle: $('#modal-title'),
    modalSubtitle: $('#modal-subtitle'),
    detail: $('#article-detail'),
    toast: $('#toast'),
    filters: $('#filters'),
    articlesTable: $('#articles-table'),
    articlesInfo: $('#articles-info'),
    pagination: $('#pagination'),
    len: 0,
  };

  const FILTER_KEYS = ['site', 'bucket', 'gscGroup', 'regenerate', 'priority', 'intent', 'cluster', 'cohortWeek', 'cohortMonth', 'minScore', 'maxScore', 'search', 'sort', 'limit'];

  // ---------------------------------------------------------------- helpers
  function setConn(kind, text) {
    el.conn.classList.remove('ok', 'err');
    if (kind) el.conn.classList.add(kind);
    el.conn.querySelector('.conn-text').textContent = text;
  }

  let toastTimer = null;
  function toast(message, isError) {
    el.toast.textContent = message;
    el.toast.classList.toggle('err', Boolean(isError));
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 3600);
  }

  const API_TIMEOUT_MS = 25000;

  async function api(path) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), API_TIMEOUT_MS) : null;
    let res;
    let text = '';
    try {
      res = await fetch(path, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });
      text = await res.text();
    } catch (err) {
      if (err && (err.name === 'AbortError' || (controller && controller.signal.aborted))) {
        throw new Error(`Permintaan melebihi batas waktu ${Math.round(API_TIMEOUT_MS / 1000)} detik. Server belum merespons; coba lagi.`);
      }
      throw new Error(`Tidak dapat terhubung ke server dashboard: ${err.message || err}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
    if (!res.ok) {
      const msg = body && body.error ? body.error : `HTTP ${res.status} untuk ${path}`;
      throw new Error(msg);
    }
    return body;
  }

  async function postJson(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  function panel(tab) { return document.getElementById(`tab-${tab}`); }
  function container(tab) {
    if (tab === 'overview') return $('#overview-content');
    if (tab === 'overlaps') return $('#overlaps-content');
    if (tab === 'reconciliation') return $('#recon-content');
    if (tab === 'taxonomy') return $('#taxonomy-content');
    if (tab === 'groups') return $('#groups-content');
    return null;
  }

  function noBatchMessage() {
    return U.emptyState('∅', 'Belum ada batch audit', 'Jalankan audit lebih dulu, misalnya: node src/cli.js audit --source fixtures --fixtures test/fixtures/wp --no-llm. Setelah itu klik Refresh.');
  }

  // ---------------------------------------------------------------- batches
  async function loadBatches(preferredId) {
    setConn('', 'Memuat batch…');
    try {
      const data = await api(API.batches);
      state.batches = data.batches || [];
      setConn('ok', 'Terhubung');
    } catch (err) {
      setConn('err', 'Gagal terhubung');
      $('#overview-content').innerHTML = U.errorState(err.message, 'data-retry="batches"');
      return;
    }
    renderBatchSelect();
    if (!state.batches.length) {
      state.batchId = null;
      state.summary = null;
      el.batchSelect.innerHTML = '<option value="">(belum ada batch)</option>';
      for (const tab of TABS) {
        const c = container(tab);
        if (c) c.innerHTML = noBatchMessage();
      }
      el.articlesTable.innerHTML = noBatchMessage();
      el.articlesInfo.textContent = 'Tidak ada batch';
      el.pagination.innerHTML = '';
      return;
    }
    const ids = state.batches.map((b) => b.batchId);
    const wanted = preferredId && ids.includes(preferredId) ? preferredId : (state.batchId && ids.includes(state.batchId) ? state.batchId : state.batches[0].batchId);
    el.batchSelect.value = wanted;
    if (wanted !== state.batchId || !state.summary) await selectBatch(wanted);
  }

  function renderBatchSelect() {
    el.batchSelect.innerHTML = state.batches.map((b) => {
      const n = b.totals && b.totals.articlesAudited !== undefined ? b.totals.articlesAudited : (b.totals && b.totals.articles) || 0;
      const avg = b.avgScore !== null && b.avgScore !== undefined ? `avg ${U.fmtScore(b.avgScore)}` : 'avg -';
      const when = U.fmtDate(b.startedAt);
      return `<option value="${U.esc(b.batchId)}">${U.esc(b.batchId)} — ${U.fmtNum(n)} artikel · ${U.esc(avg)} · ${U.esc(when)}</option>`;
    }).join('');
  }

  async function selectBatch(batchId) {
    state.batchId = batchId;
    state.summary = null;
    state.filters = {};
    state.offset = 0;
    state.articlesData = null;
    state.articlesLoaded = false;
    state.overlapsLoaded = false;
    state.reconLoaded = false;
    resetFilterForm();
    closeModal();
    await loadSummary();
    refreshActiveTab();
  }

  async function loadSummary() {
    if (!state.batchId) return;
    const seq = ++state.seq.summary;
    $('#overview-content').innerHTML = U.skeletonOverview('Memuat ringkasan batch…');
    try {
      const summary = await api(API.summary(state.batchId));
      if (seq !== state.seq.summary) return;
      state.summary = summary;
      renderOverview();
      populateFilters();
      updateTabCounts();
    } catch (err) {
      if (seq !== state.seq.summary) return;
      $('#overview-content').innerHTML = U.errorState(err.message, 'data-retry="batches"');
    }
  }

  function renderOverview() {
    if (!state.summary) return;
    $('#overview-content').innerHTML = V.renderOverview(state.summary);
  }

  function updateTabCounts() {
    const t = (state.summary && state.summary.totals) || {};
    $('#tab-count-articles').textContent = t.articles !== undefined ? U.fmtNum(t.articles) : '';
    $('#tab-count-overlaps').textContent = t.overlaps !== undefined ? U.fmtNum(t.overlaps) : '';
    $('#tab-count-recon').textContent = t.reconciliation !== undefined ? U.fmtNum(t.reconciliation) : '';
  }

  // ---------------------------------------------------------------- tabs
  function activateTab(tab) {
    if (!TABS.includes(tab)) tab = 'overview';
    state.tab = tab;
    for (const b of el.tabs.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === tab);
    for (const t of TABS) {
      const p = panel(t);
      if (p) p.classList.toggle('active', t === tab);
    }
    refreshActiveTab();
  }

  function refreshActiveTab() {
    const tab = state.tab;
    if (tab === 'articles' && state.batchId && !state.articlesLoaded) loadArticles();
    if (tab === 'overlaps' && state.batchId && !state.overlapsLoaded) loadOverlaps();
    if (tab === 'reconciliation' && state.batchId && !state.reconLoaded) loadReconciliation();
    if (tab === 'taxonomy') {
      container('taxonomy').innerHTML = state.summary ? V.renderTaxonomy(state.summary) : U.skeletonList('Memuat ringkasan batch…', 4);
    }
    if (tab === 'groups') {
      container('groups').innerHTML = state.summary ? V.renderGroups(state.summary) : U.skeletonList('Memuat ringkasan batch…', 4);
    }
  }

  // ---------------------------------------------------------------- filters
  function formValues() {
    const fd = new FormData(el.filters);
    const out = {};
    for (const key of FILTER_KEYS) {
      const raw = fd.get(key);
      const val = raw === null || raw === undefined ? '' : String(raw).trim();
      if (val === '') continue;
      if (key === 'limit') { out.limit = Number(val) || 50; continue; }
      out[key] = val;
    }
    return out;
  }

  function resetFilterForm() {
    el.filters.reset();
    if ($('#f-limit')) $('#f-limit').value = '50';
  }

  function applyFilters(resetOffset) {
    if (!state.batchId) return;
    const vals = formValues();
    state.limit = vals.limit || 50;
    delete vals.limit;
    state.filters = vals;
    if (resetOffset !== false) state.offset = 0;
    state.articlesLoaded = false;
    loadArticles();
  }

  function fillSelect(id, options, placeholder, currentValue) {
    const sel = $(id);
    if (!sel) return;
    const opts = ['<option value="">' + U.esc(placeholder) + '</option>'];
    const seen = new Set();
    for (const o of options) {
      const value = String(o.value);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      opts.push(`<option value="${U.esc(value)}">${U.esc(o.label)}</option>`);
    }
    sel.innerHTML = opts.join('');
    if (currentValue && seen.has(String(currentValue))) sel.value = String(currentValue);
  }

  function populateFilters() {
    const s = state.summary;
    if (!s) return;
    const groups = s.groups || {};
    const cur = state.filters || {};
    fillSelect('#f-site', (s.totals.sites || []).map((x) => ({ value: x.siteId, label: `${x.siteId} (${x.count})` })), 'Semua situs', cur.site);
    fillSelect('#f-gscGroup', (groups.gscGroup || []).map((g) => ({ value: g.key, label: `${g.label || U.gscLabel(g.key)} (${g.count})` })), 'Semua status GSC', cur.gscGroup);
    fillSelect('#f-intent', (groups.intent || []).map((g) => ({ value: g.key, label: `${g.key} (${g.count})` })), 'Semua intent', cur.intent);
    fillSelect('#f-cluster', (groups.cluster || []).map((g) => ({ value: g.key, label: `${g.label || g.key} (${g.count})` })), 'Semua klaster', cur.cluster);
    fillSelect('#f-cohortWeek', (groups.cohortWeek || []).map((g) => ({ value: g.key, label: `${g.key} (${g.count})` })), 'Semua', cur.cohortWeek);
    fillSelect('#f-cohortMonth', (groups.cohortMonth || []).map((g) => ({ value: g.key, label: `${g.key} (${g.count})` })), 'Semua', cur.cohortMonth);
  }

  // ---------------------------------------------------------------- articles
  function buildQuery() {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(state.filters)) {
      if (k === 'limit' || k === 'sort') continue;
      if (v !== '' && v !== null && v !== undefined) qs.set(k, v);
    }
    if (state.filters.sort) qs.set('sort', state.filters.sort);
    qs.set('limit', String(state.limit));
    qs.set('offset', String(state.offset));
    return qs.toString();
  }

  async function loadArticles() {
    if (!state.batchId) return;
    const seq = ++state.seq.articles;
    el.articlesTable.innerHTML = U.skeletonArticles('Memuat artikel…');
    el.articlesTable.style.background = 'transparent';
    try {
      const data = await api(`${API.articles(state.batchId)}?${buildQuery()}`);
      if (seq !== state.seq.articles) return;
      state.articlesData = data;
      state.articlesLoaded = true;
      state.articlesTable.style.background = '';
      el.articlesTable.innerHTML = V.renderArticlesTable(data);
      el.pagination.innerHTML = V.renderPagination(data);
      const active = Object.keys(state.filters).filter((k) => k !== 'sort');
      const flt = active.length ? ` · filter: ${active.map((k) => `${k}=${state.filters[k]}`).join(', ')}` : '';
      el.articlesInfo.textContent = `${U.fmtNum(data.total)} artikel cocok${flt}`;
    } catch (err) {
      if (seq !== state.seq.articles) return;
      state.articlesTable.style.background = '';
      el.articlesTable.innerHTML = U.errorState(err.message, 'data-retry="articles"');
      el.pagination.innerHTML = '';
      el.articlesInfo.textContent = 'Gagal memuat artikel';
    }
  }

  // ---------------------------------------------------------------- overlaps / recon
  async function loadOverlaps() {
    if (!state.batchId) return;
    const seq = ++state.seq.overlaps;
    const c = container('overlaps');
    c.innerHTML = U.skeletonList('Memuat pasangan kanibal…', 4);
    try {
      const data = await api(API.overlaps(state.batchId));
      if (seq !== state.seq.overlaps) return;
      state.overlapsLoaded = true;
      c.innerHTML = V.renderOverlaps(data);
    } catch (err) {
      if (seq !== state.seq.overlaps) return;
      c.innerHTML = U.errorState(err.message, 'data-retry="overlaps"');
    }
  }

  async function loadReconciliation() {
    if (!state.batchId) return;
    const seq = ++state.seq.recon;
    const c = container('reconciliation');
    c.innerHTML = U.skeletonList('Memuat rekonsiliasi generator…', 5);
    try {
      const data = await api(API.recon(state.batchId));
      if (seq !== state.seq.recon) return;
      state.reconLoaded = true;
      c.innerHTML = V.renderReconciliation(data);
    } catch (err) {
      if (seq !== state.seq.recon) return;
      c.innerHTML = U.errorState(err.message, 'data-retry="reconciliation"');
    }
  }

  // ---------------------------------------------------------------- modal
  function openModalShell(title, subtitle) {
    el.modalTitle.textContent = title || 'Detail artikel';
    el.modalSubtitle.textContent = subtitle || '';
    el.modal.classList.add('open');
  }

  function closeModal() {
    el.modal.classList.remove('open');
  }

  async function openArticle(siteId, wpPostId) {
    if (!state.batchId || !siteId || !wpPostId) return;
    const seq = ++state.seq.detail;
    openModalShell('Memuat artikel…', `${siteId} · #${wpPostId}`);
    el.detail.innerHTML = U.skeletonDetail('Memuat detail audit…');
    try {
      const data = await api(API.article(state.batchId, siteId, wpPostId));
      if (seq !== state.seq.detail) return;
      const a = data.article || {};
      el.modalTitle.textContent = a.title || `Artikel #${wpPostId}`;
      el.modalSubtitle.textContent = `${a.siteId || siteId} · post #${a.wpPostId || wpPostId}${a.publishedAt ? ` · terbit ${U.fmtDateShort(a.publishedAt)}` : ''}`;
      el.detail.innerHTML = window.AuditDetail.renderArticleDetail(data);
      el.detail.scrollTop = 0;
    } catch (err) {
      if (seq !== state.seq.detail) return;
      el.modalTitle.textContent = 'Gagal memuat artikel';
      el.modalSubtitle.textContent = `${siteId} · #${wpPostId}`;
      el.detail.innerHTML = U.errorState(err.message);
    }
  }

  async function regenerateArticle(button) {
    const siteId = button.dataset.site;
    const wpPostId = button.dataset.post;
    if (!state.batchId || !siteId || !wpPostId) return;
    const confirmed = window.confirm(`Antrean regenerasi akan dikirim untuk artikel #${wpPostId}, lalu Google Indexing API akan diminta mengindeks ulang URL-nya. Lanjutkan?`);
    if (!confirmed) return;
    button.disabled = true;
    button.textContent = 'Memproses…';
    try {
      const result = await postJson(API.regenerate(state.batchId, siteId, wpPostId), {});
      const reindexMessage = result.reindex?.ok ? 'Permintaan re-index dikirim.' : `Permintaan re-index gagal: ${result.reindex?.error || 'tidak diketahui'}`;
      toast(`Antrean regenerasi dibuat. ${reindexMessage}`, !result.reindex?.ok);
      if (result.reindex?.ok) button.textContent = 'Antrean dibuat · re-index dikirim';
      else button.textContent = 'Antrean dibuat · re-index gagal';
    } catch (err) {
      toast(err.message, true);
      button.disabled = false;
      button.textContent = 'Regenerasi + re-index';
    }
  }

  // ---------------------------------------------------------------- events
  function bindEvents() {
    el.batchSelect.addEventListener('change', () => {
      if (el.batchSelect.value) selectBatch(el.batchSelect.value);
    });

    el.refreshBtn.addEventListener('click', async () => {
      state.articlesLoaded = false;
      state.overlapsLoaded = false;
      state.reconLoaded = false;
      if (state.tab === 'articles') loadArticles();
      if (state.tab === 'overlaps') loadOverlaps();
      if (state.tab === 'reconciliation') loadReconciliation();
      await loadBatches(state.batchId);
      refreshActiveTab();
      toast('Data dimuat ulang');
    });

    el.tabs.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.tab');
      if (!btn) return;
      const tab = btn.dataset.tab;
      activateTab(tab);
      try { history.replaceState(null, '', `#${tab}`); } catch (e) { /* abaikan */ }
    });

    window.addEventListener('hashchange', () => {
      const tab = (location.hash || '').replace(/^#/, '');
      if (TABS.includes(tab) && tab !== state.tab) activateTab(tab);
    });

    el.filters.addEventListener('submit', (ev) => { ev.preventDefault(); applyFilters(); });
    el.filters.addEventListener('change', (ev) => {
      if (ev.target && ev.target.name === 'search') return;
      applyFilters();
    });
    const debouncedSearch = U.debounce(() => applyFilters(), 350);
    el.filters.addEventListener('input', (ev) => {
      if (ev.target && ev.target.name === 'search') debouncedSearch();
    });
    $('#reset-filters').addEventListener('click', () => {
      resetFilterForm();
      applyFilters();
    });

    el.pagination.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-page]');
      if (!btn || btn.disabled || !state.articlesData) return;
      const limit = Number(state.articlesData.limit || state.limit || 50);
      const total = Number(state.articlesData.total || 0);
      if (btn.dataset.page === 'prev') state.offset = Math.max(0, state.offset - limit);
      if (btn.dataset.page === 'next') state.offset = Math.min(Math.max(0, total - 1), state.offset + limit);
      loadArticles();
      const top = $('#tab-articles');
      if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.addEventListener('click', (ev) => {
      const closer = ev.target.closest('[data-close-modal]');
      if (closer) { closeModal(); return; }
      const retry = ev.target.closest('[data-retry]');
      if (retry) {
        const what = retry.dataset.retry;
        if (what === 'batches') loadBatches(state.batchId);
        if (what === 'articles') loadArticles();
        if (what === 'overlaps') loadOverlaps();
        if (what === 'reconciliation') loadReconciliation();
        return;
      }
      const opener = ev.target.closest('[data-open-article]');
      if (opener) {
        ev.preventDefault();
        openArticle(opener.dataset.site, opener.dataset.post);
      }
      const regenerate = ev.target.closest('[data-regenerate-article]');
      if (regenerate) {
        ev.preventDefault();
        regenerateArticle(regenerate);
      }
    });

    el.detail.addEventListener('change', (ev) => {
      if (ev.target && ev.target.matches('[data-toggle-passed]')) {
        const box = document.getElementById('checks-passed');
        if (box) box.classList.toggle('hidden', !ev.target.checked);
      }
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && el.modal.classList.contains('open')) closeModal();
    });
  }

  async function init() {
    const overviewEl = $('#overview-content');
    if (overviewEl) overviewEl.innerHTML = U.skeletonOverview('Memuat batch…');
    bindEvents();
    const hashTab = (location.hash || '').replace(/^#/, '');
    if (TABS.includes(hashTab)) {
      state.tab = hashTab;
      for (const b of el.tabs.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === hashTab);
      for (const t of TABS) { const p = panel(t); if (p) p.classList.toggle('active', t === hashTab); }
    }
    await loadBatches();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
