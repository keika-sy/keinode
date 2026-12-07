'use strict';
// Backup tersimpan per server (Panel Server v0.14.0) — naik kelas dari
// backup unduh-saja v0.13.0: ZIP kini DISIMPAN di
// data/server-backups/<nama-server>/, bisa didaftar, diunduh ulang,
// dihapus, dan DIPULIHKAN (restore) ke cwd server.
//
// Aturan mainnya:
// - Retensi MAKS 5 backup per server; yang tertua dihapus otomatis
//   saat backup baru dibuat (dilaporkan di respons sebagai `pruned`).
// - Nama file divalidasi ketat (basename + pola nama server ini) —
//   folder backup satu server tidak bisa dipakai mengintip server lain.
// - Restore: server dihentikan dulu bila jalan, isi cwd SAAT INI
//   disnapshot ke pre-restore-<ts>/ di folder backup yang sama
//   (dengan plafon entri/byte — snapshot gagal = restore DIBATALKAN
//   sebelum cwd disentuh), cwd dikosongkan, lalu ZIP diekstrak lewat
//   lib/zipread.extractZip (anti zip-slip). Server TIDAK dinyalakan
//   lagi otomatis — respons { restartRequired: true }.
// - cwd server wajib ter-resolve DI DALAM jail file manager, sama
//   seperti backup unduh v0.13.0: backup/restore tidak boleh jadi
//   jalan pintas menyentuh folder di luar jangkauan file manager.
const fs = require('fs');
const path = require('path');
const { createZip } = require('./zip');
const { extractZip } = require('./zipread');
const { fileStamp } = require('./backup');

const MAX_STORED_BACKUPS = 5;
const SNAP_MAX_ENTRIES = 20000;
const SNAP_MAX_BYTES = 200 * 1024 * 1024;

function createServerBackups({ dataDir, processes, filesRoot, collectZipEntries }) {
  const baseDir = path.join(dataDir, 'server-backups');

  function dirFor(name) { return path.join(baseDir, name); }
  function fileRe(name) {
    const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^keinode-server-${esc}-\\d{8}-\\d{6}(-\\d+)?\\.zip$`);
  }

  function getDef(name) {
    const def = processes.list().find((d) => d.name === name);
    if (!def) { const e = new Error('Server tidak ditemukan'); e.statusCode = 404; throw e; }
    return def;
  }

  // cwd -> { abs, rel } dengan rel relatif terhadap root file manager.
  // Throw 400 bila cwd hilang dari disk atau berada di luar jail.
  function resolveCwd(def) {
    let abs;
    try { abs = fs.realpathSync(def.cwd); }
    catch { const e = new Error('Folder kerja server tidak ditemukan'); e.statusCode = 400; throw e; }
    const rel = path.relative(filesRoot, abs);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      const e = new Error('Folder kerja server berada di luar folder KeiNode — backup ditolak');
      e.statusCode = 400;
      throw e;
    }
    if (!fs.statSync(abs).isDirectory()) {
      const e = new Error('Folder kerja server bukan folder — backup ditolak');
      e.statusCode = 400;
      throw e;
    }
    return { abs, rel };
  }

  function list(name) {
    const dir = dirFor(name);
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    const re = fileRe(name);
    return names
      .filter((n) => re.test(n))
      .map((n) => {
        const st = fs.statSync(path.join(dir, n));
        return { file: n, size: st.size, createdAt: st.mtime.toISOString(), _mtime: st.mtimeMs };
      })
      .sort((a, b) => (b._mtime - a._mtime) || (a.file < b.file ? 1 : -1))
      .map(({ file, size, createdAt }) => ({ file, size, createdAt }));
  }

  // Resolusi nama file backup -> path absolut. Basename ketat + pola
  // nama milik server ini; di luar itu ditolak (anti traversal).
  function resolveFile(name, file) {
    if (typeof file !== 'string' || path.basename(file) !== file || !fileRe(name).test(file)) {
      const e = new Error('Nama berkas backup tidak valid');
      e.statusCode = 400;
      throw e;
    }
    const abs = path.join(dirFor(name), file);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      const e = new Error('Berkas backup tidak ditemukan');
      e.statusCode = 400;
      throw e;
    }
    return abs;
  }

  // Buat backup sekarang: ZIP isi cwd (koleksi + plafon yang sama
  // dengan unduh ZIP Files, lewat collectZipEntries milik server.js),
  // simpan, lalu terapkan retensi 5 terbaru.
  async function create(name) {
    const def = getDef(name);
    const { rel } = resolveCwd(def);
    const { entries, skipped } = await collectZipEntries(rel);
    const zipBuf = createZip(entries);
    const dir = dirFor(name);
    fs.mkdirSync(dir, { recursive: true });
    const base = `keinode-server-${name}-${fileStamp()}`;
    let file = base + '.zip';
    for (let n = 2; fs.existsSync(path.join(dir, file)); n++) file = `${base}-${n}.zip`;
    const tmp = path.join(dir, file + '.tmp');
    fs.writeFileSync(tmp, zipBuf);
    fs.renameSync(tmp, path.join(dir, file));
    // Retensi: simpan MAX_STORED_BACKUPS terbaru, sisanya dihapus.
    const pruned = [];
    for (const b of list(name).slice(MAX_STORED_BACKUPS)) {
      try { fs.unlinkSync(path.join(dir, b.file)); pruned.push(b.file); } catch { /* abaikan */ }
    }
    return { ok: true, file, size: zipBuf.length, skipped, pruned };
  }

  function remove(name, file) {
    const abs = resolveFile(name, file);
    fs.unlinkSync(abs);
    return { ok: true };
  }

  // Salin isi src -> dest dengan plafon entri + byte total. Symlink
  // tidak diikuti (dilewati, dihitung sebagai entri). Throw bila
  // plafon terlampaui — pemanggil membatalkan operasi.
  function copyDirCapped(src, dest) {
    let entries = 0; let bytes = 0;
    const stack = [[src, dest]];
    while (stack.length) {
      const [s, d] = stack.pop();
      fs.mkdirSync(d, { recursive: true });
      let list;
      try { list = fs.readdirSync(s, { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        entries++;
        if (entries > SNAP_MAX_ENTRIES) throw new Error(`Backup dibatalkan: folder server berisi lebih dari ${SNAP_MAX_ENTRIES} berkas atau folder`);
        const sp = path.join(s, e.name);
        const dp = path.join(d, e.name);
        if (e.isDirectory()) stack.push([sp, dp]);
        else if (e.isFile()) {
          const sz = fs.statSync(sp).size;
          bytes += sz;
          if (bytes > SNAP_MAX_BYTES) throw new Error('Backup dibatalkan: folder server lebih besar dari 200 MB');
          fs.copyFileSync(sp, dp);
        }
      }
    }
    return entries;
  }

  function clearDirContents(dir) {
    let list;
    try { list = fs.readdirSync(dir); } catch { return; }
    for (const n of list) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  }

  // Pulihkan backup ke cwd server. Lihat header untuk urutannya;
  // server TIDAK dinyalakan lagi di sini.
  async function restore(name, file) {
    const def = getDef(name);
    const zipAbs = resolveFile(name, file);
    const { abs } = resolveCwd(def);
    if (def.status === 'running') await processes.stop(name);
    // Snapshot kondisi saat ini SEBELUM cwd disentuh. Snapshot gagal
    // (plafon) -> restore batal, cwd utuh (server terlanjur berhenti —
    // pesan error mengatakannya, pemilik bisa start lagi manual).
    const snapName = 'pre-restore-' + fileStamp();
    const snapDir = path.join(dirFor(name), snapName);
    try {
      if (fs.existsSync(abs)) copyDirCapped(abs, snapDir);
      else fs.mkdirSync(snapDir, { recursive: true });
    } catch (e) {
      throw new Error(e.message + ' — pemulihan dibatalkan dan folder server tidak diubah');
    }
    const buf = fs.readFileSync(zipAbs);
    clearDirContents(abs);
    fs.mkdirSync(abs, { recursive: true });
    let written;
    try {
      // ZIP backup membungkus isi dalam segmen folder nama cwd
      // (konvensi collectZipEntries) — buang segmen pertama supaya
      // isi mendarat DI cwd, bukan di subfolder bernama sama.
      written = extractZip(buf, abs, { stripFirstSegment: true });
    } catch (e) {
      throw new Error(`Pemulihan backup gagal: ${e.message}. Kondisi sebelumnya tetap dicadangkan.`);
    }
    return { ok: true, restartRequired: true, snapshot: snapName, files: written };
  }

  return { create, list, resolveFile, remove, restore, dirFor, MAX_STORED_BACKUPS };
}
module.exports = { createServerBackups };
