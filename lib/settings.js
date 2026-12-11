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
const fs = require('fs');
const path = require('path');
const { reservedPortLabel, assertPortNotReserved } = require('./ports');

const BACKUP_SCHEDULES = ['off', 'daily', 'weekly'];
const HEALTH_INTERVALS = [0, 30, 60, 120, 300];
const LOG_MAX_MB_CHOICES = [0, 1, 2, 5, 10];

function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    lanMode: !!r.lanMode,
    backupSchedule: BACKUP_SCHEDULES.includes(r.backupSchedule) ? r.backupSchedule : 'off',
    healthIntervalSec: HEALTH_INTERVALS.includes(r.healthIntervalSec) ? r.healthIntervalSec : 60,
    notificationsEnabled: r.notificationsEnabled !== false,
    // Port SSH tersimpan yang terlarang (edit tangan/versi lama)
    // jatuh ke bawaan 8022, bukan dipakai apa adanya.
    sshPort: Number.isInteger(r.sshPort) && r.sshPort >= 1024 && r.sshPort <= 65535
      && !reservedPortLabel(r.sshPort, { allow: ['ssh'] }) ? r.sshPort : 8022,
    logMaxMB: LOG_MAX_MB_CHOICES.includes(r.logMaxMB) ? r.logMaxMB : 2,
  };
}

function createSettings(configDir) {
  const file = path.join(configDir, 'settings.json');

  function load() {
    try { return normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { return normalize(null); }
  }
  function save(s) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(normalize(s), null, 2));
    fs.renameSync(tmp, file);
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
    assertPortNotReserved(v, { allow: ['ssh'] });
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

  return { get, setLanMode, setBackupSchedule, setHealthIntervalSec, setNotificationsEnabled, setSshPort, setLogMaxMB, file, BACKUP_SCHEDULES, HEALTH_INTERVALS, LOG_MAX_MB_CHOICES };
}
module.exports = { createSettings, HEALTH_INTERVALS, LOG_MAX_MB_CHOICES };
