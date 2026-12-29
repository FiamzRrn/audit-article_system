'use strict';

const { normalizeWhitespace } = require('../lib/text');

// Klasifikasi search intent berbasis aturan (Indonesia + Inggris).
// Skor = kemunculan pola pada keyword (bobot 2), judul (1), dan 200 kata pertama konten (0.5).
const INTENT_PATTERNS = {
  transactional: [
    /\b(beli|membeli|pembelian|harga|harganya|jual|dijual|menjual|jasa|sewa|menyewa|pesan|memesan|order|daftar|pendaftaran|download|unduh|diskon|promo|murah|termurah|terdekat|biaya|tarif|paket|cicilan|bayar|pembayaran|kirim|pengiriman|ready stock|stok)\b/gi,
    /\b(buy|price|prices|cheap|cheapest|order|hire|rent|book|booking|cost|near me|for sale|discount|deal|shop|store)\b/gi,
  ],
  commercial: [
    /\b(terbaik|terbagus|terpopuler|review|ulasan|perbandingan|bandingkan|dibandingkan|vs|rekomendasi|direkomendasikan|pilih|memilih|kelebihan|kekurangan|alternatif|top|daftar)\b/gi,
    /\b(best|review|reviews|comparison|compare|alternative|alternatives|top|recommended|pros and cons)\b/gi,
  ],
  informational: [
    /\b(apa|apakah|bagaimana|mengapa|kenapa|kapan|siapa|di ?mana|berapa|pengertian|definisi|arti|contoh|manfaat|kegunaan|fungsi|penyebab|cara|langkah|panduan|tips|trik|kiat|rahasia|perbedaan|beda|jenis|macam|strategi|alasan|dampak|risiko|tujuan|tahapan|proses|rumus|simulasi|perhitungan)\b/gi,
    /\b(what|how|why|when|who|where|which|guide|tips|tutorial|example|examples|meaning|definition|benefits|steps|strategy|difference|versus|explained)\b/gi,
  ],
  navigational: [
    /\b(login|log in|masuk|sign in|portal|resmi|official|situs resmi|website resmi|kontak|contact|alamat|hubungi|cabang|aplikasi|app|customer service|layanan pelanggan|akun)\b/gi,
    /\b(account|support|customer service|website|official site)\b/gi,
  ],
};

const FIELD_WEIGHTS = { keyword: 2, title: 1, body: 0.5 };

function countMatches(text, patterns) {
  const hay = normalizeWhitespace(text).toLowerCase();
  if (!hay) return 0;
  let count = 0;
  for (const re of patterns) {
    re.lastIndex = 0;
    const matches = hay.match(re);
    if (matches) count += matches.length;
  }
  return count;
}

function detectIntent({ keyword = '', title = '', contentText = '' } = {}, config = {}) {
  const fields = {
    keyword: String(keyword || ''),
    title: String(title || ''),
    body: String(contentText || '').split(/\s+/).slice(0, 200).join(' '),
  };
  const scores = {};
  const matched = {};
  for (const [intent, patterns] of Object.entries(INTENT_PATTERNS)) {
    let score = 0;
    const hits = [];
    for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
      const n = countMatches(fields[field], patterns);
      if (n > 0) {
        score += weight * Math.min(n, 3);
        hits.push(field);
      }
    }
    scores[intent] = Number(score.toFixed(2));
    if (hits.length) matched[intent] = hits;
  }
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const fallback = config?.intent?.default || 'informational';
  let winner = fallback;
  let best = 0;
  // Urutan evaluasi: transactional > commercial > informational > navigational bila seri.
  for (const intent of ['transactional', 'commercial', 'informational', 'navigational']) {
    if (scores[intent] > best) {
      best = scores[intent];
      winner = intent;
    }
  }
  if (best <= 0) {
    return { intent: fallback, confidence: 0.3, scores, matched: {}, source: 'default' };
  }
  const confidence = total > 0 ? Number(Math.max(0.35, Math.min(1, best / total)).toFixed(2)) : 0.3;
  return { intent: winner, confidence, scores, matched, source: 'rules' };
}

module.exports = { detectIntent, INTENT_PATTERNS };
