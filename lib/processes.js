'use strict';
// Registry proses sederhana — definisi disimpan di data/processes.json,
// proses dijalankan tanpa shell (shell:false), output ditampung ring buffer.
//
// Watchdog (v0.6.0): entri bertanda watchdog=true akan di-restart OTOMATIS
// bila prosesnya mati BUKAN karena stop/restart manual, dengan backoff
// 5s -> 15s -> 30s, maks 5 restart per jendela 10 menit; lewat dari itu
// proses ditandai 'crashed' dan watchdog menyerah. Semua kejadian
// (exit / auto-restart / gave-up) dicatat ke data/incidents.json (maks 100).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const MAX_LOG_LINES = 200;
const MAX_INCIDENTS = 100;
const WATCHDOG_BACKOFFS = [5000, 15000, 30000]; // restart ke-1, ke-2, ke-3+
const WATCHDOG_MAX_RESTARTS = 5;
const WATCHDOG_WINDOW_MS = 10 * 60 * 1000;

// --- Logika watchdog murni (diexport supaya bisa di-unit-test) ---
function pruneWindow(timestamps, now) {
  return (timestamps || []).filter((t) => now - t < WATCHDOG_WINDOW_MS);
}
function countInWindow(timestamps, now) { return pruneWindow(timestamps, now).length; }
function shouldGiveUp(timestamps, now) { return countInWindow(timestamps, now) >= WATCHDOG_MAX_RESTARTS; }
function nextBackoffDelay(restartsDoneInWindow) {
  const i = Math.min(Math.max(0, restartsDoneInWindow), WATCHDOG_BACKOFFS.length - 1);
  return WATCHDOG_BACKOFFS[i];
}

function createProcesses(dataDir, defaultCwd) {
  const storeFile = path.join(dataDir, 'processes.json');
  const incidentsFile = path.join(dataDir, 'incidents.json');
  const running = new Map(); // name -> { child, startedAt, logs, stopping, exited }
  const stats = new Map();   // name -> { restartCount, lastExit, restartTimes: [] }
  const crashed = new Set(); // name — watchdog sudah menyerah
  const pending = new Map(); // name -> timeout restart watchdog yang terjadwal

  // ---------- definisi ----------
  function loadDefs() {
    try { return JSON.parse(fs.readFileSync(storeFile, 'utf8')); } catch { return []; }
  }
  function saveDefs(defs) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(storeFile, JSON.stringify(defs, null, 2));
  }

  // ---------- insiden ----------
  function loadIncidents() {
    try {
      const raw = JSON.parse(fs.readFileSync(incidentsFile, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }
  function addIncident(process, event, detail) {
    const list = loadIncidents();
    list.push({ t: new Date().toISOString(), process, event, detail: String(detail || '') });
    const trimmed = list.slice(-MAX_INCIDENTS);
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = incidentsFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2));
      fs.renameSync(tmp, incidentsFile);
    } catch { /* pencatatan insiden jangan sampai menjatuhkan server */ }
  }
  function getIncidents() { return loadIncidents(); }

  function validate(def) {
    if (!def || typeof def.name !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(def.name))
      throw new Error('Nama proses: huruf/angka/-/_ saja, maks 40 karakter');
    if (!Array.isArray(def.command) || def.command.length === 0 || def.command.some((a) => typeof a !== 'string' || a.length === 0))
      throw new Error('command harus array string non-kosong, contoh: ["node","app.js"]');
    if (def.cwd && typeof def.cwd !== 'string') throw new Error('cwd harus string');
    if (def.autostart !== undefined && typeof def.autostart !== 'boolean') throw new Error('autostart harus boolean');
    if (def.watchdog !== undefined && typeof def.watchdog !== 'boolean') throw new Error('watchdog harus boolean');
    return {
      name: def.name, command: def.command, cwd: def.cwd || defaultCwd,
      autostart: def.autostart === true, watchdog: def.watchdog === true,
    };
  }

  function register(def) {
    const clean = validate(def);
    const defs = loadDefs();
    if (defs.some((d) => d.name === clean.name)) throw new Error('Proses dengan nama itu sudah ada');
    defs.push(clean); saveDefs(defs);
    return describe(clean);
  }

  // Ubah definisi yang sudah ada (command / cwd / autostart / watchdog) —
  // field yang tidak dikirim dibiarkan apa adanya (toggle dari UI).
  function update(patch) {
    if (!patch || typeof patch.name !== 'string') throw new Error('name wajib diisi');
    const defs = loadDefs();
    const i = defs.findIndex((d) => d.name === patch.name);
    if (i < 0) throw new Error('Proses tidak ditemukan');
    const merged = { ...defs[i] };
    if (patch.command !== undefined) merged.command = patch.command;
    if (patch.cwd !== undefined) merged.cwd = patch.cwd;
    if (patch.autostart !== undefined) merged.autostart = patch.autostart;
    if (patch.watchdog !== undefined) merged.watchdog = patch.watchdog;
    defs[i] = validate(merged);
    saveDefs(defs);
    return describe(defs[i]);
  }

  function unregister(name) {
    // stop() async sejak v0.11.1 (menunggu exit beneran) — di sini
    // sengaja fire-and-forget: definisi langsung dihapus, prosesnya
    // menyelesaikan kematian di latar. stop() dirancang tidak pernah
    // reject; catch ini pengaman tambahan saja.
    Promise.resolve(stop(name)).catch(() => {});
    saveDefs(loadDefs().filter((d) => d.name !== name));
  }

  function statFor(name) {
    if (!stats.has(name)) stats.set(name, { restartCount: 0, lastExit: null, restartTimes: [] });
    return stats.get(name);
  }
  function clearPending(name) {
    const t = pending.get(name);
    if (t) { clearTimeout(t); pending.delete(name); }
  }

  // Spawn satu child untuk definisi ini dan pasang semua handler.
  // `logs` diteruskan saat auto-restart supaya riwayat log tidak hilang.
  function spawnChild(def, logs) {
    const name = def.name;
    const push = (chunk) => {
      for (const line of String(chunk).split('\n')) {
        logs.push(line);
        if (logs.length > MAX_LOG_LINES) logs.shift();
      }
    };
    // detached:true (v0.11.1, audit temuan 5): child memimpin grup
    // prosesnya sendiri, jadi stop() bisa membunuh SELURUH grup
    // (process.kill(-pid)) — wrapper seperti start.sh Nextcloud punya
    // anak-anak yang harus ikut mati, bukan cuma proses terdepan.
    const child = spawn(def.command[0], def.command.slice(1), { cwd: def.cwd, shell: false, env: process.env, detached: true });
    const entry = { child, startedAt: Date.now(), logs, stopping: false, exited: false };
    running.set(name, entry);
    if (child.stdout) child.stdout.on('data', push);
    if (child.stderr) child.stderr.on('data', push);
    child.on('error', (e) => { push(`[spawn error] ${e.message}`); handleExit(null, null); });
    child.on('exit', (code, signal) => handleExit(code, signal));

    function handleExit(code, signal) {
      if (entry.exited) return;
      entry.exited = true;
      const cur = running.get(name);
      if (cur && cur.child === child) running.delete(name);
      const st = statFor(name);
      st.lastExit = { code, signal, at: new Date().toISOString() };
      if (entry.stopping) return; // mati karena stop()/restart() manual — bukan urusan watchdog
      const fresh = loadDefs().find((d) => d.name === name);
      if (!fresh || fresh.watchdog !== true) return;
      const detail = `exit code ${code == null ? '?' : code}${signal ? ' signal ' + signal : ''}`;
      addIncident(name, 'exit', detail);
      const now = Date.now();
      st.restartTimes = pruneWindow(st.restartTimes, now);
      if (shouldGiveUp(st.restartTimes, now)) {
        crashed.add(name);
        addIncident(name, 'gave-up', `sudah ${WATCHDOG_MAX_RESTARTS} restart dalam 10 menit — watchdog berhenti mencoba`);
        push('[watchdog] menyerah: terlalu sering restart dalam 10 menit');
        return;
      }
      const delay = nextBackoffDelay(st.restartTimes.length);
      push(`[watchdog] proses mati (${detail}) — restart otomatis dalam ${Math.round(delay / 1000)} detik`);
      const timer = setTimeout(() => {
        pending.delete(name);
        const defNow = loadDefs().find((d) => d.name === name);
        if (!defNow || running.has(name)) return;
        const st2 = statFor(name);
        st2.restartTimes = pruneWindow(st2.restartTimes, Date.now());
        st2.restartTimes.push(Date.now());
        st2.restartCount++;
        addIncident(name, 'auto-restart', `restart otomatis ke-${st2.restartCount} sesi ini`);
        try { spawnChild(defNow, logs); } catch (e) { addIncident(name, 'gave-up', 'gagal spawn ulang: ' + e.message); crashed.add(name); }
      }, delay);
      if (timer.unref) timer.unref();
      pending.set(name, timer);
    }
    return entry;
  }

  function start(name) {
    const def = loadDefs().find((d) => d.name === name);
    if (!def) throw new Error('Proses tidak ditemukan');
    if (running.has(name)) return describe(def);
    // Start manual = awal baru: batalkan restart terjadwal + status crashed.
    clearPending(name);
    crashed.delete(name);
    statFor(name).restartTimes = [];
    spawnChild(def, []);
    return describe(def);
  }

  // Tunggu event exit sebuah entri (polling 100ms) sampai timeout.
  // Resolusi: true bila proses benar-benar sudah keluar.
  function waitForExit(entry, timeoutMs) {
    return new Promise((resolve) => {
      if (entry.exited) return resolve(true);
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (entry.exited || Date.now() - t0 >= timeoutMs) {
          clearInterval(iv);
          resolve(entry.exited);
        }
      }, 100);
      if (iv.unref) iv.unref();
    });
  }

  // stop() ASYNC sejak v0.11.1 (audit temuan 5): SIGTERM dulu, beri
  // waktu 3 detik; proses bandel dieskalasi ke SIGKILL — ke seluruh
  // GRUP proses (kill(-pid), child adalah group leader berkat
  // detached:true) plus child langsung sebagai cadangan. Fungsi ini
  // baru resolve sesudah exit terkonfirmasi (atau jalur SIGKILL
  // selesai), dan entri TIDAK dihapus dari peta `running` sebelum
  // prosesnya benar-benar mati — jadi restart() tidak akan pernah
  // men-spawn instans kedua selagi instans lama masih sekarat.
  // Proses yang patuh pada SIGTERM keluar seketika: jalur cepatnya
  // tetap cepat (poll pertama 100ms). Tidak pernah reject.
  const STOP_TERM_MS = 3000;
  const STOP_KILL_MS = 2000;
  async function stop(name) {
    clearPending(name);
    crashed.delete(name);
    const r = running.get(name);
    if (!r) return true;
    r.stopping = true;
    try { r.child.kill('SIGTERM'); } catch { /* sudah mati */ }
    let exited = await waitForExit(r, STOP_TERM_MS);
    if (!exited) {
      try { process.kill(-r.child.pid, 'SIGKILL'); } catch { /* bukan group leader / sudah mati */ }
      try { r.child.kill('SIGKILL'); } catch { /* sudah mati */ }
      exited = await waitForExit(r, STOP_KILL_MS);
    }
    // handleExit biasanya sudah menghapus entri; paksa bersih bila
    // event exit tak kunjung tiba sesudah SIGKILL (zombie langka).
    // handleExit menjaga identitas child, jadi entri BARU bernama sama
    // (hasil start sesudah ini) tidak akan terhapus oleh event telat.
    if (running.get(name) === r) running.delete(name);
    return true;
  }
  async function restart(name) { await stop(name); return start(name); }

  // Jalankan semua proses bertanda autostart — dipanggil server saat boot.
  // Best-effort: kegagalan satu proses dicatat, tidak menggagalkan boot.
  function startAutostart() {
    const results = [];
    for (const def of loadDefs()) {
      if (def.autostart !== true) continue;
      try { start(def.name); results.push({ name: def.name, ok: true }); }
      catch (e) { results.push({ name: def.name, ok: false, error: e.message }); }
    }
    return results;
  }

  function describe(def) {
    const r = running.get(def.name);
    const st = stats.get(def.name);
    return {
      name: def.name, command: def.command, cwd: def.cwd,
      autostart: def.autostart === true, watchdog: def.watchdog === true,
      status: r ? 'running' : (crashed.has(def.name) ? 'crashed' : 'stopped'),
      pid: r ? r.child.pid : null,
      uptimeSeconds: r ? Math.floor((Date.now() - r.startedAt) / 1000) : null,
      restartCount: st ? st.restartCount : 0,
      lastExit: st ? st.lastExit : null,
      pendingRestart: pending.has(def.name),
    };
  }
  function list() { return loadDefs().map(describe); }
  function logs(name) {
    const r = running.get(name);
    return r ? r.logs.slice() : [];
  }
  return { register, update, unregister, start, stop, restart, list, logs, startAutostart, getIncidents };
}
module.exports = {
  createProcesses,
  // Logika murni watchdog — dipakai smoke test tanpa menunggu crash beneran.
  watchdogLogic: {
    pruneWindow, countInWindow, shouldGiveUp, nextBackoffDelay,
    WATCHDOG_BACKOFFS, WATCHDOG_MAX_RESTARTS, WATCHDOG_WINDOW_MS,
  },
};
