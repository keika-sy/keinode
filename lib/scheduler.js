'use strict';
// Jadwal Tugas — menjalankan proses terdaftar (lib/processes) pada jadwal:
// - mode 'daily'   : tiap hari pukul time "HH:MM" (waktu lokal perangkat)
// - mode 'interval': tiap intervalMinutes menit (min 5) sejak lastRunAt
// Definisi disimpan di data/schedules.json. Timer cek tiap 30 detik.
// Proses yang sudah berjalan saat jadwalnya tiba DILEWATI (dicatat di
// lastRunAt supaya tidak dicoba ulang tiap 30 detik).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { processIdentity } = require('./processes');
const { tempPathFor } = require('./compat');

const TICK_MS = 30 * 1000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function createScheduler(dataDir, processes, opts = {}) {
  const file = path.join(dataDir, 'schedules.json');
  let timer = null;
  let firstTimer = null;
  const firstTickMs = Number.isFinite(opts.firstTickMs) ? opts.firstTickMs : 3000;

  // Normalisasi saat muat (temuan 25): schedules.json bisa diedit
  // tangan / berasal dari versi lama — interval 0/negatif/NaN dulu
  // membuat isDue selalu benar (start berulang tiap tick 30 detik),
  // jam daily rusak tidak pernah cocok, lastRunAt sampah membuat
  // hitungan interval NaN. Entri yang tidak dapat dinormalisasi
  // dibuang; interval di bawah minimum dijepit ke 5 menit.
  function normalizeJob(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id) return null;
    if (typeof raw.processName !== 'string' || !raw.processName) return null;
    if (raw.mode !== 'daily' && raw.mode !== 'interval') return null;
    const job = {
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : raw.processName,
      processName: raw.processName,
      mode: raw.mode,
      time: null,
      intervalMinutes: null,
      enabled: raw.enabled !== false,
      createdAt: typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : null,
      lastRunAt: typeof raw.lastRunAt === 'string' && Number.isFinite(Date.parse(raw.lastRunAt)) ? raw.lastRunAt : null,
    };
    if (raw.mode === 'daily') {
      if (!TIME_RE.test(raw.time || '')) return null;
      job.time = raw.time;
    } else {
      const iv = Number(raw.intervalMinutes);
      job.intervalMinutes = Number.isFinite(iv) ? Math.max(5, Math.floor(iv)) : 5;
    }
    return job;
  }
  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeJob).filter(Boolean).slice(0, 200);
    } catch { return []; }
  }
  function save(jobs) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(jobs, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  function processExists(name) {
    return processes.list().some((p) => p.name === name);
  }

  function validate(job, base = {}) {
    const j = { ...base, ...job };
    if (typeof j.processName !== 'string' || !j.processName) throw new Error('Pilih server untuk jadwal ini');
    // Proses cadangan internal (hosting-/app-/db-/ssh-server) dikelola
    // manajernya sendiri — jadwal umum tidak boleh menyalakannya
    // di luar kendali manajer itu (temuan 25).
    if (processIdentity.isReservedProcessName(j.processName)) {
      throw new Error(`Server "${j.processName}" adalah layanan internal KeiNode dan tidak dapat dijadwalkan dari sini`);
    }
    if (!processExists(j.processName)) throw new Error(`Server "${j.processName}" tidak ditemukan`);
    if (j.mode !== 'daily' && j.mode !== 'interval') throw new Error('Pilihan jadwal tidak dikenal');
    if (j.mode === 'daily' && !TIME_RE.test(j.time || '')) throw new Error('Jam harus ditulis sebagai HH:MM (00:00–23:59)');
    if (j.mode === 'interval' && (!Number.isFinite(j.intervalMinutes) || j.intervalMinutes < 5))
      throw new Error('Interval jadwal minimal 5 menit');
    if (j.enabled !== undefined && typeof j.enabled !== 'boolean') throw new Error('Pilihan aktif jadwal tidak valid');
    return {
      name: typeof j.name === 'string' && j.name.trim() ? j.name.trim() : j.processName,
      processName: j.processName,
      mode: j.mode,
      time: j.mode === 'daily' ? j.time : null,
      intervalMinutes: j.mode === 'interval' ? Math.floor(j.intervalMinutes) : null,
      enabled: j.enabled !== false,
    };
  }

  function list() { return load(); }

  function create(data) {
    const clean = validate(data || {});
    const now = new Date().toISOString();
    const job = {
      id: Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
      ...clean,
      createdAt: now,
      // Interval dihitung sejak dibuat; daily menunggu jamnya tiba (null).
      lastRunAt: clean.mode === 'interval' ? now : null,
    };
    const jobs = load();
    jobs.push(job);
    save(jobs);
    return job;
  }

  function update(id, patch) {
    const jobs = load();
    const i = jobs.findIndex((j) => j.id === id);
    if (i < 0) throw new Error('Jadwal tidak ditemukan');
    const clean = validate(patch || {}, jobs[i]);
    jobs[i] = { ...jobs[i], ...clean };
    // Ganti mode/jadwal mengulang hitungan interval dari sekarang.
    if (jobs[i].mode === 'interval' && (patch.mode || patch.intervalMinutes)) jobs[i].lastRunAt = new Date().toISOString();
    save(jobs);
    return jobs[i];
  }

  function remove(id) {
    const jobs = load();
    const next = jobs.filter((j) => j.id !== id);
    if (next.length === jobs.length) throw new Error('Jadwal tidak ditemukan');
    save(next);
    return { ok: true };
  }

  function isDue(job, now = new Date()) {
    if (!job || !job.enabled) return false;
    if (processIdentity.isReservedProcessName(job.processName)) return false;
    if (job.mode === 'daily') {
      if (!TIME_RE.test(job.time || '')) return false;
      const [hh, mm] = job.time.split(':').map(Number);
      const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
      // Catch-up (temuan 25): menit jadwal yang terlewat (server mati /
      // tick terlambat) tetap dijalankan hari itu juga, bukan hilang
      // sampai besok. Sudah jalan hari ini -> jangan dobel.
      if (now.getTime() < scheduled.getTime()) return false;
      if (job.lastRunAt) {
        const last = new Date(job.lastRunAt);
        if (Number.isFinite(last.getTime())
          && last.getFullYear() === now.getFullYear() && last.getMonth() === now.getMonth() && last.getDate() === now.getDate()) {
          return false;
        }
        return true;
      }
      // Belum pernah jalan: jadwal yang BARU dibuat sesudah jamnya hari
      // ini menunggu besok (bukan langsung jalan saat dibuat); jadwal
      // lama (dibuat sebelum jam itu / tanpa createdAt) catch-up.
      if (job.createdAt) {
        const created = new Date(job.createdAt);
        if (Number.isFinite(created.getTime()) && created.getTime() > scheduled.getTime()) return false;
      }
      return true;
    }
    // interval — nilai rusak tidak pernah due (normalisasi load sudah
    // menjepitnya, ini pertahanan kedua untuk pemanggil langsung).
    const iv = Number(job.intervalMinutes);
    if (!Number.isFinite(iv) || iv < 5) return false;
    if (!job.lastRunAt) return true;
    const lastMs = new Date(job.lastRunAt).getTime();
    if (!Number.isFinite(lastMs)) return false;
    return now.getTime() - lastMs >= iv * 60 * 1000;
  }

  function tick() {
    const jobs = load();
    let changed = false;
    const now = new Date();
    for (const job of jobs) {
      if (!isDue(job, now)) continue;
      job.lastRunAt = now.toISOString();
      changed = true;
      try {
        const cur = processes.list().find((p) => p.name === job.processName);
        if (cur && cur.status === 'running') {
          console.log(`[jadwal] ${job.name}: "${job.processName}" sudah berjalan — dilewati`);
        } else {
          processes.start(job.processName);
          console.log(`[jadwal] ${job.name}: "${job.processName}" dijalankan`);
        }
      } catch (e) {
        console.log(`[jadwal] ${job.name}: GAGAL menjalankan "${job.processName}": ${e.message}`);
      }
    }
    if (changed) save(jobs);
  }

  function start() {
    if (timer || firstTimer) return;
    firstTimer = setTimeout(() => {
      firstTimer = null;
      try { tick(); } catch { /* abaikan */ }
    }, firstTickMs);
    if (firstTimer.unref) firstTimer.unref();
    timer = setInterval(() => { try { tick(); } catch { /* abaikan */ } }, TICK_MS);
    if (timer.unref) timer.unref();
  }
  function stop() {
    // Timer pertama juga dibatalkan: stop() sebelum tick pertama
    // tidak boleh tetap menjalankan jadwal sesudahnya.
    if (firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
    if (timer) { clearInterval(timer); timer = null; }
  }

  return { list, create, update, remove, start, stop, tick, isDue, TICK_MS };
}
module.exports = { createScheduler };
