/* View renderers: mengubah data API menjadi HTML. Semua teks di-escape lewat AuditUI.esc. */
(function () {
  'use strict';

  const K = () => window.AuditUI;

  function safeParse(text, fallback) {
    if (text === null || text === undefined) return fallback;
    if (typeof text === 'object') return text;
    try { const v = JSON.parse(text); return v === null ? fallback : v; } catch (e) { return fallback; }
  }

  // ------------------------------------------------------------------ OVERVIEW
  function renderOverview(summary) {
    const U = K();
    const batch = summary.batch || {};
    const totals = summary.totals || {};
    const buckets = totals.buckets || {};
    const bands = totals.bands || {};
    const areas = totals.scoresByArea || {};
    const llm = totals.llm || {};
    const sites = totals.sites || [];
    const top = summary.topPriorities || [];
    const totalArticles = Number(totals.articles || 0);
    const gsc = totals.gsc || {};
    const gscGroups = gsc.groups || {};
    const regen = gsc.regenerate || {};
    const out = [];

    const kpis = [
      { label: 'Artikel diaudit', value: U.fmtNum(totalArticles), sub: `${sites.length} situs · window ${U.fmtDateShort(batch.windowFrom)} – ${U.fmtDateShort(batch.windowTo)}` },
      { label: 'Skor rata-rata', value: totals.avgScore === null || totals.avgScore === undefined ? '-' : U.fmtScore(totals.avgScore), sub: 'skala 0–100, berbobot 5 area' },
      { label: 'Perlu regenerasi + re-index', value: U.fmtNum(regen.total || 0), sub: `${U.fmtNum(regen.notIndexed || 0)} tidak terindex · ${U.fmtNum(regen.bottom || 0)} terindex bawah` },
      { label: 'Terindex atas (GSC)', value: U.fmtNum(gscGroups.indexed_top || 0), sub: `bawah ${U.fmtNum(gscGroups.indexed_bottom || 0)} · tidak terindex ${U.fmtNum(gscGroups.not_indexed || 0)} · belum diketahui ${U.fmtNum(gscGroups.unknown || 0)}` },
      { label: 'Kanibalisasi / duplikasi', value: U.fmtNum(totals.overlaps || 0), sub: 'pasangan di atas ambang laporan' },
      { label: 'Temuan rekonsiliasi', value: U.fmtNum(totals.reconciliation || 0), sub: 'ghost, orphan, atau mismatch' },
      { label: 'Biaya LLM', value: U.fmtUsd(llm.costUsd || 0), sub: `${U.fmtNum(llm.ok || 0)} ok · ${U.fmtNum(llm.failed || 0)} gagal · ${U.fmtNum(llm.skipped || 0)} dilewati` },
      { label: 'Flag taksonomi', value: U.fmtNum((summary.taxonomyFlags || []).length), sub: 'kategori/tag tidak sehat' },
    ];
    out.push(`<div class="grid kpis">${kpis.map((k) => `<div class="kpi"><div class="label">${U.esc(k.label)}</div><div class="value">${U.esc(k.value)}</div><div class="sub">${U.esc(k.sub)}</div></div>`).join('')}</div>`);

    // Bucket distribution + bands
    const bucketTotal = U.BUCKETS.reduce((acc, b) => acc + Number(buckets[b] || 0), 0);
    const stack = U.BUCKETS.map((b) => {
      const n = Number(buckets[b] || 0);
      if (!n || !bucketTotal) return '';
      return `<div class="stack-seg" style="width:${(n / bucketTotal) * 100}%;background:${U.BUCKET_COLORS[b]}" title="${U.esc(b)}: ${n}"></div>`;
    }).join('');
    const legend = U.BUCKETS.map((b) => `<span><span class="swatch" style="background:${U.BUCKET_COLORS[b]}"></span>${U.bucketBadge(b)} <b>${U.fmtNum(buckets[b] || 0)}</b> <span class="muted">(${bucketTotal ? Math.round((Number(buckets[b] || 0) / bucketTotal) * 100) : 0}%)</span></span>`).join('');
    const bandOrder = ['>=85', '70-84', '55-69', '45-54', '<45'];
    const bandLabels = { '>=85': 'Sehat (≥85)', '70-84': 'Baik (70–84)', '55-69': 'Perlu optimasi (55–69)', '45-54': 'Berisiko (45–54)', '<45': 'Kritis (<45)' };
    const bandRows = bandOrder.map((b) => U.barRow(bandLabels[b] || b, Number(bands[b] || 0), totalArticles || 1, '')).join('');
    const areaRows = U.BUCKETS.length ? U.AREAS.map((a) => U.barRow(U.AREA_LABELS[a], areas[a], 100, '')).join('') : '';

    // Distribusi status index GSC (terindex atas / bawah / tidak terindex / belum diketahui)
    const gscGroupList = (summary.groups && summary.groups.gscGroup) || [];
    const gscLabels = {};
    for (const g of gscGroupList) gscLabels[g.key] = g.label;
    const gscTotal = U.GSC_GROUPS.reduce((acc, k) => acc + Number(gscGroups[k] || 0), 0);
    const gscStack = U.GSC_GROUPS.map((k) => {
      const n = Number(gscGroups[k] || 0);
      if (!n || !gscTotal) return '';
      return `<div class="stack-seg" style="width:${(n / gscTotal) * 100}%;background:${U.GSC_COLORS[k]}" title="${U.esc(U.gscLabel(k))}: ${n}"></div>`;
    }).join('');
    const gscLegend = U.GSC_GROUPS.map((k) => {
      const n = Number(gscGroups[k] || 0);
      return `<span><span class="swatch" style="background:${U.GSC_COLORS[k]}"></span>${U.gscBadge(k, gscLabels[k])} <b>${U.fmtNum(n)}</b> <span class="muted">(${gscTotal ? Math.round((n / gscTotal) * 100) : 0}%)</span></span>`;
    }).join('');
    const gscNote = (gsc.status || []).some((s) => s !== 'ok') || (!gscTotal || Number(gscGroups.unknown || 0) === gscTotal)
      ? `<div class="card-sub" style="margin-top:10px">Status GSC: ${U.esc((gsc.status && gsc.status.length ? gsc.status.join(', ') : 'belum ada data'))}. Isi GSC_SITE_URL + service account GSC lalu jalankan audit tanpa --skip-performance agar artikel bisa dikelompokkan.</div>`
      : `<div class="card-sub" style="margin-top:10px">${U.fmtNum(regen.total || 0)} artikel masuk antrean regenerasi + ajukan index ulang (tidak terindex ${U.fmtNum(regen.notIndexed || 0)} · terindex bawah ${U.fmtNum(regen.bottom || 0)}).</div>`;

    out.push(`<div class="grid cols-2" style="margin-bottom:16px">
      <div class="card">
        <div class="card-head"><div class="card-title">Distribusi Action Bucket</div><div class="card-sub">${U.fmtNum(totalArticles)} artikel</div></div>
        <div class="stack-bar">${stack || ''}</div>
        <div class="legend">${legend}</div>
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">Status Index Google Search Console</div><div class="card-sub">URL Inspection + Search Analytics</div></div>
        <div class="stack-bar">${gscStack || ''}</div>
        <div class="legend">${gscLegend}</div>
        ${gscNote}
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">Sebaran skor total</div><div class="card-sub">jumlah artikel per rentang</div></div>
        ${bandRows}
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">Skor rata-rata per area</div><div class="card-sub">setelah blend Layer 1 / Layer 2</div></div>
        ${areaRows}
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">Informasi batch</div><div class="card-sub">${U.esc(batch.source || '-')}</div></div>
        <div class="kv">
          <div class="item"><div class="k">Batch ID</div><div class="v"><code>${U.esc(batch.batchId)}</code></div></div>
          <div class="item"><div class="k">Status</div><div class="v">${U.esc(batch.status || '-')}${batch.error ? ` · <span style="color:var(--critical)">${U.esc(U.truncate(batch.error, 160))}</span>` : ''}</div></div>
          <div class="item"><div class="k">Mulai</div><div class="v">${U.esc(U.fmtDate(batch.startedAt))}</div></div>
          <div class="item"><div class="k">Selesai</div><div class="v">${U.esc(U.fmtDate(batch.finishedAt))}</div></div>
          <div class="item"><div class="k">Sumber</div><div class="v">${U.esc(batch.options && batch.options.source ? batch.options.source : '-')}</div></div>
          <div class="item"><div class="k">Re-audit</div><div class="v">${batch.options && batch.options.reAudit ? 'ya' : 'tidak'}</div></div>
        </div>
      </div>
    </div>`);

    // Top priorities
    out.push(`<div class="section-title">Prioritas perbaikan</div>`);
    if (!top.length) {
      out.push(U.emptyState('✓', 'Tidak ada prioritas perbaikan', 'Semua artikel berstatus HEALTHY / KEEP atau tidak ada artikel pada batch ini.'));
    } else {
      out.push(`<div class="table-wrap"><table><thead><tr><th>#</th><th>Skor</th><th>Bucket</th><th>Prioritas</th><th>Artikel</th><th>Isu utama</th></tr></thead><tbody>${top.map((t, i) => `<tr class="clickable" data-open-article data-site="${U.esc(t.siteId)}" data-post="${U.esc(String(t.wpPostId))}">
        <td class="num">${i + 1}</td>
        <td>${U.scoreChip(t.totalScore)}</td>
        <td>${U.bucketBadge(t.actionBucket)}</td>
        <td>${U.priorityBadge(t.priority)}</td>
        <td class="cell-clip"><div class="cell-title">${U.esc(t.title || '(tanpa judul)')}</div><div class="cell-sub">${U.esc(t.siteId)} · #${U.esc(String(t.wpPostId))}</div></td>
        <td class="cell-clip"><span class="soft">${U.esc(t.topIssue || '-')}</span></td>
      </tr>`).join('')}</tbody></table></div>`);
    }

    // Site stats
    if (sites.length) {
      out.push(`<div class="section-title">Statistik per situs</div>`);
      out.push(`<div class="table-wrap"><table><thead><tr><th>Situs</th><th class="num">Artikel</th><th class="num">Rata-rata</th>${U.BUCKETS.map((b) => `<th class="num">${U.esc(U.BUCKET_SHORT[b])}</th>`).join('')}</tr></thead><tbody>${sites.map((s) => `<tr>
        <td><b>${U.esc(s.siteId)}</b></td>
        <td class="num">${U.fmtNum(s.count)}</td>
        <td class="num">${U.scoreChip(s.avgScore)}</td>
        ${U.BUCKETS.map((b) => `<td class="num">${U.fmtNum((s.buckets || {})[b] || 0)}</td>`).join('')}
      </tr>`).join('')}</tbody></table></div>`);
    }

    // LLM usage by model
    const byModel = Array.isArray(llm.byModel) ? llm.byModel : [];
    if (byModel.length) {
      out.push(`<div class="section-title">Penggunaan Layer 2 (LLM)</div>`);
      out.push(`<div class="table-wrap"><table><thead><tr><th>Model</th><th>Prompt version</th><th>Status</th><th class="num">Artikel</th><th class="num">Token in</th><th class="num">Token out</th><th class="num">Biaya</th></tr></thead><tbody>${byModel.map((m) => `<tr>
        <td><code>${U.esc(m.model || '-')}</code></td><td>${U.esc(m.prompt_version || '-')}</td><td>${U.esc(m.status || '-')}</td>
        <td class="num">${U.fmtNum(m.n || 0)}</td><td class="num">${U.fmtNum(m.pin || 0)}</td><td class="num">${U.fmtNum(m.pout || 0)}</td><td class="num">${U.fmtUsd(m.cost || 0)}</td>
      </tr>`).join('')}</tbody></table></div>`);
    }

    // Batch notes
    const notes = [];
    if (batch.options && batch.options.reAudit) notes.push('Batch ini dijalankan dengan --re-audit.');
    if (llm.skipped && !llm.ok && !llm.failed) notes.push('Layer 2 (LLM) tidak aktif untuk batch ini (mis. --no-llm). Skor sepenuhnya berasal dari Layer 1.');
    if (totals.reconciliation) notes.push('Ada temuan rekonsiliasi generator — lihat tab Rekonsiliasi.');
    if (notes.length) {
      out.push(`<div class="section-title">Catatan</div><div class="card"><ul class="list-plain">${notes.map((n) => `<li>${U.esc(n)}</li>`).join('')}</ul></div>`);
    }
    return out.join('');
  }

  // ------------------------------------------------------------------ ARTICLES
  function renderArticlesTable(data) {
    const U = K();
    const articles = data.articles || [];
    if (!articles.length) {
      return U.emptyState('⌕', 'Tidak ada artikel yang cocok', 'Ubah filter atau reset untuk melihat semua artikel pada batch ini.');
    }
    const rows = articles.map((a) => {
      const areas = a.areas || {};
      const areaTitle = U.AREAS.map((k) => `${U.AREA_LABELS[k]} ${U.fmtAreaScore(areas[k])}`).join(' · ');
      const mergeNote = a.canonicalTarget ? `<div class="cell-sub" style="color:var(--merge)">→ kanonik #${U.esc(String(a.canonicalTarget))}</div>` : '';
      const posNote = a.gscPosition !== null && a.gscPosition !== undefined
        ? `<div class="cell-sub">pos ${U.esc(String(a.gscPosition))} · ${U.fmtNum(a.gscImpressions)} imp</div>`
        : '';
      const regenNote = a.regenerate ? '<div class="cell-sub" style="color:var(--prune)">↻ regenerasi + re-index</div>' : '';
      const gscCell = `${U.gscBadge(a.gscGroup, a.gscGroupLabel)}${posNote}${regenNote}`;
      return `<tr class="clickable" data-open-article data-site="${U.esc(a.siteId)}" data-post="${U.esc(String(a.wpPostId))}">
        <td class="nowrap">${U.scoreChip(a.totalScore)}</td>
        <td><div class="cell-clip"><div class="cell-title">${U.esc(a.title || '(tanpa judul)')}</div><div class="cell-sub">${U.esc(a.siteId)} · #${U.esc(String(a.wpPostId))}${a.sourceLabel ? ` · ${U.esc(a.sourceLabel)}` : ''}</div></div></td>
        <td>${U.bucketBadgeShort(a.actionBucket)}${mergeNote}</td>
        <td>${gscCell}</td>
        <td class="nowrap">${U.priorityBadge(a.priority)}${a.effort ? `<div class="cell-sub">${U.esc(a.effort)}</div>` : ''}</td>
        <td><span title="${U.esc(areaTitle)}">${U.areaBars(areas)}</span></td>
        <td class="cell-clip"><div class="soft">${U.esc(a.keyword || '-')}</div><div class="cell-sub">${U.esc(a.intent || '')}${a.cohortWeek ? ` · ${U.esc(a.cohortWeek)}` : ''}</div></td>
        <td class="num">${U.fmtNum(a.wordCount)}</td>
        <td class="cell-clip"><div class="soft">${U.esc(a.clusterLabel || a.clusterId || '-')}</div></td>
        <td class="num">${a.overlapMax ? `<span style="color:${Number(a.overlapMax) >= 0.55 ? 'var(--merge)' : 'var(--text-soft)'}">${U.esc(U.fmtPct(a.overlapMax))}</span>` : '<span class="muted">–</span>'}</td>
        <td class="cell-clip"><span class="soft">${U.esc(U.truncate(a.topIssue || '-', 90))}</span></td>
      </tr>`;
    }).join('');
    return `<div class="table-wrap"><table>
      <thead><tr><th>Skor</th><th>Artikel</th><th>Bucket</th><th>Index GSC</th><th>Prioritas</th><th>Area (T/O/C/G/Cl)</th><th>Keyword / intent</th><th class="num">Kata</th><th>Klaster</th><th class="num">Overlap</th><th>Isu utama</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function renderPagination(data) {
    const U = K();
    const total = Number(data.total || 0);
    const offset = Number(data.offset || 0);
    const limit = Number(data.limit || 50);
    if (!total) return '';
    const from = offset + 1;
    const to = Math.min(total, offset + limit);
    const prevDisabled = offset <= 0;
    const nextDisabled = to >= total;
    return `<button class="btn sm" type="button" data-page="prev" ${prevDisabled ? 'disabled' : ''}>← Sebelumnya</button>
      <span>Menampilkan <b>${U.fmtNum(from)}</b>–<b>${U.fmtNum(to)}</b> dari <b>${U.fmtNum(total)}</b> artikel</span>
      <button class="btn sm" type="button" data-page="next" ${nextDisabled ? 'disabled' : ''}>Berikutnya →</button>`;
  }

  // ------------------------------------------------------------------ OVERLAPS
  function overlapDecision(row, details) {
    const U = K();
    const shouldMerge = Boolean(details && details.shouldMerge);
    const cannibal = Boolean(details && details.cannibalizing);
    if (shouldMerge) {
      const aScore = Number(row.score_a);
      const bScore = Number(row.score_b);
      let weaker = row.wp_post_id_b;
      let stronger = row.wp_post_id_a;
      if (Number.isFinite(aScore) && Number.isFinite(bScore) && (aScore < bScore || (aScore === bScore && row.wp_post_id_a > row.wp_post_id_b))) {
        weaker = row.wp_post_id_a;
        stronger = row.wp_post_id_b;
      }
      return `<span class="badge merge">MERGE</span> <span class="soft">#${U.esc(String(weaker))} → kanonik #${U.esc(String(stronger))}</span>`;
    }
    if (cannibal) return `<span class="badge prune">KANIBAL</span> <span class="soft">beda target keyword / intent</span>`;
    return '<span class="badge neutral">PANTAU</span>';
  }

  function renderOverlaps(data) {
    const U = K();
    const rows = data.overlaps || [];
    if (!rows.length) {
      return U.emptyState('◎', 'Tidak ada pasangan kanibal atau duplikat', 'Tidak ada pasangan artikel dengan kemiripan di atas ambang laporan (45%) pada batch ini.');
    }
    const sorted = rows.slice().sort((a, b) => Number(b.overall) - Number(a.overall));
    const items = sorted.map((o) => {
      const details = safeParse(o.details_json, {});
      const pct = Math.max(0, Math.min(100, Number(o.overall || 0) * 100));
      const comp = [
        ['Judul', o.title_sim], ['Keyword', o.keyword_sim], ['Slug', o.slug_sim], ['Shingle', o.content_shingle_sim], ['TF-IDF', o.content_tfidf_sim],
      ];
      const side = (site, id, title, bucket, score) => `<div class="cell-clip">
        <div class="cell-title"><a href="#" data-open-article data-site="${U.esc(site)}" data-post="${U.esc(String(id))}">#${U.esc(String(id))} — ${U.esc(title || '(tanpa judul)')}</a></div>
        <div class="cell-sub">${U.scoreChip(score)} ${U.bucketBadgeShort(bucket)}</div>
      </div>`;
      return `<div class="card" style="margin-bottom:12px">
        <div style="display:grid;grid-template-columns:minmax(0,1fr) 70px minmax(0,1fr);gap:12px;align-items:center">
          ${side(o.site_id, o.wp_post_id_a, o.title_a, o.bucket_a, o.score_a)}
          <div style="text-align:center"><div style="font-size:18px;font-weight:750">${U.esc(U.fmtPct(o.overall))}</div><div class="muted" style="font-size:11px">kemiripan</div></div>
          ${side(o.site_id, o.wp_post_id_b, o.title_b, o.bucket_b, o.score_b)}
        </div>
        <div class="bar-track" style="margin:10px 0 8px"><div class="bar-fill merge" style="width:${pct}%"></div></div>
        <div class="legend" style="margin-bottom:8px">${comp.map(([k, v]) => `<span>${U.esc(k)}: <b>${U.esc(U.fmtPct(v))}</b></span>`).join('')}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span class="badge kind">${U.esc(o.kind || '-')}</span>
          ${overlapDecision(o, details)}
          <span class="muted" style="font-size:12px">${U.esc(o.reason || '')}</span>
        </div>
      </div>`;
    }).join('');
    return `<div class="toolbar"><div class="info">${U.fmtNum(rows.length)} pasangan artikel dengan kemiripan ≥ 45% · urut dari kemiripan tertinggi</div><div class="info">Ambang: kanibalisasi 55% · merge 62% · duplikat 80%</div></div>${items}`;
  }

  // ------------------------------------------------------------------ RECONCILIATION
  function reconBadge(kind) {
    const U = K();
    const map = { ghost_in_generator: 'critical', orphan_in_wordpress: 'prune', mismatch: 'optimize', matched: 'healthy' };
    return `<span class="badge ${map[kind] || 'neutral'}">${U.esc(kind || '-')}</span>`;
  }

  function renderReconciliation(data) {
    const U = K();
    const findings = data.findings || [];
    const countByKind = {};
    for (const f of findings) countByKind[f.kind] = (countByKind[f.kind] || 0) + 1;
    const chips = Object.entries(countByKind).map(([k, n]) => `<span class="chip">${reconBadge(k)} <b>${U.fmtNum(n)}</b></span>`).join(' ');
    const intro = `<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:6px">Rekonsiliasi generator vs WordPress</div><div class="card-sub" style="margin-bottom:10px">Membandingkan catatan generator (published) dengan post WordPress pada window audit. Ghost = ada di generator tetapi tidak ada di WordPress; orphan = live di WordPress tanpa catatan generator; mismatch = slug/status/URL berbeda.</div><div class="chips">${chips || '<span class="muted">Tidak ada temuan</span>'}</div></div>`;
    if (!findings.length) {
      return `${intro}${U.emptyState('✓', 'Tidak ada temuan rekonsiliasi', 'Semua artikel di window cocok dengan catatan generator.')}`;
    }
    const rows = findings.map((f) => `<tr>
      <td>${reconBadge(f.kind)}</td>
      <td><b>${U.esc(f.site_id || '-')}</b></td>
      <td class="num">${f.wp_post_id !== null && f.wp_post_id !== undefined ? `#${U.esc(String(f.wp_post_id))}` : '-'}</td>
      <td class="num">${f.generator_article_id !== null && f.generator_article_id !== undefined ? `#${U.esc(String(f.generator_article_id))}` : '-'}</td>
      <td class="cell-clip"><span class="soft">${U.esc(f.detail || '-')}</span></td>
      <td class="cell-clip">${f.url ? `<a href="${U.esc(f.url)}" target="_blank" rel="noopener noreferrer">${U.esc(U.truncate(f.url, 70))}</a>` : '-'}</td>
    </tr>`).join('');
    return `${intro}<div class="table-wrap"><table><thead><tr><th>Jenis</th><th>Situs</th><th class="num">WP Post ID</th><th class="num">Generator Article ID</th><th>Detail</th><th>URL</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ------------------------------------------------------------------ TAXONOMY
  function renderTaxonomy(summary) {
    const U = K();
    const flags = summary.taxonomyFlags || [];
    if (!flags.length) {
      return U.emptyState('✓', 'Tidak ada flag taksonomi', 'Kategori dan tag WordPress pada batch ini terlihat sehat (tidak ada kategori default, tag kosong/berlebih, atau kategori klaster yang tidak konsisten).');
    }
    const byKind = new Map();
    for (const f of flags) {
      const kind = f.kind || f.key || 'lain';
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind).push(f);
    }
    const kindLabel = {
      overweight_category: 'Kategori terlalu dominan', overweight_tag: 'Tag terlalu dominan', duplicate_tags: 'Tag duplikat (slug berbeda)',
      uncategorized_articles: 'Artikel tanpa kategori spesifik', empty_tags: 'Artikel tanpa tag', excessive_tags: 'Artikel dengan tag berlebihan',
      duplicate_tags_in_article: 'Tag duplikat dalam satu artikel', inconsistent_category: 'Kategori tidak konsisten dalam klaster',
    };
    const cards = [...byKind.entries()].map(([kind, list]) => {
      const rows = list.map((f) => {
        const postIds = Array.isArray(f.wpPostIds) ? f.wpPostIds : (Array.isArray(f.wpPostIds) ? f.wpPostIds : []);
        const ids = Array.isArray(f.wpPostIds) && f.wpPostIds.length
          ? `<div class="cell-sub">Artikel: ${f.wpPostIds.map((id) => `<a href="#" data-open-article data-site="${U.esc(f.siteId || '')}" data-post="${U.esc(String(id))}">#${U.esc(String(id))}</a>`).join(', ')}</div>`
          : '';
        return `<div class="check-row ${['overweight_category', 'overweight_tag', 'inconsistent_category'].includes(kind) ? 'fail' : ''}">
          <div class="head"><span class="label">${U.esc(f.siteId || '-')}</span>${f.name ? `<span class="chip">${U.esc(f.name)}</span>` : ''}${f.clusterId ? `<code class="muted">${U.esc(f.clusterId)}</code>` : ''}${f.count !== undefined && f.count !== null ? `<span class="muted" style="font-size:12px">${U.fmtNum(f.count)} artikel</span>` : ''}</div>
          <div class="msg">${U.esc(f.detail || f.key || '')}</div>${ids}
        </div>`;
      }).join('');
      return `<div class="card" style="margin-bottom:14px"><div class="card-head"><div class="card-title">${U.esc(kindLabel[kind] || kind)}</div><div class="card-sub">${U.fmtNum(list.length)} flag</div></div>${rows}</div>`;
    }).join('');
    return `<div class="toolbar"><div class="info">${U.fmtNum(flags.length)} flag taksonomi di ${U.fmtNum(byKind.size)} jenis temuan</div><div class="info">Flag bersifat informasi dan tidak semuanya memengaruhi skor artikel.</div></div>${cards}`;
  }

  // ------------------------------------------------------------------ GROUPS
  function renderGroups(summary) {
    const U = K();
    const groups = summary.groups || {};
    const sections = [
      ['bucket', 'Action bucket', true], ['gscGroup', 'Status index GSC', false], ['priority', 'Prioritas', false], ['intent', 'Intent', false],
      ['cluster', 'Klaster topik', false], ['cohortWeek', 'Cohort minggu', false], ['cohortMonth', 'Cohort bulan', false], ['site', 'Situs', false],
    ];
    const cards = [];
    for (const [key, label, isBucket] of sections) {
      const list = Array.isArray(groups[key]) ? groups[key] : [];
      if (!list.length) continue;
      const maxCount = Math.max(...list.map((g) => Number(g.count || 0)), 1);
      const rows = list.map((g) => {
        const name = g.key === null || g.key === undefined || g.key === '' ? '(kosong)' : String(g.key);
        const cnt = Number(g.count || 0);
        const shown = g.label || name;
        const labelHtml = isBucket ? U.bucketBadge(g.key) : `<span title="${U.esc(shown)}">${U.esc(U.truncate(shown, 38))}</span>`;
        const avg = g.avgScore === null || g.avgScore === undefined ? '<span class="muted">–</span>' : U.scoreChip(g.avgScore);
        return `<div class="bar-row" style="grid-template-columns:minmax(120px,190px) 1fr 54px 66px">
          <div class="bar-label">${labelHtml}</div>
          <div class="bar-track"><div class="bar-fill ${isBucket ? U.bucketClass(g.key) : ''}" style="width:${(cnt / maxCount) * 100}%"></div></div>
          <div class="bar-val"><b>${U.fmtNum(cnt)}</b> <span class="muted">art.</span></div>
          <div class="right">${avg}</div>
        </div>`;
      }).join('');
      cards.push(`<div class="card"><div class="card-head"><div class="card-title">${U.esc(label)}</div><div class="card-sub">${U.fmtNum(list.length)} grup</div></div>${rows}</div>`);
    }
    if (!cards.length) return U.emptyState('∅', 'Belum ada data grup', 'Jalankan audit terlebih dahulu.');
    return `<div class="info muted" style="font-size:12.5px;margin-bottom:12px">Grup dihitung dari seluruh artikel pada batch ini (termasuk artikel yang dilewati pada run parsial).</div><div class="grid cols-2">${cards.join('')}</div>`;
  }

  window.AuditViews = {
    renderOverview, renderArticlesTable, renderPagination, renderOverlaps, renderReconciliation, renderTaxonomy, renderGroups,
  };
})();
