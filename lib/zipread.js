'use strict';
// Pembaca ZIP minimal — pasangan lib/zip.js (penulis). Mendukung metode
// STORE (0, yang dihasilkan penulis kita) dan DEFLATE (8, lewat
// zlib.inflateRawSync bawaan Node) supaya arsip dari alat lain pun bisa
// direstore. readZip membaca central directory ke memori; extractZip
// (v0.11.0, untuk installer Nextcloud) menulis entri satu per satu ke
// disk di dalam folder tujuan yang dikendalikan pemanggil.
//
// KEAMANAN (zip-slip): nama entri divalidasi di sini — path absolut,
// drive letter Windows, dan segmen '..' DITOLAK dengan throw. Pemanggil
// tetap wajib menulis hanya ke folder staging yang dikendalikannya.
//
// KEAMANAN (zip-bomb, v0.11.1 — audit temuan 4): plafon dekompresi
// ditegakkan DUA lapis. (1) Ukuran yang DIDEKLARASIKAN header dijumlahkan
// sebagai filter awal yang murah. (2) Ukuran AKTUAL hasil inflate yang
// dihitung: inflateRawSync diberi maxOutputLength sebesar sisa budget,
// jadi header yang berbohong (deklarasi kecil, isi mengembang raksasa)
// TIDAK PERNAH mengalokasi memori melewati plafon — zlib berhenti dan
// melempar error sebelum buffer raksasa sempat terbentuk. Di Node 13
// opsi maxOutputLength DIABAIKAN diam-diam (terbukti di v13.14.0:
// hasil penuh dikembalikan), jadi di sana dipakai decoder inflate
// JavaScript berplafon di bawah (inflateRawCapped) dengan jaminan sama:
// berhenti sebelum mengalokasi melewati plafon.
const zlib = require('zlib');
const { crc32 } = require('./zip');

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_ENTRIES = 10000;
const MAX_TOTAL_UNCOMPRESSED = 1024 * 1024 * 1024; // 1GB — arsip backup wajar jauh di bawah ini

// Normalisasi + validasi nama entri. Mengembalikan nama relatif aman
// dengan pemisah '/'. Throw bila berbahaya / tidak masuk akal.
function validateEntryName(rawName) {
  if (typeof rawName !== 'string' || !rawName) throw new Error('Berkas ZIP rusak');
  const name = rawName.replace(/\\/g, '/');
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) {
    throw new Error('Berkas arsip berisi lokasi yang tidak aman');
  }
  const segments = name.split('/');
  if (segments.some((s) => s === '..')) {
    throw new Error('Berkas arsip berisi lokasi yang tidak aman');
  }
  return name;
}

// Cari End Of Central Directory: pindai mundur dari akhir buffer
// (komentar ZIP maks 64KB, jadi cukup pindai 64KB + 22 byte terakhir).
function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  throw new Error('Berkas ZIP rusak atau tidak valid');
}


// --- Inflate berplafon untuk Node 13 (v0.31.1) ---
// zlib Node 13 mengabaikan maxOutputLength, jadi plafon zip-bomb tidak
// bisa diserahkan ke zlib di sana. Decoder DEFLATE (RFC 1951) ini
// memeriksa plafon SEBELUM menulis tiap byte/salinan: keluaran tidak
// pernah melewati cap. Node yang mendukung maxOutputLength tetap
// memakai jalur native (lebih cepat); dukungan dideteksi sekali.
let nativeCapSupported = null;
function probeNativeCap() {
  if (nativeCapSupported !== null) return nativeCapSupported;
  try {
    const probe = zlib.deflateRawSync(Buffer.alloc(100000));
    const out = zlib.inflateRawSync(probe, { maxOutputLength: 1000 });
    nativeCapSupported = out.length <= 1000;
  } catch (e) {
    nativeCapSupported = !!(e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError));
  }
  return nativeCapSupported;
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildHuffman(lengths) {
  const maxLen = Math.max.apply(null, lengths.concat([0]));
  const blCount = new Array(maxLen + 1).fill(0);
  for (const l of lengths) if (l) blCount[l]++;
  const nextCode = new Array(maxLen + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= maxLen; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  const table = new Map();
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (len) table.set((len << 16) | nextCode[len]++, sym);
  }
  return { table, maxLen };
}

function inflateRawCapped(comp, cap) {
  let bitPos = 0;
  const totalBits = comp.length * 8;
  function readBits(n) {
    let value = 0;
    for (let i = 0; i < n; i++) {
      if (bitPos >= totalBits) throw new Error('Berkas ZIP rusak');
      const bit = (comp[bitPos >> 3] >> (bitPos & 7)) & 1;
      value |= bit << i;
      bitPos++;
    }
    return value;
  }
  function decodeSymbol(huff) {
    let code = 0;
    for (let len = 1; len <= huff.maxLen; len++) {
      if (bitPos >= totalBits) throw new Error('Berkas ZIP rusak');
      code = (code << 1) | ((comp[bitPos >> 3] >> (bitPos & 7)) & 1);
      bitPos++;
      const sym = huff.table.get((len << 16) | code);
      if (sym !== undefined) return sym;
    }
    throw new Error('Berkas ZIP rusak');
  }
  let out = Buffer.alloc(Math.min(cap, 65536));
  let outLen = 0;
  function ensure(extra) {
    if (outLen + extra > cap) throw new Error('Isi ZIP terlalu besar');
    if (outLen + extra <= out.length) return;
    let size = Math.max(out.length * 2, outLen + extra, 65536);
    if (size > cap) size = cap;
    const next = Buffer.alloc(size);
    out.copy(next, 0, 0, outLen);
    out = next;
  }
  for (;;) {
    const bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      bitPos = Math.ceil(bitPos / 8) * 8;
      const bytePos = bitPos / 8;
      if (bytePos + 4 > comp.length) throw new Error('Berkas ZIP rusak');
      const len = comp.readUInt16LE(bytePos);
      const nlen = comp.readUInt16LE(bytePos + 2);
      if (len !== (nlen ^ 0xffff) || bytePos + 4 + len > comp.length) {
        throw new Error('Berkas ZIP rusak');
      }
      ensure(len);
      comp.copy(out, outLen, bytePos + 4, bytePos + 4 + len);
      outLen += len;
      bitPos = (bytePos + 4 + len) * 8;
    } else if (btype === 1 || btype === 2) {
      let litLengths;
      let distLengths;
      if (btype === 1) {
        litLengths = [];
        for (let i = 0; i < 288; i++) litLengths.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        distLengths = new Array(32).fill(5);
      } else {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clenLengths = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) clenLengths[CLEN_ORDER[i]] = readBits(3);
        const clenHuff = buildHuffman(clenLengths);
        const lengths = [];
        while (lengths.length < hlit + hdist) {
          const sym = decodeSymbol(clenHuff);
          if (sym < 16) {
            lengths.push(sym);
          } else if (sym === 16) {
            if (!lengths.length) throw new Error('Berkas ZIP rusak');
            const prev = lengths[lengths.length - 1];
            const repeat = 3 + readBits(2);
            for (let i = 0; i < repeat; i++) lengths.push(prev);
          } else if (sym === 17) {
            const repeat = 3 + readBits(3);
            for (let i = 0; i < repeat; i++) lengths.push(0);
          } else {
            const repeat = 11 + readBits(7);
            for (let i = 0; i < repeat; i++) lengths.push(0);
          }
        }
        if (lengths.length !== hlit + hdist) throw new Error('Berkas ZIP rusak');
        litLengths = lengths.slice(0, hlit);
        distLengths = lengths.slice(hlit);
        while (distLengths.length < 32) distLengths.push(0);
      }
      const litHuff = buildHuffman(litLengths);
      const distHuff = buildHuffman(distLengths);
      for (;;) {
        const sym = decodeSymbol(litHuff);
        if (sym < 256) {
          ensure(1);
          out[outLen++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          if (li >= LENGTH_BASE.length) throw new Error('Berkas ZIP rusak');
          const length = LENGTH_BASE[li] + readBits(LENGTH_EXTRA[li]);
          const dsym = decodeSymbol(distHuff);
          if (dsym >= DIST_BASE.length) throw new Error('Berkas ZIP rusak');
          const dist = DIST_BASE[dsym] + readBits(DIST_EXTRA[dsym]);
          if (dist > outLen) throw new Error('Berkas ZIP rusak');
          ensure(length);
          let from = outLen - dist;
          for (let i = 0; i < length; i++) out[outLen++] = out[from++];
        }
      }
    } else {
      throw new Error('Berkas ZIP rusak');
    }
    if (bfinal) break;
  }
  return out.slice(0, outLen);
}

function inflateCapped(comp, cap) {
  if (probeNativeCap()) {
    try {
      return zlib.inflateRawSync(comp, { maxOutputLength: cap });
    } catch (e) {
      if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError)) {
        throw new Error('Isi ZIP terlalu besar');
      }
      throw e;
    }
  }
  return inflateRawCapped(comp, cap);
}

// Iterasi entri satu per satu (dipakai readZip & extractZip) — fn menerima
// { name, isDir, method, data, mode } untuk SETIAP entri; data satu entri
// didekompresi lalu dilepas sebelum lanjut, jadi pemakaian memori tidak
// menumpuk sebesar seluruh isi arsip. maxTotal = plafon total byte
// terdekompresi (gabungan ukuran deklarasi sebagai filter awal + ukuran
// aktual sebagai penegak keras lewat maxOutputLength).
function forEachEntry(buf, fn, maxTotal = MAX_TOTAL_UNCOMPRESSED, opts = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.readUInt32LE(0) !== SIG_LOCAL) {
    throw new Error('Berkas ZIP rusak atau tidak valid');
  }
  const eocd = findEocd(buf);
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count > (opts.maxEntries || MAX_ENTRIES)) throw new Error('Berkas ZIP berisi terlalu banyak berkas');
  if (cdOffset >= buf.length) throw new Error('Berkas ZIP rusak');

  let off = cdOffset;
  let declaredTotal = 0;
  let actualTotal = 0;
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== SIG_CENTRAL) {
      throw new Error('Berkas ZIP rusak');
    }
    const method = buf.readUInt16LE(off + 10);
    const expectedCrc = buf.readUInt32LE(off + 16);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const extAttrs = buf.readUInt32LE(off + 38);
    const localOffset = buf.readUInt32LE(off + 42);
    const name = validateEntryName(buf.toString('utf8', off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;

    // Izin unix disimpan di 16 bit atas atribut eksternal (0 bila bukan zip unix).
    const mode = (extAttrs >>> 16) & 0o7777;
    const fileType = (extAttrs >>> 16) & 0o170000;
    const isDir = name.endsWith('/');
    if (isDir) { fn({ name, isDir: true, method, data: Buffer.alloc(0), mode }); continue; }
    // Ekstraksi arsip pengguna (v0.19.0): entri symlink/perangkat dan
    // berkas melewati plafon per berkas DILEWATI (dilaporkan pemanggil
    // lewat fn({skipped:true})), bukan ditulis sebagai berkas biasa.
    if (opts.skipSpecial && fileType && fileType !== 0o100000) {
      fn({ name, isDir: false, method, data: Buffer.alloc(0), mode, skipped: true, skipReason: 'special' });
      continue;
    }
    if (opts.maxPerFile && uncompSize > opts.maxPerFile) {
      fn({ name, isDir: false, method, data: Buffer.alloc(0), mode, skipped: true, skipReason: 'too-large' });
      continue;
    }

    // Filter awal (murah): jumlah ukuran yang dideklarasikan header.
    declaredTotal += uncompSize;
    if (declaredTotal > maxTotal) throw new Error('Isi ZIP terlalu besar');

    // Lompat ke local header untuk tahu offset data sebenarnya
    // (panjang nama/extra di local header bisa beda dari central).
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error('Berkas ZIP rusak');
    }
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const comp = buf.slice(dataStart, dataStart + compSize);
    if (comp.length !== compSize) throw new Error('Berkas ZIP tidak lengkap');

    // Penegak keras: budget dihitung dari byte AKTUAL yang sudah keluar,
    // dan plafon per berkas ditegakkan pada ukuran aktual juga — header
    // yang berbohong (deklarasi kecil, isi mengembang) berhenti di
    // min(sisa total, plafon per berkas), bukan cuma sisa total.
    const remaining = maxTotal - actualTotal;
    const cap = opts.maxPerFile ? Math.min(remaining, opts.maxPerFile) : remaining;
    let data;
    if (method === 0) {
      if (comp.length > cap) throw new Error('Isi ZIP terlalu besar');
      data = Buffer.from(comp);
    } else if (method === 8) {
      data = inflateCapped(comp, cap);
    } else throw new Error('Jenis kompresi ZIP tidak didukung');
    actualTotal += data.length;
    if (data.length !== uncompSize) throw new Error('Berkas ZIP rusak');
    // CRC32 dari central directory wajib cocok — arsip korup/termodifikasi
    // tidak boleh lolos sebagai isi yang sah.
    if (crc32(data) !== expectedCrc) throw new Error('Berkas ZIP rusak (CRC tidak cocok)');
    fn({ name, isDir: false, method, data, mode });
  }
}

// readZip(buf, opts) -> [{ name, isDir, method, data }]
// data sudah didekompresi (Buffer). Throw untuk ZIP rusak/berbahaya.
// opts.maxTotalUncompressed menimpa plafon dekompresi (dipakai tes).
function readZip(buf, opts = {}) {
  const out = [];
  forEachEntry(buf, (e) => out.push(e), opts.maxTotalUncompressed || MAX_TOTAL_UNCOMPRESSED, opts);
  return out;
}

// extractZip(buf, destDir, opts) -> jumlah file yang ditulis.
// Menulis entri satu per satu ke disk (memori tetap rendah untuk arsip
// besar seperti Nextcloud). opts.stripFirstSegment=true membuang segmen
// path pertama setiap entri (arsip resmi Nextcloud membungkus semuanya
// dalam folder "nextcloud/"). Tujuan akhir selalu diverifikasi masih di
// dalam destDir (pertahanan berlapis di atas validateEntryName).
function extractZip(buf, destDir, opts = {}) {
  const fs = require('fs');
  const path = require('path');
  const destAbs = path.resolve(destDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const destReal = fs.realpathSync(destAbs);
  const insideDest = (abs) => abs === destReal || abs.startsWith(destReal + path.sep);
  let written = 0;
  let currentTarget = null; // file yang sedang ditulis — dibersihkan bila ekstraksi gagal di tengah
  const skip = () => { if (opts.stats) opts.stats.skipped = (opts.stats.skipped || 0) + 1; };
  try {
    forEachEntry(buf, (e) => {
      let rel = e.name;
      if (opts.stripFirstSegment) {
        const idx = rel.indexOf('/');
        if (idx < 0) return; // entri akar tanpa segmen — lewati
        rel = rel.slice(idx + 1);
        if (!rel) return;
      }
      const target = path.resolve(destAbs, rel);
      if (target !== destAbs && !target.startsWith(destAbs + path.sep)) {
        throw new Error('Berkas arsip berisi lokasi yang tidak aman');
      }
      // Pemanggil boleh melarang target tertentu (mis. config/auth.json,
      // tong sampah) — entri itu dilewati dan dihitung, bukan ditulis.
      if (e.skipped || (opts.shouldSkip && opts.shouldSkip(target))) { skip(); return; }
      // Symlink yang SUDAH ADA di tujuan tidak pernah diikuti: folder
      // tautan ke luar membuat entri di bawahnya kabur dari dest, dan
      // berkas tautan membuat writeFile menimpa target di luar.
      let lst = null;
      try { lst = fs.lstatSync(target); } catch { /* belum ada */ }
      if (lst && lst.isSymbolicLink()) { skip(); return; }
      if (e.isDir) {
        fs.mkdirSync(target, { recursive: true });
        // Folder yang baru dibuat/ditemukan wajib realpath-nya di dest.
        let real = null;
        try { real = fs.realpathSync(target); } catch { /* abaikan */ }
        if (!real || !insideDest(real)) skip();
        return;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Verifikasi realpath folder induk per entri: symlink perantara
      // yang sudah ada di dest tidak boleh mengarahkan tulisan keluar.
      let parentReal = null;
      try { parentReal = fs.realpathSync(path.dirname(target)); } catch { /* abaikan */ }
      if (!parentReal || !insideDest(parentReal)) { skip(); return; }
      const finalTarget = path.join(parentReal, path.basename(target));
      let flst = null;
      try { flst = fs.lstatSync(finalTarget); } catch { /* belum ada */ }
      if (flst && flst.isSymbolicLink()) { skip(); return; }
      currentTarget = finalTarget;
      fs.writeFileSync(finalTarget, e.data, e.mode ? { mode: e.mode & 0o777 } : undefined);
      currentTarget = null;
      written++;
    }, opts.maxTotalUncompressed || MAX_TOTAL_UNCOMPRESSED, opts);
  } catch (e) {
    // Jangan tinggalkan file separuh jalan dari entri yang gagal ditulis.
    if (currentTarget) { try { fs.unlinkSync(currentTarget); } catch { /* abaikan */ } }
    throw e;
  }
  return written;
}

module.exports = { readZip, validateEntryName, extractZip, _inflateRawCapped: inflateRawCapped };
