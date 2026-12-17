'use strict';
// Kompatibilitas Node 13 (v0.31.1).
//
// HP Android lama pemilik menjalankan Termux dengan Node v13.0.0 dan
// tidak bisa memperbaruinya. KeiNode karena itu tidak memakai sintaks
// atau API yang lebih baru dari Node 13 di kode server:
// - operator nullish/optional-chaining (Node 14+) diganti cek eksplisit,
// - fs.rmSync / fs.promises.rm / fs.cpSync (Node 14.14+/16.7+) diganti
//   rmrfSync/copyDirSync di bawah,
// - encoding 'base64url' (Node 15+) diganti base64urlEncode/Decode,
// - fetch global + AbortController (Node 18+/15+) diganti httpFetch
//   berbasis modul http/https bawaan.
// Berkas ini hanya memakai API Node 13 supaya tetap bisa dimuat di sana.
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

// Pengganti fs.rmSync(target, { recursive: true, force }) untuk Node 13.
// - target tidak ada: diam bila force, lempar ENOENT bila tidak.
// - symlink/berkas: unlink (symlink tidak diikuti).
// - folder: isi dihapus rekursif lalu foldernya sendiri.
function rmrfSync(target, options) {
  const force = !!(options && options.force);
  let st;
  try {
    st = fs.lstatSync(target);
  } catch (e) {
    if (force && e && e.code === 'ENOENT') return;
    throw e;
  }
  if (!st.isDirectory()) {
    fs.unlinkSync(target);
    return;
  }
  let names = [];
  try {
    names = fs.readdirSync(target);
  } catch (e) {
    // Folder tanpa izin baca (mis. sisa ekstraksi): longgarkan lalu coba lagi.
    try { fs.chmodSync(target, 0o700); } catch { /* abaikan */ }
    names = fs.readdirSync(target);
  }
  for (const name of names) rmrfSync(path.join(target, name), { force: true });
  try {
    fs.rmdirSync(target);
  } catch (e) {
    try { fs.chmodSync(target, 0o700); } catch { /* abaikan */ }
    fs.rmdirSync(target);
  }
}

// Pengganti fs.cpSync(src, dest, { recursive: true }) untuk Node 13
// (dipakai scripts/build-demo.js). Symlink disalin sebagai symlink.
function copyDirSync(src, dest) {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(src), dest);
    return;
  }
  if (!st.isDirectory()) {
    fs.copyFileSync(src, dest);
    return;
  }
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    copyDirSync(path.join(src, name), path.join(dest, name));
  }
}

// base64url manual (RFC 4648 §5, tanpa padding) — encoding bawaan
// 'base64url' baru ada di Node 15. Hasilnya identik dengan bawaan:
// token/secret yang sudah terbit tetap sah.
function base64urlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64urlDecode(text) {
  let b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return Buffer.from(b64, 'base64');
}

// Header respons ala fetch: get() tidak peka huruf besar/kecil,
// bisa diiterasi sebagai pasangan [nama, nilai].
function makeHeaders(raw) {
  const map = {};
  for (const name of Object.keys(raw || {})) {
    const v = raw[name];
    map[name.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  const headers = {
    get(name) {
      const v = map[String(name).toLowerCase()];
      return v === undefined ? null : v;
    },
    has(name) { return map[String(name).toLowerCase()] !== undefined; },
    entries() { return Object.entries(map)[Symbol.iterator](); },
    keys() { return Object.keys(map)[Symbol.iterator](); },
    values() { return Object.values(map)[Symbol.iterator](); },
    forEach(fn) { for (const k of Object.keys(map)) fn(map[k], k, headers); },
  };
  headers[Symbol.iterator] = function () { return Object.entries(map)[Symbol.iterator](); };
  return headers;
}

function normalizeRequestHeaders(headers) {
  const out = {};
  if (!headers) return out;
  if (Array.isArray(headers)) {
    for (const pair of headers) if (pair && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
    return out;
  }
  if (typeof headers.forEach === 'function' && typeof headers.get === 'function') {
    headers.forEach((v, k) => { out[k] = v; });
    return out;
  }
  for (const k of Object.keys(headers)) {
    if (headers[k] !== undefined && headers[k] !== null) out[k] = headers[k];
  }
  return out;
}

function bodyToBuffer(body) {
  if (body === undefined || body === null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.from(String(body), 'utf8');
}

// Pengganti fetch global untuk Node 13, cukup untuk kebutuhan KeiNode
// (API Cloudflare, GitHub Releases, dan klien smoke test):
// - method/headers/body string|Buffer|Uint8Array,
// - redirect diikuti seperti fetch bawaan (maks 20; 301/302/303 untuk
//   POST menjadi GET tanpa body, 307/308 mempertahankan method+body),
//   kecuali options.redirect === 'manual' atau 'error',
// - options.timeoutMs: deadline absolut koneksi+header+body; lewat =
//   Error bernama 'AbortError' (sama seperti abort fetch),
// - respons: { status, statusText, ok, url, headers.get(), text(),
//   json(), arrayBuffer() } dengan body sudah terbaca penuh.
function httpFetch(urlString, options) {
  const opts = options || {};
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 0;
  const redirectMode = opts.redirect || 'follow';
  let method = String(opts.method || 'GET').toUpperCase();
  let body = bodyToBuffer(opts.body);
  const headers = normalizeRequestHeaders(opts.headers);

  return new Promise((resolve, reject) => {
    let settled = false;
    let currentReq = null;
    let timer = null;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    if (timeoutMs) {
      timer = setTimeout(() => {
        const e = new Error('timeout');
        e.name = 'AbortError';
        if (currentReq) { try { currentReq.destroy(e); } catch { /* abaikan */ } }
        done(reject, e);
      }, timeoutMs);
      if (timer.unref) timer.unref();
    }

    function attempt(urlText, redirectsLeft) {
      if (settled) return;
      let u;
      try { u = new URL(urlText); } catch (e) { return done(reject, e); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return done(reject, new Error('Protokol tidak didukung: ' + u.protocol));
      }
      const lib = u.protocol === 'https:' ? https : http;
      const reqHeaders = Object.assign({}, headers);
      const hasContentLength = Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length');
      if (body && !hasContentLength) reqHeaders['Content-Length'] = String(body.length);
      let req;
      try {
        req = lib.request(u, { method, headers: reqHeaders }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('error', (e) => done(reject, e));
          res.on('end', () => {
            if (settled) return;
            const status = res.statusCode || 0;
            const location = res.headers.location;
            const isRedirect = [301, 302, 303, 307, 308].indexOf(status) !== -1 && !!location;
            if (isRedirect && redirectMode !== 'manual') {
              if (redirectMode === 'error') {
                return done(reject, new Error('Redirect tidak diikuti (HTTP ' + status + ')'));
              }
              if (redirectsLeft <= 0) {
                return done(reject, new Error('Terlalu banyak redirect'));
              }
              if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
                if (method !== 'HEAD') method = 'GET';
                body = null;
                for (const k of Object.keys(headers)) {
                  const lk = k.toLowerCase();
                  if (lk === 'content-length' || lk === 'content-type') delete headers[k];
                }
              }
              let next;
              try { next = new URL(location, u).toString(); } catch (e) { return done(reject, e); }
              return attempt(next, redirectsLeft - 1);
            }
            const buf = Buffer.concat(chunks);
            done(resolve, {
              status,
              statusText: res.statusMessage || '',
              ok: status >= 200 && status < 300,
              url: u.toString(),
              headers: makeHeaders(res.headers),
              text() { return Promise.resolve(buf.toString('utf8')); },
              json() {
                try { return Promise.resolve(JSON.parse(buf.toString('utf8'))); }
                catch (e) { return Promise.reject(e); }
              },
              arrayBuffer() {
                return Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
              },
            });
          });
        });
      } catch (e) {
        return done(reject, e);
      }
      currentReq = req;
      req.on('error', (e) => done(reject, e));
      if (body) req.write(body);
      req.end();
    }

    attempt(String(urlString), 20);
  });
}

module.exports = { rmrfSync, copyDirSync, base64urlEncode, base64urlDecode, httpFetch };
