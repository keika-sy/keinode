'use strict';
// Speedtest + riwayat jaringan (v0.31.0).
//
// Mengukur ping/unduh/unggah ke endpoint speed test Cloudflare yang
// TETAP (speed.cloudflare.com/__down dan /__up — host tidak pernah
// diambil dari masukan pengguna, jadi tidak ada permukaan SSRF).
// Batas keras per jalan: unduh 10 MB, unggah 5 MB, timeout per fase,
// redirect tidak diikuti, respons melebihi plafon diputus. Riwayat
// disimpan di data/speedtest.json (maksimal 100 entri) bersama jadwal
// otomatis pilihan pemilik (mati/6/12/24 jam, bawaan mati).
//
// Jujur soal data: satu jalan memakai sekitar 15 MB kuota (10 MB
// unduh + 5 MB unggah + overhead). Di jaringan seluler itu kuota
// sungguhan — UI memperingatkan sebelum tombol diketuk, dan jadwal
// otomatis tidak pernah menyala sendiri.
//
// Mode tes (KEINODE_TEST=1): basis endpoint hanya boleh diganti ke
// stub lokal lewat opsi baseUrl (server.js hanya meneruskannya dari
// env saat mode tes, pola yang sama dengan basis API Telegram).
// Tanpa stub, run() di mode tes MENOLAK jalan — smoke test tidak
// pernah menghasilkan trafik internet sungguhan. Timer jadwal juga
// mati di mode tes.
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');
const http = require('http');
const https = require('https');

const DEFAULT_BASE = 'https://speed.cloudflare.com';
const DOWNLOAD_BYTES = 10 * 1000 * 1000;
const UPLOAD_BYTES = 5 * 1000 * 1000;
const PING_SAMPLES = 5;
const PHASE_TIMEOUT_MS = 20000;
const MAX_HISTORY = 100;
const SCHEDULES = ['off', '6h', '12h', '24h'];
const SCHEDULE_MS = { '6h': 6 * 3600e3, '12h': 12 * 3600e3, '24h': 24 * 3600e3 };
// Perkiraan kuota per jalan untuk peringatan UI (byte payload saja;
// overhead TLS/header di luar ini, jadi UI bilang "sekitar").
const ESTIMATE_BYTES = DOWNLOAD_BYTES + UPLOAD_BYTES;

function round2(n) { return Math.round(n * 100) / 100; }
function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !Number.isFinite(e.t)) return null;
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  return {
    t: e.t,
    trigger: e.trigger === 'schedule' ? 'schedule' : 'manual',
    ok: e.ok === true,
    pingMs: num(e.pingMs),
    downloadMbps: num(e.downloadMbps),
    uploadMbps: num(e.uploadMbps),
    downBytes: num(e.downBytes) || 0,
    upBytes: num(e.upBytes) || 0,
    error: typeof e.error === 'string' && e.error ? e.error.slice(0, 200) : null,
  };
}

function createSpeedtest({ dataDir, testMode = false, baseUrl = null, onLog = null } = {}) {
  const file = path.join(dataDir, 'speedtest.json');
  // Basis endpoint: produksi selalu Cloudflare; stub hanya di mode tes.
  let base = DEFAULT_BASE;
  let stubbed = false;
  if (testMode && baseUrl) {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Basis speedtest tes tidak valid');
    base = u.origin;
    stubbed = true;
  }

  let state = { schedule: 'off', history: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object') {
      state = {
        schedule: SCHEDULES.includes(raw.schedule) ? raw.schedule : 'off',
        history: (Array.isArray(raw.history) ? raw.history : []).map(cleanEntry).filter(Boolean).slice(-MAX_HISTORY),
      };
    }
  } catch { /* belum ada / rusak — mulai bersih, jangan crash panel */ }

  let running = false;
  let timer = null;

  function persist() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = tempPathFor(file);
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* disk penuh dsb — riwayat bukan fitur kritis */ }
  }

  // Satu permintaan terukur. Menghitung byte yang benar-benar lewat,
  // memutus bila melebihi plafon, tidak mengikuti redirect.
  function measure(method, urlPath, body, capBytes) {
    return new Promise((resolve, reject) => {
      const url = new URL(base + urlPath);
      const lib = url.protocol === 'https:' ? https : http;
      const started = process.hrtime.bigint();
      let settled = false;
      const done = (fn, v) => { if (!settled) { settled = true; clearTimeout(deadline); fn(v); } };
      const req = lib.request(url, {
        method,
        headers: {
          'User-Agent': 'KeiNode-Speedtest',
          ...(body ? { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length } : {}),
        },
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          done(reject, new Error(`Endpoint speed test menjawab HTTP ${res.statusCode}`));
          return;
        }
        let received = 0;
        res.on('data', (chunk) => {
          received += chunk.length;
          if (received > capBytes) {
            req.destroy();
            done(reject, new Error('Respons speed test melebihi plafon ukuran — diputus'));
          }
        });
        res.on('end', () => {
          const seconds = Number(process.hrtime.bigint() - started) / 1e9;
          done(resolve, { received, seconds });
        });
        res.on('error', (e) => done(reject, e));
      });
      const deadline = setTimeout(() => {
        req.destroy();
        done(reject, new Error('Speed test melewati batas waktu per fase'));
      }, PHASE_TIMEOUT_MS);
      if (deadline.unref) deadline.unref();
      req.on('error', (e) => done(reject, e));
      if (body) req.end(body); else req.end();
    });
  }

  async function run(trigger = 'manual') {
    if (testMode && !stubbed) {
      const err = new Error('Speed test dimatikan di mode tes tanpa stub lokal');
      err.statusCode = 503;
      throw err;
    }
    if (running) {
      const err = new Error('Speed test sedang berjalan — tunggu sampai selesai');
      err.statusCode = 409;
      throw err;
    }
    running = true;
    const entry = {
      t: Date.now(), trigger: trigger === 'schedule' ? 'schedule' : 'manual',
      ok: false, pingMs: null, downloadMbps: null, uploadMbps: null,
      downBytes: 0, upBytes: 0, error: null,
    };
    try {
      // Ping: beberapa permintaan kosong, ambil median (permintaan
      // pertama menanggung jabat tangan TLS, median meredamnya).
      const pings = [];
      for (let i = 0; i < PING_SAMPLES; i++) {
        const r = await measure('GET', '/__down?bytes=0', null, 64 * 1024);
        pings.push(r.seconds * 1000);
      }
      entry.pingMs = round2(median(pings));

      const down = await measure('GET', `/__down?bytes=${DOWNLOAD_BYTES}`, null, DOWNLOAD_BYTES + 64 * 1024);
      entry.downBytes = down.received;
      if (down.received < DOWNLOAD_BYTES / 2) throw new Error('Unduhan speed test terputus di tengah');
      entry.downloadMbps = round2((down.received * 8) / down.seconds / 1e6);

      const payload = Buffer.alloc(UPLOAD_BYTES, 0x61);
      const up = await measure('POST', '/__up', payload, 64 * 1024);
      entry.upBytes = UPLOAD_BYTES;
      entry.uploadMbps = round2((UPLOAD_BYTES * 8) / up.seconds / 1e6);

      entry.ok = true;
    } catch (e) {
      // Kegagalan tetap dicatat apa adanya (termasuk hasil sebagian),
      // bukan disembunyikan — riwayat harus jujur.
      entry.error = String((e && e.message) || 'Speed test gagal').slice(0, 200);
      if (onLog) onLog(`[speedtest] gagal (${entry.trigger}): ${entry.error}`);
    } finally {
      running = false;
      state.history.push(entry);
      if (state.history.length > MAX_HISTORY) state.history = state.history.slice(-MAX_HISTORY);
      persist();
    }
    return entry;
  }

  function status() {
    return {
      schedule: state.schedule,
      schedules: SCHEDULES,
      running,
      history: state.history.slice(),
      estimateBytes: ESTIMATE_BYTES,
      downloadBytes: DOWNLOAD_BYTES,
      uploadBytes: UPLOAD_BYTES,
      maxHistory: MAX_HISTORY,
      endpoint: 'speed.cloudflare.com',
    };
  }

  function setSchedule(v) {
    if (!SCHEDULES.includes(v)) throw new Error('Pilihan jadwal speed test tidak dikenal');
    state.schedule = v;
    persist();
    return status();
  }

  function clearHistory() {
    const n = state.history.length;
    state.history = [];
    persist();
    return { ok: true, cleared: n };
  }

  // Jadwal otomatis: periksa tiap 5 menit; jalan bila jadwal aktif dan
  // entri terakhir (manual maupun terjadwal) sudah lebih tua dari
  // intervalnya. Bawaan mati; di mode tes timer tidak pernah dipasang.
  function start() {
    if (timer || testMode) return;
    timer = setInterval(() => {
      const interval = SCHEDULE_MS[state.schedule];
      if (!interval || running) return;
      const last = state.history[state.history.length - 1];
      if (last && Date.now() - last.t < interval) return;
      run('schedule').catch(() => { /* sudah dicatat di riwayat */ });
    }, 5 * 60 * 1000);
    if (timer.unref) timer.unref();
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  return { run, status, setSchedule, clearHistory, start, stop, file };
}

module.exports = {
  createSpeedtest, SCHEDULES, MAX_HISTORY,
  DOWNLOAD_BYTES, UPLOAD_BYTES, ESTIMATE_BYTES,
};
