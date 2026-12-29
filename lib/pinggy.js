'use strict';
// Tunnel Pinggy (v0.35.0, parser domain gratis diperbaiki v0.35.1–v0.35.2) — OPT-IN, tanpa akun, lewat SSH bawaan:
//   HTTP: ssh -p 443 -R0:localhost:<port> qr@free.pinggy.io
//   TCP : ssh -p 443 -R0:localhost:<port> tcp@free.pinggy.io
// Paket gratis Pinggy hidup ±60 menit lalu putus, dan alamat publiknya
// BERUBAH setiap kali menyambung ulang — itu sifat layanannya, bukan
// bug, dan UI mengatakannya terus terang. Tunnel TIDAK pernah menyala
// sendiri dan tidak ada auto-restart: sesudah kedaluwarsa pemilik
// menekan Nyalakan lagi dan menerima alamat baru.
//
// Satu proses `ssh` anak dikelola di sini (pola lib/tunnel.js): argv
// tetap tanpa shell, alamat publik di-parse dari output ssh/Pinggy
// sendiri (tidak pernah dikarang), log ring buffer, stop membunuh
// seluruh process group supaya tidak ada ssh yatim yang tetap membuka
// akses publik.
const { makeLineFeeder, capLogLine } = require('./logrotate');
const { resolveBinary } = require('./compat');
const { reservedPortLabel } = require('./ports');
const { spawn, spawnSync } = require('child_process');

const MAX_LOG_LINES = 100;
const FREE_TTL_MS = 60 * 60 * 1000; // paket gratis Pinggy ±60 menit
// Port cadangan KeiNode (lib/ports.js) tidak dibuka ke internet
// lewat Pinggy — database, proxy, WebDAV, aplikasi internal —
// KECUALI dua preset yang memang tujuan tunnel ini: panel KeiNode
// dan SSH server (port saat ini, bukan angka bawaannya).

// Buang kode ANSI/OSC + CR dari output ssh: Pinggy mencetak banner
// berwarna, dan alamat publik harus tetap ter-parse di tengahnya.
function stripAnsi(text) {
  return String(text == null ? '' : text)
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

// Alamat publik dari satu baris output Pinggy, atau null.
// HTTP: https://<acak>.<domain Pinggy>
// TCP : <acak>.<domain Pinggy>:<port>, boleh berawalan tcp://
// Domain alamat publik yang dikenal: pinggy.io, pinggy.online,
// pinggy.link, pinggy.net, dan pinggy-free.link. Bukti HP pemilik:
// v0.35.1 tcp://mywyn-...run.pinggy-free.link:<port>; v0.35.2 mode
// HTTP mencetak baris upsell berisi https://dashboard.pinggy.io
// SEBELUM alamat tunnel asli https://bjxow-...run.pinggy-free.link
// dan alias https://nsqer-...free.pinggy.net. Host dashboard/
// pemasaran Pinggy bukan alamat tunnel dan tidak boleh menang hanya
// karena muncul lebih dulu. Bila satu baris memuat beberapa calon,
// host tunnel gratis run.pinggy-free.link / free.pinggy.net
// diutamakan; antarbaris alamat pertama yang sah dipertahankan oleh
// pushLog supaya tidak berganti-ganti. Host server free.pinggy.io
// juga bukan alamat publik.
const PINGGY_HOST = '[a-z0-9]+(?:-[a-z0-9]+)*(?:\\.[a-z0-9-]+)*\\.(?:pinggy\\.(?:io|online|link|net)|pinggy-free\\.link)';
function isPinggyNonTunnelHost(host) {
  return host === 'free.pinggy.io'
    || /(^|\.)(?:dashboard|www|api|docs|blog|help|support|app|account|login)\.pinggy\.io$/.test(host);
}
function pinggyHostScore(host) {
  if (/\.run\.pinggy-free\.link$/.test(host) || /\.free\.pinggy\.net$/.test(host)) return 3;
  if (/\.pinggy-free\.link$/.test(host) || /\.pinggy\.net$/.test(host)) return 2;
  return 1;
}
function parsePinggyAddress(line, mode) {
  const clean = stripAnsi(line);
  let best = null;
  let bestScore = -1;
  if (mode === 'http') {
    const re = new RegExp('https://(' + PINGGY_HOST + ')(?::(\\d{2,5}))?', 'gi');
    let m;
    while ((m = re.exec(clean)) !== null) {
      const host = m[1].toLowerCase();
      const port = m[2] ? Number(m[2]) : null;
      if (isPinggyNonTunnelHost(host) || (port !== null && (port < 1 || port > 65535))) continue;
      const score = pinggyHostScore(host);
      if (score > bestScore) {
        bestScore = score;
        best = 'https://' + host + (port ? ':' + port : '');
      }
    }
    return best;
  }
  const re = new RegExp('(?:tcp://)?(' + PINGGY_HOST + '):(\\d{2,5})', 'gi');
  let m;
  while ((m = re.exec(clean)) !== null) {
    const host = m[1].toLowerCase();
    const port = Number(m[2]);
    if (isPinggyNonTunnelHost(host) || port < 1 || port > 65535) continue;
    const score = pinggyHostScore(host);
    if (score > bestScore) {
      bestScore = score;
      best = host + ':' + port;
    }
  }
  return best;
}

function validatePinggyPort(input, opts = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const e = new Error('Port lokal harus bilangan bulat 1–65535');
    e.statusCode = 400;
    throw e;
  }
  const panelPort = Number.isInteger(opts.panelPort) ? opts.panelPort : 8080;
  const sshPort = Number.isInteger(opts.sshPort) ? opts.sshPort : 8022;
  if (port === panelPort || port === sshPort) return port; // preset panel/SSH
  const label = reservedPortLabel(port, {
    panelPort, sshPort,
    proxyPort: opts.proxyPort, webdavPort: opts.webdavPort,
  });
  if (label) {
    const e = new Error(`Port ${port} dicadangkan untuk ${label} dan diblokir dari tunnel publik Pinggy — hanya preset panel/SSH atau port layananmu sendiri yang boleh dibuka`);
    e.statusCode = 400;
    throw e;
  }
  return port;
}

function createPinggy(opts) {
  const o = opts || {};
  const panelPort = Number.isInteger(o.panelPort) ? o.panelPort : 8080;
  const getSshPort = typeof o.getSshPort === 'function' ? o.getSshPort : () => 8022;
  const getProxyPort = typeof o.getProxyPort === 'function' ? o.getProxyPort : () => undefined;
  const getWebdavPort = typeof o.getWebdavPort === 'function' ? o.getWebdavPort : () => undefined;
  const ttlMs = Number.isFinite(o.ttlMs) && o.ttlMs > 0 ? o.ttlMs : FREE_TTL_MS;

  // Deteksi ssh di-cache dengan TTL seperti cloudflared: hasil negatif
  // sebentar (pemilik bisa baru memasang openssh), positif lebih lama.
  const DETECT_NEGATIVE_TTL_MS = Number.isFinite(o.detectNegativeTtlMs) ? o.detectNegativeTtlMs : 15000;
  const DETECT_POSITIVE_TTL_MS = 5 * 60 * 1000;
  let detectCache = null;
  function detect() {
    if (detectCache) {
      const ttl = detectCache.value.installed ? DETECT_POSITIVE_TTL_MS : DETECT_NEGATIVE_TTL_MS;
      if (Date.now() - detectCache.at < ttl) return detectCache.value;
      detectCache = null;
    }
    let value;
    if (typeof o.detectImpl === 'function') {
      value = o.detectImpl();
    } else {
      try {
        // `ssh -V` mencetak versi ke stderr dan keluar 0.
        const r = spawnSync(resolveBinary('ssh'), ['-V'], { timeout: 3000, encoding: 'utf8' });
        if (r.status === 0) {
          const version = String(r.stderr || r.stdout || '').trim().split('\n')[0] || null;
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

  let child = null;
  let stopping = false;
  // 'stopped' | 'starting' | 'online' | 'stopping' | 'expired' | 'error'
  let status = 'stopped';
  let mode = 'tcp';       // mode proses berjalan / terakhir dipilih
  let localPort = null;   // port lokal yang diteruskan
  let address = null;     // alamat publik ter-parse (URL / host:port)
  let startedAt = null;
  let wasOnline = false;
  const logs = [];

  function pushLog(line) {
    const clean = capLogLine(stripAnsi(line).replace(/\s+$/, ''));
    if (!clean) return;
    logs.push(clean);
    if (logs.length > MAX_LOG_LINES) logs.shift();
    if (!address && (status === 'starting' || status === 'online')) {
      const found = parsePinggyAddress(clean, mode);
      if (found) {
        address = found;
        status = 'online';
        wasOnline = true;
      }
    }
  }

  // Online saja (alamat publik sudah ter-parse), bukan sekadar ssh
  // hidup: kepercayaan jalur publik di server.js bergantung padanya.
  function isActive() { return !!child && !stopping && status === 'online'; }
  // Tunnel HTTP Pinggy yang sedang meneruskan PANEL KeiNode sendiri:
  // jalur publik HTTPS, jadi cookie sesi layak Secure/__Host-.
  function isHttpPanelOnline() {
    return isActive() && mode === 'http' && localPort === panelPort;
  }
  function getStatus() {
    const d = detect();
    return {
      installed: d.installed,
      version: d.version,
      status,
      mode,
      localPort,
      address,
      url: mode === 'http' ? address : null,
      startedAt,
      expiresAt: startedAt ? startedAt + ttlMs : null,
      ttlMinutes: Math.round(ttlMs / 60000),
      panelPort,
      sshPort: getSshPort(),
      logs: logs.slice(),
    };
  }

  function killGroup(c, signal) {
    // detached:true membuat anak pemimpin process group-nya sendiri;
    // bunuh grupnya supaya cucu proses tidak tertinggal membuka akses.
    let sent = false;
    if (c.pid) {
      try { process.kill(-c.pid, signal); sent = true; } catch { /* grup sudah mati */ }
    }
    if (!sent) { try { c.kill(signal); } catch { /* sudah mati */ } }
  }

  function start(input) {
    const req = input || {};
    const nextMode = req.mode === 'http' ? 'http' : req.mode === 'tcp' ? 'tcp' : null;
    if (!nextMode) {
      const e = new Error('Mode Pinggy harus "http" atau "tcp"');
      e.statusCode = 400;
      throw e;
    }
    const port = validatePinggyPort(req.port, {
      panelPort, sshPort: getSshPort(),
      proxyPort: getProxyPort(), webdavPort: getWebdavPort(),
    });
    const d = detect();
    if (!d.installed) {
      return {
        ok: false, error: 'ssh-not-installed',
        message: 'ssh belum terpasang. Di Termux jalankan: pkg install openssh, lalu nyalakan lagi.',
        ...getStatus(),
      };
    }
    if (child && stopping) {
      return { ok: false, error: 'pinggy-stopping', message: 'Tunnel Pinggy masih berhenti — tunggu sebentar lalu nyalakan lagi.', ...getStatus() };
    }
    if (child) {
      if (mode !== nextMode || localPort !== port) {
        return { ok: false, error: 'pinggy-conflict', message: 'Tunnel Pinggy sedang berjalan dengan mode/port lain. Hentikan dulu sebelum mengganti.', ...getStatus() };
      }
      return { ok: true, ...getStatus() };
    }

    mode = nextMode;
    localPort = port;
    status = 'starting';
    address = null;
    startedAt = Date.now();
    wasOnline = false;
    stopping = false;
    logs.length = 0;

    const user = mode === 'http' ? 'qr' : 'tcp';
    // -F /dev/null: config ssh pemilik (~/.ssh/config) tidak boleh
    // mengubah tujuan/opsi tunnel; BatchMode: tidak pernah menunggu
    // prompt password/interaktif; ConnectTimeout: sambungan macet
    // gagal jujur, bukan menggantung status "starting" selamanya.
    // Kunci/agent pemilik tidak pernah ditawarkan ke server Pinggy
    // (v0.47.1): tunnel gratis tidak butuh autentikasi kunci.
    const args = [
      '-F', '/dev/null',
      '-p', '443',
      '-o', 'BatchMode=yes',
      '-o', 'PubkeyAuthentication=no',
      '-o', 'IdentitiesOnly=yes',
      '-o', 'IdentityAgent=none',
      '-o', 'ForwardAgent=no',
      '-o', 'ConnectTimeout=15',
      '-o', 'StrictHostKeyChecking=accept-new',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ExitOnForwardFailure=yes',
      '-R0:localhost:' + port,
      user + '@free.pinggy.io',
    ];
    pushLog(`[KeiNode] memulai ssh Pinggy mode ${mode.toUpperCase()} ke localhost:${port} (gratis ±60 menit, alamat berubah tiap sambungan) …`);

    const spawnImpl = typeof o.spawnImpl === 'function' ? o.spawnImpl : spawn;
    const c = spawnImpl(resolveBinary('ssh'), args, {
      shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child = c;
    const feedOut = makeLineFeeder((line) => pushLog(line));
    const feedErr = makeLineFeeder((line) => pushLog(line));
    if (c.stdout) c.stdout.on('data', (chunk) => feedOut.push(chunk));
    if (c.stderr) c.stderr.on('data', (chunk) => feedErr.push(chunk));
    c.on('error', (e) => {
      if (child !== c) return;
      pushLog(`[KeiNode] gagal menjalankan ssh: ${e.message}`);
      child = null;
      stopping = false;
      status = 'error';
      address = null;
      detectCache = null;
    });
    c.on('exit', (code, signal) => {
      if (child !== c) return;
      feedOut.flush();
      feedErr.flush();
      child = null;
      const livedMs = startedAt ? Date.now() - startedAt : 0;
      pushLog(`[KeiNode] ssh Pinggy berhenti (code=${code}, signal=${signal || '-'}).`);
      if (stopping) {
        status = 'stopped';
      } else if (wasOnline && livedMs >= ttlMs - 60000) {
        // Putus di sekitar batas ±60 menit paket gratis = kedaluwarsa,
        // bukan error. Alamat lama tidak berlaku lagi.
        status = 'expired';
        pushLog('[KeiNode] tunnel gratis Pinggy kedaluwarsa (±60 menit). Nyalakan lagi untuk alamat baru.');
      } else if (wasOnline) {
        status = 'stopped';
      } else {
        status = 'error';
      }
      address = null;
      startedAt = null;
      stopping = false;
    });
    return { ok: true, ...getStatus() };
  }

  function stop() {
    if (child) {
      stopping = true;
      status = 'stopping';
      const c = child;
      killGroup(c, 'SIGTERM');
      const t = setTimeout(() => { if (child === c) killGroup(c, 'SIGKILL'); }, 2000);
      if (t.unref) t.unref();
      address = null;
      startedAt = null;
      return getStatus();
    }
    if (status !== 'expired' && status !== 'error') status = 'stopped';
    address = null;
    startedAt = null;
    return getStatus();
  }

  return { start, stop, getStatus, isActive, isHttpPanelOnline };
}

module.exports = { createPinggy, parsePinggyAddress, validatePinggyPort, stripAnsi, FREE_TTL_MS };
