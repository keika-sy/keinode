'use strict';
// KeiNode server — zero dependency, cuma Node builtins.
// Default bind 127.0.0.1 (localhost saja). Jangan ubah ke 0.0.0.0 tanpa sadar risikonya.
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { createAuth } = require('./lib/auth');
const { getStatus } = require('./lib/status');
const { createFiles } = require('./lib/files');
const { createProcesses } = require('./lib/processes');
const { attachTerminal } = require('./lib/terminal');
const { createTunnel } = require('./lib/tunnel');
const { createCfRoutes } = require('./lib/cfroutes');
const { createProxy } = require('./lib/proxy');
const { createApps } = require('./lib/apps');
const { createZip } = require('./lib/zip');
const { createHistory } = require('./lib/history');
const { createNotes } = require('./lib/notes');
const { createScheduler } = require('./lib/scheduler');
const { createGallery } = require('./lib/gallery');
const { createSettings } = require('./lib/settings');
const { createBackup, fileStamp } = require('./lib/backup');
const { createShares } = require('./lib/shares');
const { createInstaller } = require('./lib/installer');
const { createSites } = require('./lib/sites');
const { createServerBackups } = require('./lib/serverbackups');
const { createTrash } = require('./lib/trash');
const { createHealth, probePort } = require('./lib/health');
const { createGit } = require('./lib/git');
const { createRuntimes } = require('./lib/runtime');
const { createStarter } = require('./lib/starter');
const { createDatabases } = require('./lib/databases');
const { createNotifier } = require('./lib/notify');
const { createSsh } = require('./lib/ssh');
const { checkUpdates } = require('./lib/updates');
const { CHANGELOG } = require('./lib/changelog');
const { buildDiagnostics } = require('./lib/diagnostics');
const { rotateFiles, collectLogFiles } = require('./lib/logrotate');
const { archiveKind, archiveBaseName, extractArchive, MAX_ARCHIVE_BYTES } = require('./lib/archive');
const { spawn, execFile } = require('child_process');
const PKG = require('./package.json');

const PORT = parseInt(process.env.PORT || '8080', 10);

// Alamat LAN buat perangkat lain (WiFi sama) — cuma bermakna saat server
// benar-benar bind 0.0.0.0. Prioritas: interface wlan*, lalu IPv4
// non-internal pertama yang bukan tunnel VPN (tun*). computeLanIp()
// dipisah dari computeLanUrl() (v0.12.0) supaya fitur Hosting bisa
// merakit URL LAN per port situs dari IP yang sama.
function computeLanIp() {
  if (HOST !== '0.0.0.0') return null;
  const ifaces = require('os').networkInterfaces() || {};
  let fallback = null;
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) {
        if (name.startsWith('wlan')) return a.address;
        if (!fallback && !name.startsWith('tun')) fallback = a.address;
      }
    }
  }
  return fallback;
}
function computeLanUrl() {
  const ip = computeLanIp();
  return ip ? `http://${ip}:${PORT}` : null;
}
const ROOT_DIR = process.env.KEINODE_ROOT || process.env.HOME || process.cwd();
const CONFIG_DIR = process.env.KEINODE_CONFIG_DIR || path.join(__dirname, 'config');
const DATA_DIR = process.env.KEINODE_DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(CONFIG_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const settings = createSettings(CONFIG_DIR);
// Batas rotasi log berkas (v0.25.0) dalam byte; 0 = rotasi mati.
const getLogMaxBytes = () => settings.get().logMaxMB * 1024 * 1024;
// Host listen: env KEINODE_HOST selalu menang; selain itu ikuti Mode LAN
// (config/settings.json) — default tetap localhost saja (aman).
const HOST = process.env.KEINODE_HOST || (settings.get().lanMode ? '0.0.0.0' : '127.0.0.1');

const auth = createAuth(CONFIG_DIR);
// Berkas rahasia config tidak pernah ikut ZIP unduhan/kompres dan tidak
// boleh ditimpa ekstraksi arsip: hash password + secret 2FA (auth.json)
// dan token tunnel/API Cloudflare (tunnel.json, v0.24.0). Satu helper
// files.isSecretPath (realpath) menegakkannya di semua jalur.
const SECRET_CONFIG_FILES = [path.join(CONFIG_DIR, 'auth.json'), path.join(CONFIG_DIR, 'tunnel.json')];
const files = createFiles(ROOT_DIR, { configDir: CONFIG_DIR, dataDir: DATA_DIR, secretPaths: SECRET_CONFIG_FILES });
// Notifikasi Termux (v0.20.0): bawaan aktif, diam bila termux-notification
// tidak ada. Kegagalan kirim dicatat ke log insiden (processes dibuat
// sesudahnya — closure membaca variabelnya saat kejadian benar-benar ada).
let processes = null;
const notifier = createNotifier({
  // KEINODE_TEST=1 (smoke test): notifikasi mati total supaya kejadian
  // fixture tes tidak pernah sampai ke layar kunci pemilik.
  testMode: process.env.KEINODE_TEST === '1',
  getEnabled: () => settings.get().notificationsEnabled,
  onError: (key, err) => {
    console.log(`[notifikasi] gagal mengirim (${key}): ${err.message}`);
    if (processes) processes.addIncident('keinode', 'notify-failed', `Notifikasi Termux gagal dikirim: ${err.message}`);
  },
});
processes = createProcesses(DATA_DIR, ROOT_DIR, {
  onEvent: (type, name, detail) => {
    if (type === 'auto-restart') notifier.notify(`watchdog-restart:${name}`, `Server "${name}" dijalankan ulang otomatis oleh Watchdog.`);
    else if (type === 'gave-up') notifier.notify(`watchdog-gave-up:${name}`, `Server "${name}" berhenti berulang kali — Watchdog berhenti mencoba.`);
    else if (type === 'exit') notifier.notify(`server-exit:${name}`, `Server "${name}" berhenti sendiri. ${detail}.`);
  },
});
const tunnel = createTunnel(PORT, { configDir: CONFIG_DIR });
// Rute Cloudflare + reverse proxy hostname lokal (v0.24.0). Token
// tunnel/API tersimpan config/tunnel.json 0600 dan tidak pernah
// dikembalikan API; proxy hanya bind loopback kecuali pemilik
// mengaktifkan LAN-nya sendiri.
const proxy = createProxy({ dataDir: DATA_DIR, panelPort: PORT, getSshPort: () => settings.get().sshPort });
const cfRoutes = createCfRoutes({ tunnel, panelPort: PORT, getProxyPort: () => proxy.status().port, getSshPort: () => settings.get().sshPort });
const installer = createInstaller({ dataDir: DATA_DIR, catalogFile: path.join(__dirname, 'apps', 'catalog.json'), processes, filesRoot: files.root, getLogMaxBytes });
const apps = createApps(path.join(__dirname, 'apps', 'catalog.json'), processes, installer);
const notes = createNotes(DATA_DIR);
const gallery = createGallery(files.root, { isSecretPath: files.isSecretPath });
const scheduler = createScheduler(DATA_DIR, processes);
const history = createHistory(DATA_DIR, async () => {
  const s = await getStatus(files.root);
  return {
    cpuUsage: s.cpu ? s.cpu.usagePercent : null,
    ramPercent: s.memory ? s.memory.usedPercent : null,
    batteryPercent: s.battery && s.battery.available ? s.battery.percentage : null,
    diskPercent: s.disk ? s.disk.usedPercent : null,
  };
});
history.start();
scheduler.start();

// Backup lengkap/restore (v0.10.0) + link berbagi per file.
const backupSvc = createBackup({ configDir: CONFIG_DIR, dataDir: DATA_DIR, version: PKG.version });
// Tong sampah Berkas (v0.19.0): hapus = pindah ke data/trash, bukan
// permanen. config/auth.json dilindungi dari hapus lewat Berkas, dan isi
// tong sampah berumur >30 hari dibersihkan saat boot + tiap daftar diminta.
const trash = createTrash({ dataDir: DATA_DIR, files, protectedPaths: [path.join(CONFIG_DIR, 'auth.json'), path.join(CONFIG_DIR, 'tunnel.json')] });
try { trash.autoClean(); } catch { /* best-effort */ }
const shares = createShares(DATA_DIR, files);
// Manajer Git mini (v0.21.0): status/fetch/pull --ff-only di dalam jail.
const git = createGit(files);
// Runtime (v0.22.0): deteksi/pasang Node/PHP/Python/Go via paket Termux.
// Proyek starter (v0.22.0): clone https + template Node/Python/Go/statis.
const runtimes = createRuntimes({ dataDir: DATA_DIR, homeDir: process.env.HOME || ROOT_DIR, getLogMaxBytes });
const starter = createStarter(files);
// Manajer database (v0.23.0): MariaDB/PostgreSQL sebagai proses
// terkelola loopback + SQLite berkas di jail. Dump SQL disegarkan
// sebelum Backup Lengkap dibuat (lihat rute backup di bawah).
const databases = createDatabases({ dataDir: DATA_DIR, files, processes, getLogMaxBytes });
// Manajer SSH server (v0.25.0): sshd sebagai proses terkelola +
// authorized_keys kunci publik. KEINODE_HOME_DIR hanya untuk tes.
const ssh = createSsh({
  homeDir: process.env.KEINODE_HOME_DIR || process.env.HOME || ROOT_DIR,
  processes,
  getPort: () => settings.get().sshPort,
  setPort: (port) => settings.setSshPort(port),
  panelPort: PORT,
  getProxyPort: () => proxy.status().port,
});
// Rotasi log berkas (v0.25.0): putar yang sudah kegedean saat boot,
// lalu periksa berkala tiap jam. Penulis log per baris juga memutar
// saat menulis (lib/logrotate.js).
function rotateManagedLogs() {
  try { return rotateFiles(collectLogFiles(DATA_DIR), getLogMaxBytes()); } catch { return 0; }
}
rotateManagedLogs();
const logRotateTimer = setInterval(rotateManagedLogs, 3600 * 1000);
if (logRotateTimer.unref) logRotateTimer.unref();

// Backup tersimpan per server (Panel Server v0.14.0, lib/serverbackups.js).
// collectZipEntries adalah deklarasi fungsi (hoisted) yang didefinisikan
// di bawah — referensinya aman diteruskan sekarang, baru DIPANGGIL saat
// ada permintaan backup (semua state sudah terinisialisasi).
const serverBackups = createServerBackups({ dataDir: DATA_DIR, processes, filesRoot: files.root, collectZipEntries, configDir: CONFIG_DIR });

// Hosting — cPanel mini situs statis (v0.12.0, lib/sites.js). Host
// listen per situs mengikuti pengaturan Mode LAN; URL LAN per situs
// dirakit dari IP yang sama dengan URL LAN dashboard.
const sites = createSites(DATA_DIR, {
  files, processes,
  getLanMode: () => settings.get().lanMode,
  getLanIp: computeLanIp,
  configDir: CONFIG_DIR,
  homeDir: process.env.KEINODE_HOME_DIR || process.env.HOME || ROOT_DIR,
  panelPort: PORT,
  getProxyPort: () => proxy.status().port,
  getSshPort: () => settings.get().sshPort,
});

// Cek kesehatan layanan (v0.20.0, lib/health.js): probe HTTP loopback
// ke Panel Server (port dari env PORT / argumen --port) dan situs
// Hosting yang berjalan. Proses hosting-* dikecualikan dari daftar
// server supaya situs tidak dicek dua kali. Transisi sehat<->bermasalah
// menjadi notifikasi Termux.
function healthTargets() {
  const targets = [];
  for (const d of processes.list()) {
    // Proses database bukan layanan HTTP — jangan diprobe cek kesehatan.
    if (d.name.startsWith('hosting-') || d.name.startsWith('db-') || !d.port) continue;
    targets.push({ key: `server:${d.name}`, kind: 'server', name: d.name, port: d.port, running: d.status === 'running' });
  }
  for (const s of sites.list()) {
    targets.push({ key: `site:${s.id}`, kind: 'site', name: s.name, port: s.port, running: s.status === 'running' });
  }
  return targets;
}
const health = createHealth({
  dataDir: DATA_DIR,
  getTargets: healthTargets,
  getIntervalSec: () => settings.get().healthIntervalSec,
  onTransition: (target, prevStatus, entry) => {
    if (entry.status === 'down') {
      const why = entry.httpCode ? `HTTP ${entry.httpCode}` : entry.error === 'timeout' ? 'tidak menjawab' : 'koneksi ditolak';
      notifier.notify(`health-down:${target.key}`, `Layanan "${target.name}" bermasalah (${why}).`);
    } else if (entry.status === 'up') {
      notifier.notify(`health-up:${target.key}`, `Layanan "${target.name}" sehat lagi.`);
    }
  },
});
health.start();

// Backup otomatis: cek berkala (tiap jam + sekali tak lama setelah boot).
// Jadwal dari Pengaturan (settings.backupSchedule: off|daily|weekly);
// backup dibuat bila belum ada sama sekali atau yang terbaru sudah lebih
// tua dari intervalnya. File disimpan di data/backups/, retensi 7 terbaru.
let autoBackupBusy = false;
async function maybeAutoBackup() {
  if (autoBackupBusy) return;
  let sched;
  try { sched = settings.get().backupSchedule; } catch { return; }
  if (sched !== 'daily' && sched !== 'weekly') return;
  const intervalMs = (sched === 'daily' ? 24 : 7 * 24) * 3600 * 1000;
  const last = backupSvc.lastBackupAt();
  if (last && Date.now() - last.getTime() < intervalMs) return;
  autoBackupBusy = true;
  try {
    // Dump database disegarkan dulu; kegagalan dump dicatat di
    // dumps/status.json dan tidak membatalkan backup itu sendiri.
    try { await databases.refreshDumps(); } catch (e) { console.log(`[backup] dump database gagal disegarkan: ${e.message}`); }
    const name = backupSvc.runAutoBackup();
    console.log(`[backup] backup otomatis (${sched}) dibuat: ${name}`);
    notifier.notify('backup-auto-ok', 'Backup otomatis selesai dibuat.');
  } catch (e) {
    console.log(`[backup] backup otomatis GAGAL: ${e.message}`);
    notifier.notify('backup-auto-fail', `Backup otomatis gagal: ${e.message}`);
  }
  autoBackupBusy = false;
}
const autoBackupFirst = setTimeout(maybeAutoBackup, 45000);
if (autoBackupFirst.unref) autoBackupFirst.unref();
const autoBackupTimer = setInterval(maybeAutoBackup, 3600 * 1000);
if (autoBackupTimer.unref) autoBackupTimer.unref();

// --- Wake lock (Termux) — status ASUMSI dari aksi terakhir via dashboard,
// karena termux-wake-lock tidak menyediakan cara menanyakan status aslinya.
let wakelockState = 'unknown';
function findInPath(cmd) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { fs.accessSync(path.join(dir, cmd), fs.constants.X_OK); return true; } catch { /* lanjut */ }
  }
  return false;
}
function runWakeLock(cmd) {
  return new Promise((resolve) => {
    if (!findInPath(cmd)) return resolve({ ok: false, error: 'termux-api-not-available' });
    execFile(cmd, [], { timeout: 5000 }, (err) => {
      if (err) return resolve({ ok: false, error: 'wake-lock-failed' });
      resolve({ ok: true });
    });
  });
}

// --- Hardening v0.11.4 (audit v0.11.3: #6, #7, N2) ---
// Security header untuk SEMUA respons (dipasang via res.setHeader di
// awal handler, jadi ikut juga di respons file/stream/error). CSP
// sengaja TIDAK dipasang ronde ini: xterm.js memakai inline style dan
// CSP ketat berisiko merusak terminal — ditunda sebagai keputusan sadar.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};
// Cek Origin (defense-in-depth di atas SameSite=Lax): bila header Origin
// ADA (browser selalu mengirimnya untuk POST lintas/sama-situs), host-nya
// (host:port) harus sama persis dengan header Host. Permintaan TANPA
// Origin (curl, klien native, sesama proses) lolos — ini lapisan anti-
// CSRF khusus browser, bukan pengganti autentikasi.
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; }
  catch { return false; }
}
// Kunci klien untuk rate-limit login (N2): lewat Cloudflare Tunnel,
// cloudflared selalu menyambung dari loopback dan meneruskan IP asli
// klien di header — tanpa ini SEMUA percobaan login (penyerang maupun
// pemilik) berbagi satu bucket 127.0.0.1 dan penyerang bisa mengunci
// pemilik dari akunnya sendiri. Urutan kepercayaan (peer loopback saja):
// CF-Connecting-IP (diisi edge Cloudflare) bila format IP valid, selain
// itu entri TERAKHIR X-Forwarded-For (ditambahkan hop terdekat/edge —
// entri pertama bisa dipalsukan klien dengan mengirim XFF sendiri).
// Peer NON-loopback mengabaikan kedua header sepenuhnya (dari LAN,
// header itu bisa dipalsukan siapa pun).
function clientKey(req) {
  const ip = req.socket.remoteAddress || '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (loopback) {
    const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cfIp && net.isIP(cfIp)) return cfIp;
    const xff = req.headers['x-forwarded-for'];
    if (xff) {
      const parts = String(xff).split(',').map((x) => x.trim()).filter(Boolean);
      const last = parts[parts.length - 1] || '';
      if (last && net.isIP(last)) return last;
    }
  }
  return ip;
}

function sendJson(res, code, obj, headers = {}) {
  if (res.headersSent || res.writableEnded) { try { res.end(); } catch { /* abaikan */ } return; }
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(body);
}
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      const err = new Error('Data yang dikirim terlalu besar');
      err.statusCode = 413;
      // Jangan destroy socket: klien harus menerima respons 413 yang
      // bersih, bukan koneksi reset. Sisa body dibuang (drain).
      req.resume();
      reject(err);
      return;
    }
    const chunks = []; let size = 0; let settled = false;
    req.on('data', (c) => {
      if (settled) return; // drain sisa body sesudah penolakan
      size += c.length;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        const err = new Error('Data yang dikirim terlalu besar');
        err.statusCode = 413;
        reject(err);
      } else chunks.push(c);
    });
    req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  let parsed;
  try { parsed = JSON.parse(buf.toString('utf8')); }
  catch {
    const err = new Error('Data JSON tidak valid');
    err.statusCode = 400;
    throw err;
  }
  // Body JSON non-objek (null/array/string/angka) dinormalisasi jadi {}
  // supaya handler tidak meledak TypeError yang bocor ke klien.
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed;
}

// Content-Disposition aman untuk nama non-Latin1: fallback ASCII +
// filename* RFC 5987 (UTF-8). Tanpa ini writeHead melempar
// ERR_INVALID_CHAR dan unduhan nama Unicode gagal 400.
function contentDisposition(type, filename) {
  const name = String(filename || 'berkas');
  const fallback = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'berkas';
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

// Stream berkas dengan penanganan error: header baru dikirim sesudah
// berkas berhasil dibuka, error stream tidak pernah jadi uncaught /
// respons separuh tanpa penjelasan. opts.beforeStart() dipanggil
// sesudah open, sebelum header — kembalikan false untuk membatalkan
// dengan 404 generik (dipakai konsumsi kuota link berbagi).
function streamFile(req, res, abs, headers, opts = {}) {
  const stream = fs.createReadStream(abs);
  let started = false;
  stream.once('open', () => {
    if (opts.beforeStart && !opts.beforeStart()) {
      stream.destroy();
      if (opts.onAbort) opts.onAbort();
      else sendJson(res, 404, { error: 'Tidak ditemukan' });
      return;
    }
    started = true;
    try { res.writeHead(opts.status || 200, headers); }
    catch { stream.destroy(); try { res.destroy(); } catch { /* abaikan */ } return; }
    stream.pipe(res);
  });
  stream.once('error', (err) => {
    if (opts.onError) { try { opts.onError(err); } catch { /* abaikan */ } }
    if (!started && !res.headersSent) {
      sendJson(res, err && err.code === 'ENOENT' ? 404 : 500, { error: 'Berkas tidak dapat dibaca' });
    } else {
      try { res.destroy(err); } catch { /* abaikan */ }
    }
  });
  res.once('close', () => {
    stream.destroy();
    if (opts.onClose) { try { opts.onClose(); } catch { /* abaikan */ } }
  });
  return stream;
}

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
// Content-Type untuk file yang dilayani lewat link berbagi publik.
const SHARE_MIME = {
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json',
  '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
  '.csv': 'text/csv; charset=utf-8', '.apk': 'application/vnd.android.package-archive',
};
function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\//, '');
  const abs = path.resolve(PUBLIC_DIR, rel);
  if (abs !== PUBLIC_DIR && !abs.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Akses ditolak' });
  fs.readFile(abs, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'Tidak ditemukan' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' });
    res.end(data);
  });
}

// --- Kumpulkan entri untuk ZIP download (folder/file di dalam jail) ---
// Batas: maks 1000 entri, total ukuran file maks 200MB. Symlink yang kabur
// dari jail dan file yang tidak bisa dibaca dilewati & dihitung (skipped).
const ZIP_MAX_FILES = 1000;
const ZIP_MAX_TOTAL = 200 * 1024 * 1024;
async function collectZipEntries(userPath) {
  const abs = files.resolveSafe(userPath || '');
  const st = await fs.promises.stat(abs);
  // Berkas rahasia / subpohon config-data tidak pernah diarsipkan.
  // Folder yang MEMUAT rahasia boleh diarsipkan, tetapi subpohon
  // rahasianya dilewati entri per entri di bawah (realpath).
  if (files.isInProtectedSubtree(abs)) {
    throw new Error('Berkas ini dilindungi dan tidak dapat diarsipkan');
  }
  if (st.isFile()) return { entries: [{ name: path.basename(abs), filePath: abs }], skipped: 0 };
  if (!st.isDirectory()) throw new Error('Lokasi bukan berkas atau folder');
  const parent = path.dirname(abs);
  const entries = [];
  let skipped = 0;
  let total = 0;
  const visitedDirs = new Set();
  let trashReal = trash.trashDir;
  try { trashReal = fs.realpathSync(trash.trashDir); } catch { /* belum ada */ }
  async function walk(dir) {
    let realDir;
    try { realDir = fs.realpathSync(dir); } catch { skipped++; return; }
    if (visitedDirs.has(realDir)) { skipped++; return; } // siklus symlink
    visitedDirs.add(realDir);
    let list;
    try { list = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch { skipped++; return; }
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of list) {
      if (entries.length >= ZIP_MAX_FILES) { skipped++; continue; }
      const full = path.join(dir, e.name);
      // Rahasia & tong sampah tidak pernah ikut ZIP unduhan/kompres/backup
      // server. Cek memakai REALPATH: symlink ke config/ (folder maupun
      // berkas) tertangkap walau nama tautannya tidak berbau rahasia.
      let real;
      try { real = fs.realpathSync(full); } catch { skipped++; continue; }
      if (files.isInProtectedSubtree(real)) { skipped++; continue; }
      if (real === trashReal || real.startsWith(trashReal + path.sep)) { skipped++; continue; }
      if (full === trash.trashDir || full.startsWith(trash.trashDir + path.sep)) { skipped++; continue; }
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        if (real !== files.root && !real.startsWith(files.root + path.sep)) { skipped++; continue; }
        try { const s2 = await fs.promises.stat(full); isDir = s2.isDirectory(); isFile = s2.isFile(); }
        catch { skipped++; continue; }
      }
      const rel = path.relative(parent, full).split(path.sep).join('/');
      if (isDir) {
        entries.push({ name: rel + '/', data: Buffer.alloc(0) });
        await walk(full);
      } else if (isFile) {
        let s2;
        try { s2 = await fs.promises.stat(full); } catch { skipped++; continue; }
        if (total + s2.size > ZIP_MAX_TOTAL) { skipped++; continue; }
        total += s2.size;
        entries.push({ name: rel, filePath: full });
      }
    }
  }
  await walk(abs);
  return { entries, skipped };
}

// --- Log viewer (tab Log) ---
// source: 'server' (tail file data/keinode.log), 'tunnel' (ring buffer
// cloudflared di lib/tunnel), 'incidents' (catatan watchdog dari lib/processes).
const LOG_SOURCES = ['server', 'tunnel', 'incidents'];
function getLogLines(source, linesParam) {
  let lines = parseInt(linesParam, 10);
  if (!Number.isFinite(lines) || lines <= 0) lines = 200;
  lines = Math.min(lines, 1000);
  if (!LOG_SOURCES.includes(source)) throw new Error('Sumber log tidak dikenal');
  if (source === 'server') {
    const file = path.join(DATA_DIR, 'keinode.log');
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch { return { source, lines: [], note: 'Log server belum tersedia.' }; }
    const all = raw.split('\n').filter((l) => l.length > 0);
    return { source, lines: all.slice(-lines) };
  }
  if (source === 'tunnel') {
    const t = tunnel.getStatus();
    return { source, lines: (t.logs || []).slice(-lines), note: t.logs && t.logs.length ? undefined : 'Belum ada log tunnel.' };
  }
  const inc = processes.getIncidents().map((i) => {
    const when = new Date(i.t);
    const stamp = Number.isNaN(when.getTime()) ? 'Waktu tidak diketahui' : when.toLocaleString('id-ID');
    const detail = i.detail ? i.detail.charAt(0).toUpperCase() + i.detail.slice(1) : '';
    return `${stamp}  [${i.process}] ${{ exit: 'Berhenti', 'gave-up': 'Menyerah', 'auto-restart': 'Dijalankan ulang otomatis', 'mem-limit': 'Batas RAM', 'notify-failed': 'Notifikasi gagal' }[i.event] || 'Insiden'} — ${detail}`;
  });
  return { source, lines: inc.slice(-lines), note: inc.length ? undefined : 'Belum ada insiden tercatat.' };
}

const server = http.createServer(async (req, res) => {
  // Security header di semua respons (audit #6) — writeHead di rute
  // mana pun mewarisi header yang di-set di sini.
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    // URL rusak (mis. GET //) adalah 400 bersih, bukan crash handler.
    return sendJson(res, 400, { error: 'Alamat permintaan tidak valid' });
  }
  const p = url.pathname;
  try {
    // Gerbang Origin (audit #7): semua permintaan /api/* yang mengubah
    // state (POST/PUT/DELETE) — termasuk setup/login/logout publik —
    // ditolak 403 bila Origin-nya tidak cocok dengan Host. GET dan
    // rute publik /s/* tidak disentuh (tidak mengubah state).
    if (p.startsWith('/api/') && (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') && !originAllowed(req)) {
      return sendJson(res, 403, { error: 'Permintaan ditolak karena asal halaman tidak cocok' });
    }
    // --- Public API (tanpa login): status setup, setup, login ---
    if (p === '/api/setup/status' && req.method === 'GET') {
      const s = auth.getSession(req);
      return sendJson(res, 200, { setup: auth.isSetup(), authenticated: !!s, username: s ? s.username : null });
    }
    if (p === '/api/setup' && req.method === 'POST') {
      const b = await readJson(req);
      auth.setup(b.username, b.password);
      const token = await auth.login(b.username, b.password, clientKey(req), { meta: { userAgent: req.headers['user-agent'] } });
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookieHeader(token) });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const b = await readJson(req);
      try {
        const result = await auth.login(b.username, b.password, clientKey(req), {
          totpCode: b.totpCode,
          meta: { userAgent: req.headers['user-agent'] },
        });
        // 2FA aktif + password benar + kode belum diberikan: minta kode,
        // TANPA membuat sesi/cookie.
        if (result && result.needTotp) return sendJson(res, 200, { needTotp: true });
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookieHeader(result) });
      } catch (e) {
        // Lockout rate-limit (v0.11.1) menjawab 429 + retryAfterSeconds;
        // kegagalan biasa tetap 400 dengan pesan generik yang sama.
        const body = { error: e.message };
        if (e.retryAfterSeconds) body.retryAfterSeconds = e.retryAfterSeconds;
        return sendJson(res, e.statusCode || 400, body);
      }
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const s = auth.getSession(req); auth.logout(s && s.token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'keinode_session=; HttpOnly; Path=/; Max-Age=0' });
    }

    // --- Link berbagi publik (TANPA login): GET /s/<token> ---
    // Semua kegagalan (token tak dikenal / dicabut / kedaluwarsa / kuota
    // unduhan habis / file sudah tidak ada) menjawab 404 generik yang sama
    // — tidak membocorkan alasan mana yang gagal. Path-based, jadi bekerja
    // sama baiknya lewat localhost, LAN, maupun tunnel.
    const sharePub = p.match(/^\/s\/([0-9a-f]{32})$/);
    if (sharePub && req.method === 'GET') {
      const served = shares.tryServe(sharePub[1]);
      if (!served) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Link tidak tersedia</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 16px"><h1>Link tidak tersedia</h1><p>Link berbagi ini tidak tersedia, sudah dicabut, atau sudah kedaluwarsa.</p></body></html>');
      }
      const st = fs.statSync(served.abs);
      return streamFile(req, res, served.abs, {
        'Content-Type': SHARE_MIME[path.extname(served.abs).toLowerCase()] || 'application/octet-stream',
        'Content-Disposition': contentDisposition('attachment', path.basename(served.abs)),
        'Content-Length': st.size,
      }, {
        // Kuota dikonsumsi hanya sesudah berkas berhasil dibuka.
        beforeStart: () => shares.consume(sharePub[1]),
        onAbort: () => {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Link tidak tersedia</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 16px"><h1>Link tidak tersedia</h1><p>Link berbagi ini tidak tersedia, sudah dicabut, atau sudah kedaluwarsa.</p></body></html>');
        },
      });
    }

    // --- Semua /api/* lain wajib login ---
    if (p.startsWith('/api/')) {
      if (!auth.isSetup()) return sendJson(res, 428, { error: 'Akun belum dibuat' });
      if (!auth.getSession(req)) return sendJson(res, 401, { error: 'Belum masuk' });

      if (p === '/api/status' && req.method === 'GET') return sendJson(res, 200, await getStatus(files.root));

      // Info aplikasi (tab Pengaturan > Tentang).
      if (p === '/api/system/info' && req.method === 'GET') {
        return sendJson(res, 200, {
          name: 'KeiNode', version: PKG.version, nodeVersion: process.version,
          uptimeSeconds: Math.floor(process.uptime()), port: PORT, host: HOST,
        });
      }

      // Logout SEMUA sesi (termasuk sesi ini) — Pengaturan > Sesi.
      if (p === '/api/logout-all' && req.method === 'POST') {
        auth.logoutAll();
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'keinode_session=; HttpOnly; Path=/; Max-Age=0' });
      }

      // Viewer log (tab Log): server | tunnel | incidents.
      if (p === '/api/logs' && req.method === 'GET') {
        return sendJson(res, 200, getLogLines(url.searchParams.get('source') || 'server', url.searchParams.get('lines')));
      }
      if (p === '/api/logs/clear' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.source !== 'server') throw new Error('Hanya log server yang dapat dikosongkan');
        try { fs.writeFileSync(path.join(DATA_DIR, 'keinode.log'), ''); } catch { /* file belum ada — anggap sudah bersih */ }
        return sendJson(res, 200, { ok: true });
      }

      // Export backup data pengguna (Pengaturan > Data) — definisi proses,
      // jadwal, catatan, pengaturan, ringkasan riwayat. BUKAN auth/secret.
      if (p === '/api/settings/export' && req.method === 'GET') {
        const bundle = {
          app: 'KeiNode', version: PKG.version, exportedAt: new Date().toISOString(),
          processes: processes.list().map((d) => ({ name: d.name, command: d.command, cwd: d.cwd, autostart: d.autostart, watchdog: d.watchdog })),
          schedules: scheduler.list(),
          notes: notes.list(),
          settings: settings.get(),
          historySummary: { points: history.getPoints().length },
        };
        return sendJson(res, 200, bundle, { 'Content-Disposition': 'attachment; filename="keinode-backup.json"' });
      }
      // --- Backup Lengkap & Restore (v0.10.0, lib/backup.js) ---
      // Unduh: ZIP dirakit ke file temp lalu di-stream (tidak ditahan di
      // memori sebagai respons), file temp dihapus saat koneksi tutup.
      if (p === '/api/backup/download' && req.method === 'GET') {
        // Segarkan dump database dulu supaya ZIP memuat dump terbaru;
        // mesin yang mati dilewati dengan catatan di dumps/status.json.
        try { await databases.refreshDumps(); } catch (e) { console.log(`[backup] dump database gagal disegarkan: ${e.message}`); }
        const tmpFile = path.join(DATA_DIR, `.backup-dl-${process.pid}.zip`);
        backupSvc.writeBackupZip(tmpFile);
        const st = fs.statSync(tmpFile);
        return streamFile(req, res, tmpFile, {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDisposition('attachment', `keinode-backup-${fileStamp(new Date(), false)}.zip`),
          'Content-Length': st.size,
        }, { onClose: () => { try { fs.unlinkSync(tmpFile); } catch { /* sudah hilang */ } } });
      }
      // Restore: body mentah = file ZIP (batas 200MB, pola raw-body yang
      // sama seperti upload file manager). Sesudah restore WAJIB restart.
      if (p === '/api/backup/restore' && req.method === 'POST') {
        const buf = await readBody(req, 200 * 1024 * 1024);
        return sendJson(res, 200, backupSvc.restore(buf));
      }
      if (p === '/api/backup/list' && req.method === 'GET') {
        return sendJson(res, 200, { backups: backupSvc.listBackups(), schedule: settings.get().backupSchedule });
      }
      if (p === '/api/backup/download-file' && req.method === 'GET') {
        const abs = backupSvc.resolveBackupFile(url.searchParams.get('name') || '');
        const st = fs.statSync(abs);
        return streamFile(req, res, abs, {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDisposition('attachment', path.basename(abs)),
          'Content-Length': st.size,
        });
      }
      if (p === '/api/backup/schedule' && req.method === 'POST') {
        const b = await readJson(req);
        const s = settings.setBackupSchedule(b.schedule);
        return sendJson(res, 200, { backupSchedule: s.backupSchedule });
      }

      // --- Link Berbagi per file (v0.10.0, lib/shares.js) ---
      if (p === '/api/shares' && req.method === 'GET') return sendJson(res, 200, shares.list());
      if (p === '/api/shares' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, shares.create(b)); }
      const shareDel = p.match(/^\/api\/shares\/([0-9a-f]{32})$/);
      if (shareDel && req.method === 'DELETE') return sendJson(res, 200, shares.revoke(shareDel[1]));

      // --- Sesi aktif + verifikasi dua langkah (v0.21.0) ---
      if (p === '/api/auth/sessions' && req.method === 'GET') {
        const s = auth.getSession(req);
        return sendJson(res, 200, { sessions: auth.listSessions(s.token) });
      }
      if (p === '/api/auth/sessions/revoke' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, auth.revokeSession(s.token, b.id)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/auth/sessions/revoke-others' && req.method === 'POST') {
        const s = auth.getSession(req);
        return sendJson(res, 200, auth.revokeOtherSessions(s.token));
      }
      if (p === '/api/auth/totp' && req.method === 'GET') {
        return sendJson(res, 200, auth.totpStatus());
      }
      if (p === '/api/auth/totp/setup' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, await auth.beginTotpSetup(s.token, b.password)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/auth/totp/enable' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, await auth.enableTotp(s.token, b.password, b.code)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/auth/totp/disable' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, await auth.disableTotp(s.token, b.password, b.code)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      // --- Manajer Git mini (v0.21.0): status + fetch + pull --ff-only ---
      if (p === '/api/git/status' && req.method === 'GET') {
        try { return sendJson(res, 200, await git.status(url.searchParams.get('path') || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/git/fetch' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await git.fetch(b.path || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message, detail: e.detail }); }
      }
      if (p === '/api/git/pull' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await git.pull(b.path || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message, detail: e.detail }); }
      }

      // --- Runtime + proyek starter (v0.22.0) ---
      if (p === '/api/runtimes' && req.method === 'GET') return sendJson(res, 200, await runtimes.list());
      if (p === '/api/runtimes/install' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 202, runtimes.startInstall(b.id)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/runtimes/install-status' && req.method === 'GET') {
        try { return sendJson(res, 200, runtimes.installStatus(url.searchParams.get('id') || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/projects/templates' && req.method === 'GET') return sendJson(res, 200, starter.templates());
      if (p === '/api/projects/clone' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, await starter.clone(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message, detail: e.detail }); }
      }
      if (p === '/api/projects/template' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, starter.createTemplate(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      // --- Manajer database (v0.23.0): MariaDB/PostgreSQL/SQLite ---
      if (p === '/api/databases' && req.method === 'GET') return sendJson(res, 200, await databases.status());
      if (p === '/api/databases/install' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 202, databases.startInstall(b.engine)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/init' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 202, databases.startInit(b.engine)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/job' && req.method === 'GET') {
        try { return sendJson(res, 200, databases.jobStatus(url.searchParams.get('engine') || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/start' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await databases.start(b.engine)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/stop' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await databases.stop(b.engine)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/list' && req.method === 'GET') {
        try { return sendJson(res, 200, { databases: await databases.listDatabases(url.searchParams.get('engine') || '') }); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/create' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, await databases.createDatabase(b.engine, b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/drop' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await databases.dropDatabase(b.engine, b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/sqlite' && req.method === 'GET') return sendJson(res, 200, databases.scanSqlite());
      if (p === '/api/databases/sqlite/create' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, await databases.createSqlite(b.path)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/databases/sqlite/tables' && req.method === 'GET') {
        try { return sendJson(res, 200, await databases.sqliteTables(url.searchParams.get('path') || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      if (p === '/api/change-password' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        return sendJson(res, 200, await auth.changePassword(s.token, b.currentPassword, b.newPassword));
      }
      if (p === '/api/apps' && req.method === 'GET') return sendJson(res, 200, await apps.getAppsStatus());
      // Installer app (v0.11.0, lib/installer.js): job async per app.
      // Error membawa statusCode sendiri (400 validasi / 409 konflik).
      if (p === '/api/apps/install' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 202, installer.startInstall(b.id, { stage: b.stage, adminPassword: b.adminPassword })); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/apps/install-status' && req.method === 'GET') {
        try { return sendJson(res, 200, installer.getStatus(url.searchParams.get('id') || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      const appAct = p.match(/^\/api\/apps\/([a-z0-9-]+)\/(start|stop|uninstall)$/);
      if (appAct && req.method === 'POST') {
        const fn = appAct[2] === 'start' ? apps.startApp : appAct[2] === 'stop' ? apps.stopApp : apps.uninstallApp;
        return sendJson(res, 200, await fn(appAct[1]));
      }

      // --- Cek kesehatan + notifikasi (v0.20.0) ---
      if (p === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          intervalSec: settings.get().healthIntervalSec,
          notifications: notifier.status(),
          items: health.snapshot(),
        });
      }
      if (p === '/api/health/check' && req.method === 'POST') {
        const b = await readJson(req);
        try {
          if (b.key) return sendJson(res, 200, { key: b.key, health: await health.checkKey(b.key) });
          return sendJson(res, 200, { items: await health.checkAll() });
        } catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/health/settings' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.intervalSec !== undefined) settings.setHealthIntervalSec(b.intervalSec);
        if (b.notificationsEnabled !== undefined) settings.setNotificationsEnabled(b.notificationsEnabled);
        return sendJson(res, 200, {
          intervalSec: settings.get().healthIntervalSec,
          notifications: notifier.status(),
        });
      }

      // --- SSH server, pembaruan, diagnostik, rotasi log (v0.25.0) ---
      if (p === '/api/ssh' && req.method === 'GET') return sendJson(res, 200, await ssh.status());
      if (p === '/api/ssh/start' && req.method === 'POST') {
        try { return sendJson(res, 200, await ssh.start()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/ssh/stop' && req.method === 'POST') {
        try { return sendJson(res, 200, await ssh.stop()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/ssh/port' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, ssh.setPortChecked(b.port)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/ssh/keys' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, ssh.addKey(b.key)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/ssh/keys/remove' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, ssh.removeKey(b.fingerprint)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      // Pembaruan: GET hanya versi + changelog terbundel (tanpa jaringan);
      // POST benar-benar bertanya ke GitHub Releases.
      if (p === '/api/updates' && req.method === 'GET') {
        return sendJson(res, 200, { currentVersion: PKG.version, changelog: CHANGELOG });
      }
      if (p === '/api/updates/check' && req.method === 'POST') {
        return sendJson(res, 200, await checkUpdates({ currentVersion: PKG.version }));
      }
      // Rotasi log: batas ukuran + putar sekarang.
      if (p === '/api/settings/log-rotation' && req.method === 'GET') {
        return sendJson(res, 200, { logMaxMB: settings.get().logMaxMB, files: collectLogFiles(DATA_DIR).length });
      }
      if (p === '/api/settings/log-rotation' && req.method === 'POST') {
        const b = await readJson(req);
        try {
          const s = settings.setLogMaxMB(b.logMaxMB);
          return sendJson(res, 200, { logMaxMB: s.logMaxMB, rotated: rotateManagedLogs() });
        } catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      // Ekspor diagnostik ZIP tersensor rahasia. Nilai rahasia persis
      // dari config/auth.json + config/tunnel.json dikumpulkan hanya
      // untuk DISENSOR dari bundel, tidak pernah ditulis apa adanya.
      if (p === '/api/diagnostics/download' && req.method === 'GET') {
        const secrets = [];
        const collectSecrets = (v) => {
          if (typeof v === 'string') { if (v.length >= 6) secrets.push(v); }
          else if (Array.isArray(v)) v.forEach(collectSecrets);
          else if (v && typeof v === 'object') Object.values(v).forEach(collectSecrets);
        };
        for (const f of SECRET_CONFIG_FILES) {
          try { collectSecrets(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { /* berkas belum ada */ }
        }
        const procLogs = {};
        for (const d of processes.list()) {
          const lines = processes.logs(d.name);
          if (lines.length) procLogs['server ' + d.name] = lines.join('\n');
        }
        let serverLog = '';
        try { serverLog = fs.readFileSync(path.join(DATA_DIR, 'keinode.log'), 'utf8'); } catch { /* belum ada */ }
        const text = buildDiagnostics({
          version: PKG.version,
          generatedAt: new Date().toISOString(),
          status: await getStatus(files.root),
          settings: settings.get(),
          services: {
            panel: { host: HOST, port: PORT, uptimeSeconds: Math.floor(process.uptime()) },
            processes: processes.list(),
            sites: sites.list(),
            apps: await apps.getAppsStatus(),
            tunnel: tunnel.getStatus(),
            proxy: proxy.status(),
            ssh: await ssh.status(),
          },
          health: health.snapshot(),
          incidents: processes.getIncidents(),
          logs: { server: serverLog, tunnel: (tunnel.getStatus().logs || []).join('\n'), ...procLogs },
          secrets,
        });
        const zipBuf = createZip([{ name: 'diagnostik.txt', data: Buffer.from(text, 'utf8') }]);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="keinode-diagnostik-${fileStamp(new Date(), false)}.zip"`,
          'Content-Length': zipBuf.length,
        });
        return res.end(zipBuf);
      }

      // --- Hosting: cPanel mini situs statis (v0.12.0, lib/sites.js) ---
      if (p === '/api/sites' && req.method === 'GET') {
        return sendJson(res, 200, sites.list().map((s) => ({ ...s, health: health.get(`site:${s.id}`) })));
      }
      if (p === '/api/sites' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, sites.create(b)); }
      const siteCmd = p.match(/^\/api\/sites\/([0-9a-f]+)\/(start|stop)$/);
      if (siteCmd && req.method === 'POST') return sendJson(res, 200, await sites[siteCmd[2]](siteCmd[1]));
      const siteOne = p.match(/^\/api\/sites\/([0-9a-f]+)$/);
      if (siteOne && req.method === 'PUT') { const b = await readJson(req); return sendJson(res, 200, sites.setAutostart(siteOne[1], b.autostart)); }
      if (siteOne && req.method === 'DELETE') return sendJson(res, 200, await sites.remove(siteOne[1]));

      // Tunnel Cloudflare — opt-in, tidak pernah menyala sendiri (lihat
      // lib/tunnel.js). Mode quick (URL acak) + mode token (hostname
      // sendiri lewat rute lib/cfroutes.js). Token tidak pernah
      // dikembalikan API — hanya keberadaannya.
      if (p === '/api/tunnel' && req.method === 'GET') return sendJson(res, 200, tunnel.getStatus());
      if (p === '/api/tunnel/start' && req.method === 'POST') {
        const b = await readJson(req).catch(() => ({}));
        return sendJson(res, 200, tunnel.start(b.mode));
      }
      if (p === '/api/tunnel/stop' && req.method === 'POST') return sendJson(res, 200, tunnel.stop());
      if (p === '/api/tunnel/token' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, tunnel.setConnectorToken(b.connectorToken)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/api-token' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, tunnel.setApiToken(b.apiToken, b.accountId)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/cf/tunnels' && req.method === 'GET') {
        try { return sendJson(res, 200, await cfRoutes.listAccountsAndTunnels()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/cf/select' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, tunnel.selectTunnel(b.accountId, b.tunnelId)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/routes' && req.method === 'GET') {
        try { return sendJson(res, 200, await cfRoutes.listRoutes()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/routes' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, await cfRoutes.addRoute(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/routes' && req.method === 'DELETE') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await cfRoutes.removeRoute(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/tunnel/routes/test' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await cfRoutes.testRoute(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      // Reverse proxy hostname lokal (v0.24.0, lib/proxy.js): satu port
      // pintu masuk -> 127.0.0.1:port berdasarkan header Host. Bind
      // loopback kecuali pemilik mengaktifkan LAN-nya.
      if (p === '/api/proxy' && req.method === 'GET') return sendJson(res, 200, proxy.status());
      if (p === '/api/proxy/start' && req.method === 'POST') {
        try { return sendJson(res, 200, await proxy.start()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/proxy/stop' && req.method === 'POST') return sendJson(res, 200, await proxy.stop());
      if (p === '/api/proxy/settings' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, proxy.setSettings(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/proxy/mappings' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, proxy.addMapping(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/proxy/mappings' && req.method === 'PUT') {
        const b = await readJson(req);
        try { return sendJson(res, 200, proxy.updateMapping(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/proxy/mappings' && req.method === 'DELETE') {
        const b = await readJson(req);
        try { return sendJson(res, 200, proxy.removeMapping(b.id)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      // Tes pemetaan (v0.25.1): probe HTTP ke layanan tujuan
      // 127.0.0.1:port saja. Resolusi DNS hostname terjadi di browser
      // dan TIDAK ikut dites — dinyatakan apa adanya di respons.
      if (p === '/api/proxy/mappings/test' && req.method === 'POST') {
        const b = await readJson(req);
        const mapping = proxy.status().mappings.find((m) => m.id === b.id);
        if (!mapping) return sendJson(res, 404, { error: 'Pemetaan tidak ditemukan' });
        const probe = await probePort(mapping.port);
        return sendJson(res, 200, {
          ok: probe.status === 'up',
          hostname: mapping.hostname,
          port: mapping.port,
          status: probe.status,
          label: probe.status === 'up' ? 'Sehat' : 'Bermasalah',
          httpCode: probe.httpCode,
          ms: probe.ms,
          error: probe.error,
          dnsNote: 'Tes ini hanya memeriksa layanan tujuan di HP ini; resolusi DNS hostname terjadi di browser dan tidak ikut dites.',
        });
      }

      // Restart server (Quick Actions dashboard): balas dulu, lalu
      // hentikan semua proses managed (rutin shutdown yang sama, N1),
      // BARU spawn proses server pengganti dan proses ini keluar —
      // pengganti tidak pernah berebut port dengan anak-anak proses ini.
      if (p === '/api/system/restart' && req.method === 'POST') {
        sendJson(res, 200, { ok: true });
        setTimeout(async () => {
          try { terminalSvc.closeAll(); health.stop(); } catch { /* best-effort */ }
          await stopAllManaged();
          try { tunnel.stop(); await proxy.stop({ internal: true }); } catch { /* best-effort */ }
          try {
            const logFd = fs.openSync(path.join(DATA_DIR, 'keinode.log'), 'a');
            const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
              cwd: __dirname, env: process.env, detached: true, stdio: ['ignore', logFd, logFd],
            });
            child.unref();
          } catch (e) { console.error('[restart] gagal spawn server baru:', e.message); }
          setTimeout(() => process.exit(0), 100);
        }, 400);
        return;
      }

      if (p === '/api/files' && req.method === 'GET') return sendJson(res, 200, await files.list(url.searchParams.get('path') || ''));
      if (p === '/api/files/search' && req.method === 'GET') return sendJson(res, 200, await files.search(url.searchParams.get('q') || '', url.searchParams.get('path') || ''));
      // Pencarian isi berkas teks (v0.19.0) — substring, bukan regex.
      if (p === '/api/files/search-content' && req.method === 'GET') return sendJson(res, 200, await files.searchContent(url.searchParams.get('q') || '', url.searchParams.get('path') || ''));
      // Ekstrak arsip ZIP/TAR.GZ (v0.19.0): dest 'folder' (bawaan, folder
      // baru bernama arsip di sampingnya) atau 'here' (folder arsip itu
      // sendiri). Entri yang menarget config/auth.json atau tong sampah
      // dilewati; folder tujuan baru dibersihkan bila ekstraksi gagal.
      if (p === '/api/files/extract' && req.method === 'POST') {
        const b = await readJson(req);
        const abs = files.resolveSafe(b.path || '');
        if (files.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diekstrak dari Berkas' });
        const kind = archiveKind(abs);
        if (!kind) throw new Error('Hanya arsip ZIP dan TAR.GZ yang dapat diekstrak');
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) throw new Error('Bukan berkas arsip');
        if (st.size > MAX_ARCHIVE_BYTES) throw new Error('Arsip terlalu besar untuk diekstrak (maksimal 200 MB)');
        const parentAbs = path.dirname(abs);
        let destAbs = parentAbs;
        let createdDest = false;
        if (b.dest !== 'here') {
          const base = archiveBaseName(path.basename(abs)).replace(/[/\\]/g, '_') || 'arsip';
          destAbs = path.join(parentAbs, base);
          let n = 1;
          while (fs.existsSync(destAbs)) { destAbs = path.join(parentAbs, `${base} (${n})`); n++; }
          fs.mkdirSync(destAbs, { recursive: true });
          createdDest = true;
        }
        try {
          const buf = await fs.promises.readFile(abs);
          if (files.isInProtectedSubtree(destAbs)) throw new Error('Folder tujuan dilindungi dan tidak dapat ditimpa ekstraksi');
          const result = extractArchive(buf, kind, destAbs, {
            shouldSkip: (target) => files.isInProtectedSubtree(target)
              || target === trash.trashDir || target.startsWith(trash.trashDir + path.sep),
          });
          return sendJson(res, 200, { ok: true, dest: path.relative(files.root, destAbs), ...result });
        } catch (e) {
          if (createdDest) { try { fs.rmSync(destAbs, { recursive: true, force: true }); } catch { /* abaikan */ } }
          throw e;
        }
      }
      // Kompres berkas/folder menjadi ZIP di sampingnya (v0.19.0),
      // memakai penulis ZIP + pengumpul entri yang sama dengan unduh ZIP
      // (plafon 1.000 berkas / 200 MB; yang terlewat dilaporkan jujur).
      if (p === '/api/files/compress' && req.method === 'POST') {
        const b = await readJson(req);
        if (!String(b.path || '').trim()) throw new Error('Folder utama tidak dapat dikompres dari sini');
        const abs = files.resolveSafe(b.path);
        if (abs === files.root) throw new Error('Folder utama tidak dapat dikompres dari sini');
        if (abs === trash.trashDir || abs.startsWith(trash.trashDir + path.sep)) throw new Error('Isi tong sampah tidak dapat dikompres');
        const { entries, skipped } = await collectZipEntries(b.path);
        if (!entries.length) throw new Error('Tidak ada isi yang dapat dikompres');
        const parentAbs = path.dirname(abs);
        if (files.isInProtectedSubtree(parentAbs)) return sendJson(res, 403, { error: 'Folder ini dilindungi dan tidak dapat ditulisi dari Berkas' });
        const stem = archiveBaseName(path.basename(abs)) || path.basename(abs);
        let destAbs = path.join(parentAbs, stem + '.zip');
        let n = 1;
        while (fs.existsSync(destAbs)) { destAbs = path.join(parentAbs, `${stem} (${n}).zip`); n++; }
        const zipBuf = createZip(entries);
        const tmpDest = destAbs + '.tmp-' + process.pid;
        fs.writeFileSync(tmpDest, zipBuf);
        fs.renameSync(tmpDest, destAbs);
        return sendJson(res, 200, { ok: true, path: path.relative(files.root, destAbs), size: zipBuf.length, entries: entries.length, skipped });
      }
      // Tong sampah (v0.19.0).
      if (p === '/api/files/trash' && req.method === 'GET') return sendJson(res, 200, trash.list());
      if (p === '/api/files/trash/restore' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, trash.restore(b.id)); }
      if (p === '/api/files/trash/delete' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, trash.removePermanent(b.id)); }
      if (p === '/api/files/trash/empty' && req.method === 'POST') return sendJson(res, 200, trash.empty());
      if (p === '/api/files/zip' && req.method === 'GET') {
        const target = url.searchParams.get('path') || '';
        const { entries, skipped } = await collectZipEntries(target);
        const zipBuf = createZip(entries);
        const base = path.basename(files.resolveSafe(target)) || 'keinode';
        const headers = { 'Content-Type': 'application/zip', 'Content-Disposition': contentDisposition('attachment', `${base}.zip`), 'Content-Length': zipBuf.length };
        if (skipped > 0) headers['X-Zip-Skipped'] = String(skipped);
        res.writeHead(200, headers);
        return res.end(zipBuf);
      }
      if (p === '/api/files/read' && req.method === 'GET') {
        // Berkas rahasia config tidak dibaca lewat Berkas/editor.
        if (files.isSecretPath(files.resolveSafe(url.searchParams.get('path') || ''))) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat dibuka dari Berkas' });
        return sendJson(res, 200, await files.readText(url.searchParams.get('path') || ''));
      }
      if (p === '/api/files/create' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, await files.createText(b.path)); }
      if (p === '/api/files/write' && req.method === 'POST') {
        const b = await readJson(req);
        if (files.isSecretPath(files.resolveSafe(b.path || ''))) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diubah dari Berkas' });
        return sendJson(res, 200, await files.writeText(b.path, b.content, b.expectedMtimeMs));
      }
      if (p === '/api/files/mkdir' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await files.mkdir(b.path)); }
      if (p === '/api/files/rename' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await files.rename(b.from, b.to)); }
      // Hapus di Berkas = pindah ke tong sampah (v0.19.0), bukan permanen.
      if (p === '/api/files/delete' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, trash.move(b.path)); }
      if (p === '/api/files/download' && req.method === 'GET') {
        const abs = files.resolveSafe(url.searchParams.get('path') || '');
        if (files.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diunduh dari Berkas' });
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) return sendJson(res, 400, { error: 'Bukan berkas' });
        return streamFile(req, res, abs, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': contentDisposition('attachment', path.basename(abs)), 'Content-Length': st.size });
      }
      // Pratinjau gambar/PDF di Berkas (v0.18.0): inline, wajib login
      // (gerbang /api/* di atas), terkurung jail yang sama, hanya jenis
      // yang dikenal, dengan batas ukuran jujur. X-Frame-Options
      // dioverride SAMEORIGIN khusus rute ini supaya PDF bisa tampil di
      // iframe dashboard sendiri; rute lain tetap DENY. SVG diberi CSP
      // sandbox supaya script di dalamnya tidak jalan bila URL dibuka
      // langsung (di tag <img> script SVG memang tidak pernah jalan).
      if (p === '/api/files/preview' && req.method === 'GET') {
        const PREVIEW_MIME = {
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
          '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
          '.pdf': 'application/pdf',
        };
        const abs = files.resolveSafe(url.searchParams.get('path') || '');
        if (files.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat dipratinjau dari Berkas' });
        const ext = path.extname(abs).toLowerCase();
        const mime = PREVIEW_MIME[ext];
        if (!mime) return sendJson(res, 400, { error: 'Jenis berkas ini tidak dapat dipratinjau' });
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) return sendJson(res, 400, { error: 'Bukan berkas' });
        const isPdf = ext === '.pdf';
        const cap = isPdf ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
        if (st.size > cap) return sendJson(res, 413, { error: isPdf ? 'PDF terlalu besar untuk pratinjau (maksimal 25 MB) — unduh saja' : 'Gambar terlalu besar untuk pratinjau (maksimal 10 MB) — unduh saja' });
        const headers = {
          'Content-Type': mime,
          'Content-Disposition': contentDisposition('inline', path.basename(abs)),
          'Content-Length': st.size,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer',
        };
        if (ext === '.svg') headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
        return streamFile(req, res, abs, headers);
      }
      if (p === '/api/files/upload' && req.method === 'POST') {
        const name = url.searchParams.get('name') || req.headers['x-filename'];
        if (name && !/[\/\\]/.test(String(name))
          && files.isSecretPath(files.resolveSafe(path.join(url.searchParams.get('path') || '', String(name))))) {
          return sendJson(res, 403, { error: 'Folder ini dilindungi dan tidak dapat ditulisi dari Berkas' });
        }
        const buf = await readBody(req, 50 * 1024 * 1024);
        return sendJson(res, 200, await files.saveUpload(url.searchParams.get('path') || '', name, buf));
      }

      if (p === '/api/processes' && req.method === 'GET') {
        return sendJson(res, 200, processes.list().map((d) => ({ ...d, health: d.port && !d.name.startsWith('hosting-') ? health.get(`server:${d.name}`) : null })));
      }
      if (p === '/api/processes' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, processes.register(b)); }
      if (p === '/api/processes' && req.method === 'PUT') {
        const b = await readJson(req);
        // update() bisa melempar 409 (edit command/cwd server yang
        // sedang jalan — v0.14.0); kesalahan lain tetap 400.
        try { return sendJson(res, 200, processes.update(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/processes' && req.method === 'DELETE') { const b = await readJson(req); processes.unregister(b.name); return sendJson(res, 200, { ok: true }); }
      if (p === '/api/processes/logs' && req.method === 'GET') return sendJson(res, 200, { logs: processes.logs(url.searchParams.get('name') || '') });
      if (p === '/api/processes/incidents' && req.method === 'GET') return sendJson(res, 200, processes.getIncidents());
      // Panel Server (v0.13.0): template egg untuk wizard Buat Server.
      if (p === '/api/processes/templates' && req.method === 'GET') return sendJson(res, 200, processes.templates());
      // Panel Server (v0.13.0): konsol stdin.
      const procConsole = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/console$/);
      if (procConsole && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, processes.writeInput(decodeURIComponent(procConsole[1]), b.input)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }
      // Panel Server (v0.14.0): bersihkan log proses (buffer memori).
      const procLogClear = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/log-clear$/);
      if (procLogClear && req.method === 'POST') {
        try { return sendJson(res, 200, processes.clearLogs(decodeURIComponent(procLogClear[1]))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }
      // Panel Server (v0.14.0): Perintah Instal — jalankan installCommand
      // server SEKALI di cwd-nya (server wajib berhenti; 409 bila server
      // jalan atau instal lain sedang berjalan). Output masuk log proses
      // dengan awalan '[instal]'; status transient ada di describe()
      // sebagai installing:true.
      const procInstall = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/install$/);
      if (procInstall && req.method === 'POST') {
        try { return sendJson(res, 200, processes.runInstall(decodeURIComponent(procInstall[1]))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }
      // Panel Server: backup per server. SEMANTIK BERUBAH di v0.14.0 —
      // POST /backup kini MENYIMPAN ZIP ke data/server-backups/<nama>/
      // (retensi 5) dan menjawab JSON {ok, file, size, pruned}; di
      // v0.13.0 rute ini mengunduh ZIP langsung. Unduh kini lewat
      // GET .../backups/download?file= dari daftar backup tersimpan.
      // Semua logika (jail cwd, retensi, restore + snapshot) ada di
      // lib/serverbackups.js.
      const procBackup = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/backup$/);
      if (procBackup && req.method === 'POST') {
        const backupName = decodeURIComponent(procBackup[1]);
        try {
          const result = await serverBackups.create(backupName);
          notifier.notify(`backup-server-ok:${backupName}`, `Backup server "${backupName}" selesai dibuat.`);
          return sendJson(res, 200, result);
        } catch (e) {
          notifier.notify(`backup-server-fail:${backupName}`, `Backup server "${backupName}" gagal: ${e.message}`);
          return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' });
        }
      }
      const procBackups = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/backups$/);
      if (procBackups && req.method === 'GET') {
        const procName = decodeURIComponent(procBackups[1]);
        if (!processes.list().some((d) => d.name === procName)) return sendJson(res, 404, { error: 'Server tidak ditemukan' });
        return sendJson(res, 200, { backups: serverBackups.list(procName) });
      }
      const procBackupDl = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/backups\/download$/);
      if (procBackupDl && req.method === 'GET') {
        try {
          const abs = serverBackups.resolveFile(decodeURIComponent(procBackupDl[1]), url.searchParams.get('file') || '');
          const st = fs.statSync(abs);
          return streamFile(req, res, abs, {
            'Content-Type': 'application/zip',
            'Content-Disposition': contentDisposition('attachment', path.basename(abs)),
            'Content-Length': st.size,
          });
        } catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }
      const procBackupRestore = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/backups\/restore$/);
      if (procBackupRestore && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await serverBackups.restore(decodeURIComponent(procBackupRestore[1]), b.file)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }
      const procBackupDel = p.match(/^\/api\/processes\/([a-zA-Z0-9_-]{1,40})\/backups\/(.+)$/);
      if (procBackupDel && req.method === 'DELETE') {
        try { return sendJson(res, 200, serverBackups.remove(decodeURIComponent(procBackupDel[1]), decodeURIComponent(procBackupDel[2]))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' }); }
      }

      // Riwayat metrik untuk grafik dashboard (lib/history.js).
      if (p === '/api/history' && req.method === 'GET') return sendJson(res, 200, { points: history.getPoints() });
      if (p === '/api/history' && req.method === 'DELETE') return sendJson(res, 200, history.clear());

      // Papan Tempel (lib/notes.js).
      if (p === '/api/notes' && req.method === 'GET') return sendJson(res, 200, notes.list());
      if (p === '/api/notes' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, notes.add(b.text)); }
      if (p === '/api/notes' && req.method === 'DELETE') return sendJson(res, 200, notes.clear());
      const noteDel = p.match(/^\/api\/notes\/(.+)$/);
      if (noteDel && req.method === 'DELETE') return sendJson(res, 200, notes.remove(decodeURIComponent(noteDel[1])));

      // Jadwal Tugas (lib/scheduler.js).
      if (p === '/api/schedules' && req.method === 'GET') return sendJson(res, 200, scheduler.list());
      if (p === '/api/schedules' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, scheduler.create(b)); }
      const schedAct = p.match(/^\/api\/schedules\/(.+)$/);
      if (schedAct && req.method === 'PUT') { const b = await readJson(req); return sendJson(res, 200, scheduler.update(decodeURIComponent(schedAct[1]), b)); }
      if (schedAct && req.method === 'DELETE') return sendJson(res, 200, scheduler.remove(decodeURIComponent(schedAct[1])));

      // Galeri foto (lib/gallery.js) — izin path-nya terpisah dari jail files.
      if (p === '/api/gallery' && req.method === 'GET') {
        return sendJson(res, 200, await gallery.list({
          root: url.searchParams.get('root'),
          limit: url.searchParams.get('limit'),
          offset: url.searchParams.get('offset'),
        }));
      }
      if (p === '/api/gallery/view' && req.method === 'GET') {
        const abs = gallery.resolveView(url.searchParams.get('root'), url.searchParams.get('path') || '');
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) return sendJson(res, 400, { error: 'Bukan berkas' });
        const headers = {
          'Content-Type': gallery.MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
          'Content-Length': st.size,
          'Cache-Control': 'private, max-age=3600',
        };
        if (url.searchParams.get('dl') === '1') headers['Content-Disposition'] = contentDisposition('attachment', path.basename(abs));
        return streamFile(req, res, abs, headers);
      }

      // Wake lock Termux — status yang dilaporkan adalah ASUMSI dari aksi
      // terakhir lewat dashboard (command-nya sendiri tidak bisa ditanya).
      if (p === '/api/system/wakelock' && req.method === 'GET') return sendJson(res, 200, { state: wakelockState });
      if (p === '/api/system/wakelock' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.action !== 'acquire' && b.action !== 'release') return sendJson(res, 400, { error: 'Pilihan Wake Lock tidak dikenal' });
        const r = await runWakeLock(b.action === 'acquire' ? 'termux-wake-lock' : 'termux-wake-unlock');
        if (!r.ok) return sendJson(res, 200, r);
        wakelockState = b.action === 'acquire' ? 'locked' : 'unlocked';
        return sendJson(res, 200, { ok: true, state: wakelockState });
      }

      // Mode LAN — disimpan di config/settings.json, berlaku SETELAH restart.
      if (p === '/api/system/lan' && req.method === 'GET') {
        const s = settings.get();
        return sendJson(res, 200, { lanMode: s.lanMode, effectiveHost: HOST, restartRequired: (s.lanMode ? '0.0.0.0' : '127.0.0.1') !== HOST, lanUrl: computeLanUrl() });
      }
      if (p === '/api/system/lan' && req.method === 'POST') {
        const b = await readJson(req);
        const s = settings.setLanMode(b.lanMode);
        return sendJson(res, 200, { lanMode: s.lanMode, effectiveHost: HOST, restartRequired: (s.lanMode ? '0.0.0.0' : '127.0.0.1') !== HOST, lanUrl: computeLanUrl() });
      }
      const act = p.match(/^\/api\/processes\/(start|stop|restart)$/);
      if (act && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await processes[act[1]](b.name)); }

      return sendJson(res, 404, { error: 'Halaman tidak ditemukan' });
    }

    return serveStatic(req, res, p);
  } catch (e) {
    // Error boleh membawa statusCode sendiri (mis. 409 konflik editor,
    // 413 body terlalu besar).
    if (res.headersSent) { try { res.destroy(e); } catch { /* abaikan */ } return; }
    return sendJson(res, e.statusCode || 400, { error: e.message || 'Terjadi kesalahan' });
  }
});

// Terminal interaktif via WebSocket di /ws/terminal (auth cookie wajib, cek di lib/terminal.js).
const terminalSvc = attachTerminal(server, { auth, rootDir: files.root });

// --- Shutdown rapi (v0.11.4, audit N1) ---
// Hentikan SEMUA proses managed yang sedang jalan lewat stop() yang
// sudah ada (SIGTERM -> SIGKILL grup), dibatasi total ~6 detik
// (Promise.race) supaya shutdown tidak bisa menggantung selamanya oleh
// satu proses bandel. Dipakai handler sinyal DAN rute restart.
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function stopAllManaged() {
  const runningDefs = processes.list().filter((d) => d.status === 'running');
  if (!runningDefs.length) return;
  console.log(`[shutdown] menghentikan ${runningDefs.length} proses managed…`);
  await Promise.race([
    Promise.all(runningDefs.map((d) => processes.stop(d.name).catch(() => {}))),
    sleepMs(6000),
  ]);
}

let shuttingDown = false;
async function shutdownServer() {
  if (shuttingDown) return; // sinyal kedua tidak menumpuk shutdown
  shuttingDown = true;
  // Matikan juga proses tunnel (best-effort) supaya tidak ada
  // cloudflared yatim yang tetap membuka akses publik.
  try { tunnel.stop(); } catch { /* abaikan */ }
  try { await proxy.stop({ internal: true }); } catch { /* abaikan */ }
  try { terminalSvc.closeAll(); health.stop(); } catch { /* abaikan */ }
  try { history.stop(); scheduler.stop(); clearInterval(autoBackupTimer); clearTimeout(autoBackupFirst); } catch { /* abaikan */ }
  await stopAllManaged();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { shutdownServer(); });
}

let listenHandled = false;
function onListen() {
  // Callback listen bisa terpanggil lebih dari sekali setelah retry
  // EADDRINUSE (callback percobaan gagal ikut terbawa) — jaga supaya badan
  // fungsi (terutama autostart proses) hanya jalan satu kali.
  if (listenHandled) return;
  listenHandled = true;
  // Tulis pid sendiri — CLI `keinode` (stop/status) membaca file yang sama,
  // dan server hasil restart dari dashboard memperbarui pid-nya sendiri di sini.
  try { fs.writeFileSync(path.join(DATA_DIR, 'keinode.pid'), String(process.pid)); } catch { /* abaikan */ }
  console.log(`KeiNode jalan di http://${HOST}:${PORT}  (root: ${files.root})`);
  if (!auth.isSetup()) console.log('Mode SETUP: buka URL di atas lalu buat akun pertama.');
  // Autostart proses: jalankan semua entri registry bertanda autostart.
  // Best-effort — kegagalan dicatat di log, tidak menggagalkan boot server.
  try {
    for (const r of processes.startAutostart()) {
      console.log(r.ok ? `[autostart] ${r.name} dijalankan` : `[autostart] ${r.name} GAGAL: ${r.error}`);
    }
  } catch (e) { console.log(`[autostart] error: ${e.message}`); }
  // Reverse proxy lokal: menyala lagi hanya bila pemilik pernah
  // menyalakannya (enabled persisten di data/proxy.json).
  proxy.startIfEnabled().then((s) => {
    if (s.running) console.log(`[proxy] reverse proxy jalan di ${s.boundHost}:${s.boundPort}`);
    else if (s.lastError) console.log(`[proxy] ${s.lastError}`);
  }).catch(() => { /* best-effort */ });
}

// Listen dengan retry terbatas untuk EADDRINUSE: saat restart dari dashboard,
// proses baru bisa mencapai listen() SEBELUM proses lama selesai keluar —
// tanpa retry, proses baru crash dan server mati total (terbukti di tes
// manual v0.5.0). Bila port tetap terpakai setelah semua retry, itu memang
// ada server lain — keluar dengan pesan jelas.
let listenRetries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && listenRetries < 6) {
    listenRetries++;
    console.log(`Port ${PORT} masih dipakai — tunggu proses lama keluar, coba lagi (${listenRetries}/6)…`);
    setTimeout(() => server.listen(PORT, HOST, onListen), 700);
  } else {
    console.error('Server error:', err.message);
    process.exit(1);
  }
});
server.listen(PORT, HOST, onListen);
module.exports = server;
