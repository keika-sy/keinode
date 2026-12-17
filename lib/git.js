'use strict';
// Manajer Git mini (v0.21.0) — baca status + Fetch + Pull fast-forward
// saja. TIDAK ada commit/push/reset/checkout dari dashboard: operasi yang
// mengubah riwayat tetap lewat terminal, sadar penuh.
//
// Keamanan (diperketat v0.32.0, audit temuan 5):
// - execFile('git', argsTetap) tanpa shell; path pengguna hanya memilih
//   folder awal dan selalu lewat jail Pengelola Berkas (resolveSafe).
//   Akar repo dicari naik dari folder itu dan tidak pernah keluar jail.
// - Konfigurasi repo TIDAK DIPERCAYA. Folder repo bisa datang dari
//   arsip/clone orang lain, dan .git/config di dalamnya dapat
//   mengeksekusi perintah saat fetch/pull: filter smudge/clean saat
//   checkout, core.gitProxy/core.sshCommand saat transport, hook,
//   fsmonitor, credential helper, include.path ke berkas luar,
//   url.insteadOf yang membelokkan https ke file://, submodule
//   update command, merge/diff driver. Pertahanannya berlapis:
//   (1) -c override untuk semua kunci yang bisa ditimpa dari baris
//       perintah + env GIT_CONFIG_GLOBAL/SYSTEM=/dev/null dan
//       pembersihan env GIT_* warisan;
//   (2) pindai teks .git/config (+ config.worktree/commondir) dan
//       TOLAK fetch/pull bila ada kunci pengeksekusi perintah yang
//       tidak bisa di-netralkan wildcard (filter.*.smudge dsb) —
//       pesan jujur menyarankan terminal untuk repo seperti itu
//       (mis. Git LFS);
//   (3) gitdir/worktree (termasuk berkas gitdir worktree/submodule,
//       commondir, core.worktree, symlink .git) wajib ter-resolve
//       DI DALAM jail;
//   (4) remote fetch/pull HANYA https publik: file/ssh/git/http,
//       kredensial di URL, localhost/LAN/metadata (IP literal maupun
//       hasil resolusi DNS) ditolak. Remote lokal/LAN/ssh tetap bisa
//       lewat Terminal — panel tidak mengambil risiko itu.
// - Timeout + plafon output; pesan git dipotong sebelum sampai UI.
const fs = require('fs');
const { resolveBinary } = require('./compat');
const path = require('path');
const dns = require('dns');
const net = require('net');
const { execFile } = require('child_process');
const { classifyIp } = require('./alerts');

const MAX_CHANGED = 100;      // daftar berkas berubah yang ditampilkan
const MAX_OUTPUT = 1024 * 1024;
const STATUS_LABEL = {
  modified: 'Diubah', added: 'Baru', deleted: 'Dihapus', renamed: 'Diganti nama',
  copied: 'Disalin', untracked: 'Tak terlacak', conflict: 'Konflik', changed: 'Berubah',
};

// Kunci config yang nilainya adalah perintah / pembelok transport
// DAN tidak bisa di-netralkan dari baris perintah. Kunci yang bisa
// ditimpa mutlak (core.hooksPath, core.fsmonitor, credential.helper,
// core.gitProxy, core.askPass, core.pager, core.sshCommand lewat env)
// tidak ditolak di sini — repo sah ber-husky/LFS-helper tetap bisa
// fetch; nilainya dinetralkan -c/env di runGit.
// Dicocokkan pada bentuk ternormalisasi "section.subsection.key"
// (section+key huruf kecil, subsection apa adanya). Nilai kosong
// untuk kunci yang memang bisa dikosongkan tidak ditolak.
const DANGEROUS_CONFIG = [
  { re: /^filter\..+\.(smudge|clean|process)$/, label: 'filter smudge/clean/process' },
  { re: /^include\.path$/, label: 'include.path' },
  { re: /^includeif\..+\.path$/, label: 'includeIf.path' },
  { re: /^url\..+\.(insteadof|pushinsteadof)$/, label: 'url.insteadOf' },
  { re: /^remote\..+\.(uploadpack|receivepack|proxy)$/, label: 'remote uploadPack/proxy' },
  { re: /^uploadpack\./, label: 'uploadPack' },
  { re: /^receive\./, label: 'receive.*' },
  { re: /^protocol(\..+)?\.allow$/, label: 'protocol.allow' },
  { re: /^submodule\..+\.update$/, label: 'submodule update command' },
  { re: /^merge\..+\.driver$/, label: 'merge driver' },
  { re: /^diff\..+\.(command|textconv)$/, label: 'diff command/textconv' },
  { re: /^(http|https)(\..+)?\.proxy$/, label: 'proxy http' },
  // sslCAInfo/extraHeader/curloptResolve dapat membelokkan koneksi
  // https yang sudah divalidasi (MITM / pin DNS ke LAN) dan tidak
  // bisa di-netralkan wildcard -c.
  { re: /^https?(\..+)?\.(ssl|extraheader|curlopt|cookie)/, label: 'http ssl/header/curlopt' },
  { re: /^gpg(\..+)?\.program$/, label: 'gpg program' },
  { re: /^branch\..+\.mergeoptions$/, label: 'branch mergeOptions' },
  { re: /^core\.alternaterefscommand$/, label: 'core.alternateRefsCommand' },
  { re: /^trace2\./, label: 'trace2' },
  { re: /^extensions\.worktreeconfig$/, label: 'extensions.worktreeConfig', allowValues: ['false', ''] },
];

// Parse teks config git (INI khas git) menjadi daftar
// { key: 'section.subsection.name', value }. Cukup untuk pindai
// keamanan: section [a], [a "sub"], [a.sub] usang; kunci tanpa '='
// berarti boolean true; komentar ;/# di luar kutip dibuang; nilai
// berkutip dibuka kutipnya. Baris rusak diabaikan di sini — git
// sendiri yang akan menolaknya saat jalan.
function parseGitConfig(text) {
  const entries = [];
  let section = '';
  for (const rawLine of String(text || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const sec = line.match(/^\[([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/);
    if (sec) {
      const name = sec[1].toLowerCase();
      section = sec[2] !== undefined
        ? name + '.' + sec[2].replace(/\\(.)/g, '$1')
        : name;
      continue;
    }
    const kv = line.match(/^([A-Za-z][A-Za-z0-9-]*)\s*(?:=(.*))?$/);
    if (!kv || !section) continue;
    let value = kv[2] === undefined ? 'true' : kv[2].trim();
    // Buang komentar ekor di luar kutip.
    let inQuote = false;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === '"' && value[i - 1] !== '\\') inQuote = !inQuote;
      if (!inQuote && (value[i] === ';' || value[i] === '#')) { value = value.slice(0, i).trim(); break; }
    }
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    entries.push({ key: section + '.' + kv[1].toLowerCase(), value });
  }
  return entries;
}

function dangerousConfigEntries(entries) {
  const found = [];
  for (const e of entries) {
    for (const rule of DANGEROUS_CONFIG) {
      if (!rule.re.test(e.key)) continue;
      const v = String(e.value || '').trim().toLowerCase();
      if (rule.allowValues && rule.allowValues.includes(v)) continue;
      if (!v && rule.re.source.includes('helper')) continue; // helper kosong = reset, aman
      found.push({ key: e.key, label: rule.label });
      break;
    }
  }
  return found;
}

// Validasi satu URL remote untuk fetch/pull panel: hanya https
// publik tanpa kredensial. Mengembalikan { host } atau melempar
// Error berstatusCode 400 berpesan Indonesia.
function validateRemoteUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  const reject = (msg) => { const e = new Error(msg); e.statusCode = 400; throw e; };
  if (!text) reject('Remote Git kosong — fetch/pull dari panel butuh remote https');
  let u;
  try { u = new URL(text); } catch {
    reject('Remote Git bukan URL https (remote lokal/ssh hanya lewat Terminal) — fetch/pull dari panel ditolak');
  }
  if (u.protocol !== 'https:') {
    reject(`Remote Git ${u.protocol}// tidak diizinkan dari panel — hanya https (remote lokal/ssh/LAN lewat Terminal saja)`);
  }
  if (u.username || u.password) reject('Remote Git tidak boleh memuat kredensial di URL');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) reject('Remote Git tidak punya nama host');
  if (host === 'localhost' || /\.(localhost|local|lan|home|internal|intranet)$/.test(host) || !host.includes('.')) {
    if (!net.isIP(host)) reject('Remote Git menunjuk alamat lokal/LAN — fetch/pull dari panel ditolak');
  }
  if (net.isIP(host)) {
    const kind = classifyIp(host);
    if (kind !== 'public') reject('Remote Git menunjuk alamat lokal/LAN/metadata — fetch/pull dari panel ditolak');
  }
  return { host, url: text };
}

function createGit(files) {
  const root = files.root;
  const rootReal = (() => { try { return fs.realpathSync(root); } catch { return path.resolve(root); } })();
  const insideJail = (abs) => abs === rootReal || abs.startsWith(rootReal + path.sep);

  function gitEnv() {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('GIT_')) continue; // env warisan tidak boleh membelokkan git
      env[k] = v;
    }
    return {
      ...env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: 'false',
      SSH_ASKPASS: 'false',
      GIT_SSH_COMMAND: 'ssh -oBatchMode=yes',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_PAGER: 'cat',
      PAGER: 'cat',
      LC_ALL: 'C',
    };
  }

  function runGit(cwd, args, timeoutMs) {
    return new Promise((resolve) => {
      execFile(resolveBinary('git'), [
        '--no-pager',
        '-c', 'core.fsmonitor=false',
        '-c', 'core.hooksPath=/dev/null',
        '-c', 'credential.helper=',
        '-c', 'core.gitProxy=',
        '-c', 'core.askPass=',
        '-c', 'core.pager=cat',
        '-c', 'protocol.allow=never',
        '-c', 'protocol.https.allow=always',
        '-c', 'protocol.http.allow=never',
        '-c', 'protocol.file.allow=never',
        '-c', 'protocol.ssh.allow=never',
        '-c', 'protocol.git.allow=never',
        '-c', 'protocol.ext.allow=never',
        '-c', 'http.proxy=',
        '-c', 'https.proxy=',
        '-c', 'http.followRedirects=false',
        '-c', 'fetch.recurseSubmodules=false',
        '-c', 'submodule.recurse=false',
        '-c', 'http.sslVerify=true',
        ...args,
      ], {
        cwd, timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true,
        env: gitEnv(),
      }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return resolve({ missing: true, stdout: '', stderr: '' });
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          timedOut: !!(err && err.killed),
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      });
    });
  }

  // Akar repo = folder terdekat (naik dari folder yang dibuka) yang punya
  // .git (folder, atau berkas gitdir untuk worktree/submodule), tetap di
  // dalam jail. Folder yang dibuka boleh berkas — mulai dari induknya.
  function findRepo(userPath) {
    let abs = files.resolveSafe(userPath || '');
    try { if (!fs.statSync(abs).isDirectory()) abs = path.dirname(abs); }
    catch { const e = new Error('Lokasi tidak ditemukan'); e.statusCode = 404; throw e; }
    let cur = abs;
    for (;;) {
      if (fs.existsSync(path.join(cur, '.git'))) return cur;
      if (cur === root) return null;
      const parent = path.dirname(cur);
      if (parent === cur || (parent !== root && !parent.startsWith(root + path.sep))) return null;
      cur = parent;
    }
  }

  // Selesaikan gitdir repo ini dan pastikan seluruhnya di dalam jail:
  // .git folder (boleh symlink — target nyatanya yang dinilai), berkas
  // .git berisi "gitdir: <path>" (worktree/submodule), berkas commondir
  // di dalam gitdir, dan core.worktree dari config. Repo yang gitdir-
  // nya kabur keluar jail ditolak untuk SEMUA operasi panel.
  function resolveGitDir(repoRoot) {
    const reject = (msg) => { const e = new Error(msg); e.statusCode = 400; throw e; };
    const dotGit = path.join(repoRoot, '.git');
    let st;
    try { st = fs.statSync(dotGit); } catch { reject('Repositori Git tidak dapat dibaca'); }
    let gitDir;
    if (st.isDirectory()) {
      try { gitDir = fs.realpathSync(dotGit); } catch { reject('Repositori Git tidak dapat dibaca'); }
    } else if (st.isFile()) {
      let text = '';
      try { text = fs.readFileSync(dotGit, 'utf8'); } catch { reject('Repositori Git tidak dapat dibaca'); }
      const m = text.match(/^gitdir:\s*(.+?)\s*$/m);
      if (!m) reject('Berkas .git tidak valid');
      const target = path.isAbsolute(m[1]) ? m[1] : path.resolve(repoRoot, m[1]);
      try { gitDir = fs.realpathSync(target); } catch { reject('Folder gitdir repositori tidak ditemukan'); }
    } else {
      reject('Repositori Git tidak dapat dibaca');
    }
    if (!insideJail(gitDir)) {
      reject('Folder .git repositori ini berada di luar folder KeiNode — operasi Git dari panel ditolak');
    }
    // commondir (worktree terhubung): config bersama tinggal di sana.
    let commonDir = gitDir;
    const commonFile = path.join(gitDir, 'commondir');
    if (fs.existsSync(commonFile)) {
      let text = '';
      try { text = fs.readFileSync(commonFile, 'utf8').trim(); } catch { reject('Repositori Git tidak dapat dibaca'); }
      const target = path.isAbsolute(text) ? text : path.resolve(gitDir, text);
      try { commonDir = fs.realpathSync(target); } catch { reject('Folder gitdir bersama tidak ditemukan'); }
      if (!insideJail(commonDir)) {
        reject('Folder gitdir bersama repositori ini berada di luar folder KeiNode — operasi Git dari panel ditolak');
      }
    }
    return { gitDir, commonDir };
  }

  // Baca + pindai config repo (config utama di commondir, config
  // khusus worktree bila ada). Mengembalikan entri ternormalisasi.
  function readRepoConfig(repoRoot) {
    const { gitDir, commonDir } = resolveGitDir(repoRoot);
    const entries = [];
    for (const file of [path.join(commonDir, 'config'), path.join(gitDir, 'config.worktree')]) {
      let text = null;
      try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
      if (text !== null) entries.push(...parseGitConfig(text));
    }
    // core.worktree yang menunjuk keluar jail = pohon kerja di luar
    // kendali panel; checkout pull bisa menulis ke sana.
    for (const e of entries) {
      if (e.key === 'core.worktree' && e.value) {
        const target = path.isAbsolute(e.value) ? e.value : path.resolve(repoRoot, e.value);
        let real = target;
        try { real = fs.realpathSync(target); } catch { /* belum ada: nilai path mentahnya */ }
        if (!insideJail(real)) {
          const err = new Error('core.worktree repositori ini berada di luar folder KeiNode — operasi Git dari panel ditolak');
          err.statusCode = 400;
          throw err;
        }
      }
      if (e.key === 'core.bare' && /^(true|yes|on|1)$/i.test(String(e.value).trim())) {
        const err = new Error('Repositori bare tidak punya pohon kerja — operasi Git dari panel ditolak');
        err.statusCode = 400;
        throw err;
      }
    }
    return entries;
  }

  // Gerbang fetch/pull: config pengeksekusi perintah + remote https
  // publik. DNS nama host diperiksa juga (semua hasil wajib publik) —
  // git me-resolve ulang saat menyambung, jadi ini bukan pinning
  // anti-rebinding penuh, tetapi menutup remote LAN yang terang-terangan.
  async function assertFetchPullSafe(repoRoot) {
    const entries = readRepoConfig(repoRoot);
    const dangerous = dangerousConfigEntries(entries);
    if (dangerous.length) {
      const err = new Error(
        'Fetch/pull ditolak — konfigurasi repo memuat perintah yang akan dijalankan git ('
        + dangerous.map((d) => d.key).join(', ')
        + '). Panel tidak menjalankan perintah dari konfigurasi repo; gunakan Terminal bila repo ini memang kamu percaya (mis. Git LFS).');
      err.statusCode = 400;
      throw err;
    }
    const remotes = entries.filter((e) => /^remote\..+\.url$/.test(e.key));
    if (!remotes.length) {
      const err = new Error('Repo ini tidak punya remote https — fetch/pull dari panel ditolak');
      err.statusCode = 400;
      throw err;
    }
    for (const remote of remotes) {
      const { host } = validateRemoteUrl(remote.value);
      if (!net.isIP(host)) {
        let addresses;
        try {
          addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
        } catch {
          const err = new Error('Nama host remote Git tidak dapat ditemukan (DNS gagal) — fetch/pull dibatalkan');
          err.statusCode = 400;
          throw err;
        }
        if (!addresses.length || addresses.some((a) => classifyIp(a.address) !== 'public')) {
          const err = new Error('Remote Git ter-resolve ke alamat lokal/LAN/metadata — fetch/pull dari panel ditolak');
          err.statusCode = 400;
          throw err;
        }
      }
    }
    // Branch yang upstream-nya remote lokal ('.') juga bukan https.
    for (const e of entries) {
      if (/^branch\..+\.remote$/.test(e.key) && e.value === '.') {
        const err = new Error('Upstream branch ini repo lokal sendiri — pull dari panel hanya untuk remote https');
        err.statusCode = 400;
        throw err;
      }
    }
  }

  function humanize(xy) {
    if (xy === '??') return STATUS_LABEL.untracked;
    if (xy.includes('U') || xy === 'AA' || xy === 'DD') return STATUS_LABEL.conflict;
    const c = xy.replace(/ /g, '')[0] || '';
    return {
      M: STATUS_LABEL.modified, A: STATUS_LABEL.added, D: STATUS_LABEL.deleted,
      R: STATUS_LABEL.renamed, C: STATUS_LABEL.copied, T: STATUS_LABEL.changed,
    }[c] || STATUS_LABEL.changed;
  }

  function parseStatus(stdout) {
    const lines = stdout.split('\n').filter((l) => l.length > 0);
    let branch = null, upstream = null, ahead = null, behind = null, detached = false;
    const changed = [];
    for (const line of lines) {
      if (line.startsWith('## ')) {
        const rest = line.slice(3);
        if (rest.startsWith('HEAD (no branch)') || rest.startsWith('No commits yet on ')) {
          detached = rest.startsWith('HEAD');
          branch = detached ? null : rest.replace('No commits yet on ', '');
          continue;
        }
        const m = rest.match(/^([^.[]+?)(?:\.\.\.([^ []+))?(?: \[(.+)\])?$/);
        if (m) {
          branch = m[1];
          upstream = m[2] || null;
          if (m[3]) {
            const a = m[3].match(/ahead (\d+)/); if (a) ahead = Number(a[1]);
            const b = m[3].match(/behind (\d+)/); if (b) behind = Number(b[1]);
            if (m[3].includes('gone')) upstream = null;
          } else if (upstream) { ahead = 0; behind = 0; }
        } else branch = rest;
        continue;
      }
      const xy = line.slice(0, 2);
      let file = line.slice(3);
      if (file.includes(' -> ')) file = file.split(' -> ').pop();
      // Path berkarakter khusus dikutip git (C-style); tampilkan apa adanya
      // tanpa kutip luar — cukup untuk daftar status.
      if (file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1);
      changed.push({ path: file, code: xy, label: humanize(xy) });
    }
    return { branch, upstream, ahead, behind, detached, changed };
  }

  async function status(userPath) {
    const repoRoot = findRepo(userPath);
    if (!repoRoot) return { repo: false };
    // Gitdir kabur keluar jail ditolak bahkan untuk status: git status
    // membaca index/config dari sana dan fsmonitor sudah dimatikan,
    // tetapi panel tidak mengoperasikan repo di luar jail sama sekali.
    resolveGitDir(repoRoot);
    const rel = path.relative(root, repoRoot);
    const st = await runGit(repoRoot, ['status', '--porcelain=v1', '-b', '--untracked-files=normal'], 15000);
    if (st.missing) return { repo: true, available: false, root: rel };
    if (st.code !== 0) {
      const e = new Error('Status Git tidak dapat dibaca' + (st.timedOut ? ' (waktu habis)' : ''));
      e.statusCode = 400;
      throw e;
    }
    const parsed = parseStatus(st.stdout);
    let lastCommit = null;
    const log = await runGit(repoRoot, ['log', '-1', '--format=%h%x1f%s%x1f%ct'], 15000);
    if (!log.missing && log.code === 0 && log.stdout.trim()) {
      const [hash, subject, ct] = log.stdout.trim().split('\x1f');
      lastCommit = { hash, subject: subject || '', at: Number(ct) * 1000 || null };
    }
    return {
      repo: true,
      available: true,
      root: rel,
      branch: parsed.branch,
      detached: parsed.detached,
      upstream: parsed.upstream,
      ahead: parsed.ahead,
      behind: parsed.behind,
      clean: parsed.changed.length === 0,
      changedCount: parsed.changed.length,
      changed: parsed.changed.slice(0, MAX_CHANGED),
      changedTruncated: parsed.changed.length > MAX_CHANGED,
      lastCommit,
    };
  }

  function trimOutput(text, max = 2000) {
    const clean = String(text || '').trim();
    return clean.length > max ? clean.slice(-max) : clean;
  }

  async function requireRepo(userPath) {
    const repoRoot = findRepo(userPath);
    if (!repoRoot) { const e = new Error('Folder ini bukan repositori Git'); e.statusCode = 404; throw e; }
    return repoRoot;
  }

  async function fetch(userPath) {
    const repoRoot = await requireRepo(userPath);
    await assertFetchPullSafe(repoRoot);
    const r = await runGit(repoRoot, ['fetch'], 60000);
    if (r.missing) { const e = new Error('Git tidak terpasang di Termux (pkg install git)'); e.statusCode = 400; throw e; }
    if (r.code !== 0) {
      const e = new Error(r.timedOut ? 'Fetch kehabisan waktu' : 'Fetch gagal — periksa jaringan dan remote');
      e.statusCode = 400;
      e.detail = trimOutput(r.stderr, 500);
      throw e;
    }
    return { ok: true, output: trimOutput(r.stderr || r.stdout) || 'Sudah terbaru dari remote.', status: await status(userPath) };
  }

  // Pull HANYA fast-forward, dan hanya dari pohon kerja bersih dengan
  // upstream: diverged/kotor ditolak jujur, tidak pernah merge paksa.
  async function pull(userPath) {
    const repoRoot = await requireRepo(userPath);
    const before = await status(userPath);
    if (!before.available) { const e = new Error('Git tidak terpasang di Termux (pkg install git)'); e.statusCode = 400; throw e; }
    if (!before.clean) {
      const e = new Error(`Pull ditolak — ada ${before.changedCount} berkas berubah. Simpan/commit atau bersihkan dulu lewat terminal.`);
      e.statusCode = 409;
      throw e;
    }
    if (!before.upstream) {
      const e = new Error('Pull ditolak — branch ini tidak punya upstream.');
      e.statusCode = 409;
      throw e;
    }
    await assertFetchPullSafe(repoRoot);
    const r = await runGit(repoRoot, ['pull', '--ff-only'], 60000);
    if (r.missing) { const e = new Error('Git tidak terpasang di Termux (pkg install git)'); e.statusCode = 400; throw e; }
    if (r.code !== 0) {
      const diverged = /not possible to fast-forward|diverged|non-fast-forward/i.test(r.stderr + r.stdout);
      const e = new Error(r.timedOut
        ? 'Pull kehabisan waktu'
        : diverged
          ? 'Pull ditolak — branch lokal dan remote berpisah (diverged); selesaikan lewat terminal.'
          : 'Pull gagal — periksa jaringan dan remote');
      e.statusCode = diverged ? 409 : 400;
      e.detail = trimOutput(r.stderr || r.stdout, 500);
      throw e;
    }
    return { ok: true, output: trimOutput(r.stdout || r.stderr) || 'Sudah terbaru.', status: await status(userPath) };
  }

  return { status, fetch, pull, _parseStatus: parseStatus, _findRepo: findRepo, _assertFetchPullSafe: assertFetchPullSafe };
}
module.exports = { createGit, parseGitConfig, dangerousConfigEntries, validateRemoteUrl };
