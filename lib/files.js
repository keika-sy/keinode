'use strict';
// File manager dengan "jail": semua path wajib tetap di dalam root.
// Pengecekan pakai realpath supaya symlink / ../ tidak bisa kabur dari jail.
const fs = require('fs');
const path = require('path');

const MAX_READ = 512 * 1024; // 512KB untuk editor teks

function createFiles(rootDir) {
  const root = fs.realpathSync(path.resolve(rootDir));

  // Resolusi path user -> path absolut yang aman. Throw kalau keluar jail.
  function resolveSafe(userPath = '') {
    const target = path.resolve(root, '.' + path.sep + String(userPath || ''));
    // Untuk path yang sudah ada, cek realpath-nya (menangkap symlink escape)
    let real = target;
    try { real = fs.realpathSync(target); }
    catch {
      // Belum ada (mkdir/write baru): cek realpath parent-nya
      const parentReal = fs.realpathSync(path.dirname(target));
      real = path.join(parentReal, path.basename(target));
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Path di luar root yang diizinkan');
    return real;
  }
  function toRelative(abs) { return path.relative(root, abs) || ''; }

  async function list(userPath = '') {
    const abs = resolveSafe(userPath);
    const entries = await fs.promises.readdir(abs, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
      const full = path.join(abs, e.name);
      let st = null;
      try { st = await fs.promises.stat(full); } catch {}
      out.push({
        name: e.name,
        path: toRelative(full),
        type: e.isDirectory() ? 'dir' : 'file',
        size: st ? st.size : null,
        mtime: st ? st.mtime.toISOString() : null,
      });
    }
    out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return { path: toRelative(abs), entries: out };
  }

  async function readText(userPath) {
    const abs = resolveSafe(userPath);
    const st = await fs.promises.stat(abs);
    if (!st.isFile()) throw new Error('Bukan file');
    if (st.size > MAX_READ) throw new Error('File terlalu besar untuk editor (maks 512KB)');
    return { path: toRelative(abs), content: await fs.promises.readFile(abs, 'utf8') };
  }

  async function writeText(userPath, content) {
    const abs = resolveSafe(userPath);
    if (Buffer.byteLength(String(content)) > MAX_READ) throw new Error('Konten terlalu besar (maks 512KB)');
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, String(content), 'utf8');
    return { path: toRelative(abs) };
  }

  async function mkdir(userPath) {
    const abs = resolveSafe(userPath);
    await fs.promises.mkdir(abs, { recursive: true });
    return { path: toRelative(abs) };
  }

  async function rename(from, to) {
    const a = resolveSafe(from); const b = resolveSafe(to);
    await fs.promises.rename(a, b);
    return { path: toRelative(b) };
  }

  async function remove(userPath) {
    const abs = resolveSafe(userPath);
    if (abs === root) throw new Error('Tidak boleh menghapus root');
    await fs.promises.rm(abs, { recursive: true, force: false });
    return { path: toRelative(abs) };
  }

  // Pencarian nama file/folder secara rekursif di dalam jail.
  // Aturan: kedalaman maks 6, hasil maks 200, lewati node_modules & .git,
  // symlink yang keluar jail dilewati (tidak diikuti & tidak dimasukkan hasil
  // bila target realpath-nya kabur). Pencocokan substring, case-insensitive.
  const SEARCH_SKIP = new Set(['node_modules', '.git']);
  async function search(query, userPath = '') {
    const q = String(query || '').trim().toLowerCase();
    if (!q) throw new Error('Query pencarian kosong');
    const startAbs = resolveSafe(userPath);
    const st0 = await fs.promises.stat(startAbs);
    if (!st0.isDirectory()) throw new Error('Path pencarian harus folder');
    const results = [];
    async function walk(dirAbs, depth) {
      if (results.length >= 200) return;
      let entries;
      try { entries = await fs.promises.readdir(dirAbs, { withFileTypes: true }); }
      catch { return; } // folder tidak bisa dibaca — lewati diam-diam
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (results.length >= 200) return;
        if (SEARCH_SKIP.has(e.name)) continue;
        const full = path.join(dirAbs, e.name);
        // Tentukan tipe + keamanan jail tanpa mengikuti symlink buta:
        // lstat untuk tipe; untuk symlink cek realpath targetnya tetap di jail.
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) {
          let real;
          try { real = fs.realpathSync(full); } catch { continue; }
          if (real !== root && !real.startsWith(root + path.sep)) continue; // kabur dari jail
          try { isDir = (await fs.promises.stat(full)).isDirectory(); } catch { continue; }
        }
        const rel = toRelative(full);
        if (e.name.toLowerCase().includes(q)) {
          let size = null;
          if (!isDir) { try { size = (await fs.promises.stat(full)).size; } catch {} }
          results.push({ path: rel, type: isDir ? 'dir' : 'file', size });
        }
        if (isDir && depth < 6) await walk(full, depth + 1);
      }
    }
    await walk(startAbs, 0);
    return { query: String(query), path: toRelative(startAbs), results, truncated: results.length >= 200 };
  }

  async function saveUpload(userDir, name, buffer) {
    if (!name || /[\/\\]/.test(name)) throw new Error('Nama file tidak valid');
    const abs = resolveSafe(path.join(userDir || '', name));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, buffer);
    return { path: toRelative(abs), size: buffer.length };
  }

  return { root, resolveSafe, list, readText, writeText, mkdir, rename, remove, search, saveUpload, MAX_READ };
}
module.exports = { createFiles };
