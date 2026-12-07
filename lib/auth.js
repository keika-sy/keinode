'use strict';
// Auth KeiNode — first-run setup, password cuma disimpan sebagai hash scrypt.
// Tidak ada password default / hardcoded di mana pun.
//
// Hardening v0.11.1 (docs/audit-v0.11.0.md temuan 1, 3, 8):
// - RATE LIMIT LOGIN: kunci per (IP + username) sesudah 5 kegagalan
//   berurutan; durasi kunci naik eksponensial 30 dtk -> 1 mnt -> 2 mnt ->
//   ... plafon 15 menit. Selama terkunci, login (bahkan dengan password
//   BENAR) ditolak 429 tanpa menjalankan scrypt sama sekali. Login sukses
//   mereset penghitung kunci itu. Peta percobaan dibatasi ukurannya dan
//   entri basi dibersihkan berkala (purge oportunistik tiap login).
// - TIMING: verifikasi password SELALU menjalankan scrypt — username yang
//   tidak dikenal diverifikasi terhadap hash DUMMY — supaya waktu respons
//   tidak membocorkan username valid atau bukan (oracle timing, temuan 8).
// - ASYNC: scrypt berjalan lewat promisify (thread pool libuv), bukan
//   scryptSync, supaya rentetan percobaan login tidak membekukan event
//   loop server (temuan 1: brute force = DoS dashboard).
// - SESI KEDALUWARSA di server: sesi ditolak & dibuang sesudah 7 hari
//   sejak dibuat (temuan 3) — selaras Max-Age cookie. Sesi memang hidup
//   di Map in-memory, jadi restart server selalu memutuskan semua sesi;
//   itu perilaku lama yang disengaja dan tidak berubah.
//
// Catatan v0.11.4 (audit v0.11.3 temuan N2): argumen `clientIp` untuk
// login() adalah KUNCI bucket rate-limit yang dihitung pemanggil
// (clientKey di server.js) — bukan selalu IP socket mentah: lewat
// Cloudflare Tunnel (peer loopback) kunci memakai entri pertama
// X-Forwarded-For, supaya tiap pengunjung tunnel punya bucket sendiri
// dan tidak bisa mengunci pemilik. Modul ini hanya memakai string
// kunci apa adanya.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');

const scryptAsync = promisify(crypto.scrypt);

const SESSION_MAX_AGE_MS = 7 * 24 * 3600 * 1000; // 7 hari — sama dengan Max-Age cookie
const LOGIN_MAX_FAILS = 5;             // kegagalan berurutan sebelum kunci pertama
const LOGIN_LOCK_BASE_MS = 30 * 1000;  // kunci pertama: 30 detik, lalu berlipat
const LOGIN_LOCK_MAX_MS = 15 * 60 * 1000; // plafon durasi kunci: 15 menit
const LOGIN_MAP_MAX = 1000;            // plafon entri peta lockout
const LOGIN_ENTRY_TTL_MS = 60 * 60 * 1000; // entri lockout tak disentuh > 1 jam dibuang

function createAuth(configDir) {
  const authFile = path.join(configDir, 'auth.json');
  const sessions = new Map(); // token -> { username, createdAt }
  const loginAttempts = new Map(); // `${ip}|${username}` -> { fails, lockLevel, lockedUntil, lastSeen }

  // Hash dummy untuk jalur verifikasi username-tak-dikenal: password acak
  // yang dibuang, di-hash sekali saat modul dibuat (satu scrypt di boot).
  const dummySalt = crypto.randomBytes(16).toString('hex');
  const dummyStored = {
    salt: dummySalt,
    hash: crypto.scryptSync(crypto.randomBytes(24).toString('hex'), dummySalt, 64).toString('hex'),
  };

  function load() {
    try { return JSON.parse(fs.readFileSync(authFile, 'utf8')); }
    catch { return null; }
  }
  function isSetup() { return load() !== null; }

  function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return { salt, hash };
  }
  // Verifikasi ASYNC (lihat header): tidak memblokir event loop.
  async function verifyPassword(password, stored) {
    const hash = await scryptAsync(password, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  }

  function setup(username, password) {
    if (isSetup()) throw new Error('Akun sudah dibuat');
    if (!username || typeof username !== 'string' || username.trim().length < 3)
      throw new Error('Nama pengguna minimal 3 karakter');
    if (!password || typeof password !== 'string' || password.length < 8)
      throw new Error('Password minimal 8 karakter');
    const { salt, hash } = hashPassword(password);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(authFile, JSON.stringify({ username: username.trim(), salt, hash }, null, 2), { mode: 0o600 });
    try { fs.chmodSync(authFile, 0o600); } catch {}
    return { username: username.trim() };
  }

  // --- Rate limiting login ---
  function lockError(retryAfterMs) {
    const secs = Math.max(1, Math.ceil(retryAfterMs / 1000));
    const err = new Error(`Terlalu banyak percobaan masuk gagal — coba lagi dalam ${secs} detik`);
    err.statusCode = 429;
    err.retryAfterSeconds = secs;
    return err;
  }
  function purgeLoginAttempts(now) {
    for (const [k, v] of loginAttempts) {
      if (v.lockedUntil <= now && now - v.lastSeen > LOGIN_ENTRY_TTL_MS) loginAttempts.delete(k);
    }
    if (loginAttempts.size > LOGIN_MAP_MAX) {
      const byAge = [...loginAttempts.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
      for (const [k] of byAge) {
        if (loginAttempts.size <= LOGIN_MAP_MAX) break;
        loginAttempts.delete(k);
      }
    }
  }

  async function login(username, password, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const now = Date.now();
    purgeLoginAttempts(now);
    purgeExpiredSessions(now);
    const key = `${clientIp || '?'}|${String(username || '')}`;
    const att = loginAttempts.get(key);
    // Terkunci: tolak SEBELUM verifikasi apa pun (password benar pun 429).
    if (att && att.lockedUntil > now) throw lockError(att.lockedUntil - now);
    // Selalu jalankan scrypt — ke hash asli bila username cocok, ke hash
    // dummy bila tidak — supaya timing tidak membocorkan validitas user.
    const userMatch = username === stored.username;
    const passOk = await verifyPassword(String(password || ''), userMatch ? stored : dummyStored);
    if (!userMatch || !passOk) {
      const rec = att || { fails: 0, lockLevel: 0, lockedUntil: 0, lastSeen: now };
      rec.fails += 1;
      rec.lastSeen = now;
      loginAttempts.set(key, rec);
      if (rec.fails >= LOGIN_MAX_FAILS) {
        rec.lockLevel += 1;
        const dur = Math.min(LOGIN_LOCK_BASE_MS * 2 ** (rec.lockLevel - 1), LOGIN_LOCK_MAX_MS);
        rec.lockedUntil = now + dur;
        rec.fails = 0; // penghitung ronde berikutnya mulai dari nol
        throw lockError(dur);
      }
      throw new Error('Nama pengguna atau password salah');
    }
    loginAttempts.delete(key); // sukses -> penghitung kunci ini direset
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { username: stored.username, createdAt: Date.now() });
    return token;
  }

  // --- Sesi: kedaluwarsa mutlak 7 hari sejak dibuat ---
  // Sesi lama tanpa createdAt (tidak terjadi di build ini, tapi defensif)
  // dianggap baru dibuat, bukan langsung dibuang.
  function validSession(token) {
    if (!token) return null;
    const s = sessions.get(token);
    if (!s) return null;
    if (typeof s.createdAt !== 'number') s.createdAt = Date.now();
    if (Date.now() - s.createdAt > SESSION_MAX_AGE_MS) { sessions.delete(token); return null; }
    return s;
  }
  function purgeExpiredSessions(now) {
    for (const [t, s] of sessions) {
      if (typeof s.createdAt === 'number' && now - s.createdAt > SESSION_MAX_AGE_MS) sessions.delete(t);
    }
  }

  // Ganti password: verifikasi password lama, simpan hash baru, dan putuskan
  // SEMUA sesi lain — sesi yang sedang dipakai mengganti tetap hidup.
  async function changePassword(token, currentPassword, newPassword) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    if (!validSession(token)) throw new Error('Belum masuk');
    if (!await verifyPassword(String(currentPassword || ''), stored))
      throw new Error('Password saat ini salah');
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8)
      throw new Error('Password baru minimal 8 karakter');
    const { salt, hash } = hashPassword(newPassword);
    fs.writeFileSync(authFile, JSON.stringify({ username: stored.username, salt, hash }, null, 2), { mode: 0o600 });
    try { fs.chmodSync(authFile, 0o600); } catch {}
    for (const t of [...sessions.keys()]) if (t !== token) sessions.delete(t);
    return { ok: true };
  }

  function logout(token) { if (token) sessions.delete(token); }

  // Putuskan SEMUA sesi sekaligus (termasuk sesi pemanggil) — dipakai
  // tombol "Logout semua sesi" di Pengaturan, mis. setelah HP dipinjamkan.
  function logoutAll() { sessions.clear(); }

  function parseCookies(req) {
    const out = {};
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
  }
  function getSession(req) {
    const token = parseCookies(req).keinode_session;
    const s = token ? validSession(token) : null;
    return s ? { token, ...s } : null;
  }
  function cookieHeader(token) {
    return `keinode_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`;
  }
  return { isSetup, setup, login, logout, logoutAll, getSession, cookieHeader, changePassword };
}
module.exports = { createAuth };
