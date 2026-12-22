'use strict';
// Tunnel Cloudflare — OPT-IN, dua mode:
// 1. Quick Tunnel: URL acak *.trycloudflare.com ke panel KeiNode.
// 2. Mode token: `cloudflared tunnel run` dengan token konektor milik
//    pemilik; hostname publiknya diatur lewat rute (lib/cfroutes.js).
// Tunnel TIDAK pernah menyala sendiri: server start tidak memulai tunnel,
// pemilik harus menekan Nyalakan secara sadar lewat dashboard / API.
// Satu proses `cloudflared` anak dikelola di sini; URL/status di-parse
// dari output cloudflared sendiri (tidak pernah dikarang).
//
// Rahasia (token konektor + token API Cloudflare) disimpan di
// config/tunnel.json mode 0600, tidak pernah dikembalikan API dan tidak
// pernah ditulis ke log: token konektor diteruskan lewat environment
// TUNNEL_TOKEN (bukan argv, jadi tidak terlihat di daftar proses), dan
// setiap baris log disensor dari kedua token sebelum disimpan.
const fs = require('fs');
const { makeLineFeeder, capLogLine } = require('./logrotate');
const { tempPathFor , resolveBinary } = require('./compat');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const MAX_LOG_LINES = 100;
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
// cloudflared mode token tidak mencetak URL; koneksi terdaftar adalah
// tanda tunnel benar-benar tersambung ke Cloudflare.
const CONNECTED_RE = /Registered tunnel connection|Connection .* registered/i;

function createTunnel(serverPort, opts = {}) {
  const configDir = opts.configDir || null;
  const storeFile = configDir ? path.join(configDir, 'tunnel.json') : null;

  // --- Store rahasia config/tunnel.json (0600) ---
  // Bentuk: { connectorToken, apiToken, accountId, tunnelId }
  // accountId/tunnelId bukan rahasia dan boleh tampil di UI; kedua token
  // hanya keluar lewat readSecrets() untuk modul server lain.
  function loadStore() {
    if (!storeFile) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  }
  function saveStore(patch) {
    const next = { ...loadStore(), ...patch };
    for (const k of Object.keys(next)) if (next[k] === null || next[k] === undefined || next[k] === '') delete next[k];
    if (storeFile) {
      fs.mkdirSync(configDir, { recursive: true });
      const tmp = tempPathFor(storeFile);
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, storeFile);
      try { fs.chmodSync(storeFile, 0o600); } catch { /* abaikan */ }
    }
    return next;
  }
  function readSecrets() {
    const s = loadStore();
    return {
      connectorToken: typeof s.connectorToken === 'string' ? s.connectorToken : '',
      apiToken: typeof s.apiToken === 'string' ? s.apiToken : '',
      accountId: typeof s.accountId === 'string' ? s.accountId : '',
      tunnelId: typeof s.tunnelId === 'string' ? s.tunnelId : '',
    };
  }
  function redact(text) {
    let out = String(text);
    const s = readSecrets();
    for (const secret of [s.connectorToken, s.apiToken]) {
      if (secret && secret.length >= 8) out = out.split(secret).join('[token disembunyikan]');
    }
    return out;
  }

  // Deteksi cloudflared di-cache dengan TTL: hasil negatif hanya
  // sebentar (pemilik bisa baru memasang cloudflared — cache negatif
  // selamanya lama membuat tunnel tidak pernah bisa dinyalakan tanpa
  // restart KeiNode), hasil positif lebih lama. Kegagalan spawn saat
  // start juga membatalkan cache.
  const DETECT_NEGATIVE_TTL_MS = Number.isFinite(opts.detectNegativeTtlMs) ? opts.detectNegativeTtlMs : 15000;
  const DETECT_POSITIVE_TTL_MS = 5 * 60 * 1000;
  let detectCache = null; // { value, at }
  function detect() {
    if (detectCache) {
      const ttl = detectCache.value.installed ? DETECT_POSITIVE_TTL_MS : DETECT_NEGATIVE_TTL_MS;
      if (Date.now() - detectCache.at < ttl) return detectCache.value;
      detectCache = null;
    }
    let value;
    if (typeof opts.detectImpl === 'function') {
      value = opts.detectImpl();
    } else {
      try {
        const r = spawnSync(resolveBinary('cloudflared'), ['--version'], { timeout: 3000, encoding: 'utf8' });
        if (r.status === 0) {
          const version = String(r.stdout || r.stderr || '').trim().split('\n')[0] || null;
          value = { installed: true, version };
        } else {
          value = { installed: false, version: null };
        }
      } catch {
        value = { installed: false, version: null };
      }
    }
    detectCache = { value, at: Date.now() };
    return value;
  }

  let child = null;          // proses cloudflared yang sedang jalan (atau null)
  let stopping = false;      // true bila stop() disengaja — exit-nya bukan error
  let status = 'stopped';    // 'stopped' | 'starting' | 'online' | 'stopping' | 'error'
  let mode = 'quick';        // mode proses yang berjalan / terakhir dipilih
  let url = null;            // URL publik trycloudflare, null sampai benar-benar muncul
  let startedAt = null;      // timestamp ms saat start() dipanggil
  const logs = [];           // ring buffer baris output terakhir (tersensor)

  function pushLog(chunk) {
    for (const line of redact(chunk).split('\n')) {
      const clean = capLogLine(line.replace(/\r$/, ''));
      if (clean) {
        logs.push(clean);
        if (logs.length > MAX_LOG_LINES) logs.shift();
        if (mode === 'quick' && !url) {
          const m = clean.match(URL_RE);
          if (m) { url = m[0]; status = 'online'; }
        }
        if (mode === 'token' && status === 'starting' && CONNECTED_RE.test(clean)) {
          status = 'online';
        }
      }
    }
  }

  // Tunnel benar-benar ONLINE (cloudflared tersambung, bukan sekadar
  // prosesnya hidup/masih starting)? Dipakai server untuk memutuskan
  // kepercayaan header CF/XFF + cookie Secure: header itu hanya boleh
  // dipercaya saat tunnel online (temuan 15/18), bukan dari sembarang
  // peer loopback dan bukan selama tunnel masih menyambung.
  function isActive() { return !!child && !stopping && status === 'online'; }
  function getStatus() {
    const d = detect();
    const s = readSecrets();
    return {
      installed: d.installed,
      version: d.version,
      status,
      mode,
      url,
      startedAt,
      // Hanya keberadaan token yang dilaporkan — nilainya tidak pernah keluar.
      hasConnectorToken: !!s.connectorToken,
      hasApiToken: !!s.apiToken,
      accountId: s.accountId || null,
      tunnelId: s.tunnelId || null,
      logs: logs.slice(),
    };
  }

  function start(requestedMode) {
    const d = detect();
    if (!d.installed) return { ok: false, error: 'cloudflared-not-installed', ...getStatus() };
    const nextMode = requestedMode === 'token' ? 'token' : 'quick';
    if (child && stopping) {
      // Child lama masih sekarat: start sekarang = dua cloudflared
      // bersamaan. Tolak jujur sampai exit-nya terkonfirmasi.
      return { ok: false, error: 'tunnel-stopping', message: 'Tunnel masih berhenti — tunggu sebentar lalu nyalakan lagi.', ...getStatus() };
    }
    if (child) {
      if (mode !== nextMode) {
        return { ok: false, error: 'tunnel-mode-conflict', message: 'Tunnel sedang berjalan dengan mode lain. Hentikan dulu sebelum mengganti mode.', ...getStatus() };
      }
      return { ok: true, ...getStatus() }; // sudah jalan / sedang mulai
    }
    const secrets = readSecrets();
    if (nextMode === 'token' && !secrets.connectorToken) {
      return { ok: false, error: 'connector-token-missing', message: 'Token konektor belum disimpan.', ...getStatus() };
    }

    mode = nextMode;
    status = 'starting';
    url = null;
    startedAt = Date.now();
    stopping = false;
    logs.length = 0;

    let args;
    let env = process.env;
    if (mode === 'token') {
      pushLog('[KeiNode] memulai cloudflared mode token (hostname diatur lewat rute) …');
      args = ['tunnel', '--no-autoupdate', 'run'];
      // Token lewat environment, bukan argv: tidak terlihat di `ps`.
      env = { ...process.env, TUNNEL_TOKEN: secrets.connectorToken };
    } else {
      pushLog(`[KeiNode] memulai cloudflared tunnel ke http://127.0.0.1:${serverPort} …`);
      args = ['tunnel', '--url', `http://127.0.0.1:${serverPort}`, '--no-autoupdate'];
    }

    const spawnImpl = typeof opts.spawnImpl === 'function' ? opts.spawnImpl : spawn;
    const c = spawnImpl(resolveBinary('cloudflared'), args, { shell: false, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = c;
    const feedOut = makeLineFeeder((line) => pushLog(line));
    const feedErr = makeLineFeeder((line) => pushLog(line));
    if (c.stdout) c.stdout.on('data', (d) => feedOut.push(d));
    if (c.stderr) c.stderr.on('data', (d) => feedErr.push(d));
    c.on('error', (e) => {
      if (child !== c) return;
      pushLog(`[KeiNode] gagal menjalankan cloudflared: ${e.message}`);
      child = null;
      stopping = false;
      status = 'error';
      detectCache = null; // binary mungkin hilang — deteksi ulang berikutnya
    });
    c.on('exit', (code, signal) => {
      if (child !== c) return;
      child = null;
      pushLog(`[KeiNode] cloudflared berhenti (code=${code}, signal=${signal || '-'}).`);
      if (!stopping) status = status === 'online' ? 'stopped' : 'error';
      else status = 'stopped';
      if (status !== 'online') url = null;
      stopping = false;
    });
    return { ok: true, ...getStatus() };
  }

  function stop() {
    if (child) {
      // Child TIDAK dilepas sebelum exit terkonfirmasi: status
      // 'stopping' dan start() menolak selama masa ini, supaya tidak
      // pernah ada dua cloudflared berjalan bersamaan.
      stopping = true;
      status = 'stopping';
      const c = child;
      try { c.kill('SIGTERM'); } catch { /* sudah mati */ }
      const t = setTimeout(() => {
        if (child === c) { try { c.kill('SIGKILL'); } catch { /* abaikan */ } }
      }, 2000);
      if (t.unref) t.unref();
      url = null;
      startedAt = null;
      return getStatus();
    }
    status = 'stopped';
    url = null;
    startedAt = null;
    return getStatus();
  }

  // Simpan/hapus token. Nilai kosong = hapus. Token tidak pernah
  // dikembalikan; respons hanya status publik.
  function setConnectorToken(token) {
    const value = typeof token === 'string' ? token.trim() : '';
    if (value && (value.length < 20 || /\s/.test(value))) {
      const e = new Error('Token konektor tidak valid (terlalu pendek atau mengandung spasi)');
      e.statusCode = 400;
      throw e;
    }
    saveStore({ connectorToken: value || null });
    return getStatus();
  }
  function setApiToken(token, accountId) {
    const value = typeof token === 'string' ? token.trim() : '';
    if (value && (value.length < 20 || /\s/.test(value))) {
      const e = new Error('Token API Cloudflare tidak valid (terlalu pendek atau mengandung spasi)');
      e.statusCode = 400;
      throw e;
    }
    const patch = { apiToken: value || null };
    if (accountId !== undefined) {
      const acct = typeof accountId === 'string' ? accountId.trim() : '';
      if (acct && !/^[a-f0-9]{32}$/i.test(acct)) {
        const e = new Error('Account ID Cloudflare harus 32 karakter heksadesimal');
        e.statusCode = 400;
        throw e;
      }
      patch.accountId = acct || null;
      if (!acct) patch.tunnelId = null;
    }
    if (!value) { patch.accountId = null; patch.tunnelId = null; }
    saveStore(patch);
    return getStatus();
  }
  function selectTunnel(accountId, tunnelId) {
    const acct = typeof accountId === 'string' ? accountId.trim() : '';
    const tid = typeof tunnelId === 'string' ? tunnelId.trim() : '';
    if (!/^[a-f0-9]{32}$/i.test(acct)) { const e = new Error('Account ID tidak valid'); e.statusCode = 400; throw e; }
    if (!/^[a-f0-9-]{36}$/i.test(tid)) { const e = new Error('Tunnel ID tidak valid'); e.statusCode = 400; throw e; }
    saveStore({ accountId: acct, tunnelId: tid });
    return getStatus();
  }

  return { start, stop, getStatus, isActive, setConnectorToken, setApiToken, selectTunnel, readSecrets, saveStore, redact, storeFile };
}
module.exports = { createTunnel };
