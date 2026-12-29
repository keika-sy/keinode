'use strict';
// Galeri foto + video + audio — kategori adalah FOLDER hasil pindai
// terbatas di penyimpanan bersama Android ($HOME/storage/shared):
// folder tingkat atas + subfolder DCIM/Pictures/Movies/Music/Download.
// Tiap kategori hanya berisi media LANGSUNG di folder itu (bukan
// rekursif), jadi DCIM/Camera tidak menelan album lain dan panel tidak
// perlu me-render ratusan item dari semua folder sekaligus.
//
// PENTING soal jail: storage/shared adalah symlink yang realpath-nya
// menunjuk KE LUAR jail root ($HOME), jadi endpoint galeri punya
// daftar izinnya SENDIRI (isPathAllowed + pola folder kandidat di
// sini) dan jail file manager umum TIDAK dilonggarkan. Symlink yang
// keluar dari storage/shared selalu ditolak.
const fs = require('fs');
const path = require('path');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
// Video galeri (v0.38.0): format yang dapat diputar browser langsung.
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov']);
// Audio galeri (v0.38.0): format yang dapat diputar browser langsung.
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.ogg', '.wav', '.flac']);
const MEDIA_EXT = new Set([...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT]);
// Plafon jujur pemutaran lewat panel: di atas ini unduh saja.
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
// Batas pindai kategori (v0.40.0): cukup untuk folder media HP biasa,
// tetapi folder raksasa/aneh tidak bisa membuat panel tersendat.
const MAX_SCAN_FOLDERS = 160; // folder kandidat yang dihitung isinya
const MAX_SCAN_ENTRIES = 30000; // total entri direktori yang dibaca saat pindai
const MAX_FOLDER_ITEMS = 5000; // media langsung yang didaftar per folder
const MEDIA_PARENTS = ['DCIM', 'Pictures', 'Movies', 'Music', 'Download'];
// Urutan bawaan chip: folder kamera dulu (yang paling sering dibuka),
// lalu folder media standar, sisanya menurut jumlah media.
const FOLDER_PRIORITY = [
  'DCIM/Camera', 'DCIM/Screenshots', 'Pictures/Screenshots', 'Pictures',
  'Movies', 'Music', 'Download', 'DCIM',
];
// Kompatibilitas ?root=<index> lama (v0.38-v0.39) -> folder baru.
const LEGACY_ROOTS = ['DCIM/Camera', 'Pictures', 'DCIM/Screenshots', 'Music'];
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
};

function kindOf(name) {
  const ext = path.extname(name).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}
function inside(base, abs) {
  return abs === base || abs.startsWith(base + path.sep);
}
// Folder kandidat sah: '' (akar shared), satu segmen (tingkat atas),
// atau dua segmen dengan induk folder media standar. Segmen titik
// (.thumbnails dsb.) dan pemisah asing ditolak.
function isCandidateRel(rel) {
  if (rel === '') return true;
  if (typeof rel !== 'string' || rel.includes('\\') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  if (parts.length > 2) return false;
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) return false;
  if (parts.length === 2 && !MEDIA_PARENTS.includes(parts[0])) return false;
  return true;
}

function createGallery(jailRoot, opts = {}) {
  const isSecretPath = typeof opts.isSecretPath === 'function' ? opts.isSecretPath : () => false;
  const sharedLink = path.join(jailRoot, 'storage', 'shared');

  function sharedReal() {
    try {
      const real = fs.realpathSync(sharedLink);
      return fs.statSync(real).isDirectory() ? real : null;
    } catch { return null; }
  }
  // Helper bersama endpoint galeri: path absolut boleh diakses bila di
  // dalam jail root ATAU di dalam storage/shared yang ter-resolve.
  // Pemeriksaan folder kandidat + berkas langsung ada di resolveView.
  function isPathAllowed(abs) {
    if (inside(jailRoot, abs)) return true;
    const shared = sharedReal();
    return !!shared && inside(shared, abs);
  }
  // Resolusi folder kandidat -> path real di dalam shared, atau null.
  function resolveFolder(rel) {
    if (!isCandidateRel(rel)) return null;
    const shared = sharedReal();
    if (!shared) return null;
    let real;
    try { real = fs.realpathSync(rel ? path.join(shared, ...rel.split('/')) : shared); }
    catch { return null; }
    if (!inside(shared, real)) return null;
    try { if (!fs.statSync(real).isDirectory()) return null; } catch { return null; }
    if (isSecretPath(real)) return null;
    return { rel, real, shared };
  }

  // Hitung media LANGSUNG di satu folder (tanpa stat berkas biasa:
  // cukup ekstensi; symlink diverifikasi targetnya tetap di shared).
  async function countFolder(folder, budget) {
    const counts = { image: 0, video: 0, audio: 0 };
    let entries;
    try { entries = await fs.promises.readdir(folder.real, { withFileTypes: true }); }
    catch { return counts; }
    for (const e of entries) {
      if (budget.entries <= 0) { budget.truncated = true; break; }
      budget.entries -= 1;
      const kind = kindOf(e.name);
      if (!kind || e.name.startsWith('.')) continue;
      if (e.isSymbolicLink()) {
        let real;
        try { real = fs.realpathSync(path.join(folder.real, e.name)); } catch { continue; }
        if (!inside(folder.shared, real) || isSecretPath(real)) continue;
        try { if (!fs.statSync(real).isFile()) continue; } catch { continue; }
      } else if (!e.isFile()) continue;
      if (isSecretPath(path.join(folder.real, e.name))) continue;
      counts[kind] += 1;
    }
    return counts;
  }

  // Pindai kategori: folder tingkat atas shared + subfolder folder
  // media standar. Hanya folder berisi media langsung yang tampil.
  async function scanFolders() {
    const shared = sharedReal();
    if (!shared) return { folders: [], truncated: false, scannedFolders: 0 };
    const budget = { entries: MAX_SCAN_ENTRIES, truncated: false };
    const candidates = new Map(); // rel -> {rel, real, shared}
    const seenReal = new Set();
    const addCandidate = (rel) => {
      if (candidates.has(rel)) return;
      if (candidates.size >= MAX_SCAN_FOLDERS) { budget.truncated = true; return; }
      const folder = resolveFolder(rel);
      if (!folder || seenReal.has(folder.real)) return;
      seenReal.add(folder.real);
      candidates.set(rel, folder);
    };
    const childDirs = async (rel) => {
      const folder = resolveFolder(rel);
      if (!folder) return [];
      let entries;
      try { entries = await fs.promises.readdir(folder.real, { withFileTypes: true }); }
      catch { return []; }
      const names = [];
      for (const e of entries) {
        if (budget.entries <= 0) { budget.truncated = true; break; }
        budget.entries -= 1;
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory() || e.isSymbolicLink()) names.push(e.name);
      }
      return names.sort((a, b) => a.localeCompare(b));
    };

    addCandidate('');
    const top = await childDirs('');
    for (const name of top) addCandidate(name);
    for (const parent of MEDIA_PARENTS) {
      if (!top.includes(parent)) continue;
      for (const name of await childDirs(parent)) addCandidate(parent + '/' + name);
    }

    const list = [...candidates.values()];
    const folders = [];
    // Hitung per kelompok kecil supaya folder besar tidak antre serial.
    for (let i = 0; i < list.length; i += 8) {
      const batch = list.slice(i, i + 8);
      const counted = await Promise.all(batch.map((f) => countFolder(f, budget)));
      batch.forEach((f, j) => {
        const counts = counted[j];
        const total = counts.image + counts.video + counts.audio;
        if (!total) return;
        folders.push({
          id: f.rel,
          name: f.rel ? f.rel.split('/').pop() : 'Penyimpanan bersama',
          path: f.rel || '.',
          total,
          counts,
        });
      });
    }
    // Nama tampilan: awali induk bila nama daunnya kembar
    // (mis. DCIM/Screenshots vs Pictures/Screenshots).
    const nameUse = {};
    folders.forEach((f) => { nameUse[f.name] = (nameUse[f.name] || 0) + 1; });
    folders.forEach((f) => {
      f.label = nameUse[f.name] > 1 && f.id.includes('/') ? f.id : f.name;
    });
    folders.sort((a, b) => {
      const pa = FOLDER_PRIORITY.indexOf(a.id);
      const pb = FOLDER_PRIORITY.indexOf(b.id);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      return b.total - a.total || a.path.localeCompare(b.path);
    });
    return { folders, truncated: budget.truncated, scannedFolders: list.length };
  }

  // Isi satu folder kategori: media langsung saja, sortir mtime desc,
  // pagination limit/offset sesudah sortir.
  async function listFolder(folder, limit, offset) {
    let entries;
    try { entries = await fs.promises.readdir(folder.real, { withFileTypes: true }); }
    catch { return { total: 0, items: [], truncated: false }; }
    const media = [];
    let truncated = false;
    for (const e of entries) {
      const kind = kindOf(e.name);
      if (!kind || e.name.startsWith('.')) continue;
      if (media.length >= MAX_FOLDER_ITEMS) { truncated = true; break; }
      media.push({ entry: e, kind });
    }
    const items = [];
    for (let i = 0; i < media.length; i += 32) {
      const batch = media.slice(i, i + 32);
      const statted = await Promise.all(batch.map(async ({ entry, kind }) => {
        const full = path.join(folder.real, entry.name);
        if (entry.isSymbolicLink()) {
          let real;
          try { real = fs.realpathSync(full); } catch { return null; }
          if (!inside(folder.shared, real)) return null;
        } else if (!entry.isFile()) return null;
        if (isSecretPath(full)) return null;
        try {
          const st = await fs.promises.stat(full);
          if (!st.isFile()) return null;
          return {
            path: entry.name, name: entry.name, size: st.size,
            mtime: st.mtime.toISOString(), kind, folder: folder.rel,
          };
        } catch { return null; /* berkas hilang di tengah scan */ }
      }));
      statted.forEach((it) => { if (it) items.push(it); });
    }
    items.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
    return { total: items.length, items: items.slice(offset, offset + limit), truncated };
  }

  // ?folder=<id hasil pindai> memilih kategori; tanpa folder pakai
  // kategori pertama. includeFolders=1 menyertakan hasil pindai
  // (muat awal/ganti buka galeri); halaman berikutnya tidak memindai
  // ulang semua folder — itulah penghemat lag-nya.
  async function list(opts = {}) {
    let folderId = opts.folder != null && opts.folder !== '' ? String(opts.folder)
      : (opts.root != null && opts.root !== '' ? LEGACY_ROOTS[Number(opts.root)] : null);
    const wantFolders = opts.includeFolders === true || opts.includeFolders === '1' || folderId == null;
    const scan = wantFolders ? await scanFolders() : null;
    if (folderId == null) folderId = scan && scan.folders.length ? scan.folders[0].id : null;
    const limit = Math.min(200, Math.max(1, parseInt(opts.limit, 10) || 60));
    const offset = Math.max(0, parseInt(opts.offset, 10) || 0);
    const base = {
      folders: scan ? scan.folders : undefined,
      truncated: scan ? scan.truncated : false,
      scannedFolders: scan ? scan.scannedFolders : undefined,
    };
    const folder = folderId != null ? resolveFolder(folderId) : null;
    if (!folder) return { ...base, folder: null, total: 0, items: [] };
    const page = await listFolder(folder, limit, offset);
    const meta = scan ? scan.folders.find((f) => f.id === folderId) : null;
    return {
      ...base,
      folder: meta || { id: folderId, name: folderId.split('/').pop() || 'Penyimpanan bersama', path: folderId || '.', total: page.total },
      total: page.total,
      items: page.items,
      truncated: base.truncated || page.truncated,
    };
  }

  // Resolusi aman endpoint view: folder kategori + nama berkas langsung
  // di dalamnya (tanpa subpath). Mengembalikan path real terverifikasi.
  function resolveView(folderId, relPath) {
    const rel = LEGACY_ROOTS[Number(folderId)] != null && /^\d+$/.test(String(folderId))
      ? LEGACY_ROOTS[Number(folderId)] : String(folderId == null ? '' : folderId);
    const folder = resolveFolder(rel);
    if (!folder) throw new Error('Folder galeri tidak tersedia');
    const name = String(relPath || '');
    if (!name || name.includes('/') || name.includes('\\') || name.includes('\0') || name.startsWith('.')) {
      throw new Error('Berkas tidak ditemukan');
    }
    let real;
    try { real = fs.realpathSync(path.join(folder.real, name)); }
    catch { throw new Error('Berkas tidak ditemukan'); }
    if (!inside(folder.shared, real)) throw new Error('Lokasi berada di luar folder galeri');
    // Berkas harus langsung di folder kategori ini (symlink ke folder
    // lain di shared pun ditolak supaya kategori tetap jujur).
    if (path.dirname(real) !== folder.real && !inside(folder.real, real)) {
      throw new Error('Lokasi berada di luar folder galeri');
    }
    if (isSecretPath(real)) throw new Error('Berkas ini dilindungi');
    if (!MEDIA_EXT.has(path.extname(real).toLowerCase())) throw new Error('Bukan berkas foto, video, atau audio');
    // Folder bernama *.jpg bukan media: error generik yang sama,
    // bukan EISDIR mentah dari unlink/view (v0.47.1).
    let st = null;
    try { st = fs.statSync(real); } catch { /* hilang */ }
    if (!st || !st.isFile()) throw new Error('Berkas tidak ditemukan');
    return real;
  }

  // Hapus permanen media galeri (v0.44.5, pilihan pemilik): validasi
  // persis resolveView (folder kandidat + nama langsung + jail shared +
  // bukan rahasia + ekstensi media), lalu unlink. Symlink dihapus
  // tautannya saja, targetnya tidak ikut hilang.
  async function removeFile(folderId, relPath) {
    const real = resolveView(folderId, relPath);
    const rel = LEGACY_ROOTS[Number(folderId)] != null && /^\d+$/.test(String(folderId))
      ? LEGACY_ROOTS[Number(folderId)] : String(folderId == null ? '' : folderId);
    const folder = resolveFolder(rel);
    const entry = path.join(folder.real, String(relPath || ''));
    const lst = await fs.promises.lstat(entry);
    await fs.promises.unlink(lst.isSymbolicLink() ? entry : real);
    return { ok: true, deleted: String(relPath || '') };
  }

  return {
    list, scanFolders, resolveView, removeFile, isPathAllowed,
    MIME, VIDEO_EXT, AUDIO_EXT, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES,
    MAX_SCAN_FOLDERS, MAX_SCAN_ENTRIES, MAX_FOLDER_ITEMS,
  };
}
module.exports = { createGallery };
