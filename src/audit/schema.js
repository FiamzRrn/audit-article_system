'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { resolveFromRoot } = require('../lib/config');

// Utilitas prompt berversi: front matter + placeholder {{nama}} + schema JSON.

function parseFrontMatter(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '');
  const m = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    meta[key] = value;
  }
  return { meta, body: text.slice(m[0].length).trim() };
}

function loadPromptTemplate(filePath) {
  const file = resolveFromRoot(filePath || 'prompts/layer2-review.md');
  if (!fs.existsSync(file)) throw new Error(`File prompt tidak ditemukan: ${file}`);
  const raw = fs.readFileSync(file, 'utf8');
  const { meta, body } = parseFrontMatter(raw);
  if (!meta.version) throw new Error(`Prompt ${file} tidak memiliki 'version' di front matter`);
  const placeholders = [...new Set([...body.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]))];
  return {
    file,
    meta,
    version: meta.version,
    id: meta.id || null,
    language: meta.language || null,
    body,
    raw,
    placeholders,
    hash: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16),
  };
}

function loadOutputSchema(filePath) {
  const file = resolveFromRoot(filePath || 'prompts/layer2-review.schema.json');
  if (!fs.existsSync(file)) throw new Error(`File schema output tidak ditemukan: ${file}`);
  let schema;
  try {
    schema = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Schema output tidak valid (${file}): ${err.message}`);
  }
  return { file, schema };
}

// Ganti placeholder {{nama}} dengan nilai dari vars.
function renderTemplate(body, vars = {}) {
  return String(body || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key) => {
    if (vars[key] === undefined || vars[key] === null) return '';
    return typeof vars[key] === 'string' ? vars[key] : JSON.stringify(vars[key]);
  });
}

// Konversi JSON Schema ke subset yang diterima Gemini responseSchema.
function toGeminiSchema(schema) {
  const STRIP = new Set(['$schema', '$id', 'additionalProperties', 'default', 'examples', 'patternProperties', '$defs', 'definitions']);
  function walk(node) {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (STRIP.has(key)) continue;
      if (key === 'properties' && value && typeof value === 'object') {
        out.properties = {};
        for (const [prop, sub] of Object.entries(value)) out.properties[prop] = walk(sub);
      } else if (key === 'items') {
        out.items = walk(value);
      } else {
        out[key] = value;
      }
    }
    return out;
  }
  return walk(schema);
}

module.exports = { parseFrontMatter, loadPromptTemplate, loadOutputSchema, renderTemplate, toGeminiSchema };
