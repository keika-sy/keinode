'use strict';
// Registry proses sederhana — definisi disimpan di data/processes.json,
// proses dijalankan tanpa shell (shell:false), output ditampung ring buffer.
//
// Watchdog (v0.6.0): entri bertanda watchdog=true akan di-restart OTOMATIS
// bila prosesnya mati BUKAN karena stop/restart manual, dengan backoff
// 5s -> 15s -> 30s, maks 5 restart per jendela 10 menit; lewat dari itu
// proses ditandai 'crashed' dan watchdog menyerah. Semua kejadian
// (exit / auto-restart / gave-up) dicatat ke data/incidents.json (maks 100).
//
// Rekonsiliasi boot (v0.11.4, audit v0.11.3 temuan N1): sejak stop()
// dieskalasi (v0.11.1) child di-spawn detached:true — grup prosesnya
// sendiri — jadi child TIDAK ikut mati saat server berhenti mendadak
// (crash/kill -9/deploy kasar). Supaya tidak jadi yatim tak terlacak:
// (1) pid tiap proses yang jalan dicatat di registry (field `lastPid`),
// (2) saat modul dibuat (boot server), tiap lastPid direkonsiliasi:
//     - pid mati            -> lastPid dibersihkan.
//     - pid hidup + identitas cocok (argv di /proc/<pid>/cmdline sama
//       dengan command registry) -> proses DIADOPSI sebagai running:
//       terlacak lagi dan bisa di-stop dari dashboard.
//     - pid hidup tapi identitas BEDA (pid sudah dipakai ulang proses
//       lain) -> JANGAN disentuh; lastPid saja yang dibersihkan.
//     - /proc tidak terbaca (non-Linux) -> fallback: keberadaan pid
//       saja cukup untuk adopsi.
// Shutdown rapi (SIGTERM/SIGINT/restart dashboard) menghentikan semua
// proses managed lebih dulu — itu di server.js, memakai stop() di sini.
//
// Panel Server (v0.13.0, ala Pterodactyl):
// - Konsol stdin: child di-spawn dengan stdin PIPE; writeInput() menulis
//   perintah ke stdin proses yang jalan. Proses ADOPSI tidak punya
//   ChildProcess beneran -> konsolnya jujur tidak tersedia (409).
// - Statistik live: CPU% + RSS dibaca dari /proc untuk SELURUH grup
//   proses (child detached = group leader). CPU% dihitung dari delta
//   jiffies antar pemanggilan describe(); sampel pertama selalu null.
// - Batas RAM LUNAK (soft limit): Android tidak punya cgroups, jadi
//   batas ini TIDAK menegakkan apa pun di level kernel — sampler 10
//   detik hanya MEMANTAU total RSS grup; bila melewati memLimitMB,
//   kejadian dicatat sebagai insiden 'mem-limit' dan (bila limitAction
//   'restart') proses di-restart, maks 1x per 5 menit per proses.
//
// Panel Server (v0.14.0):
// - Variabel lingkungan per server (env): disimpan di definisi,
//   digabung ke process.env saat spawn. NILAI env TIDAK PERNAH
//   dikembalikan API sesudah dibuat — describe() hanya mengembalikan
//   nama kunci + topeng '***' (nilai bisa berisi rahasia). PUT tanpa
//   field env = env lama dipertahankan; PUT dengan env = diganti total.
// - Edit server: mengubah command/cwd server yang SEDANG JALAN ditolak
//   409 (hentikan dulu) — mengganti definisi di bawah proses hidup
//   akan membuat registry berbohong soal apa yang sebenarnya berjalan.
// - Pemakaian disk cwd (diskMB): jalan rekursif dengan plafon entri,
//   di-cache 60 detik per proses karena describe() dipanggil polling.
// - Riwayat statistik: sampler 10 detik yang sama kini mengambil sampel
//   SEMUA proses yang jalan ke ring buffer 60 titik (±10 menit) untuk
//   sparkline konsol (statsHistory di describe()).
// - Perintah Instal (installCommand): perintah sekali-jalan per server
//   (npm install dsb.) yang dijalankan runInstall() di cwd server saat
//   server BERHENTI — outputnya masuk buffer log yang sama dengan
//   awalan '[instal]', env server ikut berlaku. Server yang sedang
//   jalan / instal yang sedang berjalan ditolak 409. Status transient
//   'installing' tampil di describe() selama instal berjalan.
// - cwd relatif kini diartikan relatif ke root file manager
//   (defaultCwd) dan disimpan sebagai path absolut — picker folder di
//   wizard mengirim path relatif dari jail file manager, dan spawn
//   tidak boleh menebak-nebak relatif ke cwd proses KeiNode sendiri.
const fs = require('fs');
const { tempPathFor, resolveBinary } = require('./compat');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { capLogLine, MAX_LOG_LINE_BYTES } = require('./logrotate');

const MAX_LOG_LINES = 200;
const MAX_INCIDENTS = 100;
const WATCHDOG_BACKOFFS = [5000, 15000, 30000]; // restart ke-1, ke-2, ke-3+
const WATCHDOG_MAX_RESTARTS = 5;
const WATCHDOG_WINDOW_MS = 10 * 60 * 1000;
const CLK_TCK = 100; // USER_HZ di Linux/Android praktis selalu 100
const LIMIT_CHECK_MS = 10 * 1000;      // sampler batas RAM lunak
const LIMIT_RESTART_MIN_MS = 5 * 60 * 1000; // restart akibat limit: maks 1x / 5 mnt
const LIMIT_INCIDENT_MIN_MS = 60 * 1000;    // insiden 'mem-limit': maks 1x / mnt per proses
const HISTORY_MAX_POINTS = 60;              // ring buffer riwayat statistik (±10 menit @ 10 dtk)
const DISK_CACHE_MS = 60 * 1000;            // cache pemakaian disk per proses
const DISK_MAX_ENTRIES = 20000;             // plafon entri jalan disk — lewat ini: null + partial
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_MAX_ENTRIES = 50;
const ENV_MAX_VALUE_LEN = 2000;

// Template "egg" untuk wizard Buat Server (Panel Server v0.13.0).
// command null = bukan proses langsung (pengalihan ke fitur lain).
const PROCESS_TEMPLATES = [
  { id: 'node', name: 'Node.js App', command: ['node', 'server.js'], desc: 'Aplikasi Node.js dengan berkas utama server.js' },
  { id: 'python', name: 'Python App', command: ['python3', 'app.py'], desc: 'Aplikasi Python dengan berkas utama app.py' },
  { id: 'bash', name: 'Bash Script', command: ['bash', 'start.sh'], desc: 'Skrip Bash dengan berkas utama start.sh' },
  { id: 'static', name: 'Situs Statis (Hosting)', command: null, desc: 'Situs statis dibuat di halaman Hosting' },
  { id: 'custom', name: 'Kustom', command: [], desc: 'Isi perintah sendiri sebagai daftar teks JSON' },
];

// Keputusan batas RAM lunak — fungsi murni supaya bisa di-unit-test
// tanpa menunggu sampler beneran. exceeded: RSS melewati batas;
// shouldRestart: exceeded + aksi 'restart' + jeda 5 menit sudah lewat.
function memLimitDecision({ memMB, limitMB, limitAction, lastRestartAt, now }) {
  const exceeded = typeof memMB === 'number' && typeof limitMB === 'number' && limitMB > 0 && memMB > limitMB;
  const shouldRestart = exceeded && limitAction === 'restart' && (now - (lastRestartAt || 0)) >= LIMIT_RESTART_MIN_MS;
  return { exceeded, shouldRestart };
}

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

// --- Probe identitas proses (rekonsiliasi N1) ---
// probeAlive: true bila pid ada (EPERM = ada tapi milik user lain).
function probeAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return !!e && e.code === 'EPERM'; }
}
// Baca argv proses dari /proc (Linux/Android). null bila tidak terbaca
// (platform tanpa /proc, atau proses keburu mati di tengah pemeriksaan).
function readCmdlineArgs(pid) {
  try {
    const parts = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter((s) => s.length > 0);
    return parts.length ? parts : null;
  } catch { return null; }
}
// Identitas cocok hanya bila argv PERSIS sama: jumlah dan urutan
// argumen identik, dan executable path penuh bila command[0] absolut
// (basename saja tidak cukup — /tmp/node bukan /usr/bin/node).
// Pencocokan subset lama berbahaya: proses asing yang argv-nya
// MEMUAT argumen registry (mis. node -e <kode sama> --lain) ikut
// teradopsi lalu bisa di-stop dari panel. spawn meneruskan argv apa
// adanya, jadi proses warisan yang sah selalu cocok persis; command[0]
// nama polos (tanpa slash) boleh cocok lewat basename karena execvp
// yang menyelesaikannya ke PATH.
function identityMatches(command, actual) {
  if (!Array.isArray(command) || command.length === 0 || !Array.isArray(actual) || actual.length === 0) return false;
  if (command.length !== actual.length) return false;
  const exe = String(command[0]);
  if (path.isAbsolute(exe)) {
    if (actual[0] !== exe) return false;
  } else if (exe.includes('/')) {
    if (actual[0] !== exe) return false;
  } else if (actual[0] !== exe && path.basename(actual[0]) !== exe) {
    return false;
  }
  for (let i = 1; i < command.length; i++) {
    if (String(command[i]) !== String(actual[i])) return false;
  }
  return true;
}
// cwd aktual proses dari /proc/<pid>/cwd (symlink). null bila tidak
// terbaca. Akhiran ' (deleted)' dari kernel dibuang.
function readProcCwd(pid) {
  try {
    const target = fs.readlinkSync(`/proc/${pid}/cwd`);
    return target.replace(/ \(deleted\)$/, '');
  } catch { return null; }
}
// Nama proses cadangan milik manajer internal KeiNode. Panel umum
// (API /api/processes, API v1, scheduler) tidak boleh mendaftarkan/
// mengubah/mencabut MENYALAKAN/MENGHENTIKAN-nya — itu jalan membajak
// atau mematikan hosting/app/database/SSH dari jalur generik.
// Manajer internalnya sendiri melewati jalur { internal: true }.
const RESERVED_NAME_PREFIXES = ['hosting-', 'app-', 'db-'];
function isReservedProcessName(name) {
  const n = String(name || '');
  return n === 'ssh-server' || RESERVED_NAME_PREFIXES.some((pre) => n.startsWith(pre));
}
function assertNameAllowed(name, opts) {
  if (isReservedProcessName(name) && !(opts && opts.internal)) {
    const e = new Error(`Nama server "${name}" dicadangkan untuk layanan internal KeiNode — pilih nama lain`);
    e.statusCode = 403;
    throw e;
  }
}

// --- Statistik grup proses dari /proc (Panel Server v0.13.0) ---
// Baca satu /proc/<pid>/stat -> { pgrp, ticks } (ticks = utime+stime
// dalam jiffies). comm bisa mengandung spasi/kurung, jadi parsing
// dilakukan sesudah ')' TERAKHIR: token[0]=state(f3), token[2]=pgrp(f5),
// token[11]=utime(f14), token[12]=stime(f15). null bila tidak terbaca.
function readProcStat(pid) {
  let raw;
  try { raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { return null; }
  const rp = raw.lastIndexOf(')');
  if (rp < 0) return null;
  const toks = raw.slice(rp + 2).split(' ');
  const pgrp = Number(toks[2]);
  const ticks = (Number(toks[11]) || 0) + (Number(toks[12]) || 0);
  // starttime (field 22 -> toks[19]): jiffies sejak boot saat proses
  // lahir — sidik jari instans proses untuk adopsi (temuan 22).
  const startTime = toks[19] != null ? String(toks[19]) : null;
  if (!Number.isFinite(pgrp)) return null;
  return { pgrp, ticks, startTime };
}
// RSS satu pid dari /proc/<pid>/status (VmRSS, kB). null bila gagal.
function readProcRssKB(pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmRSS:\s+(\d+)\s*kB/m);
    return m ? Number(m[1]) : null;
  } catch { return null; }
}
// ID boot kernel saat ini (temuan 22): PID yang sama sesudah reboot
// adalah proses lain, apa pun argv/cwd-nya.
let bootIdCache = undefined;
function readBootId() {
  if (bootIdCache !== undefined) return bootIdCache;
  try { bootIdCache = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null; }
  catch { bootIdCache = null; }
  return bootIdCache;
}
function readProcStartTime(pid) {
  const st = readProcStat(pid);
  return st ? st.startTime : null;
}
// Snapshot /proc bersama (temuan 48): list() memanggil describe()
// per proses dan tiap describe dulu memindai SELURUH /proc sendiri —
// N proses jalan = N pemindaian penuh tiap polling UI. Snapshot
// grup di-cache 2 detik dan dipakai semua pemanggil.
let procSnapshot = null; // { at, groups: Map pgrp -> {ticks, rssKB} }
const PROC_SNAPSHOT_MS = 2000;
function getProcSnapshot(force) {
  const now = Date.now();
  if (!force && procSnapshot && now - procSnapshot.at < PROC_SNAPSHOT_MS) return procSnapshot;
  let pids;
  try { pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number); }
  catch { procSnapshot = { at: now, groups: null }; return procSnapshot; }
  const groups = new Map();
  for (const pid of pids) {
    const st = readProcStat(pid);
    if (!st) continue;
    let g = groups.get(st.pgrp);
    if (!g) { g = { ticks: 0, rssKB: 0 }; groups.set(st.pgrp, g); }
    g.ticks += st.ticks;
    const rss = readProcRssKB(pid);
    if (rss != null) g.rssKB += rss;
  }
  procSnapshot = { at: now, groups };
  return procSnapshot;
}
// Jumlahkan ticks + RSS semua pid yang satu grup dengan group leader.
// Mengembalikan { ticks, rssKB } atau null bila grup tidak ditemukan
// sama sekali (proses keburu mati / /proc tidak tersedia).
function sumProcessGroup(leaderPid) {
  let snap = getProcSnapshot();
  if (!snap.groups) return null;
  let group = snap.groups.get(leaderPid);
  if (!group) {
    // Proses yang baru di-spawn belum ada di snapshot cache — pindai
    // ulang sekali supaya statistik sampel pertamanya tidak kosong.
    snap = getProcSnapshot(true);
    if (!snap.groups) return null;
    group = snap.groups.get(leaderPid);
  }
  return group || null;
}

// Validasi env per server (v0.14.0): objek polos {KEY: 'value'};
// kunci wajib pola nama variabel shell, nilai string maks 2000 char,
// maks 50 entri. undefined -> {} (tidak ada env tambahan).
function validateEnv(env) {
  if (env === undefined || env === null) return {};
  if (typeof env !== 'object' || Array.isArray(env)) throw new Error('Variabel lingkungan harus ditulis sebagai KEY=VALUE per baris');
  const keys = Object.keys(env);
  if (keys.length > ENV_MAX_ENTRIES) throw new Error(`Variabel lingkungan maksimal ${ENV_MAX_ENTRIES} baris`);
  const out = {};
  for (const k of keys) {
    if (!ENV_KEY_RE.test(k)) throw new Error(`Nama variabel lingkungan tidak valid: "${k}" (huruf/angka/underscore, tidak diawali angka)`);
    const v = env[k];
    if (typeof v !== 'string') throw new Error(`Nilai variabel ${k} harus berupa teks`);
    if (v.length > ENV_MAX_VALUE_LEN) throw new Error(`Nilai variabel ${k} terlalu panjang (maksimal ${ENV_MAX_VALUE_LEN.toLocaleString('id-ID')} karakter)`);
    out[k] = v;
  }
  return out;
}

// Port HTTP sebuah definisi server (v0.20.0, untuk cek kesehatan):
// dari env PORT, atau argumen --port/-p/--port=N di command. Argumen
// angka polos SENGAJA tidak ditebak (bisa berarti apa saja). null bila
// tidak diketahui — UI jujur tidak menampilkan badge kesehatan.
function detectPort(def) {
  const envPort = def && def.env ? Number(def.env.PORT) : NaN;
  if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) return envPort;
  const cmd = (def && def.command) || [];
  for (let i = 0; i < cmd.length; i++) {
    const a = String(cmd[i]);
    if ((a === '--port' || a === '-p') && /^\d+$/.test(String(cmd[i + 1] || ''))) {
      const n = Number(cmd[i + 1]);
      if (n >= 1 && n <= 65535) return n;
    }
    const m = a.match(/^--port=(\d+)$/);
    if (m) { const n = Number(m[1]); if (n >= 1 && n <= 65535) return n; }
  }
  return null;
}

function createProcesses(dataDir, defaultCwd, opts = {}) {
  // Kejadian penting (exit tak terduga / watchdog restart / menyerah)
  // diteruskan ke server untuk notifikasi Termux (v0.20.0).
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  const emitEvent = (type, name, detail) => { try { onEvent(type, name, detail); } catch { /* abaikan */ } };
  const storeFile = path.join(dataDir, 'processes.json');
  const incidentsFile = path.join(dataDir, 'incidents.json');
  const running = new Map(); // name -> { child, startedAt, logs, stopping, exited }
  const stats = new Map();   // name -> { restartCount, lastExit, restartTimes: [] }
  const crashed = new Set(); // name — watchdog sudah menyerah
  const pending = new Map(); // name -> timeout restart watchdog yang terjadwal
  const lastSamples = new Map(); // name -> { ticks, at } sampel CPU terakhir (Panel Server)
  const limitState = new Map();  // name -> { lastRestartAt, lastIncidentAt } batas RAM lunak
  const statsHistory = new Map(); // name -> [{ t, cpu, memMB }] ring buffer sparkline konsol (v0.14.0)
  const diskCache = new Map();    // name -> { cwd, at, mb, partial } cache disk 60 dtk (v0.14.0)
  const installs = new Map();     // name -> { child, logs, startedAt, done } run Perintah Instal (v0.14.0) — transient, tidak disimpan

  // ---------- definisi ----------
  function loadDefs() {
    try { return JSON.parse(fs.readFileSync(storeFile, 'utf8')); } catch { return []; }
  }
  function saveDefs(defs) {
    // Atomik (tmp + rename) + mode 0600: definisi memuat env yang bisa
    // berisi rahasia, dan penulisan langsung lama bisa meninggalkan
    // processes.json setengah tertulis bila server mati di tengah.
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(storeFile);
    fs.writeFileSync(tmp, JSON.stringify(defs, null, 2), { flag: 'wx', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch { /* abaikan */ }
    fs.renameSync(tmp, storeFile);
    try { fs.chmodSync(storeFile, 0o600); } catch { /* abaikan */ }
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
      const tmp = tempPathFor(incidentsFile);
      fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, incidentsFile);
    } catch { /* pencatatan insiden jangan sampai menjatuhkan server */ }
  }
  function getIncidents() { return loadIncidents(); }

  function validate(def) {
    if (!def || typeof def.name !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(def.name))
      throw new Error('Nama server hanya boleh berisi huruf, angka, tanda hubung, atau garis bawah (maksimal 40 karakter)');
    if (!Array.isArray(def.command) || def.command.length === 0 || def.command.some((a) => typeof a !== 'string' || a.length === 0))
      throw new Error('Perintah harus berupa daftar teks JSON, contoh: ["node","app.js"]');
    if (def.cwd && typeof def.cwd !== 'string') throw new Error('Folder kerja harus berupa teks');
    if (def.autostart !== undefined && typeof def.autostart !== 'boolean') throw new Error('Pilihan Autostart tidak valid');
    if (def.watchdog !== undefined && typeof def.watchdog !== 'boolean') throw new Error('Pilihan Watchdog tidak valid');
    // Batas RAM lunak (v0.13.0): 0 / tidak diisi = mati. limitAction:
    // 'none' (default, catat insiden saja) atau 'restart'.
    let memLimitMB = 0;
    if (def.memLimitMB !== undefined && def.memLimitMB !== null && def.memLimitMB !== '') {
      const n = Number(def.memLimitMB);
      if (!Number.isFinite(n) || n < 0) throw new Error('Batas RAM harus berupa angka 0 atau lebih (0 berarti tanpa batas)');
      memLimitMB = Math.floor(n);
    }
    let limitAction = 'none';
    if (def.limitAction !== undefined && def.limitAction !== null && def.limitAction !== '') {
      if (def.limitAction !== 'none' && def.limitAction !== 'restart') throw new Error('Pilihan aksi batas RAM tidak dikenal');
      limitAction = def.limitAction;
    }
    // Perintah Instal (v0.14.0): opsional, validasi sama dengan command.
    // null / [] / tidak diisi = server tidak punya perintah instal.
    let installCommand = null;
    if (def.installCommand !== undefined && def.installCommand !== null && def.installCommand !== '') {
      if (!Array.isArray(def.installCommand) || def.installCommand.some((a) => typeof a !== 'string' || a.length === 0))
        throw new Error('Perintah Pasang harus berupa daftar teks JSON, contoh: ["npm","install"]');
      if (def.installCommand.length) installCommand = def.installCommand.slice();
    }
    return {
      name: def.name, command: def.command,
      // cwd relatif -> relatif ke root file manager; absolut apa adanya.
      cwd: def.cwd ? path.resolve(defaultCwd, def.cwd) : defaultCwd,
      autostart: def.autostart === true, watchdog: def.watchdog === true,
      memLimitMB, limitAction, installCommand,
      env: validateEnv(def.env),
    };
  }

  function register(def, opts = {}) {
    assertNameAllowed(def && def.name, opts);
    const clean = validate(def);
    const defs = loadDefs();
    if (defs.some((d) => d.name === clean.name)) throw new Error('Server dengan nama itu sudah ada');
    defs.push(clean); saveDefs(defs);
    return describe(clean);
  }

  // Ubah definisi yang sudah ada (command / cwd / autostart / watchdog /
  // memLimitMB / limitAction / env) — field yang tidak dikirim dibiarkan
  // apa adanya (toggle dari UI). env: field ABSEN = env lama dipertahankan,
  // field HADIR (termasuk {}) = diganti total (kontrak v0.14.0).
  // Mengubah command/cwd server yang SEDANG JALAN ditolak 409: definisi
  // baru tidak menggambarkan proses yang sebenarnya sedang berjalan.
  function update(patch, opts = {}) {
    if (!patch || typeof patch.name !== 'string') throw new Error('Nama server wajib diisi');
    assertNameAllowed(patch.name, opts);
    const defs = loadDefs();
    const i = defs.findIndex((d) => d.name === patch.name);
    if (i < 0) throw new Error('Server tidak ditemukan');
    if (running.has(patch.name)) {
      const cmdChanged = patch.command !== undefined
        && JSON.stringify(patch.command) !== JSON.stringify(defs[i].command);
      // Bandingkan sesudah resolve: cwd relatif dan absolut yang
      // menunjuk folder sama BUKAN perubahan.
      const cwdChanged = patch.cwd !== undefined
        && path.resolve(defaultCwd, patch.cwd || defaultCwd) !== path.resolve(defaultCwd, defs[i].cwd || defaultCwd);
      if (cmdChanged || cwdChanged) {
        const e = new Error('Hentikan server dulu sebelum mengubah perintah atau folder kerjanya');
        e.statusCode = 409;
        throw e;
      }
    }
    const merged = { ...defs[i] };
    if (patch.command !== undefined) merged.command = patch.command;
    if (patch.cwd !== undefined) merged.cwd = patch.cwd;
    if (patch.autostart !== undefined) merged.autostart = patch.autostart;
    if (patch.watchdog !== undefined) merged.watchdog = patch.watchdog;
    if (patch.memLimitMB !== undefined) merged.memLimitMB = patch.memLimitMB;
    if (patch.limitAction !== undefined) merged.limitAction = patch.limitAction;
    if (patch.installCommand !== undefined) merged.installCommand = patch.installCommand;
    if (patch.env !== undefined) merged.env = patch.env;
    const validated = validate(merged);
    // lastPid (rekonsiliasi N1) bukan field definisi — jangan sampai
    // ikut terbuang oleh validate() saat definisi diubah di tengah jalan.
    if (defs[i].lastPid) {
      validated.lastPid = defs[i].lastPid;
      if (defs[i].lastPidStart) validated.lastPidStart = defs[i].lastPidStart;
      if (defs[i].lastBootId) validated.lastBootId = defs[i].lastBootId;
    }
    defs[i] = validated;
    saveDefs(defs);
    return describe(defs[i]);
  }

  function unregister(name, opts = {}) {
    assertNameAllowed(name, opts);
    // stop() async sejak v0.11.1 (menunggu exit beneran) — di sini
    // sengaja fire-and-forget: definisi langsung dihapus, prosesnya
    // menyelesaikan kematian di latar. stop() dirancang tidak pernah
    // reject; catch ini pengaman tambahan saja.
    Promise.resolve(stop(name, opts)).catch(() => {});
    // Instal yang sedang berjalan ikut dibunuh — definisinya hilang,
    // tidak ada lagi yang memantau run yatim itu.
    const inst = installs.get(name);
    if (inst) {
      if (inst.child) {
        try { process.kill(-inst.child.pid, 'SIGKILL'); } catch { /* bukan group leader / sudah mati */ }
        try { inst.child.kill('SIGKILL'); } catch { /* sudah mati */ }
      }
      installs.delete(name);
    }
    saveDefs(loadDefs().filter((d) => d.name !== name));
  }

  // Catat/hapus pid proses yang sedang jalan di registry (field
  // `lastPid`) — bahan rekonsiliasi boot (N1). Ditulis ulang dari file
  // setiap kali supaya tidak menimpa perubahan definisi pihak lain.
  function setLastPid(name, pid) {
    const defs = loadDefs();
    const def = defs.find((d) => d.name === name);
    if (!def) return;
    if (pid) {
      // Sidik jari instans (temuan 22): starttime + boot-id dicatat
      // bersama pid supaya adopsi sesudah restart/reboot bisa
      // membedakan proses warisan asli dari PID yang dipakai ulang.
      const start = readProcStartTime(pid);
      const boot = readBootId();
      if (def.lastPid === pid && def.lastPidStart === start && def.lastBootId === boot) return;
      def.lastPid = pid;
      if (start) def.lastPidStart = start; else delete def.lastPidStart;
      if (boot) def.lastBootId = boot; else delete def.lastBootId;
    } else {
      if (!('lastPid' in def) && !('lastPidStart' in def) && !('lastBootId' in def)) return;
      delete def.lastPid; delete def.lastPidStart; delete def.lastBootId;
    }
    saveDefs(defs);
  }

  function statFor(name) {
    if (!stats.has(name)) stats.set(name, { restartCount: 0, lastExit: null, restartTimes: [] });
    return stats.get(name);
  }
  function clearPending(name) {
    const t = pending.get(name);
    if (t) { clearTimeout(t); pending.delete(name); }
  }

  function pushLogLine(entry, line) {
    entry.logs.push(capLogLine(line));
    if (entry.logs.length > MAX_LOG_LINES) entry.logs.shift();
  }
  // Penyuplai log per aliran (temuan 27+50): StringDecoder menjaga
  // karakter multibyte yang terbelah antar-chunk tetap utuh, sisa
  // baris parsial ditahan (bukan jadi baris sendiri), dan baris
  // tanpa newline dipotong di plafon 8 KB alih-alih tumbuh bebas.
  function makeLogFeeder(entry, prefix) {
    const decoder = new StringDecoder('utf8');
    let partial = '';
    const emit = (line) => {
      const clean = line.replace(/\r$/, '');
      if (prefix && clean === '') return;
      pushLogLine(entry, (prefix || '') + clean);
    };
    return {
      push(chunk) {
        partial += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        let idx;
        while ((idx = partial.indexOf('\n')) !== -1) {
          emit(partial.slice(0, idx));
          partial = partial.slice(idx + 1);
        }
        while (Buffer.byteLength(partial, 'utf8') > MAX_LOG_LINE_BYTES) {
          emit(partial.slice(0, MAX_LOG_LINE_BYTES));
          partial = partial.slice(MAX_LOG_LINE_BYTES);
        }
      },
      flush() {
        partial += decoder.end();
        if (partial) { emit(partial); partial = ''; }
      },
    };
  }

  // Finalisasi satu kematian proses — dipakai child hasil spawn maupun
  // proses adopsi (N1): catat lastExit, bersihkan peta + lastPid, lalu
  // serahkan ke watchdog bila kematian ini bukan stop manual.
  // Jaga identitas entri: event telat dari instans lama tidak boleh
  // menghapus instans baru bernama sama.
  function finalizeExit(name, entry, code, signal) {
    if (entry.exited) return;
    entry.exited = true;
    lastSamples.delete(name); // sampel CPU tidak boleh menyeberang ke instans berikutnya
    statsHistory.delete(name); // riwayat sparkline milik instans yang mati ini
    if (entry.adoptPoller) { clearInterval(entry.adoptPoller); entry.adoptPoller = null; }
    const cur = running.get(name);
    if (cur && cur.child === entry.child) running.delete(name);
    setLastPid(name, null);
    const st = statFor(name);
    st.lastExit = { code, signal, at: new Date().toISOString() };
    if (entry.stopping) return; // mati karena stop()/restart() manual — bukan urusan watchdog
    const detail = `Berhenti (kode ${code == null ? 'tidak diketahui' : code}${signal ? ', sinyal ' + signal : ''})`;
    const fresh = loadDefs().find((d) => d.name === name);
    if (!fresh || fresh.watchdog !== true) {
      // Berhenti sendiri tanpa watchdog: tetap kejadian penting
      // (notifikasi), tetapi perilaku insiden lama tidak berubah.
      emitEvent('exit', name, detail);
      return;
    }
    addIncident(name, 'exit', detail);
    const now = Date.now();
    st.restartTimes = pruneWindow(st.restartTimes, now);
    if (shouldGiveUp(st.restartTimes, now)) {
      crashed.add(name);
      addIncident(name, 'gave-up', `Sudah dijalankan ulang ${WATCHDOG_MAX_RESTARTS} kali dalam 10 menit — Watchdog berhenti mencoba`);
      pushLogLine(entry, '[Watchdog] Menyerah: terlalu sering menjalankan ulang dalam 10 menit');
      emitEvent('gave-up', name, detail);
      return;
    }
    const delay = nextBackoffDelay(st.restartTimes.length);
    pushLogLine(entry, `[Watchdog] ${detail} — dijalankan ulang dalam ${Math.round(delay / 1000)} detik`);
    const logs = entry.logs;
    const timer = setTimeout(() => {
      pending.delete(name);
      const defNow = loadDefs().find((d) => d.name === name);
      if (!defNow || running.has(name)) return;
      const st2 = statFor(name);
      st2.restartTimes = pruneWindow(st2.restartTimes, Date.now());
      st2.restartTimes.push(Date.now());
      st2.restartCount++;
      addIncident(name, 'auto-restart', `Dijalankan ulang otomatis ke-${st2.restartCount} pada sesi ini`);
      try { spawnChild(defNow, logs); emitEvent('auto-restart', name, `Dijalankan ulang otomatis ke-${st2.restartCount}`); }
      catch (e) { addIncident(name, 'gave-up', 'Gagal dijalankan ulang: ' + e.message); crashed.add(name); emitEvent('gave-up', name, 'Gagal dijalankan ulang: ' + e.message); }
    }, delay);
    if (timer.unref) timer.unref();
    pending.set(name, timer);
  }

  // Spawn satu child untuk definisi ini dan pasang semua handler.
  // `logs` diteruskan saat auto-restart supaya riwayat log tidak hilang.
  function spawnChild(def, logs) {
    const name = def.name;
    // detached:true (v0.11.1, audit temuan 5): child memimpin grup
    // prosesnya sendiri, jadi stop() bisa membunuh SELURUH grup
    // (process.kill(-pid)) — wrapper seperti start.sh Nextcloud punya
    // anak-anak yang harus ikut mati, bukan cuma proses terdepan.
    // stdio: stdin PIPE eksplisit (Panel Server v0.13.0) — konsol web
    // menulis perintah ke stdin proses lewat writeInput(). Error di
    // stdin (EPIPE saat proses mati di tengah tulis) ditelan diam-diam
    // supaya tidak menjatuhkan server.
    const child = spawn(resolveBinary(def.command[0]), def.command.slice(1), { cwd: def.cwd, shell: false, env: { ...process.env, ...(def.env || {}) }, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const entry = { child, startedAt: Date.now(), logs, stopping: false, exited: false, adopted: false };
    running.set(name, entry);
    setLastPid(name, child.pid);
    if (child.stdin) child.stdin.on('error', () => {});
    const outFeed = makeLogFeeder(entry);
    const errFeed = makeLogFeeder(entry);
    if (child.stdout) child.stdout.on('data', (c) => outFeed.push(c));
    if (child.stderr) child.stderr.on('data', (c) => errFeed.push(c));
    child.on('error', (e) => { outFeed.flush(); errFeed.flush(); pushLogLine(entry, `[spawn error] ${e.message}`); finalizeExit(name, entry, null, null); });
    child.on('exit', (code, signal) => { outFeed.flush(); errFeed.flush(); finalizeExit(name, entry, code, signal); });
    return entry;
  }

  // Adopsi proses warisan sesi server sebelumnya (N1): kita tidak
  // memegang ChildProcess-nya, jadi dibuat shim seperlunya (pid + kill
  // via process.kill) dan kematian dideteksi lewat polling keberadaan
  // pid (250ms) yang mengarah ke finalizeExit yang sama. Log sesi lama
  // memang tidak bisa diambil lagi — dikatakan jujur di baris log awal.
  function adoptProcess(def, pid) {
    const name = def.name;
    const shim = {
      pid, killed: false, stdout: null, stderr: null,
      kill(sig) {
        try { process.kill(pid, sig || 'SIGTERM'); shim.killed = true; return true; }
        catch { return false; }
      },
    };
    const entry = {
      child: shim, startedAt: Date.now(), stopping: false, exited: false, adopted: true,
      pidStart: readProcStartTime(pid),
      logs: [`[keinode] proses diadopsi dari sesi server sebelumnya (pid ${pid}) — log sesi lama tidak tersedia`],
      adoptPoller: null,
    };
    running.set(name, entry);
    const iv = setInterval(() => {
      if (entry.exited) return;
      // PID dipakai ulang proses lain (starttime berubah) = proses
      // adopsi kita sudah mati, bukan proses baru itu milik kita.
      const alive = probeAlive(pid)
        && (!entry.pidStart || readProcStartTime(pid) === entry.pidStart);
      if (alive) return;
      finalizeExit(name, entry, null, null);
    }, 250);
    if (iv.unref) iv.unref();
    entry.adoptPoller = iv;
    return entry;
  }

  // Rekonsiliasi registry saat boot (N1) — lihat komentar di header.
  // Berjalan sekali saat createProcesses; tidak pernah membunuh apa
  // pun: pid salah-identitas hanya dibersihkan catatannya.
  function reconcile() {
    const defs = loadDefs();
    let changed = false;
    for (const def of defs) {
      const pid = def.lastPid;
      if (!pid || typeof pid !== 'number') continue;
      if (running.has(def.name)) continue;
      const clearPid = () => { delete def.lastPid; delete def.lastPidStart; delete def.lastBootId; changed = true; };
      if (!probeAlive(pid)) { clearPid(); continue; }
      // Boot-id / starttime tidak cocok = PID dipakai ulang (reboot
      // atau proses baru), bukan warisan kita (temuan 22). Entri lama
      // tanpa sidik jari tetap diadopsi lewat argv+cwd lalu dicatat.
      const bootNow = readBootId();
      if (def.lastBootId && bootNow && def.lastBootId !== bootNow) { clearPid(); continue; }
      if (def.lastPidStart && readProcStartTime(pid) !== String(def.lastPidStart)) { clearPid(); continue; }
      const actual = readCmdlineArgs(pid);
      if (actual && !identityMatches(def.command, actual)) { clearPid(); continue; }
      // cwd juga wajib cocok: argv sama persis dari folder lain tetap
      // proses orang lain (mis. node server.js di proyek sebelah).
      const actualCwd = readProcCwd(pid);
      if (actualCwd && def.cwd) {
        let expectedCwd = def.cwd;
        try { expectedCwd = fs.realpathSync(def.cwd); } catch { /* folder hilang: bandingkan apa adanya */ }
        if (actualCwd !== expectedCwd) { clearPid(); continue; }
      }
      adoptProcess(def, pid);
      // Catat sidik jari untuk entri lama yang belum punya.
      const start = readProcStartTime(pid);
      if (start && def.lastPidStart !== start) { def.lastPidStart = start; changed = true; }
      if (bootNow && def.lastBootId !== bootNow) { def.lastBootId = bootNow; changed = true; }
    }
    if (changed) saveDefs(defs);
  }

  function start(name, opts = {}) {
    assertNameAllowed(name, opts);
    const def = loadDefs().find((d) => d.name === name);
    if (!def) throw new Error('Server tidak ditemukan');
    if (running.has(name)) return describe(def);
    // Instal yang sedang berjalan mengunci cwd yang sama — start di
    // tengah instal bisa menabrak file yang sedang ditulis installer.
    const instBusy = installs.get(name);
    if (instBusy && !instBusy.done) {
      const e = new Error('Perintah Pasang masih berjalan — tunggu sampai selesai sebelum menyalakan server');
      e.statusCode = 409;
      throw e;
    }
    // Start manual = awal baru: batalkan restart terjadwal + status crashed.
    clearPending(name);
    crashed.delete(name);
    statFor(name).restartTimes = [];
    // Log instal terakhir (bila ada) diteruskan sebagai buffer log
    // server — output instal dan output server berbagi SATU buffer,
    // jadi riwayat instal tetap terbaca di konsol sesudah start.
    const seedLogs = instBusy ? instBusy.logs : [];
    if (instBusy) installs.delete(name);
    spawnChild(def, seedLogs);
    return describe(def);
  }

  // --- Perintah Instal (v0.14.0) ---
  // Jalankan def.installCommand SEKALI di cwd server, sebagai proses
  // lepas (bukan server): server wajib berhenti dan tidak boleh ada
  // instal lain yang sedang jalan untuk nama yang sama (keduanya 409).
  // Output mengalir ke buffer log instal dengan awalan '[instal]';
  // buffer itu yang dibaca logs() selama server berhenti, dan menjadi
  // biji buffer log server pada start() berikutnya. env server berlaku
  // juga di sini. Selesai/gagal ditulis sebagai baris log berkode exit —
  // tidak ada catatan insiden terpisah.
  function runInstall(name) {
    const def = loadDefs().find((d) => d.name === name);
    if (!def) throw new Error('Server tidak ditemukan');
    if (running.has(name)) {
      const e = new Error('Server sedang berjalan — hentikan dulu sebelum menjalankan Perintah Pasang');
      e.statusCode = 409;
      throw e;
    }
    const cur = installs.get(name);
    if (cur && !cur.done) {
      const e = new Error('Perintah Pasang sedang berjalan untuk server ini — tunggu sampai selesai');
      e.statusCode = 409;
      throw e;
    }
    if (!def.installCommand || !def.installCommand.length)
      throw new Error('Server ini belum punya Perintah Pasang — isi dulu lewat tombol Edit');
    const rec = { child: null, logs: [], startedAt: Date.now(), done: false };
    installs.set(name, rec);
    pushLogLine(rec, `[Pasang] Menjalankan: ${def.installCommand.join(' ')}  (cwd: ${def.cwd})`);
    const feedOut = makeLogFeeder(rec, '[Pasang] ');
    const feedErr = makeLogFeeder(rec, '[Pasang] ');
    let child;
    try {
      child = spawn(resolveBinary(def.installCommand[0]), def.installCommand.slice(1), { cwd: def.cwd, shell: false, env: { ...process.env, ...(def.env || {}) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      rec.done = true;
      pushLogLine(rec, `[Pasang] Gagal memulai: ${e.message}`);
      return describe(def);
    }
    rec.child = child;
    if (child.stdout) child.stdout.on('data', (c) => feedOut.push(c));
    if (child.stderr) child.stderr.on('data', (c) => feedErr.push(c));
    // Batas total Perintah Pasang: proses yang menggantung tidak boleh
    // mengunci server selamanya — bunuh seluruh grupnya saat lewat.
    const installTimeoutMs = Number.isFinite(opts.installTimeoutMs) && opts.installTimeoutMs > 0
      ? opts.installTimeoutMs : 30 * 60 * 1000;
    const killTimer = setTimeout(() => {
      if (rec.done) return;
      pushLogLine(rec, `[Pasang] Melewati batas ${Math.round(installTimeoutMs / 1000)} detik — dihentikan paksa`);
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* abaikan */ } }
      const hard = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* abaikan */ } }
      }, 5000);
      if (hard.unref) hard.unref();
    }, installTimeoutMs);
    if (killTimer.unref) killTimer.unref();
    child.on('error', (e) => {
      clearTimeout(killTimer);
      if (rec.done) return;
      rec.done = true; rec.child = null;
      pushLogLine(rec, `[Pasang] Gagal: ${e.message}`);
    });
    child.on('exit', (code, signal) => {
      clearTimeout(killTimer);
      feedOut.flush(); feedErr.flush();
      if (rec.done) return;
      rec.done = true; rec.child = null;
      if (code === 0) pushLogLine(rec, '[Pasang] Selesai (kode 0)');
      else pushLogLine(rec, `[Pasang] Gagal (kode ${code == null ? '?' : code}${signal ? ', sinyal ' + signal : ''})`);
    });
    return describe(def);
  }

  // Apakah grup proses leaderPid masih punya anggota hidup?
  // kill(-pid, 0): ESRCH = grup kosong, EPERM = ada tapi bukan milik
  // kita (tetap dihitung hidup). Tanpa /proc pun sinyal ini cukup.
  function groupAlive(leaderPid) {
    if (!leaderPid) return false;
    try { process.kill(-leaderPid, 0); return true; }
    catch (e) { return !!e && e.code === 'EPERM'; }
  }
  // Kirim sinyal ke SELURUH grup (child detached = group leader),
  // jatuh ke leader saja bila grupnya sudah tidak ada / bukan leader.
  function signalGroup(entry, sig) {
    const pid = entry.child && entry.child.pid;
    if (pid) {
      try { process.kill(-pid, sig); return; }
      catch (e) { if (e && e.code === 'EPERM') return; /* ESRCH: lanjut ke leader */ }
    }
    try { entry.child.kill(sig); } catch { /* sudah mati */ }
  }
  // Tunggu leader keluar DAN grup kosong (polling 50ms) sampai timeout.
  // Leader mati saja tidak cukup: cucu proses (grandchild) yang masih
  // hidup di grup yang sama harus ikut mati sebelum stop() resolve,
  // kalau tidak restart() men-spawn instans baru di atas sisa lama.
  function waitForExitAndGroup(entry, timeoutMs) {
    return new Promise((resolve) => {
      const pid = entry.child && entry.child.pid;
      const done = () => entry.exited && !groupAlive(pid);
      if (done()) return resolve(true);
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (done() || Date.now() - t0 >= timeoutMs) {
          clearInterval(iv);
          resolve(done());
        }
      }, 50);
      if (iv.unref) iv.unref();
    });
  }

  // stop() ASYNC: SIGTERM ke SELURUH grup dulu (bukan cuma leader —
  // wrapper seperti start.sh Nextcloud punya anak yang harus ikut
  // mati dengan sopan, bukan ditinggal yatim), beri waktu 3 detik;
  // sisa yang bandel dieskalasi SIGKILL ke grup. Resolve hanya
  // sesudah leader keluar DAN grup terverifikasi kosong (atau jalur
  // SIGKILL selesai). Entri tidak dihapus dari `running` sebelum itu,
  // jadi restart() tidak men-spawn instans kedua di atas sisa lama.
  // Tidak pernah reject.
  const STOP_TERM_MS = 3000;
  const STOP_KILL_MS = 2000;
  async function stop(name, opts = {}) {
    assertNameAllowed(name, opts);
    clearPending(name);
    crashed.delete(name);
    const r = running.get(name);
    if (!r) return true;
    r.stopping = true;
    // Proses adopsi: verifikasi identitas sekali lagi sebelum memberi
    // sinyal ke grupnya — pid/pgid bisa sudah dipakai ulang sejak
    // adopsi, dan grup asing tidak boleh ikut terbunuh.
    if (r.adopted) {
      const def = loadDefs().find((d) => d.name === name);
      const actual = readCmdlineArgs(r.child.pid);
      const actualCwd = readProcCwd(r.child.pid);
      let expectedCwd = def && def.cwd;
      if (expectedCwd) { try { expectedCwd = fs.realpathSync(expectedCwd); } catch { /* apa adanya */ } }
      if (def && ((actual && !identityMatches(def.command, actual))
        || (actualCwd && expectedCwd && actualCwd !== expectedCwd))) {
        if (running.get(name) === r) {
          running.delete(name);
          if (r.adoptPoller) { clearInterval(r.adoptPoller); r.adoptPoller = null; }
          setLastPid(name, null);
        }
        return true;
      }
    }
    signalGroup(r, 'SIGTERM');
    let empty = await waitForExitAndGroup(r, STOP_TERM_MS);
    if (!empty) {
      signalGroup(r, 'SIGKILL');
      empty = await waitForExitAndGroup(r, STOP_KILL_MS);
    }
    // finalizeExit biasanya sudah menghapus entri; paksa bersih bila
    // event exit tak kunjung tiba sesudah SIGKILL (zombie langka).
    // finalizeExit menjaga identitas child, jadi entri BARU bernama sama
    // (hasil start sesudah ini) tidak akan terhapus oleh event telat.
    if (running.get(name) === r) {
      running.delete(name);
      lastSamples.delete(name);
      statsHistory.delete(name);
      if (r.adoptPoller) { clearInterval(r.adoptPoller); r.adoptPoller = null; }
      setLastPid(name, null);
    }
    return true;
  }
  async function restart(name, opts = {}) { assertNameAllowed(name, opts); await stop(name, opts); return start(name, opts); }

  // --- Konsol stdin (Panel Server v0.13.0) ---
  // Menulis satu baris perintah ke stdin proses yang sedang jalan.
  // Jujur soal batasnya: proses ADOPSI (warisan sesi sebelumnya) tidak
  // punya ChildProcess beneran — stdin-nya tidak bisa dijangkau dari
  // sini, jadi ditolak 409 dengan arahan restart. Input TIDAK
  // dicatat mentah ke log: perintah konsol bisa memuat password/
  // token, dan log terbaca pengguna terbatas serversView — yang
  // dicatat hanya penanda bertopeng bahwa input terkirim.
  function writeInput(name, text) {
    const def = loadDefs().find((d) => d.name === name);
    if (!def) throw new Error('Server tidak ditemukan');
    const r = running.get(name);
    if (!r) throw new Error('Server tidak berjalan — konsol hanya tersedia saat server berjalan');
    if (r.adopted || !r.child.stdin) {
      const e = new Error('Server berasal dari sesi KeiNode sebelumnya. Jalankan ulang server untuk mengaktifkan konsol.');
      e.statusCode = 409;
      throw e;
    }
    if (r.child.stdin.destroyed || r.child.stdin.writableEnded) throw new Error('Konsol sudah tertutup — server mungkin sedang berhenti');
    const line = String(text == null ? '' : text);
    r.child.stdin.write(line + '\n');
    pushLogLine(r, '> *** (input konsol disembunyikan)');
    return { ok: true };
  }

  // --- Statistik live satu proses (Panel Server v0.13.0) ---
  // CPU% dari delta jiffies grup proses antar pemanggilan; sampel
  // pertama (atau delta tidak valid) -> cpuPercent null, BUKAN angka
  // karangan. memMB = total RSS grup. null bila grup tidak terbaca.
  function sampleGroupStats(name, entry) {
    const sum = sumProcessGroup(entry.child.pid);
    if (!sum) return null;
    const now = Date.now();
    const prev = lastSamples.get(name);
    let cpuPercent = null;
    if (prev && now > prev.at) {
      const dTicks = sum.ticks - prev.ticks;
      const dtSec = (now - prev.at) / 1000;
      if (dTicks >= 0 && dtSec > 0) cpuPercent = Math.round(((dTicks / CLK_TCK) / dtSec) * 100 * 10) / 10;
    }
    lastSamples.set(name, { ticks: sum.ticks, at: now });
    return { cpuPercent, memMB: Math.round((sum.rssKB / 1024) * 10) / 10 };
  }

  // --- Sampler berkala (Panel Server) ---
  // Jalan tiap 10 detik. Dua tugas: (1) v0.14.0 — ambil sampel SEMUA
  // proses yang jalan ke ring buffer riwayat (sparkline konsol, maks
  // 60 titik = ±10 menit); (2) v0.13.0 — batas RAM lunak: pelampauan
  // dicatat sebagai insiden 'mem-limit' (dijeda maks 1x/menit per
  // proses supaya store insiden tidak banjir) dan, bila limitAction
  // 'restart', proses di-restart maks 1x/5 menit. Sampel tugas (1)
  // dipakai ulang tugas (2) — /proc tidak dibaca dua kali.
  function checkMemLimits() {
    try {
      const samples = new Map(); // name -> { cpuPercent, memMB } | null
      for (const [name, entry] of running) {
        if (entry.stopping) continue;
        const s = sampleGroupStats(name, entry);
        samples.set(name, s);
        if (s && typeof s.memMB === 'number') {
          const buf = statsHistory.get(name) || [];
          buf.push({ t: Date.now(), cpu: s.cpuPercent, memMB: s.memMB });
          while (buf.length > HISTORY_MAX_POINTS) buf.shift();
          statsHistory.set(name, buf);
        }
      }
      for (const def of loadDefs()) {
        if (!(def.memLimitMB > 0)) continue;
        const r = running.get(def.name);
        if (!r || r.stopping) continue;
        const s = samples.get(def.name);
        if (!s || typeof s.memMB !== 'number') continue;
        const ls = limitState.get(def.name) || { lastRestartAt: 0, lastIncidentAt: 0 };
        const now = Date.now();
        const d = memLimitDecision({ memMB: s.memMB, limitMB: def.memLimitMB, limitAction: def.limitAction, lastRestartAt: ls.lastRestartAt, now });
        if (!d.exceeded) continue;
        if (now - ls.lastIncidentAt >= LIMIT_INCIDENT_MIN_MS) {
          ls.lastIncidentAt = now;
          addIncident(def.name, 'mem-limit', `RAM server ${s.memMB} MB melewati batas lunak ${def.memLimitMB} MB`);
          pushLogLine(r, `[Batas RAM lunak] Pemakaian ${s.memMB} MB melewati batas ${def.memLimitMB} MB`);
        }
        if (d.shouldRestart) {
          ls.lastRestartAt = now;
          pushLogLine(r, '[Batas RAM lunak] Batas terlampaui — server dijalankan ulang otomatis (maksimal 1 kali per 5 menit)');
          addIncident(def.name, 'mem-limit', `Server dijalankan ulang otomatis karena RAM ${s.memMB} MB melewati batas lunak ${def.memLimitMB} MB`);
          Promise.resolve(restart(def.name, { internal: true })).catch(() => {});
        }
        limitState.set(def.name, ls);
      }
    } catch { /* sampler tidak boleh menjatuhkan server */ }
  }
  const limitTimer = setInterval(checkMemLimits, LIMIT_CHECK_MS);
  if (limitTimer.unref) limitTimer.unref();

  // Jalankan semua proses bertanda autostart — dipanggil server saat boot.
  // Best-effort: kegagalan satu proses dicatat, tidak menggagalkan boot.
  // Proses yang baru DIADOPSI oleh reconcile() sudah ada di peta running,
  // jadi start() di bawah jadi no-op untuk mereka — tidak ada spawn
  // ganda yang berebut port (inti perbaikan N1).
  function startAutostart() {
    const results = [];
    for (const def of loadDefs()) {
      if (def.autostart !== true) continue;
      try { start(def.name, { internal: true }); results.push({ name: def.name, ok: true }); }
      catch (e) { results.push({ name: def.name, ok: false, error: e.message }); }
    }
    return results;
  }

  // --- Pemakaian disk cwd (v0.14.0) ---
  // Jalan rekursif sinkron dengan plafon DISK_MAX_ENTRIES entri;
  // symlink TIDAK diikuti (dihitung sebagai entri saja, tidak pernah
  // kabur dari cwd). Lewat plafon -> { mb: null, partial: true }:
  // lebih baik mengaku tidak tahu daripada menyajikan angka parsial
  // sebagai angka pasti. Hasil di-cache 60 detik per proses (kunci:
  // nama + cwd) karena describe() dipanggil polling UI tiap 3 detik.
  function diskUsageOf(name, cwd) {
    const cached = diskCache.get(name);
    const now = Date.now();
    if (cached && cached.cwd === cwd && now - cached.at < DISK_CACHE_MS) return cached;
    let result;
    if (!cwd || !fs.existsSync(cwd)) {
      result = { cwd, at: now, mb: null, partial: false };
    } else {
      let entries = 0; let bytes = 0; let partial = false;
      const stack = [cwd];
      while (stack.length && !partial) {
        const dir = stack.pop();
        let list;
        try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of list) {
          entries++;
          if (entries > DISK_MAX_ENTRIES) { partial = true; break; }
          const full = path.join(dir, e.name);
          if (e.isDirectory()) stack.push(full);
          else if (e.isFile()) { try { bytes += fs.statSync(full).size; } catch { /* abaikan */ } }
        }
      }
      result = { cwd, at: now, mb: partial ? null : Math.round((bytes / (1024 * 1024)) * 10) / 10, partial };
    }
    diskCache.set(name, result);
    return result;
  }

  // Bersihkan log proses (v0.14.0): log KeiNode murni buffer memori
  // (ring buffer per entri running di modul ini — tidak ada file log
  // per proses), jadi mengosongkan buffer sudah seluruh ceritanya.
  // Log hanya ada selama proses jalan; proses berhenti -> error jujur.
  function clearLogs(name) {
    const def = loadDefs().find((d) => d.name === name);
    if (!def) throw new Error('Server tidak ditemukan');
    const r = running.get(name);
    if (r) { r.logs.length = 0; return { ok: true }; }
    // Server berhenti tapi ada log instal terakhir — itu yang dibaca
    // konsol saat ini, jadi itu pula yang boleh dibersihkan.
    const inst = installs.get(name);
    if (inst && inst.done) { inst.logs.length = 0; return { ok: true }; }
    if (inst) throw new Error('Perintah Pasang masih berjalan — log belum dapat dikosongkan');
    throw new Error('Server tidak berjalan — log hanya tersedia saat server berjalan');
  }

  function describe(def) {
    const r = running.get(def.name);
    const st = stats.get(def.name);
    // Statistik live (Panel Server): hanya untuk proses yang jalan.
    // cpuPercent/memMB bisa null per-field (sampel pertama / /proc
    // gagal) — UI menampilkan '—', tidak pernah angka karangan.
    let procStats = null;
    if (r) {
      const s = sampleGroupStats(def.name, r);
      procStats = {
        cpuPercent: s ? s.cpuPercent : null,
        memMB: s ? s.memMB : null,
        uptimeSec: Math.floor((Date.now() - r.startedAt) / 1000),
      };
    }
    // env (v0.14.0): API hanya boleh melihat NAMA kunci + topeng —
    // nilainya bisa berisi rahasia dan tidak pernah dikembalikan
    // sesudah dibuat. envKeys disediakan untuk UI (daftar nama saja).
    const envObj = def.env || {};
    const envKeys = Object.keys(envObj);
    const envMasked = {};
    for (const k of envKeys) envMasked[k] = '***';
    const du = diskUsageOf(def.name, def.cwd);
    const inst = installs.get(def.name);
    return {
      name: def.name, command: def.command, cwd: def.cwd,
      autostart: def.autostart === true, watchdog: def.watchdog === true,
      memLimitMB: def.memLimitMB || 0, limitAction: def.limitAction || 'none',
      // Perintah Instal bukan rahasia — dikembalikan apa adanya supaya
      // form Edit bisa mengisinya kembali; installing = run instal
      // sedang berjalan (transient, tidak disimpan).
      installCommand: def.installCommand || null,
      installing: !!inst && !inst.done,
      env: envMasked, envKeys,
      diskMB: du.mb, diskPartial: du.partial,
      status: r ? 'running' : (crashed.has(def.name) ? 'crashed' : 'stopped'),
      port: detectPort(def),
      pid: r ? r.child.pid : null,
      adopted: r ? !!r.adopted : false,
      uptimeSeconds: r ? Math.floor((Date.now() - r.startedAt) / 1000) : null,
      stats: procStats,
      statsHistory: r ? (statsHistory.get(def.name) || []).slice() : [],
      restartCount: st ? st.restartCount : 0,
      lastExit: st ? st.lastExit : null,
      pendingRestart: pending.has(def.name),
    };
  }
  function list() {
    const defs = loadDefs();
    // Cache disk dipangkas (temuan 48): entri proses yang sudah
    // dihapus / basi tidak menumpuk selamanya.
    if (diskCache.size > defs.length) {
      const names = new Set(defs.map((d) => d.name));
      for (const key of [...diskCache.keys()]) if (!names.has(key)) diskCache.delete(key);
    }
    return defs.map(describe);
  }
  function logs(name) {
    const r = running.get(name);
    if (r) return r.logs.slice();
    // Server berhenti: konsol menampilkan log Perintah Instal terakhir
    // (sedang berjalan maupun sudah selesai) bila ada.
    const inst = installs.get(name);
    return inst ? inst.logs.slice() : [];
  }

  // Boot: rekonsiliasi pid warisan SEBELUM server sempat autostart —
  // proses adopsi harus sudah terlacak saat startAutostart() berjalan.
  reconcile();

  function templates() { return PROCESS_TEMPLATES.map((t) => ({ ...t, command: t.command ? t.command.slice() : t.command })); }

  return { register, update, unregister, start, stop, restart, list, logs, clearLogs, startAutostart, getIncidents, addIncident, reconcile, writeInput, templates, checkMemLimits, runInstall };
}
module.exports = {
  createProcesses,
  // Logika murni watchdog — dipakai smoke test tanpa menunggu crash beneran.
  watchdogLogic: {
    pruneWindow, countInWindow, shouldGiveUp, nextBackoffDelay,
    WATCHDOG_BACKOFFS, WATCHDOG_MAX_RESTARTS, WATCHDOG_WINDOW_MS,
  },
  // Probe identitas rekonsiliasi (N1) — dipakai smoke test langsung.
  processIdentity: { probeAlive, readCmdlineArgs, readProcCwd, identityMatches, isReservedProcessName, readBootId, readProcStartTime },
  // Panel Server (v0.13.0): template egg + keputusan batas RAM lunak
  // (murni, di-unit-test) + probe statistik grup /proc.
  panelLogic: {
    PROCESS_TEMPLATES, memLimitDecision,
    LIMIT_CHECK_MS, LIMIT_RESTART_MIN_MS,
    readProcStat, readProcRssKB, sumProcessGroup,
    // v0.14.0: validasi env per server (murni, di-unit-test).
    validateEnv, HISTORY_MAX_POINTS, DISK_MAX_ENTRIES,
    detectPort,
  },
};
