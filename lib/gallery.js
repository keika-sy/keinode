'use strict';
// Galeri foto + video + audio — memindai folder media standar Android di dalam struktur
// Termux ($HOME/storage/shared/...). PENTING soal jail: storage/shared
// adalah symlink yang realpath-nya menunjuk KE LUAR jail root ($HOME),
// jadi endpoint galeri punya daftar root izinya SENDIRI (helper
// isPathAllowed di sini) dan jail file manager umum TIDAK dilonggarkan.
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
const MAX_DEPTH = 3;
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
};

// Definisi root galeri: path relatif terhadap jail root (di HP = $HOME).
const ROOT_DEFS = [
  { name: 'Kamera', rel: path.join('storage', 'shared', 'DCIM', 'Camera') },
  { name: 'Pictures', rel: path.join('storage', 'shared', 'Pictures') },
  { name: 'Screenshots', rel: path.join('storage', 'shared', 'DCIM', 'Screenshots') },
  { name: 'Music', rel: path.join('storage', 'shared', 'Music') },
];

function createGallery(jailRoot, opts = {}) {
  const isSecretPath = typeof opts.isSecretPath === 'function' ? opts.isSecretPath : () => false;
  // Resolusi root galeri (ikuti symlink storage) — null bila tidak ada.
  function resolvedRoots() {
    return ROOT_DEFS.map((def, index) => {
      let real = null;
      try { real = fs.realpathSync(path.join(jailRoot, def.rel)); } catch { real = null; }
      let exists = false;
      if (real) { try { exists = fs.statSync(real).isDirectory(); } catch { exists = false; } }
      return { index, name: def.name, path: def.rel.split(path.sep).join('/'), exists, real: exists ? real : null };
    });
  }

  // Helper bersama endpoint galeri: path absolut boleh diakses bila berada
  // di dalam jail root ATAU di dalam salah satu root galeri yang ter-resolve.
  function isPathAllowed(abs) {
    const inside = (base) => abs === base || abs.startsWith(base + path.sep);
    if (inside(jailRoot)) return true;
    return resolvedRoots().some((r) => r.real && inside(r.real));
  }

  async function collect(rootReal) {
    const items = [];
    async function walk(dir, relBase, depth) {
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
      catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        const rel = relBase ? relBase + '/' + e.name : e.name;
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) {
          // Hanya ikuti symlink yang targetnya tetap di dalam root galeri ini.
          let real;
          try { real = fs.realpathSync(full); } catch { continue; }
          if (real !== rootReal && !real.startsWith(rootReal + path.sep)) continue;
          try { isDir = (await fs.promises.stat(full)).isDirectory(); } catch { continue; }
        }
        if (isDir) {
          if (depth < MAX_DEPTH) await walk(full, rel, depth + 1);
        } else if (MEDIA_EXT.has(path.extname(e.name).toLowerCase()) && !isSecretPath(full)) {
          try {
            const st = await fs.promises.stat(full);
            items.push({ path: rel, name: e.name, size: st.size, mtime: st.mtime.toISOString(), kind: VIDEO_EXT.has(path.extname(e.name).toLowerCase()) ? 'video' : AUDIO_EXT.has(path.extname(e.name).toLowerCase()) ? 'audio' : 'image' });
          } catch { /* file hilang di tengah scan — lewati */ }
        }
      }
    }
    await walk(rootReal, '', 0);
    items.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
    return items;
  }

  // Daftar foto + video + audio: ?root=<index> memilih root; tanpa root pakai root pertama
  // yang ada. Pagination limit/offset diterapkan SETELAH sortir mtime desc.
  async function list(opts = {}) {
    const roots = resolvedRoots();
    const pub = roots.map(({ index, name, path: p, exists }) => ({ index, name, path: p, exists }));
    let idx = opts.root != null && opts.root !== '' ? Number(opts.root) : null;
    if (idx == null || !roots[idx]) {
      const first = roots.find((r) => r.exists);
      idx = first ? first.index : 0;
    }
    const chosen = roots[idx];
    if (!chosen || !chosen.exists) return { roots: pub, root: idx, total: 0, items: [] };
    const all = await collect(chosen.real);
    const limit = Math.min(200, Math.max(1, parseInt(opts.limit, 10) || 60));
    const offset = Math.max(0, parseInt(opts.offset, 10) || 0);
    const items = all.slice(offset, offset + limit).map((it) => ({ ...it, root: idx }));
    return { roots: pub, root: idx, total: all.length, items };
  }

  // Resolusi aman untuk endpoint view: root index + path relatif di dalamnya.
  // Mengembalikan path absolut real yang SUDAH lolos isPathAllowed, atau throw.
  function resolveView(rootIdx, relPath) {
    const roots = resolvedRoots();
    const r = roots[Number(rootIdx)];
    if (!r || !r.exists) throw new Error('Folder galeri tidak tersedia');
    const target = path.resolve(r.real, '.' + path.sep + String(relPath || ''));
    let real;
    try { real = fs.realpathSync(target); } catch { throw new Error('Berkas tidak ditemukan'); }
    if (!isPathAllowed(real)) throw new Error('Lokasi berada di luar folder KeiNode');
    if (real !== r.real && !real.startsWith(r.real + path.sep)) throw new Error('Lokasi berada di luar folder galeri');
    if (isSecretPath(real)) throw new Error('Berkas ini dilindungi');
    if (!MEDIA_EXT.has(path.extname(real).toLowerCase())) throw new Error('Bukan berkas foto, video, atau audio');
    return real;
  }

  return { list, resolveView, isPathAllowed, resolvedRoots, MIME, VIDEO_EXT, AUDIO_EXT, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES };
}
module.exports = { createGallery };
