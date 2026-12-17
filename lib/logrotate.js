'use strict';
// Rotasi log berkas (v0.25.0): log KeiNode yang berupa berkas
// (data/keinode.log, log pasang aplikasi/runtime/database) dibatasi
// ukurannya. Lewat batas -> berkas diganti nama menjadi '<nama>.1'
// (arsip lama ditimpa, hanya SATU arsip disimpan) dan berkas baru
// dimulai kosong. Log proses Panel Server/Hosting adalah ring buffer
// memori (200 baris) — tidak ada berkasnya, jadi tidak dirotasi di sini.
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

// Plafon satu baris log (temuan 27): satu baris raksasa (output proses
// tanpa newline, dump base64) tidak boleh membengkakkan berkas log /
// buffer memori / respons API. Baris dipotong di 8 KB dengan penanda.
const MAX_LOG_LINE_BYTES = 8 * 1024;
function capLogLine(line) {
  const s = String(line == null ? '' : line);
  if (Buffer.byteLength(s, 'utf8') <= MAX_LOG_LINE_BYTES) return s;
  // Potong per byte lalu buang sisa multibyte yang terbelah di ujung.
  const buf = Buffer.from(s, 'utf8').slice(0, MAX_LOG_LINE_BYTES);
  return new StringDecoder('utf8').write(buf) + ' …[baris log dipotong]';
}

// Baca ekor berkas log lewat seek (temuan 27): hanya jendela terakhir
// yang dibaca dari disk, bukan seluruh berkas (log bisa MB-an dan
// logTail dipanggil polling UI). Jendela membesar sampai cukup baris
// atau awal berkas tercapai.
function tailLinesFromFile(file, maxLines) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return []; }
  try {
    const size = fs.fstatSync(fd).size;
    if (!size) return [];
    let window = Math.min(size, 64 * 1024);
    for (;;) {
      const start = size - window;
      const buf = Buffer.alloc(window);
      fs.readSync(fd, buf, 0, window, start);
      let text = buf.toString('utf8');
      if (start > 0) {
        // Buang baris pertama yang terpotong jendela.
        const nl = text.indexOf('\n');
        text = nl === -1 ? '' : text.slice(nl + 1);
      }
      const lines = text.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      if (lines.length >= maxLines || start === 0) {
        return lines.slice(-maxLines).map(capLogLine);
      }
      window = Math.min(size, window * 4);
    }
  } catch { return []; }
  finally { try { fs.closeSync(fd); } catch { /* abaikan */ } }
}

// Putar satu berkas bila ukurannya melewati maxBytes. maxBytes <= 0
// berarti rotasi mati. Mengembalikan true bila benar-benar dirotasi.
// Kegagalan FS ditelan (false) — rotasi tidak boleh menjatuhkan server.
function rotateIfNeeded(file, maxBytes) {
  if (!file || !maxBytes || maxBytes <= 0) return false;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size <= maxBytes) return false;
    const archive = file + '.1';
    try { fs.unlinkSync(archive); } catch { /* arsip lama belum ada */ }
    fs.renameSync(file, archive);
    fs.writeFileSync(file, '');
    return true;
  } catch { return false; }
}

// Tambah satu baris ke berkas log, memutarnya dulu bila sudah lewat
// batas. Dipakai penulis log yang append per baris (installer/runtime/
// database) supaya rotasi terjadi saat menulis, bukan hanya berkala.
function appendWithRotation(file, text, maxBytes) {
  rotateIfNeeded(file, maxBytes);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Tiap baris dipotong 8 KB (temuan 27) sebelum menyentuh disk.
  const capped = String(text).split('\n').map(capLogLine).join('\n');
  fs.appendFileSync(file, capped);
}

// Putar semua berkas dalam daftar; kembalikan jumlah yang terotasi.
function rotateFiles(files, maxBytes) {
  let rotated = 0;
  for (const f of files || []) if (rotateIfNeeded(f, maxBytes)) rotated++;
  return rotated;
}

// Kumpulkan berkas log yang dikelola KeiNode di bawah dataDir:
// log server, log pasang aplikasi (apps/<id>/install.log), log runtime
// (runtimes/*.log), log database (databases/*.log). Arsip '.1' dan
// berkas non-log tidak ikut. Daftar dibatasi supaya pindai tetap murah.
function collectLogFiles(dataDir) {
  const out = [];
  const push = (f) => { if (out.length < 200) out.push(f); };
  push(path.join(dataDir, 'keinode.log'));
  const scan = (dir, filter) => {
    let names;
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names.sort()) {
      if (n.endsWith('.1')) continue;
      const full = path.join(dir, n);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) { if (filter === 'install') scan(full, 'install-file'); }
      else if (filter === 'install-file' ? n === 'install.log' : n.endsWith('.log')) push(full);
    }
  };
  scan(path.join(dataDir, 'apps'), 'install');
  scan(path.join(dataDir, 'runtimes'), 'log');
  scan(path.join(dataDir, 'databases'), 'log');
  return out;
}

// Penyuplai baris dari aliran chunk (temuan 27+50): StringDecoder
// menjaga multibyte terbelah antar-chunk, sisa parsial ditahan, baris
// tanpa newline dipotong di plafon. onLine menerima baris utuh
// (tanpa \n, \r ujung dibuang); flush() mengeluarkan sisa terakhir.
function makeLineFeeder(onLine) {
  const decoder = new StringDecoder('utf8');
  let partial = '';
  const emit = (line) => onLine(line.replace(/\r$/, ''));
  return {
    push(chunk) {
      partial += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      let idx;
      while ((idx = partial.indexOf('\n')) !== -1) {
        emit(partial.slice(0, idx));
        partial = partial.slice(idx + 1);
      }
      while (Buffer.byteLength(partial, 'utf8') > MAX_LOG_LINE_BYTES) {
        emit(partial.slice(0, MAX_LOG_LINE_BYTES));
        partial = partial.slice(MAX_LOG_LINE_BYTES);
      }
    },
    flush() {
      partial += decoder.end();
      if (partial) { emit(partial); partial = ''; }
    },
  };
}

module.exports = { rotateIfNeeded, appendWithRotation, rotateFiles, collectLogFiles, capLogLine, tailLinesFromFile, makeLineFeeder, MAX_LOG_LINE_BYTES };
