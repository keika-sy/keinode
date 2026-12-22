'use strict';
// File manager dengan "jail": semua path wajib tetap di dalam root.
// Pengecekan pakai realpath supaya symlink / ../ tidak bisa kabur dari jail.
const fs = require('fs');
const path = require('path');
const { rmrfAsync, tempPathFor } = require('./compat');

const MAX_READ = 512 * 1024; // 512KB untuk editor teks

function createFiles(rootDir, opts = {}) {
  const root = fs.realpathSync(path.resolve(rootDir));
  const crypto = require('crypto');

  // --- Penjaga berkas rahasia (satu helper untuk semua jalur Berkas) ---
  // canonicalize: realpath bila ada; bila belum ada, realpath ancestor
  // terdekat + sisa segmen; symlink menggantung (dangling) diikuti manual
  // ke targetnya supaya target di luar jail / di config tetap tertangkap.
  function canonicalize(target, depth = 0) {
    if (depth > 40) throw new Error('Lokasi berada di luar folder KeiNode');
    const abs = path.resolve(target);
    try { return fs.realpathSync(abs); } catch { /* belum ada / dangling */ }
    let lst = null;
    try { lst = fs.lstatSync(abs); } catch { /* benar-benar belum ada */ }
    if (lst && lst.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(abs);
      return canonicalize(path.resolve(path.dirname(abs), linkTarget), depth + 1);
    }
    const parent = path.dirname(abs);
    if (parent === abs) return abs;
    return path.join(canonicalize(parent, depth + 1), path.basename(abs));
  }
  const secretFiles = (opts.secretPaths && opts.secretPaths.length
    ? opts.secretPaths
    : (opts.configDir ? [path.join(opts.configDir, 'auth.json'), path.join(opts.configDir, 'tunnel.json')] : [])
  ).map((f) => { try { return canonicalize(f); } catch { return path.resolve(f); } });
  const protectedDirs = [opts.configDir, opts.dataDir].filter(Boolean)
    .map((d) => { try { return canonicalize(d); } catch { return path.resolve(d); } });
  const insideOrEq = (base, abs) => abs === base || abs.startsWith(base + path.sep);
  // Di dalam subpohon config/data (termasuk config/data itu sendiri).
  function isInProtectedSubtree(abs) {
    let real;
    try { real = canonicalize(abs); } catch { real = path.resolve(String(abs || '')); }
    return protectedDirs.some((d) => insideOrEq(d, real))
      || secretFiles.some((f) => insideOrEq(f, real));
  }
  // isSecretPath: berkas rahasia itu sendiri, apa pun di subpohon
  // config/data, ATAU folder yang MEMUAT berkas rahasia (memindah/
  // mengarsipkan folder itu ikut memindahkan rahasianya).
  function isSecretPath(abs) {
    let real;
    try { real = canonicalize(abs); } catch { real = path.resolve(String(abs || '')); }
    if (isInProtectedSubtree(real)) return true;
    return secretFiles.some((f) => insideOrEq(real, f));
  }
  function assertNotSecret(abs) {
    if (isSecretPath(abs)) {
      const err = new Error('Berkas ini dilindungi dan tidak dapat diakses dari Berkas');
      err.statusCode = 403;
      throw err;
    }
  }

  // --- Berkas titik sensitif untuk pengguna terbatas (v0.38.0) ---
  // Audit tamu langsung menemukan akun terbatas filesWrite bisa
  // membuka .ssh, riwayat shell, dan konfigurasi titik lain di folder
  // utama. Untuk non-pemilik (opts.restricted), SEMUA segmen path yang
  // diawali titik (.ssh, .gnupg, .config, .env, .bash_history, .git,
  // dst.) disembunyikan dari daftar/pencarian dan ditolak server-side
  // untuk baca/tulis/hapus/unggah/ekstrak/kompres — termasuk lewat
  // symlink bernama biasa yang menunjuk ke sana (segmen realpath ikut
  // diperiksa). Pemilik tidak berubah sama sekali; izin filesRead/
  // filesWrite untuk berkas biasa tetap seperti sebelumnya.
  function isSensitiveRel(rel) {
    return String(rel || '').split(/[\\/]+/).some((seg) => seg.length > 1 && seg.startsWith('.'));
  }
  function isSensitivePath(abs) {
    let real;
    try { real = canonicalize(abs); } catch { real = path.resolve(String(abs || '')); }
    if (real !== root && !real.startsWith(root + path.sep)) return false;
    return isSensitiveRel(path.relative(root, real));
  }
  function assertNotSensitive(abs, opts) {
    if (opts && opts.restricted && isSensitivePath(abs)) {
      const err = new Error('Berkas titik sensitif disembunyikan untuk pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }
  // Varian leksikal untuk kandidat resolveLinkSafe (hapus/ganti nama
  // tautan): segmen path yang diminta pengguna ikut diperiksa walau
  // target tautannya belum ada.
  function assertNotSensitiveRel(rel, opts) {
    if (opts && opts.restricted && isSensitiveRel(rel)) {
      const err = new Error('Berkas titik sensitif disembunyikan untuk pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }
  // Folder biasa yang MEMUAT berkas titik di dalamnya: mengganti
  // nama/menghapus/memindahkan folder itu ikut memindahkan atau
  // menghancurkan berkas titiknya, walau nama foldernya sendiri
  // bersih. Untuk pengguna terbatas operasi semacam itu ditolak.
  // Pindai terbatas (plafon entri); melewati plafon / folder tak
  // terbaca = dianggap memuat (fail-closed). Symlink tidak diikuti:
  // memindah folder hanya memindah tautannya, target tidak tersentuh.
  const DOT_SCAN_MAX_ENTRIES = 20000;
  function hasDotDescendant(abs) {
    let lst;
    try { lst = fs.lstatSync(abs); } catch { return false; }
    if (!lst.isDirectory()) return false;
    let scanned = 0;
    const stack = [abs];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
      catch { return true; }
      for (const e of entries) {
        if (++scanned > DOT_SCAN_MAX_ENTRIES) return true;
        if (e.name.length > 1 && e.name.startsWith('.')) return true;
        if (e.isDirectory()) stack.push(path.join(dir, e.name));
      }
    }
    return false;
  }
  function assertNoDotDescendants(abs, opts) {
    if (opts && opts.restricted && hasDotDescendant(abs)) {
      const err = new Error('Folder ini memuat berkas titik sensitif dan tidak dapat diubah pengguna terbatas');
      err.statusCode = 403;
      throw err;
    }
  }

  // Resolusi path user -> path absolut yang aman. Throw kalau keluar jail.
  // canonicalize mengikuti symlink yang sudah ada MAUPUN symlink
  // menggantung (target belum ada): menulis lewat symlink menggantung
  // yang menunjuk keluar jail ditolak, bukan diam-diam kabur.
  function resolveSafe(userPath = '') {
    const target = path.resolve(root, '.' + path.sep + String(userPath || ''));
    const real = canonicalize(target);
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Lokasi berada di luar folder KeiNode');
    return real;
  }
  function toRelative(abs) { return path.relative(root, abs) || ''; }

  // --- Operasi atas tautan itu sendiri (temuan 43) ---
  // resolveSafe mengikuti symlink komponen terakhir ke targetnya —
  // benar untuk baca/tulis/unduh, SALAH untuk hapus/ganti-nama/tong
  // sampah: yang harus berpindah/hilang adalah tautannya, bukan
  // targetnya (termasuk tautan menggantung / menunjuk keluar jail /
  // ke config, yang justru harus bisa dibersihkan dari Berkas).
  // resolveLinkSafe mengkanonikkan rantai folder induk saja (induk
  // symlink yang kabur dari jail tetap ditolak) dan membiarkan
  // komponen terakhir apa adanya.
  function resolveLinkSafe(userPath = '') {
    const target = path.resolve(root, '.' + path.sep + String(userPath || ''));
    if (target === root) return root;
    const parentReal = canonicalize(path.dirname(target));
    const candidate = path.join(parentReal, path.basename(target));
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
      throw new Error('Lokasi berada di luar folder KeiNode');
    }
    return candidate;
  }
  // Penjaga rahasia untuk kandidat leksikal resolveLinkSafe: kandidat
  // di dalam subpohon config/data, atau folder (bukan symlink) yang
  // memuatnya, ditolak. Symlink yang MENUNJUK ke config tidak
  // ditolak — mengoperasikan tautannya tidak menyentuh rahasia.
  function isProtectedLinkPath(candidate) {
    if (protectedDirs.some((d) => insideOrEq(d, candidate))) return true;
    if (secretFiles.some((f) => insideOrEq(f, candidate))) return true;
    let lst = null;
    try { lst = fs.lstatSync(candidate); } catch { /* belum ada */ }
    if (lst && lst.isSymbolicLink()) return false;
    return protectedDirs.some((d) => insideOrEq(candidate, d))
      || secretFiles.some((f) => insideOrEq(candidate, f));
  }
  function assertNotSecretLink(candidate) {
    if (isProtectedLinkPath(candidate)) {
      const err = new Error('Berkas ini dilindungi dan tidak dapat diakses dari Berkas');
      err.statusCode = 403;
      throw err;
    }
  }

  async function list(userPath = '', opts) {
    assertNotSensitiveRel(userPath, opts);
    const abs = resolveSafe(userPath);
    assertNotSensitive(abs, opts);
    if (isInProtectedSubtree(abs)) assertNotSecret(abs);
    const entries = await fs.promises.readdir(abs, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
      // Pengguna terbatas: entri titik (dan tautan ke sana) tidak tampil.
      if (opts && opts.restricted && (e.name.startsWith('.') || isSensitivePath(path.join(abs, e.name)))) continue;
      // Pengguna terbatas di akar: entri config/data KeiNode (termasuk
      // tautan ke sana) tidak tampil sama sekali.
      if (opts && opts.restricted && abs === root && isInProtectedSubtree(path.join(abs, e.name))) continue;
      const full = path.join(abs, e.name);
      let st = null;
      try { st = await fs.promises.stat(full); } catch {}
      // Symlink ditandai apa adanya (temuan 43): tipe mengikuti
      // target (folder tautan bisa dibuka), tetapi UI tahu ini
      // tautan dan hapus/ganti-nama mengoperasikan tautannya.
      // Tautan menggantung tetap tampil sebagai berkas bertanda.
      out.push({
        name: e.name,
        path: toRelative(full),
        type: (st ? st.isDirectory() : e.isDirectory()) ? 'dir' : 'file',
        symlink: e.isSymbolicLink(),
        size: st ? st.size : null,
        mtime: st ? st.mtime.toISOString() : null,
      });
    }
    out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return { path: toRelative(abs), entries: out };
  }

  async function readText(userPath, opts) {
    assertNotSensitiveRel(userPath, opts);
    const abs = resolveSafe(userPath);
    assertNotSecret(abs);
    assertNotSensitive(abs, opts);
    const st = await fs.promises.stat(abs);
    if (!st.isFile()) throw new Error('Bukan berkas');
    if (st.size > MAX_READ) throw new Error('Berkas terlalu besar untuk editor (maksimal 512 KB)');
    // size + mtimeMs dipakai editor untuk deteksi konflik simpan (v0.16.0).
    return { path: toRelative(abs), content: await fs.promises.readFile(abs, 'utf8'), size: st.size, mtimeMs: st.mtimeMs };
  }

  // Buat berkas teks kosong secara EKSKLUSIF ('wx'): path yang sudah ada
  // ditolak 409 dan isinya tidak pernah ditimpa. Folder parent dibuat di
  // dalam jail bila belum ada.
  async function createText(userPath, opts) {
    if (!String(userPath || '').trim()) throw new Error('Nama berkas kosong');
    assertNotSensitiveRel(userPath, opts);
    const abs = resolveSafe(userPath);
    assertNotSecret(abs);
    assertNotSensitive(abs, opts);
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
  // Tulis atomik (tmp di folder sama + rename) dan diserialkan per path
  // di dalam proses: dua simpan bersamaan dengan mtime harapan yang sama
  // tidak bisa dua-duanya lolos — yang kedua melihat mtime baru -> 409.
  const writeLocks = new Map();
  function withWriteLock(key, fn) {
    const prev = writeLocks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const settled = run.then(() => {}, () => {});
    writeLocks.set(key, settled);
    // Pangkas entri selesai (temuan 45): peta hanya memuat tulisan
    // yang sedang berjalan/berantre, bukan satu janji per path selamanya.
    settled.then(() => { if (writeLocks.get(key) === settled) writeLocks.delete(key); });
    return run;
  }
  async function writeText(userPath, content, expectedMtimeMs, opts) {
    if (typeof content !== 'string') throw new Error('Isi berkas harus berupa teks');
    assertNotSensitiveRel(userPath, opts);
    const abs = resolveSafe(userPath);
    assertNotSecret(abs);
    assertNotSensitive(abs, opts);
    if (Buffer.byteLength(content) > MAX_READ) throw new Error('Isi berkas terlalu besar (maksimal 512 KB)');
    return withWriteLock(abs, async () => {
      const checkMtime = async () => {
        if (expectedMtimeMs == null) return;
        let st = null;
        try { st = await fs.promises.stat(abs); } catch { /* hilang dari disk */ }
        if (!st || !st.isFile() || st.mtimeMs !== Number(expectedMtimeMs)) {
          const err = new Error('Berkas berubah sejak dibuka — simpan ditolak agar perubahan lain tidak tertimpa');
          err.statusCode = 409;
          throw err;
        }
      };
      await checkMtime();
      await fs.promises.mkdir(path.dirname(abs), { recursive: true });
      const tmp = path.join(path.dirname(abs), `.keinode-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
      try {
        let prevMode = null;
        try { prevMode = (await fs.promises.stat(abs)).mode & 0o777; } catch { /* berkas baru */ }
        const fh = await fs.promises.open(tmp, 'wx', 0o600);
        try { await fh.writeFile(content, 'utf8'); await fh.sync(); } finally { await fh.close(); }
        if (prevMode != null) { try { await fs.promises.chmod(tmp, prevMode); } catch { /* abaikan */ } }
        await checkMtime(); // cek ulang tepat sebelum rename
        await fs.promises.rename(tmp, abs);
      } catch (e) {
        try { await fs.promises.unlink(tmp); } catch { /* sudah berpindah/hilang */ }
        throw e;
      }
      let st = await fs.promises.stat(abs);
      // Token mtime wajib berubah sesudah simpan ber-mtime-harapan, walau
      // simpan terjadi di milidetik yang sama dengan mtime lama — kalau
      // tidak, simpan bersamaan kedua bisa lolos dengan token lama.
      if (expectedMtimeMs != null && st.mtimeMs <= Number(expectedMtimeMs)) {
        const bumped = new Date(Number(expectedMtimeMs) + 2);
        try { await fs.promises.utimes(abs, bumped, bumped); st = await fs.promises.stat(abs); } catch { /* abaikan */ }
      }
      return { path: toRelative(abs), size: st.size, mtimeMs: st.mtimeMs };
    });
  }

  async function mkdir(userPath, opts) {
    assertNotSensitiveRel(userPath, opts);
    const abs = resolveSafe(userPath);
    assertNotSecret(abs);
    assertNotSensitive(abs, opts);
    await fs.promises.mkdir(abs, { recursive: true });
    return { path: toRelative(abs) };
  }

  async function rename(from, to, opts) {
    assertNotSensitiveRel(from, opts);
    assertNotSensitiveRel(to, opts);
    // Tautan diganti namanya sendiri, bukan targetnya (temuan 43);
    // folder induk kedua sisi tetap wajib di dalam jail.
    const a = resolveLinkSafe(from); const b = resolveLinkSafe(to);
    // Akar jail dan lokasi terlindungi tidak dapat diganti nama,
    // dan tidak ada yang boleh diganti nama MENJADI akar/terlindungi.
    if (a === root) throw new Error('Folder utama KeiNode tidak dapat diganti nama');
    if (b === root) throw new Error('Nama tujuan tidak valid');
    assertNotSecretLink(a);
    assertNotSecretLink(b);
    assertNotSensitive(a, opts);
    assertNotSensitive(b, opts);
    assertNoDotDescendants(a, opts);
    if (a === b) return { path: toRelative(b) };
    // Folder tidak dapat dipindah ke dalam dirinya sendiri (symlink
    // dikecualikan: memindah tautan ke "dalam" targetnya mustahil
    // secara leksikal dan rename fs yang memutuskan).
    let aLst = null;
    try { aLst = await fs.promises.lstat(a); } catch { /* rename akan melempar jujur */ }
    if (aLst && aLst.isDirectory() && b.startsWith(a + path.sep)) {
      throw new Error('Folder tidak dapat dipindah ke dalam dirinya sendiri');
    }
    // Tujuan yang sudah ada (termasuk symlink menggantung) tidak ditimpa
    // diam-diam.
    let destExists = true;
    try { await fs.promises.lstat(b); } catch { destExists = false; }
    if (destExists) {
      const err = new Error('Tujuan sudah ada — ganti nama ditolak agar tidak menimpa berkas lain');
      err.statusCode = 409;
      throw err;
    }
    await fs.promises.rename(a, b);
    return { path: toRelative(b) };
  }

  async function remove(userPath, opts) {
    assertNotSensitiveRel(userPath, opts);
    // Hapus tautan = hapus tautannya saja (temuan 43), termasuk
    // tautan menggantung/keluar jail/ke config; rmrfAsync tidak
    // mengikuti symlink.
    const abs = resolveLinkSafe(userPath);
    if (abs === root) throw new Error('Folder utama KeiNode tidak dapat dihapus');
    assertNotSecretLink(abs);
    assertNotSensitive(abs, opts);
    assertNoDotDescendants(abs, opts);
    // Async (temuan 30): menghapus pohon besar lewat HTTP tidak
    // membekukan event loop panel.
    await rmrfAsync(abs, { recursive: true, force: false });
    return { path: toRelative(abs) };
  }

  // Pencarian nama file/folder secara rekursif di dalam jail.
  // Aturan: kedalaman maks 6, hasil maks 200, lewati node_modules & .git,
  // symlink yang keluar jail dilewati (tidak diikuti & tidak dimasukkan hasil
  // bila target realpath-nya kabur). Pencocokan substring, case-insensitive.
  const SEARCH_SKIP = new Set(['node_modules', '.git']);
  async function search(query, userPath = '', opts) {
    assertNotSensitiveRel(userPath, opts);
    const q = String(query || '').trim().toLowerCase();
    if (!q) throw new Error('Kata kunci pencarian kosong');
    const startAbs = resolveSafe(userPath);
    assertNotSensitive(startAbs, opts);
    const st0 = await fs.promises.stat(startAbs);
    if (!st0.isDirectory()) throw new Error('Lokasi pencarian harus berupa folder');
    if (isInProtectedSubtree(startAbs)) assertNotSecret(startAbs);
    const results = [];
    // Siklus symlink (a/b -> a, banyak tautan ke folder sama) tidak boleh
    // meledak eksponensial: tiap folder real hanya dimasuki sekali, plus
    // anggaran entri + waktu dengan flag truncated yang jujur.
    const visitedDirs = new Set();
    let scannedEntries = 0;
    let truncatedFlag = false;
    const deadline = Date.now() + 10000;
    const MAX_ENTRIES_SCANNED = 20000;
    async function walk(dirAbs, depth) {
      if (results.length >= 200 || truncatedFlag) return;
      let realDir;
      try { realDir = fs.realpathSync(dirAbs); } catch { return; }
      if (visitedDirs.has(realDir)) { truncatedFlag = true; return; }
      visitedDirs.add(realDir);
      let entries;
      try { entries = await fs.promises.readdir(dirAbs, { withFileTypes: true }); }
      catch { return; } // folder tidak bisa dibaca — lewati diam-diam
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (results.length >= 200) return;
        if (++scannedEntries > MAX_ENTRIES_SCANNED || Date.now() > deadline) { truncatedFlag = true; return; }
        if (SEARCH_SKIP.has(e.name)) continue;
        if (opts && opts.restricted && e.name.startsWith('.')) continue;
        const full = path.join(dirAbs, e.name);
        // Tentukan tipe + keamanan jail tanpa mengikuti symlink buta:
        // lstat untuk tipe; untuk symlink cek realpath targetnya tetap di jail.
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) {
          let real;
          try { real = fs.realpathSync(full); } catch { continue; }
          if (real !== root && !real.startsWith(root + path.sep)) continue; // kabur dari jail
          if (isInProtectedSubtree(real)) continue; // tautan ke config/data
          if (opts && opts.restricted && isSensitivePath(real)) continue; // tautan ke berkas titik
          try { isDir = (await fs.promises.stat(full)).isDirectory(); } catch { continue; }
        } else if (isInProtectedSubtree(full)) {
          continue; // config/data tidak pernah muncul di hasil pencarian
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
    return { query: String(query), path: toRelative(startAbs), results, truncated: results.length >= 200 || truncatedFlag };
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
  async function searchContent(query, userPath = '', opts) {
    assertNotSensitiveRel(userPath, opts);
    const q = String(query || '').trim();
    if (!q) throw new Error('Kata kunci pencarian kosong');
    if (q.length > 200) throw new Error('Kata kunci pencarian terlalu panjang (maksimal 200 karakter)');
    const needle = q.toLowerCase();
    const startAbs = resolveSafe(userPath);
    assertNotSensitive(startAbs, opts);
    if (isInProtectedSubtree(startAbs)) assertNotSecret(startAbs);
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
        if (opts && opts.restricted && e.name.startsWith('.')) { skipped++; continue; }
        if (e.isSymbolicLink()) { skipped++; continue; }
        const full = path.join(dirAbs, e.name);
        // Berkas rahasia + subpohon config/data tidak pernah dipindai —
        // cuplikan isi auth.json/tunnel.json tidak boleh bocor lewat grep.
        if (isInProtectedSubtree(full)) { skipped++; continue; }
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

  async function saveUpload(userDir, name, buffer, opts) {
    assertNotSensitiveRel(path.join(userDir || '', String(name || '')), opts);
    if (!name || /[\/\\]/.test(name)) throw new Error('Nama berkas tidak valid');
    if (!Buffer.isBuffer(buffer)) throw new Error('Data unggahan tidak valid');
    const abs = resolveSafe(path.join(userDir || '', name));
    assertNotSecret(abs);
    assertNotSensitive(abs, opts);
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    // Temp acak O_EXCL + rename (temuan 44): menulis langsung ke
    // tujuan mengikuti symlink yang ditanam di nama itu; temp+rename
    // mengganti symlink-nya, bukan targetnya. Jail/rahasia dicek
    // ulang tepat sebelum rename.
    const tmp = tempPathFor(abs, 'upload');
    try {
      const fh = await fs.promises.open(tmp, 'wx', 0o600);
      try { await fh.writeFile(buffer); await fh.sync(); } finally { await fh.close(); }
      const rechecked = resolveSafe(path.join(userDir || '', name));
      assertNotSecret(rechecked);
      assertNotSensitive(rechecked, opts);
      if (rechecked !== abs) throw new Error('Lokasi unggahan berubah selama penulisan — unggahan dibatalkan');
      await fs.promises.rename(tmp, abs);
    } catch (e) {
      try { await fs.promises.unlink(tmp); } catch { /* sudah berpindah/hilang */ }
      throw e;
    }
    return { path: toRelative(abs), size: buffer.length };
  }

  return { root, resolveSafe, resolveLinkSafe, list, readText, createText, writeText, mkdir, rename, remove, search, searchContent, saveUpload, MAX_READ, isSecretPath, isInProtectedSubtree, assertNotSecret, isProtectedLinkPath, assertNotSecretLink, canonicalize, isSensitiveRel, isSensitivePath, assertNotSensitive, assertNotSensitiveRel, hasDotDescendant, assertNoDotDescendants, _writeLockCount: () => writeLocks.size };
}
module.exports = { createFiles };
