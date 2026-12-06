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
//   sebisa mungkin). Input pengguna TIDAK PERNAH diinterpolasi ke perintah —
//   satu-satunya input adalah password admin yang diteruskan sebagai argv
//   terpisah / nilai SQL dari password DB yang dibangkitkan sendiri (hex).
// - Password (admin & DB) TIDAK PERNAH ditulis ke install.log, install.json,
//   atau respons API: semua jalur log & pesan error melewati redact()
//   yang mengganti setiap secret yang dikenal dengan '********'.
// - Install adalah JOB async per app: UI polling GET install-status.
//   State persisten di data/apps/<id>/install.json, log di install.log.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const { extractZip } = require('./zipread');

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
function extractTarGzOne(buf, destDir, wantedName) {
  const data = zlib.gunzipSync(buf);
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
    if ((type === '0' || type === '\0') && (full === wantedName || full.endsWith('/' + wantedName))) {
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, wantedName), data.subarray(off, off + size), { mode: mode & 0o777 });
      written++;
    }
    off += Math.ceil(size / 512) * 512;
  }
  return written;
}

function createInstaller({ dataDir, catalogFile, processes, filesRoot }) {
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
    if (!entry) throw httpError(400, 'App tidak ditemukan di katalog');
    if (entry.kind !== 'installable' || !entry.install) {
      throw httpError(400, `App "${entry.name}" tidak punya installer (kind=${entry.kind})`);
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
    const tmp = statusFile(id) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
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
    try {
      const lines = fs.readFileSync(logFile(id), 'utf8').split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      return lines.slice(-n);
    } catch { return []; }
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
      try { fs.appendFileSync(logFile(id), redact(line).replace(/\r/g, '') + '\n'); } catch { /* abaikan */ }
    };
    const setStage = (stage, stageLabel) => {
      writeStatus(id, { stage, stageLabel });
      log(`--- ${stageLabel} ---`);
    };
    return { id, dir, secrets, redact, log, setStage };
  }

  // Jalankan satu perintah argv (shell:false), stream output ke log.
  // opts: { cwd, allowFail } — allowFail mengembalikan {code} alih-alih throw.
  function runCmd(ctx, argv, opts = {}) {
    return new Promise((resolve, reject) => {
      const shown = ctx.redact(argv.join(' '));
      ctx.log(`$ ${shown}`);
      let child;
      try {
        child = spawn(argv[0], argv.slice(1), { shell: false, cwd: opts.cwd || ctx.dir, env: process.env });
      } catch (e) {
        if (opts.allowFail) return resolve({ code: -1 });
        return reject(new Error(`Gagal menjalankan ${argv[0]}: ${e.message}`));
      }
      let buf = '';
      const onData = (d) => {
        buf += d.toString('utf8');
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const line of parts) ctx.log(line);
      };
      if (child.stdout) child.stdout.on('data', onData);
      if (child.stderr) child.stderr.on('data', onData);
      child.on('error', (e) => {
        if (opts.allowFail) return resolve({ code: -1 });
        reject(new Error(`Gagal menjalankan ${argv[0]}: ${e.message}`));
      });
      child.on('exit', (code, signal) => {
        if (buf) ctx.log(buf);
        if (code === 0) return resolve({ code: 0 });
        if (opts.allowFail) return resolve({ code: code == null ? -1 : code });
        reject(new Error(`Perintah gagal (exit ${code == null ? '?' : code}${signal ? ', sinyal ' + signal : ''}): ${shown}`));
      });
    });
  }

  // Unduh file (ikuti redirect — GitHub melepas ke storage) sambil
  // menghitung sha256. Mengembalikan { bytes, sha256 }.
  function download(ctx, url, dest) {
    const go = (u, left) => new Promise((resolve, reject) => {
      ctx.log(`Unduh ${u}`);
      const lib = u.startsWith('https:') ? https : http;
      const rq = lib.get(u, { headers: { 'User-Agent': 'KeiNode-Installer' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) return reject(new Error('Terlalu banyak redirect saat mengunduh'));
          return resolve(go(res.headers.location, left - 1));
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Unduh gagal: HTTP ${res.statusCode}`)); }
        const out = fs.createWriteStream(dest);
        const hash = crypto.createHash('sha256');
        let bytes = 0;
        res.on('data', (c) => { hash.update(c); bytes += c.length; });
        res.pipe(out);
        out.on('error', reject);
        out.on('finish', () => out.close(() => {
          const sha256 = hash.digest('hex');
          ctx.log(`Unduh selesai: ${bytes} byte (sha256 ${sha256})`);
          resolve({ bytes, sha256 });
        }));
      });
      rq.on('error', (e) => reject(new Error(`Unduh gagal: ${e.message}`)));
    });
    return go(url, 5);
  }

  // Ambil teks kecil (file checksum resmi) — batas 1MB.
  function fetchText(url) {
    const go = (u, left) => new Promise((resolve, reject) => {
      const lib = u.startsWith('https:') ? https : http;
      const rq = lib.get(u, { headers: { 'User-Agent': 'KeiNode-Installer' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) return reject(new Error('Terlalu banyak redirect'));
          return resolve(go(res.headers.location, left - 1));
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Unduh teks gagal: HTTP ${res.statusCode}`)); }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => { total += c.length; if (total > 1024 * 1024) { rq.destroy(new Error('Teks terlalu besar')); return; } chunks.push(c); });
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      });
      rq.on('error', reject);
    });
    return go(url, 5);
  }

  async function verifySha256(ctx, url, assetName, actualSha) {
    const text = await fetchText(url);
    let expected = null;
    for (const line of text.split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[parts.length - 1].replace(/^\*/, '') === assetName) { expected = parts[0].toLowerCase(); break; }
      // Format .sha256 Nextcloud: satu baris "<sha>  <namafile>" — baris pertama.
      if (!assetName && parts.length >= 1 && /^[0-9a-f]{64}$/i.test(parts[0])) { expected = parts[0].toLowerCase(); break; }
    }
    if (!expected) throw new Error('Checksum resmi tidak ditemukan — instalasi dihentikan demi keamanan');
    if (expected !== actualSha.toLowerCase()) {
      throw new Error(`Checksum TIDAK cocok (resmi ${expected}, terunduh ${actualSha}) — instalasi dihentikan`);
    }
    ctx.log('Checksum SHA256 cocok dengan rilis resmi.');
  }

  // Daftarkan (atau perbarui) proses app di registry — autostart &
  // watchdog MATI secara default; pemilik yang menyalakannya sendiri.
  function ensureProcessRegistered(id, command, cwd) {
    const name = processName(id);
    const existing = processes.list().find((x) => x.name === name);
    if (!existing) { processes.register({ name, command, cwd, autostart: false, watchdog: false }); return; }
    if (JSON.stringify(existing.command) !== JSON.stringify(command) || existing.cwd !== cwd) {
      processes.update({ name, command, cwd });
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
      return { command: ['syncthing', 'serve', '--home', path.join(dir, 'home'), '--gui-address', '127.0.0.1:8384', '--no-browser'], cwd: dir };
    }
    if (id === 'nextcloud') {
      return { command: ['bash', path.join(dir, 'start.sh')], cwd: dir };
    }
    return null;
  }

  // ================= RESEP: FILEBROWSER =================
  async function installFilebrowser(ctx, adminPassword) {
    const dir = ctx.dir;
    const bin = path.join(dir, 'filebrowser');
    const db = path.join(dir, 'filebrowser.db');
    const tarball = path.join(dir, FB_ASSET);
    ctx.setStage('download', `Unduh Filebrowser v${FB_VERSION} (linux-arm64)`);
    const dl = await download(ctx, `${FB_BASE}/${FB_ASSET}`, tarball);
    await verifySha256(ctx, `${FB_BASE}/filebrowser_${FB_VERSION}_checksums.txt`, FB_ASSET, dl.sha256);
    ctx.setStage('extract', 'Ekstrak binary Filebrowser');
    const n = extractTarGzOne(fs.readFileSync(tarball), dir, 'filebrowser');
    if (!n) throw new Error('Binary "filebrowser" tidak ditemukan di dalam tarball rilis');
    fs.chmodSync(bin, 0o755);
    try { fs.unlinkSync(tarball); } catch { /* abaikan */ }
    ctx.setStage('init', 'Inisialisasi database & buat user admin');
    await runCmd(ctx, [bin, '-d', db, 'config', 'init']);
    // Password diteruskan sebagai argv terpisah; TIDAK dicatat (redact).
    await runCmd(ctx, [bin, '-d', db, 'users', 'add', 'admin', adminPassword, '--perm.admin']);
    const sd = getStartDef('filebrowser');
    ensureProcessRegistered('filebrowser', sd.command, sd.cwd);
    ctx.log('Filebrowser terpasang. Jalankan dari tombol Start; login sebagai "admin" dengan password yang baru dibuat.');
  }

  // ================= RESEP: SYNCTHING =================
  async function installSyncthing(ctx) {
    ctx.setStage('pkg', 'Pasang paket syncthing (pkg install)');
    await runCmd(ctx, ['pkg', 'install', '-y', 'syncthing']);
    ctx.setStage('verify', 'Verifikasi binary syncthing');
    const bin = which('syncthing');
    if (!bin) throw new Error('Binary syncthing tidak ditemukan di PATH sesudah pkg install — paket mungkin gagal terpasang');
    await runCmd(ctx, [bin, '--version']);
    fs.mkdirSync(path.join(ctx.dir, 'home'), { recursive: true });
    const sd = getStartDef('syncthing');
    ensureProcessRegistered('syncthing', sd.command, sd.cwd);
    ctx.log('Syncthing terpasang. Pairing Device ID antar perangkat dilakukan manual di GUI Syncthing.');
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
    ctx.log('Password database Nextcloud dibangkitkan acak & disimpan di file dbpass (izin 0600) — tidak ditampilkan di mana pun.');
    return v;
  }
  function ncPgCtl(ctx) {
    const p = which('pg_ctl');
    if (!p) throw new Error('pg_ctl tidak ditemukan — jalankan Tahap 1 (paket) dulu');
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
    ctx.setStage('pkg', 'Pasang paket Termux: PHP, php-fpm, PostgreSQL, nginx (bisa lama)');
    await runCmd(ctx, ['pkg', 'install', '-y', ...NC_PACKAGES]);
    ctx.setStage('verify', 'Verifikasi binary tahap 1');
    const missing = ['php', 'php-fpm', 'nginx', 'initdb', 'pg_ctl', 'psql'].filter((b) => !which(b));
    if (missing.length) throw new Error(`Binary berikut tidak ditemukan sesudah pkg install: ${missing.join(', ')}`);
    ctx.log('Semua binary tahap 1 tersedia: php, php-fpm, nginx, initdb, pg_ctl, psql.');
  }

  async function ncStage2(ctx) {
    const dir = ctx.dir;
    const pgdata = path.join(dir, 'pgdata');
    const dbpass = ncDbpass(ctx, true);
    const initdb = which('initdb');
    const psql = which('psql');
    const createdb = which('createdb');
    if (!initdb || !psql || !createdb) throw new Error('Binary PostgreSQL (initdb/psql/createdb) tidak ditemukan — jalankan Tahap 1 dulu');
    if (!fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
      ctx.setStage('initdb', 'Inisialisasi cluster PostgreSQL');
      // auth=trust hanya berlaku untuk socket unix di folder app ini:
      // postgres dijalankan dengan listen_addresses='' (lihat ncPgStart
      // & start.sh), jadi tidak ada listener TCP yang bisa dicapai app
      // lain — folder app sendiri privat per-aplikasi Android.
      await runCmd(ctx, [initdb, '-D', pgdata, '-U', 'postgres', '--auth=trust', '--encoding=UTF8']);
    } else {
      ctx.log('Cluster PostgreSQL sudah ada — initdb dilewati.');
    }
    ctx.setStage('db', 'Buat role & database "nextcloud"');
    await ncPgStart(ctx);
    try {
      // Password DB masuk lewat SQL; seluruh argv & output melewati redact().
      const sql = `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nextcloud') THEN CREATE USER nextcloud WITH PASSWORD '${dbpass}'; ELSE ALTER USER nextcloud WITH PASSWORD '${dbpass}'; END IF; END $$;`;
      await runCmd(ctx, [psql, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
      const mk = await runCmd(ctx, [createdb, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-O', 'nextcloud', 'nextcloud'], { allowFail: true });
      if (mk.code !== 0) {
        // Toleransi satu-satunya: database memang sudah ada dari percobaan sebelumnya.
        const chk = await runCmd(ctx, [psql, '-h', dir, '-p', NC_PG_PORT, '-U', 'postgres', '-d', 'nextcloud', '-c', 'SELECT 1;'], { allowFail: true });
        if (chk.code !== 0) throw new Error('createdb gagal dan database "nextcloud" tidak bisa diakses');
        ctx.log('Database "nextcloud" sudah ada dari percobaan sebelumnya — dipakai lagi.');
      }
    } finally {
      await ncPgStop(ctx);
    }
    ctx.log('Database Nextcloud siap (PostgreSQL dimatikan lagi; akan menyala bersama app).');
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
      throw new Error('Tahap 2 (database) belum selesai — jalankan tahap 2 dulu');
    }
    const php = which('php');
    if (!php) throw new Error('Binary php tidak ditemukan — jalankan Tahap 1 dulu');
    const zipPath = path.join(dir, NC_ZIP);
    if (!fs.existsSync(path.join(html, 'occ'))) {
      ctx.setStage('download', `Unduh Nextcloud ${NC_VERSION} (arsip ±230MB)`);
      const dl = await download(ctx, NC_URL, zipPath);
      await verifySha256(ctx, NC_URL + '.sha256', null, dl.sha256);
      ctx.setStage('extract', 'Ekstrak Nextcloud');
      const buf = fs.readFileSync(zipPath);
      const n = extractZip(buf, html, { stripFirstSegment: true });
      ctx.log(`Ekstrak selesai: ${n} file tertulis.`);
      try { fs.unlinkSync(zipPath); } catch { /* abaikan */ }
      if (!fs.existsSync(path.join(html, 'occ'))) throw new Error('Hasil ekstrak tidak memuat file occ — arsip tidak seperti yang diharapkan');
    } else {
      ctx.log('Kode Nextcloud sudah terekstrak — unduh/ekstrak dilewati.');
    }
    ctx.setStage('config', 'Tulis konfigurasi nginx, php-fpm & wrapper start');
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'fpm'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'nginx'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nginx.conf'), ncNginxConf(dir, html));
    fs.writeFileSync(path.join(dir, 'php-fpm.conf'), ncFpmConf(dir));
    fs.writeFileSync(path.join(dir, 'start.sh'), ncStartScript(), { mode: 0o755 });
    ctx.setStage('occ', 'Instalasi Nextcloud (occ maintenance:install)');
    const occ = path.join(html, 'occ');
    await ncPgStart(ctx);
    try {
      // --database-host menunjuk folder socket unix PostgreSQL (awalan "/"
      // = socket untuk PDO pgsql). Password DB & admin melewati redact().
      await runCmd(ctx, [php, occ, 'maintenance:install',
        '--database', 'pgsql', '--database-name', 'nextcloud',
        '--database-user', 'nextcloud', '--database-pass', dbpass,
        '--database-host', dir, '--database-port', NC_PG_PORT,
        '--admin-user', 'admin', '--admin-pass', adminPassword,
        '--data-dir', path.join(dir, 'data')]);
      await runCmd(ctx, [php, occ, 'config:system:set', 'trusted_domains', '1', '--value=127.0.0.1:8081']);
      await runCmd(ctx, [php, occ, 'config:system:set', 'trusted_domains', '2', '--value=localhost:8081']);
    } finally {
      await ncPgStop(ctx);
    }
    const sd = getStartDef('nextcloud');
    ensureProcessRegistered('nextcloud', sd.command, sd.cwd);
    ctx.log('Nextcloud terpasang. Jalankan dari tombol Start, lalu buka http://127.0.0.1:8081 dan login sebagai "admin".');
    ctx.log('Catatan: akses dari perangkat LAN butuh tambahan trusted_domains untuk IP LAN HP (occ config:system:set trusted_domains 3 --value=<IP-LAN>:8081).');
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
    if (pw.length > 200) throw httpError(400, `Password admin ${label} terlalu panjang (maks 200)`);
  }

  function startInstall(id, opts = {}) {
    const entry = installableDef(id); // 400: tak dikenal / bukan installable
    if (jobs.has(id)) throw httpError(409, `Installer ${entry.name} sedang berjalan — tunggu sampai selesai`);

    if (entry.install.kind === 'staged') {
      const stage = Number(opts.stage);
      if (![1, 2, 3].includes(stage)) throw httpError(400, 'Nextcloud adalah installer bertahap: kirim stage 1, 2, atau 3');
      const stages = ncStagesOf(readStatus(id));
      if (stage > 1 && stages[stage - 1].state !== 'done') {
        throw httpError(400, `Tahap ${stage - 1} belum selesai — jalankan tahap ${stage - 1} dulu`);
      }
      if (stage === 3) {
        if (isInstalled(id)) throw httpError(409, 'Nextcloud sudah terpasang penuh — hapus instalan dulu bila ingin memasang ulang');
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
          ctx.log(`===== Tahap ${stage} GAGAL: ${e.message} =====`);
        } finally { jobs.delete(id); }
      })();
      return getStatus(id);
    }

    // kind download / pkg — satu job penuh.
    if (isInstalled(id)) throw httpError(409, `${entry.name} sudah terpasang — hapus instalan dulu bila ingin memasang ulang`);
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
        ctx.log('===== Instalasi selesai =====');
      } catch (e) {
        writeStatus(id, { state: 'failed', error: e.message, finishedAt: new Date().toISOString() });
        ctx.log(`===== Instalasi GAGAL: ${e.message} =====`);
      } finally { jobs.delete(id); }
    })();
    return getStatus(id);
  }

  async function uninstall(id) {
    const entry = installableDef(id);
    if (jobs.has(id)) throw httpError(409, `Installer ${entry.name} sedang berjalan — tunggu selesai dulu`);
    const name = processName(id);
    // v0.11.4 (audit N3): uninstall kini ASYNC dan MENUNGGU stop()
    // selesai sebelum folder app dihapus — untuk SEMUA app installable
    // (sebelumnya hanya Nextcloud yang punya mitigasi khusus, dan itu
    // pun sesudah stop fire-and-forget). Tanpa ini, folder bisa terhapus
    // di bawah proses bandel yang masih hidup (stop bisa ±5 detik), dan
    // yatimnya tak lagi bisa di-stop karena registrasi ikut terhapus.
    // stop() dirancang tidak pernah reject; catch ini pengaman saja.
    try { await processes.stop(name); } catch { /* abaikan */ }
    // Nextcloud: pastikan PostgreSQL tidak tertinggal menyala bila wrapper
    // keburu mati tanpa trap (best-effort, dibatasi waktu).
    if (id === 'nextcloud') {
      const pgdata = path.join(appDir(id), 'pgdata');
      const pgCtl = which('pg_ctl');
      if (pgCtl && fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
        try { spawnSync(pgCtl, ['-D', pgdata, '-w', '-t', '10', 'stop'], { timeout: 15000 }); } catch { /* abaikan */ }
      }
    }
    try { processes.unregister(name); } catch { /* abaikan */ }
    fs.rmSync(appDir(id), { recursive: true, force: true });
    return { ok: true, id };
  }

  return { startInstall, getStatus, getInstallInfo, isInstalled, getStartDef, uninstall };
}
module.exports = { createInstaller };
