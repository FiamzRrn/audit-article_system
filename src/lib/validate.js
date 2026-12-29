'use strict';

const { z } = require('zod');

// Schema Zod untuk output Layer 2 (harus selaras dengan
// prompts/layer2-review.schema.json). Validasi ketat: field asing ditolak.
const scoreSchema = z
  .object({
    intent_fit: z.number().int().min(0).max(100),
    content_depth: z.number().int().min(0).max(100),
    eeat: z.number().int().min(0).max(100),
    geo_readiness: z.number().int().min(0).max(100),
    freshness: z.number().int().min(0).max(100),
    tone_language: z.number().int().min(0).max(100),
  })
  .strict();

const layer2Schema = z
  .object({
    scores: scoreSchema,
    suggested_bucket: z.enum([
      'HEALTHY / KEEP',
      'OPTIMIZE / UPDATE',
      'MERGE / CONSOLIDATE',
      'PRUNE / NOINDEX / REDIRECT',
      'CRITICAL FIX',
    ]),
    summary: z.string().min(10).max(800),
    strengths: z.array(z.string().min(3).max(240)).max(6),
    issues: z
      .array(
        z
          .object({
            dimension: z.enum(['intent_fit', 'content_depth', 'eeat', 'geo_readiness', 'freshness', 'tone_language']),
            severity: z.enum(['high', 'medium', 'low']),
            description: z.string().min(5).max(400),
            evidence: z.string().max(240).optional(),
          })
          .strict()
      )
      .max(12),
    recommendations: z
      .array(
        z
          .object({
            action: z.string().min(8).max(400),
            area: z.enum(['content', 'seo', 'geo', 'structure', 'internal_link', 'media', 'factual']),
            priority: z.enum(['P1', 'P2', 'P3']),
            effort: z.enum(['low', 'medium', 'high']),
          })
          .strict()
      )
      .min(2)
      .max(8),
    freshness: z
      .object({
        needs_update: z.boolean(),
        outdated_claims: z.array(z.string().max(240)).max(8),
      })
      .strict(),
    citable_additions: z.array(z.string().max(300)).max(6).optional(),
  })
  .strict();

function validateLayer2(obj) {
  const result = layer2Schema.safeParse(obj);
  if (result.success) return { ok: true, data: result.data, errors: [] };
  const errors = result.error.issues.map((issue) => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return { ok: false, data: null, errors };
}

// Field yang diminta LLM (dipakai saat meminta perbaikan output).
const REQUIRED_KEYS = ['scores', 'suggested_bucket', 'summary', 'strengths', 'issues', 'recommendations', 'freshness'];

module.exports = { layer2Schema, validateLayer2, REQUIRED_KEYS };
