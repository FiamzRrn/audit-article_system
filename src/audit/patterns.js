'use strict';

// Pola deteksi artefak konten: sisa kalimat AI, markdown mentah, placeholder, error rendering.

const AI_ARTIFACT_PATTERNS = [
  { id: 'as_an_ai', label: 'Frasa "As an AI"', re: /\bas an ai(?:\b[^.!?\n]{0,60})?/i },
  { id: 'sebagai_ai', label: 'Frasa "Sebagai AI"', re: /\bsebagai (?:sebuah )?(?:ai|model bahasa|asisten ai|kecerdasan buatan)(?:\b[^.!?\n]{0,60})?/i },
  { id: 'berikut_artikel', label: 'Frasa "Berikut artikelnya"', re: /\b(?:tentu,?\s*)?berikut (?:ini )?(?:artikel(?:nya)?|draf(?:t)?(?: artikel)?|tulisan(?:nya)?|konten(?:nya)?)\b[^.!?\n]{0,40}/i },
  { id: 'tentu_berikut', label: 'Pembuka "Tentu, berikut"', re: /\btentu[,!]\s*(?:berikut|ini|saya)\b[^.!?\n]{0,40}/i },
  { id: 'here_is', label: 'Frasa "Here is your article"', re: /\bhere(?:'s| is) (?:your|the) (?:article|blog post|content)\b[^.!?\n]{0,40}/i },
  { id: 'i_hope_helps', label: 'Frasa "I hope this helps"', re: /\b(?:i )?hope this helps\b/i },
  { id: 'let_me_know', label: 'Frasa "Let me know if"', re: /\blet me know if\b/i },
  { id: 'refusal', label: 'Sisa penolakan model', re: /\b(?:maaf,? (?:saya|aku) (?:tidak bisa|tidak dapat) (?:membantu|membuat)|i(?:'m| am) sorry,? (?:but )?i (?:can(?:'|no)t|cannot))\b[^.!?\n]{0,40}/i },
];

// Markdown mentah yang bocor ke teks tampil.
const RAW_MARKDOWN_PATTERNS = [
  { id: 'md_heading', label: 'Heading markdown (##)', re: /(?:^|\s)#{2,6}\s+[A-Za-z0-9]/ },
  { id: 'md_bold', label: 'Bold markdown (**teks**)', re: /\*\*[^*\n]{2,80}\*\*/ },
  { id: 'md_code_fence', label: 'Code fence (```)', re: /```/ },
  { id: 'md_link', label: 'Link markdown ([teks](url))', re: /\[[^\]\n]{2,60}\]\((?:https?:\/\/|\/)[^)\s]+\)/ },
  { id: 'md_table', label: 'Tabel markdown (|---|)', re: /\|\s*:?-{3,}:?\s*\|/ },
  { id: 'md_image', label: 'Gambar markdown (![alt](url))', re: /!\[[^\]\n]{1,60}\]\([^)\s]+\)/ },
];

const PLACEHOLDER_PATTERNS = [
  { id: 'placeholder_bracket', label: 'Placeholder kurung siku', re: /\[(?:insert|masukkan|tambahkan|sisipkan|placeholder|todo|tbd|isi di sini|nama kota|nama bisnis|nama brand|nama produk|url|link|tanggal|alamat)\b[^\]]{0,60}\]/i },
  { id: 'todo', label: 'TODO', re: /\bTODO\b/ },
  { id: 'tbd', label: 'TBD', re: /\bTBD\b/ },
  { id: 'lorem_ipsum', label: 'Lorem ipsum', re: /\blorem ipsum\b/i },
  { id: 'mustache', label: 'Template {{...}}', re: /\{\{[^}]{1,60}\}\}/ },
  { id: 'double_bracket', label: 'Placeholder [[...]]', re: /\[\[[^\]]{1,60}\]\]/ },
  { id: 'xxx_placeholder', label: 'Placeholder XXX', re: /\[\s*x{3,}\s*\]/i },
];

const RENDERING_ERROR_PATTERNS = [
  { id: 'fatal_error', label: 'Fatal error', re: /\bFatal error\b\s*:/i },
  { id: 'critical_error', label: 'Critical error WordPress', re: /There has been a critical error/i },
  { id: 'parse_error', label: 'Parse error', re: /\bParse error\b\s*:/i },
  { id: 'php_warning', label: 'PHP Warning/Notice/Deprecated', re: /\b(?:Warning|Notice|Deprecated)\b\s*:\s*[^\n]{0,140}?\bon line\s+\d+/i },
  { id: 'uncaught', label: 'Uncaught Error/Exception', re: /\bUncaught (?:Error|Exception|TypeError|ErrorException)\b/i },
  { id: 'sqlstate', label: 'SQLSTATE error', re: /\bSQLSTATE\[[0-9A-Z]+\]/ },
];

function snippet(text, index, length, radius = 70) {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

function findFirst(text, patterns) {
  const src = String(text || '');
  if (!src) return null;
  let best = null;
  for (const p of patterns) {
    const re = new RegExp(p.re.source, p.re.flags.replace('g', ''));
    const m = re.exec(src);
    if (!m) continue;
    if (!best || m.index < best.index) {
      best = {
        id: p.id, label: p.label, match: m[0].trim(), index: m.index,
        evidence: snippet(src, m.index, m[0].length),
      };
    }
  }
  return best;
}

function findAll(text, patterns) {
  const src = String(text || '');
  const out = [];
  for (const p of patterns) {
    const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`);
    let m;
    while ((m = re.exec(src)) !== null) {
      out.push({ id: p.id, label: p.label, match: m[0].trim(), index: m.index, evidence: snippet(src, m.index, m[0].length) });
      if (m.index === re.lastIndex) re.lastIndex++;
      if (out.length > 200) return out;
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

// Kumpulan pola untuk artefak konten berdasarkan teks tampil (contentText).
const CONTENT_ARTIFACT_PATTERNS = { AI: AI_ARTIFACT_PATTERNS, MARKDOWN: RAW_MARKDOWN_PATTERNS, PLACEHOLDER: PLACEHOLDER_PATTERNS };

module.exports = {
  AI_ARTIFACT_PATTERNS, RAW_MARKDOWN_PATTERNS, PLACEHOLDER_PATTERNS, RENDERING_ERROR_PATTERNS,
  CONTENT_ARTIFACT_PATTERNS, findFirst, findAll, snippet,
};
