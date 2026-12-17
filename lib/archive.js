'use strict';
// Ekstraksi arsip pengguna dari Berkas (v0.19.0): ZIP lewat lib/zipread.js
// (anti zip-slip + plafon zip-bomb yang sudah ada) dan TAR.GZ lewat parser
// ustar tulisan tangan + gunzip berplafon lib/zipread.js. Zero dependency.
//
// Aturan keamanan yang sama untuk keduanya:
// - Nama entri absolut / drive Windows / segmen '..' -> seluruh arsip
//   DITOLAK (throw), tidak ada yang ditulis dari entri berbahaya itu.
// - Entri symlink, hardlink, perangkat, FIFO -> DILEWATI dan dihitung.
// - Plafon: jumlah entri, total byte terdekompresi, ukuran per berkas.
// - Pemanggil boleh melarang target tertentu (shouldSkip) — dilewati.
// - Mode berkas dari arsip tidak pernah memberi bit setuid/setgid/sticky.
const fs = require('fs');
const path = require('path');
const { extractZip, validateEntryName, gunzipCapped } = require('./zipread');

const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024; // berkas arsipnya sendiri
const MAX_ENTRIES = 5000;
const MAX_TOTAL = 512 * 1024 * 1024;
const MAX_PER_FILE = 256 * 1024 * 1024;

function archiveKind(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.tar.gz') || n.endsWith('.tgz')) return 'tar.gz';
  return null;
}
function archiveBaseName(name) {
  const n = String(name || '');
  return n.replace(/\.tar\.gz$/i, '').replace(/\.(tgz|zip)$/i, '') || 'arsip';
}

// --- TAR (ustar + GNU longname + pax path) ---
function tarString(buf, off, len) {
  const slice = buf.slice(off, off + len);
  const nul = slice.indexOf(0);
  return (nul === -1 ? slice : slice.slice(0, nul)).toString('utf8');
}
function tarSize(buf, off) {
  // Ukuran oktal ASCII; GNU base-256 ditandai bit tertinggi byte pertama.
  if (buf[off] & 0x80) {
    let size = 0;
    for (let i = 1; i < 12; i++) size = size * 256 + buf[off + i];
    return size;
  }
  const text = tarString(buf, off, 12).trim();
  if (!text) return 0;
  const size = parseInt(text, 8);
  if (!Number.isFinite(size) || size < 0) throw new Error('Berkas TAR rusak');
  return size;
}

function extractTarGz(buf, destDir, opts = {}) {
  const maxTotal = opts.maxTotalUncompressed || MAX_TOTAL;
  const maxPerFile = opts.maxPerFile || MAX_PER_FILE;
  const maxEntries = opts.maxEntries || MAX_ENTRIES;
  let raw;
  try {
    // Plafon keras saat gunzip: header tar menambah overhead per entri,
    // jadi beri ruang di atas plafon isi; isi aktual tetap dihitung di
    // bawah dan tidak pernah melewati maxTotal. gunzipCapped (bukan
    // gunzipSync+maxOutputLength yang diabaikan Node 13) menegakkan
    // plafon ini juga di HP lama — audit v0.32.0 temuan 1.
    raw = gunzipCapped(buf, maxTotal + maxEntries * 1024 + 1024 * 1024);
  } catch (e) {
    if (e && e.message === 'Isi arsip terlalu besar') throw e;
    throw new Error('Berkas TAR.GZ rusak atau tidak valid');
  }
  const destAbs = path.resolve(destDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const destReal = fs.realpathSync(destAbs);
  const insideDest = (abs) => abs === destReal || abs.startsWith(destReal + path.sep);
  let written = 0;
  let skipped = 0;
  let entries = 0;
  let total = 0;
  let longName = null;
  let paxPath = null;
  let off = 0;
  let currentTarget = null;
  try {
    while (off + 512 <= raw.length) {
      const header = raw.slice(off, off + 512);
      if (header.every((b) => b === 0)) break; // blok akhir tar
      const size = tarSize(header, 124);
      const type = String.fromCharCode(header[156] || 48);
      const dataStart = off + 512;
      const dataEnd = dataStart + size;
      if (dataEnd > raw.length) throw new Error('Berkas TAR rusak atau tidak lengkap');
      const data = raw.slice(dataStart, dataEnd);
      off = dataStart + Math.ceil(size / 512) * 512;

      if (type === 'L') { longName = data.toString('utf8').replace(/\0.*$/s, ''); continue; }
      if (type === 'x' || type === 'g') {
        // Header pax: pasangan "panjang kunci=nilai\n"; hanya path yang dipakai.
        const text = data.toString('utf8');
        const m = text.match(/(?:^|\n)\d+ path=([^\n]*)/);
        if (m && type === 'x') paxPath = m[1];
        continue;
      }
      entries++;
      if (entries > maxEntries) throw new Error('Berkas arsip berisi terlalu banyak berkas');
      let name = paxPath || longName || tarString(header, 0, 100);
      const prefix = tarString(header, 345, 155);
      if (!paxPath && !longName && prefix) name = prefix + '/' + name;
      longName = null; paxPath = null;
      name = validateEntryName(name); // absolut / '..' -> throw, arsip ditolak
      const target = path.resolve(destAbs, name);
      if (target !== destAbs && !target.startsWith(destAbs + path.sep)) {
        throw new Error('Berkas arsip berisi lokasi yang tidak aman');
      }
      const isDir = type === '5' || name.endsWith('/');
      if (!isDir && type !== '0' && type !== '\0') { skipped++; continue; } // link/perangkat/FIFO
      if (opts.shouldSkip && opts.shouldSkip(target)) { skipped++; continue; }
      // Symlink yang sudah ada di tujuan tidak pernah diikuti (folder
      // tautan / berkas tautan ke luar dest) — entri dilewati.
      let lst = null;
      try { lst = fs.lstatSync(target); } catch { /* belum ada */ }
      if (lst && lst.isSymbolicLink()) { skipped++; continue; }
      if (isDir) {
        fs.mkdirSync(target, { recursive: true });
        let real = null;
        try { real = fs.realpathSync(target); } catch { /* abaikan */ }
        if (!real || !insideDest(real)) skipped++;
        continue;
      }
      if (size > maxPerFile) { skipped++; continue; }
      total += size;
      if (total > maxTotal) throw new Error('Isi arsip terlalu besar');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Verifikasi realpath folder induk per entri sebelum menulis.
      let parentReal = null;
      try { parentReal = fs.realpathSync(path.dirname(target)); } catch { /* abaikan */ }
      if (!parentReal || !insideDest(parentReal)) { skipped++; continue; }
      const finalTarget = path.join(parentReal, path.basename(target));
      let flst = null;
      try { flst = fs.lstatSync(finalTarget); } catch { /* belum ada */ }
      if (flst && flst.isSymbolicLink()) { skipped++; continue; }
      const mode = parseInt(tarString(header, 100, 8).trim() || '644', 8) & 0o777;
      currentTarget = finalTarget;
      fs.writeFileSync(finalTarget, data, { mode: mode || 0o644 });
      currentTarget = null;
      written++;
    }
  } catch (e) {
    if (currentTarget) { try { fs.unlinkSync(currentTarget); } catch { /* abaikan */ } }
    throw e;
  }
  return { extracted: written, skipped };
}

// extractArchive(buf, kind, destDir, opts) -> { extracted, skipped }
function extractArchive(buf, kind, destDir, opts = {}) {
  const merged = {
    maxEntries: MAX_ENTRIES,
    maxTotalUncompressed: MAX_TOTAL,
    maxPerFile: MAX_PER_FILE,
    skipSpecial: true,
    ...opts,
  };
  if (kind === 'zip') {
    const stats = { skipped: 0 };
    const extracted = extractZip(buf, destDir, { ...merged, stats });
    return { extracted, skipped: stats.skipped };
  }
  if (kind === 'tar.gz') return extractTarGz(buf, destDir, merged);
  throw new Error('Jenis arsip tidak didukung — hanya ZIP dan TAR.GZ');
}

module.exports = {
  archiveKind, archiveBaseName, extractArchive, extractTarGz,
  MAX_ARCHIVE_BYTES, MAX_ENTRIES, MAX_TOTAL, MAX_PER_FILE,
};
