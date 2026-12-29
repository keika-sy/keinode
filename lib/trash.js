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
const { rmrfSync, rmrfAsync } = require('./compat');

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

// Salin pohon TANPA menyentuh asal, lalu verifikasi (temuan 34):
// struktur, ukuran berkas, dan target symlink tujuan harus sama
// dengan asal sebelum asal boleh dihapus. Cara lama menghapus anak
// asal sambil menyalin, jadi kegagalan di tengah meninggalkan asal
// separuh + tujuan separuh dan tidak ada salinan utuh.
function copyTree(src, dest) {
  const st = fs.lstatSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest);
    for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dest, name));
  } else if (st.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(src), dest);
  } else if (st.isFile()) {
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  } else {
    throw new Error('Jenis berkas khusus tidak dapat dipindahkan ke tong sampah');
  }
}
function verifyTree(src, dest) {
  const a = fs.lstatSync(src);
  const b = fs.lstatSync(dest);
  if (a.isDirectory() !== b.isDirectory() || a.isSymbolicLink() !== b.isSymbolicLink()) return false;
  if (a.isDirectory()) {
    const namesA = fs.readdirSync(src).sort();
    const namesB = fs.readdirSync(dest).sort();
    if (namesA.length !== namesB.length || namesA.some((n, i) => n !== namesB[i])) return false;
    return namesA.every((n) => verifyTree(path.join(src, n), path.join(dest, n)));
  }
  if (a.isSymbolicLink()) return fs.readlinkSync(src) === fs.readlinkSync(dest);
  if (a.size !== b.size) return false;
  // Hash isi: ukuran sama belum tentu isi sama (salinan terpotong
  // yang kebetulan seukuran tidak lolos). Dibaca per chunk 64 KB
  // (v0.47.1): berkas GB-an tidak dimuat utuh ke memori HP.
  const hash = (file) => {
    const h = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(64 * 1024);
      let n = 0;
      while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        h.update(buf.slice(0, n));
      }
    } finally { fs.closeSync(fd); }
    return h.digest('hex');
  };
  return hash(src) === hash(dest);
}
function movePath(src, dest) {
  try { fs.renameSync(src, dest); return; }
  catch (e) { if (e.code !== 'EXDEV') throw e; }
  // Beda filesystem: salin utuh -> verifikasi -> baru hapus asal.
  // Gagal salin/verifikasi = tujuan parsial dibuang, asal utuh.
  try {
    copyTree(src, dest);
    if (!verifyTree(src, dest)) throw new Error('Verifikasi salinan tong sampah gagal — berkas asal tidak diubah');
  } catch (e) {
    try { rmrfSync(dest, { recursive: true, force: true }); } catch { /* abaikan */ }
    throw e;
  }
  rmrfSync(src, { recursive: true, force: false });
}

// Keberadaan leksikal: payload tautan menggantung tetap ada
// sebagai tautan walau targetnya tidak (temuan 43).
function lexists(abs) { try { fs.lstatSync(abs); return true; } catch { return false; } }

function createTrash({ dataDir, files, protectedPaths = [], rootId = 'home' }) {
  const trashDir = path.join(dataDir, 'trash');
  const protectedAbs = protectedPaths.map((p) => path.resolve(p));

  function isInside(parent, abs) { return abs === parent || abs.startsWith(parent + path.sep); }
  // Pengguna terbatas (v0.38.0): item berkas titik sensitif tidak
  // tampil dan tidak dapat dipindah/dipulihkan/dihapus permanen.
  const sensitiveRel = (rel) => (files.isSensitiveRel ? files.isSensitiveRel(rel) : false);
  function assertNotSensitiveMeta(meta, opts) {
    if (opts && opts.restricted && meta && sensitiveRel(meta.originalPath)) {
      const err = new Error('Berkas titik sensitif disembunyikan untuk pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }
  // Folder di tong sampah yang MEMUAT berkas titik: nama asalnya
  // bersih, tetapi memulihkan/mengosongkan/menghapus permanen item
  // itu ikut menyentuh berkas titiknya — untuk pengguna terbatas
  // item semacam itu disembunyikan dan tidak dapat dioperasikan.
  function payloadHasDotDescendant(id) {
    if (!files.hasDotDescendant) return false;
    try { return files.hasDotDescendant(path.join(itemDir(id), 'payload')); }
    catch { return true; }
  }
  function assertNoDotPayload(id, opts) {
    if (opts && opts.restricted && payloadHasDotDescendant(id)) {
      const err = new Error('Folder ini memuat berkas titik sensitif dan tidak dapat diubah pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }
  function restrictedHidden(id, meta, opts) {
    return !!(opts && opts.restricted && meta
      && (sensitiveRel(meta.originalPath) || payloadHasDotDescendant(id)));
  }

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
      // Item lama tanpa rootId adalah milik Home; item root lain tidak
      // terlihat/tidak dapat dipulihkan dari root ini (v0.40.0).
      if ((meta.rootId || 'home') !== rootId) return null;
      return meta;
    } catch { return null; }
  }

  function autoClean(now = Date.now()) {
    let removed = 0;
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { return 0; }
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(itemDir(id), 'meta.json'), 'utf8')); } catch { meta = null; }
      const deletedAt = meta ? Date.parse(meta.deletedAt) : NaN;
      if (Number.isFinite(deletedAt) && now - deletedAt > RETENTION_MS) {
        try { rmrfSync(itemDir(id), { recursive: true, force: true }); removed++; } catch { /* abaikan */ }
      }
    }
    return removed;
  }

  // Pindahkan berkas/folder di dalam jail ke tong sampah.
  function move(userPath, opts) {
    if (files.assertNotSensitiveRel) files.assertNotSensitiveRel(userPath, opts);
    // Tautan masuk tong sampah sebagai tautan (temuan 43): target
    // tidak ikut berpindah, termasuk tautan menggantung/keluar
    // jail/ke config yang harus bisa dibersihkan.
    const abs = files.resolveLinkSafe ? files.resolveLinkSafe(userPath) : files.resolveSafe(userPath);
    if (abs === files.root) throw new Error('Folder utama KeiNode tidak dapat dihapus');
    let trashReal = path.resolve(trashDir);
    try { trashReal = files.canonicalize ? files.canonicalize(trashDir) : fs.realpathSync(trashDir); } catch { /* belum ada */ }
    if (isInside(trashReal, abs)) throw new Error('Isi tong sampah dikelola dari bagian Tong Sampah');
    // Folder (bukan symlink) yang berisi tong sampah tidak boleh
    // ikut berpindah; symlink yang menunjuk ke sana hanya tautan.
    let absLst = null;
    try { absLst = fs.lstatSync(abs); } catch { /* lstat di bawah melempar jujur */ }
    if ((!absLst || !absLst.isSymbolicLink()) && isInside(abs, trashReal)) throw new Error('Folder ini berisi tong sampah KeiNode dan tidak dapat dihapus dari Berkas');
    if (protectedAbs.includes(abs)) throw new Error('Berkas ini dilindungi dan tidak dapat dihapus dari Berkas');
    // Folder yang memuat berkas rahasia / subpohon config-data juga
    // ditolak: memindahkannya ke tong sampah ikut memindahkan rahasia.
    // Kandidat leksikal: symlink ke config lolos (hanya tautan yang
    // berpindah), config/data itu sendiri tetap ditolak.
    if (files.isProtectedLinkPath ? files.isProtectedLinkPath(abs) : (files.isSecretPath && files.isSecretPath(abs))) {
      const err = new Error('Berkas ini dilindungi dan tidak dapat dihapus dari Berkas');
      err.statusCode = 403;
      throw err;
    }
    if (files.assertNotSensitive) files.assertNotSensitive(abs, opts);
    if (files.assertNoDotDescendants) files.assertNoDotDescendants(abs, opts);
    const st = fs.lstatSync(abs); // throw jujur bila tidak ada
    const isDir = st.isDirectory();
    const size = dirSize(abs);
    const id = Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
    const dir = itemDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const meta = {
      id,
      originalPath: path.relative(files.root, abs),
      rootId,
      name: path.basename(abs),
      deletedAt: new Date().toISOString(),
      size,
      isDir,
      symlink: st.isSymbolicLink(),
    };
    try {
      movePath(abs, path.join(dir, 'payload'));
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    } catch (e) {
      // Gagal di tengah (temuan 34): payload TIDAK PERNAH dibuang
      // selama ia mungkin satu-satunya salinan utuh.
      const payload = path.join(dir, 'payload');
      if (lexists(payload) && !lexists(abs)) {
        // Asal sudah berpindah utuh: kembalikan.
        try { movePath(payload, abs); } catch { /* payload tetap di tong sampah */ }
      }
      if (lexists(payload)) {
        // Payload masih ada (asal parsial / pengembalian gagal):
        // simpan meta supaya item tetap terlihat & bisa dipulihkan,
        // jangan hapus foldernya.
        try { fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8'); } catch { /* abaikan */ }
        const err = new Error('Pemindahan ke tong sampah gagal di tengah — salinan berkas dipertahankan di Tong Sampah agar tidak hilang');
        err.statusCode = 500;
        throw err;
      }
      try { rmrfSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
      throw e;
    }
    return { ok: true, path: meta.originalPath, trashId: id };
  }

  function list(opts) {
    autoClean();
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { ids = []; }
    const items = [];
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      const meta = readMeta(id);
      if (!meta) continue;
      if (restrictedHidden(id, meta, opts)) continue;
      items.push({
        id: meta.id, name: meta.name, originalPath: meta.originalPath, rootId: meta.rootId || 'home',
        deletedAt: meta.deletedAt, size: meta.size, isDir: !!meta.isDir, symlink: !!meta.symlink,
      });
    }
    items.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
    return { items, totalSize: items.reduce((s, i) => s + (i.size || 0), 0), retentionDays: 30 };
  }

  function restore(id, opts) {
    const meta = readMeta(id);
    assertNotSensitiveMeta(meta, opts);
    if (!meta) throw new Error('Isi tong sampah tidak ditemukan');
    const payload = path.join(itemDir(id), 'payload');
    if (!lexists(payload)) throw new Error('Isi tong sampah tidak ditemukan');
    assertNoDotPayload(id, opts);
    // Meta rusak/dimanipulasi tidak boleh memulihkan ke luar jail:
    // originalPath kosong / '.' / absolut / akar jail ditolak tegas.
    const original = String(meta.originalPath || '').trim();
    if (!original || original === '.' || original === './' || path.isAbsolute(original)) {
      throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    }
    // Tujuan leksikal (temuan 43): nama asal yang kini diduduki
    // symlink (termasuk menggantung/keluar jail) adalah tabrakan
    // ber-akhiran di bawah, bukan penimpaan target tautan itu.
    let destAbs = files.resolveLinkSafe ? files.resolveLinkSafe(original) : files.resolveSafe(original);
    if (destAbs === files.root) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    let trashReal = path.resolve(trashDir);
    try { trashReal = files.canonicalize ? files.canonicalize(trashDir) : fs.realpathSync(trashDir); } catch { /* belum ada */ }
    if (isInside(trashReal, destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    if (files.isProtectedLinkPath ? files.isProtectedLinkPath(destAbs) : (files.isSecretPath && files.isSecretPath(destAbs))) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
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
    if (isInside(trashReal, destAbs)) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    if (files.isProtectedLinkPath ? files.isProtectedLinkPath(destAbs) : (files.isSecretPath && files.isSecretPath(destAbs))) throw new Error('Lokasi asal tidak aman untuk dipulihkan');
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    movePath(payload, destAbs);
    rmrfSync(itemDir(id), { recursive: true, force: true });
    return { ok: true, path: path.relative(files.root, destAbs) };
  }

  function removePermanent(id, opts) {
    assertNotSensitiveMeta(readMeta(id), opts);
    assertNoDotPayload(id, opts);
    if (!readMeta(id)) throw new Error('Isi tong sampah tidak ditemukan');
    rmrfSync(itemDir(id), { recursive: true, force: true });
    return { ok: true };
  }

  // Versi async untuk jalur HTTP (temuan 30): menghapus pohon besar
  // tidak membekukan event loop panel.
  async function removePermanentAsync(id, opts) {
    assertNotSensitiveMeta(readMeta(id), opts);
    assertNoDotPayload(id, opts);
    if (!readMeta(id)) throw new Error('Isi tong sampah tidak ditemukan');
    await rmrfAsync(itemDir(id), { recursive: true, force: true });
    return { ok: true };
  }
  async function emptyAsync(opts) {
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { ids = []; }
    let removed = 0;
    for (const id of ids) {
      if (!ID_RE.test(id) || !readMeta(id)) continue;
      if (restrictedHidden(id, readMeta(id), opts)) continue;
      await rmrfAsync(itemDir(id), { recursive: true, force: true });
      removed++;
    }
    return { ok: true, removed };
  }
  function empty(opts) {
    let ids = [];
    try { ids = fs.readdirSync(trashDir); } catch { ids = []; }
    let removed = 0;
    for (const id of ids) {
      if (!ID_RE.test(id) || !readMeta(id)) continue;
      if (restrictedHidden(id, readMeta(id), opts)) continue;
      rmrfSync(itemDir(id), { recursive: true, force: true });
      removed++;
    }
    return { ok: true, removed };
  }

  return { trashDir, move, list, restore, removePermanent, removePermanentAsync, empty, emptyAsync, autoClean, RETENTION_MS };
}
module.exports = { createTrash, _movePath: movePath, _copyTree: copyTree, _verifyTree: verifyTree };
