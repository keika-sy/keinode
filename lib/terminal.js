'use strict';
// Terminal interaktif KeiNode — WebSocket server ditulis dari nol pakai Node builtins.
// Protokol: RFC 6455 secukupnya — handshake SHA1+base64, frame text (termasuk fragmentasi
// sederhana), ping/pong, close. Frame dari klien WAJIB masked (sesuai RFC) dan di-unmask di sini.
// Shell: diutamakan PTY lewat perintah `script` (util-linux, tersedia di Termux & Linux);
// kalau tidak ada, fallback spawn shell langsung dengan pipe (mode non-PTY — aplikasi
// full-screen seperti vim/top tidak dijamin tampil benar di mode itu).
//
// Protokol pesan klien -> server (satu frame text WebSocket per pesan):
//   - String biasa            = input mentah untuk shell (diteruskan apa adanya).
//   - {"type":"resize","cols":N,"rows":N}
//                             = pesan kontrol: ubah ukuran terminal (PTY di-resize
//                               beneran lewat `stty -F /dev/pts/N`; mode pipe cukup
//                               dicatat — tidak ada tty untuk di-resize).
//   - {"type":"input","data":"..."} = bentuk eksplisit dari input mentah (setara string biasa).
// String yang kebetulan diawali '{' tapi bukan JSON kontrol yang valid tetap
// diteruskan sebagai input mentah — mengetik '{' di shell harus tetap sampai.
// Frontend (xterm.js) mengirim resize JSON; output shell -> klien selalu text mentah.
const crypto = require('crypto');
const { resolveBinary } = require('./compat');
const { StringDecoder } = require('string_decoder');
const PKG = require('../package.json');
const fs = require('fs');
const { spawn, spawnSync, execFile } = require('child_process');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// Plafon satu pesan WebSocket utuh (termasuk hasil fragmentasi).
// Input terminal sah jauh di bawah ini; melewatinya = tutup 1009.
const MAX_MESSAGE_BYTES = 1024 * 1024;
// Batas waktu sesi DIHAPUS atas keputusan pemilik (v0.8.3): sesi terminal
// hidup sampai diputuskan sendiri / shell berakhir / server restart.

// ---------- Frame WebSocket ----------
class WsConnection {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentsBytes = 0;
    this.fragmentOpen = false;
    this.closed = false;
    this.onMessage = null; // (text: string) => void
    this.onClose = null;   // () => void
    socket.on('data', (d) => this.feed(d));
    socket.on('close', () => this._emitClose());
    socket.on('end', () => this._emitClose()); // putus jaringan (FIN tanpa Close frame): shell tetap harus dibersihkan
    socket.on('error', () => this._emitClose());
  }

  feed(data) {
    if (this.closed) return;
    this.buf = Buffer.concat([this.buf, data]);
    for (;;) {
      const frame = this._tryParseFrame();
      if (!frame) return;
      this._handleFrame(frame);
      if (this.closed) return;
    }
  }

  // Tutup dengan kode RFC 6455 (1002 protokol, 1009 terlalu besar).
  fail(code) {
    if (this.closed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    this.sendFrame(0x8, payload);
    try { this.socket.end(); } catch { /* abaikan */ }
    this._emitClose();
  }

  _tryParseFrame() {
    const b = this.buf;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    if ((b[0] & 0x70) !== 0) { this.fail(1002); return null; } // RSV tanpa ekstensi
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    // Frame klien WAJIB masked (RFC 6455 §5.1) — frame polos ditolak
    // 1002 seketika, tidak ditunggu payload-nya.
    if (!masked) { this.fail(1002); return null; }
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < off + 2) return null;
      len = b.readUInt16BE(off); off += 2;
    } else if (len === 127) {
      if (b.length < off + 8) return null;
      const big = b.readBigUInt64BE(off); off += 8;
      if (big > BigInt(MAX_MESSAGE_BYTES)) { this.fail(1009); return null; }
      len = Number(big);
    }
    // Satu frame saja sudah melewati plafon pesan: tolak sebelum
    // payload-nya ditampung.
    if (len > MAX_MESSAGE_BYTES) { this.fail(1009); return null; }
    // Frame kontrol tidak boleh terfragmentasi dan maks 125 byte.
    if (opcode >= 0x8 && (!fin || len > 125)) { this.fail(1002); return null; }
    if (b.length < off + 4) return null;
    const maskKey = b.slice(off, off + 4); off += 4;
    if (b.length < off + len) return null;
    let payload = Buffer.from(b.slice(off, off + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
    this.buf = b.slice(off + len);
    return { fin, opcode, payload };
  }

  _handleFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) { // close
      this.sendFrame(0x8, Buffer.alloc(0));
      this.socket.end();
      this._emitClose();
    } else if (opcode === 0x9) { // ping -> pong
      this.sendFrame(0xA, payload);
    } else if (opcode === 0xA) { // pong — abaikan
    } else if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
      // Urutan fragmentasi sah: continuation hanya di dalam pesan
      // terfragmentasi, frame data baru hanya di luarnya.
      if ((opcode === 0x0) !== this.fragmentOpen) { this.fail(1002); return; }
      this.fragmentOpen = !fin;
      // Plafon TOTAL pesan terfragmentasi: potongan kecil tanpa henti
      // tidak boleh menumpuk memori tanpa batas.
      this.fragmentsBytes += payload.length;
      if (this.fragmentsBytes > MAX_MESSAGE_BYTES) {
        this.fragments = [];
        this.fragmentsBytes = 0;
        this.fragmentOpen = false;
        this.fail(1009);
        return;
      }
      this.fragments.push(payload);
      if (fin) {
        const full = Buffer.concat(this.fragments);
        this.fragments = [];
        this.fragmentsBytes = 0;
        if (this.onMessage) this.onMessage(full.toString('utf8'));
      }
    } else {
      this.fail(1002); // opcode tidak dikenal
    }
  }

  sendFrame(opcode, payload) {
    if (this.closed || this.socket.destroyed) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
    }
    try { this.socket.write(Buffer.concat([header, payload])); } catch { /* socket sudah mati */ }
  }

  send(text) { this.sendFrame(0x1, Buffer.from(String(text), 'utf8')); }

  close() {
    if (this.closed) return;
    this.sendFrame(0x8, Buffer.alloc(0));
    try { this.socket.end(); } catch { /* abaikan */ }
    this._emitClose();
  }

  _emitClose() {
    if (this.closed) return;
    this.closed = true;
    if (this.onClose) this.onClose();
  }
}

// ---------- Banner + prompt ----------
// Banner ASCII hijau hasil persis `figlet -f smslant KEINODE` dari
// Termux pemilik (v0.27.6), 4 baris lebar maks 36 kolom. Di bawahnya
// baris versi gaya screenshot pemilik: v<versi> | KEINODE TERMINAL
// (pemisah hijau, versi dinamis dari package.json).
const BANNER_LINES = [
  '   __ ___________  ______  ___  ____',
  '  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/',
  ' / ,< / _/_/ //    / /_/ / // / _/',
  '/_/|_/___/___/_/|_/\\____/____/___/',
];
function terminalBanner() {
  return '\x1b[32m' + BANNER_LINES.join('\r\n') + '\x1b[0m\r\n'
    + `\x1b[90mv${PKG.version} \x1b[32m|\x1b[90m KEINODE TERMINAL\x1b[0m\r\n`;
}
// Prompt persis permintaan pemilik: user@keinode ❯ (hijau, tanpa cwd).
// bash butuh \[ \] mengelilingi kode ANSI supaya hitung lebar prompt
// benar; zsh memakai %F{green}; sh polos menerima ESC mentah.
const PROMPTS = {
  bash: '\\[\\e[32m\\]user@keinode ❯\\[\\e[0m\\] ',
  zsh: '%F{green}user@keinode ❯%f ',
  sh: '\x1b[32muser@keinode ❯\x1b[0m ',
};

// ---------- Shell ----------
let scriptCache = null;
function hasScriptCommand() {
  if (scriptCache !== null) return scriptCache;
  try {
    const r = spawnSync('script', ['--version'], { timeout: 2000 });
    scriptCache = r.status === 0;
  } catch { scriptCache = false; }
  return scriptCache;
}

// Shell terminal web SENGAJA bersih: bash --norc (fallback zsh -f / sh) dengan prompt
// sederhana. Shell login user (mis. zsh + powerlevel10k dari .zshrc) menggambar ulang
// prompt pakai glif ikon + urutan ANSI yang tidak bisa dirender frontend teks sederhana
// — hasilnya prompt berantakan/karakter kotak di HP (terbukti di screenshot Keika 5 Des).
let shellCache = null;
function pickShell() {
  if (shellCache) return shellCache;
  const has = (bin) => { try { return spawnSync(bin, ['--version'], { timeout: 2000 }).status === 0; } catch { return false; } };
  if (has('bash')) shellCache = { bin: 'bash', args: ['--norc', '-i'], ptyCmd: 'exec bash --norc -i' };
  else if (has('zsh')) shellCache = { bin: 'zsh', args: ['-f', '-i'], ptyCmd: 'exec zsh -f -i' };
  else shellCache = { bin: 'sh', args: ['-i'], ptyCmd: 'exec sh -i' };
  return shellCache;
}

// Cari device PTY slave (/dev/pts/N) milik sesi `script`: telusuri fd proses
// `script` + semua turunannya lewat /proc (Linux/Termux saja; di luar itu null).
function findPtsDevice(rootPid) {
  const pids = [rootPid];
  try {
    const all = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)).map(Number);
    const ppidOf = new Map();
    for (const p of all) {
      try {
        const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8');
        ppidOf.set(p, Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
      } catch { /* proses sudah mati di tengah jalan */ }
    }
    for (let i = 0; i < pids.length; i++) {
      for (const [p, pp] of ppidOf) if (pp === pids[i] && !pids.includes(p)) pids.push(p);
    }
  } catch { return null; }
  for (const p of pids) {
    try {
      for (const fd of fs.readdirSync(`/proc/${p}/fd`)) {
        const link = fs.readlinkSync(`/proc/${p}/fd/${fd}`);
        if (/^\/dev\/pts\/\d+$/.test(link)) return link;
      }
    } catch { /* fd tidak boleh dibaca — lanjut */ }
  }
  return null;
}


// Kumpulkan pid + waktu mulai (field 22 /proc/<pid>/stat) satu pohon
// proses dari /proc. Waktu mulai dicatat supaya sinyal susulan
// (SIGKILL 1 detik kemudian) tidak mengenai pid daur ulang milik
// proses lain yang kebetulan memakai nomor sama.
function procStartTime(pid) {
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
  } catch { return null; }
}
function collectProcessTree(rootPid) {
  const tree = [{ pid: rootPid, start: procStartTime(rootPid) }];
  try {
    const ppidOf = new Map();
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      try {
        const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
        ppidOf.set(pid, Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
      } catch { /* proses mati di tengah pindai */ }
    }
    for (let i = 0; i < tree.length; i++) {
      for (const [pid, ppid] of ppidOf) {
        if (ppid === tree[i].pid && !tree.some((t) => t.pid === pid)) {
          tree.push({ pid, start: procStartTime(pid) });
        }
      }
    }
  } catch { /* tanpa /proc: cukup root-nya */ }
  return tree;
}
// Bunuh SATU pohon shell terminal (v0.32.0, audit temuan 3). Shell
// di-spawn detached = pemimpin grupnya sendiri, jadi grup itu aman
// dibunuh tanpa menyentuh grup server. Mode PTY lebih rumit: `script`
// adalah root, tetapi shell di dalamnya pemimpin sesi/grup SENDIRI —
// membunuh grup script saja meninggalkan shell + pekerjaan latarnya.
// Karena itu seluruh turunan dikumpulkan SEBELUM root dibunuh
// (sesudahnya mereka ter-reparent dan tak terlacak), lalu tiap
// anggota disinyal per pid (plus grup root). Proses yang diadopsi
// registry Panel Server tidak pernah disentuh: yang dibunuh hanya
// pohon yang di-spawn sesi terminal ini sendiri.
function killShellTree(rootPid, sig, knownTree) {
  if (!rootPid || rootPid === process.pid) return;
  const tree = knownTree || collectProcessTree(rootPid);
  // Grup root dulu (mode pipe: shell + anak-anaknya satu grup).
  try { process.kill(-rootPid, sig); } catch { /* grup sudah hilang */ }
  for (const entry of tree) {
    if (entry.pid === process.pid) continue;
    if (knownTree && entry.start && procStartTime(entry.pid) !== entry.start) continue;
    try { process.kill(entry.pid, sig); } catch { /* sudah mati */ }
  }
  return tree;
}

function spawnShell(rootDir, onData, onExit) {
  const shell = pickShell();
  const env = {
    ...process.env, TERM: 'xterm-256color',
    PS1: PROMPTS[shell.bin] || PROMPTS.sh, PROMPT: PROMPTS.zsh, RPROMPT: '', PROMPT_COMMAND: '',
  };
  let child = null;
  let exited = false;
  const exitOnce = () => { if (!exited) { exited = true; onExit(); } };

  function bind(c, mode) {
    child = c;
    handle.mode = mode;
    if (c.stdout) c.stdout.on('data', onData);
    if (c.stderr) c.stderr.on('data', onData);
    c.on('exit', exitOnce);
    c.on('error', () => {
      // `script` gagal jalan (mis. binary ada tapi rusak) — coba fallback pipe sekali.
      if (mode === 'pty') bind(spawn(resolveBinary(shell.bin), shell.args, { cwd: rootDir, env, detached: true }), 'pipe');
      else exitOnce();
    });
    // PTY dari `script` lahir berukuran 0x0 (stdout-nya pipe, bukan tty) —
    // terapkan ukuran terakhir yang diketahui begitu device-nya ketemu,
    // supaya shell tidak mulai dalam keadaan sempit/aneh sebelum klien
    // sempat mengirim resize pertamanya.
    if (mode === 'pty') {
      const t = setTimeout(() => handle.resize(handle.size.cols, handle.size.rows), 300);
      if (t.unref) t.unref();
    }
  }

  const handle = {
    mode: 'pipe',
    size: { cols: 80, rows: 24 },
    ptsDevice: null,
    write(data) { if (child && child.stdin && !child.stdin.destroyed) { try { child.stdin.write(data); } catch { /* shell sudah mati */ } } },
    // Ubah ukuran terminal. Mode PTY: winsize PTY diubah beneran via
    // `stty -F <device>` (terverifikasi: shell melaporkan ukuran baru dan
    // kernel mengirim SIGWINCH ke foreground process group). Mode pipe:
    // tidak ada tty — ukuran hanya dicatat untuk spawn berikutnya.
    // Best-effort total: kegagalan apa pun tidak boleh menjatuhkan sesi.
    resize(cols, rows) {
      cols = Math.floor(Number(cols)); rows = Math.floor(Number(rows));
      if (!Number.isFinite(cols) || !Number.isFinite(rows)) return;
      this.size = { cols: Math.max(2, Math.min(500, cols)), rows: Math.max(1, Math.min(200, rows)) };
      if (this.mode !== 'pty' || !child) return;
      if (!this.ptsDevice) this.ptsDevice = findPtsDevice(child.pid);
      if (!this.ptsDevice) return;
      try {
        execFile(resolveBinary('stty'), ['-F', this.ptsDevice, 'rows', String(this.size.rows), 'cols', String(this.size.cols)], { timeout: 2000 }, () => {});
      } catch { /* abaikan — resize berikutnya akan mencoba lagi */ }
    },
    kill() {
      if (!child || !child.pid) return;
      // Pohon dikumpulkan selagi root masih hidup (lihat
      // killShellTree); SIGKILL susulan memakai daftar yang sama
      // dengan penjaga waktu-mulai anti pid-daur-ulang.
      const tree = killShellTree(child.pid, 'SIGTERM');
      const pid = child.pid;
      const t = setTimeout(() => killShellTree(pid, 'SIGKILL', tree), 1000);
      if (t.unref) t.unref();
    },
  };

  if (hasScriptCommand()) bind(spawn(resolveBinary('script'), ['-qec', shell.ptyCmd, '/dev/null'], { cwd: rootDir, env, detached: true }), 'pty');
  else bind(spawn(resolveBinary(shell.bin), shell.args, { cwd: rootDir, env, detached: true }), 'pipe');
  return handle;
}

// ---------- Pasang ke HTTP server ----------
// Tab terminal (v0.20.0): tiap koneksi WebSocket = satu sesi shell
// sendiri, tercatat di peta sesi. Maksimal MAX_SESSIONS sesi bersamaan
// (tab di UI dibatasi sama); koneksi ke-6 ditolak 429 sebelum upgrade.
// Tanpa batas waktu sesi — sesi hidup sampai tab ditutup / shell
// berakhir / server berhenti (closeAll dipanggil saat shutdown).
const MAX_SESSIONS = 5;
const SESSION_RECHECK_MS = 30000;
function attachTerminal(server, { auth, rootDir, sessionRecheckMs }) {
  const recheckMs = Number.isFinite(sessionRecheckMs) && sessionRecheckMs > 0
    ? sessionRecheckMs : SESSION_RECHECK_MS;
  const sessions = new Map(); // id -> { ws, shell, createdAt }
  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { socket.destroy(); return; }
    if (pathname !== '/ws/terminal') { socket.destroy(); return; }

    // Cek Origin (v0.11.4, audit #7 — pola yang sama dengan gerbang
    // Origin /api/* di server.js): defense-in-depth anti-CSRF di atas
    // SameSite=Lax. Origin ada tapi host-nya beda dari Host -> tolak
    // 403 sebelum upgrade; tanpa Origin (klien non-browser) lolos.
    const origin = req.headers.origin;
    if (origin) {
      let originOk = false;
      try { originOk = new URL(origin).host === req.headers.host; } catch { originOk = false; }
      if (!originOk) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    // Auth WAJIB sebelum upgrade: sesi cookie yang sama dengan dashboard.
    const session = auth.isSetup() ? auth.getSession(req) : null;
    if (!session) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    // Terminal = shell penuh, khusus PEMILIK (v0.30.0): pengguna
    // terbatas selalu ditolak 403, izin apa pun yang ia punya.
    let sessionUser = null;
    try { sessionUser = auth.sessionUser ? auth.sessionUser(session) : null; } catch { sessionUser = null; }
    if (!sessionUser || sessionUser.role !== 'owner') {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    if (sessions.size >= MAX_SESSIONS) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const ws = new WsConnection(socket);
    const sessionId = crypto.randomBytes(8).toString('hex');
    // StringDecoder per sesi (temuan 50): karakter multibyte yang
    // terbelah antar-chunk PTY/pipe tidak jadi karakter pengganti.
    const decoder = new StringDecoder('utf8');
    const shell = spawnShell(rootDir,
      (data) => { const text = decoder.write(data); if (text) ws.send(text); },
      () => {
        const rest = decoder.end();
        if (rest) ws.send(rest);
        ws.send('\r\n[KeiNode] shell berakhir.\r\n'); ws.close();
      });
    sessions.set(sessionId, { ws, shell, createdAt: Date.now() });
    ws.send(terminalBanner());

    // Cek ulang sesi berkala (v0.32.0, audit temuan 3): dulu auth
    // hanya diperiksa saat upgrade, jadi sesi yang dicabut (logout
    // semua, ganti password, pengguna dihapus/diturunkan) tetap
    // memegang shell penuh tanpa batas. Sekarang cookie sesi +
    // peran pemilik diverifikasi ulang tiap recheckMs; tidak sah =
    // WS ditutup dan pohon shell dibunuh. sessionUser membaca ulang
    // auth.json + memeriksa kedaluwarsa token, jadi semua jalur
    // pencabutan tertangkap; berkas korup = fail-closed (tutup).
    const recheckTimer = setInterval(() => {
      let ok = false;
      try {
        const fresh = auth.getSession(req);
        const user = fresh && fresh.token === session.token && auth.sessionUser
          ? auth.sessionUser(fresh) : null;
        ok = !!user && user.role === 'owner';
      } catch { ok = false; }
      if (!ok) {
        try { ws.send('\r\n[KeiNode] sesi tidak berlaku lagi — terminal ditutup.\r\n'); } catch { /* abaikan */ }
        ws.close(); // onClose membunuh pohon shell + membersihkan timer
      }
    }, recheckMs);
    if (recheckTimer.unref) recheckTimer.unref();

    ws.onMessage = (text) => {
      // Pesan kontrol JSON vs input mentah — lihat protokol di header file.
      if (text.startsWith('{')) {
        try {
          const msg = JSON.parse(text);
          if (msg && msg.type === 'resize') { shell.resize(msg.cols, msg.rows); return; }
          if (msg && msg.type === 'input' && typeof msg.data === 'string') { shell.write(msg.data); return; }
        } catch { /* bukan JSON — jatuh ke input mentah di bawah */ }
      }
      shell.write(text);
    };
    ws.onClose = () => { clearInterval(recheckTimer); sessions.delete(sessionId); shell.kill(); };
    if (head && head.length) ws.feed(head);
  });

  return {
    sessions,
    MAX_SESSIONS,
    // Shutdown server: tutup semua sesi + bunuh semua shell tab.
    closeAll() {
      for (const { ws, shell } of [...sessions.values()]) {
        try { shell.kill(); } catch { /* abaikan */ }
        try { ws.close(); } catch { /* abaikan */ }
      }
      sessions.clear();
    },
  };
}

module.exports = { attachTerminal, WsConnection, MAX_SESSIONS, MAX_MESSAGE_BYTES, BANNER_LINES, terminalBanner, PROMPTS, SESSION_RECHECK_MS, _spawnShell: spawnShell, _collectProcessTree: collectProcessTree };
