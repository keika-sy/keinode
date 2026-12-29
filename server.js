'use strict';
// KeiNode server — zero dependency, cuma Node builtins.
// Default bind 127.0.0.1 (localhost saja). Jangan ubah ke 0.0.0.0 tanpa sadar risikonya.
//
// Penjaga versi Node (v0.31.1) HARUS sebelum require apa pun: KeiNode
// mendukung Node >= 13 (kode server di-backport, lihat lib/compat.js),
// tetapi Node di bawah itu harus berhenti dengan pesan yang jelas,
// bukan SyntaxError. Blok ini sintaks lama supaya Node tua tetap
// bisa menjalankannya.
var keinodeNodeMajor = parseInt(String(process.versions.node).split('.')[0], 10);
if (!(keinodeNodeMajor >= 13)) {
  console.error('[!] Node.js terlalu lama: v' + process.versions.node + '.');
  console.error('    KeiNode butuh Node.js >= 13.');
  console.error('    Di Termux, perbarui dengan:');
  console.error('      pkg update && pkg upgrade nodejs');
  console.error('    lalu jalankan lagi perintah ini.');
  process.exit(1);
}
const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { rmrfAsync, tempPathFor , resolveBinary } = require('./lib/compat');
const { createAuth } = require('./lib/auth');
const { getStatus, getBattery, redactStatus } = require('./lib/status');
const { createFiles } = require('./lib/files');
const { createProcesses } = require('./lib/processes');
const { attachTerminal } = require('./lib/terminal');
const { createTunnel } = require('./lib/tunnel');
const { createPinggy } = require('./lib/pinggy');
const { createWallpaper, MAX_WALLPAPER_BYTES } = require('./lib/wallpaper');
const { createCfRoutes } = require('./lib/cfroutes');
const { createProxy } = require('./lib/proxy');
const { createApps } = require('./lib/apps');
const { createZip } = require('./lib/zip');
const { createHistory } = require('./lib/history');
const { createNotes } = require('./lib/notes');
const { createScheduler } = require('./lib/scheduler');
const { createGallery } = require('./lib/gallery');
const { createSettings } = require('./lib/settings');
const { createAppearance } = require('./lib/appearance');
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
const { createApiTokens } = require('./lib/apitokens');
const { createAlerts } = require('./lib/alerts');
const { createWebdav } = require('./lib/webdav');
const { createSpeedtest } = require('./lib/speedtest');
const { createPlugins } = require('./lib/plugins');
const { canAccess } = require('./lib/permissions');
const { encodeQr } = require('./lib/qrcode');
const { createSsh } = require('./lib/ssh');
const { checkUpdates } = require('./lib/updates');
const { CHANGELOG } = require('./lib/changelog');
const { buildDiagnostics } = require('./lib/diagnostics');
const { rotateFiles, collectLogFiles, tailLinesFromFile, capLogLine } = require('./lib/logrotate');
const { archiveKind, archiveBaseName, extractArchive, MAX_ARCHIVE_BYTES } = require('./lib/archive');
const { spawn, execFile } = require('child_process');
const PKG = require('./package.json');

// Penangkap global (temuan 33): rejection yang lolos tidak boleh
// membunuh panel diam-diam (Node >= 15 mematikan proses untuk
// unhandled rejection) — dicatat jelas dan panel tetap hidup.
// uncaughtException berarti keadaan proses tidak dapat dipercaya:
// dicatat lalu keluar dengan kode gagal supaya pengawas/CLI melihatnya.
process.on('unhandledRejection', (reason) => {
  console.error('[keinode] unhandledRejection:', reason && reason.stack ? reason.stack : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[keinode] uncaughtException:', err && err.stack ? err.stack : err);
  setTimeout(() => process.exit(1), 100).unref();
});

const PORT = Number(process.env.PORT || 8080);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('PORT tidak valid: "' + process.env.PORT + '" — pakai bilangan bulat 1–65535, mis. PORT=8080 node server.js');
  process.exit(2);
}

// Alamat LAN buat perangkat lain (WiFi sama) — cuma bermakna saat server
// benar-benar bind 0.0.0.0. Prioritas: interface wlan*, lalu IPv4
// non-internal pertama yang bukan tunnel VPN (tun*). computeLanIp()
// dipisah dari computeLanUrl() (v0.12.0) supaya fitur Hosting bisa
// merakit URL LAN per port situs dari IP yang sama.
function computeLanIp(ignorePanelHost = false) {
  if (!ignorePanelHost && HOST !== '0.0.0.0') return null;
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

// Port WebDAV kustom ikut tabel cadangan dinamis (temuan 19); webdav
// dibuat belakangan, jadi getter membaca referensi yang diisi nanti.
let webdavRef = null;
const getWebdavPort = () => (webdavRef ? webdavRef.getPort() : 8083);
const settings = createSettings(CONFIG_DIR, { getWebdavPort });
// Sinkron tampilan per akun (v0.45.0): config/appearance.json.
const appearance = createAppearance(CONFIG_DIR);
// Batas rotasi log berkas (v0.25.0) dalam byte; 0 = rotasi mati.
const getLogMaxBytes = () => settings.get().logMaxMB * 1024 * 1024;
// Host listen: env KEINODE_HOST selalu menang; selain itu ikuti Mode LAN
// (config/settings.json) — default tetap localhost saja (aman).
const HOST = process.env.KEINODE_HOST || (settings.get().lanMode ? '0.0.0.0' : '127.0.0.1');

const auth = createAuth(CONFIG_DIR);
// Berkas rahasia config tidak pernah ikut ZIP unduhan/kompres dan tidak
// boleh ditimpa ekstraksi arsip: hash password + secret 2FA (auth.json),
// token tunnel/API Cloudflare (tunnel.json, v0.24.0), hash token API
// (api-tokens.json, v0.28.0), dan secret webhook + token bot Telegram
// (alerts.json, v0.28.0), dan hash password WebDAV (webdav.json,
// v0.29.0). Satu helper files.isSecretPath (realpath)
// menegakkannya di semua jalur; daftar yang sama dipakai penyensor
// diagnostik supaya nilai rahasianya ikut disensor dari bundel.
const SECRET_CONFIG_FILES = [
  path.join(CONFIG_DIR, 'auth.json'),
  path.join(CONFIG_DIR, 'tunnel.json'),
  path.join(CONFIG_DIR, 'api-tokens.json'),
  path.join(CONFIG_DIR, 'alerts.json'),
  path.join(CONFIG_DIR, 'webdav.json'),
];
const apiTokens = createApiTokens(CONFIG_DIR);
const alerts = createAlerts(CONFIG_DIR, {
  version: PKG.version,
  onLog: (line) => console.log(alerts.redact(line)),
  // Basis API Telegram hanya dapat diganti saat smoke test (stub lokal);
  // di luar mode tes selalu api.telegram.org.
  telegramApiBase: process.env.KEINODE_TEST === '1' ? (process.env.KEINODE_TELEGRAM_API_BASE || undefined) : undefined,
});
const files = createFiles(ROOT_DIR, { configDir: CONFIG_DIR, dataDir: DATA_DIR, secretPaths: SECRET_CONFIG_FILES });

// Root Berkas kedua (v0.40.0): Penyimpanan = storage/shared (/sdcard
// lewat symlink Termux), jail TERPISAH dari Home. Instance files/trash/
// git dibuat malas per root dan di-cache per realpath; config/data +
// berkas rahasia tetap dilindungi helper yang sama, berkas titik tetap
// tertutup untuk pengguna terbatas. Belum termux-setup-storage / izin
// ditolak dinyatakan jujur, bukan folder kosong karangan.
let storageFilesCache = null;
let storageTrashCache = null;
let storageGitCache = null;
function storageState() {
  const link = path.join(files.root, 'storage', 'shared');
  let real;
  try { real = fs.realpathSync(link); }
  catch {
    return { available: false, error: 'Penyimpanan belum disiapkan. Jalankan termux-setup-storage sekali di Termux dan setujui izin penyimpanannya, lalu muat ulang Berkas.' };
  }
  try {
    if (!fs.statSync(real).isDirectory()) throw new Error('bukan folder');
    fs.readdirSync(real);
  } catch (e) {
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
      return { available: false, error: 'Izin penyimpanan ditolak Android. Beri izin Penyimpanan ke Termux di Pengaturan Android, lalu muat ulang Berkas.' };
    }
    return { available: false, error: 'Penyimpanan tidak dapat dibuka. Jalankan termux-setup-storage sekali di Termux dan setujui izin penyimpanannya, lalu muat ulang Berkas.' };
  }
  return { available: true, real };
}
function filesForRoot(rootId) {
  if (rootId == null || rootId === '' || rootId === 'home') return files;
  if (rootId !== 'storage') throw new Error('Root Berkas tidak dikenal');
  const st = storageState();
  if (!st.available) { const err = new Error(st.error); err.statusCode = 409; throw err; }
  if (!storageFilesCache || storageFilesCache.root !== st.real) {
    storageFilesCache = createFiles(st.real, { configDir: CONFIG_DIR, dataDir: DATA_DIR, secretPaths: SECRET_CONFIG_FILES });
    storageTrashCache = null;
    storageGitCache = null;
  }
  return storageFilesCache;
}
function trashForRoot(rootId) {
  if (rootId == null || rootId === '' || rootId === 'home') return trash;
  const fx = filesForRoot(rootId);
  if (!storageTrashCache) storageTrashCache = createTrash({ dataDir: DATA_DIR, files: fx, protectedPaths: SECRET_CONFIG_FILES, rootId: 'storage' });
  return storageTrashCache;
}
function gitForRoot(rootId) {
  if (rootId == null || rootId === '' || rootId === 'home') return git;
  const fx = filesForRoot(rootId);
  if (!storageGitCache) storageGitCache = createGit(fx);
  return storageGitCache;
}
function filesRootsState() {
  const st = storageState();
  return [
    { id: 'home', name: 'Home Termux', available: true, error: null },
    { id: 'storage', name: 'Penyimpanan', available: st.available, error: st.available ? null : st.error },
  ];
}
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
    if (type === 'auto-restart') {
      notifier.notify(`watchdog-restart:${name}`, `Server "${name}" dijalankan ulang otomatis oleh Watchdog.`);
      alerts.emit('process.up', { name, reason: 'watchdog-restart', detail: detail || '' }, name);
    } else if (type === 'gave-up') {
      notifier.notify(`watchdog-gave-up:${name}`, `Server "${name}" berhenti berulang kali — Watchdog berhenti mencoba.`);
      alerts.emit('process.down', { name, reason: 'watchdog-gave-up', detail: detail || '' }, name);
    } else if (type === 'exit') {
      notifier.notify(`server-exit:${name}`, `Server "${name}" berhenti sendiri. ${detail}.`);
      alerts.emit('process.down', { name, reason: 'exit', detail: detail || '' }, name);
    }
  },
});
const tunnel = createTunnel(PORT, { configDir: CONFIG_DIR });
// Tunnel Pinggy (v0.35.0): gratis tanpa akun lewat ssh, ±60 menit,
// alamat berubah tiap sambungan. Sama seperti Cloudflare: opt-in,
// tidak pernah menyala sendiri, berhenti bersama KeiNode.
const pinggy = createPinggy({
  panelPort: PORT, getSshPort: () => settings.get().sshPort,
  getProxyPort: () => proxy.status().port, getWebdavPort,
});
// Rute Cloudflare + reverse proxy hostname lokal (v0.24.0). Token
// tunnel/API tersimpan config/tunnel.json 0600 dan tidak pernah
// dikembalikan API; proxy hanya bind loopback kecuali pemilik
// mengaktifkan LAN-nya sendiri.
const proxy = createProxy({ dataDir: DATA_DIR, panelPort: PORT, getSshPort: () => settings.get().sshPort, getWebdavPort });
const cfRoutes = createCfRoutes({ tunnel, panelPort: PORT, getProxyPort: () => proxy.status().port, getSshPort: () => settings.get().sshPort, getWebdavPort });
// WebDAV (v0.29.0): layanan terkelola di dalam proses (pola proxy),
// loopback secara bawaan, kredensial terpisah hash scrypt 0600, root
// terkurung jail Berkas, hanya-baca secara bawaan. Lockout dipercepat
// hanya saat smoke test (KEINODE_TEST=1), seperti basis API Telegram.
const webdav = createWebdav({
  configDir: CONFIG_DIR, files, panelPort: PORT,
  getProxyPort: () => proxy.status().port,
  getSshPort: () => settings.get().sshPort,
  getLanIp: () => computeLanIp(true),
  lockoutMs: process.env.KEINODE_TEST === '1' ? (Number(process.env.KEINODE_WEBDAV_LOCKOUT_MS) || undefined) : undefined,
});
webdavRef = webdav;
const installer = createInstaller({ dataDir: DATA_DIR, catalogFile: path.join(__dirname, 'apps', 'catalog.json'), processes, filesRoot: files.root, getLogMaxBytes });
const apps = createApps(path.join(__dirname, 'apps', 'catalog.json'), processes, installer);
const notes = createNotes(DATA_DIR);
const wallpaper = createWallpaper(DATA_DIR);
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

// Speedtest + riwayat jaringan (v0.31.0, lib/speedtest.js): endpoint
// Cloudflare tetap, plafon byte/timeout, jadwal otomatis bawaan mati.
// Basis endpoint hanya dapat diganti ke stub lokal saat smoke test
// (KEINODE_TEST=1), pola yang sama dengan basis API Telegram; tanpa
// stub mode tes menolak jalan supaya tidak ada trafik sungguhan.
const speedtest = createSpeedtest({
  dataDir: DATA_DIR,
  testMode: process.env.KEINODE_TEST === '1',
  baseUrl: process.env.KEINODE_TEST === '1' ? (process.env.KEINODE_SPEEDTEST_BASE || undefined) : undefined,
  onLog: (line) => console.log(line),
});
speedtest.start();

// Plugin (v0.31.0, lib/plugins.js): folder-drop di data/plugins,
// mati sebagai bawaan, hanya pemilik yang dapat mengaktifkan (rute
// /api/plugins/* default-deny di lib/permissions.js). Plugin berjalan
// seproses dengan hak panel — BUKAN sandbox; izin manifest hanya
// membatasi API resmi. Contoh "hello" disemai sekali saat folder
// data/plugins belum ada, tetap dalam keadaan mati.
const plugins = createPlugins({
  dataDir: DATA_DIR,
  exampleDir: path.join(__dirname, 'examples', 'plugins', 'hello'),
  version: PKG.version,
  notify: (key, msg) => notifier.notify(key, msg),
  onLog: (line) => console.log(line),
});
plugins.start();

// Backup lengkap/restore (v0.10.0) + link berbagi per file.
const backupSvc = createBackup({ configDir: CONFIG_DIR, dataDir: DATA_DIR, version: PKG.version });
// Tong sampah Berkas (v0.19.0): hapus = pindah ke data/trash, bukan
// permanen. config/auth.json dilindungi dari hapus lewat Berkas, dan isi
// tong sampah berumur >30 hari dibersihkan saat boot + tiap daftar diminta.
const trash = createTrash({ dataDir: DATA_DIR, files, protectedPaths: SECRET_CONFIG_FILES });
try { trash.autoClean(); } catch { /* best-effort */ }
const shares = createShares(DATA_DIR, files, filesForRoot);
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
  getWebdavPort,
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
  getWebdavPort,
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
      // Kunci dedupe sama dengan kejadian exit proses (nama), jadi satu
      // kejadian berhenti tidak menjadi dua webhook/Telegram.
      alerts.emit('process.down', { name: target.name, kind: target.kind, reason: 'health-down', detail: why }, target.name);
    } else if (entry.status === 'up') {
      notifier.notify(`health-up:${target.key}`, `Layanan "${target.name}" sehat lagi.`);
      alerts.emit('process.up', { name: target.name, kind: target.kind, reason: 'health-up' }, target.name);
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
    const result = backupSvc.runAutoBackup();
    const skippedNote = result.skipped && result.skipped.total
      ? ` (${result.skipped.total} item dilewati: ${result.skipped.symlink} symlink, ${result.skipped.emptyDir} folder kosong, ${result.skipped.unreadable} tak terbaca, ${result.skipped.special} berkas khusus)` : '';
    console.log(`[backup] backup otomatis (${sched}) dibuat: ${result.name}${skippedNote}`);
    notifier.notify('backup-auto-ok', 'Backup otomatis selesai dibuat.' + skippedNote);
    alerts.emit('backup.done', { kind: 'auto', file: result.name, skipped: result.skipped }, 'auto');
  } catch (e) {
    console.log(`[backup] backup otomatis GAGAL: ${e.message}`);
    notifier.notify('backup-auto-fail', `Backup otomatis gagal: ${e.message}`);
  } finally {
    // Flag selalu dilepas (temuan 33), termasuk bila notify/emit melempar.
    autoBackupBusy = false;
  }
}
const autoBackupFirst = setTimeout(maybeAutoBackup, 45000);
if (autoBackupFirst.unref) autoBackupFirst.unref();
const autoBackupTimer = setInterval(maybeAutoBackup, 3600 * 1000);
if (autoBackupTimer.unref) autoBackupTimer.unref();

// Ambang Telegram (v0.28.0): baterai rendah / penyimpanan penuh dicek
// tiap menit, hanya bila peringatan Telegram aktif. Di mode tes cek
// otomatis mati (seperti notifikasi Termux) supaya smoke test di HP
// pemilik tidak pernah mengirim peringatan asli; tombol Tes tetap jalan.
let thresholdBusy = false;
async function checkAlertThresholds() {
  if (thresholdBusy || process.env.KEINODE_TEST === '1') return;
  let cfg;
  try { cfg = alerts.publicConfig(); } catch { return; }
  if (!cfg.telegram.enabled) return;
  thresholdBusy = true;
  try { await alerts.evaluateThresholds(await getStatus(files.root)); }
  catch (e) { console.log(`[telegram] cek ambang gagal: ${alerts.redact(e.message)}`); }
  finally { thresholdBusy = false; }
}
const thresholdTimer = setInterval(checkAlertThresholds, 60 * 1000);
if (thresholdTimer.unref) thresholdTimer.unref();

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
    execFile(resolveBinary(cmd), [], { timeout: 5000 }, (err) => {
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
function isLoopbackPeer(req) {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}
// Permintaan ini tiba lewat tunnel HTTP Pinggy ke panel? Peer-nya
// loopback (ssh lokal) dan Host-nya bukan nama lokal — browser di
// HP ini sendiri memakai localhost/127.0.0.1, pengunjung Pinggy
// memakai host publik Pinggy. Pinggy TIDAK meneruskan IP klien
// yang dapat dipercaya (header XFF/CF dari pengunjung bisa
// dipalsukan), jadi semua pengunjung Pinggy BERBAGI satu bucket
// rate-limit ('pinggy-shared', termasuk plafon per-clientKey) —
// konsekuensi jujur tunnel gratis tanpa identitas klien; bucket
// login lokal pemilik tetap terpisah.
function isPinggyPanelRequest(req) {
  if (!isLoopbackPeer(req) || !pinggy.isHttpPanelOnline()) return false;
  const host = String(req.headers.host || '').trim().toLowerCase();
  const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  return hostname !== '' && hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]';
}
function clientKey(req) {
  const ip = req.socket.remoteAddress || '';
  const loopback = isLoopbackPeer(req);
  // Header CF/XFF hanya dipercaya saat tunnel Cloudflare BENAR-BENAR
  // online (temuan 18): peer loopback lain (aplikasi tetangga di HP
  // yang sama) tidak boleh memalsukan IP klien untuk mengacak bucket
  // rate-limit login saat tunnel mati/masih menyambung.
  if (loopback && tunnel.isActive()) {
    const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cfIp && net.isIP(cfIp)) return cfIp;
    const xff = req.headers['x-forwarded-for'];
    if (xff) {
      const parts = String(xff).split(',').map((x) => x.trim()).filter(Boolean);
      const last = parts[parts.length - 1] || '';
      if (last && net.isIP(last)) return last;
    }
  }
  if (isPinggyPanelRequest(req)) return 'pinggy-shared';
  return ip;
}
// Permintaan ini datang lewat HTTPS publik? Dua jalur: tunnel
// Cloudflare online (proto https dari edge), atau tunnel HTTP
// Pinggy yang meneruskan panel ini (publiknya https://…pinggy…).
// Hanya saat itu cookie sesi memakai __Host- + Secure (temuan 15);
// LAN/localhost HTTP polos tetap cookie biasa supaya login tidak rusak.
function isSecureRequest(req) {
  if (!isLoopbackPeer(req)) return false;
  if (isPinggyPanelRequest(req)) return true;
  if (!tunnel.isActive()) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  try {
    const visitor = JSON.parse(String(req.headers['cf-visitor'] || ''));
    return visitor && visitor.scheme === 'https';
  } catch { return false; }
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
  const stream = fs.createReadStream(opts.fd != null ? null : abs, { fd: opts.fd, autoClose: true, start: opts.start, end: opts.end });
  let started = false;
  // Stream dari fd yang sudah terbuka tidak memancarkan 'open' —
  // mulai langsung; stream dari path menunggu 'open' seperti biasa.
  const beginStream = () => {
    if (opts.beforeStart && !opts.beforeStart()) {
      stream.destroy();
      if (opts.onAbort) opts.onAbort();
      else sendJson(res, 404, { error: 'Tidak ditemukan' });
      return;
    }
    if (started) return;
    started = true;
    try { res.writeHead(opts.status || 200, headers); }
    catch { stream.destroy(); try { res.destroy(); } catch { /* abaikan */ } return; }
    stream.pipe(res);
  };
  if (opts.fd != null) process.nextTick(beginStream);
  else stream.once('open', beginStream);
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

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
// Content-Type untuk file yang dilayani lewat link berbagi publik.
const SHARE_MIME = {
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json',
  '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
  '.csv': 'text/csv; charset=utf-8', '.apk': 'application/vnd.android.package-archive',
};
// Cache-busting (v0.41.3): index.html selalu no-cache dan merujuk aset
// dengan ?v=<versi>, jadi sesudah git pull browser langsung mengambil
// tampilan baru tanpa pemilik menghapus data situs. Aset berversi yang
// cocok boleh di-cache lama (immutable); tanpa versi = no-cache.
const VERSIONED_ASSETS = ['style.css', 'vendor/xterm.min.css', 'vendor/xterm.min.js', 'vendor/addon-fit.min.js', 'fa-icons.js', 'app.js'];
// gzip + ETag untuk aset terbesar yang dimuat tiap buka panel
// (v0.42.0 app.js/style.css; v0.47.1 + index.html, xterm, fa-icons,
// font). Isi mentah + hasil gzip di-cache di memori berkunci
// mtime+ukuran (git pull mengubah salah satunya -> cache basi tidak
// pernah disajikan), ETag lemah dari mtime+ukuran per varian
// encoding, If-None-Match yang cocok -> 304 tanpa body. Font woff2
// sudah terkompresi: gzip hanya dipakai bila benar-benar lebih
// kecil, ETag tetap berlaku.
const GZIP_ASSETS = new Set([
  'app.js', 'style.css', 'fa-icons.js',
  'vendor/xterm.min.js', 'vendor/xterm.min.css', 'vendor/addon-fit.min.js',
  'vendor/fonts/archivo-latin.woff2', 'vendor/fonts/space-grotesk-latin.woff2',
]);
const gzipAssetCache = new Map(); // rel -> { mtimeMs, size, raw, gz }
function acceptsGzip(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  return ae.split(',').some((part) => {
    const bits = part.trim().split(';').map((x) => x.trim());
    if (bits[0] !== 'gzip' && bits[0] !== '*') return false;
    const q = bits.find((b) => b.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}
function serveGzipAsset(req, res, abs, rel, cacheControl) {
  fs.stat(abs, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: 'Tidak ditemukan' });
    const send = (entry) => {
      const gzip = acceptsGzip(req) && entry.gz && entry.gz.length < entry.raw.length;
      const etag = 'W/"' + entry.size + '-' + Math.round(entry.mtimeMs) + (gzip ? '-gz' : '') + '"';
      const headers = {
        'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream',
        'Cache-Control': cacheControl,
        ETag: etag,
        Vary: 'Accept-Encoding',
      };
      const inm = String(req.headers['if-none-match'] || '');
      if (inm.split(',').map((x) => x.trim()).includes(etag) || inm.trim() === '*') {
        res.writeHead(304, headers);
        return res.end();
      }
      const body = gzip ? entry.gz : entry.raw;
      if (gzip) headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      return res.end(body);
    };
    const hit = gzipAssetCache.get(rel);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return send(hit);
    fs.readFile(abs, (rerr, data) => {
      if (rerr) return sendJson(res, 404, { error: 'Tidak ditemukan' });
      let gz = null;
      try { gz = zlib.gzipSync(data, { level: 6 }); } catch { gz = null; }
      const entry = { mtimeMs: st.mtimeMs, size: st.size, raw: data, gz };
      gzipAssetCache.set(rel, entry);
      return send(entry);
    });
  });
}
function serveStatic(req, res, urlPath, searchParams) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\//, '');
  const abs = path.resolve(PUBLIC_DIR, rel);
  if (abs !== PUBLIC_DIR && !abs.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Akses ditolak' });
  const cacheControl = searchParams && searchParams.get('v') === PKG.version
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  if (GZIP_ASSETS.has(rel)) return serveGzipAsset(req, res, abs, rel, cacheControl);
  if (rel === 'index.html') {
    // index.html ikut gzip+ETag (v0.47.1): hasil substitusi ?v=
    // di-cache berkunci mtime+ukuran+versi, tetap no-cache supaya
    // browser selalu memvalidasi (304 bila tidak berubah).
    return fs.stat(abs, (err, st) => {
      if (err || !st.isFile()) return sendJson(res, 404, { error: 'Tidak ditemukan' });
      const hit = gzipAssetCache.get(rel);
      const sendIndex = (entry) => {
        const gzip = acceptsGzip(req) && entry.gz && entry.gz.length < entry.raw.length;
        const etag = 'W/"' + entry.size + '-' + Math.round(entry.mtimeMs) + '-' + PKG.version + (gzip ? '-gz' : '') + '"';
        const headers = {
          'Content-Type': 'text/html', 'Cache-Control': 'no-cache',
          ETag: etag, Vary: 'Accept-Encoding',
        };
        const inm = String(req.headers['if-none-match'] || '');
        if (inm.split(',').map((x) => x.trim()).includes(etag) || inm.trim() === '*') {
          res.writeHead(304, headers);
          return res.end();
        }
        const body = gzip ? entry.gz : entry.raw;
        if (gzip) headers['Content-Encoding'] = 'gzip';
        headers['Content-Length'] = body.length;
        res.writeHead(200, headers);
        return res.end(body);
      };
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.version === PKG.version) {
        return sendIndex(hit);
      }
      return fs.readFile(abs, (rerr, data) => {
        if (rerr) return sendJson(res, 404, { error: 'Tidak ditemukan' });
        let html = data.toString('utf8');
        for (const asset of VERSIONED_ASSETS) {
          html = html.split('"' + asset + '"').join('"' + asset + '?v=' + PKG.version + '"');
        }
        const raw = Buffer.from(html, 'utf8');
        let gz = null;
        try { gz = zlib.gzipSync(raw, { level: 6 }); } catch { gz = null; }
        const entry = { mtimeMs: st.mtimeMs, size: st.size, version: PKG.version, raw, gz };
        gzipAssetCache.set(rel, entry);
        return sendIndex(entry);
      });
    });
  }
  fs.readFile(abs, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'Tidak ditemukan' });
    const headers = { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' };
    headers['Cache-Control'] = cacheControl;
    headers['Content-Length'] = data.length;
    res.writeHead(200, headers);
    res.end(data);
  });
}

// --- Kumpulkan entri untuk ZIP download (folder/file di dalam jail) ---
// Batas: maks 1000 entri, total ukuran file maks 200MB. Symlink yang kabur
// dari jail dan file yang tidak bisa dibaca dilewati & dihitung (skipped).
const ZIP_MAX_FILES = 1000;
const ZIP_MAX_TOTAL = 200 * 1024 * 1024;
async function collectZipEntries(userPath, opts, fx = files, tx = trash) {
  if (fx.assertNotSensitiveRel) fx.assertNotSensitiveRel(userPath || '', opts);
  const abs = fx.resolveSafe(userPath || '');
  if (fx.assertNotSensitive) fx.assertNotSensitive(abs, opts);
  const st = await fs.promises.stat(abs);
  // Berkas rahasia / subpohon config-data tidak pernah diarsipkan.
  // Folder yang MEMUAT rahasia boleh diarsipkan, tetapi subpohon
  // rahasianya dilewati entri per entri di bawah (realpath).
  if (fx.isInProtectedSubtree(abs)) {
    throw new Error('Berkas ini dilindungi dan tidak dapat diarsipkan');
  }
  if (st.isFile()) return { entries: [{ name: path.basename(abs), filePath: abs }], skipped: 0 };
  if (!st.isDirectory()) throw new Error('Lokasi bukan berkas atau folder');
  const parent = path.dirname(abs);
  const entries = [];
  let skipped = 0;
  let total = 0;
  const visitedDirs = new Set();
  let trashReal = tx.trashDir;
  try { trashReal = fs.realpathSync(tx.trashDir); } catch { /* belum ada */ }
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
      if (fx.isInProtectedSubtree(real)) { skipped++; continue; }
      // Pengguna terbatas: berkas titik sensitif tidak ikut ZIP (v0.38.0).
      if (opts && opts.restricted && (e.name.startsWith('.') || fx.isSensitivePath(real))) { skipped++; continue; }
      if (real === trashReal || real.startsWith(trashReal + path.sep)) { skipped++; continue; }
      if (full === tx.trashDir || full.startsWith(tx.trashDir + path.sep)) { skipped++; continue; }
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        if (real !== fx.root && !real.startsWith(fx.root + path.sep)) { skipped++; continue; }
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
    if (!fs.existsSync(file)) return { source, lines: [], note: 'Log server belum tersedia.' };
    // Ekor log lewat seek (temuan 27), bukan baca seluruh berkas.
    return { source, lines: tailLinesFromFile(file, lines).filter((l) => l.length > 0) };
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

// --- API publik v1 (v0.28.0): Bearer token, scope read/control ---
// Hanya status + proses; tidak ada berkas/terminal/pengaturan di sini.
// Kegagalan autentikasi dibatasi per klien supaya token tidak bisa
// ditebak beruntun (tokennya sendiri 256-bit acak, ini lapisan kedua).
const v1Failures = new Map(); // kunci klien -> { count, firstAt }
const V1_MAX_FAILS = 20;
const V1_FAIL_WINDOW_MS = 10 * 60 * 1000;
function v1RateLimited(key) {
  const rec = v1Failures.get(key);
  if (!rec) return false;
  if (Date.now() - rec.firstAt > V1_FAIL_WINDOW_MS) { v1Failures.delete(key); return false; }
  return rec.count >= V1_MAX_FAILS;
}
function v1RegisterFailure(key) {
  const now = Date.now();
  let rec = v1Failures.get(key);
  if (!rec || now - rec.firstAt > V1_FAIL_WINDOW_MS) { rec = { count: 0, firstAt: now }; v1Failures.set(key, rec); }
  rec.count++;
  if (v1Failures.size > 1000) {
    for (const [k, v] of v1Failures) if (now - v.firstAt > V1_FAIL_WINDOW_MS) v1Failures.delete(k);
  }
}
// Rate-limit status publik halaman masuk (v0.37.0): 60 permintaan
// per menit per klien — halaman masuk hanya mengambilnya sekali,
// jadi batas ini tidak pernah terasa pemakai sah.
const publicStatusHits = new Map(); // kunci klien -> { count, firstAt }
function publicStatusAllowed(key) {
  const now = Date.now();
  let rec = publicStatusHits.get(key);
  if (!rec || now - rec.firstAt > 60 * 1000) { rec = { count: 0, firstAt: now }; publicStatusHits.set(key, rec); }
  rec.count++;
  if (publicStatusHits.size > 1000) {
    for (const [k, v] of publicStatusHits) if (now - v.firstAt > 60 * 1000) publicStatusHits.delete(k);
  }
  return rec.count <= 60;
}
// Bentuk proses untuk API v1: tanpa perintah, cwd, dan env — token read
// tidak perlu tahu cara server dijalankan.
function v1Process(d) {
  return {
    name: d.name, status: d.status, port: d.port, pid: d.pid,
    uptimeSeconds: d.uptimeSeconds, restartCount: d.restartCount,
    lastExit: d.lastExit,
    health: d.port && !d.name.startsWith('hosting-') ? health.get(`server:${d.name}`) : null,
  };
}


// --- Halaman unduh link berbagi (v0.30.0) ---
// GET /s/<token> kini halaman arahan (neobrutalism, tanpa JS, tanpa
// aset luar) berisi HANYA nama berkas, ukuran, masa berlaku, dan sisa
// kuota — tidak pernah path, username, atau info server lain. Kuota
// baru dikonsumsi tombol Unduh (GET /s/<token>/download). Semua
// kegagalan (token tak dikenal/dicabut/kedaluwarsa/kuota habis/berkas
// hilang) menjawab halaman 404 generik yang sama.
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtShareBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return n + ' byte';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return n.toFixed(1) + ' ' + units[i];
}
const SHARE_PAGE_CSS = [
  '*{box-sizing:border-box}',
  'body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;',
  'background:#FFF6E9;color:#16130e;font-family:"Space Grotesk",system-ui,-apple-system,sans-serif}',
  '.card{width:100%;max-width:440px;background:#fffdf7;border:2px solid #16130e;box-shadow:6px 6px 0 #16130e;padding:28px 24px}',
  '.brand{display:inline-block;background:#FFC900;border:2px solid #16130e;box-shadow:3px 3px 0 #16130e;',
  'font-weight:900;letter-spacing:.04em;padding:4px 12px;margin-bottom:20px}',
  'h1{font-size:22px;line-height:1.25;margin:0 0 6px;word-break:break-word}',
  '.meta{margin:0 0 4px;color:rgba(22,19,14,.72);font-size:14px}',
  '.rows{margin:18px 0;border-top:2px dashed #ccc}',
  '.row{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:2px dashed #ccc;font-size:14px}',
  '.row b{text-align:right}',
  '.btn{display:block;text-align:center;background:#FFC900;color:#16130e;text-decoration:none;font-weight:900;',
  'font-size:16px;border:2px solid #16130e;box-shadow:4px 4px 0 #16130e;padding:14px 16px;margin-top:20px}',
  '.btn:active{transform:translate(2px,2px);box-shadow:2px 2px 0 #16130e}',
  '.note{margin:16px 0 0;font-size:13px;color:rgba(22,19,14,.72);text-align:center}',
].join('');
function sharePageHtml(title, bodyHtml) {
  return '<!doctype html><html lang="id"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escapeHtml(title)}</title><style>${SHARE_PAGE_CSS}</style></head>`
    + `<body><main class="card"><span class="brand">KEINODE</span>${bodyHtml}</main></body></html>`;
}
function sendSharePage(res, status, title, bodyHtml) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  });
  return res.end(sharePageHtml(title, bodyHtml));
}
function shareUnavailable(res) {
  return sendSharePage(res, 404, 'Link tidak tersedia',
    '<h1>Link tidak tersedia</h1>'
    + '<p class="meta">Link berbagi ini tidak tersedia, sudah dicabut, atau sudah kedaluwarsa.</p>'
    + '<p class="note">Minta link baru ke orang yang membagikannya bila masih dibutuhkan.</p>');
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
    // Pengecualian: /api/v1/* dengan header Bearer — kredensialnya bukan
    // ambient (tidak ikut terkirim otomatis browser), jadi gerbang Origin
    // anti-CSRF tidak berlaku; autentikasi token di bawah yang menjaga.
    const bearerV1 = p.startsWith('/api/v1/') && /^Bearer\s+\S+$/i.test(String(req.headers.authorization || ''));
    if (p.startsWith('/api/') && (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') && !bearerV1 && !originAllowed(req)) {
      return sendJson(res, 403, { error: 'Permintaan ditolak karena asal halaman tidak cocok' });
    }
    // --- Public API (tanpa login): status setup, setup, login ---
    if (p === '/api/setup/status' && req.method === 'GET') {
      const s = auth.getSession(req);
      // Role + izin efektif (v0.30.0) supaya UI menyembunyikan view
      // terlarang; penegakan sesungguhnya tetap di gerbang /api/*.
      const user = s ? auth.sessionUser(s) : null;
      return sendJson(res, 200, {
        setup: auth.isSetup(),
        authenticated: !!user,
        username: user ? user.username : null,
        role: user ? user.role : null,
        permissions: user ? user.permissions : null,
      });
    }
    // --- Status publik halaman masuk (v0.37.0, TANPA login) ---
    // Sengaja sangat minimal: server berjalan, hostname, uptime
    // perangkat, baterai (persen + mengisi atau tidak), dan apakah
    // pemilik mengizinkan wallpaper tampil di halaman masuk.
    // TIDAK ada IP, SSID, proses, atau data akun. Baterai sudah
    // di-cache 30 detik + single-flight di lib/status.js; rate-limit
    // per IP di sini menjaga endpoint publik ini tidak dipukul bebas.
    if (p === '/api/public/status' && req.method === 'GET') {
      if (!publicStatusAllowed(clientKey(req))) {
        return sendJson(res, 429, { error: 'Terlalu banyak permintaan — coba lagi nanti' });
      }
      const batt = await getBattery().catch(() => null);
      return sendJson(res, 200, {
        running: true,
        hostname: os.hostname(),
        uptimeSeconds: Math.floor(os.uptime()),
        battery: batt && batt.available && batt.percentage != null
          ? { percent: batt.percentage, charging: batt.status === 'CHARGING' || batt.status === 'FULL' }
          : null,
        loginWallpaper: settings.get().loginWallpaper === true && wallpaper.info().has === true,
      }, { 'Cache-Control': 'no-store' });
    }
    // Wallpaper halaman masuk (v0.37.0): gambar HANYA disajikan tanpa
    // login bila pemilik menyalakan opt-in-nya di Pengaturan > Tema
    // (bawaan mati). Mati/belum ada gambar = 404 generik yang sama,
    // tidak membocorkan apakah wallpaper tersimpan.
    if (p === '/api/public/wallpaper' && req.method === 'GET') {
      if (settings.get().loginWallpaper !== true) return sendJson(res, 404, { error: 'Tidak tersedia' });
      const w = wallpaper.open();
      if (!w) return sendJson(res, 404, { error: 'Tidak tersedia' });
      return streamFile(req, res, w.file, { 'Content-Type': w.mime, 'Content-Length': w.size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    }
    if (p === '/api/setup' && req.method === 'POST') {
      const b = await readJson(req);
      auth.setup(b.username, b.password);
      const token = await auth.login(b.username, b.password, clientKey(req), { meta: { userAgent: req.headers['user-agent'] } });
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookieHeader(token, isSecureRequest(req)) });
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
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookieHeader(result, isSecureRequest(req)) });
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
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookieHeaders() });
    }

    // --- Link berbagi publik (TANPA login) ---
    // GET /s/<token> = halaman arahan; GET /s/<token>/download =
    // berkasnya (kuota dikonsumsi di sini saja). Semua kegagalan
    // menjawab halaman 404 generik yang sama — tidak membocorkan
    // alasan mana yang gagal. Path-based, jadi bekerja sama baiknya
    // lewat localhost, LAN, maupun tunnel.
    const sharePub = p.match(/^\/s\/([0-9a-f]{32})(\/download)?$/);
    if (sharePub && req.method === 'GET') {
      const served = shares.tryServe(sharePub[1]);
      if (!served) return shareUnavailable(res);
      const st = { size: served.size };
      if (!sharePub[2]) {
        const name = path.basename(served.abs);
        const expires = served.share.expiresAt
          ? new Date(served.share.expiresAt).toLocaleString('id-ID')
          : 'Tanpa batas waktu';
        const remaining = served.share.maxDownloads != null
          ? `${Math.max(0, served.share.maxDownloads - served.share.downloads)} kali lagi`
          : 'Tanpa batas';
        try { fs.closeSync(served.fd); } catch { /* abaikan */ }
        return sendSharePage(res, 200, 'Unduh ' + name,
          '<h1>' + escapeHtml(name) + '</h1>'
          + '<p class="meta">Berkas dibagikan lewat KeiNode.</p>'
          + '<div class="rows">'
          + `<div class="row"><span>Ukuran</span><b>${escapeHtml(fmtShareBytes(st.size))}</b></div>`
          + `<div class="row"><span>Berlaku sampai</span><b>${escapeHtml(expires)}</b></div>`
          + `<div class="row"><span>Sisa unduhan</span><b>${escapeHtml(remaining)}</b></div>`
          + '</div>'
          + `<a class="btn" href="/s/${sharePub[1]}/download">Unduh Berkas</a>`
          + '<p class="note">Link ini berhenti bekerja saat masa berlaku atau kuota unduhannya habis.</p>');
      }
      return streamFile(req, res, served.abs, {
        'Content-Type': SHARE_MIME[path.extname(served.abs).toLowerCase()] || 'application/octet-stream',
        'Content-Disposition': contentDisposition('attachment', path.basename(served.abs)),
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
      }, {
        fd: served.fd,
        // Kuota dikonsumsi hanya sesudah berkas berhasil dibuka.
        beforeStart: () => shares.consume(sharePub[1]),
        onAbort: () => shareUnavailable(res),
      });
    }

    // --- API v1: autentikasi Bearer token (bukan cookie sesi) ---
    if (p.startsWith('/api/v1/')) {
      if (!auth.isSetup()) return sendJson(res, 428, { error: 'Akun belum dibuat' });
      const key = clientKey(req);
      if (v1RateLimited(key)) return sendJson(res, 429, { error: 'Terlalu banyak token API salah — coba lagi nanti' });
      const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i);
      const tokenInfo = m ? apiTokens.verify(m[1]) : null;
      if (!tokenInfo) {
        v1RegisterFailure(key);
        return sendJson(res, 401, { error: 'Token API tidak valid' }, { 'WWW-Authenticate': 'Bearer' });
      }
      const needScope = (scope) => {
        if (apiTokens.hasScope(tokenInfo, scope)) return true;
        sendJson(res, 403, { error: `Token ini scope-nya ${tokenInfo.scope} — butuh scope ${scope}` });
        return false;
      };
      if (p === '/api/v1/status' && req.method === 'GET') {
        if (!needScope('read')) return;
        return sendJson(res, 200, {
          ok: true, name: 'KeiNode', version: PKG.version,
          uptimeSeconds: Math.floor(process.uptime()),
          system: redactStatus(await getStatus(files.root)),
        });
      }
      if (p === '/api/v1/processes' && req.method === 'GET') {
        if (!needScope('read')) return;
        return sendJson(res, 200, { ok: true, processes: processes.list().map(v1Process) });
      }
      const v1One = p.match(/^\/api\/v1\/processes\/([a-zA-Z0-9_-]{1,40})$/);
      if (v1One && req.method === 'GET') {
        if (!needScope('read')) return;
        const d = processes.list().find((x) => x.name === v1One[1]);
        if (!d) return sendJson(res, 404, { error: 'Server tidak ditemukan' });
        return sendJson(res, 200, { ok: true, process: v1Process(d) });
      }
      const v1Act = p.match(/^\/api\/v1\/processes\/([a-zA-Z0-9_-]{1,40})\/(start|stop|restart)$/);
      if (v1Act && req.method === 'POST') {
        if (!needScope('control')) return;
        if (!processes.list().some((x) => x.name === v1Act[1])) return sendJson(res, 404, { error: 'Server tidak ditemukan' });
        await readJson(req).catch(() => ({})); // body boleh kosong
        await processes[v1Act[2]](v1Act[1]);
        // stop() mengembalikan boolean, start/restart describe — ambil
        // keadaan terbaru dari daftar supaya bentuknya selalu sama.
        const d = processes.list().find((x) => x.name === v1Act[1]);
        return sendJson(res, 200, { ok: true, action: v1Act[2], process: d ? v1Process(d) : null });
      }
      return sendJson(res, 404, { error: 'Endpoint API v1 tidak ditemukan' });
    }

    // --- Semua /api/* lain wajib login ---
    if (p.startsWith('/api/')) {
      if (!auth.isSetup()) return sendJson(res, 428, { error: 'Akun belum dibuat' });
      const session = auth.getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Belum masuk' });
      // Gerbang izin multi-pengguna (v0.30.0): izin efektif dibaca
      // ulang dari auth.json tiap permintaan; rute yang tidak
      // terdaftar di lib/permissions.js khusus pemilik (default-deny
      // untuk pengguna terbatas). Pemilik tidak pernah tertahan di sini.
      const sessionUser = auth.sessionUser(session);
      if (!sessionUser) return sendJson(res, 401, { error: 'Belum masuk' });
      if (!canAccess(sessionUser, req.method, p)) {
        return sendJson(res, 403, { error: 'Akun ini tidak memiliki izin untuk tindakan tersebut' });
      }

      if (p === '/api/status' && req.method === 'GET') {
        const status = await getStatus(files.root);
        // Non-pemilik: tanpa SSID/BSSID WiFi dan daftar interface.
        return sendJson(res, 200, sessionUser.role === 'owner' ? status : redactStatus(status));
      }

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
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookieHeaders() });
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
        const tmpFile = tempPathFor(path.join(DATA_DIR, 'backup-download.zip'), 'dl');
        const written = backupSvc.writeBackupZip(tmpFile);
        alerts.emit('backup.done', { kind: 'manual', skipped: written.skipped }, 'manual');
        const st = fs.statSync(tmpFile);
        return streamFile(req, res, tmpFile, {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDisposition('attachment', `keinode-backup-${fileStamp(new Date(), false)}.zip`),
          'Content-Length': st.size,
          // Laporan yang dilewati (temuan 29) untuk UI.
          'X-KeiNode-Backup-Skipped': JSON.stringify(written.skipped),
        }, { onClose: () => { try { fs.unlinkSync(tmpFile); } catch { /* sudah hilang */ } } });
      }
      // Pratinjau restore (v0.32.0, audit temuan 6): body mentah ZIP
      // yang sama, dijawab ringkasan isi TANPA menerapkan apa pun.
      // UI menampilkan ini dulu; berkas yang sama diunggah lagi saat
      // restore sungguhan supaya password diverifikasi terhadap byte
      // yang benar-benar diterapkan (tidak ada titipan di server).
      if (p === '/api/backup/restore/preview' && req.method === 'POST') {
        const buf = await readBody(req, 200 * 1024 * 1024);
        return sendJson(res, 200, backupSvc.preview(buf));
      }
      // Restore: body mentah = file ZIP (batas 200MB, pola raw-body yang
      // sama seperti upload file manager). Sesudah restore WAJIB restart.
      // Backup Lengkap setara kredensial root (mengganti akun pemilik
      // itu sendiri), jadi sesi cookie saja TIDAK cukup: password
      // pemilik wajib dimasukkan ulang lewat header
      // X-KeiNode-Owner-Password (encodeURIComponent supaya password
      // non-ASCII utuh; header tidak pernah ditulis ke log) dan
      // diverifikasi scrypt + lockout login oleh auth.reauthOwner
      // SEBELUM satu byte pun diterapkan.
      if (p === '/api/backup/restore' && req.method === 'POST') {
        const buf = await readBody(req, 200 * 1024 * 1024);
        let ownerPassword = '';
        try { ownerPassword = decodeURIComponent(String(req.headers['x-keinode-owner-password'] || '')); }
        catch { ownerPassword = ''; }
        await auth.reauthOwner(session, ownerPassword, clientKey(req));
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
      // Kode QR link berbagi (v0.30.0): encoder lokal lib/qrcode.js.
      // Origin dari klien (location.origin) divalidasi http/https
      // tanpa path/kredensial; yang di-encode persis origin + /s/token.
      const shareQr = p.match(/^\/api\/shares\/([0-9a-f]{32})\/qr$/);
      if (shareQr && req.method === 'GET') {
        const share = shares.list().find((x) => x.token === shareQr[1]);
        if (!share) return sendJson(res, 404, { error: 'Link berbagi tidak ditemukan' });
        let origin;
        try { origin = new URL(url.searchParams.get('origin') || ''); } catch { origin = null; }
        if (!origin || (origin.protocol !== 'http:' && origin.protocol !== 'https:')
          || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
          return sendJson(res, 400, { error: 'Alamat asal link tidak valid' });
        }
        const target = origin.origin + share.url;
        try {
          const qr = encodeQr(target);
          return sendJson(res, 200, { url: target, version: qr.version, size: qr.size, rows: qr.rows });
        } catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      // --- Pengguna terbatas (v0.30.0, Pengaturan; khusus pemilik
      // lewat gerbang izin default-deny di atas) ---
      if (p === '/api/settings/users' && req.method === 'GET') {
        return sendJson(res, 200, auth.listUsers());
      }
      if (p === '/api/settings/users' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 201, auth.createUser(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      const userOne = p.match(/^\/api\/settings\/users\/([^/]+)$/);
      if (userOne && req.method === 'PUT') {
        const b = await readJson(req);
        try { return sendJson(res, 200, auth.updateUser(decodeURIComponent(userOne[1]), b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (userOne && req.method === 'DELETE') {
        try {
          const username = decodeURIComponent(userOne[1]);
          const result = auth.deleteUser(username);
          appearance.remove(username); // catatan sinkron tampilan ikut bersih
          return sendJson(res, 200, result);
        } catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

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
        try { return sendJson(res, 200, await auth.beginTotpSetup(s.token, b.password, clientKey(req))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/auth/totp/enable' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, await auth.enableTotp(s.token, b.password, b.code, clientKey(req))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/auth/totp/disable' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        try { return sendJson(res, 200, await auth.disableTotp(s.token, b.password, b.code, clientKey(req))); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      // --- Manajer Git mini (v0.21.0): status + fetch + pull --ff-only ---
      if (p === '/api/git/status' && req.method === 'GET') {
        try {
          const gfx = filesForRoot(url.searchParams.get('root'));
          gfx.assertNotSensitiveRel(url.searchParams.get('path') || '', { restricted: sessionUser.role !== 'owner' });
          return sendJson(res, 200, await gitForRoot(url.searchParams.get('root')).status(url.searchParams.get('path') || ''));
        }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/git/fetch' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await gitForRoot(b.root || url.searchParams.get('root')).fetch(b.path || '')); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message, detail: e.detail }); }
      }
      if (p === '/api/git/pull' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await gitForRoot(b.root || url.searchParams.get('root')).pull(b.path || '')); }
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
      // Konsol query (v0.29.0): satu pernyataan, hanya-baca bawaan,
      // tulis butuh sakelar + konfirmasi; hasil dibatasi 200 baris.
      if (p === '/api/databases/query' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await databases.runQuery(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }

      if (p === '/api/change-password' && req.method === 'POST') {
        const b = await readJson(req);
        const s = auth.getSession(req);
        return sendJson(res, 200, await auth.changePassword(s.token, b.currentPassword, b.newPassword, clientKey(req)));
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
      // --- Token API + webhook + Telegram (v0.28.0, Pengaturan) ---
      // Token asli & secret webhook hanya keluar sekali saat dibuat;
      // token bot/chat ID Telegram tidak pernah dikembalikan sama sekali.
      if (p === '/api/settings/api-tokens' && req.method === 'GET') {
        return sendJson(res, 200, { tokens: apiTokens.list(), scopes: apiTokens.SCOPES, maxTokens: apiTokens.MAX_TOKENS });
      }
      if (p === '/api/settings/api-tokens' && req.method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 201, apiTokens.create(b.name, b.scope));
      }
      if (p === '/api/settings/api-tokens' && req.method === 'PUT') {
        const b = await readJson(req);
        return sendJson(res, 200, apiTokens.update(b.id, { name: b.name, scope: b.scope }));
      }
      if (p === '/api/settings/api-tokens' && req.method === 'DELETE') {
        const b = await readJson(req);
        return sendJson(res, 200, apiTokens.revoke(b.id));
      }
      if (p === '/api/settings/alerts' && req.method === 'GET') {
        return sendJson(res, 200, alerts.publicConfig());
      }
      if (p === '/api/settings/alerts/webhook' && req.method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 200, alerts.setWebhook(b));
      }
      if (p === '/api/settings/alerts/webhook/rotate-secret' && req.method === 'POST') {
        return sendJson(res, 200, alerts.rotateWebhookSecret());
      }
      if (p === '/api/settings/alerts/webhook/test' && req.method === 'POST') {
        return sendJson(res, 200, await alerts.testWebhook());
      }
      if (p === '/api/settings/alerts/telegram' && req.method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 200, alerts.setTelegram(b));
      }
      if (p === '/api/settings/alerts/telegram/test' && req.method === 'POST') {
        return sendJson(res, 200, await alerts.testTelegram());
      }
      // WebDAV (v0.29.0, Pengaturan): status tanpa hash/password,
      // kredensial terpisah, Start/Stop layanan terkelola.
      if (p === '/api/settings/webdav' && req.method === 'GET') {
        try { return sendJson(res, 200, webdav.status()); }
        catch (e) { return sendJson(res, e.statusCode || 500, { error: e.message }); }
      }
      if (p === '/api/settings/webdav' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, await webdav.updateSettings(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/settings/webdav/start' && req.method === 'POST') {
        try { return sendJson(res, 200, await webdav.start()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/settings/webdav/stop' && req.method === 'POST') {
        try { return sendJson(res, 200, await webdav.stop()); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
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
        const serverLog = tailLinesFromFile(path.join(DATA_DIR, 'keinode.log'), 200).join('\n');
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
            webdav: (() => { try { return webdav.status(); } catch { return { error: 'konfigurasi WebDAV rusak' }; } })(),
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
      // Deploy ZIP Hosting (v0.46.0): body mentah ZIP (maks 50 MB),
      // nama/port/overwrite lewat query. Khusus pemilik (default-deny).
      if (p === '/api/sites/deploy' && req.method === 'POST') {
        const buf = await readBody(req, 50 * 1024 * 1024);
        try {
          const deployed = await sites.deployZip({
            name: url.searchParams.get('name') || '',
            port: url.searchParams.get('port') || undefined,
            overwrite: url.searchParams.get('overwrite') === '1',
          }, buf);
          return sendJson(res, deployed.redeploy ? 200 : 201, deployed);
        } catch (e) {
          return sendJson(res, e.statusCode || 400, { error: e.message, needsOverwrite: !!e.needsOverwrite });
        }
      }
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

      // Tunnel Pinggy (v0.35.0, lib/pinggy.js) — khusus pemilik lewat
      // default-deny lib/permissions.js seperti tunnel Cloudflare.
      // Port database diblokir di lib/pinggy.js; panel/SSH memang
      // tujuan yang sah (preset UI) dengan peringatan password kuat.
      if (p === '/api/pinggy' && req.method === 'GET') return sendJson(res, 200, pinggy.getStatus());
      if (p === '/api/pinggy/start' && req.method === 'POST') {
        const b = await readJson(req).catch(() => ({}));
        try { return sendJson(res, 200, pinggy.start(b)); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/pinggy/stop' && req.method === 'POST') return sendJson(res, 200, pinggy.stop());

      // Sinkron tampilan ke akun (v0.45.0): semua yang sudah masuk,
      // catatan selalu milik username sesi ini — body tidak bisa
      // menunjuk akun lain. Validasi nilai di lib/appearance.js.
      if (p === '/api/appearance' && req.method === 'GET') {
        return sendJson(res, 200, appearance.get(sessionUser.username));
      }
      if (p === '/api/appearance' && req.method === 'POST') {
        const b = await readJson(req);
        try { return sendJson(res, 200, appearance.set(sessionUser.username, b)); }
        catch (e) { return sendJson(res, 400, { error: e.message }); }
      }

      // Wallpaper Tema Kaca (v0.36.0) — khusus pemilik lewat
      // default-deny lib/permissions.js. Gambar tinggal di data/
      // (tertutup dari Berkas); unggah mentah dengan mime + magic
      // bytes + plafon 5 MB divalidasi di lib/wallpaper.js.
      if (p === '/api/wallpaper' && req.method === 'GET') {
        return sendJson(res, 200, { ...wallpaper.info(), loginVisible: settings.get().loginWallpaper === true });
      }
      // Opt-in wallpaper di halaman masuk (v0.37.0, khusus pemilik
      // lewat default-deny): tersimpan di config/settings.json,
      // berlaku seketika untuk /api/public/wallpaper.
      if (p === '/api/wallpaper/login-visibility' && req.method === 'POST') {
        const b = await readJson(req);
        try { settings.setLoginWallpaper(b.enabled); }
        catch (e) { return sendJson(res, 400, { error: e.message }); }
        return sendJson(res, 200, { ...wallpaper.info(), loginVisible: settings.get().loginWallpaper === true });
      }
      if (p === '/api/wallpaper/image' && req.method === 'GET') {
        const w = wallpaper.open();
        if (!w) return sendJson(res, 404, { error: 'Wallpaper belum dipasang' });
        return streamFile(req, res, w.file, { 'Content-Type': w.mime, 'Content-Length': w.size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      }
      if (p === '/api/wallpaper' && req.method === 'POST') {
        const buf = await readBody(req, MAX_WALLPAPER_BYTES);
        try { return sendJson(res, 200, { ...wallpaper.save(buf, req.headers['content-type']), loginVisible: settings.get().loginWallpaper === true }); }
        catch (e) { return sendJson(res, e.statusCode || 400, { error: e.message }); }
      }
      if (p === '/api/wallpaper' && req.method === 'DELETE') {
        return sendJson(res, 200, { ...wallpaper.remove(), loginVisible: settings.get().loginWallpaper === true });
      }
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
          try { terminalSvc.closeAll(); health.stop(); history.stop(); } catch { /* best-effort */ }
          try { await stopAllManaged(); } catch (e) { console.error('[restart] stop proses gagal:', e.message); }
          try { tunnel.stop(); pinggy.stop(); await proxy.stop({ internal: true }); await webdav.stop({ internal: true }); } catch { /* best-effort */ }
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

      // Pengguna terbatas: berkas titik sensitif disembunyikan + ditolak (v0.38.0).
      const fileOpts = { restricted: sessionUser.role !== 'owner' };
      if (p === '/api/files/roots' && req.method === 'GET') return sendJson(res, 200, { roots: filesRootsState() });
      // Root terpilih lewat ?root=home|storage di semua rute Berkas;
      // jail, tong sampah, dan perlindungan mengikuti root itu.
      const filesRootId = url.searchParams.get('root') || 'home';
      const fx = p.startsWith('/api/files') ? filesForRoot(filesRootId) : files;
      const tx = p.startsWith('/api/files') ? trashForRoot(filesRootId) : trash;
      if (p === '/api/files' && req.method === 'GET') return sendJson(res, 200, await fx.list(url.searchParams.get('path') || '', fileOpts));
      if (p === '/api/files/search' && req.method === 'GET') return sendJson(res, 200, await fx.search(url.searchParams.get('q') || '', url.searchParams.get('path') || '', fileOpts));
      // Pencarian isi berkas teks (v0.19.0) — substring, bukan regex.
      if (p === '/api/files/search-content' && req.method === 'GET') return sendJson(res, 200, await fx.searchContent(url.searchParams.get('q') || '', url.searchParams.get('path') || '', fileOpts));
      // Ekstrak arsip ZIP/TAR.GZ (v0.19.0): dest 'folder' (bawaan, folder
      // baru bernama arsip di sampingnya) atau 'here' (folder arsip itu
      // sendiri). Entri yang menarget config/auth.json atau tong sampah
      // dilewati; folder tujuan baru dibersihkan bila ekstraksi gagal.
      if (p === '/api/files/extract' && req.method === 'POST') {
        const b = await readJson(req);
        fx.assertNotSensitiveRel(b.path || '', fileOpts);
        const abs = fx.resolveSafe(b.path || '');
        fx.assertNotSensitive(abs, fileOpts);
        if (fx.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diekstrak dari Berkas' });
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
          // mkdir non-rekursif + coba nama berikut saat EEXIST
          // (temuan 44): cek-ada-lalu-buat rekursif bisa ditanami
          // symlink di antaranya; mkdir biasa gagal bila nama sudah
          // diambil apa pun, termasuk symlink.
          let n = 0;
          for (;;) {
            destAbs = path.join(parentAbs, n === 0 ? base : `${base} (${n})`);
            try { fs.mkdirSync(destAbs); break; }
            catch (e) { if (e.code !== 'EEXIST') throw e; n++; }
          }
          createdDest = true;
        }
        try {
          const buf = await fs.promises.readFile(abs);
          if (fx.isInProtectedSubtree(destAbs)) throw new Error('Folder tujuan dilindungi dan tidak dapat ditimpa ekstraksi');
          const result = extractArchive(buf, kind, destAbs, {
            shouldSkip: (target) => fx.isInProtectedSubtree(target)
              || (fileOpts.restricted && fx.isSensitivePath(target))
              || target === tx.trashDir || target.startsWith(tx.trashDir + path.sep),
          });
          return sendJson(res, 200, { ok: true, dest: path.relative(fx.root, destAbs), ...result });
        } catch (e) {
          if (createdDest) { try { await rmrfAsync(destAbs, { recursive: true, force: true }); } catch { /* abaikan */ } }
          throw e;
        }
      }
      // Kompres berkas/folder menjadi ZIP di sampingnya (v0.19.0),
      // memakai penulis ZIP + pengumpul entri yang sama dengan unduh ZIP
      // (plafon 1.000 berkas / 200 MB; yang terlewat dilaporkan jujur).
      if (p === '/api/files/compress' && req.method === 'POST') {
        const b = await readJson(req);
        if (!String(b.path || '').trim()) throw new Error('Folder utama tidak dapat dikompres dari sini');
        const abs = fx.resolveSafe(b.path);
        if (abs === fx.root) throw new Error('Folder utama tidak dapat dikompres dari sini');
        if (abs === tx.trashDir || abs.startsWith(tx.trashDir + path.sep)) throw new Error('Isi tong sampah tidak dapat dikompres');
        const { entries, skipped } = await collectZipEntries(b.path, fileOpts, fx, tx);
        if (!entries.length) throw new Error('Tidak ada isi yang dapat dikompres');
        const parentAbs = path.dirname(abs);
        if (fx.isInProtectedSubtree(parentAbs)) return sendJson(res, 403, { error: 'Folder ini dilindungi dan tidak dapat ditulisi dari Berkas' });
        const stem = archiveBaseName(path.basename(abs)) || path.basename(abs);
        let destAbs = path.join(parentAbs, stem + '.zip');
        let n = 1;
        while (fs.existsSync(destAbs)) { destAbs = path.join(parentAbs, `${stem} (${n}).zip`); n++; }
        const zipBuf = createZip(entries);
        const tmpDest = tempPathFor(destAbs);
        fs.writeFileSync(tmpDest, zipBuf, { flag: 'wx', mode: 0o600 });
        fs.renameSync(tmpDest, destAbs);
        return sendJson(res, 200, { ok: true, path: path.relative(fx.root, destAbs), size: zipBuf.length, entries: entries.length, skipped });
      }
      // Tong sampah (v0.19.0).
      if (p === '/api/files/trash' && req.method === 'GET') return sendJson(res, 200, tx.list(fileOpts));
      if (p === '/api/files/trash/restore' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, tx.restore(b.id, fileOpts)); }
      if (p === '/api/files/trash/delete' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await tx.removePermanentAsync(b.id, fileOpts)); }
      if (p === '/api/files/trash/empty' && req.method === 'POST') return sendJson(res, 200, await tx.emptyAsync(fileOpts));
      if (p === '/api/files/zip' && req.method === 'GET') {
        const target = url.searchParams.get('path') || '';
        const { entries, skipped } = await collectZipEntries(target, fileOpts, fx, tx);
        const zipBuf = createZip(entries);
        const base = path.basename(fx.resolveSafe(target)) || 'keinode';
        const headers = { 'Content-Type': 'application/zip', 'Content-Disposition': contentDisposition('attachment', `${base}.zip`), 'Content-Length': zipBuf.length };
        if (skipped > 0) headers['X-Zip-Skipped'] = String(skipped);
        res.writeHead(200, headers);
        return res.end(zipBuf);
      }
      if (p === '/api/files/read' && req.method === 'GET') {
        // Berkas rahasia config tidak dibaca lewat Berkas/editor.
        if (fx.isSecretPath(fx.resolveSafe(url.searchParams.get('path') || ''))) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat dibuka dari Berkas' });
        return sendJson(res, 200, await fx.readText(url.searchParams.get('path') || '', fileOpts));
      }
      if (p === '/api/files/create' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 201, await fx.createText(b.path, fileOpts)); }
      if (p === '/api/files/write' && req.method === 'POST') {
        const b = await readJson(req);
        if (fx.isSecretPath(fx.resolveSafe(b.path || ''))) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diubah dari Berkas' });
        return sendJson(res, 200, await fx.writeText(b.path, b.content, b.expectedMtimeMs, fileOpts));
      }
      if (p === '/api/files/mkdir' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await fx.mkdir(b.path, fileOpts)); }
      if (p === '/api/files/rename' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, await fx.rename(b.from, b.to, fileOpts)); }
      // Hapus di Berkas = pindah ke tong sampah (v0.19.0), bukan permanen.
      if (p === '/api/files/delete' && req.method === 'POST') { const b = await readJson(req); return sendJson(res, 200, tx.move(b.path, fileOpts)); }
      if (p === '/api/files/download' && req.method === 'GET') {
        const abs = fx.resolveSafe(url.searchParams.get('path') || '');
        if (fx.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat diunduh dari Berkas' });
        fx.assertNotSensitiveRel(url.searchParams.get('path') || '', fileOpts);
        fx.assertNotSensitive(abs, fileOpts);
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
        const abs = fx.resolveSafe(url.searchParams.get('path') || '');
        if (fx.isSecretPath(abs)) return sendJson(res, 403, { error: 'Berkas ini dilindungi dan tidak dapat dipratinjau dari Berkas' });
        fx.assertNotSensitiveRel(url.searchParams.get('path') || '', fileOpts);
        fx.assertNotSensitive(abs, fileOpts);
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
          && fx.isSecretPath(fx.resolveSafe(path.join(url.searchParams.get('path') || '', String(name))))) {
          return sendJson(res, 403, { error: 'Folder ini dilindungi dan tidak dapat ditulisi dari Berkas' });
        }
        const buf = await readBody(req, 50 * 1024 * 1024);
        return sendJson(res, 200, await fx.saveUpload(url.searchParams.get('path') || '', name, buf, fileOpts));
      }

      if (p === '/api/processes' && req.method === 'GET') {
        return sendJson(res, 200, processes.list().map((d) => {
          const healthInfo = d.port && !d.name.startsWith('hosting-') ? health.get(`server:${d.name}`) : null;
          if (sessionUser.role === 'owner') return { ...d, health: healthInfo };
          // Pengguna terbatas (serversView): tanpa perintah, folder
          // kerja, perintah pasang, dan variabel lingkungan (env
          // dibuang utuh, termasuk nama kuncinya) —
          // cukup nama/status/port/statistik untuk memantau + kendali.
          const { command, cwd, installCommand, env, envKeys, ...rest } = d;
          return { ...rest, health: healthInfo };
        }));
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
          alerts.emit('backup.done', { kind: 'server', name: backupName, file: result.file || null }, `server:${backupName}`);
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

      // Speedtest + riwayat jaringan (v0.31.0). Khusus pemilik lewat
      // gerbang izin default-deny: menjalankan speed test memakai
      // kuota data sungguhan (~15 MB per jalan), jadi pengguna
      // terbatas tidak dapat memicunya maupun mengubah jadwalnya.
      if (p === '/api/speedtest' && req.method === 'GET') return sendJson(res, 200, speedtest.status());
      if (p === '/api/speedtest/run' && req.method === 'POST') {
        await readJson(req).catch(() => ({})); // body boleh kosong
        const entry = await speedtest.run('manual');
        return sendJson(res, 200, { entry, ...speedtest.status() });
      }
      if (p === '/api/speedtest/schedule' && req.method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 200, speedtest.setSchedule(b.schedule));
      }
      if (p === '/api/speedtest/history' && req.method === 'DELETE') return sendJson(res, 200, speedtest.clearHistory());

      // Plugin (v0.31.0). Semua rute khusus pemilik (default-deny):
      // mengaktifkan plugin = menjalankan kodenya dengan hak panel.
      if (p === '/api/plugins' && req.method === 'GET') return sendJson(res, 200, plugins.list());
      if (p === '/api/plugins/cards' && req.method === 'GET') return sendJson(res, 200, await plugins.cards());
      if (p === '/api/plugins/rescan' && req.method === 'POST') {
        await readJson(req).catch(() => ({}));
        return sendJson(res, 200, plugins.rescan());
      }
      const pluginToggle = p.match(/^\/api\/plugins\/([a-z0-9][a-z0-9-]{0,39})\/enable$/);
      if (pluginToggle && req.method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 200, { plugin: plugins.setEnabled(pluginToggle[1], b.enabled) });
      }
      const pluginRoute = p.match(/^\/api\/plugins\/([a-z0-9][a-z0-9-]{0,39})\/(.+)$/);
      if (pluginRoute && (req.method === 'GET' || req.method === 'POST')) {
        const body = req.method === 'POST' ? await readJson(req) : {};
        const query = Object.fromEntries(url.searchParams.entries());
        const r = await plugins.handleRoute(pluginRoute[1], req.method, decodeURIComponent(pluginRoute[2]), {
          query, body, username: sessionUser.username,
        });
        if (!r) return sendJson(res, 404, { error: 'Rute plugin tidak ditemukan (plugin mati atau rute tidak terdaftar)' });
        return sendJson(res, r.status, r.body);
      }

      // Riwayat metrik untuk grafik dashboard (lib/history.js).
      // ?since=<ms epoch> memotong di server; tanpa since semua
      // titik seperti sebelumnya (kompatibilitas klien lama).
      if (p === '/api/history' && req.method === 'GET') {
        const sinceRaw = url.searchParams.get('since');
        if (sinceRaw != null && sinceRaw !== '') {
          const since = Number(sinceRaw);
          if (!Number.isFinite(since) || since < 0) {
            return sendJson(res, 400, { error: 'Parameter since harus ms epoch bilangan >= 0' });
          }
          return sendJson(res, 200, { points: history.getPoints(since) });
        }
        return sendJson(res, 200, { points: history.getPoints() });
      }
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

      // Galeri foto + video (lib/gallery.js) — izin path-nya terpisah
      // dari jail files; khusus pemilik (default-deny izin), sama
      // seperti foto sebelumnya. Video di-stream dengan Range supaya
      // pemutar browser bisa seek tanpa mengunduh seluruh berkas.
      if (p === '/api/gallery' && req.method === 'GET') {
        return sendJson(res, 200, await gallery.list({
          folder: url.searchParams.get('folder'),
          root: url.searchParams.get('root'),
          includeFolders: url.searchParams.get('folders'),
          limit: url.searchParams.get('limit'),
          offset: url.searchParams.get('offset'),
        }));
      }
      if (p === '/api/gallery/delete' && req.method === 'POST') {
        const b = await readJson(req);
        // Hapus permanen (v0.44.5, pilihan pemilik): validasi persis
        // jalur view (folder kandidat + nama langsung + jail shared +
        // bukan rahasia), lalu unlink. Tong Sampah Berkas tidak disentuh.
        return sendJson(res, 200, await gallery.removeFile(b.folder, b.path));
      }
      if (p === '/api/gallery/view' && req.method === 'GET') {
        const abs = gallery.resolveView(url.searchParams.get('folder') != null ? url.searchParams.get('folder') : url.searchParams.get('root'), url.searchParams.get('path') || '');
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) return sendJson(res, 400, { error: 'Bukan berkas' });
        const ext = path.extname(abs).toLowerCase();
        const isVideo = gallery.VIDEO_EXT.has(ext);
        if (isVideo && url.searchParams.get('dl') !== '1' && st.size > gallery.MAX_VIDEO_BYTES) {
          return sendJson(res, 413, { error: 'Video terlalu besar untuk diputar dari panel (maksimal 1 GB) — unduh saja' });
        }
        if (gallery.AUDIO_EXT.has(ext) && url.searchParams.get('dl') !== '1' && st.size > gallery.MAX_AUDIO_BYTES) {
          return sendJson(res, 413, { error: 'Audio terlalu besar untuk diputar dari panel (maksimal 200 MB) — unduh saja' });
        }
        const headers = {
          'Content-Type': gallery.MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'private, max-age=3600',
          'Accept-Ranges': 'bytes',
        };
        if (url.searchParams.get('dl') === '1') headers['Content-Disposition'] = contentDisposition('attachment', path.basename(abs));
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
        if (range && st.size > 0) {
          let start = range[1] === '' ? null : Number(range[1]);
          let end = range[2] === '' ? null : Number(range[2]);
          if (start == null && end == null) { start = 0; end = st.size - 1; }
          else if (start == null) { start = Math.max(0, st.size - end); end = st.size - 1; }
          else if (end == null || end >= st.size) end = st.size - 1;
          if (start > end || start >= st.size) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
            return res.end();
          }
          headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
          headers['Content-Length'] = end - start + 1;
          return streamFile(req, res, abs, headers, { status: 206, start, end });
        }
        headers['Content-Length'] = st.size;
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

    return serveStatic(req, res, p, url.searchParams);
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
    Promise.all(runningDefs.map((d) => processes.stop(d.name, { internal: true }).catch(() => {}))),
    sleepMs(6000),
  ]);
}

let shuttingDown = false;
async function shutdownServer() {
  if (shuttingDown) return; // sinyal kedua tidak menumpuk shutdown
  shuttingDown = true;
  // Pidfile dibuang saat shutdown (temuan 35) — hanya bila isinya
  // pid KITA; server pengganti hasil restart sudah menulis pid-nya
  // sendiri dan tidak boleh ikut terhapus.
  try {
    const pidFile = path.join(DATA_DIR, 'keinode.pid');
    if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidFile);
  } catch { /* abaikan */ }
  // Matikan juga proses tunnel (best-effort) supaya tidak ada
  // cloudflared/ssh Pinggy yatim yang tetap membuka akses publik.
  try { tunnel.stop(); pinggy.stop(); } catch { /* abaikan */ }
  try { await proxy.stop({ internal: true }); await webdav.stop({ internal: true }); } catch { /* abaikan */ }
  try { terminalSvc.closeAll(); health.stop(); } catch { /* abaikan */ }
  try { history.stop(); scheduler.stop(); speedtest.stop(); clearInterval(autoBackupTimer); clearTimeout(autoBackupFirst); clearInterval(thresholdTimer); } catch { /* abaikan */ }
  await stopAllManaged();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    shutdownServer().catch((e) => {
      console.error('[shutdown] gagal:', e && e.message ? e.message : e);
      process.exit(1);
    });
  });
}
// Timeout HTTP eksplisit (temuan 49): header wajib tiba dalam 60
// detik (slowloris), tetapi body TIDAK dibatasi requestTimeout
// karena unggahan/restore besar lewat LAN bisa berjalan lama —
// plafon ukuran body ditegakkan per rute. Di Node 13 requestTimeout
// belum dikenal dan penetapan ini tidak berpengaruh; headersTimeout
// yang bekerja di sana.
server.headersTimeout = 60 * 1000;
server.requestTimeout = 0;
server.keepAliveTimeout = 5000;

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
  // WebDAV: menyala lagi hanya bila pemilik pernah menyalakannya
  // (enabled persisten di config/webdav.json).
  webdav.startIfEnabled().then((s) => {
    if (s && s.running) console.log(`[webdav] WebDAV jalan di ${s.boundHost}:${s.boundPort} (root: ${s.root || 'folder utama'}, ${s.readOnly ? 'hanya-baca' : 'baca-tulis'})`);
    else if (s && s.lastError) console.log(`[webdav] ${s.lastError}`);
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
