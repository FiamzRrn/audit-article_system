'use strict';

const fs = require('fs');
const path = require('path');
const { safeJsonParse, hostOf } = require('../lib/util');

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return safeJsonParse(fs.readFileSync(file, 'utf8'), fallback);
}

function pathKey(pathname) {
  const p = String(pathname || '/').replace(/\/+$/, '') || '/';
  return p;
}

// Sumber data offline berbasis file fixture (pengganti WordPress REST + halaman live).
// Struktur folder:
//   site.json, posts.json, categories.json, tags.json, media.json,
//   generator-export.json (opsional), live/*.html
class FixtureSource {
  constructor(dir) {
    this.dir = path.resolve(dir);
    const siteFile = path.join(this.dir, 'site.json');
    if (!fs.existsSync(siteFile)) throw new Error(`Fixture site.json tidak ditemukan di ${this.dir}`);
    const rawSite = readJson(siteFile, {});
    this.livePages = rawSite.livePages || {};
    this.site = {
      id: rawSite.id || path.basename(this.dir),
      name: rawSite.name || rawSite.id || path.basename(this.dir),
      url: rawSite.url || 'https://fixture.example',
      username: rawSite.username || 'fixture',
      appPassword: rawSite.appPassword || 'fixture-app-password',
      sourceLabel: rawSite.sourceLabel || rawSite.generator || 'fixture',
      language: rawSite.language || 'id',
      timezone: rawSite.timezone || 'Asia/Jakarta',
      generator: rawSite.generator || 'fixture',
      promptVersion: rawSite.promptVersion || '',
      aiModel: rawSite.aiModel || '',
      gscSiteUrl: rawSite.gscSiteUrl || '',
      ga4PropertyId: rawSite.ga4PropertyId || '',
      enabled: true,
      fixtureDir: this.dir,
    };
    this.posts = readJson(path.join(this.dir, 'posts.json'), []);
    this.categories = readJson(path.join(this.dir, 'categories.json'), []);
    this.tags = readJson(path.join(this.dir, 'tags.json'), []);
    this.media = readJson(path.join(this.dir, 'media.json'), []);
    // Data GSC palsu opsional untuk demo pengelompokan status index tanpa kredensial Google.
    this.performance = readJson(path.join(this.dir, 'performance.json'), null);
    this.terms = { categories: this.categories, tags: this.tags, media: this.media };
  }

  _postDate(post) {
    const raw = post.date_gmt ? `${post.date_gmt}${String(post.date_gmt).endsWith('Z') ? '' : 'Z'}` : (post.date || '');
    const t = new Date(raw).getTime();
    return Number.isFinite(t) ? t : 0;
  }

  async testConnection() {
    return { ok: true, status: 200, user: this.site.username, message: 'Fixture source OK' };
  }

  async listAllPosts({ status = 'publish', after = '', before = '', perPage = 100, page = 1, maxPages = 200 } = {}) {
    // Mendukung dua mode: listAllPosts({...}) dan bentuk paginasi WordPress.
    if (arguments[0] && arguments[0]._pageOnly) return this._page({ status, after, before, perPage, page });
    const statuses = String(status || '').split(',').map((s) => s.trim()).filter(Boolean);
    const afterTs = after ? new Date(`${String(after).slice(0, 10)}T00:00:00.000Z`).getTime() : null;
    const beforeTs = before ? new Date(`${String(before).slice(0, 10)}T23:59:59.999Z`).getTime() : null;
    // `after`/`before` tanpa zona waktu dianggap UTC agar deterministik lintas mesin.
    const parseUtc = (value) => {
      const s = String(value);
      const hasZone = /(?:z|[+-]\d\d:?\d\d)$/i.test(s);
      return new Date(hasZone ? s : `${s}Z`).getTime();
    };
    const afterExact = after ? parseUtc(after) : null;
    const beforeExact = before ? parseUtc(before) : null;
    const filtered = this.posts
      .filter((p) => (statuses.length ? statuses.includes(p.status || 'publish') : true))
      .filter((p) => {
        const t = this._postDate(p);
        const a = Number.isFinite(afterExact) && String(after).includes('T') ? afterExact : afterTs;
        const b = Number.isFinite(beforeExact) && String(before).includes('T') ? beforeExact : beforeTs;
        if (a !== null && t < a) return false;
        if (b !== null && t > b) return false;
        return true;
      })
      .sort((x, y) => this._postDate(x) - this._postDate(y));
    return { ok: true, posts: filtered, totalPages: 1, total: filtered.length, error: null, status: 200 };
  }

  _page({ status, after, before, perPage, page }) {
    return this.listAllPosts({ status, after, before }).then((res) => ({
      ...res,
      posts: res.posts.slice((page - 1) * perPage, page * perPage),
    }));
  }

  async getPost(postId) {
    const found = this.posts.find((p) => Number(p.id) === Number(postId));
    if (!found) return { ok: false, status: 404, post: null, message: 'Post tidak ditemukan (fixture)', missing: true };
    return { ok: true, status: 200, post: found, missing: false };
  }

  async listTerms(taxonomy) {
    if (taxonomy === 'categories') return { ok: true, terms: this.categories, error: null };
    if (taxonomy === 'tags') return { ok: true, terms: this.tags, error: null };
    return { ok: true, terms: [], error: null };
  }

  async getMedia(mediaId) {
    const found = this.media.find((m) => Number(m.id) === Number(mediaId));
    if (!found) return { ok: false, media: null, error: 'Media tidak ditemukan' };
    return { ok: true, media: found, error: null };
  }

  generatorRows() {
    const file = path.join(this.dir, 'generator-export.json');
    if (!fs.existsSync(file)) return null;
    const data = safeJsonParse(fs.readFileSync(file, 'utf8'), null);
    if (!data) return null;
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.articles)) return data.articles;
    return null;
  }

  _liveSpec(url) {
    try {
      const u = new URL(url);
      const siteHost = hostOf(this.site.url);
      if (siteHost && hostOf(u.toString()) !== siteHost) return null; // eksternal
      const key = pathKey(u.pathname);
      if (this.livePages[key]) return this.livePages[key];
      const withSlash = `${key}/`;
      if (this.livePages[withSlash]) return this.livePages[withSlash];
      // fallback: cocokkan tanpa peduli trailing slash
      for (const [k, v] of Object.entries(this.livePages)) {
        if (pathKey(k) === key) return v;
      }
    } catch { /* ignore */ }
    return null;
  }

  async getLive(url) {
    const spec = this._liveSpec(url);
    if (!spec) {
      // URL eksternal (host berbeda) tidak bisa dihubungi dalam mode offline:
      // anggap dapat dijangkau kecuali fixture secara eksplisit memetakannya rusak.
      const host = hostOf(url);
      if (host && host !== hostOf(this.site.url)) {
        return {
          ok: true, status: 200, html: '', finalUrl: url, requestedUrl: url, redirects: [], headers: {},
          error: null, attempts: 1, externalUnverified: true,
        };
      }
      return { ok: false, status: 404, html: '', finalUrl: url, redirects: [], error: 'Halaman live tidak ada di fixture (404)' };
    }
    const obj = typeof spec === 'string' ? { file: spec } : spec;
    const status = obj.status || 200;
    let finalUrl = obj.finalUrl || url;
    if (obj.redirectTo) {
      try { finalUrl = new URL(obj.redirectTo, url).toString(); } catch { finalUrl = obj.redirectTo; }
    }
    const redirects = [];
    if (finalUrl !== url) redirects.push({ status: obj.redirectStatus || 301, from: url, to: finalUrl });
    const file = obj.file ? path.join(this.dir, obj.file) : null;
    const html = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    return {
      ok: status >= 200 && status < 300,
      status,
      html,
      finalUrl,
      requestedUrl: url,
      redirects,
      headers: obj.headers || {},
      error: status >= 400 ? `HTTP ${status} (fixture)` : null,
      attempts: 1,
    };
  }
}

function loadFixtureSite(dir) {
  return new FixtureSource(dir).site;
}

module.exports = { FixtureSource, loadFixtureSite, pathKey };
