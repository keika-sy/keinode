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
const fs = require('fs');
const path = require('path');

const BACKUP_SCHEDULES = ['off', 'daily', 'weekly'];
const HEALTH_INTERVALS = [0, 30, 60, 120, 300];

function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    lanMode: !!r.lanMode,
    backupSchedule: BACKUP_SCHEDULES.includes(r.backupSchedule) ? r.backupSchedule : 'off',
    healthIntervalSec: HEALTH_INTERVALS.includes(r.healthIntervalSec) ? r.healthIntervalSec : 60,
    notificationsEnabled: r.notificationsEnabled !== false,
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

  return { get, setLanMode, setBackupSchedule, setHealthIntervalSec, setNotificationsEnabled, file, BACKUP_SCHEDULES, HEALTH_INTERVALS };
}
module.exports = { createSettings, HEALTH_INTERVALS };
