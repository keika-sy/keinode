'use strict';
// Riwayat metrik — sampler berkala yang mencatat snapshot status ke
// data/history.json supaya dashboard bisa menggambar grafik 1 jam terakhir.
// Titik disimpan di memori (maks 2880 = 24 jam @ 30 detik) dan dipersist
// atomik (tulis .tmp lalu rename) paling sering tiap 5 menit + sekali
// saat stop()/shutdown (v0.42.0) — menulis ulang seluruh berkas tiap
// sampel 30 detik hanya membakar flash HP; kehilangan maksimal
// ~5 menit titik bila proses mati mendadak, grafik tetap jujur.
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');

const MAX_POINTS = 2880;
const SAMPLE_MS = 30 * 1000;
const PERSIST_MS = 5 * 60 * 1000;

function createHistory(dataDir, sampleFn, opts = {}) {
  const file = path.join(dataDir, 'history.json');
  let points = [];
  let timer = null;
  let firstTimer = null;
  let sampling = false;
  let dirty = false;        // ada titik baru sejak persist terakhir
  let lastPersistAt = 0;    // 0 = sampel pertama langsung dipersist
  const persistMs = Number.isFinite(opts.persistMs) ? opts.persistMs : PERSIST_MS;
  const firstSampleMs = Number.isFinite(opts.firstSampleMs) ? opts.firstSampleMs : 2000;

  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(raw)) points = raw.filter((p) => p && typeof p.t === 'number').slice(-MAX_POINTS);
    else if (raw && Array.isArray(raw.points)) points = raw.points.filter((p) => p && typeof p.t === 'number').slice(-MAX_POINTS);
  } catch { points = []; }

  function persist() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = tempPathFor(file);
      fs.writeFileSync(tmp, JSON.stringify(points), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
      dirty = false;
      lastPersistAt = Date.now();
    } catch { /* disk penuh dsb — riwayat bukan fitur kritis, jangan crash */ }
  }

  async function sample() {
    if (sampling) return; // getStatus bisa lambat (top/baterai) — jangan tumpang tindih
    sampling = true;
    try {
      const s = await sampleFn();
      points.push({
        t: Date.now(),
        cpuUsage: s.cpuUsage == null ? null : s.cpuUsage,
        ramPercent: s.ramPercent == null ? null : s.ramPercent,
        batteryPercent: s.batteryPercent == null ? null : s.batteryPercent,
        diskPercent: s.diskPercent == null ? null : s.diskPercent,
      });
      if (points.length > MAX_POINTS) points = points.slice(-MAX_POINTS);
      dirty = true;
      if (Date.now() - lastPersistAt >= persistMs) persist();
    } catch { /* sampel gagal — lewati saja, coba lagi siklus berikut */ }
    sampling = false;
  }

  function start() {
    if (timer || firstTimer) return;
    // Sampel pertama sebentar setelah boot, lalu tiap SAMPLE_MS.
    firstTimer = setTimeout(() => { firstTimer = null; sample(); }, firstSampleMs);
    if (firstTimer.unref) firstTimer.unref();
    timer = setInterval(sample, SAMPLE_MS);
    if (timer.unref) timer.unref();
  }
  function stop() {
    if (firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
    if (timer) { clearInterval(timer); timer = null; }
    // Shutdown/restart: titik sejak persist 5-menitan terakhir tidak
    // boleh hilang — tulis sekali di sini (server.js memanggil
    // history.stop() di jalur shutdown DAN restart).
    if (dirty) persist();
  }
  // since (ms epoch) memotong di server (v0.47.1): Dashboard hanya
  // butuh 1 jam terakhir, bukan 24 jam titik tiap polling. Tanpa
  // since perilaku lama utuh (semua titik) demi kompatibilitas.
  function getPoints(since) {
    if (since == null) return points.slice();
    const cut = Number(since);
    if (!Number.isFinite(cut)) return points.slice();
    return points.filter((p) => p.t >= cut);
  }

  // Hapus semua titik riwayat (dari Pengaturan > Data) — memori + file.
  function clear() {
    const n = points.length;
    points = [];
    persist();
    return { ok: true, cleared: n };
  }

  return { start, stop, sample, getPoints, clear, persist, MAX_POINTS, SAMPLE_MS, PERSIST_MS };
}
module.exports = { createHistory };
