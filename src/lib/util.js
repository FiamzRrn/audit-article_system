'use strict';

const crypto = require('crypto');

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Tanggal hari ini (YYYY-MM-DD) pada zona waktu tertentu, mis. Asia/Jakarta.
function todayInTz(timeZone = 'Asia/Jakarta', date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Tambah/kurang hari pada string YYYY-MM-DD (aritmetika UTC, aman dari DST).
function addDays(dateStr, days) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(days));
  return dt.toISOString().slice(0, 10);
}

function startOfUtcDayIso(dateStr) {
  return `${String(dateStr).slice(0, 10)}T00:00:00.000Z`;
}

function endOfUtcDayIso(dateStr) {
  return `${String(dateStr).slice(0, 10)}T23:59:59.999Z`;
}

// Selisih hari kalender (b - a) untuk string YYYY-MM-DD.
function calendarDaysBetween(a, b) {
  const toUtc = (s) => {
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.floor((toUtc(b) - toUtc(a)) / 86400000);
}

// Selisih hari (b - a) untuk timestamp ISO lengkap.
function daysBetween(a, b = new Date()) {
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return (tb - ta) / 86400000;
}

function isValidDateStr(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function hashShort(text, length = 12) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, length);
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function slugify(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function safeJsonParse(text, fallback = null) {
  if (text === null || text === undefined) return fallback;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch { return fallback; }
}

// Nilai yang aman untuk node:sqlite (tidak menerima undefined/boolean/object).
function toDbValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

function normalizeHostname(url) {
  return hostOf(url);
}

// Bentuk URL untuk perbandingan canonical: tanpa hash, tanpa trailing slash,
// lowercase host, buang parameter tracking umum.
function canonicalForm(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
    const drop = [];
    for (const key of u.searchParams.keys()) {
      if (/^(utm_|fbclid|gclid|ref$|source$)/i.test(key)) drop.push(key);
    }
    drop.forEach((k) => u.searchParams.delete(k));
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString();
  } catch {
    return String(url || '').trim();
  }
}

function resolveUrl(href, base) {
  try { return new URL(href, base).toString(); } catch { return null; }
}

function stripTags(html) {
  return String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function truncate(text, max = 200) {
  const s = String(text || '');
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function pct(numerator, denominator, digits = 1) {
  if (!denominator) return 0;
  return Number(((numerator / denominator) * 100).toFixed(digits));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function mean(values) {
  const list = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!list.length) return 0;
  return list.reduce((a, b) => a + b, 0) / list.length;
}

function uniq(list) {
  return [...new Set(list)];
}

module.exports = {
  nowIso, sleep, todayInTz, addDays, startOfUtcDayIso, endOfUtcDayIso,
  calendarDaysBetween, daysBetween, isValidDateStr, hashShort, sha256, slugify,
  safeJsonParse, toDbValue, hostOf, normalizeHostname, canonicalForm, resolveUrl,
  stripTags, truncate, pct, clamp, round, mean, uniq,
};
