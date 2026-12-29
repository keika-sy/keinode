'use strict';
// Server WebDAV (v0.29.0) — berbagi satu folder jail ke klien WebDAV
// (pengelola berkas, aplikasi sinkron) tanpa perangkat lunak tambahan.
//
// Model keamanan:
// - Layanan terkelola di dalam proses KeiNode (pola reverse proxy):
//   Start/Stop dari Pengaturan, menyala lagi bersama KeiNode hanya bila
//   pemilik pernah menyalakannya (enabled persisten), berhenti bersama
//   KeiNode. Bind 127.0.0.1 secara bawaan; LAN (0.0.0.0) pilihan sadar
//   pemilik dengan peringatan di UI. HTTP polos: di LAN, kredensial
//   Basic dan isi berkas tidak terenkripsi — dinyatakan apa adanya.
// - Kredensial TERPISAH dari akun panel: username + password WebDAV
//   diatur di Pengaturan, password hanya disimpan sebagai hash scrypt
//   di config/webdav.json mode 0600, tidak pernah dikembalikan API.
// - Root adalah folder di dalam jail Berkas (pemilih folder di
//   Pengaturan). Setiap permintaan diresolusi ulang lewat canonicalize
//   jail: ../, symlink keluar jail, symlink menggantung ke luar, dan
//   subpohon config/ + data/ KeiNode selalu ditolak, apa pun root-nya.
// - Segmen path diawali titik (.ssh, .env, .git, ...) selalu ditolak
//   dan tidak ditampilkan di daftar (v0.47.1): root folder utama
//   tidak boleh membocorkan kredensial lewat klien WebDAV.
// - Hanya-baca adalah bawaan; tulis (PUT/DELETE/MKCOL/MOVE) butuh
//   sakelar baca-tulis dinyalakan pemilik.
// - Kegagalan autentikasi dibatasi per alamat klien: 5 gagal berurutan
//   mengunci sementara (60 detik, berlipat sampai 15 menit), termasuk
//   percobaan paralel. Verifikasi sukses di-cache singkat di memori
//   (hash header, terikat hash password tersimpan) supaya klien WebDAV
//   yang autentikasi di tiap permintaan tidak membebani CPU scrypt.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { promisify } = require('util');
const { assertPortNotReserved } = require('./ports');
const { rmrfAsync } = require('./compat');

const scryptAsync = promisify(crypto.scrypt);
const DEFAULT_WEBDAV_PORT = 8083;
const USERNAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB per berkas PUT
const AUTH_MAX_FAILS = 5;
const AUTH_CACHE_MS = 5 * 60 * 1000;
const AUTH_CACHE_MAX = 100;
const ALLOW_METHODS = 'OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL, MOVE';

const MIME = {
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.xml': 'application/xml', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav',
  '.db': 'application/octet-stream', '.sqlite': 'application/octet-stream',
};

function fail(message, statusCode = 400) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}
function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function hrefFor(rel) {
  const clean = String(rel || '').split('/').filter(Boolean);
  return '/' + clean.map((seg) => encodeURIComponent(seg)).join('/') + (clean.length ? '' : '');
}
function parseBasicAuth(header) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(String(header || '').trim());
  if (!m) return null;
  let decoded;
  try { decoded = Buffer.from(m[1], 'base64').toString('utf8'); } catch { return null; }
  const idx = decoded.indexOf(':');
  if (idx < 0) return null;
  return { username: decoded.slice(0, idx), password: decoded.slice(idx + 1) };
}
function validateWebdavPort(input, { panelPort = 8080, proxyPort = 8090, sshPort = 8022 } = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port WebDAV harus bilangan bulat 1024–65535');
  }
  try { assertPortNotReserved(port, { panelPort, proxyPort, sshPort, allow: ['webdav'] }); }
  catch (e) { throw fail(e.message); }
  return port;
}
function etagFor(st) {
  return `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
}

function createWebdav({ configDir, files, panelPort = 8080, getProxyPort, getSshPort, getLanIp, lockoutMs } = {}) {
  const file = path.join(configDir, 'webdav.json');
  const LOCK_BASE_MS = Number.isFinite(lockoutMs) && lockoutMs > 0 ? lockoutMs : 60 * 1000;
  let server = null;
  let boundHost = null;
  let boundPort = null;
  let lastError = null;
  const sockets = new Set();
  const authFails = new Map(); // ip -> { fails, pending, lockedUntil, locks, touchedAt }
  const authCache = new Map(); // sha256(header+hash tersimpan) -> kedaluwarsa
  // Hash dummy: username salah / kredensial belum diatur tetap
  // menjalankan scrypt yang sama, waktu respons tidak membocorkan.
  const dummySalt = crypto.randomBytes(16).toString('hex');
  const dummyHash = crypto.scryptSync(crypto.randomBytes(24).toString('hex'), dummySalt, 64);

  const proxyPortNow = () => (typeof getProxyPort === 'function' ? getProxyPort() : 8090);
  const sshPortNow = () => (typeof getSshPort === 'function' ? getSshPort() : 8022);

  function corruptError() {
    return fail('Berkas WebDAV (config/webdav.json) rusak — perbaiki atau hapus berkas itu secara manual', 500);
  }
  function defaults() {
    return {
      enabled: false, lan: false, port: DEFAULT_WEBDAV_PORT, root: '',
      readOnly: true, username: null, salt: null, hash: null,
    };
  }
  // Fail-closed: berkas korup = error jelas, bukan diam-diam memakai
  // bawaan yang bisa menyalakan layanan tanpa kredensial.
  function load() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) {
      if (e && e.code === 'ENOENT') return defaults();
      throw corruptError();
    }
    let data;
    try { data = JSON.parse(raw); } catch { throw corruptError(); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw corruptError();
    const s = defaults();
    s.enabled = !!data.enabled;
    s.lan = !!data.lan;
    try { s.port = validateWebdavPort(data.port, { panelPort, proxyPort: proxyPortNow(), sshPort: sshPortNow() }); }
    catch { throw corruptError(); }
    if (typeof data.root !== 'string' || data.root.length > 512) throw corruptError();
    s.root = data.root;
    s.readOnly = data.readOnly !== false;
    if (data.username == null && data.salt == null && data.hash == null) {
      s.username = null; s.salt = null; s.hash = null;
    } else if (typeof data.username === 'string' && USERNAME_RE.test(data.username)
      && typeof data.salt === 'string' && /^[0-9a-f]{32}$/.test(data.salt)
      && typeof data.hash === 'string' && /^[0-9a-f]{128}$/.test(data.hash)) {
      s.username = data.username; s.salt = data.salt; s.hash = data.hash;
    } else throw corruptError();
    return s;
  }
  function save(state) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = path.join(configDir, `.webdav.json.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(state, null, 2) + '\n');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* best-effort */ }
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* sudah berpindah/hilang */ }
      throw e;
    }
    return state;
  }

  // Root WebDAV -> path absolut terverifikasi di dalam jail, di luar
  // config/data. Melempar error jujur bila folder hilang/terlarang.
  const hasDotSegment = (rel) => String(rel || '').split(/[\\/]+/)
    .some((seg) => seg.length > 1 && seg.startsWith('.'));
  function resolveRoot(state) {
    let abs;
    try { abs = files.resolveSafe(state.root || ''); }
    catch { throw fail('Folder root WebDAV berada di luar folder KeiNode — pilih folder lain di Pengaturan', 400); }
    if (hasDotSegment(path.relative(files.root, abs))) {
      throw fail('Folder root WebDAV tidak boleh folder diawali titik (mis. .ssh) — pilih folder lain', 403);
    }
    if (files.isInProtectedSubtree(abs) || files.isSecretPath(abs)) {
      throw fail('Folder root WebDAV tidak boleh config/ atau data/ KeiNode — pilih folder lain', 403);
    }
    let st = null;
    try { st = fs.statSync(abs); } catch { /* hilang */ }
    if (!st || !st.isDirectory()) {
      throw fail(`Folder root WebDAV "${state.root || '(folder utama)'}" tidak ditemukan — buat foldernya atau pilih folder lain di Pengaturan`, 400);
    }
    return abs;
  }
  function rootState(state) {
    try { resolveRoot(state); return { rootValid: true, rootError: null }; }
    catch (e) { return { rootValid: false, rootError: e.message }; }
  }

  // Port WebDAV saat ini untuk tabel cadangan dinamis (temuan 19).
  // Tidak pernah melempar: config korup jatuh ke bawaan 8083 yang
  // memang selalu cadangan.
  function getPort() {
    // Baca mentah TANPA load(): load() memvalidasi port terhadap
    // proxy/SSH, dan proxy memvalidasi terhadap port WebDAV lewat
    // sini — load() di sini membuat rekursi tak berujung.
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const port = Number(data && data.port);
      return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_WEBDAV_PORT;
    } catch { return DEFAULT_WEBDAV_PORT; }
  }
  function status() {
    const s = load();
    const rs = rootState(s);
    const lanIp = s.lan && typeof getLanIp === 'function' ? getLanIp() : null;
    return {
      running: !!server,
      enabled: s.enabled,
      lan: s.lan,
      port: s.port,
      boundHost,
      boundPort,
      restartRequired: !!server && (boundPort !== s.port || boundHost !== (s.lan ? '0.0.0.0' : '127.0.0.1')),
      root: s.root,
      ...rs,
      readOnly: s.readOnly,
      username: s.username,
      hasPassword: !!s.hash,
      url: `http://127.0.0.1:${s.port}/`,
      lanUrl: lanIp ? `http://${lanIp}:${s.port}/` : null,
      lastError,
      maxUploadBytes: MAX_UPLOAD_BYTES,
    };
  }

  async function updateSettings(input = {}) {
    const s = load();
    if (input.port !== undefined) {
      s.port = validateWebdavPort(input.port, { panelPort, proxyPort: proxyPortNow(), sshPort: sshPortNow() });
    }
    if (input.lan !== undefined) {
      if (typeof input.lan !== 'boolean') throw fail('Pilihan LAN WebDAV tidak valid');
      s.lan = input.lan;
    }
    if (input.readOnly !== undefined) {
      if (typeof input.readOnly !== 'boolean') throw fail('Pilihan hanya-baca WebDAV tidak valid');
      s.readOnly = input.readOnly;
    }
    if (input.root !== undefined) {
      if (typeof input.root !== 'string' || input.root.length > 512) throw fail('Folder root WebDAV tidak valid');
      s.root = input.root.trim().replace(/^\/+|\/+$/g, '');
      resolveRoot(s); // validasi sekarang, bukan saat Start
    }
    if (input.clearPassword === true) {
      if (server) throw fail('Hentikan WebDAV dulu sebelum menghapus kredensialnya', 409);
      s.username = null; s.salt = null; s.hash = null;
    } else {
      const username = input.username !== undefined ? String(input.username || '').trim() : s.username;
      const password = input.password !== undefined ? String(input.password || '') : '';
      if (username !== s.username || password) {
        if (!username || !USERNAME_RE.test(username)) {
          throw fail('Nama pengguna WebDAV hanya boleh huruf, angka, titik, garis bawah, dan tanda hubung (maksimal 64)');
        }
        if (!password && !s.hash) throw fail('Password WebDAV wajib diisi saat pertama kali diatur');
        if (password && (password.length < 8 || password.length > 256)) {
          throw fail('Password WebDAV minimal 8 karakter');
        }
        s.username = username;
        if (password) {
          s.salt = crypto.randomBytes(16).toString('hex');
          s.hash = (await scryptAsync(password, s.salt, 64)).toString('hex');
          authCache.clear();
        }
      }
    }
    save(s);
    return status();
  }

  // --- Autentikasi Basic + lockout per alamat klien ---
  function authRecord(ip) {
    let rec = authFails.get(ip);
    if (!rec) {
      if (authFails.size >= 1000) {
        const now = Date.now();
        for (const [k, v] of authFails) if (now - v.touchedAt > 3600 * 1000) authFails.delete(k);
        if (authFails.size >= 1000) authFails.delete(authFails.keys().next().value);
      }
      rec = { fails: 0, pending: 0, lockedUntil: 0, locks: 0, touchedAt: Date.now() };
      authFails.set(ip, rec);
    }
    rec.touchedAt = Date.now();
    return rec;
  }
  async function authenticate(req, state) {
    const ip = String((req.socket && req.socket.remoteAddress) || 'unknown');
    const rec = authRecord(ip);
    const now = Date.now();
    if (rec.lockedUntil > now) {
      return { ok: false, locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
    }
    const creds = parseBasicAuth(req.headers.authorization);
    if (!creds || creds.username.length > 128 || creds.password.length > 512) {
      return { ok: false, locked: false };
    }
    // Cache verifikasi sukses: terikat hash tersimpan, jadi ganti
    // password langsung membatalkannya.
    const cacheKey = crypto.createHash('sha256')
      .update(String(req.headers.authorization) + '\0' + (state.hash || '')).digest('hex');
    const cachedUntil = authCache.get(cacheKey);
    if (cachedUntil && cachedUntil > now && state.hash && creds.username === state.username) {
      rec.fails = 0; rec.locks = 0;
      return { ok: true };
    }
    // Reservasi sinkron sebelum await scrypt: percobaan paralel tidak
    // bisa melewati batas gagal.
    if (rec.fails + rec.pending >= AUTH_MAX_FAILS) {
      rec.lockedUntil = now + Math.min(LOCK_BASE_MS * (2 ** rec.locks), 15 * 60 * 1000);
      rec.locks++;
      return { ok: false, locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
    }
    rec.pending++;
    let ok = false;
    try {
      const salt = state.hash ? state.salt : dummySalt;
      const expected = state.hash ? Buffer.from(state.hash, 'hex') : dummyHash;
      const derived = await scryptAsync(creds.password, salt, 64);
      const userOk = !!state.username
        && crypto.timingSafeEqual(
          crypto.createHash('sha256').update(creds.username).digest(),
          crypto.createHash('sha256').update(state.username).digest(),
        );
      ok = userOk && derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    } catch { ok = false; }
    rec.pending--;
    if (ok) {
      rec.fails = 0; rec.locks = 0; rec.lockedUntil = 0;
      if (authCache.size >= AUTH_CACHE_MAX) authCache.delete(authCache.keys().next().value);
      authCache.set(cacheKey, Date.now() + AUTH_CACHE_MS);
      return { ok: true };
    }
    rec.fails++;
    if (rec.fails >= AUTH_MAX_FAILS) {
      rec.lockedUntil = Date.now() + Math.min(LOCK_BASE_MS * (2 ** rec.locks), 15 * 60 * 1000);
      rec.locks++;
      rec.fails = 0;
      return { ok: false, locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1000) };
    }
    return { ok: false, locked: false };
  }

  // --- Resolusi path permintaan di dalam root WebDAV ---
  // Mengembalikan { rel, abs (leksikal, untuk operasi fs), real
  // (kanonik, untuk pemeriksaan) }. abs leksikal dipakai supaya
  // DELETE/MOVE symlink mengoperasikan tautannya, bukan targetnya;
  // real wajib tetap di dalam root + jail dan di luar config/data.
  // Pengecualian temuan 43 (linkOp, hanya DELETE/MOVE sumber +
  // tujuan MOVE yang ditimpa): komponen terakhir berupa symlink
  // boleh menunjuk keluar jail/ke config/menggantung — yang
  // dioperasikan tautannya, asal folder induk kanonik tetap di
  // dalam root WebDAV + jail dan kandidat leksikal tidak terlindungi.
  function resolveRequestPath(rootAbs, urlPathname, linkOp) {
    let decoded;
    try { decoded = decodeURIComponent(urlPathname); }
    catch { throw fail('Alamat tidak valid', 400); }
    if (decoded.includes('\0')) throw fail('Alamat tidak valid', 400);
    const rel = decoded.replace(/^\/+/, '').replace(/\/+$/, '');
    if (hasDotSegment(rel)) {
      throw fail('Berkas/folder diawali titik (mis. .ssh atau .env) tidak dapat diakses lewat WebDAV', 403);
    }
    const abs = rel ? path.resolve(rootAbs, ...rel.split('/')) : rootAbs;
    const inside = (base, p) => p === base || p.startsWith(base + path.sep);
    if (linkOp && rel) {
      let lst = null;
      try { lst = fs.lstatSync(abs); } catch { /* bukan tautan */ }
      if (lst && lst.isSymbolicLink()) {
        let parentReal;
        try { parentReal = files.canonicalize(path.dirname(abs)); }
        catch { throw fail('Lokasi berada di luar folder WebDAV', 403); }
        const candidate = path.join(parentReal, path.basename(abs));
        if (!inside(rootAbs, parentReal) || !inside(files.root, parentReal)
          || (files.isProtectedLinkPath && files.isProtectedLinkPath(candidate))) {
          throw fail('Lokasi itu dilindungi dan tidak dapat diakses lewat WebDAV', 403);
        }
        let realLink = candidate;
        try { realLink = files.canonicalize(candidate); } catch { /* menggantung */ }
        return { rel, abs: candidate, real: realLink };
      }
    }
    let real;
    try { real = files.canonicalize(abs); }
    catch { throw fail('Lokasi berada di luar folder WebDAV', 403); }
    if (!inside(rootAbs, real) || !inside(files.root, real)) {
      throw fail('Lokasi berada di luar folder WebDAV', 403);
    }
    // Symlink bernama biasa ke folder titik di dalam root pun ditolak.
    if (hasDotSegment(path.relative(rootAbs, real))) {
      throw fail('Berkas/folder diawali titik (mis. .ssh atau .env) tidak dapat diakses lewat WebDAV', 403);
    }
    if (files.isInProtectedSubtree(real) || files.isSecretPath(real)) {
      throw fail('Lokasi itu dilindungi dan tidak dapat diakses lewat WebDAV', 403);
    }
    return { rel, abs, real };
  }
  function lstatOrNull(abs) {
    try { return fs.lstatSync(abs); } catch { return null; }
  }
  function statOrNull(abs) {
    try { return fs.statSync(abs); } catch { return null; }
  }

  function sendText(res, code, text, extraHeaders = {}) {
    const body = Buffer.from(text, 'utf8');
    res.writeHead(code, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': body.length,
      DAV: '1',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    res.end(body);
  }
  function propfindEntry(rel, abs, st) {
    const isDir = st.isDirectory();
    const name = rel ? rel.split('/').pop() : '';
    const href = hrefFor(rel) + (isDir && rel ? '/' : '');
    return '  <D:response>\n'
      + `    <D:href>${xmlEscape(href)}</D:href>\n`
      + '    <D:propstat><D:prop>\n'
      + `      <D:displayname>${xmlEscape(name)}</D:displayname>\n`
      + (isDir
        ? '      <D:resourcetype><D:collection/></D:resourcetype>\n'
        : '      <D:resourcetype/>\n'
          + `      <D:getcontentlength>${st.size}</D:getcontentlength>\n`
          + `      <D:getcontenttype>${xmlEscape(MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream')}</D:getcontenttype>\n`
          + `      <D:getetag>${xmlEscape(etagFor(st))}</D:getetag>\n`)
      + `      <D:getlastmodified>${st.mtime.toUTCString()}</D:getlastmodified>\n`
      + '    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>\n'
      + '  </D:response>\n';
  }
  function listChildren(rootAbs, rel, abs) {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); }
    catch { return []; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const out = [];
    for (const e of entries) {
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? rel + '/' + e.name : e.name;
      // Anak yang kabur dari jail / masuk config-data tidak ditampilkan
      // sama sekali (symlink jahat tidak bocor keberadaannya).
      try { resolveRequestPath(rootAbs, '/' + childRel.split('/').map(encodeURIComponent).join('/')); }
      catch { continue; }
      const st = statOrNull(childAbs);
      if (!st) continue;
      out.push({ rel: childRel, abs: childAbs, st });
    }
    return out;
  }

  async function handle(req, res) {
    let state;
    try { state = load(); }
    catch (e) { return sendText(res, 500, e.message + '\n'); }
    const auth = await authenticate(req, state);
    if (!auth.ok) {
      if (auth.locked) {
        return sendText(res, 429, 'Terlalu banyak percobaan masuk WebDAV yang gagal — coba lagi nanti.\n',
          { 'Retry-After': String(auth.retryAfterSec || 60) });
      }
      return sendText(res, 401, 'Autentikasi WebDAV diperlukan.\n',
        { 'WWW-Authenticate': 'Basic realm="KeiNode WebDAV", charset="UTF-8"' });
    }
    let rootAbs;
    try { rootAbs = resolveRoot(state); }
    catch (e) { return sendText(res, e.statusCode || 500, e.message + '\n'); }

    let pathname;
    try { pathname = new URL(req.url || '/', 'http://webdav.local').pathname; }
    catch { return sendText(res, 400, 'Alamat tidak valid.\n'); }
    const method = String(req.method || 'GET').toUpperCase();
    const writeMethod = ['PUT', 'DELETE', 'MKCOL', 'MOVE'].includes(method);
    if (writeMethod && state.readOnly) {
      req.resume();
      return sendText(res, 403, 'WebDAV dalam mode hanya-baca — nyalakan baca-tulis di Pengaturan KeiNode untuk mengubah berkas.\n');
    }

    try {
      if (method === 'OPTIONS') {
        req.resume();
        res.writeHead(200, { DAV: '1', Allow: ALLOW_METHODS, 'Content-Length': 0 });
        return res.end();
      }
      if (!['PROPFIND', 'GET', 'HEAD', 'PUT', 'DELETE', 'MKCOL', 'MOVE'].includes(method)) {
        req.resume();
        return sendText(res, 405, 'Metode WebDAV itu tidak didukung KeiNode.\n', { Allow: ALLOW_METHODS });
      }
      const target = resolveRequestPath(rootAbs, pathname, method === 'DELETE' || method === 'MOVE');
      const lst = lstatOrNull(target.abs);
      const st = statOrNull(target.abs);

      if (method === 'PROPFIND') {
        req.resume();
        const depth = String(req.headers.depth || '1').trim().toLowerCase();
        if (depth === 'infinity') return sendText(res, 403, 'PROPFIND Depth: infinity tidak didukung — pakai Depth 0 atau 1.\n');
        if (!st) return sendText(res, 404, 'Tidak ditemukan.\n');
        let xml = '<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n';
        xml += propfindEntry(target.rel, target.abs, st);
        if (depth !== '0' && st.isDirectory()) {
          for (const child of listChildren(rootAbs, target.rel, target.abs)) {
            xml += propfindEntry(child.rel, child.abs, child.st);
          }
        }
        xml += '</D:multistatus>\n';
        const body = Buffer.from(xml, 'utf8');
        res.writeHead(207, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Length': body.length, DAV: '1', 'X-Content-Type-Options': 'nosniff',
        });
        return res.end(body);
      }

      if (method === 'GET' || method === 'HEAD') {
        if (!st) return sendText(res, 404, 'Tidak ditemukan.\n');
        if (st.isDirectory()) {
          if (method === 'HEAD') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', DAV: '1' });
            return res.end();
          }
          const items = listChildren(rootAbs, target.rel, target.abs).map((c) => {
            const isDir = c.st.isDirectory();
            const label = c.rel.split('/').pop() + (isDir ? '/' : '');
            return `<li><a href="${xmlEscape(hrefFor(c.rel) + (isDir ? '/' : ''))}">${xmlEscape(label)}</a></li>`;
          }).join('');
          const html = '<!doctype html><html lang="id"><head><meta charset="utf-8">'
            + `<title>WebDAV KeiNode — /${xmlEscape(target.rel)}</title></head><body>`
            + `<h1>/${xmlEscape(target.rel)}</h1><ul>${items || '<li>(kosong)</li>'}</ul>`
            + '<p>Folder ini dilayani WebDAV KeiNode. Sambungkan klien WebDAV ke alamat ini untuk mengelola berkas.</p>'
            + '</body></html>';
          const body = Buffer.from(html, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length,
            DAV: '1', 'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
          });
          return res.end(body);
        }
        if (!st.isFile()) return sendText(res, 403, 'Bukan berkas biasa.\n');
        const headers = {
          'Content-Type': MIME[path.extname(target.abs).toLowerCase()] || 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(target.abs))}`,
          ETag: etagFor(st),
          'Last-Modified': st.mtime.toUTCString(),
          'Accept-Ranges': 'bytes',
          DAV: '1',
          'X-Content-Type-Options': 'nosniff',
        };
        let start = 0;
        let end = st.size - 1;
        let code = 200;
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
        if (range && (range[1] || range[2])) {
          if (!range[1]) { start = Math.max(0, st.size - Number(range[2])); }
          else { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
          if (start > end || start >= st.size) {
            return sendText(res, 416, 'Rentang tidak valid.\n', { 'Content-Range': `bytes */${st.size}` });
          }
          code = 206;
          headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        }
        headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1;
        res.writeHead(code, headers);
        if (method === 'HEAD' || st.size === 0) return res.end();
        const stream = fs.createReadStream(target.abs, { start, end });
        stream.on('error', () => { try { res.destroy(); } catch { /* abaikan */ } });
        return stream.pipe(res);
      }

      if (method === 'PUT') {
        if (!target.rel) { req.resume(); return sendText(res, 405, 'Folder root tidak dapat ditimpa.\n'); }
        if (st && st.isDirectory()) { req.resume(); return sendText(res, 405, 'Tujuan adalah folder.\n'); }
        const parentAbs = path.dirname(target.abs);
        const parentSt = statOrNull(parentAbs);
        if (!parentSt || !parentSt.isDirectory()) {
          req.resume();
          return sendText(res, 409, 'Folder tujuan belum ada — buat foldernya dulu (MKCOL).\n');
        }
        const declared = Number(req.headers['content-length']);
        if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
          req.resume();
          return sendText(res, 413, 'Berkas melebihi batas unggah WebDAV 2 GiB.\n');
        }
        const existed = !!lst;
        const tmp = path.join(parentAbs, `.keinode-webdav-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
        let received = 0;
        let tooBig = false;
        try {
          await new Promise((resolve, reject) => {
            const ws = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o644 });
            ws.on('error', reject);
            req.on('data', (chunk) => {
              received += chunk.length;
              if (received > MAX_UPLOAD_BYTES) { tooBig = true; req.destroy(); ws.destroy(); }
            });
            req.on('error', reject);
            req.on('aborted', () => reject(new Error('unggahan terputus')));
            ws.on('finish', resolve);
            req.pipe(ws);
          });
        } catch (e) {
          try { fs.unlinkSync(tmp); } catch { /* abaikan */ }
          if (tooBig) return sendText(res, 413, 'Berkas melebihi batas unggah WebDAV 2 GiB.\n');
          if (!res.headersSent && !res.destroyed) return sendText(res, 500, `Unggahan gagal: ${e.message}\n`);
          return undefined;
        }
        // Periksa ulang tepat sebelum rename: symlink yang diganti di
        // tengah unggahan tidak boleh membelokkan tujuan keluar jail.
        try { resolveRequestPath(rootAbs, pathname); }
        catch (e) {
          try { fs.unlinkSync(tmp); } catch { /* abaikan */ }
          return sendText(res, e.statusCode || 403, e.message + '\n');
        }
        if (existed && st && st.isFile()) {
          try { fs.chmodSync(tmp, st.mode & 0o777); } catch { /* abaikan */ }
        }
        fs.renameSync(tmp, target.abs);
        return sendText(res, existed ? 204 : 201, '');
      }

      if (method === 'MKCOL') {
        req.resume();
        if (!target.rel) return sendText(res, 405, 'Folder root sudah ada.\n');
        if (lst) return sendText(res, 405, 'Sudah ada.\n');
        const parentSt = statOrNull(path.dirname(target.abs));
        if (!parentSt || !parentSt.isDirectory()) {
          return sendText(res, 409, 'Folder induk belum ada.\n');
        }
        fs.mkdirSync(target.abs);
        return sendText(res, 201, '');
      }

      if (method === 'DELETE') {
        req.resume();
        if (!target.rel) return sendText(res, 403, 'Folder root WebDAV tidak dapat dihapus.\n');
        if (!lst) return sendText(res, 404, 'Tidak ditemukan.\n');
        await rmrfAsync(target.abs, { recursive: true, force: false });
        return sendText(res, 204, '');
      }

      if (method === 'MOVE') {
        req.resume();
        if (!target.rel) return sendText(res, 403, 'Folder root WebDAV tidak dapat dipindah.\n');
        if (!lst) return sendText(res, 404, 'Tidak ditemukan.\n');
        const destHeader = String(req.headers.destination || '');
        if (!destHeader) return sendText(res, 400, 'Header Destination wajib ada.\n');
        let destPathname;
        try { destPathname = new URL(destHeader, 'http://webdav.local').pathname; }
        catch { return sendText(res, 400, 'Header Destination tidak valid.\n'); }
        const dest = resolveRequestPath(rootAbs, destPathname, true);
        if (!dest.rel) return sendText(res, 403, 'Tujuan tidak boleh folder root WebDAV.\n');
        if (dest.abs === target.abs) return sendText(res, 403, 'Sumber dan tujuan sama.\n');
        if (st && st.isDirectory() && dest.abs.startsWith(target.abs + path.sep)) {
          return sendText(res, 403, 'Folder tidak dapat dipindah ke dalam dirinya sendiri.\n');
        }
        const destLst = lstatOrNull(dest.abs);
        const overwrite = String(req.headers.overwrite || 'T').trim().toUpperCase() !== 'F';
        if (destLst && !overwrite) return sendText(res, 412, 'Tujuan sudah ada dan Overwrite: F.\n');
        const parentSt = statOrNull(path.dirname(dest.abs));
        if (!parentSt || !parentSt.isDirectory()) return sendText(res, 409, 'Folder tujuan belum ada.\n');
        if (destLst) await rmrfAsync(dest.abs, { recursive: true, force: false });
        await fs.promises.rename(target.abs, dest.abs);
        return sendText(res, destLst ? 204 : 201, '');
      }
      return sendText(res, 405, 'Metode tidak didukung.\n', { Allow: ALLOW_METHODS });
    } catch (e) {
      req.resume();
      if (!res.headersSent && !res.destroyed) {
        const code = e.statusCode || (e.code === 'ENOENT' ? 404 : e.code === 'EACCES' || e.code === 'EPERM' ? 403 : 500);
        return sendText(res, code, (code === 500 ? 'WebDAV gagal: ' : '') + e.message + '\n');
      }
      return undefined;
    }
  }

  async function start() {
    if (server) return status();
    const s = load();
    if (!s.hash || !s.username) {
      throw fail('Atur nama pengguna dan password WebDAV dulu di Pengaturan, baru Start', 400);
    }
    resolveRoot(s);
    const host = s.lan ? '0.0.0.0' : '127.0.0.1';
    const srv = http.createServer((req, res) => {
      handle(req, res).catch(() => {
        try { if (!res.headersSent) sendText(res, 500, 'WebDAV gagal.\n'); } catch { /* abaikan */ }
      });
    });
    srv.headersTimeout = 30000;
    srv.requestTimeout = 0; // unggahan besar di LAN lambat tidak diputus tengah
    srv.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise((resolve, reject) => {
      const onError = (e) => { srv.removeListener('listening', onOk); reject(e); };
      const onOk = () => { srv.removeListener('error', onError); resolve(); };
      srv.once('error', onError);
      srv.once('listening', onOk);
      srv.listen(s.port, host);
    }).catch((e) => {
      lastError = e.code === 'EADDRINUSE'
        ? `Port ${s.port} sudah dipakai proses lain`
        : `WebDAV gagal menyala: ${e.message}`;
      throw fail(lastError, 409);
    });
    server = srv;
    boundHost = host;
    boundPort = s.port;
    lastError = null;
    save({ ...load(), enabled: true });
    return status();
  }

  async function stop(opts = {}) {
    const srv = server;
    server = null;
    boundHost = null;
    boundPort = null;
    if (!opts.internal) {
      try { save({ ...load(), enabled: false }); } catch { /* berkas korup: tetap berhenti */ }
    }
    if (srv) {
      for (const socket of sockets) { try { socket.destroy(); } catch { /* abaikan */ } }
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    return status();
  }

  async function startIfEnabled() {
    let s;
    try { s = load(); } catch (e) { lastError = e.message; return null; }
    if (!s.enabled) return status();
    try { return await start(); }
    catch (e) { lastError = e.message; return status(); }
  }

  return { status, getPort, updateSettings, start, stop, startIfEnabled, file };
}

module.exports = {
  createWebdav, xmlEscape, hrefFor, parseBasicAuth, validateWebdavPort,
  DEFAULT_WEBDAV_PORT, MAX_UPLOAD_BYTES, ALLOW_METHODS,
};
