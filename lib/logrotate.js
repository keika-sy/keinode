'use strict';
// Rotasi log berkas (v0.25.0): log KeiNode yang berupa berkas
// (data/keinode.log, log pasang aplikasi/runtime/database) dibatasi
// ukurannya. Lewat batas -> berkas diganti nama menjadi '<nama>.1'
// (arsip lama ditimpa, hanya SATU arsip disimpan) dan berkas baru
// dimulai kosong. Log proses Panel Server/Hosting adalah ring buffer
// memori (200 baris) — tidak ada berkasnya, jadi tidak dirotasi di sini.
const fs = require('fs');
const path = require('path');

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
  fs.appendFileSync(file, text);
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

module.exports = { rotateIfNeeded, appendWithRotation, rotateFiles, collectLogFiles };
