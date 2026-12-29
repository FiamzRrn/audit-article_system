'use strict';

const { loadServiceAccount, getAccessToken } = require('./googleAuth');
const { httpRequest } = require('../lib/http');
const { maskString } = require('../lib/logger');
const { safeJsonParse, round, todayInTz, addDays } = require('../lib/util');

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API_BASE = 'https://www.googleapis.com/webmasters/v3';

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
    if (this.status === 'not_connected') return { status: 'not_connected', error: this.reason };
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
}

module.exports = { GscAdapter, GSC_SCOPE };
