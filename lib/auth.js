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
// Multi-pengguna (v0.30.0): akun pertama di auth.json adalah PEMILIK
// (owner, akses penuh, satu-satunya yang bisa 2FA). Pengguna terbatas
// tinggal di array opsional `users` di berkas yang sama (0600, hash
// scrypt, izin per pengguna dari lib/permissions.js). Berkas lama tanpa
// `users` valid apa adanya — migrasi tidak menulis ulang apa pun sampai
// pemilik benar-benar menambah pengguna pertama, dan field pemilik
// (termasuk secret TOTP) selalu dipertahankan lewat spread. Sesi terikat
// username+role; izin efektif dibaca ulang dari berkas tiap permintaan
// (sessionUser) dan sesi pengguna dicabut saat izin/passwordnya diubah
// atau akunnya dihapus. Lockout login berlaku untuk semua akun dengan
// bucket per (IP + username) yang sama; TOTP hanya untuk pemilik.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const totp = require('./totp');
const { normalizePermissions, ownerPermissions } = require('./permissions');

const scryptAsync = promisify(crypto.scrypt);

const SESSION_MAX_AGE_MS = 7 * 24 * 3600 * 1000; // 7 hari — sama dengan Max-Age cookie
const LOGIN_MAX_FAILS = 5;             // kegagalan berurutan sebelum kunci pertama
const LOGIN_GLOBAL_MAX_FAILS = 60;     // bucket global per username (temuan 18)
const LOGIN_LOCK_BASE_MS = 30 * 1000;  // kunci pertama: 30 detik, lalu berlipat
const LOGIN_LOCK_MAX_MS = 15 * 60 * 1000; // plafon durasi kunci: 15 menit
const LOGIN_MAP_MAX = 1000;            // plafon entri peta lockout
const LOGIN_ENTRY_TTL_MS = 60 * 60 * 1000; // entri lockout tak disentuh > 1 jam dibuang
const SESSION_MAX = 10;                // plafon sesi aktif per pengguna; yang tertua miliknya dicabut
const SESSION_GLOBAL_MAX = 100;        // plafon sesi semua pengguna (pengguna terbatas dicabut duluan)
const MAX_LIMITED_USERS = 20;          // plafon pengguna terbatas
const TOTP_SETUP_TTL_MS = 10 * 60 * 1000; // secret penyiapan 2FA kedaluwarsa 10 menit
const USERNAME_MAX = 128;
const PASSWORD_MAX = 1024;
// Plafon percobaan kredensial GAGAL per clientKey untuk SEMUA
// username (rotasi username tidak memberi tebakan tambahan;
// percobaan yang berhasil tidak mengonsumsi plafon) + plafon scrypt
// verifikasi bersamaan. Kelebihan keduanya ditolak 429 segera,
// bukan diantrekan — antrean hanya memindahkan beban DoS.
const CLIENT_ATTEMPT_MAX = 30;
const CLIENT_ATTEMPT_WINDOW_MS = 60 * 1000;
const CLIENT_ATTEMPT_MAP_MAX = 1000;
const SCRYPT_MAX_CONCURRENT = 4;

function createAuth(configDir, opts = {}) {
  const authFile = path.join(configDir, 'auth.json');
  const sessions = new Map(); // token -> { username, createdAt, lastSeenAt, ip, userAgent }
  const loginAttempts = new Map(); // hash(clientKey|username) -> { fails, lockLevel, lockedUntil, lastSeen, pending }
  const clientAttempts = new Map(); // hash(clientKey) -> { count, windowStart }
  let scryptActive = 0;
  // Batas dapat diturunkan khusus smoke test; produksi memakai bawaan.
  const posIntOr = (v, dflt) => (Number.isInteger(v) && v > 0 ? v : dflt);
  const loginMapMax = posIntOr(opts.loginMapMax, LOGIN_MAP_MAX);
  const clientAttemptMax = posIntOr(opts.clientAttemptMax, CLIENT_ATTEMPT_MAX);
  const clientAttemptWindowMs = posIntOr(opts.clientAttemptWindowMs, CLIENT_ATTEMPT_WINDOW_MS);
  const scryptMaxConcurrent = posIntOr(opts.scryptMaxConcurrent, SCRYPT_MAX_CONCURRENT);
  let pendingTotp = null; // { secret, expiresAt } — hanya di memori sampai diaktifkan

  // Hash dummy untuk jalur verifikasi username-tak-dikenal: password acak
  // yang dibuang, di-hash sekali saat modul dibuat (satu scrypt di boot).
  const dummySalt = crypto.randomBytes(16).toString('hex');
  const dummyStored = {
    salt: dummySalt,
    hash: crypto.scryptSync(crypto.randomBytes(24).toString('hex'), dummySalt, 64).toString('hex'),
  };

  // load(): null HANYA bila auth.json memang belum ada (setup terbuka).
  // Berkas ada tapi rusak / bentuknya tidak valid = FAIL-CLOSED: lempar
  // error jelas, setup ditolak — akun yang sudah ada tidak pernah bisa
  // ditimpa diam-diam gara-gara berkas korup.
  function corruptError() {
    const err = new Error('Berkas akun (config/auth.json) rusak — perbaiki atau hapus berkas itu secara manual untuk membuat akun baru');
    err.statusCode = 500;
    err.code = 'AUTH_CORRUPT';
    return err;
  }
  function load() {
    let raw;
    try { raw = fs.readFileSync(authFile, 'utf8'); }
    catch (e) {
      if (e && e.code === 'ENOENT') return null;
      throw corruptError();
    }
    let data;
    try { data = JSON.parse(raw); } catch { throw corruptError(); }
    if (!data || typeof data !== 'object' || Array.isArray(data)
      || typeof data.username !== 'string' || !data.username
      || typeof data.salt !== 'string' || !data.salt
      || typeof data.hash !== 'string' || !data.hash) throw corruptError();
    // Pengguna terbatas (v0.30.0): field opsional, tetapi bila ada
    // bentuknya wajib valid seluruhnya — satu entri rusak/duplikat
    // (termasuk menabrak nama pemilik) = fail-closed, bukan diam-diam
    // membuang pengguna atau memberi akses ke akun yang salah.
    if (data.users !== undefined) {
      if (!Array.isArray(data.users) || data.users.length > MAX_LIMITED_USERS) throw corruptError();
      const seen = new Set([data.username.toLowerCase()]);
      for (const u of data.users) {
        if (!u || typeof u !== 'object' || Array.isArray(u)
          || typeof u.username !== 'string' || !u.username
          || typeof u.salt !== 'string' || !u.salt
          || typeof u.hash !== 'string' || !u.hash
          || (u.permissions !== undefined
            && (!u.permissions || typeof u.permissions !== 'object' || Array.isArray(u.permissions))))
          throw corruptError();
        const key = u.username.toLowerCase();
        if (seen.has(key)) throw corruptError();
        seen.add(key);
      }
    }
    return data;
  }
  function isSetup() {
    try { return load() !== null; }
    catch { return true; } // korup = akun dianggap ada (setup tertutup)
  }

  // Satu-satunya penulis auth.json (mode 0600), atomik: tulis tmp di
  // folder sama + fsync + rename + fsync folder — crash di tengah tulis
  // tidak meninggalkan auth.json separuh jadi. Field tambahan (secret
  // TOTP, counter anti-replay) ikut dipertahankan pemanggil lewat spread
  // data lama — ganti password TIDAK boleh menghapus 2FA diam-diam.
  function saveStored(data) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = path.join(configDir, `.auth.json.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(data, null, 2));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, authFile);
      try { fs.chmodSync(authFile, 0o600); } catch {}
      try {
        const dfd = fs.openSync(configDir, 'r');
        try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
      } catch { /* fsync folder best-effort */ }
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* sudah berpindah/hilang */ }
      throw e;
    }
  }

  function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return { salt, hash };
  }
  // Semaphore scrypt verifikasi: maks 4 bersamaan, sisanya 429.
  // Slot diambil SINKRON sebelum reservasi bucket lockout supaya
  // percobaan yang ditolak semaphore tidak tercatat sebagai
  // kegagalan kredensial (tidak bisa dipakai mengunci korban).
  function acquireScryptSlot() {
    if (scryptActive >= scryptMaxConcurrent) {
      const err = new Error('Terlalu banyak verifikasi password bersamaan — coba lagi sebentar lagi');
      err.statusCode = 429;
      err.retryAfterSeconds = 1;
      throw err;
    }
    scryptActive++;
    return { released: false };
  }
  function releaseScryptSlot(slot) {
    if (slot && !slot.released) { slot.released = true; scryptActive = Math.max(0, scryptActive - 1); }
  }
  // Verifikasi ASYNC (lihat header): tidak memblokir event loop.
  // slot opsional = slot semaphore yang sudah diambil pemanggil
  // sebelum reservasi lockout; tanpa slot, ambil di sini.
  async function verifyPassword(password, stored, slot) {
    const ownSlot = slot || acquireScryptSlot();
    try {
      const hash = await scryptAsync(password, stored.salt, 64);
      const expected = Buffer.from(stored.hash, 'hex');
      return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
    } finally {
      if (!slot) releaseScryptSlot(ownSlot);
    }
  }

  // Akun dari data tersimpan: pemilik selalu dicari lebih dulu, lalu
  // pengguna terbatas. Pencocokan username persis (case-sensitive)
  // seperti login pemilik selama ini; keunikan case-insensitive
  // ditegakkan saat membuat pengguna dan saat memuat berkas.
  function findAccount(stored, username) {
    if (!stored || typeof username !== 'string') return null;
    if (username === stored.username) {
      return { role: 'owner', username: stored.username, salt: stored.salt, hash: stored.hash, permissions: ownerPermissions() };
    }
    const rec = (stored.users || []).find((u) => u.username === username);
    if (!rec) return null;
    return { role: 'user', username: rec.username, salt: rec.salt, hash: rec.hash, permissions: normalizePermissions(rec.permissions) };
  }
  function publicLimitedUser(rec) {
    return {
      username: rec.username,
      role: 'user',
      permissions: normalizePermissions(rec.permissions),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : null,
    };
  }
  function validateLimitedUsername(stored, username) {
    if (!username || typeof username !== 'string') throw new Error('Nama pengguna wajib diisi');
    const name = username.trim();
    if (name.length < 3 || name.length > 32 || !/^[A-Za-z0-9._-]+$/.test(name))
      throw new Error('Nama pengguna 3–32 karakter: huruf, angka, titik, garis bawah, atau strip');
    const taken = [stored.username, ...(stored.users || []).map((u) => u.username)]
      .some((n) => n.toLowerCase() === name.toLowerCase());
    if (taken) {
      const err = new Error('Nama pengguna sudah dipakai');
      err.statusCode = 409;
      throw err;
    }
    return name;
  }
  function validateNewPassword(password, label = 'Password') {
    if (!password || typeof password !== 'string' || password.length < 8)
      throw new Error(`${label} minimal 8 karakter`);
    if (password.length > PASSWORD_MAX)
      throw new Error(`${label} maksimal ${PASSWORD_MAX} karakter`);
  }
  function revokeUserSessions(username, exceptToken) {
    let revoked = 0;
    for (const [token, s] of [...sessions.entries()]) {
      if (s.username === username && token !== exceptToken) { sessions.delete(token); revoked++; }
    }
    return revoked;
  }

  function setup(username, password) {
    load(); // korup -> error jelas (fail-closed), belum ada -> null
    if (isSetup()) throw new Error('Akun sudah dibuat');
    if (!username || typeof username !== 'string' || username.trim().length < 3)
      throw new Error('Nama pengguna minimal 3 karakter');
    if (username.trim().length > USERNAME_MAX)
      throw new Error(`Nama pengguna maksimal ${USERNAME_MAX} karakter`);
    if (!password || typeof password !== 'string' || password.length < 8)
      throw new Error('Password minimal 8 karakter');
    if (password.length > PASSWORD_MAX)
      throw new Error(`Password maksimal ${PASSWORD_MAX} karakter`);
    const { salt, hash } = hashPassword(password);
    saveStored({ username: username.trim(), salt, hash });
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
  // Entri yang boleh dibuang: tidak sedang terkunci DAN tidak ada
  // percobaan berjalan (pending). Entri terkunci TIDAK PERNAH
  // dieviktasi demi memberi ruang entri baru — kalau tidak, penyerang
  // membanjiri peta dengan kunci baru sampai kunci korban terbuang
  // dan lockout-nya reset.
  function evictableLoginEntry(v, now) {
    return v.lockedUntil <= now && !(v.pending > 0);
  }
  function purgeLoginAttempts(now) {
    for (const [k, v] of loginAttempts) {
      if (evictableLoginEntry(v, now) && now - v.lastSeen > LOGIN_ENTRY_TTL_MS) loginAttempts.delete(k);
    }
    if (loginAttempts.size > loginMapMax) {
      const byAge = [...loginAttempts.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
      for (const [k, v] of byAge) {
        if (loginAttempts.size <= loginMapMax) break;
        if (evictableLoginEntry(v, now)) loginAttempts.delete(k);
      }
    }
  }
  // Ruang untuk entri lockout BARU: buang entri tak-terkunci tertua
  // bila perlu; bila peta penuh entri terkunci/pending, tolak
  // percobaan baru 429 (fail-closed) alih-alih mengeviktasi kunci.
  function ensureLoginCapacity(now) {
    if (loginAttempts.size < loginMapMax) return;
    purgeLoginAttempts(now);
    if (loginAttempts.size < loginMapMax) return;
    const byAge = [...loginAttempts.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (const [k, v] of byAge) {
      if (loginAttempts.size < loginMapMax) break;
      if (evictableLoginEntry(v, now)) loginAttempts.delete(k);
    }
    if (loginAttempts.size >= loginMapMax) throw lockError(60 * 1000);
  }
  // Plafon percobaan gagal per clientKey, semua username digabung:
  // 30 kegagalan kredensial per menit. Hitungan diambil tentatif
  // saat reservasi (percobaan paralel ikut terhitung) dan
  // dikembalikan bila percobaan berhasil/dilepas; hanya kegagalan
  // yang menetap. Jendela tetap per klien; peta dibatasi dan klien
  // baru saat peta penuh jendela aktif ditolak 429 (fail-closed).
  function registerClientAttempt(clientIp, now) {
    const key = crypto.createHash('sha256').update(`client|${clientIp || '?'}`).digest('hex');
    let rec = clientAttempts.get(key);
    if (rec && now - rec.windowStart >= clientAttemptWindowMs) {
      clientAttempts.delete(key);
      rec = null;
    }
    if (!rec) {
      if (clientAttempts.size >= CLIENT_ATTEMPT_MAP_MAX) {
        for (const [k, v] of clientAttempts) {
          if (now - v.windowStart >= clientAttemptWindowMs) clientAttempts.delete(k);
        }
      }
      if (clientAttempts.size >= CLIENT_ATTEMPT_MAP_MAX) throw lockError(clientAttemptWindowMs);
      rec = { count: 0, windowStart: now };
      clientAttempts.set(key, rec);
    }
    if (rec.count >= clientAttemptMax) {
      throw lockError(rec.windowStart + clientAttemptWindowMs - now);
    }
    rec.count++;
    return { key, windowStart: rec.windowStart };
  }
  function refundClientAttempt(buckets) {
    if (!buckets || !buckets.clientAttempt) return;
    const { key, windowStart } = buckets.clientAttempt;
    buckets.clientAttempt = null;
    const rec = clientAttempts.get(key);
    if (rec && rec.windowStart === windowStart) {
      rec.count = Math.max(0, rec.count - 1);
      if (rec.count === 0) clientAttempts.delete(key);
    }
  }

  // Reservasi percobaan SECARA SINKRON sebelum await scrypt: percobaan
  // yang sedang berjalan (pending) ikut dihitung, jadi 30 login salah
  // paralel tidak bisa semuanya lolos gerbang sebelum ada yang tercatat
  // gagal — 5 pertama berjalan, sisanya langsung 429, dan kegagalan
  // yang selesai mengunci bucket-nya.
  function reserveAttempt(key, now, limit = LOGIN_MAX_FAILS) {
    let rec = loginAttempts.get(key);
    if (!rec) {
      ensureLoginCapacity(now); // fail-closed bila penuh entri terkunci
      rec = { fails: 0, lockLevel: 0, lockedUntil: 0, lastSeen: now, pending: 0 };
      loginAttempts.set(key, rec);
    }
    if (rec.lockedUntil > now) throw lockError(rec.lockedUntil - now);
    if (rec.fails + (rec.pending || 0) >= limit) {
      throw lockError(LOGIN_LOCK_BASE_MS);
    }
    rec.pending = (rec.pending || 0) + 1;
    rec.lastSeen = now;
    return rec;
  }
  function releasePending(rec) {
    if (rec) rec.pending = Math.max(0, (rec.pending || 0) - 1);
  }

  // Catat satu kegagalan masuk (password ATAU kode TOTP — bucket yang
  // sama) dan lempar error yang sesuai: 429 saat kunci mulai, pesan
  // generik selain itu. Record DIBACA ULANG dari peta (bukan referensi
  // basi dari sebelum await) supaya hitungan paralel tidak hilang.
  // Catat kegagalan ke satu bucket; mengembalikan durasi kunci bila
  // bucket ini baru terkunci, 0 bila belum. Dipisah dari pelemparan
  // supaya DUA bucket (per-klien + global per-username, temuan 18)
  // bisa dicatat dua-duanya sebelum error dilempar.
  function recordLoginFail(key, reservedRec, now, limit = LOGIN_MAX_FAILS) {
    releasePending(reservedRec);
    let rec = loginAttempts.get(key);
    if (!rec) {
      rec = { fails: 0, lockLevel: 0, lockedUntil: 0, lastSeen: now, pending: 0 };
      loginAttempts.set(key, rec);
    }
    rec.fails += 1;
    rec.lastSeen = now;
    if (rec.fails >= limit) {
      rec.lockLevel += 1;
      const dur = Math.min(LOGIN_LOCK_BASE_MS * 2 ** (rec.lockLevel - 1), LOGIN_LOCK_MAX_MS);
      rec.lockedUntil = now + dur;
      rec.fails = 0; // penghitung ronde berikutnya mulai dari nol
      return dur;
    }
    return 0;
  }
  function registerLoginFail(key, reservedRec, now, message) {
    const dur = recordLoginFail(key, reservedRec, now);
    if (dur) throw lockError(dur);
    throw new Error(message);
  }
  // Reservasi dua bucket sekaligus: per (klien+username) DAN global
  // per username. Bucket global membuat rotasi X-Forwarded-For /
  // alamat klien tidak lagi memberi tebakan tak terbatas — plafonnya
  // lebih longgar (60) supaya penyerang tidak gampang mengunci
  // pemilik dari mana pun, tetapi tetap berhingga dan terkunci
  // eksponensial sama seperti bucket per-klien.
  function reserveLogin(username, clientIp, now) {
    // Urutan sinkron: slot scrypt -> plafon per-clientKey ->
    // reservasi kedua bucket. Penolakan di langkah mana pun tidak
    // membocorkan slot dan tidak tercatat sebagai kegagalan.
    const slot = acquireScryptSlot();
    let clientAttempt = null;
    try {
      clientAttempt = registerClientAttempt(clientIp, now);
      const key = crypto.createHash('sha256').update(`${clientIp || '?'}|${username}`).digest('hex');
      const globalKey = crypto.createHash('sha256').update(`global|${username}`).digest('hex');
      const reserved = reserveAttempt(key, now);
      let globalReserved;
      try { globalReserved = reserveAttempt(globalKey, now, LOGIN_GLOBAL_MAX_FAILS); }
      catch (e) { releasePending(reserved); throw e; }
      return { key, globalKey, reserved, globalReserved, slot, clientAttempt };
    } catch (e) {
      refundClientAttempt({ clientAttempt });
      releaseScryptSlot(slot);
      throw e;
    }
  }
  function failLogin(buckets, message) {
    buckets.clientAttempt = null; // kegagalan menetap di plafon per-klien
    releaseScryptSlot(buckets.slot);
    const now = Date.now();
    const dur = Math.max(
      recordLoginFail(buckets.key, buckets.reserved, now),
      recordLoginFail(buckets.globalKey, buckets.globalReserved, now, LOGIN_GLOBAL_MAX_FAILS));
    if (dur) throw lockError(dur);
    throw new Error(message);
  }
  function releaseLogin(buckets) {
    refundClientAttempt(buckets);
    releaseScryptSlot(buckets.slot);
    releasePending(buckets.reserved);
    releasePending(buckets.globalReserved);
  }
  function clearLogin(buckets) {
    releaseLogin(buckets);
    loginAttempts.delete(buckets.key);
    loginAttempts.delete(buckets.globalKey);
  }
  // Verifikasi password untuk jalur yang SUDAH memegang sesi
  // (ganti password, penyiapan/aktifkan/nonaktifkan 2FA): bucket
  // lockout, plafon per-clientKey, dan semaphore yang PERSIS sama
  // dengan login — sesi yang dicuri tidak memberi tebakan password
  // / kode 2FA tanpa batas. Mengembalikan buckets yang wajib
  // ditutup pemanggil: clearLogin (sukses penuh), failLogin (kode
  // 2FA salah), atau releaseLogin (error bukan kredensial).
  async function verifyCredential(username, clientIp, password, account, failMessage) {
    const now = Date.now();
    purgeLoginAttempts(now);
    const buckets = reserveLogin(username, clientIp, now);
    if (typeof password !== 'string' || !password || password.length > PASSWORD_MAX) {
      failLogin(buckets, failMessage);
    }
    let passOk = false;
    try {
      passOk = await verifyPassword(password, account, buckets.slot);
    } catch (e) {
      releaseLogin(buckets);
      throw e;
    }
    releaseScryptSlot(buckets.slot); // scrypt selesai; bucket tetap dipegang
    if (!passOk) failLogin(buckets, failMessage);
    return buckets;
  }

  function createSession(username, role, meta = {}) {
    purgeExpiredSessions(Date.now());
    // Plafon sesi PER PENGGUNA: pengguna terbatas yang masuk berulang
    // hanya mencabut sesinya sendiri yang tertua, tidak pernah sesi
    // pemilik. Plafon global sesudahnya mencabut sesi pengguna
    // terbatas tertua lebih dulu; sesi pemilik korban terakhir.
    const mine = [...sessions.entries()].filter(([, s]) => s.username === username);
    while (mine.length >= SESSION_MAX) {
      mine.sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
      sessions.delete(mine.shift()[0]);
    }
    while (sessions.size >= SESSION_GLOBAL_MAX) {
      const entries = [...sessions.entries()]
        .sort((a, b) => ((a[1].role === 'owner') - (b[1].role === 'owner'))
          || ((a[1].createdAt || 0) - (b[1].createdAt || 0)));
      if (!entries.length) break;
      sessions.delete(entries[0][0]);
    }
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    sessions.set(token, {
      username, role: role === 'owner' ? 'owner' : 'user',
      createdAt: now, lastSeenAt: now,
      ip: String(meta.ip || '').slice(0, 64),
      userAgent: String(meta.userAgent || '').slice(0, 160),
    });
    return token;
  }

  // Masuk. Tanpa 2FA: mengembalikan token sesi (string) seperti dulu.
  // Dengan 2FA aktif dan tanpa kode: mengembalikan { needTotp: true }
  // TANPA membuat sesi — klien meminta kode lalu mengulang masuk dengan
  // opts.totpCode. Kode salah dihitung ke bucket lockout yang sama
  // dengan password salah; kode yang sudah pernah dipakai ditolak
  // (anti-replay lewat totpLastCounter di auth.json).
  async function login(username, password, clientIp, opts = {}) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    // Setup/createUser menyimpan username ter-trim; login memotong
    // spasi tepi yang sama (v0.47.1) supaya " pemilik " tidak gagal
    // hanya karena spasi ketikan/autofill.
    if (typeof username === 'string') username = username.trim();
    // Plafon panjang sebelum kunci lockout dibuat: username/password
    // raksasa tidak boleh jadi kunci peta / beban scrypt. Pesan generik
    // yang sama seperti kredensial salah.
    if (typeof username !== 'string' || username.length > USERNAME_MAX
      || typeof password !== 'string' || password.length > PASSWORD_MAX) {
      throw new Error('Nama pengguna atau password salah');
    }
    const now = Date.now();
    purgeLoginAttempts(now);
    purgeExpiredSessions(now);
    // Kunci lockout di-hash: ukuran entri peta tetap kecil apa pun
    // username/IP yang dikirim penyerang.
    const buckets = reserveLogin(username, clientIp, now); // sinkron, sebelum scrypt
    // Selalu jalankan scrypt — ke hash asli bila username cocok, ke hash
    // dummy bila tidak — supaya timing tidak membocorkan validitas user.
    const account = findAccount(stored, username);
    let passOk = false;
    try {
      passOk = await verifyPassword(password, account || dummyStored, buckets.slot);
    } catch (e) {
      releaseLogin(buckets);
      throw e;
    }
    releaseScryptSlot(buckets.slot);
    if (!account || !passOk) {
      failLogin(buckets, 'Nama pengguna atau password salah');
    }
    // Muat ULANG sesudah verifikasi password: counter anti-replay TOTP
    // harus dibaca dari keadaan terbaru, bukan snapshot sebelum await
    // scrypt — dua login bersamaan dengan kode yang sama tidak boleh
    // dua-duanya lolos. Cek counter + simpan di bawah sinkron (tanpa
    // await di antaranya), jadi atomik terhadap login lain.
    const fresh = load();
    if (!fresh) { releaseLogin(buckets); throw new Error('Akun belum dibuat'); }
    // Akun bisa saja dihapus/diubah pemilik selama scrypt berjalan:
    // sesi hanya dibuat bila akun yang sama masih ada dengan hash yang
    // sama seperti yang baru diverifikasi.
    const freshAccount = findAccount(fresh, username);
    if (!freshAccount || freshAccount.hash !== account.hash || freshAccount.salt !== account.salt) {
      failLogin(buckets, 'Nama pengguna atau password salah');
    }
    // TOTP hanya untuk pemilik; pengguna terbatas tidak punya 2FA dan
    // kode yang ikut terkirim diabaikan.
    if (freshAccount.role === 'owner' && fresh.totpSecret) {
      if (!opts.totpCode) {
        releaseLogin(buckets); // password benar, menunggu kode: bukan kegagalan
        return { needTotp: true };
      }
      const counter = totp.verifyCode(fresh.totpSecret, opts.totpCode, Date.now());
      if (counter === null || counter <= (fresh.totpLastCounter == null ? -1 : fresh.totpLastCounter)) {
        failLogin(buckets, 'Kode verifikasi salah atau sudah dipakai');
      }
      saveStored({ ...fresh, totpLastCounter: counter });
    }
    clearLogin(buckets); // sukses penuh -> penghitung kedua bucket direset
    return createSession(freshAccount.username, freshAccount.role, { ip: clientIp, ...(opts.meta || {}) });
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
    // Jejak aktivitas terakhir untuk daftar sesi (dithrottle 30 detik —
    // polling dashboard tidak perlu menulis tiap permintaan).
    if (!s.lastSeenAt || Date.now() - s.lastSeenAt > 30 * 1000) s.lastSeenAt = Date.now();
    return s;
  }
  function purgeExpiredSessions(now) {
    for (const [t, s] of sessions) {
      if (typeof s.createdAt === 'number' && now - s.createdAt > SESSION_MAX_AGE_MS) sessions.delete(t);
    }
  }

  // Ganti password: verifikasi password lama, simpan hash baru, dan putuskan
  // SEMUA sesi lain — sesi yang sedang dipakai mengganti tetap hidup.
  async function changePassword(token, currentPassword, newPassword, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const session = validSession(token);
    if (!session) throw new Error('Belum masuk');
    const account = findAccount(stored, session.username);
    if (!account || account.role !== session.role) throw new Error('Belum masuk');
    // Bucket lockout yang sama dengan login (clientKey dari rute):
    // password lama yang salah di sini ikut mengunci login, dan
    // sebaliknya lockout login menolak jalur ini juga.
    const buckets = await verifyCredential(
      session.username, clientIp, currentPassword, account, 'Password saat ini salah');
    try {
      validateNewPassword(newPassword, 'Password baru');
    } catch (e) { releaseLogin(buckets); throw e; }
    const { salt, hash } = hashPassword(newPassword);
    // Muat ulang + spread data TERBARU: secret/counter TOTP dan daftar
    // pengguna terbatas tetap hidup sesudah ganti password, dan
    // counter yang baru terpakai tidak tertimpa snapshot basi.
    const fresh = load() || stored;
    const freshAccount = findAccount(fresh, session.username);
    // Validasi ulang SESUDAH await scrypt (temuan 20): sesi bisa
    // dicabut / password bisa diganti sesi lain selama verifikasi
    // berjalan — hasil verifikasi hash lama tidak boleh menimpa
    // keadaan yang lebih baru.
    if (!validSession(token) || !freshAccount || freshAccount.role !== session.role
      || freshAccount.hash !== account.hash || freshAccount.salt !== account.salt) {
      releaseLogin(buckets);
      throw new Error('Sesi atau password berubah selama verifikasi — masuk lagi dan ulangi');
    }
    try {
      if (freshAccount.role === 'owner') {
        saveStored({ ...fresh, salt, hash });
      } else {
        saveStored({
          ...fresh,
          users: (fresh.users || []).map((u) => (u.username === session.username ? { ...u, salt, hash } : u)),
        });
      }
    } catch (e) { releaseLogin(buckets); throw e; }
    clearLogin(buckets);
    // Sesi lain MILIK PENGGUNA INI diputuskan; sesi pengguna lain
    // (termasuk pemilik saat pengguna terbatas ganti password) utuh.
    revokeUserSessions(session.username, token);
    return { ok: true };
  }

  // --- Daftar & pencabutan sesi (v0.21.0) ---
  // Id sesi yang tampil adalah hash token (16 heksa pertama SHA-256) —
  // token aslinya tidak pernah keluar lewat API daftar.
  function sessionId(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
  }
  function listSessions(currentToken) {
    purgeExpiredSessions(Date.now());
    return [...sessions.entries()]
      .map(([token, s]) => ({
        id: sessionId(token),
        current: token === currentToken,
        username: s.username,
        role: s.role === 'owner' ? 'owner' : 'user',
        createdAt: s.createdAt || null,
        lastSeenAt: s.lastSeenAt || s.createdAt || null,
        ip: s.ip || '',
        userAgent: s.userAgent || '',
      }))
      .sort((a, b) => (b.current - a.current) || ((b.lastSeenAt || 0) - (a.lastSeenAt || 0)));
  }
  // Cabut satu sesi lain. Sesi pemanggil sendiri dilindungi (pakai
  // Keluar untuk itu) supaya tidak terkunci dari daftar ini.
  function revokeSession(currentToken, id) {
    for (const token of [...sessions.keys()]) {
      if (sessionId(token) !== String(id || '')) continue;
      if (token === currentToken) {
        const e = new Error('Sesi ini tidak dapat dicabut dari daftar — gunakan Keluar');
        e.statusCode = 409;
        throw e;
      }
      sessions.delete(token);
      return { ok: true, revoked: 1 };
    }
    const e = new Error('Sesi tidak ditemukan');
    e.statusCode = 404;
    throw e;
  }
  function revokeOtherSessions(currentToken) {
    let revoked = 0;
    for (const token of [...sessions.keys()]) {
      if (token !== currentToken) { sessions.delete(token); revoked++; }
    }
    return { ok: true, revoked };
  }

  // --- Verifikasi dua langkah / TOTP (v0.21.0) ---
  // Secret hanya pernah keluar SEKALI: respons penyiapan. Status API
  // hanya menjawab aktif/tidak. Mengaktifkan/menonaktifkan wajib
  // password saat ini + kode yang valid.
  function totpStatus() {
    const stored = load();
    return { enabled: !!(stored && stored.totpSecret) };
  }
  async function beginTotpSetup(token, password, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const sess = validSession(token);
    if (!sess) throw new Error('Belum masuk');
    if (sess.role !== 'owner') {
      const e = new Error('Verifikasi dua langkah hanya untuk akun pemilik');
      e.statusCode = 403;
      throw e;
    }
    if (stored.totpSecret) {
      const e = new Error('Verifikasi dua langkah sudah aktif');
      e.statusCode = 409;
      throw e;
    }
    const buckets = await verifyCredential(
      stored.username, clientIp, password, stored, 'Password saat ini salah');
    const freshBegin = load();
    if (!validSession(token) || !freshBegin || freshBegin.hash !== stored.hash
      || freshBegin.salt !== stored.salt || freshBegin.totpSecret) {
      releaseLogin(buckets);
      const e = new Error('Sesi atau akun berubah selama verifikasi — ulangi penyiapan');
      e.statusCode = 409;
      throw e;
    }
    clearLogin(buckets);
    const secret = totp.generateSecret();
    pendingTotp = { secret, expiresAt: Date.now() + TOTP_SETUP_TTL_MS };
    return {
      secret,
      secretGrouped: totp.groupSecret(secret),
      otpauthUrl: totp.otpauthUrl(stored.username, secret),
      expiresInSeconds: Math.floor(TOTP_SETUP_TTL_MS / 1000),
    };
  }
  async function enableTotp(token, password, code, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const sess = validSession(token);
    if (!sess) throw new Error('Belum masuk');
    if (sess.role !== 'owner') {
      const e = new Error('Verifikasi dua langkah hanya untuk akun pemilik');
      e.statusCode = 403;
      throw e;
    }
    if (stored.totpSecret) {
      const e = new Error('Verifikasi dua langkah sudah aktif');
      e.statusCode = 409;
      throw e;
    }
    const buckets = await verifyCredential(
      stored.username, clientIp, password, stored, 'Password saat ini salah');
    if (!pendingTotp || pendingTotp.expiresAt < Date.now()) {
      pendingTotp = null;
      releaseLogin(buckets);
      throw new Error('Penyiapan kedaluwarsa — mulai lagi dari tombol Siapkan');
    }
    const counter = totp.verifyCode(pendingTotp.secret, code);
    // Kode salah ikut bucket lockout login yang sama.
    if (counter === null) failLogin(buckets, 'Kode verifikasi salah — periksa jam perangkat dan coba kode berikutnya');
    // Muat ulang: pengaktifan bersamaan kedua harus melihat 2FA sudah
    // aktif, bukan menimpa secret yang baru terpasang.
    const fresh = load();
    if (!fresh) { releaseLogin(buckets); throw new Error('Akun belum dibuat'); }
    if (!validSession(token) || fresh.hash !== stored.hash || fresh.salt !== stored.salt) {
      releaseLogin(buckets);
      const e = new Error('Sesi atau password berubah selama verifikasi — ulangi');
      e.statusCode = 409;
      throw e;
    }
    if (fresh.totpSecret) {
      releaseLogin(buckets);
      const e = new Error('Verifikasi dua langkah sudah aktif');
      e.statusCode = 409;
      throw e;
    }
    // Kode penyiapan langsung dikonsumsi (anti-replay): masuk berikutnya
    // memakai kode langkah selanjutnya.
    try {
      saveStored({ ...fresh, totpSecret: pendingTotp.secret, totpLastCounter: counter });
    } catch (e) { releaseLogin(buckets); throw e; }
    clearLogin(buckets);
    pendingTotp = null;
    return { ok: true, enabled: true };
  }
  async function disableTotp(token, password, code, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const sess = validSession(token);
    if (!sess) throw new Error('Belum masuk');
    if (sess.role !== 'owner') {
      const e = new Error('Verifikasi dua langkah hanya untuk akun pemilik');
      e.statusCode = 403;
      throw e;
    }
    if (!stored.totpSecret) {
      const e = new Error('Verifikasi dua langkah belum aktif');
      e.statusCode = 409;
      throw e;
    }
    const buckets = await verifyCredential(
      stored.username, clientIp, password, stored, 'Password saat ini salah');
    // Muat ulang sesudah verifikasi: penonaktifan/login bersamaan yang
    // sudah mengonsumsi kode ini harus membuat percobaan kedua gagal.
    const fresh = load();
    if (!validSession(token) || (fresh && (fresh.hash !== stored.hash || fresh.salt !== stored.salt
      || fresh.totpSecret !== stored.totpSecret))) {
      releaseLogin(buckets);
      const e = new Error('Sesi atau akun berubah selama verifikasi — ulangi');
      e.statusCode = 409;
      throw e;
    }
    if (!fresh || !fresh.totpSecret) {
      releaseLogin(buckets);
      const e = new Error('Verifikasi dua langkah belum aktif');
      e.statusCode = 409;
      throw e;
    }
    const counter = totp.verifyCode(fresh.totpSecret, code);
    // Kode salah/sudah dipakai ikut bucket lockout login yang sama.
    if (counter === null || counter <= (fresh.totpLastCounter == null ? -1 : fresh.totpLastCounter))
      failLogin(buckets, 'Kode verifikasi salah atau sudah dipakai');
    const next = { ...fresh };
    delete next.totpSecret;
    delete next.totpLastCounter;
    try { saveStored(next); } catch (e) { releaseLogin(buckets); throw e; }
    clearLogin(buckets);
    pendingTotp = null;
    return { ok: true, enabled: false };
  }

  // Autentikasi ulang PEMILIK untuk tindakan setara root (v0.32.0,
  // audit temuan 6: restore Backup Lengkap mengganti seluruh config
  // termasuk akun pemilik — sesi cookie yang dicuri tidak boleh cukup).
  // Password diverifikasi scrypt terhadap akun pemilik SAAT INI dan
  // kegagalannya masuk bucket lockout yang sama persis dengan login
  // (kunci clientKey+username, reservasi sinkron sebelum scrypt),
  // jadi menebak password lewat jalur ini sama mahalnya dengan login.
  async function reauthOwner(session, password, clientIp) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    if (!session || !session.token || !validSession(session.token)
      || session.username !== stored.username || session.role !== 'owner') {
      const err = new Error('Tindakan ini khusus pemilik yang sedang masuk');
      err.statusCode = 403;
      throw err;
    }
    if (typeof password !== 'string' || !password || password.length > PASSWORD_MAX) {
      const err = new Error('Password pemilik wajib dimasukkan ulang untuk tindakan ini');
      err.statusCode = 401;
      throw err;
    }
    const now = Date.now();
    purgeLoginAttempts(now);
    const buckets = reserveLogin(stored.username, clientIp, now);
    let passOk = false;
    try {
      passOk = await verifyPassword(password, stored, buckets.slot);
    } catch (e) {
      releaseLogin(buckets);
      throw e;
    }
    releaseScryptSlot(buckets.slot);
    // Akun bisa berganti selama scrypt berjalan: password yang benar
    // untuk hash lama tidak berlaku untuk akun yang baru.
    const fresh = load();
    if (!passOk || !fresh || fresh.username !== stored.username
      || fresh.hash !== stored.hash || fresh.salt !== stored.salt) {
      failLogin(buckets, 'Password pemilik salah');
    }
    clearLogin(buckets);
    return { ok: true, username: stored.username };
  }

  function logout(token) { if (token) sessions.delete(token); }

  // Putuskan SEMUA sesi sekaligus (termasuk sesi pemanggil) — dipakai
  // tombol "Logout semua sesi" di Pengaturan, mis. setelah HP dipinjamkan.
  function logoutAll() { sessions.clear(); }

  // Pengguna efektif dari sesi: username+role terikat di sesi, izin
  // dibaca ulang dari auth.json SETIAP kali dipanggil. Pengguna yang
  // dihapus, atau role-nya tidak lagi cocok dengan berkas, menghasilkan
  // null (sesi ikut dicabut). Berkas korup melempar (fail-closed).
  function sessionUser(session) {
    if (!session || !session.username) return null;
    if (session.token && !validSession(session.token)) return null;
    const stored = load();
    if (!stored) return null;
    const account = findAccount(stored, session.username);
    const role = session.role === 'owner' || session.role === 'user'
      ? session.role
      : (session.username === stored.username ? 'owner' : null);
    if (!account || account.role !== role) {
      if (session.token) sessions.delete(session.token);
      return null;
    }
    return { username: account.username, role: account.role, permissions: account.permissions };
  }

  // --- CRUD pengguna terbatas (v0.30.0, khusus pemilik di rute) ---
  function listUsers() {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    return {
      owner: { username: stored.username, role: 'owner', permissions: ownerPermissions() },
      users: (stored.users || []).map(publicLimitedUser),
      maxUsers: MAX_LIMITED_USERS,
    };
  }
  function ownerGuard(stored, username) {
    if (typeof username === 'string'
      && username.trim().toLowerCase() === stored.username.toLowerCase()) {
      const err = new Error('Akun pemilik tidak dapat diubah atau dihapus dari daftar pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }
  function createUser(input = {}) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    const users = stored.users || [];
    if (users.length >= MAX_LIMITED_USERS)
      throw new Error(`Pengguna terbatas maksimal ${MAX_LIMITED_USERS}`);
    const username = validateLimitedUsername(stored, input.username);
    validateNewPassword(input.password);
    const { salt, hash } = hashPassword(input.password);
    const rec = {
      username, salt, hash,
      permissions: normalizePermissions(input.permissions),
      createdAt: new Date().toISOString(),
    };
    // Spread data pemilik apa adanya (termasuk TOTP): menambah
    // pengguna tidak pernah menyentuh field akun pemilik.
    saveStored({ ...stored, users: [...users, rec] });
    return publicLimitedUser(rec);
  }
  function updateUser(username, input = {}) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    ownerGuard(stored, username);
    const users = stored.users || [];
    const idx = users.findIndex((u) => u.username === username);
    if (idx < 0) {
      const err = new Error('Pengguna terbatas tidak ditemukan');
      err.statusCode = 404;
      throw err;
    }
    const next = { ...users[idx] };
    if (input.permissions !== undefined) next.permissions = normalizePermissions(input.permissions);
    if (input.password !== undefined && input.password !== null && input.password !== '') {
      validateNewPassword(input.password, 'Password baru');
      const { salt, hash } = hashPassword(input.password);
      next.salt = salt;
      next.hash = hash;
    }
    const nextUsers = users.slice();
    nextUsers[idx] = next;
    saveStored({ ...stored, users: nextUsers });
    // Izin/password berubah = sesi lama pengguna itu dicabut; ia masuk
    // lagi dengan izin terbaru. Sesi pengguna lain tidak disentuh.
    revokeUserSessions(next.username);
    return publicLimitedUser(next);
  }
  function deleteUser(username) {
    const stored = load();
    if (!stored) throw new Error('Akun belum dibuat');
    ownerGuard(stored, username);
    const users = stored.users || [];
    if (!users.some((u) => u.username === username)) {
      const err = new Error('Pengguna terbatas tidak ditemukan');
      err.statusCode = 404;
      throw err;
    }
    saveStored({ ...stored, users: users.filter((u) => u.username !== username) });
    revokeUserSessions(username);
    return { ok: true };
  }

  function parseCookies(req) {
    const out = {};
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) {
        const value = part.slice(i + 1).trim();
        // Cookie rusak (mis. %E0%A4%A) tidak boleh melempar URI malformed
        // jadi 400 — perlakukan sebagai tidak ada sesi (401).
        try { out[part.slice(0, i).trim()] = decodeURIComponent(value); }
        catch { out[part.slice(0, i).trim()] = value; }
      }
    }
    return out;
  }
  function getSession(req) {
    const cookies = parseCookies(req);
    // Cookie __Host- (jalur HTTPS/tunnel) didahulukan dari cookie polos
    // (jalur LAN HTTP) — lihat cookieHeader.
    const token = cookies['__Host-keinode_session'] || cookies.keinode_session;
    const s = token ? validSession(token) : null;
    return s ? { token, ...s } : null;
  }
  // Cookie sesi (temuan 15): cookie tidak mengenal port, jadi aplikasi
  // lain di hostname/IP yang sama (port berbeda) secara teori bisa
  // menimpa/menerima cookie panel. Di jalur HTTPS (tunnel Cloudflare)
  // dipakai awalan __Host- + Secure: browser menolak cookie __Host-
  // yang disetel dari HTTP / subdomain / dengan Domain, sehingga
  // aplikasi tetangga tidak bisa menimpanya. Di LAN HTTP polos Secure
  // dan __Host- TIDAK bisa dipakai (browser menolaknya dan login
  // rusak), jadi cookie polos dipertahankan dan risikonya didokumentasi
  // di panduan: pakai hostname khusus panel, jangan jalankan aplikasi
  // tak tepercaya di host/IP yang sama dengan panel.
  function cookieHeader(token, secure) {
    if (secure) {
      return `__Host-keinode_session=${token}; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`;
    }
    return `keinode_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`;
  }
  function clearCookieHeaders() {
    return [
      'keinode_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
      '__Host-keinode_session=; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
    ];
  }
  return {
    isSetup, setup, login, logout, logoutAll, getSession, cookieHeader, clearCookieHeaders, changePassword,
    listSessions, revokeSession, revokeOtherSessions,
    totpStatus, beginTotpSetup, enableTotp, disableTotp,
    sessionUser, listUsers, createUser, updateUser, deleteUser, reauthOwner,
  };
}
module.exports = {
  createAuth,
  AUTH_LIMITS: {
    LOGIN_MAP_MAX, CLIENT_ATTEMPT_MAX, CLIENT_ATTEMPT_WINDOW_MS, SCRYPT_MAX_CONCURRENT,
  },
};
