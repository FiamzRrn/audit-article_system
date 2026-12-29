'use strict';

const { maskString } = require('../lib/logger');
const { toGeminiSchema } = require('./schema');
const { round } = require('../lib/util');

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractText(data) {
  const cand = data?.candidates?.[0];
  const parts = cand?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
}

function parseJsonText(text) {
  let raw = String(text || '').trim();
  if (!raw) return { ok: false, error: 'Respons kosong' };
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch { /* lanjut ke fallback */ }
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return { ok: true, data: JSON.parse(raw.slice(first, last + 1)) }; } catch { /* gagal */ }
  }
  return { ok: false, error: 'Respons bukan JSON valid' };
}

// Client Google Gemini REST (generateContent, JSON mode) dengan retry, timeout,
// rate limiting, dan perhitungan biaya token. Tidak pernah melempar error.
class GeminiClient {
  constructor({
    apiKey = '',
    model = 'gemini-3.5-flash-lite',
    baseUrl = process.env.GEMINI_API_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = 45000,
    retries = 2,
    retryBaseMs = 2000,
    maxDelayMs = 20000,
    priceInputPerMTok = 0.1,
    priceOutputPerMTok = 0.4,
    estimateCharsPerToken = 4,
    logger = null,
    fetchImpl = null,
  } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.retryBaseMs = retryBaseMs;
    this.maxDelayMs = maxDelayMs;
    this.priceInputPerMTok = Number(priceInputPerMTok);
    this.priceOutputPerMTok = Number(priceOutputPerMTok);
    this.estimateCharsPerToken = Number(estimateCharsPerToken) || 4;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
  }

  estimateCost(promptTokens, outputTokens) {
    return round((promptTokens / 1e6) * this.priceInputPerMTok + (outputTokens / 1e6) * this.priceOutputPerMTok, 6);
  }

  // Perkiraan biaya tanpa memanggil API.
  estimate({ prompt = '', expectedOutputTokens = 600 } = {}) {
    const promptTokens = Math.ceil(String(prompt).length / this.estimateCharsPerToken);
    return { promptTokens, outputTokens: expectedOutputTokens, costUsd: this.estimateCost(promptTokens, expectedOutputTokens) };
  }

  async generateJson({ prompt, schema = null, temperature = 0.2, maxOutputTokens = 2048 } = {}) {
    const startedAt = Date.now();
    const basePromptTokens = Math.ceil(String(prompt || '').length / this.estimateCharsPerToken);
    if (!this.apiKey) {
      return {
        ok: false, data: null, text: '', status: 0, error: 'GEMINI_API_KEY belum diisi', noRetry: true,
        usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 }, costUsd: 0, model: this.model, attempts: 0, durationMs: 0,
      };
    }
    const fetchImpl = this.fetchImpl || globalThis.fetch;
    const url = `${this.baseUrl}/models/${this.model}:generateContent`;
    let responseSchema = schema ? toGeminiSchema(schema) : null;
    let lastError = '';
    let lastStatus = 0;
    let attempts = 0;
    const maxAttempts = Math.max(1, Number(this.retries) + 1);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      attempts = attempt + 1;
      const generationConfig = {
        temperature, maxOutputTokens, responseMimeType: 'application/json',
      };
      if (responseSchema) generationConfig.responseSchema = responseSchema;
      const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`timeout after ${this.timeoutMs}ms`)), this.timeoutMs);
      let res = null;
      let rawText = '';
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        rawText = await res.text();
      } catch (err) {
        clearTimeout(timer);
        const msg = err?.name === 'AbortError' || /timeout/i.test(String(err?.message)) ? `Timeout ${this.timeoutMs}ms` : (err?.message || String(err));
        lastError = maskString(`Permintaan LLM gagal: ${msg}`);
        lastStatus = 0;
        if (attempt < maxAttempts - 1) {
          await sleep(Math.min(this.maxDelayMs, this.retryBaseMs * (2 ** attempt)) + Math.floor(Math.random() * 250));
          continue;
        }
        break;
      }
      clearTimeout(timer);

      let data = null;
      try { data = rawText ? JSON.parse(rawText) : null; } catch { data = null; }
      lastStatus = res.status;

      if (!res.ok) {
        const apiMsg = data?.error?.message || rawText.slice(0, 300) || `HTTP ${res.status}`;
        lastError = maskString(`Gemini HTTP ${res.status}: ${apiMsg}`);
        // responseSchema ditolak model tertentu -> coba lagi tanpa schema
        if (res.status === 400 && responseSchema && /schema/i.test(apiMsg) && attempt < maxAttempts - 1) {
          responseSchema = null;
          continue;
        }
        const retryable = res.status === 429 || (res.status >= 500 && res.status <= 599);
        if (retryable && attempt < maxAttempts - 1) {
          let delay = Math.min(this.maxDelayMs, this.retryBaseMs * (2 ** attempt)) + Math.floor(Math.random() * 250);
          const retryAfter = Number(res.headers?.get?.('retry-after'));
          if (Number.isFinite(retryAfter) && retryAfter > 0) delay = Math.max(delay, Math.min(30000, retryAfter * 1000));
          await sleep(delay);
          continue;
        }
        break;
      }

      const finishReason = data?.candidates?.[0]?.finishReason || null;
      const text = extractText(data);
      const usageMeta = data?.usageMetadata || {};
      const promptTokens = Number(usageMeta.promptTokenCount) || basePromptTokens;
      const outputTokens = Number(usageMeta.candidatesTokenCount) || Math.ceil(text.length / this.estimateCharsPerToken);
      const usage = {
        promptTokens,
        outputTokens,
        totalTokens: Number(usageMeta.totalTokenCount) || promptTokens + outputTokens,
        estimated: !usageMeta.promptTokenCount,
      };
      const costUsd = this.estimateCost(promptTokens, outputTokens);
      const parsed = parseJsonText(text);
      if (!parsed.ok) {
        lastError = finishReason === 'MAX_TOKENS'
          ? 'Respons LLM terpotong (MAX_TOKENS) sehingga JSON tidak lengkap'
          : (text ? 'Respons LLM bukan JSON valid' : `Respons LLM kosong${finishReason ? ` (finishReason: ${finishReason})` : ''}`);
        if (attempt < maxAttempts - 1) {
          await sleep(Math.min(this.maxDelayMs, this.retryBaseMs * (2 ** attempt)));
          continue;
        }
        return {
          ok: false, data: null, text, status: res.status, error: lastError, finishReason,
          usage, costUsd, model: this.model, attempts, durationMs: Date.now() - startedAt,
        };
      }
      return {
        ok: true, data: parsed.data, text, status: res.status, error: null, finishReason,
        usage, costUsd, model: this.model, attempts, durationMs: Date.now() - startedAt,
      };
    }

    return {
      ok: false, data: null, text: '', status: lastStatus, error: lastError || 'Permintaan LLM gagal',
      usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 }, costUsd: 0, model: this.model, attempts,
      durationMs: Date.now() - startedAt,
    };
  }
}

module.exports = { GeminiClient, extractText, parseJsonText };
