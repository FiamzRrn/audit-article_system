'use strict';

const { loadServiceAccount, getAccessToken } = require('./googleAuth');
const { httpRequest } = require('../lib/http');
const { maskString } = require('../lib/logger');
const { safeJsonParse, round } = require('../lib/util');

const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const API_BASE = 'https://analyticsdata.googleapis.com/v1beta';

// Adapter Google Analytics 4 Data API (read-only, opsional).
class Ga4Adapter {
  constructor({ propertyId = '', env = process.env, fetchImpl = null, days = 28, now = new Date(), logger = null } = {}) {
    this.propertyId = String(propertyId || '').trim();
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.days = Number(days) || 28;
    this.now = now;
    this.logger = logger;
    this.status = 'not_connected';
    this.reason = '';
    this.account = loadServiceAccount(env, {
      jsonVar: 'GA4_SERVICE_ACCOUNT_JSON', emailVar: 'GSC_SERVICE_ACCOUNT_EMAIL', keyVar: 'GSC_PRIVATE_KEY',
    });
    if (!this.account || (!this.account.clientEmail && !this.account.error)) {
      // Fallback ke kredensial GSC bila GA4 tidak punya service account sendiri.
      this.account = loadServiceAccount(env);
    }
    if (!this.propertyId) {
      this.reason = 'GA4 property ID belum diisi';
    } else if (this.account && this.account.error) {
      this.status = 'error';
      this.reason = this.account.error;
    } else if (!this.account) {
      this.reason = 'Kredensial service account GA4 belum diisi';
    } else {
      this.status = 'ok';
    }
    this._token = null;
    this.cache = new Map();
  }

  async _ensureToken() {
    if (this._token && this._token.expiresAt > Date.now() + 60000) return { ok: true, token: this._token.token };
    const res = await getAccessToken({
      clientEmail: this.account.clientEmail, privateKey: this.account.privateKey, scope: GA4_SCOPE,
      fetchImpl: this.fetchImpl, now: this.now.getTime(),
    });
    if (!res.ok) {
      this.status = 'error';
      this.reason = maskString(res.error || 'Gagal mendapatkan token GA4');
      return { ok: false, error: this.reason };
    }
    this._token = { token: res.token, expiresAt: res.expiresAt };
    return { ok: true, token: res.token };
  }

  async _queryPath(pathname, token) {
    const endpoint = `${API_BASE}/properties/${encodeURIComponent(this.propertyId)}:runReport`;
    const body = {
      dateRanges: [{ startDate: `${this.days}daysAgo`, endDate: 'today' }],
      dimensions: [{ name: 'pagePath' }],
      metrics: [
        { name: 'screenPageViews' }, { name: 'sessions' },
        { name: 'averageSessionDuration' }, { name: 'engagementRate' },
      ],
      dimensionFilter: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'EXACT', value: pathname } } },
      limit: 5,
    };
    const res = await httpRequest(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 15000,
      retries: 2,
      retryBaseMs: 800,
      fetchImpl: this.fetchImpl || undefined,
    });
    const data = safeJsonParse(res.body, null);
    if (!res.ok) return { ok: false, error: maskString(`GA4 HTTP ${res.status}: ${data?.error?.message || res.error || ''}`) };
    const row = Array.isArray(data?.rows) && data.rows.length ? data.rows[0] : null;
    const vals = (row?.metricValues || []).map((m) => Number(m.value) || 0);
    return {
      ok: true,
      data: {
        pageViews: vals[0] || 0, sessions: vals[1] || 0,
        averageSessionDuration: round(vals[2] || 0, 1), engagementRate: round(vals[3] || 0, 4),
        windowDays: this.days, matchedPath: row ? pathname : null,
      },
    };
  }

  async fetchForUrl(url) {
    if (this.status === 'not_connected') return { status: 'not_connected', error: this.reason };
    let pathname = '/';
    try { pathname = new URL(url).pathname || '/'; } catch { /* pakai '/' */ }
    if (this.cache.has(pathname)) return this.cache.get(pathname);
    const tokenRes = await this._ensureToken();
    if (!tokenRes.ok) return { status: 'error', error: tokenRes.error };

    let res = await this._queryPath(pathname, tokenRes.token);
    if (res.ok && !res.data.matchedPath) {
      // Coba variasi trailing slash (GA4 pagePath sering menyertakan '/' di akhir).
      const alt = pathname.endsWith('/') ? pathname.replace(/\/+$/, '') || '/' : `${pathname}/`;
      if (alt !== pathname) {
        const altRes = await this._queryPath(alt, tokenRes.token);
        if (altRes.ok && altRes.data.matchedPath) res = altRes;
      }
    }
    const out = res.ok ? { status: 'ok', data: res.data } : { status: 'error', error: res.error };
    this.cache.set(pathname, out);
    return out;
  }
}

module.exports = { Ga4Adapter, GA4_SCOPE };
