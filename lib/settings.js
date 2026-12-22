'use strict';
// Pengaturan server — disimpan di config/settings.json.
// - lanMode (boolean): perubahan baru berlaku setelah server restart,
//   karena host listen ditentukan sekali saat boot.
// - backupSchedule ('off'|'daily'|'weekly', v0.10.0): jadwal backup
//   otomatis ke data/backups/ (lihat lib/backup.js + timer di server.js).
// - healthIntervalSec (v0.20.0): interval cek kesehatan layanan dalam
//   detik; 0 = mati (cek manual tetap bisa). Berlaku langsung.
// - notificationsEnabled (v0.20.0): notifikasi Termux; bawaan aktif,
//   tetapi hanya benar-benar terkirim bila termux-notification ada.
// - sshPort (v0.25.0): port SSH server; bawaan Termux 8022.
// - logMaxMB (v0.25.0): batas ukuran berkas log sebelum dirotasi
//   (satu arsip .1); 0 = rotasi mati, bawaan 2 MB.
// - loginWallpaper (v0.37.0): wallpaper sendiri boleh tampil di
//   halaman masuk SEBELUM login; opt-in pemilik, bawaan mati —
//   siapa pun yang membuka panel bisa melihat gambarnya.
const fs = require('fs');
const path = require('path');
const { reservedPortLabel, assertPortNotReserved } = require('./ports');
const { tempPathFor } = require('./compat');

const BACKUP_SCHEDULES = ['off', 'daily', 'weekly'];
const HEALTH_INTERVALS = [0, 30, 60, 120, 300];
const LOG_MAX_MB_CHOICES = [0, 1, 2, 5, 10];

function normalize(raw, opts = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    // Boolean ketat (temuan 47): string "false" dari edit tangan /
    // restore lama TIDAK boleh terbaca true (!!"false" === true) —
    // Mode LAN membuka panel ke jaringan lokal, jadi hanya boolean
    // true asli yang menyalakannya.
    lanMode: r.lanMode === true,
    backupSchedule: BACKUP_SCHEDULES.includes(r.backupSchedule) ? r.backupSchedule : 'off',
    healthIntervalSec: HEALTH_INTERVALS.includes(r.healthIntervalSec) ? r.healthIntervalSec : 60,
    notificationsEnabled: typeof r.notificationsEnabled === 'boolean' ? r.notificationsEnabled : true,
    // Port SSH tersimpan yang terlarang (edit tangan/versi lama)
    // jatuh ke bawaan 8022, bukan dipakai apa adanya. Port WebDAV
    // kustom saat ini ikut cadangan dinamis (temuan 19).
    sshPort: Number.isInteger(r.sshPort) && r.sshPort >= 1024 && r.sshPort <= 65535
      && !reservedPortLabel(r.sshPort, { allow: ['ssh'], webdavPort: opts.webdavPort }) ? r.sshPort : 8022,
    logMaxMB: LOG_MAX_MB_CHOICES.includes(r.logMaxMB) ? r.logMaxMB : 2,
    // Sama ketatnya dengan lanMode: hanya boolean true asli yang
    // membuka wallpaper ke halaman masuk publik.
    loginWallpaper: r.loginWallpaper === true,
  };
}

function createSettings(configDir, opts = {}) {
  const file = path.join(configDir, 'settings.json');
  const normOpts = () => ({
    webdavPort: typeof opts.getWebdavPort === 'function' ? opts.getWebdavPort() : undefined,
  });

  // Cache mtime (v0.42.0): settings.get() dipanggil di banyak jalur
  // panas (tiap permintaan status/health/log), jadi berkas hanya
  // dibaca+di-parse ulang bila mtime/ukuran berubah (edit tangan di
  // Termux tetap terbaca) atau port WebDAV dinamis berubah (ikut
  // menentukan validitas sshPort tersimpan). Yang dikembalikan selalu
  // salinan dangkal — pemanggil (setter) memutasi hasilnya sebelum
  // save(), cache tidak boleh ikut termutasi.
  let cache = null; // { mtimeMs, size, webdavPort, value }
  function statKey() {
    try { const st = fs.statSync(file); return { mtimeMs: st.mtimeMs, size: st.size }; }
    catch { return { mtimeMs: null, size: null }; }
  }
  function load() {
    const key = statKey();
    const webdavPort = normOpts().webdavPort;
    if (cache && cache.mtimeMs === key.mtimeMs && cache.size === key.size
      && cache.webdavPort === webdavPort) return { ...cache.value };
    let value;
    try { value = normalize(JSON.parse(fs.readFileSync(file, 'utf8')), { webdavPort }); }
    catch { value = normalize(null, { webdavPort }); }
    cache = { ...key, webdavPort, value };
    return { ...value };
  }
  function save(s) {
    fs.mkdirSync(configDir, { recursive: true });
    const value = normalize(s, normOpts());
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
    cache = { ...statKey(), webdavPort: normOpts().webdavPort, value };
  }

  function get() { return load(); }
  function setLanMode(v) {
    if (typeof v !== 'boolean') throw new Error('Pilihan Mode LAN tidak valid');
    const s = load();
    s.lanMode = v;
    save(s);
    return s;
  }
  function setBackupSchedule(v) {
    if (!BACKUP_SCHEDULES.includes(v)) throw new Error('Pilihan jadwal backup tidak dikenal');
    const s = load();
    s.backupSchedule = v;
    save(s);
    return s;
  }
  function setHealthIntervalSec(v) {
    if (!HEALTH_INTERVALS.includes(v)) throw new Error('Pilihan interval cek kesehatan tidak dikenal');
    const s = load();
    s.healthIntervalSec = v;
    save(s);
    return s;
  }
  function setNotificationsEnabled(v) {
    if (typeof v !== 'boolean') throw new Error('Pilihan notifikasi tidak valid');
    const s = load();
    s.notificationsEnabled = v;
    save(s);
    return s;
  }

  function setSshPort(v) {
    if (!Number.isInteger(v) || v < 1024 || v > 65535) throw new Error('Port SSH harus bilangan bulat 1024–65535 (port di bawah 1024 tidak tersedia tanpa root)');
    assertPortNotReserved(v, { allow: ['ssh'], webdavPort: normOpts().webdavPort });
    const s = load();
    s.sshPort = v;
    save(s);
    return s;
  }
  function setLogMaxMB(v) {
    if (!LOG_MAX_MB_CHOICES.includes(v)) throw new Error('Pilihan batas ukuran log tidak dikenal');
    const s = load();
    s.logMaxMB = v;
    save(s);
    return s;
  }
  function setLoginWallpaper(v) {
    if (typeof v !== 'boolean') throw new Error('Pilihan wallpaper halaman masuk tidak valid');
    const s = load();
    s.loginWallpaper = v;
    save(s);
    return s;
  }

  return { get, setLanMode, setBackupSchedule, setHealthIntervalSec, setNotificationsEnabled, setSshPort, setLogMaxMB, setLoginWallpaper, file, BACKUP_SCHEDULES, HEALTH_INTERVALS, LOG_MAX_MB_CHOICES };
}
module.exports = { createSettings, HEALTH_INTERVALS, LOG_MAX_MB_CHOICES };
