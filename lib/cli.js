'use strict';
// CLI KeiNode (v0.47.0): status kaya, doctor, logs berwarna, dan TUI
// interaktif untuk perintah `keinode` tanpa argumen di terminal.
// Shell `keinode` tetap pemilik pidfile + start/stop/restart (identitas
// pid terverifikasi di sana); berkas ini hanya membaca keadaan dan
// menampilkan. Nol dependensi, Node >= 13 (tanpa sintaks/API di atasnya).
// Warna hanya bila stdout terminal sungguhan dan NO_COLOR tidak
// disetel — pipe/redirect/log selalu teks polos tanpa kode ANSI.
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile, spawnSync } = require('child_process');
const { tailLinesFromFile } = require('./logrotate');

const PROJECT_DIR = path.join(__dirname, '..');
const DATA_DIR = process.env.KEINODE_DATA_DIR || path.join(PROJECT_DIR, 'data');
const CONFIG_DIR = process.env.KEINODE_CONFIG_DIR || path.join(PROJECT_DIR, 'config');
const LOG_FILE = path.join(DATA_DIR, 'keinode.log');

function colorsEnabled(stream) {
  // NO_COLOR: kehadirannya saja menonaktifkan warna (termasuk nilai
  // kosong), sesuai konvensi no-color.org.
  return !!(stream && stream.isTTY) && !('NO_COLOR' in process.env)
    && process.env.TERM !== 'dumb';
}
function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}
function makeColors(enabled) {
  const wrap = (code) => (enabled ? (s) => '\x1b[' + code + 'm' + s + '\x1b[0m' : (s) => String(s));
  return {
    green: wrap(32), yellow: wrap(33), red: wrap(31), cyan: wrap(36),
    dim: wrap(90), bold: wrap(1),
  };
}

function version() {
  try { return require(path.join(PROJECT_DIR, 'package.json')).version; } catch { return '?'; }
}

function formatUptime(seconds) {
  let s = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  if (d > 0) return d + ' hari ' + h + ' jam';
  if (h > 0) return h + ' jam ' + m + ' mnt';
  if (m > 0) return m + ' mnt ' + s + ' dtk';
  return s + ' dtk';
}
function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(0) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}
function bar(percent, width) {
  const w = width || 16;
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const filled = Math.round((p / 100) * w);
  let out = '';
  for (let i = 0; i < w; i++) out += i < filled ? '█' : '░';
  return out;
}
function percentColor(c, percent) {
  if (percent >= 90) return c.red;
  if (percent >= 70) return c.yellow;
  return c.green;
}

// Warna per level log: error merah, warn kuning, ok/jalan hijau,
// sisanya apa adanya. Tanpa warna = baris dikembalikan utuh.
function colorizeLogLine(line, c) {
  const s = String(line);
  if (/\b(ERROR|FATAL|uncaughtException|gagal|Error:)/i.test(s)) return c.red(s);
  if (/\b(WARN|WARNING|peringatan|deprecated)\b/i.test(s) || s.indexOf('[!]') !== -1) return c.yellow(s);
  if (s.indexOf('[ok]') !== -1 || /KeiNode jalan|listening|online/i.test(s)) return c.green(s);
  return s;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function settings() {
  const s = readJson(path.join(CONFIG_DIR, 'settings.json'));
  return s && typeof s === 'object' ? s : {};
}
function lanIp() {
  const ifaces = os.networkInterfaces() || {};
  let fallback = null;
  for (const name of Object.keys(ifaces)) {
    for (const a of ifaces[name] || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) {
        if (name.indexOf('wlan') === 0) return a.address;
        if (!fallback && name.indexOf('tun') !== 0) fallback = a.address;
      }
    }
  }
  return fallback;
}

// CPU% dari delta /proc/stat dua sampel; null bila tidak terbaca
// (SELinux Android bisa mengunci /proc/stat — jujur, bukan karangan).
function readProcStat() {
  try {
    const parts = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0]
      .trim().split(/\s+/).slice(1).map(Number);
    if (parts.length < 4) return null;
    return { idle: parts[3] + (parts[4] || 0), total: parts.reduce((a, b) => a + b, 0) };
  } catch { return null; }
}
function cpuPercent() {
  return new Promise((resolve) => {
    const a = readProcStat();
    if (!a) return resolve(null);
    setTimeout(() => {
      const b = readProcStat();
      if (!b || b.total - a.total <= 0) return resolve(null);
      resolve(Math.max(0, Math.min(100, Math.round((1 - (b.idle - a.idle) / (b.total - a.total)) * 100))));
    }, 120);
  });
}
function memoryInfo() {
  try {
    const text = fs.readFileSync('/proc/meminfo', 'utf8');
    const total = /MemTotal:\s+(\d+)\s+kB/.exec(text);
    const avail = /MemAvailable:\s+(\d+)\s+kB/.exec(text);
    if (total && avail) {
      const t = Number(total[1]) * 1024;
      const free = Number(avail[1]) * 1024;
      return { total: t, free, used: t - free, usedPercent: Math.round(((t - free) / t) * 100) };
    }
  } catch { /* fallback os di bawah */ }
  const total = os.totalmem();
  const free = os.freemem();
  return { total, free, used: total - free, usedPercent: total ? Math.round(((total - free) / total) * 100) : null };
}
function cpuCount() {
  const n = (os.cpus() || []).length;
  if (n > 0) return n;
  try {
    const m = fs.readFileSync('/proc/cpuinfo', 'utf8').match(/^processor\s*:/gm);
    if (m && m.length) return m.length;
  } catch { /* abaikan */ }
  return 0;
}
// Uptime proses panel dari /proc/<pid>/stat (starttime tick sejak boot)
// + btime /proc/stat. CLK_TCK diasumsikan 100 (standar Linux/Android).
function processUptimeSeconds(pid) {
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    const afterComm = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const startTicks = Number(afterComm[19]); // field 22 keseluruhan
    const btime = /^btime\s+(\d+)/m.exec(fs.readFileSync('/proc/stat', 'utf8'));
    if (!startTicks || !btime) return null;
    const startedAt = Number(btime[1]) + startTicks / 100;
    return Math.max(0, Math.floor(Date.now() / 1000 - startedAt));
  } catch { return null; }
}
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}
function managedProcesses() {
  const defs = readJson(path.join(DATA_DIR, 'processes.json'));
  if (!Array.isArray(defs)) return { total: 0, running: 0 };
  let running = 0;
  for (const d of defs) {
    if (d && typeof d.lastPid === 'number' && pidAlive(d.lastPid)) running++;
  }
  return { total: defs.length, running };
}

// Status publik lokal (tanpa login): hostname, uptime perangkat,
// baterai. Timeout pendek — status CLI tidak boleh menggantung.
function fetchPublicStatus(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/public/status', timeout: 800 }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
function batteryFallback() {
  return new Promise((resolve) => {
    execFile('termux-battery-status', [], { timeout: 2500 }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const b = JSON.parse(stdout);
        if (b && typeof b.percentage === 'number') {
          return resolve({ percent: b.percentage, charging: b.status === 'CHARGING' || b.status === 'FULL' });
        }
      } catch { /* abaikan */ }
      resolve(null);
    });
  });
}

async function collectStatus(pid, port) {
  const pub = pid ? await fetchPublicStatus(port) : null;
  const battery = (pub && pub.battery) || await batteryFallback();
  return {
    pid: pid || 0,
    port,
    version: version(),
    hostname: (pub && pub.hostname) || os.hostname(),
    deviceUptime: pub && typeof pub.uptimeSeconds === 'number' ? pub.uptimeSeconds : Math.floor(os.uptime()),
    panelUptime: pid ? processUptimeSeconds(pid) : null,
    cpuPercent: await cpuPercent(),
    cpuCount: cpuCount(),
    loadavg: os.loadavg(),
    memory: memoryInfo(),
    battery,
    processes: managedProcesses(),
    lanMode: settings().lanMode === true,
    lanIp: lanIp(),
    nodeVersion: process.version,
  };
}

function renderStatus(info, c) {
  const lines = [];
  lines.push(c.bold('KEINODE') + ' ' + c.dim('v' + info.version + ' · ' + info.hostname + ' · Node ' + info.nodeVersion));
  if (info.pid) lines.push('Status   : ' + c.green('running (pid ' + info.pid + ')'));
  else lines.push('Status   : ' + c.yellow('stopped') + c.dim(' — nyalakan: keinode start'));
  let panel = 'http://127.0.0.1:' + info.port;
  if (info.lanMode && info.lanIp) panel += '  ·  LAN http://' + info.lanIp + ':' + info.port;
  else if (info.lanMode) panel += '  ·  Mode LAN aktif';
  lines.push('Panel    : ' + panel);
  let up = 'perangkat ' + formatUptime(info.deviceUptime);
  if (info.panelUptime != null) up += ' · panel ' + formatUptime(info.panelUptime);
  lines.push('Uptime   : ' + up);
  if (info.cpuPercent != null) {
    lines.push('CPU      : ' + percentColor(c, info.cpuPercent)(bar(info.cpuPercent))
      + ' ' + info.cpuPercent + '%  ' + c.dim('(' + info.cpuCount + ' core, load '
      + info.loadavg.map((n) => n.toFixed(2)).join(' ') + ')'));
  } else {
    lines.push('CPU      : ' + c.dim('tidak terbaca') + '  ' + c.dim('(' + info.cpuCount + ' core, load '
      + info.loadavg.map((n) => n.toFixed(2)).join(' ') + ')'));
  }
  const mem = info.memory;
  lines.push('RAM      : ' + percentColor(c, mem.usedPercent)(bar(mem.usedPercent))
    + ' ' + mem.usedPercent + '%  ' + c.dim(formatBytes(mem.used) + ' / ' + formatBytes(mem.total)));
  if (info.battery) {
    lines.push('Baterai  : ' + info.battery.percent + '%' + (info.battery.charging ? c.dim(' (mengisi)') : ''));
  } else {
    lines.push('Baterai  : ' + c.dim('tidak tersedia (pasang Termux:API untuk membacanya)'));
  }
  lines.push('Proses   : ' + (info.processes.total
    ? info.processes.running + ' dari ' + info.processes.total + ' server terkelola jalan'
    : c.dim('belum ada server terkelola')));
  return lines.join('\n');
}

async function cmdStatus(pid, port) {
  const c = makeColors(colorsEnabled(process.stdout));
  const info = await collectStatus(pid, port);
  process.stdout.write(renderStatus(info, c) + '\n');
  return 0;
}

// ---------- doctor ----------
function portProbe(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    const done = (v) => { try { sock.destroy(); } catch { /* abaikan */ } resolve(v); };
    sock.setTimeout(700, () => done(false));
    sock.on('connect', () => done(true));
    sock.on('error', () => done(false));
  });
}
function writable(dir) {
  try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
}
function commandExists(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) {
    if (!d) continue;
    try { fs.accessSync(path.join(d, name), fs.constants.X_OK); return true; } catch { /* lanjut */ }
  }
  return false;
}

async function runDoctor(pid, port) {
  const checks = [];
  const add = (level, label, detail, fix) => checks.push({ level, label, detail, fix: fix || null });

  const major = Number((/^v(\d+)/.exec(process.version) || [])[1] || 0);
  if (major >= 13) add('ok', 'Node.js ' + process.version, 'memenuhi syarat >= 13');
  else add('fail', 'Node.js ' + process.version, 'terlalu lama, KeiNode butuh >= 13', 'pkg update && pkg upgrade nodejs');
  if (major === 13) {
    add('warn', 'Node 13 end-of-life', 'tidak ada patch keamanan sejak 2020',
      'bila perangkat bisa naik versi, perbarui Node; jangan ekspos panel Node 13 ke internet');
  }

  const listening = await portProbe(port);
  if (pid && listening) add('ok', 'Port ' + port, 'panel menjawab di 127.0.0.1:' + port + ' (pid ' + pid + ')');
  else if (pid && !listening) add('fail', 'Port ' + port, 'pidfile ada (pid ' + pid + ') tapi panel tidak menjawab', 'keinode logs, lalu keinode restart');
  else if (!pid && listening) add('warn', 'Port ' + port, 'dipakai proses lain, bukan KeiNode dari pidfile', 'ganti port: PORT=8081 keinode start, atau hentikan proses itu');
  else add('ok', 'Port ' + port, 'bebas, KeiNode belum jalan');

  for (const pair of [['config/', CONFIG_DIR], ['data/', DATA_DIR]]) {
    if (writable(pair[1])) add('ok', 'Folder ' + pair[0], 'bisa ditulis');
    else add('fail', 'Folder ' + pair[0], 'tidak bisa ditulis: ' + pair[1], 'periksa izin folder project, lalu ./install.sh');
  }
  const authFile = path.join(CONFIG_DIR, 'auth.json');
  if (fs.existsSync(authFile)) {
    const mode = fs.statSync(authFile).mode & 0o777;
    if (mode === 0o600) add('ok', 'config/auth.json', 'izin 0600');
    else add('warn', 'config/auth.json', 'izin 0' + mode.toString(8) + ', seharusnya 0600', 'chmod 600 config/auth.json');
  } else {
    add('warn', 'Akun pertama', 'belum dibuat (setup belum selesai)', 'keinode start, buka panel, buat akun sebelum menyalakan Mode LAN/tunnel');
  }

  if (process.env.PREFIX) {
    const link = path.join(process.env.PREFIX, 'bin', 'keinode');
    let target = null;
    try { target = fs.readlinkSync(link); } catch { /* bukan symlink */ }
    if (target === path.join(PROJECT_DIR, 'keinode')) add('ok', 'Perintah keinode', link + ' terpasang');
    else add('warn', 'Perintah keinode', 'symlink $PREFIX/bin/keinode belum menunjuk project ini', './install.sh dari folder project');
  }

  const bootFile = path.join(os.homedir(), '.termux', 'boot', 'keinode-boot.sh');
  if (fs.existsSync(bootFile)) {
    // KEINODE_DIR di skrip boot wajib menunjuk project INI (installer
    // menulis $PWD saat install) — project yang dipindah membuat
    // autostart diam-diam menunjuk folder lama.
    let bootDir = null;
    try {
      const m = /^KEINODE_DIR=(?:"([^"]*)"|'([^']*)'|(\S+))\s*$/m.exec(fs.readFileSync(bootFile, 'utf8'));
      if (m) bootDir = (m[1] || m[2] || m[3] || '').replace(/^\$HOME(?=\/|$)/, os.homedir()).replace(/^~(?=\/|$)/, os.homedir());
    } catch { /* terbaca di bawah sebagai tidak terverifikasi */ }
    if (bootDir && path.resolve(bootDir) === path.resolve(PROJECT_DIR)
      && fs.existsSync(path.join(bootDir, 'keinode'))) {
      add('ok', 'Termux:Boot', 'skrip autostart terpasang dan KEINODE_DIR menunjuk project ini');
    } else {
      add('warn', 'Termux:Boot', 'skrip autostart ada tetapi KEINODE_DIR '
        + (bootDir ? 'menunjuk ' + bootDir : 'tidak terbaca')
        + ', bukan project ini (' + PROJECT_DIR + ')',
      './install.sh dari folder project ini untuk menulis ulang KEINODE_DIR');
    }
  } else add('warn', 'Termux:Boot', 'skrip autostart belum ada, KeiNode tidak nyala sendiri sesudah reboot',
    'pasang app Termux:Boot, buka sekali, lalu ./install.sh');

  const battery = await batteryFallback();
  if (battery) {
    add('ok', 'Baterai', battery.percent + '%' + (battery.charging ? ' (mengisi)' : ''));
    if (!battery.charging && battery.percent <= 20) {
      add('warn', 'Baterai rendah', battery.percent + '% dan tidak mengisi', 'colok charger; atur baterai Termux ke Unrestricted');
    }
  } else if (commandExists('termux-battery-status')) {
    add('warn', 'Baterai', 'termux-battery-status ada tapi tidak menjawab', 'pastikan app Termux:API terpasang dari sumber yang sama');
  } else {
    add('warn', 'Baterai', 'tidak terbaca (Termux:API belum ada)', 'pkg install termux-api + pasang app Termux:API');
  }
  add('info', 'Baterai Termux', 'Android bisa membunuh Termux di latar belakang',
    'Pengaturan Android > Aplikasi > Termux > Baterai > Unrestricted');

  if (settings().lanMode === true) {
    add('warn', 'Mode LAN aktif', 'panel terbuka ke WiFi yang sama', 'matikan di Pengaturan bila tidak dipakai');
  } else {
    add('ok', 'Mode LAN', 'mati, panel hanya dari HP ini');
  }
  return checks;
}

function renderDoctor(checks, c) {
  const marks = { ok: c.green('[ok]'), warn: c.yellow('[!]'), fail: c.red('[x]'), info: c.dim('[info]') };
  const lines = [c.bold('KEINODE DOCTOR') + ' ' + c.dim('v' + version())];
  let ok = 0; let warn = 0; let fail = 0;
  for (const ch of checks) {
    if (ch.level === 'ok') ok++;
    else if (ch.level === 'warn') warn++;
    else if (ch.level === 'fail') fail++;
    lines.push(marks[ch.level] + ' ' + ch.label + c.dim(' — ' + ch.detail));
    if (ch.fix) lines.push('     ' + c.dim('-> ' + ch.fix));
  }
  lines.push('');
  lines.push('Ringkasan: ' + ok + ' ok, ' + warn + ' peringatan, ' + fail + ' masalah');
  return lines.join('\n');
}

async function cmdDoctor(pid, port) {
  const c = makeColors(colorsEnabled(process.stdout));
  const checks = await runDoctor(pid, port);
  process.stdout.write(renderDoctor(checks, c) + '\n');
  return checks.some((ch) => ch.level === 'fail') ? 1 : 0;
}

// ---------- logs ----------
function tailLines(file, count) {
  // Helper seek bersama (lib/logrotate): hanya ekor berkas yang
  // dibaca, log MB-an tidak dimuat utuh ke memori.
  if (!fs.existsSync(file)) return null;
  return tailLinesFromFile(file, count);
}

function cmdLogs(linesWanted, follow) {
  const c = makeColors(colorsEnabled(process.stdout));
  const initial = tailLines(LOG_FILE, linesWanted);
  if (initial === null) {
    process.stdout.write('[info] Belum ada log (' + LOG_FILE + ') — jalankan keinode start dulu.\n');
    return Promise.resolve(0);
  }
  for (const line of initial) process.stdout.write(colorizeLogLine(line, c) + '\n');
  if (!follow) return Promise.resolve(0);
  process.stdout.write(c.dim('--- mengikuti log, Ctrl+C untuk berhenti ---') + '\n');
  return new Promise((resolve) => {
    let size = 0;
    try { size = fs.statSync(LOG_FILE).size; } catch { size = 0; }
    let partial = '';
    let done = false;
    const onSigint = () => {
      if (done) return;
      done = true;
      cleanup();
      resolve(0);
    };
    // Byte Ctrl+C mentah (terminal tanpa ISIG / pty uji) juga berhenti;
    // di terminal biasa SIGINT di atas yang bekerja.
    const onStdin = (buf) => { if (buf.indexOf(3) !== -1) onSigint(); };
    const cleanup = () => {
      fs.unwatchFile(LOG_FILE);
      process.removeListener('SIGINT', onSigint);
      if (process.stdin.isTTY) {
        process.stdin.removeListener('data', onStdin);
        // stdin yang di-resume untuk menangkap Ctrl+C mentah wajib
        // di-pause lagi, kalau tidak proses tidak pernah keluar
        // sesudah logs -f berhenti (mis. dari menu TUI).
        process.stdin.pause();
      }
    };
    process.on('SIGINT', onSigint);
    if (process.stdin.isTTY) { process.stdin.resume(); process.stdin.on('data', onStdin); }
    fs.watchFile(LOG_FILE, { interval: 300 }, (curr) => {
      if (curr.size < size) { size = 0; partial = ''; } // rotasi/truncate
      if (curr.size === size) return;
      const stream = fs.createReadStream(LOG_FILE, { start: size, end: curr.size - 1, encoding: 'utf8' });
      size = curr.size;
      stream.on('data', (chunk) => {
        const parts = (partial + chunk).split('\n');
        partial = parts.pop();
        for (const line of parts) process.stdout.write(colorizeLogLine(line, c) + '\n');
      });
      stream.on('error', () => { /* berkas berganti di tengah baca */ });
    });
  });
}

// ---------- info tunnel ----------
function tunnelInfo(c) {
  const lines = [];
  const lan = settings().lanMode === true;
  const panelPort = validPort(process.env.PORT || 8080) || 8080;
  lines.push('Panel    : http://127.0.0.1:' + panelPort
    + (lan && lanIp() ? '  ·  LAN http://' + lanIp() + ':' + panelPort : ''));
  lines.push('Mode LAN : ' + (lan ? c.yellow('aktif') : 'mati'));
  lines.push('cloudflared: ' + (commandExists('cloudflared') ? 'terpasang' : c.dim('belum terpasang (pkg install cloudflared)')));
  lines.push('ssh      : ' + (commandExists('ssh') ? 'terpasang (Pinggy bisa dipakai)' : c.dim('belum terpasang (pkg install openssh)')));
  // URL tunnel terakhir yang terlihat di log server — dinyatakan
  // sebagai catatan log, bukan status hidup (status asli di panel).
  const tail = tailLines(LOG_FILE, 400) || [];
  let lastUrl = null;
  for (const line of tail) {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com|https:\/\/[a-z0-9.-]*pinggy[a-z0-9.-]*/i.exec(line);
    if (m) lastUrl = m[0];
  }
  lines.push('Tunnel   : ' + (lastUrl
    ? 'URL terakhir di log: ' + lastUrl + c.dim(' (cek panel untuk status hidupnya)')
    : c.dim('belum ada URL tunnel di log; nyalakan dari panel > Tunnel')));
  return lines.join('\n');
}

// ---------- TUI ----------
const MENU_ITEMS = [
  { id: 'status', label: 'Status', hint: 'keadaan panel + perangkat' },
  { id: 'start', label: 'Start', hint: 'nyalakan KeiNode di latar belakang' },
  { id: 'stop', label: 'Stop', hint: 'hentikan KeiNode' },
  { id: 'restart', label: 'Restart', hint: 'berhenti, tunggu, nyala lagi' },
  { id: 'logs', label: 'Logs', hint: '50 baris log terakhir' },
  { id: 'tunnel', label: 'Info Tunnel', hint: 'panel, LAN, cloudflared, Pinggy' },
  { id: 'doctor', label: 'Doctor', hint: 'cek Node, port, izin, boot, baterai' },
  { id: 'quit', label: 'Keluar', hint: 'q' },
];
function nextIndex(current, delta, total) {
  return ((current + delta) % total + total) % total;
}

function runTui(pid, port) {
  const stdin = process.stdin;
  const stdout = process.stdout;
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.resolve(null); // shell menampilkan usage
  }
  const c = makeColors(colorsEnabled(stdout));
  let selected = 0;
  let running = true;
  let finishWaitKey = null; // resolver waitKey aktif, dilepas finish()

  function render() {
    const lines = [];
    lines.push(c.green('   __ ___________  ______  ___  ____'));
    lines.push(c.green('  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/'));
    lines.push(c.green(' / ,< / _/_/ //    / /_/ / // / _/'));
    lines.push(c.green('/_/|_/___/___/_/|_/\\____/____/___/'));
    lines.push(c.dim('v' + version() + ' ') + c.green('|') + c.dim(' KEINODE — panah/j-k pilih, Enter jalan, q keluar'));
    lines.push('');
    MENU_ITEMS.forEach((item, i) => {
      if (i === selected) lines.push(c.green('> ') + c.bold(item.label) + '  ' + c.dim(item.hint));
      else lines.push('  ' + item.label + '  ' + c.dim(item.hint));
    });
    stdout.write('\x1b[H\x1b[2J' + lines.join('\n') + '\n');
  }
  function restore() {
    try { stdin.setRawMode(false); } catch { /* abaikan */ }
    stdout.write('\x1b[?25h');
    stdin.pause();
  }
  function waitKey() {
    return new Promise((resolve) => {
      stdout.write(c.dim('\nTekan tombol apa saja untuk kembali ke menu…'));
      stdin.setRawMode(true);
      stdin.resume();
      const onKey = (buf) => {
        finishWaitKey = null;
        // Ctrl+C mentah di raw mode = keluar, bukan kembali ke menu.
        if (buf.indexOf(3) !== -1) { finishTui(); }
        resolve();
      };
      finishWaitKey = () => { stdin.removeListener('data', onKey); resolve(); };
      stdin.once('data', onKey);
    });
  }
  // Diisi di dalam Promise menu di bawah; waitKey memanggilnya untuk
  // Ctrl+C mentah. SIGINT sungguhan juga mendarat ke finish yang sama,
  // termasuk saat aksi/waitKey berjalan — raw mode selalu dipulihkan
  // dan tidak ada promise yang menggantung.
  let finishTui = () => {};
  async function act(item) {
    restore();
    stdout.write('\n');
    if (item.id === 'tunnel') {
      stdout.write(tunnelInfo(c) + '\n');
    } else if (item.id === 'status') {
      await cmdStatus(currentPid(), port);
    } else if (item.id === 'doctor') {
      await cmdDoctor(currentPid(), port);
    } else if (item.id === 'logs') {
      await cmdLogs(50, false);
    } else {
      // start/stop/restart lewat shell CLI yang sama (pidfile +
      // verifikasi identitas tetap satu jalur).
      spawnSync(path.join(PROJECT_DIR, 'keinode'), [item.id], { stdio: 'inherit', env: process.env });
    }
    if (!running) return; // SIGINT saat aksi: jangan masuk waitKey raw
    await waitKey();
  }
  function currentPid() {
    try {
      const n = Number(fs.readFileSync(path.join(DATA_DIR, 'keinode.pid'), 'utf8').trim());
      return pidAlive(n) ? n : 0;
    } catch { return 0; }
  }

  return new Promise((resolve) => {
    const finish = () => {
      if (!running) return;
      running = false;
      stdin.removeListener('data', onData);
      if (finishWaitKey) { const release = finishWaitKey; finishWaitKey = null; release(); }
      process.removeListener('SIGINT', finish);
      process.removeListener('SIGTERM', finish);
      restore();
      stdout.write('\n');
      resolve(0);
    };
    finishTui = finish;
    let busy = false;
    const onData = async (buf) => {
      if (busy) return;
      const s = buf.toString('utf8');
      if (s === 'q' || s === '\x03') return finish();
      if (s === '\x1b[A' || s === 'k') { selected = nextIndex(selected, -1, MENU_ITEMS.length); render(); return; }
      if (s === '\x1b[B' || s === 'j') { selected = nextIndex(selected, 1, MENU_ITEMS.length); render(); return; }
      if (s === '\r' || s === '\n') {
        const item = MENU_ITEMS[selected];
        if (item.id === 'quit') return finish();
        busy = true;
        stdin.removeListener('data', onData);
        try { await act(item); } catch { /* aksi gagal tidak menjatuhkan menu */ }
        if (!running) return;
        busy = false;
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on('data', onData);
        render();
      }
    };
    process.on('SIGINT', finish);
    process.on('SIGTERM', finish);
    stdin.setRawMode(true);
    stdin.resume();
    stdout.write('\x1b[?25l');
    stdin.on('data', onData);
    render();
    void pid;
  });
}

// ---------- entri ----------
function parseArgs(argv) {
  const out = { cmd: argv[0] || '', pid: 0, port: validPort(process.env.PORT || 8080), lines: 100, follow: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pid') out.pid = Number(argv[++i]) || 0;
    else if (a === '--port') out.port = validPort(argv[++i]);
    else if (a === '--lines') out.lines = Math.max(1, Number(argv[++i]) || 100);
    else if (a === '-f' || a === '--follow') out.follow = true;
  }
  return out;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (['status', 'doctor', 'tui'].includes(args.cmd) && !args.port) {
    process.stderr.write('PORT tidak valid: "' + (process.env.PORT || '') + '" — pakai bilangan bulat 1–65535, mis. PORT=8080 keinode ' + args.cmd + '\n');
    return 2;
  }
  if (args.cmd === 'status') return cmdStatus(args.pid, args.port);
  if (args.cmd === 'doctor') return cmdDoctor(args.pid, args.port);
  if (args.cmd === 'logs') return cmdLogs(args.lines, args.follow);
  if (args.cmd === 'tunnel') {
    process.stdout.write(tunnelInfo(makeColors(colorsEnabled(process.stdout))) + '\n');
    return 0;
  }
  if (args.cmd === 'tui') {
    const code = await runTui(args.pid, args.port);
    return code === null ? 2 : code;
  }
  process.stderr.write('lib/cli.js: perintah tidak dikenal: ' + args.cmd + '\n');
  return 2;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => { console.error(err && err.stack ? err.stack : err); process.exitCode = 1; },
  );
}

module.exports = {
  MENU_ITEMS, bar, colorizeLogLine, colorsEnabled, formatBytes, formatUptime, validPort,
  makeColors, nextIndex, parseArgs, renderDoctor, renderStatus, runDoctor,
  tailLines, tunnelInfo,
};
