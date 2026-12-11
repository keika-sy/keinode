'use strict';
// Manajer SSH server (v0.25.0): status sshd Termux, Start/Stop sebagai
// proses terkelola Panel Server (nama 'ssh-server'), dan pengelola
// ~/.ssh/authorized_keys (daftar/tambah/hapus kunci PUBLIK saja —
// kunci privat tidak pernah dibaca, ditampilkan, atau disentuh).
// sshd mendengarkan semua antarmuka pada port-nya (bawaan Termux 8022):
// siapa pun di jaringan yang sama dapat mencoba masuk, jadi UI memberi
// peringatan LAN apa adanya dan menyarankan autentikasi kunci.
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { assertPortNotReserved } = require('./ports');

const KEY_TYPES = [
  'ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521', 'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com', 'ssh-dss',
];
const PROCESS_NAME = 'ssh-server';

// Parse + validasi satu baris kunci publik OpenSSH:
// '<tipe> <base64> [komentar]'. Blob base64 harus benar-benar berisi
// string tipe yang sama di awal (format wire SSH: uint32 panjang +
// byte tipe) — ini menolak tempelan acak yang kebetulan base64.
// Kunci privat (-----BEGIN...) ditolak eksplisit.
function parsePublicKey(line) {
  const raw = String(line || '').trim();
  if (!raw) throw new Error('Tempel kunci publik SSH dulu');
  if (/PRIVATE KEY/.test(raw) || raw.startsWith('-----')) {
    throw new Error('Itu kunci privat — jangan pernah ditempel. Yang dibutuhkan kunci publik (berakhiran .pub)');
  }
  if (/[\r\n]/.test(raw)) throw new Error('Tempel satu kunci publik saja dalam satu baris');
  const parts = raw.split(/\s+/);
  const type = parts[0];
  if (!KEY_TYPES.includes(type)) throw new Error('Jenis kunci tidak dikenal — baris harus diawali ssh-ed25519, ssh-rsa, atau ecdsa-…');
  const b64 = parts[1] || '';
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length < 40) throw new Error('Isi kunci (base64) tidak valid');
  let blob;
  try { blob = Buffer.from(b64, 'base64'); } catch { throw new Error('Isi kunci (base64) tidak valid'); }
  if (blob.length < 4) throw new Error('Isi kunci terlalu pendek');
  const typeLen = blob.readUInt32BE(0);
  if (typeLen <= 0 || typeLen > 64 || 4 + typeLen > blob.length
    || blob.slice(4, 4 + typeLen).toString('utf8') !== type) {
    throw new Error('Isi kunci tidak cocok dengan jenisnya — salin ulang baris .pub secara utuh');
  }
  const comment = parts.slice(2).join(' ').slice(0, 120);
  // Sidik jari gaya OpenSSH: SHA256:<base64 tanpa padding>.
  const fingerprint = 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  return { type, key: b64, comment, fingerprint, line: type + ' ' + b64 + (comment ? ' ' + comment : '') };
}

function createSsh({ homeDir, processes, getPort, setPort, panelPort = 8080, getProxyPort }) {
  const sshDir = path.join(homeDir, '.ssh');
  const keysFile = path.join(sshDir, 'authorized_keys');

  function findSshd() {
    const candidates = [];
    if (process.env.PREFIX) candidates.push(path.join(process.env.PREFIX, 'bin', 'sshd'));
    candidates.push('/data/data/com.termux/files/usr/bin/sshd');
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (dir) candidates.push(path.join(dir, 'sshd'));
    }
    for (const c of candidates) {
      try { fs.accessSync(c, fs.constants.X_OK); return c; } catch { /* lanjut */ }
    }
    return null;
  }

  // Kunci host: Termux menyimpannya di $PREFIX/etc/ssh, OpenSSH umum di
  // ~/.ssh. Tanpa kunci host sshd menolak jalan — dilaporkan jujur.
  function hostKeysPresent() {
    const dirs = [sshDir];
    if (process.env.PREFIX) dirs.push(path.join(process.env.PREFIX, 'etc', 'ssh'));
    dirs.push('/data/data/com.termux/files/usr/etc/ssh');
    for (const d of dirs) {
      try {
        if (fs.readdirSync(d).some((n) => /^ssh_host_.+_key$/.test(n))) return true;
      } catch { /* folder tidak ada */ }
    }
    return false;
  }

  // Status autentikasi password dari sshd_config bila terbaca. Baris
  // terakhir yang tidak dikomentari yang menang (semantik OpenSSH
  // sebenarnya yang pertama — untuk laporan jujur cukup sebutkan nilai
  // yang ditemukan; 'tidak diketahui' bila tidak ada/tidak terbaca).
  function passwordAuth() {
    const files = [];
    if (process.env.PREFIX) files.push(path.join(process.env.PREFIX, 'etc', 'ssh', 'sshd_config'));
    files.push('/data/data/com.termux/files/usr/etc/ssh/sshd_config');
    files.push(path.join(sshDir, 'sshd_config'));
    for (const f of files) {
      let raw;
      try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
      let value = null;
      for (const line of raw.split('\n')) {
        const m = line.match(/^\s*PasswordAuthentication\s+(yes|no)\b/i);
        if (m) { value = m[1].toLowerCase(); break; }
      }
      return value === 'no' ? 'mati' : value === 'yes' ? 'aktif' : 'tidak diketahui';
    }
    return 'tidak diketahui';
  }

  // Probe port: sambung TCP loopback, baca banner 'SSH-'. Ini membuktikan
  // ada sshd yang menjawab di port itu, siapa pun yang menjalankannya
  // (panel ini atau manual dari Termux).
  function probePort(port) {
    return new Promise((resolve) => {
      const sock = net.connect({ host: '127.0.0.1', port });
      let done = false;
      const finish = (v) => { if (!done) { done = true; try { sock.destroy(); } catch { /* abaikan */ } resolve(v); } };
      sock.setTimeout(1500, () => finish(false));
      sock.on('error', () => finish(false));
      sock.on('data', (d) => finish(String(d).startsWith('SSH-')));
      sock.on('connect', () => { /* tunggu banner */ });
    });
  }

  function readKeyLines() {
    try { return fs.readFileSync(keysFile, 'utf8').split('\n'); }
    catch { return []; }
  }
  function listKeys() {
    const keys = [];
    let otherLines = 0;
    for (const line of readKeyLines()) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      try {
        const k = parsePublicKey(t);
        keys.push({ type: k.type, comment: k.comment, fingerprint: k.fingerprint });
      } catch { otherLines++; } // baris beropsi/format lain: dipertahankan, tidak diutak-atik
    }
    return { keys, otherLines };
  }
  function writeKeyLines(lines) {
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(sshDir, 0o700); } catch { /* best-effort */ }
    const tmp = keysFile + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, lines.join('\n'), { mode: 0o600 });
    fs.renameSync(tmp, keysFile);
    try { fs.chmodSync(keysFile, 0o600); } catch { /* best-effort */ }
  }
  function addKey(line) {
    const parsed = parsePublicKey(line);
    const { keys } = listKeys();
    if (keys.some((k) => k.fingerprint === parsed.fingerprint)) {
      const e = new Error('Kunci itu sudah ada di authorized_keys');
      e.statusCode = 409;
      throw e;
    }
    const lines = readKeyLines().filter((l, i, a) => !(i === a.length - 1 && l === ''));
    lines.push(parsed.line, '');
    writeKeyLines(lines);
    return { ok: true, key: { type: parsed.type, comment: parsed.comment, fingerprint: parsed.fingerprint } };
  }
  function removeKey(fingerprint) {
    const fp = String(fingerprint || '');
    if (!/^SHA256:[A-Za-z0-9+/]+$/.test(fp)) throw new Error('Sidik jari kunci tidak valid');
    let removed = 0;
    const kept = [];
    for (const line of readKeyLines()) {
      const t = line.trim();
      let drop = false;
      if (t && !t.startsWith('#')) {
        try { drop = parsePublicKey(t).fingerprint === fp; } catch { drop = false; }
      }
      if (drop) removed++;
      else kept.push(line);
    }
    if (!removed) {
      const e = new Error('Kunci dengan sidik jari itu tidak ditemukan');
      e.statusCode = 404;
      throw e;
    }
    writeKeyLines(kept);
    return { ok: true, removed };
  }

  async function status() {
    const port = getPort();
    const sshdPath = findSshd();
    const managed = processes.list().find((d) => d.name === PROCESS_NAME) || null;
    const answering = await probePort(port);
    return {
      installed: !!sshdPath,
      sshdPath,
      port,
      running: answering,
      managed: !!managed,
      managedStatus: managed ? managed.status : null,
      hostKeys: hostKeysPresent(),
      passwordAuth: passwordAuth(),
      username: (() => { try { return require('os').userInfo().username; } catch { return null; } })(),
      ...listKeys(),
    };
  }

  async function start() {
    const sshdPath = findSshd();
    if (!sshdPath) {
      const e = new Error('sshd belum terpasang — pasang dari Termux: pkg install openssh');
      e.statusCode = 409;
      throw e;
    }
    if (!hostKeysPresent()) {
      const e = new Error('Kunci host SSH belum ada — buat sekali dari Termux: ssh-keygen -A, lalu coba lagi');
      e.statusCode = 409;
      throw e;
    }
    const port = getPort();
    if (await probePort(port)) {
      const e = new Error(`Sudah ada SSH server yang menjawab di port ${port}`);
      e.statusCode = 409;
      throw e;
    }
    const command = [sshdPath, '-D', '-p', String(port)];
    const existing = processes.list().find((d) => d.name === PROCESS_NAME);
    if (existing) processes.update({ name: PROCESS_NAME, command, cwd: homeDir }, { internal: true });
    else processes.register({ name: PROCESS_NAME, command, cwd: homeDir, autostart: false, watchdog: false }, { internal: true });
    processes.start(PROCESS_NAME);
    return status();
  }

  async function stop() {
    const managed = processes.list().find((d) => d.name === PROCESS_NAME);
    if (!managed || managed.status !== 'running') {
      const e = new Error('SSH server dari panel ini tidak sedang berjalan (yang menjawab port mungkin dijalankan manual dari Termux)');
      e.statusCode = 409;
      throw e;
    }
    await processes.stop(PROCESS_NAME);
    return status();
  }

  function setPortChecked(port) {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      throw new Error('Port SSH harus bilangan 1024–65535 (port di bawah 1024 tidak tersedia tanpa root)');
    }
    // 8022 (port SSH sendiri) tetap sah; panel/proxy/database/
    // aplikasi KeiNode tidak boleh diambil SSH.
    assertPortNotReserved(n, {
      panelPort,
      proxyPort: typeof getProxyPort === 'function' ? getProxyPort() : undefined,
      allow: ['ssh'],
    });
    setPort(n);
    return { ok: true, port: n };
  }

  return { status, start, stop, addKey, removeKey, listKeys, setPortChecked, PROCESS_NAME };
}

module.exports = { createSsh, parsePublicKey, KEY_TYPES };
