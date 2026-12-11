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
    // Untuk path yang sudah ada, cek realpath-nya (menangkap symlink escape).
    // Untuk path baru yang parent-nya pun belum ada (create/write bersarang),
    // naik ke ancestor terdekat yang ada, realpath ancestor itu, lalu tempel
    // sisa segmennya — symlink di ancestor tetap tertangkap.
    let real;
    try { real = fs.realpathSync(target); }
    catch {
      const rest = [];
      let cur = target;
      for (;;) {
        const parent = path.dirname(cur);
        if (parent === cur) throw new Error('Lokasi berada di luar folder KeiNode');
        rest.unshift(path.basename(cur));
        cur = parent;
        try { real = path.join(fs.realpathSync(cur), ...rest); break; }
        catch { /* ancestor ini juga belum ada — naik lagi */ }
      }
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Lokasi berada di luar folder KeiNode');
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
    if (!st.isFile()) throw new Error('Bukan berkas');
    if (st.size > MAX_READ) throw new Error('Berkas terlalu besar untuk editor (maksimal 512 KB)');
    // size + mtimeMs dipakai editor untuk deteksi konflik simpan (v0.16.0).
    return { path: toRelative(abs), content: await fs.promises.readFile(abs, 'utf8'), size: st.size, mtimeMs: st.mtimeMs };
  }

  // Buat berkas teks kosong secara EKSKLUSIF ('wx'): path yang sudah ada
  // ditolak 409 dan isinya tidak pernah ditimpa. Folder parent dibuat di
  // dalam jail bila belum ada.
  async function createText(userPath) {
    if (!String(userPath || '').trim()) throw new Error('Nama berkas kosong');
    const abs = resolveSafe(userPath);
    if (abs === root) throw new Error('Nama berkas tidak valid');
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    let fh;
    try { fh = await fs.promises.open(abs, 'wx'); }
    catch (e) {
      if (e.code === 'EEXIST') { const err = new Error('Berkas sudah ada — tidak ditimpa'); err.statusCode = 409; throw err; }
      throw e;
    }
    await fh.close();
    const st = await fs.promises.stat(abs);
    return { path: toRelative(abs), content: '', size: st.size, mtimeMs: st.mtimeMs };
  }

  // expectedMtimeMs opsional (editor): bila berkas di disk berubah sejak
  // dibuka, simpan ditolak 409 supaya perubahan lain tidak tertimpa diam-
  // diam. Pemanggil lama tanpa expectedMtimeMs berperilaku seperti dulu.
  async function writeText(userPath, content, expectedMtimeMs) {
    const abs = resolveSafe(userPath);
    if (Buffer.byteLength(String(content)) > MAX_READ) throw new Error('Isi berkas terlalu besar (maksimal 512 KB)');
    if (expectedMtimeMs != null) {
      let st = null;
      try { st = await fs.promises.stat(abs); } catch { /* hilang dari disk */ }
      if (!st || !st.isFile() || st.mtimeMs !== Number(expectedMtimeMs)) {
        const err = new Error('Berkas berubah sejak dibuka — simpan ditolak agar perubahan lain tidak tertimpa');
        err.statusCode = 409;
        throw err;
      }
    }
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, String(content), 'utf8');
    const st = await fs.promises.stat(abs);
    return { path: toRelative(abs), size: st.size, mtimeMs: st.mtimeMs };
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
    if (abs === root) throw new Error('Folder utama KeiNode tidak dapat dihapus');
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
    if (!q) throw new Error('Kata kunci pencarian kosong');
    const startAbs = resolveSafe(userPath);
    const st0 = await fs.promises.stat(startAbs);
    if (!st0.isDirectory()) throw new Error('Lokasi pencarian harus berupa folder');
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

  // Pencarian ISI berkas teks (v0.19.0): substring case-insensitive
  // (bukan regex) secara rekursif dari folder yang dibuka. Hanya berkas
  // teks yang dikenal ekstensinya, maksimal 512 KB per berkas, berkas
  // biner (byte NUL) dilewati, folder node_modules/.git/data/trash tidak
  // dimasuki, symlink tidak diikuti. Plafon jujur: berkas dipindai,
  // total kecocokan, kecocokan per berkas, dan anggaran waktu — hasil
  // melaporkan scanned/skipped/truncated apa adanya.
  const CONTENT_SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'trash']);
  const CONTENT_EXTS = new Set([
    'txt', 'md', 'markdown', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json',
    'html', 'htm', 'css', 'py', 'sh', 'bash', 'zsh', 'yml', 'yaml', 'toml',
    'ini', 'cfg', 'conf', 'env', 'xml', 'svg', 'csv', 'log', 'php', 'rb',
    'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp', 'sql', 'gitignore',
  ]);
  const CONTENT_NAMES = new Set(['dockerfile', 'makefile', '.env', '.gitignore', 'license', 'readme']);
  async function searchContent(query, userPath = '') {
    const q = String(query || '').trim();
    if (!q) throw new Error('Kata kunci pencarian kosong');
    if (q.length > 200) throw new Error('Kata kunci pencarian terlalu panjang (maksimal 200 karakter)');
    const needle = q.toLowerCase();
    const startAbs = resolveSafe(userPath);
    const st0 = await fs.promises.stat(startAbs);
    if (!st0.isDirectory()) throw new Error('Lokasi pencarian harus berupa folder');
    const MAX_SCANNED = 2000;
    const MAX_MATCHES = 200;
    const MAX_PER_FILE = 20;
    const deadline = Date.now() + 10000;
    const matches = [];
    let scanned = 0;
    let skipped = 0;
    let truncated = false;

    async function scanFile(full) {
      let st;
      try { st = await fs.promises.stat(full); } catch { skipped++; return; }
      if (st.size > MAX_READ) { skipped++; return; }
      let buf;
      try { buf = await fs.promises.readFile(full); } catch { skipped++; return; }
      if (buf.includes(0)) { skipped++; return; } // biner
      scanned++;
      const lines = buf.toString('utf8').split('\n');
      let perFile = 0;
      for (let i = 0; i < lines.length; i++) {
        const idx = lines[i].toLowerCase().indexOf(needle);
        if (idx === -1) continue;
        if (matches.length >= MAX_MATCHES || perFile >= MAX_PER_FILE) { truncated = true; break; }
        const raw = lines[i].trim();
        const snippet = raw.length > 200
          ? raw.slice(Math.max(0, Math.min(idx - 60, raw.length - 200)), Math.max(0, Math.min(idx - 60, raw.length - 200)) + 200)
          : raw;
        matches.push({ path: toRelative(full), line: i + 1, snippet });
        perFile++;
      }
    }

    async function walk(dirAbs, depth) {
      if (truncated && matches.length >= MAX_MATCHES) return;
      if (Date.now() > deadline) { truncated = true; return; }
      let entries;
      try { entries = await fs.promises.readdir(dirAbs, { withFileTypes: true }); }
      catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (Date.now() > deadline) { truncated = true; return; }
        if (e.isSymbolicLink()) { skipped++; continue; }
        const full = path.join(dirAbs, e.name);
        if (e.isDirectory()) {
          if (CONTENT_SKIP_DIRS.has(e.name)) continue;
          if (depth < 8) await walk(full, depth + 1);
          continue;
        }
        if (!e.isFile()) continue;
        const lower = e.name.toLowerCase();
        const ext = lower.includes('.') ? lower.split('.').pop() : '';
        if (!CONTENT_EXTS.has(ext) && !CONTENT_NAMES.has(lower) && !lower.startsWith('.env.')) continue;
        if (scanned + skipped >= MAX_SCANNED) { truncated = true; return; }
        await scanFile(full);
        if (matches.length >= MAX_MATCHES) { truncated = true; return; }
      }
    }
    await walk(startAbs, 0);
    return { query: q, path: toRelative(startAbs), matches, scanned, skipped, truncated };
  }

  async function saveUpload(userDir, name, buffer) {
    if (!name || /[\/\\]/.test(name)) throw new Error('Nama berkas tidak valid');
    const abs = resolveSafe(path.join(userDir || '', name));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, buffer);
    return { path: toRelative(abs), size: buffer.length };
  }

  return { root, resolveSafe, list, readText, createText, writeText, mkdir, rename, remove, search, searchContent, saveUpload, MAX_READ };
}
module.exports = { createFiles };
