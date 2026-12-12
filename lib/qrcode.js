'use strict';
// Encoder QR tulisan tangan (v0.30.0) — zero dependency, mode byte
// (UTF-8), level koreksi kesalahan M, versi 1–10 (maksimal 213 byte,
// cukup untuk URL link berbagi lewat localhost/LAN/tunnel).
//
// Ditulis dari spesifikasi QR (ISO/IEC 18004): Reed–Solomon di GF(256)
// dengan polinom primitif 0x11D, interleave blok, delapan mask dengan
// penilaian penalti, bit format BCH (generator 0x537, mask 0x5412),
// dan bit versi BCH (generator 0x1F25) untuk versi >= 7. Smoke test
// memvalidasinya dengan vektor format/versi/generator yang dikenal
// plus dekoder independen di berkas tes (unmask -> baca codeword ->
// deinterleave -> sindrom RS nol -> parse segmen byte).

// Tabel per versi untuk EC level M:
// ec = codeword koreksi per blok; groups = [jumlah blok, codeword data
// per blok] (grup pendek dulu); align = pusat pola alignment;
// remainder = bit sisa sesudah codeword terakhir.
const VERSIONS = [
  null,
  { ec: 10, groups: [[1, 16]], align: [], remainder: 0 },
  { ec: 16, groups: [[1, 28]], align: [6, 18], remainder: 7 },
  { ec: 26, groups: [[1, 44]], align: [6, 22], remainder: 7 },
  { ec: 18, groups: [[2, 32]], align: [6, 26], remainder: 7 },
  { ec: 24, groups: [[2, 43]], align: [6, 30], remainder: 7 },
  { ec: 16, groups: [[4, 27]], align: [6, 34], remainder: 7 },
  { ec: 18, groups: [[4, 31]], align: [6, 22, 38], remainder: 0 },
  { ec: 22, groups: [[2, 38], [2, 39]], align: [6, 24, 42], remainder: 0 },
  { ec: 22, groups: [[3, 36], [2, 37]], align: [6, 26, 46], remainder: 0 },
  { ec: 26, groups: [[4, 43], [1, 44]], align: [6, 28, 50], remainder: 0 },
];
const MAX_VERSION = VERSIONS.length - 1;

function dataCapacityCodewords(version) {
  return VERSIONS[version].groups.reduce((sum, [count, per]) => sum + count * per, 0);
}
// Kapasitas byte mode: 4 bit mode + bit panjang (8 untuk v<=9, 16 v10).
function byteCapacity(version) {
  const bits = dataCapacityCodewords(version) * 8 - 4 - (version <= 9 ? 8 : 16);
  return Math.floor(bits / 8);
}
const MAX_BYTES = byteCapacity(MAX_VERSION); // 213

// --- GF(256) ---
const GF_EXP = new Array(512);
const GF_LOG = new Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

// Polinom generator Reed–Solomon derajat n: hasil kali (x - alpha^i)
// untuk i = 0..n-1. Koefisien dikembalikan dari derajat tertinggi.
function rsGenerator(n) {
  let poly = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], GF_EXP[i]); // poly[j] * alpha^i (konstanta)
      next[j + 1] ^= poly[j];               // poly[j] * x
    }
    poly = next;
  }
  // Susun ulang menjadi koefisien derajat tertinggi -> terendah.
  return poly.slice().reverse();
}
function rsRemainder(data, generator) {
  const n = generator.length - 1;
  const result = new Array(n).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    for (let i = 0; i < n; i++) result[i] ^= gfMul(generator[i + 1], factor);
  }
  return result;
}

// --- Bit stream data ---
class BitBuffer {
  constructor() { this.bits = []; }
  push(value, length) {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  get length() { return this.bits.length; }
  toBytes() {
    const out = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | (this.bits[i + j] || 0);
      out.push(b);
    }
    return out;
  }
}

function dataCodewords(bytes, version) {
  const capacityBits = dataCapacityCodewords(version) * 8;
  const bb = new BitBuffer();
  bb.push(0b0100, 4); // mode byte
  bb.push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) bb.push(b, 8);
  // Terminator + ratakan ke byte + byte pengisi EC 11 bergantian.
  bb.push(0, Math.min(4, capacityBits - bb.length));
  while (bb.length % 8 !== 0) bb.push(0, 1);
  for (let pad = 0xec; bb.length < capacityBits; pad ^= 0xec ^ 0x11) bb.push(pad, 8);
  return bb.toBytes();
}

// Bagi codeword data ke blok, hitung EC tiap blok, interleave
// data lalu EC, tambah bit sisa. Hasil: array bit 0/1.
function finalBits(bytes, version) {
  const spec = VERSIONS[version];
  const data = dataCodewords(bytes, version);
  const blocks = [];
  let offset = 0;
  for (const [count, per] of spec.groups) {
    for (let i = 0; i < count; i++) {
      blocks.push(data.slice(offset, offset + per));
      offset += per;
    }
  }
  const generator = rsGenerator(spec.ec);
  const ecBlocks = blocks.map((block) => rsRemainder(block, generator));
  const out = [];
  const pushByte = (b) => { for (let i = 7; i >= 0; i--) out.push((b >>> i) & 1); };
  const maxData = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) if (i < block.length) pushByte(block[i]);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const block of ecBlocks) pushByte(block[i]);
  }
  for (let i = 0; i < spec.remainder; i++) out.push(0);
  return out;
}

// --- Bit format & versi (BCH) ---
function formatBits(mask) {
  // Indikator EC level M = 00, jadi data 5 bit = 00 + mask 3 bit.
  const data = mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
  return (((data << 10) | rem) ^ 0x5412) & 0x7fff;
}
function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
  return ((version << 12) | rem) & 0x3ffff;
}

// --- Matriks ---
function buildMatrix(version, bits, mask) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(0));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y][x] = dark ? 1 : 0;
    isFunction[y][x] = true;
  };

  // Pola timing.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Pola finder + separator di tiga sudut.
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  // Pola alignment (kecuali yang menimpa finder).
  const centers = VERSIONS[version].align;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const corner = (i === 0 && j === 0) || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0);
      if (corner) continue;
      const cx = centers[j];
      const cy = centers[i];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // Cadangkan area bit format (diisi sesudah mask dipilih) + modul gelap.
  const reserveFormat = () => {
    for (let i = 0; i <= 5; i++) set(8, i, 0);
    set(8, 7, 0); set(8, 8, 0); set(7, 8, 0);
    for (let i = 9; i < 15; i++) set(14 - i, 8, 0);
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, 0);
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, 0);
    set(8, size - 8, 1); // modul gelap selalu
  };
  reserveFormat();
  // Bit versi (versi >= 7) di kanan-atas dan kiri-bawah.
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      set(size - 11 + (i % 3), Math.floor(i / 3), bit);
      set(Math.floor(i / 3), size - 11 + (i % 3), bit);
    }
  }

  // Tempatkan bit data zigzag dari kanan bawah, lewati kolom timing 6.
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x]) {
          modules[y][x] = bitIndex < bits.length ? bits[bitIndex] : 0;
          bitIndex++;
        }
      }
    }
  }

  // Terapkan mask hanya ke modul data.
  const maskBit = (x, y) => {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return false;
    }
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isFunction[y][x] && maskBit(x, y)) modules[y][x] ^= 1;
    }
  }

  // Bit format dua salinan.
  const fb = formatBits(mask);
  const getBit = (i) => (fb >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, getBit(i));
  set(8, 7, getBit(6));
  set(8, 8, getBit(7));
  set(7, 8, getBit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, getBit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, getBit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, getBit(i));
  set(8, size - 8, 1);
  return modules;
}

// Penalti mask (empat aturan spesifikasi) — mask dengan penalti
// terkecil dipilih supaya QR gampang dipindai.
function penalty(modules) {
  const size = modules.length;
  let score = 0;
  const lines = [];
  for (let y = 0; y < size; y++) lines.push(modules[y]);
  for (let x = 0; x < size; x++) lines.push(modules.map((row) => row[x]));
  for (const line of lines) {
    // Aturan 1: rentetan >= 5 modul sewarna.
    let runColor = line[0];
    let runLen = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === runColor) { runLen++; continue; }
      if (runLen >= 5) score += 3 + (runLen - 5);
      if (i < size) { runColor = line[i]; runLen = 1; }
    }
    // Aturan 3: pola mirip finder 1011101 dengan empat modul terang.
    const s = line.join('');
    for (let i = 0; i + 11 <= size; i++) {
      const w = s.slice(i, i + 11);
      if (w === '10111010000' || w === '00001011101') score += 40;
    }
  }
  // Aturan 2: blok 2x2 sewarna.
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = modules[y][x];
      if (modules[y][x + 1] === c && modules[y + 1][x] === c && modules[y + 1][x + 1] === c) score += 3;
    }
  }
  // Aturan 4: proporsi modul gelap menyimpang dari 50%.
  let dark = 0;
  for (const row of modules) for (const m of row) dark += m;
  const total = size * size;
  const k = Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
  score += k * 10;
  return score;
}

// encodeQr(text) -> { version, size, mask, rows: ['101..', ...] }
// rows tanpa quiet zone; penampil wajib menambah margin >= 4 modul.
function encodeQr(text) {
  const bytes = Buffer.from(String(text == null ? '' : text), 'utf8');
  if (!bytes.length) {
    const err = new Error('Teks QR kosong');
    err.statusCode = 400;
    throw err;
  }
  let version = 0;
  for (let v = 1; v <= MAX_VERSION; v++) {
    if (bytes.length <= byteCapacity(v)) { version = v; break; }
  }
  if (!version) {
    const err = new Error(`Alamat terlalu panjang untuk kode QR (maksimal ${MAX_BYTES} byte) — salin linknya saja`);
    err.statusCode = 400;
    throw err;
  }
  const bits = finalBits(bytes, version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const modules = buildMatrix(version, bits, mask);
    const score = penalty(modules);
    if (!best || score < best.score) best = { modules, mask, score };
  }
  return {
    version,
    size: best.modules.length,
    mask: best.mask,
    rows: best.modules.map((row) => row.join('')),
  };
}

module.exports = {
  encodeQr,
  MAX_BYTES,
  // Diekspos untuk smoke test vektor (bukan API publik panel).
  _internals: { VERSIONS, byteCapacity, dataCapacityCodewords, dataCodewords, finalBits, rsGenerator, formatBits, versionBits, GF_EXP, GF_LOG },
};
