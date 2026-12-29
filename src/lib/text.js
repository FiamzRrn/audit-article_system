'use strict';

const STOPWORDS_ID = new Set([
  'dan', 'yang', 'di', 'ke', 'dari', 'untuk', 'dengan', 'pada', 'adalah', 'ini', 'itu', 'tidak', 'akan',
  'atau', 'dalam', 'juga', 'bisa', 'dapat', 'oleh', 'sebagai', 'karena', 'sudah', 'lebih', 'agar', 'saat',
  'jika', 'bila', 'maka', 'serta', 'telah', 'akan', 'ada', 'para', 'kita', 'anda', 'kami', 'mereka', 'ia',
  'nya', 'pun', 'per', 'bagi', 'tentang', 'secara', 'hingga', 'sampai', 'seperti', 'harus', 'belum',
  'masih', 'hanya', 'saja', 'lagi', 'bukan', 'ialah', 'merupakan', 'menjadi', 'memiliki', 'memakai',
  'menggunakan', 'dilakukan', 'dapat', 'baik', 'setiap', 'semua', 'banyak', 'beberapa', 'satu', 'dua',
]);

const STOPWORDS_EN = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'are', 'was', 'were', 'have', 'has',
  'had', 'will', 'would', 'can', 'could', 'not', 'but', 'they', 'them', 'their', 'what', 'when', 'where',
  'which', 'who', 'how', 'why', 'into', 'about', 'more', 'most', 'than', 'then', 'also', 'such', 'been',
  'being', 'its', 'it', 'is', 'of', 'to', 'in', 'on', 'at', 'by', 'or', 'an', 'as', 'be', 'we', 'our',
]);

const QUESTION_WORDS = /^(apa|apakah|bagaimana|mengapa|kenapa|kapan|siapa|di ?mana|ke ?mana|berapa|manakah|bisakah|dapatkah|haruskah|mengapa|what|how|why|when|who|where|which|is|are|can|do|does|should|will)\b/i;

function normalizeWhitespace(text) {
  return String(text || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function stripHtmlTags(html) {
  return normalizeWhitespace(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  );
}

function tokenizeWords(text) {
  return normalizeWhitespace(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

function splitSentences(text) {
  return normalizeWhitespace(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

function countOccurrences(text, phrase) {
  const needle = normalizeWhitespace(phrase).toLowerCase();
  if (!needle) return 0;
  const hay = normalizeWhitespace(text).toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = hay.indexOf(needle, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needle.length;
  }
  return count;
}

function keywordTokens(keyword) {
  return tokenizeWords(keyword).filter((w) => w.length > 1);
}

function keywordDensity(text, keyword) {
  const words = tokenizeWords(text);
  const kwTokens = keywordTokens(keyword);
  if (!words.length || !kwTokens.length) return 0;
  const occurrences = countOccurrences(text, keyword);
  // Hitung per kata kunci (bukan per frasa) agar konsisten dengan seoGeoEngine induk.
  return (occurrences * kwTokens.length) / words.length;
}

function containsKeyword(text, keyword) {
  const kw = normalizeWhitespace(keyword).toLowerCase();
  if (!kw) return false;
  return normalizeWhitespace(text).toLowerCase().includes(kw);
}

function detectLanguage(text) {
  const words = tokenizeWords(text).slice(0, 600);
  if (words.length < 25) return { language: 'unknown', idRatio: 0, words: words.length };
  let idHits = 0;
  for (const w of words) if (STOPWORDS_ID.has(w)) idHits++;
  const ratio = idHits / words.length;
  // Rata-rata stopword Indonesia di teks normal sekitar 8-20%. Ambang longgar 3.5%.
  return { language: ratio >= 0.035 ? 'id' : 'other', idRatio: Number(ratio.toFixed(4)), words: words.length };
}

function significantTokens(text) {
  return tokenizeWords(text).filter((w) => w.length > 2 && !STOPWORDS_ID.has(w) && !STOPWORDS_EN.has(w));
}

function shingleSet(text, size = 5) {
  const words = tokenizeWords(text);
  const out = new Set();
  if (!words.length) return out;
  if (words.length < size) {
    out.add(words.join(' '));
    return out;
  }
  for (let i = 0; i <= words.length - size; i++) out.add(words.slice(i, i + size).join(' '));
  return out;
}

function jaccardSets(setA, setB) {
  const a = setA instanceof Set ? setA : new Set(setA || []);
  const b = setB instanceof Set ? setB : new Set(setB || []);
  if (!a.size && !b.size) return 0;
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const v of small) if (large.has(v)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

// Mengubah teks menjadi peta term -> bobot TF-IDF dibangun atas korpus dokumen.
function buildTfIdf(documents) {
  const docs = documents.map((doc) => tokenizeWords(doc).filter((w) => w.length > 2 && !STOPWORDS_ID.has(w) && !STOPWORDS_EN.has(w)));
  const df = new Map();
  const docCount = docs.length;
  for (const tokens of docs) {
    for (const term of new Set(tokens)) df.set(term, (df.get(term) || 0) + 1);
  }
  return docs.map((tokens) => {
    const tf = new Map();
    for (const term of tokens) tf.set(term, (tf.get(term) || 0) + 1);
    const vector = new Map();
    const maxTf = Math.max(1, ...tf.values());
    for (const [term, count] of tf) {
      const idf = Math.log(1 + (docCount + 1) / ((df.get(term) || 0) + 1));
      vector.set(term, (count / maxTf) * idf + 0.0001);
    }
    return vector;
  });
}

function cosineMaps(vecA, vecB) {
  if (!vecA || !vecB || !vecA.size || !vecB.size) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const [small, large] = vecA.size <= vecB.size ? [vecA, vecB] : [vecB, vecA];
  for (const [term, weight] of small) {
    if (large.has(term)) dot += weight * large.get(term);
  }
  for (const weight of vecA.values()) normA += weight * weight;
  for (const weight of vecB.values()) normB += weight * weight;
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function jaccardTokens(a, b) {
  return jaccardSets(new Set(tokenizeWords(a)), new Set(tokenizeWords(b)));
}

// Kemiripan judul: buang stopword, bandingkan token signifikan.
function titleSimilarity(a, b) {
  const setA = new Set(significantTokens(a));
  const setB = new Set(significantTokens(b));
  if (!setA.size || !setB.size) return jaccardTokens(a, b);
  return jaccardSets(setA, setB);
}

function keywordSimilarity(a, b) {
  const setA = new Set(keywordTokens(a));
  const setB = new Set(keywordTokens(b));
  if (!setA.size || !setB.size) return 0;
  // Kemiripan frasa: overlap token / panjang gabungan (Jaccard), ditambah bonus
  // bila salah satu frasa terkandung penuh di frasa lain.
  const base = jaccardSets(setA, setB);
  const na = normalizeWhitespace(a).toLowerCase();
  const nb = normalizeWhitespace(b).toLowerCase();
  const containment = na && nb && (na.includes(nb) || nb.includes(na)) ? 1 : 0;
  return Math.max(base, containment * 0.9);
}

function isQuestionHeading(text) {
  const t = normalizeWhitespace(text);
  if (!t) return false;
  return t.endsWith('?') || QUESTION_WORDS.test(t);
}

function countWords(text) {
  return tokenizeWords(text).length;
}

function longestCommonSubstringLength(a, b) {
  // Versi hemat memori dari LCS substring untuk kalimat pendek.
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1.length || !s2.length) return 0;
  let prev = new Array(s2.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= s1.length; i++) {
    const cur = new Array(s2.length + 1).fill(0);
    for (let j = 1; j <= s2.length; j++) {
      if (s1[i - 1] === s2[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

module.exports = {
  STOPWORDS_ID, STOPWORDS_EN, QUESTION_WORDS,
  normalizeWhitespace, stripHtmlTags, tokenizeWords, splitSentences, countOccurrences,
  keywordTokens, keywordDensity, containsKeyword, detectLanguage, significantTokens,
  shingleSet, jaccardSets, buildTfIdf, cosineMaps, jaccardTokens, titleSimilarity,
  keywordSimilarity, isQuestionHeading, countWords, longestCommonSubstringLength,
};
