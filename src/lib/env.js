'use strict';

const path = require('path');
const fs = require('fs');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

let loaded = false;

function loadEnv(envPath) {
  if (loaded && !envPath) return;
  const dotenv = require('dotenv');
  // Path bisa dioverride untuk test; default: .env di root project.
  const file = envPath || process.env.AUDIT_ENV_FILE || path.join(PROJECT_ROOT, '.env');
  if (fs.existsSync(file)) dotenv.config({ path: file, override: false });
  loaded = true;
}

function env(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value === null || value === '' ? fallback : String(value);
}

function envInt(name, fallback) {
  const parsed = Number.parseInt(env(name, ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envFloat(name, fallback) {
  const parsed = Number.parseFloat(env(name, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function requireEnv(name) {
  const value = env(name, '');
  if (!value) {
    const err = new Error(`Environment variable ${name} belum diisi`);
    err.code = 'MISSING_ENV';
    throw err;
  }
  return value;
}

function hasEnv(name) {
  return Boolean(env(name, ''));
}

module.exports = { PROJECT_ROOT, loadEnv, env, envInt, envFloat, requireEnv, hasEnv };
