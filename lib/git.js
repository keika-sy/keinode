'use strict';
// Manajer Git mini (v0.21.0) — baca status + Fetch + Pull fast-forward
// saja. TIDAK ada commit/push/reset/checkout dari dashboard: operasi yang
// mengubah riwayat tetap lewat terminal, sadar penuh.
//
// Keamanan:
// - execFile('git', argsTetap) tanpa shell; path pengguna hanya memilih
//   folder awal dan selalu lewat jail Pengelola Berkas (resolveSafe).
//   Akar repo dicari naik dari folder itu dan tidak pernah keluar jail.
// - Konfigurasi repo yang tidak tepercaya tidak boleh mengeksekusi
//   perintah: core.fsmonitor dan hooks dimatikan lewat -c, credential
//   helper dikosongkan, transport ext:: dilarang, prompt kredensial
//   dimatikan (GIT_TERMINAL_PROMPT=0) dan ssh dipaksa BatchMode.
// - Timeout + plafon output; pesan git dipotong sebelum sampai UI.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const MAX_CHANGED = 100;      // daftar berkas berubah yang ditampilkan
const MAX_OUTPUT = 1024 * 1024;
const STATUS_LABEL = {
  modified: 'Diubah', added: 'Baru', deleted: 'Dihapus', renamed: 'Diganti nama',
  copied: 'Disalin', untracked: 'Tak terlacak', conflict: 'Konflik', changed: 'Berubah',
};

function createGit(files) {
  const root = files.root;

  function runGit(cwd, args, timeoutMs) {
    return new Promise((resolve) => {
      execFile('git', [
        '--no-pager',
        '-c', 'core.fsmonitor=false',
        '-c', 'core.hooksPath=/dev/null',
        '-c', 'credential.helper=',
        '-c', 'protocol.ext.allow=never',
        ...args,
      ], {
        cwd, timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: '',
          SSH_ASKPASS: '',
          GIT_SSH_COMMAND: 'ssh -oBatchMode=yes',
          LC_ALL: 'C',
        },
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

  return { status, fetch, pull, _parseStatus: parseStatus, _findRepo: findRepo };
}
module.exports = { createGit };
