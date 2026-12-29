'use strict';

const crypto = require('crypto');
const { httpRequest } = require('../lib/http');
const { safeJsonParse } = require('../lib/util');

// Autentikasi Google Service Account (JWT RS256 -> OAuth2 access token), tanpa dependency tambahan.

const tokenCache = new Map();

function loadServiceAccount(env = process.env, {
  jsonVar = 'GSC_SERVICE_ACCOUNT_JSON',
  emailVar = 'GSC_SERVICE_ACCOUNT_EMAIL',
  keyVar = 'GSC_PRIVATE_KEY',
} = {}) {
  const raw = String(env[jsonVar] || '').trim();
  if (raw) {
    const parsed = safeJsonParse(raw, null);
    if (parsed && parsed.client_email && parsed.private_key) {
      return { clientEmail: parsed.client_email, privateKey: parsed.private_key, source: jsonVar };
    }
    return { error: `${jsonVar} bukan JSON service account yang valid (butuh client_email & private_key)` };
  }
  const email = String(env[emailVar] || '').trim();
  const key = String(env[keyVar] || '').trim().replace(/\\n/g, '\n');
  if (email && key) return { clientEmail: email, privateKey: key, source: `${emailVar}+${keyVar}` };
  return null;
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getAccessToken({
  clientEmail, privateKey, scope, fetchImpl = null, timeoutMs = 15000, now = Date.now(),
} = {}) {
  const cacheKey = `${clientEmail}|${scope}|${crypto.createHash('sha1').update(String(privateKey)).digest('hex').slice(0, 10)}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now + 60000) {
    return { ok: true, token: cached.token, expiresAt: cached.expiresAt, cached: true };
  }
  const iat = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: clientEmail, scope, aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  let signature;
  try {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    signature = base64url(signer.sign(privateKey));
  } catch (err) {
    return { ok: false, error: `Gagal menandatangani JWT service account: ${err.message}` };
  }
  const assertion = `${unsigned}.${signature}`;
  try {
    const res = await httpRequest('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(assertion)}`,
      timeoutMs,
      retries: 1,
      retryBaseMs: 600,
      fetchImpl: fetchImpl || undefined,
    });
    const data = safeJsonParse(res.body, null);
    if (!res.ok || !data?.access_token) {
      const detail = data?.error_description || data?.error || res.error || '';
      return { ok: false, status: res.status, error: `OAuth token gagal (HTTP ${res.status})${detail ? `: ${detail}` : ''}` };
    }
    const expiresAt = now + (Number(data.expires_in) || 3600) * 1000;
    tokenCache.set(cacheKey, { token: data.access_token, expiresAt });
    return { ok: true, token: data.access_token, expiresAt, cached: false };
  } catch (err) {
    return { ok: false, error: `Permintaan token OAuth gagal: ${err.message}` };
  }
}

function clearTokenCache() {
  tokenCache.clear();
}

module.exports = { loadServiceAccount, getAccessToken, base64url, clearTokenCache };
