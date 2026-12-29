'use strict';

const { httpRequest } = require('../lib/http');
const { sleep } = require('../lib/concurrency');
const { safeJsonParse, hostOf } = require('../lib/util');

function normalizeBase(url) {
  return String(url || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/wp-admin$/i, '')
    .replace(/\/wp-json(?:\/.*)?$/i, '');
}

function basicAuthHeader(username, appPassword) {
  const cleanUser = String(username || '').trim();
  const cleanPass = String(appPassword || '').replace(/\s+/g, '');
  return `Basic ${Buffer.from(`${cleanUser}:${cleanPass}`, 'utf8').toString('base64')}`;
}

function wpErrorMessage(status, data) {
  const detail = data && typeof data === 'object' ? (data.message || data.code || '') : String(data || '').slice(0, 200);
  if (status === 401) return `Autentikasi WordPress gagal (401). Periksa username & Application Password. ${detail}`.trim();
  if (status === 403) return `Akses WordPress ditolak (403). Kemungkinan WAF/plugin keamanan memblokir REST API. ${detail}`.trim();
  if (status === 404) return `Endpoint WordPress tidak ditemukan (404). Periksa URL & permalink. ${detail}`.trim();
  if (status === 0) return `Tidak bisa terhubung ke WordPress: ${detail}`.trim();
  return `WordPress HTTP ${status}. ${detail}`.trim();
}

// Client WordPress REST API read-only. Semua request memakai Application
// Password (Basic Auth) dari backend, sama seperti generator induk.
class WordPressClient {
  constructor({ baseUrl, username = '', appPassword = '', httpConfig = {}, logger = null, fetchImpl = null }) {
    this.baseUrl = normalizeBase(baseUrl);
    this.username = username;
    this.appPassword = appPassword;
    this.httpConfig = { timeoutMs: 20000, retries: 3, retryBaseMs: 800, delayMs: 200, perPage: 100, ...httpConfig };
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.host = hostOf(this.baseUrl);
  }

  async request(route, { method = 'GET', body = undefined, query = null, auth = true } = {}) {
    const [pureRoute] = String(route).split('?');
    const cleanRoute = pureRoute.replace(/^\/+/, '');
    const search = new URLSearchParams();
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === '') continue;
        search.set(key, String(value));
      }
    }
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'AuditArticleSystem/1.0 (+read-only audit)',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && this.username) headers.Authorization = basicAuthHeader(this.username, this.appPassword);

    const queryString = search.toString();
    const candidates = [
      `${this.baseUrl}/wp-json/${cleanRoute}${queryString ? `?${queryString}` : ''}`,
    ];
    if (queryString) candidates.push(`${this.baseUrl}/?rest_route=/${cleanRoute}&${queryString}`);
    else candidates.push(`${this.baseUrl}/?rest_route=/${cleanRoute}`);

    let last = null;
    for (const url of candidates) {
      const res = await httpRequest(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        timeoutMs: this.httpConfig.timeoutMs,
        retries: this.httpConfig.retries,
        retryBaseMs: this.httpConfig.retryBaseMs,
        fetchImpl: this.fetchImpl || undefined,
      });
      const data = safeJsonParse(res.body, res.body || null);
      last = {
        ok: res.ok,
        status: res.status,
        data,
        headers: res.headers,
        url: res.finalUrl || url,
        error: res.ok ? null : wpErrorMessage(res.status, data),
        attempts: res.attempts,
      };
      if (res.ok) break;
      // Fallback ke ?rest_route= hanya bila route cantik gagal karena 401/403/404.
      if (![401, 403, 404].includes(res.status)) break;
      if (this.httpConfig.delayMs) await sleep(Math.min(this.httpConfig.delayMs, 150));
    }
    if (this.httpConfig.delayMs) await sleep(this.httpConfig.delayMs);
    return last;
  }

  async testConnection() {
    if (!this.baseUrl) return { ok: false, status: 0, message: 'URL WordPress kosong' };
    if (!this.username) return { ok: false, status: 0, message: 'Username WordPress kosong' };
    const me = await this.request('wp/v2/users/me', { query: { context: 'edit' } });
    if (!me.ok) return { ok: false, status: me.status, message: me.error };
    const caps = me.data?.capabilities || {};
    const canRead = Boolean(caps.edit_posts || caps.publish_posts || caps.read);
    return {
      ok: true,
      status: me.status,
      user: me.data?.name || me.data?.slug || '',
      message: canRead ? 'Koneksi WordPress OK' : 'Terautentikasi, tetapi user tidak punya izin membaca post',
    };
  }

  // wp/v2/posts dengan paginasi. Mengembalikan { ok, posts, totalPages, total, error, status }.
  async listAllPosts({ status = 'publish', after = '', before = '', perPage = this.httpConfig.perPage, maxPages = 200, embed = true, fields = null } = {}) {
    const posts = [];
    let page = 1;
    let totalPages = 1;
    let total = null;
    while (page <= totalPages && page <= maxPages) {
      const query = {
        status,
        per_page: perPage,
        page,
        orderby: 'date',
        order: 'asc',
        after: after || undefined,
        before: before || undefined,
        _embed: embed ? 1 : undefined,
        _fields: fields || undefined,
      };
      const res = await this.request('wp/v2/posts', { query });
      if (!res.ok) {
        return { ok: false, posts, totalPages, total, status: res.status, error: res.error };
      }
      if (!Array.isArray(res.data)) {
        return { ok: false, posts, totalPages, total, status: res.status, error: 'Respons wp/v2/posts bukan array' };
      }
      posts.push(...res.data);
      totalPages = Number.parseInt(res.headers['x-wp-totalpages'] || '1', 10) || 1;
      total = Number.parseInt(res.headers['x-wp-total'] || '', 10);
      if (!Number.isFinite(total)) total = posts.length;
      // Bila server mengabaikan parameter page (mengembalikan halaman sama), hentikan.
      if (res.data.length === 0) break;
      page++;
      // Pengaman: beberapa hosting tidak mengirim X-WP-TotalPages.
      if (res.data.length < perPage) break;
    }
    return { ok: true, posts, totalPages, total, error: null, status: 200 };
  }

  async getPost(postId, { context = 'edit' } = {}) {
    const res = await this.request(`wp/v2/posts/${postId}`, { query: { context } });
    if (!res.ok) {
      return { ok: false, status: res.status, post: null, message: res.error, missing: res.status === 404 || res.data?.code === 'rest_post_invalid_id' };
    }
    return { ok: true, status: res.status, post: res.data, missing: false };
  }

  async listTerms(taxonomy) {
    const out = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= 50) {
      const res = await this.request(`wp/v2/${taxonomy}`, { query: { per_page: 100, page, hide_empty: false } });
      if (!res.ok || !Array.isArray(res.data)) {
        return { ok: false, terms: out, error: res.error || `Respons wp/v2/${taxonomy} tidak valid` };
      }
      out.push(...res.data);
      totalPages = Number.parseInt(res.headers['x-wp-totalpages'] || '1', 10) || 1;
      if (res.data.length < 100) break;
      page++;
    }
    return { ok: true, terms: out, error: null };
  }

  async getMedia(mediaId) {
    const res = await this.request(`wp/v2/media/${mediaId}`, { query: { context: 'view' } });
    if (!res.ok) return { ok: false, media: null, error: res.error };
    return { ok: true, media: res.data, error: null };
  }
}

// Normalisasi objek post WordPress (REST) menjadi bentuk internal.
function normalizeWpPost(post, { site = null, categoriesById = new Map(), tagsById = new Map(), mediaById = new Map() } = {}) {
  const embedded = post._embedded || {};
  const terms = Array.isArray(embedded['wp:term']) ? embedded['wp:term'].flat() : [];
  const embeddedTerms = (taxonomy) => terms.filter((t) => t && t.taxonomy === taxonomy).map((t) => ({ id: t.id, name: t.name || '', slug: t.slug || '' }));
  const embeddedMedia = Array.isArray(embedded['wp:featuredmedia']) ? embedded['wp:featuredmedia'][0] : null;

  const catIds = Array.isArray(post.categories) ? post.categories.map(Number) : [];
  const tagIds = Array.isArray(post.tags) ? post.tags.map(Number) : [];
  const categories = catIds.map((id) => categoriesById.get(id) || embeddedTerms('category').find((t) => t.id === id) || { id, name: `#${id}`, slug: '' });
  const tags = tagIds.map((id) => tagsById.get(id) || embeddedTerms('post_tag').find((t) => t.id === id) || { id, name: `#${id}`, slug: '' });

  let featuredMedia = null;
  if (post.featured_media) {
    const fromMap = mediaById.get(Number(post.featured_media));
    const src = embeddedMedia
      ? { id: embeddedMedia.id || post.featured_media, sourceUrl: embeddedMedia.source_url || '', alt: embeddedMedia.alt_text || (embeddedMedia.media_details?.sizes?.full?.source_url ? embeddedMedia.alt_text || '' : '') }
      : fromMap;
    if (src) featuredMedia = { id: src.id || post.featured_media, sourceUrl: src.sourceUrl || src.source_url || '', alt: src.alt ?? src.alt_text ?? '' };
    else featuredMedia = { id: post.featured_media, sourceUrl: '', alt: '' };
  }

  const yoast = post.yoast_head_json || null;
  return {
    wpPostId: Number(post.id),
    url: post.link || '',
    slug: post.slug || '',
    title: decodeEntities(post.title?.rendered || post.title?.raw || ''),
    publishedAt: post.date_gmt ? `${post.date_gmt}${String(post.date_gmt).endsWith('Z') ? '' : 'Z'}` : (post.date || ''),
    modifiedAt: post.modified_gmt ? `${post.modified_gmt}${String(post.modified_gmt).endsWith('Z') ? '' : 'Z'}` : (post.modified || ''),
    status: post.status || 'publish',
    author: post.author || null,
    excerpt: decodeEntities(post.excerpt?.rendered || '').replace(/<[^>]+>/g, '').trim(),
    contentHtml: post.content?.rendered || '',
    categories,
    tags,
    featuredMedia,
    yoast: yoast
      ? {
          title: yoast.title || '',
          description: yoast.description || '',
          canonical: yoast.canonical || '',
          robots: yoast.robots || null,
          schema: yoast.schema || null,
          ogTitle: yoast.og_title || '',
          ogDescription: yoast.og_description || '',
        }
      : null,
    siteId: site?.id || null,
  };
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#8217;/g, "'").replace(/&#8216;/g, "'").replace(/&#8220;/g, '"').replace(/&#8221;/g, '"')
    .replace(/&#8211;/g, '-').replace(/&#8212;/g, '-').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return m; } });
}

module.exports = { WordPressClient, normalizeWpPost, normalizeBase, basicAuthHeader, wpErrorMessage, decodeEntities };
