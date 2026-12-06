'use strict';
// Tunnel Cloudflare (quick tunnel) — OPT-IN, state hanya di memori.
// Tunnel TIDAK pernah menyala sendiri: server start tidak memulai tunnel,
// pemilik harus menekan Start secara sadar lewat dashboard / API.
// Satu proses `cloudflared` anak dikelola di sini; URL publiknya di-parse
// dari output cloudflared sendiri (tidak pernah dikarang).
const { spawn, spawnSync } = require('child_process');

const MAX_LOG_LINES = 100;
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

function createTunnel(serverPort) {
  // Deteksi cloudflared sekali, di-cache: { installed, version }
  let detectCache = null;
  function detect() {
    if (detectCache) return detectCache;
    try {
      const r = spawnSync('cloudflared', ['--version'], { timeout: 3000, encoding: 'utf8' });
      if (r.status === 0) {
        const version = String(r.stdout || r.stderr || '').trim().split('\n')[0] || null;
        detectCache = { installed: true, version };
      } else {
        detectCache = { installed: false, version: null };
      }
    } catch {
      detectCache = { installed: false, version: null };
    }
    return detectCache;
  }

  let child = null;          // proses cloudflared yang sedang jalan (atau null)
  let stopping = false;      // true bila stop() disengaja — exit-nya bukan error
  let status = 'stopped';    // 'stopped' | 'starting' | 'online' | 'error'
  let url = null;            // URL publik trycloudflare, null sampai benar-benar muncul
  let startedAt = null;      // timestamp ms saat start() dipanggil
  const logs = [];           // ring buffer baris output terakhir

  function pushLog(chunk) {
    for (const line of String(chunk).split('\n')) {
      const clean = line.replace(/\r$/, '');
      if (clean) {
        logs.push(clean);
        if (logs.length > MAX_LOG_LINES) logs.shift();
        if (!url) {
          const m = clean.match(URL_RE);
          if (m) { url = m[0]; status = 'online'; }
        }
      }
    }
  }

  function getStatus() {
    const d = detect();
    return {
      installed: d.installed,
      version: d.version,
      status,
      url,
      startedAt,
      logs: logs.slice(),
    };
  }

  function start() {
    const d = detect();
    if (!d.installed) return { ok: false, error: 'cloudflared-not-installed', ...getStatus() };
    if (child) return { ok: true, ...getStatus() }; // sudah jalan / sedang mulai

    status = 'starting';
    url = null;
    startedAt = Date.now();
    stopping = false;
    logs.length = 0;
    pushLog(`[KeiNode] memulai cloudflared tunnel ke http://127.0.0.1:${serverPort} …`);

    const c = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${serverPort}`, '--no-autoupdate'], { shell: false });
    child = c;
    if (c.stdout) c.stdout.on('data', pushLog);
    if (c.stderr) c.stderr.on('data', pushLog);
    c.on('error', (e) => {
      if (child !== c) return;
      pushLog(`[KeiNode] gagal menjalankan cloudflared: ${e.message}`);
      child = null;
      status = 'error';
    });
    c.on('exit', (code, signal) => {
      if (child !== c) return;
      child = null;
      pushLog(`[KeiNode] cloudflared berhenti (code=${code}, signal=${signal || '-'}).`);
      if (!stopping) status = url ? 'stopped' : 'error';
      else status = 'stopped';
      if (status !== 'online') url = null;
      stopping = false;
    });
    return { ok: true, ...getStatus() };
  }

  function stop() {
    if (child) {
      stopping = true;
      const c = child;
      try { c.kill('SIGTERM'); } catch { /* sudah mati */ }
      const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* abaikan */ } }, 2000);
      if (t.unref) t.unref();
      child = null;
    }
    status = 'stopped';
    url = null;
    startedAt = null;
    return getStatus();
  }

  return { start, stop, getStatus };
}
module.exports = { createTunnel };
