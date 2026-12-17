'use strict';
// Server statis mini untuk SATU situs (fitur Hosting / cPanel mini,
// v0.12.0) — dijalankan sebagai proses terpisah oleh lib/processes.js:
//
//   node lib/site-server.js --root <dir> --port <n> --host <h>
//
// Disengaja file mandiri (bukan bagian dari server.js): siklus hidupnya
// mengikuti registry proses (start/stop/watchdog/rekonsiliasi boot),
// bukan server utama. Hanya memakai Node builtins, sama seperti KeiNode.
//
// Aturan melayani:
// - HANYA GET & HEAD; metode lain -> 405.
// - Jail ketat: root di-realpath SEKALI saat start, lalu SETIAP request
//   divalidasi lewat lib/files.js resolveSafe() (disiplin yang sama
//   persis dengan file manager) — `..`, path terenkode, dan symlink yang
//   menunjuk keluar root semuanya ditolak (menjawab 404, tidak
//   membocorkan alasan).
// - Folder -> index.html di dalamnya; folder tanpa index -> 404.
//   TIDAK ADA daftar isi folder (directory listing).
// - Segmen path diawali titik (.env, .git/config, .ssh/...) TIDAK
//   PERNAH disajikan (404) — folder situs sering folder proyek yang
//   ikut memuat secret; satu-satunya pengecualian .well-known di akar
//   situs (verifikasi domain/ACME). Pemeriksaan dilakukan pada path
//   permintaan DAN path nyata hasil resolusi, jadi symlink bernama
//   polos yang menunjuk .env di dalam root pun tertolak.
// - File tak ada -> 404 polos.
// - Cache-Control: HTML no-cache (selalu segar), aset lain 1 jam.
// - Satu baris log per request ke stdout (tertangkap log proses).
// - SIGTERM/SIGINT -> tutup rapi.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createFiles } = require('./files');

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}
function argValues(flag) {
  const out = [];
  for (let i = 0; i + 1 < process.argv.length; i++) {
    if (process.argv[i] === flag) out.push(process.argv[i + 1]);
  }
  return out;
}
function canonical(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(String(p)); }
}
const insideOrEq = (base, abs) => abs === base || abs.startsWith(base + path.sep);

const rootArg = argValue('--root');
const port = parseInt(argValue('--port') || '', 10);
const host = argValue('--host') || '127.0.0.1';

if (!rootArg || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('[site-server] argumen tidak lengkap — pemakaian: node lib/site-server.js --root <dir> --port <n> --host <h>');
  process.exit(1);
}

let files;
try {
  files = createFiles(rootArg); // melempar bila root tidak ada; root = realpath
  if (!fs.statSync(files.root).isDirectory()) throw new Error('Lokasi bukan folder');
} catch (e) {
  console.error(`[site-server] root situs tidak valid (${rootArg}): ${e.message}`);
  process.exit(1);
}

// Pertahanan berlapis (lib/sites.js sudah menolak saat buat/start):
// root tidak boleh folder utama Berkas, dan tidak boleh di dalam /
// memuat folder sensitif (config/data KeiNode, .ssh) yang diteruskan
// lewat --deny. Pemeriksaan yang sama diulang per request di bawah.
const jailRootArg = argValue('--jail-root');
const denyDirs = argValues('--deny').map(canonical);
function isDenied(abs) {
  const real = canonical(abs);
  if (jailRootArg && real === canonical(jailRootArg)) return true;
  return denyDirs.some((dir) => insideOrEq(dir, real) || insideOrEq(real, dir));
}
// Segmen titik terlarang? .well-known hanya sah sebagai segmen
// PERTAMA; di bawahnya segmen titik lain tetap terlarang.
function hasForbiddenDotSegment(relPath) {
  const segments = String(relPath || '').split(/[\\/]+/).filter((x) => x && x !== '.');
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.length > 1 && seg.startsWith('.')) {
      if (i === 0 && seg === '.well-known') continue;
      return true;
    }
  }
  return false;
}
// Penanda folder config/data KeiNode: definisi proses lama (sebelum
// --deny ada) yang autostart langsung dari registry tetap tertolak.
const looksLikeKeiNodeState = ['auth.json', 'tunnel.json', 'processes.json', 'sites.json']
  .some((name) => fs.existsSync(path.join(files.root, name)));
if (isDenied(files.root) || path.basename(files.root) === '.ssh' || looksLikeKeiNodeState) {
  console.error('[site-server] root situs adalah folder sensitif — menolak melayani');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function cacheControl(abs) {
  const ext = path.extname(abs).toLowerCase();
  return (ext === '.html' || ext === '.htm') ? 'no-cache' : 'public, max-age=3600';
}

const server = http.createServer((req, res) => {
  let status = 500;
  res.on('finish', () => {
    console.log(`${new Date().toISOString()} ${req.method} ${req.url} -> ${status}`);
  });
  const reply = (code, headers, body) => {
    status = code;
    // Penanda Hosting KeiNode (temuan 48): cek kesehatan memastikan
    // yang menjawab di port situs benar server situs ini, bukan
    // aplikasi lain yang kebetulan menempati port yang sama.
    res.writeHead(code, { 'X-KeiNode-Hosting': '1', ...headers });
    res.end(body);
  };
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'Method Not Allowed — server statis ini hanya melayani GET & HEAD');
    }
    // Path mentah dari request line (BUKAN new URL — parser URL menormalkan
    // segmen titik termasuk bentuk terenkode sebelum kode ini bisa
    // memeriksanya). Query dibuang; sisanya di-decode manual lalu wajib
    // lolos jail resolveSafe.
    const rawPath = String(req.url || '/').split('?')[0].split('#')[0];
    let decoded;
    try { decoded = decodeURIComponent(rawPath); }
    catch { return reply(400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad Request — path tidak valid'); }
    if (decoded.includes('\0')) return reply(400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad Request');
    if (hasForbiddenDotSegment(decoded)) return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan');

    let abs;
    try { abs = files.resolveSafe(decoded); }
    catch { return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan'); }
    if (isDenied(abs)) return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan');
    // Symlink bernama polos ke .env/.git di dalam root: path nyatanya
    // yang menentukan, bukan nama yang diminta.
    if (hasForbiddenDotSegment(path.relative(files.root, abs))) {
      return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan');
    }

    let st;
    try { st = fs.statSync(abs); }
    catch { return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan'); }

    if (st.isDirectory()) {
      // Arahkan ke URL berakhiran '/' supaya tautan relatif di halaman
      // bekerja benar, lalu layani index.html folder itu.
      if (!decoded.endsWith('/')) {
        status = 301;
        res.writeHead(301, { Location: encodeURI(decoded) + '/', 'X-KeiNode-Hosting': '1' });
        return res.end();
      }
      let idxAbs;
      try { idxAbs = files.resolveSafe(decoded.replace(/\/?$/, '/') + 'index.html'); }
      catch { return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan'); }
      let idxSt;
      try { idxSt = fs.statSync(idxAbs); } catch { idxSt = null; }
      if (!idxSt || !idxSt.isFile() || hasForbiddenDotSegment(path.relative(files.root, idxAbs))) return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — folder ini tidak punya index.html');
      abs = idxAbs; st = idxSt;
    }
    if (!st.isFile()) return reply(404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 — tidak ditemukan');

    status = 200;
    res.writeHead(200, {
      'X-KeiNode-Hosting': '1',
      'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cacheControl(abs),
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(abs);
    stream.on('error', () => { try { res.destroy(); } catch { /* abaikan */ } });
    stream.pipe(res);
  } catch (e) {
    try { reply(500, { 'Content-Type': 'text/plain; charset=utf-8' }, '500 — kesalahan server'); } catch { /* respons sudah terkirim */ }
  }
});

server.on('error', (e) => {
  console.error(`[site-server] gagal listen di ${host}:${port} — ${e.message}`);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`[site-server] melayani ${files.root} di http://${host}:${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
