'use strict';
// Status sistem — semua sumber yang tidak tersedia dikembalikan null / reason jujur, jangan crash.
const os = require('os');
const { resolveBinary } = require('./compat');
const fs = require('fs');
const { execFile } = require('child_process');

// os.cpus() di Android/Termux sering mengembalikan [] (0 core) — hitung dari /proc/cpuinfo.
function getCpuCount() {
  const n = (os.cpus() || []).length;
  if (n > 0) return n;
  try {
    const info = fs.readFileSync('/proc/cpuinfo', 'utf8');
    const m = info.match(/^processor\s*:/gm);
    if (m && m.length) return m.length;
  } catch { /* bukan Linux / tidak boleh dibaca */ }
  return 0;
}

// Persentase pemakaian CPU dari /proc/stat (2 sampel) — loadavg Android tidak sebanding
// dengan Linux desktop (angkanya belasan walau HP santai), jadi % ini yang ditampilkan utama.
function readProcStat() {
  try {
    const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
    const parts = line.trim().split(/\s+/).slice(1).map(Number);
    if (parts.length < 4) return null;
    const idle = parts[3] + (parts[4] || 0);
    const total = parts.reduce((a, b) => a + b, 0);
    return { idle, total };
  } catch { return null; }
}

// Fallback Android: /proc/stat dikunci SELinux (Permission denied), tapi `top -b -n1`
// bisa dibaca dan mencetak ringkasan mis. "800%cpu 5%user 0%nice 3%sys 792%idle ...".
function getCpuUsageFromTop() {
  return new Promise((resolve) => {
    execFile(resolveBinary('top'), ['-b', '-n', '1'], { timeout: 3000 }, (err, stdout) => {
      if (err) return resolve(null);
      const line = String(stdout).split('\n').find((l) => /%cpu/i.test(l));
      if (!line) return resolve(null);
      const parts = [...line.matchAll(/(\d+(?:\.\d+)?)%\s*([a-z]+)/gi)].map((m) => ({ v: parseFloat(m[1]), k: m[2].toLowerCase() }));
      const total = parts.reduce((a, p) => a + p.v, 0);
      const idlePart = parts.find((p) => p.k.startsWith('idle'));
      if (!total || !idlePart) return resolve(null);
      resolve(Math.max(0, Math.min(100, Math.round((1 - idlePart.v / total) * 100))));
    });
  });
}

async function getCpuUsagePercent() {
  const fromStat = await new Promise((resolve) => {
    const a = readProcStat();
    if (!a) return resolve(null);
    setTimeout(() => {
      const b = readProcStat();
      if (!b) return resolve(null);
      const dTotal = b.total - a.total;
      const dIdle = b.idle - a.idle;
      if (dTotal <= 0) return resolve(null);
      resolve(Math.round((1 - dIdle / dTotal) * 100));
    }, 300);
  });
  if (fromStat != null) return fromStat;
  return getCpuUsageFromTop();
}

// Baterai hanya bisa lewat Termux:API. Bedakan alasannya secara jujur:
// - bukan Termux, - termux-api belum terpasang, - command gagal/lainnya.
//
// Regresi v0.7.1 (screenshot Keika): kartu baterai mendadak "tidak tersedia
// di perangkat ini" padahal paginya command yang sama berhasil. Penyebab
// sisi kode: probe lama TANPA cache & timeout cuma 2000ms — jembatan
// Termux:API bisa lambat menjawab saat app Termux:API dingin/dibekukan
// Android (persis pola intermitennya: kadang bisa, kadang timeout), dan
// setiap timeout langsung dilaporkan sebagai tidak tersedia. Sekarang:
// - timeout dilonggarkan ke 3000ms,
// - hasil SUKSES di-cache 30 detik (dashboard mem-poll tiap 5 detik),
// - hasil GAGAL TIDAK PERNAH di-cache — panggilan status berikutnya selalu
//   mencoba lagi, jadi satu timeout sesaat tidak menempel seterusnya,
// - single-flight: panggilan yang tumpang tindih berbagi satu probe,
//   bukan men-spawn banyak proses termux-battery-status sekaligus.
const BATTERY_CACHE_MS = 30 * 1000;
let batteryCache = null;    // { at: number, value: object } — hanya sukses
let batteryInFlight = null; // Promise yang sedang berjalan, bila ada

function probeBattery() {
  return new Promise((resolve) => {
    execFile(resolveBinary('termux-battery-status'), [], { timeout: 3000 }, (err, stdout) => {
      if (err) {
        const inTermux = !!process.env.PREFIX || process.platform === 'android';
        if (err.code === 'ENOENT') {
          return resolve(inTermux
            ? { available: false, reason: 'termux-api-not-installed' }
            : { available: false, reason: 'not-termux' });
        }
        return resolve({ available: false, reason: 'unavailable' });
      }
      try {
        const raw = JSON.parse(stdout);
        resolve({
          available: true,
          percentage: raw.percentage == null ? null : raw.percentage,
          status: raw.status || null,
          temperature: raw.temperature == null ? null : raw.temperature,
          plugged: raw.plugged || null,
        });
      } catch { resolve({ available: false, reason: 'unavailable' }); }
    });
  });
}

function getBattery() {
  if (batteryCache && Date.now() - batteryCache.at < BATTERY_CACHE_MS) {
    return Promise.resolve(batteryCache.value);
  }
  if (batteryInFlight) return batteryInFlight;
  batteryInFlight = probeBattery()
    .then((value) => {
      if (value.available) batteryCache = { at: Date.now(), value };
      return value;
    })
    .finally(() => { batteryInFlight = null; });
  return batteryInFlight;
}

// Jalankan perintah eksternal dengan timeout — stdout string atau null bila gagal/tidak ada.
function runCmd(cmd, args, timeout = 2000) {
  return new Promise((resolve) => {
    execFile(resolveBinary(cmd), args, { timeout }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(String(stdout).trim());
    });
  });
}

// Info perangkat Android lewat getprop (hanya ada di Android/Termux).
// Di luar Android keduanya null — jujur, bukan dikarang.
async function getDevice() {
  const [model, androidVersion] = await Promise.all([
    runCmd('getprop', ['ro.product.model']),
    runCmd('getprop', ['ro.build.version.release']),
  ]);
  return { model: model || null, androidVersion: androidVersion || null };
}

// Info WiFi lewat Termux:API (termux-wifi-connectioninfo mengeluarkan JSON).
// Field yang tidak dilaporkan command-nya jadi null; command tidak ada -> wifi null.
async function getWifi() {
  const out = await runCmd('termux-wifi-connectioninfo', [], 3000);
  if (!out) return null;
  try {
    const raw = JSON.parse(out);
    // Saat tidak terhubung WiFi, Termux:API melaporkan ip 0.0.0.0 + ssid '<unknown ssid>' — normalkan jadi null.
    return {
      ip: raw.ip && raw.ip !== '0.0.0.0' ? raw.ip : null,
      ssid: raw.ssid && raw.ssid !== '<unknown ssid>' ? raw.ssid : null,
      bssid: raw.bssid == null ? null : raw.bssid,
    };
  } catch { return null; }
}

// Daftar alamat IPv4 non-internal dari os.networkInterfaces().
function getInterfaces() {
  const result = [];
  const ifaces = os.networkInterfaces() || {};
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) result.push({ name, address: a.address });
    }
  }
  return result;
}

// Parse keluaran `df -kP <dir>` (POSIX, satu baris per filesystem):
// Filesystem 1024-blocks Used Available Capacity Mounted-on.
function parseDfOutput(text) {
  const lines = String(text || '').trim().split('\n').filter(Boolean);
  if (lines.length < 2) return null;
  const parts = lines[lines.length - 1].trim().split(/\s+/);
  if (parts.length < 5) return null;
  const blocks = Number(parts[1]);
  const available = Number(parts[3]);
  if (!Number.isFinite(blocks) || !Number.isFinite(available) || blocks <= 0) return null;
  const total = blocks * 1024;
  const free = available * 1024;
  return { total, free, used: total - free, usedPercent: Math.round(((total - free) / total) * 100) };
}
let diskCache = null; // { dir, at, value } — df men-spawn proses, jangan tiap polling
async function getDisk(dir) {
  const now = Date.now();
  if (diskCache && diskCache.dir === dir && now - diskCache.at < 30000) return diskCache.value;
  let value = null;
  try {
    if (typeof fs.promises.statfs === 'function') {
      const s = await fs.promises.statfs(dir);
      const total = Number(s.blocks) * Number(s.bsize);
      const free = Number(s.bfree) * Number(s.bsize);
      if (total) value = { total, free, used: total - free, usedPercent: Math.round(((total - free) / total) * 100) };
    }
  } catch { value = null; }
  if (!value) {
    // Node 13 tidak punya fs.promises.statfs (temuan 49): kartu disk
    // dulu hilang total di HP lama. Fallback `df -kP`.
    value = await new Promise((resolve) => {
      execFile(resolveBinary('df'), ['-kP', String(dir || '.')], { timeout: 3000 }, (err, stdout) => {
        resolve(err ? null : parseDfOutput(stdout));
      });
    });
  }
  diskCache = { dir, at: now, value };
  return value;
}

async function getStatus(rootDir) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const cpus = os.cpus() || [];
  const [battery, disk, usagePercent, device, wifi] = await Promise.all([
    getBattery(), getDisk(rootDir), getCpuUsagePercent(), getDevice(), getWifi(),
  ]);
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    nodeVersion: process.version,
    device,
    network: { interfaces: getInterfaces(), wifi },
    uptimeSeconds: Math.floor(os.uptime()),
    processUptimeSeconds: Math.floor(process.uptime()),
    cpu: {
      count: getCpuCount(),
      model: cpus[0] ? cpus[0].model : null,
      loadavg: os.loadavg(),
      usagePercent,
    },
    memory: {
      total: totalMem, free: freeMem, used: totalMem - freeMem,
      usedPercent: totalMem ? Math.round(((totalMem - freeMem) / totalMem) * 100) : null,
    },
    disk,
    battery,
    time: new Date().toISOString(),
  };
}
module.exports = { getStatus, getBattery, _parseDfOutput: parseDfOutput, _getDisk: getDisk };
