'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseFrontMatter, loadPromptTemplate, loadOutputSchema, renderTemplate, toGeminiSchema,
} = require('../src/audit/schema');
const { validateLayer2 } = require('../src/lib/validate');
const { runLayer2, buildPrompt, truncateAtWord } = require('../src/audit/layer2');
const { GeminiClient, extractText, parseJsonText } = require('../src/audit/geminiClient');
const { runAudit } = require('../src/audit/engine');
const {
  ROOT, FIXED_NOW_DATE, tmpDir, cleanupTempDirs, loadConfig, validLayer2Data, mockGeminiClient, geminiSuccess,
  buildFixtures, baseAuditOptions, silentLogger,
} = require('./helpers/testUtils');

const config = loadConfig();
const promptTemplate = loadPromptTemplate('prompts/layer2-review.md');
const { schema: outputSchema } = loadOutputSchema('prompts/layer2-review.schema.json');

test.after(() => cleanupTempDirs());

const SITE = { id: 'site-a', name: 'Situs A', url: 'https://site-a.example', timezone: 'Asia/Jakarta', language: 'id' };

function sampleArticle() {
  return {
    wpPostId: 101, url: 'https://site-a.example/konsultan-seo-jakarta/', slug: 'konsultan-seo-jakarta',
    title: 'Konsultan SEO Jakarta', publishedAt: '2026-11-29T03:00:00Z', modifiedAt: '2026-11-29T03:00:00Z',
    categories: [{ name: 'SEO' }], tags: [{ name: 'SEO' }, { name: 'Jakarta' }],
  };
}

function baseCtx(overrides = {}) {
  return {
    article: sampleArticle(),
    page: null,
    keyword: 'konsultan seo jakarta',
    intent: 'transactional',
    clusterLabel: 'Konsultan / Seo / Jakarta',
    checks: [
      { id: 'word_count_ok', component: 'content', label: 'Panjang konten', weight: 4, severity: 'high', critical: false, applicable: true, passed: true, message: '800 kata', evidence: '' },
      { id: 'meta_desc_present', component: 'onPage', label: 'Meta description ada', weight: 2, severity: 'high', critical: false, applicable: true, passed: false, message: 'Meta description tidak ada', evidence: '' },
    ],
    layer1Scores: { technical: { score: 100 }, content: { score: 95 }, onPage: { score: 80 } },
    site: SITE, config, promptTemplate, outputSchema, apiKey: 'test-key', model: 'gemini-3.5-flash-lite',
    now: FIXED_NOW_DATE, logger: silentLogger(),
    ...overrides,
  };
}

// ------------------------------------------------------------------ prompt & schema

test('prompt berversi: front matter, placeholder, hash, dan schema dimuat dari folder prompts/', () => {
  assert.equal(promptTemplate.version, '1.0.0');
  assert.equal(promptTemplate.id, 'layer2-content-review');
  assert.match(promptTemplate.hash, /^[0-9a-f]{16}$/);
  for (const key of ['current_date', 'site_name', 'site_url', 'language', 'keyword', 'intent', 'cluster_label', 'published_at', 'layer1_summary', 'article_json']) {
    assert.ok(promptTemplate.placeholders.includes(key), `placeholder ${key}`);
  }
  assert.equal(outputSchema.type, 'object');
  assert.ok(outputSchema.required.includes('scores'));
  assert.ok(outputSchema.required.includes('recommendations'));
  assert.ok(promptTemplate.body.includes('intent_fit'));
});

test('parseFrontMatter & renderTemplate: mendukung CRLF, tanpa front matter, placeholder hilang, dan objek JSON', () => {
  const crlf = '---\r\nid: x\r\nversion: 2.1.0\r\n---\r\nIsi {{a}} dan {{ b.c }} serta {{kosong}}.';
  const { meta, body } = parseFrontMatter(crlf);
  assert.equal(meta.id, 'x');
  assert.equal(meta.version, '2.1.0');
  assert.equal(body, 'Isi {{a}} dan {{ b.c }} serta {{kosong}}.');
  assert.match(renderTemplate(body, { a: 'satu', 'b.c': { x: 1 } }), /^Isi satu dan \{"x":1\} serta \.$/);
  const noFm = parseFrontMatter('Hanya teks biasa');
  assert.deepEqual(noFm.meta, {});
  assert.equal(noFm.body, 'Hanya teks biasa');
  assert.throws(() => loadPromptTemplate('prompts/tidak-ada.md'), /File prompt tidak ditemukan/);
  const badPrompt = path.join(tmpDir('prompt'), 'tanpa-versi.md');
  fs.writeFileSync(badPrompt, '---\nid: x\n---\nIsi tanpa versi', 'utf8');
  assert.throws(() => loadPromptTemplate(badPrompt), /tidak memiliki 'version'/);
  assert.throws(() => loadOutputSchema('prompts/tidak-ada.json'), /File schema output tidak ditemukan/);
});

test('toGeminiSchema membuang properti yang tidak didukung Gemini tanpa mengubah schema asli', () => {
  const g = toGeminiSchema(outputSchema);
  assert.equal(g.additionalProperties, undefined);
  assert.equal(g.$schema, undefined);
  assert.equal(g.type, 'object');
  assert.equal(g.properties.scores.type, 'object');
  assert.equal(g.properties.scores.additionalProperties, undefined);
  assert.equal(g.properties.scores.properties.intent_fit.type, 'integer');
  assert.ok(Array.isArray(g.properties.issues.items.required));
  assert.ok(outputSchema.additionalProperties === false, 'schema asli tidak dimutasi');
});

test('buildPrompt mengisi semua placeholder dan menyertakan ringkasan Layer 1 serta artikel', () => {
  const prompt = buildPrompt({
    promptTemplate, outputSchema, article: sampleArticle(), page: null, keyword: 'konsultan seo jakarta',
    intent: 'transactional', clusterLabel: 'Klaster A', checks: baseCtx().checks, layer1Scores: baseCtx().layer1Scores,
    site: SITE, config, now: FIXED_NOW_DATE,
  });
  assert.ok(!/\{\{[^}]+\}\}/.test(prompt), 'tidak ada placeholder tersisa');
  assert.match(prompt, /Konsultan SEO Jakarta/);
  assert.match(prompt, /Situs A \(https:\/\/site-a\.example\)/);
  assert.match(prompt, /meta_desc_present/);
  assert.match(prompt, /Check lulus: 1 dari 2 applicable/);
  assert.match(prompt, /"wp_post_id": 101/);
  assert.match(prompt, /"cluster_label": "Klaster A"/);
  assert.equal(truncateAtWord('satu dua tiga empat lima', 12), 'satu dua … [teks dipotong]');
  assert.equal(truncateAtWord('pendek', 100), 'pendek');
});

// ------------------------------------------------------------------ validasi schema

test('validateLayer2 menerima output valid dan menolak variasi yang melanggar schema', () => {
  const ok = validateLayer2(validLayer2Data());
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.data.scores.intent_fit, 90);

  const cases = [
    ['skor di atas 100', validLayer2Data({ scores: { ...validLayer2Data().scores, intent_fit: 101 } }), /scores\.intent_fit/],
    ['skor bukan bilangan bulat', validLayer2Data({ scores: { ...validLayer2Data().scores, eeat: 85.5 } }), /scores\.eeat/],
    ['field asing di root', { ...validLayer2Data(), catatan: 'x' }, /Unrecognized key|catatan/],
    ['field asing di scores', validLayer2Data({ scores: { ...validLayer2Data().scores, extra: 1 } }), /Unrecognized key/],
    ['bucket tidak dikenal', validLayer2Data({ suggested_bucket: 'DELETE' }), /suggested_bucket/],
    ['rekomendasi kurang dari 2', validLayer2Data({ recommendations: [] }), /recommendations/],
    ['summary terlalu pendek', validLayer2Data({ summary: 'pendek' }), /summary/],
    ['area rekomendasi tidak dikenal', validLayer2Data({ recommendations: [{ action: 'Lakukan sesuatu yang panjang', area: 'magic', priority: 'P2', effort: 'low' }, { action: 'Lakukan hal lain yang panjang', area: 'seo', priority: 'P2', effort: 'low' }] }), /recommendations\.0\.area/],
    ['prioritas tidak valid', validLayer2Data({ recommendations: [{ action: 'Lakukan sesuatu yang panjang', area: 'seo', priority: 'P0', effort: 'low' }, { action: 'Lakukan hal lain yang panjang', area: 'seo', priority: 'P2', effort: 'low' }] }), /recommendations\.0\.priority/],
    ['freshness bukan boolean', validLayer2Data({ freshness: { needs_update: 'tidak', outdated_claims: [] } }), /freshness\.needs_update/],
    ['issues bukan array objek valid', validLayer2Data({ issues: [{ dimension: 'eeat', severity: 'urgent', description: 'Tanpa sumber' }] }), /issues\.0\.severity/],
  ];
  for (const [label, data, re] of cases) {
    const res = validateLayer2(data);
    assert.equal(res.ok, false, label);
    assert.equal(res.data, null);
    assert.ok(res.errors.some((e) => re.test(e)), `${label}: ${res.errors.join(' | ')}`);
  }
});

// ------------------------------------------------------------------ runLayer2 (mock client)

test('runLayer2 sukses: satu panggilan, output tervalidasi, usage & biaya tercatat', async () => {
  const data = validLayer2Data();
  const client = mockGeminiClient(() => geminiSuccess(data));
  const res = await runLayer2(baseCtx({ client }));
  assert.equal(res.status, 'ok');
  assert.equal(res.error, null);
  assert.deepEqual(res.data, data);
  assert.equal(client.calls.length, 1);
  const args = client.calls[0];
  assert.equal(args.schema, outputSchema);
  assert.equal(args.temperature, 0.2);
  assert.equal(args.maxOutputTokens, 2048);
  assert.ok(!/\{\{[^}]+\}\}/.test(args.prompt));
  assert.match(args.prompt, /konsultan seo jakarta/);
  assert.deepEqual(res.usage, {
    model: 'gemini-3.5-flash-lite', promptVersion: '1.0.0', promptTokens: 1200, outputTokens: 300, costUsd: 0.00036, attempts: 1, estimated: false,
  });
  assert.match(res.rawText, /"intent_fit":90/);
});

test('runLayer2 memperbaiki output: panggilan kedua membawa pesan validator dan mengakumulasi usage', async () => {
  const invalid = validLayer2Data({ scores: { ...validLayer2Data().scores, intent_fit: 150 } });
  const valid = validLayer2Data({ scores: { ...validLayer2Data().scores, intent_fit: 88 } });
  const client = mockGeminiClient((args, n) => geminiSuccess(n === 1 ? invalid : valid));
  const res = await runLayer2(baseCtx({ client }));
  assert.equal(res.status, 'ok');
  assert.equal(res.data.scores.intent_fit, 88);
  assert.equal(client.calls.length, 2);
  assert.match(client.calls[1].prompt, /# Perbaikan output \(WAJIB\)/);
  assert.match(client.calls[1].prompt, /intent_fit/);
  assert.equal(res.usage.attempts, 2);
  assert.equal(res.usage.promptTokens, 2400);
  assert.equal(res.usage.outputTokens, 600);
  assert.equal(res.usage.costUsd, 0.00072);
});

test('runLayer2 gagal setelah dua output tidak valid: status failed dengan pesan validator', async () => {
  const client = mockGeminiClient(() => geminiSuccess({ ...validLayer2Data(), suggested_bucket: 'HAPUS' }));
  const res = await runLayer2(baseCtx({ client }));
  assert.equal(res.status, 'failed');
  assert.equal(res.data, null);
  assert.equal(client.calls.length, 2);
  assert.match(res.error, /Validasi schema gagal/);
  assert.match(res.error, /suggested_bucket/);
  assert.equal(res.usage.attempts, 2);
  assert.equal(res.usage.costUsd, 0.00072);
});

test('runLayer2: error panggilan LLM tidak memicu repair; noRetry → skipped; klien melempar error ditangani', async () => {
  const failClient = mockGeminiClient(() => ({ ok: false, error: 'Gemini HTTP 500: internal', noRetry: false }));
  const failed = await runLayer2(baseCtx({ client: failClient }));
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Gemini HTTP 500: internal');
  assert.equal(failClient.calls.length, 1);
  assert.equal(failed.usage.attempts, 1);

  const noKeyClient = mockGeminiClient(() => ({ ok: false, error: 'GEMINI_API_KEY belum diisi', noRetry: true }));
  const skipped = await runLayer2(baseCtx({ client: noKeyClient }));
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.error, 'GEMINI_API_KEY belum diisi');
  assert.equal(noKeyClient.calls.length, 1);

  const throwingClient = { estimate: () => ({ promptTokens: 1, outputTokens: 1, costUsd: 0 }), generateJson: async () => { throw new Error('boom tak terduga'); } };
  await assert.rejects(() => runLayer2(baseCtx({ client: throwingClient })), /boom tak terduga/);
});

test('runLayer2: skipReason, llm.enabled=false, dan estimateOnly tidak memanggil jaringan', async () => {
  const client = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const skipped = await runLayer2(baseCtx({ client, skipReason: 'Dinonaktifkan oleh --no-llm' }));
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.error, 'Dinonaktifkan oleh --no-llm');
  assert.equal(client.calls.length, 0);
  assert.equal(skipped.usage.attempts, 0);

  const disabled = await runLayer2(baseCtx({ client, config: { ...config, llm: { ...config.llm, enabled: false } } }));
  assert.equal(disabled.status, 'skipped');
  assert.match(disabled.error, /llm\.enabled=false/);
  assert.equal(client.calls.length, 0);

  const estClient = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const est = await runLayer2(baseCtx({ client: estClient, estimateOnly: true }));
  assert.equal(est.status, 'skipped');
  assert.equal(est.estimated, true);
  assert.equal(estClient.calls.length, 0);
  assert.equal(est.usage.attempts, 0);
  assert.equal(est.usage.estimated, true);
  assert.ok(est.usage.promptTokens > 1000, `promptTokens ${est.usage.promptTokens}`);
  assert.equal(est.usage.outputTokens, 600);
  assert.equal(est.usage.costUsd, 0.001);
  assert.equal(estClient.calls.length, 0);
  assert.match(est.error, /estimasi/i);
});

// ------------------------------------------------------------------ GeminiClient (fetch palsu)

function jsonResponse(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    text: async () => text,
  };
}

function geminiBody(text, usage = { promptTokenCount: 1000, candidatesTokenCount: 500, totalTokenCount: 1500 }, finishReason = 'STOP') {
  return { candidates: [{ content: { parts: [{ text }] }, finishReason }], usageMetadata: usage };
}

function makeClient(fetchImpl, extra = {}) {
  return new GeminiClient({
    apiKey: 'rahasia-api-key-123', model: 'gemini-uji', retries: 2, retryBaseMs: 1, maxDelayMs: 2,
    priceInputPerMTok: 0.1, priceOutputPerMTok: 0.4, fetchImpl, logger: silentLogger(), ...extra,
  });
}

test('GeminiClient tanpa API key: gagal cepat tanpa memanggil fetch', async () => {
  let calls = 0;
  const client = new GeminiClient({ apiKey: '', fetchImpl: async () => { calls++; return jsonResponse(200, {}); } });
  const res = await client.generateJson({ prompt: 'halo' });
  assert.equal(res.ok, false);
  assert.equal(res.noRetry, true);
  assert.match(res.error, /GEMINI_API_KEY belum diisi/);
  assert.equal(calls, 0);
  assert.equal(res.attempts, 0);
});

test('GeminiClient sukses: URL, header, responseSchema, usage, biaya, dan parsing JSON markdown', async () => {
  const seen = [];
  const data = validLayer2Data();
  const fetchImpl = async (url, init) => {
    seen.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse(200, geminiBody(`\`\`\`json\n${JSON.stringify(data)}\n\`\`\``));
  };
  const client = makeClient(fetchImpl);
  const res = await client.generateJson({ prompt: 'Nilai artikel ini', schema: outputSchema, temperature: 0.2, maxOutputTokens: 2048 });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, data);
  assert.equal(res.attempts, 1);
  assert.equal(res.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-uji:generateContent');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['x-goog-api-key'], 'rahasia-api-key-123');
  assert.equal(seen[0].body.contents[0].parts[0].text, 'Nilai artikel ini');
  assert.equal(seen[0].body.generationConfig.responseMimeType, 'application/json');
  assert.equal(seen[0].body.generationConfig.responseSchema.type, 'object');
  assert.equal(seen[0].body.generationConfig.responseSchema.additionalProperties, undefined);
  assert.deepEqual(res.usage, { promptTokens: 1000, outputTokens: 500, totalTokens: 1500, estimated: false });
  assert.equal(res.costUsd, 0.0003);
  assert.equal(res.model, 'gemini-uji');
  assert.equal(typeof res.durationMs, 'number');
});

test('GeminiClient retry pada 429/5xx dengan backoff lalu sukses; 401 tidak di-retry', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) return jsonResponse(429, { error: { message: 'Quota exceeded' } }, { 'retry-after': '0' });
    if (calls === 2) return jsonResponse(503, { error: { message: 'Service unavailable' } });
    return jsonResponse(200, geminiBody(JSON.stringify(validLayer2Data())));
  };
  const res = await makeClient(fetchImpl).generateJson({ prompt: 'x' });
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 3);
  assert.equal(calls, 3);

  let unauthCalls = 0;
  const unauth = await makeClient(async () => { unauthCalls++; return jsonResponse(401, { error: { message: 'API key tidak valid' } }); }).generateJson({ prompt: 'x' });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.attempts, 1);
  assert.equal(unauthCalls, 1);
  assert.match(unauth.error, /Gemini HTTP 401: API key tidak valid/);

  // 500 terus-menerus → berhenti setelah retries+1 percobaan
  let failCalls = 0;
  const alwaysFail = await makeClient(async () => { failCalls++; return jsonResponse(500, { error: { message: 'rusak' } }); }, { retries: 1 }).generateJson({ prompt: 'x' });
  assert.equal(alwaysFail.ok, false);
  assert.equal(failCalls, 2);
  assert.equal(alwaysFail.attempts, 2);
  assert.match(alwaysFail.error, /Gemini HTTP 500: rusak/);
});

test('GeminiClient: schema ditolak (HTTP 400) → ulangi tanpa responseSchema', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (bodies.length === 1) return jsonResponse(400, { error: { message: 'response_schema is not supported for this model' } });
    return jsonResponse(200, geminiBody(JSON.stringify(validLayer2Data())));
  };
  const res = await makeClient(fetchImpl, { retries: 1 }).generateJson({ prompt: 'x', schema: outputSchema });
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 2);
  assert.ok(bodies[0].generationConfig.responseSchema, 'percobaan pertama membawa schema');
  assert.equal(bodies[1].generationConfig.responseSchema, undefined, 'percobaan kedua tanpa schema');
  assert.equal(bodies[1].generationConfig.responseMimeType, 'application/json');
});

test('GeminiClient: JSON tidak valid/terpotong MAX_TOKENS, error jaringan, dan timeout ditangani tanpa melempar', async () => {
  let calls = 0;
  const invalid = await makeClient(async () => { calls++; return jsonResponse(200, geminiBody('bukan json sama sekali', undefined, 'STOP')); }, { retries: 1 }).generateJson({ prompt: 'x' });
  assert.equal(invalid.ok, false);
  assert.equal(calls, 2);
  assert.match(invalid.error, /bukan JSON valid/);

  const truncated = await makeClient(async () => jsonResponse(200, geminiBody('{"scores": {', undefined, 'MAX_TOKENS')), { retries: 0 }).generateJson({ prompt: 'x' });
  assert.equal(truncated.ok, false);
  assert.match(truncated.error, /MAX_TOKENS/);

  const empty = await makeClient(async () => jsonResponse(200, geminiBody('', undefined, 'SAFETY')), { retries: 0 }).generateJson({ prompt: 'x' });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /Respons LLM kosong \(finishReason: SAFETY\)/);

  let netCalls = 0;
  const network = await makeClient(async () => { netCalls++; throw new Error('ECONNRESET'); }, { retries: 1 }).generateJson({ prompt: 'x' });
  assert.equal(network.ok, false);
  assert.equal(netCalls, 2);
  assert.match(network.error, /Permintaan LLM gagal: ECONNRESET/);

  const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  const timeout = await makeClient(async () => { throw abortErr; }, { retries: 0, timeoutMs: 50 }).generateJson({ prompt: 'x' });
  assert.equal(timeout.ok, false);
  assert.match(timeout.error, /Timeout 50ms/);
});

test('GeminiClient: token diperkirakan dari panjang teks bila usageMetadata tidak ada, dan tanpa usage biaya dihitung dari estimasi', async () => {
  const res = await makeClient(async () => jsonResponse(200, { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }))
    .generateJson({ prompt: 'x'.repeat(400) });
  assert.equal(res.ok, true);
  assert.equal(res.usage.estimated, true);
  assert.equal(res.usage.promptTokens, 100);
  assert.equal(res.usage.outputTokens, 3);
  assert.equal(res.usage.totalTokens, 103);
  assert.equal(res.costUsd, 0.000011);
});

test('extractText & parseJsonText: menggabungkan part teks dan mengekstrak JSON dari teks campuran', () => {
  assert.equal(extractText({ candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }, { inlineData: {} }] } }] }), 'ab');
  assert.equal(extractText({}), '');
  assert.equal(extractText(null), '');
  assert.deepEqual(parseJsonText(''), { ok: false, error: 'Respons kosong' });
  assert.deepEqual(parseJsonText('```json\n{"a":1}\n```'), { ok: true, data: { a: 1 } });
  assert.deepEqual(parseJsonText('Berikut hasilnya: {"a":{"b":2}} selesai'), { ok: true, data: { a: { b: 2 } } });
  assert.equal(parseJsonText('tanpa kurung kurawal').ok, false);
  assert.equal(parseJsonText('{rusak}').ok, false);
});

test('GeminiClient.estimate: perkiraan token & biaya tanpa panggilan jaringan', () => {
  const client = new GeminiClient({ apiKey: 'x', model: 'm', priceInputPerMTok: 0.1, priceOutputPerMTok: 0.4, estimateCharsPerToken: 4 });
  const est = client.estimate({ prompt: 'a'.repeat(4000), expectedOutputTokens: 600 });
  assert.equal(est.promptTokens, 1000);
  assert.equal(est.outputTokens, 600);
  assert.equal(est.costUsd, 0.00034); // 1000/1e6*0.1 + 600/1e6*0.4
});

// ------------------------------------------------------------------ integrasi engine + LLM (client diinjeksi)

function fxDir() {
  const dir = tmpDir('llm-fx');
  buildFixtures(dir);
  return dir;
}

function closeDb(res) {
  try { res._db?.close(); } catch { /* ignore */ }
}

test('runAudit + geminiClient: review valid memblend skor, status ok tersimpan, usage & biaya tercatat', async () => {
  const dir = fxDir();
  const data = validLayer2Data();
  const client = mockGeminiClient(() => geminiSuccess(data));
  const res = await runAudit(baseAuditOptions(dir, { noLlm: false, batchId: 'llm-ok' }), { geminiClient: client, config, logger: silentLogger() });
  try {
    assert.equal(res.batchStatus, 'completed');
    assert.equal(res.stats.totals.articlesAudited, 11);
    assert.equal(client.calls.length, 11, 'satu panggilan LLM per artikel');
    assert.equal(res.llm.calls, 11);
    assert.equal(res.llm.costUsd, 0.00396, '11 × $0.00036');
    assert.equal(res.llm.model, 'gemini-3.5-flash-lite');
    assert.equal(res.llm.promptVersion, '1.0.0');
    assert.equal(res.stats.totals.llm.ok, 11);
    assert.equal(res.stats.totals.llm.failed, 0);
    assert.equal(res.stats.totals.llm.costUsd, 0.00396);
    for (const r of res.results) {
      assert.equal(r.llmStatus, 'ok');
      assert.equal(r.layer2.status, 'ok');
      assert.equal(r.layer2.usage.attempts, 1);
      assert.equal(r.scores.detail.content.layer2 !== null, true);
      assert.equal(r.scores.detail.content.blend.layer2Applied, true);
      assert.equal(r.scores.detail.onPage.blend.layer2Applied, true);
      assert.equal(r.scores.detail.geo.blend.layer2Applied, true);
      assert.equal(r.scores.detail.technical.layer2, null, 'technical murni Layer 1');
      assert.equal(r.scores.detail.cluster.layer2, null, 'cluster murni Layer 1');
    }
    const r101 = res.results.find((r) => r.wpPostId === 101);
    // Layer 1 content/onPage/geo 100; Layer 2 memblend turunkan skor di bawah 100
    assert.ok(r101.totalScore < 100 && r101.totalScore > 85, `total ${r101.totalScore}`);
    assert.equal(r101.layer2Data.scores.intent_fit, 90);

    // Tersimpan di database
    const row = res._db.get('SELECT llm_status, layer2_json, action_bucket FROM audited_articles WHERE batch_id = ? AND wp_post_id = ?', ['llm-ok', 101]);
    assert.equal(row.llm_status, 'ok');
    assert.equal(JSON.parse(row.layer2_json).status, 'ok');
    const usage = res._db.all('SELECT * FROM llm_usage WHERE batch_id = ?', ['llm-ok']);
    assert.equal(usage.length, 11);
    assert.equal(usage[0].prompt_tokens, 1200);
    assert.equal(usage[0].output_tokens, 300);
    assert.equal(usage[0].prompt_version, '1.0.0');
    assert.equal(usage[0].status, 'ok');
    const batch = res._db.get('SELECT status, cost_usd FROM audit_batches WHERE batch_id = ?', ['llm-ok']);
    assert.equal(batch.status, 'completed');
    assert.equal(batch.cost_usd, 0.00396);

    // Laporan JSON memuat layer2 ok + llmUsage
    const reportJson = JSON.parse(fs.readFileSync(res.reports.files.json, 'utf8'));
    assert.equal(reportJson.llmUsage.length, 11);
    assert.equal(reportJson.articles.every((a) => a.layer2.status === 'ok'), true);
    assert.equal(reportJson.batch.costUsd, 0.00396);
    // Laporan MD mencatat Layer 2 ok + total biaya
    assert.match(fs.readFileSync(res.reports.files.summary, 'utf8'), /Artikel dengan review LLM valid: 11; gagal: 0; dilewati: 0/);
    assert.match(fs.readFileSync(res.reports.files.generatorFeedback, 'utf8'), /Sinyal Layer 2 \(LLM\)/);
  } finally { closeDb(res); }
});

test('runAudit + geminiClient: output invalid diperbaiki sekali; hasil repair dipakai', async () => {
  const dir = fxDir();
  const invalid = validLayer2Data({ scores: { ...validLayer2Data().scores, eeat: 120 } });
  const client = mockGeminiClient((args, n) => geminiSuccess(n % 2 === 1 ? invalid : validLayer2Data()));
  const res = await runAudit(baseAuditOptions(dir, { noLlm: false, sites: ['site-b'], batchId: 'llm-repair' }), { geminiClient: client, config, logger: silentLogger() });
  try {
    assert.equal(res.results.length, 3);
    assert.equal(client.calls.length, 6, '3 artikel × 2 panggilan (awal + perbaikan)');
    assert.equal(client.calls[1].prompt.includes('# Perbaikan output (WAJIB)'), true);
    assert.equal(res.results.every((r) => r.layer2.status === 'ok'), true);
    assert.equal(res.results.every((r) => r.layer2.usage.attempts === 2), true);
    assert.equal(res.llm.costUsd, 0.00216);
  } finally { closeDb(res); }
});

test('runAudit + geminiClient: LLM gagal total tetap menghasilkan audit Layer 1 tanpa error batch', async () => {
  const dir = fxDir();
  const client = mockGeminiClient(() => ({ ok: false, error: 'Gemini HTTP 503: overload', noRetry: false }));
  const res = await runAudit(baseAuditOptions(dir, { noLlm: false, sites: ['site-a'], batchId: 'llm-fail' }), { geminiClient: client, config, logger: silentLogger() });
  try {
    assert.equal(res.batchStatus, 'completed');
    assert.equal(res.results.length, 8);
    assert.equal(client.calls.length, 8, 'tidak ada panggilan repair saat error HTTP');
    assert.equal(res.results.every((r) => r.layer2.status === 'failed'), true);
    assert.match(res.results[0].layer2.error, /Gemini HTTP 503/);
    assert.equal(res.stats.totals.llm.failed, 8);
    assert.equal(res.results.every((r) => r.scores.detail.content.layer2 === null), true, 'skor jatuh ke Layer 1');
    assert.equal(res.results.find((r) => r.wpPostId === 101).totalScore, 100);
    assert.equal(res.results.find((r) => r.wpPostId === 105).bucket, 'MERGE / CONSOLIDATE');
    const summary = fs.readFileSync(res.reports.files.summary, 'utf8');
    assert.match(summary, /Kegagalan LLM/);
  } finally { closeDb(res); }
});

test('runAudit: batas biaya (maxCostUsd) dan batas artikel (maxLlm) melewati sisa artikel dengan alasan', async () => {
  const dir = fxDir();
  const client = mockGeminiClient(() => geminiSuccess(validLayer2Data(), { costUsd: 0.01 }));
  const capped = await runAudit(
    baseAuditOptions(dir, { noLlm: false, maxCostUsd: 0.0001, batchId: 'llm-cost' }),
    { geminiClient: client, config, logger: silentLogger() }
  );
  try {
    assert.equal(client.calls.length, 1, 'hanya artikel pertama yang dikirim ke LLM');
    assert.equal(capped.stats.totals.llm.ok, 1);
    assert.equal(capped.stats.totals.llm.skipped, 10);
    assert.equal(capped.llm.costUsd, 0.01);
    const skipped = capped.results.filter((r) => r.layer2.status === 'skipped');
    assert.equal(skipped.length, 10);
    assert.equal(skipped.every((r) => /Batas biaya LLM \(\$0\.0001\) tercapai/.test(r.layer2.error)), true);
    assert.equal(capped.results.find((r) => r.layer2.status === 'ok').wpPostId, 108, 'urutan artikel situs-a: 108 pertama');
  } finally { closeDb(capped); }

  const dir2 = fxDir();
  const client2 = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const limited = await runAudit(
    baseAuditOptions(dir2, { noLlm: false, maxLlm: 2, batchId: 'llm-max' }),
    { geminiClient: client2, config, logger: silentLogger() }
  );
  try {
    assert.equal(client2.calls.length, 2);
    assert.equal(limited.stats.totals.llm.ok, 2);
    assert.equal(limited.stats.totals.llm.skipped, 9);
    const skipped = limited.results.filter((r) => r.layer2.status === 'skipped');
    assert.equal(skipped.every((r) => /Batas maksimum artikel LLM \(2\) tercapai/.test(r.layer2.error)), true);
  } finally { closeDb(limited); }

  // Batas dari config (llm.maxArticlesPerBatch) juga dihormati
  const dir3 = fxDir();
  const client3 = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const cfg = { ...config, llm: { ...config.llm, maxArticlesPerBatch: 1, maxEstimatedCostUsd: 5 } };
  const byConfig = await runAudit(
    baseAuditOptions(dir3, { noLlm: false, batchId: 'llm-cfg' }),
    { geminiClient: client3, config: cfg, logger: silentLogger() }
  );
  try {
    assert.equal(client3.calls.length, 1);
    assert.equal(byConfig.stats.totals.llm.skipped, 10);
  } finally { closeDb(byConfig); }
});

test('runAudit: --no-llm dan estimateOnly tidak pernah memanggil client Gemini', async () => {
  const dir = fxDir();
  const client = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const noLlm = await runAudit(baseAuditOptions(dir, { noLlm: true, batchId: 'llm-off' }), { geminiClient: client, config, logger: silentLogger() });
  try {
    assert.equal(client.calls.length, 0);
    assert.equal(noLlm.stats.totals.llm.skipped, 11);
    assert.equal(noLlm.stats.totals.llm.calls, 0);
    assert.equal(noLlm.results.every((r) => r.layer2.status === 'skipped' && r.layer2.error === 'Dinonaktifkan oleh --no-llm'), true);
  } finally { closeDb(noLlm); }

  const dir2 = fxDir();
  const client2 = mockGeminiClient(() => geminiSuccess(validLayer2Data()));
  const est = await runAudit(
    baseAuditOptions(dir2, { noLlm: false, estimateOnly: true, batchId: 'llm-est' }),
    { geminiClient: client2, config, logger: silentLogger() }
  );
  try {
    assert.equal(client2.calls.length, 0);
    assert.equal(est.llm.calls, 0);
    assert.equal(est.llm.estimatedCostUsd, 0.011, '11 artikel × estimasi $0.001');
    assert.equal(est.stats.totals.llm.calls, 0);
    assert.equal(est.results.every((r) => r.layer2.status === 'skipped' && r.layer2.estimated === true), true);
    assert.equal(est.results.every((r) => r.layer2.usage.promptTokens > 0 && r.layer2.usage.attempts === 0), true);
    assert.equal(est.results.find((r) => r.wpPostId === 101).totalScore, 100, 'skor tetap Layer 1');
  } finally { closeDb(est); }
});
