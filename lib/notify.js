'use strict';
// Notifikasi Termux (v0.20.0) — lewat perintah `termux-notification`
// dari Termux:API bila tersedia. Aturan mainnya:
// - execFile dengan argumen terpisah (TANPA shell) — isi notifikasi
//   tidak pernah bisa menjadi perintah.
// - Bawaan aktif, tetapi diam total bila binary tidak ada (bukan
//   Termux / Termux:API belum dipasang) — status jujurnya dilaporkan
//   ke Pengaturan lewat status().
// - Anti banjir: kunci kejadian yang sama maksimal 1x per 5 menit, dan
//   --id stabil per kunci supaya kejadian berulang MENGGANTI notifikasi
//   lama di laci, bukan menumpuk yang identik.
// - Mode tes (KEINODE_TEST=1): notify() no-op total. Smoke test menjalankan
//   server sungguhan di HP pemilik; tanpa penjaga ini backup fixture tes
//   (bkpsrv/konsol/luar) mengirim notifikasi asli ke layar kunci pemilik.
// - Tidak pernah memblokir alur utama: fire-and-forget, kegagalan
//   diteruskan ke onError (server mencatatnya ke log insiden).
const fs = require('fs');
const { resolveBinary } = require('./compat');
const path = require('path');
const { execFile } = require('child_process');

const DEDUPE_MS = 5 * 60 * 1000;
const TITLE = 'KeiNode';

// ID notifikasi stabil dari kunci kejadian (hash djb2 31-bit, bukan nol).
// Kunci sama -> ID sama -> termux-notification mengganti notifikasi lama.
function notificationId(key) {
  let h = 5381;
  const k = String(key || 'keinode');
  for (let i = 0; i < k.length; i++) h = ((h << 5) + h + k.charCodeAt(i)) >>> 0;
  return (h & 0x7fffffff) || 1;
}

function buildArgs(content, key) {
  return ['--id', String(notificationId(key)), '--title', TITLE, '--content', String(content || '')];
}

function findInPath(cmd, envPath) {
  for (const dir of String(envPath || process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { fs.accessSync(path.join(dir, cmd), fs.constants.X_OK); return true; } catch { /* lanjut */ }
  }
  return false;
}

function createNotifier(opts = {}) {
  const getEnabled = typeof opts.getEnabled === 'function' ? opts.getEnabled : () => true;
  const onError = typeof opts.onError === 'function' ? opts.onError : () => {};
  const run = typeof opts.execFileImpl === 'function' ? opts.execFileImpl : execFile;
  const nowFn = typeof opts.now === 'function' ? opts.now : Date.now;
  const availableOverride = opts.available; // untuk tes: true/false memaksa hasil deteksi
  const testModeOverride = opts.testMode; // boolean memaksa; selain itu env KEINODE_TEST=1
  function isTestMode() {
    if (typeof testModeOverride === 'boolean') return testModeOverride;
    return process.env.KEINODE_TEST === '1';
  }
  const lastSent = new Map(); // kunci kejadian -> waktu kirim terakhir

  function available() {
    if (typeof availableOverride === 'boolean') return availableOverride;
    return findInPath('termux-notification');
  }
  function status() {
    return { enabled: !!getEnabled() && !isTestMode(), available: available(), testMode: isTestMode() };
  }
  // notify(kunci, isi) -> {sent, reason?}. Kunci = identitas kejadian
  // untuk dedupe (mis. 'health-down:server:api').
  function notify(key, content) {
    if (isTestMode()) return { sent: false, reason: 'test' };
    if (!getEnabled()) return { sent: false, reason: 'disabled' };
    if (!available()) return { sent: false, reason: 'unavailable' };
    const now = nowFn();
    const last = lastSent.get(key);
    if (last && now - last < DEDUPE_MS) return { sent: false, reason: 'deduped' };
    lastSent.set(key, now);
    try {
      run(resolveBinary('termux-notification'), buildArgs(content, key), { timeout: 5000 }, (err) => {
        if (err) { try { onError(key, err); } catch { /* abaikan */ } }
      });
    } catch (err) {
      try { onError(key, err); } catch { /* abaikan */ }
      return { sent: false, reason: 'error' };
    }
    return { sent: true };
  }
  return { notify, status, available, buildArgs, notificationId, DEDUPE_MS };
}

module.exports = { createNotifier, buildArgs, findInPath, notificationId, DEDUPE_MS };
