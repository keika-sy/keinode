// KeiNode demo statis (GitHub Pages) — mock API di browser.
// UI asli dari public/ dipakai apa adanya; berkas ini mencegat fetch
// /api/* dan WebSocket terminal, lalu menjawab dengan data contoh.
// Tidak ada server, tidak ada data asli, perubahan hanya di memori.
(function () {
  'use strict';
  var VERSION = '0.47.1';
  var now = Date.now();
  var iso = function (t) { return new Date(t).toISOString(); };

  // ---------- Data contoh ----------
  var files = {
    '': [
      { name: 'proyekku', path: 'proyekku', type: 'dir', symlink: false, size: 4096, mtime: iso(now - 864e5) },
      { name: 'situsku', path: 'situsku', type: 'dir', symlink: false, size: 4096, mtime: iso(now - 1728e5) },
      { name: 'catatan.txt', path: 'catatan.txt', type: 'file', symlink: false, size: 128, mtime: iso(now - 36e5) },
      { name: 'README.md', path: 'README.md', type: 'file', symlink: false, size: 214, mtime: iso(now - 2592e5) },
    ],
    proyekku: [
      { name: 'index.js', path: 'proyekku/index.js', type: 'file', symlink: false, size: 342, mtime: iso(now - 864e5) },
      { name: 'package.json', path: 'proyekku/package.json', type: 'file', symlink: false, size: 96, mtime: iso(now - 864e5) },
    ],
    situsku: [
      { name: 'index.html', path: 'situsku/index.html', type: 'file', symlink: false, size: 512, mtime: iso(now - 1728e5) },
      { name: 'style.css', path: 'situsku/style.css', type: 'file', symlink: false, size: 288, mtime: iso(now - 1728e5) },
    ],
  };
  var contents = {
    'README.md': '# Halo dari KeiNode\n\nIni berkas contoh di **mode demo**.\n\nSemua data di halaman ini contoh — tidak ada HP sungguhan di belakangnya.\n',
    'catatan.txt': 'Catatan contoh.\nTerminal, berkas, dan server di demo ini hanya simulasi di browser.\n',
    'proyekku/index.js': '// api-demo — server contoh\nconst http = require("http");\nhttp.createServer((req, res) => {\n  res.end(JSON.stringify({ ok: true, dari: "api-demo" }));\n}).listen(3000);\nconsole.log("api-demo jalan di port 3000");\n',
    'proyekku/package.json': '{\n  "name": "proyekku",\n  "scripts": { "start": "node index.js" }\n}\n',
    'situsku/index.html': '<!doctype html>\n<html lang="id">\n<head><meta charset="utf-8"><title>Situsku</title></head>\n<body><h1>Halo, ini situsku</h1><p>Di-hosting dari HP lewat KeiNode.</p></body>\n</html>\n',
    'situsku/style.css': 'body { font-family: sans-serif; margin: 2rem; }\nh1 { color: #17140f; }\n',
  };
  var notes = [
    { id: 'demo1', text: 'Selamat datang di demo KeiNode — semua data di sini contoh.', createdAt: iso(now - 36e5) },
    { id: 'demo2', text: 'Coba buka Terminal lalu ketik: help', createdAt: iso(now - 72e5) },
  ];
  function proc(name, command, cwd, status, port) {
    return {
      name: name, command: command, cwd: cwd, autostart: true, watchdog: false,
      memLimitMB: 0, limitAction: 'none', installCommand: null, installing: false,
      env: {}, envKeys: [], diskMB: 12, diskPartial: false, status: status,
      port: port, pid: status === 'running' ? 12345 : null, adopted: false,
      uptimeSeconds: status === 'running' ? 93784 : null,
      stats: status === 'running' ? { cpuPercent: 2.4, memMB: 48, uptimeSec: 93784 } : null,
      statsHistory: [], restartCount: 0, lastExit: null, pendingRestart: false, health: null,
    };
  }
  var processes = [
    proc('api-demo', ['node', 'index.js'], 'proyekku', 'running', 3000),
    proc('bot-contoh', ['python3', 'app.py'], 'proyekku', 'stopped', null),
  ];
  processes[0].health = { status: 'up', httpCode: 200, ms: 9, error: null, checkedAt: iso(now - 6e4), history: [{ t: iso(now - 6e4), status: 'up', httpCode: 200, ms: 9 }] };
  var sites = [{
    id: 'demo-site', name: 'situsku', root: 'situsku', port: 8100, autostart: true,
    createdAt: iso(now - 1728e5), processName: 'hosting-demo-site', status: 'running', pid: 12346,
    urls: { local: 'http://127.0.0.1:8100', lan: null },
    health: { status: 'up', httpCode: 200, ms: 12, error: null, checkedAt: iso(now - 6e4), history: [{ t: iso(now - 6e4), status: 'up', httpCode: 200, ms: 12 }] },
  }];
  var shares = [{
    token: 'demo-share-token', path: 'README.md', createdAt: iso(now - 36e5),
    expiresAt: iso(now + 864e5), maxDownloads: 5, downloads: 1, revoked: false,
    status: 'aktif', url: '/s/demo-share-token',
  }];
  // Bentuk sama persis lib/scheduler.js: mode daily memakai time
  // "HH:MM" (zona waktu HP) + intervalMinutes null; mode interval
  // sebaliknya. Jadwal hanya MENYALAKAN server (yang sudah berjalan
  // dilewati) — tidak ada aksi restart/stop/cron.
  var schedules = [
    { id: 'demo-sched', name: 'Nyalakan api-demo tiap malam', processName: 'api-demo',
      mode: 'daily', time: '03:00', intervalMinutes: null, enabled: true,
      createdAt: iso(now - 864e5 * 7), lastRunAt: iso(now - 864e5) },
    { id: 'demo-sched-2', name: 'Nyalakan bot-contoh tiap jam', processName: 'bot-contoh',
      mode: 'interval', time: null, intervalMinutes: 60, enabled: false,
      createdAt: iso(now - 864e5 * 2), lastRunAt: iso(now - 36e5) },
  ];
  var apps = [
    { id: '9router', name: '9Router', kind: 'detected', port: 20128, url: 'http://127.0.0.1:20128', homepage: '', checkPath: '/', status: 'offline', description: 'Perantara model AI. KeiNode hanya memeriksa apakah 9Router berjalan di port 20128; pemasangan dan pengelolaannya manual di luar KeiNode.' },
    { id: 'filebrowser', name: 'Filebrowser', kind: 'installable', port: 8082, url: 'http://127.0.0.1:8082', homepage: 'https://filebrowser.org', checkPath: '/', status: 'online', description: 'Pengelola berkas web dengan berbagi link dan pratinjau. KeiNode mengunduh rilis resmi dan memeriksa checksum-nya; nama pengguna admin-nya "admin" — buat password admin sendiri (minimal 12 karakter), lalu masuk sebagai admin.', install: { kind: 'download', version: '2.63.23', state: 'idle', stage: null, stageLabel: null, stageStates: null, error: null, installed: true } },
    { id: 'syncthing', name: 'Syncthing', kind: 'installable', port: 8384, url: 'http://127.0.0.1:8384', homepage: 'https://syncthing.net', checkPath: '/', status: 'not-installed', description: 'Sinkronisasi folder antarperangkat tanpa cloud, tanpa akun admin. Sesudah Start, pasangkan perangkat lain dari halaman Syncthing (Add Remote Device + setujui di kedua sisi), lalu bagikan foldernya.', install: { kind: 'pkg', state: 'idle', stage: null, stageLabel: null, stageStates: null, error: null, installed: false } },
    { id: 'nextcloud', name: 'Nextcloud', kind: 'installable', port: 8081, url: 'http://127.0.0.1:8081', homepage: 'https://nextcloud.com', checkPath: '/status.php', status: 'not-installed', description: 'Cloud pribadi untuk berkas, kalender, dan kontak. Pemasangan terpandu 3 tahap dengan PostgreSQL lokal; nama pengguna admin-nya "admin" — siapkan password admin (minimal 10 karakter) untuk tahap terakhir.', warning: 'Membutuhkan RAM sekitar 0,5–1 GB saat berjalan.', install: { kind: 'staged', stages: ['Paket Termux (PHP, PostgreSQL, nginx)', 'Database PostgreSQL', 'Aplikasi Nextcloud'], version: '35.0.3', state: 'idle', stage: null, stageLabel: null, stageStates: { 1: { state: 'idle', error: null, finishedAt: null }, 2: { state: 'idle', error: null, finishedAt: null }, 3: { state: 'idle', error: null, finishedAt: null } }, error: null, installed: false } },
    { id: 'python-fileserver', name: 'Server Berkas (Python)', kind: 'managed', port: 8000, url: 'http://127.0.0.1:8000', homepage: '', checkPath: '/', status: 'stopped', processName: 'app-python-fileserver', reachable: null, description: 'Server berkas sederhana dari Python untuk folder utama KeiNode, hanya di alamat lokal HP ini. Dapat dinyalakan dan dihentikan dari sini; siapa pun yang dapat menjangkau port-nya dapat membaca seluruh folder utama, termasuk config/ dan data/ KeiNode, tanpa password — jangan dirutekan ke Tunnel atau Mode LAN.' },
  ];
  var apiTokens = [
    { id: 'demo-token-1', name: 'skrip-monitor', scope: 'read', prefix: 'kn_demo123…', createdAt: now - 864e5, lastUsedAt: now - 36e5 },
  ];
  var alertsState = {
    webhook: { enabled: false, url: '', allowPrivate: false, events: ['process.down', 'process.up', 'backup.done'], hasSecret: false, lastDelivery: null },
    telegram: {
      enabled: false, hasBotToken: false, hasChatId: false,
      rules: { processDown: true, batteryLow: true, batteryThreshold: 20, diskFull: true, diskThreshold: 90 },
      cooldownMinutes: 60, lastDelivery: null,
    },
    webhookEvents: ['process.down', 'process.up', 'backup.done'],
    cooldownChoices: [5, 15, 30, 60, 180, 360],
  };
  var webdavState = {
    running: false, enabled: false, lan: false, port: 8083, boundHost: null, boundPort: null,
    restartRequired: false, root: 'proyekku', rootValid: true, rootError: null,
    readOnly: true, username: 'dav', hasPassword: true,
    url: 'http://127.0.0.1:8083/', lanUrl: null, lastError: null, maxUploadBytes: 2147483648,
  };
  var demoUsers = [
    { username: 'tamu', role: 'user', createdAt: iso(now - 864e5),
      permissions: { dashboard: true, filesRead: true, filesWrite: false, serversView: true, serversControl: false } },
  ];
  // QR contoh asli (hasil encoder KeiNode) untuk alamat demo ini.
  var demoQr = {"version": 3, "size": 29, "mask": 2, "rows": ["11111110000100011011101111111", "10000010000100000110101000001", "10111010100010101010101011101", "10111010110010000110101011101", "10111010101101110111101011101", "10000010100011111100001000001", "11111110101010101010101111111", "00000000101001001010000000000", "10111110011110100101001111100", "11100101010100000111111110001", "11010110000110011010010100000", "10101000100110111000100001010", "10101011110100010100110001100", "01010001100101101111111110001", "00010111000001110100101111100", "01101100111111011000000000010", "01001110101010110111000001100", "11101000110100001111101110101", "10111110110110011100110110100", "10010100011010101001101110010", "10001110000000000100111110111", "00000000100001101110100011111", "11111110010101110111101011100", "10000010111101001001100010001", "10111010110100100100111110110", "10111010111011001010100001111", "10111010100101111001101111110", "10000010000100110000111101010", "11111110110111000100000000100"]};
  var speedHistory = [
    { t: now - 1728e5, trigger: 'manual', ok: true, pingMs: 18.4, downloadMbps: 42.6, uploadMbps: 12.3, downBytes: 10000000, upBytes: 5000000, error: null },
    { t: now - 864e5, trigger: 'schedule', ok: true, pingMs: 21.1, downloadMbps: 38.9, uploadMbps: 11.8, downBytes: 10000000, upBytes: 5000000, error: null },
    { t: now - 36e5, trigger: 'manual', ok: true, pingMs: 16.7, downloadMbps: 47.2, uploadMbps: 13.5, downBytes: 10000000, upBytes: 5000000, error: null },
  ];
  var speedState = { schedule: 'off', schedules: ['off', '6h', '12h', '24h'], running: false,
    history: speedHistory, estimateBytes: 15000000, downloadBytes: 10000000, uploadBytes: 5000000,
    maxHistory: 100, endpoint: 'speed.cloudflare.com' };
  var demoPlugins = [
    { id: 'hello', name: 'Halo Status', version: '1.0.0',
      description: 'Plugin contoh KeiNode: kartu status di Dashboard, menu, dan rute /api/plugins/hello/status.',
      permissions: ['card', 'menu', 'route', 'log'], enabled: true, status: 'active', error: null,
      cards: 1, menu: [{ label: 'Status plugin contoh', path: 'status' }], routes: ['GET status'],
      logs: ['plugin contoh dimuat (demo)'] },
  ];
  function pluginsState() {
    return { pluginsDir: 'data/plugins', permissions: ['card', 'menu', 'route', 'log', 'notify'], plugins: demoPlugins };
  }
  var pinggyState = { installed: true, version: 'OpenSSH_9.9', status: 'stopped', mode: 'tcp', localPort: null, address: null, url: null, startedAt: null, expiresAt: null, ttlMinutes: 60, panelPort: 8080, sshPort: 8022, logs: [] };
  var wallpaperState = { has: false, loginVisible: false };
  var appearanceState = { sync: false, appearance: null, updatedAt: null };
  // State galeri demo (v0.47.1): satu sumber untuk GET + delete,
  // jadi Hapus permanen benar-benar menghilangkan item + total.
  var galleryFolders = [
    { id: 'DCIM/Camera', name: 'Camera', label: 'Camera', path: 'DCIM/Camera', total: 2, counts: { image: 1, video: 1, audio: 0 } },
    { id: 'Pictures/WhatsApp', name: 'WhatsApp', label: 'WhatsApp', path: 'Pictures/WhatsApp', total: 1, counts: { image: 1, video: 0, audio: 0 } },
    { id: 'Music', name: 'Music', label: 'Music', path: 'Music', total: 1, counts: { image: 0, video: 0, audio: 1 } },
    { id: 'Download', name: 'Download', label: 'Download', path: 'Download', total: 1, counts: { image: 0, video: 1, audio: 0 } },
  ];
  var galleryByFolder = {
    'DCIM/Camera': [
      { path: 'VID_contoh.mp4', name: 'VID_contoh.mp4', size: 5242880, mtime: iso(now - 36e5), kind: 'video', folder: 'DCIM/Camera' },
      { path: 'IMG_contoh.jpg', name: 'IMG_contoh.jpg', size: 1048576, mtime: iso(now - 72e5), kind: 'image', folder: 'DCIM/Camera' },
    ],
    'Pictures/WhatsApp': [
      { path: 'IMG_wa.jpg', name: 'IMG_wa.jpg', size: 524288, mtime: iso(now - 9e6), kind: 'image', folder: 'Pictures/WhatsApp' },
    ],
    'Music': [
      { path: 'lagu-contoh.mp3', name: 'lagu-contoh.mp3', size: 3145728, mtime: iso(now - 108e5), kind: 'audio', folder: 'Music' },
    ],
    'Download': [
      { path: 'klip-unduhan.mp4', name: 'klip-unduhan.mp4', size: 7340032, mtime: iso(now - 144e5), kind: 'video', folder: 'Download' },
    ],
  };
  function galleryFolderMeta(f) {
    var items = galleryByFolder[f.id] || [];
    var counts = { image: 0, video: 0, audio: 0 };
    items.forEach(function (it) { if (counts[it.kind] != null) counts[it.kind]++; });
    return { id: f.id, name: f.name, label: f.label, path: f.path, total: items.length, counts: counts };
  }
  // Validasi appearance demo meniru lib/appearance.js (v0.47.1).
  function normalizeDemoAppearance(raw) {
    var THEMES = ['light', 'dark', 'glass', 'win11', 'win7', 'winxp', 'win95', 'macos'];
    var PRESETS = ['pegunungan', 'tengah-malam', 'aurora', 'senja', 'hutan', 'grafit'];
    var WIDGETS = ['clock', 'cpu', 'ram', 'disk', 'battery', 'network', 'uptime', 'temp', 'load', 'processes', 'servers-online', 'notes', 'shortcuts', 'speedtest', 'schedules'];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (THEMES.indexOf(raw.theme) === -1) return null;
    var g = raw.glass;
    if (!g || typeof g !== 'object' || Array.isArray(g) || PRESETS.indexOf(g.preset) === -1) return null;
    if (!Array.isArray(raw.widgets) || raw.widgets.length > WIDGETS.length) return null;
    var seen = {}; var widgets = [];
    for (var i = 0; i < raw.widgets.length; i++) {
      var w = raw.widgets[i];
      if (!w || typeof w !== 'object' || WIDGETS.indexOf(w.id) === -1 || seen[w.id]) return null;
      seen[w.id] = 1;
      widgets.push({ id: w.id, size: w.size === 'wide' ? 'wide' : 'small' });
    }
    function clamp(v, min, max, fb) {
      var n = Number(v);
      if (!isFinite(n) || v === '' || v == null) return fb;
      return Math.min(max, Math.max(min, Math.round(n)));
    }
    return {
      theme: raw.theme,
      glass: {
        preset: g.preset, dim: clamp(g.dim, 0, 85, 45),
        cardOpacity: clamp(g.cardOpacity, 5, 95, 55),
        cardBlur: clamp(g.cardBlur, 0, 30, 18),
        blur: g.blur === true, useWallpaper: g.useWallpaper === true,
      },
      widgets: widgets,
    };
  }
  // Backup tersimpan per server (bentuk sama lib/serverbackups.js).
  var serverBackups = {
    'api-demo': [{ file: 'keinode-server-api-demo-20261221-120000.zip', size: 18432, createdAt: iso(now - 864e5) }],
    'bot-contoh': [],
  };
  var cfSelection = { accountId: null, tunnelId: null };
  var changelog = [
    { version: '0.47.1', title: 'Audit + rapihkan: deploy aman, WebDAV titik, CLI, performa', notes: ['Deploy ZIP memvalidasi port/target/symlink sebelum tukar dan mengembalikan isi lama bila pencatatan gagal. WebDAV memblokir berkas/folder diawali titik (.ssh/.env). CLI: PORT ramah, doctor tanpa Node, boot KEINODE_DIR ditulis installer. Dashboard riwayat 1 jam dari server, gzip index/xterm. Label Sinkronkan tampilan ke akun, Windows 95 Retro, galeri Hapus permanen/Buat link berbagi/Detail berkas.'] },
    { version: '0.47.0', title: 'Tampilan CLI: menu, status kaya, doctor, logs -f', notes: ['Perintah keinode tanpa argumen di terminal membuka menu interaktif (panah/j-k, Enter, q). keinode status menampilkan panel + uptime/CPU/RAM/baterai/proses, keinode doctor memeriksa Node/port/izin/Termux:Boot/baterai dengan saran, keinode logs -f mengikuti log berwarna per level, dan start/install punya spinner + progress bar di terminal. NO_COLOR/pipe tetap polos.'] },
    { version: '0.46.0', title: 'Deploy ZIP, Jeda Live, sparkline, drag-drop', notes: ['Hosting: tarik & letakkan ZIP berisi index.html untuk deploy satu langkah + redeploy aman staging. Dashboard: badge ONLINE/OFFLINE/JEDA, terakhir sinkron, tombol Jeda Live, sparkline tren CPU/RAM ±2 menit + Max. Berkas: drag-and-drop unggah. Console install/start/CLI berbanner smslant hijau + langkah berlabel, tanpa warna di pipe/NO_COLOR.'] },
    { version: '0.45.0', title: 'Sinkron tema ke akun', notes: ['Toggle Sinkronkan tema ke akun di kartu Tema Pengaturan (bawaan mati): tema, preset/slider kaca, dan susunan widget disimpan di server per akun, jadi perangkat lain yang masuk dengan akun yang sama langsung memakai tampilan yang sama. Mati = kembali per perangkat.'] },
    { version: '0.44.5', title: 'Hapus galeri permanen', notes: ['Tombol Hapus di galeri kini menghapus berkas permanen sesudah konfirmasi tidak bisa dipulihkan; tidak lagi masuk Tong Sampah. Tong Sampah Berkas biasa tidak berubah.'] },
    { version: '0.44.4', title: 'Widget jam bersih rata tengah', notes: ['Label JAM & SAPAAN dihapus; sapaan, jam, dan tanggal rata tengah. Aksi galeri: Hapus ke Tong Sampah, Unduh, Bagikan, Info dari tile/viewer/pemutar.'] },
    { version: '0.44.3', title: 'Perbaikan boot macet', notes: ['Panel tidak lagi berhenti di layar Memuat KeiNode sesudah update v0.44.2; penjaga boot menampilkan pesan + tombol Muat Ulang bila panel gagal dimuat lebih dari 10 detik.'] },
    { version: '0.44.2', title: 'Tombol panduan Dashboard dihapus', notes: ['Tombol tanda tanya panduan widget di Dashboard dihapus; panduan Widget Dashboard tetap di Bantuan, tombol panduan view lain tetap. Optimasi responsif: polling/render hemat saat tersembunyi, blur permukaan boros dimatikan, drag/listener ter-throttle.'] },
    { version: '0.44.1', title: 'Atur Widget di Pengaturan + scroll mode edit', notes: ['Atur Widget Dashboard dari Pengaturan; mode edit tetap bisa digulir, seret dari pegangan atau tahan.'] },
    { version: '0.44.0', title: 'Custom widget Dashboard', notes: ['Grid widget Dashboard bisa diatur: Atur Widget untuk seret urutan, sembunyikan, ubah ukuran, tambah widget (Proses Berjalan, Server Online, Catatan Cepat, Pintasan Aksi, Speedtest Terakhir, Jadwal), dan Reset Bawaan. Susunan tersimpan per perangkat.'] },
    { version: '0.43.1', title: 'Audit tampilan swarm: perbaikan visual', notes: ['Segmented Nama/Isi tidak terpotong, teks tema baru terbaca, scrim kepala halaman, gauge 360px, seek pemutar transparan.'] },
    { version: '0.43.0', title: 'Lima tema baru: Windows + macOS', notes: ['Tema Windows 11 Fluent, Windows 7 Aero, Windows XP Luna, Windows 95 retro, dan macOS di samping Klasik Terang/Gelap/Kaca. Windows 11/Windows 7/macOS berbagi wallpaper dan slider kaca; XP/95 berlatar tetap. Pemilih tema jadi grid kartu contoh warna.'] },
    { version: '0.42.0', title: 'Perbaikan swarm: keamanan, frontend, performa, demo', notes: ['Backend: bucket lockout yang sama untuk ganti password/TOTP + plafon percobaan per klien + semaphore scrypt, klasifikasi SQL diperketat, folder berisi berkas titik tertutup untuk pengguna terbatas, port cadangan diblokir dari Pinggy, header identitas proxy dibuang, backup parsial ditolak, status non-pemilik tanpa SSID/interface. Frontend: cari editor tidak mencuri fokus, Markdown aman dari karakter kontrol + rekursi dibatasi, aksi terikat root awal, pemutar jujur soal AbortError, toast/busy/routing hash. Performa: cache getprop/wifi/baterai, riwayat+health+settings hemat tulis/baca, app.js/style.css gzip+ETag, wallpaper stream, poller berhenti saat tab tersembunyi, xterm defer, antrean thumbnail video, slider Kaca rAF. Demo: tabel SQLite, backup server, tunnel Cloudflare, foto data-URI, video/audio jujur, rute tak dikenal 404.'] },
    { version: '0.41.3', title: 'Update langsung kerasa + editor geser samping', notes: ['Aset berversi supaya update langsung tampil tanpa hapus cache; editor baris panjang digeser ke samping, Bungkus baris tetap bisa dinyalakan.'] },
    { version: '0.41.2', title: 'Editor layar penuh Kaca + gutter ramping', notes: ['Editor layar penuh Tema Kaca membawa wallpaper sendiri, panel kaca, permukaan tembus; nomor baris lebih ramping.'] },
    { version: '0.41.1', title: 'Gutter editor ramping', notes: ['Lebar nomor baris editor mengikuti jumlah digit, padding rapat, font lebih kecil.'] },
    { version: '0.41.0', title: 'Tampilan editor naik kelas', notes: ['Editor kode: baris aktif tersorot, gutter nomor lebih jelas, bilah status monospace, bilah cari/ganti berpanel, dan di Tema Kaca permukaan editor tembus mengikuti slider dengan lantai keterbacaan.'] },
    { version: '0.40.0', title: 'Galeri per folder hasil pindai', notes: ['Kategori galeri kini folder hasil pindai penyimpanan bersama (tingkat atas + subfolder DCIM/Pictures/Movies/Music/Download) dengan jumlah media per folder; hanya folder terpilih yang dimuat 60 per halaman.', 'Pengelola Berkas punya switcher root Home Termux / Penyimpanan (/sdcard) dengan jail terpisah per root.'] },
    { version: '0.39.1', title: 'Pemutar rapih di Tema Kaca', notes: ['Bar pemutar tembus kaca mengikuti opasitas/blur kartu, seek bersih tanpa kotak, catatan streaming di bawah pemutar dihapus.'] },
    { version: '0.39.0', title: 'Pemutar media custom galeri', notes: ['Video dan audio diputar dengan pemutar custom KeiNode: seek ter-buffer, sebelumnya/berikutnya, volume, kecepatan, layar penuh.'] },
    { version: '0.38.2', title: 'Thumbnail video galeri tampil', notes: ['Thumbnail video kini dibuat dengan seek eksplisit + tangkap frame ke canvas (dimuat malas saat ubin mendekati layar); codec yang tidak didukung menampilkan label Thumbnail tidak tersedia.'] },
    { version: '0.38.1', title: 'Caption galeri di Berkas dihapus', notes: ['Teks keterangan di bawah Daftar/Galeri dihapus; prasyarat termux-setup-storage tetap di panduan galeri dan Bantuan.'] },
    { version: '0.38.0', title: 'Perbaikan audit tamu langsung', notes: ['Pengguna terbatas tidak lagi dapat mengakses berkas titik sensitif (.ssh, .env, riwayat shell) di Berkas. Pindah view mulai dari atas, dock tidak menutupi konten terbawah, ada spinner muat awal, teks view sadar peran, grafik riwayat berskala tetap 0-100% dengan sumbu waktu, konsol server tergulir terlihat, dan Bantuan menandai bagian khusus pemilik.'] },
    { version: '0.37.1', title: 'Logo masuk tidak dobel + terminal terbaca', notes: ['Logo kecil header disembunyikan di halaman masuk (logo besar hero tetap, tombol tema tetap), kembali sesudah masuk. Terminal Tema Kaca lantai alpha-nya 65% dengan teks putih supaya banner/prompt terbaca di wallpaper terang.'] },
    { version: '0.37.0', title: 'Halaman masuk naik kelas', notes: ['Halaman masuk berlogo besar, nama perangkat, jam + sapaan, dan status server ringkas di semua tema; wallpaper sendiri tampil sebelum login hanya bila pemilik mengizinkannya (bawaan mati). Nama pengguna diingat di perangkat, tombol mata + peringatan Caps Lock, animasi masuk dan goyang saat gagal. Di demo status publik + opt-in wallpaper disimulasikan.'] },
    { version: '0.36.3', title: 'Terminal tembus + widget Kaca', notes: ['Layar Terminal ikut tembus pandang di Tema Kaca mengikuti slider Opasitas kartu (berlantai 25%), tema Klasik tetap pekat. Dashboard Kaca bertambah gauge Penyimpanan + Baterai dan widget Jaringan, Uptime, Suhu baterai, Beban CPU.'] },
    { version: '0.36.2', title: 'Blur kartu Tema Kaca', notes: ['Slider Kekuatan blur kartu 0-30px: 0px membuat wallpaper tajam menembus kartu pada opasitas kecil; toggle lama kini berlabel Blur wallpaper.'] },
    { version: '0.36.1', title: 'Transparansi Tema Kaca', notes: ['Slider Opasitas kartu Tema Kaca kini 5-95% (sebelumnya 35-95%) dengan bawaan 55% untuk pengguna baru, dan dock, dialog, input, serta permukaan terminal/editor ikut berubah transparansinya secara langsung saat slider digeser.'] },
    { version: '0.36.0', title: 'Tema Kaca', notes: ['Tema ketiga Kaca di samping Klasik Terang/Gelap: kartu kaca transparan di atas enam preset gradasi atau wallpaper sendiri (diperkecil di perangkat, maksimal 5 MB), slider kegelapan/opasitas/blur, serta jam, sapaan, dan gauge CPU/RAM di Dashboard. Di demo wallpaper hanya hidup di memori browser.'] },
    { version: '0.35.2', title: 'Perbaikan alamat HTTP Pinggy', notes: ['Tautan dashboard.pinggy.io pada baris upsell Pinggy tidak lagi tertangkap sebagai alamat publik; alamat tunnel run.pinggy-free.link/free.pinggy.net yang tampil dan stabil, dan petunjuk Menyambung berubah saat tunnel berjalan.'] },
    { version: '0.35.1', title: 'Perbaikan alamat Pinggy', notes: ['Alamat publik Pinggy gratis berdomain pinggy-free.link kini dikenali, jadi status Tunnel Pinggy berubah menjadi berjalan dan alamatnya tampil; log ssh Pinggy membungkus baris panjang.'] },
    { version: '0.35.0', title: 'Tunnel Pinggy gratis ±60 menit', notes: ['Kartu Tunnel Pinggy di halaman Tunnel: mode TCP (host:port, untuk SSH Termux) dan HTTP (URL https, untuk panel/situs) lewat ssh ke free.pinggy.io tanpa akun. Paket gratis hidup ±60 menit, alamat berubah tiap sambungan, port database diblokir.'] },
    { version: '0.34.2', title: 'Perintah keinode restart', notes: ['CLI kini punya keinode restart: menghentikan KeiNode yang jalan, menunggu sampai benar-benar berhenti, lalu menyalakan lagi; bila belum jalan, langsung menyalakan dan mengatakannya terus terang.'] },
    { version: '0.34.1', title: 'Perintah keinode dari mana saja', notes: ['Installer Termux memasang symlink $PREFIX/bin/keinode ke CLI project, jadi keinode start/status/logs/stop jalan dari folder mana pun tanpa cd ~/keinode dulu; berkas lain di sana tidak ditimpa, melepasnya cukup rm $PREFIX/bin/keinode.'] },
    { version: '0.34.0', title: 'Perbaikan audit frontend, panduan, demo, dan docs', notes: ['Sesi kedaluwarsa kembali ke layar masuk, panduan Telegram/Cloudflare/plugin/token dilengkapi contoh konkret, Termux:API dan username admin katalog dijelaskan, salin yang gagal dinyatakan jujur, jebakan fokus sheet/drawer/galeri, font terbenam lokal tanpa CDN, demo diselaraskan bentuk API-nya (pencarian isi, jadwal, kesehatan, proxy, katalog), dan symlink Berkas dioperasikan sebagai tautan (bukan targetnya) dengan akar jail/config terlindungi dari ganti nama.'] },
    { version: '0.33.0', title: 'Perbaikan audit backend', notes: ['Temuan audit 15–35 dan backend 44–50 diperbaiki: cookie __Host- lewat Tunnel HTTPS, klasifikasi SQL per mesin, batas masuk global per pengguna, port WebDAV kustom terlarang dinamis, restore berstaging + rollback, SHA256 installer dipin, laporan backup yang dilewati, dan banyak pengerasan lain — batas jujurnya (LAN HTTP, DNS rebinding clone, probe generik) tertulis di catatan versi lengkap.'] },
    { version: '0.32.0', title: 'Perbaikan audit keamanan backend', notes: ['Sembilan temuan audit kritis/tinggi diperbaiki: plafon gunzip TAR.GZ di Node 13, SSRF webhook IPv6 mapped heksa, cek ulang sesi terminal + bunuh pohon shell, dotfile Hosting ditolak, fetch/pull Git hanya remote https publik tanpa perintah dari config repo, restore backup dengan pratinjau + password pemilik ulang, kunci SSH beropsi terkelola benar, dan race dump/query database ditutup.'] },
    { version: '0.31.0', title: 'Speed test dan plugin', notes: ['Speed test ping/unduh/unggah ke Cloudflare dengan riwayat grafik + jadwal otomatis (sekitar 15 MB kuota per jalan), dan sistem plugin folder-drop di data/plugins — mati sebagai bawaan, khusus pemilik, bukan sandbox.'] },
    { version: '0.30.0', title: 'Multi-pengguna dan QR link berbagi', notes: ['Pengguna terbatas dengan izin per fitur (Dashboard/Berkas/Panel Server), halaman unduh link berbagi, dan kode QR yang dibuat lokal.'] },
    { version: '0.29.0', title: 'WebDAV dan konsol query SQL', notes: ['Server WebDAV terkurung hanya-baca sebagai bawaan dan konsol query SQL MariaDB/PostgreSQL/SQLite dengan mode hanya-baca.'] },
    { version: '0.28.0', title: 'Token API, webhook, peringatan Telegram', notes: ['Token Bearer scope read/control untuk /api/v1/, webhook HMAC, dan peringatan Telegram dengan ambang + cooldown.'] },
    { version: '0.27.6', title: 'Banner terminal smslant', notes: ['Banner ASCII KEINODE hasil persis figlet -f smslant dari Termux.'] },
    { version: '0.27.0', title: 'Cubit untuk zoom terminal', notes: ['Cubit dua jari mengubah ukuran font terminal 5–20.'] },
    { version: '0.26.0', title: 'Tombol Panduan per fitur', notes: ['Tiap kartu fitur punya dialog panduan sendiri.'] },
    { version: '0.25.0', title: 'SSH, pembaruan, diagnostik', notes: ['Manajer SSH, periksa pembaruan, ekspor diagnostik tersensor.'] },
    { version: '0.24.0', title: 'Rute Tunnel + reverse proxy', notes: ['Cloudflare Tunnel mode token dan reverse proxy hostname lokal.'] },
  ];

  function status() {
    var cpu = 14 + Math.round(Math.random() * 14);
    return {
      hostname: 'keinode', platform: 'android', arch: 'arm64', nodeVersion: 'v24.0.0',
      device: { model: 'HP Android', androidVersion: '15' },
      network: { interfaces: [{ name: 'wlan0', address: '192.168.1.10' }], wifi: { ssid: 'WiFi Rumah' } },
      uptimeSeconds: 277200, processUptimeSeconds: 259200,
      cpu: { count: 8, model: 'ARM64', loadavg: [0.42, 0.38, 0.35], usagePercent: cpu },
      memory: { total: 8589934592, free: 4980736000, used: 3609198592, usedPercent: 42 },
      disk: { total: 274877906944, free: 151182848000, used: 123695058944, usedPercent: 45 },
      battery: { available: true, percentage: 78, status: 'DISCHARGING', temperature: 31.2, health: 'GOOD' },
      time: new Date().toISOString(),
    };
  }
  function history() {
    var points = [];
    for (var i = 59; i >= 0; i--) {
      points.push({
        t: now - i * 60000,
        cpuUsage: 12 + Math.round(10 * Math.abs(Math.sin(i / 6))),
        ramPercent: 40 + Math.round(4 * Math.sin(i / 9)),
        batteryPercent: 82 - Math.round((59 - i) / 15),
        diskPercent: 45,
      });
    }
    return { points: points };
  }

  var routes = {
    '/api/setup/status': function () {
      return { setup: true, authenticated: true, username: 'demo', role: 'owner',
        permissions: { dashboard: true, filesRead: true, filesWrite: true, serversView: true, serversControl: true } };
    },
    '/api/status': status,
    '/api/public/status': function () {
      return { running: true, hostname: 'keinode', uptimeSeconds: 277200,
        battery: { percent: 78, charging: false },
        loginWallpaper: !!(wallpaperState.has && wallpaperState.loginVisible) };
    },
    '/api/history': history,
    '/api/notes': function () { return notes; },
    '/api/processes': function () { return processes; },
    '/api/processes/templates': function () {
      return [
        { id: 'node', name: 'Node.js App', command: ['node', 'server.js'], desc: 'Aplikasi Node.js dengan berkas utama server.js' },
        { id: 'python', name: 'Python App', command: ['python3', 'app.py'], desc: 'Aplikasi Python dengan berkas utama app.py' },
        { id: 'bash', name: 'Bash Script', command: ['bash', 'start.sh'], desc: 'Skrip Bash dengan berkas utama start.sh' },
        { id: 'static', name: 'Situs Statis (Hosting)', command: null, desc: 'Situs statis dibuat di halaman Hosting' },
        { id: 'custom', name: 'Kustom', command: [], desc: 'Isi perintah sendiri sebagai daftar teks JSON' },
      ];
    },
    '/api/processes/incidents': function () { return []; },
    '/api/processes/logs': function () {
      return { logs: ['api-demo jalan di port 3000', 'GET / 200 3ms', 'GET /health 200 1ms'] };
    },
    '/api/apps': function () { return apps; },
    '/api/apps/install-status': function () { return { state: 'idle', error: null, logTail: [] }; },
    '/api/sites': function () { return sites; },
    '/api/runtimes': function () {
      return [
        { id: 'node', name: 'Node.js', pkg: 'nodejs', installed: true, version: '24.0.0', extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'php', name: 'PHP', pkg: 'php', installed: false, version: null, extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'python', name: 'Python', pkg: 'python', installed: true, version: '3.12.3', extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'go', name: 'Go', pkg: 'golang', installed: false, version: null, extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
      ];
    },
    '/api/runtimes/install-status': function () { return { state: 'idle', error: null, logTail: [] }; },
    '/api/databases': function () {
      var job = { kind: null, state: 'idle', error: null, logTail: [] };
      return [
        { id: 'mariadb', name: 'MariaDB', pkg: 'mariadb', port: 3306, installed: false, version: null, initialized: false, running: false, external: false, managedStatus: null, processName: 'db-mariadb', dataDir: 'data/databases/mariadb', job: job },
        { id: 'postgresql', name: 'PostgreSQL', pkg: 'postgresql', port: 5432, installed: false, version: null, initialized: false, running: false, external: false, managedStatus: null, processName: 'db-postgresql', dataDir: 'data/databases/postgresql', job: job },
        { id: 'sqlite', name: 'SQLite', pkg: 'sqlite', port: null, installed: true, version: '3.45.1', initialized: true, running: false, external: false, managedStatus: null, processName: null, dataDir: null, job: job },
      ];
    },
    '/api/databases/job': function () { return { kind: null, state: 'idle', error: null, logTail: [] }; },
    '/api/databases/list': function () { return { databases: [] }; },
    '/api/databases/sqlite': function () { return { files: [{ path: 'proyekku/toko.db', name: 'toko.db', size: 8192, mtime: iso(now - 36e5) }], scanned: 6, truncated: false }; },
    '/api/databases/sqlite/tables': function (q) {
      return { path: q.get('path') || 'proyekku/toko.db', tables: ['produk', 'penjualan', 'pengguna'] };
    },
    '/api/proxy': function () {
      return {
        running: true, port: 8090, lan: false, enabled: true, boundHost: '127.0.0.1', boundPort: 8090, lastError: null,
        mappings: [{ id: 'demo-proxy-1', hostname: 'blogku.localhost', port: 8100, label: 'situsku', createdAt: iso(now - 864e5) }],
      };
    },
    '/api/tunnel': function () {
      return { installed: true, version: '2026.11.0', status: 'stopped', mode: 'quick', url: null, startedAt: null, hasConnectorToken: false, hasApiToken: false, accountId: null, tunnelId: null, logs: [] };
    },
    '/api/tunnel/routes': function () { return { configured: !!cfSelection.tunnelId, hasApiToken: false, accountId: cfSelection.accountId, tunnelId: cfSelection.tunnelId, routes: [] }; },
    '/api/tunnel/cf/tunnels': function () {
      return {
        accounts: [{ accountId: 'demo-account', accountName: 'Akun Demo',
          tunnels: [{ id: 'demo-tunnel', name: 'keinode-demo', status: 'healthy' }] }],
        selected: { accountId: cfSelection.accountId, tunnelId: cfSelection.tunnelId },
      };
    },
    '/api/pinggy': function () { return pinggyState; },
    '/api/wallpaper': function () { return wallpaperState; },
    '/api/appearance': function () { return appearanceState; },
    '/api/ssh': function () {
      return { installed: true, sshdPath: '/data/data/com.termux/files/usr/bin/sshd', port: 8022, running: false, managed: false, managedStatus: null, hostKeys: true, passwordAuth: 'tidak diketahui', listenAddress: '0.0.0.0 / :: (semua antarmuka)', bindWarning: 'SSH mendengarkan SEMUA antarmuka jaringan (0.0.0.0/::): perangkat lain di jaringan yang sama dapat mencoba masuk. Gunakan password kuat atau autentikasi kunci, dan matikan SSH bila tidak dipakai.', username: 'demo', keys: [{ type: 'ssh-ed25519', comment: 'laptop-demo', fingerprint: 'SHA256:demo', options: 'restrict,no-pty' }], otherLines: 0 };
    },
    '/api/shares': function () { return shares; },
    '/api/schedules': function () { return schedules; },
    '/api/backup/list': function () { return { backups: [], schedule: 'off' }; },
    '/api/health': function () {
      return { intervalSec: 60, notifications: { enabled: true, available: true, testMode: false },
        items: {
          'server:api-demo': processes[0].health,
          'site:demo-site': sites[0].health,
        } };
    },
    '/api/system/info': function () { return { name: 'KeiNode', version: VERSION, nodeVersion: 'v24.0.0', uptimeSeconds: 259200, port: 8080, host: '127.0.0.1' }; },
    '/api/system/lan': function () { return { lanMode: false, effectiveHost: '127.0.0.1', restartRequired: false, lanUrl: null }; },
    '/api/system/wakelock': function () { return { state: 'held' }; },
    '/api/auth/sessions': function () {
      return { sessions: [{ id: 'demo-session', current: true, username: 'demo', role: 'owner', createdAt: now - 36e5, lastSeenAt: now, ip: '127.0.0.1', userAgent: navigator.userAgent }] };
    },
    '/api/auth/totp': function () { return { enabled: false }; },
    '/api/updates': function () { return { currentVersion: VERSION, changelog: changelog }; },
    '/api/settings/log-rotation': function () { return { logMaxMB: 2, files: 1 }; },
    '/api/settings/api-tokens': function () { return { tokens: apiTokens, scopes: ['read', 'control'], maxTokens: 20 }; },
    '/api/settings/alerts': function () { return alertsState; },
    '/api/settings/webdav': function () { return webdavState; },
    '/api/settings/users': function () {
      return { owner: { username: 'demo', role: 'owner',
        permissions: { dashboard: true, filesRead: true, filesWrite: true, serversView: true, serversControl: true } },
        users: demoUsers, maxUsers: 20 };
    },
    '/api/speedtest': function () { return speedState; },
    '/api/plugins': function () { return pluginsState(); },
    '/api/plugins/cards': function () {
      var hello = demoPlugins[0];
      if (!hello.enabled) return { cards: [], menu: [] };
      return { cards: [{ pluginId: 'hello', pluginName: 'Halo Status', title: 'Halo dari plugin',
        body: 'Plugin contoh aktif di mode demo. Di KeiNode asli kartu ini dirender plugin hello dan teksnya selalu di-escape panel.', error: null }],
        menu: [{ pluginId: 'hello', pluginName: 'Halo Status', label: 'Status plugin contoh', path: 'status' }] };
    },
    '/api/plugins/hello/status': function () {
      return { ok: true, plugin: 'hello', keinodeVersion: VERSION, activeSeconds: 3600, demo: true };
    },
    '/api/gallery': function (q) {
      var folders = galleryFolders.map(galleryFolderMeta);
      var byFolder = galleryByFolder;
      var folderId = q.get('folder') || folders[0].id;
      var all = byFolder[folderId] || [];
      var offset = Number(q.get('offset') || 0);
      var limit = Number(q.get('limit') || 60);
      var meta = folders.filter(function (f) { return f.id === folderId; })[0] || null;
      return {
        folders: q.get('folders') === '1' || !q.get('folder') ? folders : undefined,
        folder: meta, total: all.length, truncated: false,
        items: all.slice(offset, offset + limit),
      };
    },
    '/api/files/roots': function () {
      return { roots: [
        { id: 'home', name: 'Home Termux', available: true, error: null },
        { id: 'storage', name: 'Penyimpanan', available: true, error: null },
      ] };
    },
    '/api/files': function (q) {
      var p = q.get('path') || '';
      if (q.get('root') === 'storage') {
        var storageFiles = {
          '': [
            { name: 'DCIM', path: 'DCIM', type: 'dir', symlink: false, size: 4096, mtime: iso(now - 864e5) },
            { name: 'Download', path: 'Download', type: 'dir', symlink: false, size: 4096, mtime: iso(now - 864e5) },
            { name: 'catatan-sdcard.txt', path: 'catatan-sdcard.txt', type: 'file', symlink: false, size: 96, mtime: iso(now - 36e5) },
          ],
          'Download': [
            { name: 'dokumen-contoh.pdf', path: 'Download/dokumen-contoh.pdf', type: 'file', symlink: false, size: 204800, mtime: iso(now - 72e5) },
          ],
          'DCIM': [
            { name: 'Camera', path: 'DCIM/Camera', type: 'dir', symlink: false, size: 4096, mtime: iso(now - 864e5) },
          ],
        };
        return { path: p, entries: storageFiles[p] || [] };
      }
      return { path: p, entries: files[p] || [] };
    },
    '/api/files/read': function (q) {
      var p = q.get('path') || '';
      var c = contents[p];
      if (c == null) return { error: 'Berkas tidak ditemukan di demo' };
      return { path: p, content: c, size: c.length, mtimeMs: now - 864e5 };
    },
    '/api/files/trash': function () { return { items: [], totalSize: 0, retentionDays: 30 }; },
    '/api/files/search': function (q) {
      var needle = (q.get('q') || '').toLowerCase();
      var base = q.get('path') || '';
      var hits = [];
      Object.keys(files).forEach(function (dir) {
        if (base && dir !== base && dir.indexOf(base + '/') !== 0) return;
        files[dir].forEach(function (e) {
          if (e.name.toLowerCase().includes(needle)) hits.push({ path: e.path, type: e.type, size: e.size == null ? null : e.size });
        });
      });
      return { query: q.get('q') || '', path: base, results: hits, truncated: false };
    },
    '/api/files/search-content': function (q) {
      // Bentuk sama persis lib/files.js searchContent():
      // { query, path, matches: [{path, line, snippet}], scanned, skipped, truncated }
      var needle = (q.get('q') || '').toLowerCase();
      var base = q.get('path') || '';
      var matches = [];
      var scanned = 0;
      Object.keys(contents).forEach(function (path) {
        if (base && path.indexOf(base + '/') !== 0) return;
        scanned++;
        contents[path].split('\n').forEach(function (line, i) {
          if (needle && line.toLowerCase().indexOf(needle) !== -1 && matches.length < 200) {
            matches.push({ path: path, line: i + 1, snippet: line.trim().slice(0, 200) });
          }
        });
      });
      return { query: q.get('q') || '', path: base, matches: matches, scanned: scanned, skipped: 0, truncated: false };
    },
    '/api/git/status': function () { return { repo: false }; },
    '/api/logs': function (q) {
      var source = q.get('source') || 'server';
      var lines = source === 'tunnel'
        ? []
        : ['[demo] KeiNode v' + VERSION + ' jalan di http://127.0.0.1:8080', '[demo] api-demo jalan di port 3000', '[demo] situsku jalan di port 8100'];
      return { source: source, lines: lines, note: lines.length ? null : 'Belum ada log ' + source + '.' };
    },
  };

  function demoToast() {
    if (typeof window.toast === 'function') window.toast('Mode demo — perubahan tidak disimpan', 'info');
  }

  // Mutasi: simulasikan seperlunya di memori + toast demo.
  function mutate(path, method, body) {
    demoToast();
    if (path === '/api/gallery/delete' && method === 'POST') {
      var gfolder = body && body.folder; var gpath = body && body.path;
      var gitems = galleryByFolder[gfolder];
      if (!gitems || !gpath) return { error: 'Berkas tidak ditemukan', _status: 404 };
      var gidx = gitems.findIndex(function (it) { return it.path === gpath; });
      if (gidx === -1) return { error: 'Berkas tidak ditemukan', _status: 404 };
      gitems.splice(gidx, 1);
      return { ok: true, demo: true };
    }
    if (path === '/api/notes' && method === 'POST' && body && body.text) {
      var n = { id: 'demo' + Math.random().toString(36).slice(2, 8), text: String(body.text), createdAt: iso(Date.now()) };
      notes.unshift(n); return n;
    }
    if (path.indexOf('/api/notes/') === 0 && method === 'DELETE') {
      var id = decodeURIComponent(path.slice('/api/notes/'.length));
      notes = notes.filter(function (n) { return n.id !== id; });
      return { ok: true };
    }
    var bkpCreate = path.match(/^\/api\/processes\/([^/]+)\/backup$/);
    if (bkpCreate && method === 'POST') {
      var bname = decodeURIComponent(bkpCreate[1]);
      if (!serverBackups[bname]) return { error: 'Server tidak ditemukan' };
      var stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      var entry = { file: 'keinode-server-' + bname + '-' + stamp + '.zip', size: 18432, createdAt: iso(Date.now()) };
      serverBackups[bname].unshift(entry);
      var pruned = serverBackups[bname].splice(5).map(function (b) { return b.file; });
      return { ok: true, file: entry.file, size: entry.size, skipped: 0, pruned: pruned };
    }
    var bkpRestore = path.match(/^\/api\/processes\/([^/]+)\/backups\/restore$/);
    if (bkpRestore && method === 'POST') {
      return { ok: true, restartRequired: true, snapshot: 'pre-restore-demo', files: 3 };
    }
    var bkpDel = path.match(/^\/api\/processes\/([^/]+)\/backups\/(.+)$/);
    if (bkpDel && method === 'DELETE') {
      var dname2 = decodeURIComponent(bkpDel[1]);
      var dfile = decodeURIComponent(bkpDel[2]);
      if (serverBackups[dname2]) {
        serverBackups[dname2] = serverBackups[dname2].filter(function (b) { return b.file !== dfile; });
      }
      return { ok: true };
    }
    if (path === '/api/tunnel/cf/select' && body) {
      cfSelection = { accountId: body.accountId || null, tunnelId: body.tunnelId || null };
      return { installed: true, version: '2026.11.0', status: 'stopped', mode: 'token', url: null,
        startedAt: null, hasConnectorToken: false, hasApiToken: true,
        accountId: cfSelection.accountId, tunnelId: cfSelection.tunnelId, logs: [] };
    }
    if (path.indexOf('/api/processes/') === 0 && body && body.name) {
      var act = path.slice('/api/processes/'.length);
      processes.forEach(function (p) {
        if (p.name !== body.name) return;
        if (act === 'start' || act === 'restart') { p.status = 'running'; p.pid = 12345; p.uptimeSeconds = 5; p.port = p.port || 3000; }
        if (act === 'stop') { p.status = 'stopped'; p.pid = null; p.uptimeSeconds = null; }
      });
      return { ok: true };
    }
    if (/^\/api\/sites\/[^/]+\/(start|stop|restart)$/.test(path)) {
      var sact = path.split('/').pop();
      sites.forEach(function (s) { s.status = sact === 'stop' ? 'stopped' : 'running'; s.pid = sact === 'stop' ? null : 12346; });
      return { ok: true };
    }
    if (path === '/api/files/write' && body && body.path) {
      contents[body.path] = String(body.content || '');
      return { ok: true, size: contents[body.path].length, mtimeMs: Date.now() };
    }
    if (path === '/api/updates/check') {
      return { currentVersion: VERSION, changelog: changelog, available: true, updateAvailable: false, latestVersion: VERSION, message: 'KeiNode ini sudah versi terbaru yang dirilis.' };
    }
    if (path === '/api/settings/api-tokens' && method === 'POST') {
      var created = {
        id: 'demo-token-' + Math.random().toString(36).slice(2, 8),
        name: (body && body.name) || 'token-demo', scope: (body && body.scope) || 'read',
        prefix: 'kn_demo456…', createdAt: Date.now(), lastUsedAt: null,
        token: 'kn_demo-token-contoh-tidak-bisa-dipakai',
      };
      apiTokens.push({ id: created.id, name: created.name, scope: created.scope, prefix: created.prefix, createdAt: created.createdAt, lastUsedAt: null });
      return created;
    }
    if (path === '/api/settings/api-tokens' && method === 'PUT' && body) {
      apiTokens.forEach(function (t) { if (t.id === body.id && body.scope) t.scope = body.scope; });
      return apiTokens.filter(function (t) { return t.id === body.id; })[0] || { ok: true };
    }
    if (path === '/api/settings/api-tokens' && method === 'DELETE' && body) {
      apiTokens = apiTokens.filter(function (t) { return t.id !== body.id; });
      return { ok: true, revoked: 1 };
    }
    if (path === '/api/settings/alerts/webhook' && body) {
      var firstSecret = !!body.url && !alertsState.webhook.hasSecret;
      alertsState.webhook.url = body.url || '';
      alertsState.webhook.enabled = !!body.enabled && !!body.url;
      alertsState.webhook.allowPrivate = !!body.allowPrivate;
      if (Array.isArray(body.events)) alertsState.webhook.events = body.events;
      if (body.url) alertsState.webhook.hasSecret = true;
      var savedHook = JSON.parse(JSON.stringify(alertsState));
      if (firstSecret) savedHook.webhookSecret = 'whsec_demo-secret-contoh';
      return savedHook;
    }
    if (path === '/api/settings/alerts/webhook/rotate-secret') {
      alertsState.webhook.hasSecret = true;
      var rotated = JSON.parse(JSON.stringify(alertsState));
      rotated.webhookSecret = 'whsec_demo-secret-baru-contoh';
      return rotated;
    }
    if (path === '/api/settings/alerts/webhook/test') {
      alertsState.webhook.lastDelivery = { at: Date.now(), ok: true, status: 200, event: 'test', error: null };
      return { ok: true, status: 200, event: 'test' };
    }
    if (path === '/api/settings/alerts/telegram' && body) {
      if (body.clearBotToken) alertsState.telegram.hasBotToken = false;
      else if (body.botToken) alertsState.telegram.hasBotToken = true;
      if (body.clearChatId) alertsState.telegram.hasChatId = false;
      else if (body.chatId) alertsState.telegram.hasChatId = true;
      if (body.rules) alertsState.telegram.rules = body.rules;
      if (body.cooldownMinutes) alertsState.telegram.cooldownMinutes = body.cooldownMinutes;
      alertsState.telegram.enabled = !!body.enabled;
      return alertsState;
    }
    if (path === '/api/settings/alerts/telegram/test') {
      alertsState.telegram.lastDelivery = { at: Date.now(), ok: true, status: 200, event: 'test', error: null };
      return { ok: true, status: 200, event: 'test' };
    }
    if (path === '/api/settings/webdav' && body) {
      if (body.root !== undefined) webdavState.root = body.root;
      if (body.username) webdavState.username = body.username;
      if (body.password) webdavState.hasPassword = true;
      if (body.port) { webdavState.port = body.port; webdavState.url = 'http://127.0.0.1:' + body.port + '/'; }
      if (body.readOnly !== undefined) webdavState.readOnly = !!body.readOnly;
      if (body.lan !== undefined) { webdavState.lan = !!body.lan; webdavState.lanUrl = body.lan ? 'http://192.168.1.10:' + webdavState.port + '/' : null; }
      return webdavState;
    }
    if (path === '/api/settings/webdav/start') {
      webdavState.running = true; webdavState.enabled = true;
      webdavState.boundHost = webdavState.lan ? '0.0.0.0' : '127.0.0.1';
      webdavState.boundPort = webdavState.port;
      return webdavState;
    }
    if (path === '/api/settings/webdav/stop') {
      webdavState.running = false; webdavState.enabled = false;
      webdavState.boundHost = null; webdavState.boundPort = null;
      return webdavState;
    }
    if (path === '/api/databases/query' && body) {
      var sqlDemo = String(body.sql || '').trim();
      var firstDemo = (sqlDemo.match(/^[A-Za-z]+/) || [''])[0].toUpperCase();
      if (body.readOnly !== false && ['SELECT', 'PRAGMA', 'EXPLAIN', 'WITH'].indexOf(firstDemo) === -1) {
        return { error: 'Pernyataan ' + firstDemo + ' mengubah data — konsol dalam mode hanya-baca. Buka sakelar tulis dan konfirmasi untuk menjalankannya.' };
      }
      if (['SELECT', 'PRAGMA', 'EXPLAIN', 'WITH'].indexOf(firstDemo) !== -1) {
        return {
          ok: true, engine: body.engine, target: body.path || body.database, readOnly: body.readOnly !== false,
          kind: 'read', keyword: firstDemo, columns: ['id', 'nama', 'stok'],
          rows: [[1, 'Kopi', 12], [2, 'Teh', 30], [3, 'Gula', null]],
          rowCount: 3, returnedRows: 3, truncated: false, affectedRows: null,
          message: null, note: null, durationMs: 4,
        };
      }
      return {
        ok: true, engine: body.engine, target: body.path || body.database, readOnly: false,
        kind: 'write', keyword: firstDemo, columns: [], rows: [], rowCount: 0, returnedRows: 0,
        truncated: false, affectedRows: 1, message: '1 baris terpengaruh.', note: null, durationMs: 5,
      };
    }
    if (path === '/api/settings/users' && method === 'POST' && body) {
      var createdUser = { username: body.username || 'tamu', role: 'user', createdAt: iso(Date.now()),
        permissions: body.permissions || {} };
      demoUsers.push(createdUser);
      return createdUser;
    }
    if (path.indexOf('/api/settings/users/') === 0 && method === 'PUT' && body) {
      var uname = decodeURIComponent(path.slice('/api/settings/users/'.length));
      var found = null;
      demoUsers.forEach(function (u) { if (u.username === uname) { if (body.permissions) u.permissions = body.permissions; found = u; } });
      return found || { ok: true };
    }
    if (path.indexOf('/api/settings/users/') === 0 && method === 'DELETE') {
      var dname = decodeURIComponent(path.slice('/api/settings/users/'.length));
      demoUsers = demoUsers.filter(function (u) { return u.username !== dname; });
      return { ok: true };
    }
    if (path === '/api/shares' && method === 'POST' && body) {
      var share = { token: 'demo-share-token', path: body.path || 'catatan.txt', createdAt: iso(Date.now()),
        expiresAt: body.ttlHours ? iso(Date.now() + body.ttlHours * 36e5) : null,
        maxDownloads: body.maxDownloads || null, downloads: 0, revoked: false,
        status: 'aktif', url: '/s/demo-share-token' };
      shares.unshift(share);
      return share;
    }
    if (path === '/api/schedules' && method === 'POST' && body) {
      var job = { id: 'demo-sched-' + Math.random().toString(36).slice(2, 8),
        name: body.name || body.processName, processName: body.processName,
        mode: body.mode === 'interval' ? 'interval' : 'daily',
        time: body.mode === 'interval' ? null : (body.time || '07:30'),
        intervalMinutes: body.mode === 'interval' ? Math.max(5, Math.floor(body.intervalMinutes) || 60) : null,
        enabled: body.enabled !== false, createdAt: iso(Date.now()),
        lastRunAt: body.mode === 'interval' ? iso(Date.now()) : null };
      schedules.push(job);
      return job;
    }
    if (path.indexOf('/api/schedules/') === 0 && method === 'PUT' && body) {
      var sid = decodeURIComponent(path.slice('/api/schedules/'.length));
      var foundJob = null;
      schedules.forEach(function (j) {
        if (j.id !== sid) return;
        if (body.enabled !== undefined) j.enabled = !!body.enabled;
        foundJob = j;
      });
      return foundJob || { ok: true };
    }
    if (path.indexOf('/api/schedules/') === 0 && method === 'DELETE') {
      var did = decodeURIComponent(path.slice('/api/schedules/'.length));
      schedules = schedules.filter(function (j) { return j.id !== did; });
      return { ok: true };
    }
    if (path === '/api/speedtest/run') {
      var entry = { t: Date.now(), trigger: 'manual', ok: true, pingMs: 15.9,
        downloadMbps: 45 + Math.round(Math.random() * 60) / 10, uploadMbps: 12 + Math.round(Math.random() * 30) / 10,
        downBytes: 10000000, upBytes: 5000000, error: null };
      speedHistory.push(entry);
      var out = JSON.parse(JSON.stringify(speedState)); out.entry = entry;
      return out;
    }
    if (path === '/api/speedtest/schedule' && body) { speedState.schedule = body.schedule || 'off'; return speedState; }
    if (path === '/api/speedtest/history' && method === 'DELETE') {
      var cleared = speedHistory.length; speedHistory.length = 0; return { ok: true, cleared: cleared };
    }
    if (path === '/api/plugins/rescan') return pluginsState();
    if (/^\/api\/plugins\/[^/]+\/enable$/.test(path) && body) {
      demoPlugins.forEach(function (pl) {
        pl.enabled = !!body.enabled;
        pl.status = pl.enabled ? 'active' : 'disabled';
        pl.cards = pl.enabled ? 1 : 0;
        pl.menu = pl.enabled ? [{ label: 'Status plugin contoh', path: 'status' }] : [];
        pl.routes = pl.enabled ? ['GET status'] : [];
      });
      return { plugin: demoPlugins[0] };
    }
    if (path === '/api/backup/restore/preview') {
      return { ok: true, version: VERSION, createdAt: iso(now - 864e5), ownerUsername: 'demo',
        limitedUsers: 1, hasConfig: true, hasData: true, configFiles: 6, configBytes: 4096,
        dataFiles: 12, dataBytes: 65536, totalFiles: 18, totalBytes: 69632, ignoredFiles: 0,
        entries: [{ name: 'config/auth.json', size: 512 }, { name: 'data/notes.json', size: 1024 }],
        entriesTruncated: false,
        warning: 'Backup Lengkap setara kredensial root KeiNode: memulihkannya mengganti akun pemilik, secret 2FA, token, dan kode plugin dengan isi backup ini.' };
    }
    if (path === '/api/backup/restore') return { ok: true, restartRequired: true, snapshot: 'pre-restore-demo', restoredFrom: iso(now - 864e5) };
    if (path === '/api/health/check') {
      var h = { status: 'up', httpCode: 200, ms: 12, error: null, checkedAt: iso(Date.now()), history: [] };
      return body && body.key ? { key: body.key, health: h } : { ok: true, health: h };
    }
    if (path === '/api/pinggy/start') {
      var pmode = body && body.mode === 'http' ? 'http' : 'tcp';
      var pport = body && Number(body.port);
      if (pport === 3306 || pport === 5432) return { error: 'Port database diblokir dari tunnel publik (demo)' };
      pinggyState = { installed: true, version: 'OpenSSH_9.9', status: 'online', mode: pmode, localPort: pport || 8022,
        address: pmode === 'http' ? 'https://demo-abc.run.pinggy-free.link' : 'demo-abc.run.pinggy-free.link:45678',
        url: pmode === 'http' ? 'https://demo-abc.run.pinggy-free.link' : null,
        startedAt: Date.now(), expiresAt: Date.now() + 3600000, ttlMinutes: 60, panelPort: 8080, sshPort: 8022,
        logs: ['[demo] ssh Pinggy tersambung (simulasi)'] };
      return Object.assign({ ok: true }, pinggyState);
    }
    if (path === '/api/appearance') {
      if (!body || typeof body.sync !== 'boolean') {
        return { error: 'sync harus boolean', _status: 400 };
      }
      var normalized = null;
      if (body.appearance != null) {
        normalized = normalizeDemoAppearance(body.appearance);
        if (!normalized) return { error: 'Tampilan tidak sah (tema/preset/widget tidak dikenal)', _status: 400 };
      }
      appearanceState = {
        sync: body.sync,
        appearance: normalized || appearanceState.appearance,
        updatedAt: Date.now(),
      };
      return appearanceState;
    }
    if (path === '/api/wallpaper/login-visibility') {
      wallpaperState.loginVisible = !!(body && body.enabled);
      return wallpaperState;
    }
    if (path === '/api/wallpaper' && method === 'DELETE') { wallpaperState = { has: false, loginVisible: wallpaperState.loginVisible, removed: true }; return wallpaperState; }
    if (path === '/api/pinggy/stop') {
      pinggyState = { installed: true, version: 'OpenSSH_9.9', status: 'stopped', mode: pinggyState.mode, localPort: null, address: null, url: null, startedAt: null, expiresAt: null, ttlMinutes: 60, panelPort: 8080, sshPort: 8022, logs: pinggyState.logs };
      return pinggyState;
    }
    if (path === '/api/proxy/mappings/test') {
      return { ok: true, hostname: 'blogku.localhost', port: 8100, status: 'up', label: 'Sehat', httpCode: 200, ms: 9, error: null,
        dnsNote: 'Tes ini hanya memeriksa layanan tujuan di HP ini; resolusi DNS hostname terjadi di browser dan tidak ikut dites.' };
    }
    // Rute yang tidak disimulasikan dinyatakan jujur (v0.42.0), bukan
    // pura-pura berhasil { ok: true }.
    return { error: 'Fitur ini tidak disimulasikan di demo KeiNode (' + method + ' ' + path + '). Di KeiNode asli rute ini bekerja sungguhan.' };
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input.url;
    var u;
    try { u = new URL(url, location.href); } catch (e) { return realFetch(input, init); }
    if (u.pathname.indexOf('/api/') !== 0) return realFetch(input, init);
    var method = ((init && init.method) || 'GET').toUpperCase();
    var body = null;
    try { body = init && init.body ? JSON.parse(init.body) : null; } catch (e) { /* abaikan */ }
    // Unduhan berkas lewat fetch (Backup Lengkap): berkas contoh
    // sungguhan yang terunduh, bukan JSON menyamar ZIP / 404 Pages.
    if (method === 'GET' && u.pathname === '/api/backup/download') {
      demoToast();
      return Promise.resolve(new Response(
        'Ini berkas contoh dari demo KeiNode v' + VERSION + '.\nDi KeiNode asli, tombol ini mengunduh Backup Lengkap ZIP berisi config + data.\n',
        { status: 200, headers: {
          'Content-Type': 'text/plain;charset=utf-8',
          'Content-Disposition': 'attachment; filename="keinode-backup-demo.txt"',
          'X-KeiNode-Backup-Skipped': JSON.stringify({ total: 0, symlink: 0, emptyDir: 0, unreadable: 0, special: 0 }),
        } }));
    }
    if (method === 'POST' && u.pathname === '/api/wallpaper') {
      var blob = init && init.body;
      if (blob && blob.size > 5 * 1024 * 1024) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'Wallpaper terlalu besar (maksimal 5 MB)' }), { status: 413, headers: { 'Content-Type': 'application/json' } }));
      }
      wallpaperState = { has: true, ext: 'jpg', size: blob ? blob.size : 0, updatedAt: Date.now(), loginVisible: wallpaperState.loginVisible };
      try {
        if (blob) document.documentElement.style.setProperty('--glass-wallpaper-url', "url('" + URL.createObjectURL(blob) + "')");
      } catch (e) { /* abaikan */ }
      demoToast();
      return Promise.resolve(new Response(JSON.stringify(wallpaperState), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    var data;
    if (method === 'GET' && /^\/api\/shares\/[^/]+\/qr$/.test(u.pathname)) {
      data = { url: 'https://keika-sy.github.io/keinode/', version: demoQr.version, size: demoQr.size, rows: demoQr.rows };
    } else if (method === 'GET' && /^\/api\/processes\/[^/]+\/backups$/.test(u.pathname)) {
      var sbName = decodeURIComponent(u.pathname.split('/')[3]);
      data = serverBackups[sbName]
        ? { backups: serverBackups[sbName] }
        : { error: 'Server tidak ditemukan' };
    } else if (method === 'GET' && routes[u.pathname]) data = routes[u.pathname](u.searchParams);
    else if (method === 'GET') {
      data = { error: 'Fitur ini tidak disimulasikan di demo KeiNode (GET ' + u.pathname + '). Di KeiNode asli rute ini bekerja sungguhan.' };
    }
    else data = mutate(u.pathname, method, body);
    var statusCode = data && data._status ? data._status : (data && data.error ? 404 : 200);
    if (data && data._status) delete data._status;
    return Promise.resolve(new Response(JSON.stringify(data), {
      status: statusCode, headers: { 'Content-Type': 'application/json' },
    }));
  };

  // ---------- Unduh/unggah simulasi (temuan 42) ----------
  // Tautan unduh biasa (<a href="/api/...">) dan tombol ZIP folder
  // adalah navigasi halaman: di GitHub Pages itu 404. Di demo keduanya
  // dicegat dan menghasilkan berkas contoh yang benar-benar terunduh.
  function demoDownload(filename, text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    demoToast();
  }
  document.addEventListener('click', function (e) {
    var zipBtn = e.target.closest ? e.target.closest('#zipCurrentBtn') : null;
    if (zipBtn) {
      e.preventDefault(); e.stopPropagation();
      demoDownload('keinode-demo-folder.txt',
        'Ini berkas contoh dari demo KeiNode v' + VERSION + '.\nDi KeiNode asli, tombol ZIP folder ini mengunduh arsip ZIP folder yang sedang dibuka.\n');
      return;
    }
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('/api/') !== 0) return;
    e.preventDefault();
    var name = 'keinode-demo-unduhan.txt';
    try {
      var du = new URL(href, location.href);
      var wanted = du.searchParams.get('path') || du.searchParams.get('name') || du.searchParams.get('file');
      if (wanted) name = wanted.split('/').pop() || name;
      if (du.pathname === '/api/settings/export') name = 'keinode-ekspor-demo.txt';
      if (du.pathname === '/api/diagnostics/download') name = 'keinode-diagnostik-demo.txt';
    } catch (err) { /* nama bawaan */ }
    var body = contents[(new URL(href, location.href)).searchParams.get('path') || ''];
    demoDownload(name, body || ('Ini berkas contoh dari demo KeiNode v' + VERSION + '.\nDi KeiNode asli, tautan ini mengunduh berkas sungguhan dari HP.\n'));
  }, true);

  // Unggah berkas memakai XHR (progress), bukan fetch: tanpa cegatan
  // ini unggahan demo POST ke GitHub Pages dan gagal 404. XHR palsu
  // ini mensimulasikan progress + sukses dan berkasnya muncul di daftar.
  var RealXHR = window.XMLHttpRequest;
  function DemoXHR() {
    this.upload = {};
    this.status = 0;
    this.responseText = '';
    this._url = '';
  }
  DemoXHR.prototype.open = function (method, url) { this._method = method; this._url = url; };
  DemoXHR.prototype.setRequestHeader = function () {};
  DemoXHR.prototype.send = function (file) {
    var self = this;
    var total = file && file.size ? file.size : 1;
    var steps = [25, 55, 85, 100];
    var i = 0;
    var tick = function () {
      if (self.upload.onprogress) {
        self.upload.onprogress({ lengthComputable: true, loaded: Math.round(total * steps[i] / 100), total: total });
      }
      i++;
      if (i < steps.length) { setTimeout(tick, 120); return; }
      try {
        var u = new URL(self._url, location.href);
        // Deploy ZIP Hosting (v0.46.0): simulasikan situs baru/redeploy
        // di memori — nama sama tanpa overwrite menjawab 409 seperti asli.
        if (u.pathname === '/api/sites/deploy') {
          // Validasi dasar meniru server asli (v0.47.1): nama wajib
          // maks 60, port sah/tidak cadangan/tidak bentrok, berkas
          // .zip maks 50 MB berisi index.html.
          var failDeploy = function (status, message) {
            self.status = status;
            self.responseText = JSON.stringify({ error: message });
            demoToast();
            if (self.onload) self.onload();
          };
          var dname = (u.searchParams.get('name') || '').trim();
          if (!dname) return failDeploy(400, 'Nama situs wajib diisi');
          if (dname.length > 60) return failDeploy(400, 'Nama situs maksimal 60 karakter');
          if (!file || !/\.zip$/i.test(file.name || '')) return failDeploy(400, 'Deploy Hosting hanya menerima berkas .zip');
          if (total > 50 * 1024 * 1024) return failDeploy(413, 'ZIP terlalu besar (maksimal 50 MB)');
          var dportRaw = u.searchParams.get('port');
          var dport = dportRaw ? Number(dportRaw) : null;
          if (dportRaw && (!Number.isInteger(dport) || dport < 1024 || dport > 65535)) {
            return failDeploy(400, 'Port harus bilangan bulat 1024–65535');
          }
          var RESERVED = [8080, 8022, 8090, 8081, 8082, 8384, 20128, 3306, 5432, 6379, 27017];
          if (dport && RESERVED.indexOf(dport) !== -1) {
            return failDeploy(400, 'Port ' + dport + ' dipakai layanan KeiNode lain');
          }
          var existingSite = sites.filter(function (x) { return x.name.toLowerCase() === dname.toLowerCase(); })[0];
          if (dport && sites.some(function (x) { return x.port === dport && x !== existingSite; })) {
            return failDeploy(409, 'Port ' + dport + ' sudah dipakai situs lain');
          }
          var finishDeploy = function () {
          if (existingSite && u.searchParams.get('overwrite') !== '1') {
            self.status = 409;
            self.responseText = JSON.stringify({ error: 'Situs "' + existingSite.name + '" sudah ada — konfirmasi untuk menimpa isinya (deploy ulang)', needsOverwrite: true });
            demoToast();
            if (self.onload) self.onload();
            return;
          }
          var site = existingSite || {
            id: 'demo-site-' + Math.random().toString(36).slice(2, 8), name: dname,
            root: 'sites/' + dname.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            port: 8100 + sites.length, autostart: false, createdAt: iso(Date.now()),
            processName: 'hosting-demo', status: 'running', pid: 12347,
            urls: { local: 'http://127.0.0.1:' + (8100 + sites.length), lan: null }, health: null,
          };
          if (dport) { site.port = dport; site.urls = { local: 'http://127.0.0.1:' + dport, lan: null }; }
          site.status = 'running'; site.pid = 12347;
          if (!existingSite) sites.push(site);
          self.status = existingSite ? 200 : 201;
          self.responseText = JSON.stringify(Object.assign({}, site, {
            deployed: { files: 3, bytes: total, skipped: 0 }, redeploy: !!existingSite,
          }));
          demoToast();
          if (self.onload) self.onload();
          };
          // Nama entri ZIP tersimpan polos di header lokal/pusat:
          // index.html terdeteksi tanpa membuka kompresi. Berkas
          // tanpa arrayBuffer (harness uji) melewati cek ini.
          if (file && typeof file.arrayBuffer === 'function') {
            file.arrayBuffer().then(function (buf) {
              var bytes = new Uint8Array(buf);
              var text = '';
              for (var bi = 0; bi < bytes.length; bi += 8192) {
                text += String.fromCharCode.apply(null, bytes.subarray(bi, bi + 8192));
              }
              if (text.indexOf('index.html') === -1) {
                return failDeploy(400, 'ZIP tidak berisi index.html (di akar atau satu folder teratas)');
              }
              finishDeploy();
            }).catch(function () { finishDeploy(); });
          } else {
            finishDeploy();
          }
          return;
        }
        var dir = u.searchParams.get('path') || '';
        var fname = u.searchParams.get('name') || (file && file.name) || 'unggahan.txt';
        if (!files[dir]) files[dir] = [];
        var entryPath = dir ? dir + '/' + fname : fname;
        files[dir] = files[dir].filter(function (e) { return e.path !== entryPath; });
        files[dir].push({ name: fname, path: entryPath, type: 'file', symlink: false, size: total, mtime: iso(Date.now()) });
        if (file && file.text) file.text().then(function (t) { contents[entryPath] = t; }).catch(function () {});
      } catch (err) { /* daftar contoh tidak kritis */ }
      self.status = 200;
      self.responseText = JSON.stringify({ ok: true, demo: true });
      demoToast();
      if (self.onload) self.onload();
    };
    setTimeout(tick, 120);
  };
  window.XMLHttpRequest = function () { return new DemoXHR(); };

  // ---------- Terminal palsu ----------
  var BANNER = [
    '   __ ___________  ______  ___  ____',
    '  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/',
    ' / ,< / _/_/ //    / /_/ / // / _/',
    '/_/|_/___/___/_/|_/\\____/____/___/',
  ];
  function FakeWebSocket() {
    this.readyState = 0;
    this._line = '';
    var self = this;
    setTimeout(function () {
      self.readyState = 1;
      if (self.onopen) self.onopen();
      self._write('\x1b[32m' + BANNER.join('\r\n') + '\x1b[0m\r\n');
      self._write('\x1b[90mv' + VERSION + ' \x1b[32m|\x1b[90m KEINODE TERMINAL (DEMO)\x1b[0m\r\n');
      self._prompt();
    }, 60);
  }
  FakeWebSocket.OPEN = 1;
  FakeWebSocket.prototype._write = function (s) { if (this.onmessage) this.onmessage({ data: s }); };
  FakeWebSocket.prototype._prompt = function () { this._write('\x1b[32muser@keinode ❯\x1b[0m '); };
  FakeWebSocket.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose();
  };
  FakeWebSocket.prototype.send = function (data) {
    data = String(data);
    if (data.charAt(0) === '{') return; // resize
    for (var i = 0; i < data.length; i++) {
      var ch = data[i];
      if (ch === '\r' || ch === '\n') {
        this._write('\r\n');
        this._run(this._line.trim());
        this._line = '';
        this._prompt();
      } else if (ch === '\x7f') {
        if (this._line) { this._line = this._line.slice(0, -1); this._write('\b \b'); }
      } else if (ch === '\x03') {
        this._write('^C\r\n'); this._line = ''; this._prompt();
      } else if (ch >= ' ') {
        this._line += ch; this._write(ch);
      }
    }
  };
  FakeWebSocket.prototype._run = function (cmd) {
    if (!cmd) return;
    var parts = cmd.split(/\s+/);
    var out = null;
    switch (parts[0]) {
      case 'help': out = 'Perintah demo: help, ls, pwd, whoami, date, echo, uname, clear\r\nTerminal asli KeiNode menjalankan shell Termux sungguhan.'; break;
      case 'ls': out = 'proyekku  situsku  catatan.txt  README.md'; break;
      case 'pwd': out = '/data/data/com.termux/files/home'; break;
      case 'whoami': out = 'demo'; break;
      case 'date': out = new Date().toString(); break;
      case 'echo': out = parts.slice(1).join(' '); break;
      case 'uname': out = 'Linux keinode aarch64 Android'; break;
      case 'clear': this._write('\x1b[2J\x1b[H'); return;
      default: out = 'demo: perintah "' + parts[0] + '" tidak dijalankan — ini terminal contoh. Ketik help.';
    }
    this._write(out + '\r\n');
  };
  window.WebSocket = FakeWebSocket;

  // ---------- Galeri demo (v0.42.0) ----------
  // Foto contoh benar-benar tampil sebagai data-URI SVG (bukan 404
  // GitHub Pages); video/audio contoh tidak punya berkas sungguhan,
  // jadi pemutar menyatakan itu apa adanya alih-alih menyalahkan codec.
  var demoPhotoUri = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">'
    + '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" stop-color="#2b6ea6"/><stop offset="1" stop-color="#0b2438"/></linearGradient></defs>'
    + '<rect width="640" height="480" fill="url(#g)"/>'
    + '<circle cx="500" cy="110" r="46" fill="#FFC900"/>'
    + '<path d="M0 480 L220 240 L360 380 L470 270 L640 480 Z" fill="#123f24"/>'
    + '<text x="32" y="440" font-family="sans-serif" font-size="30" font-weight="700" fill="#ffffff">Foto contoh — demo KeiNode</text>'
    + '</svg>');
  function demoGalleryFix(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('img[src*="/api/gallery/view"]').forEach(function (img) {
      img.src = demoPhotoUri;
    });
    ['galleryVideo', 'galleryAudio'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && (el.getAttribute('src') || '').indexOf('/api/gallery/view') === 0) {
        el.removeAttribute('src');
        try { el.load(); } catch (e) { /* abaikan */ }
        var err = document.getElementById('mpError');
        if (err) {
          err.textContent = (id === 'galleryAudio' ? 'Audio' : 'Video')
            + ' contoh di demo tidak punya berkas sungguhan untuk diputar. Di KeiNode asli, media di-stream langsung dari HP.';
          err.classList.remove('hidden');
        }
        var big = document.getElementById('mpBigPlay');
        if (big) big.classList.add('hidden');
      }
    });
  }
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function () { demoGalleryFix(document); })
      .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }

  // ---------- Label DEMO ----------
  document.addEventListener('DOMContentLoaded', function () {
    var bar = document.createElement('div');
    bar.textContent = 'DEMO — data contoh, perubahan tidak disimpan · ';
    bar.style.cssText = 'background:#FFC900;color:#17140f;'
      + 'font:700 13px/1.4 system-ui,sans-serif;text-align:center;padding:6px 10px;'
      + 'border-bottom:2px solid #17140f';
    var a = document.createElement('a');
    a.href = 'https://github.com/keika-sy/keinode';
    a.textContent = 'Pasang KeiNode asli';
    a.style.cssText = 'color:#17140f;text-decoration:underline';
    bar.appendChild(a);
    document.body.insertBefore(bar, document.body.firstChild);
    document.title = 'KeiNode — Demo';
  });
})();
