'use strict';

const crypto = require('crypto');

// Enkripsi AES-256-GCM untuk Application Password WordPress yang disimpan di
// tabel sites. Format: v1:<iv_b64>:<tag_b64>:<cipher_b64>. Tanpa CREDENTIALS_KEY
// nilai disimpan dengan prefix plain:<b64> (hanya untuk mode lokal).

function getKey() {
  const raw = String(process.env.CREDENTIALS_KEY || '').trim();
  if (!raw) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error('CREDENTIALS_KEY harus 64 karakter hex (32 byte)');
  }
  return Buffer.from(raw, 'hex');
}

function encryptSecret(plain) {
  const text = String(plain ?? '');
  if (!text) return '';
  const key = getKey();
  if (!key) return `plain:${Buffer.from(text, 'utf8').toString('base64')}`;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.startsWith('plain:')) return Buffer.from(text.slice(6), 'base64').toString('utf8');
  if (text.startsWith('v1:')) {
    const key = getKey();
    if (!key) throw new Error('CREDENTIALS_KEY belum diset; kredensial terenkripsi tidak bisa dibuka');
    const parts = text.split(':');
    if (parts.length !== 4) throw new Error('Format kredensial terenkripsi tidak dikenal');
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const out = Buffer.concat([decipher.update(data), decipher.final()]);
    return out.toString('utf8');
  }
  // Nilai lama tanpa prefix dianggap plaintext.
  return text;
}

function isEncrypted(value) {
  return String(value || '').startsWith('v1:');
}

function hintSecret(plain) {
  const text = String(plain || '');
  if (!text) return '';
  if (text.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, text.length - 4))}${text.slice(-4)}`;
}

module.exports = { encryptSecret, decryptSecret, isEncrypted, hintSecret, getKey };
