'use strict';
// Manajer runtime (v0.22.0) — deteksi + pasang Node.js/PHP/Python/Go
// lewat paket Termux. PHP di sini HANYA deteksi/pasang runtime-nya;
// hosting PHP sengaja tidak dibuat (keputusan pemilik).
//
// Kejujuran batas: paket Termux menyediakan SATU versi per runtime.
// KeiNode tidak menjanjikan ganti versi: bila versi lain ditemukan di
// folder nvm, daftarnya ditampilkan apa adanya, tetapi mengganti versi
// bawaan tetap urusan pemilik lewat terminal (nvm use dsb.).
//
// Keamanan: semua perintah argv TETAP dari tabel di bawah (spawn
// shell:false). Id runtime dari pengguna hanya memilih baris tabel.
const { appendWithRotation } = require('./logrotate');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const RUNTIMES = [
  { id: 'node', name: 'Node.js', bin: 'node', pkg: 'nodejs', versionArgs: ['--version'] },
  { id: 'php', name: 'PHP', bin: 'php', pkg: 'php', versionArgs: ['--version'] },
  { id: 'python', name: 'Python', bin: 'python3', pkg: 'python', versionArgs: ['--version'] },
  { id: 'go', name: 'Go', bin: 'go', pkg: 'golang', versionArgs: ['version'] },
];
const LOG_TAIL_LINES = 60;

function httpError(statusCode, message) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

// Ambil nomor versi dari keluaran --version tiap runtime:
// node "v26.14.0", php "PHP 8.5.13 (cli) ...", python "Python 3.13.5",
// go "go version go1.25.1 android/arm64".
function parseVersion(id, output) {
  const text = String(output || '');
  let m = null;
  if (id === 'node') m = text.match(/v(\d+\.\d+\.\d+[^\s]*)/);
  else if (id === 'php') m = text.match(/PHP\s+(\d+\.\d+\.\d+[^\s]*)/i);
  else if (id === 'python') m = text.match(/Python\s+(\d+\.\d+\.\d+[^\s]*)/i);
  else if (id === 'go') m = text.match(/go(\d+\.\d+(?:\.\d+)?[^\s]*)/);
  if (m) return m[1];
  const generic = text.match(/(\d+\.\d+\.\d+)/);
  return generic ? generic[1] : null;
}

function installArgs(def) {
  return ['pkg', 'install', '-y', def.pkg];
}

function createRuntimes({ dataDir, homeDir, getLogMaxBytes, jobTimeoutMs }) {
  const logDir = path.join(dataDir, 'runtimes');
  const jobs = new Map(); // id -> { state, error, startedAt, finishedAt }
  const JOB_TIMEOUT_MS = Number.isFinite(jobTimeoutMs) && jobTimeoutMs > 0 ? jobTimeoutMs : 30 * 60 * 1000;
  function killGroup(child, sig) {
    if (!child) return;
    if (child.pid) {
      try { process.kill(-child.pid, sig); return; }
      catch (e) { if (e && e.code === 'EPERM') return; }
    }
    try { child.kill(sig); } catch { /* sudah mati */ }
  }

  function def(id) {
    const d = RUNTIMES.find((r) => r.id === id);
    if (!d) throw httpError(400, 'Runtime tidak ditemukan');
    return d;
  }
  function logFile(id) { return path.join(logDir, id + '.log'); }
  function logTail(id) {
    try {
      const lines = fs.readFileSync(logFile(id), 'utf8').split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      return lines.slice(-LOG_TAIL_LINES);
    } catch { return []; }
  }

  function probeVersion(d) {
    return new Promise((resolve) => {
      execFile(d.bin, d.versionArgs, { timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return resolve(null);
        const version = parseVersion(d.id, String(stdout || '') + '\n' + String(stderr || ''));
        resolve(version);
      });
    });
  }

  // Versi Node lain dari nvm (bila pemilik memasangnya sendiri):
  // ditampilkan saja, tidak diganti-ganti dari sini.
  function extraNodeVersions() {
    const base = path.join(homeDir || '', '.nvm', 'versions', 'node');
    try {
      return fs.readdirSync(base)
        .filter((n) => /^v\d+\.\d+\.\d+$/.test(n))
        .filter((n) => fs.existsSync(path.join(base, n, 'bin', 'node')))
        .sort()
        .map((n) => n.slice(1));
    } catch { return []; }
  }

  async function list() {
    const out = [];
    for (const d of RUNTIMES) {
      const version = await probeVersion(d);
      const job = jobs.get(d.id) || null;
      out.push({
        id: d.id,
        name: d.name,
        pkg: d.pkg,
        installed: version !== null,
        version,
        extraVersions: d.id === 'node' ? extraNodeVersions() : [],
        install: job
          ? { state: job.state, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt, logTail: job.state === 'running' || job.state === 'failed' ? logTail(d.id) : [] }
          : { state: 'idle', error: null, logTail: [] },
      });
    }
    return out;
  }

  function installStatus(id) {
    const d = def(id);
    const job = jobs.get(d.id) || { state: 'idle', error: null, startedAt: null, finishedAt: null };
    return { id: d.id, ...job, logTail: logTail(d.id) };
  }

  // Pasang/perbarui lewat paket Termux sebagai job async; UI polling
  // install-status dan menampilkan ekor log (pola installer aplikasi).
  function startInstall(id) {
    const d = def(id);
    const existing = jobs.get(d.id);
    if (existing && existing.state === 'running') {
      throw httpError(409, `Pemasangan ${d.name} masih berjalan — tunggu sampai selesai`);
    }
    fs.mkdirSync(logDir, { recursive: true });
    const job = { state: 'running', error: null, startedAt: new Date().toISOString(), finishedAt: null };
    jobs.set(d.id, job);
    const log = (line) => {
      try { appendWithRotation(logFile(d.id), String(line).replace(/\r/g, '') + '\n', getLogMaxBytes ? getLogMaxBytes() : 2 * 1024 * 1024); } catch { /* abaikan */ }
    };
    try { fs.writeFileSync(logFile(d.id), `===== Pasang ${d.name} (${job.startedAt}) =====\n`); } catch { /* abaikan */ }
    const argv = installArgs(d);
    log(`$ ${argv.join(' ')}`);
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { shell: false, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      job.state = 'failed'; job.error = `Gagal menjalankan pkg: ${e.message}`; job.finishedAt = new Date().toISOString();
      log(job.error);
      return installStatus(d.id);
    }
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split('\n');
      buf = parts.pop();
      for (const line of parts) log(line);
    };
    if (child.stdout) child.stdout.on('data', onData);
    if (child.stderr) child.stderr.on('data', onData);
    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      log(`===== Melewati batas ${Math.round(JOB_TIMEOUT_MS / 1000)} detik — dihentikan paksa =====`);
      killGroup(child, 'SIGTERM');
      const hard = setTimeout(() => killGroup(child, 'SIGKILL'), 5000);
      if (hard.unref) hard.unref();
    }, JOB_TIMEOUT_MS);
    if (killTimer.unref) killTimer.unref();
    child.on('error', (e) => {
      clearTimeout(killTimer);
      if (buf) log(buf);
      job.state = 'failed';
      job.error = e.code === 'ENOENT'
        ? 'Perintah pkg tidak ditemukan — pemasangan runtime hanya tersedia di Termux'
        : `Gagal menjalankan pkg: ${e.message}`;
      job.finishedAt = new Date().toISOString();
      log(`===== Gagal: ${job.error} =====`);
    });
    child.on('exit', async (code) => {
      clearTimeout(killTimer);
      if (buf) log(buf);
      if (job.state !== 'running') return; // sudah ditandai gagal oleh 'error'
      if (code !== 0) {
        job.state = 'failed';
        job.error = timedOut
          ? `Pemasangan ${d.name} melewati batas waktu dan dihentikan paksa — lihat log`
          : `Pemasangan ${d.name} gagal (kode ${code == null ? 'tidak diketahui' : code}) — lihat log`;
        job.finishedAt = new Date().toISOString();
        log(`===== Gagal: ${job.error} =====`);
        return;
      }
      const version = await probeVersion(d);
      if (version === null) {
        job.state = 'failed';
        job.error = `${d.name} tidak ditemukan setelah pemasangan paket`;
        job.finishedAt = new Date().toISOString();
        log(`===== Gagal: ${job.error} =====`);
        return;
      }
      job.state = 'done';
      job.finishedAt = new Date().toISOString();
      log(`${d.name} ${version} terpasang.`);
      log('===== Pemasangan selesai =====');
    });
    return installStatus(d.id);
  }

  return { list, startInstall, installStatus, _parseVersion: parseVersion, _installArgs: installArgs, _defs: RUNTIMES };
}
module.exports = { createRuntimes, parseVersion, installArgs, RUNTIMES };
