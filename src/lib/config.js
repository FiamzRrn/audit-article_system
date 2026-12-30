'use strict';

const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT } = require('./env');
const { hostOf } = require('./util');

const COMPONENTS = ['technical', 'onPage', 'content', 'geo', 'cluster'];

function resolveFromRoot(filePath) {
  if (!filePath) return filePath;
  return path.isAbsolute(filePath) ? filePath : path.join(PROJECT_ROOT, filePath);
}

function loadConfig(configPath) {
  const file = resolveFromRoot(configPath || process.env.AUDIT_CONFIG_PATH || 'config/audit.config.json');
  if (!fs.existsSync(file)) throw new Error(`Config audit tidak ditemukan: ${file}`);
  let config;
  try {
    config = JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    throw new Error(`Config audit tidak valid (${file}): ${err.message}`);
  }
  validateConfig(config);
  config._file = file;
  return config;
}

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
}

function validateConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('Config audit harus berupa objek JSON');
  const weights = config.weights || {};
  let sum = 0;
  for (const component of COMPONENTS) {
    const w = Number(weights[component]);
    if (!Number.isFinite(w) || w < 0) throw new Error(`Bobot komponen '${component}' tidak valid`);
    sum += w;
    if (!Array.isArray(config.layer1Checks?.[component])) {
      throw new Error(`layer1Checks.${component} harus berupa array`);
    }
    for (const check of config.layer1Checks[component]) {
      if (!check.id || !Number.isFinite(Number(check.weight))) {
        throw new Error(`Definisi check tidak valid di layer1Checks.${component}: ${JSON.stringify(check)}`);
      }
    }
    const blend = config.blend?.[component] || { layer1: 1, layer2: 0 };
    const bsum = Number(blend.layer1) + Number(blend.layer2);
    if (Math.abs(bsum - 1) > 0.001) throw new Error(`Blend komponen '${component}' harus berjumlah 1 (sekarang ${bsum})`);
  }
  if (Math.abs(sum - 1) > 0.001) throw new Error(`Total bobot komponen harus 1 (sekarang ${sum})`);
  if (!config.thresholds || !Number.isFinite(Number(config.thresholds.thinContentWords))) {
    throw new Error('thresholds.thinContentWords wajib diisi');
  }
  return true;
}

// Ambil definisi check untuk satu komponen dalam bentuk Map id -> def.
function checkDefsFor(config, component) {
  const list = config.layer1Checks?.[component] || [];
  return new Map(list.map((c) => [c.id, { ...c, weight: Number(c.weight), component }]));
}

function allCheckDefs(config) {
  const map = new Map();
  for (const component of COMPONENTS) {
    for (const [id, def] of checkDefsFor(config, component)) {
      if (map.has(id)) throw new Error(`ID check duplikat: ${id}`);
      map.set(id, def);
    }
  }
  return map;
}

// ---------- Konfigurasi situs (multi-site) ----------
// config/sites.json hanya menyimpan NAMA environment variable untuk kredensial.

function loadSitesConfig(sitesConfigPath, { required = false } = {}) {
  const explicit = sitesConfigPath || process.env.AUDIT_SITES_CONFIG_PATH;
  const candidates = explicit
    ? [resolveFromRoot(explicit)]
    : [resolveFromRoot('config/sites.json'), resolveFromRoot('config/sites.example.json')];
  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) {
    if (required) throw new Error(`Config situs tidak ditemukan (dicari: ${candidates.join(', ')})`);
    return { file: null, sites: [] };
  }
  let raw;
  try {
    raw = JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    throw new Error(`Config situs tidak valid (${file}): ${err.message}`);
  }
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw.sites) ? raw.sites : []);
  return { file, sites: list };
}

function envValue(env, name) {
  if (!name) return '';
  const v = env[name];
  return v === undefined || v === null ? '' : String(v);
}

// Ubah definisi situs (yang merujuk nama env var) menjadi site runtime.
function resolveSite(def, { env = process.env } = {}) {
  const errors = [];
  const id = String(def.id || '').trim();
  if (!id) errors.push('id situs wajib diisi');
  let url = String(def.url || '').trim().replace(/\/+$/, '');
  if (!url) errors.push('url situs wajib diisi');
  else if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

  const username = def.username !== undefined ? String(def.username) : envValue(env, def.usernameEnv);
  const appPassword = def.appPassword !== undefined
    ? String(def.appPassword)
    : envValue(env, def.appPasswordEnv).replace(/\s+/g, '');
  if (def.usernameEnv && !username) errors.push(`env ${def.usernameEnv} belum diisi`);
  if (def.appPasswordEnv && !appPassword) errors.push(`env ${def.appPasswordEnv} belum diisi`);

  const gscSiteUrl = def.gscSiteUrl !== undefined && def.gscSiteUrl !== ''
    ? String(def.gscSiteUrl)
    : envValue(env, def.gscSiteUrlEnv || 'GSC_SITE_URL');
  const ga4PropertyId = def.ga4PropertyId !== undefined && def.ga4PropertyId !== ''
    ? String(def.ga4PropertyId)
    : envValue(env, def.ga4PropertyIdEnv || '');
  // Database generator read-only. Catatan: DATABASE_URL dipakai untuk Supabase dashboard/sync-db, BUKAN generator.
  const generatorDbUrl = def.generatorDbUrl !== undefined && def.generatorDbUrl !== ''
    ? String(def.generatorDbUrl)
    : envValue(env, def.generatorDbEnv || 'GENERATOR_DATABASE_URL');
  let generatorExportFile = def.generatorExportFile ? String(def.generatorExportFile) : envValue(env, def.generatorExportEnv || 'GENERATOR_EXPORT_FILE');
  if (generatorExportFile) generatorExportFile = resolveFromRoot(generatorExportFile);

  return {
    id,
    name: String(def.name || id || 'Situs'),
    url,
    host: hostOf(url),
    username,
    appPassword,
    sourceLabel: String(def.sourceLabel || 'manual'),
    generator: String(def.generator || def.sourceLabel || 'manual'),
    promptVersion: String(def.promptVersion || ''),
    aiModel: String(def.aiModel || ''),
    language: String(def.language || 'id'),
    timezone: String(def.timezone || 'Asia/Jakarta'),
    liveBaseUrl: String(def.liveBaseUrl || '').replace(/\/+$/, ''),
    generatorDbUrl,
    generatorDbWebsiteIds: Array.isArray(def.generatorDbWebsiteIds) ? def.generatorDbWebsiteIds : [],
    generatorExportFile,
    gscSiteUrl,
    ga4PropertyId,
    enabled: def.enabled !== false,
    configErrors: errors,
    raw: def,
  };
}

function resolveSites(rawSites, { env = process.env } = {}) {
  return (rawSites || []).map((def) => resolveSite(def, { env }));
}

// Muat + resolve config situs. enabledOnly=true melewati situs enabled:false.
function getConfiguredSites({ sitesConfigPath, env = process.env, enabledOnly = true, ids = null } = {}) {
  const { file, sites } = loadSitesConfig(sitesConfigPath);
  let resolved = resolveSites(sites, { env });
  if (enabledOnly) resolved = resolved.filter((s) => s.enabled);
  if (ids && ids.length) {
    const wanted = new Set(ids);
    resolved = resolved.filter((s) => wanted.has(s.id));
  }
  return { file, sites: resolved };
}

module.exports = {
  COMPONENTS, loadConfig, validateConfig, resolveFromRoot, checkDefsFor, allCheckDefs,
  loadSitesConfig, resolveSite, resolveSites, getConfiguredSites, stripBom,
};
