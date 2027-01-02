'use strict';

const { loadServiceAccount, getAccessToken } = require('./googleAuth');
const { httpRequest } = require('../lib/http');
const { maskString } = require('../lib/logger');
const { safeJsonParse, round, todayInTz, addDays } = require('../lib/util');

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const INDEXING_SCOPE = 'https://www.googleapis.com/auth/indexing';
const API_BASE = 'https://www.googleapis.com/webmasters/v3';
const INSPECT_API_BASE = 'https://searchconsole.googleapis.com/v1';
const INDEXING_API_BASE = 'https://indexing.googleapis.com/v3';

// Adapter Google Search Console (read-only). Status: not_connected | ok | error.
class GscAdapter {
  constructor({ siteUrl = '', env = process.env, fetchImpl = null, days = 28, now = new Date(), logger = null } = {}) {
    this.siteUrl = String(siteUrl || '').trim();
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.days = Number(days) || 28;
    this.now = now;
    this.logger = logger;
    this.status = 'not_connected';
    this.reason = '';
    this.account = loadServiceAccount(env);
    this._token = null;
    if (!this.siteUrl) {
      this.reason = 'GSC site URL belum diisi';
    } else if (this.account && this.account.error) {
      this.status = 'error';
      this.reason = this.account.error;
    } else if (!this.account) {
      this.reason = 'Kredensial service account GSC belum diisi';
    } else {
      this.status = 'ok';
    }
    this.cache = new Map();
    this._inspectCache = new Map();
  }

  async _ensureToken() {
    if (this._token && this._token.expiresAt > Date.now() + 60000) return { ok: true, token: this._token.token };
    const res = await getAccessToken({
      clientEmail: this.account.clientEmail, privateKey: this.account.privateKey, scope: GSC_SCOPE,
      fetchImpl: this.fetchImpl, now: this.now.getTime(),
    });
    if (!res.ok) {
      this.status = 'error';
      this.reason = maskString(res.error || 'Gagal mendapatkan token GSC');
      return { ok: false, error: this.reason };
    }
    this._token = { token: res.token, expiresAt: res.expiresAt };
    return { ok: true, token: res.token };
  }

  async fetchForUrl(url) {
    if (this.status === 'not_connected' || this.status === 'error') return { status: this.status, error: this.reason };
    if (this.cache.has(url)) return this.cache.get(url);
    const tokenRes = await this._ensureToken();
    if (!tokenRes.ok) return { status: 'error', error: tokenRes.error };

    const today = todayInTz('UTC', this.now);
    const endDate = addDays(today, -2);
    const startDate = addDays(endDate, -(this.days - 1));
    const endpoint = `${API_BASE}/sites/${encodeURIComponent(this.siteUrl)}/searchAnalytics/query`;
    const body = {
      startDate,
      endDate,
      dimensions: ['page'],
      dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: url }] }],
      rowLimit: 5,
    };
    const res = await httpRequest(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenRes.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 15000,
      retries: 2,
      retryBaseMs: 800,
      fetchImpl: this.fetchImpl || undefined,
    });
    const data = safeJsonParse(res.body, null);
    let out;
    if (!res.ok) {
      out = { status: 'error', error: maskString(`GSC HTTP ${res.status}: ${data?.error?.message || res.error || ''}`), startDate, endDate };
    } else {
      const row = Array.isArray(data?.rows) && data.rows.length ? data.rows[0] : null;
      const metrics = row?.metrics || [0, 0, 0, 0];
      out = {
        status: 'ok',
        data: {
          clicks: Number(metrics[0]) || 0,
          impressions: Number(metrics[1]) || 0,
          ctr: round(Number(metrics[2]) || 0, 4),
          position: round(Number(metrics[3]) || 0, 1),
          startDate, endDate, windowDays: this.days,
        },
      };
    }
    this.cache.set(url, out);
    return out;
  }

  // URL Inspection API (read-only): status index Google untuk satu URL.
  // Return { status: 'ok', data: { verdict, coverageState, ... } } | { status: 'error'|'not_connected', error }.
  async inspectUrl(url) {
    if (this.status === 'not_connected' || this.status === 'error') return { status: this.status, error: this.reason };
    if (this._inspectCache.has(url)) return this._inspectCache.get(url);
    const tokenRes = await this._ensureToken();
    if (!tokenRes.ok) return { status: 'error', error: tokenRes.error };

    const endpoint = `${INSPECT_API_BASE}/urlInspection/index:inspect`;
    const body = { inspectionUrl: url, siteUrl: this.siteUrl, languageCode: 'id' };
    const res = await httpRequest(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenRes.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 15000,
      retries: 2,
      retryBaseMs: 800,
      fetchImpl: this.fetchImpl || undefined,
    });
    const data = safeJsonParse(res.body, null);
    let out;
    if (!res.ok) {
      out = { status: 'error', error: maskString(`GSC inspect HTTP ${res.status}: ${data?.error?.message || res.error || ''}`) };
    } else if (!data || !data.inspectionResult) {
      out = { status: 'error', error: 'Respons URL Inspection GSC tidak berisi inspectionResult' };
    } else {
      const r = data.inspectionResult;
      const idx = r.indexStatusResult || {};
      out = {
        status: 'ok',
        data: {
          verdict: idx.verdict || '',
          coverageState: idx.coverageState || '',
          indexingState: idx.indexingState || '',
          robotsTxtState: idx.robotsTxtState || '',
          pageFetchState: idx.pageFetchState || '',
          lastCrawlTime: idx.lastCrawlTime || null,
          googleCanonical: idx.googleCanonical || null,
          userCanonical: idx.userCanonical || null,
          crawledAs: idx.crawledAs || null,
          sitemap: Array.isArray(idx.sitemap) ? idx.sitemap : [],
          inspectionResultLink: r.inspectionResultLink || null,
        },
      };
    }
    this._inspectCache.set(url, out);
    return out;
  }

  async requestIndexing(url) {
    if (!this.account) return { ok: false, status: 'not_connected', error: 'Kredensial service account Google belum diisi' };
    if (this.account.error) return { ok: false, status: 'error', error: this.account.error };
    const tokenRes = await getAccessToken({
      clientEmail: this.account.clientEmail, privateKey: this.account.privateKey, scope: INDEXING_SCOPE,
      fetchImpl: this.fetchImpl, now: this.now.getTime(),
    });
    if (!tokenRes.ok) return { ok: false, status: 'error', error: tokenRes.error };
    const endpoint = `${INDEXING_API_BASE}/urlNotifications:publish`;
    const res = await httpRequest(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenRes.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ url, type: 'URL_UPDATED' }),
      timeoutMs: 15000,
      retries: 2,
      retryBaseMs: 800,
      fetchImpl: this.fetchImpl || undefined,
    });
    const data = safeJsonParse(res.body, null);
    if (!res.ok) {
      return { ok: false, status: 'error', error: maskString(`Google Indexing API HTTP ${res.status}: ${data?.error?.message || res.error || ''}`) };
    }
    return { ok: true, status: 'ok', data };
  }
}

module.exports = { GscAdapter, GSC_SCOPE, INDEXING_SCOPE };
