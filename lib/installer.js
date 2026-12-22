'use strict';
// Installer App Center (v0.11.0) — memasang app beneran ke HP, mengikuti
// vonis docs/app-installer-research.md:
// - filebrowser : unduh binary resmi linux-arm64 v2.63.23 + verifikasi
//                 checksum SHA256 dari file checksums resmi rilis itu.
// - syncthing   : `pkg install -y syncthing` (paket Termux resmi).
// - nextcloud   : installer TERPANDU 3 tahap (paket -> database -> app),
//                 PostgreSQL (bukan MariaDB — di luar daftar resmi NC),
//                 dijalankan sebagai SATU proses wrapper (bash start.sh)
//                 yang menyalakan PostgreSQL + php-fpm + nginx bersama.
// Immich SENGAJA tidak ada di katalog: tidak feasible di Termux.
//
// Aturan keras:
// - Semua langkah adalah string/argv TETAP dari kode ini (spawn shell:false
//   sebisa mungkin). Input pengguna TIDAK PERNAH diinterpolasi ke perintah.
//   Password diteruskan lewat stdin bila upstream mendukungnya: SQL
//   psql lewat stdin, occ maintenance:install ditanya prompt-nya
//   (flag --database-pass/--admin-pass dihilangkan). SATU pengecualian
//   jujur: CLI Filebrowser v2.63 `users add <user> <password>` hanya
//   menerima password sebagai argv (tidak ada stdin/env/import
//   plaintext yang sah) — password admin Filebrowser karena itu
//   sesaat terlihat di daftar proses selama perintah itu berjalan;
//   dicatat apa adanya di log instalasi, tidak disembunyikan.
// - Password (admin & DB) TIDAK PERNAH ditulis ke install.log, install.json,
//   atau respons API: semua jalur log & pesan error melewati redact()
//   yang mengganti setiap secret yang dikenal dengan '********'.
// - Install adalah JOB async per app: UI polling GET install-status.
//   State persisten di data/apps/<id>/install.json, log di install.log.
const { appendWithRotation, tailLinesFromFile, makeLineFeeder } = require('./logrotate');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { rmrfSync, tempPathFor, resolveBinary } = require('./compat');
const { spawn, spawnSync } = require('child_process');
const { extractZip, gunzipCapped } = require('./zipread');

const LOG_TAIL_LINES = 60;

// --- Versi yang DIPIN (jangan "latest" buta — lihat riset) ---
const FB_VERSION = '2.63.23';
const FB_ASSET = 'linux-arm64-filebrowser.tar.gz';
const FB_BASE = `https://github.com/filebrowser/filebrowser/releases/download/v${FB_VERSION}`;
const NC_VERSION = '35.0.3'; // mendukung PHP 8.3–8.5 (PHP Termux 8.5.13)
const NC_ZIP = `nextcloud-${NC_VERSION}.zip`;
const NC_URL = `https://download.nextcloud.com/server/releases/${NC_ZIP}`;
// Resep riset: PostgreSQL 18.7 (di dalam range resmi NC 14–18); MariaDB
// Termux 13.1.2 di luar daftar resmi (maks 12.3) jadi tidak dipakai.
const NC_PACKAGES = ['nginx', 'php', 'php-fpm', 'php-gd', 'php-pgsql', 'php-apcu', 'php-redis', 'postgresql', 'cronie'];
// SHA256 DIPIN di kode (temuan 24), diverifikasi dari berkas checksum
// resmi rilis pada 2026-12-17. Checksum yang diambil dari origin yang
// sama dengan unduhan hanya membuktikan konsistensi, bukan keaslian —
// pin ini yang menjadi jangkar; berkas checksum resmi tetap dicek
// silang. Naikkan versi = perbarui pin dari rilis resmi yang baru.
const FB_SHA256 = 'c55b3450b6ac07ef73b5b49f0b2955a8e755100b71af1df73f9e5d25b12fd27a';
const NC_SHA256 = 'd4c926f3523fb3ef9bb89ee78111d5305ffa400d03b346c2a7b0308f7db1e222';
const NC_PORT = 8081;
const NC_PG_PORT = '5432';

function httpError(statusCode, message) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

// Cari binary di PATH -> path absolut atau null (pola sama seperti
// findInPath di server.js, tapi mengembalikan path-nya).
function which(cmd) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, cmd);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* lanjut */ }
  }
  return null;
}

// Ekstrak SATU file dari buffer .tar.gz (parser ustar minimal — cukup
// untuk tarball Filebrowser yang entri-entrinya bernama pendek; entri
// longname GNU 'L' tidak didukung dan akan terlewat -> ketahuan dari
// hitungan hasil 0). Mengembalikan jumlah file yang ditulis.
// Plafon hasil gunzip tarball Filebrowser: unduhannya sendiri dibatasi
// 64 MB dan binary-nya jauh di bawah plafon ini; yang melewatinya
// adalah tarball rusak/jahat, bukan rilis resmi (audit v0.32.0
// temuan 1 — gunzipSync tanpa plafon di Node 13 mengembang bebas).
const FB_TARBALL_MAX_UNCOMPRESSED = 256 * 1024 * 1024;
function extractTarGzOne(buf, destDir, wantedName, opts = {}) {
  const cap = Number.isFinite(opts.maxUncompressed) && opts.maxUncompressed > 0
    ? opts.maxUncompressed : FB_TARBALL_MAX_UNCOMPRESSED;
  const data = gunzipCapped(buf, cap);
  let off = 0;
  let written = 0;
  while (off + 512 <= data.length) {
    const header = data.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.toString('utf8', 0, 100).replace(/\0[\s\S]*$/, '');
    const prefix = header.toString('utf8', 345, 500).replace(/\0[\s\S]*$/, '');
    const full = prefix ? prefix + '/' + name : name;
    const size = parseInt(header.toString('utf8', 124, 136).replace(/\0[\s\S]*$/, '').trim() || '0', 8) || 0;
    const type = String.fromCharCode(header[156]);
    const mode = parseInt(header.toString('utf8', 100, 108).replace(/\0[\s\S]*$/, '').trim() || '644', 8) || 0o644;
    off += 512;
    if (off + size > data.length) throw new Error('Berkas tarball rusak atau tidak lengkap');
    if ((type === '0' || type === '\0') && (full === wantedName || full.endsWith('/' + wantedName))) {
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, wantedName), data.subarray(off, off + size), { mode: mode & 0o777 });
      written++;
    }
    off += Math.ceil(size / 512) * 512;
  }
  return written;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_JOB_TIMEOUT_MS = 60 * 60 * 1000;

function killGroup(child, sig) {
  if (!child) return;
  if (child.pid) {
    try { process.kill(-child.pid, sig); return; }
    catch (e) { if (e && e.code === 'EPERM') return; }
  }
  try { child.kill(sig); } catch { /* sudah mati */ }
}

// Jalankan satu perintah argv (shell:false), stream output per baris
// ke opts.onLine. opts: { cwd, env, input, promptAnswers, allowFail,
// timeoutMs, shown }.
// - input: teks yang ditulis ke stdin lalu stdin ditutup (SQL psql).
// - promptAnswers: [{ pattern, value }] — jawab prompt interaktif
//   (occ) lewat stdin begitu teks prompt-nya terlihat di output;
//   urutan prompt tidak diasumsikan. Bila prompt tidak dikenali,
//   sisa jawaban ditulis berurutan sesudah promptFallbackMs.
// - timeoutMs: batas total; lewat = SIGTERM grup lalu SIGKILL grup.
function runCommand(argv, opts = {}) {
  return new Promise((resolve, reject) => {
    const shown = opts.shown || argv.join(' ');
    let child;
    try {
      child = spawn(resolveBinary(argv[0]), argv.slice(1), {
        shell: false, cwd: opts.cwd, detached: true,
        env: opts.env ? { ...process.env, ...opts.env } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (e) {
      if (opts.allowFail) return resolve({ code: -1 });
      return reject(new Error(`Gagal menjalankan ${argv[0]}: ${e.message}`));
    }
    let settled = false;
    let timedOut = false;
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs : DEFAULT_COMMAND_TIMEOUT_MS;
    const killTimer = setTimeout(() => {
      timedOut = true;
      killGroup(child, 'SIGTERM');
      const hard = setTimeout(() => killGroup(child, 'SIGKILL'), 5000);
      if (hard.unref) hard.unref();
    }, timeoutMs);
    if (killTimer.unref) killTimer.unref();
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fn(value);
    };

    // --- stdin: input langsung / jawaban prompt ---
    if (child.stdin) child.stdin.on('error', () => {}); // EPIPE bukan crash
    const answers = Array.isArray(opts.promptAnswers)
      ? opts.promptAnswers.map((a) => ({ pattern: a.pattern, value: String(a.value), done: false }))
      : [];
    let fallbackTimer = null;
    const writeStdin = (text) => {
      try { if (child.stdin && !child.stdin.destroyed) child.stdin.write(text); } catch { /* abaikan */ }
    };
    const endStdin = () => {
      try { if (child.stdin && !child.stdin.destroyed) child.stdin.end(); } catch { /* abaikan */ }
    };
    if (typeof opts.input === 'string') {
      writeStdin(opts.input);
      endStdin();
    } else if (answers.length) {
      const fallbackMs = Number.isFinite(opts.promptFallbackMs) ? opts.promptFallbackMs : 20000;
      fallbackTimer = setTimeout(() => {
        for (const a of answers) if (!a.done) { a.done = true; writeStdin(a.value + '\n'); }
        endStdin();
      }, fallbackMs);
      if (fallbackTimer.unref) fallbackTimer.unref();
    } else {
      endStdin();
    }
    let outputTail = '';
    const checkPrompts = (chunkText) => {
      if (!answers.length) return;
      outputTail = (outputTail + chunkText).slice(-4096);
      for (const a of answers) {
        if (!a.done && a.pattern.test(outputTail)) {
          a.done = true;
          writeStdin(a.value + '\n');
        }
      }
      if (answers.every((a) => a.done)) {
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        endStdin();
      }
    };

    const lineFeed = makeLineFeeder((line) => { if (opts.onLine) opts.onLine(line); });
    const { StringDecoder } = require('string_decoder');
    const promptDecoder = new StringDecoder('utf8');
    const onData = (d) => {
      checkPrompts(promptDecoder.write(d));
      lineFeed.push(d);
    };
    if (child.stdout) { child.stdout.on('data', onData); child.stdout.on('error', () => {}); }
    if (child.stderr) { child.stderr.on('data', onData); child.stderr.on('error', () => {}); }
    child.on('error', (e) => {
      if (opts.allowFail) return settle(resolve, { code: -1 });
      settle(reject, new Error(`Gagal menjalankan ${argv[0]}: ${e.message}`));
    });
    child.on('exit', (code, signal) => {
      lineFeed.flush();
      if (timedOut) {
        if (opts.allowFail) return settle(resolve, { code: -1, timedOut: true });
        return settle(reject, new Error(
          `Perintah melewati batas ${Math.round(timeoutMs / 1000)} detik dan dihentikan paksa: ${shown}`));
      }
      if (code === 0) return settle(resolve, { code: 0 });
      if (opts.allowFail) return settle(resolve, { code: code == null ? -1 : code });
      settle(reject, new Error(`Perintah gagal (kode ${code == null ? 'tidak diketahui' : code}${signal ? ', sinyal ' + signal : ''}): ${shown}`));
    });
  });
}

// Unduh file (ikuti redirect) sambil menghitung sha256, dengan
// deadline absolut (termasuk redirect) dan plafon byte. Melewati
// plafon/deadline = unduhan dibatalkan dan berkas parsial dihapus.
// Mengembalikan { bytes, sha256 }.
function downloadToFile(url, dest, opts = {}) {
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : 512 * 1024 * 1024;
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const deadlineAt = Date.now() + timeoutMs;
  const go = (u, left) => new Promise((resolve, reject) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) return reject(new Error('Unduhan melewati batas waktu'));
    log(`Unduh ${u}`);
    const lib = u.startsWith('https:') ? https : http;
    let settled = false;
    const settle = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
    let rq;
    const timer = setTimeout(() => {
      try { rq.destroy(new Error('timeout')); } catch { /* abaikan */ }
      try { fs.unlinkSync(dest); } catch { /* belum ada berkas parsial */ }
      settle(reject, new Error(`Unduhan melewati batas ${Math.round(timeoutMs / 1000)} detik`));
    }, remaining);
    if (timer.unref) timer.unref();
    try {
      rq = lib.get(u, { headers: { 'User-Agent': 'KeiNode-Installer' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) return settle(reject, new Error('Unduhan dialihkan terlalu banyak kali'));
          let nextUrl;
          try { nextUrl = new URL(res.headers.location, u); } catch { return settle(reject, new Error('Alamat pengalihan unduhan tidak valid')); }
          // Downgrade https->http ditolak (temuan 24).
          if (u.startsWith('https:') && nextUrl.protocol !== 'https:') {
            return settle(reject, new Error('Pengalihan unduhan turun dari https ke http — ditolak demi keamanan'));
          }
          if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
            return settle(reject, new Error('Alamat pengalihan unduhan tidak valid'));
          }
          return settle(resolve, go(nextUrl.href, left - 1));
        }
        if (res.statusCode !== 200) { res.resume(); return settle(reject, new Error(`Unduhan gagal (kode ${res.statusCode})`)); }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.resume();
          return settle(reject, new Error(`Unduhan terlalu besar (${declared} byte, batas ${maxBytes} byte)`));
        }
        const out = fs.createWriteStream(dest);
        const hash = crypto.createHash('sha256');
        let bytes = 0;
        const failDownload = (e) => {
          try { res.destroy(); } catch { /* abaikan */ }
          try { out.destroy(); } catch { /* abaikan */ }
          try { fs.unlinkSync(dest); } catch { /* abaikan */ }
          settle(reject, e);
        };
        res.on('data', (c) => {
          hash.update(c);
          bytes += c.length;
          if (bytes > maxBytes) failDownload(new Error(`Unduhan terlalu besar (melewati batas ${maxBytes} byte)`));
        });
        res.on('error', (e) => failDownload(new Error(`Unduhan gagal: ${e.message}`)));
        out.on('error', (e) => failDownload(new Error(`Gagal menulis hasil unduhan: ${e.message}`)));
        res.pipe(out);
        out.on('finish', () => out.close(() => {
          if (settled) return;
          const sha256 = hash.digest('hex');
          log(`Unduh selesai: ${bytes} byte (sha256 ${sha256})`);
          settle(resolve, { bytes, sha256 });
        }));
      });
    } catch (e) {
      return settle(reject, new Error(`Unduhan gagal: ${e.message}`));
    }
    rq.on('error', (e) => {
      try { fs.unlinkSync(dest); } catch { /* belum ada berkas parsial */ }
      settle(reject, new Error(`Unduhan gagal: ${e.message}`));
    });
  });
  return go(url, 5);
}

// SQL password Nextcloud (temuan 46): dbpass normalnya heksa hasil
// generate, tetapi berkas dbpass yang ada bisa berisi apa pun (edit
// tangan/restore). Password dimasukkan sebagai literal dollar-quote
// dengan tag yang dipastikan tidak muncul di dalam password, jadi
// kutip/backslash/$$ di dalamnya tidak bisa keluar dari literal.
// Password tetap lewat stdin psql, bukan argv.
function ncPasswordSql(dbpass) {
  let tag = 'keinode_pw';
  while (String(dbpass).includes('$' + tag + '$')) tag += '_x';
  let outer = 'keinode_do';
  while (String(dbpass).includes('$' + outer + '$')) outer += '_x';
  const lit = '$' + tag + '$' + String(dbpass) + '$' + tag + '$';
  return `DO $${outer}$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nextcloud') THEN CREATE USER nextcloud WITH PASSWORD ${lit}; ELSE ALTER USER nextcloud WITH PASSWORD ${lit}; END IF; END $${outer}$;`;
}

function createInstaller({ dataDir, catalogFile, processes, filesRoot, getLogMaxBytes, jobTimeoutMs, commandTimeoutMs, downloadTimeoutMs, downloadMaxBytes }) {
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  const appsRoot = path.join(dataDir, 'apps');
  const jobs = new Set(); // id app yang job install-nya sedang jalan (di proses server ini)

  const appDir = (id) => path.join(appsRoot, id);
  const statusFile = (id) => path.join(appDir(id), 'install.json');
  const logFile = (id) => path.join(appDir(id), 'install.log');
  const processName = (id) => 'app-' + id;

  function def(id) { return catalog.find((a) => a.id === id) || null; }
  function installableDef(id) {
    const entry = def(id);
    if (!entry) throw httpError(400, 'Aplikasi tidak ditemukan');
    if (entry.kind !== 'installable' || !entry.install) {
      throw httpError(400, `Aplikasi "${entry.name}" tidak dapat dipasang dari sini`);
    }
    return entry;
  }

  // ---------- status persisten ----------
  function readStatus(id) {
    try {
      const s = JSON.parse(fs.readFileSync(statusFile(id), 'utf8'));
      return s && typeof s === 'object' ? s : { state: 'idle' };
    } catch { return { state: 'idle' }; }
  }
  function writeStatus(id, patch) {
    fs.mkdirSync(appDir(id), { recursive: true });
    const next = { ...readStatus(id), ...patch, updatedAt: new Date().toISOString() };
    const tmp = tempPathFor(statusFile(id));
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, statusFile(id));
    return next;
  }
  function ncStagesOf(status) {
    const out = {};
    for (const n of [1, 2, 3]) {
      const s = (status.stages && status.stages[n]) || {};
      let st = s.state || 'idle';
      // Job 'running' yang ditinggal mati oleh restart server = gagal.
      if (st === 'running' && !jobs.has('nextcloud')) st = 'failed';
      out[n] = { state: st, error: s.error || null, finishedAt: s.finishedAt || null };
    }
    return out;
  }

  function isInstalled(id) {
    const s = readStatus(id);
    if (id === 'nextcloud') {
      if (ncStagesOf(s)[3].state !== 'done') return false;
      return fs.existsSync(path.join(appDir(id), 'start.sh')) && fs.existsSync(path.join(appDir(id), 'html', 'occ'));
    }
    if (s.state !== 'done') return false;
    if (id === 'filebrowser') return fs.existsSync(path.join(appDir(id), 'filebrowser'));
    if (id === 'syncthing') return which('syncthing') !== null;
    return true;
  }

  // Info ringkas untuk lib/apps.js + endpoint install-status.
  function getInstallInfo(id) {
    const s = readStatus(id);
    const installed = isInstalled(id);
    if (id === 'nextcloud') {
      const stages = ncStagesOf(s);
      let state;
      if (jobs.has(id)) state = 'running';
      else if (stages[3].state === 'done') state = 'done';
      else if ([1, 2, 3].some((n) => stages[n].state === 'failed')) state = 'failed';
      else if ([1, 2, 3].some((n) => stages[n].state === 'done')) state = 'partial';
      else state = 'idle';
      const cur = [1, 2, 3].find((n) => stages[n].state === 'running');
      return {
        installed, state, stages,
        stage: cur || null,
        stageLabel: cur ? `Tahap ${cur} dari 3` : null,
        error: state === 'failed' ? ([1, 2, 3].map((n) => stages[n].error).find(Boolean) || null) : null,
        startedAt: s.startedAt || null, finishedAt: s.finishedAt || null,
      };
    }
    let state = s.state || 'idle';
    if (state === 'running' && !jobs.has(id)) state = 'failed'; // server restart di tengah install
    return {
      installed, state,
      stage: s.stage || null, stageLabel: s.stageLabel || null,
      error: s.error || null,
      startedAt: s.startedAt || null, finishedAt: s.finishedAt || null,
    };
  }

  function logTail(id, n = LOG_TAIL_LINES) {
    // Ekor log lewat seek (temuan 27), bukan baca seluruh berkas.
    return tailLinesFromFile(logFile(id), n);
  }

  function getStatus(id) {
    installableDef(id); // validasi: 400 untuk id tak dikenal / tak bisa dipasang
    return { id, ...getInstallInfo(id), logTail: logTail(id) };
  }

  // ---------- konteks satu job: log + redaksi secret ----------
  function makeCtx(id, secrets) {
    const dir = appDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const redact = (v) => {
      let out = String(v);
      for (const sec of secrets) if (sec) out = out.split(sec).join('********');
      return out;
    };
    const log = (line) => {
      try { appendWithRotation(logFile(id), redact(line).replace(/\r/g, '') + '\n', getLogMaxBytes ? getLogMaxBytes() : 2 * 1024 * 1024); } catch { /* abaikan */ }
    };
    const setStage = (stage, stageLabel) => {
      writeStatus(id, { stage, stageLabel });
      log(`--- ${stageLabel} ---`);
    };
    // Deadline total satu job instalasi: tiap perintah/unduhan
    // dibatasi sisa waktu ini, job tidak bisa menggantung selamanya.
    const jobMs = Number.isFinite(jobTimeoutMs) && jobTimeoutMs > 0 ? jobTimeoutMs : DEFAULT_JOB_TIMEOUT_MS;
    const deadlineAt = Date.now() + jobMs;
    const remainingMs = () => deadlineAt - Date.now();
    return { id, dir, secrets, redact, log, setStage, deadlineAt, remainingMs };
  }

  // Jalankan satu perintah argv lewat runCommand, output ke log job.
  // opts diteruskan: { cwd, allowFail, input, promptAnswers, env }.
  function runCmd(ctx, argv, opts = {}) {
    const shown = ctx.redact(argv.join(' '));
    ctx.log(`$ ${shown}`);
    const remaining = ctx.remainingMs();
    if (remaining <= 0) return Promise.reject(new Error('Pemasangan melewati batas waktu total dan dihentikan'));
    const cap = Number.isFinite(commandTimeoutMs) && commandTimeoutMs > 0
      ? commandTimeoutMs : DEFAULT_COMMAND_TIMEOUT_MS;
    return runCommand(argv, {
      ...opts,
      cwd: opts.cwd || ctx.dir,
      shown,
      timeoutMs: Math.min(opts.timeoutMs || cap, remaining),
      onLine: (line) => ctx.log(line),
    });
  }

  function download(ctx, url, dest, opts = {}) {
    const remaining = ctx.remainingMs();
    if (remaining <= 0) return Promise.reject(new Error('Pemasangan melewati batas waktu total dan dihentikan'));
    const cap = Number.isFinite(downloadTimeoutMs) && downloadTimeoutMs > 0
      ? downloadTimeoutMs : DEFAULT_DOWNLOAD_TIMEOUT_MS;
    return downloadToFile(url, dest, {
      maxBytes: opts.maxBytes || downloadMaxBytes,
      timeoutMs: Math.min(opts.timeoutMs || cap, remaining),
      log: (line) => ctx.log(line),
    });
  }

  // Ambil teks kecil (file checksum resmi) — batas 1MB + deadline.
  function fetchText(url, ctx) {
    const maxBytes = 1024 * 1024;
    const timeoutMs = Math.min(30000, ctx ? Math.max(1, ctx.remainingMs()) : 30000);
    const deadlineAt = Date.now() + timeoutMs;
    const go = (u, left) => new Promise((resolve, reject) => {
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) return reject(new Error('Unduhan melewati batas waktu'));
      const lib = u.startsWith('https:') ? https : http;
      let settled = false;
      const settle = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
      let rq;
      const timer = setTimeout(() => {
        try { rq.destroy(new Error('timeout')); } catch { /* abaikan */ }
        settle(reject, new Error('Unduhan melewati batas waktu'));
      }, remaining);
      if (timer.unref) timer.unref();
      try {
        rq = lib.get(u, { headers: { 'User-Agent': 'KeiNode-Installer' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            if (left <= 0) return settle(reject, new Error('Unduhan dialihkan terlalu banyak kali'));
            let nextUrl;
            try { nextUrl = new URL(res.headers.location, u); } catch { return settle(reject, new Error('Alamat pengalihan unduhan tidak valid')); }
            // Downgrade https->http ditolak (temuan 24).
            if (u.startsWith('https:') && nextUrl.protocol !== 'https:') {
              return settle(reject, new Error('Pengalihan unduhan turun dari https ke http — ditolak demi keamanan'));
            }
            if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
              return settle(reject, new Error('Alamat pengalihan unduhan tidak valid'));
            }
            return settle(resolve, go(nextUrl.href, left - 1));
          }
          if (res.statusCode !== 200) { res.resume(); return settle(reject, new Error(`Unduhan gagal (kode ${res.statusCode})`)); }
          const chunks = [];
          let total = 0;
          res.on('data', (c) => {
            total += c.length;
            if (total > maxBytes) {
              try { rq.destroy(); } catch { /* abaikan */ }
              settle(reject, new Error('Data unduhan terlalu besar'));
              return;
            }
            chunks.push(c);
          });
          res.on('error', (e) => settle(reject, e));
          res.on('end', () => settle(resolve, Buffer.concat(chunks).toString('utf8')));
        });
      } catch (e) {
        return settle(reject, e);
      }
      rq.on('error', (e) => settle(reject, e));
    });
    return go(url, 5);
  }

  function verifyPinnedSha256(ctx, actualSha, pinnedSha, label) {
    if (String(actualSha).toLowerCase() !== pinnedSha) {
      throw new Error(`Hasil pemeriksaan keamanan unduhan ${label} tidak cocok dengan SHA256 yang dipin di KeiNode — pemasangan dihentikan`);
    }
    ctx.log(`SHA256 ${label} cocok dengan pin di kode KeiNode.`);
  }
  async function verifySha256(ctx, url, assetName, actualSha) {
    const text = await fetchText(url, ctx);
    let expected = null;
    for (const line of text.split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[parts.length - 1].replace(/^\*/, '') === assetName) { expected = parts[0].toLowerCase(); break; }
      // Format .sha256 Nextcloud: satu baris "<sha>  <namafile>" — baris pertama.
      if (!assetName && parts.length >= 1 && /^[0-9a-f]{64}$/i.test(parts[0])) { expected = parts[0].toLowerCase(); break; }
    }
    if (!expected) throw new Error('Pemeriksaan keamanan unduhan tidak tersedia — pemasangan dihentikan');
    if (expected !== actualSha.toLowerCase()) {
      throw new Error('Hasil pemeriksaan keamanan unduhan tidak cocok — pemasangan dihentikan');
    }
    ctx.log('Pemeriksaan keamanan unduhan cocok dengan rilis resmi.');
  }

  // Daftarkan (atau perbarui) proses app di registry — autostart &
  // watchdog MATI secara default; pemilik yang menyalakannya sendiri.
  function ensureProcessRegistered(id, command, cwd) {
    const name = processName(id);
    const existing = processes.list().find((x) => x.name === name);
    if (!existing) { processes.register({ name, command, cwd, autostart: false, watchdog: false }, { internal: true }); return; }
    if (JSON.stringify(existing.command) !== JSON.stringify(command) || existing.cwd !== cwd) {
      processes.update({ name, command, cwd }, { internal: true });
    }
  }

  // Definisi start tiap app terpasang — dipakai installer sesudah sukses
  // DAN lib/apps.js bila registry proses hilang (data proses ter-reset).
  function getStartDef(id) {
    const dir = appDir(id);
    if (id === 'filebrowser') {
      const bin = path.join(dir, 'filebrowser');
      return { command: [bin, '-d', path.join(dir, 'filebrowser.db'), '-a', '127.0.0.1', '-p', '8082', '-r', filesRoot], cwd: dir };
    }
    if (id === 'syncthing') {
      return { command: [which('syncthing') || 'syncthing', 'serve', '--home', path.join(dir, 'home'), '--gui-address', '127.0.0.1:8384', '--no-browser'], cwd: dir };
    }
    if (id === 'nextcloud') {
      return { command: [which('bash') || 'bash', path.join(dir, 'start.sh')], cwd: dir };
    }
    return null;
  }

  // ================= RESEP: FILEBROWSER =================
  async function installFilebrowser(ctx, adminPassword) {
    const dir = ctx.dir;
    const bin = path.join(dir, 'filebrowser');
    const db = path.join(dir, 'filebrowser.db');
    const tarball = path.join(dir, FB_ASSET);
    ctx.setStage('download', `Mengunduh Filebrowser v${FB_VERSION}`);
    const dl = await download(ctx, `${FB_BASE}/${FB_ASSET}`, tarball, { maxBytes: 64 * 1024 * 1024 });
    verifyPinnedSha256(ctx, dl.sha256, FB_SHA256, 'Filebrowser');
    await verifySha256(ctx, `${FB_BASE}/filebrowser_${FB_VERSION}_checksums.txt`, FB_ASSET, dl.sha256);
    ctx.setStage('extract', 'Mengekstrak Filebrowser');
    const n = extractTarGzOne(fs.readFileSync(tarball), dir, 'filebrowser');
    if (!n) throw new Error('Program filebrowser tidak ditemukan dalam arsip rilis');
    fs.chmodSync(bin, 0o755);
    try { fs.unlinkSync(tarball); } catch { /* abaikan */ }
    ctx.setStage('init', 'Menyiapkan database dan akun admin');
    await runCmd(ctx, [bin, '-d', db, 'config', 'init']);
    // JUJUR: CLI Filebrowser v2.63 hanya menerima password `users add`
    // sebagai argv (tidak ada jalur stdin/env yang sah), jadi password
    // admin sesaat terlihat di daftar proses selama perintah ini.
    // Log tetap tersensor (redact); aplikasi lain di HP yang sama
    // adalah batas risikonya.
    ctx.log('Catatan: CLI Filebrowser hanya menerima password admin sebagai argumen perintah, jadi password sesaat terlihat di daftar proses selama pembuatan akun.');
    await runCmd(ctx, [bin, '-d', db, 'users', 'add', 'admin', adminPassword, '--perm.admin']);
    const sd = getStartDef('filebrowser');
    ensureProcessRegistered('filebrowser', sd.command, sd.cwd);
    ctx.log('Filebrowser terpasang. Ketuk Start, lalu masuk sebagai "admin" dengan password yang baru dibuat.');
  }

  // ================= RESEP: SYNCTHING =================
  async function installSyncthing(ctx) {
    ctx.setStage('pkg', 'Memasang paket Syncthing');
    await runCmd(ctx, ['pkg', 'install', '-y', 'syncthing']);
    ctx.setStage('verify', 'Memeriksa program Syncthing');
    const bin = which('syncthing');
    if (!bin) throw new Error('Program syncthing tidak ditemukan setelah pemasangan paket');
    await runCmd(ctx, [bin, '--version']);
    fs.mkdirSync(path.join(ctx.dir, 'home'), { recursive: true });
    const sd = getStartDef('syncthing');
    ensureProcessRegistered('syncthing', sd.command, sd.cwd);
    ctx.log('Syncthing terpasang. Hubungkan perangkat lain dari halaman Syncthing.');
  }

  // ================= RESEP: NEXTCLOUD (3 tahap) =================
  function ncDbpass(ctx, create) {
    const f = path.join(ctx.dir, 'dbpass');
    if (fs.existsSync(f)) {
      const v = fs.readFileSync(f, 'utf8').trim();
      if (v && !ctx.secrets.includes(v)) ctx.secrets.push(v);
      return v;
    }
    if (!create) return null;
    const v = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(f, v, { mode: 0o600 });
    ctx.secrets.push(v);
    ctx.log('Password database Nextcloud dibuat acak dan tidak ditampilkan.');
    return v;
  }
  function ncPgCtl(ctx) {
    const p = which('pg_ctl');
    if (!p) throw new Error('Program pg_ctl tidak ditemukan — jalankan Tahap 1 dulu');
    return p;
  }
  async function ncPgStart(ctx) {
    const pgCtl = ncPgCtl(ctx);
    // listen_addresses='' (v0.11.1, audit temuan 2): PostgreSQL TIDAK
    // membuka listener TCP sama sekali — satu-satunya jalur adalah socket
    // unix di folder app ini. Tanpa ini, app Android lain di HP yang sama
    // bisa masuk lewat 127.0.0.1:5432 (auth trust) sebagai superuser.
    await runCmd(ctx, [pgCtl, '-D', path.join(ctx.dir, 'pgdata'), '-l', path.join(ctx.dir, 'pg.log'), '-o', `-k ${ctx.dir} -p ${NC_PG_PORT} -c listen_addresses=''`, '-w', 'start']);
  }
  async function ncPgStop(ctx) {
    const pgCtl = which('pg_ctl');
    if (!pgCtl) return;
    await runCmd(ctx, [pgCtl, '-D', path.join(ctx.dir, 'pgdata'), '-w', 'stop'], { allowFail: true });
  }

  async function ncStage1(ctx) {
    ctx.setStage('pkg', 'Memasang paket Termux (dapat berlangsung lama)');
    await runCmd(ctx, ['pkg', 'install', '-y', ...NC_PACKAGES]);
    ctx.setStage('verify', 'Memeriksa program Tahap 1');
    const missing = ['php', 'php-fpm', 'nginx', 'initdb', 'pg_ctl', 'psql'].filter((b) => !which(b));
    if (missing.length) throw new Error(`Program berikut tidak ditemukan setelah pemasangan paket: ${missing.join(', ')}`);
    ctx.log('Semua program Tahap 1 tersedia.');
  }

  async function ncStage2(ctx) {
    const dir = ctx.dir;
    const pgdata = path.join(dir, 'pgdata');
    const dbpass = ncDbpass(ctx, true);
    const initdb = which('initdb');
    const psql = which('psql');
    const createdb = which('createdb');
    if (!initdb || !psql || !createdb) throw new Error('Program PostgreSQL tidak ditemukan — jalankan Tahap 1 dulu');
    if (!fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
      ctx.setStage('initdb', 'Menyiapkan PostgreSQL');
      // auth=trust hanya berlaku untuk socket unix di folder app ini:
      // postgres dijalankan dengan listen_addresses='' (lihat ncPgStart
      // & start.sh), jadi tidak ada listener TCP yang bisa dicapai app
      // lain — folder app sendiri privat per-aplikasi Android.
      await runCmd(ctx, [initdb, '-D', pgdata, '-U', 'postgres', '--auth=trust', '--encoding=UTF8']);
    } else {
      ctx.log('Database PostgreSQL sudah ada.');
    }
    ctx.setStage('db', 'Membuat database Nextcloud');
    await ncPgStart(ctx);
    try {
      // SQL (berisi password DB) lewat stdin psql, BUKAN argv -c:
      // tidak terlihat di daftar proses. Output tetap melewati redact().
      const sql = ncPasswordSql(dbpass);
      await runCmd(ctx, [psql, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
        { input: sql + '\n' });
      const mk = await runCmd(ctx, [createdb, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-O', 'nextcloud', 'nextcloud'], { allowFail: true });
      if (mk.code !== 0) {
        // Toleransi satu-satunya: database memang sudah ada dari percobaan sebelumnya.
        const chk = await runCmd(ctx, [psql, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-d', 'nextcloud'], { allowFail: true, input: 'SELECT 1;\n' });
        if (chk.code !== 0) throw new Error('Database Nextcloud tidak dapat dibuat atau diakses');
        ctx.log('Database Nextcloud sudah ada dan dipakai lagi.');
      }
    } finally {
      await ncPgStop(ctx);
    }
    ctx.log('Database Nextcloud siap.');
  }

  function ncNginxConf(dir, html) {
    return `# Konfigurasi nginx Nextcloud — ditulis installer KeiNode v0.11.0.
# Path absolut memang dibakukan ke folder app ini.
pid ${dir}/nginx.pid;
error_log ${dir}/nginx-error.log;
worker_processes 1;
events { worker_connections 128; }
http {
  access_log ${dir}/nginx-access.log;
  client_body_temp_path ${dir}/nginx/body;
  proxy_temp_path ${dir}/nginx/proxy;
  fastcgi_temp_path ${dir}/nginx/fastcgi;
  uwsgi_temp_path ${dir}/nginx/uwsgi;
  scgi_temp_path ${dir}/nginx/scgi;
  types {
    text/html html htm;
    text/css css;
    application/javascript js mjs;
    application/json json map;
    image/png png;
    image/jpeg jpg jpeg;
    image/gif gif;
    image/svg+xml svg;
    image/x-icon ico;
    image/webp webp;
    font/woff woff;
    font/woff2 woff2;
    text/plain txt;
    text/xml xml;
  }
  server {
    listen 127.0.0.1:${NC_PORT};
    root ${html};
    index index.php index.html;
    client_max_body_size 512M;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options SAMEORIGIN always;
    add_header Referrer-Policy no-referrer always;
    location = /robots.txt { allow all; try_files $uri =404; }
    location ^~ /.well-known { try_files $uri $uri/ =404; }
    location ~ ^/(?:build|tests|config|lib|3rdparty|templates|data)(?:/|$) { deny all; }
    location ~ ^/(?:\\.|autotest|occ|issue|indie|db_|console) { deny all; }
    location ~ \\.php(?:$|/) {
      fastcgi_split_path_info ^(.+\\.php)(/.+)$;
      fastcgi_pass unix:${dir}/php-fpm.sock;
      fastcgi_index index.php;
      fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
      fastcgi_param PATH_INFO $fastcgi_path_info;
      fastcgi_param QUERY_STRING $query_string;
      fastcgi_param REQUEST_METHOD $request_method;
      fastcgi_param CONTENT_TYPE $content_type;
      fastcgi_param CONTENT_LENGTH $content_length;
      fastcgi_param REQUEST_URI $request_uri;
      fastcgi_param DOCUMENT_URI $document_uri;
      fastcgi_param DOCUMENT_ROOT $document_root;
      fastcgi_param SERVER_PROTOCOL $server_protocol;
      fastcgi_param GATEWAY_INTERFACE CGI/1.1;
      fastcgi_param SERVER_SOFTWARE nginx;
      fastcgi_param REMOTE_ADDR $remote_addr;
      fastcgi_param REMOTE_PORT $remote_port;
      fastcgi_param SERVER_ADDR $server_addr;
      fastcgi_param SERVER_PORT $server_port;
      fastcgi_param SERVER_NAME $server_name;
      fastcgi_param HTTPS $https;
      fastcgi_param modHeadersAvailable true;
      fastcgi_param front_controller_active true;
      fastcgi_read_timeout 300;
    }
    location / { try_files $uri $uri/ /index.php$request_uri; }
  }
}
`;
  }

  function ncFpmConf(dir) {
    return `; Konfigurasi php-fpm Nextcloud — ditulis installer KeiNode v0.11.0.
[global]
pid = ${dir}/fpm/php-fpm.pid
error_log = ${dir}/fpm/php-fpm.log
daemonize = yes
[www]
listen = ${dir}/php-fpm.sock
listen.mode = 0660
pm = ondemand
pm.max_children = 8
pm.process_idle_timeout = 10s
request_terminate_timeout = 300s
catch_workers_output = yes
php_admin_value[memory_limit] = 512M
php_admin_value[upload_tmp_dir] = ${dir}/tmp
php_admin_value[sys_temp_dir] = ${dir}/tmp
env[TMPDIR] = ${dir}/tmp
`;
  }

  function ncStartScript() {
    return `#!/bin/sh
# Wrapper Nextcloud untuk KeiNode — ditulis installer v0.11.0.
# SATU proses yang terdaftar di process manager KeiNode; menyalakan
# PostgreSQL + php-fpm + nginx, dan mematikan ketiganya saat proses ini
# dihentikan (trap cleanup menerima SIGTERM dari KeiNode).
APP="$(cd "$(dirname "$0")" && pwd)"
PGDATA="$APP/pgdata"
mkdir -p "$APP/fpm" "$APP/nginx" "$APP/tmp"
cleanup() {
  if [ -f "$APP/nginx.pid" ]; then kill "$(cat "$APP/nginx.pid")" 2>/dev/null; fi
  if [ -f "$APP/fpm/php-fpm.pid" ]; then kill "$(cat "$APP/fpm/php-fpm.pid")" 2>/dev/null; fi
  pg_ctl -D "$PGDATA" -w stop >/dev/null 2>&1
}
trap cleanup EXIT TERM INT
pg_ctl -D "$PGDATA" -l "$APP/pg.log" -o "-k $APP -p ${NC_PG_PORT} -c listen_addresses=''" -w start || exit 1
php-fpm --fpm-config "$APP/php-fpm.conf" --prefix "$APP/fpm" || { cleanup; exit 1; }
nginx -c "$APP/nginx.conf" -p "$APP/nginx" -g 'daemon off;' &
wait $!
`;
  }

  async function ncStage3(ctx, adminPassword) {
    const dir = ctx.dir;
    const html = path.join(dir, 'html');
    const pgdata = path.join(dir, 'pgdata');
    const dbpass = ncDbpass(ctx, false);
    if (!dbpass || !fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
      throw new Error('Tahap 2 belum selesai — jalankan Tahap 2 dulu');
    }
    const php = which('php');
    if (!php) throw new Error('Program php tidak ditemukan — jalankan Tahap 1 dulu');
    const zipPath = path.join(dir, NC_ZIP);
    if (!fs.existsSync(path.join(html, 'occ'))) {
      ctx.setStage('download', `Mengunduh Nextcloud ${NC_VERSION}`);
      const dl = await download(ctx, NC_URL, zipPath, { maxBytes: 512 * 1024 * 1024 });
      verifyPinnedSha256(ctx, dl.sha256, NC_SHA256, 'Nextcloud');
      await verifySha256(ctx, NC_URL + '.sha256', NC_ZIP, dl.sha256);
      ctx.setStage('extract', 'Mengekstrak Nextcloud');
      const buf = fs.readFileSync(zipPath);
      const n = extractZip(buf, html, { stripFirstSegment: true });
      ctx.log(`Ekstrak selesai: ${n} berkas tertulis.`);
      try { fs.unlinkSync(zipPath); } catch { /* abaikan */ }
      if (!fs.existsSync(path.join(html, 'occ'))) throw new Error('Program occ tidak ditemukan dalam arsip Nextcloud');
    } else {
      ctx.log('Nextcloud sudah diekstrak.');
    }
    ctx.setStage('config', 'Menulis konfigurasi Nextcloud');
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'fpm'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'nginx'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nginx.conf'), ncNginxConf(dir, html));
    fs.writeFileSync(path.join(dir, 'php-fpm.conf'), ncFpmConf(dir));
    fs.writeFileSync(path.join(dir, 'start.sh'), ncStartScript(), { mode: 0o755 });
    ctx.setStage('occ', 'Memasang Nextcloud');
    const occ = path.join(html, 'occ');
    await ncPgStart(ctx);
    try {
      // --database-host menunjuk folder socket unix PostgreSQL (awalan "/"
      // = socket untuk PDO pgsql). Password TIDAK lewat argv:
      // --database-pass/--admin-pass dihilangkan, occ menanyakannya
      // lewat prompt (dokumentasi Nextcloud 35), dan prompt itu
      // dijawab lewat stdin sesuai labelnya.
      await runCmd(ctx, [php, occ, 'maintenance:install',
        '--database', 'pgsql', '--database-name', 'nextcloud',
        '--database-user', 'nextcloud',
        '--database-host', dir, '--database-port', NC_PG_PORT,
        '--admin-user', 'admin',
        '--data-dir', path.join(dir, 'data')], {
        promptAnswers: [
          { pattern: /database[^\n]*password/i, value: dbpass },
          { pattern: /admin[^\n]*password/i, value: adminPassword },
        ],
      });
      await runCmd(ctx, [php, occ, 'config:system:set', 'trusted_domains', '1', '--value=127.0.0.1:8081']);
      await runCmd(ctx, [php, occ, 'config:system:set', 'trusted_domains', '2', '--value=localhost:8081']);
    } finally {
      await ncPgStop(ctx);
    }
    const sd = getStartDef('nextcloud');
    ensureProcessRegistered('nextcloud', sd.command, sd.cwd);
    ctx.log('Nextcloud terpasang. Ketuk Start, buka http://127.0.0.1:8081, lalu masuk sebagai "admin".');
    ctx.log('Catatan: akses dari perangkat LAN memerlukan pengaturan tambahan di Nextcloud.');
  }

  const RECIPES = { filebrowser: installFilebrowser, syncthing: installSyncthing };
  const NC_STAGES = { 1: ncStage1, 2: ncStage2, 3: ncStage3 };

  // ---------- API utama ----------
  // Panjang minimum mengikuti aturan upstream yang BENAR-BENAR ditegakkan
  // saat pembuatan user (diverifikasi): Filebrowser v2.63 menolak password
  // < 12 ("password is too short, minimum length is 12"), dan
  // password_policy bawaan Nextcloud 35 menetapkan minLength default 10.
  const PASSWORD_MIN = { filebrowser: 12, nextcloud: 10 };
  function validatePassword(pw, label, min = 8) {
    if (typeof pw !== 'string' || pw.length < min) {
      throw httpError(400, `Password admin ${label} wajib diisi, minimal ${min} karakter`);
    }
    if (pw.length > 200) throw httpError(400, `Password admin ${label} terlalu panjang (maksimal 200 karakter)`);
    if (/[\r\n]/.test(pw)) throw httpError(400, `Password admin ${label} tidak boleh mengandung baris baru`);
  }

  function startInstall(id, opts = {}) {
    const entry = installableDef(id); // 400: tak dikenal / bukan installable
    if (jobs.has(id)) throw httpError(409, `Pemasangan ${entry.name} masih berjalan — tunggu sampai selesai`);

    if (entry.install.kind === 'staged') {
      const stage = Number(opts.stage);
      if (![1, 2, 3].includes(stage)) throw httpError(400, 'Pilih Tahap 1, 2, atau 3 untuk Nextcloud');
      const stages = ncStagesOf(readStatus(id));
      if (stage > 1 && stages[stage - 1].state !== 'done') {
        throw httpError(400, `Tahap ${stage - 1} belum selesai — jalankan Tahap ${stage - 1} dulu`);
      }
      if (stage === 3) {
        if (isInstalled(id)) throw httpError(409, 'Nextcloud sudah terpasang — hapus aplikasi dulu bila ingin memasang ulang');
        validatePassword(opts.adminPassword, 'Nextcloud', PASSWORD_MIN.nextcloud);
      }
      jobs.add(id);
      const prev = readStatus(id);
      const stagesPatch = { ...(prev.stages || {}), [stage]: { state: 'running', error: null, finishedAt: null } };
      writeStatus(id, { stages: stagesPatch, startedAt: new Date().toISOString(), finishedAt: null, stage, stageLabel: `Tahap ${stage} dari 3` });
      try { fs.appendFileSync(logFile(id), `\n===== Tahap ${stage}: ${entry.install.stages[stage - 1]} (${new Date().toISOString()}) =====\n`); } catch { /* abaikan */ }
      const secrets = [];
      if (stage === 3 && opts.adminPassword) secrets.push(opts.adminPassword);
      const existingPass = path.join(appDir(id), 'dbpass');
      if (fs.existsSync(existingPass)) { const v = fs.readFileSync(existingPass, 'utf8').trim(); if (v) secrets.push(v); }
      const ctx = makeCtx(id, secrets);
      (async () => {
        try {
          await NC_STAGES[stage](ctx, opts.adminPassword);
          const st = readStatus(id);
          const sp = { ...(st.stages || {}), [stage]: { state: 'done', error: null, finishedAt: new Date().toISOString() } };
          writeStatus(id, { stages: sp, finishedAt: new Date().toISOString() });
          ctx.log(`===== Tahap ${stage} selesai =====`);
        } catch (e) {
          const st = readStatus(id);
          const sp = { ...(st.stages || {}), [stage]: { state: 'failed', error: e.message, finishedAt: new Date().toISOString() } };
          writeStatus(id, { stages: sp, finishedAt: new Date().toISOString() });
          ctx.log(`===== Tahap ${stage} gagal: ${e.message} =====`);
        } finally { jobs.delete(id); }
      })();
      return getStatus(id);
    }

    // kind download / pkg — satu job penuh.
    if (isInstalled(id)) throw httpError(409, `${entry.name} sudah terpasang — hapus aplikasi dulu bila ingin memasang ulang`);
    if (entry.install.kind === 'download') validatePassword(opts.adminPassword, entry.name, PASSWORD_MIN[id] || 8);
    jobs.add(id);
    writeStatus(id, { state: 'running', stage: 'start', stageLabel: 'Memulai…', startedAt: new Date().toISOString(), finishedAt: null, error: null });
    try { fs.writeFileSync(logFile(id), `===== Instalasi ${entry.name} (${new Date().toISOString()}) =====\n`); } catch { /* abaikan */ }
    const secrets = opts.adminPassword ? [opts.adminPassword] : [];
    const ctx = makeCtx(id, secrets);
    (async () => {
      try {
        await RECIPES[id](ctx, opts.adminPassword);
        writeStatus(id, { state: 'done', stage: 'done', stageLabel: 'Selesai', finishedAt: new Date().toISOString(), error: null });
        ctx.log('===== Pemasangan selesai =====');
      } catch (e) {
        writeStatus(id, { state: 'failed', error: e.message, finishedAt: new Date().toISOString() });
        ctx.log(`===== Pemasangan gagal: ${e.message} =====`);
      } finally { jobs.delete(id); }
    })();
    return getStatus(id);
  }

  async function uninstall(id) {
    const entry = installableDef(id);
    if (jobs.has(id)) throw httpError(409, `Pemasangan ${entry.name} masih berjalan — tunggu sampai selesai`);
    const name = processName(id);
    // v0.11.4 (audit N3): uninstall kini ASYNC dan MENUNGGU stop()
    // selesai sebelum folder app dihapus — untuk SEMUA app installable
    // (sebelumnya hanya Nextcloud yang punya mitigasi khusus, dan itu
    // pun sesudah stop fire-and-forget). Tanpa ini, folder bisa terhapus
    // di bawah proses bandel yang masih hidup (stop bisa ±5 detik), dan
    // yatimnya tak lagi bisa di-stop karena registrasi ikut terhapus.
    // stop() dirancang tidak pernah reject; catch ini pengaman saja.
    try { await processes.stop(name, { internal: true }); } catch { /* abaikan */ }
    // Nextcloud: pastikan PostgreSQL tidak tertinggal menyala bila wrapper
    // keburu mati tanpa trap (best-effort, dibatasi waktu).
    if (id === 'nextcloud') {
      const pgdata = path.join(appDir(id), 'pgdata');
      const pgCtl = which('pg_ctl');
      if (pgCtl && fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
        try { spawnSync(pgCtl, ['-D', pgdata, '-w', '-t', '10', 'stop'], { timeout: 15000 }); } catch { /* abaikan */ }
      }
    }
    try { processes.unregister(name, { internal: true }); } catch { /* abaikan */ }
    rmrfSync(appDir(id), { recursive: true, force: true });
    return { ok: true, id };
  }

  return { startInstall, getStatus, getInstallInfo, isInstalled, getStartDef, uninstall };
}
module.exports = { createInstaller, runCommand, downloadToFile, _extractTarGzOne: extractTarGzOne, FB_SHA256, NC_SHA256, FB_VERSION, NC_VERSION, _ncPasswordSql: ncPasswordSql };
