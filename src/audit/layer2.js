'use strict';

const { renderTemplate } = require('./schema');
const { GeminiClient } = require('./geminiClient');
const { validateLayer2 } = require('../lib/validate');
const { todayInTz, truncate, round } = require('../lib/util');
const { SEVERITY_ORDER } = require('./scoring');

function truncateAtWord(text, maxChars) {
  const s = String(text || '');
  const max = Number(maxChars) || 9000;
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()} … [teks dipotong]`;
}

// Ringkasan temuan Layer 1 untuk konteks LLM (hanya check yang relevan + yang gagal).
function buildLayer1Summary({ checks = [], layer1Scores = null, maxFailed = 18 } = {}) {
  const applicable = checks.filter((c) => c.applicable);
  const failed = applicable
    .filter((c) => c.passed === false)
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.weight - a.weight);
  const lines = [];
  if (layer1Scores) {
    const parts = Object.entries(layer1Scores).map(([k, v]) => `${k} ${v.score}`);
    lines.push(`Skor deterministik per area (0-100): ${parts.join(', ')}.`);
  }
  lines.push(`Check lulus: ${applicable.length - failed.length} dari ${applicable.length} applicable.`);
  if (!failed.length) {
    lines.push('Tidak ada check Layer 1 yang gagal.');
  } else {
    lines.push('Check yang GAGAL (id — label: pesan [bukti]):');
    for (const c of failed.slice(0, maxFailed)) {
      const sev = c.critical ? 'CRITICAL' : String(c.severity || '').toUpperCase();
      const ev = c.evidence ? ` [bukti: "${truncate(c.evidence, 110)}"]` : '';
      lines.push(`- (${c.component}/${sev}) ${c.id} — ${c.label}: ${c.message}${ev}`);
    }
    if (failed.length > maxFailed) lines.push(`- ... dan ${failed.length - maxFailed} temuan lain.`);
  }
  return lines.join('\n');
}

function buildArticlePayload({ article, page, keyword, intent, clusterLabel, config }) {
  const contentText = page ? page.contentText : article.contentText;
  return {
    wp_post_id: article.wpPostId,
    url: page?.url || article.url,
    meta_title: page?.title || '',
    wp_title: article.title || '',
    meta_description: page?.metaDescription || '',
    slug: article.slug || '',
    keyword,
    intent: intent || null,
    cluster_label: clusterLabel || null,
    published_at: article.publishedAt || '',
    modified_at: article.modifiedAt || '',
    word_count: page ? page.wordCount : undefined,
    categories: (article.categories || []).map((c) => c.name),
    tags: (article.tags || []).map((t) => t.name),
    headings: ((page && page.headings) || []).map((h) => `H${h.level}: ${h.text}`).slice(0, 40),
    content_text: truncateAtWord(contentText, config.llm?.maxContentChars || 9000),
    faq: ((page && page.faq) || []).slice(0, 8),
    links: {
      internal: (page?.links || []).filter((l) => l.isInternal && !l.isSelf).length,
      external: (page?.links || []).filter((l) => l.isExternal).length,
      internal_samples: (page?.links || []).filter((l) => l.isInternal && !l.isSelf).slice(0, 8).map((l) => l.resolved),
      external_samples: (page?.links || []).filter((l) => l.isExternal).slice(0, 8).map((l) => l.resolved),
    },
    images: {
      count: (page?.images || []).length,
      missing_alt: (page?.images || []).filter((i) => !i.hasAlt).length,
    },
  };
}

function buildPrompt({ promptTemplate, outputSchema, article, page, keyword, intent, clusterLabel, checks, layer1Scores, site, config, now = new Date(), layer1Summary = null }) {
  const payload = buildArticlePayload({ article, page, keyword, intent, clusterLabel, config });
  const summary = layer1Summary !== null ? layer1Summary : buildLayer1Summary({ checks, layer1Scores });
  const vars = {
    current_date: todayInTz(site.timezone || config.timezone || 'Asia/Jakarta', now),
    site_name: site.name || site.id || '',
    site_url: site.url || '',
    language: site.language || 'id',
    keyword: keyword || '(tidak diketahui)',
    intent: intent || 'informational',
    cluster_label: clusterLabel || '-',
    published_at: String(article.publishedAt || '').slice(0, 10),
    layer1_summary: summary,
    article_json: JSON.stringify(payload, null, 2),
    output_schema: JSON.stringify(outputSchema, null, 2),
  };
  return renderTemplate(promptTemplate.body, vars);
}

function emptyUsage(model, promptVersion) {
  return {
    model, promptVersion, promptTokens: 0, outputTokens: 0, costUsd: 0, attempts: 0, estimated: false,
  };
}

// Jalankan Layer 2 untuk satu artikel. Selalu mengembalikan objek (tidak melempar).
// ctx: { article, page, keyword, intent, clusterLabel, checks, layer1Scores, site, config,
//        promptTemplate, outputSchema, apiKey, model, client?, skipReason?, now?, temperature? }
async function runLayer2(ctx) {
  const { config, promptTemplate, outputSchema } = ctx;
  const llm = config.llm || {};
  const model = ctx.model || llm.model || 'gemini-3.5-flash-lite';
  const promptVersion = promptTemplate.version;
  const base = { status: 'skipped', data: null, error: null, usage: emptyUsage(model, promptVersion), rawText: '' };

  if (llm.enabled === false) return { ...base, error: 'Layer 2 dinonaktifkan di config (llm.enabled=false)' };
  if (ctx.skipReason) return { ...base, error: ctx.skipReason };
  const client = ctx.client || new GeminiClient({
    apiKey: ctx.apiKey || process.env.GEMINI_API_KEY || '',
    model,
    timeoutMs: Number(llm.timeoutMs || 45000),
    retries: Number(llm.retries ?? 2),
    retryBaseMs: Number(llm.retryBaseMs || 2000),
    priceInputPerMTok: Number(ctx.priceInputPerMTok ?? llm.priceInputPerMTok ?? 0.1),
    priceOutputPerMTok: Number(ctx.priceOutputPerMTok ?? llm.priceOutputPerMTok ?? 0.4),
    estimateCharsPerToken: Number(llm.estimateCharsPerToken || 4),
    logger: ctx.logger || null,
    fetchImpl: ctx.fetchImpl || null,
  });
  // Estimasi token/biaya tidak memanggil API, jadi boleh dijalankan tanpa API key.
  if (!ctx.client && !ctx.estimateOnly && !(ctx.apiKey || process.env.GEMINI_API_KEY)) {
    return { ...base, error: 'GEMINI_API_KEY belum diisi; Layer 2 dilewati' };
  }

  const now = ctx.now || new Date();
  const prompt = buildPrompt({ ...ctx, now, promptTemplate, outputSchema, config });
  const temperature = Number(ctx.temperature ?? llm.temperature ?? 0.2);
  const maxOutputTokens = Number(llm.maxOutputTokens || 2048);

  if (ctx.estimateOnly) {
    const est = typeof client.estimate === 'function' ? client.estimate({ prompt, expectedOutputTokens: 600 }) : { promptTokens: 0, outputTokens: 0, costUsd: 0 };
    return {
      ...base,
      error: 'Mode estimasi (tanpa panggilan LLM)',
      usage: { model, promptVersion, promptTokens: est.promptTokens, outputTokens: est.outputTokens, costUsd: est.costUsd, attempts: 0, estimated: true },
      estimated: true,
    };
  }

  const usage = emptyUsage(model, promptVersion);
  let promptText = prompt;
  let lastError = null;
  let lastStatus = 'failed';
  const maxCalls = 2;

  for (let call = 1; call <= maxCalls; call++) {
    const res = await client.generateJson({ prompt: promptText, schema: outputSchema, temperature, maxOutputTokens });
    usage.attempts += 1;
    usage.promptTokens += Number(res.usage?.promptTokens || 0);
    usage.outputTokens += Number(res.usage?.outputTokens || 0);
    usage.costUsd = round(usage.costUsd + Number(res.costUsd || 0), 6);
    usage.estimated = usage.estimated || Boolean(res.usage?.estimated);
    usage.model = res.model || model;

    if (!res.ok) {
      lastError = res.error || 'Panggilan LLM gagal';
      lastStatus = res.noRetry ? 'skipped' : 'failed';
      if (res.noRetry) break;
      // Error HTTP/network: client sudah retry internal; jangan repair.
      break;
    }

    const validation = validateLayer2(res.data);
    if (validation.ok) {
      return {
        status: 'ok', data: validation.data, error: null, usage, rawText: truncate(String(res.text || ''), 4000),
      };
    }

    lastStatus = 'failed';
    lastError = `Validasi schema gagal: ${validation.errors.slice(0, 6).join('; ')}`;
    if (call < maxCalls) {
      const prev = truncate(String(res.text || ''), 3000);
      promptText = `${prompt}\n\n# Perbaikan output (WAJIB)\nJSON sebelumnya ditolak validator dengan alasan:\n${validation.errors.slice(0, 10).map((e) => `- ${e}`).join('\n')}\n\nJSON sebelumnya (tidak valid):\n${prev}\n\nKembalikan HANYA JSON valid sesuai schema di atas. Perbaiki semua kesalahan validasi. Tanpa markdown, tanpa penjelasan.`;
    }
  }

  return {
    status: lastStatus, data: null, error: lastError || 'Layer 2 gagal', usage, rawText: '',
  };
}

module.exports = {
  runLayer2, buildPrompt, buildLayer1Summary, buildArticlePayload, truncateAtWord,
};
