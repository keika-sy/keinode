'use strict';
// Tong sampah Berkas (v0.19.0): Hapus di Pengelola Berkas memindahkan
// berkas/folder ke data/trash/<id>/payload + meta.json, bukan menghapus
// permanen. Pulihkan mengembalikan ke lokasi asal (tabrakan nama diberi
// akhiran " (1)" dst.), hapus permanen hanya bekerja di dalam tong
// sampah, dan isi berumur lebih dari 30 hari dibersihkan otomatis.
//
// Keamanan: id divalidasi pola ketat dan path akhir selalu diverifikasi
// masih di dalam folder tong sampah; lokasi asal pemulihan melewati
// jail files.resolveSafe yang sama seperti operasi Berkas lain.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { rmrfSync } = require('./compat');

const RETENTION_MS = 30 * 24 * 3600 * 1000;
const ID_RE = /^[a-z0-9][a-z0-9-]{4,60}$/;

function dirSize(abs, budget = { left: 100000 }) {
  let st;
  try { st = fs.lstatSync(abs); } catch { return 0; }
  if (!st.isDirectory()) return st.size;
  let total = 0;
  let entries = [];
  try { entries = fs.readdirSync(abs); } catch { return 0; }
  for (const name of entries) {
    if (budget.left-- <= 0) break;
    total += dirSize(path.join(abs, name), budget);
  }
  return total;
}

function movePath(src, dest) {
  try { fs.renameSync(src, dest); return; }
  catch (e) { if (e.code !== 'EXDEV') throw e; }
  // Beda filesystem: salin rekursif (symlink disalin sebagai symlink
  // hanya bila targetnya tetap terbaca; selain itu lewati) lalu hapus asal.
  const st = fs.lstatSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) movePath(path.join(src, name), path.join(dest, name));
    fs.rmdirSync(src);
  } else if (st.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(src), dest);
    fs.unlinkSync(src);
  } else {
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

function createTrash({ dataDir, files, protectedPaths = [] }) {
  const trashDir = path.join(dataDir, 'trash');
  const protectedAbs = protectedPaths.map((p) => path.resolve(p));

  function isInside(parent, abs) { return abs === parent || abs.startsWith(parent + path.sep); }

  function itemDir(id) {
    if (!ID_RE.test(String(id || ''))) throw new Error('Isi tong sampah tidak ditemukan');
    const dir = path.resolve(trashDir, String(id));
    if (!isInside(path.resolve(trashDir), dir) || dir === path.resolve(trashDir)) {
      throw new Error('Isi tong sampah tidak ditemukan');
    }
    return dir;
  }
  function readMeta(id) {
    const dir = itemDir(id);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      if (!meta || meta.id !== id || typeof meta.originalPath !== 'string') return null;
      return meta;
    } catch { return null; }
  }

  function autoClean(now = Date.now()) {
    let removed = 0;
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { return 0; }
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      const meta = readMeta(id);
      const deletedAt = meta ? Date.parse(meta.deletedAt) : NaN;
      if (Number.isFinite(deletedAt) && now - deletedAt > RETENTION_MS) {
        try { rmrfSync(itemDir(id), { recursive: true, force: true }); removed++; } catch { /* abaikan */ }
      }
    }
    return removed;
  }

  // Pindahkan berkas/folder di dalam jail ke tong sampah.
  function move(userPath) {
    const abs = files.resolveSafe(userPath);
    if (abs === files.root) throw new Error('Folder utama KeiNode tidak dapat dihapus');
    if (isInside(path.resolve(trashDir), abs)) throw new Error('Isi tong sampah dikelola dari bagian Tong Sampah');
    if (isInside(abs, path.resolve(trashDir))) throw new Error('Folder ini berisi tong sampah KeiNode dan tidak dapat dihapus dari Berkas');
    if (protectedAbs.includes(abs)) throw new Error('Berkas ini dilindungi dan tidak dapat dihapus dari Berkas');
    // Folder yang memuat berkas rahasia / subpohon config-data juga
    // ditolak: memindahkannya ke tong sampah ikut memindahkan rahasia.
    if (files.isSecretPath && files.isSecretPath(abs)) {
      const err = new Error('Berkas ini dilindungi dan tidak dapat dihapus dari Berkas');
      err.statusCode = 403;
      throw err;
    }
    const st = fs.lstatSync(abs); // throw jujur bila tidak ada
    const isDir = st.isDirectory();
    const size = dirSize(abs);
    const id = Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
    const dir = itemDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const meta = {
      id,
      originalPath: path.relative(files.root, abs),
      name: path.basename(abs),
      deletedAt: new Date().toISOString(),
      size,
      isDir,
    };
    try {
      movePath(abs, path.join(dir, 'payload'));
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    } catch (e) {
      // Gagal di tengah: kembalikan payload bila sempat berpindah.
      try {
        if (fs.existsSync(path.join(dir, 'payload')) && !fs.existsSync(abs)) movePath(path.join(dir, 'payload'), abs);
      } catch { /* abaikan */ }
      try { rmrfSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
      throw e;
    }
    return { ok: true, path: meta.originalPath, trashId: id };
  }

  function list() {
    autoClean();
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { ids = []; }
    const items = [];
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      const meta = readMeta(id);
      if (!meta) continue;
      items.push({
        id: meta.id, name: meta.name, originalPath: meta.originalPath,
        deletedAt: meta.deletedAt, size: meta.size, isDir: !!meta.isDir,
      });
    }
    items.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
    return { items, totalSize: items.reduce((s, i) => s + (i.size || 0), 0), retentionDays: 30 };
  }

  function restore(id) {
    const meta = readMeta(id);
    if (!meta) throw new Error('Isi tong sampah tidak ditemukan');
    const payload = path.join(itemDir(id), 'payload');
    if (!fs.existsSync(payload)) throw new Error('Isi tong sampah tidak ditemukan');
    // Meta rusak/dimanipulasi tidak boleh memulihkan ke luar jail:
    // originalPath kosong / '.' / absolut / akar jail ditolak tegas.
    const original = String(meta.originalPath || '').trim();
    if (!original || original === '.' || original === './' || path.isAbsolute(original)) {
      throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    }
    let destAbs = files.resolveSafe(original);
    if (destAbs === files.root) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    if (isInside(path.resolve(trashDir), destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    if (files.isSecretPath && files.isSecretPath(destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    // Tabrakan nama: akhiran " (1)", " (2)", ... sebelum ekstensi berkas.
    // Keberadaan dicek dengan lstat supaya symlink menggantung pun
    // dihitung tabrakan, bukan ditimpa.
    const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
    if (exists(destAbs)) {
      const dir = path.dirname(destAbs);
      const base = path.basename(destAbs);
      const dot = meta.isDir ? -1 : base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      let n = 1;
      while (exists(path.join(dir, `${stem} (${n})${ext}`))) n++;
      destAbs = path.join(dir, `${stem} (${n})${ext}`);
    }
    // Verifikasi akhir sesudah akhiran tabrakan: tujuan tetap di jail,
    // bukan tong sampah, bukan lokasi rahasia.
    if (destAbs !== files.root && !destAbs.startsWith(files.root + path.sep)) {
      throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    }
    if (isInside(path.resolve(trashDir), destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    if (files.isSecretPath && files.isSecretPath(destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    movePath(payload, destAbs);
    rmrfSync(itemDir(id), { recursive: true, force: true });
    return { ok: true, path: path.relative(files.root, destAbs) };
  }

  function removePermanent(id) {
    if (!readMeta(id)) throw new Error('Isi tong sampah tidak ditemukan');
    rmrfSync(itemDir(id), { recursive: true, force: true });
    return { ok: true };
  }

  function empty() {
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { ids = []; }
    let removed = 0;
    for (const id of ids) {
      if (!ID_RE.test(id) || !readMeta(id)) continue;
      rmrfSync(itemDir(id), { recursive: true, force: true });
      removed++;
    }
    return { ok: true, removed };
  }

  return { trashDir, move, list, restore, removePermanent, empty, autoClean, RETENTION_MS };
}
module.exports = { createTrash };
