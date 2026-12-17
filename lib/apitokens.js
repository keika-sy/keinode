'use strict';
// Token API (v0.28.0) — kredensial Bearer untuk /api/v1/*, dibuat pemilik
// di Pengaturan. Aturan mainnya:
// - Token asli hanya ditampilkan SEKALI saat dibuat. Yang disimpan di
//   config/api-tokens.json (mode 0600) hanya hash SHA-256-nya, jadi
//   berkas config yang bocor tidak memberi token yang bisa dipakai.
// - Dua scope: 'read' (status + daftar proses) dan 'control' (read +
//   start/stop/restart proses). Tidak ada scope yang bisa menyentuh
//   berkas, terminal, pengaturan, atau token lain.
// - Berkas korup = fail-closed (error jelas), bukan diam-diam mengosongkan
//   daftar token — pola yang sama dengan lib/auth.js.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { base64urlEncode } = require('./compat');

const SCOPES = ['read', 'control'];
const MAX_TOKENS = 20;
const NAME_MAX = 60;
const TOKEN_RE = /^kn_[A-Za-z0-9_-]{40,64}$/;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function createApiTokens(configDir) {
  const file = path.join(configDir, 'api-tokens.json');
  // lastUsedAt ditulis paling sering semenit sekali per token supaya
  // polling API tidak menulis berkas config terus-menerus.
  const lastUsedWritten = new Map();

  function corruptError() {
    const err = new Error('Berkas token API (config/api-tokens.json) rusak — perbaiki atau hapus berkas itu secara manual');
    err.statusCode = 500;
    err.code = 'API_TOKENS_CORRUPT';
    return err;
  }
  function load() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) {
      if (e && e.code === 'ENOENT') return { tokens: [] };
      throw corruptError();
    }
    let data;
    try { data = JSON.parse(raw); } catch { throw corruptError(); }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.tokens)) throw corruptError();
    for (const t of data.tokens) {
      if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !t.id
        || typeof t.name !== 'string' || !SCOPES.includes(t.scope)
        || typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash)) throw corruptError();
    }
    return data;
  }
  // Penulis tunggal, atomik + 0600 (pola saveStored di lib/auth.js).
  function save(data) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = path.join(configDir, `.api-tokens.json.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(data, null, 2));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* best-effort */ }
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* sudah berpindah/hilang */ }
      throw e;
    }
  }

  function publicToken(t) {
    return {
      id: t.id,
      name: t.name,
      scope: t.scope,
      prefix: t.prefix || 'kn_…',
      createdAt: t.createdAt || null,
      lastUsedAt: t.lastUsedAt || null,
    };
  }
  function cleanName(name) {
    const n = String(name == null ? '' : name).trim();
    if (!n) throw new Error('Nama token wajib diisi');
    if (n.length > NAME_MAX) throw new Error(`Nama token maksimal ${NAME_MAX} karakter`);
    return n;
  }
  function cleanScope(scope) {
    if (!SCOPES.includes(scope)) throw new Error('Scope token harus read atau control');
    return scope;
  }

  function list() {
    return load().tokens.map(publicToken);
  }
  // Mengembalikan token ASLI sekali ini saja; sesudahnya hanya hash.
  function create(name, scope) {
    const data = load();
    if (data.tokens.length >= MAX_TOKENS) {
      const err = new Error(`Maksimal ${MAX_TOKENS} token API — cabut yang tidak dipakai dulu`);
      err.statusCode = 409;
      throw err;
    }
    const token = 'kn_' + base64urlEncode(crypto.randomBytes(32));
    const rec = {
      id: crypto.randomBytes(8).toString('hex'),
      name: cleanName(name),
      scope: cleanScope(scope),
      hash: hashToken(token),
      prefix: token.slice(0, 11) + '…',
      createdAt: Date.now(),
      lastUsedAt: null,
    };
    data.tokens.push(rec);
    save(data);
    return { token, ...publicToken(rec) };
  }
  function update(id, patch = {}) {
    const data = load();
    const rec = data.tokens.find((t) => t.id === String(id || ''));
    if (!rec) { const e = new Error('Token tidak ditemukan'); e.statusCode = 404; throw e; }
    if (patch.name !== undefined) rec.name = cleanName(patch.name);
    if (patch.scope !== undefined) rec.scope = cleanScope(patch.scope);
    save(data);
    return publicToken(rec);
  }
  function revoke(id) {
    const data = load();
    const before = data.tokens.length;
    data.tokens = data.tokens.filter((t) => t.id !== String(id || ''));
    if (data.tokens.length === before) { const e = new Error('Token tidak ditemukan'); e.statusCode = 404; throw e; }
    save(data);
    return { ok: true, revoked: 1 };
  }
  // Verifikasi Bearer: hash masukan dibandingkan timing-safe ke semua
  // hash tersimpan (tanpa berhenti di kecocokan pertama, supaya waktu
  // respons tidak membocorkan posisi token di daftar).
  function verify(token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
    const candidate = Buffer.from(hashToken(token), 'hex');
    let found = null;
    for (const t of load().tokens) {
      const stored = Buffer.from(t.hash, 'hex');
      if (stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate)) found = t;
    }
    if (!found) return null;
    const now = Date.now();
    if (now - (lastUsedWritten.get(found.id) || 0) > 60 * 1000) {
      lastUsedWritten.set(found.id, now);
      try {
        const data = load();
        const rec = data.tokens.find((t) => t.id === found.id);
        if (rec) { rec.lastUsedAt = now; save(data); found = rec; }
      } catch { /* lastUsedAt best-effort, verifikasi tetap sah */ }
    }
    return publicToken(found);
  }
  function hasScope(tokenInfo, needed) {
    if (!tokenInfo) return false;
    if (needed === 'read') return SCOPES.includes(tokenInfo.scope);
    return tokenInfo.scope === 'control';
  }
  return { list, create, update, revoke, verify, hasScope, file, SCOPES, MAX_TOKENS };
}

module.exports = { createApiTokens, hashToken, SCOPES, MAX_TOKENS };
