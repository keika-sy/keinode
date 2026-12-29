'use strict';
// Reverse proxy hostname lokal (v0.24.0): satu port pintu masuk
// (bawaan 8090) meneruskan permintaan berdasarkan header Host ke
// 127.0.0.1:<port> situs/server lokal — mirip vhost nginx/Caddy,
// tanpa perangkat lunak tambahan.
//
// Aturan jujur/aman:
// - Bind 127.0.0.1 secara bawaan. Mode LAN (0.0.0.0) adalah pilihan
//   sadar pemilik dengan peringatan di UI; perubahan bind/port berlaku
//   saat proxy dinyalakan ulang.
// - Host tidak dikenal menjawab 404 minimal (daftar host TIDAK
//   dibocorkan). Tujuan mati menjawab 502 minimal.
// - Header diteruskan + X-Forwarded-For/Host/Proto ditambah; header
//   hop-by-hop dibuang. Upgrade WebSocket diteruskan sebagai pipa TCP.
// - Pemetaan tersimpan di data/proxy.json; proxy yang dinyalakan
//   pemilik menyala lagi bersama KeiNode (enabled persisten), dan
//   berhenti bersama KeiNode.
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { validateHostname } = require('./cfroutes');
const { assertPortNotReserved, reservedPortLabel } = require('./ports');

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'proxy-authorization', 'proxy-authenticate',
]);
// Header identitas klien dari hop sebelumnya tidak diteruskan:
// aplikasi tujuan tidak boleh mempercayai X-Real-IP/CF-Connecting-IP/
// Forwarded yang bisa dipalsukan pengunjung proxy ini. X-Forwarded-*
// ditulis ulang oleh forwardHeaders di bawah.
const STRIP_HEADERS = new Set(['x-real-ip', 'cf-connecting-ip', 'forwarded']);
// Buang hop-by-hop + header identitas + header yang DISEBUT dalam
// nilai Connection (mis. 'Connection: X-Foo' mewajibkan X-Foo ikut
// dibuang) — berlaku dua arah, permintaan maupun respons.
function sanitizeHeaders(headers) {
  const listed = new Set();
  const conn = headers && (headers.connection || headers.Connection);
  for (const name of String(conn || '').split(',')) {
    const n = name.trim().toLowerCase();
    if (n) listed.add(n);
  }
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase();
    if (HOP_BY_HOP.has(lower) || STRIP_HEADERS.has(lower) || listed.has(lower)) continue;
    out[k] = v;
  }
  return out;
}
// Port tujuan yang tidak boleh ditunjuk proxy: database (bukan HTTP),
// panel, proxy sendiri, SSH. Aplikasi KeiNode (8081/8082/8384/20128)
// BOLEH ditunjuk — menunjuk bukan mengklaim port.
const TARGET_ALLOW_PORTS = [8081, 8082, 8384, 20128];

function fail(message, statusCode = 400) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

// Hostname lokal boleh satu label (blogku), *.localhost, atau nama
// khusus berakhiran .local/.lan/.locale. Catatan penting (v0.25.1):
// hanya localhost/*.localhost yang otomatis diarahkan browser
// (Chrome) ke loopback tanpa DNS; nama khusus lain butuh DNS/hosts
// yang mengarah ke HP ini, kalau tidak browser menjawab NXDOMAIN
// sebelum permintaan pernah sampai ke proxy.
function validateProxyHostname(input) {
  return validateHostname(input, { requireDot: false });
}
// Nama yang langsung bisa dibuka di HP ini tanpa DNS/hosts tambahan.
function isLocalhostHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost');
}
function validateProxyPort(input, { panelPort = 8080, sshPort = 8022, webdavPort } = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port harus bilangan bulat 1024–65535');
  }
  // Listen proxy: 8090 (port-nya sendiri) tetap sah; panel/SSH/
  // database/aplikasi KeiNode tidak boleh diambil.
  try { assertPortNotReserved(port, { panelPort, sshPort, webdavPort, allow: ['proxy'] }); }
  catch (e) { throw fail(e.message); }
  return port;
}
function validateTargetPort(input, proxyPort, { panelPort = 8080, sshPort = 8022, webdavPort } = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port tujuan harus bilangan bulat 1024–65535');
  }
  if (port === proxyPort) throw fail('Port tujuan tidak boleh sama dengan port reverse proxy (akan berputar)');
  try {
    assertPortNotReserved(port, { panelPort, proxyPort, sshPort, webdavPort, allowPorts: TARGET_ALLOW_PORTS });
  } catch (e) { throw fail(e.message); }
  return port;
}
// "Blogku.LOCAL:8090" -> "blogku.local"; IPv6/host kosong -> null.
function normalizeHostHeader(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || raw.startsWith('[')) return null;
  const host = raw.split(':')[0].replace(/\.$/, '');
  return host || null;
}
function matchMapping(mappings, hostHeader) {
  const host = normalizeHostHeader(hostHeader);
  if (!host) return null;
  return (mappings || []).find((m) => m.hostname === host) || null;
}
function forwardHeaders(req) {
  const headers = sanitizeHeaders(req.headers);
  const clientIp = (req.socket && req.socket.remoteAddress) || '';
  // X-Forwarded-For DITIMPA IP klien socket saja (v0.47.1): rantai
  // dari pengunjung bisa dipalsukan dan aplikasi tujuan yang percaya
  // entri pertama akan melihat IP karangan.
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === 'x-forwarded-for') delete headers[k];
  }
  headers['x-forwarded-for'] = clientIp;
  if (req.headers && req.headers.host) headers['x-forwarded-host'] = req.headers.host;
  headers['x-forwarded-proto'] = 'http';
  return headers;
}

function createProxy({ dataDir, panelPort = 8080, getSshPort, getWebdavPort }) {
  const file = path.join(dataDir, 'proxy.json');
  let server = null;
  let boundHost = null;
  let boundPort = null;
  let lastError = null;
  const sockets = new Set();

  const sshPortNow = () => (typeof getSshPort === 'function' ? getSshPort() : 8022);
  // Target pemetaan wajib sah terhadap port konfigurasi DAN port
  // yang SEDANG ter-bind (pengaturan bisa diganti selagi proxy
  // jalan; target == boundPort membuat proxy berputar ke dirinya).
  function validateTargetBound(port, configuredPort) {
    const target = validateTargetPort(port, configuredPort, { panelPort, sshPort: sshPortNow(), webdavPort: webdavPortNow() });
    if (boundPort && target === boundPort) {
      throw fail('Port tujuan tidak boleh sama dengan port reverse proxy yang sedang berjalan (akan berputar)');
    }
    return target;
  }
  const webdavPortNow = () => (typeof getWebdavPort === 'function' ? getWebdavPort() : undefined);
  function load() {
    // State file divalidasi ULANG setiap dibaca: port listen / port
    // pemetaan rusak atau terlarang (edit tangan, versi lama) tidak
    // boleh membuat request berikutnya crash di http.request /
    // net.connect — yang tidak sah dibuang / diganti bawaan aman.
    let fallbackPort = 8090;
    for (let candidate = 8090; candidate <= 8099; candidate++) {
      try { fallbackPort = validateProxyPort(candidate, { panelPort, sshPort: sshPortNow(), webdavPort: webdavPortNow() }); break; }
      catch { /* coba berikutnya */ }
    }
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      let port = fallbackPort;
      try { port = validateProxyPort(raw.port, { panelPort, sshPort: sshPortNow(), webdavPort: webdavPortNow() }); } catch { /* pakai bawaan */ }
      const mappings = [];
      if (Array.isArray(raw.mappings)) {
        for (const m of raw.mappings) {
          if (!m || typeof m.id !== 'string' || typeof m.hostname !== 'string') continue;
          try {
            const hostname = validateProxyHostname(m.hostname);
            const target = validateTargetPort(m.port, port, { panelPort, sshPort: sshPortNow(), webdavPort: webdavPortNow() });
            mappings.push({ ...m, hostname, port: target, label: String(m.label || '').slice(0, 60) });
          } catch { /* pemetaan tidak sah dibuang */ }
        }
      }
      return { port, lan: !!raw.lan, enabled: !!raw.enabled, mappings };
    } catch {
      return { port: fallbackPort, lan: false, enabled: false, mappings: [] };
    }
  }
  function save(state) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
    return state;
  }

  function status() {
    const s = load();
    return {
      running: !!server,
      port: s.port,
      lan: s.lan,
      enabled: s.enabled,
      boundHost,
      boundPort,
      lastError,
      mappings: s.mappings,
    };
  }

  function handleRequest(req, res) {
    const mapping = matchMapping(load().mappings, req.headers.host);
    if (mapping && boundPort && mapping.port === boundPort) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('502 — layanan tujuan tidak menjawab\n');
    }
    if (!mapping) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 — hostname tidak dikenal\n');
    }
    let upstream;
    try {
      upstream = http.request({
        host: '127.0.0.1',
        port: mapping.port,
        method: req.method,
        path: req.url,
        headers: forwardHeaders(req),
        timeout: 30000,
      }, (upRes) => {
        res.writeHead(upRes.statusCode || 502, sanitizeHeaders(upRes.headers));
        upRes.pipe(res);
      });
    } catch {
      // Port tujuan tidak sah dari state lama dsb: 502, bukan crash.
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('502 — layanan tujuan tidak menjawab\n');
      }
      return;
    }
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
    upstream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('502 — layanan tujuan tidak menjawab\n');
      } else {
        try { res.destroy(); } catch { /* abaikan */ }
      }
    });
    req.on('error', () => { try { upstream.destroy(); } catch { /* abaikan */ } });
    req.pipe(upstream);
  }

  function handleUpgrade(req, socket, head) {
    const mapping = matchMapping(load().mappings, req.headers.host);
    if (mapping && boundPort && mapping.port === boundPort) {
      socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    if (!mapping) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    let upstream;
    try {
      upstream = net.connect(mapping.port, '127.0.0.1', () => {
        const headers = forwardHeaders(req);
        headers.connection = 'Upgrade';
        if (req.headers.upgrade) headers.upgrade = req.headers.upgrade;
        let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
        for (const [k, v] of Object.entries(headers)) {
          if (Array.isArray(v)) for (const item of v) raw += `${k}: ${item}\r\n`;
          else if (v !== undefined) raw += `${k}: ${v}\r\n`;
        }
        raw += '\r\n';
        upstream.write(raw);
        if (head && head.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
    } catch {
      try { socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); } catch { /* abaikan */ }
      return socket.destroy();
    }
    upstream.on('error', () => { try { socket.destroy(); } catch { /* abaikan */ } });
    socket.on('error', () => { try { upstream.destroy(); } catch { /* abaikan */ } });
  }

  async function start() {
    if (server) return status();
    const s = load();
    const host = s.lan ? '0.0.0.0' : '127.0.0.1';
    const srv = http.createServer(handleRequest);
    srv.on('upgrade', handleUpgrade);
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
        : `Reverse proxy gagal menyala: ${e.message}`;
      throw fail(lastError, 409);
    });
    server = srv;
    boundHost = host;
    boundPort = s.port;
    lastError = null;
    save({ ...load(), enabled: true });
    return status();
  }

  // stop() dari tombol pemilik mematikan enabled persisten; stop
  // internal (shutdown/restart KeiNode) mempertahankannya supaya proxy
  // menyala lagi bersama KeiNode.
  async function stop(opts = {}) {
    const srv = server;
    server = null;
    boundHost = null;
    boundPort = null;
    if (!opts.internal) save({ ...load(), enabled: false });
    if (srv) {
      for (const socket of sockets) { try { socket.destroy(); } catch { /* abaikan */ } }
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    return status();
  }

  // Dipanggil saat KeiNode boot: hanya menyala bila pemilik pernah
  // menyalakannya (enabled persisten). Kegagalan dicatat, tidak fatal.
  async function startIfEnabled() {
    if (!load().enabled) return status();
    try { return await start(); }
    catch (e) { lastError = e.message; return status(); }
  }

  function setSettings(input = {}) {
    const s = load();
    if (input.port !== undefined) s.port = validateProxyPort(input.port, { panelPort, sshPort: sshPortNow(), webdavPort: webdavPortNow() });
    if (input.lan !== undefined) s.lan = !!input.lan;
    for (const m of s.mappings) validateTargetBound(m.port, s.port);
    save(s);
    return status();
  }

  function addMapping(input = {}) {
    const s = load();
    const hostname = validateProxyHostname(input.hostname);
    const port = validateTargetBound(input.port, s.port);
    if (s.mappings.some((m) => m.hostname === hostname)) {
      throw fail(`Hostname ${hostname} sudah dipetakan; ubah pemetaan yang ada`, 409);
    }
    const mapping = {
      id: crypto.randomBytes(6).toString('hex'),
      hostname,
      port,
      label: String(input.label || '').trim().slice(0, 60),
      createdAt: new Date().toISOString(),
    };
    s.mappings.push(mapping);
    save(s);
    return { ok: true, mapping, ...status() };
  }
  function updateMapping(input = {}) {
    const s = load();
    const mapping = s.mappings.find((m) => m.id === input.id);
    if (!mapping) throw fail('Pemetaan tidak ditemukan', 404);
    if (input.hostname !== undefined) {
      const hostname = validateProxyHostname(input.hostname);
      if (s.mappings.some((m) => m.id !== mapping.id && m.hostname === hostname)) {
        throw fail(`Hostname ${hostname} sudah dipetakan`, 409);
      }
      mapping.hostname = hostname;
    }
    if (input.port !== undefined) mapping.port = validateTargetBound(input.port, s.port);
    if (input.label !== undefined) mapping.label = String(input.label || '').trim().slice(0, 60);
    save(s);
    return { ok: true, mapping, ...status() };
  }
  function removeMapping(id) {
    const s = load();
    const before = s.mappings.length;
    s.mappings = s.mappings.filter((m) => m.id !== id);
    if (s.mappings.length === before) throw fail('Pemetaan tidak ditemukan', 404);
    save(s);
    return { ok: true, ...status() };
  }

  return { status, start, stop, startIfEnabled, setSettings, addMapping, updateMapping, removeMapping };
}

module.exports = {
  createProxy, validateProxyHostname, isLocalhostHostname, validateProxyPort, validateTargetPort,
  normalizeHostHeader, matchMapping, forwardHeaders, sanitizeHeaders,
};
