'use strict';

const { sleep } = require('./concurrency');

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; AuditArticleBot/1.0; +local-audit)',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
};

function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function isRedirect(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => { out[String(key).toLowerCase()] = value; });
    return out;
  }
  for (const [k, v] of Object.entries(headers)) out[String(k).toLowerCase()] = v;
  return out;
}

async function rawFetch(fetchImpl, url, { method, headers, body, timeoutMs, redirect }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await fetchImpl(url, { method, headers, body, redirect, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// HTTP request dengan timeout, retry exponential backoff, dan redirect manual
// (agar rantai redirect & URL final bisa diaudit).
async function httpRequest(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 15000,
    retries = 2,
    retryBaseMs = 500,
    maxDelayMs = 8000,
    followRedirects = true,
    maxRedirects = 5,
    readBody = true,
    maxBodyBytes = 4 * 1024 * 1024,
    fetchImpl = globalThis.fetch,
  } = options;

  const requestHeaders = { ...DEFAULT_HEADERS, ...headers };
  const requestedUrl = url;
  let attempts = 0;
  let lastResult = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    attempts = attempt + 1;
    let currentUrl = url;
    let currentMethod = String(method || 'GET').toUpperCase();
    let currentBody = body;
    const redirects = [];
    let shouldRetry = false;

    try {
      for (let hop = 0; hop <= maxRedirects + 1; hop++) {
        const res = await rawFetch(fetchImpl, currentUrl, {
          method: currentMethod,
          headers: requestHeaders,
          body: currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody,
          timeoutMs,
          redirect: 'manual',
        });
        const status = res.status;
        const responseHeaders = headersToObject(res.headers);

        if (isRedirect(status) && responseHeaders.location) {
          // Buang body redirect agar koneksi bisa dilepas.
          try { await res.text(); } catch { /* ignore */ }
          const nextUrl = new URL(responseHeaders.location, currentUrl).toString();
          redirects.push({ status, from: currentUrl, to: nextUrl });
          if (!followRedirects || redirects.length > maxRedirects) {
            lastResult = {
              ok: status >= 200 && status < 300, status, headers: responseHeaders, body: '',
              finalUrl: currentUrl, requestedUrl, redirects, error: followRedirects ? 'too_many_redirects' : null,
              attempts,
            };
            return lastResult;
          }
          if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET';
            currentBody = undefined;
          }
          currentUrl = nextUrl;
          continue;
        }

        let text = '';
        if (readBody && currentMethod !== 'HEAD') {
          const raw = await res.text();
          text = raw.length > maxBodyBytes ? raw.slice(0, maxBodyBytes) : raw;
        } else {
          try { res.body?.cancel?.(); } catch { /* ignore */ }
        }

        const result = {
          ok: status >= 200 && status < 300,
          status,
          headers: responseHeaders,
          body: text,
          finalUrl: currentUrl,
          requestedUrl,
          redirects,
          error: null,
          attempts,
        };
        if (isRetryableStatus(status) && attempt < retries) {
          lastResult = result;
          shouldRetry = true;
          break;
        }
        return result;
      }

      if (!lastResult) {
        lastResult = {
          ok: false, status: 0, headers: {}, body: '', finalUrl: currentUrl, requestedUrl,
          redirects, error: 'too_many_redirects', attempts,
        };
        return lastResult;
      }
    } catch (err) {
      const message = err?.name === 'AbortError' || /timeout/i.test(String(err?.message)) ? `timeout after ${timeoutMs}ms` : (err?.message || String(err));
      const retryable = true;
      lastResult = {
        ok: false, status: 0, headers: {}, body: '', finalUrl: currentUrl, requestedUrl,
        redirects, error: message, attempts,
      };
      if (attempt < retries && retryable) shouldRetry = true;
    }

    if (shouldRetry && attempt < retries) {
      const delay = Math.min(maxDelayMs, retryBaseMs * (2 ** attempt)) + Math.floor(Math.random() * 120);
      await sleep(delay);
      continue;
    }
    break;
  }

  return lastResult || {
    ok: false, status: 0, headers: {}, body: '', finalUrl: url, requestedUrl,
    redirects: [], error: 'request_failed', attempts,
  };
}

module.exports = { httpRequest, isRetryableStatus, isRedirect, DEFAULT_HEADERS };
