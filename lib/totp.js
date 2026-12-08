'use strict';
// TOTP (RFC 6238) tulisan tangan — zero dependency, cuma crypto bawaan.
// HMAC-SHA1, langkah 30 detik, 6 digit: parameter baku aplikasi
// autentikator (Google Authenticator, Aegis, 2FAS, dst). Secret disimpan
// sebagai base32 (RFC 4648, tanpa padding) supaya bisa diketik manual.
const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30 * 1000;
const DIGITS = 6;

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0, value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error('Secret TOTP tidak valid');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// Secret baru: 20 byte acak (160 bit, rekomendasi RFC 4226) -> 32 karakter
// base32. Dikelompokkan per 4 karakter hanya untuk tampilan; yang disimpan
// dan dipakai adalah bentuk tanpa spasi.
function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}
function groupSecret(secret) {
  return String(secret).replace(/(.{4})(?=.)/g, '$1 ');
}

function codeForCounter(secret, counter) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16)
    | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % (10 ** DIGITS)).padStart(DIGITS, '0');
}
function counterAt(nowMs) { return Math.floor(nowMs / STEP_MS); }
function codeAt(secret, nowMs = Date.now()) { return codeForCounter(secret, counterAt(nowMs)); }

// Verifikasi kode dengan jendela ±1 langkah (toleransi jam perangkat yang
// meleset sedikit). Mengembalikan counter yang cocok, atau null. Semua
// kandidat tetap dihitung dan dibandingkan timing-safe supaya waktu
// respons tidak membocorkan langkah mana yang cocok. Anti-replay adalah
// urusan pemanggil: counter <= counter terakhir yang dipakai harus
// ditolak (lihat lib/auth.js).
function verifyCode(secret, code, nowMs = Date.now()) {
  const given = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const givenBuf = Buffer.from(given);
  const cur = counterAt(nowMs);
  let matched = null;
  for (const delta of [-1, 0, 1]) {
    const counter = cur + delta;
    if (counter < 0) continue;
    const expected = Buffer.from(codeForCounter(secret, counter));
    if (expected.length === givenBuf.length && crypto.timingSafeEqual(expected, givenBuf)) {
      matched = counter;
    }
  }
  return matched;
}

function otpauthUrl(username, secret) {
  const label = encodeURIComponent(`KeiNode:${username}`);
  const params = new URLSearchParams({
    secret, issuer: 'KeiNode', algorithm: 'SHA1', digits: String(DIGITS), period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

module.exports = {
  generateSecret, groupSecret, codeAt, codeForCounter, verifyCode,
  base32Encode, base32Decode, otpauthUrl, STEP_MS,
};
