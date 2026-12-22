'use strict';
// Link Berbagi per file (v0.10.0) — tautan publik TANPA login ke satu file
// di dalam jail file manager: GET /s/<token>.
//
// Aturan keamanan:
// - token = 16 byte acak crypto (32 hex) — tidak bisa ditebak.
// - path disimpan sebagai path relatif jail dan SELALU divalidasi ulang
//   lewat files.resolveSafe() — saat dibuat DAN saat dilayani (file bisa
//   saja sudah dipindah/dihapus -> 404).
// - hanya FILE; folder ditolak dengan pesan jujur (sarankan ZIP dulu).
// - kedaluwarsa / batas unduhan / pencabutan ditegakkan di server; semua
//   kegagalan di rute publik menghasilkan 404 yang sama (tidak membocorkan
//   alasan mana yang gagal).
// Semantik ttlHours: null/undefined = tanpa batas; 0 = kedaluwarsa
// seketika (expiresAt = sekarang); >0 = sekarang + sekian jam.
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');
const crypto = require('crypto');

function createShares(dataDir, files, resolveFiles) {
  const file = path.join(dataDir, 'shares.json');

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(raw) ? raw.filter((s) => s && typeof s.token === 'string' && typeof s.path === 'string') : [];
    } catch { return []; }
  }
  function save(list) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function statusOf(s, now = Date.now()) {
    if (s.revoked) return 'dicabut';
    if (s.expiresAt && now >= new Date(s.expiresAt).getTime()) return 'kedaluwarsa';
    if (s.maxDownloads != null && s.downloads >= s.maxDownloads) return 'habis';
    return 'aktif';
  }
  function pub(s) { return { ...s, status: statusOf(s), url: '/s/' + s.token }; }

  function list() { return load().map(pub); }

  function create(input = {}) {
    if (typeof input.path !== 'string' || !input.path) throw new Error('Pilih berkas yang akan dibagikan');
    const rootId = input.root === 'storage' ? 'storage' : 'home';
    const fx = rootId === 'storage' && resolveFiles ? resolveFiles('storage') : files;
    // resolveSafe melempar bila path keluar jail root terpilih.
    const abs = fx.resolveSafe(input.path);
    // Berkas rahasia + seluruh subpohon config/data tidak pernah bisa
    // dibagikan lewat link publik.
    if (fx.isSecretPath && fx.isSecretPath(abs)) {
      const err = new Error('Berkas ini dilindungi dan tidak dapat dibagikan');
      err.statusCode = 403;
      throw err;
    }
    const st = fs.statSync(abs); // melempar bila tidak ada — pesan fs apa adanya
    if (!st.isFile()) throw new Error('Hanya berkas yang dapat dibagikan. Untuk folder, unduh sebagai ZIP lalu bagikan berkas ZIP tersebut.');

    let expiresAt = null;
    if (input.ttlHours !== undefined && input.ttlHours !== null) {
      const ttl = Number(input.ttlHours);
      if (!Number.isFinite(ttl) || ttl < 0) throw new Error('Masa berlaku link tidak valid');
      expiresAt = new Date(Date.now() + ttl * 3600 * 1000).toISOString();
    }
    let maxDownloads = null;
    if (input.maxDownloads !== undefined && input.maxDownloads !== null) {
      const md = Number(input.maxDownloads);
      if (!Number.isInteger(md) || md < 1) throw new Error('Batas unduhan harus berupa bilangan bulat minimal 1, atau kosongkan untuk tanpa batas');
      maxDownloads = md;
    }

    const share = {
      token: crypto.randomBytes(16).toString('hex'),
      path: path.relative(fx.root, abs).split(path.sep).join('/'),
      root: rootId,
      createdAt: new Date().toISOString(),
      expiresAt,
      maxDownloads,
      downloads: 0,
      revoked: false,
    };
    const all = load();
    all.push(share);
    save(all);
    return pub(share);
  }

  function revoke(token) {
    const all = load();
    const s = all.find((x) => x.token === token);
    if (!s) throw new Error('Link berbagi tidak ditemukan');
    s.revoked = true;
    save(all);
    return pub(s);
  }

  // Untuk rute publik: kembalikan {share, abs} bila link aktif dan file
  // masih ada; SELAIN itu null (pemanggil menjawab 404 generik). Kuota
  // TIDAK dikonsumsi di sini — pemanggil mengonsumsinya lewat consume()
  // hanya setelah stream berkas berhasil dibuka, supaya kegagalan
  // header/stream tidak membakar kuota unduhan.
  function tryServe(token) {
    const all = load();
    const s = all.find((x) => x.token === token);
    if (!s) return null;
    if (statusOf(s) !== 'aktif') return null;
    let fx = files;
    if (s.root === 'storage') {
      if (!resolveFiles) return null;
      try { fx = resolveFiles('storage'); } catch { return null; }
    }
    let abs;
    try { abs = fx.resolveSafe(s.path); } catch { return null; }
    // Berkas yang kini menunjuk ke rahasia/subpohon config-data (mis.
    // diganti symlink) tidak pernah dilayani, walau link dibuat sebelumnya.
    if (fx.isSecretPath && fx.isSecretPath(abs)) return null;
    // TOCTOU (temuan 44): berkas DIBUKA dulu, lalu fd diverifikasi
    // menunjuk berkas yang sama dengan path ter-resolve (dev+ino).
    // Symlink yang ditukar di antara pemeriksaan dan pembukaan
    // membuat ino tidak cocok dan permintaan ditolak; stream sesudah
    // ini membaca dari fd, bukan membuka path lagi. Pemanggil wajib
    // menutup fd bila tidak jadi men-stream.
    let fd;
    try { fd = fs.openSync(abs, 'r'); } catch { return null; }
    try {
      const fst = fs.fstatSync(fd);
      if (!fst.isFile()) { fs.closeSync(fd); return null; }
      const real = fs.realpathSync(abs);
      const rst = fs.statSync(real);
      if (rst.dev !== fst.dev || rst.ino !== fst.ino) { fs.closeSync(fd); return null; }
      if (fx.isSecretPath && fx.isSecretPath(real)) { fs.closeSync(fd); return null; }
      return { share: pub(s), abs, fd, size: fst.size };
    } catch {
      try { fs.closeSync(fd); } catch { /* abaikan */ }
      return null;
    }
  }

  // Konsumsi satu kuota unduhan. Mengembalikan false bila link sudah
  // tidak aktif (balapan kuota/kedaluwarsa) — pemanggil menjawab 404.
  function consume(token) {
    const all = load();
    const s = all.find((x) => x.token === token);
    if (!s || statusOf(s) !== 'aktif') return false;
    s.downloads += 1;
    save(all);
    return true;
  }

  return { list, create, revoke, tryServe, consume, statusOf };
}
module.exports = { createShares };
