'use strict';
// Izin pengguna terbatas (v0.30.0) — satu-satunya peta rute -> izin.
//
// Modelnya sengaja kecil dan default-deny:
// - Pemilik (owner, akun pertama di auth.json) selalu boleh semuanya.
// - Pengguna terbatas hanya boleh rute yang terdaftar eksplisit di bawah
//   sesuai centang izinnya. Rute yang TIDAK terdaftar = khusus pemilik,
//   termasuk rute baru di versi mendatang sampai sengaja ditambahkan
//   ke peta ini. Itu sebabnya Pengaturan, Terminal, token API, backup,
//   WebDAV, SSH, tunnel, proxy, hosting, aplikasi, database, log,
//   jadwal, link berbagi, speed test (memakai kuota data), dan plugin
//   (mengaktifkan = menjalankan kode dengan hak panel) otomatis
//   tertutup untuk pengguna terbatas.
// - 'any' = semua yang sudah masuk (info versi + ganti password sendiri).
//
// Centang yang lebih kuat mencakup yang lebih lemah: filesWrite
// mencakup filesRead (editor butuh membaca), serversControl mencakup
// serversView. Normalisasi dilakukan sekali di normalizePermissions()
// supaya server dan UI melihat izin efektif yang sama.
const PERMISSIONS = ['dashboard', 'filesRead', 'filesWrite', 'serversView', 'serversControl'];

function normalizePermissions(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const name of PERMISSIONS) out[name] = src[name] === true;
  if (out.filesWrite) out.filesRead = true;
  if (out.serversControl) out.serversView = true;
  return out;
}
function ownerPermissions() {
  const out = {};
  for (const name of PERMISSIONS) out[name] = true;
  return out;
}

// Urutan penting hanya untuk rute yang tumpang tindih pola; semua
// perbandingan di sini eksak atau regex berjangkar penuh.
const RULES = [
  // Semua yang sudah masuk.
  ['any', 'GET', /^\/api\/system\/info$/],
  ['any', 'POST', /^\/api\/change-password$/],
  // Sinkron tampilan ke akun (v0.45.0): tiap akun hanya membaca/
  // menulis catatannya sendiri (username dari sesi, bukan dari body).
  ['any', 'GET', /^\/api\/appearance$/],
  ['any', 'POST', /^\/api\/appearance$/],
  // Dashboard: lihat status, riwayat, status wake lock. Papan Tempel
  // (catatan pemilik), Aksi Cepat, dan Mode LAN tetap khusus pemilik.
  ['dashboard', 'GET', /^\/api\/status$/],
  ['dashboard', 'GET', /^\/api\/history$/],
  ['dashboard', 'GET', /^\/api\/system\/wakelock$/],
  // Berkas baca: daftar, cari, baca, unduh, pratinjau, ZIP, daftar
  // tong sampah, status Git. Link berbagi TIDAK termasuk — daftarnya
  // memuat token publik dan membuat link adalah eskalasi. Galeri juga
  // tidak: folder fotonya di luar jail Berkas.
  ['filesRead', 'GET', /^\/api\/files$/],
  ['filesRead', 'GET', /^\/api\/files\/roots$/],
  ['filesRead', 'GET', /^\/api\/files\/(search|search-content|trash|zip|read|download|preview)$/],
  ['filesRead', 'GET', /^\/api\/git\/status$/],
  // Berkas tulis: buat/ubah/pindah/hapus (ke tong sampah), unggah,
  // ekstrak, kompres, dan kelola tong sampah.
  ['filesWrite', 'POST', /^\/api\/files\/(extract|compress|create|write|mkdir|rename|delete|upload)$/],
  ['filesWrite', 'POST', /^\/api\/files\/trash\/(restore|delete|empty)$/],
  // Server lihat: daftar, log, insiden, template, kesehatan.
  ['serversView', 'GET', /^\/api\/processes$/],
  ['serversView', 'GET', /^\/api\/processes\/(logs|incidents|templates)$/],
  ['serversView', 'GET', /^\/api\/health$/],
  // Server kendali: HANYA start/stop/restart. Daftar/ubah/hapus
  // definisi server (perintah = eksekusi kode), konsol stdin, perintah
  // instal, dan backup per server tetap khusus pemilik.
  ['serversControl', 'POST', /^\/api\/processes\/(start|stop|restart)$/],
];

// 'owner' | 'any' | nama izin. Default 'owner' (default-deny).
function requiredPermission(method, pathname) {
  const m = String(method || '').toUpperCase();
  const p = String(pathname || '');
  for (const [perm, ruleMethod, re] of RULES) {
    if (m === ruleMethod && re.test(p)) return perm;
  }
  return 'owner';
}

// user: { role: 'owner'|'user', permissions } — bentuk dari
// auth.sessionUser(). Tanpa user valid selalu false.
function canAccess(user, method, pathname) {
  if (!user) return false;
  if (user.role === 'owner') return true;
  const need = requiredPermission(method, pathname);
  if (need === 'any') return true;
  if (need === 'owner') return false;
  return !!(user.permissions && user.permissions[need] === true);
}

module.exports = { PERMISSIONS, normalizePermissions, ownerPermissions, requiredPermission, canAccess };
