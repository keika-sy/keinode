'use strict';
// Pengaturan server — disimpan di config/settings.json.
// - lanMode (boolean): perubahan baru berlaku setelah server restart,
//   karena host listen ditentukan sekali saat boot.
// - backupSchedule ('off'|'daily'|'weekly', v0.10.0): jadwal backup
//   otomatis ke data/backups/ (lihat lib/backup.js + timer di server.js).
const fs = require('fs');
const path = require('path');

const BACKUP_SCHEDULES = ['off', 'daily', 'weekly'];

function createSettings(configDir) {
  const file = path.join(configDir, 'settings.json');

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
      return {
        lanMode: !!raw.lanMode,
        backupSchedule: BACKUP_SCHEDULES.includes(raw.backupSchedule) ? raw.backupSchedule : 'off',
      };
    } catch { return { lanMode: false, backupSchedule: 'off' }; }
  }
  function save(s) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      lanMode: !!s.lanMode,
      backupSchedule: BACKUP_SCHEDULES.includes(s.backupSchedule) ? s.backupSchedule : 'off',
    }, null, 2));
    fs.renameSync(tmp, file);
  }

  function get() { return load(); }
  function setLanMode(v) {
    if (typeof v !== 'boolean') throw new Error('lanMode harus boolean');
    const s = load();
    s.lanMode = v;
    save(s);
    return s;
  }
  function setBackupSchedule(v) {
    if (!BACKUP_SCHEDULES.includes(v)) throw new Error('backupSchedule harus salah satu dari: ' + BACKUP_SCHEDULES.join(', '));
    const s = load();
    s.backupSchedule = v;
    save(s);
    return s;
  }

  return { get, setLanMode, setBackupSchedule, file, BACKUP_SCHEDULES };
}
module.exports = { createSettings };
