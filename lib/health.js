'use strict';
// Cek kesehatan layanan (v0.20.0) — probe HTTP berkala ke Panel Server
// dan situs Hosting yang sedang berjalan dan port-nya diketahui.
// Keamanan: HANYA http://127.0.0.1:<port>/ dengan port dari registry
// sendiri — tidak ada URL dari pengguna, jadi tidak ada SSRF.
// Hasil: status up (HTTP 2xx/3xx) / down (kode lain, timeout, ditolak),
// kode HTTP, waktu respons ms, waktu cek terakhir, riwayat 20 terakhir.
// Disimpan di data/health.json supaya riwayat selamat dari restart.
// Transisi up->down dan down->up diteruskan ke onTransition (notifikasi).
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');
const http = require('http');

const HISTORY_MAX = 20;
const TIMEOUT_MS = 3000;

// Probe satu port loopback. Tidak pernah reject — semua kegagalan
// menjadi hasil down dengan alasan yang jujur.
function probePort(port, timeoutMs = TIMEOUT_MS, opts = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const done = (r) => {
      if (!settled) { settled = true; clearTimeout(deadline); resolve({ ms: Date.now() - started, ...r }); }
    };
    // Deadline absolut koneksi+header: body yang menggantung tidak
    // menahan probe (header tiba = layanan menjawab, langsung nilai),
    // dan server yang menerima koneksi tapi tidak pernah menjawab
    // tetap timeout tepat waktu (timeout socket lama hanya
    // inaktivitas, bukan batas total).
    const deadline = setTimeout(() => {
      try { req.destroy(); } catch { /* abaikan */ }
      done({ status: 'down', httpCode: null, error: 'timeout' });
    }, timeoutMs);
    if (deadline.unref) deadline.unref();
    let req;
    try {
      req = http.get(
        { host: '127.0.0.1', port, path: '/', headers: { 'User-Agent': 'KeiNode health check' } },
        (res) => {
          const code = res.statusCode;
          // Situs Hosting wajib membawa penanda KeiNode (temuan 48):
          // aplikasi lain di port yang sama tidak terbaca sehat.
          // Server pengguna tanpa penanda dikenal tetap generik —
          // batas jujurnya didokumentasikan di panduan.
          const markerOk = !opts.expectMarker || res.headers['x-keinode-hosting'] === '1';
          try { res.destroy(); } catch { /* abaikan */ }
          if (!markerOk) {
            return done({ status: 'down', httpCode: code, error: 'bukan-layanan-keinode' });
          }
          done({ status: code >= 200 && code < 400 ? 'up' : 'down', httpCode: code, error: null });
        }
      );
    } catch { return done({ status: 'down', httpCode: null, error: 'error' }); }
    req.on('error', (e) => done({ status: 'down', httpCode: null, error: e && e.code === 'ECONNREFUSED' ? 'refused' : 'error' }));
  });
}

function createHealth(opts = {}) {
  const dataDir = opts.dataDir;
  const getTargets = typeof opts.getTargets === 'function' ? opts.getTargets : () => [];
  const getIntervalSec = typeof opts.getIntervalSec === 'function' ? opts.getIntervalSec : () => 60;
  const onTransition = typeof opts.onTransition === 'function' ? opts.onTransition : () => {};
  const probe = typeof opts.probeImpl === 'function' ? opts.probeImpl : probePort;
  const file = dataDir ? path.join(dataDir, 'health.json') : null;

  const store = new Map(); // key -> {status, httpCode, ms, error, checkedAt, history:[]}
  const inFlight = new Set();
  let timer = null;

  function load() {
    if (!file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [key, v] of Object.entries(raw || {})) {
        if (v && typeof v === 'object') {
          store.set(key, {
            status: ['up', 'down'].includes(v.status) ? v.status : 'unknown',
            httpCode: Number.isInteger(v.httpCode) ? v.httpCode : null,
            ms: Number.isFinite(v.ms) ? v.ms : null,
            error: typeof v.error === 'string' ? v.error : null,
            checkedAt: typeof v.checkedAt === 'string' ? v.checkedAt : null,
            history: Array.isArray(v.history) ? v.history.slice(-HISTORY_MAX) : [],
          });
        }
      }
    } catch { /* belum ada / rusak — mulai kosong */ }
  }
  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = tempPathFor(file);
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(store), null, 2), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* penyimpanan kesehatan tidak boleh menjatuhkan server */ }
  }
  load();

  function get(key) {
    const v = store.get(key);
    if (!v) return { status: 'unknown', httpCode: null, ms: null, error: null, checkedAt: null, history: [] };
    return { ...v, history: v.history.slice() };
  }

  // opts.deferPersist: checkAll menunda persist supaya satu siklus
  // cek N layanan menulis health.json SEKALI, bukan N kali (v0.42.0).
  async function checkTarget(target, opts = {}) {
    if (!target || !target.running || !Number.isInteger(target.port)) return get(target && target.key);
    if (inFlight.has(target.key)) return get(target.key);
    inFlight.add(target.key);
    try {
      const r = await probe(target.port, TIMEOUT_MS, { expectMarker: target.kind === 'site' });
      const prev = store.get(target.key);
      const entry = {
        status: r.status, httpCode: r.httpCode, ms: r.ms, error: r.error,
        checkedAt: new Date().toISOString(),
        history: [...(prev ? prev.history : []), { t: new Date().toISOString(), status: r.status, httpCode: r.httpCode, ms: r.ms }].slice(-HISTORY_MAX),
      };
      store.set(target.key, entry);
      if (!opts.deferPersist) persist();
      // Hanya transisi nyata yang dilaporkan; unknown -> up/down adalah
      // cek pertama, bukan perubahan keadaan.
      if (prev && prev.status !== entry.status && (prev.status === 'up' || prev.status === 'down')) {
        try { onTransition(target, prev.status, entry); } catch { /* abaikan */ }
      }
      return get(target.key);
    } finally {
      inFlight.delete(target.key);
    }
  }

  async function checkAll() {
    const all = getTargets();
    // Prune (v0.42.0): entri layanan yang sudah dihapus dari registry
    // tidak boleh menumpuk selamanya di health.json. Layanan yang
    // masih terdaftar tetapi berhenti TIDAK diprune — riwayatnya
    // tetap ditampilkan apa adanya.
    const known = new Set(all.filter((t) => t && t.key).map((t) => t.key));
    let pruned = false;
    for (const key of [...store.keys()]) {
      if (!known.has(key)) { store.delete(key); pruned = true; }
    }
    const targets = all.filter((t) => t && t.running && Number.isInteger(t.port));
    await Promise.all(targets.map((t) => checkTarget(t, { deferPersist: true }).catch(() => {})));
    if (targets.length || pruned) persist();
    return snapshot();
  }
  async function checkKey(key) {
    const target = getTargets().find((t) => t && t.key === key);
    if (!target) { const e = new Error('Layanan tidak ditemukan'); e.statusCode = 404; throw e; }
    if (!target.running) { const e = new Error('Layanan tidak berjalan — nyalakan dulu untuk mengecek kesehatannya'); e.statusCode = 409; throw e; }
    if (!Number.isInteger(target.port)) { const e = new Error('Port layanan tidak diketahui, kesehatan tidak dapat dicek'); e.statusCode = 409; throw e; }
    return checkTarget(target);
  }
  function snapshot() {
    const items = {};
    for (const t of getTargets()) if (t && t.key) items[t.key] = get(t.key);
    return items;
  }

  function start() {
    stop();
    const tick = () => {
      const sec = getIntervalSec();
      if (sec > 0) checkAll().catch(() => {});
      // Jadwalkan ulang tiap kali supaya perubahan interval di
      // Pengaturan berlaku tanpa restart; interval 0 = mati, cukup
      // periksa lagi semenit kemudian (siapa tahu dihidupkan lagi).
      timer = setTimeout(tick, (sec > 0 ? sec : 60) * 1000);
      if (timer.unref) timer.unref();
    };
    // Cek pertama tak lama setelah boot, bukan menunggu interval penuh.
    timer = setTimeout(tick, 5000);
    if (timer.unref) timer.unref();
  }
  function stop() { if (timer) { clearTimeout(timer); timer = null; } }

  return { get, checkAll, checkKey, snapshot, start, stop, HISTORY_MAX, TIMEOUT_MS };
}

module.exports = { createHealth, probePort, HISTORY_MAX, TIMEOUT_MS };
