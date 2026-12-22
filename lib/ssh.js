'use strict';
// Manajer SSH server (v0.25.0): status sshd Termux, Start/Stop sebagai
// proses terkelola Panel Server (nama 'ssh-server'), dan pengelola
// ~/.ssh/authorized_keys (daftar/tambah/hapus kunci PUBLIK saja —
// kunci privat tidak pernah dibaca, ditampilkan, atau disentuh).
// sshd mendengarkan semua antarmuka pada port-nya (bawaan Termux 8022):
// siapa pun di jaringan yang sama dapat mencoba masuk, jadi UI memberi
// peringatan LAN apa adanya dan menyarankan autentikasi kunci.
const fs = require('fs');
const { tempPathFor } = require('./compat');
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
function validateKeyBlob(type, b64) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64 || '') || b64.length < 40) throw new Error('Isi kunci (base64) tidak valid');
  let blob;
  try { blob = Buffer.from(b64, 'base64'); } catch { throw new Error('Isi kunci (base64) tidak valid'); }
  if (blob.length < 4) throw new Error('Isi kunci terlalu pendek');
  const typeLen = blob.readUInt32BE(0);
  if (typeLen <= 0 || typeLen > 64 || 4 + typeLen > blob.length
    || blob.slice(4, 4 + typeLen).toString('utf8') !== type) {
    throw new Error('Isi kunci tidak cocok dengan jenisnya — salin ulang baris .pub secara utuh');
  }
  return blob;
}
function fingerprintOf(blob) {
  // Sidik jari gaya OpenSSH: SHA256:<base64 tanpa padding>.
  return 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
}

function parsePublicKey(line) {
  const raw = String(line || '').trim();
  if (!raw) throw new Error('Tempel kunci publik SSH dulu');
  if (/PRIVATE KEY/.test(raw) || raw.startsWith('-----')) {
    throw new Error('Itu kunci privat — jangan pernah ditempel. Yang dibutuhkan kunci publik (berakhiran .pub)');
  }
  if (/[\r\n]/.test(raw)) throw new Error('Tempel satu kunci publik saja dalam satu baris');
  const parts = raw.split(/\s+/);
  const type = parts[0];
  if (!KEY_TYPES.includes(type)) {
    // Baris beropsi (restrict,command="..." ssh-ed25519 ...) sah di
    // authorized_keys yang sudah ada, tetapi TIDAK diterima dari
    // tempelan panel: opsi seperti command= menjalankan perintah saat
    // kunci dipakai — itu keputusan manual di Termux, bukan tempelan.
    if (parts.length >= 3 && KEY_TYPES.includes(parts[1])) {
      throw new Error('Baris kunci beropsi (restrict/command=/from=) tidak diterima dari panel — tambahkan manual lewat Termux bila memang disengaja');
    }
    throw new Error('Jenis kunci tidak dikenal — baris harus diawali ssh-ed25519, ssh-rsa, atau ecdsa-…');
  }
  const b64 = parts[1] || '';
  const blob = validateKeyBlob(type, b64);
  const comment = parts.slice(2).join(' ').slice(0, 120);
  return { type, key: b64, comment, fingerprint: fingerprintOf(blob), options: null, line: type + ' ' + b64 + (comment ? ' ' + comment : '') };
}

// Pisahkan baris authorized_keys menjadi field-field yang menghormati
// kutip: opsi command="echo halo, dunia" memuat spasi + koma di dalam
// kutip dan tetap SATU field (format OpenSSH: opsi dipisah koma tanpa
// spasi, nilai berkutip boleh memuat spasi; \" dan \\ di-escape).
function splitKeyLineFields(raw) {
  const fields = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuote) {
      cur += ch;
      if (ch === '\\' && i + 1 < raw.length) { cur += raw[++i]; continue; }
      if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; cur += ch; continue; }
    if (ch === ' ' || ch === '\t') {
      if (cur) { fields.push(cur); cur = ''; }
      // Sesudah field kunci (blob) ditemukan, sisa baris adalah
      // komentar bebas — berhenti memecah supaya komentar utuh.
      const typeIdx = fields.findIndex((f) => KEY_TYPES.includes(f));
      if (typeIdx !== -1 && fields.length >= typeIdx + 2) {
        const rest = raw.slice(i + 1).trim();
        if (rest) fields.push(rest);
        return fields;
      }
      continue;
    }
    cur += ch;
  }
  if (inQuote) throw new Error('Kutip tidak tertutup');
  if (cur) fields.push(cur);
  return fields;
}

// Parse SATU baris authorized_keys yang SUDAH ADA di berkas, termasuk
// bentuk beropsi: '<opsi> <tipe> <base64> [komentar]' (v0.32.0,
// audit temuan 7). Sebelumnya baris beropsi tidak terparse: tidak
// tampil di daftar, duplikat blob-nya bisa ditambah lagi sebagai
// kunci polos, dan Hapus tidak pernah benar-benar menghapusnya —
// kunci yang dikira sudah dicabut tetap bisa masuk. Blob divalidasi
// persis sama seperti kunci polos; opsi dikembalikan apa adanya
// (dipotong tampilannya) supaya pemilik melihat pembatasannya.
function parseAuthorizedKeyLine(line) {
  const raw = String(line || '').trim();
  if (!raw || raw.startsWith('#')) throw new Error('Bukan baris kunci');
  if (/PRIVATE KEY/.test(raw) || raw.startsWith('-----')) throw new Error('Bukan baris kunci publik');
  const fields = splitKeyLineFields(raw);
  let options = null;
  let idx = 0;
  if (!KEY_TYPES.includes(fields[0])) {
    if (fields.length < 3 || !KEY_TYPES.includes(fields[1])) throw new Error('Jenis kunci tidak dikenal');
    options = fields[0].slice(0, 200);
    idx = 1;
  }
  const type = fields[idx];
  const b64 = fields[idx + 1] || '';
  const blob = validateKeyBlob(type, b64);
  const comment = (fields[idx + 2] || '').slice(0, 120);
  return { type, key: b64, comment, fingerprint: fingerprintOf(blob), options };
}

// Parser PasswordAuthentication efektif (temuan 28). Semantik
// OpenSSH: nilai PERTAMA yang diperoleh menang; Include diproses
// sebaris di tempatnya; blok Match membuat direktif sesudahnya
// kondisional (bukan global). Include yang tidak dapat dibaca /
// glob tanpa hasil sebelum nilai ditemukan = 'tidak diketahui',
// bukan tebakan. readFile(path) -> string|null disuntik untuk tes.
function parsePasswordAuth(mainFile, readFile, depth = 0) {
  const v = parsePasswordAuthInner(mainFile, readFile, depth);
  return v == null ? 'aktif' : v;
}
function parsePasswordAuthInner(mainFile, readFile, depth) {
  if (depth > 8) return 'tidak diketahui';
  const raw = readFile(mainFile);
  if (raw == null) return 'tidak diketahui';
  for (const line of String(raw).split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const inc = t.match(/^Include\s+(.+)$/i);
    if (inc) {
      for (const pattern of inc[1].split(/\s+/)) {
        const files = expandIncludePattern(pattern, mainFile, readFile);
        if (!files.length) return 'tidak diketahui';
        for (const f of files) {
          const v = parsePasswordAuthInner(f, readFile, depth + 1);
          if (v != null) return v;
          // Berkas include terbaca tetapi tidak menetapkan nilai:
          // lanjut ke baris berikutnya (bukan langsung menyerah),
          // kecuali berkasnya sendiri tidak terbaca.
          if (readFile(f) == null) return 'tidak diketahui';
        }
      }
      continue;
    }
    if (/^Match\b/i.test(t)) {
      // Sisanya kondisional; tanpa nilai global sebelumnya, nilai
      // efektif bergantung koneksi — jujur tidak diketahui.
      return 'tidak diketahui';
    }
    const m = t.match(/^PasswordAuthentication[\s=]+(yes|no)\b/i);
    if (m) return m[1].toLowerCase() === 'no' ? 'mati' : 'aktif';
  }
  // Tanpa direktif global: null (pemanggil teratas memakai bawaan
  // OpenSSH yes; berkas Include tanpa direktif tidak menetapkan apa pun).
  return null;
}
function expandIncludePattern(pattern, mainFile, readFile) {
  let pat = pattern.replace(/^~/, process.env.HOME || '~');
  if (!path.isAbsolute(pat)) pat = path.join(path.dirname(mainFile), pat);
  if (!/[*?]/.test(pat)) return [pat];
  const dir = path.dirname(pat);
  const base = path.basename(pat);
  const re = new RegExp('^' + base.split('').map((c) =>
    c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => re.test(n)).sort(); } catch { return []; }
  return names.map((n) => path.join(dir, n));
}

function createSsh({ homeDir, processes, getPort, setPort, panelPort = 8080, getProxyPort, getWebdavPort }) {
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

  // Status autentikasi password efektif dari sshd_config (temuan
  // 28): Include diikuti, Match = kondisional, nilai pertama menang.
  function passwordAuth() {
    const files = [];
    if (process.env.PREFIX) files.push(path.join(process.env.PREFIX, 'etc', 'ssh', 'sshd_config'));
    files.push('/data/data/com.termux/files/usr/etc/ssh/sshd_config');
    files.push(path.join(sshDir, 'sshd_config'));
    const readFile = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
    for (const f of files) {
      if (readFile(f) == null) continue;
      return parsePasswordAuth(f, readFile);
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
        const k = parseAuthorizedKeyLine(t);
        keys.push({ type: k.type, comment: k.comment, fingerprint: k.fingerprint, options: k.options });
      } catch { otherLines++; } // baris format lain: dipertahankan, tidak diutak-atik
    }
    return { keys, otherLines };
  }
  function writeKeyLines(lines) {
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(sshDir, 0o700); } catch { /* best-effort */ }
    const tmp = tempPathFor(keysFile);
    fs.writeFileSync(tmp, lines.join('\n'), { flag: 'wx', mode: 0o600 });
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
        try { drop = parseAuthorizedKeyLine(t).fingerprint === fp; } catch { drop = false; }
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
      // sshd mendengarkan SEMUA antarmuka (temuan 28) — dikatakan
      // eksplisit di status supaya UI menampilkannya mencolok.
      listenAddress: '0.0.0.0 / :: (semua antarmuka)',
      bindWarning: `SSH mendengarkan semua antarmuka jaringan di port ${port} — siapa pun di Wi-Fi/jaringan yang sama dapat mencoba masuk. Gunakan kunci publik dan password kuat, atau matikan SSH saat tidak dipakai.`,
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
    processes.start(PROCESS_NAME, { internal: true });
    return status();
  }

  async function stop() {
    const managed = processes.list().find((d) => d.name === PROCESS_NAME);
    if (!managed || managed.status !== 'running') {
      const e = new Error('SSH server dari panel ini tidak sedang berjalan (yang menjawab port mungkin dijalankan manual dari Termux)');
      e.statusCode = 409;
      throw e;
    }
    await processes.stop(PROCESS_NAME, { internal: true });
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
      webdavPort: typeof getWebdavPort === 'function' ? getWebdavPort() : undefined,
      allow: ['ssh'],
    });
    setPort(n);
    return { ok: true, port: n };
  }

  return { status, start, stop, addKey, removeKey, listKeys, setPortChecked, PROCESS_NAME };
}

module.exports = { createSsh, parsePublicKey, parseAuthorizedKeyLine, parsePasswordAuth, KEY_TYPES };
