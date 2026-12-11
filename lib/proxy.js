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
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { validateHostname } = require('./cfroutes');

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'proxy-authorization', 'proxy-authenticate',
]);
const BLOCKED_TARGET_PORTS = new Map([
  [3306, 'MariaDB (bukan layanan HTTP)'],
  [5432, 'PostgreSQL (bukan layanan HTTP)'],
]);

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
function validateProxyPort(input, { panelPort = 8080 } = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port harus bilangan bulat 1024–65535');
  }
  if (port === panelPort) throw fail(`Port ${port} dipakai panel KeiNode sendiri`);
  return port;
}
function validateTargetPort(input, proxyPort) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port tujuan harus bilangan bulat 1024–65535');
  }
  if (BLOCKED_TARGET_PORTS.has(port)) throw fail(`Port ${port} diblokir: ${BLOCKED_TARGET_PORTS.get(port)}`);
  if (port === proxyPort) throw fail('Port tujuan tidak boleh sama dengan port reverse proxy (akan berputar)');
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
  const headers = {};
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (!HOP_BY_HOP.has(k.toLowerCase())) headers[k] = v;
  }
  const clientIp = (req.socket && req.socket.remoteAddress) || '';
  const prior = req.headers && req.headers['x-forwarded-for'];
  headers['x-forwarded-for'] = prior ? `${prior}, ${clientIp}` : clientIp;
  if (req.headers && req.headers.host) headers['x-forwarded-host'] = req.headers.host;
  headers['x-forwarded-proto'] = 'http';
  return headers;
}

function createProxy({ dataDir, panelPort = 8080 }) {
  const file = path.join(dataDir, 'proxy.json');
  let server = null;
  let boundHost = null;
  let boundPort = null;
  let lastError = null;
  const sockets = new Set();

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return {
        port: Number.isInteger(raw.port) ? raw.port : 8090,
        lan: !!raw.lan,
        enabled: !!raw.enabled,
        mappings: Array.isArray(raw.mappings)
          ? raw.mappings.filter((m) => m && typeof m.id === 'string' && typeof m.hostname === 'string' && Number.isInteger(m.port))
          : [],
      };
    } catch {
      return { port: 8090, lan: false, enabled: false, mappings: [] };
    }
  }
  function save(state) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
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
    if (!mapping) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 — hostname tidak dikenal\n');
    }
    const upstream = http.request({
      host: '127.0.0.1',
      port: mapping.port,
      method: req.method,
      path: req.url,
      headers: forwardHeaders(req),
      timeout: 30000,
    }, (upRes) => {
      const headers = {};
      for (const [k, v] of Object.entries(upRes.headers || {})) {
        if (!HOP_BY_HOP.has(k.toLowerCase())) headers[k] = v;
      }
      res.writeHead(upRes.statusCode || 502, headers);
      upRes.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
    upstream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('502 — layanan tujuan tidak menjawab\n');
      } else {
        try { res.destroy(); } catch { /* abaikan */ }
      }
    });
    req.pipe(upstream);
  }

  function handleUpgrade(req, socket, head) {
    const mapping = matchMapping(load().mappings, req.headers.host);
    if (!mapping) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    const upstream = net.connect(mapping.port, '127.0.0.1', () => {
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
    if (input.port !== undefined) s.port = validateProxyPort(input.port, { panelPort });
    if (input.lan !== undefined) s.lan = !!input.lan;
    for (const m of s.mappings) validateTargetPort(m.port, s.port);
    save(s);
    return status();
  }

  function addMapping(input = {}) {
    const s = load();
    const hostname = validateProxyHostname(input.hostname);
    const port = validateTargetPort(input.port, s.port);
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
    if (input.port !== undefined) mapping.port = validateTargetPort(input.port, s.port);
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
  normalizeHostHeader, matchMapping, forwardHeaders,
};
