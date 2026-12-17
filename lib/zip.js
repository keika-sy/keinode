'use strict';
// Penulis ZIP minimal — metode STORE (tanpa kompresi), ditulis dari nol.
// Cukup untuk mengunduh folder sebagai arsip: struktur local header +
// central directory + end-of-central-directory (EOCD) yang standar,
// jadi bisa dibaca `unzip`, Info-ZIP, Python zipfile, dll.
// Kenapa STORE bukan DEFLATE? Menulis kompresor deflate dari nol itu
// panjang dan rawan bug; STORE menjaga kode ini kecil dan bisa diaudit.
// Ukurannya memang tidak menyusut — itu trade-off yang disadari.
const fs = require('fs');

// --- CRC32 (tabel, polinomial IEEE 0xEDB88320) ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// Tanggal/waktu format DOS (dipakai header ZIP). Tahun < 1980 dijepit ke 1980.
function dosDateTime(d = new Date()) {
  const year = Math.max(1980, d.getFullYear());
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1F);
  const date = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}

// createZip(entries) -> Buffer arsip ZIP.
// entries: [{ name: 'path/di/dalam/zip.txt', data: Buffer } |
//           { name: '...', filePath: '/path/absolut/di/disk' }]
// Direktori ditulis sebagai entri berakhiran '/' dengan data kosong bila
// pemanggil memasukkannya; fungsi ini sendiri tidak memindai folder —
// pemindaian (dan aturan jail-nya) adalah urusan pemanggil (server.js).
// Plafon jujur sebelum alokasi apa pun: format ZIP non-ZIP64 membatasi
// entri 65.535 dan ukuran/offset 4 GiB; total isi dibatasi supaya
// merakit ZIP di memori tidak bisa menelan RAM tanpa batas.
const ZIP_MAX_ENTRIES = 65535;
const ZIP_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
function createZip(entries, opts = {}) {
  if (!Array.isArray(entries)) throw new Error('Daftar isi ZIP tidak valid');
  const maxEntries = Number.isFinite(opts.maxEntries) ? opts.maxEntries : ZIP_MAX_ENTRIES;
  const maxTotal = Number.isFinite(opts.maxTotalBytes) ? opts.maxTotalBytes : ZIP_MAX_TOTAL_BYTES;
  if (entries.length > maxEntries) {
    throw new Error(`Terlalu banyak berkas untuk satu ZIP (maksimal ${maxEntries.toLocaleString('id-ID')} berkas)`);
  }
  // Pra-pindai ukuran (stat saja, belum membaca isi) sebelum mengalokasi.
  let declaredTotal = 0;
  for (const entry of entries) {
    // Nama entri divalidasi (temuan 47): backslash TIDAK lagi diubah
    // jadi '/' diam-diam — '..\\evil' dulu menjadi entri traversal
    // '../evil' di arsip hasil. Nama absolut/drive/'..' ditolak.
    const rawName = String(entry && entry.name || '');
    if (!rawName || rawName.includes('\\') || rawName.startsWith('/')
      || /^[A-Za-z]:/.test(rawName)
      || rawName.split('/').some((seg) => seg === '..')) {
      throw new Error(`Nama berkas di dalam ZIP tidak aman: ${rawName.slice(0, 80)}`);
    }
    const nameLen = Buffer.byteLength(rawName, 'utf8');
    if (nameLen > 65535) throw new Error('Nama berkas di dalam ZIP terlalu panjang');
    const isDirName = rawName.endsWith('/');
    let size = 0;
    if (!isDirName) {
      if (Buffer.isBuffer(entry.data)) size = entry.data.length;
      else if (entry.filePath) size = fs.statSync(entry.filePath).size;
    }
    if (size > 0xFFFFFFFF) throw new Error('Satu berkas terlalu besar untuk ZIP (maksimal 4 GB)');
    declaredTotal += size + nameLen + 76;
    if (declaredTotal > maxTotal) {
      throw new Error(`Isi ZIP terlalu besar (maksimal ${Math.floor(maxTotal / 1024 / 1024)} MB)`);
    }
  }
  const { time, date } = dosDateTime();
  const chunks = [];
  const centrals = [];
  let offset = 0;

  let actualTotal = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(String(entry.name), 'utf8');
    const isDir = nameBuf.length && nameBuf[nameBuf.length - 1] === 0x2F; // '/'
    const data = isDir ? Buffer.alloc(0)
      : Buffer.isBuffer(entry.data) ? entry.data
      : fs.readFileSync(entry.filePath);
    // Plafon ditegakkan pada ukuran AKTUAL saat arsip tumbuh
    // (temuan 47): berkas bisa membesar di antara pra-pindai stat
    // dan pembacaan; total hasil tidak boleh melewati plafon.
    actualTotal += data.length + nameBuf.length + 76;
    if (actualTotal > maxTotal) {
      throw new Error(`Isi ZIP terlalu besar (maksimal ${Math.floor(maxTotal / 1024 / 1024)} MB)`);
    }
    const crc = crc32(data);
    const size = data.length;

    // Local file header (30 byte) + nama + data
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);       // signature PK\x03\x04
    local.writeUInt16LE(20, 4);               // version needed
    local.writeUInt16LE(0x0800, 6);           // flag: nama UTF-8
    local.writeUInt16LE(0, 8);                // method 0 = STORE
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);            // compressed size (STORE = sama)
    local.writeUInt32LE(size, 22);            // uncompressed size
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);               // extra field length
    chunks.push(local, nameBuf, data);

    // Central directory header (46 byte) + nama — dirakit sekarang, ditulis di akhir
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);     // signature PK\x01\x02
    central.writeUInt16LE(20, 4);             // version made by
    central.writeUInt16LE(20, 6);             // version needed
    central.writeUInt16LE(0x0800, 8);         // flag UTF-8
    central.writeUInt16LE(0, 10);             // method STORE
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    // extra(30)=0, comment(32)=0, disk(34)=0, internal attrs(36)=0
    central.writeUInt32LE(isDir ? 0x10 : 0, 38); // external attrs: bit dir MS-DOS seadanya
    central.writeUInt32LE(offset, 42);        // offset local header
    centrals.push(Buffer.concat([central, nameBuf]));

    offset += local.length + nameBuf.length + data.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of centrals) { chunks.push(c); cdSize += c.length; }

  // End of central directory (22 byte)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);          // signature PK\x05\x06
  eocd.writeUInt16LE(0, 4);                   // disk number
  eocd.writeUInt16LE(0, 6);                   // disk CD start
  eocd.writeUInt16LE(entries.length, 8);      // entri di disk ini
  eocd.writeUInt16LE(entries.length, 10);     // total entri
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);                  // comment length
  chunks.push(eocd);

  return Buffer.concat(chunks);
}

module.exports = { createZip, crc32, ZIP_MAX_ENTRIES, ZIP_MAX_TOTAL_BYTES };
