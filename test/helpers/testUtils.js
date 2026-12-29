'use strict';

// Utilitas bersama untuk test (bukan file test; tidak berisi test case).

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const FIXED_NOW = '2026-12-29T05:00:00Z';
const FIXED_NOW_DATE = new Date(FIXED_NOW);

const tempDirs = [];

function tmpDir(prefix = 'test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `audit-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function cleanupTempDirs() {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function loadConfig() {
  return require(path.join(ROOT, 'config/audit.config.json'));
}

function validLayer2Data(overrides = {}) {
  return {
    scores: { intent_fit: 90, content_depth: 85, eeat: 80, geo_readiness: 85, freshness: 80, tone_language: 90 },
    suggested_bucket: 'OPTIMIZE / UPDATE',
    summary: 'Artikel menjawab pertanyaan utama dengan baik namun masih perlu bukti data tambahan.',
    strengths: ['Struktur heading mudah dibaca'],
    issues: [],
    recommendations: [
      { action: 'Tambahkan data riset terbaru pada bagian pembahasan harga', area: 'content', priority: 'P2', effort: 'medium' },
      { action: 'Tambahkan tautan internal ke halaman layanan utama', area: 'internal_link', priority: 'P2', effort: 'low' },
    ],
    freshness: { needs_update: false, outdated_claims: [] },
    ...overrides,
  };
}

// Client Gemini palsu untuk test Layer 2 tanpa jaringan.
function mockGeminiClient(handler) {
  return {
    calls: [],
    estimate({ prompt = '', expectedOutputTokens = 600 } = {}) {
      const promptTokens = Math.ceil(String(prompt).length / 4);
      return { promptTokens, outputTokens: expectedOutputTokens, costUsd: 0.001 };
    },
    async generateJson(args) {
      this.calls.push(args);
      return handler(args, this.calls.length);
    },
  };
}

function geminiSuccess(data, { promptTokens = 1200, outputTokens = 300, costUsd = 0.00036, model = 'gemini-3.5-flash-lite' } = {}) {
  return {
    ok: true, data, text: JSON.stringify(data), status: 200, error: null, finishReason: 'STOP',
    usage: { promptTokens, outputTokens, totalTokens: promptTokens + outputTokens, estimated: false }, costUsd, model, attempts: 1, durationMs: 5,
  };
}

function buildFixtures(dir, now = FIXED_NOW_DATE) {
  const gen = require(path.join(ROOT, 'test/fixtures/generate'));
  const a = gen.buildSiteAFixtures(path.join(dir, 'site-a'), { now });
  const b = gen.buildSiteBFixtures(path.join(dir, 'site-b'), { now });
  return { dir, siteA: a, siteB: b };
}

function baseAuditOptions(dir, extra = {}) {
  return {
    source: 'fixtures',
    fixtures: dir,
    dbPath: path.join(dir, 'audit.db'),
    reportsDir: path.join(dir, 'reports'),
    batchId: 'test-batch',
    now: FIXED_NOW,
    noLlm: true,
    skipPerformance: true,
    quiet: true,
    ...extra,
  };
}

function silentLogger() {
  const lines = [];
  const mk = (level) => (msg) => lines.push(`[${level}] ${msg}`);
  return { lines, debug: mk('DEBUG'), info: mk('INFO'), warn: mk('WARN'), error: mk('ERROR') };
}

module.exports = {
  ROOT, FIXED_NOW, FIXED_NOW_DATE,
  tmpDir, cleanupTempDirs, loadConfig, validLayer2Data, mockGeminiClient, geminiSuccess,
  buildFixtures, baseAuditOptions, silentLogger,
};
