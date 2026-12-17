'use strict';
// Backup Lengkap & Restore (v0.10.0).
//
// Backup = satu file ZIP (ditulis lib/zip.js, metode STORE) berisi:
//   keinode-backup.json  — manifest {app, version, createdAt, contents}
//   config/...           — SELURUH config, TERMASUK auth.json (hash
//                          password). Ini backup pribadi pemilik: UI wajib
//                          memperingatkan isinya sensitif.
//   data/...             — seluruh data (proses, jadwal, catatan, riwayat,
//                          insiden, shares, ...)
// Yang SENGAJA tidak ikut dibackup (artefak runtime / turunan):
//   data/backups/**       — backup otomatis tidak mem-backup dirinya sendiri
//   data/trash/**         — tong sampah Berkas (v0.19.0) tidak ikut backup
//                           agar tidak membengkak; restore pun tidak menyentuhnya
//   data/databases/mariadb|postgresql/** — data mentah mesin database
//                           (v0.23.0): berkas hidup tidak konsisten bila
//                           disalin apa adanya + besar. Yang ikut adalah
//                           dump SQL data/databases/dumps/** yang
//                           disegarkan server sebelum backup dibuat;
//                           pemulihan dump manual, restore tidak
//                           menghapus data database yang sedang hidup.
//   data/pre-restore-*/** — snapshot restore lama
//   data/keinode.log, data/keinode.pid — log & pid proses berjalan
//   file *.tmp            — sisa tulis atomik
//
// Restore: ZIP dibaca lib/zipread.js (nama entri tervalidasi anti
// zip-slip), manifest wajib app==='KeiNode', isi diekstrak ke folder
// staging, lalu kondisi config/data SAAT INI disnapshot dulu ke
// data/pre-restore-<ts>/ sebelum isinya diganti — restore yang buruk
// tetap bisa dipulihkan manual dari snapshot itu. Setelah restore,
// server wajib restart (respons mengatakannya terus terang).
const fs = require('fs');
const path = require('path');
const { createZip } = require('./zip');
const { readZip } = require('./zipread');
const crypto = require('crypto');
const { rmrfSync, tempPathFor } = require('./compat');

const MANIFEST_NAME = 'keinode-backup.json';
const BACKUP_FILE_RE = /^keinode-backup-[\w.-]+\.zip$/;
const RETENTION = 7;

// Cap waktu lokal untuk nama file: YYYYMMDD-HHmm[ss] (bisa diurutkan).
function fileStamp(d = new Date(), seconds = true) {
  const p = (n) => String(n).padStart(2, '0');
  const base = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return seconds ? `${base}${p(d.getSeconds())}` : base;
}

function createBackup({ configDir, dataDir, version }) {
  const backupsDir = path.join(dataDir, 'backups');

  // Apakah path relatif-di-data (pakai '/') termasuk yang dikecualikan?
  function dataExcluded(rel) {
    const top = rel.split('/')[0];
    if (top === 'backups' || top === 'trash' || top.startsWith('pre-restore-') || top.startsWith('.staging-')) return true;
    // Data mentah mesin database + socket/pid/log-nya tidak ikut;
    // dump SQL di databases/dumps/ tetap ikut.
    if (rel.startsWith('databases/mariadb/') || rel.startsWith('databases/postgresql/')) return true;
    if (/^databases\/[^/]+\.(sock|pid|log)$/.test(rel)) return true;
    if (rel === 'keinode.log' || rel === 'keinode.pid') return true;
    return rel.endsWith('.tmp');
  }
  function configExcluded(rel) { return rel.endsWith('.tmp'); }

  // Kumpulkan entri file dari satu direktori basis secara rekursif.
  // prefix: 'config' | 'data'. Mengembalikan [{name, filePath}].
  function collect(baseDir, prefix, skipped) {
    const out = [];
    function walk(dir, relBase) {
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); }
      catch {
        // Folder tak terbaca dilaporkan (temuan 29), bukan diam-diam
        // hilang dari backup. Folder basis yang memang belum ada
        // bukan "dilewati".
        if (relBase) skipped.unreadable++;
        return;
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      let visible = 0;
      for (const e of list) {
        const rel = relBase ? relBase + '/' + e.name : e.name;
        const excluded = prefix === 'data' ? dataExcluded(rel) : configExcluded(rel);
        if (excluded) continue;
        visible++;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, rel);
        else if (e.isFile()) {
          // Berkas tak terbaca dicek sekarang supaya dilaporkan,
          // bukan meledak di tengah perakitan ZIP.
          try { fs.accessSync(full, fs.constants.R_OK); out.push({ name: prefix + '/' + rel, filePath: full }); }
          catch { skipped.unreadable++; }
        }
        else if (e.isSymbolicLink()) skipped.symlink++;
        else skipped.special++;
      }
      // Folder kosong tidak menghasilkan entri ZIP — dilaporkan
      // supaya pemilik tahu struktur itu tidak ikut pulih.
      if (relBase && visible === 0) skipped.emptyDir++;
    }
    walk(baseDir, '');
    return out;
  }
  function skippedTotal(skipped) {
    return skipped.symlink + skipped.emptyDir + skipped.unreadable + skipped.special;
  }

  // Rakit Buffer ZIP backup lengkap (manifest + config + data).
  function buildZipDetailed() {
    const skipped = { symlink: 0, emptyDir: 0, unreadable: 0, special: 0 };
    const entries = [...collect(configDir, 'config', skipped), ...collect(dataDir, 'data', skipped)];
    skipped.total = skippedTotal(skipped);
    const manifest = {
      app: 'KeiNode',
      version: version || 'unknown',
      createdAt: new Date().toISOString(),
      contents: entries.map((e) => e.name),
      skipped,
    };
    const buffer = createZip([{ name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') }, ...entries]);
    return { buffer, skipped, fileCount: entries.length };
  }
  function buildZipBuffer() { return buildZipDetailed().buffer; }

  // Tulis ZIP backup ke file tujuan (atomik: temp acak lalu rename).
  // Mengembalikan { path, skipped, fileCount } — laporan yang
  // dilewati (temuan 29) diteruskan pemanggil ke UI/log.
  function writeBackupZip(destPath) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const detailed = buildZipDetailed();
    const tmp = tempPathFor(destPath);
    fs.writeFileSync(tmp, detailed.buffer, { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, destPath);
    return { path: destPath, skipped: detailed.skipped, fileCount: detailed.fileCount };
  }

  // Salin direktori secara rekursif; skip(rel) opsional untuk
  // pengecualian — rel adalah path relatif dari akar salinan ('a/b.txt'),
  // bukan cuma nama daun, supaya aturan subpohon bisa ditegakkan persis.
  function copyDir(src, dest, skip, relBase = '') {
    let list;
    try { list = fs.readdirSync(src, { withFileTypes: true }); } catch { return; }
    fs.mkdirSync(dest, { recursive: true });
    for (const e of list) {
      const rel = relBase ? relBase + '/' + e.name : e.name;
      if (skip && skip(rel)) continue;
      const s2 = path.join(src, e.name);
      const d = path.join(dest, e.name);
      if (e.isDirectory()) copyDir(s2, d, skip, rel);
      else if (e.isFile()) fs.copyFileSync(s2, d);
      // symlink tidak pernah disalin (targetnya bisa ke mana saja)
    }
  }

  // Aturan pengecualian restore untuk isi data/ dari backup: artefak
  // runtime & data mentah database tidak pernah ditimpa dari backup,
  // sama seperti aturan saat backup dibuat (dataExcluded).
  function restoreDataExcluded(rel) {
    if (rel === 'databases/mariadb' || rel === 'databases/postgresql') return true;
    return dataExcluded(rel);
  }

  // Kosongkan isi direktori (direktorinya sendiri tetap), kecuali nama
  // yang lolos filter keep(name) === true.
  function clearDir(dir, keep) {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (keep && keep(e.name)) continue;
      rmrfSync(path.join(dir, e.name), { recursive: true, force: true });
    }
  }

  // --- Validasi + pratinjau restore (v0.32.0, audit temuan 6) ---
  // Backup Lengkap setara kredensial root: isinya hash password
  // pemilik/pengguna, secret 2FA, token tunnel/API, kode plugin.
  // Memulihkannya mengganti akun pemilik itu sendiri, jadi alurnya:
  // pratinjau isi dulu (preview, tanpa menyentuh apa pun), lalu
  // password pemilik dimasukkan ulang di rute restore (lib/auth.js
  // reauthOwner) sebelum restore() dipanggil.
  //
  // Format hash wajib persis bentuk yang ditulis lib/auth.js:
  // salt 16 byte heksa (32 karakter), hash scrypt 64 byte heksa
  // (128 karakter). Backup dengan salt/hash asal-asalan ditolak di
  // pratinjau maupun restore — akun hasil restore tidak boleh jadi
  // akun yang tidak bisa diverifikasi / mudah ditebak.
  const SALT_RE = /^[0-9a-f]{32}$/;
  const HASH_RE = /^[0-9a-f]{128}$/;
  function validateAuthData(authData) {
    const bad = () => { throw new Error('Backup rusak: config/auth.json tidak valid (format akun/hash tidak dikenal)'); };
    if (!authData || typeof authData !== 'object' || Array.isArray(authData)) bad();
    if (typeof authData.username !== 'string' || !authData.username.trim()
      || authData.username.trim().length > 128) bad();
    if (typeof authData.salt !== 'string' || !SALT_RE.test(authData.salt)) bad();
    if (typeof authData.hash !== 'string' || !HASH_RE.test(authData.hash)) bad();
    if (authData.totpSecret !== undefined
      && (typeof authData.totpSecret !== 'string' || !/^[A-Z2-7]+={0,6}$/.test(authData.totpSecret))) bad();
    if (authData.users !== undefined) {
      if (!Array.isArray(authData.users) || authData.users.length > 20) bad();
      const seen = new Set([authData.username.trim().toLowerCase()]);
      for (const u of authData.users) {
        if (!u || typeof u !== 'object' || Array.isArray(u)
          || typeof u.username !== 'string' || !u.username.trim()
          || typeof u.salt !== 'string' || !SALT_RE.test(u.salt)
          || typeof u.hash !== 'string' || !HASH_RE.test(u.hash)
          || (u.permissions !== undefined
            && (!u.permissions || typeof u.permissions !== 'object' || Array.isArray(u.permissions)))) bad();
        const key = u.username.trim().toLowerCase();
        if (seen.has(key)) bad();
        seen.add(key);
      }
    }
    return authData;
  }

  // Baca + validasi ZIP backup TANPA menyentuh config/data saat ini.
  // Dipakai preview() dan restore() supaya yang dipratinjau persis
  // yang akan diterapkan (validasi yang sama, bukan dua jalur).
  function parseBackup(buf) {
    // Plafon restore lebih rendah dari plafon zipread umum: seluruh isi
    // dibaca ke memori, jadi total terdekompresi dibatasi 512 MB.
    const entries = readZip(buf, { maxTotalUncompressed: 512 * 1024 * 1024, maxEntries: 10000 });
    const manifestEntry = entries.find((e) => e.name === MANIFEST_NAME && !e.isDir);
    if (!manifestEntry) throw new Error('Berkas ini bukan backup KeiNode');
    let manifest;
    try { manifest = JSON.parse(manifestEntry.data.toString('utf8')); }
    catch { throw new Error('Backup rusak'); }
    if (!manifest || manifest.app !== 'KeiNode') throw new Error('Backup ini bukan dari KeiNode');

    // Backup yang memuat config/ WAJIB memuat config/auth.json yang
    // valid — config kosong/tanpa akun tidak boleh menghapus akun yang
    // sedang hidup. Divalidasi dari entri ZIP sebelum apa pun disentuh.
    const hasConfig = entries.some((e) => e.name === 'config/' || e.name.startsWith('config/'));
    let authData = null;
    if (hasConfig) {
      const authEntry = entries.find((e) => e.name === 'config/auth.json' && !e.isDir);
      if (!authEntry) throw new Error('Backup tidak berisi akun (config/auth.json) — restore ditolak agar akun saat ini tidak hilang');
      try { authData = JSON.parse(authEntry.data.toString('utf8')); }
      catch { throw new Error('Backup rusak: config/auth.json tidak dapat dibaca'); }
      validateAuthData(authData);
    }
    const hasData = entries.some((e) => e.name === 'data/' || e.name.startsWith('data/'));
    if (!hasConfig && !hasData) throw new Error('Backup tidak berisi pengaturan atau data KeiNode');
    return { entries, manifest, authData, hasConfig, hasData };
  }

  // Pratinjau isi backup untuk ditampilkan SEBELUM pemilik memutuskan:
  // versi/tanggal manifest, akun pemilik yang akan berlaku sesudah
  // restore, jumlah + ukuran config/data, daftar entri (dibatasi),
  // dan peringatan jujur. Hash/secret TIDAK pernah ikut keluar.
  function preview(buf) {
    const { entries, manifest, authData, hasConfig, hasData } = parseBackup(buf);
    const files = entries.filter((e) => !e.isDir && e.name !== MANIFEST_NAME);
    const sum = (prefix) => files
      .filter((e) => e.name.startsWith(prefix))
      .reduce((acc, e) => ({ count: acc.count + 1, bytes: acc.bytes + e.data.length }), { count: 0, bytes: 0 });
    const config = sum('config/');
    const data = sum('data/');
    const other = files.filter((e) => !e.name.startsWith('config/') && !e.name.startsWith('data/'));
    const MAX_LISTED = 200;
    return {
      ok: true,
      version: typeof manifest.version === 'string' ? manifest.version : null,
      createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : null,
      ownerUsername: authData ? authData.username : null,
      limitedUsers: authData && Array.isArray(authData.users) ? authData.users.length : 0,
      hasConfig,
      hasData,
      configFiles: config.count,
      configBytes: config.bytes,
      dataFiles: data.count,
      dataBytes: data.bytes,
      totalFiles: files.length,
      totalBytes: files.reduce((acc, e) => acc + e.data.length, 0),
      ignoredFiles: other.length,
      entries: files.slice(0, MAX_LISTED).map((e) => ({ name: e.name, size: e.data.length })),
      entriesTruncated: files.length > MAX_LISTED,
      warning: 'Backup Lengkap setara kredensial root KeiNode: memulihkannya mengganti akun pemilik, secret 2FA, token, dan kode plugin dengan isi backup ini.',
    };
  }

  // --- Restore -------------------------------------------------------------
  // buf: Buffer ZIP yang diunggah. Melempar Error untuk semua penolakan.
  // Pemanggil (rute server) wajib sudah memverifikasi password pemilik
  // ulang + menampilkan preview() ke pemilik sebelum memanggil ini.
  function restore(buf) {
    const { entries, manifest } = parseBackup(buf);

    const ts = fileStamp();
    const stagingName = '.staging-' + ts + '-' + crypto.randomBytes(6).toString('hex');
    const staging = path.join(dataDir, stagingName);
    rmrfSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    try {
      // Ekstrak hanya entri config/ dan data/ ke staging.
      for (const e of entries) {
        if (e.name === MANIFEST_NAME) continue;
        if (!e.name.startsWith('config/') && !e.name.startsWith('data/')) continue;
        const dest = path.join(staging, ...e.name.split('/'));
        if (e.isDir) { fs.mkdirSync(dest, { recursive: true }); continue; }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, e.data);
      }
      const stagedConfig = path.join(staging, 'config');
      const stagedData = path.join(staging, 'data');
      if (!fs.existsSync(stagedConfig) && !fs.existsSync(stagedData)) {
        throw new Error('Backup tidak berisi pengaturan atau data KeiNode');
      }
      // Validasi ulang auth.json hasil staging (bukan cuma entri ZIP).
      if (fs.existsSync(stagedConfig)) {
        let stagedAuth = null;
        try { stagedAuth = JSON.parse(fs.readFileSync(path.join(stagedConfig, 'auth.json'), 'utf8')); }
        catch { /* ditolak di bawah */ }
        try { validateAuthData(stagedAuth); }
        catch { throw new Error('Backup tidak berisi akun yang valid — restore ditolak agar akun saat ini tidak hilang'); }
      }

      // Snapshot kondisi saat ini SEBELUM apa pun diganti.
      const snapName = 'pre-restore-' + ts;
      const snap = path.join(dataDir, snapName);
      copyDir(configDir, path.join(snap, 'config'), (rel) => configExcluded(rel));
      copyDir(dataDir, path.join(snap, 'data'), (rel) => dataExcluded(rel) || rel === 'databases' || rel.startsWith('databases/'));

      // Mutasi config+data dibungkus rollback (temuan 23): kegagalan
      // di tengah (disk penuh saat salin data, dsb.) mengembalikan
      // config DAN data dari snapshot pra-restore, bukan meninggalkan
      // config baru + data separuh.
      try {
      // Tukar config/ lewat rename direktori: config baru disiapkan utuh
      // di folder saudara, lalu rename lama->cadangan, baru->config.
      // Kegagalan di tengah tidak pernah meninggalkan config kosong —
      // cadangan dikembalikan. (data/ tetap clear+copy karena subpohon
      // hidup seperti backups/trash/databases harus dipertahankan.)
      if (fs.existsSync(stagedConfig)) {
        const parent = path.dirname(path.resolve(configDir));
        const stamp = `${ts}-${process.pid}`;
        const newConfig = path.join(parent, `.keinode-restore-config-${stamp}`);
        const oldConfig = path.join(parent, `.keinode-old-config-${stamp}`);
        rmrfSync(newConfig, { recursive: true, force: true });
        rmrfSync(oldConfig, { recursive: true, force: true });
        try {
          copyDir(stagedConfig, newConfig, (rel) => configExcluded(rel));
          // Pastikan auth.json benar-benar ada di salinan baru.
          if (!fs.existsSync(path.join(newConfig, 'auth.json'))) {
            throw new Error('Backup tidak berisi akun yang valid — restore ditolak');
          }
          let configIsSymlink = false;
          try { configIsSymlink = fs.lstatSync(configDir).isSymbolicLink(); } catch { /* belum ada */ }
          if (configIsSymlink) {
            // configDir symlink: jangan ganti symlink-nya, tukar isinya.
            clearDir(configDir);
            copyDir(newConfig, configDir);
            rmrfSync(newConfig, { recursive: true, force: true });
          } else {
            if (fs.existsSync(configDir)) fs.renameSync(configDir, oldConfig);
            try {
              fs.renameSync(newConfig, configDir);
            } catch (e) {
              // Kembalikan config lama — jangan tinggalkan config kosong.
              try { if (fs.existsSync(oldConfig) && !fs.existsSync(configDir)) fs.renameSync(oldConfig, configDir); } catch { /* abaikan */ }
              throw e;
            }
            rmrfSync(oldConfig, { recursive: true, force: true });
          }
        } catch (e) {
          try { rmrfSync(newConfig, { recursive: true, force: true }); } catch { /* abaikan */ }
          throw e;
        }
      }
      if (fs.existsSync(stagedData)) {
        clearDir(dataDir, (n) =>
          n === 'backups' || n === 'trash' || n === 'databases' || n.startsWith('pre-restore-') || n === stagingName ||
          n === 'keinode.log' || n === 'keinode.pid');
        // Daftar pengecualian yang sama ditegakkan pada salinan masuk:
        // backups/trash/pre-restore/staging/data mentah database dari
        // backup tidak pernah menimpa yang sedang hidup. Dump SQL di
        // databases/dumps/ tetap digabung untuk impor manual.
        copyDir(stagedData, dataDir, (rel) => restoreDataExcluded(rel));
      }
      // Registry proses hasil restore tidak boleh mengadopsi PID dari
      // sesi/boot asal backup (temuan 22): lastPid* dibersihkan.
      try {
        const procFile = path.join(dataDir, 'processes.json');
        const defs = JSON.parse(fs.readFileSync(procFile, 'utf8'));
        if (Array.isArray(defs)) {
          for (const d of defs) {
            if (d && typeof d === 'object') { delete d.lastPid; delete d.lastPidStart; delete d.lastBootId; }
          }
          const tmp = tempPathFor(procFile);
          fs.writeFileSync(tmp, JSON.stringify(defs, null, 2), { flag: 'wx', mode: 0o600 });
          fs.renameSync(tmp, procFile);
        }
      } catch { /* tidak ada registry / bukan JSON — abaikan */ }
      } catch (e) {
        // Rollback dari snapshot pra-restore (subpohon hidup
        // backups/trash/databases/pre-restore dipertahankan).
        try {
          if (fs.existsSync(path.join(snap, 'config'))) {
            clearDir(configDir);
            copyDir(path.join(snap, 'config'), configDir);
          }
          if (fs.existsSync(path.join(snap, 'data'))) {
            clearDir(dataDir, (n) =>
              n === 'backups' || n === 'trash' || n === 'databases' || n.startsWith('pre-restore-') || n === stagingName ||
              n === 'keinode.log' || n === 'keinode.pid');
            copyDir(path.join(snap, 'data'), dataDir);
          }
        } catch { /* snapshot tetap ada untuk pemulihan manual */ }
        const err = new Error(`Restore gagal di tengah (${e.message}) — config dan data dikembalikan dari snapshot ${snapName}`);
        err.statusCode = 500;
        throw err;
      }
      return { ok: true, restartRequired: true, snapshot: snapName, restoredFrom: manifest.createdAt || null };
    } finally {
      rmrfSync(staging, { recursive: true, force: true });
    }
  }

  // --- Backup otomatis terjadwal -------------------------------------------
  function listBackups() {
    let names;
    try { names = fs.readdirSync(backupsDir); } catch { return []; }
    return names
      .filter((n) => BACKUP_FILE_RE.test(n))
      .map((n) => {
        // Symlink di folder backup tidak didaftarkan/diunduh
        // (temuan 47): targetnya bisa berkas apa pun di HP.
        const st = fs.lstatSync(path.join(backupsDir, n));
        if (!st.isFile()) return null;
        return { name: n, size: st.size, mtime: st.mtime.toISOString() };
      })
      .filter(Boolean)
      .sort((a, b) => (a.name < b.name ? 1 : -1)); // nama berkode waktu -> terbaru dulu
  }

  function pruneBackups() {
    const list = listBackups();
    for (const b of list.slice(RETENTION)) {
      try { fs.unlinkSync(path.join(backupsDir, b.name)); } catch { /* abaikan */ }
    }
  }

  // Buat satu backup otomatis sekarang + terapkan retensi (7 terbaru).
  function runAutoBackup() {
    const name = 'keinode-backup-' + fileStamp() + '.zip';
    const result = writeBackupZip(path.join(backupsDir, name));
    pruneBackups();
    return { name, skipped: result.skipped, fileCount: result.fileCount };
  }

  // Waktu backup otomatis terbaru (dari mtime file), atau null.
  function lastBackupAt() {
    const list = listBackups();
    return list.length ? new Date(list[0].mtime) : null;
  }

  // Resolusi nama file backup untuk diunduh — basename ketat + pola nama.
  function resolveBackupFile(name) {
    if (typeof name !== 'string' || path.basename(name) !== name || !BACKUP_FILE_RE.test(name)) {
      throw new Error('Nama berkas backup tidak valid');
    }
    const abs = path.join(backupsDir, name);
    let st;
    try { st = fs.lstatSync(abs); } catch { throw new Error('Berkas backup tidak ditemukan'); }
    // Symlink ditolak (temuan 47) dan realpath wajib tetap di dalam
    // folder backup — unduhan backup tidak boleh jadi pembaca berkas
    // sembarang lewat tautan yang ditanam.
    if (!st.isFile()) throw new Error('Berkas backup tidak ditemukan');
    const real = fs.realpathSync(abs);
    const realDir = fs.realpathSync(backupsDir);
    if (!real.startsWith(realDir + path.sep)) throw new Error('Berkas backup tidak ditemukan');
    return abs;
  }

  return { buildZipBuffer, buildZipDetailed, writeBackupZip, preview, restore, listBackups, runAutoBackup, lastBackupAt, resolveBackupFile, backupsDir, RETENTION, fileStamp };
}
module.exports = { createBackup, fileStamp };
