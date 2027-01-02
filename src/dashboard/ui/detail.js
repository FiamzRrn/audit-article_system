/* Render detail artikel untuk modal dashboard. Bergantung pada window.AuditUI (dimuat dari app.js). */
(function () {
  'use strict';

  const AREA_LABELS = {
    technical: 'Technical & HTML',
    onPage: 'On-Page SEO & Internal Linking',
    content: 'Content Quality & GEO',
    geo: 'GEO Readiness',
    cluster: 'Cluster / Taxonomy',
  };
  const L2_DIMENSIONS = ['intent_fit', 'content_depth', 'eeat', 'geo_readiness', 'freshness', 'tone_language'];

  function ui() { return window.AuditUI; }

  function list(items, className) {
    const { esc } = ui();
    const arr = Array.isArray(items) ? items : [];
    if (!arr.length) return '<div class="muted">Tidak ada data.</div>';
    return `<ul class="${className || 'list-plain'}">${arr.map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>`;
  }

  function scoreColor(score) {
    const s = Number(score);
    if (!Number.isFinite(s)) return 'var(--muted)';
    if (s >= 85) return 'var(--healthy)';
    if (s >= 70) return 'var(--accent)';
    if (s >= 50) return 'var(--prune)';
    return 'var(--critical)';
  }

  function renderAreas(scores) {
    const { esc, fmtScore, fmtPct } = ui();
    const areas = (scores && scores.areas) || {};
    const detail = (scores && scores.detail) || {};
    return `<div class="area-grid">${Object.keys(AREA_LABELS).map((key) => {
      const val = areas[key];
      const d = detail[key] || {};
      const l1 = d.layer1 !== undefined && d.layer1 !== null ? fmtScore(d.layer1) : '-';
      const l2 = d.layer2 !== undefined && d.layer2 !== null ? fmtScore(d.layer2) : '-';
      const w = d.weight !== undefined && d.weight !== null ? `${Math.round(Number(d.weight) * 100)}%` : '-';
      const counts = d.layer1Counts || {};
      const blend = d.blend || {};
      const pct = Number.isFinite(Number(val)) ? Math.max(0, Math.min(100, Number(val))) : 0;
      return `<div class="area-card">
        <div class="top"><span class="name">${esc(AREA_LABELS[key])}</span><span class="score" style="color:${scoreColor(val)}">${val === null || val === undefined ? '-' : fmtScore(val)}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${scoreColor(val)}"></div></div>
        <div class="meta">Bobot ${esc(w)} · L1 ${esc(l1)} · L2 ${esc(l2)}${blend.layer2Applied ? ` · blend L1 ${esc(fmtPct(blend.layer1))}/L2 ${esc(fmtPct(blend.layer2))}` : ' · L1 murni'}${counts.applicable !== undefined ? ` · ${esc(String(counts.passed ?? '-'))}/${esc(String(counts.applicable))} check lolos` : ''}</div>
      </div>`;
    }).join('')}</div>`;
  }

  function renderCheckRow(c) {
    const { esc } = ui();
    const passed = c.passed === true;
    const sev = c.critical ? 'critical' : (c.severity || 'low');
    return `<div class="check-row ${passed ? 'pass' : 'fail'}">
      <div class="head">
        <span class="icon" aria-hidden="true">${passed ? '✓' : '✗'}</span>
        <span class="label">${esc(c.label || c.id)}</span>
        <code class="muted">${esc(c.id)}</code>
        <span class="badge sev-${esc(sev)}">${esc(c.critical ? 'CRITICAL' : String(c.severity || '').toUpperCase())}</span>
        ${c.weight !== undefined ? `<span class="muted" style="font-size:11px">bobot ${esc(String(c.weight))}</span>` : ''}
      </div>
      ${c.message ? `<div class="msg">${esc(c.message)}</div>` : ''}
      ${c.evidence ? `<div class="ev">${esc(String(c.evidence).slice(0, 600))}</div>` : ''}
      ${!passed && c.recommendation ? `<div class="rec">→ ${esc(c.recommendation)}</div>` : ''}
    </div>`;
  }

  function renderLayer1(layer1) {
    const { esc } = ui();
    const checks = (layer1 && layer1.checks) || [];
    const applicable = checks.filter((c) => c.applicable !== false);
    const failed = applicable.filter((c) => c.passed === false);
    const passed = applicable.filter((c) => c.passed === true);
    const skipped = checks.length - applicable.length;
    const summary = (layer1 && layer1.summary) || {};
    const parts = [];
    parts.push(`<div class="card-sub" style="margin-bottom:10px">${esc(String(applicable.length))} check berlaku · <span style="color:var(--critical)">${esc(String(failed.length))} gagal</span> · <span style="color:var(--healthy)">${esc(String(passed.length))} lolos</span>${skipped ? ` · ${esc(String(skipped))} tidak berlaku` : ''}</div>`);
    if (!failed.length) parts.push('<div class="check-row pass"><div class="head"><span class="icon">✓</span><span class="label">Semua check Layer 1 yang berlaku lolos</span></div></div>');
    const groups = new Map();
    for (const c of failed) {
      const key = c.component || 'lain';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    for (const [comp, listChecks] of groups) {
      parts.push(`<div class="check-group-title">${esc(AREA_LABELS[comp] || comp)} — gagal (${listChecks.length})</div>`);
      parts.push(listChecks.map(renderCheckRow).join(''));
    }
    if (passed.length) {
      parts.push(`<label class="soft" style="display:inline-flex;align-items:center;gap:6px;margin:12px 0 6px;cursor:pointer;font-size:12.5px"><input type="checkbox" data-toggle-passed="1"> Tampilkan ${passed.length} check yang lolos</label>`);
      parts.push(`<div id="checks-passed" class="hidden">${passed.map(renderCheckRow).join('')}</div>`);
    }
    if (!checks.length) parts.push('<div class="muted">Tidak ada data check Layer 1.</div>');
    return parts.join('');
  }

  function renderLayer2(layer2, scores) {
    const { esc, fmtScore, fmtUsd } = ui();
    if (!layer2 || !layer2.status) return '<div class="muted">Layer 2 tidak dijalankan pada artikel ini.</div>';
    const usage = layer2.usage || {};
    const usageLine = `<div class="card-sub" style="margin-bottom:10px">Status: <span class="badge ${layer2.status === 'ok' ? 'healthy' : layer2.status === 'failed' ? 'critical' : 'neutral'}">${esc(layer2.status)}</span>${layer2.error ? ` · ${esc(layer2.error)}` : ''}${usage.model ? ` · model ${esc(usage.model)}` : ''}${usage.promptVersion ? ` · prompt v${esc(usage.promptVersion)}` : ''}${(usage.promptTokens || usage.outputTokens) ? ` · token ${esc(String(usage.promptTokens || 0))} in / ${esc(String(usage.outputTokens || 0))} out · ${esc(fmtUsd(usage.costUsd || 0))}` : ''}</div>`;
    const d = layer2.data;
    if (layer2.status !== 'ok' || !d) {
      return `${usageLine}<div class="muted">Tidak ada review LLM valid untuk artikel ini.</div>`;
    }
    const out = [usageLine];
    out.push(`<div class="kv" style="margin-bottom:12px"><div class="item"><div class="k">Ringkasan LLM</div><div class="v">${esc(d.summary || '-')}</div></div><div class="item"><div class="k">Saran bucket (referensi)</div><div class="v">${esc(d.suggested_bucket || '-')}</div></div></div>`);
    const dims = d.scores || {};
    out.push('<div class="area-grid">');
    for (const key of L2_DIMENSIONS) {
      const val = Number(dims[key]);
      out.push(`<div class="area-card"><div class="top"><span class="name">${esc(key)}</span><span class="score" style="color:${scoreColor(val)}">${Number.isFinite(val) ? esc(String(val)) : '-'}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0}%;background:${scoreColor(val)}"></div></div></div>`);
    }
    out.push('</div>');
    if (Array.isArray(d.strengths) && d.strengths.length) {
      out.push(`<div class="check-group-title">Kekuatan</div>${list(d.strengths)}`);
    }
    if (Array.isArray(d.issues) && d.issues.length) {
      out.push(`<div class="check-group-title">Isu dari LLM (${d.issues.length})</div>`);
      out.push(d.issues.map((it) => `<div class="check-row fail"><div class="head"><span class="icon">!</span><span class="label">${esc(it.dimension || '')}</span><span class="badge sev-${esc(it.severity || 'low')}">${esc(String(it.severity || '').toUpperCase())}</span></div><div class="msg">${esc(it.description || '')}</div>${it.evidence ? `<div class="ev">${esc(it.evidence)}</div>` : ''}</div>`).join(''));
    }
    if (Array.isArray(d.recommendations) && d.recommendations.length) {
      out.push('<div class="check-group-title">Rekomendasi LLM</div>');
      out.push(d.recommendations.map((r) => `<div class="rec-item"><div class="action">${esc(r.action || '')}</div><div class="meta">${esc(r.priority || '')} · ${esc(r.area || '')} · effort ${esc(r.effort || '')}</div></div>`).join(''));
    }
    if (d.freshness) {
      out.push(`<div class="check-group-title">Kesegaran konten</div><div class="soft">Perlu pembaruan: <b>${d.freshness.needs_update ? 'ya' : 'tidak'}</b></div>`);
      if (Array.isArray(d.freshness.outdated_claims) && d.freshness.outdated_claims.length) out.push(list(d.freshness.outdated_claims));
    }
    if (Array.isArray(d.citable_additions) && d.citable_additions.length) {
      out.push(`<div class="check-group-title">Saran data yang bisa dikutip</div>${list(d.citable_additions)}`);
    }
    return out.join('');
  }

  function renderPerformance(perf) {
    const { esc } = ui();
    if (!perf) return '<div class="muted">Layer 3 tidak dijalankan.</div>';
    const parts = [`<div class="card-sub" style="margin-bottom:8px">Status keseluruhan: <span class="badge ${perf.overall === 'ok' ? 'healthy' : perf.overall === 'failed' ? 'critical' : 'neutral'}">${esc(perf.overall || '-')}</span></div>`];
    for (const name of ['gsc', 'ga4']) {
      const p = perf[name] || {};
      parts.push(`<div class="soft" style="margin-bottom:4px"><b>${esc(name.toUpperCase())}</b>: ${esc(p.status || 'tidak ada data')}${p.reason ? ` — ${esc(p.reason)}` : ''}${p.error ? ` — ${esc(p.error)}` : ''}</div>`);
      if (p.metrics && typeof p.metrics === 'object') {
        parts.push(`<div class="kv" style="margin-bottom:8px">${Object.entries(p.metrics).map(([k, v]) => `<div class="item"><div class="k">${esc(k)}</div><div class="v">${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</div></div>`).join('')}</div>`);
      }
    }
    return parts.join('');
  }

  // Status index GSC + keputusan regenerasi artikel (dari layer3.gsc / performance.index).
  function renderGscIndex(gsc) {
    const { esc, fmtNum, fmtPct, fmtDate } = ui();
    if (!gsc || !gsc.gscGroup) {
      return '<div class="muted" style="margin-bottom:10px">Status index GSC belum tersedia untuk artikel ini (Layer 3 dilewati atau GSC belum tersambung).</div>';
    }
    const badge = ui().gscBadge(gsc.gscGroup, gsc.gscGroupLabel);
    const crawls = gsc.lastCrawlTime ? fmtDate(gsc.lastCrawlTime) : '-';
    const items = [
      ['Kelompok GSC', badge],
      ['Status index', esc(gsc.indexStatus || '-') + (gsc.indexStatusInferred ? ' <span class="muted">(disimpulkan dari impresi)</span>' : '')],
      ['Verdict URL Inspection', esc(gsc.verdict || '-')],
      ['Coverage state', esc(gsc.coverageState || '-')],
      ['Posisi rata-rata', gsc.gscPosition === null || gsc.gscPosition === undefined ? '-' : esc(String(gsc.gscPosition))],
      ['Klik / impresi / CTR', `${fmtNum(gsc.gscClicks || 0)} / ${fmtNum(gsc.gscImpressions || 0)} / ${gsc.gscCtr === null || gsc.gscCtr === undefined ? '-' : fmtPct(gsc.gscCtr)}`],
      ['Crawl terakhir (Google)', esc(crawls)],
    ];
    const regen = gsc.regenerate
      ? `<div class="check-row fail" style="margin-top:10px"><div class="head"><span class="badge prune">↻ PERLU REGENERASI + RE-INDEX</span><span class="label">${esc(gsc.regenerateRank === 1 ? 'Prioritas 1 — tidak terindex' : 'Prioritas 2 — terindex bawah')}</span></div><div class="msg">${esc(gsc.regenerateReason || 'Tulis ulang artikel lalu ajukan index ulang.')}</div></div>`
      : (gsc.regenerateReason ? `<div class="card-sub" style="margin-top:8px">${esc(gsc.regenerateReason)}</div>` : '');
    return `<div style="margin-bottom:12px"><div class="check-group-title">Status index Google Search Console</div>
      <div class="kv">${items.map(([k, v]) => `<div class="item"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`).join('')}</div>${regen}</div>`;
  }

  function renderOverlaps(article, overlaps) {
    const { esc, fmtPct, bucketBadge } = ui();
    const listOv = Array.isArray(overlaps) ? overlaps : [];
    if (!listOv.length) return '<div class="muted">Tidak ada pasangan kanibal/duplikat yang dilaporkan untuk artikel ini.</div>';
    return listOv.map((o) => {
      const otherId = o.wpPostIdA === article.wpPostId ? o.wpPostIdB : o.wpPostIdA;
      const otherTitle = o.wpPostIdA === article.wpPostId ? o.titleB : o.titleA;
      const otherBucket = o.wpPostIdA === article.wpPostId ? o.bucketB : o.bucketA;
      const comp = [
        ['Judul', o.titleSim], ['Keyword', o.keywordSim], ['Slug', o.slugSim], ['Shingle', o.contentShingleSim], ['TF-IDF', o.contentTfidfSim],
      ];
      return `<div class="check-row fail" style="border-color:rgba(192,132,252,.3);background:rgba(192,132,252,.05)">
        <div class="head" style="justify-content:space-between">
          <span class="label"><a href="#" data-open-article data-site="${esc(article.siteId)}" data-post="${esc(String(otherId))}">#${esc(String(otherId))} — ${esc(otherTitle || 'Artikel')}</a></span>
          <span>${bucketBadge(otherBucket)} <span class="badge kind">${esc(o.kind || '-')}</span></span>
        </div>
        <div class="msg" style="display:flex;align-items:center;gap:10px"><span class="score" style="min-width:58px">${esc(fmtPct(o.overall))}</span><span>${esc(o.reason || '')}</span></div>
        <div class="kv" style="margin-top:8px">${comp.map(([k, v]) => `<div class="item"><div class="k">${esc(k)}</div><div class="v" style="font-size:12px">${esc(fmtPct(v))}</div></div>`).join('')}</div>
        <div class="msg soft" style="margin-top:6px">shouldMerge: <b>${o.details && o.details.shouldMerge ? 'ya' : 'tidak'}</b> · cannibalizing: <b>${o.details && o.details.cannibalizing ? 'ya' : 'tidak'}</b></div>
      </div>`;
    }).join('');
  }

  function renderHistory(history) {
    const { esc, fmtScore, fmtDate, bucketBadge } = ui();
    const rows = Array.isArray(history) ? history : [];
    if (!rows.length) return '<div class="muted">Belum ada riwayat audit lain untuk artikel ini.</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Batch</th><th class="num">Skor</th><th>Bucket</th><th>Status batch</th><th>Waktu audit</th></tr></thead><tbody>${rows.map((h) => `<tr><td><code>${esc(h.batchId)}</code></td><td class="num">${esc(fmtScore(h.totalScore))}</td><td>${bucketBadge(h.actionBucket)}</td><td>${esc(h.batchStatus || '-')}</td><td class="nowrap">${esc(fmtDate(h.auditedAt))}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function renderTaxonomy(article) {
    const { esc } = ui();
    const flags = article.taxonomyFlags || (article.layer3 && article.layer3.taxonomyFlags) || [];
    if (!Array.isArray(flags) || !flags.length) return '<div class="muted">Tidak ada flag taksonomi untuk artikel ini.</div>';
    return `<div class="chips">${flags.map((f) => `<span class="chip">${esc(typeof f === 'string' ? f : (f.code || f.kind || JSON.stringify(f)))}${f.detail || f.message ? `: ${esc(f.detail || f.message)}` : ''}</span>`).join('')}</div>`;
  }

  function renderArticleDetail(data) {
    const { esc, fmtScore, fmtDate, fmtPct, bucketBadge, priorityBadge } = ui();
    const a = data.article || {};
    const scores = a.scores || {};
    const total = a.totalScore !== null && a.totalScore !== undefined ? Number(a.totalScore) : NaN;
    const ringColor = scoreColor(total);
    const reasons = Array.isArray(scores.reasons) ? scores.reasons : [];
    const gen = a.generator || {};
    const recon = a.reconciliation || {};
    const cats = (a.categories || []).map((c) => (typeof c === 'string' ? c : (c.name || c.slug || ''))).filter(Boolean);
    const tags = (a.tags || []).map((t) => (typeof t === 'string' ? t : (t.name || t.slug || ''))).filter(Boolean);
    const out = [];

    out.push(`<div class="detail-hero">
      <div class="score-ring" style="--p:${Number.isFinite(total) ? Math.max(0, Math.min(100, total)) : 0};--ring:${ringColor}"><span class="num" style="color:${ringColor}">${Number.isFinite(total) ? esc(fmtScore(total)) : '-'}</span><span class="of">/100</span></div>
      <div class="hero-meta">
        <div class="row">${bucketBadge(a.actionBucket)} ${priorityBadge(a.priority)} <span class="badge neutral">effort ${esc(a.effort || '-')}</span>${a.llmStatus ? `<span class="badge ${a.llmStatus === 'ok' ? 'healthy' : a.llmStatus === 'failed' ? 'critical' : 'neutral'}">LLM ${esc(a.llmStatus)}</span>` : ''}${a.performanceStatus ? `<span class="badge neutral">perf ${esc(a.performanceStatus)}</span>` : ''}${a.gsc && a.gsc.gscGroup ? ui().gscBadge(a.gsc.gscGroup, a.gsc.gscGroupLabel) : ''}${a.gsc && a.gsc.regenerate ? '<span class="badge prune">↻ regenerasi</span>' : ''}</div>
        <div class="url">Situs <b>${esc(a.siteId || '-')}</b> · post #${esc(String(a.wpPostId ?? '-'))} · ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.url)}</a>` : 'tanpa URL'}</div>
      </div>
    </div>`);

    if (reasons.length) out.push(`<div class="card" style="margin-bottom:14px"><div class="card-sub">${reasons.map((r) => `<div>• ${esc(String(r))}</div>`).join('')}</div></div>`);

    out.push(renderAreas(scores));

    // Informasi artikel
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:10px">Informasi artikel</div><div class="kv">
      <div class="item"><div class="k">Keyword target</div><div class="v"><b>${esc(a.keyword || '-')}</b></div></div>
      <div class="item"><div class="k">Slug</div><div class="v"><code>${esc(a.slug || '-')}</code></div></div>
      <div class="item"><div class="k">Jumlah kata</div><div class="v">${esc(String(a.wordCount ?? '-'))}</div></div>
      <div class="item"><div class="k">Terbit / diubah</div><div class="v">${esc(fmtDate(a.publishedAt))}${a.modifiedAt ? ` · ${esc(fmtDate(a.modifiedAt))}` : ''}</div></div>
      <div class="item"><div class="k">Intent</div><div class="v">${esc(a.intent || '-')}${a.intentConfidence !== null && a.intentConfidence !== undefined ? ` (${esc(fmtPct(a.intentConfidence))})` : ''}</div></div>
      <div class="item"><div class="k">Klaster</div><div class="v">${esc(a.clusterLabel || a.clusterId || '-')}</div></div>
      <div class="item"><div class="k">Cohort</div><div class="v">${esc(a.cohortWeek || '-')} · ${esc(a.cohortMonth || '-')}</div></div>
      <div class="item"><div class="k">Overlap maks</div><div class="v">${a.overlapMax ? `${esc(fmtPct(a.overlapMax))}${a.overlapKind ? ` · ${esc(a.overlapKind)}` : ''}` : '-'}</div></div>
      <div class="item"><div class="k">Target kanonik</div><div class="v">${a.canonicalTarget ? `#${esc(String(a.canonicalTarget))}` : '-'}</div></div>
      <div class="item"><div class="k">Rekonsiliasi generator</div><div class="v">${esc(recon.status || recon.kinds?.join(', ') || '-')}${gen.generatorArticleId ? ` · generator #${esc(String(gen.generatorArticleId))}` : ''}</div></div>
      <div class="item"><div class="k">Generator / prompt / model</div><div class="v">${esc(gen.generator || '-')} · ${esc(gen.promptVersion || '-')} · ${esc(gen.aiModel || '-')}</div></div>
      <div class="item"><div class="k">Meta title / description</div><div class="v">${esc(a.metaTitle || '-')}<br><span class="soft">${esc(a.metaDescription || '(kosong)')}</span></div></div>
      <div class="item"><div class="k">Sumber data</div><div class="v">${esc(a.sourceLabel || '-')}${recon.source ? ` · recon: ${esc(recon.source)}` : ''}${recon.detail ? ` · ${esc(recon.detail)}` : ''}</div></div>
      <div class="item"><div class="k">Hash konten</div><div class="v"><code>${esc(String(a.contentHash || '-').slice(0, 16))}</code></div></div>
    </div>
    <div style="margin-top:10px"><div class="k" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:650;margin-bottom:4px">Kategori</div><div class="chips">${cats.length ? cats.map((c) => `<span class="chip">${esc(c)}</span>`).join('') : '<span class="muted">Tidak ada kategori</span>'}</div></div>
    <div style="margin-top:10px"><div class="k" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:650;margin-bottom:4px">Tag</div><div class="chips">${tags.length ? tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('') : '<span class="muted">Tidak ada tag</span>'}</div></div>
    </div>`);

    // Top issues & recommendations
    const issues = Array.isArray(a.topIssues) ? a.topIssues : [];
    const recs = Array.isArray(a.recommendations) ? a.recommendations : [];
    out.push('<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:10px">Isu utama &amp; rekomendasi</div>');
    if (issues.length) {
      out.push(issues.slice(0, 12).map((it) => `<div class="check-row ${it.severity === 'critical' || it.severity === 'high' ? 'fail' : ''}" style="margin-bottom:6px"><div class="head"><span class="badge sev-${esc(it.severity || 'low')}">${esc(String(it.severity || 'info').toUpperCase())}</span>${it.layer !== undefined ? `<span class="muted" style="font-size:11px">layer ${esc(String(it.layer))}</span>` : ''}<span class="label">${esc(it.message || '')}</span></div>${it.evidence ? `<div class="ev">${esc(String(it.evidence).slice(0, 400))}</div>` : ''}</div>`).join(''));
    } else {
      out.push('<div class="muted" style="margin-bottom:8px">Tidak ada isu utama.</div>');
    }
    if (recs.length) {
      out.push('<div class="check-group-title">Rekomendasi</div>');
      out.push(recs.slice(0, 15).map((r) => `<div class="rec-item"><div class="action">${esc(r.action || '')}</div><div class="meta">${esc(r.priority || '-')} · ${esc(r.area || '-')} · effort ${esc(r.effort || '-')}${r.source ? ` · sumber ${esc(r.source)}` : ''}</div></div>`).join(''));
    }
    out.push('</div>');

    // Layer 1
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:4px">Layer 1 — Deterministic checks</div>${renderLayer1(a.layer1)}</div>`);

    // Layer 2
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:6px">Layer 2 — Review LLM (Gemini)</div>${renderLayer2(a.layer2, scores)}</div>`);

    // Layer 3
    const regenerateAction = a.gsc && a.gsc.regenerate
      ? `<div style="margin-top:12px"><button class="btn primary" type="button" data-regenerate-article data-site="${esc(a.siteId || '')}" data-post="${esc(String(a.wpPostId || ''))}">Regenerasi + re-index</button></div>`
      : '';
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:6px">Layer 3 — Status Index GSC, Performa &amp; data eksternal</div>${renderGscIndex(a.gsc)}${regenerateAction}${renderPerformance(a.performance)}${articleTaxonomy(a)}${articleComparison(a)}</div>`);

    // Overlaps
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:8px">Kemiripan dengan artikel lain</div>${renderOverlaps(a, data.overlaps)}</div>`);

    // History
    out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:8px">Riwayat audit</div>${renderHistory(data.history)}</div>`);

    // Excerpt
    if (a.contentTextExcerpt) {
      out.push(`<div class="card" style="margin-bottom:14px"><div class="card-title" style="margin-bottom:8px">Cuplikan teks konten</div><pre class="excerpt">${esc(a.contentTextExcerpt)}</pre></div>`);
    }

    return out.join('');
  }

  function articleTaxonomy(a) {
    const { esc } = ui();
    const flags = a.taxonomyFlags || (a.layer3 && a.layer3.taxonomyFlags) || [];
    if (!Array.isArray(flags) || !flags.length) return '';
    return `<div style="margin-top:10px"><div class="check-group-title">Flag taksonomi</div><div class="chips">${flags.map((f) => `<span class="chip">${esc(typeof f === 'string' ? f : (f.code || f.kind || JSON.stringify(f)))}${f.detail || f.message ? `: ${esc(f.detail || f.message)}` : ''}</span>`).join('')}</div></div>`;
  }

  function articleComparison(a) {
    const { esc } = ui();
    const c = a.comparison;
    if (!c || (typeof c === 'object' && !Object.keys(c).length)) return '';
    return `<div style="margin-top:10px"><div class="check-group-title">Perbandingan dengan audit sebelumnya</div><pre class="excerpt">${esc(JSON.stringify(c, null, 2))}</pre></div>`;
  }

  window.AuditDetail = { renderArticleDetail };
})();
