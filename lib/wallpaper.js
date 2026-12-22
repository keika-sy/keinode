'use strict';
// Wallpaper Tema Kaca (v0.36.0) — satu gambar latar pilihan pemilik,
// disimpan di data/wallpaper.<ext>. Folder data/ tertutup total dari
// Pengelola Berkas, jadi berkas ini hanya dapat dijangkau lewat rute
// /api/wallpaper khusus pemilik (default-deny lib/permissions.js).
// Kode orisinal KeiNode; tidak ada aset/kode proyek lain.
const fs = require('fs');
const path = require('path');

const MAX_WALLPAPER_BYTES = 5 * 1024 * 1024;
const TYPES = {
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
};
const EXTS = ['jpg', 'png', 'webp'];

// Magic bytes harus cocok dengan mime yang diklaim — ekstensi/mime
// dari klien tidak pernah dipercaya begitu saja.
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function createWallpaper(dataDir) {
  function fileFor(ext) { return path.join(dataDir, 'wallpaper.' + ext); }
  function current() {
    for (const ext of EXTS) {
      try {
        const st = fs.statSync(fileFor(ext));
        if (st.isFile()) return { ext, size: st.size, updatedAt: st.mtimeMs };
      } catch { /* belum ada */ }
    }
    return null;
  }
  function info() {
    const c = current();
    return c ? { has: true, ext: c.ext, size: c.size, updatedAt: Math.round(c.updatedAt) } : { has: false };
  }
  function save(buf, claimedMime) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      const e = new Error('Gambar wallpaper kosong'); e.statusCode = 400; throw e;
    }
    if (buf.length > MAX_WALLPAPER_BYTES) {
      const e = new Error('Wallpaper terlalu besar (maksimal 5 MB)'); e.statusCode = 413; throw e;
    }
    const mime = String(claimedMime || '').split(';')[0].trim().toLowerCase();
    if (!TYPES[mime]) {
      const e = new Error('Format wallpaper harus JPEG, PNG, atau WebP'); e.statusCode = 400; throw e;
    }
    if (sniff(buf) !== mime) {
      const e = new Error('Isi berkas tidak cocok dengan format gambarnya'); e.statusCode = 400; throw e;
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const ext = TYPES[mime].ext;
    const tmp = fileFor(ext) + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, fileFor(ext));
    for (const other of EXTS) {
      if (other !== ext) { try { fs.unlinkSync(fileFor(other)); } catch { /* tidak ada */ } }
    }
    return info();
  }
  function read() {
    const c = current();
    if (!c) return null;
    const mime = c.ext === 'jpg' ? 'image/jpeg' : 'image/' + c.ext;
    return { buf: fs.readFileSync(fileFor(c.ext)), mime, size: c.size };
  }
  // Untuk penyajian HTTP (v0.42.0): kembalikan path+metadata supaya
  // server men-stream berkasnya, bukan memuat 5 MB ke memori tiap
  // permintaan wallpaper (halaman masuk + dashboard Kaca).
  function open() {
    const c = current();
    if (!c) return null;
    const mime = c.ext === 'jpg' ? 'image/jpeg' : 'image/' + c.ext;
    return { file: fileFor(c.ext), mime, size: c.size, updatedAt: Math.round(c.updatedAt) };
  }
  function remove() {
    let removed = false;
    for (const ext of EXTS) {
      try { fs.unlinkSync(fileFor(ext)); removed = true; } catch { /* tidak ada */ }
    }
    return { has: false, removed };
  }
  return { info, save, read, open, remove };
}

module.exports = { createWallpaper, sniffWallpaper: sniff, MAX_WALLPAPER_BYTES };
