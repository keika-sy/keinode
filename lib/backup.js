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
const { rmrfSync } = require('./compat');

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
  function collect(baseDir, prefix) {
    const out = [];
    function walk(dir, relBase) {
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      list.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of list) {
        const rel = relBase ? relBase + '/' + e.name : e.name;
        const excluded = prefix === 'data' ? dataExcluded(rel) : configExcluded(rel);
        if (excluded) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, rel);
        else if (e.isFile()) out.push({ name: prefix + '/' + rel, filePath: full });
      }
    }
    walk(baseDir, '');
    return out;
  }

  // Rakit Buffer ZIP backup lengkap (manifest + config + data).
  function buildZipBuffer() {
    const entries = [...collect(configDir, 'config'), ...collect(dataDir, 'data')];
    const manifest = {
      app: 'KeiNode',
      version: version || 'unknown',
      createdAt: new Date().toISOString(),
      contents: entries.map((e) => e.name),
    };
    return createZip([{ name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') }, ...entries]);
  }

  // Tulis ZIP backup ke file tujuan (atomik: .tmp lalu rename).
  function writeBackupZip(destPath) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmp = destPath + '.tmp';
    fs.writeFileSync(tmp, buildZipBuffer());
    fs.renameSync(tmp, destPath);
    return destPath;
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

  // --- Restore -------------------------------------------------------------
  // buf: Buffer ZIP yang diunggah. Melempar Error untuk semua penolakan.
  function restore(buf) {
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
    if (hasConfig) {
      const authEntry = entries.find((e) => e.name === 'config/auth.json' && !e.isDir);
      if (!authEntry) throw new Error('Backup tidak berisi akun (config/auth.json) — restore ditolak agar akun saat ini tidak hilang');
      let authData;
      try { authData = JSON.parse(authEntry.data.toString('utf8')); }
      catch { throw new Error('Backup rusak: config/auth.json tidak dapat dibaca'); }
      if (!authData || typeof authData !== 'object' || Array.isArray(authData)
        || typeof authData.username !== 'string' || !authData.username
        || typeof authData.salt !== 'string' || !authData.salt
        || typeof authData.hash !== 'string' || !authData.hash) {
        throw new Error('Backup rusak: config/auth.json tidak valid');
      }
    }

    const ts = fileStamp();
    const stagingName = '.staging-' + ts;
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
        if (!stagedAuth || typeof stagedAuth.username !== 'string' || !stagedAuth.username
          || typeof stagedAuth.salt !== 'string' || typeof stagedAuth.hash !== 'string') {
          throw new Error('Backup tidak berisi akun yang valid — restore ditolak agar akun saat ini tidak hilang');
        }
      }

      // Snapshot kondisi saat ini SEBELUM apa pun diganti.
      const snapName = 'pre-restore-' + ts;
      const snap = path.join(dataDir, snapName);
      copyDir(configDir, path.join(snap, 'config'), (rel) => configExcluded(rel));
      copyDir(dataDir, path.join(snap, 'data'), (rel) => dataExcluded(rel) || rel === 'databases' || rel.startsWith('databases/'));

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
        const st = fs.statSync(path.join(backupsDir, n));
        return { name: n, size: st.size, mtime: st.mtime.toISOString() };
      })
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
    writeBackupZip(path.join(backupsDir, name));
    pruneBackups();
    return name;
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
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error('Berkas backup tidak ditemukan');
    return abs;
  }

  return { buildZipBuffer, writeBackupZip, restore, listBackups, runAutoBackup, lastBackupAt, resolveBackupFile, backupsDir, RETENTION, fileStamp };
}
module.exports = { createBackup, fileStamp };
