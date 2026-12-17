'use strict';
// Penjaga versi Node.js (v0.31.1).
//
// KeiNode mendukung Node >= 13: HP Android lama pemilik menjalankan
// Termux dengan Node v13.0.0 dan tidak bisa memperbaruinya, jadi kode
// server di-backport ke Node 13 (lihat lib/compat.js) alih-alih
// menuntut Node baru. Di bawah 13 tetap ditolak dengan pesan jelas —
// dulu installer menerima Node tua apa adanya lalu server mati dengan
// SyntaxError yang tidak menjelaskan apa-apa.
//
// Berkas ini SENGAJA ditulis dengan sintaks lama (var/function) supaya
// tetap bisa dimuat Node yang lebih tua dari 13 untuk melaporkan
// masalahnya dengan bahasa manusia. server.js memasang penjaga yang
// sama sebelum require apa pun; install.sh/start.sh/keinode memeriksa
// `node -v` di shell sebelum menjalankan Node sama sekali.
//
// Catatan jujur: Node 13 sudah end-of-life sejak 2020 dan tidak lagi
// menerima patch keamanan. Didukung karena perangkatnya tidak bisa
// naik versi — bila bisa, Node yang lebih baru tetap pilihan aman.

var MIN_NODE_MAJOR = 13;

// 'v13.0.0' -> 13, '18.19.0' -> 18, sampah/kosong -> null.
function parseNodeMajor(version) {
  if (typeof version !== 'string') return null;
  var match = /^v?(\d+)(?:\.|$)/.exec(version.trim());
  if (!match) return null;
  var major = parseInt(match[1], 10);
  return isNaN(major) ? null : major;
}

function nodeVersionOk(version) {
  var major = parseNodeMajor(version);
  return major !== null && major >= MIN_NODE_MAJOR;
}

// Pesan yang sama di semua pintu masuk. `detected` boleh kosong.
function nodeTooOldMessage(detected) {
  var lines = [
    '[!] Node.js terlalu lama' + (detected ? ': ' + detected : '') + '.',
    '    KeiNode butuh Node.js >= ' + MIN_NODE_MAJOR + '.',
    '    Di Termux, perbarui dengan:',
    '      pkg update && pkg upgrade nodejs',
    '    lalu jalankan lagi perintah ini.',
  ];
  return lines.join('\n');
}

module.exports = {
  MIN_NODE_MAJOR: MIN_NODE_MAJOR,
  parseNodeMajor: parseNodeMajor,
  nodeVersionOk: nodeVersionOk,
  nodeTooOldMessage: nodeTooOldMessage,
};
