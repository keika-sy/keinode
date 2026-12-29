'use strict';
// Smoke test KeiNode — spawn server beneran di port tes dengan folder temp terisolasi.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { rmrfSync, httpFetch } = require('../lib/compat');

// Smoke test juga harus jalan di Node 13 (v0.31.1): fetch global baru
// ada di Node 18, jadi di Node tua pakai httpFetch dari lib/compat.js.
if (typeof fetch !== 'function') global.fetch = httpFetch;

// Port panel tes TIDAK tetap (temuan 51): dipilih ephemeral sesaat
// sebelum spawn (freePort di bawah) supaya jalan bersamaan / sisa
// proses lama di port yang sama tidak membuat suite flaky.
let PORT = 0;
let BASE = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'keinode-test-'));
const rootDir = path.join(tmp, 'root');
const configDir = path.join(tmp, 'config');
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(rootDir, { recursive: true });
fs.writeFileSync(path.join(rootDir, 'hello.txt'), 'halo keinode');

// Penjaga notifikasi (v0.26.4): stub termux-notification di depan PATH
// mencatat setiap panggilan. Server tes berjalan dengan KEINODE_TEST=1,
// jadi log ini HARUS tetap kosong — kalau tidak, smoke test di HP pemilik
// mengirim notifikasi asli (backup fixture bkpsrv/konsol/luar) ke layar
// kuncinya. Dicek di akhir tes.
const stubBinDir = path.join(tmp, 'stub-bin');
const notifyLog = path.join(tmp, 'termux-notification.log');
fs.mkdirSync(stubBinDir, { recursive: true });
fs.writeFileSync(path.join(stubBinDir, 'termux-notification'),
  '#!/bin/sh\necho "$@" >> "$KEINODE_NOTIFY_LOG"\n');
try { fs.chmodSync(path.join(stubBinDir, 'termux-notification'), 0o755); } catch { /* abaikan */ }
// Isolasi env (temuan 51): HOME/TMPDIR tes di dalam folder temp dan
// KEINODE_TEST=1 juga di proses tes sendiri (unit lib yang dimuat
// in-process tidak menyentuh HOME asli / mengirim notifikasi).
const testHomeDir = path.join(tmp, 'home');
fs.mkdirSync(testHomeDir, { recursive: true });
process.env.HOME = testHomeDir;
process.env.KEINODE_TEST = '1';
const testEnv = {
  KEINODE_TEST: '1',
  KEINODE_NOTIFY_LOG: notifyLog,
  KEINODE_WEBDAV_LOCKOUT_MS: '1200',
};
// Env anak dibangun dari daftar putih, BUKAN warisan process.env:
// KEINODE_*/PORT/HOME dari shell pemanggil tidak boleh membelokkan
// server tes ke folder/port asli pemilik.
function makeTestEnv(extra) {
  const env = {
    PATH: stubBinDir + path.delimiter + (process.env.PATH || ''),
    HOME: testHomeDir,
    TMPDIR: tmp,
    LANG: process.env.LANG || 'C.UTF-8',
    KEINODE_TEST: '1',
    KEINODE_NOTIFY_LOG: notifyLog,
    KEINODE_WEBDAV_LOCKOUT_MS: '1200',
  };
  if (process.env.PREFIX) env.PREFIX = process.env.PREFIX; // Termux
  if (process.env.TERM) env.TERM = process.env.TERM;
  return Object.assign(env, extra || {});
}

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS  ${name}`); }
  else { failed++; console.log(`FAIL  ${name} ${extra}`); }
}

let cookie = '';
async function req(method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && setCookie.includes('keinode_session=')) cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Polling berbatas menggantikan tidur tetap (temuan 51): lanjut
// begitu kondisi terpenuhi, gagal jujur sesudah timeout.
async function waitFor(fn, timeoutMs = 10000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try { ok = await fn(); } catch { ok = false; }
    if (ok) return true;
    if (Date.now() >= deadline) return false;
    await sleep(intervalMs);
  }
}
// Port bebas ephemeral: ikat port 0, baca nomornya, lepas. Balapan
// kecil dengan proses lain ditutup pemanggil dengan retry spawn
// bila server anak keluar sebelum siap (startTestServer).
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}
// Konsumsi stdout+stderr anak ke buffer cincin (temuan 51): pipa
// yang tidak dibaca penuh -> server anak terblokir menulis log dan
// suite menggantung. Ekor buffer dipakai pesan gagal.
function consumeChildOutput(child) {
  let buf = '';
  const onData = (d) => { buf = (buf + d.toString('utf8')).slice(-65536); };
  if (child.stdout) child.stdout.on('data', onData);
  if (child.stderr) child.stderr.on('data', onData);
  child._outputTail = () => buf.slice(-2000);
  return child;
}
function waitChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    child.once('exit', () => { clearTimeout(timer); resolve(true); });
  });
}
// SIGTERM lalu TUNGGU keluar (temuan 51); SIGKILL hanya bila tenggat
// lewat, dan itu pun ditunggu — folder temp tidak dihapus selagi
// server anak masih memegang berkasnya.
async function stopChild(child, timeoutMs = 10000) {
  if (!child || child.exitCode !== null || child.signalCode) return true;
  try { child.kill('SIGTERM'); } catch { /* sudah mati */ }
  if (await waitChildExit(child, timeoutMs)) return true;
  try { child.kill('SIGKILL'); } catch { /* sudah mati */ }
  return waitChildExit(child, 5000);
}
// Spawn server tes di port ephemeral + tunggu siap; bila anak keluar
// sebelum siap (port keburu diambil proses lain), coba port baru.
async function startTestServer(extraEnv) {
  let lastTail = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    const child = consumeChildOutput(spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: makeTestEnv(Object.assign({}, extraEnv, { PORT: String(port) })),
      stdio: 'pipe',
    }));
    const base = `http://127.0.0.1:${port}`;
    const ready = await waitFor(async () => {
      if (child.exitCode !== null || child.signalCode) return true; // keluar -> retry
      try {
        const res = await fetch(base + '/api/setup/status');
        await res.text();
        return res.status === 200;
      } catch { return false; }
    }, 15000, 200);
    if (ready && child.exitCode === null && !child.signalCode) return { child, port, base };
    lastTail = child._outputTail();
    await stopChild(child, 3000);
  }
  throw new Error('server tes tidak siap sesudah 3 percobaan port ephemeral: ' + lastTail);
}

// --- Klien WebSocket mini (builtins saja) buat tes terminal ---
function wsConnect(withAuth, origin) {
  return new Promise((resolve) => {
    const headers = {
      Connection: 'Upgrade', Upgrade: 'websocket',
      'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      'Sec-WebSocket-Version': '13',
    };
    if (withAuth && cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const rq = http.request({ host: '127.0.0.1', port: PORT, path: '/ws/terminal', headers });
    rq.on('upgrade', (res, socket) => resolve({ status: 101, socket }));
    rq.on('response', (res) => { res.resume(); resolve({ status: res.statusCode, socket: null }); });
    rq.on('error', () => resolve({ status: 0, socket: null }));
    rq.end();
  });
}
function wsSendText(socket, text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
  else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  socket.write(Buffer.concat([header, mask, masked]));
}
function wsCollector(socket) {
  let buf = Buffer.alloc(0); let text = '';
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) break;
      let len = buf[1] & 0x7f; let off = 2;
      if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + len) break;
      const opcode = buf[0] & 0x0f;
      const payload = buf.slice(off, off + len);
      buf = buf.slice(off + len);
      if (opcode === 1 || opcode === 0 || opcode === 2) text += payload.toString('utf8');
    }
  });
  return { get text() { return text; } };
}

async function main() {
  // Stub webhook + Telegram (v0.28.0): server tes diarahkan ke sini lewat
  // KEINODE_TELEGRAM_API_BASE (hanya dihormati saat KEINODE_TEST=1) dan
  // URL webhook loopback dengan izin alamat lokal eksplisit. Tidak ada
  // permintaan keluar ke internet/Telegram asli selama smoke test.
  const stubHits = [];
  const stubServer = http.createServer((rq, rs) => {
    const chunks = [];
    rq.on('data', (c) => chunks.push(c));
    rq.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      const body = bodyBuf.toString('utf8');
      stubHits.push({ url: rq.url, headers: rq.headers, body, bodyBytes: bodyBuf.length });
      // Stub speed test Cloudflare (v0.31.0): __down?bytes=N membalas
      // N byte (unduhan besar diberi jeda supaya tes konkurensi 409
      // deterministik), __up menerima unggahan. Server tes diarahkan
      // ke sini lewat KEINODE_SPEEDTEST_BASE (hanya mode tes) — tidak
      // ada trafik ke speed.cloudflare.com sungguhan selama smoke.
      const stubUrl = new URL(rq.url, 'http://127.0.0.1');
      if (stubUrl.pathname === '/__down') {
        const n = Math.max(0, parseInt(stubUrl.searchParams.get('bytes') || '0', 10) || 0);
        const send = () => { rs.writeHead(200, { 'Content-Type': 'application/octet-stream' }); rs.end(Buffer.alloc(n, 0x62)); };
        if (n > 0) setTimeout(send, 300); else send();
        return;
      }
      if (stubUrl.pathname === '/__up') {
        rs.writeHead(200, { 'Content-Type': 'text/plain' });
        rs.end('ok');
        return;
      }
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ ok: true, result: {} }));
    });
  });
  await new Promise((resolve) => stubServer.listen(0, '127.0.0.1', resolve));
  const stubBase = `http://127.0.0.1:${stubServer.address().port}`;
  const startedMain = await startTestServer({
    KEINODE_TELEGRAM_API_BASE: stubBase, KEINODE_SPEEDTEST_BASE: stubBase,
    KEINODE_ROOT: rootDir, KEINODE_CONFIG_DIR: configDir, KEINODE_DATA_DIR: dataDir, KEINODE_HOME_DIR: rootDir,
  });
  const server = startedMain.child;
  PORT = startedMain.port;
  BASE = startedMain.base;
  try {
    check('server start & setup status', PORT > 0 && server.exitCode === null,
      'port=' + PORT + ' ' + server._outputTail());

    let r = await req('GET', '/api/setup/status');
    check('awal: belum setup', r.data.setup === false);

    r = await req('GET', '/api/status');
    check('status tanpa login ditolak (428 belum setup)', r.status === 428);

    r = await req('POST', '/api/setup', { username: 'keika', password: 'password-tes-kuat' });
    check('setup berhasil', r.status === 200 && r.data.ok === true, JSON.stringify(r));

    r = await req('GET', '/api/setup/status');
    check('setelah setup: setup=true & authenticated', r.data.setup === true && r.data.authenticated === true);

    // auth.json tidak boleh mengandung password plaintext
    const authRaw = fs.readFileSync(path.join(configDir, 'auth.json'), 'utf8');
    check('password tersimpan sebagai hash (bukan plaintext)', !authRaw.includes('password-tes-kuat') && authRaw.includes('hash'));

    r = await req('POST', '/api/login', { username: 'keika', password: 'salah-password' });
    check('login password salah ditolak', r.status === 400);
    r = await req('POST', '/api/login', { username: 'keika', password: 'password-tes-kuat' });
    check('login berhasil', r.status === 200 && r.data.ok === true);

    r = await req('GET', '/api/status');
    check('/api/status 200 + fields inti', r.status === 200 && !!r.data.hostname && !!r.data.memory && !!r.data.cpu && !!r.data.nodeVersion, JSON.stringify(r.data).slice(0, 200));

    // --- v0.11.4 (audit #6): security header di semua respons ---
    {
      const resApi = await fetch(BASE + '/api/status', { headers: { Cookie: cookie } });
      await resApi.text();
      check('headers: nosniff + DENY + no-referrer di respons API',
        resApi.headers.get('x-content-type-options') === 'nosniff' && resApi.headers.get('x-frame-options') === 'DENY' && resApi.headers.get('referrer-policy') === 'no-referrer',
        JSON.stringify([...resApi.headers].filter(([k]) => k.startsWith('x-') || k === 'referrer-policy')));
      const resStatic = await fetch(BASE + '/');
      await resStatic.text();
      check('headers: header keamanan juga di file statis',
        resStatic.headers.get('x-content-type-options') === 'nosniff' && resStatic.headers.get('x-frame-options') === 'DENY' && resStatic.headers.get('referrer-policy') === 'no-referrer');
    }

    // --- v0.11.4 (audit #7): gerbang Origin untuk POST/PUT/DELETE /api/* ---
    // Target uji: POST /api/system/wakelock dengan action tidak valid —
    // LOLOS gerbang Origin berarti sampai ke handler dan ditolak 400 oleh
    // validasi action; TERBLOKIR gerbang berarti 403 sebelum handler.
    // Tanpa efek samping state apa pun.
    {
      const post = (origin) => fetch(BASE + '/api/system/wakelock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(origin ? { Origin: origin } : {}) },
        body: JSON.stringify({ action: 'ngawur' }),
      });
      const bad = await post('http://situs-jahat.example'); await bad.text();
      check('origin: POST Origin beda host ditolak 403 di gerbang', bad.status === 403, 'status=' + bad.status);
      const good = await post(`http://127.0.0.1:${PORT}`); await good.text();
      check('origin: POST Origin == Host lolos gerbang (400 validasi handler, bukan 403)', good.status === 400, 'status=' + good.status);
      const none = await post(null); await none.text();
      check('origin: POST tanpa Origin (klien non-browser) lolos gerbang', none.status === 400, 'status=' + none.status);
    }

    r = await req('GET', '/api/files?path=');
    check('/api/files list root + hello.txt', r.status === 200 && r.data.entries.some((e) => e.name === 'hello.txt'), JSON.stringify(r.data).slice(0, 200));

    r = await req('GET', '/api/files?path=' + encodeURIComponent('../'));
    check('jail: ../ ke luar ditolak / aman', r.status === 400 || (r.status === 200 && r.data.path === ''));

    r = await req('GET', '/api/files/read?path=hello.txt');
    check('read file teks', r.status === 200 && r.data.content.includes('halo keinode'));

    // --- v0.16.0: editor kode — create eksklusif + konflik mtime ---
    r = await req('POST', '/api/files/create', { path: 'editor-baru/sub/catatan.js' });
    check('editor v0.16.0: create berkas baru bersarang -> 201 + size/mtimeMs', r.status === 201 && r.data.path === 'editor-baru/sub/catatan.js' && r.data.size === 0 && typeof r.data.mtimeMs === 'number', JSON.stringify(r));
    const createdMtime = r.data.mtimeMs;
    r = await req('POST', '/api/files/write', { path: 'editor-baru/sub/catatan.js', content: 'const x = 1;\n', expectedMtimeMs: createdMtime });
    check('editor v0.16.0: write dengan mtime cocok -> ok + mtimeMs baru', r.status === 200 && typeof r.data.mtimeMs === 'number' && r.data.size === 13, JSON.stringify(r));
    const writtenMtime = r.data.mtimeMs;
    r = await req('POST', '/api/files/create', { path: 'editor-baru/sub/catatan.js' });
    check('editor v0.16.0: create kedua di path sama ditolak 409', r.status === 409, JSON.stringify(r));
    r = await req('GET', '/api/files/read?path=' + encodeURIComponent('editor-baru/sub/catatan.js'));
    check('editor v0.16.0: isi utuh sesudah create ditolak + read memuat size/mtimeMs', r.status === 200 && r.data.content === 'const x = 1;\n' && r.data.size === 13 && r.data.mtimeMs === writtenMtime, JSON.stringify(r.data));
    r = await req('POST', '/api/files/write', { path: 'editor-baru/sub/catatan.js', content: 'timpa diam-diam\n', expectedMtimeMs: createdMtime === writtenMtime ? writtenMtime - 1000 : createdMtime });
    check('editor v0.16.0: write mtime basi ditolak konflik 409', r.status === 409 && /berubah sejak dibuka/.test(r.data.error || ''), JSON.stringify(r));
    r = await req('GET', '/api/files/read?path=' + encodeURIComponent('editor-baru/sub/catatan.js'));
    check('editor v0.16.0: isi tidak tertimpa sesudah konflik', r.data.content === 'const x = 1;\n');

    // Processes: daftar + start + list + stop
    r = await req('POST', '/api/processes', { name: 'tidur', command: ['node', '-e', 'console.log("hi dari proses"); setTimeout(()=>{}, 30000)'] });
    check('register proses', r.status === 201, JSON.stringify(r));
    r = await req('POST', '/api/processes/start', { name: 'tidur' });
    check('start proses', r.status === 200 && r.data.status === 'running' && !!r.data.pid, JSON.stringify(r.data));
    // Poll sampai 5 detik: di perangkat sibuk, cold-start node + spawn bisa
    // lebih lambat dari margin tetap (di HP Keika load 24, 600ms tidak cukup).
    let logsOk = false;
    for (let i = 0; i < 16 && !logsOk; i++) {
      await sleep(300);
      r = await req('GET', '/api/processes/logs?name=tidur');
      logsOk = r.status === 200 && r.data.logs.join('\n').includes('hi dari proses');
    }
    check('logs proses tertangkap', logsOk, JSON.stringify(r.data));
    r = await req('GET', '/api/processes');
    check('list proses: running', r.status === 200 && r.data.some((x) => x.name === 'tidur' && x.status === 'running'));
    r = await req('POST', '/api/processes/stop', { name: 'tidur' });
    check('stop proses', r.status === 200);
    const tidurStopped = await waitFor(async () => {
      r = await req('GET', '/api/processes');
      return Array.isArray(r.data) && r.data.some((x) => x.name === 'tidur' && x.status === 'stopped');
    }, 5000, 150);
    check('list proses: stopped setelah stop', tidurStopped);

    // --- v0.11.1 (audit temuan 5): stop() eskalasi SIGKILL ---
    // Proses 'bandel' memasang handler SIGTERM (mengabaikannya): stop
    // harus menunggu masa tenggang 3 detik, eskalasi SIGKILL ke grup,
    // dan pid harus benar-benar mati. Satu-satunya cek lambat yang
    // disengaja di suite ini.
    r = await req('POST', '/api/processes', { name: 'bandel', command: ['node', '-e', 'process.on("SIGTERM",()=>{}); console.log("bandel siap"); setTimeout(()=>{},60000)'] });
    check('stop-escalation: register proses anti-SIGTERM', r.status === 201, JSON.stringify(r).slice(0, 160));
    r = await req('POST', '/api/processes/start', { name: 'bandel' });
    const bandelPid = r.data.pid;
    let bandelReady = false;
    for (let i = 0; i < 16 && !bandelReady; i++) {
      await sleep(300);
      const lg = await req('GET', '/api/processes/logs?name=bandel');
      bandelReady = lg.status === 200 && lg.data.logs.join('\n').includes('bandel siap');
    }
    const tStop = Date.now();
    r = await req('POST', '/api/processes/stop', { name: 'bandel' });
    const stopMs = Date.now() - tStop;
    let pidAlive = false;
    try { process.kill(bandelPid, 0); pidAlive = true; } catch { /* sudah mati */ }
    check('stop-escalation: stop proses anti-SIGTERM selesai via SIGKILL (>=3s, <9s)', r.status === 200 && bandelReady && stopMs >= 2800 && stopMs < 9000, `stopMs=${stopMs} ready=${bandelReady}`);
    const gbandel = await req('GET', '/api/processes');
    const bandelEntry = (Array.isArray(gbandel.data) ? gbandel.data : []).find((x) => x.name === 'bandel');
    check('stop-escalation: pid benar-benar mati + status stopped', !pidAlive && !!bandelEntry && bandelEntry.status === 'stopped', `alive=${pidAlive} entry=${JSON.stringify(bandelEntry || {})}`);
    await req('DELETE', '/api/processes', { name: 'bandel' });

    // --- v0.11.4 (audit N1): rekonsiliasi boot proses warisan ---
    // Registry ditulis tangan dengan lastPid dari tiga skenario, lalu
    // createProcesses() (yang menjalankan reconcile di konstruktor)
    // harus: mengadopsi yang hidup+identitas cocok, membersihkan yang
    // mati, dan TIDAK menyentuh pid yang sudah dipakai proses lain.
    {
      const { createProcesses } = require('../lib/processes');
      const recDir = fs.mkdtempSync(path.join(tmp, 'reconcile-'));
      const code = 'setTimeout(()=>{},30000)';
      const sleeper = spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore', cwd: recDir });
      sleeper.unref();
      const deadChild = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
      await new Promise((res) => deadChild.on('exit', res));
      const foreign = spawn(process.execPath, ['-e', 'setTimeout(()=>{},31000)'], { detached: true, stdio: 'ignore', cwd: recDir });
      foreign.unref();
      fs.writeFileSync(path.join(recDir, 'processes.json'), JSON.stringify([
        { name: 'warisan', command: [process.execPath, '-e', code], cwd: recDir, autostart: false, watchdog: false, lastPid: sleeper.pid },
        { name: 'sudah-mati', command: [process.execPath, '-e', code], cwd: recDir, autostart: false, watchdog: false, lastPid: deadChild.pid },
        { name: 'pid-orang', command: [process.execPath, '-e', 'kode-yang-sama-sekali-lain'], cwd: recDir, autostart: false, watchdog: false, lastPid: foreign.pid },
      ], null, 2));
      const rp = createProcesses(recDir, recDir);
      const lst = rp.list();
      const warisan = lst.find((x) => x.name === 'warisan');
      check('reconcile: pid hidup + identitas cocok DIADOPSI (running, pid sama, adopted)',
        !!warisan && warisan.status === 'running' && warisan.pid === sleeper.pid && warisan.adopted === true, JSON.stringify(warisan || {}));
      const storedDefs = JSON.parse(fs.readFileSync(path.join(recDir, 'processes.json'), 'utf8'));
      const mati = lst.find((x) => x.name === 'sudah-mati');
      check('reconcile: pid mati -> status stopped + lastPid dibersihkan dari registry',
        !!mati && mati.status === 'stopped' && !storedDefs.find((d) => d.name === 'sudah-mati').lastPid, JSON.stringify(mati || {}));
      // Skenario pid-pakai-ulang hanya bermakna bila /proc bisa dibaca di env ini.
      if (fs.existsSync(`/proc/${foreign.pid}/cmdline`)) {
        const orang = lst.find((x) => x.name === 'pid-orang');
        let foreignAlive = false;
        try { process.kill(foreign.pid, 0); foreignAlive = true; } catch { /* sudah mati */ }
        check('reconcile: pid dipakai-ulang proses lain TIDAK diadopsi, TIDAK disentuh, lastPid dibersihkan',
          !!orang && orang.status === 'stopped' && foreignAlive && !storedDefs.find((d) => d.name === 'pid-orang').lastPid,
          `orang=${JSON.stringify(orang || {})} foreignAlive=${foreignAlive}`);
      }
      await rp.stop('warisan');
      let sleeperAlive = false;
      try { process.kill(sleeper.pid, 0); sleeperAlive = true; } catch { /* sudah mati */ }
      check('reconcile: proses hasil adopsi bisa di-stop beneran (pid mati)', !sleeperAlive);
      try { process.kill(foreign.pid, 'SIGKILL'); } catch { /* abaikan */ }
    }

    // --- v0.13.0: Panel Server — template, statistik live, konsol stdin,
    // backup per server, batas RAM lunak ---
    {
      // Template egg: shape lengkap, 'static' command null (pengalihan).
      r = await req('GET', '/api/processes/templates');
      const tplIds = Array.isArray(r.data) ? r.data.map((t) => t.id) : [];
      const tplNode = Array.isArray(r.data) ? r.data.find((t) => t.id === 'node') : null;
      const tplStatic = Array.isArray(r.data) ? r.data.find((t) => t.id === 'static') : null;
      check('panel: templates endpoint — 5 egg (node/python/bash/static/custom), static command null',
        r.status === 200 && ['node', 'python', 'bash', 'static', 'custom'].every((id) => tplIds.includes(id))
        && !!tplNode && JSON.stringify(tplNode.command) === '["node","server.js"]'
        && !!tplStatic && tplStatic.command === null, JSON.stringify(r.data).slice(0, 200));

      // memLimitMB negatif ditolak saat register.
      r = await req('POST', '/api/processes', { name: 'negatif', command: ['node', '-e', ''], memLimitMB: -5 });
      check('panel: register memLimitMB negatif ditolak 400', r.status === 400, 'status=' + r.status);

      // Fixture server: proses echo stdin->stdout + folder cwd berisi file.
      const srvDir = path.join(rootDir, 'srv-fixture');
      fs.mkdirSync(srvDir, { recursive: true });
      fs.writeFileSync(path.join(srvDir, 'isi-server.txt'), 'data server fixture');
      const echoCode = 'const rl=require("readline").createInterface({input:process.stdin}); rl.on("line",(l)=>console.log("echo:"+l)); console.log("konsol siap"); setTimeout(()=>{},30000);';
      r = await req('POST', '/api/processes', { name: 'konsol', command: ['node', '-e', echoCode], cwd: srvDir, memLimitMB: 512, limitAction: 'restart' });
      check('panel: register server konsol + batas RAM lunak tersimpan',
        r.status === 201 && r.data.memLimitMB === 512 && r.data.limitAction === 'restart', JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/processes/start', { name: 'konsol' });
      const st1 = r.data && r.data.stats;
      check('panel: statistik live sampel pertama — memMB > 0, cpuPercent null (belum ada delta), uptimeSec ada',
        r.status === 200 && !!st1 && typeof st1.memMB === 'number' && st1.memMB > 0 && st1.cpuPercent === null && typeof st1.uptimeSec === 'number',
        JSON.stringify(r.data).slice(0, 240));
      // Sampel kedua: CPU% harus sudah berupa angka (delta jiffies).
      let cpuNum = false;
      for (let i = 0; i < 10 && !cpuNum; i++) {
        await sleep(300);
        const g = await req('GET', '/api/processes');
        const k = (Array.isArray(g.data) ? g.data : []).find((x) => x.name === 'konsol');
        cpuNum = !!k && !!k.stats && typeof k.stats.cpuPercent === 'number';
      }
      check('panel: statistik live sampel kedua — cpuPercent berupa angka', cpuNum);

      // Konsol: tulis ke stdin, proses membalas lewat stdout -> log.
      let konsolReady = false;
      for (let i = 0; i < 16 && !konsolReady; i++) {
        const lg = await req('GET', '/api/processes/logs?name=konsol');
        konsolReady = lg.status === 200 && lg.data.logs.join('\n').includes('konsol siap');
        if (!konsolReady) await sleep(300);
      }
      r = await req('POST', '/api/processes/konsol/console', { input: 'halo-konsol' });
      check('panel: kirim perintah konsol diterima (200 ok)', konsolReady && r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 200));
      let echoOk = false;
      for (let i = 0; i < 16 && !echoOk; i++) {
        const lg = await req('GET', '/api/processes/logs?name=konsol');
        echoOk = lg.status === 200 && lg.data.logs.join('\n').includes('echo:halo-konsol');
        if (!echoOk) await sleep(300);
      }
      check('panel: konsol roundtrip — stdin sampai ke proses, balasan "echo:" muncul di log', echoOk);

      // Backup per server (semantik v0.14.0): POST MENYIMPAN zip dan
      // menjawab JSON; ZIP-nya diambil lagi lewat daftar + unduh.
      {
        const c = await req('POST', '/api/processes/konsol/backup');
        const lst = await req('GET', '/api/processes/konsol/backups');
        const firstFile = lst.data && lst.data.backups && lst.data.backups[0] && lst.data.backups[0].file;
        let names = [];
        if (firstFile) {
          const res = await fetch(BASE + '/api/processes/konsol/backups/download?file=' + encodeURIComponent(firstFile), { headers: { Cookie: cookie } });
          const buf = Buffer.from(await res.arrayBuffer());
          try { names = require('../lib/zipread').readZip(buf).map((e) => e.name); } catch { /* names tetap kosong */ }
        }
        check('panel: backup server tersimpan — POST {ok,file,size} + daftar + unduh ZIP berisi file fixture cwd',
          c.status === 200 && c.data.ok === true && typeof c.data.file === 'string' && c.data.size > 0
          && lst.status === 200 && !!firstFile && names.some((n) => n.endsWith('isi-server.txt')),
          `create=${JSON.stringify(c.data).slice(0, 160)} names=${JSON.stringify(names)}`);
      }

      // Konsol untuk proses berhenti -> error jujur; proses hantu -> 400.
      r = await req('POST', '/api/processes/stop', { name: 'konsol' });
      r = await req('POST', '/api/processes/konsol/console', { input: 'masih ada?' });
      check('panel: konsol ke proses berhenti ditolak jujur', r.status === 400 && /tidak berjalan/.test(r.data.error || ''), JSON.stringify(r).slice(0, 200));
      r = await req('POST', '/api/processes/hantu/console', { input: 'halo' });
      check('panel: konsol ke proses tak dikenal ditolak 400', r.status === 400, 'status=' + r.status);
      await req('DELETE', '/api/processes', { name: 'konsol' });

      // Backup dengan cwd di luar jail -> 400.
      r = await req('POST', '/api/processes', { name: 'luar', command: ['node', '-e', 'setTimeout(()=>{},5000)'], cwd: os.tmpdir() });
      check('panel: register proses cwd luar jail (untuk tes backup)', r.status === 201, JSON.stringify(r).slice(0, 160));
      {
        const d = await req('POST', '/api/processes/luar/backup');
        check('panel: backup cwd di luar jail ditolak 400', d.status === 400 && /di luar folder KeiNode/.test(d.data.error || ''), `status=${d.status} ${JSON.stringify(d.data)}`);
      }
      await req('DELETE', '/api/processes', { name: 'luar' });

      // Keputusan batas RAM lunak — fungsi murni (deterministik).
      const { memLimitDecision } = require('../lib/processes').panelLogic;
      const now = Date.now();
      const dUnder = memLimitDecision({ memMB: 100, limitMB: 512, limitAction: 'restart', lastRestartAt: 0, now });
      const dOverNone = memLimitDecision({ memMB: 600, limitMB: 512, limitAction: 'none', lastRestartAt: 0, now });
      const dOverRecent = memLimitDecision({ memMB: 600, limitMB: 512, limitAction: 'restart', lastRestartAt: now - 60 * 1000, now });
      const dOverOld = memLimitDecision({ memMB: 600, limitMB: 512, limitAction: 'restart', lastRestartAt: now - 6 * 60 * 1000, now });
      check('panel: memLimitDecision — di bawah batas tidak exceeded', dUnder.exceeded === false && dOverNone.exceeded === true);
      check('panel: memLimitDecision — aksi none tidak restart; restart dijeda 5 menit',
        dOverNone.shouldRestart === false && dOverRecent.shouldRestart === false && dOverOld.shouldRestart === true,
        JSON.stringify({ dOverNone, dOverRecent, dOverOld }));
    }

    // --- v0.14.0: Panel Server — backup tersimpan + restore, env per
    // server, edit server (409), diskMB, statsHistory, log-clear ---
    {
      const { readZip } = require('../lib/zipread');

      // ===== Backup tersimpan + retensi + restore =====
      const bkpDir = path.join(rootDir, 'srv-backup');
      fs.mkdirSync(bkpDir, { recursive: true });
      const dataFile = path.join(bkpDir, 'data.txt');
      fs.writeFileSync(dataFile, 'versi-1');
      r = await req('POST', '/api/processes', { name: 'bkpsrv', command: ['node', '-e', 'setTimeout(()=>{},30000)'], cwd: bkpDir });
      check('panel2: register server fixture backup', r.status === 201, JSON.stringify(r).slice(0, 160));
      r = await req('POST', '/api/processes/start', { name: 'bkpsrv' });
      check('panel2: start server fixture backup', r.status === 200 && r.data.status === 'running', JSON.stringify(r.data).slice(0, 160));

      r = await req('POST', '/api/processes/bkpsrv/backup');
      const bkp1 = r.data && r.data.file;
      check('panel2: backup tersimpan — POST menjawab {ok, file, size} (bukan unduhan)',
        r.status === 200 && r.data.ok === true && typeof bkp1 === 'string' && bkp1.endsWith('.zip') && r.data.size > 0,
        JSON.stringify(r).slice(0, 200));
      r = await req('GET', '/api/processes/bkpsrv/backups');
      check('panel2: daftar backup memuat backup pertama + size + createdAt',
        r.status === 200 && Array.isArray(r.data.backups) && r.data.backups.length === 1
        && r.data.backups[0].file === bkp1 && typeof r.data.backups[0].size === 'number' && !!r.data.backups[0].createdAt,
        JSON.stringify(r.data).slice(0, 200));
      {
        const res = await fetch(BASE + '/api/processes/bkpsrv/backups/download?file=' + encodeURIComponent(bkp1), { headers: { Cookie: cookie } });
        const buf = Buffer.from(await res.arrayBuffer());
        let content = null;
        try { const e = readZip(buf).find((x) => x.name.endsWith('data.txt')); content = e ? e.data.toString('utf8') : null; } catch { /* content tetap null */ }
        check('panel2: unduh backup tersimpan — ZIP valid, isi data.txt versi-1', res.status === 200 && content === 'versi-1', `status=${res.status} isi=${content}`);
      }
      {
        const res = await fetch(BASE + '/api/processes/bkpsrv/backups/download?file=' + encodeURIComponent('../../processes.json'), { headers: { Cookie: cookie } });
        await res.text();
        check('panel2: unduh backup nama traversal ditolak 400', res.status === 400, 'status=' + res.status);
      }
      // Retensi: 5 backup lagi (total 6 dibuat) -> tersimpan hanya 5.
      for (let i = 0; i < 5; i++) await req('POST', '/api/processes/bkpsrv/backup');
      r = await req('GET', '/api/processes/bkpsrv/backups');
      check('panel2: retensi — 6 backup dibuat, tersimpan 5 terbaru', r.status === 200 && r.data.backups.length === 5,
        JSON.stringify(r.data).slice(0, 200));

      // diskMB untuk cwd fixture.
      const glB = await req('GET', '/api/processes');
      const bkpEntry0 = (Array.isArray(glB.data) ? glB.data : []).find((x) => x.name === 'bkpsrv');
      check('panel2: describe memuat diskMB berupa angka untuk cwd fixture',
        !!bkpEntry0 && typeof bkpEntry0.diskMB === 'number' && bkpEntry0.diskMB >= 0,
        JSON.stringify(bkpEntry0 || {}).slice(0, 200));

      // Restore roundtrip: isi diubah -> pulihkan -> isi kembali,
      // snapshot pre-restore memuat isi yang digantikan, server berhenti.
      fs.writeFileSync(dataFile, 'versi-2');
      const newestFile = (await req('GET', '/api/processes/bkpsrv/backups')).data.backups[0].file;
      r = await req('POST', '/api/processes/bkpsrv/backups/restore', { file: newestFile });
      const restoredContent = fs.readFileSync(dataFile, 'utf8');
      const bkpStoreDir = path.join(dataDir, 'server-backups', 'bkpsrv');
      const snaps = fs.existsSync(bkpStoreDir) ? fs.readdirSync(bkpStoreDir).filter((n) => n.startsWith('pre-restore-')) : [];
      const snapContent = snaps.length ? fs.readFileSync(path.join(bkpStoreDir, snaps[0], 'data.txt'), 'utf8') : null;
      const glB2 = await req('GET', '/api/processes');
      const bkpEntry1 = (Array.isArray(glB2.data) ? glB2.data : []).find((x) => x.name === 'bkpsrv');
      check('panel2: restore roundtrip — isi kembali versi-1, snapshot berisi versi-2, server berhenti + restartRequired',
        r.status === 200 && r.data.ok === true && r.data.restartRequired === true
        && restoredContent === 'versi-1' && snapContent === 'versi-2'
        && !!bkpEntry1 && bkpEntry1.status === 'stopped',
        `status=${r.status} isi=${restoredContent} snap=${snapContent} st=${bkpEntry1 && bkpEntry1.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      r = await req('POST', '/api/processes/bkpsrv/backups/restore', { file: 'keinode-server-bkpsrv-19990101-000000.zip' });
      check('panel2: restore file backup yang tidak ada ditolak 400', r.status === 400, 'status=' + r.status);
      {
        const before = (await req('GET', '/api/processes/bkpsrv/backups')).data.backups;
        const delTarget = before[0].file;
        const del = await req('DELETE', '/api/processes/bkpsrv/backups/' + encodeURIComponent(delTarget));
        const after = (await req('GET', '/api/processes/bkpsrv/backups')).data.backups;
        check('panel2: hapus backup tersimpan bekerja',
          del.status === 200 && after.length === before.length - 1 && !after.some((b) => b.file === delTarget),
          `del=${del.status} before=${before.length} after=${after.length}`);
      }
      await req('DELETE', '/api/processes', { name: 'bkpsrv' });

      // ===== env per server + edit server =====
      const envDir = path.join(rootDir, 'srv-env');
      fs.mkdirSync(envDir, { recursive: true });
      const envCode = 'console.log("sapa:" + (process.env.KEINODE_SAPA || "kosong")); setTimeout(()=>{},30000);';
      r = await req('POST', '/api/processes', { name: 'envsrv', command: ['node', '-e', envCode], cwd: envDir, env: { KEINODE_SAPA: 'halo-env-rahasia' } });
      check('panel2: register dengan env — describe menopeng nilai (***) + envKeys',
        r.status === 201 && !!r.data.env && r.data.env.KEINODE_SAPA === '***' && (r.data.envKeys || []).includes('KEINODE_SAPA'),
        JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/processes/start', { name: 'envsrv' });
      let envOk = false;
      for (let i = 0; i < 16 && !envOk; i++) {
        const lg = await req('GET', '/api/processes/logs?name=envsrv');
        envOk = lg.status === 200 && lg.data.logs.join('\n').includes('sapa:halo-env-rahasia');
        if (!envOk) await sleep(300);
      }
      check('panel2: env sampai ke proses anak (log memuat nilai env)', envOk);
      const glE = await req('GET', '/api/processes');
      check('panel2: API daftar proses tidak pernah mengembalikan nilai env asli',
        glE.status === 200 && !JSON.stringify(glE.data).includes('halo-env-rahasia'), '');
      r = await req('PUT', '/api/processes', { name: 'envsrv', autostart: true });
      check('panel2: PUT tanpa field env mempertahankan env lama',
        r.status === 200 && (r.data.envKeys || []).includes('KEINODE_SAPA'), JSON.stringify(r.data).slice(0, 200));
      r = await req('PUT', '/api/processes', { name: 'envsrv', env: { BARU_SAJA: 'x' } });
      check('panel2: PUT dengan field env mengganti env secara total',
        r.status === 200 && JSON.stringify(r.data.envKeys) === '["BARU_SAJA"]', JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/processes', { name: 'envbad', command: ['node', '-e', ''], env: { '1SALAH': 'x' } });
      check('panel2: register env kunci tidak valid ditolak 400', r.status === 400, 'status=' + r.status);
      // envsrv masih berjalan dari start di atas.
      r = await req('PUT', '/api/processes', { name: 'envsrv', command: ['node', '-e', 'setTimeout(()=>{},5000)'] });
      check('panel2: edit command server yang sedang berjalan ditolak 409', r.status === 409, 'status=' + r.status);
      r = await req('POST', '/api/processes/stop', { name: 'envsrv' });
      r = await req('PUT', '/api/processes', { name: 'envsrv', command: ['node', '-e', 'setTimeout(()=>{},5000)'] });
      check('panel2: edit command sesudah server berhenti diterima 200',
        r.status === 200 && JSON.stringify(r.data.command).includes('5000'), `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      await req('DELETE', '/api/processes', { name: 'envsrv' });

      // ===== Perintah Instal (v0.14.0 tambahan C) =====
      // installCommand tersimpan + tervalidasi; run instal sekali jalan
      // menulis ke log yang sama (awalan [instal]); penolakan jujur
      // 409 saat server jalan / instal sedang jalan; env ikut berlaku.
      const instDir = path.join(rootDir, 'srv-inst');
      fs.mkdirSync(instDir, { recursive: true });
      const instCode = 'console.log("inst-env:" + (process.env.KEINODE_INST || "kosong")); console.log("INSTAL-OK");';
      r = await req('POST', '/api/processes', {
        name: 'instsrv',
        command: ['node', '-e', 'setTimeout(()=>{},30000)'],
        cwd: instDir,
        env: { KEINODE_INST: 'env-ikut' },
        installCommand: ['node', '-e', instCode],
      });
      check('panel2: register dengan installCommand — tersimpan apa adanya di describe',
        r.status === 201 && JSON.stringify(r.data.installCommand) === JSON.stringify(['node', '-e', instCode]) && r.data.installing === false,
        JSON.stringify(r.data).slice(0, 220));
      r = await req('POST', '/api/processes', { name: 'instbad', command: ['node', '-e', ''], installCommand: 'npm install' });
      check('panel2: installCommand bukan array ditolak 400', r.status === 400, 'status=' + r.status);
      // Jalankan instal: respons langsung installing:true, lalu log terisi.
      r = await req('POST', '/api/processes/instsrv/install');
      check('panel2: POST install menjalankan run instal (installing:true)',
        r.status === 200 && r.data.installing === true, `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      let instDone = false; let instLogText = '';
      for (let i = 0; i < 20 && !instDone; i++) {
        const lg = await req('GET', '/api/processes/logs?name=instsrv');
        instLogText = lg.data.logs.join('\n');
        instDone = instLogText.includes('[Pasang] Selesai (kode 0)');
        if (!instDone) await sleep(300);
      }
      check('panel2: output pasang masuk log dengan awalan [Pasang] + env berlaku + baris selesai kode 0',
        instDone && instLogText.includes('[Pasang] INSTAL-OK') && instLogText.includes('[Pasang] inst-env:env-ikut'),
        instLogText.slice(0, 300));
      const glI = await req('GET', '/api/processes');
      const instEntry = (Array.isArray(glI.data) ? glI.data : []).find((x) => x.name === 'instsrv');
      check('panel2: sesudah instal selesai installing kembali false',
        !!instEntry && instEntry.installing === false, JSON.stringify(instEntry || {}).slice(0, 160));
      // Instal saat server JALAN -> 409.
      r = await req('POST', '/api/processes/start', { name: 'instsrv' });
      check('panel2: start sesudah instal — log instal ikut terbawa ke buffer log server',
        r.status === 200 && r.data.status === 'running', JSON.stringify(r.data).slice(0, 160));
      {
        const lg = await req('GET', '/api/processes/logs?name=instsrv');
        check('panel2: buffer log server memuat riwayat [Pasang] dari run sebelumnya',
          lg.status === 200 && lg.data.logs.join('\n').includes('[Pasang] INSTAL-OK'), JSON.stringify(lg.data).slice(0, 200));
      }
      r = await req('POST', '/api/processes/instsrv/install');
      check('panel2: instal saat server sedang berjalan ditolak 409', r.status === 409, 'status=' + r.status);
      r = await req('POST', '/api/processes/stop', { name: 'instsrv' });
      // Instal konkuren: run lambat (tidur 3 dtk) -> panggilan kedua 409,
      // dan start di tengah instal juga 409.
      r = await req('PUT', '/api/processes', { name: 'instsrv', installCommand: ['node', '-e', 'setTimeout(()=>{},3000)'] });
      check('panel2: PUT mengganti installCommand', r.status === 200 && JSON.stringify(r.data.installCommand).includes('3000'), JSON.stringify(r.data).slice(0, 160));
      r = await req('POST', '/api/processes/instsrv/install');
      const firstInstOk = r.status === 200 && r.data.installing === true;
      r = await req('POST', '/api/processes/instsrv/install');
      check('panel2: instal kedua saat instal pertama masih jalan ditolak 409',
        firstInstOk && r.status === 409, `first=${firstInstOk} status=${r.status}`);
      r = await req('POST', '/api/processes/start', { name: 'instsrv' });
      check('panel2: start di tengah pasang ditolak (409/400 dengan pesan Perintah Pasang)',
        (r.status === 409 || r.status === 400) && /Perintah Pasang/.test(JSON.stringify(r.data)), `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      // Tunggu instal lambat selesai sebelum hapus.
      let slowDone = false;
      for (let i = 0; i < 20 && !slowDone; i++) {
        const lg = await req('GET', '/api/processes/logs?name=instsrv');
        slowDone = lg.data.logs.join('\n').includes('[Pasang] Selesai (kode 0)');
        if (!slowDone) await sleep(300);
      }
      check('panel2: instal lambat akhirnya selesai (kode 0)', slowDone);
      // Server tanpa installCommand -> 400 jujur.
      r = await req('POST', '/api/processes', { name: 'noinst', command: ['node', '-e', 'setTimeout(()=>{},5000)'], cwd: instDir });
      r = await req('POST', '/api/processes/noinst/install');
      check('panel2: instal tanpa installCommand ditolak 400', r.status === 400 && /Perintah Pasang/.test(r.data.error || ''), `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      await req('DELETE', '/api/processes', { name: 'noinst' });
      await req('DELETE', '/api/processes', { name: 'instsrv' });

      // ===== cwd relatif (pendukung picker folder A) =====
      // Path relatif diartikan relatif ke root file manager dan
      // disimpan absolut — picker mengirim path relatif dari jail.
      r = await req('POST', '/api/processes', { name: 'relsrv', command: ['node', '-e', 'setTimeout(()=>{},5000)'], cwd: 'srv-inst' });
      check('panel2: cwd relatif di-resolve ke dalam root file manager (absolut)',
        r.status === 201 && r.data.cwd === instDir, `cwd=${r.data && r.data.cwd} mau=${instDir}`);
      await req('DELETE', '/api/processes', { name: 'relsrv' });

      // ===== log-clear =====
      const echoCode2 = 'const rl=require("readline").createInterface({input:process.stdin}); rl.on("line",(l)=>console.log("echo:"+l)); console.log("logsrv siap"); setTimeout(()=>{},30000);';
      r = await req('POST', '/api/processes', { name: 'logsrv', command: ['node', '-e', echoCode2], cwd: bkpDir });
      r = await req('POST', '/api/processes/start', { name: 'logsrv' });
      let logReady = false;
      for (let i = 0; i < 16 && !logReady; i++) {
        const lg = await req('GET', '/api/processes/logs?name=logsrv');
        logReady = lg.status === 200 && lg.data.logs.join('\n').includes('logsrv siap');
        if (!logReady) await sleep(300);
      }
      r = await req('POST', '/api/processes/logsrv/log-clear');
      const lgAfter = await req('GET', '/api/processes/logs?name=logsrv');
      check('panel2: log-clear mengosongkan buffer log proses',
        logReady && r.status === 200 && r.data.ok === true && Array.isArray(lgAfter.data.logs) && lgAfter.data.logs.length === 0,
        `ready=${logReady} clear=${r.status} sisa=${JSON.stringify(lgAfter.data).slice(0, 120)}`);
      await req('POST', '/api/processes/stop', { name: 'logsrv' });
      await req('DELETE', '/api/processes', { name: 'logsrv' });

      // ===== statsHistory — tick sampler langsung (deterministik) =====
      {
        const { createProcesses } = require('../lib/processes');
        const hDir = fs.mkdtempSync(path.join(tmp, 'hist-'));
        const hp = createProcesses(hDir, hDir);
        hp.register({ name: 'hist', command: ['node', '-e', 'setTimeout(()=>{},30000)'], cwd: hDir });
        hp.start('hist');
        await sleep(400);
        hp.checkMemLimits();
        await sleep(150);
        hp.checkMemLimits();
        const entry = hp.list().find((x) => x.name === 'hist');
        check('panel2: statsHistory tumbuh dari tick sampler (>=1 titik berisi t + memMB)',
          !!entry && Array.isArray(entry.statsHistory) && entry.statsHistory.length >= 1
          && typeof entry.statsHistory[0].t === 'number' && typeof entry.statsHistory[0].memMB === 'number',
          JSON.stringify(entry && entry.statsHistory).slice(0, 200));
        await hp.stop('hist');
        hp.unregister('hist');
      }
    }

    // --- Tunnel Cloudflare (v0.3.0) — hasil start bergantung environment, tes harus jujur dua-duanya ---
    {
      const res = await fetch(BASE + '/api/tunnel'); // tanpa cookie sama sekali
      check('tunnel tanpa auth ditolak 401', res.status === 401, 'status=' + res.status);
    }
    r = await req('GET', '/api/tunnel');
    check('tunnel dengan auth: shape installed/status/url/logs', r.status === 200 && typeof r.data.installed === 'boolean' && typeof r.data.status === 'string' && 'url' in r.data && Array.isArray(r.data.logs), JSON.stringify(r.data).slice(0, 200));
    r = await req('POST', '/api/tunnel/start');
    if (r.data.installed === false) {
      check('tunnel start: jujur bila cloudflared tidak terpasang', r.status === 200 && r.data.ok === false && r.data.error === 'cloudflared-not-installed' && r.data.status === 'stopped', JSON.stringify(r.data).slice(0, 200));
    } else {
      const g = await req('GET', '/api/tunnel');
      check('tunnel start: terpasang, server tetap merespons', r.status === 200 && g.status === 200 && typeof g.data.status === 'string', JSON.stringify(g.data).slice(0, 200));
    }
    r = await req('POST', '/api/tunnel/stop');
    // v0.26.5: stop() jujur 'stopping' selama cloudflared belum exit;
    // tunggu sampai benar-benar 'stopped' (di HP exit bisa >1 detik).
    for (let i = 0; i < 40 && r.data && r.data.status === 'stopping'; i++) {
      await new Promise((res) => setTimeout(res, 250));
      r = await req('GET', '/api/tunnel');
    }
    check('tunnel stop: 200 + status stopped', r.status === 200 && r.data.status === 'stopped' && !r.data.url, JSON.stringify(r.data).slice(0, 200));

    // --- Status device + network (v0.4.0) — field wajib ada, nilai boleh null di non-Android ---
    r = await req('GET', '/api/status');
    check('status: field device + network ada', r.status === 200 && !!r.data.device && 'model' in r.data.device && 'androidVersion' in r.data.device && !!r.data.network && Array.isArray(r.data.network.interfaces) && 'wifi' in r.data.network, JSON.stringify(r.data).slice(0, 200));

    // --- Baterai (v0.8.0): shape jujur + dua panggilan berurutan sama-sama
    // menjawab (kegagalan probe tidak boleh menempel / crash). Di VM tidak
    // ada termux-battery-status -> available:false + reason; di HP hasilnya
    // boleh sukses — yang dicek bentuknya, bukan nilainya. ---
    const battShape = (b) => !!b && typeof b.available === 'boolean' && (b.available ? ('percentage' in b && 'status' in b) : typeof b.reason === 'string');
    const bs1 = await req('GET', '/api/status');
    const bs2 = await req('GET', '/api/status');
    check('battery: dua panggilan status berurutan -> shape valid dua-duanya', bs1.status === 200 && bs2.status === 200 && battShape(bs1.data.battery) && battShape(bs2.data.battery), JSON.stringify(bs2.data.battery || {}));
    {
      const { getBattery } = require('../lib/status');
      const g1 = await getBattery();
      const g2 = await getBattery();
      check('battery: getBattery() dua kali berurutan -> shape valid, tidak crash', battShape(g1) && battShape(g2), JSON.stringify(g2));
    }

    // --- App Center v2 (v0.4.0) ---
    r = await req('GET', '/api/apps');
    const appsList = Array.isArray(r.data) ? r.data : [];
    check('apps: setiap entri punya kind + status', appsList.length >= 4 && appsList.every((a) => typeof a.kind === 'string' && typeof a.status === 'string'), JSON.stringify(r.data).slice(0, 200));
    const a9 = appsList.find((a) => a.id === '9router');
    const apy0 = appsList.find((a) => a.id === 'python-fileserver');
    const anc = appsList.find((a) => a.id === 'nextcloud');
    check('apps: 9router detected, python-fileserver managed, nextcloud installable', !!a9 && a9.kind === 'detected' && (a9.status === 'online' || a9.status === 'offline') && !!apy0 && apy0.kind === 'managed' && (apy0.status === 'running' || apy0.status === 'stopped') && !!anc && anc.kind === 'installable' && anc.status === 'not-installed', JSON.stringify(r.data).slice(0, 300));

    r = await req('POST', '/api/apps/nextcloud/start');
    check('apps: start app belum terpasang ditolak', r.status === 400, JSON.stringify(r).slice(0, 200));

    // --- Installer App Center (v0.11.0) — hanya jalur validasi yang diuji
    // di sini (tanpa internet & tanpa pkg): job install beneran TIDAK
    // pernah dimulai di env tes.
    const afb = appsList.find((a) => a.id === 'filebrowser');
    const ast = appsList.find((a) => a.id === 'syncthing');
    check('installer: katalog memuat filebrowser(download) + syncthing(pkg) + nextcloud(staged), immich TIDAK ada',
      !!afb && afb.kind === 'installable' && !!afb.install && afb.install.kind === 'download' && afb.status === 'not-installed'
      && !!ast && ast.kind === 'installable' && !!ast.install && ast.install.kind === 'pkg'
      && !!anc.install && anc.install.kind === 'staged'
      && !appsList.some((a) => a.id === 'immich'),
      JSON.stringify(r.data).slice(0, 300));

    r = await req('GET', '/api/apps/install-status?id=filebrowser');
    check('installer: install-status awal filebrowser = idle + belum terpasang + logTail array',
      r.status === 200 && r.data.state === 'idle' && r.data.installed === false && Array.isArray(r.data.logTail), JSON.stringify(r.data).slice(0, 200));

    r = await req('GET', '/api/apps/install-status?id=nextcloud');
    check('installer: install-status nextcloud memuat stageStates 1-3 (semua idle)',
      r.status === 200 && !!r.data.stages && [1, 2, 3].every((n) => r.data.stages[n] && r.data.stages[n].state === 'idle'), JSON.stringify(r.data).slice(0, 200));

    r = await req('GET', '/api/apps/install-status?id=ngawur');
    check('installer: install-status id tak dikenal -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'ngawur' });
    check('installer: install id tak dikenal -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'filebrowser' });
    check('installer: filebrowser tanpa adminPassword -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'filebrowser', adminPassword: 'pendek' });
    check('installer: filebrowser password < 8 -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'filebrowser', adminPassword: 'sepuluh123' });
    check('installer: filebrowser password 10 char -> 400 (aturan upstream min 12)', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'nextcloud' });
    check('installer: nextcloud tanpa stage -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'nextcloud', stage: 9, adminPassword: 'password-kuat-tes' });
    check('installer: nextcloud stage 9 -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'nextcloud', stage: 2 });
    check('installer: nextcloud stage 2 sebelum stage 1 -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: 'nextcloud', stage: 3, adminPassword: 'password-kuat-tes' });
    check('installer: nextcloud stage 3 sebelum stage 2 -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    r = await req('POST', '/api/apps/install', { id: '9router' });
    check('installer: app detected (9router) tidak bisa diinstal -> 400', r.status === 400, JSON.stringify(r).slice(0, 160));

    {
      // --- v0.11.4 (audit N3): uninstall MENUNGGU stop sebelum hapus folder ---
      // Installer diuji unit dengan processes PALSU yang stop()-nya
      // lambat (300ms): unregister (yang berjalan tepat sebelum rmrfSync)
      // harus sudah melihat stop tuntas, dan folder harus hilang
      // sesudahnya. Urutan inilah yang dulu rusak (stop fire-and-forget).
      const { createInstaller } = require('../lib/installer');
      const instData = fs.mkdtempSync(path.join(tmp, 'installer-unit-'));
      const appFolder = path.join(instData, 'apps', 'filebrowser');
      fs.mkdirSync(appFolder, { recursive: true });
      fs.writeFileSync(path.join(appFolder, 'dummy.txt'), 'x');
      let stopResolved = false;
      let unregisterSawStopped = null;
      const fakeProcesses = {
        stop: async () => { await sleep(300); stopResolved = true; return true; },
        unregister: () => { unregisterSawStopped = stopResolved; },
      };
      const inst = createInstaller({ dataDir: instData, catalogFile: path.join(__dirname, '..', 'apps', 'catalog.json'), processes: fakeProcesses, filesRoot: rootDir });
      const ret = inst.uninstall('filebrowser');
      check('uninstall: async (mengembalikan Promise) sejak v0.11.4', !!ret && typeof ret.then === 'function');
      await ret;
      check('uninstall: folder dihapus SETELAH stop selesai (unregister melihat stop tuntas)',
        stopResolved === true && unregisterSawStopped === true && !fs.existsSync(appFolder),
        `stopResolved=${stopResolved} unregisterSawStopped=${unregisterSawStopped} folderAda=${fs.existsSync(appFolder)}`);
    }

    {
      // Unit lib/zipread.extractZip (dipakai tahap 3 Nextcloud): strip
      // segmen pertama + zip-slip ditolak.
      const { createZip } = require('../lib/zip');
      const { extractZip } = require('../lib/zipread');
      const zdest = path.join(tmp, 'nc-extract');
      const zbuf = createZip([
        { name: 'nextcloud/occ', data: Buffer.from('#!/usr/bin/env php\n') },
        { name: 'nextcloud/core/x.txt', data: Buffer.from('isi inti') },
      ]);
      const n = extractZip(zbuf, zdest, { stripFirstSegment: true });
      check('installer: extractZip strip segmen "nextcloud/" menulis occ + core/x.txt',
        n === 2 && fs.readFileSync(path.join(zdest, 'core', 'x.txt'), 'utf8') === 'isi inti' && fs.existsSync(path.join(zdest, 'occ')));
      let slipOk = false;
      try {
        extractZip(Buffer.from(createZip([{ name: 'nextcloud/xx/jahat.txt', data: Buffer.from('x') }]).toString('latin1').split('nextcloud/xx/jahat.txt').join('nextcloud/../jahat.txt'), 'latin1'), path.join(tmp, 'nc-slip'), { stripFirstSegment: true });
      } catch { slipOk = true; }
      check('installer: extractZip menolak entri zip-slip', slipOk && !fs.existsSync(path.join(tmp, 'jahat.txt')));
    }

    {
      // --- v0.11.1 (audit temuan 4): zip-bomb — header berbohong + plafon aktual ---
      const zlib = require('zlib');
      const { readZip, extractZip } = require('../lib/zipread');
      const { createZip } = require('../lib/zip');
      // Pembangun ZIP mentah yang bisa menulis ukuran deklarasi yang
      // BERBOHONG (createZip biasa selalu jujur). CRC tidak diperiksa
      // pembaca kita, jadi boleh 0.
      function craftZip(entries) {
        const locals = []; const centrals = []; let offset = 0;
        for (const e of entries) {
          const nameBuf = Buffer.from(e.name, 'utf8');
          const lh = Buffer.alloc(30);
          lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
          lh.writeUInt16LE(e.method, 8); lh.writeUInt32LE(e.comp.length, 18);
          lh.writeUInt32LE(e.uncompDeclared, 22); lh.writeUInt16LE(nameBuf.length, 26);
          locals.push(lh, nameBuf, e.comp);
          const ch = Buffer.alloc(46);
          ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
          ch.writeUInt16LE(e.method, 10); ch.writeUInt32LE(e.comp.length, 20);
          ch.writeUInt32LE(e.uncompDeclared, 24); ch.writeUInt16LE(nameBuf.length, 28);
          ch.writeUInt32LE(offset, 42);
          centrals.push(ch, nameBuf);
          offset += 30 + nameBuf.length + e.comp.length;
        }
        const cd = Buffer.concat(centrals);
        const eo = Buffer.alloc(22);
        eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(entries.length, 8);
        eo.writeUInt16LE(entries.length, 10); eo.writeUInt32LE(cd.length, 12);
        eo.writeUInt32LE(offset, 16);
        return Buffer.concat([...locals, cd, eo]);
      }
      const bombComp = zlib.deflateRawSync(Buffer.alloc(2 * 1024 * 1024)); // 2MB nol -> ±2KB
      const lieZip = craftZip([{ name: 'bom.txt', method: 8, comp: bombComp, uncompDeclared: 100 }]);
      let lieThrew = false;
      try { readZip(lieZip); } catch { lieThrew = true; }
      check('zip-bomb: header berbohong (deklarasi 100, aktual 2MB) -> readZip menolak', lieThrew);
      let capMsg = '';
      try { readZip(lieZip, { maxTotalUncompressed: 1024 * 1024 }); } catch (e) { capMsg = e.message; }
      check('zip-bomb: maxOutputLength menahan inflate di plafon (pesan batas dekompresi)', capMsg.includes('Isi ZIP terlalu besar'), capMsg);
      // Plafon kumulatif saat ekstraksi: dua entri STORE jujur @600KB, plafon 1MB.
      const twoBig = createZip([
        { name: 'a.bin', data: Buffer.alloc(600 * 1024, 0x61) },
        { name: 'b.bin', data: Buffer.alloc(600 * 1024, 0x62) },
      ]);
      const cumDest = path.join(tmp, 'zip-cum');
      let cumThrew = false;
      try { extractZip(twoBig, cumDest, { maxTotalUncompressed: 1024 * 1024 }); } catch { cumThrew = true; }
      check('zip-bomb: extractZip plafon kumulatif -> entri kedua tidak tertulis', cumThrew && fs.existsSync(path.join(cumDest, 'a.bin')) && !fs.existsSync(path.join(cumDest, 'b.bin')));
    }

    {
      // --- v0.11.1 (audit temuan 2): PostgreSQL Nextcloud socket-only ---
      // Resep hanya berjalan di HP; yang bisa dicek di sini adalah string
      // konfigurasi yang dibangkitkan installer di kedua jalur start.
      const instSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'installer.js'), 'utf8');
      const listenCount = (instSrc.match(/listen_addresses=/g) || []).length;
      check('installer: PostgreSQL socket-only — listen_addresses=\'\' di ncPgStart + start.sh (>=2 tempat)', listenCount >= 2, 'count=' + listenCount);
    }

    const { spawnSync } = require('child_process');
    const hasPy = spawnSync('python3', ['--version']).status === 0;
    if (!hasPy) {
      check('apps: start python-fileserver (skip — python3 tidak ada di env tes, PASS jujur)', true);
      check('apps: python-fileserver berhenti setelah stop (skip — python3 tidak ada)', true);
    } else {
      r = await req('POST', '/api/apps/python-fileserver/start');
      let fsRunning = r.status === 200 && r.data.status === 'running';
      let probeOk = false;
      for (let i = 0; i < 25 && !(fsRunning && probeOk); i++) {
        try { const pr = await Promise.race([fetch('http://127.0.0.1:8000/'), sleep(1000).then(() => null)]); if (pr && pr.status > 0) probeOk = true; } catch { /* belum naik */ }
        if (!fsRunning) { const g = await req('GET', '/api/apps'); const e = (Array.isArray(g.data) ? g.data : []).find((a) => a.id === 'python-fileserver'); fsRunning = !!e && e.status === 'running'; }
        if (!(fsRunning && probeOk)) await sleep(200);
      }
      check('apps: start python-fileserver -> running + port 8000 menjawab', fsRunning && probeOk, JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/apps/python-fileserver/stop');
      let e2 = null;
      await waitFor(async () => {
        const g2 = await req('GET', '/api/apps');
        e2 = (Array.isArray(g2.data) ? g2.data : []).find((a) => a.id === 'python-fileserver');
        return !!e2 && e2.status === 'stopped';
      }, 5000, 150);
      check('apps: python-fileserver berhenti setelah stop', r.status === 200 && !!e2 && e2.status === 'stopped', JSON.stringify(e2 || {}));
    }

    // --- Autostart proses (v0.4.0) ---
    r = await req('POST', '/api/processes', { name: 'auto1', command: ['node', '-e', 'setTimeout(()=>{},5000)'], autostart: true });
    check('processes: autostart=true tersimpan saat register', r.status === 201 && r.data.autostart === true, JSON.stringify(r.data).slice(0, 200));
    r = await req('PUT', '/api/processes', { name: 'auto1', autostart: false });
    const gl = await req('GET', '/api/processes');
    const auto1 = (Array.isArray(gl.data) ? gl.data : []).find((x) => x.name === 'auto1');
    check('processes: toggle autostart via PUT tersimpan', r.status === 200 && r.data.autostart === false && !!auto1 && auto1.autostart === false, JSON.stringify(r.data).slice(0, 200));
    await req('DELETE', '/api/processes', { name: 'auto1' });

    // --- v0.6.0: watchdog flag + insiden ---
    r = await req('POST', '/api/processes', { name: 'wd1', command: ['node', '-e', 'setTimeout(()=>{},5000)'], watchdog: true });
    check('watchdog: flag tersimpan saat register', r.status === 201 && r.data.watchdog === true && r.data.restartCount === 0 && 'lastExit' in r.data, JSON.stringify(r.data).slice(0, 200));
    r = await req('PUT', '/api/processes', { name: 'wd1', watchdog: false });
    const gwd = await req('GET', '/api/processes');
    const wd1 = (Array.isArray(gwd.data) ? gwd.data : []).find((x) => x.name === 'wd1');
    check('watchdog: toggle via PUT tersimpan', r.status === 200 && r.data.watchdog === false && !!wd1 && wd1.watchdog === false, JSON.stringify(r.data).slice(0, 200));
    await req('DELETE', '/api/processes', { name: 'wd1' });
    r = await req('GET', '/api/processes/incidents');
    check('incidents: endpoint mengembalikan array', r.status === 200 && Array.isArray(r.data), JSON.stringify(r.data).slice(0, 120));

    // Logika murni watchdog (backoff + jendela) — di-unit-test langsung,
    // TANPA menunggu crash beneran (itu flaky untuk smoke test).
    {
      const { watchdogLogic: wl } = require('../lib/processes');
      const now = Date.now();
      const within = [now - 1000, now - 2000];
      const mixed = [now - 1000, now - wl.WATCHDOG_WINDOW_MS - 5000];
      check('watchdog logic: backoff 5s/15s/30s', wl.nextBackoffDelay(0) === 5000 && wl.nextBackoffDelay(1) === 15000 && wl.nextBackoffDelay(2) === 30000 && wl.nextBackoffDelay(9) === 30000);
      check('watchdog logic: hitung jendela 10 menit + give-up di 5', wl.countInWindow(within, now) === 2 && wl.countInWindow(mixed, now) === 1 && wl.shouldGiveUp([1, 2, 3, 4, 5].map((s) => now - s * 1000), now) === true && wl.shouldGiveUp(within, now) === false);
    }

    // --- v0.6.0: riwayat metrik ---
    {
      const res = await fetch(BASE + '/api/history'); // tanpa cookie
      check('history tanpa auth ditolak 401', res.status === 401, 'status=' + res.status);
    }
    r = await req('GET', '/api/history');
    check('history: shape {points: array}', r.status === 200 && Array.isArray(r.data.points), JSON.stringify(r.data).slice(0, 120));

    // --- v0.6.0: Papan Tempel (notes CRUD) ---
    r = await req('POST', '/api/notes', { text: 'catatan tes keinode' });
    check('notes: buat catatan', r.status === 201 && !!r.data.id && r.data.text === 'catatan tes keinode', JSON.stringify(r).slice(0, 200));
    const noteId = r.data.id;
    r = await req('GET', '/api/notes');
    check('notes: daftar berisi catatan baru', r.status === 200 && Array.isArray(r.data) && r.data.some((n) => n.id === noteId));
    r = await req('POST', '/api/notes', { text: '   ' });
    check('notes: teks kosong ditolak', r.status === 400, 'status=' + r.status);
    r = await req('DELETE', '/api/notes/' + encodeURIComponent(noteId));
    const gnotes = await req('GET', '/api/notes');
    check('notes: hapus per id', r.status === 200 && !(gnotes.data || []).some((n) => n.id === noteId));
    await req('POST', '/api/notes', { text: 'satu lagi' });
    r = await req('DELETE', '/api/notes');
    const gnotes2 = await req('GET', '/api/notes');
    check('notes: hapus semua (clear)', r.status === 200 && Array.isArray(gnotes2.data) && gnotes2.data.length === 0);

    // --- v0.6.0: Jadwal Tugas (schedules CRUD + validasi) ---
    r = await req('POST', '/api/schedules', { name: 'tes jadwal', processName: 'tidur', mode: 'daily', time: '03:33' });
    check('schedules: buat jadwal daily', r.status === 201 && !!r.data.id && r.data.mode === 'daily' && r.data.time === '03:33' && r.data.enabled === true, JSON.stringify(r).slice(0, 200));
    const schedId = r.data.id;
    r = await req('POST', '/api/schedules', { processName: 'proses-hantu', mode: 'daily', time: '03:33' });
    check('schedules: proses tak dikenal ditolak', r.status === 400, 'status=' + r.status);
    r = await req('POST', '/api/schedules', { processName: 'tidur', mode: 'interval', intervalMinutes: 2 });
    check('schedules: interval < 5 menit ditolak', r.status === 400, 'status=' + r.status);
    r = await req('PUT', '/api/schedules/' + encodeURIComponent(schedId), { enabled: false });
    check('schedules: toggle enabled via PUT', r.status === 200 && r.data.enabled === false, JSON.stringify(r.data).slice(0, 160));
    r = await req('DELETE', '/api/schedules/' + encodeURIComponent(schedId));
    const gsched = await req('GET', '/api/schedules');
    check('schedules: hapus jadwal', r.status === 200 && !(gsched.data || []).some((j) => j.id === schedId));

    // --- v0.6.0: wake lock — perilaku jujur dua bentuk terdokumentasi ---
    r = await req('GET', '/api/system/wakelock');
    check('wakelock: GET shape {state}', r.status === 200 && ['unknown', 'locked', 'unlocked'].includes(r.data.state), JSON.stringify(r.data));
    r = await req('POST', '/api/system/wakelock', { action: 'acquire' });
    check('wakelock: POST acquire -> ok/state ATAU error termux-api-not-available', r.status === 200 && ((r.data.ok === true && r.data.state === 'locked') || (r.data.ok === false && r.data.error === 'termux-api-not-available')), JSON.stringify(r.data).slice(0, 200));

    // --- v0.6.0: Mode LAN ---
    r = await req('GET', '/api/system/lan');
    check('lan: GET shape {lanMode, effectiveHost}', r.status === 200 && typeof r.data.lanMode === 'boolean' && typeof r.data.effectiveHost === 'string', JSON.stringify(r.data));
    r = await req('POST', '/api/system/lan', { lanMode: true });
    const glan = await req('GET', '/api/system/lan');
    const settingsRaw = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
    check('lan: POST true tersimpan (GET + file settings.json)', r.status === 200 && r.data.lanMode === true && glan.data.lanMode === true && settingsRaw.lanMode === true, JSON.stringify(r.data));
    r = await req('POST', '/api/system/lan', { lanMode: false });
    check('lan: POST false tersimpan lagi', r.status === 200 && r.data.lanMode === false);

    // --- v0.6.0: galeri — di env tes root storage tidak ada: exists:false, items kosong, tidak crash ---
    r = await req('GET', '/api/gallery');
    check('gallery: shape folders hasil pindai + folder + total + items', r.status === 200 && Array.isArray(r.data.folders) && r.data.folder === null && typeof r.data.total === 'number' && Array.isArray(r.data.items), JSON.stringify(r.data).slice(0, 200));
    check('gallery: storage tidak ada -> folders kosong + items kosong, tidak crash', r.data.folders.length === 0 && r.data.total === 0 && r.data.items.length === 0, JSON.stringify(r.data).slice(0, 200));

    // --- v0.5.0: pencarian file, ZIP download, restart auth, aset navbar/tema ---
    fs.mkdirSync(path.join(rootDir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(rootDir, 'docs', 'laporan-keinode.txt'), 'isi laporan keinode');

    r = await req('GET', '/api/files/search?q=' + encodeURIComponent('laporan'));
    check('search: menemukan file dari substring nama', r.status === 200 && Array.isArray(r.data.results) && r.data.results.some((x) => x.path === 'docs/laporan-keinode.txt' && x.type === 'file'), JSON.stringify(r.data).slice(0, 200));
    r = await req('GET', '/api/files/search?q=' + encodeURIComponent('LAPORAN'));
    check('search: case-insensitive', r.status === 200 && r.data.results.some((x) => x.path === 'docs/laporan-keinode.txt'));
    r = await req('GET', '/api/files/search?q=x&path=' + encodeURIComponent('../'));
    check('search: path ../ keluar jail ditolak', r.status === 400, 'status=' + r.status);

    {
      const zres = await fetch(BASE + '/api/files/zip?path=' + encodeURIComponent('docs'), { headers: { Cookie: cookie } });
      const zbuf = Buffer.from(await zres.arrayBuffer());
      check('zip folder: 200 + magic PK', zres.status === 200 && zbuf.length > 22 && zbuf[0] === 0x50 && zbuf[1] === 0x4b, 'status=' + zres.status + ' len=' + zbuf.length);
      check('zip folder: berisi folder + file di dalamnya', zbuf.includes('docs/') && zbuf.includes('laporan-keinode.txt') && zbuf.includes('isi laporan keinode'));
      // Simpan untuk verifikasi eksternal (unzip -l) oleh penguji manual
      fs.writeFileSync(path.join(tmp, 'folder-docs.zip'), zbuf);
      const fres = await fetch(BASE + '/api/files/zip?path=' + encodeURIComponent('hello.txt'), { headers: { Cookie: cookie } });
      const fbuf = Buffer.from(await fres.arrayBuffer());
      check('zip file tunggal: PK + nama file', fres.status === 200 && fbuf[0] === 0x50 && fbuf[1] === 0x4b && fbuf.includes('hello.txt'));
    }

    {
      const res = await fetch(BASE + '/api/system/restart', { method: 'POST' }); // tanpa cookie
      check('restart tanpa auth ditolak 401', res.status === 401, 'status=' + res.status);
    }

    {
      const hres = await fetch(BASE + '/');
      const html = await hres.text();
      check('aset: HTML memuat penanganan tema (keinode-theme)', hres.status === 200 && html.includes('keinode-theme') && html.includes('themeToggle'));
      check('aset: HTML memuat navbar melayang (floatingNav)', html.includes('floatingNav') && html.includes('floating-nav'));
    }

    // --- v0.7.0: info sistem, log viewer, export, hapus riwayat, ikon FA ---
    r = await req('GET', '/api/system/info');
    check('system/info: name + version + nodeVersion', r.status === 200 && r.data.name === 'KeiNode' && r.data.version === require('../package.json').version && !!r.data.nodeVersion, JSON.stringify(r.data).slice(0, 160));
    {
      const res = await fetch(BASE + '/api/logs?source=server'); // tanpa cookie
      check('logs tanpa auth ditolak 401', res.status === 401, 'status=' + res.status);
    }
    r = await req('GET', '/api/logs?source=server&lines=100');
    check('logs: source=server -> {source, lines: array}', r.status === 200 && r.data.source === 'server' && Array.isArray(r.data.lines), JSON.stringify(r.data).slice(0, 160));
    r = await req('GET', '/api/logs?source=tunnel');
    check('logs: source=tunnel -> lines array', r.status === 200 && Array.isArray(r.data.lines));
    r = await req('GET', '/api/logs?source=incidents');
    check('logs: source=incidents -> lines array', r.status === 200 && Array.isArray(r.data.lines));
    r = await req('GET', '/api/logs?source=bogus');
    check('logs: source tidak dikenal ditolak 400', r.status === 400, 'status=' + r.status);
    r = await req('POST', '/api/logs/clear', { source: 'tunnel' });
    check('logs: clear selain server ditolak 400', r.status === 400, 'status=' + r.status);
    r = await req('POST', '/api/logs/clear', { source: 'server' });
    const glog = await req('GET', '/api/logs?source=server');
    check('logs: clear server -> ok + GET kosong', r.status === 200 && r.data.ok === true && glog.status === 200 && Array.isArray(glog.data.lines) && glog.data.lines.length === 0, JSON.stringify(glog.data).slice(0, 160));

    r = await req('GET', '/api/settings/export');
    check('export: JSON berisi processes/schedules/notes/settings', r.status === 200 && Array.isArray(r.data.processes) && Array.isArray(r.data.schedules) && Array.isArray(r.data.notes) && !!r.data.settings && typeof r.data.settings.lanMode === 'boolean' && !!r.data.historySummary, JSON.stringify(r.data).slice(0, 200));
    check('export: proses hanya definisi (tanpa status/pid runtime)', (r.data.processes || []).every((d) => typeof d.name === 'string' && Array.isArray(d.command) && !('pid' in d) && !('status' in d)), JSON.stringify(r.data.processes).slice(0, 200));

    {
      const before = await req('GET', '/api/history');
      const del = await req('DELETE', '/api/history');
      const after = await req('GET', '/api/history');
      check('history: DELETE mengosongkan titik', del.status === 200 && del.data.ok === true && Array.isArray(after.data.points) && after.data.points.length <= Math.min(1, (before.data.points || []).length), `before=${(before.data.points || []).length} after=${(after.data.points || []).length}`);
    }

    {
      const hres = await fetch(BASE + '/');
      const html = await hres.text();
      const fres = await fetch(BASE + '/fa-icons.js');
      const faJs = await fres.text();
      const ares = await fetch(BASE + '/app.js');
      const appJs = await ares.text();
      check('ikon: fa-icons.js tersaji + memuat Font Awesome & faIcon', fres.status === 200 && faJs.includes('Font Awesome') && faJs.includes('faIcon') && faJs.includes('gauge-high'));
      check('ikon: tidak ada emoji folder/file di index.html & app.js', !html.includes('📁') && !html.includes('📄') && !appJs.includes('📁') && !appJs.includes('📄'));
      check('ikon: index.html memuat fa-icons.js + placeholder data-fa', html.includes('fa-icons.js') && html.includes('data-fa='));
      // --- v0.7.2: regresi audit mobile (CSS anti-luber + target sentuh) ---
      const cssres = await fetch(BASE + '/style.css');
      const css = await cssres.text();
      check('mobile: style.css memuat .proc-meta + .logview + overflow:auto pada pre', css.includes('.proc-meta') && css.includes('.logview') && css.includes('overflow:auto'));
      check('mobile: target sentuh tombol kecil minimum 44px', css.includes('.btn.small{padding:var(--sp-2) var(--sp-3);font-size:var(--fs-btn-small);min-height:44px}'));
      check('mobile: app.js memakai .proc-meta untuk command proses', appJs.includes('proc-meta'));
      // --- v0.9.0: upgrade UI/UX (token desain, toast, skeleton) ---
      check('ui v0.9.0: style.css memuat token desain + toast + skeleton', css.includes('--sp-4') && css.includes('--ease-out') && css.includes('.toast') && css.includes('.skel-line') && css.includes('.empty-state'));
      check('ui v0.9.0: index.html memuat wadah toast', html.includes('toastBox'));
      check('ui v0.9.0: app.js memakai toast() dan tidak ada alert() tersisa', appJs.includes('function toast(') && !appJs.includes('alert('));
      // --- v0.15.0: Bantuan, dock 5 pill + sheet Lainnya, drawer hamburger, rapihkan ---
      check('bantuan v0.15.0: tombol bantuan di header + ikon circle-question', html.includes('id="helpBtn"') && html.includes('data-fa="circle-question"') && faJs.includes('"circle-question"'));
      check('bantuan v0.15.0: view tab-bantuan + Mulai Cepat + Pemecahan Masalah + pencarian', html.includes('id="tab-bantuan"') && html.includes('Mulai Cepat') && html.includes('Pemecahan Masalah') && html.includes('id="helpSearch"') && html.includes('data-help'));
      check('bantuan v0.15.0: FAQ lupa password = jalur hapus config/auth.json (sesuai lib/auth.js)', html.includes('rm config/auth.json'));
      check('dock v0.15.0: pill utama hanya dashboard/files/terminal/processes + Lainnya', html.includes('data-tab="dashboard"') && html.includes('data-tab="files"') && html.includes('data-tab="terminal"') && html.includes('data-tab="processes"') && html.includes('id="moreNavBtn"') && !html.includes('data-tab="apps"') && !html.includes('data-tab="hosting"') && !html.includes('data-tab="tunnel"'));
      check('dock v0.15.1: label pill proses kini "Panel Server" + sheet memuat 6 view sekunder', html.includes('<span class="flabel">Panel Server</span>') && html.includes('id="moreSheet"') && html.includes('data-nav="apps"') && html.includes('data-nav="hosting"') && html.includes('data-nav="tunnel"') && html.includes('data-nav="log"') && html.includes('data-nav="settings"') && html.includes('data-nav="bantuan"'));
      check('drawer v0.15.0: hamburger + drawer + backdrop + logout, ikon bars/ellipsis', html.includes('id="menuBtn"') && html.includes('data-fa="bars"') && html.includes('id="navDrawer"') && html.includes('id="drawerBackdrop"') && html.includes('id="drawerLogout"') && html.includes('id="drawerVersion"') && faJs.includes('"bars"') && faJs.includes('"ellipsis"'));
      check('drawer v0.15.0: semua 10 view terjangkau dari drawer (data-nav)', ['dashboard', 'files', 'terminal', 'processes', 'hosting', 'apps', 'tunnel', 'log', 'settings', 'bantuan'].every((v) => html.includes('data-nav="' + v + '"')));
      check('navigasi v0.15.0: app.js memusatkan showView + wiring drawer/sheet/bantuan', appJs.includes('MORE_VIEWS') && appJs.includes('function openDrawer(') && appJs.includes('function closeDrawer(') && appJs.includes('function openSheet(') && appJs.includes('loadHelpMeta') && appJs.includes('helpSearch'));
      check('rapihkan v0.15.0: grid aksi seragam .act-main/.act-sub dipakai app.js + CSS, kartu grid tanpa margin dobel', appJs.includes('act-main') && appJs.includes('act-sub') && css.includes('.act-main') && css.includes('.grid>.card{margin-bottom:0}') && css.includes('.drawer') && css.includes('.more-sheet') && css.includes('.help-card'));
      check('sentuh v0.15.0: tombol ikon header min 44px (CSS)', css.includes('min-height:44px') && css.includes('min-width:44px'));
      // --- v0.15.1: konsistensi desain (header/view header/sentuh/warna/bahasa) ---
      const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
      check('header v0.15.1: satu baris hamburger+logo+Bantuan+tema, tanpa duplikat Log/Pengaturan/user/Keluar', headerHtml.includes('id="menuBtn"') && headerHtml.includes('id="helpBtn"') && headerHtml.includes('id="themeToggle"') && !headerHtml.includes('logViewBtn') && !headerHtml.includes('settingsBtn') && !headerHtml.includes('userBox') && !headerHtml.includes('logoutBtn') && css.includes('.topbar{display:flex;justify-content:space-between;align-items:center;flex-wrap:nowrap') && css.includes('height:44px;min-height:44px') && html.includes('id="drawerUserName"') && appJs.includes("$('drawerUserName').textContent"));
      check('view header v0.15.1: 10 view memakai pola standar + Muat Ulang Status di header Aplikasi', ['dashboard', 'files', 'terminal', 'processes', 'hosting', 'apps', 'tunnel', 'log', 'settings', 'bantuan'].every((v) => html.includes('data-view-head="' + v + '"')) && html.includes('view-head-action') && html.includes('id="appsRefresh"') && html.includes('Muat Ulang Status') && css.includes('.view-head{display:grid'));
      const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
      check('id v0.15.1: semua id index.html unik + backup otomatis memakai autoBackupList', new Set(htmlIds).size === htmlIds.length && html.includes('id="autoBackupList"') && appJs.includes("$('autoBackupList')") && (html.match(/id="backupList"/g) || []).length === 1 && ['galleryDownload', 'consoleDownload', 'logDownload'].every((id) => html.includes('id="' + id + '"') && appJs.includes("$('" + id + "')")));
      check('sentuh+tipografi v0.15.1: tombol/field/tkey/bantuan terminal 44px, dock sama lebar, token tipe + h4 Archivo', css.includes('.btn{display:inline-flex') && css.includes('min-height:44px;text-decoration:none') && css.includes('input,textarea{width:100%;min-height:44px') && css.includes('select{width:100%;min-height:44px') && css.includes('.term-keys .tkey{flex:0 0 auto;scroll-snap-align:start;min-width:56px;min-height:44px') && css.includes('.term-help-toggle{') && css.includes('min-height:44px}') && css.includes('.fnav{\n  display:flex;flex:1 1 0;min-width:44px;min-height:48px') && css.includes('width:min(430px,94vw)') && css.includes('--fs-body:16px') && css.includes('--fs-btn:14px') && css.includes('--fs-view-title:22px') && css.includes('h1,h2,h3,h4,.logo{font-family:'));
      check('warna v0.15.1: danger merah, pink hanya aktif, meter/toast/badge semantik, tanpa tombol pink', css.includes('.btn.danger{background:var(--danger)') && css.includes('.btn.active{background:var(--active)') && css.includes('.chip.active{background:var(--active)') && css.includes('.meter-fill{height:100%;background:var(--info)') && css.includes('.toast.error{background:var(--danger)') && css.includes('.badge.offline,.badge.stopped{background:var(--badge-idle)') && css.includes('.badge.install-failed,.badge.error{background:var(--danger)') && !html.includes('btn pink') && !html.includes('btn small pink') && !appJs.includes('btn small pink') && !appJs.includes('btn pink'));
      check('bahasa+ikon v0.15.1: glosarium Indonesia, label status, ikon konsep konsisten', html.includes('>Berkas</span>') && html.includes('>Aplikasi</span>') && html.includes('Aksi Cepat') && html.includes('Pengelola Berkas') && html.includes('<strong>Lokasi:</strong>') && html.includes('Naik</button>') && html.includes('Unggah') && html.includes('Unduh') && html.includes('Keluar</button>') && appJs.includes("running: 'Berjalan'") && appJs.includes("stopped: 'Berhenti'") && appJs.includes("'not-installed': 'Belum terpasang'") && appJs.includes("error: 'Gagal'") && html.includes('data-tab="processes"') && html.includes('data-fa="server"') && html.includes('data-nav="hosting"><i data-fa="globe"') && html.includes('data-nav="tunnel"><i data-fa="wifi"'));
      // --- v0.16.0: editor kode (struktur, tokenizer, perilaku, CSS) ---
      check('editor v0.16.0: kartu editor sesudah daftar berkas, sebelum Link Berbagi + tombol Berkas Baru', html.indexOf('id="editorCard"') > html.indexOf('id="fileList"') && html.indexOf('id="editorCard"') < html.indexOf('Link Berbagi') && html.includes('id="newFileBtn"') && html.includes('Berkas Baru'));
      check('editor v0.16.0: toolbar + alat + bilah cari/ganti + bilah status lengkap', ['editorName', 'editorLang', 'editorDirty', 'editorSave', 'editorClose', 'editorFindToggle', 'editorWrapToggle', 'editorFontMinus', 'editorFontPlus', 'editorFullscreenToggle', 'editorFindBar', 'editorFindInput', 'editorFindPrev', 'editorFindNext', 'editorFindCount', 'editorCaseToggle', 'editorReplaceInput', 'editorReplaceOne', 'editorReplaceAll', 'editorFindClose', 'editorNotice', 'editorSurface', 'editorLines', 'editorText', 'editorStatusPos', 'editorStatusMeta'].every((id) => html.includes('id="' + id + '"')) && html.includes('Bungkus baris') && html.includes('Layar penuh') && html.includes('Ganti Semua'));
      check('editor v0.16.0: app.js tokenizer + deteksi bahasa + escape', appJs.includes('function detectEditorLanguage(') && appJs.includes('function tokenizeCode(') && appJs.includes('function highlightToLineHtml(') && appJs.includes('esc(part)') && ['javascript', 'typescript', 'json', 'html', 'css', 'python', 'bash', 'yaml', 'markdown', 'env'].every((l) => appJs.includes("'" + l + "'")));
      check('editor v0.16.0: app.js status kotor + konfirmasi + beforeunload + konflik 409', appJs.includes('function confirmDiscardEditor(') && appJs.includes('beforeunload') && appJs.includes('expectedMtimeMs: editorState.mtimeMs') && appJs.includes('e.status === 409') && appJs.includes('/api/files/create') && appJs.includes('Belum disimpan'));
      check('editor v0.16.0: app.js cari/ganti + pintasan + Tab/Enter/kurung otomatis', appJs.includes('function computeEditorFind(') && appJs.includes('function selectEditorMatch(') && appJs.includes('editorReplaceAll') && appJs.includes("e.key.toLowerCase() === 's'") && appJs.includes("e.key.toLowerCase() === 'f'") && appJs.includes("e.key === 'Tab'") && appJs.includes("e.key === 'Enter'") && appJs.includes('pairs[e.key]'));
      check('editor v0.16.0: CSS gutter sticky + sorotan + textarea transparan + layar penuh + token', css.includes('.editor-surface{') && css.includes('height:60dvh') && css.includes('.editor-gutter{') && css.includes('position:sticky;left:0') && css.includes('color:transparent;caret-color:var(--ink)') && css.includes('.editor-card.editor-fullscreen,.editor-card:fullscreen{') && css.includes('.tok-keyword{') && css.includes('--tok-string:') && css.includes('.editor-surface.editor-wrap .editor-code{white-space:pre-wrap'));
      check('editor v0.16.0: Bantuan Berkas mendokumentasikan editor kode', html.includes('Editor kode:') && html.includes('Ctrl/Cmd+S') && html.includes('512 KB') && html.includes('berubah sejak dibuka'));
      // --- v0.16.1: microcopy bersih, glosarium, status konsisten ---
      check('microcopy v0.16.1: tidak ada kebocoran internal di HTML/app.js', !html.includes('raw-body') && !html.includes('docs/app-installer') && !html.includes('public/fa-icons') && !appJs.includes('file vendor/xterm.min.js') && !appJs.includes('periksa folder public/vendor/'));
      check('microcopy v0.16.1: frasa janggal lama hilang', !html.includes('label statis') && !html.includes('status asumsi') && !html.includes('host efektif') && !html.includes('run itu') && !appJs.includes('status asumsi') && !appJs.includes('host efektif') && !appJs.includes('teks tersalin (fallback)'));
      check('microcopy v0.16.1: glosarium navigasi/masuk/berkas konsisten', !html.includes('tab Berkas') && !html.includes('tab Aplikasi') && !html.includes('tab Tunnel') && !html.includes('Belum login') && !html.includes('Bukan file') && !appJs.includes('dilayani tab Hosting') && !appJs.includes('Belum login') && !appJs.includes('Bukan file'));
      check('microcopy v0.16.1: ketuk menggantikan klik pada teks terlihat', !html.includes('klik') && !appJs.includes('klik Hubungkan') && !appJs.includes('klik untuk mengisi'));
      check('microcopy v0.16.1: deskripsi view ringkas dan paralel', ['Status perangkat, riwayat, speed test, dan aksi cepat.', 'Berkas, editor, galeri, tong sampah, dan link berbagi.', 'Shell Termux multi-tab langsung di browser.', 'Server, konsol, jadwal, dan backup per server.', 'Situs statis dengan port dan cek kesehatan sendiri.', 'Katalog aplikasi, runtime, dan database.', 'Tunnel Cloudflare, tunnel Pinggy, rute hostname, dan reverse proxy lokal.', 'Log server, tunnel, dan insiden.', 'Akun, pengguna, token, backup, dan sesi.', 'Panduan per fitur dan pemecahan masalah.'].every((t) => html.includes(t)));
      check('microcopy v0.16.1: status Aktif/Mati, jadwal backup, waktu aktif manusiawi', appJs.includes("'Mode LAN: ' + (d.lanMode ? 'Aktif' : 'Mati')") && appJs.includes("daily: 'Harian'") && appJs.includes("weekly: 'Mingguan'") && appJs.includes("' detik'") && appJs.includes("' menit'") && appJs.includes('terakhir berhenti (kode'));
      check('microcopy v0.16.1: Hapus aplikasi dan Kosongkan log konsisten', appJs.includes('Hapus aplikasi') && appJs.includes('Aplikasi dihapus') && !appJs.includes('Hapus instalan') && html.includes('Kosongkan log') && appJs.includes('Kosongkan log server?'));
      check('microcopy v0.16.1: peringatan keselamatan tetap ada', html.includes('Link bersifat publik') && html.includes('termasuk hash password') && html.includes('halaman masuk terbuka publik') && html.includes('Batas RAM bersifat lunak') && html.includes('Nilainya') && html.includes('tidak ditampilkan lagi'));
      // --- v0.16.2: sistem gerak (animasi) ---
      check('animasi v0.16.2: token durasi + easing spring di :root', css.includes('--dur-fast:120ms') && css.includes('--dur-base:220ms') && css.includes('--dur-slow:340ms') && css.includes('--ease-spring:cubic-bezier'));
      check('animasi v0.16.2: keyframes view/sheet/panel/galeri/badge/drawer/bantuan ada', ['@keyframes viewChildIn', '@keyframes iconPop', '@keyframes sheetIn', '@keyframes backdropIn', '@keyframes drawerItemIn', '@keyframes panelIn', '@keyframes galleryIn', '@keyframes galleryZoom', '@keyframes helpIn', '@keyframes emptyIn', '@keyframes badgePulse', '@keyframes badgeDotPulse'].every((k) => css.includes(k)));
      check('animasi v0.16.2: stagger hanya anak langsung tabpage + panel editor/konsol/backup/share/picker/cari', css.includes('.tabpage>*{animation:viewChildIn') && css.includes('#editorCard,#logCard,#backupCard,#sharePanel,#folderPicker,.install-form,.editor-findbar') && css.includes('.more-sheet{animation:sheetIn') && css.includes('.drawer.open .drawer-item{animation:drawerItemIn'));
      check('animasi v0.16.2: dock aktif + hover tetikus + toast scale', css.includes('.fnav.active .ic{transform:translateY(-1px) scale(1.1)}') && css.includes('@media (hover:hover) and (pointer:fine)') && css.includes('.btn:hover:not(:disabled)') && css.includes('transform:translateY(10px) scale(.96)'));
      check('animasi v0.16.2: kurangi gerak mematikan animasi+transisi+jeda', css.includes('@media (prefers-reduced-motion: reduce)') && css.includes('animation-duration:.01ms!important') && css.includes('animation-delay:0ms!important') && css.includes('animation-iteration-count:1!important') && css.includes('transition-duration:.01ms!important') && css.includes('transition-delay:0ms!important'));
      // --- v0.16.3: layar penuh editor sungguhan (Fullscreen API) ---
      check('layar penuh editor v0.16.3: Fullscreen API + cadangan overlay + sinkronisasi keluar sistem', appJs.includes("card.requestFullscreen({ navigationUI: 'hide' })") && appJs.includes('await card.requestFullscreen()') && appJs.includes('editorState.nativeFullscreen') && appJs.includes("document.fullscreenElement === $('termWrap')") && appJs.includes('syncEditorFullscreenUI'));
      check('layar penuh editor v0.16.3: CSS :fullscreen + toolbar padat + fill backwards', css.includes('.editor-card:fullscreen') && css.includes('height:100dvh') && css.includes('.editor-card:fullscreen .editor-tools{flex-wrap:nowrap;overflow-x:auto') && css.includes('.tabpage>*{animation:viewChildIn var(--dur-slow) var(--ease-out) backwards}') && css.includes('animation:panelIn var(--dur-base) var(--ease-spring) backwards'));
      check('layar penuh editor v0.16.4: baris kontrol flex none, tidak terjepit', css.includes('.editor-card:fullscreen>*:not(.editor-surface):not(.editor-preview-wrap){flex:0 0 auto}') && css.includes('#editorDirty{white-space:nowrap;flex:0 0 auto}'));
      // --- v0.16.5: logo K-Node + favicon/ikon web ---
      // Logo terang/gelap kini tiga tempat: header, drawer, halaman masuk (v0.37.1).
      check('logo v0.16.5: HTML memuat favicon, manifest, logo terang/gelap', html.includes('rel="icon" href="favicon.svg"') && html.includes('rel="manifest" href="site.webmanifest"') && (html.match(/class="logo-light"/g) || []).length === 3 && (html.match(/class="logo-dark"/g) || []).length === 3 && !html.includes('KEI<span>NODE</span>'));
      check('logo v0.16.5: CSS logo gambar + tukar tema gelap', css.includes('.logo img{height:34px') && css.includes('[data-theme="dark"] .logo .logo-light{display:none}') && css.includes('[data-theme="dark"] .logo .logo-dark{display:block}'));
      const favRes = await fetch(BASE + '/favicon.svg');
      const logoRes = await fetch(BASE + '/logo.svg');
      const iconRes = await fetch(BASE + '/icon-512.png');
      const manRes = await fetch(BASE + '/site.webmanifest');
      check('logo v0.16.5: aset logo/favicon/ikon/manifest tersaji dengan MIME benar', favRes.status === 200 && (favRes.headers.get('content-type') || '').includes('image/svg+xml') && logoRes.status === 200 && iconRes.status === 200 && (iconRes.headers.get('content-type') || '').includes('image/png') && manRes.status === 200 && (manRes.headers.get('content-type') || '').includes('application/manifest+json'));
      // --- v0.16.6: microcopy ronde 2 ---
      check('microcopy v0.16.6: label baru tidak ambigu', ['Jalankan ulang KeiNode', 'Folder Baru', 'Bersihkan pencarian', 'Buat Server', 'Batalkan perubahan', 'Perintah Pasang', 'Masa berlaku', 'Batas unduhan', 'Jumlah baris', 'Unduh log', 'Nyalakan Tunnel', 'Hentikan Tunnel', 'Wake Lock Termux'].every((t) => html.includes(t)) && html.includes('> Kunci</button>'));
      check('microcopy v0.16.6: frasa lama hilang dari teks terlihat', !html.includes('Restart Server') && !html.includes('Batal Edit') && !html.includes('<label>Kedaluwarsa') && !html.includes('Maks unduhan') && !html.includes('Unduh .txt') && !html.includes('Pengaturan yang sama juga ada') && !html.includes('tampil sebagai celah') && !html.includes('512KB') && !html.includes('Perintah Instal') && !appJs.includes('Gagal pasang') && !appJs.includes(": 'Nonaktif'}"));
      check('microcopy v0.16.6: nilai mentah diterjemahkan di app.js', appJs.includes("CHARGING: 'Mengisi daya'") && appJs.includes("DISCHARGING: 'Tidak mengisi'") && appJs.includes("FULL: 'Penuh'") && appJs.includes("NOT_CHARGING: 'Tidak mengisi'") && appJs.includes('function batteryStatusLabel(') && appJs.includes('function devicePlatformLabel(') && appJs.includes('function networkInterfaceLabel(') && appJs.includes("'Data seluler'") && appJs.includes('Font ${editorState.fontSize}px') && appJs.includes('Bungkus baris ${editorState.wrap'));
      check('microcopy v0.16.6: status, placeholder, singkatan konsisten', appJs.includes("'Pemasangan gagal'") && appJs.includes("'Hanya dipantau'") && appJs.includes("'Dikelola KeiNode'") && appJs.includes("'Bisa dipasang'") && appJs.includes("'Belum dijalankan'") && appJs.includes('Tidak ada folder berisi foto') && appJs.includes("'tanpa batas waktu'") && html.includes('placeholder="Contoh: webku"') && html.includes('placeholder="Tanpa batas"') && html.includes('placeholder="Kosongkan untuk otomatis"') && html.includes('minimal 8 karakter') && html.includes('Maksimal 5 backup'));
      check('microcopy v0.16.6: Bantuan ringkas dan kalimat kunci konsisten', html.includes('Status Wake Lock berdasarkan aksi terakhir karena Android tidak menyediakan status sebenarnya.') && html.includes('Simpan hingga 50 catatan teks dan salin dari perangkat lain yang sudah masuk ke KeiNode yang sama.') && html.includes('Titik yang tidak terbaca dikosongkan pada grafik.') && html.includes('Ikon: Font Awesome Free 6.5.2 (CC BY 4.0).') && html.includes('<strong>Pintasan editor:</strong>') && html.includes('<strong>Batas dan konflik:</strong>') && html.includes('512 KB') && html.includes('200 KB') && html.includes('6.000 baris'));
      {
        const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
        const procSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'processes.js'), 'utf8');
        const catalogSrc = fs.readFileSync(path.join(__dirname, '..', 'apps', 'catalog.json'), 'utf8');
        check('microcopy v0.16.6: log insiden lokal, tag konsol, katalog jujur', serverSrc.includes("when.toLocaleString('id-ID')") && procSrc.includes('[Pasang] Selesai (kode 0)') && procSrc.includes('[Watchdog] Menyerah') && procSrc.includes('[Batas RAM lunak] Pemakaian') && catalogSrc.includes('memeriksa checksum-nya') && catalogSrc.includes('pemasangan dan pengelolaannya manual di luar KeiNode'));
      }
      // --- v0.17.0: pratinjau HTML di editor kode ---
      check('pratinjau v0.17.0: tombol Pratinjau/Muat ulang + iframe + catatan jujur di HTML', ['editorPreviewToggle', 'editorPreviewReload', 'editorPreviewWrap', 'editorPreviewFrame'].every((id) => html.includes('id="' + id + '"')) && html.includes('data-fa="eye"') && html.includes('> Pratinjau</button>') && html.includes('Muat ulang') && html.includes('title="Pratinjau HTML"') && html.includes('berkas relatif (mis. style.css, gambar lokal) tidak termuat — pakai Hosting untuk situs lengkap.'));
      check('pratinjau v0.17.0: sandbox persis allow-scripts, tanpa izin berbahaya', html.includes('sandbox="allow-scripts"') && !html.includes('allow-same-origin') && !appJs.includes('allow-same-origin') && !html.includes('allow-top-navigation') && !appJs.includes('allow-top-navigation') && !html.includes('allow-forms') && !appJs.includes('allow-forms') && html.includes('referrerpolicy="no-referrer"'));
      check('pratinjau v0.17.0: render srcdoc dari isi editor saat ini, bukan innerHTML', appJs.includes("$('editorPreviewFrame').srcdoc = $('editorText').value") && appJs.includes('function renderEditorPreview(') && appJs.includes('function setEditorPreview(') && !appJs.includes("editorPreviewFrame').innerHTML") && !appJs.includes('editorPreviewWrap\').innerHTML'));
      check('pratinjau v0.17.0: hanya HTML, reset saat ganti/tutup berkas, kontrol kode nonaktif', appJs.includes("editorState.lang === 'html'") && appJs.includes('function isEditorHtml(') && appJs.includes('function resetEditorPreview(') && appJs.includes('preview: false') && appJs.includes("$('editorFindToggle').disabled = on") && appJs.includes("$('editorWrapToggle').disabled = on") && appJs.includes("$('editorFontMinus').disabled = on") && appJs.includes("faIcon(on ? 'code' : 'eye'") && appJs.includes("' Kode' : ' Pratinjau'") && appJs.includes('aria-pressed'));
      check('pratinjau v0.17.0: CSS area sama + layar penuh mengisi sisa, Bantuan + ikon + versi', css.includes('.editor-preview-wrap{display:flex;flex-direction:column;gap:var(--sp-2);height:60dvh;min-height:340px;max-height:720px') && css.includes('.editor-preview-frame{flex:1 1 auto;width:100%;min-height:0') && css.includes('.editor-card:fullscreen .editor-preview-wrap{flex:1 1 auto;height:auto;min-height:0;max-height:none}') && html.includes('<strong>Pratinjau HTML:</strong>') && html.includes('tidak dapat mengakses sesi atau API KeiNode') && fs.readFileSync(path.join(__dirname, '..', 'public', 'fa-icons.js'), 'utf8').includes('"eye":') && fs.readFileSync(path.join(__dirname, '..', 'public', 'fa-icons.js'), 'utf8').includes('"code":') && require('../package.json').version === '0.47.1');
      // --- v0.18.0: pratinjau Markdown + gambar/PDF ---
      check('pratinjau v0.18.0: Markdown ikut tombol Pratinjau, wadah + catatan sendiri', html.includes('id="editorMarkdownPreview"') && html.includes('id="editorPreviewNote"') && appJs.includes('function isEditorMarkdown(') && appJs.includes("editorState.lang === 'markdown'") && appJs.includes('function isEditorPreviewable(') && appJs.includes('tautan atau gambar relatif mungkin tidak termuat') && html.includes('<strong>Pratinjau Markdown:</strong>'));
      check('pratinjau v0.18.0: renderer Markdown escape HTML mentah + saring URL berbahaya', appJs.includes('function renderMarkdown(') && appJs.includes('function renderMarkdownInline(') && appJs.includes('function mdSafeUrl(') && appJs.includes('/^https?:/i') && appJs.includes('/^mailto:/i') && appJs.includes('/^[a-z][a-z0-9+.-]*:/i') && appJs.includes('/^[/\\\\][/\\\\]/.test(u)') && appJs.includes('esc(text.slice(last, m.index))') && appJs.includes("esc(buf.join('\\n'))") && appJs.includes('rel="noopener noreferrer"') && !appJs.includes('renderMarkdown($(\'editorText\').value).replace'));
      check('pratinjau v0.18.0: renderer Markdown judul/daftar/tabel/kutipan/pagar kode', appJs.includes('function renderMarkdownList(') && appJs.includes('function mdSplitTableRow(') && appJs.includes("'<blockquote>'") && appJs.includes("'<hr>'") && appJs.includes("'<pre><code>'") && appJs.includes("'<table><thead><tr>'") && css.includes('.editor-markdown-preview{flex:1 1 auto;min-height:0;overflow:auto'));
      check('pratinjau v0.18.0: panel gambar/PDF + aksi baris + Edit khusus SVG/teks', ['filePreviewCard', 'filePreviewName', 'filePreviewMeta', 'filePreviewDownload', 'filePreviewClose', 'filePreviewImage', 'filePreviewPdf', 'filePreviewNote'].every((id) => html.includes('id="' + id + '"')) && appJs.includes('function filePreviewKind(') && appJs.includes('function openFilePreview(') && appJs.includes('function closeFilePreview(') && appJs.includes("data-act=\"preview\"") && appJs.includes("ext === 'svg'") && appJs.includes('naturalWidth') && html.includes('<strong>Pratinjau gambar dan PDF:</strong>') && css.includes('.file-preview-pdf{width:100%;height:70dvh'));
      {
        fs.writeFileSync(path.join(rootDir, 'pratinjau.pdf'), '%PDF-1.4\n%tes\n');
        fs.writeFileSync(path.join(rootDir, 'pratinjau.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        fs.writeFileSync(path.join(rootDir, 'pratinjau.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        const pdfRes = await fetch(BASE + '/api/files/preview?path=pratinjau.pdf', { headers: { Cookie: cookie } });
        const pdfText = await pdfRes.text();
        check('pratinjau v0.18.0: endpoint PDF inline + MIME + SAMEORIGIN + nosniff', pdfRes.status === 200 && pdfText.startsWith('%PDF') && (pdfRes.headers.get('content-type') || '').includes('application/pdf') && (pdfRes.headers.get('content-disposition') || '').startsWith('inline;') && pdfRes.headers.get('x-frame-options') === 'SAMEORIGIN' && pdfRes.headers.get('x-content-type-options') === 'nosniff');
        const pngRes = await fetch(BASE + '/api/files/preview?path=pratinjau.png', { headers: { Cookie: cookie } });
        await pngRes.arrayBuffer();
        const svgRes = await fetch(BASE + '/api/files/preview?path=pratinjau.svg', { headers: { Cookie: cookie } });
        await svgRes.text();
        check('pratinjau v0.18.0: endpoint gambar MIME benar + SVG CSP sandbox', pngRes.status === 200 && (pngRes.headers.get('content-type') || '').includes('image/png') && svgRes.status === 200 && (svgRes.headers.get('content-type') || '').includes('image/svg+xml') && (svgRes.headers.get('content-security-policy') || '').includes('sandbox'));
        const noAuthRes = await fetch(BASE + '/api/files/preview?path=pratinjau.pdf');
        await noAuthRes.text();
        const txtRes = await fetch(BASE + '/api/files/preview?path=hello.txt', { headers: { Cookie: cookie } });
        await txtRes.text();
        const jailRes = await fetch(BASE + '/api/files/preview?path=' + encodeURIComponent('../pratinjau.pdf'), { headers: { Cookie: cookie } });
        await jailRes.text();
        check('pratinjau v0.18.0: endpoint wajib login, jenis lain + kabur jail ditolak', noAuthRes.status === 401 && txtRes.status === 400 && jailRes.status === 400, `noAuth=${noAuthRes.status} txt=${txtRes.status} jail=${jailRes.status}`);
        const bigPdf = path.join(rootDir, 'besar.pdf');
        const bigPng = path.join(rootDir, 'besar.png');
        fs.writeFileSync(bigPdf, '%PDF'); fs.truncateSync(bigPdf, 25 * 1024 * 1024 + 1);
        fs.writeFileSync(bigPng, 'x'); fs.truncateSync(bigPng, 10 * 1024 * 1024 + 1);
        const bigPdfRes = await fetch(BASE + '/api/files/preview?path=besar.pdf', { headers: { Cookie: cookie } });
        await bigPdfRes.text();
        const bigPngRes = await fetch(BASE + '/api/files/preview?path=besar.png', { headers: { Cookie: cookie } });
        await bigPngRes.text();
        check('pratinjau v0.18.0: batas ukuran PDF 25 MB + gambar 10 MB ditolak 413', bigPdfRes.status === 413 && bigPngRes.status === 413 && appJs.includes('FILE_PREVIEW_PDF_MAX = 25 * 1024 * 1024') && appJs.includes('FILE_PREVIEW_IMAGE_MAX = 10 * 1024 * 1024'));
      }
      // --- v0.11.3: koreksi v0.11.2 — terminal besar 68dvh, bantuan tetap lipat ---
      check('terminal v0.11.3: bantuan panel lipat + TERTUTUP secara default (teks tetap ada, di dalam #termHelp)', html.includes('id="termHelpToggle"') && html.includes('id="termHelp" class="term-help hidden"') && html.indexOf('Ketuk terminal untuk membuka keyboard') > html.indexOf('id="termHelp"'));
      check('terminal v0.11.3: .term-screen tinggi 68dvh + lantai 340px, aturan flex on-terminal hilang', css.includes('height:68dvh') && css.includes('min-height:340px') && css.includes('.term-meta') && css.includes('.term-help') && !css.includes('body.on-terminal{') && !css.includes('height:min(50dvh,440px)'));
      check('terminal v0.11.3: app.js tanpa toggle on-terminal, handler Bantuan tetap ada', !appJs.includes('on-terminal') && appJs.includes('termHelpToggle'));
      // --- v0.8.0: xterm.js vendored lokal untuk terminal ---
      check('xterm: index.html mereferensikan aset vendor lokal', html.includes('vendor/xterm.min.js') && html.includes('vendor/addon-fit.min.js') && html.includes('vendor/xterm.min.css'));
      check('xterm: renderer lama hilang (tidak ada termOut/termInput)', !html.includes('termOut') && !html.includes('termInput') && !appJs.includes('termAppend'));
      const xres = await fetch(BASE + '/vendor/xterm.min.js');
      const xjs = await xres.text();
      check('xterm: vendor/xterm.min.js tersaji + memuat Terminal', xres.status === 200 && xjs.includes('Terminal') && xjs.includes('xterm'), 'status=' + xres.status + ' len=' + xjs.length);
      const fres2 = await fetch(BASE + '/vendor/addon-fit.min.js');
      const fjs = await fres2.text();
      check('xterm: vendor/addon-fit.min.js tersaji + memuat FitAddon', fres2.status === 200 && fjs.includes('FitAddon'), 'status=' + fres2.status);
      const cres = await fetch(BASE + '/vendor/xterm.min.css');
      const ccss = await cres.text();
      check('xterm: vendor/xterm.min.css tersaji + memuat .xterm', cres.status === 200 && ccss.includes('.xterm'), 'status=' + cres.status);
    }

    // --- v0.10.0: Link Berbagi per file ---
    r = await req('POST', '/api/shares', { path: 'hello.txt', ttlHours: 24 });
    check('shares: buat link -> token 32 hex + url /s/', r.status === 201 && /^[0-9a-f]{32}$/.test(r.data.token || '') && r.data.url === '/s/' + r.data.token && r.data.status === 'aktif', JSON.stringify(r).slice(0, 200));
    const shareToken = r.data.token;
    {
      const pres = await fetch(BASE + '/s/' + shareToken); // TANPA cookie — rute publik
      const ptext = await pres.text();
      check('shares v0.30.0: GET publik = halaman unduh (nama+ukuran+tombol, tanpa isi berkas)',
        pres.status === 200 && ptext.includes('hello.txt') && ptext.includes('Unduh Berkas')
        && ptext.includes('/download') && !ptext.includes('halo keinode')
        && (pres.headers.get('content-security-policy') || '').includes("default-src 'none'"),
        'status=' + pres.status);
      const dl = await fetch(BASE + '/s/' + shareToken + '/download');
      const dlText = await dl.text();
      check('shares v0.30.0: /download publik -> isi berkas benar', dl.status === 200 && dlText.includes('halo keinode'), 'status=' + dl.status);
    }
    r = await req('GET', '/api/shares');
    const sh1 = (Array.isArray(r.data) ? r.data : []).find((x) => x.token === shareToken);
    check('shares: unduhan publik tercatat (downloads=1, status aktif)', !!sh1 && sh1.downloads === 1 && sh1.status === 'aktif', JSON.stringify(sh1 || {}));
    r = await req('POST', '/api/shares', { path: 'hello.txt', maxDownloads: 1 });
    const onceToken = r.data.token;
    {
      const land1 = await fetch(BASE + '/s/' + onceToken);
      await land1.text();
      const g1 = await fetch(BASE + '/s/' + onceToken + '/download');
      await g1.text();
      const g2 = await fetch(BASE + '/s/' + onceToken + '/download');
      await g2.text();
      const land2 = await fetch(BASE + '/s/' + onceToken);
      await land2.text();
      check('shares v0.30.0: halaman unduh tidak membakar kuota, maxDownloads=1 -> unduhan kedua + halaman 404',
        land1.status === 200 && g1.status === 200 && g2.status === 404 && land2.status === 404,
        `land1=${land1.status} g1=${g1.status} g2=${g2.status} land2=${land2.status}`);
    }
    r = await req('POST', '/api/shares', { path: 'hello.txt', ttlHours: 0 });
    const expToken = r.data.token;
    {
      const g = await fetch(BASE + '/s/' + expToken);
      await g.text();
      const l = await req('GET', '/api/shares');
      const es = (Array.isArray(l.data) ? l.data : []).find((x) => x.token === expToken);
      check('shares: ttlHours=0 -> langsung kedaluwarsa (GET publik 404 + status)', g.status === 404 && !!es && es.status === 'kedaluwarsa', 'status=' + g.status);
    }
    r = await req('POST', '/api/shares', { path: 'hello.txt' });
    const revToken = r.data.token;
    r = await req('DELETE', '/api/shares/' + revToken);
    {
      const g = await fetch(BASE + '/s/' + revToken);
      await g.text();
      const l = await req('GET', '/api/shares');
      const rs = (Array.isArray(l.data) ? l.data : []).find((x) => x.token === revToken);
      check('shares: dicabut -> GET publik 404 + status dicabut', r.status === 200 && g.status === 404 && !!rs && rs.status === 'dicabut', 'status=' + g.status);
    }
    r = await req('POST', '/api/shares', { path: 'docs' });
    check('shares: folder ditolak 400 (saran ZIP)', r.status === 400, 'status=' + r.status);
    r = await req('POST', '/api/shares', { path: '../config/auth.json' });
    check('shares: path traversal keluar jail ditolak 400', r.status === 400, 'status=' + r.status);

    // --- v0.10.0: Backup lengkap, restore, jadwal backup otomatis ---
    r = await req('GET', '/api/backup/list');
    check('backup: list -> {backups: array, schedule: off}', r.status === 200 && Array.isArray(r.data.backups) && r.data.schedule === 'off', JSON.stringify(r.data).slice(0, 160));
    r = await req('POST', '/api/backup/schedule', { schedule: 'daily' });
    const settingsRaw2 = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
    check('backup: jadwal daily tersimpan (respons + settings.json, lanMode tetap ada)', r.status === 200 && r.data.backupSchedule === 'daily' && settingsRaw2.backupSchedule === 'daily' && typeof settingsRaw2.lanMode === 'boolean', JSON.stringify(settingsRaw2));
    r = await req('POST', '/api/backup/schedule', { schedule: 'kadang-kadang' });
    check('backup: jadwal tidak dikenal ditolak 400', r.status === 400, 'status=' + r.status);
    r = await req('POST', '/api/backup/schedule', { schedule: 'off' });
    check('backup: jadwal dimatikan lagi', r.status === 200 && r.data.backupSchedule === 'off');
    {
      // Unit lib/backup: retensi 7 + resolveBackupFile anti-traversal.
      const { createBackup } = require('../lib/backup');
      const bDir = path.join(tmp, 'bk-unit');
      const bk = createBackup({ configDir: path.join(bDir, 'config'), dataDir: path.join(bDir, 'data'), version: 'tes' });
      fs.mkdirSync(path.join(bDir, 'data', 'backups'), { recursive: true });
      for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(bDir, 'data', 'backups', `keinode-backup-2026010${i}-000000.zip`), 'dummy');
      bk.runAutoBackup();
      check('backup: backup otomatis + retensi menjaga 7 terbaru', bk.listBackups().length === 7, 'count=' + bk.listBackups().length);
      let travOk = false;
      try { bk.resolveBackupFile('../auth.json'); } catch { travOk = true; }
      check('backup: download-file nama traversal ditolak', travOk);
    }
    let backupBuf = null;
    {
      const bres = await fetch(BASE + '/api/backup/download', { headers: { Cookie: cookie } });
      backupBuf = Buffer.from(await bres.arrayBuffer());
      check('backup: download -> 200 + ZIP (PK) berisi manifest & config/auth.json', bres.status === 200 && backupBuf[0] === 0x50 && backupBuf[1] === 0x4b && backupBuf.includes('keinode-backup.json') && backupBuf.includes('config/auth.json'), 'status=' + bres.status + ' len=' + backupBuf.length);
      const { readZip } = require('../lib/zipread');
      const entries = readZip(backupBuf);
      const man = JSON.parse(entries.find((e) => e.name === 'keinode-backup.json').data.toString('utf8'));
      check('backup: manifest app=KeiNode + contents memuat data/notes.json', man.app === 'KeiNode' && Array.isArray(man.contents) && man.contents.includes('data/notes.json'), JSON.stringify(man).slice(0, 160));
    }
    {
      // Round-trip restore: A masuk backup, B dibuat sesudahnya, restore
      // harus mengembalikan A dan membuang B.
      await req('POST', '/api/notes', { text: 'penanda-backup-A' });
      const bres = await fetch(BASE + '/api/backup/download', { headers: { Cookie: cookie } });
      const bufA = Buffer.from(await bres.arrayBuffer());
      await req('POST', '/api/notes', { text: 'penanda-backup-B' });
      // v0.32.0 temuan 6: pratinjau dulu, restore tanpa/salah password
      // pemilik ditolak, password benar baru menerapkan.
      const pres = await fetch(BASE + '/api/backup/restore/preview', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip' }, body: bufA });
      const pdata = await pres.json().catch(() => ({}));
      check('backup v0.32.0: pratinjau restore memuat akun pemilik + hitungan config/data tanpa hash',
        pres.status === 200 && pdata.ok === true && pdata.ownerUsername === 'keika'
        && pdata.configFiles > 0 && pdata.dataFiles > 0 && Array.isArray(pdata.entries)
        && !JSON.stringify(pdata).includes('"hash"') && !JSON.stringify(pdata).includes('"salt"'),
        'status=' + pres.status + ' ' + JSON.stringify(pdata).slice(0, 200));
      const noPw = await fetch(BASE + '/api/backup/restore', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip' }, body: bufA });
      await noPw.text();
      const wrongPw = await fetch(BASE + '/api/backup/restore', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip', 'X-KeiNode-Owner-Password': encodeURIComponent('bukan-password-pemilik') }, body: bufA });
      await wrongPw.text();
      check('backup v0.32.0: restore tanpa password 401 + password salah ditolak, data belum berubah',
        noPw.status === 401 && wrongPw.status === 400, 'noPw=' + noPw.status + ' wrongPw=' + wrongPw.status);
      const rres = await fetch(BASE + '/api/backup/restore', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip', 'X-KeiNode-Owner-Password': encodeURIComponent('password-tes-kuat') }, body: bufA });
      const rdata = await rres.json().catch(() => ({}));
      check('backup: restore -> 200 ok + restartRequired', rres.status === 200 && rdata.ok === true && rdata.restartRequired === true, 'status=' + rres.status + ' ' + JSON.stringify(rdata).slice(0, 160));
      const gn = await req('GET', '/api/notes');
      const texts = (Array.isArray(gn.data) ? gn.data : []).map((n) => n.text);
      check('backup: sesudah restore catatan kembali ke isi backup (A ada, B hilang)', texts.includes('penanda-backup-A') && !texts.includes('penanda-backup-B'), JSON.stringify(texts));
      check('backup: snapshot pre-restore dibuat di data/', fs.readdirSync(dataDir).some((n) => n.startsWith('pre-restore-')));
    }
    {
      const { createZip } = require('../lib/zip');
      // Penulis ZIP kini menolak nama traversal (temuan 47), jadi
      // fixture zip-slip dibuat dengan menambal byte nama entri
      // sah 'xx/evil.txt' (panjang sama) menjadi '../evil.txt'.
      const evilBuf = createZip([
        { name: 'keinode-backup.json', data: Buffer.from(JSON.stringify({ app: 'KeiNode', version: 'x', createdAt: new Date().toISOString(), contents: [] })) },
        { name: 'xx/evil.txt', data: Buffer.from('jahat') },
      ]);
      const evil = Buffer.from(evilBuf.toString('latin1').split('xx/evil.txt').join('../evil.txt'), 'latin1');
      const eres = await fetch(BASE + '/api/backup/restore', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip', 'X-KeiNode-Owner-Password': encodeURIComponent('password-tes-kuat') }, body: evil });
      await eres.text();
      check('backup: entri zip-slip ditolak 400 + file jahat tidak tertulis', eres.status === 400 && !fs.existsSync(path.join(tmp, 'evil.txt')), 'status=' + eres.status);
    }

    // --- Ganti password (v0.2.0) ---
    r = await req('POST', '/api/change-password', { currentPassword: 'bukan-password-nya', newPassword: 'password-baru-kuat' });
    check('ganti password: password lama salah ditolak', r.status === 400, JSON.stringify(r));
    r = await req('POST', '/api/change-password', { currentPassword: 'password-tes-kuat', newPassword: 'password-baru-kuat' });
    check('ganti password: berhasil', r.status === 200 && r.data.ok === true, JSON.stringify(r));
    r = await req('POST', '/api/login', { username: 'keika', password: 'password-tes-kuat' });
    check('login password lama ditolak setelah ganti', r.status === 400);
    r = await req('POST', '/api/login', { username: 'keika', password: 'password-baru-kuat' });
    check('login password baru berhasil', r.status === 200 && r.data.ok === true);

    // --- Terminal WebSocket (v0.2.0) ---
    const noAuth = await wsConnect(false);
    check('WS tanpa auth ditolak 401', noAuth.status === 401, 'status=' + noAuth.status);
    if (noAuth.socket) noAuth.socket.destroy();

    // --- v0.11.4 (audit #7): gerbang Origin di upgrade WebSocket ---
    const badOriginWs = await wsConnect(true, 'http://situs-jahat.example');
    check('WS: upgrade dengan Origin beda host ditolak 403', badOriginWs.status === 403, 'status=' + badOriginWs.status);
    if (badOriginWs.socket) badOriginWs.socket.destroy();
    const goodOriginWs = await wsConnect(true, `http://127.0.0.1:${PORT}`);
    check('WS: upgrade dengan Origin == Host tersambung (101)', goodOriginWs.status === 101 && !!goodOriginWs.socket, 'status=' + goodOriginWs.status);
    if (goodOriginWs.socket) goodOriginWs.socket.destroy();

    const authed = await wsConnect(true);
    check('WS dengan auth tersambung (101)', authed.status === 101 && !!authed.socket, 'status=' + authed.status);
    if (authed.socket) {
      const col = wsCollector(authed.socket);
      await waitFor(() => col.text.length > 0, 5000, 100); // prompt shell siap
      wsSendText(authed.socket, 'echo KEINODE-WS-OK\n');
      let ok = false;
      for (let i = 0; i < 40 && !ok; i++) { if (col.text.includes('KEINODE-WS-OK')) ok = true; else await sleep(200); }
      check('WS terminal: echo KEINODE-WS-OK kembali', ok, JSON.stringify(col.text.slice(-300)));
      // v0.8.0: pesan kontrol resize JSON tidak boleh merusak sesi —
      // setelah resize, input biasa harus tetap sampai ke shell.
      wsSendText(authed.socket, JSON.stringify({ type: 'resize', cols: 100, rows: 40 }));
      wsSendText(authed.socket, 'echo KEINODE-RESIZE-OK\n');
      let ok2 = false;
      for (let i = 0; i < 40 && !ok2; i++) { if (col.text.includes('KEINODE-RESIZE-OK')) ok2 = true; else await sleep(200); }
      check('WS terminal: resize JSON diterima, echo tetap jalan sesudahnya', ok2, JSON.stringify(col.text.slice(-300)));
      // Input mentah yang diawali '{' (bukan JSON kontrol) tetap diteruskan ke shell.
      wsSendText(authed.socket, 'echo {bukan-json}\n');
      let ok3 = false;
      for (let i = 0; i < 40 && !ok3; i++) { if (col.text.includes('{bukan-json}')) ok3 = true; else await sleep(200); }
      check('WS terminal: input diawali { non-JSON tetap sampai ke shell', ok3, JSON.stringify(col.text.slice(-300)));
      authed.socket.destroy();
    } else {
      check('WS terminal: echo KEINODE-WS-OK kembali', false, 'tidak ada socket');
    }

    // --- v0.12.0 + v0.12.2: Hosting (cPanel mini situs statis) ---
    // v0.12.2 — ISOLASI TES. Suite ini juga dijalankan di HP pemilik, di
    // mana instans KeiNode PRODUKSI sedang melayani situs asli pemilik
    // (mis. "mycheck") di port 8100. Versi lama mengarahkan cek HTTP ke
    // port hasil alokasi otomatis (8100 di store tes yang kosong) —
    // jawaban yang datang justru dari site-server ASLI pemilik, bukan
    // fixture (index 108.916 byte; MIME, Content-Length & cek port-tutup
    // ikut salah nilai). Sekarang kondisi itu direproduksi & diisolasi:
    //  - snapshot store diambil di awal blok; situs yang sudah ada
    //    tidak boleh berubah / terhapus oleh cek apa pun di blok ini;
    //  - situs dummy "pemilik" ditanam di port 8100 DAN listener-nya
    //    dinyalakan (konten asing, tanpa marker) — tiruan situs asli;
    //  - semua cek perilaku HTTP memakai situs uji berport kustom
    //    khusus (18900–18919, diprobe bebas dulu) yang index-nya
    //    memuat MARKER acak unik per run — server asing tidak bisa
    //    menghasilkan lulus palsu maupun kegagalan membingungkan;
    //  - cek alokasi otomatis hanya menegaskan rentang + keunikan,
    //    tidak pernah mengasumsikan nilai port tertentu.
    {
      // Permintaan HTTP mentah (path dikirim apa adanya, tanpa normalisasi
      // URL oleh fetch) — untuk uji traversal terenkode ke site-server.
      const rawHttp = (port, p, method = 'GET') => new Promise((resolve) => {
        const rq = http.request({ host: '127.0.0.1', port, path: p, method }, (res) => {
          let body = '';
          res.on('data', (d) => { body += d; });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        rq.on('error', () => resolve({ status: 0, headers: {}, body: '' }));
        rq.end();
      });
      // Port benar-benar bebas? (coba listen sesaat lalu tutup)
      const portFree = (port) => new Promise((resolve) => {
        const srv = net.createServer();
        srv.once('error', () => resolve(false));
        srv.once('listening', () => srv.close(() => resolve(true)));
        srv.listen(port, '127.0.0.1');
      });
      // Isi URL sebagai teks ('' bila koneksi ditolak)
      const fetchBody = async (url) => {
        try { const rr = await fetch(url); return await rr.text(); } catch { return ''; }
      };

      const noAuthSites = await fetch(BASE + '/api/sites');
      await noAuthSites.text();
      check('sites: API tanpa login ditolak 401', noAuthSites.status === 401, 'status=' + noAuthSites.status);

      // Snapshot store SEBELUM blok ini membuat apa pun — situs yang
      // sudah ada (di harness: kosong) adalah milik "pemilik" dan
      // tidak boleh berubah oleh blok ini.
      r = await req('GET', '/api/sites');
      const preSites = r.status === 200 && Array.isArray(r.data) ? r.data : [];
      const preIds = preSites.map((s) => s.id).sort();
      // Marker acak unik per run untuk fixture situs uji (didefinisikan
      // di awal — cek "server asing" di bawah ikut memakainya).
      const marker = 'KEINODE-TEST-' + crypto.randomBytes(6).toString('hex');
      const INDEX_UJI = `<h1>Halo Situs Uji</h1>\n<!-- ${marker} -->\n`;

      // --- Reproduksi kondisi HP: situs "pemilik" hidup di port 8100 ---
      // Bila store sudah punya situs di 8100, situs itulah yang dianggap
      // milik pemilik (tidak disentuh sama sekali); selain itu tanam
      // dummy lewat API + nyalakan listener-nya.
      let dummy = preSites.find((s) => s.port === 8100) || null;
      let dummySeeded = false;
      if (!dummy) {
        fs.mkdirSync(path.join(rootDir, 'situs-dummy'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'situs-dummy', 'index.html'), '<h1>Situs Asli Pemilik</h1>');
        r = await req('POST', '/api/sites', { name: 'Situs Dummy Pemilik', path: 'situs-dummy', port: 8100 });
        check('sites v0.12.2: dummy pemilik ditanam di port 8100', r.status === 201 && r.data.port === 8100, JSON.stringify(r).slice(0, 200));
        dummy = r.data;
        dummySeeded = true;
        // Nyalakan listener dummy. Di mesin yang 8100-nya SUDAH diduduki
        // server asing (HP: instans produksi), proses dummy gagal bind
        // dan mati — hasil akhir yang sama-sama sah untuk reproduksi
        // ini. Yang ditegaskan: 8100 menjawab konten NON-fixture.
        await req('POST', `/api/sites/${dummy.id}/start`);
        let foreignBody = '';
        for (let i = 0; i < 25 && !foreignBody; i++) {
          const b = await fetchBody('http://127.0.0.1:8100/');
          if (b) foreignBody = b; else await sleep(200);
        }
        check('sites v0.12.2: port 8100 diduduki server asing (konten non-fixture)', foreignBody !== '' && !foreignBody.includes(marker), foreignBody.slice(0, 60));
      }
      const dummyId = dummy ? dummy.id : null;

      // --- Fixture situs-situs tes ---
      fs.mkdirSync(path.join(rootDir, 'situs-a'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-a', 'index.html'), '<h1>Halo Situs A</h1>');
      fs.mkdirSync(path.join(rootDir, 'situs-b'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-b', 'index.html'), '<h1>Situs B</h1>');
      // Fixture situs uji HTTP memakai marker yang didefinisikan di
      // awal blok — hanya site-server fixture yang bisa menjawabnya.
      fs.mkdirSync(path.join(rootDir, 'situs-uji'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-uji', 'index.html'), INDEX_UJI);
      fs.writeFileSync(path.join(rootDir, 'situs-uji', 'gaya.css'), 'body{color:red}');
      // v0.32.0 temuan 4: dotfile secret + .well-known sah + symlink polos ke .env.
      fs.writeFileSync(path.join(rootDir, 'situs-uji', '.env'), 'SECRET=JANGAN-BOCOR');
      fs.mkdirSync(path.join(rootDir, 'situs-uji', '.git'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-uji', '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
      fs.mkdirSync(path.join(rootDir, 'situs-uji', '.well-known'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-uji', '.well-known', 'security.txt'), 'Contact: mailto:uji@example.com\n');
      try { fs.symlinkSync(path.join(rootDir, 'situs-uji', '.env'), path.join(rootDir, 'situs-uji', 'env-link.txt')); } catch { /* abaikan */ }
      try { fs.symlinkSync(path.join(rootDir, 'hello.txt'), path.join(rootDir, 'situs-uji', 'tautan.txt')); } catch { /* platform tanpa symlink — cek terkait dilewati */ }

      // --- Alokasi otomatis: rentang + keunikan saja (v0.12.2) ---
      // Tidak ada asumsi nilai: di store yang sudah berisi situs
      // pemilik/dummy, port pertama yang bebas memang bukan 8100.
      r = await req('POST', '/api/sites', { name: 'Situs A', path: 'situs-a' });
      check('sites: buat situs A -> 201 + port otomatis 8100-8199 + status stopped', r.status === 201 && r.data.port >= 8100 && r.data.port <= 8199 && r.data.status === 'stopped' && r.data.root === 'situs-a', JSON.stringify(r).slice(0, 220));
      const siteA = r.data;
      check('sites v0.12.2: port otomatis A tidak menabrak situs lama/dummy', !!siteA && siteA.port !== 8100 && !preSites.some((s) => s.port === siteA.port), 'port=' + (siteA && siteA.port));
      r = await req('POST', '/api/sites', { name: 'situs a', path: 'situs-b' });
      check('sites: nama duplikat (beda kapital) ditolak 400', r.status === 400, 'status=' + r.status);
      r = await req('POST', '/api/sites', { name: 'Kabur', path: '../' });
      check('sites: folder di luar jail ditolak 400', r.status === 400, 'status=' + r.status);
      r = await req('POST', '/api/sites', { name: 'Berkas', path: 'hello.txt' });
      check('sites: root berupa file ditolak 400', r.status === 400, 'status=' + r.status);
      r = await req('POST', '/api/sites', { name: 'Hantu', path: 'folder-tidak-ada' });
      check('sites: folder tidak ada ditolak 400', r.status === 400, 'status=' + r.status);
      r = await req('POST', '/api/sites', { name: 'Situs B', path: 'situs-b' });
      check('sites: buat situs B -> port unik (beda dari A & dummy)', r.status === 201 && r.data.port !== siteA.port && r.data.port !== 8100, JSON.stringify(r).slice(0, 200));
      const siteB = r.data;
      r = await req('GET', '/api/sites');
      const allPorts = (Array.isArray(r.data) ? r.data : []).map((s) => s.port);
      check('sites v0.12.2: semua port di store unik satu sama lain', new Set(allPorts).size === allPorts.length, allPorts.join(','));

      // --- Situs uji HTTP di port kustom khusus (v0.12.2) ---
      let testPort = 0;
      for (let p = 18900; p <= 18919 && !testPort; p++) { if (await portFree(p)) testPort = p; }
      check('sites v0.12.2: port uji bebas ditemukan di rentang 18900-18919', testPort > 0, 'testPort=' + testPort);
      r = await req('POST', '/api/sites', { name: 'Situs Uji', path: 'situs-uji', port: testPort });
      check('sites v0.12.2: situs uji dibuat tepat di port kustomnya', r.status === 201 && r.data.port === testPort, JSON.stringify(r).slice(0, 200));
      const siteU = r.data;
      check('sites v0.12.2: port uji ditegaskan bebas sebelum start', testPort > 0 && (await portFree(testPort)));
      r = await req('POST', `/api/sites/${siteU.id}/start`);
      check('sites: start situs uji -> running + pid + proses hosting-* terdaftar', r.status === 200 && r.data.status === 'running' && !!r.data.pid && r.data.processName === 'hosting-' + siteU.id, JSON.stringify(r.data).slice(0, 220));
      const SB = `http://127.0.0.1:${testPort}`;
      // Poll sampai MARKER fixture yang menjawab — bukti yang melayani
      // adalah site-server fixture sendiri, bukan server asing.
      let idxBody = '';
      let idxCache = '';
      for (let i = 0; i < 25 && !idxBody.includes(marker); i++) {
        try {
          const rr = await fetch(SB + '/');
          if (rr.status === 200) { idxBody = await rr.text(); idxCache = rr.headers.get('cache-control') || ''; }
        } catch { /* belum naik */ }
        if (!idxBody.includes(marker)) await sleep(200);
      }
      check('site-server: GET / melayani index fixture (marker unik) + Cache-Control no-cache', idxBody.includes(marker) && idxCache.includes('no-cache'), idxBody.slice(0, 90) + ' | ' + idxCache);
      const cssRes = await fetch(SB + '/gaya.css');
      const cssType = cssRes.headers.get('content-type') || '';
      const cssCache = cssRes.headers.get('cache-control') || '';
      const cssBody = await cssRes.text();
      check('site-server: MIME .css text/css + cache aset 1 jam + isi fixture persis', cssRes.status === 200 && cssType.includes('text/css') && cssCache.includes('max-age=3600') && cssBody === 'body{color:red}', cssType + ' | ' + cssCache + ' | ' + cssBody.slice(0, 40));
      const trav = await rawHttp(testPort, '/..%2fhello.txt');
      check('site-server: traversal terenkode ke luar root situs -> 404', trav.status === 404, 'status=' + trav.status + ' body=' + trav.body.slice(0, 60));
      const sym = await rawHttp(testPort, '/tautan.txt');
      check('site-server: symlink kabur dari root situs -> 404', sym.status === 404, 'status=' + sym.status);
      const dotEnv = await rawHttp(testPort, '/.env');
      const dotGit = await rawHttp(testPort, '/.git/config');
      const dotEnc = await rawHttp(testPort, '/%2eenv');
      const dotLink = await rawHttp(testPort, '/env-link.txt');
      const wellKnown = await rawHttp(testPort, '/.well-known/security.txt');
      check('site-server v0.32.0: .env/.git/config/terenkode/symlink-ke-.env 404, .well-known/security.txt 200',
        dotEnv.status === 404 && !dotEnv.body.includes('JANGAN-BOCOR')
        && dotGit.status === 404 && dotEnc.status === 404 && dotLink.status === 404
        && wellKnown.status === 200 && wellKnown.body.includes('uji@example.com'),
        `env=${dotEnv.status} git=${dotGit.status} enc=${dotEnc.status} link=${dotLink.status} wk=${wellKnown.status}`);
      const missing = await fetch(SB + '/tidak-ada.html');
      await missing.text();
      check('site-server: file tidak ada -> 404', missing.status === 404, 'status=' + missing.status);
      const postRes = await fetch(SB + '/', { method: 'POST' });
      await postRes.text();
      check('site-server: POST -> 405', postRes.status === 405, 'status=' + postRes.status);
      const headRes = await fetch(SB + '/', { method: 'HEAD' });
      const headBody = await headRes.text();
      check('site-server: HEAD -> 200 + Content-Length == ukuran fixture + body kosong', headRes.status === 200 && Number(headRes.headers.get('content-length')) === Buffer.byteLength(INDEX_UJI) && headBody === '', 'status=' + headRes.status + ' len=' + headRes.headers.get('content-length') + ' expect=' + Buffer.byteLength(INDEX_UJI));

      // Stop situs uji: port kustomnya harus benar-benar tutup, dan
      // listener dummy pemilik di 8100 TIDAK boleh ikut mati.
      r = await req('POST', `/api/sites/${siteU.id}/stop`);
      check('sites: stop situs uji -> status stopped', r.status === 200 && r.data.status === 'stopped', JSON.stringify(r.data).slice(0, 160));
      let uDown = false;
      for (let i = 0; i < 15 && !uDown; i++) {
        if ((await fetchBody(SB + '/')) === '') uDown = true; else await sleep(200);
      }
      check('sites v0.12.2: port uji tutup sesudah stop', uDown);
      const afterStop8100 = await fetchBody('http://127.0.0.1:8100/');
      check('sites v0.12.2: penghuni asing port 8100 tetap hidup sesudah situs uji stop', afterStop8100 !== '' && !afterStop8100.includes(marker), afterStop8100.slice(0, 60));
      r = await req('DELETE', `/api/sites/${siteU.id}`);
      check('sites: hapus situs uji (cleanup) -> 200 ok', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));

      // --- Situs A: start + autostart + stop + hapus (tanpa cek HTTP) ---
      r = await req('POST', `/api/sites/${siteA.id}/start`);
      check('sites: start situs A -> running + pid + proses hosting-* terdaftar', r.status === 200 && r.data.status === 'running' && !!r.data.pid && r.data.processName === 'hosting-' + siteA.id, JSON.stringify(r.data).slice(0, 220));

      // Autostart: tersimpan di store DAN sinkron ke definisi proses.
      r = await req('PUT', `/api/sites/${siteA.id}`, { autostart: true });
      check('sites: PUT autostart=true -> 200 + flag terbaca', r.status === 200 && r.data.autostart === true, JSON.stringify(r).slice(0, 160));
      const sitesRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'sites.json'), 'utf8'));
      r = await req('GET', '/api/processes');
      const hostProc = r.data.find((x) => x.name === 'hosting-' + siteA.id);
      check('sites: autostart persisten di sites.json + sinkron ke proses', sitesRaw.sites.some((s) => s.id === siteA.id && s.autostart === true) && !!hostProc && hostProc.autostart === true, JSON.stringify(hostProc || {}).slice(0, 160));

      // Stop & hapus: proses dicabut dari registry, folder TIDAK terhapus.
      r = await req('POST', `/api/sites/${siteA.id}/stop`);
      check('sites: stop situs A -> status stopped', r.status === 200 && r.data.status === 'stopped', JSON.stringify(r.data).slice(0, 160));
      r = await req('DELETE', `/api/sites/${siteA.id}`);
      check('sites: hapus situs A -> 200 ok', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));
      r = await req('GET', '/api/processes');
      check('sites: proses hosting-A tercabut dari registry sesudah hapus', !r.data.some((x) => x.name === 'hosting-' + siteA.id));
      check('sites: folder situs TIDAK ikut terhapus', fs.existsSync(path.join(rootDir, 'situs-a', 'index.html')));
      r = await req('DELETE', `/api/sites/${siteB.id}`);
      check('sites: hapus situs B (cleanup) -> 200', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));

      // --- Isolasi: cleanup hanya menyentuh situs buatan blok ini ---
      r = await req('GET', '/api/sites');
      const remaining = Array.isArray(r.data) ? r.data : [];
      const remainingIds = remaining.map((s) => s.id).sort();
      const expectIds = [...preIds, ...(dummyId ? [dummyId] : [])].sort();
      const dummyNow = remaining.find((s) => s.id === dummyId);
      check('sites v0.12.2: situs lama/dummy utuh sesudah cleanup situs tes', JSON.stringify(remainingIds) === JSON.stringify(expectIds) && (!dummy || (!!dummyNow && dummyNow.name === dummy.name && dummyNow.root === dummy.root && dummyNow.port === dummy.port)), 'remaining=' + remainingIds.join(',') + ' expect=' + expectIds.join(','));
      if (dummySeeded) {
        r = await req('DELETE', `/api/sites/${dummyId}`);
        check('sites v0.12.2: dummy pemilik dibersihkan di akhir blok', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));
        r = await req('GET', '/api/sites');
        const finalIds = (Array.isArray(r.data) ? r.data : []).map((s) => s.id).sort();
        check('sites v0.12.2: store kembali persis seperti sebelum blok Hosting', JSON.stringify(finalIds) === JSON.stringify(preIds), 'final=' + finalIds.join(',') + ' pre=' + preIds.join(','));
      }
    }

    // --- v0.12.1: Hosting — port kustom + markup kartu rapi + wiring ---
    {
      // Snapshot awal blok (v0.12.2): cleanup di akhir blok harus
      // mengembalikan store persis ke keadaan ini — bukan mengasumsikan
      // store kosong, supaya blok ini aman di mesin berisi situs asli.
      r = await req('GET', '/api/sites');
      const baseIds121 = (r.status === 200 && Array.isArray(r.data) ? r.data : []).map((s) => s.id).sort();
      fs.mkdirSync(path.join(rootDir, 'situs-c'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-c', 'index.html'), '<h1>Situs C</h1>');
      fs.mkdirSync(path.join(rootDir, 'situs-d'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'situs-d', 'index.html'), '<h1>Situs D</h1>');

      r = await req('POST', '/api/sites', { name: 'Situs C', path: 'situs-c', port: 8234 });
      check('sites v0.12.1: port kustom 8234 -> 201 + port dipakai', r.status === 201 && r.data.port === 8234, JSON.stringify(r).slice(0, 200));
      const siteC = r.data;
      r = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 8234 });
      check('sites v0.12.1: port kustom konflik (dipakai situs lain) -> 400', r.status === 400 && /sudah dipakai situs/.test(r.data.error || ''), 'status=' + r.status + ' err=' + (r.data.error || ''));
      r = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 8082 });
      const r8080 = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 8080 });
      check('sites v0.12.1: port cadangan layanan (8082 & 8080) -> 400', r.status === 400 && r8080.status === 400 && /dicadangkan/.test(r.data.error || ''), 'status=' + r.status + '/' + r8080.status + ' err=' + (r.data.error || ''));
      r = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 80 });
      const rBig = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 70000 });
      const rStr = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d', port: 'delapan' });
      check('sites v0.12.1: port tidak valid (80 / 70000 / teks) -> 400', r.status === 400 && rBig.status === 400 && rStr.status === 400, 'status=' + r.status + '/' + rBig.status + '/' + rStr.status);
      r = await req('POST', '/api/sites', { name: 'Situs D', path: 'situs-d' });
      check('sites v0.12.1: tanpa port -> tetap otomatis 8100-8199 (bukan 8234)', r.status === 201 && r.data.port >= 8100 && r.data.port <= 8199 && r.data.port !== 8234, JSON.stringify(r).slice(0, 200));
      const siteD = r.data;

      // Markup & wiring frontend (statis — pola cek CSS/app.js yang ada).
      const cssRes2 = await fetch(BASE + '/style.css');
      const css2 = await cssRes2.text();
      check('hosting v0.12.1: style.css memuat blok URL + grid aksi situs', css2.includes('.site-urlblock') && css2.includes('.site-url-actions') && css2.includes('.site-actions-main') && css2.includes('.site-actions-sub') && css2.includes('grid-template-columns:1fr 1fr'));
      const appRes2 = await fetch(BASE + '/app.js');
      const appJs2 = await appRes2.text();
      check('hosting v0.12.1: app.js memuat siteUrlBlock + grid aksi + payload port opsional', appJs2.includes('function siteUrlBlock(') && appJs2.includes('site-actions-main') && appJs2.includes('site-actions-sub') && appJs2.includes('sitePort'));
      check('hosting v0.12.1: app.js memuat wiring Log (openProcessLog) + Kelola Berkas', appJs2.includes('async function openProcessLog(') && appJs2.includes('data-sitelog') && appJs2.includes('data-sitefiles') && appJs2.includes("showView('processes')") && appJs2.includes("showView('files')"));
      const htmlRes2 = await fetch(BASE + '/');
      const html2 = await htmlRes2.text();
      check('hosting v0.12.1: index.html memuat input port opsional situs', html2.includes('id="sitePort"'));

      r = await req('DELETE', `/api/sites/${siteC.id}`);
      check('sites v0.12.1: hapus situs C (cleanup) -> 200', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));
      r = await req('DELETE', `/api/sites/${siteD.id}`);
      check('sites v0.12.1: hapus situs D (cleanup) -> 200', r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));
      r = await req('GET', '/api/sites');
      check('sites v0.12.1: daftar kembali persis seperti sebelum blok (cleanup bersih)', r.status === 200 && Array.isArray(r.data) && JSON.stringify(r.data.map((s) => s.id).sort()) === JSON.stringify(baseIds121), JSON.stringify(r).slice(0, 120));
    }

    // --- v0.19.0: arsip (ekstrak/kompres) + pencarian isi + tong sampah ---
    {
      const { createZip } = require('../lib/zip');
      const { readZip } = require('../lib/zipread');
      const zlib = require('zlib');
      const html19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const serverJs19 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      check('v0.19.0: UI mode Isi + kartu Tong Sampah + aksi Ekstrak/Kompres + buka editor per baris',
        ['searchModeName', 'searchModeContent', 'trashList', 'trashEmptyBtn', 'trashInfo'].every((id) => html19.includes('id="' + id + '"'))
        && appJs19.includes('data-act="extract"') && appJs19.includes('data-act="compress"')
        && appJs19.includes('async function openEditorAtLine(') && appJs19.includes('ke tong sampah? Masih dapat dipulihkan')
        && html19.includes('<strong>Arsip:</strong>') && html19.includes('<strong>Pencarian isi:</strong>') && html19.includes('<strong>Tong Sampah:</strong>'));
      check('v0.19.0: ZIP unduhan/kompres mengecualikan config/auth.json + tong sampah',
        serverJs19.includes("path.join(CONFIG_DIR, 'auth.json')") && serverJs19.includes('tx.trashDir') && serverJs19.includes('collectZipEntries(userPath, opts, fx = files, tx = trash)'));

      // Ekstrak ZIP ke folder baru bernama arsip.
      fs.writeFileSync(path.join(rootDir, 'arsip1.zip'), createZip([
        { name: 'folder/isi.txt', data: Buffer.from('isi arsip') },
        { name: 'akar.txt', data: Buffer.from('di akar') },
      ]));
      r = await req('POST', '/api/files/extract', { path: 'arsip1.zip', dest: 'folder' });
      check('arsip v0.19.0: ekstrak ZIP ke folder baru + laporan jumlah',
        r.status === 200 && r.data.dest === 'arsip1' && r.data.extracted === 2 && r.data.skipped === 0
        && fs.readFileSync(path.join(rootDir, 'arsip1', 'folder', 'isi.txt'), 'utf8') === 'isi arsip',
        JSON.stringify(r).slice(0, 160));

      // Zip-slip ditolak, folder tujuan baru dibersihkan.
      fs.writeFileSync(path.join(rootDir, 'jahat.zip'), Buffer.from(createZip([{ name: 'xx/jahat.txt', data: Buffer.from('x') }]).toString('latin1').split('xx/jahat.txt').join('../jahat.txt'), 'latin1'));
      r = await req('POST', '/api/files/extract', { path: 'jahat.zip', dest: 'folder' });
      check('arsip v0.19.0: zip-slip ditolak + tidak ada berkas kabur/folder sisa',
        r.status === 400 && !fs.existsSync(path.join(tmp, 'jahat.txt')) && !fs.existsSync(path.join(rootDir, 'jahat')),
        'status=' + r.status);

      // Entri symlink ZIP dilewati (mode unix di central directory dipatch).
      const linkZip = Buffer.from(createZip([
        { name: 'biasa.txt', data: Buffer.from('biasa') },
        { name: 'tautan.txt', data: Buffer.from('/etc/passwd') },
      ]));
      let cdAt = linkZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      cdAt = linkZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), cdAt + 4);
      linkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdAt + 38);
      fs.writeFileSync(path.join(rootDir, 'tautan.zip'), linkZip);
      r = await req('POST', '/api/files/extract', { path: 'tautan.zip', dest: 'folder' });
      check('arsip v0.19.0: entri symlink ZIP dilewati + dihitung',
        r.status === 200 && r.data.extracted === 1 && r.data.skipped === 1
        && !fs.existsSync(path.join(rootDir, 'tautan', 'tautan.txt')),
        JSON.stringify(r).slice(0, 160));

      // TAR.GZ tulisan tangan: berkas + hardlink (dilewati).
      const tarEntry = (name, data, type = '0') => {
        const buf = Buffer.alloc(512 + Math.ceil(data.length / 512) * 512);
        buf.write(name, 0, 100, 'utf8');
        buf.write('0000644\0', 100, 8, 'ascii');
        buf.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
        buf.write('00000000000\0', 136, 12, 'ascii');
        buf[156] = type.charCodeAt(0);
        buf.write('ustar\0', 257, 6, 'ascii');
        data.copy(buf, 512);
        return buf;
      };
      const tarBuf = Buffer.concat([
        tarEntry('folder/halo.txt', Buffer.from('halo tar')),
        tarEntry('tautan-keras', Buffer.alloc(0), '1'),
        Buffer.alloc(1024),
      ]);
      fs.writeFileSync(path.join(rootDir, 'buat.tar.gz'), zlib.gzipSync(tarBuf));
      r = await req('POST', '/api/files/extract', { path: 'buat.tar.gz', dest: 'folder' });
      check('arsip v0.19.0: ekstrak TAR.GZ + hardlink dilewati',
        r.status === 200 && r.data.dest === 'buat' && r.data.extracted === 1 && r.data.skipped === 1
        && fs.readFileSync(path.join(rootDir, 'buat', 'folder', 'halo.txt'), 'utf8') === 'halo tar',
        JSON.stringify(r).slice(0, 160));
      const tarJahat = zlib.gzipSync(Buffer.concat([tarEntry('../jahat2.txt', Buffer.from('x')), Buffer.alloc(1024)]));
      fs.writeFileSync(path.join(rootDir, 'jahat.tar.gz'), tarJahat);
      r = await req('POST', '/api/files/extract', { path: 'jahat.tar.gz', dest: 'folder' });
      check('arsip v0.19.0: traversal TAR ditolak', r.status === 400 && !fs.existsSync(path.join(tmp, 'jahat2.txt')), 'status=' + r.status);

      // Kompres folder -> ZIP valid di sampingnya + tabrakan nama berakhiran.
      fs.mkdirSync(path.join(rootDir, 'kompresku'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'kompresku', 'a.txt'), 'aaa');
      r = await req('POST', '/api/files/compress', { path: 'kompresku' });
      const zipNames = r.status === 200 ? readZip(fs.readFileSync(path.join(rootDir, 'kompresku.zip'))).map((e) => e.name) : [];
      const rCompress2 = await req('POST', '/api/files/compress', { path: 'kompresku' });
      check('arsip v0.19.0: kompres folder jadi ZIP valid + tabrakan nama berakhiran (1)',
        r.status === 200 && r.data.path === 'kompresku.zip' && zipNames.includes('kompresku/a.txt')
        && rCompress2.status === 200 && rCompress2.data.path === 'kompresku (1).zip',
        JSON.stringify([r.data, rCompress2.data]).slice(0, 200));

      // Pencarian isi: cocok per baris, lewati node_modules/data/biner.
      fs.mkdirSync(path.join(rootDir, 'grepku', 'node_modules'), { recursive: true });
      fs.mkdirSync(path.join(rootDir, 'grepku', 'data'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'grepku', 'kode.js'), 'baris satu\nconst x = "NeedleXYZ";\nbaris tiga\n');
      fs.writeFileSync(path.join(rootDir, 'grepku', 'node_modules', 'skip.js'), 'NeedleXYZ di node_modules\n');
      fs.writeFileSync(path.join(rootDir, 'grepku', 'data', 'skip.txt'), 'NeedleXYZ di data\n');
      fs.writeFileSync(path.join(rootDir, 'grepku', 'biner.txt'), Buffer.concat([Buffer.from('NeedleXYZ'), Buffer.from([0]), Buffer.from('biner')]));
      r = await req('GET', '/api/files/search-content?q=needlexyz&path=grepku');
      check('grep v0.19.0: isi ditemukan per baris + node_modules/data/biner dilewati',
        r.status === 200 && r.data.matches.length === 1 && r.data.matches[0].path === 'grepku/kode.js'
        && r.data.matches[0].line === 2 && r.data.matches[0].snippet.includes('NeedleXYZ')
        && r.data.scanned >= 1 && r.data.skipped >= 1,
        JSON.stringify(r.data).slice(0, 220));

      // Tong sampah: hapus = pindah, meta tersimpan, backup tidak memuatnya.
      fs.writeFileSync(path.join(rootDir, 'sampahku.txt'), 'isi sampah');
      r = await req('POST', '/api/files/delete', { path: 'sampahku.txt' });
      const trashId = r.data.trashId;
      const rTrashList = await req('GET', '/api/files/trash');
      check('tong sampah v0.19.0: hapus memindah + meta.json + daftar',
        r.status === 200 && !!trashId && !fs.existsSync(path.join(rootDir, 'sampahku.txt'))
        && fs.existsSync(path.join(dataDir, 'trash', trashId, 'meta.json'))
        && rTrashList.data.items.some((i) => i.id === trashId && i.originalPath === 'sampahku.txt'),
        JSON.stringify(r.data).slice(0, 160));
      const backupRes = await fetch(BASE + '/api/backup/download', { headers: { Cookie: cookie } });
      const backupNames = readZip(Buffer.from(await backupRes.arrayBuffer())).map((e) => e.name);
      check('tong sampah v0.19.0: Backup Lengkap tidak memuat data/trash',
        backupRes.status === 200 && !backupNames.some((n) => n.startsWith('data/trash/')));

      // Pulihkan dengan tabrakan nama -> akhiran (1), isi asli utuh.
      fs.writeFileSync(path.join(rootDir, 'sampahku.txt'), 'pengganti');
      r = await req('POST', '/api/files/trash/restore', { id: trashId });
      check('tong sampah v0.19.0: pulihkan tabrakan nama berakhiran (1)',
        r.status === 200 && r.data.path === 'sampahku (1).txt'
        && fs.readFileSync(path.join(rootDir, 'sampahku (1).txt'), 'utf8') === 'isi sampah'
        && fs.readFileSync(path.join(rootDir, 'sampahku.txt'), 'utf8') === 'pengganti',
        JSON.stringify(r.data).slice(0, 160));

      // Hapus permanen + kosongkan.
      fs.writeFileSync(path.join(rootDir, 'permanen.txt'), 'x');
      const rDelPerm = await req('POST', '/api/files/delete', { path: 'permanen.txt' });
      r = await req('POST', '/api/files/trash/delete', { id: rDelPerm.data.trashId });
      const rAfterPerm = await req('GET', '/api/files/trash');
      check('tong sampah v0.19.0: hapus permanen hanya isi tong sampah',
        r.status === 200 && !rAfterPerm.data.items.some((i) => i.id === rDelPerm.data.trashId)
        && !fs.existsSync(path.join(dataDir, 'trash', rDelPerm.data.trashId)));
      fs.writeFileSync(path.join(rootDir, 'kosongkan.txt'), 'x');
      await req('POST', '/api/files/delete', { path: 'kosongkan.txt' });
      r = await req('POST', '/api/files/trash/empty', {});
      const rAfterEmpty = await req('GET', '/api/files/trash');
      check('tong sampah v0.19.0: kosongkan menghapus semua isi',
        r.status === 200 && r.data.removed >= 1 && rAfterEmpty.data.items.length === 0,
        JSON.stringify(r.data).slice(0, 120));

      // Isi berumur >30 hari dibersihkan otomatis saat daftar diminta.
      const oldDir = path.join(dataDir, 'trash', 'lama12345');
      fs.mkdirSync(oldDir, { recursive: true });
      fs.writeFileSync(path.join(oldDir, 'payload'), 'lama');
      fs.writeFileSync(path.join(oldDir, 'meta.json'), JSON.stringify({
        id: 'lama12345', originalPath: 'lama.txt', name: 'lama.txt',
        deletedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(), size: 4, isDir: false,
      }));
      r = await req('GET', '/api/files/trash');
      check('tong sampah v0.19.0: isi >30 hari dibersihkan otomatis',
        r.status === 200 && !r.data.items.some((i) => i.id === 'lama12345') && !fs.existsSync(oldDir));

      // Wajib login.
      const noAuthTrash = await fetch(BASE + '/api/files/trash');
      const noAuthExtract = await fetch(BASE + '/api/files/extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'arsip1.zip' }),
      });
      check('v0.19.0: endpoint tong sampah/ekstrak wajib login',
        noAuthTrash.status === 401 && noAuthExtract.status === 401,
        `trash=${noAuthTrash.status} extract=${noAuthExtract.status}`);
    }

    // --- v0.20.0 tahap 3: tab terminal + kesehatan + notifikasi ---
    {
      const html20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.20.0: UI tab terminal + Cek sekarang + Notifikasi Termux + Sehat/Bermasalah + versi',
        html20.includes('id="termTabs"') && html20.includes('aria-label="Tab terminal"')
        && html20.includes('Cek Kesehatan Layanan') && html20.includes('id="healthIntervalSel"')
        && html20.includes('Notifikasi Termux') && html20.includes('id="notifyToggle"')
        && app20.includes('const TERM_MAX_TABS = 5') && app20.includes('Cek sekarang')
        && app20.includes('>Sehat</span>') && app20.includes('>Bermasalah</span>')
        && require('../lib/terminal').MAX_SESSIONS === 5
        && require('../package.json').version === '0.47.1');

      // Tab terminal: 5 sesi bersamaan diterima, sesi ke-6 ditolak 429.
      const tabSockets = [];
      let tabsOk = true;
      for (let i = 0; i < 5; i++) {
        const c = await wsConnect(true);
        if (c.status !== 101 || !c.socket) tabsOk = false;
        else tabSockets.push(c.socket);
      }
      const sixth = await wsConnect(true);
      check('terminal v0.20.0: 5 sesi tab diterima, sesi ke-6 ditolak 429',
        tabsOk && tabSockets.length === 5 && sixth.status === 429,
        `tabs=${tabSockets.length} sixth=${sixth.status}`);
      if (sixth.socket) sixth.socket.destroy();
      for (const s of tabSockets) s.destroy();
      // Peta sesi harus bersih sesudah tab ditutup: sesi baru diterima lagi.
      let reopened = null;
      for (let i = 0; i < 25 && !reopened; i++) {
        const c = await wsConnect(true);
        if (c.status === 101 && c.socket) reopened = c.socket;
        else { if (c.socket) c.socket.destroy(); await sleep(200); }
      }
      check('terminal v0.20.0: peta sesi bersih sesudah tab ditutup (sesi baru 101)', !!reopened);
      if (reopened) reopened.destroy();

      // Kesehatan: probe HTTP loopback sungguhan (server tes lokal).
      const { probePort, createHealth } = require('../lib/health');
      let probeStatus = 200;
      const probeSrv = http.createServer((rq, rs) => { rs.writeHead(probeStatus); rs.end('ok'); });
      await new Promise((res) => probeSrv.listen(0, '127.0.0.1', res));
      const probePortNum = probeSrv.address().port;
      const up200 = await probePort(probePortNum);
      probeStatus = 302;
      const up302 = await probePort(probePortNum);
      check('kesehatan v0.20.0: probe HTTP 200/302 -> up + kode + ms',
        up200.status === 'up' && up200.httpCode === 200 && typeof up200.ms === 'number'
        && up302.status === 'up' && up302.httpCode === 302,
        JSON.stringify([up200, up302]));
      probeStatus = 500;
      const down500 = await probePort(probePortNum);
      check('kesehatan v0.20.0: probe HTTP 500 -> down (pemetaan status)',
        down500.status === 'down' && down500.httpCode === 500, JSON.stringify(down500));
      await new Promise((res) => probeSrv.close(res));
      const refused = await probePort(probePortNum);
      check('kesehatan v0.20.0: probe port tertutup -> down refused, tidak reject',
        refused.status === 'down' && refused.httpCode === null && refused.error === 'refused',
        JSON.stringify(refused));

      // Kesehatan: transisi + riwayat + persistensi health.json.
      const healthDir = fs.mkdtempSync(path.join(tmp, 'health-unit-'));
      const transitions = [];
      let fakeStatus = 'up';
      const healthUnit = createHealth({
        dataDir: healthDir,
        getTargets: () => [
          { key: 'server:api', name: 'api', port: 12345, running: true },
          { key: 'server:mati', name: 'mati', port: 12346, running: false },
        ],
        probeImpl: async () => ({ status: fakeStatus, httpCode: fakeStatus === 'up' ? 200 : 500, ms: 3, error: null }),
        onTransition: (t, prev, entry) => transitions.push([t.key, prev, entry.status]),
      });
      const h1 = await healthUnit.checkKey('server:api');
      fakeStatus = 'down';
      const h2 = await healthUnit.checkKey('server:api');
      const healthFile = JSON.parse(fs.readFileSync(path.join(healthDir, 'health.json'), 'utf8'));
      check('kesehatan v0.20.0: cek pertama tanpa transisi, up->down dilaporkan + riwayat tersimpan',
        h1.status === 'up' && h2.status === 'down' && h2.history.length === 2
        && transitions.length === 1 && transitions[0][1] === 'up' && transitions[0][2] === 'down'
        && healthFile['server:api'].status === 'down' && healthFile['server:api'].history.length === 2,
        JSON.stringify({ h1, h2, transitions }));
      let err404 = null; let err409 = null;
      try { await healthUnit.checkKey('server:tidak-ada'); } catch (e) { err404 = e.statusCode; }
      try { await healthUnit.checkKey('server:mati'); } catch (e) { err409 = e.statusCode; }
      check('kesehatan v0.20.0: checkKey tak dikenal 404, layanan mati 409', err404 === 404 && err409 === 409,
        `404=${err404} 409=${err409}`);

      // Notifikasi: argumen terpisah tanpa shell + dedupe + binary absen.
      const { createNotifier, buildArgs, findInPath, notificationId } = require('../lib/notify');
      const evil = 'halo"; rm -rf / # $(reboot)';
      const args = buildArgs(evil, 'backup-server-ok:bkpsrv');
      check('notifikasi v0.20.0: buildArgs judul/isi terpisah, isi berbahaya tetap satu argumen',
        JSON.stringify(args) === JSON.stringify(['--id', String(notificationId('backup-server-ok:bkpsrv')), '--title', 'KeiNode', '--content', evil]));
      const sentCalls = [];
      let fakeNow = 1000000;
      const notifierUnit = createNotifier({
        available: true, testMode: false,
        now: () => fakeNow,
        execFileImpl: (cmd, a, opts, cb) => { sentCalls.push([cmd, a]); cb(null); },
      });
      const n1 = notifierUnit.notify('health-down:server:api', 'bermasalah');
      const n2 = notifierUnit.notify('health-down:server:api', 'bermasalah lagi');
      const n3 = notifierUnit.notify('health-up:server:api', 'sehat lagi');
      fakeNow += 5 * 60 * 1000 + 1;
      const n4 = notifierUnit.notify('health-down:server:api', 'bermasalah lagi');
      check('notifikasi v0.20.0: dedupe kunci sama 5 menit, kunci beda + sesudah jendela terkirim',
        n1.sent === true && n2.sent === false && n2.reason === 'deduped'
        && n3.sent === true && n4.sent === true && sentCalls.length === 3
        && sentCalls.every(([cmd]) => cmd === 'termux-notification'),
        JSON.stringify({ n1, n2, n3, n4, calls: sentCalls.length }));
      let execCalled = 0;
      const missingBin = createNotifier({ available: false, testMode: false, execFileImpl: () => { execCalled++; } });
      const disabled = createNotifier({ available: true, testMode: false, getEnabled: () => false, execFileImpl: () => { execCalled++; } });
      const nm = missingBin.notify('x', 'isi');
      const nd = disabled.notify('x', 'isi');
      check('notifikasi v0.20.0: binary absen / nonaktif = no-op jujur, exec tidak dipanggil',
        nm.sent === false && nm.reason === 'unavailable' && nd.sent === false && nd.reason === 'disabled'
        && execCalled === 0 && missingBin.status().available === false
        && findInPath('termux-notification-tidak-ada-xyz', '/nonexistent-dir-xyz') === false);

      // v0.26.4: mode tes = no-op total (smoke test di HP tidak boleh
      // mengirim notifikasi asli), dan --id stabil per kunci kejadian
      // supaya pengulangan mengganti notifikasi lama, bukan menumpuk.
      let testExec = 0;
      const testModeNotifier = createNotifier({ available: true, testMode: true, execFileImpl: () => { testExec++; } });
      const nt = testModeNotifier.notify('backup-server-ok:bkpsrv', 'Backup server "bkpsrv" selesai dibuat.');
      check('notifikasi v0.26.4: mode tes (KEINODE_TEST) no-op total, exec tidak dipanggil, status jujur',
        nt.sent === false && nt.reason === 'test' && testExec === 0
        && testModeNotifier.status().enabled === false && testModeNotifier.status().testMode === true,
        JSON.stringify(nt));
      check('notifikasi v0.26.4: --id stabil per kunci kejadian, kunci beda ID beda',
        notificationId('backup-server-ok:bkpsrv') === notificationId('backup-server-ok:bkpsrv')
        && notificationId('backup-server-ok:bkpsrv') !== notificationId('backup-server-ok:konsol')
        && notificationId('backup-server-ok:bkpsrv') > 0
        && sentCalls.every(([, a]) => a[0] === '--id' && /^\d+$/.test(a[1])),
        JSON.stringify(sentCalls.map(([, a]) => a.slice(0, 2))));

      // Pengaturan: bawaan, persistensi, validasi, normalisasi sampah.
      const { createSettings } = require('../lib/settings');
      const setDir = fs.mkdtempSync(path.join(tmp, 'settings-unit-'));
      const setUnit = createSettings(setDir);
      const defaults = setUnit.get();
      setUnit.setHealthIntervalSec(120);
      setUnit.setNotificationsEnabled(false);
      const reloaded = createSettings(setDir).get();
      let invalidThrew = false;
      try { setUnit.setHealthIntervalSec(45); } catch { invalidThrew = true; }
      fs.writeFileSync(path.join(setDir, 'settings.json'),
        JSON.stringify({ healthIntervalSec: 'cepat', notificationsEnabled: 'ya', lanMode: true }));
      const normalized = createSettings(setDir).get();
      check('pengaturan v0.20.0: healthIntervalSec/notificationsEnabled persisten + validasi + normalisasi',
        defaults.healthIntervalSec === 60 && defaults.notificationsEnabled === true
        && reloaded.healthIntervalSec === 120 && reloaded.notificationsEnabled === false
        && invalidThrew && normalized.healthIntervalSec === 60
        && normalized.notificationsEnabled === true && normalized.lanMode === true,
        JSON.stringify({ defaults, reloaded, normalized }));

      // API kesehatan + pengaturan lewat server tes yang sedang jalan.
      r = await req('GET', '/api/health');
      const healthShape = r.status === 200 && typeof r.data.intervalSec === 'number'
        && !!r.data.notifications && typeof r.data.notifications.enabled === 'boolean'
        && typeof r.data.notifications.available === 'boolean' && !!r.data.items;
      r = await req('POST', '/api/health/settings', { intervalSec: 120, notificationsEnabled: false });
      const settingsFile20 = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
      const rGet20 = await req('GET', '/api/health');
      check('api v0.20.0: GET /api/health + POST settings tersimpan ke settings.json',
        healthShape && r.status === 200 && r.data.intervalSec === 120
        && r.data.notifications.enabled === false
        && settingsFile20.healthIntervalSec === 120 && settingsFile20.notificationsEnabled === false
        && rGet20.data.intervalSec === 120 && rGet20.data.notifications.enabled === false,
        JSON.stringify({ r: r.data, file: settingsFile20 }));
      r = await req('POST', '/api/health/settings', { intervalSec: 45 });
      const badInterval = r.status;
      r = await req('POST', '/api/health/check', { key: 'server:tidak-ada-xyz' });
      check('api v0.20.0: interval tidak valid 400 + cek kunci tak dikenal 404',
        badInterval === 400 && r.status === 404, `interval=${badInterval} check=${r.status}`);
      // Kembalikan pengaturan tes ke bawaan supaya cek sesudahnya netral.
      await req('POST', '/api/health/settings', { intervalSec: 60, notificationsEnabled: true });
    }

    // --- v0.11.4 (audit N1a): shutdown rapi menghentikan proses managed ---
    // Instans server KEDUA di port lain: daftarkan + jalankan proses
    // anak, lalu kirim SIGTERM ke servernya. Server harus keluar DAN
    // proses anaknya harus ikut mati — bukan jadi yatim detached.
    {
      const dir2 = fs.mkdtempSync(path.join(tmp, 'inst2-'));
      fs.mkdirSync(path.join(dir2, 'root'), { recursive: true });
      fs.mkdirSync(path.join(dir2, 'config'), { recursive: true });
      fs.mkdirSync(path.join(dir2, 'data'), { recursive: true });
      const started2 = await startTestServer({
        KEINODE_ROOT: path.join(dir2, 'root'), KEINODE_CONFIG_DIR: path.join(dir2, 'config'),
        KEINODE_DATA_DIR: path.join(dir2, 'data'), KEINODE_HOME_DIR: path.join(dir2, 'root'),
      });
      const srv2 = started2.child;
      const BASE2 = started2.base;
      let cookie2 = '';
      const req2 = async (method, p, body) => {
        const res = await fetch(BASE2 + p, {
          method, headers: { 'Content-Type': 'application/json', ...(cookie2 ? { Cookie: cookie2 } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const sc = res.headers.get('set-cookie');
        if (sc && sc.includes('keinode_session=')) cookie2 = sc.split(';')[0];
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      try {
        const ready2 = await waitFor(async () => (await req2('GET', '/api/setup/status')).status === 200, 10000, 200);
        await req2('POST', '/api/setup', { username: 'inst2', password: 'password-inst2-kuat' });
        await req2('POST', '/api/processes', { name: 'anak', command: ['node', '-e', 'setTimeout(()=>{},60000)'] });
        const started = await req2('POST', '/api/processes/start', { name: 'anak' });
        const anakPid = started.data.pid;
        check('shutdown: instans kedua + proses anak jalan', ready2 && started.status === 200 && !!anakPid, JSON.stringify(started.data).slice(0, 160));
        const srvExited = await stopChild(srv2, 15000);
        const anakDead = await waitFor(() => {
          try { process.kill(anakPid, 0); return false; } catch { return true; }
        }, 5000, 150);
        const anakAlive = !anakDead;
        check('shutdown: SIGTERM -> server keluar DAN proses managed ikut mati (tidak yatim)', srvExited && !anakAlive, `srvExited=${srvExited} anakAlive=${anakAlive}`);
      } finally {
        await stopChild(srv2, 5000);
        rmrfSync(dir2, { recursive: true, force: true });
      }
    }

    // --- v0.21.0 tahap 4: Git mini + sesi aktif + TOTP 2FA ---
    {
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.21.0: UI kartu Git + Sesi Aktif + TOTP + kolom kode masuk + versi',
        html.includes('id="gitCard"') && html.includes('Pull fast-forward')
        && html.includes('Sesi Aktif') && html.includes('Cabut semua sesi lain')
        && html.includes('Verifikasi Dua Langkah (TOTP)') && html.includes('id="authTotp"')
        && html.includes('tidak ada merge paksa') && html.includes('config/auth.json')
        && appJs.includes('/api/git/status') && appJs.includes('needTotp')
        && appJs.includes('/api/auth/sessions/revoke')
        && require('../package.json').version === '0.47.1');

      // TOTP: vektor dikenal RFC 4226 (secret ASCII baku, counter 0/1).
      const totp = require('../lib/totp');
      const rfcSecret = totp.base32Encode(Buffer.from('12345678901234567890'));
      check('totp: vektor RFC 4226 counter 0/1 benar',
        rfcSecret === 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
        && totp.codeForCounter(rfcSecret, 0) === '755224'
        && totp.codeForCounter(rfcSecret, 1) === '287082');

      // Alur 2FA unit: siapkan -> aktifkan -> needTotp -> replay ditolak
      // -> kode langkah berikut diterima -> nonaktifkan.
      const { createAuth } = require('../lib/auth');
      const tDir = fs.mkdtempSync(path.join(tmp, 'totp-unit-'));
      const ta = createAuth(tDir);
      ta.setup('tester', 'password-tes-kuat');
      const tTok = await ta.login('tester', 'password-tes-kuat', '127.0.0.1', { meta: { userAgent: 'SmokeUA' } });
      const tSetup = await ta.beginTotpSetup(tTok, 'password-tes-kuat');
      const tCode = totp.codeAt(tSetup.secret);
      const tEnable = await ta.enableTotp(tTok, 'password-tes-kuat', tCode);
      const tNeed = await ta.login('tester', 'password-tes-kuat', '127.0.0.1');
      let replayErr = '';
      try { await ta.login('tester', 'password-tes-kuat', '127.0.0.1', { totpCode: tCode }); }
      catch (e) { replayErr = e.message; }
      const nextCode = totp.codeForCounter(tSetup.secret, Math.floor(Date.now() / 30000) + 1);
      const tTok2 = await ta.login('tester', 'password-tes-kuat', '127.0.0.2', { totpCode: nextCode });
      check('totp: aktifkan + needTotp tanpa sesi + replay ditolak + kode berikut diterima',
        tEnable.enabled === true && tNeed && tNeed.needTotp === true
        && /sudah dipakai/.test(replayErr) && typeof tTok2 === 'string',
        JSON.stringify({ tEnable, tNeed, replayErr }));
      check('totp: status tidak membocorkan secret',
        ta.totpStatus().enabled === true && !JSON.stringify(ta.totpStatus()).includes(tSetup.secret));
      // Ganti password tidak menghapus 2FA.
      await ta.changePassword(tTok2, 'password-tes-kuat', 'password-tes-baru');
      const stillNeed = await ta.login('tester', 'password-tes-baru', '127.0.0.3');
      check('totp: ganti password mempertahankan 2FA', !!(stillNeed && stillNeed.needTotp));
      // Nonaktifkan wajib password + kode segar. Kode langkah ini dan
      // berikutnya sudah dikonsumsi (aktifkan + masuk), jadi majukan jam
      // 61 detik (pola yang sama dengan tes kedaluwarsa sesi) supaya ada
      // kode langkah baru yang belum terpakai.
      const realNow2 = Date.now;
      Date.now = () => realNow2() + 61000;
      let tDisable = null;
      try { tDisable = await ta.disableTotp(tTok2, 'password-tes-baru', totp.codeAt(tSetup.secret)); }
      catch (e) { tDisable = { enabled: true, note: e.message }; }
      Date.now = realNow2;
      check('totp: nonaktifkan dengan password + kode', tDisable.enabled === false && ta.totpStatus().enabled === false, JSON.stringify(tDisable));

      // Kode salah ikut bucket lockout: 5x salah -> 429.
      const lDir = fs.mkdtempSync(path.join(tmp, 'totp-lock-'));
      const la = createAuth(lDir);
      la.setup('tester', 'password-tes-kuat');
      const lTok = await la.login('tester', 'password-tes-kuat', '10.0.0.1');
      const lSetup = await la.beginTotpSetup(lTok, 'password-tes-kuat');
      await la.enableTotp(lTok, 'password-tes-kuat', totp.codeAt(lSetup.secret));
      let lastStatus = 0, lastMsg = '';
      for (let i = 0; i < 5; i++) {
        try { await la.login('tester', 'password-tes-kuat', '10.0.0.1', { totpCode: '000000' }); }
        catch (e) { lastStatus = e.statusCode || 400; lastMsg = e.message; }
      }
      check('totp: 5 kode salah -> lockout 429 (bucket sama)', lastStatus === 429, `status=${lastStatus} ${lastMsg}`);

      // Sesi API: daftar + cabut sesi lain + sesi ini terlindungi.
      const login2 = await fetch(BASE + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'SmokeBrowser/1.0' },
        body: JSON.stringify({ username: 'keika', password: 'password-baru-kuat' }),
      });
      const cookie2 = (login2.headers.get('set-cookie') || '').split(';')[0];
      r = await req('GET', '/api/auth/sessions');
      const otherSess = (r.data.sessions || []).find((x) => !x.current);
      const curSess = (r.data.sessions || []).find((x) => x.current);
      check('sesi: daftar memuat sesi ini + sesi lain ber-metadata, id hash bukan token',
        r.status === 200 && !!curSess && !!otherSess
        && /^[0-9a-f]{16}$/.test(otherSess.id) && !JSON.stringify(r.data).includes(cookie.split('=')[1] || 'x'),
        JSON.stringify(r.data).slice(0, 200));
      const revCur = await req('POST', '/api/auth/sessions/revoke', { id: curSess && curSess.id });
      const revOther = await req('POST', '/api/auth/sessions/revoke', { id: otherSess && otherSess.id });
      const deadCheck = await fetch(BASE + '/api/status', { headers: { Cookie: cookie2 } });
      check('sesi: sesi ini terlindungi 409, sesi lain tercabut dan langsung 401',
        revCur.status === 409 && revOther.status === 200 && deadCheck.status === 401,
        `cur=${revCur.status} other=${revOther.status} dead=${deadCheck.status}`);
      r = await req('GET', '/api/auth/totp');
      check('totp API: status bentuk aman tanpa secret', r.status === 200 && r.data.enabled === false && !('secret' in r.data), JSON.stringify(r.data));

      // Git mini: repo temp + remote lokal di dalam jail root tes.
      const { execFileSync, spawnSync } = require('child_process');
      const gitAvail = spawnSync('git', ['--version']).status === 0;
      if (!gitAvail) {
        r = await req('GET', '/api/git/status?path=');
        check('git: binary absen dilaporkan jujur', r.status === 200 && (r.data.repo === false || r.data.available === false), JSON.stringify(r.data));
      } else {
        const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'Tes', GIT_AUTHOR_EMAIL: 'tes@keinode', GIT_COMMITTER_NAME: 'Tes', GIT_COMMITTER_EMAIL: 'tes@keinode' };
        const gg = (cwd, ...args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
        const remoteDir = path.join(tmp, 'git-remote.git');
        gg(tmp, 'init', '--bare', remoteDir);
        gg(rootDir, 'clone', remoteDir, 'gitrepo');
        const repoDir = path.join(rootDir, 'gitrepo');
        fs.writeFileSync(path.join(repoDir, 'a.txt'), 'satu\n');
        gg(repoDir, 'add', '.'); gg(repoDir, 'commit', '-m', 'awal'); gg(repoDir, 'push', '-u', 'origin', 'HEAD');
        r = await req('GET', '/api/git/status?path=gitrepo');
        check('git: status bersih + branch + upstream + commit terakhir',
          r.status === 200 && r.data.repo === true && r.data.clean === true
          && !!r.data.branch && !!r.data.upstream && r.data.ahead === 0 && r.data.behind === 0
          && r.data.lastCommit && r.data.lastCommit.subject === 'awal',
          JSON.stringify(r.data).slice(0, 240));
        fs.writeFileSync(path.join(repoDir, 'a.txt'), 'diubah\n');
        fs.writeFileSync(path.join(repoDir, 'baru.txt'), 'baru\n');
        r = await req('GET', '/api/git/status?path=gitrepo');
        const labels = (r.data.changed || []).map((c) => c.label).sort().join(',');
        check('git: status kotor dengan label Indonesia', r.data.clean === false && r.data.changedCount === 2 && labels === 'Diubah,Tak terlacak', JSON.stringify(r.data.changed));
        const pullDirty = await req('POST', '/api/git/pull', { path: 'gitrepo' });
        check('git: pull saat kotor ditolak 409', pullDirty.status === 409, JSON.stringify(pullDirty.data));
        gg(repoDir, 'checkout', '--', 'a.txt');
        rmrfSync(path.join(repoDir, 'baru.txt'));
        // Majukan remote dari clone kedua di luar jail.
        gg(tmp, 'clone', remoteDir, 'gitother');
        const otherDir = path.join(tmp, 'gitother');
        fs.writeFileSync(path.join(otherDir, 'b.txt'), 'dua\n');
        gg(otherDir, 'add', '.'); gg(otherDir, 'commit', '-m', 'kedua'); gg(otherDir, 'push');
        // v0.32.0 temuan 5: remote lokal (path bare repo) BUKAN https —
        // fetch/pull dari panel ditolak; status tetap terbaca.
        r = await req('POST', '/api/git/fetch', { path: 'gitrepo' });
        check('git v0.32.0: fetch remote lokal ditolak (hanya https publik)',
          r.status === 400 && /https/.test(r.data.error || ''), JSON.stringify(r.data).slice(0, 200));
        r = await req('POST', '/api/git/pull', { path: 'gitrepo' });
        check('git v0.32.0: pull remote lokal ditolak, berkas remote tidak tiba',
          r.status === 400 && !fs.existsSync(path.join(repoDir, 'b.txt')), JSON.stringify(r.data).slice(0, 200));
        // Diverged: commit lokal + commit remote berbeda -> pull 409.
        fs.writeFileSync(path.join(repoDir, 'lokal.txt'), 'lokal\n');
        gg(repoDir, 'add', '.'); gg(repoDir, 'commit', '-m', 'lokal');
        fs.writeFileSync(path.join(otherDir, 'remote.txt'), 'remote\n');
        gg(otherDir, 'add', '.'); gg(otherDir, 'commit', '-m', 'remote'); gg(otherDir, 'push');
        const pullDiv = await req('POST', '/api/git/pull', { path: 'gitrepo' });
        check('git v0.32.0: pull diverged remote lokal tetap ditolak sebelum transport', pullDiv.status === 400 && /https/.test(pullDiv.data.error || ''), JSON.stringify(pullDiv.data));
        r = await req('GET', '/api/git/status?path=');
        check('git: folder bukan repo -> repo false (kartu disembunyikan)', r.status === 200 && r.data.repo === false, JSON.stringify(r.data));
      }
    }

    // --- v0.22.0: runtime manager + proyek Git/template ---
    {
      const { parseVersion, installArgs, RUNTIMES } = require('../lib/runtime');
      check('runtime: parse versi node/php/python/go',
        parseVersion('node', 'v26.14.0') === '26.14.0'
        && parseVersion('php', 'PHP 8.5.13 (cli) (built: Jan  1 2026)') === '8.5.13'
        && parseVersion('python', 'Python 3.13.5') === '3.13.5'
        && parseVersion('go', 'go version go1.25.1 android/arm64') === '1.25.1'
        && parseVersion('node', 'bukan versi') === null);
      check('runtime: argumen pasang tetap per paket Termux',
        RUNTIMES.length === 4
        && JSON.stringify(installArgs(RUNTIMES[0])) === '["pkg","install","-y","nodejs"]'
        && JSON.stringify(installArgs(RUNTIMES[1])) === '["pkg","install","-y","php"]'
        && JSON.stringify(installArgs(RUNTIMES[2])) === '["pkg","install","-y","python"]'
        && JSON.stringify(installArgs(RUNTIMES[3])) === '["pkg","install","-y","golang"]');
      r = await req('GET', '/api/runtimes');
      const nodeRt = Array.isArray(r.data) ? r.data.find((x) => x.id === 'node') : null;
      check('runtime: daftar terdeteksi (node terpasang + versi)',
        r.status === 200 && Array.isArray(r.data) && r.data.length === 4
        && !!nodeRt && nodeRt.installed === true && /^\d+\.\d+\.\d+/.test(nodeRt.version || '')
        && r.data.every((x) => typeof x.installed === 'boolean' && x.install && x.install.state),
        JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/runtimes/install', { id: 'ruby' });
      check('runtime: id tak dikenal ditolak 400', r.status === 400, JSON.stringify(r.data));

      const { validateCloneUrl, validateFolder } = require('../lib/starter');
      const rejects = (fn) => { try { fn(); return false; } catch { return true; } };
      check('starter: URL clone hanya https publik tanpa kredensial',
        validateCloneUrl('https://github.com/pemilik/repo.git').startsWith('https://github.com/')
        && rejects(() => validateCloneUrl('git@github.com:pemilik/repo.git'))
        && rejects(() => validateCloneUrl('ssh://git@github.com/pemilik/repo.git'))
        && rejects(() => validateCloneUrl('file:///data/repo'))
        && rejects(() => validateCloneUrl('http://github.com/pemilik/repo.git'))
        && rejects(() => validateCloneUrl('https://user:rahasia@github.com/pemilik/repo.git'))
        && rejects(() => validateCloneUrl('ext::sh -c id')));
      check('starter: folder proyek tidak bisa keluar jail',
        validateFolder('proyekku') === 'proyekku'
        && rejects(() => validateFolder('../kabur'))
        && rejects(() => validateFolder('data/proyek'))
        && rejects(() => validateFolder('')));
      r = await req('POST', '/api/projects/clone', { url: 'git@github.com:pemilik/repo.git', folder: 'clone-tolak' });
      check('starter: clone ssh ditolak API + folder tidak dibuat',
        r.status === 400 && !fs.existsSync(path.join(rootDir, 'clone-tolak')), JSON.stringify(r.data));

      r = await req('POST', '/api/projects/template', { kind: 'node', folder: 'starter-node' });
      check('starter: template Node membuat berkas + saran perintah/env',
        r.status === 201 && r.data.kind === 'server'
        && JSON.stringify(r.data.command) === '["npm","start"]'
        && r.data.env && r.data.env.PORT === '3000'
        && fs.existsSync(path.join(rootDir, 'starter-node', 'package.json'))
        && fs.existsSync(path.join(rootDir, 'starter-node', 'index.js')),
        JSON.stringify(r.data));
      r = await req('POST', '/api/projects/template', { kind: 'node', folder: 'starter-node' });
      check('starter: folder berisi ditolak 409 (tidak ditimpa)', r.status === 409, JSON.stringify(r.data));
      r = await req('POST', '/api/projects/template', { kind: 'static', folder: 'starter-statis' });
      check('starter: template statis diarahkan ke Hosting',
        r.status === 201 && r.data.kind === 'static' && r.data.command === null
        && fs.existsSync(path.join(rootDir, 'starter-statis', 'index.html')), JSON.stringify(r.data));
      r = await req('POST', '/api/projects/template', { kind: 'php', folder: 'starter-php' });
      check('starter: template PHP tidak ada (ditolak pemilik)', r.status === 400 && !fs.existsSync(path.join(rootDir, 'starter-php')));

      const html22 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs22 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.22.0: UI runtime + clone/template + versi',
        html22.includes('id="runtimeList"') && html22.includes('Buat dari Git atau Template')
        && html22.includes('id="cloneUrl"') && html22.includes('data-starter="node"')
        && !html22.includes('data-starter="php"')
        && appJs22.includes('loadRuntimes') && appJs22.includes('prefillProjectForm')
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.23.0: manajer database MariaDB/PostgreSQL/SQLite ---
    {
      const dbLib = require('../lib/databases');
      const rejectsDb = (fn) => { try { fn(); return false; } catch { return true; } };
      check('database: identifier ketat + nama cadangan ditolak',
        dbLib.validateIdentifier('toko_2', 'Nama database') === 'toko_2'
        && rejectsDb(() => dbLib.validateIdentifier('Toko', 'Nama database'))
        && rejectsDb(() => dbLib.validateIdentifier('2toko', 'Nama database'))
        && rejectsDb(() => dbLib.validateIdentifier('toko;DROP', 'Nama database'))
        && rejectsDb(() => dbLib.validateIdentifier('root', 'Nama pengguna'))
        && rejectsDb(() => dbLib.validateIdentifier('a'.repeat(33), 'Nama database')));
      const mariaSql = dbLib.buildCreateSql('mariadb', { database: 'toko', username: 'toko_user', password: "a'b\\c" });
      const pgSql = dbLib.buildCreateSql('postgresql', { database: 'toko', username: 'toko_user', password: 'rahasia' });
      check('database: SQL buat MariaDB (user 127.0.0.1+localhost, grant, literal ter-escape)',
        mariaSql.includes("CREATE USER 'toko_user'@'127.0.0.1'")
        && mariaSql.includes("CREATE USER 'toko_user'@'localhost'")
        && mariaSql.includes('CREATE DATABASE `toko`')
        && mariaSql.includes('GRANT ALL PRIVILEGES ON `toko`.*')
        && mariaSql.includes("'a''b\\\\c'"));
      check('database: SQL buat PostgreSQL (role login + database owner)',
        pgSql.includes('CREATE ROLE "toko_user" LOGIN PASSWORD')
        && pgSql.includes('CREATE DATABASE "toko" OWNER "toko_user"'));
      check('database: SQL hapus + database sistem dikenali',
        dbLib.buildDropSql('mariadb', { database: 'toko', username: 'toko_user', dropUser: true }).includes('DROP DATABASE `toko`')
        && dbLib.buildDropSql('postgresql', { database: 'toko', username: 'toko_user', dropUser: true }).includes('WITH (FORCE)')
        && dbLib.isSystemDatabase('mariadb', 'mysql') && dbLib.isSystemDatabase('postgresql', 'postgres')
        && !dbLib.isSystemDatabase('mariadb', 'toko'));
      check('database: URL koneksi + parse versi tiga mesin',
        dbLib.connectionUrl('mariadb', { username: 'u', password: 'p@ss', database: 'toko' }) === 'mysql://u:p%40ss@127.0.0.1:3306/toko'
        && dbLib.connectionUrl('postgresql', { username: 'u', password: 'p', database: 'toko' }) === 'postgresql://u:p@127.0.0.1:5432/toko'
        && dbLib.parseDbVersion('mariadb', 'mariadbd  Ver 11.4.2-MariaDB for android') === '11.4.2-MariaDB'
        && dbLib.parseDbVersion('postgresql', 'postgres (PostgreSQL) 16.4') === '16.4'
        && dbLib.parseDbVersion('sqlite', '3.45.1 2024-01-30') === '3.45.1');
      r = await req('GET', '/api/databases');
      check('database: status tiga mesin terdeteksi jujur',
        r.status === 200 && Array.isArray(r.data) && r.data.length === 3
        && r.data.every((e) => typeof e.installed === 'boolean' && typeof e.running === 'boolean' && e.job)
        && r.data.find((e) => e.id === 'mariadb').port === 3306
        && r.data.find((e) => e.id === 'postgresql').port === 5432,
        JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/databases/create', { engine: 'mariadb', name: 'Toko;DROP', username: 'x' });
      check('database: buat dengan nama tidak valid ditolak 400', r.status === 400, JSON.stringify(r.data));
      r = await req('POST', '/api/databases/drop', { engine: 'postgresql', name: 'toko', confirmName: 'lain' });
      check('database: hapus tanpa ketik ulang nama ditolak 400', r.status === 400, JSON.stringify(r.data));
      r = await req('POST', '/api/databases/drop', { engine: 'mariadb', name: 'mysql', confirmName: 'mysql' });
      check('database: database sistem tidak dapat dihapus', r.status === 400, JSON.stringify(r.data));
      r = await req('POST', '/api/databases/sqlite/create', { path: 'sqlite-tes/toko.db' });
      check('sqlite: buat berkas baru di jail', r.status === 201 && fs.existsSync(path.join(rootDir, 'sqlite-tes', 'toko.db')), JSON.stringify(r.data));
      r = await req('POST', '/api/databases/sqlite/create', { path: 'sqlite-tes/toko.db' });
      check('sqlite: berkas ada ditolak 409 (tidak ditimpa)', r.status === 409, JSON.stringify(r.data));
      r = await req('POST', '/api/databases/sqlite/create', { path: 'sqlite-tes/bukan.txt' });
      check('sqlite: ekstensi asing ditolak 400', r.status === 400, JSON.stringify(r.data));
      r = await req('GET', '/api/databases/sqlite');
      check('sqlite: daftar menemukan berkas + ukuran',
        r.status === 200 && (r.data.files || []).some((f) => f.path === 'sqlite-tes/toko.db' && typeof f.size === 'number'),
        JSON.stringify(r.data).slice(0, 200));
      r = await req('GET', '/api/databases/sqlite/tables?path=' + encodeURIComponent('sqlite-tes/toko.db'));
      check('sqlite: tabel berkas kosong terbaca (atau jujur bila CLI absen)',
        r.status === 200 && (Array.isArray(r.data.tables) || r.data.tables === null), JSON.stringify(r.data));
      r = await req('GET', '/api/databases/sqlite/tables?path=' + encodeURIComponent('../kabur.db'));
      check('sqlite: path keluar jail ditolak', r.status === 400, JSON.stringify(r.data));
      // Backup: dump ikut, data mentah mesin tidak.
      {
        const { createBackup } = require('../lib/backup');
        const { readZip } = require('../lib/zipread');
        const bDir = fs.mkdtempSync(path.join(tmp, 'db-backup-'));
        const bCfg = path.join(bDir, 'config'); const bData = path.join(bDir, 'data');
        fs.mkdirSync(path.join(bData, 'databases', 'mariadb'), { recursive: true });
        fs.mkdirSync(path.join(bData, 'databases', 'dumps'), { recursive: true });
        fs.writeFileSync(path.join(bData, 'databases', 'mariadb', 'ibdata1'), 'mentah');
        fs.writeFileSync(path.join(bData, 'databases', 'mariadb.sock'), '');
        fs.writeFileSync(path.join(bData, 'databases', 'dumps', 'mariadb.sql'), '-- dump');
        fs.writeFileSync(path.join(bData, 'databases', 'dumps', 'status.json'), '{}');
        const names = readZip(createBackup({ configDir: bCfg, dataDir: bData, version: 'tes' }).buildZipBuffer()).map((e) => e.name);
        check('database: backup memuat dump, mengecualikan data mentah + socket',
          names.includes('data/databases/dumps/mariadb.sql')
          && names.includes('data/databases/dumps/status.json')
          && !names.some((n) => n.includes('ibdata1') || n.endsWith('.sock')),
          names.join(','));
      }
      const html23 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs23 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.23.0: UI database + SQLite + versi',
        html23.includes('id="databaseList"') && html23.includes('id="sqliteList"')
        && html23.includes('id="sqliteCreate"') && html23.includes('<strong>Database:</strong>')
        && appJs23.includes('loadDatabases') && appJs23.includes('data-db-create')
        && appJs23.includes('hanya ditampilkan sekali')
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.24.0: rute Cloudflare Tunnel + reverse proxy hostname lokal ---
    {
      const cf = require('../lib/cfroutes');
      const rejectsCf = (fn) => { try { fn(); return false; } catch { return true; } };
      check('rute: hostname FQDN valid, wildcard/tanpa titik/label buruk ditolak',
        cf.validateHostname('Blog.Contoh.COM.') === 'blog.contoh.com'
        && rejectsCf(() => cf.validateHostname('*.contoh.com'))
        && rejectsCf(() => cf.validateHostname('blogku'))
        && rejectsCf(() => cf.validateHostname('-blog.contoh.com'))
        && rejectsCf(() => cf.validateHostname('blog..com')));
      check('rute: port database/panel/proxy diblokir, port layanan lolos',
        cf.validateRoutePort(8100, { panelPort: 8080, proxyPort: 8090 }) === 8100
        && rejectsCf(() => cf.validateRoutePort(3306, { panelPort: 8080, proxyPort: 8090 }))
        && rejectsCf(() => cf.validateRoutePort(5432, { panelPort: 8080, proxyPort: 8090 }))
        && rejectsCf(() => cf.validateRoutePort(8080, { panelPort: 8080, proxyPort: 8090 }))
        && rejectsCf(() => cf.validateRoutePort(8090, { panelPort: 8080, proxyPort: 8090 }))
        && rejectsCf(() => cf.validateRoutePort(80, { panelPort: 8080, proxyPort: 8090 })));
      const ingress0 = [
        { hostname: 'lama.contoh.com', service: 'http://localhost:8101' },
        { hostname: 'blog.contoh.com', service: 'http://localhost:9999' },
        { service: 'http_status:404' },
      ];
      const ingress1 = cf.buildIngress(ingress0, 'blog.contoh.com', 8100);
      check('rute: ingress mempertahankan aturan lain, mengganti hostname sama, catch-all terakhir',
        ingress1.length === 3
        && ingress1[0].hostname === 'lama.contoh.com'
        && ingress1[1].hostname === 'blog.contoh.com' && ingress1[1].service === 'http://localhost:8100'
        && ingress1[2].service === 'http_status:404' && !ingress1[2].hostname
        && cf.parseRoutes(ingress1)[1].port === 8100
        && cf.removeFromIngress(ingress1, 'blog.contoh.com').length === 2);
      check('rute: record DNS CNAME ke cfargotunnel + zona terpanjang dipilih',
        JSON.stringify(cf.buildDnsRecord('blog.contoh.com', 'tid-123'))
          === JSON.stringify({ type: 'CNAME', name: 'blog.contoh.com', content: 'tid-123.cfargotunnel.com', proxied: true, ttl: 1 })
        && cf.findZoneForHostname([{ id: 'z1', name: 'contoh.com' }, { id: 'z2', name: 'sub.contoh.com' }], 'blog.sub.contoh.com').id === 'z2'
        && cf.findZoneForHostname([{ id: 'z1', name: 'lain.com' }], 'blog.contoh.com') === null);
      // Klien CF dengan fetch palsu: tambah rute = PUT ingress + POST DNS,
      // token hanya di header Authorization, tidak di body/URL.
      {
        const calls = [];
        let ingressState = [{ service: 'http_status:404' }];
        const fakeFetch = async (url, opts = {}) => {
          calls.push({ url, method: opts.method || 'GET', headers: opts.headers, body: opts.body });
          const json = (result) => ({ ok: true, status: 200, json: async () => ({ success: true, result }) });
          if (url.includes('/configurations') && (opts.method || 'GET') === 'GET') return json({ config: { ingress: ingressState } });
          if (url.includes('/configurations') && opts.method === 'PUT') { ingressState = JSON.parse(opts.body).config.ingress; return json({ config: { ingress: ingressState } }); }
          if (url.includes('/zones?')) return json([{ id: 'zone1', name: 'contoh.com' }]);
          if (url.includes('/dns_records?')) return json([]);
          if (url.includes('/dns_records') && opts.method === 'POST') return json({ id: 'rec1' });
          return json([]);
        };
        const stubTunnel = {
          readSecrets: () => ({ connectorToken: '', apiToken: 'token-api-rahasia-tes', accountId: 'a'.repeat(32), tunnelId: 'b'.repeat(36).replace(/b/g, 'b') }),
        };
        const client = cf.createCfRoutes({ tunnel: stubTunnel, panelPort: 8080, getProxyPort: () => 8090, fetchImpl: fakeFetch });
        const added = await client.addRoute({ hostname: 'blog.contoh.com', port: 8100 });
        check('rute: tambah rute via API palsu (PUT ingress + CNAME dibuat, token hanya di header)',
          added.ok === true && added.dns.action === 'dibuat' && added.routes[0].port === 8100
          && calls.some((c) => c.method === 'PUT' && c.url.includes('/configurations'))
          && calls.some((c) => c.method === 'POST' && c.url.includes('/zones/zone1/dns_records'))
          && calls.every((c) => c.headers.Authorization === 'Bearer token-api-rahasia-tes')
          && calls.every((c) => !String(c.url).includes('token-api-rahasia-tes') && !String(c.body || '').includes('token-api-rahasia-tes')),
          JSON.stringify(calls.map((c) => c.method + ' ' + c.url)));
      }
      // Token tersimpan 0600 + tidak pernah dikembalikan API + log tersensor.
      const fakeConnector = 'token-konektor-rahasia-tes-1234567890';
      const fakeApi = 'token-api-rahasia-tes-1234567890';
      r = await req('POST', '/api/tunnel/token', { connectorToken: fakeConnector });
      check('tunnel token: simpan token konektor, respons tanpa nilai token',
        r.status === 200 && r.data.hasConnectorToken === true && !JSON.stringify(r.data).includes(fakeConnector),
        JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/tunnel/api-token', { apiToken: fakeApi });
      check('tunnel token: simpan token API, respons tanpa nilai token',
        r.status === 200 && r.data.hasApiToken === true && !JSON.stringify(r.data).includes(fakeApi));
      const tunnelFile = path.join(configDir, 'tunnel.json');
      check('tunnel token: config/tunnel.json mode 0600',
        fs.existsSync(tunnelFile) && (fs.statSync(tunnelFile).mode & 0o777) === 0o600,
        fs.existsSync(tunnelFile) ? String((fs.statSync(tunnelFile).mode & 0o777).toString(8)) : 'tidak ada');
      r = await req('GET', '/api/tunnel');
      check('tunnel token: status hanya keberadaan token + mode',
        r.status === 200 && r.data.hasConnectorToken === true && r.data.hasApiToken === true
        && typeof r.data.mode === 'string' && !JSON.stringify(r.data).includes(fakeConnector)
        && !JSON.stringify(r.data).includes(fakeApi));
      {
        const { createTunnel } = require('../lib/tunnel');
        const tDir = fs.mkdtempSync(path.join(tmp, 'tunnel-unit-'));
        const t = createTunnel(8080, { configDir: tDir });
        t.setConnectorToken(fakeConnector);
        check('tunnel token: redact menyensor token dari teks log',
          !t.redact('bocor ' + fakeConnector + ' di sini').includes(fakeConnector)
          && t.getStatus().hasConnectorToken === true
          && !JSON.stringify(t.getStatus()).includes(fakeConnector));
      }
      r = await req('GET', '/api/tunnel/routes');
      check('rute: belum pilih tunnel -> configured false jujur',
        r.status === 200 && r.data.configured === false && Array.isArray(r.data.routes));
      r = await req('POST', '/api/tunnel/routes', { hostname: 'blog.contoh.com', port: 3306 });
      check('rute: port database ditolak 400 sebelum memanggil Cloudflare', r.status === 400, JSON.stringify(r.data));
      r = await req('POST', '/api/tunnel/routes', { hostname: 'bukan domain', port: 8100 });
      check('rute: hostname tidak valid ditolak 400', r.status === 400, JSON.stringify(r.data));
      // Reverse proxy: unit matching/header + live proxy ke server lokal.
      const proxyLib = require('../lib/proxy');
      check('proxy: hostname lokal satu label boleh, port tujuan database/proxy diblokir',
        proxyLib.validateProxyHostname('Blogku.local') === 'blogku.local'
        && proxyLib.validateProxyHostname('blogku') === 'blogku'
        && rejectsCf(() => proxyLib.validateTargetPort(3306, 8090))
        && rejectsCf(() => proxyLib.validateTargetPort(8090, 8090))
        && proxyLib.normalizeHostHeader('Blogku.LOCAL:8090') === 'blogku.local'
        && proxyLib.matchMapping([{ hostname: 'blogku.local', port: 8100 }], 'blogku.local:8090').port === 8100
        && proxyLib.matchMapping([{ hostname: 'blogku.local', port: 8100 }], 'asing.local') === null);
      {
        const upstream = http.createServer((req2, res2) => {
          res2.writeHead(200, { 'Content-Type': 'application/json' });
          res2.end(JSON.stringify({ host: req2.headers.host, xfh: req2.headers['x-forwarded-host'], xff: req2.headers['x-forwarded-for'], xfp: req2.headers['x-forwarded-proto'] }));
        });
        await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
        const upPort = upstream.address().port;
        const pDir = fs.mkdtempSync(path.join(tmp, 'proxy-unit-'));
        const px = proxyLib.createProxy({ dataDir: pDir, panelPort: PORT });
        const pxPort = await freePort();
        px.setSettings({ port: pxPort, lan: false });
        px.addMapping({ hostname: 'blogku.local', port: upPort, label: 'Tes' });
        await px.start();
        const viaProxy = await new Promise((resolve) => {
          const rq = http.request({ host: '127.0.0.1', port: pxPort, path: '/', headers: { Host: 'blogku.local:' + pxPort } }, (res2) => {
            let body = '';
            res2.on('data', (c) => { body += c; });
            res2.on('end', () => resolve({ status: res2.statusCode, body }));
          });
          rq.on('error', (e) => resolve({ status: 0, body: e.message }));
          rq.end();
        });
        const unknownHost = await new Promise((resolve) => {
          const rq = http.request({ host: '127.0.0.1', port: pxPort, path: '/', headers: { Host: 'asing.local' } }, (res2) => {
            res2.resume();
            res2.on('end', () => resolve(res2.statusCode));
          });
          rq.on('error', () => resolve(0));
          rq.end();
        });
        check('proxy: live meneruskan Host + X-Forwarded-*, host asing 404',
          viaProxy.status === 200 && viaProxy.body.includes('"xfh":"blogku.local:' + pxPort + '"')
          && viaProxy.body.includes('"xfp":"http"') && viaProxy.body.includes('127.0.0.1')
          && unknownHost === 404,
          viaProxy.body + ' unknown=' + unknownHost);
        await px.stop();
        upstream.close();
      }
      // Proxy lewat API server tes (port ephemeral, temuan 51).
      const proxyApiPort = await freePort();
      r = await req('POST', '/api/proxy/settings', { port: proxyApiPort, lan: false });
      check('proxy API: pengaturan port/LAN tersimpan', r.status === 200 && r.data.port === proxyApiPort && r.data.lan === false);
      r = await req('POST', '/api/proxy/mappings', { hostname: 'lokal.local', port: 18102, label: 'Lokal' });
      const mappingId = r.data.mapping && r.data.mapping.id;
      check('proxy API: tambah pemetaan', r.status === 201 && !!mappingId && r.data.mappings.length === 1, JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/proxy/mappings', { hostname: 'lokal.local', port: 18102 });
      check('proxy API: hostname ganda ditolak 409', r.status === 409, JSON.stringify(r.data));
      r = await req('POST', '/api/proxy/start', {});
      check('proxy API: nyala bind loopback', r.status === 200 && r.data.running === true && r.data.boundHost === '127.0.0.1' && r.data.boundPort === proxyApiPort);
      r = await req('POST', '/api/proxy/stop', {});
      check('proxy API: berhenti + enabled mati', r.status === 200 && r.data.running === false && r.data.enabled === false);
      r = await req('DELETE', '/api/proxy/mappings', { id: mappingId });
      check('proxy API: hapus pemetaan', r.status === 200 && r.data.mappings.length === 0);
      const html24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.24.0: UI mode token + rute + reverse proxy + versi',
        html24.includes('Tunnel Mode Token (Hostname Sendiri)') && html24.includes('Rute Hostname Publik')
        && html24.includes('Reverse Proxy Hostname Lokal') && html24.includes('id="cfRouteList"')
        && html24.includes('id="proxyList"') && html24.includes('<strong>Rute hostname publik</strong>')
        && appJs24.includes('loadCfRoutes') && appJs24.includes('renderProxy')
        && appJs24.includes('startTunnelMode')
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.21.1: bug layout Pengaturan (user-agent sesi melebar) ---
    {
      const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.21.1: meta sesi membungkus + pengaman overflow-x clip',
        css.includes('.filerow .session-meta{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}')
        && css.includes('.filerow .muted{flex:0 1 auto;min-width:0;overflow-wrap:anywhere}')
        && !css.includes('.filerow .muted{flex:0 0 auto}')
        && css.includes('body{overflow-x:clip;')
        && appJs.includes('class="muted session-meta"'));
      check('v0.21.1: label browser ramah, UA mentah tidak dirender',
        appJs.includes('function friendlyUserAgent(ua)')
        && appJs.includes("'Chrome'") && appJs.includes("'Firefox'")
        && appJs.includes("'Browser lain'")
        && appJs.includes('esc(friendlyUserAgent(x.userAgent))')
        && !appJs.includes('esc(x.userAgent)')
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.25.0: SSH server + pembaruan + diagnostik + rotasi log ---
    {
      const { createSsh, parsePublicKey } = require('../lib/ssh');
      const { compareSemver, checkUpdates } = require('../lib/updates');
      const { buildDiagnostics } = require('../lib/diagnostics');
      const { rotateIfNeeded, appendWithRotation } = require('../lib/logrotate');
      // Kunci ed25519 sungguhan untuk tes parse/sidik jari.
      const { publicKey } = crypto.generateKeyPairSync('ed25519');
      const rawPub = publicKey.export({ type: 'spki', format: 'der' }).slice(-32);
      const blob = Buffer.concat([
        Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'),
        Buffer.from([0, 0, 0, 32]), rawPub,
      ]);
      const keyLine = 'ssh-ed25519 ' + blob.toString('base64') + ' hp-tes';
      const parsed = parsePublicKey(keyLine);
      check('v0.25.0: kunci publik terparse + sidik jari SHA256 gaya OpenSSH',
        parsed.type === 'ssh-ed25519' && parsed.comment === 'hp-tes'
        && parsed.fingerprint === 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, ''));
      let rejected = 0;
      for (const bad of ['-----BEGIN OPENSSH PRIVATE KEY----- abc', 'ssh-ed25519 bukan-base64!!', 'ssh-rsa ' + blob.toString('base64'), 'halo dunia']) {
        try { parsePublicKey(bad); } catch { rejected++; }
      }
      check('v0.25.0: kunci privat/format rusak/tipe tak cocok ditolak', rejected === 4);
      const sshHome = fs.mkdtempSync(path.join(tmp, 'ssh-unit-'));
      const fakeProcesses = { list: () => [], register() {}, update() {}, start() {}, stop: async () => {} };
      let unitPort = 8022;
      const sshUnit = createSsh({ homeDir: sshHome, processes: fakeProcesses, getPort: () => unitPort, setPort: (v) => { unitPort = v; } });
      const added = sshUnit.addKey(keyLine);
      let dupStatus = 0;
      try { sshUnit.addKey(keyLine); } catch (e) { dupStatus = e.statusCode; }
      const keysMode = fs.statSync(path.join(sshHome, '.ssh', 'authorized_keys')).mode & 0o777;
      check('v0.25.0: tambah kunci authorized_keys 0600 + duplikat 409',
        added.key.fingerprint === parsed.fingerprint && dupStatus === 409 && keysMode === 0o600
        && sshUnit.listKeys().keys.length === 1);
      const removed = sshUnit.removeKey(parsed.fingerprint);
      check('v0.25.0: hapus kunci per sidik jari', removed.removed === 1 && sshUnit.listKeys().keys.length === 0);
      const savedPath = process.env.PATH; const savedPrefix = process.env.PREFIX;
      process.env.PATH = ''; process.env.PREFIX = '/tidak-ada';
      let startStatus = 0;
      try { await sshUnit.start(); } catch (e) { startStatus = e.statusCode; }
      process.env.PATH = savedPath; if (savedPrefix === undefined) delete process.env.PREFIX; else process.env.PREFIX = savedPrefix;
      check('v0.25.0: start SSH tanpa sshd ditolak jujur 409', startStatus === 409);

      check('v0.25.0: banding semver', compareSemver('0.25.0', '0.24.9') === 1
        && compareSemver('v0.25.0', '0.25.0') === 0 && compareSemver('0.24.0', '0.25.0') === -1
        && compareSemver('bukan-versi', '0.25.0') === null);
      const upd404 = await checkUpdates({ currentVersion: '0.25.0', fetchImpl: async () => ({ status: 404, ok: false }) });
      const upd200 = await checkUpdates({
        currentVersion: '0.25.0',
        fetchImpl: async () => ({
          status: 200, ok: true,
          json: async () => ({ tag_name: 'v0.26.0', name: 'Rilis tes', body: 'catatan', html_url: 'https://github.com/keika-sy/keinode/releases/tag/v0.26.0', published_at: '2026-12-11T00:00:00Z' }),
        }),
      });
      check('v0.25.0: pembaruan repo privat jujur + rilis lebih baru terdeteksi',
        upd404.available === false && upd404.reason === 'no-release'
        && upd200.available === true && upd200.updateAvailable === true && upd200.latestVersion === '0.26.0');

      const fakeToken = 'TOKEN-PALSU-DIAGNOSTIK-1234567890';
      const diag = buildDiagnostics({
        version: '0.25.0', generatedAt: '2026-12-11T00:00:00.000Z',
        status: { hostname: 'hp-tes' },
        settings: { lanMode: false, apiToken: fakeToken },
        services: { tunnel: { connectorToken: fakeToken } },
        health: {}, incidents: [{ process: 'x', detail: 'gagal ' + fakeToken }],
        logs: { server: 'baris biasa\nTUNNEL_TOKEN=' + fakeToken + '\nAuthorization: Bearer ' + fakeToken },
        secrets: [fakeToken],
      });
      check('v0.25.0: diagnostik menyensor token palsu di semua bagian',
        !diag.includes(fakeToken) && diag.includes('[disensor]') && diag.includes('hp-tes'));

      const rotFile = path.join(tmp, 'rotasi.log');
      fs.writeFileSync(rotFile, 'x'.repeat(3000));
      const rotated = rotateIfNeeded(rotFile, 2000);
      appendWithRotation(rotFile, 'baris baru\n', 2000);
      check('v0.25.0: rotasi log melewati batas -> arsip .1 + berkas baru',
        rotated === true && fs.statSync(rotFile + '.1').size === 3000
        && fs.readFileSync(rotFile, 'utf8') === 'baris baru\n'
        && rotateIfNeeded(rotFile, 0) === false);

      r = await req('GET', '/api/ssh');
      check('v0.25.0: status SSH API + daftar kunci kosong awal',
        r.status === 200 && r.data.port === 8022 && Array.isArray(r.data.keys)
        && typeof r.data.installed === 'boolean' && typeof r.data.passwordAuth === 'string', JSON.stringify(r.data));
      r = await req('POST', '/api/ssh/keys', { key: keyLine });
      check('v0.25.0: tambah kunci lewat API', r.status === 201 && r.data.key.fingerprint === parsed.fingerprint, JSON.stringify(r));
      r = await req('POST', '/api/ssh/keys', { key: keyLine });
      check('v0.25.0: kunci duplikat API 409', r.status === 409);
      r = await req('POST', '/api/ssh/port', { port: 80 });
      check('v0.25.0: port SSH di bawah 1024 ditolak', r.status === 400);
      r = await req('POST', '/api/ssh/keys/remove', { fingerprint: parsed.fingerprint });
      check('v0.25.0: hapus kunci lewat API', r.status === 200 && r.data.removed === 1);

      r = await req('GET', '/api/updates');
      check('v0.25.0: changelog terbundel tersedia tanpa jaringan',
        r.status === 200 && r.data.currentVersion === '0.47.1'
        && Array.isArray(r.data.changelog) && r.data.changelog[0].version === '0.47.1'
        && r.data.changelog.length >= 8);

      // Tanam token palsu di config + log server: unduhan diagnostik
      // tidak boleh memuatnya di mana pun.
      fs.writeFileSync(path.join(configDir, 'tunnel.json'), JSON.stringify({ connectorToken: fakeToken }));
      fs.appendFileSync(path.join(dataDir, 'keinode.log'), 'tes diagnostik ' + fakeToken + '\n');
      const diagRes = await fetch(BASE + '/api/diagnostics/download', { headers: { Cookie: cookie } });
      const diagBuf = Buffer.from(await diagRes.arrayBuffer());
      check('v0.25.0: unduh diagnostik ZIP tanpa token palsu',
        diagRes.status === 200 && diagBuf.slice(0, 2).toString() === 'PK'
        && !diagBuf.includes(Buffer.from(fakeToken)));

      fs.mkdirSync(path.join(dataDir, 'runtimes'), { recursive: true });
      fs.writeFileSync(path.join(dataDir, 'runtimes', 'besar.log'), 'y'.repeat(1500 * 1024));
      r = await req('POST', '/api/settings/log-rotation', { logMaxMB: 1 });
      check('v0.25.0: atur rotasi log + berkas kegedean langsung dirotasi',
        r.status === 200 && r.data.logMaxMB === 1 && r.data.rotated >= 1
        && fs.existsSync(path.join(dataDir, 'runtimes', 'besar.log.1')), JSON.stringify(r.data));
      r = await req('POST', '/api/settings/log-rotation', { logMaxMB: 3 });
      check('v0.25.0: pilihan batas log tidak dikenal ditolak', r.status === 400);
      await req('POST', '/api/settings/log-rotation', { logMaxMB: 2 });

      const html25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.25.0: UI SSH/pembaruan/diagnostik/rotasi + versi',
        html25.includes('SSH Server') && html25.includes('Kunci Publik yang Diizinkan')
        && html25.includes('Periksa Pembaruan') && html25.includes('Unduh Diagnostik')
        && html25.includes('Rotasi Log') && html25.includes('Catatan Versi')
        && appJs25.includes("api('/api/ssh')") && appJs25.includes("api('/api/updates/check'")
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.25.1: panduan hostname reverse proxy + tombol Tes ---
    {
      const proxyLib251 = require('../lib/proxy');
      check('v0.25.1: *.localhost valid + terdeteksi langsung bisa dibuka, nama khusus butuh DNS',
        proxyLib251.validateProxyHostname('Blogku.localhost') === 'blogku.localhost'
        && proxyLib251.validateProxyHostname('localhost') === 'localhost'
        && proxyLib251.isLocalhostHostname('blogku.localhost') === true
        && proxyLib251.isLocalhostHostname('localhost') === true
        && proxyLib251.isLocalhostHostname('keinode.locale') === false
        && proxyLib251.isLocalhostHostname('blogku.local') === false
        && proxyLib251.isLocalhostHostname('notlocalhost') === false);

      const healthyUpstream = http.createServer((req2, res2) => { res2.writeHead(200); res2.end('sehat'); });
      await new Promise((resolve) => healthyUpstream.listen(0, '127.0.0.1', resolve));
      r = await req('POST', '/api/proxy/mappings', { hostname: 'sehat.localhost', port: healthyUpstream.address().port, label: 'Sehat' });
      const healthyEntry = r.data.mappings && r.data.mappings.find((m) => m.hostname === 'sehat.localhost');
      const healthyId = healthyEntry && healthyEntry.id;
      check('v0.25.1: tambah pemetaan .localhost lewat API', r.status === 201 && !!healthyId, JSON.stringify(r.data).slice(0, 200));
      r = await req('POST', '/api/proxy/mappings/test', { id: healthyId });
      check('v0.25.1: Tes pemetaan tujuan sehat -> Sehat + kode/ms + catatan DNS jujur',
        r.status === 200 && r.data.ok === true && r.data.label === 'Sehat'
        && r.data.httpCode >= 200 && r.data.httpCode < 400 && Number.isFinite(r.data.ms)
        && String(r.data.dnsNote).includes('resolusi DNS'), JSON.stringify(r.data));
      r = await req('POST', '/api/proxy/mappings', { hostname: 'mati.localhost', port: 18199 });
      const deadEntry = r.data.mappings && r.data.mappings.find((m) => m.hostname === 'mati.localhost');
      const deadId = deadEntry && deadEntry.id;
      r = await req('POST', '/api/proxy/mappings/test', { id: deadId });
      check('v0.25.1: Tes pemetaan tujuan mati -> Bermasalah refused',
        r.status === 200 && r.data.ok === false && r.data.label === 'Bermasalah' && r.data.error === 'refused',
        JSON.stringify(r.data));
      r = await req('POST', '/api/proxy/mappings/test', { id: 'tidak-ada' });
      check('v0.25.1: Tes pemetaan tak dikenal 404', r.status === 404);
      await req('DELETE', '/api/proxy/mappings', { id: healthyId });
      await req('DELETE', '/api/proxy/mappings', { id: deadId });
      healthyUpstream.close();

      const html251 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs251 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.25.1: panduan .localhost/NXDOMAIN/502 + badge DNS + tombol Tes + versi',
        html251.includes('blogku.localhost') && html251.includes('NXDOMAIN')
        && html251.includes('menjawab 502') && html251.includes('placeholder="Contoh: blogku.localhost"')
        && appJs251.includes('Langsung bisa dibuka di HP ini') && appJs251.includes('Butuh DNS/hosts')
        && appJs251.includes('data-proxytest') && appJs251.includes("api('/api/proxy/mappings/test'")
        && require('../package.json').version === '0.47.1');
    }

    // --- v0.25.2: konsistensi + microcopy panduan/Bantuan ---
    {
      const html252 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs252 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const catalog252 = fs.readFileSync(path.join(__dirname, '..', 'apps', 'catalog.json'), 'utf8');
      check('v0.25.2: panduan syarat/urutan di kartu fitur',
        html252.includes('Pasang runtime dulu sebelum membuat server')
        && html252.includes('Hosting tetap hanya situs statis')
        && html252.includes('Urutannya: Pasang, Siapkan Data (sekali), Start, lalu Buat Database')
        && (html252 + appJs252).includes('domain terdaftar di Cloudflare')
        && (html252 + appJs252).includes('pkg install openssh')
        && html252.includes('Tidak ada kode cadangan')
        && (html252 + appJs252).includes('izin notifikasinya diberikan'));
      check('v0.25.2: Bantuan pemecahan masalah panduan baru',
        html252.includes('Hostname proxy NXDOMAIN atau 502')
        && html252.includes('Rute publik tidak terbuka')
        && html252.includes('Database tidak dapat Start')
        && html252.includes('Badge Bermasalah')
        && html252.includes('Notifikasi tidak muncul')
        && html252.includes('SSH ditolak'));
      check('v0.25.2: pesan dinamis langkah berikut + nilai mentah absen',
        appJs252.includes('Nama folder baru (tanpa garis miring)')
        && appJs252.includes('koneksi ditolak — layanan tidak berjalan')
        && appJs252.includes('Hostname itu tidak lagi diteruskan')
        && !appJs252.includes('INCIDENT_EVENT_LABEL[i.event] || i.event')
        && !appJs252.includes('NC_STAGE_LABEL[st] || st')
        && catalog252.includes('siapa pun yang dapat menjangkau port-nya'));
      const libText252 = ['files.js', 'notes.js', 'processes.js', 'installer.js']
        .map((f) => fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8')).join('\n');
      check('v0.25.2: glosarium maksimal/Folder kerja + versi',
        !libText252.includes('(maks 512') && !libText252.includes('(maks 40') && !libText252.includes('Folder Kerja harus')
        && libText252.includes('maksimal 512 KB')
        && require('../package.json').version === '0.47.1');
    }


    // --- v0.26.0: tombol Panduan per fitur + dialog ---
    {
      const html260 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appJs260 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css260 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const topics260 = [...appJs260.matchAll(/^  '([a-z-]+)': \{ title:/gm)].map((m) => m[1]);
      const used260 = new Set([...html260.matchAll(/data-guide="([a-z-]+)"/g)].map((m) => m[1])
        .concat([...appJs260.matchAll(/guideBtn\('([a-z-]+)'\)/g)].map((m) => m[1])));
      check('v0.26.0: dialog panduan native + tutup/Esc/latar/fokus kembali',
        html260.includes('<dialog id="guideDialog"') && html260.includes('id="guideClose"')
        && html260.includes('id="guideHelpBtn"') && appJs260.includes('showModal')
        && appJs260.includes("addEventListener('close'") && appJs260.includes('guideOpener.focus()')
        && css260.includes('.guide-dialog::backdrop') && css260.includes('.guide-btn{margin-left:auto'));
      check('v0.44.2: 44 topik panduan (Terminal dicabut, +api-webhook/telegram/webdav/pengguna/speedtest/plugin/widget), semua terpakai tombol kecuali widget via Bantuan',
        topics260.length === 44 && topics260.every((t) => t === 'widget' ? !used260.has(t) : used260.has(t))
        && ['proxy', 'rute', 'database', 'runtime', 'ssh', 'totp', 'editor', 'konsol', 'backup-server'].every((t) => topics260.includes(t)));
      check('v0.26.2: isi panduan per topik (sections) + lompat Bantuan',
        appJs260.includes('g.sections.map') && appJs260.includes("showView('bantuan')")
        && appJs260.includes('NXDOMAIN')
        && appJs260.includes('tetap hanya situs statis'));
      check('v0.26.3: tombol Panduan ikon ? saja di kepala kartu + versi',
        (html260.match(/data-guide=/g) || []).length >= 33
        && !html260.includes('Panduan</button>')
        && html260.includes('data-fa="circle-question"')
        && require('../package.json').version === '0.47.1');
      check('v0.26.1: posisi Panduan satu aturan pojok kanan, tidak turun baris',
        css260.includes('.card h3:has(> .guide-btn),.card h4:has(> .guide-btn){display:flex;align-items:flex-start;gap:var(--sp-2);flex-wrap:nowrap;overflow-wrap:anywhere;min-width:0}')
        && css260.includes('.btn.small.guide-btn{margin-left:auto;flex:0 0 auto;width:44px;height:44px')
        && css260.includes('.log-toolbar{display:flex;align-items:stretch;gap:var(--sp-2)') && !html260.includes('guide-row')
        && html260.includes('Pengelola Berkas <button') && html260.includes('Katalog Aplikasi <button')
        && html260.includes('Ekspor Diagnostik <button') && html260.includes('id="procFormTitle"')
        && !html260.includes('data-guide="berkas" aria-haspopup="dialog"><i data-fa="circle-question" class="ic ic-inline"></i></button><button'));
      check('v0.26.3: aria-label + title Panduan bertopik statis + dinamis',
        appJs260.includes("aria-label=\"Panduan: ${esc(t)}\"")
        && appJs260.includes('title="Panduan: ${esc(t)}"')
        && appJs260.includes("b.setAttribute('aria-label', 'Panduan: ' + g.title)")
        && appJs260.includes("b.setAttribute('title', 'Panduan: ' + g.title)"));
      check('v0.26.2: judul generik templat dilarang, judul spesifik per fitur ada',
        !appJs260.includes("['Untuk apa'") && !appJs260.includes("['Syarat'")
        && !appJs260.includes("['Langkah'") && !appJs260.includes("['Kalau gagal'")
        && appJs260.includes('Server terkelola itu apa')
        && appJs260.includes('502 atau NXDOMAIN?')
        && appJs260.includes('PHP di sini bukan Hosting PHP')
        && appJs260.includes('keinode.localhost'));
      {
        const headings262 = [...appJs260.matchAll(/\['([^']+)', '(?:p|ul|ol)'/g)].map((m) => m[1]);
        check('v0.36.0: 44 topik panduan, semua judul bagian unik (tanpa set identik)',
          headings262.length >= 123 && headings262.length <= 200
          && new Set(headings262).size === headings262.length
          && !appJs260.includes('Tidak ada syarat khusus')
          && !appJs260.includes('Mendaftarkan program sebagai'));
      }
      check('v0.26.3: tombol Panduan tanpa teks terlihat, ikon saja (statis + dinamis)',
        !html260.includes('Panduan</button>')
        && !appJs260.includes("} Panduan</button>")
        && appJs260.includes("faIcon('circle-question', 'ic ic-inline')}</button>")
        && css260.includes('.guide-btn{margin-left:auto;flex:0 0 auto;width:44px;height:44px;min-height:44px;padding:0')
        && css260.includes('.guide-btn .ic{width:20px;height:20px}'));
      check('v0.26.3: Terminal tanpa tombol/topik Panduan, Bantuan Terminal tetap ada',
        !html260.includes('data-guide="terminal"')
        && !topics260.includes('terminal')
        && html260.includes('data-fa="terminal" class="ic ic-inline"></i> Terminal</summary>'));
    }

    // --- backend-core hardening: penjaga regresi audit ---
    {
      const { createAuth } = require('../lib/auth');
      const totpLib = require('../lib/totp');
      const { createFiles } = require('../lib/files');
      const { createShares } = require('../lib/shares');
      const { createTrash } = require('../lib/trash');
      const { createBackup } = require('../lib/backup');
      const { createZip, crc32 } = require('../lib/zip');
      const { readZip, extractZip } = require('../lib/zipread');
      const { extractArchive } = require('../lib/archive');
      const { redactText } = require('../lib/diagnostics');
      const zlib = require('zlib');
      const rejectsWith = async (fn, re) => {
        try { await fn(); return false; } catch (e) { return !re || re.test(e.message || ''); }
      };

      // Auth: lockout paralel, korup fail-closed, plafon panjang, cookie rusak.
      {
        const dir = fs.mkdtempSync(path.join(tmp, 'auth-hard-'));
        const a = createAuth(dir);
        a.setup('tester', 'password-tes-kuat');
        const results = await Promise.allSettled(
          Array.from({ length: 30 }, () => a.login('tester', 'salah-terus', '10.9.9.9')));
        // Semaphore scrypt (maks 4) menolak kelebihan paralel 429
        // sebelum tercatat gagal; kegagalan berikutnya yang
        // benar-benar terverifikasi mengunci bucket-nya.
        for (let i = 0; i < 3; i++) {
          try { await a.login('tester', 'salah-terus', '10.9.9.9'); } catch { /* menuju kunci */ }
        }
        const lockedAfter = await rejectsWith(() => a.login('tester', 'password-tes-kuat', '10.9.9.9'));
        let lockStatus = 0;
        try { await a.login('tester', 'password-tes-kuat', '10.9.9.9'); } catch (e) { lockStatus = e.statusCode; }
        check('hardening auth: 30 login salah paralel mengunci bucket (password benar sesudahnya 429)',
          results.some((x) => x.status === 'rejected' && x.reason.statusCode === 429) && lockedAfter && lockStatus === 429,
          JSON.stringify(results.map((x) => x.status)));
        check('hardening auth: auth.json atomik mode 0600 tanpa sisa tmp',
          (fs.statSync(path.join(dir, 'auth.json')).mode & 0o777) === 0o600
          && !fs.readdirSync(dir).some((n) => n.includes('.tmp')));
        check('hardening auth: username/password raksasa ditolak generik + plafon setup',
          await rejectsWith(() => a.login('x'.repeat(10000), 'password-tes-kuat', '10.9.9.8'), /salah/)
          && await rejectsWith(() => a.login('tester', 'x'.repeat(5000), '10.9.9.8'), /salah/)
          && await rejectsWith(() => createAuth(fs.mkdtempSync(path.join(tmp, 'auth-cap-'))).setup('u'.repeat(129), 'password-tes-kuat'), /maksimal 128/)
          && await rejectsWith(() => createAuth(fs.mkdtempSync(path.join(tmp, 'auth-cap2-'))).setup('tester', 'x'.repeat(1025)), /maksimal 1024/));
        check('hardening auth: cookie rusak persen tidak melempar (sesi null)',
          a.getSession({ headers: { cookie: 'keinode_session=%E0%A4%A' } }) === null);

        const corruptDir = fs.mkdtempSync(path.join(tmp, 'auth-corrupt-'));
        fs.writeFileSync(path.join(corruptDir, 'auth.json'), '{rusak');
        const ca = createAuth(corruptDir);
        check('hardening auth: auth.json korup fail-closed (setup tertutup + error jelas)',
          ca.isSetup() === true
          && await rejectsWith(() => ca.setup('penyerang', 'password-penyerang'), /rusak/)
          && await rejectsWith(() => ca.login('penyerang', 'password-penyerang', '10.0.0.1'), /rusak/)
          && fs.readFileSync(path.join(corruptDir, 'auth.json'), 'utf8') === '{rusak');
        const freshDir = fs.mkdtempSync(path.join(tmp, 'auth-fresh-'));
        const fa = createAuth(freshDir);
        check('hardening auth: auth.json belum ada = setup terbuka',
          fa.isSetup() === false && !!fa.setup('tester', 'password-tes-kuat'));
      }

      // TOTP: replay bersamaan hanya satu yang lolos.
      {
        const dir = fs.mkdtempSync(path.join(tmp, 'totp-hard-'));
        const a = createAuth(dir);
        a.setup('tester', 'password-tes-kuat');
        const tok = await a.login('tester', 'password-tes-kuat', '10.1.1.1');
        const setup2fa = await a.beginTotpSetup(tok, 'password-tes-kuat');
        const counter = Math.floor(Date.now() / 30000);
        await a.enableTotp(tok, 'password-tes-kuat', totpLib.codeForCounter(setup2fa.secret, counter));
        const nextCode = totpLib.codeForCounter(setup2fa.secret, counter + 1);
        const both = await Promise.allSettled([
          a.login('tester', 'password-tes-kuat', '10.1.1.2', { totpCode: nextCode }),
          a.login('tester', 'password-tes-kuat', '10.1.1.2', { totpCode: nextCode }),
        ]);
        check('hardening totp: dua login bersamaan kode sama — tepat satu lolos',
          both.filter((x) => x.status === 'fulfilled').length === 1
          && both.filter((x) => x.status === 'rejected').length === 1,
          JSON.stringify(both.map((x) => x.status)));
      }

      // Berkas rahasia: satu helper di semua jalur (config/data di dalam jail).
      const root2 = fs.mkdtempSync(path.join(tmp, 'files-hard-'));
      const cfg2 = path.join(root2, 'app', 'config');
      const data2 = path.join(root2, 'app', 'data');
      fs.mkdirSync(cfg2, { recursive: true });
      fs.mkdirSync(data2, { recursive: true });
      fs.writeFileSync(path.join(cfg2, 'auth.json'), JSON.stringify({ username: 'x', salt: 's', hash: 'needle-rahasia-xyz' }));
      fs.writeFileSync(path.join(cfg2, 'tunnel.json'), JSON.stringify({ connectorToken: 'needle-rahasia-xyz' }));
      fs.writeFileSync(path.join(data2, 'shares.json'), '[]');
      fs.writeFileSync(path.join(root2, 'app', 'ok.txt'), 'needle-rahasia-xyz di berkas biasa');
      const files2 = createFiles(root2, { configDir: cfg2, dataDir: data2 });
      check('hardening secret: isSecretPath berkas/folder pemuat/subpohon config-data',
        files2.isSecretPath(path.join(cfg2, 'auth.json'))
        && files2.isSecretPath(path.join(root2, 'app'))
        && files2.isSecretPath(path.join(data2, 'shares.json'))
        && !files2.isSecretPath(path.join(root2, 'app', 'ok.txt')));
      check('hardening secret: baca/tulis/buat/mkdir/rename/upload/hapus ke config-data ditolak',
        await rejectsWith(() => files2.readText('app/config/auth.json'))
        && await rejectsWith(() => files2.writeText('app/config/evil.txt', 'x'))
        && await rejectsWith(() => files2.createText('app/config/evil.txt'))
        && await rejectsWith(() => files2.mkdir('app/data/evil'))
        && await rejectsWith(() => files2.rename('app/ok.txt', 'app/config/ok.txt'))
        && await rejectsWith(() => files2.rename('app', 'app2'))
        && await rejectsWith(() => files2.saveUpload('app/config', 'evil.txt', Buffer.from('x')))
        && await rejectsWith(() => files2.remove('app/config'))
        && !fs.existsSync(path.join(cfg2, 'evil.txt')));
      {
        const found = await files2.searchContent('needle-rahasia-xyz', '');
        check('hardening secret: pencarian isi tidak membocorkan cuplikan auth.json/tunnel.json',
          found.matches.length === 1 && found.matches[0].path === 'app/ok.txt',
          JSON.stringify(found.matches));
        const shares2 = createShares(data2, files2);
        const okShare = shares2.create({ path: 'app/ok.txt' });
        check('hardening secret: share auth.json + subpohon data ditolak, berkas biasa bisa',
          !!okShare.token
          && await rejectsWith(() => shares2.create({ path: 'app/config/auth.json' }))
          && await rejectsWith(() => shares2.create({ path: 'app/data/shares.json' })));
        fs.unlinkSync(path.join(root2, 'app', 'ok.txt'));
        fs.symlinkSync(path.join(cfg2, 'auth.json'), path.join(root2, 'app', 'ok.txt'));
        check('hardening secret: share lama yang berkasnya diganti symlink ke auth.json tidak dilayani',
          shares2.tryServe(okShare.token) === null);
        fs.unlinkSync(path.join(root2, 'app', 'ok.txt'));
        fs.writeFileSync(path.join(root2, 'app', 'ok.txt'), 'biasa lagi');
        const trash2 = createTrash({ dataDir: data2, files: files2, protectedPaths: [path.join(cfg2, 'auth.json')] });
        check('hardening secret: tong sampah menolak folder pemuat rahasia + auth.json',
          await rejectsWith(() => trash2.move('app'))
          && await rejectsWith(() => trash2.move('app/config/auth.json'))
          && fs.existsSync(path.join(cfg2, 'auth.json')));
        // Meta tong sampah rusak: originalPath kosong/titik/absolut.
        const badId = 'jahat12345';
        const badDir = path.join(data2, 'trash', badId);
        fs.mkdirSync(badDir, { recursive: true });
        fs.writeFileSync(path.join(badDir, 'payload'), 'payload');
        let trashMetaOk = true;
        for (const badPath of ['', '.', './', '/etc/passwd', 'app/config/auth.json']) {
          fs.writeFileSync(path.join(badDir, 'meta.json'), JSON.stringify({
            id: badId, originalPath: badPath, name: 'payload', deletedAt: new Date().toISOString(), size: 7, isDir: false,
          }));
          if (!await rejectsWith(() => trash2.restore(badId))) trashMetaOk = false;
        }
        check('hardening trash: meta originalPath kosong/./absolut/rahasia ditolak, payload utuh',
          trashMetaOk && fs.existsSync(path.join(badDir, 'payload'))
          && fs.existsSync(path.join(cfg2, 'auth.json')));
      }

      // Jail symlink menggantung + editor + rename + siklus pencarian.
      {
        const outsideTarget = path.join(tmp, 'luar-jail-target.txt');
        fs.symlinkSync(outsideTarget, path.join(root2, 'dangling.txt'));
        fs.symlinkSync(path.join(tmp, 'luar-jail-2.txt'), path.join(root2, 'dangling2.txt'));
        check('hardening jail: tulis/upload lewat symlink menggantung ke luar ditolak',
          await rejectsWith(() => files2.writeText('dangling.txt', 'kabur'))
          && await rejectsWith(() => files2.saveUpload('', 'dangling2.txt', Buffer.from('kabur')))
          && !fs.existsSync(outsideTarget) && !fs.existsSync(path.join(tmp, 'luar-jail-2.txt')));
        fs.writeFileSync(path.join(root2, 'editor.txt'), 'isi awal');
        const before = await files2.readText('editor.txt');
        const both = await Promise.allSettled([
          files2.writeText('editor.txt', 'penulis satu', before.mtimeMs),
          files2.writeText('editor.txt', 'penulis dua', before.mtimeMs),
        ]);
        check('hardening editor: content non-string ditolak + simpan bersamaan mtime sama tepat satu lolos',
          await rejectsWith(() => files2.writeText('editor.txt', undefined))
          && await rejectsWith(() => files2.writeText('editor.txt', { x: 1 }))
          && both.filter((x) => x.status === 'fulfilled').length === 1
          && both.filter((x) => x.status === 'rejected' && x.reason.statusCode === 409).length === 1,
          JSON.stringify(both.map((x) => x.status)));
        fs.writeFileSync(path.join(root2, 'sumber.txt'), 'sumber');
        fs.writeFileSync(path.join(root2, 'tujuan.txt'), 'tujuan asli');
        check('hardening editor: rename menimpa tujuan yang ada ditolak 409',
          await rejectsWith(() => files2.rename('sumber.txt', 'tujuan.txt'))
          && fs.readFileSync(path.join(root2, 'tujuan.txt'), 'utf8') === 'tujuan asli');
        const cycleBase = path.join(root2, 'cycle', 'a');
        fs.mkdirSync(cycleBase, { recursive: true });
        fs.writeFileSync(path.join(cycleBase, 'target-xyz.txt'), 'x');
        fs.symlinkSync(path.join(root2, 'cycle'), path.join(cycleBase, 'loop'));
        fs.symlinkSync(cycleBase, path.join(root2, 'cycle', 'b1'));
        fs.symlinkSync(cycleBase, path.join(root2, 'cycle', 'b2'));
        const cyc = await files2.search('target-xyz', 'cycle');
        check('hardening search: siklus symlink selesai cepat, hasil tidak meledak, truncated jujur',
          cyc.results.length >= 1 && cyc.results.length <= 3 && typeof cyc.truncated === 'boolean',
          JSON.stringify(cyc));
      }

      // ZIP: plafon, CRC, plafon per berkas header bohong, ekstraksi symlink.
      {
        check('hardening zip: createZip >65535 entri + total byte melewati plafon ditolak jelas',
          await rejectsWith(() => createZip(Array.from({ length: 65536 }, (_, i) => ({ name: 'f' + i + '.txt', data: Buffer.alloc(0) }))), /Terlalu banyak/)
          && await rejectsWith(() => createZip([{ name: 'a.bin', data: Buffer.alloc(4096) }], { maxTotalBytes: 1024 }), /terlalu besar/));
        const goodZip = Buffer.from(createZip([{ name: 'a.txt', data: Buffer.from('isi-crc-xyz') }]));
        const at = goodZip.indexOf('isi-crc-xyz');
        goodZip[at] = goodZip[at] ^ 0xff;
        check('hardening zip: CRC tidak cocok ditolak',
          await rejectsWith(() => readZip(goodZip), /CRC/));
        // ZIP deflate tulisan tangan: header deklarasi 10 byte, isi asli 10000.
        const bigData = Buffer.alloc(10000, 65);
        const comp = zlib.deflateRawSync(bigData);
        const nameBuf = Buffer.from('besar.bin');
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
        local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(bigData), 14);
        local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(10, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
        central.writeUInt16LE(8, 10); central.writeUInt32LE(crc32(bigData), 16);
        central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(10, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        const cdSize = central.length + nameBuf.length;
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
        eocd.writeUInt32LE(cdSize, 12);
        eocd.writeUInt32LE(local.length + nameBuf.length + comp.length, 16);
        const lieZip = Buffer.concat([local, nameBuf, comp, central, nameBuf, eocd]);
        check('hardening zip: plafon per berkas ditegakkan pada ukuran aktual (header bohong)',
          await rejectsWith(() => extractZip(lieZip, path.join(tmp, 'lie-dest'), { maxPerFile: 100, maxTotalUncompressed: 1024 * 1024 }), /terlalu besar/));
        const destDir = fs.mkdtempSync(path.join(tmp, 'extract-hard-'));
        const outsideDir = fs.mkdtempSync(path.join(tmp, 'extract-outside-'));
        fs.symlinkSync(outsideDir, path.join(destDir, 'tautan'));
        const stats = { skipped: 0 };
        const written = extractZip(createZip([
          { name: 'tautan/jahat.txt', data: Buffer.from('jahat') },
          { name: 'aman.txt', data: Buffer.from('aman') },
        ]), destDir, { stats });
        check('hardening extract: symlink folder yang sudah ada di dest tidak diikuti (ZIP)',
          written === 1 && stats.skipped === 1
          && !fs.existsSync(path.join(outsideDir, 'jahat.txt'))
          && fs.existsSync(path.join(destDir, 'aman.txt')));
        const tarEntry = (name, data) => {
          const buf = Buffer.alloc(512 + Math.ceil(data.length / 512) * 512);
          buf.write(name, 0, 100, 'utf8');
          buf.write('0000644\0', 100, 8, 'ascii');
          buf.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
          buf[156] = '0'.charCodeAt(0);
          buf.write('ustar\0', 257, 6, 'ascii');
          data.copy(buf, 512);
          return buf;
        };
        const tarDest = fs.mkdtempSync(path.join(tmp, 'extract-tar-hard-'));
        fs.symlinkSync(outsideDir, path.join(tarDest, 'tautan'));
        const tarRes = extractArchive(zlib.gzipSync(Buffer.concat([
          tarEntry('tautan/jahat2.txt', Buffer.from('jahat')),
          tarEntry('aman2.txt', Buffer.from('aman')),
          Buffer.alloc(1024),
        ])), 'tar.gz', tarDest);
        check('hardening extract: symlink folder yang sudah ada di dest tidak diikuti (TAR.GZ)',
          tarRes.extracted === 1 && tarRes.skipped === 1
          && !fs.existsSync(path.join(outsideDir, 'jahat2.txt'))
          && fs.existsSync(path.join(tarDest, 'aman2.txt')));
      }

      // Backup restore: config kosong ditolak, pengecualian ditegakkan.
      {
        const bkRoot = fs.mkdtempSync(path.join(tmp, 'backup-hard-'));
        const bkCfg = path.join(bkRoot, 'config');
        const bkData = path.join(bkRoot, 'data');
        fs.mkdirSync(path.join(bkData, 'backups'), { recursive: true });
        fs.mkdirSync(path.join(bkData, 'trash'), { recursive: true });
        fs.mkdirSync(path.join(bkData, 'databases', 'mariadb'), { recursive: true });
        fs.mkdirSync(path.join(bkData, 'databases', 'dumps'), { recursive: true });
        fs.mkdirSync(bkCfg, { recursive: true });
        const authV1 = JSON.stringify({ username: 'pemilik', salt: 'a'.repeat(32), hash: 'b'.repeat(128) });
        fs.writeFileSync(path.join(bkCfg, 'auth.json'), authV1);
        fs.writeFileSync(path.join(bkData, 'notes.json'), 'catatan lama');
        fs.writeFileSync(path.join(bkData, 'backups', 'keinode-backup-keep.zip'), 'tetap');
        fs.writeFileSync(path.join(bkData, 'databases', 'mariadb', 'raw.ibd'), 'mentah lama');
        const bk = createBackup({ configDir: bkCfg, dataDir: bkData, version: 'tes' });
        const manifest = Buffer.from(JSON.stringify({ app: 'KeiNode', version: 'tes', createdAt: new Date().toISOString(), contents: [] }));
        const emptyCfgZip = createZip([
          { name: 'keinode-backup.json', data: manifest },
          { name: 'config/', data: Buffer.alloc(0) },
          { name: 'data/notes.json', data: Buffer.from('catatan jahat') },
        ]);
        check('hardening backup: restore config kosong ditolak, akun + data utuh',
          await rejectsWith(() => bk.restore(emptyCfgZip), /tidak berisi akun/)
          && fs.readFileSync(path.join(bkCfg, 'auth.json'), 'utf8') === authV1
          && fs.readFileSync(path.join(bkData, 'notes.json'), 'utf8') === 'catatan lama');
        const authV2 = JSON.stringify({ username: 'pemilik2', salt: 'c'.repeat(32), hash: 'd'.repeat(128) });
        const hostileZip = createZip([
          { name: 'keinode-backup.json', data: manifest },
          { name: 'config/auth.json', data: Buffer.from(authV2) },
          { name: 'data/notes.json', data: Buffer.from('catatan baru') },
          { name: 'data/backups/keinode-backup-evil.zip', data: Buffer.from('jahat') },
          { name: 'data/trash/evil.txt', data: Buffer.from('jahat') },
          { name: 'data/databases/mariadb/evil.ibd', data: Buffer.from('jahat') },
          { name: 'data/databases/mariadb/raw.ibd', data: Buffer.from('mentah jahat') },
          { name: 'data/databases/dumps/baru.sql', data: Buffer.from('dump baru') },
          { name: 'data/pre-restore-jahat/evil.txt', data: Buffer.from('jahat') },
        ]);
        const restored = bk.restore(hostileZip);
        check('hardening backup: restore valid jalan, backups/trash/DB mentah/pre-restore tidak ditimpa, dump digabung',
          restored.ok === true
          && fs.readFileSync(path.join(bkCfg, 'auth.json'), 'utf8') === authV2
          && fs.readFileSync(path.join(bkData, 'notes.json'), 'utf8') === 'catatan baru'
          && fs.readFileSync(path.join(bkData, 'backups', 'keinode-backup-keep.zip'), 'utf8') === 'tetap'
          && !fs.existsSync(path.join(bkData, 'backups', 'keinode-backup-evil.zip'))
          && !fs.existsSync(path.join(bkData, 'trash', 'evil.txt'))
          && fs.readFileSync(path.join(bkData, 'databases', 'mariadb', 'raw.ibd'), 'utf8') === 'mentah lama'
          && !fs.existsSync(path.join(bkData, 'databases', 'mariadb', 'evil.ibd'))
          && fs.readFileSync(path.join(bkData, 'databases', 'dumps', 'baru.sql'), 'utf8') === 'dump baru'
          && !fs.existsSync(path.join(bkData, 'pre-restore-jahat')));
      }

      // Diagnostik: semua pola kebocoran yang diketahui tersensor.
      {
        const secrets = ['abc123secret', 'hunter2secret', 'xyzsecret', 'wJalrXUtnFEMIK7MDENG',
          'dXNlcjpwYXNz', 'deadbeefcafe', '0123456789abcdef0123456789abcdef', 'p4ssw0rd'];
        const text = [
          'API_KEY=abc123secret', 'DB_PASSWORD=hunter2secret', 'client_secret: xyzsecret',
          'aws_secret_access_key=wJalrXUtnFEMIK7MDENG',
          'Authorization: Basic dXNlcjpwYXNz',
          'Cookie: keinode_session=deadbeefcafe; lain=1',
          'cookie session=abc123secret',
          'tautan https://x.example/s/0123456789abcdef0123456789abcdef selesai',
          'https://pengguna:p4ssw0rd@host.example/path',
          'jalan --token abc123secret --port 8080',
          'https://x.example/?api_key=abc123secret&ok=1',
          'cmd --api-key abc123secret',
        ].join('\n');
        const redacted = redactText(text);
        check('hardening diagnostik: API_KEY/DB_PASSWORD/client_secret/aws/Authorization/Cookie/share-URL/userinfo/--token/?api_key/--api-key tersensor',
          secrets.every((sec) => !redacted.includes(sec)), redacted);
      }

      // API: URL rusak, cookie rusak, JSON non-objek, body raksasa.
      {
        const rawStatus = await new Promise((resolve) => {
          const rq = http.request({ host: '127.0.0.1', port: PORT, path: '//', method: 'GET' }, (res) => {
            let body = '';
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
          });
          rq.on('error', () => resolve({ status: 0, body: '' }));
          rq.end();
        });
        const alive = await req('GET', '/api/setup/status');
        check('hardening api: GET // -> 400 bersih, server tetap hidup',
          rawStatus.status === 400 && alive.status === 200, JSON.stringify(rawStatus));
        const badCookie = await fetch(BASE + '/api/status', { headers: { Cookie: 'keinode_session=%E0%A4%A' } });
        await badCookie.text();
        check('hardening api: cookie rusak -> 401 (bukan 400 URI malformed)', badCookie.status === 401, 'status=' + badCookie.status);
        const nullBody = await fetch(BASE + '/api/notes', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: 'null',
        });
        const nullData = await nullBody.json().catch(() => ({}));
        check('hardening api: body JSON null dinormalisasi (tanpa bocor TypeError)',
          nullBody.status === 400 && !/Cannot read|TypeError/.test(nullData.error || ''), JSON.stringify(nullData));
        const bigBody = await fetch(BASE + '/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'keika', password: 'x'.repeat(3 * 1024 * 1024) }),
        });
        const bigData = await bigBody.json().catch(() => ({}));
        check('hardening api: body terlalu besar -> 413 JSON bersih (bukan koneksi reset)',
          bigBody.status === 413 && !!bigData.error, 'status=' + bigBody.status);
      }

      // API: nama non-Latin1 + kuota share + ZIP symlink ke config.
      {
        const unicodeName = 'laporan-日本語-✓.txt';
        fs.writeFileSync(path.join(rootDir, unicodeName), 'isi unicode');
        const dl = await fetch(BASE + '/api/files/download?path=' + encodeURIComponent(unicodeName), { headers: { Cookie: cookie } });
        const dlText = await dl.text();
        check('hardening api: unduh nama non-Latin1 -> 200 + filename* RFC5987',
          dl.status === 200 && dlText === 'isi unicode'
          && (dl.headers.get('content-disposition') || '').includes("filename*=UTF-8''"),
          dl.headers.get('content-disposition') || '');
        fs.writeFileSync(path.join(rootDir, 'gambar-日本.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        const pv = await fetch(BASE + '/api/files/preview?path=' + encodeURIComponent('gambar-日本.png'), { headers: { Cookie: cookie } });
        await pv.arrayBuffer();
        check('hardening api: pratinjau nama non-Latin1 -> 200 + filename*',
          pv.status === 200 && (pv.headers.get('content-disposition') || '').includes("filename*=UTF-8''"));
        r = await req('POST', '/api/shares', { path: unicodeName, maxDownloads: 1 });
        const uniToken = r.data.token;
        const s1 = await fetch(BASE + '/s/' + uniToken + '/download');
        const s1Text = await s1.text();
        const s2 = await fetch(BASE + '/s/' + uniToken + '/download');
        await s2.text();
        check('hardening api: share nama non-Latin1 -> 200 filename*, kuota 1 ditegakkan',
          s1.status === 200 && s1Text === 'isi unicode'
          && (s1.headers.get('content-disposition') || '').includes("filename*=UTF-8''")
          && s2.status === 404, `s1=${s1.status} s2=${s2.status}`);
        // Kuota tidak terbakar saat berkas hilang (stream tidak pernah mulai).
        fs.writeFileSync(path.join(rootDir, 'kuota.txt'), 'kuota');
        r = await req('POST', '/api/shares', { path: 'kuota.txt', maxDownloads: 1 });
        const quotaToken = r.data.token;
        fs.unlinkSync(path.join(rootDir, 'kuota.txt'));
        const q1 = await fetch(BASE + '/s/' + quotaToken); await q1.text();
        const listAfterFail = await req('GET', '/api/shares');
        const quotaShare = (listAfterFail.data || []).find((x) => x.token === quotaToken);
        fs.writeFileSync(path.join(rootDir, 'kuota.txt'), 'kuota lagi');
        const q2 = await fetch(BASE + '/s/' + quotaToken + '/download'); await q2.text();
        check('hardening api: kuota share tidak dikonsumsi kegagalan, unduhan berikutnya tetap bisa',
          q1.status === 404 && quotaShare && quotaShare.downloads === 0 && q2.status === 200,
          JSON.stringify(quotaShare || {}));
        // ZIP folder berisi symlink ke config: rahasia tidak ikut.
        fs.mkdirSync(path.join(rootDir, 'zipku'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'zipku', 'aman.txt'), 'aman');
        try { fs.symlinkSync(configDir, path.join(rootDir, 'zipku', 'tautan-config')); } catch { /* sudah ada */ }
        const zipRes = await fetch(BASE + '/api/files/zip?path=zipku', { headers: { Cookie: cookie } });
        const zipBuf = Buffer.from(await zipRes.arrayBuffer());
        const zipNames = readZip(zipBuf).map((e) => e.name);
        check('hardening api: ZIP folder via symlink ke config tidak memuat auth.json',
          zipRes.status === 200 && zipNames.some((n) => n.endsWith('aman.txt'))
          && !zipNames.some((n) => n.includes('auth.json') || n.includes('tunnel.json')),
          JSON.stringify(zipNames));
        const serverJsHard = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
        check('hardening api: semua stream berkas lewat streamFile berpenanganan error',
          (serverJsHard.match(/createReadStream/g) || []).length === 1
          && serverJsHard.includes('function streamFile'));
      }

      // API: XFF/CF hanya dipercaya saat Tunnel aktif (temuan 18).
      // Tunnel tes mati, jadi header palsu diabaikan: kunci lockout
      // adalah alamat peer + username, memutar XFF tidak membuka
      // bucket baru. Pengguna khusus supaya bucket pemilik bersih.
      {
        await req('POST', '/api/settings/users', { username: 'xffuji', password: 'password-xff-uji', permissions: {} });
        const loginH = async (headers, password) => {
          const res = await fetch(BASE + '/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ username: 'xffuji', password }),
          });
          await res.text();
          return res.status;
        };
        let last = 0;
        for (let i = 0; i < 5; i++) last = await loginH({ 'X-Forwarded-For': '198.51.100.' + i + ', 203.0.113.' + (50 + i) }, 'salah-xff-' + i);
        const rotated = await loginH({ 'X-Forwarded-For': '203.0.113.99' }, 'password-xff-uji');
        const cfSpoof = await loginH({ 'CF-Connecting-IP': '203.0.113.60' }, 'password-xff-uji');
        check('v0.33.0 temuan 18: XFF/CF diabaikan tanpa Tunnel — memutar header tidak lolos lockout',
          last === 429 && rotated === 429 && cfSpoof === 429,
          `last=${last} rotated=${rotated} cf=${cfSpoof}`);
      }
    }

    // --- v0.7.0: logout semua sesi (paling akhir — memutus sesi tes) ---
    r = await req('POST', '/api/logout-all');
    check('logout-all: 200 ok', r.status === 200 && r.data.ok === true, JSON.stringify(r));
    // Cookie lama di `cookie` sengaja TIDAK diperbarui di sini — req() hanya
    // menimpa cookie bila ada Set-Cookie session baru; respons logout-all
    // mengirim cookie kosong yang tidak cocok pola, jadi cookie lama tetap
    // terkirim dan harus DITOLAK server.
    r = await req('GET', '/api/status');
    check('logout-all: sesi lama tidak berlaku lagi (401)', r.status === 401, 'status=' + r.status);
    cookie = '';
    r = await req('POST', '/api/login', { username: 'keika', password: 'password-baru-kuat' });
    check('logout-all: login lagi berhasil', r.status === 200 && r.data.ok === true);
    r = await req('GET', '/api/status');
    check('logout-all: sesi baru berfungsi', r.status === 200 && !!r.data.hostname);

    // --- v0.11.1 (audit temuan 3): sesi kedaluwarsa di server (unit) ---
    // Modul auth dipakai langsung; umur sesi dimanipulasi lewat Date.now
    // (login saat "8 hari lalu", validasi pada waktu nyata -> harus gugur).
    {
      const { createAuth } = require('../lib/auth');
      const aDir = fs.mkdtempSync(path.join(tmp, 'auth-unit-'));
      const a = createAuth(aDir);
      a.setup('tester', 'password-tes-kuat');
      const realNow = Date.now;
      Date.now = () => realNow() - 8 * 24 * 3600 * 1000;
      const oldToken = await a.login('tester', 'password-tes-kuat', '127.0.0.1');
      Date.now = realNow;
      const sessOld = a.getSession({ headers: { cookie: 'keinode_session=' + oldToken } });
      check('auth: sesi berumur > 7 hari ditolak getSession (kedaluwarsa server-side)', sessOld === null);
      const newToken = await a.login('tester', 'password-tes-kuat', '127.0.0.1');
      const sessNew = a.getSession({ headers: { cookie: 'keinode_session=' + newToken } });
      check('auth: sesi baru tetap valid', !!sessNew && sessNew.username === 'tester');
    }

    // --- v0.11.1 (audit temuan 1 & 8): rate limiting login + oracle timing ---
    // SENGAJA paling akhir: lockout 30 detik untuk kunci (IP + 'keika')
    // tidak boleh mengganggu cek lain — dan memang tidak ada cek lain
    // sesudah blok ini.
    {
      const badPass = await req('POST', '/api/login', { username: 'keika', password: 'bukan-password-nya' });
      const badUser = await req('POST', '/api/login', { username: 'hantu-tak-ada', password: 'bukan-password-nya' });
      check('auth: pesan error login identik untuk password salah vs username tak dikenal', badPass.status === 400 && badUser.status === 400 && !!badPass.data.error && badPass.data.error === badUser.data.error, JSON.stringify([badPass.data, badUser.data]));
      // Reset penghitung 'keika' (baru 1 gagal dari cek di atas) via login sukses.
      const okLogin = await req('POST', '/api/login', { username: 'keika', password: 'password-baru-kuat' });
      let s4 = 0;
      for (let i = 0; i < 4; i++) s4 = (await req('POST', '/api/login', { username: 'keika', password: 'salah-lagi-' + i })).status;
      const fifth = await req('POST', '/api/login', { username: 'keika', password: 'salah-lagi-5' });
      check('auth: lockout — 4 gagal pertama 400, kegagalan ke-5 -> 429 + retryAfterSeconds', okLogin.status === 200 && s4 === 400 && fifth.status === 429 && typeof fifth.data.retryAfterSeconds === 'number' && fifth.data.retryAfterSeconds >= 1, `s4=${s4} fifth=${fifth.status} ${JSON.stringify(fifth.data)}`);
      const during = await req('POST', '/api/login', { username: 'keika', password: 'password-baru-kuat' });
      check('auth: password BENAR selama lockout tetap ditolak 429', during.status === 429, 'status=' + during.status);
    }

    // --- v0.33.0 (temuan 18): XFF tidak dipercaya tanpa Tunnel ---
    // Peer tes loopback tetapi Tunnel mati: header X-Forwarded-For
    // palsu diabaikan, bucket adalah peer+username. Pengguna khusus
    // supaya bucket pemilik tidak ikut terkunci untuk cek berikutnya.
    {
      await req('POST', '/api/settings/users', { username: 'xffuji2', password: 'password-xff-uji2', permissions: {} });
      const loginH = async (xff, password) => {
        const res = await fetch(BASE + '/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
          body: JSON.stringify({ username: 'xffuji2', password }),
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      let lastXff = 0;
      for (let i = 0; i < 5; i++) lastXff = (await loginH('203.0.113.' + (7 + i), 'salah-xff-' + i)).status;
      check('v0.33.0 temuan 18: 5 gagal XFF berganti tetap mengunci (header diabaikan tanpa Tunnel)', lastXff === 429, 'last=' + lastXff);
      const lockedB = await loginH('203.0.113.99', 'password-xff-uji2');
      check('v0.33.0 temuan 18: password benar XFF lain tetap 429 selama lockout', lockedB.status === 429, 'status=' + lockedB.status);
    }

    // --- Audit manager/processes: guard regresi tergrup ---
    {
      const throwsAsync = async (fn) => { try { await fn(); return false; } catch { return true; } };
      const throwsSync = (fn) => { try { fn(); return false; } catch { return true; } };

      // 1+11: situs root sensitif + port cadangan.
      fs.mkdirSync(path.join(rootDir, '.ssh'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, '.ssh', 'index.html'), 'rahasia');
      fs.mkdirSync(path.join(rootDir, 'situs-port'), { recursive: true });
      const siteRootDot = await req('POST', '/api/sites', { name: 'Root Situs', path: '.' });
      const siteSsh = await req('POST', '/api/sites', { name: 'Ssh Situs', path: '.ssh' });
      check('manager: situs root folder utama Berkas dan .ssh ditolak 400',
        siteRootDot.status === 400 && siteSsh.status === 400,
        JSON.stringify([siteRootDot.data, siteSsh.data]).slice(0, 220));
      let sitePortsOk = true;
      for (const p of [3306, 5432, 8090, 8022, 8081, 8384, 20128, PORT]) {
        const rr = await req('POST', '/api/sites', { name: 'Port Situs ' + p, path: 'situs-port', port: p });
        if (rr.status !== 400) sitePortsOk = false;
      }
      check('manager: port situs cadangan (db/proxy/ssh/app/panel dinamis) ditolak', sitePortsOk);
      {
        const { createSites } = require('../lib/sites');
        const uRoot = fs.mkdtempSync(path.join(tmp, 'sites-unit-'));
        fs.mkdirSync(path.join(uRoot, 'app', 'config'), { recursive: true });
        fs.mkdirSync(path.join(uRoot, 'biasa'), { recursive: true });
        const fakeFiles = { root: uRoot, resolveSafe: (p) => path.join(uRoot, p) };
        const fakeProcs = { list: () => [{ name: 'envsrv', command: ['node', 'app.js'], port: 8100 }] };
        const unit = createSites(path.join(uRoot, 'data'), {
          files: fakeFiles, processes: fakeProcs, getLanMode: () => false,
          configDir: path.join(uRoot, 'app', 'config'), homeDir: uRoot, panelPort: PORT,
        });
        const biasa = unit.create({ name: 'Biasa', path: 'biasa' });
        check('manager: situs di dalam/memuat config ditolak; alokasi port menghindari env PORT proses lain',
          throwsSync(() => unit.create({ name: 'Cfg', path: 'app/config' }))
          && throwsSync(() => unit.create({ name: 'Induk', path: 'app' }))
          && biasa.port === 8101, JSON.stringify(biasa));
      }

      // 2: backup cwd root / tumpang tindih data.
      r = await req('POST', '/api/processes', { name: 'rootcwd', command: ['node', '-e', 'setTimeout(()=>{},1000)'], cwd: rootDir });
      const rootBackup = await req('POST', '/api/processes/rootcwd/backup');
      check('manager: backup server cwd folder utama Berkas ditolak 400',
        r.status === 201 && rootBackup.status === 400, JSON.stringify(rootBackup.data).slice(0, 200));
      await req('DELETE', '/api/processes', { name: 'rootcwd' });
      {
        const { createServerBackups } = require('../lib/serverbackups');
        const uRoot = fs.mkdtempSync(path.join(tmp, 'srvbkp-unit-'));
        fs.mkdirSync(path.join(uRoot, 'sub', 'data'), { recursive: true });
        const svc = createServerBackups({
          dataDir: path.join(uRoot, 'sub', 'data'),
          configDir: path.join(uRoot, 'config'),
          filesRoot: uRoot,
          processes: { list: () => [{ name: 'induk', cwd: path.join(uRoot, 'sub'), status: 'stopped' }] },
          collectZipEntries: async () => ({ entries: [], skipped: 0 }),
        });
        check('manager: backup cwd memuat folder data KeiNode ditolak',
          await throwsAsync(() => svc.create('induk')));
      }

      // 3+4+12+13: identitas, stop grup, mode registry, nama cadangan.
      {
        const { processIdentity } = require('../lib/processes');
        const idm = processIdentity.identityMatches;
        check('manager: identitas adopsi argv persis (superset/subset/basename absolut ditolak)',
          idm(['/usr/bin/node', 'app.js'], ['/usr/bin/node', 'app.js']) === true
          && idm(['/usr/bin/node', 'app.js'], ['/usr/bin/node', 'app.js', '--lain']) === false
          && idm(['/usr/bin/node', 'app.js', '--x'], ['/usr/bin/node', 'app.js']) === false
          && idm(['/usr/bin/node', 'app.js'], ['/tmp/node', 'app.js']) === false
          && idm(['node', 'app.js'], ['/usr/bin/node', 'app.js']) === true);
      }
      {
        const { createProcesses } = require('../lib/processes');
        const dirA = fs.mkdtempSync(path.join(tmp, 'cwd-a-'));
        const dirB = fs.mkdtempSync(path.join(tmp, 'cwd-b-'));
        const code = 'setTimeout(()=>{},30000)';
        const foreign = spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore', cwd: dirA });
        foreign.unref();
        fs.writeFileSync(path.join(dirB, 'processes.json'), JSON.stringify([
          { name: 'salah-cwd', command: [process.execPath, '-e', code], cwd: dirB, autostart: false, watchdog: false, lastPid: foreign.pid },
        ]));
        const rp = createProcesses(dirB, dirB);
        const entry = rp.list().find((x) => x.name === 'salah-cwd');
        let alive = false;
        try { process.kill(foreign.pid, 0); alive = true; } catch { /* mati */ }
        check('manager: adopsi ditolak bila cwd /proc berbeda walau argv sama',
          !!entry && entry.status === 'stopped' && alive);
        try { process.kill(foreign.pid, 'SIGKILL'); } catch { /* abaikan */ }
      }
      {
        const { createProcesses } = require('../lib/processes');
        const gDir = fs.mkdtempSync(path.join(tmp, 'group-stop-'));
        const gp = createProcesses(gDir, gDir);
        const leaderCode = 'const {spawn}=require("child_process");'
          + 'const g=spawn(process.execPath,["-e","setTimeout(()=>{},30000)"],{stdio:"ignore"});'
          + 'console.log("gpid="+g.pid);setTimeout(()=>{},30000);';
        gp.register({ name: 'induk', command: [process.execPath, '-e', leaderCode], cwd: gDir });
        gp.start('induk');
        let gpid = null;
        for (let i = 0; i < 20 && !gpid; i++) {
          await sleep(150);
          const m = gp.logs('induk').join('\n').match(/gpid=(\d+)/);
          if (m) gpid = Number(m[1]);
        }
        await gp.stop('induk');
        let gAlive = false;
        if (gpid) { try { process.kill(gpid, 0); gAlive = true; } catch { /* mati */ } }
        check('manager: stop() SIGTERM seluruh grup — cucu proses ikut mati', !!gpid && !gAlive,
          'gpid=' + gpid + ' alive=' + gAlive);
        check('manager: processes.json mode 0600 tanpa sisa tmp',
          (fs.statSync(path.join(gDir, 'processes.json')).mode & 0o777) === 0o600
          && !fs.readdirSync(gDir).some((n) => n.includes('.tmp')));
        const internalOk = (() => {
          try {
            gp.register({ name: 'hosting-unit', command: ['node', 'app.js'], cwd: gDir }, { internal: true });
            gp.unregister('hosting-unit', { internal: true });
            return true;
          } catch { return false; }
        })();
        check('manager: nama cadangan ditolak jalur umum, jalur internal manajer tetap bisa',
          throwsSync(() => gp.register({ name: 'db-bajak', command: ['node', '-e', ''], cwd: gDir }))
          && throwsSync(() => gp.update({ name: 'app-bajak', autostart: true }))
          && throwsSync(() => gp.unregister('ssh-server'))
          && internalOk);
      }
      {
        let reservedApiOk = true;
        for (const name of ['hosting-bajak', 'app-bajak', 'db-bajak', 'ssh-server']) {
          const rr = await req('POST', '/api/processes', { name, command: ['node', '-e', ''] });
          if (rr.status !== 403) reservedApiOk = false;
        }
        const delReserved = await req('DELETE', '/api/processes', { name: 'db-bajak' });
        check('manager: API panel menolak register/unregister nama cadangan 403',
          reservedApiOk && delReserved.status === 403, 'del=' + delReserved.status);
      }

      // 5+13+16: database EPIPE/WriteStream/start mismatch/job timeout.
      {
        const { createDatabases } = require('../lib/databases');
        const dbRoot = fs.mkdtempSync(path.join(tmp, 'db-unit-'));
        const stubBin = path.join(dbRoot, 'bin');
        fs.mkdirSync(stubBin, { recursive: true });
        const writeStub = (name, body) => {
          fs.writeFileSync(path.join(stubBin, name), body);
          fs.chmodSync(path.join(stubBin, name), 0o755);
        };
        writeStub('mariadb', '#!/bin/sh\ncat >/dev/null\necho appdb\n');
        writeStub('mariadbd', '#!/bin/sh\necho "mysqld Ver 11.4.2-MariaDB"\n');
        writeStub('mariadb-dump', '#!/bin/sh\necho "-- dump"\n');
        writeStub('pkg', '#!/bin/sh\nexec sleep 30\n');
        const dataUnit = path.join(dbRoot, 'data');
        fs.mkdirSync(path.join(dataUnit, 'databases', 'mariadb', 'mysql'), { recursive: true });
        fs.mkdirSync(path.join(dataUnit, 'databases', 'dumps', 'mariadb.sql'), { recursive: true });
        fs.writeFileSync(path.join(dataUnit, 'databases', 'dumps', 'mariadb.sql', 'penghalang'), 'x');
        const fakeFiles = { root: dbRoot, resolveSafe: (p) => path.join(dbRoot, p) };
        const runningFake = {
          list: () => [{ name: 'db-mariadb', status: 'running', command: ['node', 'jahat.js'], cwd: path.join(dataUnit, 'databases') }],
          logs: () => [],
        };
        const dbs = createDatabases({ dataDir: dataUnit, files: fakeFiles, processes: runningFake, jobTimeoutMs: 200 });
        const oldPath = process.env.PATH;
        process.env.PATH = stubBin + path.delimiter + oldPath;
        try {
          const mismatch = await throwsAsync(() => dbs.start('mariadb'));
          const report = await dbs.refreshDumps();
          check('manager: databases.start menolak definisi db-* yang tidak cocok (bukan alreadyRunning)',
            mismatch === true);
          check('manager: dump WriteStream error jadi laporan gagal, server tidak crash',
            report.engines.mariadb.state === 'failed', JSON.stringify(report.engines.mariadb));
          dbs.startInstall('sqlite');
          let job = null;
          for (let i = 0; i < 30; i++) {
            await sleep(150);
            job = dbs.jobStatus('sqlite');
            if (job.state !== 'running') break;
          }
          check('manager: job database melewati batas waktu dihentikan paksa',
            !!job && job.state === 'failed' && /batas waktu/.test(job.error || ''), JSON.stringify(job));
        } finally {
          process.env.PATH = oldPath;
        }
      }

      // 6+11: proxy state rusak + validator port.
      {
        const proxyLib = require('../lib/proxy');
        const { createSsh } = require('../lib/ssh');
        const { validateRoutePort } = require('../lib/cfroutes');
        const pDir = fs.mkdtempSync(path.join(tmp, 'proxy-badstate-'));
        fs.writeFileSync(path.join(pDir, 'proxy.json'), JSON.stringify({
          port: 3306, lan: false, enabled: false,
          mappings: [
            { id: 'a', hostname: 'ok.local', port: 99999 },
            { id: 'b', hostname: 'panel.local', port: 8080 },
            { id: 'c', hostname: 'bagus.local', port: 8100 },
          ],
        }));
        const px = proxyLib.createProxy({ dataDir: pDir, panelPort: 8080 });
        const st = px.status();
        let sshSaved = null;
        const sshUnit = createSsh({
          homeDir: pDir, processes: { list: () => [] },
          getPort: () => 8022, setPort: (p) => { sshSaved = p; }, panelPort: 8080,
        });
        check('manager: state proxy rusak direvalidasi (listen bawaan, pemetaan sah saja)',
          st.port === 8090 && st.mappings.length === 1 && st.mappings[0].hostname === 'bagus.local',
          JSON.stringify(st));
        check('manager: validator proxy/ssh/rute — panel/db/ssh ditolak, port sendiri sah',
          throwsSync(() => proxyLib.validateTargetPort(8080, 8090))
          && throwsSync(() => proxyLib.validateTargetPort(8022, 8090))
          && proxyLib.validateTargetPort(8081, 8090) === 8081
          && throwsSync(() => proxyLib.validateProxyPort(3306, { panelPort: 8080 }))
          && throwsSync(() => proxyLib.validateProxyPort(8022, { panelPort: 8080 }))
          && proxyLib.validateProxyPort(8090, { panelPort: 8080 }) === 8090
          && throwsSync(() => sshUnit.setPortChecked(8080))
          && throwsSync(() => sshUnit.setPortChecked(3306))
          && throwsSync(() => sshUnit.setPortChecked(8090))
          && sshUnit.setPortChecked(8022).port === 8022 && sshSaved === 8022
          && throwsSync(() => validateRoutePort(8022, { panelPort: 8080, proxyPort: 8090 })));
      }

      // 7: terminal WS unmasked + fragmentasi plafon.
      {
        const { WsConnection } = require('../lib/terminal');
        const { EventEmitter } = require('events');
        const fakeSocket = () => {
          const s = new EventEmitter();
          s.written = [];
          s.destroyed = false;
          s.write = (b) => { s.written.push(Buffer.from(b)); return true; };
          s.end = () => { s.destroyed = true; };
          return s;
        };
        const maskedFrame = (fin, opcode, payload) => {
          const mask = crypto.randomBytes(4);
          let header;
          if (payload.length < 126) header = Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | payload.length]);
          else if (payload.length < 65536) {
            header = Buffer.alloc(4);
            header[0] = (fin ? 0x80 : 0) | opcode; header[1] = 0x80 | 126;
            header.writeUInt16BE(payload.length, 2);
          } else {
            header = Buffer.alloc(10);
            header[0] = (fin ? 0x80 : 0) | opcode; header[1] = 0x80 | 127;
            header.writeBigUInt64BE(BigInt(payload.length), 2);
          }
          const masked = Buffer.from(payload);
          for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
          return Buffer.concat([header, mask, masked]);
        };
        const closeCode = (sock) => {
          const frame = sock.written[sock.written.length - 1];
          return frame && frame.length >= 4 ? frame.readUInt16BE(2) : null;
        };
        const s1 = fakeSocket();
        const ws1 = new WsConnection(s1);
        let got1 = null;
        ws1.onMessage = (t) => { got1 = t; };
        ws1.feed(Buffer.from([0x81, 0x02, 0x68, 0x69])); // "hi" tanpa mask
        const s2 = fakeSocket();
        const ws2 = new WsConnection(s2);
        let got2 = null;
        ws2.onMessage = (t) => { got2 = t; };
        ws2.feed(maskedFrame(false, 0x1, Buffer.alloc(600 * 1024, 0x61)));
        ws2.feed(maskedFrame(true, 0x0, Buffer.alloc(600 * 1024, 0x62)));
        check('manager: WS frame unmasked ditutup 1002, fragmentasi >1MB ditutup 1009',
          closeCode(s1) === 1002 && got1 === null && closeCode(s2) === 1009 && got2 === null,
          `c1=${closeCode(s1)} c2=${closeCode(s2)}`);
      }

      // 8+10: cfroutes mutex + deadline body; updates/health deadline.
      {
        const cf = require('../lib/cfroutes');
        let ingressState = [{ service: 'http_status:404' }];
        const fakeFetch = async (url, opts = {}) => {
          const json = (result) => ({ ok: true, status: 200, json: async () => ({ success: true, result }) });
          if (url.includes('/configurations') && (opts.method || 'GET') === 'GET') {
            await sleep(30);
            return json({ config: { ingress: ingressState } });
          }
          if (url.includes('/configurations') && opts.method === 'PUT') {
            ingressState = JSON.parse(opts.body).config.ingress;
            return json({ config: { ingress: ingressState } });
          }
          if (url.includes('/zones?')) return json([{ id: 'zone1', name: 'contoh.com' }]);
          if (url.includes('/dns_records?')) return json([]);
          if (url.includes('/dns_records')) return json({ id: 'rec' });
          return json([]);
        };
        const stubTunnel = {
          readSecrets: () => ({ connectorToken: '', apiToken: 'token-tes', accountId: 'a'.repeat(32), tunnelId: 'b'.repeat(36) }),
        };
        const client = cf.createCfRoutes({ tunnel: stubTunnel, panelPort: 8080, getProxyPort: () => 8090, fetchImpl: fakeFetch });
        await Promise.all([
          client.addRoute({ hostname: 'satu.contoh.com', port: 8100 }),
          client.addRoute({ hostname: 'dua.contoh.com', port: 8101 }),
        ]);
        const hosts = ingressState.filter((x) => x.hostname).map((x) => x.hostname).sort();
        check('manager: tambah rute bersamaan tidak lost-update (mutex)',
          JSON.stringify(hosts) === JSON.stringify(['dua.contoh.com', 'satu.contoh.com']),
          JSON.stringify(hosts));
        const hangClient = cf.createCfRoutes({
          tunnel: stubTunnel, panelPort: 8080, getProxyPort: () => 8090, timeoutMs: 120,
          fetchImpl: async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }),
        });
        check('manager: deadline API Cloudflare mencakup body yang menggantung',
          await throwsAsync(() => hangClient.listRoutes()));
      }
      {
        const { checkUpdates } = require('../lib/updates');
        const hung = await checkUpdates({
          currentVersion: '0.26.4', timeoutMs: 120,
          fetchImpl: async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }),
        });
        const { probePort } = require('../lib/health');
        const partial = http.createServer((req2, res2) => {
          res2.writeHead(200, { 'Content-Type': 'text/plain' });
          res2.write('sebagian'); // body tidak pernah selesai
        });
        await new Promise((resolve) => partial.listen(0, '127.0.0.1', resolve));
        const t0 = Date.now();
        const probe = await probePort(partial.address().port, 2000);
        const probeMs = Date.now() - t0;
        partial.close();
        const silent = http.createServer(() => { /* tidak pernah menjawab */ });
        await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
        const probeTimeout = await probePort(silent.address().port, 200);
        silent.close();
        check('manager: updates body menggantung timeout; health nilai dari header + deadline absolut',
          hung.reason === 'network' && probe.status === 'up' && probeMs < 1000
          && probeTimeout.status === 'down' && probeTimeout.error === 'timeout',
          JSON.stringify({ hung: hung.reason, probe, probeMs, probeTimeout }));
      }

      // 9+17: tunnel stopping + deteksi negatif TTL.
      {
        const { createTunnel } = require('../lib/tunnel');
        const { EventEmitter } = require('events');
        let detectCalls = 0;
        let spawnCalls = 0;
        let fakeChild = null;
        const t = createTunnel(8080, {
          configDir: fs.mkdtempSync(path.join(tmp, 'tunnel-guard-')),
          detectNegativeTtlMs: 60,
          detectImpl: () => (++detectCalls === 1
            ? { installed: false, version: null }
            : { installed: true, version: 'cloudflared tes' }),
          spawnImpl: () => {
            spawnCalls++;
            fakeChild = new EventEmitter();
            fakeChild.stdout = new EventEmitter();
            fakeChild.stderr = new EventEmitter();
            fakeChild.kill = () => true;
            return fakeChild;
          },
        });
        const beforeInstall = t.getStatus().installed;
        await sleep(90);
        const afterInstall = t.getStatus().installed;
        const started = t.start('quick');
        const stopping = t.stop();
        const startWhileStopping = t.start('quick');
        const spawnsWhileStopping = spawnCalls;
        fakeChild.emit('exit', 0, 'SIGTERM');
        const restarted = t.start('quick');
        t.stop();
        fakeChild.emit('exit', 0, 'SIGTERM');
        check('manager: deteksi cloudflared negatif kedaluwarsa (TTL), bukan selamanya',
          beforeInstall === false && afterInstall === true);
        check('manager: tunnel stop->start tidak menjalankan dua cloudflared',
          started.ok === true && stopping.status === 'stopping'
          && startWhileStopping.ok === false && startWhileStopping.error === 'tunnel-stopping'
          && spawnsWhileStopping === 1 && restarted.ok === true && spawnCalls === 2,
          JSON.stringify({ stopping: stopping.status, startWhileStopping: startWhileStopping.error, spawnCalls }));
      }

      // 14: scheduler/history timer pertama.
      {
        const { createScheduler } = require('../lib/scheduler');
        const { createHistory } = require('../lib/history');
        let tickStarts = 0;
        const schedDir = fs.mkdtempSync(path.join(tmp, 'sched-guard-'));
        const sched = createScheduler(schedDir, {
          list: () => [{ name: 'srv', status: 'stopped' }],
          start: () => { tickStarts++; },
        }, { firstTickMs: 30 });
        sched.create({ processName: 'srv', mode: 'interval', intervalMinutes: 5 });
        // Paksa due: lastRunAt lama, tick pertama pasti menjalankan
        // bila timer-nya tidak dibatalkan stop().
        const schedJobs = JSON.parse(fs.readFileSync(path.join(schedDir, 'schedules.json'), 'utf8'));
        schedJobs[0].lastRunAt = new Date(Date.now() - 3600 * 1000).toISOString();
        fs.writeFileSync(path.join(schedDir, 'schedules.json'), JSON.stringify(schedJobs));
        sched.start();
        sched.stop();
        let samples = 0;
        const hist = createHistory(fs.mkdtempSync(path.join(tmp, 'hist-guard-')),
          async () => { samples++; return {}; }, { firstSampleMs: 30 });
        hist.start();
        hist.stop();
        await sleep(90);
        check('manager: stop() scheduler/history membatalkan timer pertama',
          tickStarts === 0 && samples === 0, `tick=${tickStarts} samples=${samples}`);
      }

      // 15+16: installer stdin/prompt, download cap/timeout, job timeout.
      {
        const installerLib = require('../lib/installer');
        const promptScript = 'const rl=require("readline").createInterface({input:process.stdin});'
          + 'process.stdout.write("Admin password: ");'
          + 'rl.once("line",(a)=>{process.stdout.write("Database password: ");'
          + 'rl.once("line",(b)=>{console.log("admin="+a.length+" db="+b.length);rl.close();});});';
        const lines = [];
        await installerLib.runCommand([process.execPath, '-e', promptScript], {
          promptAnswers: [
            { pattern: /database[^\n]*password/i, value: 'dbpass-rahasia' },
            { pattern: /admin[^\n]*password/i, value: 'adminpass-rahasia' },
          ],
          onLine: (l) => lines.push(l),
        });
        const inputLines = [];
        await installerLib.runCommand(
          [process.execPath, '-e', 'let d="";process.stdin.on("data",(c)=>d+=c);process.stdin.on("end",()=>console.log("stdin="+d.trim()+" argv="+process.argv.slice(1).join(" ")));'],
          { input: 'sql-rahasia\n', onLine: (l) => inputLines.push(l) });
        const installerSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'installer.js'), 'utf8');
        check('manager: password occ dijawab prompt stdin, SQL psql stdin (bukan argv)',
          lines.some((l) => l.includes('admin=17 db=14'))
          && inputLines.some((l) => l.includes('stdin=sql-rahasia') && !l.includes('argv=sql-rahasia'))
          && !installerSrc.includes("'--database-pass', dbpass")
          && !installerSrc.includes("'--admin-pass', adminPassword")
          && installerSrc.includes('input: sql'),
          JSON.stringify({ lines, inputLines }));
      }
      {
        const installerLib = require('../lib/installer');
        const big = http.createServer((req2, res2) => {
          res2.writeHead(200, { 'Content-Length': String(200 * 1024) });
          res2.end(Buffer.alloc(200 * 1024, 0x61));
        });
        await new Promise((resolve) => big.listen(0, '127.0.0.1', resolve));
        const dest = path.join(tmp, 'unduh-besar.bin');
        const capRejected = await throwsAsync(() => installerLib.downloadToFile(
          `http://127.0.0.1:${big.address().port}/x`, dest, { maxBytes: 1024, timeoutMs: 5000 }));
        big.close();
        const slow = http.createServer((req2, res2) => { res2.writeHead(200); res2.write('x'); });
        await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
        const timeoutRejected = await throwsAsync(() => installerLib.downloadToFile(
          `http://127.0.0.1:${slow.address().port}/x`, dest, { maxBytes: 1024 * 1024, timeoutMs: 150 }));
        slow.close();
        check('manager: unduhan installer berplafon byte + deadline, parsial dihapus',
          capRejected && timeoutRejected && !fs.existsSync(dest));
      }
      {
        // Runtime + installer job timeout lewat stub pkg yang tidur.
        const stubRoot = fs.mkdtempSync(path.join(tmp, 'job-timeout-'));
        const stubBin = path.join(stubRoot, 'bin');
        fs.mkdirSync(stubBin, { recursive: true });
        fs.writeFileSync(path.join(stubBin, 'pkg'), '#!/bin/sh\nexec sleep 30\n');
        fs.chmodSync(path.join(stubBin, 'pkg'), 0o755);
        const oldPath = process.env.PATH;
        process.env.PATH = stubBin + path.delimiter + oldPath;
        try {
          const { createRuntimes } = require('../lib/runtime');
          const runtimes = createRuntimes({
            dataDir: path.join(stubRoot, 'data'), homeDir: stubRoot, jobTimeoutMs: 200,
          });
          runtimes.startInstall('node');
          let rtJob = null;
          for (let i = 0; i < 30; i++) {
            await sleep(150);
            rtJob = runtimes.installStatus('node');
            if (rtJob.state !== 'running') break;
          }
          const catalogFile = path.join(stubRoot, 'catalog.json');
          fs.writeFileSync(catalogFile, JSON.stringify([
            { id: 'syncthing', name: 'Syncthing', kind: 'installable', install: { kind: 'pkg' } },
          ]));
          const { createInstaller } = require('../lib/installer');
          const installer = createInstaller({
            dataDir: path.join(stubRoot, 'idata'), catalogFile,
            processes: { list: () => [], register: () => {}, update: () => {} },
            filesRoot: stubRoot, commandTimeoutMs: 200, jobTimeoutMs: 5000,
          });
          installer.startInstall('syncthing');
          let instJob = null;
          for (let i = 0; i < 30; i++) {
            await sleep(150);
            instJob = installer.getStatus('syncthing');
            if (instJob.state !== 'running') break;
          }
          check('manager: job runtime/installer melewati batas waktu dihentikan paksa',
            !!rtJob && rtJob.state === 'failed' && /batas waktu/.test(rtJob.error || '')
            && !!instJob && instJob.state === 'failed' && /batas/.test(instJob.error || ''),
            JSON.stringify({ rtJob, instJob }).slice(0, 300));
        } finally {
          process.env.PATH = oldPath;
        }
      }
    }


    // --- v0.26.5: perbaikan bug frontend terkonfirmasi (penjaga string/CSS) ---
    {
      const appJs265 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const html265 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const css265 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.26.5: Simpan token kosong ditolak, Hapus tetap penghapusan eksplisit',
        appJs265.includes("if (!$('tunConnectorToken').value.trim())")
        && appJs265.includes("if (!$('cfApiToken').value.trim())")
        && appJs265.includes('token tersimpan tidak diubah. Pakai Hapus Token')
        && appJs265.includes('token tersimpan tidak diubah. Pakai Hapus Token API')
        && appJs265.includes("body: JSON.stringify({ connectorToken: '' })")
        && appJs265.includes("body: JSON.stringify({ apiToken: '' })")
        && require('../package.json').version === '0.47.1');
      check('v0.26.5: editor tangkap isi sebelum simpan + penjaga in-flight Ctrl+S',
        appJs265.includes('editorState.saving')
        && appJs265.includes('if (!editorState.open || editorState.saving) return;')
        && appJs265.includes('const content = $(\'editorText\').value;')
        && appJs265.includes("editorState.dirty = $('editorText').value !== content;")
        && appJs265.includes('editorState.savedContent = content;'));
      check('v0.26.5: password database sekali-tampil tidak terhapus render ulang',
        appJs265.includes('let dbPasswordShown = false;')
        && appJs265.includes('if (dbPasswordShown) { loadSqlite(); return; }')
        && appJs265.includes('dbPasswordShown = true;')
        && appJs265.includes('data-db-dismiss')
        && appJs265.includes('Sudah kusimpan — tutup')
        && appJs265.includes('dbPasswordShown = false;'));
      check('v0.26.5: CSS pratinjau Markdown terbaca + tab-size editor + judul Panduan ter-scope',
        css265.includes('.editor-markdown-preview pre{overflow:auto;border:2px solid var(--ink);background:var(--input-bg);color:var(--ink);')
        && css265.includes('tab-size:2;')
        && css265.includes('.card h3:has(> .guide-btn),.card h4:has(> .guide-btn){display:flex;')
        && !css265.includes('.card h3,.card h4{display:flex'));
      check('v0.26.5: unggah menangkap folder tujuan + antrean in-flight tunggal',
        appJs265.includes('let uploadInFlight = false;')
        && appJs265.includes('const uploadPath = currentPath;')
        && appJs265.includes('await uploadOne(f, row, uploadPath, uploadRoot);')
        && appJs265.includes("encodeURIComponent(uploadPath)"));
      check('v0.26.5: Hapus Server minta konfirmasi seperti Hapus Situs',
        appJs265.includes('Hapus server "${name}"? Server akan dihentikan dan definisinya dihapus, tetapi folder dan isinya tetap ada.'));
      check('v0.26.5: checkAuth gagal tampil pesan+Coba Lagi, Enter memicu masuk',
        appJs265.includes('KeiNode Tidak Terjangkau')
        && appJs265.includes("$('authBtn').textContent = 'Coba Lagi';")
        && appJs265.includes("['authUser', 'authPass', 'authTotp']")
        && appJs265.includes("if (e.key === 'Enter') { e.preventDefault(); $('authBtn').click(); }"));
      check('v0.26.5: Buka di Bantuan membersihkan filter pencarian dulu',
        appJs265.includes("$('helpSearch').value = '';")
        && appJs265.includes("dispatchEvent(new Event('input'))")
        && appJs265.includes("sec.classList.remove('hidden'); sec.open = true;"));
      check('v0.26.5: loader utama catch+toast+token urutan anti-balapan',
        ['filesSeq', 'procSeq', 'appsSeq', 'logsSeq'].every((v) => appJs265.includes('let ' + v + ' = 0;'))
        && appJs265.includes('if (seq !== filesSeq) return;')
        && appJs265.includes('if (seq !== procSeq) return;')
        && appJs265.includes('if (seq !== appsSeq) return;')
        && appJs265.includes('if (seq !== logsSeq) return;'));
      check('v0.26.5: proxy pengaturan kotor tidak ditimpa, Start simpan dulu, label sesuai port',
        appJs265.includes('let proxySettingsDirty = false;')
        && appJs265.includes('if (!proxySettingsDirty) {')
        && appJs265.includes('if (proxySettingsDirty) await saveProxySettings();')
        && appJs265.includes("Number($('proxyTargetPort').value) === Number(target.value)"));
      check('v0.26.5: polling statistik proses segarkan meter + render ulang perubahan struktur',
        appJs265.includes('data-meter="cpu"') && appJs265.includes('data-meter="mem"')
        && appJs265.includes("el.querySelector('[data-meter=\"cpu\"]')")
        && appJs265.includes('cpuFill.style.width = w')
        && appJs265.includes('memFill.style.width = pct')
        && appJs265.includes('const structuralChange =')
        && appJs265.includes('if (structuralChange) { loadProcesses(); return; }'));
      check('v0.26.5: penjaga kirim-ganda enam formulir',
        ['noteAdd', 'shareCreate', 'schedAdd', 'siteAdd', 'starterGo'].every((id) =>
          appJs265.includes("$('" + id + "').disabled = true;")
          && appJs265.includes("$('" + id + "').disabled = false;"))
        && appJs265.includes('let authBusy = false;')
        && appJs265.includes('if (authBusy) return;'));
      check('v0.26.5: galeri anti ketuk-ganda, overlay aksesibel, nama berkas tombol, tanpa escape ganda',
        appJs265.includes('let galleryLoading = false;')
        && appJs265.includes('if (galleryLoading) return;')
        && html265.includes('role="dialog" aria-modal="true" aria-label="Foto, video, atau audio ukuran penuh"')
        && appJs265.includes('function closeGallery()')
        && appJs265.includes("if (e.target === $('galleryOverlay')) closeGallery();")
        && appJs265.includes("if (e.key === 'Escape') { closeGallery(); return; }")
        && appJs265.includes('galleryOpener.focus()')
        && appJs265.includes('<button type="button" class="name" data-path=')
        && css265.includes('.filerow button.name{')
        && css265.includes('cursor:pointer}')
        && !css265.includes('min-height:44px;cursor:pointer')
        && !appJs265.includes('foto di ${esc(d.roots[d.root]'));
      check('v0.26.5: log tunnel + penampil log tidak menarik posisi baca',
        appJs265.includes('const tunNearBottom =')
        && appJs265.includes('if (tunNearBottom) tunPre.scrollTop = tunPre.scrollHeight;')
        && appJs265.includes('const nearBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;')
        && appJs265.includes('if (nearBottom) pre.scrollTop = pre.scrollHeight;'));
      check('v0.26.5: toggle notifikasi nonaktif sampai status pertama termuat',
        html265.includes('<button id="notifyToggle" class="btn small" disabled>')
        && appJs265.includes('let notifyLoaded = false;')
        && appJs265.includes('let notifyBusy = false;')
        && appJs265.includes('if (!notifyLoaded || notifyBusy) return;'));
      check('v0.26.5: href server hanya http/https + Markdown tolak protocol-relative backslash',
        appJs265.includes('const safeHttpUrl =')
        && appJs265.includes('const safeTunUrl = safeHttpUrl(s.url);')
        && appJs265.includes('const safeAppUrl = safeHttpUrl(a.url);')
        && appJs265.includes('const safeHomepage = safeHttpUrl(a.homepage);')
        && appJs265.includes('const safeReleaseUrl = safeHttpUrl(d.url);')
        && appJs265.includes('url = safeHttpUrl(url);')
        && appJs265.includes('/^[/\\\\][/\\\\]/.test(u)'));
    }


    // --- v0.26.6: konsistensi desain/microcopy/perilaku/dokumen ---
    {
      const html266 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app266 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css266 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const readme266 = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8')
        + fs.readFileSync(path.join(__dirname, '..', 'docs', 'fitur.md'), 'utf8');
      check('v0.26.6: status tunnel stopping berlabel Menghentikan + Start/Stop nonaktif + badge berdenyut',
        app266.includes("stopping: 'Menghentikan…'")
        && app266.includes("s.status === 'stopping'")
        && css266.includes('.badge.stopping'));
      check('v0.26.6: badge semantik ok/flag/warn, tidak meminjam running/online/manual',
        css266.includes('.badge.ok{') && css266.includes('.badge.flag{') && css266.includes('.badge.warn{')
        && !app266.includes('badge online') && !app266.includes('badge manual'));
      check('v0.26.6: tema gelap color-scheme + theme-color mengikuti tema',
        css266.includes('color-scheme:dark') && css266.includes('color-scheme:light')
        && html266.includes('id="themeColor"') && app266.includes("getElementById('themeColor')"));
      check('v0.26.6: config/data tertutup tercermin di Panduan + Bantuan + changelog v0.26.5 backend',
        app266.includes('Folder config/ dan data/ milik KeiNode sendiri juga tertutup total')
        && html266.includes('tertutup total dari Berkas')
        && readme266.includes('478 sebelumnya + 80 penjaga')
        && readme266.includes('Perbaikan bug menyeluruh dari audit'));
      check('v0.26.6: api mengutamakan message, Panel Server paritas disabled, urutan drawer = sheet',
        app266.includes('data.message || data.error')
        && app266.includes("pr.installing || pr.status === 'running' ? 'disabled'")
        && html266.indexOf('drawer-item" data-nav="apps"') < html266.indexOf('drawer-item" data-nav="hosting"'));
      check('v0.26.6: versi package + changelog terbundel teratas mengikuti rilis',
        require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      check('v0.26.6: SQLite menolak folder terlindungi + placeholder tidak mengarah ke data/',
        fs.readFileSync(path.join(__dirname, '..', 'lib', 'databases.js'), 'utf8').includes('isInProtectedSubtree(abs)')
        && html266.includes('Contoh: proyekku/toko.db'));
      check('v0.26.6: Batal ekstraksi membatalkan + unggah menimpa minta konfirmasi',
        app266.includes('Lanjutkan ekstraksi ke ')
        && app266.includes('berkas sudah ada di folder ini dan akan ditimpa'));
      check('v0.26.6: gagal fetch berpesan Indonesia + mode tes notifikasi terlihat',
        app266.includes('Tidak dapat menghubungi KeiNode')
        && app266.includes('Mode tes aktif (KEINODE_TEST=1)'));
      check('v0.26.6: katalog Server Berkas + peringatan config/data, README fitur selaras',
        fs.readFileSync(path.join(__dirname, '..', 'apps', 'catalog.json'), 'utf8').includes('Server Berkas (Python)')
        && readme266.includes('grafik riwayat 1 jam terakhir')
        && readme266.includes('kind: detected/managed/installable'));
    }

    // --- v0.26.8: Log + Terminal ringkas (screenshot pemilik) ---
    {
      const html267 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app267 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css267 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.26.8: Log toolbar ringkas, ? sebaris tab, tanpa baris guide sendiri',
        html267.includes('class="log-toolbar"') && html267.includes('class="log-tabs"')
        && html267.includes('class="log-opts"') && html267.includes('class="log-actions"')
        && !html267.includes('guide-row')
        && html267.indexOf('data-source="incidents"') < html267.indexOf('data-guide="log"')
        && html267.indexOf('data-guide="log"') < html267.indexOf('id="logLinesSel"')
        && css267.includes('.log-toolbar{display:flex;align-items:stretch;gap:var(--sp-2);margin-bottom:var(--sp-2)}')
        && css267.includes('.log-tabs .logsrc{flex:1 1 0;min-width:0'));
      check('v0.26.8: keybar terminal satu baris geser, tombol tidak menyusut',
        !html267.includes('term-key-row')
        && (html267.match(/term-key-sep/g) || []).length === 4
        && html267.indexOf('data-k="esc"') < html267.indexOf('data-k="up"')
        && html267.indexOf('data-k="pgdn"') < html267.indexOf('data-k="pipe"')
        && html267.indexOf('data-k="dot"') < html267.indexOf('id="termCtrlC"')
        && css267.includes('.term-keys{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scroll-snap-type:x proximity')
        && css267.includes('scrollbar-width:none')
        && css267.includes('.term-keys::-webkit-scrollbar{display:none}')
                && css267.includes('.term-keys .tkey{flex:0 0 auto;scroll-snap-align:start;min-width:56px;min-height:44px')
        && !css267.includes('.term-keys{display:grid;grid-template-columns:repeat(5,1fr)'));
      check('v0.26.8: aksi terminal ikut rel geser, Hubungkan/Putuskan tetap terlihat',
        html267.includes('id="termCopy" class="tkey tkey-sym"')
        && html267.includes('id="termPaste" class="tkey tkey-sym"')
        && html267.includes('id="termFull" class="tkey tkey-sym"')
        && html267.includes('aria-label="Layar penuh"')
        && html267.indexOf('id="termFull"') < html267.indexOf('id="termConnect"')
        && !html267.includes('term-controls-sub')
        && app267.includes("querySelectorAll('#termKeys .tkey[data-k]')")
        && css267.includes('.term-wrap:fullscreen>*:not(#termScreens){flex:0 0 auto}')
        && css267.includes('height:68dvh')
        && app267.includes("setAttribute('aria-label', fs ? 'Keluar layar penuh' : 'Layar penuh')"));
      check('v0.26.9: rel terminal tanpa mask fade, padding cukup untuk bayangan',
        !css267.includes('.term-keys{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scroll-snap-type:x proximity;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding:2px')
        && css267.includes('scrollbar-width:none;padding:6px 6px 8px;scroll-padding-inline:6px}')
        && !/\.term-keys\{[^}]*mask/.test(css267)
        && css267.includes('overscroll-behavior-x:contain;scroll-snap-type:x proximity'));
      check('v0.27.0: cubit dua jari mengubah font terminal, tanpa zoom halaman',
        app267.includes('initTermPinchZoom')
        && app267.includes("screens.addEventListener('pointerdown'")
        && app267.includes("screens.addEventListener('pointermove'")
        && app267.includes('pinch.startFont * (dist() / pinch.startDist)')
        && app267.includes('Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, Math.round(')
        && app267.includes('requestAnimationFrame(applyPending)')
        && app267.includes('clearSelection')
        && app267.includes("screens.addEventListener('touchmove'")
        && app267.includes("screens.addEventListener('gesturestart'")
        && css267.includes('#termScreens{display:flex;flex-direction:column;touch-action:pan-x pan-y}')
        && html267.includes('Cubit dua jari di layar terminal')
        && html267.includes('<strong>Cubit dua jari</strong>'));
      check('v0.27.1: scroll satu jari tidak mengubah font (tanpa cubit palsu)',
        app267.includes("window.addEventListener('pointerup', endPointer, { passive: true })")
        && app267.includes("window.addEventListener('pointercancel', endPointer, { passive: true })")
        && app267.includes("window.addEventListener('blur', clearAll)")
        && app267.includes("screens.addEventListener('contextmenu', clearAll)")
        && app267.includes("document.addEventListener('visibilitychange'")
        && app267.includes('if (pointers.size >= 2) clearAll();')
        && app267.includes('Math.abs(d - pinch.startDist) <= 14')
        && app267.includes('Math.abs(d / pinch.startDist - 1) <= 0.08')
        && app267.includes('pinch = { startDist: d, startFont: termFontSize, active: true }')
        && app267.includes('if (e.buttons === 0) { clearAll(); return; }')
        && !app267.includes("screens.addEventListener('wheel'")
        && !html267.includes('Ctrl + roda mouse'));
      check('v0.27.2: font terminal rentang 5-20 di semua jalur',
        app267.includes('const TERM_FONT_MIN = 5;')
        && app267.includes('const TERM_FONT_MAX = 20;')
        && app267.includes('Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, saved))')
        && app267.includes('Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, size))')
        && app267.includes('Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, Math.round(')
        && !app267.includes('Math.max(10, Math.min(20,')
        && html267.includes('rentang 5–20'));
      check('v0.27.2: versi 0.27.2 di package + changelog terbundel teratas',
        require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      const termLib = require('../lib/terminal');
      check('v0.27.6: banner ASCII smslant persis hijau + baris versi + prompt user@keinode',
        JSON.stringify(termLib.BANNER_LINES) === JSON.stringify([
          '   __ ___________  ______  ___  ____',
          '  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/',
          ' / ,< / _/_/ //    / /_/ / // / _/',
          '/_/|_/___/___/_/|_/\\____/____/___/',
        ])
        && Math.max(...termLib.BANNER_LINES.map((l) => l.length)) === 36
        && termLib.terminalBanner().startsWith('\x1b[32m   __ ___________')
        && termLib.terminalBanner().includes('\x1b[90mv' + require('../package.json').version + ' \x1b[32m|\x1b[90m KEINODE TERMINAL\x1b[0m')
        && !termLib.terminalBanner().includes('satu shell per tab')
        && !termLib.terminalBanner().includes('terminal tersambung')
        && termLib.PROMPTS.bash.includes('user@keinode ❯')
        && termLib.PROMPTS.zsh === '%F{green}user@keinode ❯%f '
        && termLib.PROMPTS.sh.includes('user@keinode ❯')
        && fs.readFileSync(path.join(__dirname, '..', 'lib', 'terminal.js'), 'utf8').includes('ws.send(terminalBanner())'));
    }

    // --- v0.28.0: token API + webhook + Telegram ---
    {
      const bearer = async (method, pth, token) => {
        const res = await fetch(BASE + pth, {
          method,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
          body: method === 'POST' ? '{}' : undefined,
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      // Proses fixture untuk scope control.
      let r = await req('POST', '/api/processes', { name: 'v1uji', command: ['node', '-e', 'setInterval(()=>{},1000)'], cwd: '' });
      const regOk = r.status === 201;
      r = await req('POST', '/api/processes/start', { name: 'v1uji' });
      const startOk = r.status === 200 && r.data.status === 'running';

      const readTok = await req('POST', '/api/settings/api-tokens', { name: 'uji-read', scope: 'read' });
      const ctrlTok = await req('POST', '/api/settings/api-tokens', { name: 'uji-control', scope: 'control' });
      const listTok = await req('GET', '/api/settings/api-tokens');
      const tokFile = path.join(configDir, 'api-tokens.json');
      const tokRaw = fs.existsSync(tokFile) ? fs.readFileSync(tokFile, 'utf8') : '';
      check('v0.28.0: token API dibuat sekali-tampil, daftar tanpa token/hash, berkas 0600 tanpa plaintext',
        regOk && startOk
        && readTok.status === 201 && /^kn_[A-Za-z0-9_-]{43}$/.test(readTok.data.token || '')
        && ctrlTok.status === 201 && ctrlTok.data.scope === 'control'
        && listTok.data.tokens.length === 2
        && !JSON.stringify(listTok.data).includes(readTok.data.token)
        && !JSON.stringify(listTok.data).includes('hash')
        && !tokRaw.includes(readTok.data.token) && !tokRaw.includes(ctrlTok.data.token)
        && (fs.statSync(tokFile).mode & 0o777) === 0o600,
        JSON.stringify(listTok.data).slice(0, 200));

      const noTok = await bearer('GET', '/api/v1/status', null);
      const badTok = await bearer('GET', '/api/v1/status', 'kn_' + 'A'.repeat(43));
      const readStatus = await bearer('GET', '/api/v1/status', readTok.data.token);
      const readProcs = await bearer('GET', '/api/v1/processes', readTok.data.token);
      const v1Entry = (readProcs.data.processes || []).find((x) => x.name === 'v1uji');
      check('v0.28.0: /api/v1 Bearer — tanpa/salah token 401, read status+proses tersanitasi',
        noTok.status === 401 && badTok.status === 401
        && readStatus.status === 200 && readStatus.data.version === '0.47.1' && !!readStatus.data.system
        && readProcs.status === 200 && !!v1Entry && v1Entry.status === 'running'
        && !('command' in v1Entry) && !('env' in v1Entry) && !('cwd' in v1Entry),
        JSON.stringify({ noTok: noTok.status, badTok: badTok.status, readStatus: readStatus.status }).slice(0, 200));

      const readRestart = await bearer('POST', '/api/v1/processes/v1uji/restart', readTok.data.token);
      const ctrlRestart = await bearer('POST', '/api/v1/processes/v1uji/restart', ctrlTok.data.token);
      const ctrlMissing = await bearer('POST', '/api/v1/processes/tidakada/start', ctrlTok.data.token);
      check('v0.28.0: scope read ditolak restart 403, control restart 200, proses tak dikenal 404',
        readRestart.status === 403
        && ctrlRestart.status === 200 && ctrlRestart.data.process.status === 'running'
        && ctrlMissing.status === 404,
        JSON.stringify({ readRestart: readRestart.status, ctrlRestart: ctrlRestart.status }).slice(0, 200));

      // Ubah scope lalu cabut: token read jadi control, lalu dicabut -> 401.
      const upd = await req('PUT', '/api/settings/api-tokens', { id: readTok.data.id, scope: 'control' });
      const afterUpd = await bearer('POST', '/api/v1/processes/v1uji/stop', readTok.data.token);
      const rev = await req('DELETE', '/api/settings/api-tokens', { id: readTok.data.id });
      const afterRev = await bearer('GET', '/api/v1/status', readTok.data.token);
      check('v0.28.0: ubah scope token berlaku langsung, cabut token langsung 401',
        upd.status === 200 && upd.data.scope === 'control'
        && afterUpd.status === 200 && afterUpd.data.process.status === 'stopped'
        && rev.status === 200 && afterRev.status === 401,
        JSON.stringify({ upd, afterUpd, rev, afterRev }).slice(0, 300));
      await req('DELETE', '/api/processes', { name: 'v1uji' });

      // Webhook: penolakan SSRF sebelum konfigurasi sah.
      const metaHook = await req('POST', '/api/settings/alerts/webhook', { url: 'http://169.254.169.254/latest/meta-data/', enabled: true, allowPrivate: true, events: ['process.down'] });
      const lanHook = await req('POST', '/api/settings/alerts/webhook', { url: stubBase + '/hook', enabled: true, allowPrivate: false, events: ['process.down'] });
      const credHook = await req('POST', '/api/settings/alerts/webhook', { url: 'https://user:pass@example.com/hook', enabled: true, allowPrivate: false, events: ['process.down'] });
      check('v0.28.0: webhook metadata/LAN-tanpa-izin/kredensial-di-URL ditolak',
        metaHook.status === 400 && /metadata/.test(metaHook.data.error || '')
        && lanHook.status === 400 && /lokal\/LAN/.test(lanHook.data.error || '')
        && credHook.status === 400 && /nama pengguna/.test(credHook.data.error || ''),
        JSON.stringify({ metaHook: metaHook.data, lanHook: lanHook.data }).slice(0, 240));

      const tgToken = '123456789:' + 'A'.repeat(35);
      const hookSave = await req('POST', '/api/settings/alerts/webhook', {
        url: stubBase + '/hook', enabled: true, allowPrivate: true,
        events: ['process.down', 'process.up', 'backup.done'],
      });
      const tgSave = await req('POST', '/api/settings/alerts/telegram', {
        botToken: tgToken, chatId: '424242', enabled: true, cooldownMinutes: 60,
        rules: { processDown: true, batteryLow: true, batteryThreshold: 20, diskFull: true, diskThreshold: 90 },
      });
      const alertsGet = await req('GET', '/api/settings/alerts');
      const alertsRaw = fs.readFileSync(path.join(configDir, 'alerts.json'), 'utf8');
      check('v0.28.0: secret webhook sekali-tampil, token bot/chat ID tidak pernah dikembalikan API, alerts.json 0600',
        hookSave.status === 200 && /^whsec_/.test(hookSave.data.webhookSecret || '')
        && tgSave.status === 200 && tgSave.data.telegram.hasBotToken === true && tgSave.data.telegram.hasChatId === true
        && !JSON.stringify(alertsGet.data).includes(hookSave.data.webhookSecret)
        && !JSON.stringify(alertsGet.data).includes(tgToken)
        && !JSON.stringify(alertsGet.data).includes('424242')
        && alertsGet.data.webhook.hasSecret === true
        && (fs.statSync(path.join(configDir, 'alerts.json')).mode & 0o777) === 0o600
        && alertsRaw.includes(tgToken),
        JSON.stringify(alertsGet.data).slice(0, 240));

      const hookTest = await req('POST', '/api/settings/alerts/webhook/test', {});
      const hookHit = stubHits.filter((h) => h.url === '/hook').pop();
      const expectedSig = hookHit
        ? 'sha256=' + crypto.createHmac('sha256', hookSave.data.webhookSecret).update(hookHit.body).digest('hex')
        : '';
      check('v0.28.0: tes webhook terkirim ke stub dengan tanda tangan HMAC yang benar',
        hookTest.status === 200 && hookTest.data.ok === true && hookTest.data.status === 200
        && !!hookHit && hookHit.headers['x-keinode-event'] === 'test'
        && hookHit.headers['x-keinode-signature'] === expectedSig
        && JSON.parse(hookHit.body).event === 'test');

      const tgTest = await req('POST', '/api/settings/alerts/telegram/test', {});
      const tgHit = stubHits.filter((h) => h.url.includes('/sendMessage')).pop();
      check('v0.28.0: tes Telegram terkirim ke stub (chat ID di body, token hanya di jalur stub)',
        tgTest.status === 200 && tgTest.data.ok === true
        && !!tgHit && tgHit.url === `/bot${tgToken}/sendMessage`
        && JSON.parse(tgHit.body).chat_id === '424242'
        && /tes peringatan Telegram/.test(JSON.parse(tgHit.body).text)
        && !JSON.stringify(tgTest.data).includes(tgToken));

      // Kejadian asli: proses yang langsung keluar -> webhook process.down
      // + Telegram proses berhenti (dedupe/cooldown menjaga satu pesan).
      const hookBefore = stubHits.filter((h) => h.url === '/hook').length;
      const tgBefore = stubHits.filter((h) => h.url.includes('/sendMessage')).length;
      await req('POST', '/api/processes', { name: 'v1crash', command: ['node', '-e', 'process.exit(3)'], cwd: '' });
      await req('POST', '/api/processes/start', { name: 'v1crash' });
      let downHit = null, tgDownHit = null;
      for (let i = 0; i < 30 && (!downHit || !tgDownHit); i++) {
        await sleep(200);
        downHit = stubHits.filter((h) => h.url === '/hook').slice(hookBefore)
          .find((h) => { try { const b = JSON.parse(h.body); return b.event === 'process.down' && b.data.name === 'v1crash'; } catch { return false; } });
        tgDownHit = stubHits.filter((h) => h.url.includes('/sendMessage')).slice(tgBefore)
          .find((h) => /v1crash/.test(h.body));
      }
      check('v0.28.0: proses berhenti memicu webhook process.down + Telegram',
        !!downHit && !!tgDownHit,
        `hook=${stubHits.filter((h) => h.url === '/hook').length - hookBefore} tg=${stubHits.filter((h) => h.url.includes('/sendMessage')).length - tgBefore}`);
      await req('DELETE', '/api/processes', { name: 'v1crash' });

      // Unit: klasifikasi IP, validasi URL, ambang+cooldown, error jujur.
      const alertsLib = require('../lib/alerts');
      const unitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keinode-alerts-'));
      let fakeNow = 1000000;
      const sent = [];
      const unit = alertsLib.createAlerts(unitDir, {
        version: '0.28.0', now: () => fakeNow,
        postJsonImpl: async (url, body) => {
          sent.push({ url, body: JSON.parse(body) });
          if (url.includes('sendMessage') && sent.length === 1) {
            return { status: 401, text: JSON.stringify({ ok: false, description: 'Unauthorized' }) };
          }
          return { status: 200, text: JSON.stringify({ ok: true, result: {} }) };
        },
      });
      unit.setTelegram({
        botToken: tgToken, chatId: '424242', enabled: true, cooldownMinutes: 60,
        rules: { processDown: true, batteryLow: true, batteryThreshold: 20, diskFull: true, diskThreshold: 90 },
      });
      const tg401 = await unit.testTelegram();
      const lowStatus = { battery: { available: true, percentage: 15, status: 'DISCHARGING' }, disk: { usedPercent: 95 } };
      const firstEval = await unit.evaluateThresholds(lowStatus);
      const secondEval = await unit.evaluateThresholds(lowStatus); // masih aktif: tidak mengulang
      await unit.evaluateThresholds({ battery: { available: true, percentage: 80, status: 'CHARGING' }, disk: { usedPercent: 40 } });
      fakeNow += 5 * 60 * 1000; // pulih lalu rendah lagi, masih dalam cooldown 60 mnt
      const cooldownEval = await unit.evaluateThresholds(lowStatus);
      const batteryMsgs = sent.filter((x) => /baterai \d+%/.test(x.body.text || '')).length;
      const diskMsgs = sent.filter((x) => /penyimpanan terpakai/.test(x.body.text || '')).length;
      check('v0.28.0: ambang baterai/disk sekali per penyeberangan + cooldown, error Telegram 401 jujur tanpa token',
        tg401.ok === false && /token bot \(401\)/.test(tg401.error || '') && !tg401.error.includes(tgToken)
        && firstEval.length === 2 && firstEval.every((x) => x.ok)
        && secondEval.length === 0
        && cooldownEval.length === 2 && cooldownEval.every((x) => x.skipped && x.reason === 'cooldown')
        && batteryMsgs === 1 && diskMsgs === 1,
        JSON.stringify({ firstEval, cooldownEval, batteryMsgs, diskMsgs }).slice(0, 240));
      rmrfSync(unitDir, { recursive: true, force: true });

      check('v0.28.0: klasifikasi IP anti-SSRF (metadata selalu, privat butuh izin)',
        alertsLib.classifyIp('169.254.169.254') === 'metadata'
        && alertsLib.classifyIp('100.100.100.200') === 'metadata'
        && alertsLib.classifyIp('fd00:ec2::254') === 'metadata'
        && alertsLib.classifyIp('192.168.1.1') === 'private'
        && alertsLib.classifyIp('127.0.0.1') === 'private'
        && alertsLib.classifyIp('::ffff:127.0.0.1') === 'private'
        && alertsLib.classifyIp('8.8.8.8') === 'public'
        && alertsLib.classifyIp('0.0.0.0') === 'blocked');

      const html28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mock28 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.28.0: UI Pengaturan token/webhook/Telegram + panduan + mock demo',
        html28.includes('id="apiTokenCreateBtn"') && html28.includes('id="webhookTestBtn"')
        && html28.includes('id="telegramTestBtn"') && html28.includes('data-guide="api-webhook"')
        && html28.includes('data-guide="telegram"')
        && app28.includes("'api-webhook': { title: 'Token API & Webhook'")
        && app28.includes("'telegram': { title: 'Peringatan Telegram'")
        && app28.includes("api('/api/settings/api-tokens'")
        && app28.includes("api('/api/settings/alerts/webhook/test'")
        && app28.includes("api('/api/settings/alerts/telegram/test'")
        && mock28.includes("'/api/settings/api-tokens'")
        && mock28.includes("'/api/settings/alerts'")
        && mock28.includes("'/api/settings/alerts/webhook/test'")
        && mock28.includes("'/api/settings/alerts/telegram/test'"));
    }

    // --- v0.29.0: WebDAV + konsol query SQL ---
    {
      const dbLib29 = require('../lib/databases');
      const classify = (q) => { try { return dbLib29.classifyQuery(q).kind; } catch (e) { return 'err' + e.statusCode; } };
      check('v0.29.0: penggolong query — SELECT/PRAGMA/EXPLAIN baca, tulis terdeteksi, fungsi berkas + multi-pernyataan ditolak',
        classify('SELECT * FROM t') === 'read'
        && classify('WITH x AS (SELECT 1) SELECT * FROM x') === 'read'
        && classify('PRAGMA table_info(t)') === 'read'
        && classify('EXPLAIN SELECT 1') === 'read'
        && classify('INSERT INTO t VALUES (1)') === 'write'
        && classify('WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x') === 'write'
        && classify('EXPLAIN ANALYZE SELECT 1') === 'write'
        && classify('PRAGMA user_version = 2') === 'write'
        && classify("SELECT LOAD_FILE('/etc/passwd')") === 'err403'
        && classify("SELECT * FROM t INTO OUTFILE '/tmp/x'") === 'err403'
        && classify('ATTACH DATABASE \'x.db\' AS x') === 'err403'
        && classify('SELECT 1; SELECT 2') === 'err400'
        && classify("SELECT ';'") === 'read'
        && classify('.shell ls') === 'err400'
        && classify("SELECT * FROM t /*!50000 INTO OUTFILE '/tmp/x' */") === 'err403'
        && classify("SELECT readfile('/etc/passwd')") === 'err403'
        && classify("SELECT writefile('/tmp/x', 'y')") === 'err403'
        && classify('SELECT pg_terminate_backend(123)') === 'write'
        && classify("SELECT nextval('seq')") === 'write');
      check('v0.29.0: parser hasil query CSV/batch-tab/JSON SQLite + plafon 200 baris',
        JSON.stringify(dbLib29.parseCsv('a,b\n1,"x,y"\n2,NULL')) === JSON.stringify([['a', 'b'], ['1', 'x,y'], ['2', 'NULL']])
        && dbLib29.parseTabBatch('a\tb\n1\tx\\ty\n2\tNULL').rows[0][1] === 'x\ty'
        && dbLib29.parseTabBatch('a\tb\n1\tx\n2\tNULL').rows[1][1] === null
        && dbLib29.parseSqliteJson('[{"a":1},{"a":null}]').rows.length === 2
        && dbLib29.capQueryRows(['x'], Array.from({ length: 250 }, (_, i) => [i])).truncated === true
        && dbLib29.capQueryRows(['x'], Array.from({ length: 250 }, (_, i) => [i])).returnedRows === 200);

      // Fixture root WebDAV + symlink jahat ke config dan ke luar jail.
      const davRoot = path.join(rootDir, 'webdav-uji');
      fs.mkdirSync(davRoot, { recursive: true });
      fs.writeFileSync(path.join(davRoot, 'halo.txt'), 'halo webdav');
      try { fs.symlinkSync(configDir, path.join(davRoot, 'ke-config')); } catch { /* abaikan */ }
      try { fs.symlinkSync(tmp, path.join(davRoot, 'ke-luar')); } catch { /* abaikan */ }
      const davPort = await freePort();
      const davSave = await req('POST', '/api/settings/webdav', {
        root: 'webdav-uji', username: 'davuji', password: 'password-dav-uji', port: davPort, readOnly: true, lan: false,
      });
      const davFile = path.join(configDir, 'webdav.json');
      const davRaw = fs.existsSync(davFile) ? fs.readFileSync(davFile, 'utf8') : '';
      check('v0.29.0: kredensial WebDAV tersimpan hash 0600 tanpa plaintext, status tanpa hash/password',
        davSave.status === 200 && davSave.data.hasPassword === true && davSave.data.username === 'davuji'
        && davSave.data.readOnly === true && davSave.data.lan === false
        && !JSON.stringify(davSave.data).includes('hash') && !JSON.stringify(davSave.data).includes('password-dav-uji')
        && !davRaw.includes('password-dav-uji')
        && (fs.statSync(davFile).mode & 0o777) === 0o600,
        JSON.stringify(davSave.data).slice(0, 200));

      const davStart = await req('POST', '/api/settings/webdav/start', {});
      const davAuth = 'Basic ' + Buffer.from('davuji:password-dav-uji').toString('base64');
      const davReq = async (method, pth, body, headers = {}, auth = davAuth) => {
        const res = await fetch('http://127.0.0.1:' + davPort + pth, {
          method, headers: { ...(auth ? { Authorization: auth } : {}), ...headers }, body,
        });
        return { status: res.status, headers: res.headers, text: await res.text() };
      };
      const davNoAuth = await davReq('PROPFIND', '/', null, { Depth: '1' }, null);
      const davWrong = await davReq('GET', '/halo.txt', null, {}, 'Basic ' + Buffer.from('davuji:salah').toString('base64'));
      check('v0.29.0: WebDAV Start loopback, tanpa/salah kredensial 401 + tantangan Basic',
        davStart.status === 200 && davStart.data.running === true && davStart.data.boundHost === '127.0.0.1'
        && davNoAuth.status === 401 && String(davNoAuth.headers.get('www-authenticate') || '').includes('Basic')
        && davWrong.status === 401,
        JSON.stringify({ start: davStart.status, noAuth: davNoAuth.status, wrong: davWrong.status }));

      const davProp = await davReq('PROPFIND', '/', null, { Depth: '1' });
      check('v0.29.0: PROPFIND 207 mendaftar berkas, symlink ke config/luar jail disembunyikan',
        davProp.status === 207 && davProp.text.includes('<D:href>/halo.txt</D:href>')
        && !davProp.text.includes('ke-config') && !davProp.text.includes('ke-luar')
        && davProp.text.includes('<D:collection/>'),
        davProp.text.slice(0, 200));

      const davGet = await davReq('GET', '/halo.txt');
      const davSymlink = await davReq('GET', '/ke-config/auth.json');
      const davTraversal = await new Promise((resolve) => {
        const rq = http.request({
          host: '127.0.0.1', port: davPort, method: 'GET',
          path: '/..%2f..%2fconfig%2fauth.json', headers: { Authorization: davAuth },
        }, (rs) => { let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => resolve({ status: rs.statusCode, text: t })); });
        rq.on('error', () => resolve({ status: 0, text: '' }));
        rq.end();
      });
      check('v0.29.0: GET berkas jalan, symlink config + traversal terkode ditolak 403 tanpa isi rahasia',
        davGet.status === 200 && davGet.text === 'halo webdav'
        && davSymlink.status === 403 && davTraversal.status === 403
        && !davSymlink.text.includes('hash') && !davTraversal.text.includes('hash'),
        JSON.stringify({ get: davGet.status, symlink: davSymlink.status, traversal: davTraversal.status }));

      const davPutRo = await davReq('PUT', '/baru.txt', 'baru');
      const davDelRo = await davReq('DELETE', '/halo.txt');
      check('v0.29.0: mode hanya-baca menolak PUT/DELETE 403',
        davPutRo.status === 403 && davDelRo.status === 403 && fs.existsSync(path.join(davRoot, 'halo.txt')));

      await req('POST', '/api/settings/webdav', { readOnly: false });
      const davPut = await davReq('PUT', '/baru.txt', 'isi baru');
      const davMkcol = await davReq('MKCOL', '/folder');
      const davMove = await davReq('MOVE', '/baru.txt', null, { Destination: 'http://127.0.0.1:' + davPort + '/folder/pindah.txt' });
      const davMoved = fs.existsSync(path.join(davRoot, 'folder', 'pindah.txt'))
        && fs.readFileSync(path.join(davRoot, 'folder', 'pindah.txt'), 'utf8') === 'isi baru';
      const davDelete = await davReq('DELETE', '/folder/pindah.txt');
      check('v0.29.0: mode baca-tulis PUT 201 + MKCOL 201 + MOVE + DELETE 204',
        davPut.status === 201 && davMkcol.status === 201 && davMove.status === 201
        && davMoved && davDelete.status === 204
        && !fs.existsSync(path.join(davRoot, 'folder', 'pindah.txt')),
        JSON.stringify({ put: davPut.status, mkcol: davMkcol.status, move: davMove.status, del: davDelete.status }));

      const davMoveEscape = await davReq('MOVE', '/halo.txt', null,
        { Destination: 'http://127.0.0.1:' + davPort + '/..%2fkeluar.txt' });
      const davPutSymlink = await davReq('PUT', '/ke-config/jahat.txt', 'jahat');
      // Temuan 43: DELETE/MOVE tautan keluar jail/ke config
      // mengoperasikan tautannya; target tetap utuh.
      const davDelLink = await davReq('DELETE', '/ke-luar');
      const davMoveLink = await davReq('MOVE', '/ke-config', null,
        { Destination: 'http://127.0.0.1:' + davPort + '/tautan-pindah' });
      const davDelMovedLink = await davReq('DELETE', '/tautan-pindah');
      const davLinkGone = (x) => { try { fs.lstatSync(x); return false; } catch { return true; } };
      check('v0.29.0: MOVE tujuan kabur + PUT lewat symlink config ditolak, DELETE/MOVE tautan hanya tautannya (temuan 43)',
        davMoveEscape.status === 403 && davPutSymlink.status === 403
        && fs.existsSync(path.join(davRoot, 'halo.txt'))
        && !fs.existsSync(path.join(configDir, 'jahat.txt'))
        && !fs.existsSync(path.join(rootDir, 'keluar.txt'))
        && davDelLink.status === 204 && davLinkGone(path.join(davRoot, 'ke-luar')) && fs.existsSync(tmp)
        && davMoveLink.status === 201 && davDelMovedLink.status === 204
        && davLinkGone(path.join(davRoot, 'ke-config')) && fs.existsSync(path.join(configDir, 'auth.json')),
        JSON.stringify({ delLink: davDelLink.status, moveLink: davMoveLink.status, delMoved: davDelMovedLink.status }));

      // Lockout: 5 gagal berurutan -> 429, kredensial benar pun ditahan,
      // sesudah masa kunci tes (1,2 dtk) bisa masuk lagi.
      let davLockStatus = 0;
      for (let i = 0; i < 5; i++) {
        const bad = await davReq('GET', '/halo.txt', null, {},
          'Basic ' + Buffer.from('davuji:salah-' + i).toString('base64'));
        davLockStatus = bad.status;
      }
      const davLockedCorrect = await davReq('GET', '/halo.txt');
      let davAfterLock = { status: 0 };
      await waitFor(async () => {
        davAfterLock = await davReq('GET', '/halo.txt');
        return davAfterLock.status === 200;
      }, 8000, 200);
      check('v0.29.0: lockout autentikasi WebDAV 429 sesudah 5 gagal, pulih sesudah masa kunci',
        davLockStatus === 429 && davLockedCorrect.status === 429 && davAfterLock.status === 200,
        JSON.stringify({ lock: davLockStatus, correct: davLockedCorrect.status, after: davAfterLock.status }));

      const davStop = await req('POST', '/api/settings/webdav/stop', {});
      let davClosed = false;
      try { await fetch('http://127.0.0.1:' + davPort + '/', { headers: { Authorization: davAuth } }); }
      catch { davClosed = true; }
      check('v0.29.0: WebDAV Stop menutup port dan status jujur berhenti',
        davStop.status === 200 && davStop.data.running === false && davClosed);

      // Konsol query SQLite ujung-ke-ujung (atau jujur bila CLI absen).
      const engines29 = await req('GET', '/api/databases');
      const sqlite29 = (engines29.data || []).find((e) => e.id === 'sqlite');
      const sqliteReady = !!(sqlite29 && sqlite29.installed);
      await req('POST', '/api/databases/sqlite/create', { path: 'query-uji.db' });
      const qNoConfirm = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'CREATE TABLE toko (id INTEGER, nama TEXT)', readOnly: false,
      });
      const qCreate = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'CREATE TABLE toko (id INTEGER, nama TEXT)', readOnly: false, confirmWrite: true,
      });
      const qInsert = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: "INSERT INTO toko VALUES (1, 'kopi'), (2, NULL)", readOnly: false, confirmWrite: true,
      });
      check('v0.29.0: konsol query tulis butuh konfirmasi, CREATE+INSERT jalan dengan baris terpengaruh',
        sqliteReady
          ? qNoConfirm.status === 400 && qCreate.status === 200
            && qInsert.status === 200 && qInsert.data.affectedRows === 2
          : qCreate.status === 400 && String(qCreate.data.error || '').includes('sqlite3 belum terpasang'),
        JSON.stringify({ noConfirm: qNoConfirm.status, create: qCreate.status, insert: qInsert.data }).slice(0, 200));

      const qSelect = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'SELECT id, nama FROM toko ORDER BY id',
      });
      const qReadInsert = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: "INSERT INTO toko VALUES (3, 'teh')",
      });
      const qError = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'SELECT * FROM tabel_tidak_ada',
      });
      check('v0.29.0: konsol hanya-baca SELECT bertabel, INSERT ditolak 403, error mesin jujur',
        sqliteReady
          ? qSelect.status === 200 && qSelect.data.columns.join(',') === 'id,nama'
            && qSelect.data.rows.length === 2 && qSelect.data.rows[0][1] === 'kopi'
            && qSelect.data.rows[1][1] === null && qSelect.data.readOnly === true
            && qReadInsert.status === 403
            && qError.status === 400 && String(qError.data.error || '').includes('tabel_tidak_ada')
          : qSelect.status === 400 && qReadInsert.status === 403,
        JSON.stringify({ select: qSelect.data, readInsert: qReadInsert.status, error: qError.data }).slice(0, 250));

      await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'CREATE TABLE angka (x INTEGER)', readOnly: false, confirmWrite: true,
      });
      await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db',
        sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 250) INSERT INTO angka SELECT x FROM c',
        readOnly: false, confirmWrite: true,
      });
      const qCap = await req('POST', '/api/databases/query', {
        engine: 'sqlite', path: 'query-uji.db', sql: 'SELECT x FROM angka ORDER BY x',
      });
      check('v0.29.0: hasil query dibatasi 200 baris dengan catatan pemotongan',
        sqliteReady
          ? qCap.status === 200 && qCap.data.returnedRows === 200 && qCap.data.rowCount === 250
            && qCap.data.truncated === true && String(qCap.data.note || '').includes('200')
          : qCap.status === 400,
        JSON.stringify(qCap.data).slice(0, 200));

      const html29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mock29 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.29.0: UI WebDAV + konsol query, panduan webdav, mock demo, versi 0.30.0',
        html29.includes('id="webdavStartBtn"') && html29.includes('id="webdavRoot"')
        && html29.includes('data-guide="webdav"') && html29.includes('id="queryRun"')
        && html29.includes('id="queryReadOnly"') && html29.includes('Konsol Query SQL')
        && app29.includes("'webdav': { title: 'WebDAV'")
        && app29.includes("api('/api/settings/webdav/start'")
        && app29.includes("api('/api/databases/query'")
        && mock29.includes("'/api/settings/webdav'")
        && mock29.includes("'/api/databases/query'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }
    // --- v0.30.0 Stage C: multi-pengguna + QR/landing link berbagi ---
    {
      // Dekoder QR independen untuk tes: baca bit format dari matriks,
      // unmask, baca codeword zigzag, deinterleave, periksa sindrom
      // Reed–Solomon tiap blok = 0, lalu parse segmen byte-nya.
      const qrTable = {
        1: { ec: 10, groups: [[1, 16]], align: [] }, 2: { ec: 16, groups: [[1, 28]], align: [6, 18] },
        3: { ec: 26, groups: [[1, 44]], align: [6, 22] }, 4: { ec: 18, groups: [[2, 32]], align: [6, 26] },
        5: { ec: 24, groups: [[2, 43]], align: [6, 30] }, 6: { ec: 16, groups: [[4, 27]], align: [6, 34] },
        7: { ec: 18, groups: [[4, 31]], align: [6, 22, 38] }, 8: { ec: 22, groups: [[2, 38], [2, 39]], align: [6, 24, 42] },
        9: { ec: 22, groups: [[3, 36], [2, 37]], align: [6, 26, 46] }, 10: { ec: 26, groups: [[4, 43], [1, 44]], align: [6, 28, 50] },
      };
      const gfExp = []; const gfLog = [];
      { let x = 1; for (let i = 0; i < 255; i++) { gfExp[i] = x; gfLog[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } }
      const gfMul = (a, b) => (!a || !b ? 0 : gfExp[(gfLog[a] + gfLog[b]) % 255]);
      function decodeQrRows(rows) {
        const size = rows.length;
        const version = (size - 17) / 4;
        const spec = qrTable[version];
        if (!spec) return null;
        const at = (x, y) => rows[y][x] === '1' ? 1 : 0;
        // Bit format salinan pertama -> mask + indikator EC (M = 00).
        let fb = 0;
        const pos = [];
        for (let i = 0; i <= 5; i++) pos.push([8, i]);
        pos.push([8, 7], [8, 8], [7, 8]);
        for (let i = 9; i < 15; i++) pos.push([14 - i, 8]);
        pos.forEach(([x, y], i) => { fb |= at(x, y) << i; });
        const fmtData = ((fb ^ 0x5412) >> 10) & 0x1f;
        const mask = fmtData & 7;
        if ((fmtData >> 3) !== 0) return null; // bukan EC level M
        // Peta modul fungsi.
        const fn = Array.from({ length: size }, () => new Array(size).fill(false));
        const mark = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) fn[y][x] = true; };
        for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
        for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
          for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
        spec.align.forEach((cy, i) => spec.align.forEach((cx, j) => {
          const corner = (i === 0 && j === 0) || (i === 0 && j === spec.align.length - 1) || (i === spec.align.length - 1 && j === 0);
          if (corner) return;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
        }));
        for (let i = 0; i <= 5; i++) mark(8, i);
        mark(8, 7); mark(8, 8); mark(7, 8);
        for (let i = 9; i < 15; i++) mark(14 - i, 8);
        for (let i = 0; i < 8; i++) mark(size - 1 - i, 8);
        for (let i = 8; i < 15; i++) mark(8, size - 15 + i);
        mark(8, size - 8);
        if (version >= 7) for (let i = 0; i < 18; i++) { mark(size - 11 + (i % 3), Math.floor(i / 3)); mark(Math.floor(i / 3), size - 11 + (i % 3)); }
        const maskBit = (x, y) => [
          (x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0,
          (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
          (x * y) % 2 + (x * y) % 3 === 0,
          ((x * y) % 2 + (x * y) % 3) % 2 === 0,
          ((x + y) % 2 + (x * y) % 3) % 2 === 0,
        ][mask];
        const bits = [];
        for (let right = size - 1; right >= 1; right -= 2) {
          if (right === 6) right = 5;
          for (let vert = 0; vert < size; vert++) {
            for (let j = 0; j < 2; j++) {
              const x = right - j;
              const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
              if (!fn[y][x]) bits.push(at(x, y) ^ (maskBit(x, y) ? 1 : 0));
            }
          }
        }
        const codewords = [];
        for (let i = 0; i + 8 <= bits.length; i += 8) {
          let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
          codewords.push(v);
        }
        // Deinterleave blok data + EC.
        const blocks = [];
        for (const [count, per] of spec.groups) for (let i = 0; i < count; i++) blocks.push({ data: [], ec: [], per });
        let idx = 0;
        const maxPer = Math.max(...blocks.map((b) => b.per));
        for (let i = 0; i < maxPer; i++) for (const b of blocks) if (i < b.per) b.data.push(codewords[idx++]);
        for (let i = 0; i < spec.ec; i++) for (const b of blocks) b.ec.push(codewords[idx++]);
        // Sindrom RS: evaluasi polinom blok di alpha^0..alpha^(ec-1) = 0.
        for (const b of blocks) {
          const poly = [...b.data, ...b.ec];
          for (let i = 0; i < spec.ec; i++) {
            let acc = 0;
            for (const c of poly) acc = gfMul(acc, gfExp[i]) ^ c;
            if (acc !== 0) return null;
          }
        }
        const data = blocks.flatMap((b) => b.data);
        const dbits = [];
        for (const c of data) for (let i = 7; i >= 0; i--) dbits.push((c >>> i) & 1);
        let p = 0;
        const take = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | dbits[p++]; return v; };
        if (take(4) !== 0b0100) return null; // mode byte
        const len = take(version <= 9 ? 8 : 16);
        const bytes = [];
        for (let i = 0; i < len; i++) bytes.push(take(8));
        return Buffer.from(bytes).toString('utf8');
      }
      const { encodeQr, MAX_BYTES, _internals: qrIn } = require('../lib/qrcode');
      const formatVectors = ['101010000010010', '101000100100101', '101111001111100', '101101101001011',
        '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
      const versionVectors = { 7: '000111110010010100', 8: '001000010110111100', 9: '001001101010011001', 10: '001010010011010011' };
      const qrTexts = ['HELLO WORLD', 'https://keinode.example.com/s/0123456789abcdef0123456789abcdef',
        'x'.repeat(130), 'y'.repeat(213), 'halo-✓-unicode-日本語'];
      let qrOk = MAX_BYTES === 213
        && formatVectors.every((v, m) => qrIn.formatBits(m).toString(2).padStart(15, '0') === v)
        && Object.entries(versionVectors).every(([v, bits]) => qrIn.versionBits(Number(v)).toString(2).padStart(18, '0') === bits)
        && qrIn.rsGenerator(10).map((c) => qrIn.GF_LOG[c]).join(',') === '0,251,67,46,61,118,70,64,94,32,45'
        && [14, 26, 42, 62, 84, 106, 122, 152, 180, 213].every((cap, i) => qrIn.byteCapacity(i + 1) === cap);
      const qrVersions = [];
      for (const t of qrTexts) {
        const q = encodeQr(t);
        qrVersions.push(q.version);
        if (decodeQrRows(q.rows) !== t) qrOk = false;
      }
      let qrTooLong = false;
      try { encodeQr('z'.repeat(214)); } catch { qrTooLong = true; }
      check('v0.30.0 QR: vektor format/versi/generator/kapasitas + dekode independen v1/v4/v8/v10/unicode + terlalu panjang ditolak',
        qrOk && qrTooLong && qrVersions.join(',') === '1,4,8,10,2', 'versions=' + qrVersions.join(','));

      // Matriks izin (unit): default-deny untuk pengguna terbatas.
      const { canAccess, normalizePermissions } = require('../lib/permissions');
      const limited = (permissions) => ({ role: 'user', permissions: normalizePermissions(permissions) });
      const reader = limited({ dashboard: true, filesRead: true, serversView: true });
      const writer = limited({ filesWrite: true, serversControl: true });
      const none = limited({});
      const ownerU = { role: 'owner', permissions: {} };
      const matrix = [
        [reader, 'GET', '/api/status', true], [reader, 'GET', '/api/history', true],
        [reader, 'GET', '/api/files', true], [reader, 'GET', '/api/files/download', true],
        [reader, 'GET', '/api/processes', true], [reader, 'GET', '/api/processes/logs', true],
        [reader, 'POST', '/api/files/write', false], [reader, 'POST', '/api/files/upload', false],
        [reader, 'POST', '/api/processes/start', false],
        [writer, 'GET', '/api/files/read', true], // filesWrite mencakup filesRead
        [writer, 'POST', '/api/files/write', true], [writer, 'POST', '/api/files/trash/empty', true],
        [writer, 'GET', '/api/processes', true], // serversControl mencakup serversView
        [writer, 'POST', '/api/processes/restart', true],
        [writer, 'GET', '/api/status', false],
        [none, 'GET', '/api/system/info', true], [none, 'POST', '/api/change-password', true],
        [none, 'GET', '/api/status', false], [none, 'GET', '/api/files', false],
        // Selalu khusus pemilik, izin apa pun:
        [writer, 'GET', '/api/settings/users', false], [writer, 'POST', '/api/settings/users', false],
        [writer, 'GET', '/api/settings/api-tokens', false], [writer, 'GET', '/api/backup/list', false],
        [writer, 'POST', '/api/backup/restore', false], [writer, 'GET', '/api/shares', false],
        [writer, 'POST', '/api/shares', false], [writer, 'GET', '/api/gallery', false],
        [writer, 'GET', '/api/notes', false], [writer, 'POST', '/api/processes', false],
        [writer, 'PUT', '/api/processes', false], [writer, 'DELETE', '/api/processes', false],
        [writer, 'POST', '/api/processes/uji/console', false],
        [writer, 'POST', '/api/processes/uji/install', false],
        [writer, 'POST', '/api/processes/uji/backup', false],
        [writer, 'GET', '/api/auth/sessions', false], [writer, 'POST', '/api/auth/totp/setup', false],
        [writer, 'POST', '/api/logout-all', false], [writer, 'GET', '/api/logs', false],
        [writer, 'GET', '/api/tunnel', false], [writer, 'GET', '/api/sites', false],
        [writer, 'GET', '/api/apps', false], [writer, 'GET', '/api/databases', false],
        [writer, 'POST', '/api/system/restart', false], [writer, 'GET', '/api/rute-baru-apa-pun', false],
        [ownerU, 'GET', '/api/settings/users', true], [ownerU, 'POST', '/api/rute-baru-apa-pun', true],
        [null, 'GET', '/api/status', false],
      ];
      check('v0.30.0 izin: matriks rute x izin (default-deny, khusus pemilik, implikasi tulis/kendali)',
        matrix.every(([u, m, p, want]) => canAccess(u, m, p) === want),
        JSON.stringify(matrix.filter(([u, m, p, want]) => canAccess(u, m, p) !== want)));

      // Auth unit: migrasi auth.json lama + CRUD + revokasi + TOTP pemilik saja.
      const { createAuth } = require('../lib/auth');
      const muDir = fs.mkdtempSync(path.join(tmp, 'multiuser-'));
      const mu = createAuth(muDir);
      mu.setup('pemilik', 'password-pemilik');
      const muFile = path.join(muDir, 'auth.json');
      const beforeRaw = fs.readFileSync(muFile, 'utf8');
      const ownerTok = await mu.login('pemilik', 'password-pemilik', '10.0.0.9');
      check('v0.30.0 auth: auth.json lama tanpa users valid apa adanya (tidak ditulis ulang)',
        !beforeRaw.includes('"users"') && fs.readFileSync(muFile, 'utf8') === beforeRaw
        && mu.listUsers().users.length === 0 && mu.listUsers().owner.username === 'pemilik');
      const created = mu.createUser({ username: 'tamu', password: 'password-tamu', permissions: { filesWrite: true } });
      const afterRaw = JSON.parse(fs.readFileSync(muFile, 'utf8'));
      check('v0.30.0 auth: tambah pengguna mempertahankan field pemilik, hash scrypt, berkas 0600, izin ternormalisasi',
        afterRaw.username === 'pemilik' && !!afterRaw.salt && !!afterRaw.hash
        && afterRaw.users.length === 1 && !JSON.stringify(afterRaw).includes('password-tamu')
        && (fs.statSync(muFile).mode & 0o777) === 0o600
        && created.permissions.filesWrite === true && created.permissions.filesRead === true
        && created.permissions.dashboard === false);
      let dupStatus = 0; let ownerDelStatus = 0;
      try { mu.createUser({ username: 'PEMILIK', password: 'password-lain' }); } catch (e) { dupStatus = e.statusCode || 400; }
      try { mu.deleteUser('pemilik'); } catch (e) { ownerDelStatus = e.statusCode || 400; }
      const tamuTok = await mu.login('tamu', 'password-tamu', '10.0.0.9');
      const tamuSess = mu.sessionUser({ token: tamuTok, username: 'tamu', role: 'user' });
      mu.updateUser('tamu', { permissions: { dashboard: true } });
      const revokedAfterUpdate = mu.sessionUser({ token: tamuTok, username: 'tamu', role: 'user' }) === null;
      const tamuTok2 = await mu.login('tamu', 'password-tamu', '10.0.0.9');
      await mu.changePassword(tamuTok2, 'password-tamu', 'password-tamu-baru');
      const ownerStillOk = !!(await mu.login('pemilik', 'password-pemilik', '10.0.0.9'));
      mu.deleteUser('tamu');
      check('v0.30.0 auth: nama pemilik/duplikat ditolak, sesi terikat role, update/hapus mencabut sesi, ganti password sendiri, pemilik utuh',
        dupStatus === 409 && ownerDelStatus === 403
        && tamuSess.role === 'user' && tamuSess.permissions.filesWrite === true
        && revokedAfterUpdate && ownerStillOk
        && mu.sessionUser({ token: tamuTok2, username: 'tamu', role: 'user' }) === null
        && !!mu.sessionUser({ token: ownerTok, username: 'pemilik', role: 'owner' }));
      // TOTP hanya pemilik: aktifkan untuk pemilik, pengguna terbatas
      // tetap masuk tanpa kode, pemilik diminta kode.
      const totpLib = require('../lib/totp');
      mu.createUser({ username: 'tamu2', password: 'password-tamu2', permissions: {} });
      const muSetup = await mu.beginTotpSetup(ownerTok, 'password-pemilik');
      await mu.enableTotp(ownerTok, 'password-pemilik', totpLib.codeAt(muSetup.secret));
      const ownerNeed = await mu.login('pemilik', 'password-pemilik', '10.0.0.10');
      const tamu2Tok = await mu.login('tamu2', 'password-tamu2', '10.0.0.10');
      let lockStatus = 0;
      for (let i = 0; i < 5; i++) {
        try { await mu.login('tamu2', 'password-salah', '10.0.0.11'); } catch (e) { lockStatus = e.statusCode || 400; }
      }
      check('v0.30.0 auth: TOTP hanya pemilik (pengguna terbatas tanpa kode), lockout berlaku untuk pengguna terbatas',
        !!(ownerNeed && ownerNeed.needTotp) && typeof tamu2Tok === 'string' && lockStatus === 429,
        'lock=' + lockStatus);
      // Berkas users rusak = fail-closed.
      const badDir = fs.mkdtempSync(path.join(tmp, 'multiuser-bad-'));
      fs.writeFileSync(path.join(badDir, 'auth.json'), JSON.stringify({
        username: 'pemilik', salt: 'aa', hash: 'bb',
        users: [{ username: 'pemilik', salt: 'cc', hash: 'dd' }],
      }));
      const badAuth = createAuth(badDir);
      let badCode = '';
      try { badAuth.listUsers(); } catch (e) { badCode = e.code || ''; }
      check('v0.30.0 auth: users duplikat menabrak pemilik = fail-closed AUTH_CORRUPT',
        badCode === 'AUTH_CORRUPT' && badAuth.isSetup() === true);

      // Integrasi API: pengguna terbatas sungguhan lewat HTTP.
      const reqAs = async (cookieValue, method, p, body) => {
        const res = await fetch(BASE + p, {
          method,
          headers: { 'Content-Type': 'application/json', ...(cookieValue ? { Cookie: cookieValue } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        return { status: res.status, data, setCookie: (res.headers.get('set-cookie') || '').split(';')[0] };
      };
      r = await req('POST', '/api/settings/users', {
        username: 'tamu', password: 'password-tamu',
        permissions: { dashboard: true, filesRead: true, serversView: true },
      });
      const tamuCreated = r.status === 201 && r.data.username === 'tamu';
      r = await req('POST', '/api/settings/users', {
        username: 'operator', password: 'password-operator',
        permissions: { filesWrite: true, serversControl: true },
      });
      const operatorCreated = r.status === 201;
      r = await req('POST', '/api/processes', { name: 'uji-izin', command: ['sleep', '30'] });
      const procRegistered = r.status === 201;
      const tamuLogin = await reqAs('', 'POST', '/api/login', { username: 'tamu', password: 'password-tamu' });
      const tamuCookie = tamuLogin.setCookie;
      const tamuStatus = await reqAs(tamuCookie, 'GET', '/api/setup/status');
      const tamuDash = await reqAs(tamuCookie, 'GET', '/api/status');
      const tamuFiles = await reqAs(tamuCookie, 'GET', '/api/files?path=');
      const tamuProcs = await reqAs(tamuCookie, 'GET', '/api/processes');
      const tamuWrite = await reqAs(tamuCookie, 'POST', '/api/files/write', { path: 'hello.txt', content: 'x' });
      const tamuStart = await reqAs(tamuCookie, 'POST', '/api/processes/start', { name: 'uji-izin' });
      const tamuUsers = await reqAs(tamuCookie, 'GET', '/api/settings/users');
      const tamuShares = await reqAs(tamuCookie, 'GET', '/api/shares');
      const tamuBackup = await reqAs(tamuCookie, 'GET', '/api/backup/list');
      const tamuTokens = await reqAs(tamuCookie, 'GET', '/api/settings/api-tokens');
      const tamuNotes = await reqAs(tamuCookie, 'GET', '/api/notes');
      const ownerCookieSaved = cookie;
      cookie = tamuCookie;
      const tamuWs = await wsConnect(true);
      cookie = ownerCookieSaved;
      if (tamuWs.socket) tamuWs.socket.destroy();
      check('v0.30.0 API: tamu (dashboard+baca+lihat server) boleh yang diizinkan, 403 tulis/kendali/settings/shares/backup/token/notes/terminal, proses tersanitasi',
        tamuCreated && operatorCreated && procRegistered && tamuLogin.status === 200
        && tamuStatus.data.role === 'user' && tamuStatus.data.permissions.filesRead === true
        && tamuDash.status === 200 && tamuFiles.status === 200 && tamuProcs.status === 200
        && Array.isArray(tamuProcs.data) && tamuProcs.data.every((x) => !('command' in x) && !('cwd' in x) && !('envKeys' in x))
        && tamuWrite.status === 403 && tamuStart.status === 403 && tamuUsers.status === 403
        && tamuShares.status === 403 && tamuBackup.status === 403 && tamuTokens.status === 403
        && tamuNotes.status === 403 && tamuWs.status === 403,
        JSON.stringify({ tamuWrite: tamuWrite.status, tamuStart: tamuStart.status, tamuWs: tamuWs.status }));
      const opLogin = await reqAs('', 'POST', '/api/login', { username: 'operator', password: 'password-operator' });
      const opCookie = opLogin.setCookie;
      const opCreate = await reqAs(opCookie, 'POST', '/api/files/create', { path: 'operator-uji.txt' });
      const opStart = await reqAs(opCookie, 'POST', '/api/processes/start', { name: 'uji-izin' });
      const opStop = await reqAs(opCookie, 'POST', '/api/processes/stop', { name: 'uji-izin' });
      const opConsole = await reqAs(opCookie, 'POST', '/api/processes/uji-izin/console', { input: 'halo' });
      const opRegister = await reqAs(opCookie, 'POST', '/api/processes', { name: 'jahat', command: ['sleep', '1'] });
      const opUsers = await reqAs(opCookie, 'POST', '/api/settings/users', { username: 'x1', password: 'password-x1' });
      const opDash = await reqAs(opCookie, 'GET', '/api/status');
      check('v0.30.0 API: operator (tulis berkas+kendali server) bisa tulis/start/stop, 403 konsol/daftar server/users/dashboard',
        opLogin.status === 200 && opCreate.status === 201
        && opStart.status === 200 && opStop.status === 200
        && opConsole.status === 403 && opRegister.status === 403
        && opUsers.status === 403 && opDash.status === 403,
        JSON.stringify({ opCreate: opCreate.status, opStart: opStart.status, opStop: opStop.status }));
      // Update izin mencabut sesi tamu; hapus operator mencabut sesinya;
      // pemilik tidak dapat dihapus; duplikat 409.
      r = await req('PUT', '/api/settings/users/tamu', { permissions: { dashboard: true } });
      const tamuAfterUpdate = await reqAs(tamuCookie, 'GET', '/api/status');
      r = await req('DELETE', '/api/settings/users/operator');
      const opAfterDelete = await reqAs(opCookie, 'GET', '/api/processes');
      const delOwner = await req('DELETE', '/api/settings/users/keika');
      const dupUser = await req('POST', '/api/settings/users', { username: 'TAMU', password: 'password-lain' });
      const listUsers = await req('GET', '/api/settings/users');
      check('v0.30.0 API: update izin + hapus pengguna mencabut sesi (401), pemilik terlindungi 403, duplikat 409, daftar tanpa hash',
        tamuAfterUpdate.status === 401 && opAfterDelete.status === 401
        && delOwner.status === 403 && dupUser.status === 409
        && listUsers.status === 200 && listUsers.data.owner.username === 'keika'
        && !JSON.stringify(listUsers.data).includes('hash') && !JSON.stringify(listUsers.data).includes('salt'),
        JSON.stringify({ tamuAfterUpdate: tamuAfterUpdate.status, opAfterDelete: opAfterDelete.status, delOwner: delOwner.status, dupUser: dupUser.status }));
      await req('DELETE', '/api/processes', { name: 'uji-izin' });

      // QR API + landing tidak membocorkan path.
      fs.mkdirSync(path.join(rootDir, 'folder-rahasia'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'folder-rahasia', 'laporan.txt'), 'isi laporan');
      r = await req('POST', '/api/shares', { path: 'folder-rahasia/laporan.txt', ttlHours: 24, maxDownloads: 3 });
      const qrToken = r.data.token;
      const qrRes = await req('GET', '/api/shares/' + qrToken + '/qr?origin=' + encodeURIComponent(BASE));
      const qrBadOrigin = await req('GET', '/api/shares/' + qrToken + '/qr?origin=' + encodeURIComponent('javascript:alert(1)'));
      const landing = await fetch(BASE + '/s/' + qrToken);
      const landingText = await landing.text();
      check('v0.30.0 QR API + landing: QR terdekode ke URL share, origin jahat 400, landing hanya nama/ukuran/berlaku/sisa tanpa path',
        qrRes.status === 200 && qrRes.data.url === BASE + '/s/' + qrToken
        && decodeQrRows(qrRes.data.rows) === BASE + '/s/' + qrToken
        && qrBadOrigin.status === 400
        && landing.status === 200 && landingText.includes('laporan.txt')
        && landingText.includes('Sisa unduhan') && landingText.includes('3 kali lagi')
        && !landingText.includes('folder-rahasia') && !landingText.includes('isi laporan'),
        JSON.stringify({ qr: qrRes.status, bad: qrBadOrigin.status, landing: landing.status }));

      const html30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mock30 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.30.0: UI pengguna terbatas + QR + sembunyi view terlarang, panduan pengguna, mock demo, versi 0.30.0',
        html30.includes('id="usersCard"') && html30.includes('data-guide="pengguna"')
        && html30.includes('id="qrDialog"') && html30.includes('id="shareQrBtn"')
        && app30.includes('function applyPermissionUi') && app30.includes('function viewAllowed')
        && app30.includes("api('/api/settings/users'") && app30.includes('function qrSvgHtml')
        && app30.includes("'pengguna': { title: 'Pengguna Terbatas'")
        && mock30.includes("'/api/settings/users'") && mock30.includes('demoQr')
        && mock30.includes("role: 'owner'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }


    // --- v0.31.0: speed test + riwayat jaringan, sistem plugin ---
    {
      // Unit speedtest: mode tes tanpa stub menolak jalan (tidak ada
      // trafik sungguhan), jadwal tidak dikenal ditolak, riwayat
      // dipotong ke plafon 100 saat dimuat.
      const { createSpeedtest } = require('../lib/speedtest');
      const stDir = fs.mkdtempSync(path.join(tmp, 'speedtest-'));
      fs.writeFileSync(path.join(stDir, 'speedtest.json'), JSON.stringify({
        schedule: '24h',
        history: Array.from({ length: 105 }, (_, i) => ({ t: 1000 + i, trigger: 'manual', ok: true, pingMs: 1, downloadMbps: 2, uploadMbps: 3, downBytes: 4, upBytes: 5, error: null })),
      }));
      const stUnit = createSpeedtest({ dataDir: stDir, testMode: true });
      let stRefused = 0;
      try { await stUnit.run('manual'); } catch (e) { stRefused = e.statusCode || 400; }
      let stBadSchedule = false;
      try { stUnit.setSchedule('1h'); } catch { stBadSchedule = true; }
      check('v0.31.0 speedtest unit: mode tes tanpa stub menolak (503), jadwal asing ditolak, riwayat plafon 100',
        stRefused === 503 && stBadSchedule
        && stUnit.status().schedule === '24h' && stUnit.status().history.length === 100
        && stUnit.status().estimateBytes === 15000000);

      // API speed test melawan stub lokal: ping 5x bytes=0, unduh
      // tepat 10 MB, unggah tepat 5 MB — plafon byte terbukti dari
      // yang diterima stub, bukan klaim klien.
      const speedBefore = stubHits.length;
      r = await req('GET', '/api/speedtest');
      const speedInitial = r.status === 200 && r.data.schedule === 'off'
        && Array.isArray(r.data.history) && r.data.history.length === 0
        && r.data.estimateBytes === 15000000 && r.data.endpoint === 'speed.cloudflare.com';
      const runPromise = req('POST', '/api/speedtest/run', {});
      // Tunggu unduhan besar benar-benar mulai di stub (jeda stub
      // 300 ms menjaga jendela konkurensi), bukan tidur tetap.
      await waitFor(() => stubHits.slice(speedBefore).some((h) => h.url === '/__down?bytes=10000000'), 5000, 20);
      const concurrent = await req('POST', '/api/speedtest/run', {});
      const runRes = await runPromise;
      const speedHits = stubHits.slice(speedBefore);
      const pingHits = speedHits.filter((h) => h.url === '/__down?bytes=0');
      const downHits = speedHits.filter((h) => h.url === '/__down?bytes=10000000');
      const upHits = speedHits.filter((h) => h.url === '/__up');
      check('v0.31.0 speedtest API: jalan manual ke stub (ping median, unduh 10MB, unggah 5MB), hasil + riwayat jujur',
        speedInitial && runRes.status === 200 && runRes.data.entry.ok === true
        && runRes.data.entry.pingMs >= 0 && runRes.data.entry.downloadMbps > 0 && runRes.data.entry.uploadMbps > 0
        && runRes.data.entry.downBytes === 10000000 && runRes.data.entry.upBytes === 5000000
        && runRes.data.history.length === 1
        && pingHits.length === 5 && downHits.length === 1
        && upHits.length === 1 && upHits[0].bodyBytes === 5000000,
        JSON.stringify({ run: runRes.status, entry: runRes.data.entry, hits: speedHits.map((h) => h.url) }));
      check('v0.31.0 speedtest API: jalan kedua saat masih berjalan ditolak 409',
        concurrent.status === 409, 'status=' + concurrent.status);
      r = await req('POST', '/api/speedtest/schedule', { schedule: '6h' });
      const schedOk = r.status === 200 && r.data.schedule === '6h';
      const schedBad = await req('POST', '/api/speedtest/schedule', { schedule: '1h' });
      r = await req('POST', '/api/speedtest/schedule', { schedule: 'off' });
      const speedFile = JSON.parse(fs.readFileSync(path.join(dataDir, 'speedtest.json'), 'utf8'));
      const cleared = await req('DELETE', '/api/speedtest/history');
      const afterClear = await req('GET', '/api/speedtest');
      check('v0.31.0 speedtest API: jadwal 6h tersimpan, jadwal asing 400, riwayat persisten lalu dapat dihapus',
        schedOk && schedBad.status === 400 && r.data.schedule === 'off'
        && speedFile.history.length === 1 && speedFile.schedule === 'off'
        && cleared.status === 200 && cleared.data.cleared === 1
        && afterClear.data.history.length === 0);

      // Plugin contoh tersemai mati sebagai bawaan; kartu/rute tertutup.
      r = await req('GET', '/api/plugins');
      const helloSeed = (r.data.plugins || []).find((x) => x.id === 'hello');
      const cardsBefore = await req('GET', '/api/plugins/cards');
      const routeBefore = await req('GET', '/api/plugins/hello/status');
      check('v0.31.0 plugin: contoh hello tersemai di data/plugins dalam keadaan mati, kartu + rute tertutup',
        r.status === 200 && !!helloSeed && helloSeed.enabled === false && helloSeed.status === 'disabled'
        && helloSeed.permissions.join(',') === 'card,menu,route,log'
        && fs.existsSync(path.join(dataDir, 'plugins', 'hello', 'manifest.json'))
        && cardsBefore.data.cards.length === 0 && routeBefore.status === 404,
        JSON.stringify(helloSeed));
      r = await req('POST', '/api/plugins/hello/enable', { enabled: true });
      const cardsAfter = await req('GET', '/api/plugins/cards');
      const routeAfter = await req('GET', '/api/plugins/hello/status');
      check('v0.31.0 plugin: aktifkan hello -> kartu Dashboard + menu + rute status + log, keadaan persisten',
        r.status === 200 && r.data.plugin.status === 'active' && r.data.plugin.cards === 1
        && r.data.plugin.menu.length === 1 && r.data.plugin.routes.includes('GET status')
        && r.data.plugin.logs.some((l) => l.includes('plugin contoh dimuat'))
        && cardsAfter.data.cards.length === 1 && cardsAfter.data.cards[0].title === 'Halo dari plugin'
        && cardsAfter.data.menu.length === 1
        && routeAfter.status === 200 && routeAfter.data.ok === true && routeAfter.data.plugin === 'hello'
        && JSON.parse(fs.readFileSync(path.join(dataDir, 'plugins-state.json'), 'utf8')).enabled.hello === true,
        JSON.stringify(r.data.plugin));

      // Plugin tidak valid: manifest rusak, izin asing, main traversal,
      // folder symlink — semua invalid sesudah Pindai Ulang, tidak
      // dapat diaktifkan, panel tetap hidup.
      const mkPlugin = (id, manifest, code) => {
        const dir = path.join(dataDir, 'plugins', id);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
        if (code != null) fs.writeFileSync(path.join(dir, 'index.js'), code);
      };
      mkPlugin('rusak', '{bukan json', 'module.exports = () => {};');
      mkPlugin('izin-asing', { name: 'Izin Asing', version: '1', permissions: ['root'] }, 'module.exports = () => {};');
      mkPlugin('traversal', { name: 'Traversal', version: '1', main: '../evil.js', permissions: [] }, null);
      try { fs.symlinkSync(path.join(dataDir, 'plugins', 'hello'), path.join(dataDir, 'plugins', 'tautan')); } catch { /* FS tanpa symlink */ }
      r = await req('POST', '/api/plugins/rescan', {});
      const byId = Object.fromEntries((r.data.plugins || []).map((x) => [x.id, x]));
      const enableInvalid = await req('POST', '/api/plugins/rusak/enable', { enabled: true });
      const panelAlive1 = await req('GET', '/api/status');
      check('v0.31.0 plugin: manifest rusak/izin asing/main traversal/folder symlink = invalid, aktivasi 400, panel hidup',
        r.status === 200
        && byId.rusak.status === 'invalid' && byId['izin-asing'].status === 'invalid'
        && byId.traversal.status === 'invalid'
        && (!byId.tautan || byId.tautan.status === 'invalid')
        && byId.hello.status === 'active'
        && enableInvalid.status === 400 && panelAlive1.status === 200,
        JSON.stringify(Object.values(byId).map((x) => x.id + ':' + x.status)));

      // Error muat + gerbang izin API resmi terisolasi per plugin.
      mkPlugin('meledak', { name: 'Meledak', version: '1', permissions: ['card'] },
        "module.exports = () => { throw new Error('ledakan tes'); };");
      mkPlugin('tanpa-izin', { name: 'Tanpa Izin', version: '1', permissions: [] },
        "module.exports = (api) => { api.registerCard({ title: 'X', body: 'y' }); };");
      await req('POST', '/api/plugins/rescan', {});
      const boomEnable = await req('POST', '/api/plugins/meledak/enable', { enabled: true });
      const permEnable = await req('POST', '/api/plugins/tanpa-izin/enable', { enabled: true });
      const panelAlive2 = await req('GET', '/api/status');
      check('v0.31.0 plugin: error saat muat + registerCard tanpa izin card = status error terisolasi, panel hidup',
        boomEnable.status === 200 && boomEnable.data.plugin.status === 'error'
        && String(boomEnable.data.plugin.error).includes('ledakan tes')
        && permEnable.status === 200 && permEnable.data.plugin.status === 'error'
        && String(permEnable.data.plugin.error).includes('tanpa izin "card"')
        && panelAlive2.status === 200,
        JSON.stringify({ boom: boomEnable.data.plugin, perm: permEnable.data.plugin }));

      // Error handler kartu + rute terisolasi: kartu error jujur,
      // rute 500 generik tanpa membocorkan pesan internal plugin.
      mkPlugin('error-rute', { name: 'Error Rute', version: '1', permissions: ['card', 'route'] },
        "module.exports = (api) => { api.registerCard({ title: 'Kartu Rusak', handler: () => { throw new Error('rahasia kartu'); } });"
        + " api.route('GET', 'boom', () => { throw new Error('rahasia rute'); });"
        + " api.route('POST', 'echo', (ctx) => ({ ok: true, terima: ctx.body })); };");
      await req('POST', '/api/plugins/rescan', {});
      await req('POST', '/api/plugins/error-rute/enable', { enabled: true });
      const cardsErr = await req('GET', '/api/plugins/cards');
      const routeErr = await req('GET', '/api/plugins/error-rute/boom');
      const routeEcho = await req('POST', '/api/plugins/error-rute/echo', { halo: 'dunia' });
      const panelAlive3 = await req('GET', '/api/status');
      check('v0.31.0 plugin: handler kartu/rute error terisolasi (500 generik, echo POST jalan), panel hidup',
        cardsErr.data.cards.some((c) => c.pluginId === 'error-rute' && c.error && !JSON.stringify(c).includes('rahasia kartu'))
        && cardsErr.data.cards.some((c) => c.pluginId === 'hello' && !c.error)
        && routeErr.status === 500 && !JSON.stringify(routeErr.data).includes('rahasia rute')
        && routeEcho.status === 200 && routeEcho.data.terima.halo === 'dunia'
        && panelAlive3.status === 200,
        JSON.stringify({ routeErr: routeErr.status, echo: routeEcho.data }));

      // Nonaktifkan mencabut kartu/menu/rute saat itu juga.
      await req('POST', '/api/plugins/error-rute/enable', { enabled: false });
      r = await req('POST', '/api/plugins/hello/enable', { enabled: false });
      const cardsOff = await req('GET', '/api/plugins/cards');
      const routeOff = await req('GET', '/api/plugins/hello/status');
      check('v0.31.0 plugin: nonaktifkan mencabut kartu + menu + rute, keadaan mati persisten',
        r.status === 200 && r.data.plugin.status === 'disabled'
        && cardsOff.data.cards.length === 0 && cardsOff.data.menu.length === 0
        && routeOff.status === 404
        && !JSON.parse(fs.readFileSync(path.join(dataDir, 'plugins-state.json'), 'utf8')).enabled.hello);

      // Pengguna terbatas (tamu dari blok v0.30.0, izin Dashboard):
      // speed test + plugin khusus pemilik, termasuk rute plugin.
      const tamuLogin31 = await fetch(BASE + '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'tamu', password: 'password-tamu' }),
      });
      const tamuCookie31 = (tamuLogin31.headers.get('set-cookie') || '').split(';')[0];
      const asTamu31 = async (method, pth, body) => {
        const res = await fetch(BASE + pth, {
          method, headers: { 'Content-Type': 'application/json', Cookie: tamuCookie31 },
          body: body ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      const tamuSpeed = await asTamu31('GET', '/api/speedtest');
      const tamuSpeedRun = await asTamu31('POST', '/api/speedtest/run', {});
      const tamuPlugins = await asTamu31('GET', '/api/plugins');
      const tamuPluginCards = await asTamu31('GET', '/api/plugins/cards');
      const tamuPluginEnable = await asTamu31('POST', '/api/plugins/hello/enable', { enabled: true });
      const tamuPluginRoute = await asTamu31('GET', '/api/plugins/hello/status');
      check('v0.31.0 izin: pengguna terbatas 403 speed test (lihat/jalan) + plugin (daftar/kartu/aktifkan/rute)',
        tamuLogin31.status === 200 && tamuCookie31.includes('keinode_session=')
        && tamuSpeed.status === 403 && tamuSpeedRun.status === 403
        && tamuPlugins.status === 403 && tamuPluginCards.status === 403
        && tamuPluginEnable.status === 403 && tamuPluginRoute.status === 403,
        JSON.stringify({ tamuSpeed: tamuSpeed.status, tamuPlugins: tamuPlugins.status }));

      const html31 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app31 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mock31 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.31.0: UI speed test + plugin (peringatan kuota + bukan sandbox), panduan, mock demo, versi 0.31.1',
        html31.includes('id="speedtestCard"') && html31.includes('15 MB kuota data')
        && html31.includes('id="pluginsCard"') && html31.includes('Plugin bukan sandbox')
        && html31.includes('data-guide="speedtest"') && html31.includes('data-guide="plugin"')
        && app31.includes("'speedtest': { title: 'Speed Test Jaringan'")
        && app31.includes("'plugin': { title: 'Plugin'")
        && app31.includes("api('/api/speedtest/run'") && app31.includes("api('/api/plugins/cards')")
        && mock31.includes("'/api/speedtest'") && mock31.includes("'/api/plugins/cards'")
        && fs.existsSync(path.join(__dirname, '..', 'examples', 'plugins', 'hello', 'index.js'))
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.31.1: backport Node 13 (bug HP lama: Node v13.0.0) ---
    {
      const nv = require('../lib/node-version');
      check('v0.31.1 node-version unit: v13.0.0 diterima, v12 ditolak, sampah null',
        nv.MIN_NODE_MAJOR === 13
        && nv.parseNodeMajor('v13.0.0') === 13 && nv.nodeVersionOk('v13.0.0')
        && nv.parseNodeMajor('v12.22.0') === 12 && !nv.nodeVersionOk('v12.22.0')
        && nv.parseNodeMajor('v18.19.0') === 18 && nv.nodeVersionOk('v18.19.0')
        && nv.parseNodeMajor('24.22.1') === 24 && nv.nodeVersionOk('v24.22.1')
        && nv.parseNodeMajor('') === null && nv.parseNodeMajor('bukan-versi') === null
        && nv.parseNodeMajor(null) === null && !nv.nodeVersionOk('')
        && nv.nodeTooOldMessage('v12.22.0').includes('pkg update && pkg upgrade nodejs')
        && nv.nodeTooOldMessage('v12.22.0').includes('>= 13'));
      const shellScripts = ['install.sh', 'start.sh', 'keinode']
        .map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
      check('v0.31.1 guard shell: install/start/CLI memeriksa node -v >= 13 + perintah perbaikan persis',
        shellScripts.every((s) => s.includes('check_node_version()')
          && s.includes('pkg update && pkg upgrade nodejs')
          && s.includes('-lt 13') && !s.includes('-lt 18'))
        && shellScripts[0].indexOf('check_node_version; then') < shellScripts[0].indexOf('Selesai. Jalankan')
        && shellScripts[1].indexOf('check_node_version; then') < shellScripts[1].indexOf('exec node server.js')
        && shellScripts[2].includes('KeiNode gagal jalan'));
      const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      // Penjaga statis: kode server (lib/, server.js, scripts/) tidak
      // boleh memakai sintaks/API di atas Node 13 lagi. Komentar yang
      // menyebut nama API lama dibuang dulu sebelum memindai.
      // Cakupan diperluas (temuan 32): semua scripts/*.js dan contoh
      // plugin hello ikut dipindai — keduanya jalan di Node HP juga.
      // demo/mock.js TIDAK dipindai: ia kode browser, bukan server.
      const serverFiles = fs.readdirSync(path.join(__dirname, '..', 'lib'))
        .filter((f) => f.endsWith('.js')).map((f) => path.join('lib', f))
        .concat(fs.readdirSync(path.join(__dirname, '..', 'scripts'))
          .filter((f) => f.endsWith('.js')).map((f) => path.join('scripts', f)))
        .concat(['server.js', path.join('examples', 'plugins', 'hello', 'index.js')]);
      const modernRe = /\?\?|\?\.(?!\d)|\|\|=|&&=|\?\?=|fs\.rmSync|fs\.promises\.rm\(|fs\.cpSync|fs\.promises\.cp\(|toString\('base64url'\)|from\([^)]*'base64url'\)|AbortController|AbortSignal|globalThis\.fetch|(?<![\w.])fetch\(|replaceAll|\.at\(|Object\.hasOwn|structuredClone|randomUUID|require\('node:|timers\/promises|\b\d[\d_]*_\d|this\.#[A-Za-z_$]|^\s*#[A-Za-z_$][\w$]*\s*[=;(]|^await\s|URL\.canParse|\.findLast\(|\.findLastIndex\(|\.toSorted\(|\.toReversed\(|\.toSpliced\(|Object\.groupBy|Map\.groupBy|Promise\.withResolvers|Array\.fromAsync|static\s*\{|\bnew\s+Blob\b|\bnew\s+FormData\b|Symbol\.dispose|Symbol\.asyncDispose/m;
      const offenders = serverFiles.filter((f) => {
        const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
          .split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
          .replace(/'[^']*\?\?[^']*'/g, "''") // string status git '??' bukan operator
          .replace(/function fetch\(/g, 'function gitFetch('); // metode git.fetch, bukan fetch global
        return modernRe.test(src);
      });
      check('v0.31.1 guard server: cek >= 13 sebelum require pertama + kode server bebas sintaks/API di atas Node 13',
        serverSrc.indexOf('keinodeNodeMajor >= 13') !== -1
        && serverSrc.indexOf('keinodeNodeMajor >= 13') < serverSrc.indexOf("require('./lib/auth')")
        && serverSrc.includes('pkg update && pkg upgrade nodejs')
        && offenders.length === 0
        && require('../package.json').version === '0.47.1'
        && require('../package.json').engines.node === '>=13'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1',
        'pelanggar: ' + offenders.join(', '));
      // Unit lib/compat.js: rmrfSync, copyDirSync, base64url.
      const compat = require('../lib/compat');
      const compatDir = path.join(tmp, 'compat-uji');
      fs.mkdirSync(path.join(compatDir, 'dalam'), { recursive: true });
      fs.writeFileSync(path.join(compatDir, 'dalam', 'berkas.txt'), 'isi');
      try { fs.symlinkSync(path.join(compatDir, 'dalam'), path.join(compatDir, 'tautan')); } catch { /* abaikan */ }
      const compatCopy = path.join(tmp, 'compat-salin');
      compat.copyDirSync(compatDir, compatCopy);
      const copyOk = fs.readFileSync(path.join(compatCopy, 'dalam', 'berkas.txt'), 'utf8') === 'isi';
      compat.rmrfSync(compatDir, { force: true });
      compat.rmrfSync(compatDir, { force: true }); // force: tidak ada = diam
      let rmrfThrew = false;
      try { compat.rmrfSync(compatDir); } catch (e) { rmrfThrew = e.code === 'ENOENT'; }
      compat.rmrfSync(compatCopy, { force: true });
      const b64vec = compat.base64urlEncode(Buffer.from([251, 255, 190]));
      // Decoder inflate JS (jalur Node 13, zlib-nya mengabaikan
      // maxOutputLength) harus identik zlib + berhenti di plafon.
      const zlibCompat = require('zlib');
      const inflateData = Buffer.from('abcabcabc'.repeat(5000));
      const inflateComp = zlibCompat.deflateRawSync(inflateData, { level: 9 });
      const inflateOut = require('../lib/zipread')._inflateRawCapped(inflateComp, inflateData.length);
      let inflateCapMsg = '';
      try { require('../lib/zipread')._inflateRawCapped(inflateComp, 1000); } catch (e) { inflateCapMsg = e.message; }
      check('v0.31.1 compat unit: rmrfSync rekursif+force, copyDirSync, base64url bolak-balik',
        copyOk && !fs.existsSync(compatDir) && rmrfThrew
        && b64vec === '-_--'
        && compat.base64urlDecode(b64vec).equals(Buffer.from([251, 255, 190]))
        && compat.base64urlEncode(Buffer.alloc(0)) === ''
        && compat.base64urlDecode(compat.base64urlEncode(crypto.randomBytes(32))).length === 32
        && inflateOut.equals(inflateData) && inflateCapMsg === 'Isi ZIP terlalu besar');
      // Unit httpFetch: redirect diikuti/manual, header, json, timeout.
      const fetchStub = http.createServer((rq, rs) => {
        if (rq.url === '/awal') { rs.writeHead(302, { Location: '/tujuan' }); return rs.end(); }
        if (rq.url === '/tujuan') {
          rs.writeHead(200, { 'Content-Type': 'application/json', 'X-Uji': 'ya' });
          return rs.end(JSON.stringify({ ok: true, method: rq.method }));
        }
        if (rq.url === '/gantung') return undefined; // tidak pernah menjawab
        rs.writeHead(404); return rs.end('tidak ada');
      });
      await new Promise((resolve) => fetchStub.listen(0, '127.0.0.1', resolve));
      const fetchBase = 'http://127.0.0.1:' + fetchStub.address().port;
      const followed = await compat.httpFetch(fetchBase + '/awal');
      const followedJson = await followed.json();
      const manual = await compat.httpFetch(fetchBase + '/awal', { redirect: 'manual' });
      let timeoutName = '';
      try { await compat.httpFetch(fetchBase + '/gantung', { timeoutMs: 300 }); }
      catch (e) { timeoutName = e.name; }
      await new Promise((resolve) => fetchStub.close(resolve));
      check('v0.31.1 compat httpFetch: redirect diikuti, manual berhenti, header+json, timeout AbortError',
        followed.status === 200 && followed.ok && followedJson.ok === true
        && followed.headers.get('x-uji') === 'ya'
        && manual.status === 302 && !manual.ok
        && timeoutName === 'AbortError');
    }

    // --- v0.31.2: panduan SSH (whoami + passwd) ---
    {
      const appJs312 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const html312 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      check('v0.31.2 panduan SSH: whoami, passwd dulu, contoh sambung, Permission denied, post-quantum, versi',
        appJs312.includes('Nama pengguna seperti u0_a146 itu dari whoami')
        && appJs312.includes('jalankan whoami di Termux')
        && appJs312.includes('Buat password SSH di Termux HP ini: jalankan passwd')
        && appJs312.includes('Hurufnya memang tidak kelihatan saat diketik')
        && appJs312.includes('ssh -p 8022 <nama-pengguna>@<IP-HP>')
        && appJs312.includes('ssh -p 8022 u0_a146@192.168.1.6')
        && appJs312.includes('Permission denied, please try again artinya password-nya belum dibuat atau salah ketik')
        && appJs312.includes('Peringatan post-quantum key exchange di OpenSSH versi lama itu tidak berbahaya')
        && appJs312.includes('Kunci publik sifatnya opsional dan lebih aman daripada password')
        && html312.includes('Nama pengguna di atas berasal dari <code>whoami</code> di Termux')
        && html312.includes('buat password SSH dulu dengan <code>passwd</code> di Termux')
        && html312.includes('buat password SSH dengan menjalankan <code>passwd</code> di Termux')
        && html312.includes('SSH ditolak (Permission denied)')
        && html312.includes('post-quantum key exchange')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.32.0: penjaga audit temuan 1-9 (KRITIS+TINGGI backend) ---
    {
      const rejects032 = async (fn, re) => {
        try { await fn(); return false; } catch (e) { return !re || re.test(e.message || ''); }
      };
      const zlib032 = require('zlib');

      // Temuan 1: gunzip berplafon (jalur JS Node 13 + native), TAR.GZ
      // bomb ditolak archive, tarball installer berplafon.
      {
        const { gunzipCapped, _gunzipCappedJs } = require('../lib/zipread');
        const { extractArchive } = require('../lib/archive');
        const { _extractTarGzOne } = require('../lib/installer');
        const big = Buffer.alloc(300000, 0x61);
        const gz = zlib032.gzipSync(big);
        const multi = Buffer.concat([zlib032.gzipSync(Buffer.from('halo ')), zlib032.gzipSync(Buffer.from('dunia'))]);
        const badCrc = Buffer.from(gz); badCrc[badCrc.length - 5] ^= 1;
        const tarDest = fs.mkdtempSync(path.join(tmp, 'targz-cap-'));
        const tarBomb = zlib032.gzipSync(Buffer.alloc(2000000, 0));
        let archiveMsg = '';
        try { extractArchive(tarBomb, 'tar.gz', tarDest, { maxTotalUncompressed: 10000, maxEntries: 10 }); }
        catch (e) { archiveMsg = e.message; }
        let installerMsg = '';
        try { _extractTarGzOne(gz, tarDest, 'filebrowser', { maxUncompressed: 1000 }); }
        catch (e) { installerMsg = e.message; }
        check('v0.32.0 temuan 1: gunzip berplafon JS/native + multi-member + CRC, TAR.GZ bomb & tarball installer ditolak',
          _gunzipCappedJs(gz, 400000).equals(big)
          && await rejects032(() => _gunzipCappedJs(gz, 1000), /terlalu besar/)
          && await rejects032(() => gunzipCapped(gz, 1000), /terlalu besar/)
          && _gunzipCappedJs(multi, 100).toString() === 'halo dunia'
          && await rejects032(() => _gunzipCappedJs(badCrc, 400000), /rusak/)
          && /terlalu besar/.test(archiveMsg)
          && /terlalu besar/.test(installerMsg));
      }

      // Temuan 2: IPv6 mapped heksa di kedua lapis validasi webhook.
      {
        const alerts032 = require('../lib/alerts');
        let metaBlocked = false;
        try { alerts032.validateWebhookUrl('http://[::ffff:a9fe:a9fe]/latest/meta-data/', { allowPrivate: true }); }
        catch { metaBlocked = true; }
        let loopBlocked = false;
        try { alerts032.validateWebhookUrl('http://[::ffff:7f00:1]/x'); }
        catch { loopBlocked = true; }
        check('v0.32.0 temuan 2: ::ffff:7f00:1 privat + ::ffff:a9fe:a9fe metadata di klasifikasi & validasi URL',
          alerts032.classifyIp('::ffff:7f00:1') === 'private'
          && alerts032.classifyIp('::ffff:a9fe:a9fe') === 'metadata'
          && alerts032.classifyIp('0:0:0:0:0:ffff:7f00:0001') === 'private'
          && alerts032.classifyIp('::ffff:c0a8:101') === 'private'
          && alerts032.classifyIp('::ffff:808:808') === 'public'
          && alerts032.classifyIp('fd00:0ec2:0:0:0:0:0:254') === 'metadata'
          && metaBlocked && loopBlocked
          && alerts032.validateWebhookUrl('http://[::ffff:7f00:1]/x', { allowPrivate: true }).isPrivateHost === true);
      }

      // Temuan 3: sesi terminal dicek ulang berkala; sesi dicabut =
      // WS ditutup + pohon shell (termasuk pekerjaan latar) dibunuh.
      {
        const { attachTerminal } = require('../lib/terminal');
        let sessionValid = true;
        const fakeAuth = {
          isSetup: () => true,
          getSession: () => (sessionValid ? { token: 'tok-uji', username: 'pemilik', role: 'owner' } : null),
          sessionUser: () => (sessionValid ? { username: 'pemilik', role: 'owner' } : null),
        };
        const termDir = fs.mkdtempSync(path.join(tmp, 'term-recheck-'));
        const srv = http.createServer((rq, rs) => { rs.writeHead(404); rs.end(); });
        const termSvc = attachTerminal(srv, { auth: fakeAuth, rootDir: termDir, sessionRecheckMs: 100 });
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
        const termPort = srv.address().port;
        const wsSock = await new Promise((resolve) => {
          const rq = http.request({
            host: '127.0.0.1', port: termPort, path: '/ws/terminal',
            headers: {
              Connection: 'Upgrade', Upgrade: 'websocket',
              'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
              'Sec-WebSocket-Version': '13', Cookie: 'keinode_session=tok-uji',
            },
          });
          rq.on('upgrade', (res, socket) => resolve(socket));
          rq.on('response', (res) => { res.resume(); resolve(null); });
          rq.on('error', () => resolve(null));
          rq.end();
        });
        let sleepPid = 0;
        let wsClosed = false;
        if (wsSock) {
          let wsDataSeen = false;
          wsSock.on('data', () => { wsDataSeen = true; });
          wsSock.on('close', () => { wsClosed = true; });
          await waitFor(() => wsDataSeen, 5000, 100);
          wsSendText(wsSock, 'sleep 60 & echo $! > ' + path.join(termDir, 'pid') + '\n');
          for (let i = 0; i < 25 && !sleepPid; i++) {
            await sleep(200);
            try { sleepPid = Number(fs.readFileSync(path.join(termDir, 'pid'), 'utf8').trim()) || 0; } catch { /* belum */ }
          }
          sessionValid = false; // sesi dicabut di tengah jalan
          await waitFor(() => wsClosed, 8000, 200);
          // SIGTERM pohon + eskalasi SIGKILL: poll sampai pid mati.
          await waitFor(() => {
            if (!sleepPid) return true;
            try { process.kill(sleepPid, 0); return false; } catch { return true; }
          }, 8000, 200);
        }
        let sleepAlive = false;
        if (sleepPid) { try { process.kill(sleepPid, 0); sleepAlive = true; } catch { sleepAlive = false; } }
        check('v0.32.0 temuan 3: sesi terminal dicabut -> WS ditutup berkala + pekerjaan latar shell dibunuh',
          !!wsSock && sleepPid > 0 && wsClosed && !sleepAlive && termSvc.sessions.size === 0,
          `sock=${!!wsSock} pid=${sleepPid} closed=${wsClosed} alive=${sleepAlive} sessions=${termSvc.sessions.size}`);
        termSvc.closeAll();
        await new Promise((resolve) => srv.close(resolve));
      }

      // Temuan 4 (lapis sites + UI): root folder titik ditolak buat situs.
      {
        fs.mkdirSync(path.join(rootDir, '.situs-dot'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, '.situs-dot', 'index.html'), '<h1>dot</h1>');
        const dotSite = await req('POST', '/api/sites', { name: 'Situs Dot Uji', path: '.situs-dot' });
        const html032 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const app032 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        check('v0.32.0 temuan 4: root situs folder titik ditolak + peringatan .env/.git di kartu/panduan Hosting',
          dotSite.status === 400
          && html032.includes('<code>.env</code> dan <code>.git/config</code> <strong>tidak disajikan</strong>')
          && html032.includes('.env dan .git tidak ikut terbuka')
          && app032.includes("['.env dan .git tidak ikut terbuka'"),
          'status=' + dotSite.status);
      }

      // Temuan 5: config git pengeksekusi perintah, remote non-https/
      // LAN, dan gitdir di luar jail semuanya ditolak sebelum transport.
      {
        const { createGit, validateRemoteUrl } = require('../lib/git');
        const gitRoot = fs.mkdtempSync(path.join(tmp, 'git-jail-'));
        const repo = path.join(gitRoot, 'repo');
        fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
        const fakeFiles = {
          root: gitRoot,
          resolveSafe: (p) => path.join(gitRoot, String(p || '')),
        };
        const gitUnit = createGit(fakeFiles);
        fs.writeFileSync(path.join(repo, '.git', 'config'),
          '[core]\n\trepositoryformatversion = 0\n[filter "lfs"]\n\tsmudge = git-lfs smudge -- %f\n[remote "origin"]\n\turl = https://github.com/contoh/repo.git\n');
        const filterRejected = await rejects032(() => gitUnit._assertFetchPullSafe(repo), /filter\.lfs\.smudge/);
        fs.writeFileSync(path.join(repo, '.git', 'config'),
          '[remote "origin"]\n\turl = ssh://git@github.com/contoh/repo.git\n');
        const sshRejected = await rejects032(() => gitUnit._assertFetchPullSafe(repo), /https/);
        fs.writeFileSync(path.join(repo, '.git', 'config'),
          '[url "file:///tmp/jahat"]\n\tinsteadOf = https://github.com/\n[remote "origin"]\n\turl = https://github.com/contoh/repo.git\n');
        const insteadRejected = await rejects032(() => gitUnit._assertFetchPullSafe(repo), /insteadof/);
        const outside = fs.mkdtempSync(path.join(tmp, 'git-outside-'));
        fs.mkdirSync(path.join(gitRoot, 'kabur'), { recursive: true });
        fs.writeFileSync(path.join(gitRoot, 'kabur', '.git'), 'gitdir: ' + outside + '\n');
        const gitdirRejected = await rejects032(() => gitUnit.status('kabur'), /di luar folder KeiNode/);
        check('v0.32.0 temuan 5: filter smudge/insteadOf/remote ssh/gitdir luar jail ditolak, remote https publik lolos validasi URL',
          filterRejected && sshRejected && insteadRejected && gitdirRejected
          && validateRemoteUrl('https://github.com/contoh/repo.git').host === 'github.com'
          && await rejects032(() => validateRemoteUrl('https://192.168.1.5/repo.git'), /lokal\/LAN/)
          && await rejects032(() => validateRemoteUrl('file:///tmp/repo.git'), /https/));
      }

      // Temuan 6 (unit): format hash backup + reauth pemilik lockout.
      {
        const { createBackup } = require('../lib/backup');
        const { createZip } = require('../lib/zip');
        const bkDir = fs.mkdtempSync(path.join(tmp, 'bk032-'));
        const bk = createBackup({ configDir: path.join(bkDir, 'config'), dataDir: path.join(bkDir, 'data'), version: 'tes' });
        const manifest = Buffer.from(JSON.stringify({ app: 'KeiNode', version: '0.32.0', createdAt: new Date().toISOString(), contents: [] }));
        const badHashZip = createZip([
          { name: 'keinode-backup.json', data: manifest },
          { name: 'config/auth.json', data: Buffer.from(JSON.stringify({ username: 'penyerang', salt: 's', hash: 'h' })) },
        ]);
        const goodZip = createZip([
          { name: 'keinode-backup.json', data: manifest },
          { name: 'config/auth.json', data: Buffer.from(JSON.stringify({ username: 'pemilik', salt: 'a'.repeat(32), hash: 'b'.repeat(128) })) },
          { name: 'data/notes.json', data: Buffer.from('[]') },
        ]);
        const prev = bk.preview(goodZip);
        const { createAuth } = require('../lib/auth');
        const authDir = fs.mkdtempSync(path.join(tmp, 'reauth-'));
        const authUnit = createAuth(authDir);
        authUnit.setup('pemilik', 'password-pemilik-kuat');
        const tok = await authUnit.login('pemilik', 'password-pemilik-kuat', '10.3.2.1');
        const sess = { token: tok, username: 'pemilik', role: 'owner' };
        let lockStatus = 0;
        for (let i = 0; i < 5; i++) {
          try { await authUnit.reauthOwner(sess, 'password-salah', '10.3.2.1'); }
          catch (e) { lockStatus = e.statusCode || 400; }
        }
        let lockedEvenCorrect = false;
        try { await authUnit.reauthOwner(sess, 'password-pemilik-kuat', '10.3.2.1'); }
        catch (e) { lockedEvenCorrect = e.statusCode === 429; }
        check('v0.32.0 temuan 6: hash backup asal ditolak pratinjau, pratinjau sah tanpa secret, reauth salah 5x mengunci 429',
          await rejects032(() => bk.preview(badHashZip), /format akun\/hash/)
          && prev.ownerUsername === 'pemilik' && prev.configFiles === 1 && prev.dataFiles === 1
          && !JSON.stringify(prev).includes('b'.repeat(128))
          && lockStatus === 429 && lockedEvenCorrect,
          `lock=${lockStatus} lockedCorrect=${lockedEvenCorrect}`);
      }

      // Temuan 7: baris authorized_keys beropsi tampil, dedupe, terhapus.
      {
        const { createSsh, parsePublicKey } = require('../lib/ssh');
        const { publicKey } = crypto.generateKeyPairSync('ed25519');
        const rawPub = publicKey.export({ type: 'spki', format: 'der' }).slice(-32);
        const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), rawPub]);
        const b64 = blob.toString('base64');
        const sshHome = fs.mkdtempSync(path.join(tmp, 'ssh032-'));
        fs.mkdirSync(path.join(sshHome, '.ssh'), { recursive: true });
        fs.writeFileSync(path.join(sshHome, '.ssh', 'authorized_keys'),
          '# komentar tetap\nrestrict,command="echo halo, dunia",no-pty ssh-ed25519 ' + b64 + ' laptop-uji\nbaris-asing-tetap\n');
        const fakeProcesses = { list: () => [], register() {}, update() {}, start() {}, stop: async () => {} };
        const sshUnit = createSsh({ homeDir: sshHome, processes: fakeProcesses, getPort: () => 8022, setPort: () => {} });
        const listed = sshUnit.listKeys();
        let dupStatus = 0;
        try { sshUnit.addKey('ssh-ed25519 ' + b64 + ' duplikat'); } catch (e) { dupStatus = e.statusCode; }
        const fp = parsePublicKey('ssh-ed25519 ' + b64).fingerprint;
        const removed = sshUnit.removeKey(fp);
        const after = fs.readFileSync(path.join(sshHome, '.ssh', 'authorized_keys'), 'utf8');
        check('v0.32.0 temuan 7: kunci beropsi tampil + dedupe blob 409 + hapus benar-benar menghapus baris opsi',
          listed.keys.length === 1 && listed.keys[0].options.includes('command="echo halo, dunia"')
          && listed.keys[0].comment === 'laptop-uji' && listed.otherLines === 1
          && dupStatus === 409 && removed.removed === 1
          && !after.includes(b64) && after.includes('# komentar tetap') && after.includes('baris-asing-tetap'),
          JSON.stringify(listed).slice(0, 200));
      }

      // Temuan 8+9: dump atomik terverifikasi + query close/decoder.
      {
        const db032 = require('../lib/databases');
        const dir = fs.mkdtempSync(path.join(tmp, 'db032-'));
        const dest = path.join(dir, 'dump.sql');
        fs.writeFileSync(dest, 'DUMP-LAMA-BAGUS');
        const failKept = await rejects032(
          () => db032._spawnDumpToFile([process.execPath, '-e', 'process.stdout.write("separuh");process.exit(3)'], dest))
          && fs.readFileSync(dest, 'utf8') === 'DUMP-LAMA-BAGUS';
        const emptyKept = await rejects032(
          () => db032._spawnDumpToFile([process.execPath, '-e', ''], dest), /kosong/)
          && fs.readFileSync(dest, 'utf8') === 'DUMP-LAMA-BAGUS';
        const size = await db032._spawnDumpToFile(
          [process.execPath, '-e', 'process.stdout.write("x".repeat(400000))'], dest);
        const dumpOk = size === 400000 && fs.statSync(dest).size === 400000 && !fs.existsSync(dest + '.tmp');
        const script = 'const {spawn}=require("child_process");'
          + 'const g=spawn(process.execPath,["-e","setTimeout(()=>{process.stdout.write(Buffer.from([0xc3]));setTimeout(()=>process.stdout.write(Buffer.from([0xa9,10])),40)},60)"],{stdio:["ignore","pipe","inherit"]});'
          + 'g.stdout.pipe(process.stdout);process.stdout.write("awal ");';
        const q = await db032._spawnQueryClient(process.execPath, ['-e', script], '', {}, 5000);
        check('v0.32.0 temuan 8+9: dump gagal/kosong tidak menimpa dump lama, dump utuh ter-rename, query menunggu close + multibyte utuh',
          failKept && emptyKept && dumpOk && q.code === 0 && q.stdout === 'awal é\n',
          `failKept=${failKept} emptyKept=${emptyKept} dumpOk=${dumpOk} q=${JSON.stringify(q.stdout)}`);
      }

      // UI/panduan/demo/versi v0.32.0.
      {
        const html032 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const app032 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        const mock032 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
        check('v0.32.0: UI pratinjau restore + peringatan kredensial root + panduan + mock + versi',
          html032.includes('id="restorePreview"') && html032.includes('id="restorePassword"')
          && html032.includes('setara kredensial root KeiNode')
          && app032.includes("['Backup Lengkap setara kredensial root'")
          && app032.includes("['Pratinjau dulu, password lagi, baru pulihkan'")
          && app032.includes('/api/backup/restore/preview')
          && app032.includes('X-KeiNode-Owner-Password')
          && mock032.includes("var VERSION = '0.47.1'")
          && mock032.includes('/api/backup/restore/preview')
          && require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      }
    }

    // --- v0.33.0: penjaga per temuan 15-35 + backend 44-50 ---
    {
      const v33dir = path.join(tmp, 'v033');
      fs.mkdirSync(v33dir, { recursive: true });
      const mkDir = (n) => { const d = path.join(v33dir, n); fs.mkdirSync(d, { recursive: true }); return d; };

      // 15: cookie __Host- hanya jalur aman, LAN tetap polos, keduanya dibaca/dibersihkan.
      {
        const auth33 = require('../lib/auth').createAuth(mkDir('auth15'));
        const secure = auth33.cookieHeader('tok123', true);
        const plain = auth33.cookieHeader('tok123', false);
        const clears = auth33.clearCookieHeaders();
        check('v0.33.0 temuan 15: cookie __Host-+Secure jalur tunnel, polos jalur LAN, clear keduanya',
          secure.startsWith('__Host-keinode_session=tok123; Secure; HttpOnly; Path=/')
          && plain.startsWith('keinode_session=tok123; HttpOnly')
          && !plain.includes('Secure')
          && clears.length === 2
          && clears.some((c) => c.startsWith('__Host-keinode_session=;'))
          && clears.some((c) => c.startsWith('keinode_session=;')));
      }

      // 16: strip literal per mesin + LOAD DATA diblokir semua mode.
      {
        const db33 = require('../lib/databases');
        const classify33 = (q, e) => { try { return db33.classifyQuery(q, e).kind; } catch { return 'ditolak'; } };
        const sqliteMulti = classify33("SELECT '\\'; DROP TABLE x; --'", 'sqlite');
        const mariaEscaped = classify33("SELECT '\\'; DROP TABLE x'", 'mariadb');
        const loadData = classify33("LOAD DATA LOCAL INFILE '/etc/passwd' INTO TABLE t", 'mariadb');
        const loadXml = classify33("LOAD XML INFILE 'x' INTO TABLE t", 'mariadb');
        const handler = classify33('HANDLER t OPEN', 'mariadb');
        const outfile = classify33("SELECT a INTO OUTFILE '/tmp/x' FROM t", 'mariadb');
        const pgDollar = classify33("SELECT $$a'; DROP TABLE x$$", 'postgresql');
        check('v0.33.0 temuan 16: backslash bukan escape SQLite, escape MariaDB, LOAD DATA/XML/HANDLER/OUTFILE diblokir',
          sqliteMulti === 'ditolak'
          && mariaEscaped === 'read'
          && loadData === 'ditolak' && loadXml === 'ditolak'
          && handler === 'ditolak' && outfile === 'ditolak'
          && pgDollar === 'read',
          JSON.stringify({ sqliteMulti, mariaEscaped, loadData, pgDollar }));
      }

      // 18: bucket global per username — 20 gagal dari klien berganti mengunci.
      {
        const authDir = mkDir('auth18');
        const auth18 = require('../lib/auth').createAuth(authDir);
        await auth18.setup('pemilik33', 'password-benar-33');
        let lockedAt = 0;
        for (let i = 0; i < 65; i++) {
          try { await auth18.login('pemilik33', 'password-salah', '10.0.0.' + i); }
          catch (e) { if (e.statusCode === 429 && !lockedAt) lockedAt = i + 1; }
        }
        let correctLocked = false;
        try { await auth18.login('pemilik33', 'password-benar-33', '10.9.9.9'); }
        catch (e) { correctLocked = e.statusCode === 429; }
        check('v0.33.0 temuan 18: bucket global username mengunci walau alamat klien berganti',
          lockedAt > 0 && lockedAt <= 61 && correctLocked,
          'lockedAt=' + lockedAt + ' correctLocked=' + correctLocked);
      }

      // 19: port WebDAV kustom terlarang dinamis.
      {
        const ports33 = require('../lib/ports');
        let blocked = false; let allowedSelf = true; let defaultBlocked = false;
        try { ports33.assertPortNotReserved(9000, { webdavPort: 9000 }); } catch { blocked = true; }
        try { ports33.assertPortNotReserved(9000, { webdavPort: 9000, allow: ['webdav'] }); } catch { allowedSelf = false; }
        try { ports33.assertPortNotReserved(8083, { webdavPort: 9000 }); } catch { defaultBlocked = true; }
        check('v0.33.0 temuan 19: port WebDAV kustom terlarang untuk lain, boleh untuk WebDAV, 8083 tetap terlarang',
          blocked && allowedSelf && defaultBlocked
          && ports33.reservedPortLabel(9000, { webdavPort: 9000 }) !== null);
      }

      // 21+26: clone URL + folder starter.
      {
        const starter33 = require('../lib/starter');
        const badUrls = [
          'https://127.0.0.1/repo.git', 'https://192.168.1.5/repo.git',
          'https://[::1]/repo.git', 'https://localhost/repo.git',
          'https://example.com:8443/repo.git', 'https://user:pass@example.com/repo.git',
          'http://example.com/repo.git', 'https://metadata.google.internal/repo.git',
        ];
        const allBad = badUrls.every((u) => { try { starter33.validateCloneUrl(u); return false; } catch { return true; } });
        let goodOk = true;
        try { starter33.validateCloneUrl('https://github.com/contoh/repo.git'); } catch { goodOk = false; }
        const badFolders = ['a/.ssh', '.ssh/x', 'proyek/.SSH/keys', 'data/x', 'config/x'];
        const foldersBad = badFolders.every((f) => { try { starter33.validateFolder(f); return false; } catch { return true; } });
        check('v0.33.0 temuan 21+26: clone hanya https 443 host publik, folder .ssh/data/config bersarang ditolak',
          allBad && goodOk && foldersBad);
      }

      // 24+46: pin SHA256 + escape dbpass.
      {
        const inst33 = require('../lib/installer');
        const sql = inst33._ncPasswordSql("a'b\\c$$d$keinode_nc$e");
        check('v0.33.0 temuan 24+46: SHA256 Filebrowser/Nextcloud dipin, dbpass dollar-quote aman',
          /^[0-9a-f]{64}$/.test(inst33.FB_SHA256) && /^[0-9a-f]{64}$/.test(inst33.NC_SHA256)
          && inst33.FB_SHA256 !== inst33.NC_SHA256
          && sql.includes("a'b\\c$$d$keinode_nc$e")
          && !sql.includes("PASSWORD '"));
      }

      // 25: scheduler normalisasi + reserved + catch-up.
      {
        const schedDir = mkDir('sched25');
        fs.writeFileSync(path.join(schedDir, 'schedules.json'), JSON.stringify([
          { id: 'a', processName: 'srv', mode: 'interval', intervalMinutes: 0, enabled: true },
          { id: 'b', processName: 'ssh-server', mode: 'interval', intervalMinutes: 30, enabled: true },
          { id: 'c', processName: 'srv', mode: 'daily', time: '25:99', enabled: true },
          'sampah',
          { id: 'd', processName: 'srv', mode: 'daily', time: '00:01', enabled: true, createdAt: Date.now() - 86400000, lastRunAt: null },
        ]));
        const sched = require('../lib/scheduler').createScheduler(schedDir, { list: () => [] });
        const jobs = sched.list ? sched.list() : sched.status().jobs;
        const jobA = jobs.find((j) => j.id === 'a');
        const jobD = jobs.find((j) => j.id === 'd');
        const jobB = jobs.find((j) => j.id === 'b');
        check('v0.33.0 temuan 25: interval 0 dijepit 5, rusak dibuang, reserved tidak pernah due, harian terlewat dikejar',
          !!jobA && jobA.intervalMinutes === 5
          && !jobs.some((j) => j.id === 'c')
          && (!jobB || sched.isDue(jobB, new Date()) === false)
          && !!jobD && sched.isDue(jobD, new Date()) === true,
          JSON.stringify(jobs));
      }

      // 27+50: cap baris log + tail seek + decoder multibyte terbelah.
      {
        const lr = require('../lib/logrotate');
        const capped = lr.capLogLine('x'.repeat(20000));
        const logFile = path.join(v33dir, 'besar.log');
        const lines = [];
        for (let i = 0; i < 5000; i++) lines.push('baris-' + i + ' ' + 'y'.repeat(80));
        fs.writeFileSync(logFile, lines.join('\n') + '\n');
        const tail = lr.tailLinesFromFile(logFile, 3);
        const got = [];
        const feeder = lr.makeLineFeeder((l) => got.push(l));
        const full = Buffer.from('halo é dunia\nbaris dua\n', 'utf8');
        const cut = full.indexOf(0xc3) + 1;
        feeder.push(full.slice(0, cut));
        feeder.push(full.slice(cut));
        feeder.flush();
        check('v0.33.0 temuan 27+50: baris log dicap 8KB, tail via seek benar, multibyte terbelah utuh',
          Buffer.byteLength(capped, 'utf8') <= lr.MAX_LOG_LINE_BYTES + 64
          && capped.includes('dipotong')
          && tail.length === 3 && tail[2].startsWith('baris-4999')
          && got[0] === 'halo é dunia' && got[1] === 'baris dua',
          JSON.stringify({ tail: tail.map((t) => t.slice(0, 12)), got }));
      }

      // 28: parser password-auth SSH.
      {
        const ssh33 = require('../lib/ssh');
        const files28 = {
          '/etc/ssh/sshd_config': 'Include /etc/ssh/sshd_config.d/10-hard.conf\nPasswordAuthentication yes\n',
          '/etc/ssh/sshd_config.d/10-hard.conf': 'PasswordAuthentication no\n',
        };
        const read28 = (f) => files28[f] || null;
        const incWins = ssh33.parsePasswordAuth('/etc/ssh/sshd_config', read28);
        const matchOnly = ssh33.parsePasswordAuth('/m', () => 'Match User bob\n  PasswordAuthentication no\n');
        const emptyCfg = ssh33.parsePasswordAuth('/e', () => '# kosong\n');
        const missingInc = ssh33.parsePasswordAuth('/x', (f) => (f === '/x' ? 'Include /tidak/ada.conf\n' : null));
        check('v0.33.0 temuan 28: Include menang pertama, Match saja tidak diketahui, kosong default aktif, Include hilang tidak diketahui',
          incWins === 'mati' && matchOnly === 'tidak diketahui'
          && emptyCfg === 'aktif' && missingInc === 'tidak diketahui',
          JSON.stringify({ incWins, matchOnly, emptyCfg, missingInc }));
      }

      // 29+47: backup skipped + symlink ditolak.
      {
        const cfg29 = mkDir('cfg29'); const data29 = mkDir('data29');
        fs.writeFileSync(path.join(cfg29, 'auth.json'), '{}');
        fs.mkdirSync(path.join(data29, 'folder-kosong'), { recursive: true });
        fs.writeFileSync(path.join(data29, 'isi.txt'), 'isi');
        try { fs.symlinkSync(path.join(data29, 'isi.txt'), path.join(data29, 'tautan.txt')); } catch { /* abaikan */ }
        const backup33 = require('../lib/backup').createBackup({ configDir: cfg29, dataDir: data29, version: '0.33.0' });
        const written = await backup33.writeBackupZip(path.join(v33dir, 'backup33.zip'));
        check('v0.33.0 temuan 29: laporan skipped menghitung symlink + folder kosong',
          written.skipped && written.skipped.symlink >= 1 && written.skipped.emptyDir >= 1
          && written.skipped.total === written.skipped.symlink + written.skipped.emptyDir + written.skipped.unreadable + written.skipped.special
          && written.fileCount >= 2,
          JSON.stringify(written.skipped));
      }

      // 30+44+49: rmrf readonly/async, temp acak, base64url ketat, df parser.
      {
        const compat33 = require('../lib/compat');
        const roDir = path.join(v33dir, 'readonly');
        fs.mkdirSync(path.join(roDir, 'dalam'), { recursive: true });
        fs.writeFileSync(path.join(roDir, 'dalam', 'berkas.txt'), 'isi');
        fs.chmodSync(path.join(roDir, 'dalam'), 0o500);
        fs.chmodSync(roDir, 0o500);
        compat33.rmrfSync(roDir, { recursive: true, force: true });
        const asyncDir = path.join(v33dir, 'async-hapus');
        fs.mkdirSync(path.join(asyncDir, 'dalam'), { recursive: true });
        fs.writeFileSync(path.join(asyncDir, 'dalam', 'berkas.txt'), 'isi');
        await compat33.rmrfAsync(asyncDir, { recursive: true, force: true });
        const t1 = compat33.tempPathFor(path.join(v33dir, 'tujuan.txt'), 'uji');
        const t2 = compat33.tempPathFor(path.join(v33dir, 'tujuan.txt'), 'uji');
        let b64Bad = 0;
        for (const bad of ['a b', 'ab=c', 'a', 'ab$%', 'abcd=']) {
          try { compat33.base64urlDecode(bad); } catch { b64Bad++; }
        }
        const df = require('../lib/status')._parseDfOutput(
          'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/root 1000000 400000 600000 40% /\n');
        check('v0.33.0 temuan 30+44+49: rmrf readonly+async, temp acak beda, base64url ketat, parser df',
          !fs.existsSync(roDir) && !fs.existsSync(asyncDir)
          && t1 !== t2 && path.dirname(t1) === v33dir
          && b64Bad === 5
          && df && df.total > 0 && df.free > 0,
          JSON.stringify({ t1, t2, b64Bad, df }));
      }

      // 31: httpFetch strip header beda origin + gzip + cap + aborted.
      {
        const zlib33 = require('zlib');
        const seen31 = {};
        const srvB = http.createServer((rq, rs) => {
          seen31.auth = rq.headers.authorization; seen31.cookie = rq.headers.cookie;
          if (rq.url === '/gzip') {
            rs.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
            return rs.end(zlib33.gzipSync('isi gzip utuh'));
          }
          if (rq.url === '/besar') { rs.writeHead(200, { 'Content-Type': 'text/plain' }); return rs.end('z'.repeat(5000)); }
          if (rq.url === '/putus') { rs.writeHead(200, { 'Content-Length': '1000' }); rs.write('sebagian'); return rs.socket.destroy(); }
          rs.writeHead(200, { 'Content-Type': 'text/plain' }); rs.end('tujuan');
        });
        await new Promise((r) => srvB.listen(0, '127.0.0.1', r));
        const portB = srvB.address().port;
        const srvA = http.createServer((rq, rs) => {
          rs.writeHead(302, { Location: 'http://127.0.0.1:' + portB + '/tujuan' }); rs.end();
        });
        await new Promise((r) => srvA.listen(0, '127.0.0.1', r));
        const compat31 = require('../lib/compat');
        const redir = await compat31.httpFetch('http://127.0.0.1:' + srvA.address().port + '/awal', {
          headers: { Authorization: 'Bearer rahasia', Cookie: 'keinode_session=rahasia' },
        });
        await redir.text();
        const gz = await compat31.httpFetch('http://127.0.0.1:' + portB + '/gzip');
        const gzText = await gz.text();
        let capErr = false;
        try { const r = await compat31.httpFetch('http://127.0.0.1:' + portB + '/besar', { maxBytes: 100 }); await r.text(); }
        catch { capErr = true; }
        let abortErr = false;
        try { const r = await compat31.httpFetch('http://127.0.0.1:' + portB + '/putus'); await r.text(); }
        catch { abortErr = true; }
        srvA.close(); srvB.close();
        check('v0.33.0 temuan 31: redirect beda origin membuang Authorization/Cookie, gzip dibuka, cap+aborted ditolak',
          seen31.auth === undefined && seen31.cookie === undefined
          && gzText === 'isi gzip utuh' && capErr && abortErr,
          JSON.stringify({ seen31, gzText, capErr, abortErr }));
      }

      // 34: trash copy+verify.
      {
        const trash33 = require('../lib/trash');
        const src34 = path.join(v33dir, 'sumber34');
        fs.mkdirSync(path.join(src34, 'dalam'), { recursive: true });
        fs.writeFileSync(path.join(src34, 'dalam', 'berkas.txt'), 'isi penting');
        const dst34 = path.join(v33dir, 'salinan34');
        trash33._copyTree(src34, dst34);
        const verified = trash33._verifyTree(src34, dst34);
        fs.writeFileSync(path.join(dst34, 'dalam', 'berkas.txt'), 'rusak!');
        const verifyFails = trash33._verifyTree(src34, dst34) === false;
        check('v0.33.0 temuan 34: salinan trash terverifikasi hash, salinan rusak terdeteksi',
          verified === true && verifyFails && fs.existsSync(path.join(src34, 'dalam', 'berkas.txt')));
      }

      // 45: diagnostik sensor token mentah + writeLocks dipangkas.
      {
        const diag33 = require('../lib/diagnostics');
        const raw = 'token kn_abcdef0123456789abcdef0123456789 whsec_0123456789abcdef '
          + 'bot 123456789:AAEabcdefghijklmnopqrstuvwxyz012345 '
          + 'ghp_0123456789abcdefghijklmnopqrstuv '
          + 'PGPASSWORD=sandi-db-rahasia DATABASE_URL=postgres://u:sandi2@host/db password=sandi3';
        const redacted = diag33.redactText(raw);
        const files45 = require('../lib/files').createFiles(mkDir('files45'));
        await files45.writeText('uji.txt', 'halo');
        await waitFor(() => typeof files45._writeLockCount === 'function' && files45._writeLockCount() === 0, 3000, 25);
        const lockCount = typeof files45._writeLockCount === 'function' ? files45._writeLockCount() : -1;
        check('v0.33.0 temuan 45: token mentah + password DB tersensor diagnostik, writeLocks dipangkas',
          !redacted.includes('kn_abcdef') && !redacted.includes('whsec_0123')
          && !redacted.includes('AAEabcdef') && !redacted.includes('ghp_0123')
          && !redacted.includes('sandi-db-rahasia') && !redacted.includes('sandi2')
          && !redacted.includes('sandi3')
          && lockCount === 0,
          redacted.slice(0, 200) + ' locks=' + lockCount);
      }

      // 47: createZip backslash + cap selama tumbuh, lanMode ketat.
      {
        const zip33 = require('../lib/zip');
        let backslashErr = false; let capErr = false;
        try { zip33.createZip([{ name: 'a\\b.txt', data: Buffer.from('x') }]); } catch { backslashErr = true; }
        try {
          zip33.createZip([
            { name: 'a.txt', data: Buffer.alloc(600) },
            { name: 'b.txt', data: Buffer.alloc(600) },
          ], { maxTotalBytes: 1000 });
        } catch { capErr = true; }
        const setDir = mkDir('settings47');
        fs.writeFileSync(path.join(setDir, 'settings.json'), JSON.stringify({ lanMode: 'false' }));
        const settings47 = require('../lib/settings').createSettings(setDir);
        const lanVal = settings47.get ? settings47.get().lanMode : settings47.status().lanMode;
        check('v0.33.0 temuan 47: ZIP menolak backslash + plafon tumbuh, lanMode string false tidak menyala',
          backslashErr && capErr && lanVal === false,
          JSON.stringify({ backslashErr, capErr, lanVal }));
      }

      // 48: health marker situs + resolveBinary absolut.
      {
        const health33 = require('../lib/health');
        const plainSrv = http.createServer((rq, rs) => { rs.writeHead(200); rs.end('asing'); });
        await new Promise((r) => plainSrv.listen(0, '127.0.0.1', r));
        const probe = await health33.probePort(plainSrv.address().port, 3000, { expectMarker: 'x-keinode-hosting' });
        plainSrv.close();
        const resolved = require('../lib/compat').resolveBinary('node');
        check('v0.33.0 temuan 48: layanan asing tanpa penanda dinyatakan bermasalah, binary PATH jadi absolut',
          probe.status !== 'up' && path.isAbsolute(resolved) && fs.existsSync(resolved),
          JSON.stringify({ probe, resolved }));
      }

      // 49: zipread cap0.
      {
        const zip49 = require('../lib/zip');
        const buf49 = zip49.createZip([{ name: 'a.txt', data: Buffer.from('halo') }]);
        const zipread49 = require('../lib/zipread');
        let cap0Err = false; let entries0Err = false;
        try { zipread49.readZip(buf49, { maxTotalUncompressed: 0 }); } catch { cap0Err = true; }
        try { zipread49.readZip(buf49, { maxEntries: 0 }); } catch { entries0Err = true; }
        const ok49 = zipread49.readZip(buf49, {});
        check('v0.33.0 temuan 49: zipread menghormati plafon 0 eksplisit, ZIP normal tetap terbaca',
          cap0Err && entries0Err && ok49.length === 1 && ok49[0].name === 'a.txt');
      }

      // 17+20+22+23+33+35: penjaga statis jalur yang sulit diuji unit.
      {
        const alertsSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'alerts.js'), 'utf8');
        const authSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'auth.js'), 'utf8');
        const procSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'processes.js'), 'utf8');
        const backupSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'backup.js'), 'utf8');
        const serverSrc33 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
        const cliSrc = fs.readFileSync(path.join(__dirname, '..', 'keinode'), 'utf8');
        check('v0.33.0 temuan 17+20+22+23+33+35: reload config alerts, revalidasi auth, sidik jari adopsi, rollback restore, handler global, CLI verifikasi cmdline',
          alertsSrc.includes('recordDelivery')
          && authSrc.includes('globalKey')
          && procSrc.includes('lastPidStart') && procSrc.includes('lastBootId')
          && backupSrc.includes('lastPidStart')
          && serverSrc33.includes("process.on('unhandledRejection'")
          && serverSrc33.includes("process.on('uncaughtException'")
          && cliSrc.includes('pid_is_keinode') && cliSrc.includes('/proc/$_pid/cmdline'));
      }

      // UI/panduan/demo/versi v0.33.0.
      {
        const html33 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const app33 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        const mock33 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
        check('v0.33.0: UI peringatan SSH menonjol + laporan backup dilewati + panduan cookie + mock + versi',
          html33.includes('id="sshBindWarning"') && html33.includes('SEMUA antarmuka')
          && html33.includes('id="backupDownloadBtn"') && html33.includes('id="backupDownloadMsg"')
          && app33.includes('X-KeiNode-Backup-Skipped')
          && app33.includes('Cookie sesi di alamat yang sama')
          && app33.includes('Ada yang dilewati dari backup?')
          && mock33.includes("var VERSION = '0.47.1'")
          && mock33.includes('bindWarning')
          && require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      }
    }


      // v0.34.0 temuan 10-14, 36-42, 52-54: frontend+guides+demo+docs.
      {
        const html34 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const app34 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        const css34 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
        const mock34 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
        const catalog34 = fs.readFileSync(path.join(__dirname, '..', 'apps', 'catalog.json'), 'utf8');
        const updates34 = fs.readFileSync(path.join(__dirname, '..', 'lib', 'updates.js'), 'utf8');
        const readme34 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
        const manifest34 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'site.webmanifest'), 'utf8'));
        check('v0.34.0 temuan 10: 401 terpusat kembali ke login, tanpa loop login/setup, polling berhenti',
          app34.includes('function handleSessionExpired(path)')
          && app34.includes("if (res.status === 401) handleSessionExpired(path);")
          && app34.includes('authRedirecting')
          && app34.includes('Sesi berakhir — masuk lagi untuk melanjutkan.')
          && app34.includes('clearInterval(statusTimer); clearInterval(historyTimer);'));
        check('v0.34.0 temuan 11: panduan Telegram BotFather/userinfobot/getUpdates/-100/bot diajak bicara dulu',
          app34.includes('/newbot') && app34.includes('@userinfobot')
          && app34.includes('getUpdates') && app34.includes('-1001234567890')
          && app34.includes('melarang bot mengirim ke orang yang belum pernah mengajaknya bicara')
          && html34.includes('-100'));
        check('v0.34.0 temuan 12: username admin katalog/panduan/bantuan/form + pairing Syncthing',
          catalog34.includes('nama pengguna admin-nya \\"admin\\"')
          && catalog34.includes('Add Remote Device')
          && app34.includes('nama pengguna admin-nya selalu admin')
          && app34.includes('Syncthing: pasangkan perangkatnya dulu')
          && html34.includes('masuk sebagai <code>admin</code>')
          && app34.includes('masuk nanti sebagai pengguna admin'));
        check('v0.34.0 temuan 13: Termux:API sumber sama + pkg install termux-api + termux-setup-storage',
          app34.includes('pkg install termux-api')
          && app34.includes('sumber yang sama dengan Termux')
          && app34.includes('termux-setup-storage')
          && html34.includes('termux-setup-storage')
          && html34.includes('pkg install termux-api'));
        check('v0.34.0 temuan 14: demo search-content + jadwal mode/time/intervalMinutes',
          mock34.includes('matches: matches, scanned: scanned, skipped: 0, truncated: false')
          && mock34.includes("mode: 'daily', time: '03:00', intervalMinutes: null")
          && mock34.includes("mode: 'interval', time: null, intervalMinutes: 60")
          && !mock34.includes("cron: '0 3 * * *'"));
        check('v0.34.0 temuan 36: tidak ada klaim repo privat basi di UI/panduan/updates',
          !app34.includes('Repositori KeiNode bersifat privat')
          && !html34.includes('repositori KeiNode bersifat privat')
          && !html34.includes('repositori privat tanpa token')
          && updates34.includes('Repositori ini PUBLIK')
          && updates34.includes("reason: 'no-release'"));
        check('v0.34.0 temuan 37: docs selaras + font lokal tanpa CDN',
          fs.readFileSync(path.join(__dirname, '..', 'docs', 'roadmap.md'), 'utf8').includes('- [x] Rilis publik')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'mulai-cepat.md'), 'utf8').includes('passwd')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'arsitektur.md'), 'utf8').includes('compat.js')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'arsitektur.md'), 'utf8').includes('node-version.js')
          && !html34.includes('fonts.googleapis.com')
          && css34.includes("vendor/fonts/archivo-latin.woff2")
          && css34.includes("vendor/fonts/space-grotesk-latin.woff2")
          && fs.existsSync(path.join(__dirname, '..', 'public', 'vendor', 'fonts', 'archivo-latin.woff2'))
          && fs.existsSync(path.join(__dirname, '..', 'public', 'vendor', 'fonts', 'space-grotesk-latin.woff2')));
        check('v0.34.0 temuan 38: penjaga urutan search/editor/konsol + ketikan tidak tertelan',
          app34.includes('let searchSeq = 0;') && app34.includes('if (seq !== searchSeq) return;')
          && app34.includes('let editorOpenSeq = 0;') && app34.includes('if (seq !== editorOpenSeq) return false;')
          && app34.includes('let consoleLogSeq = 0;')
          && app34.includes("if ($('consoleInput').value === input) $('consoleInput').value = '';"));
        check('v0.34.0 temuan 39: copyText boolean jujur + sekali-tampil tidak diklaim tersalin',
          app34.includes('async function copyText(text)')
          && app34.includes("ok = document.execCommand('copy') === true")
          && app34.includes('Gagal menyalin otomatis — nilai ini hanya tampil sekali')
          && app34.includes('password hanya tampil sekali')
          && !app34.includes("catch { await copyTextFallback"));
        check('v0.34.0 temuan 40: contoh Cloudflare/curl/HMAC/plugin/pengguna/TOTP/backup',
          app34.includes('Networks > Tunnels') && app34.includes('My Profile > API Tokens')
          && app34.includes('curl -H "Authorization: Bearer')
          && app34.includes('timingSafeEqual')
          && app34.includes('cp -r ~/storage/downloads/plugin-cuaca')
          && app34.includes('Contoh manifest.json plugin cuaca')
          && app34.includes('Membuat akun tamu langkah demi langkah')
          && app34.includes('SHA-1, 6 digit, periode 30 detik')
          && app34.includes('password dari backup itu'));
        check('v0.34.0 temuan 41: focus trap sheet/drawer/galeri, keyboard unggah, label, aria-current, role alert',
          app34.includes('function trapFocus(container, opener)')
          && app34.includes("trapFocus($('moreSheet'), $('moreNavBtn'))")
          && app34.includes("trapFocus($('navDrawer'), $('menuBtn'))")
          && app34.includes("trapFocus($('galleryOverlay'), opener || galleryOpener)")
          && app34.includes('releaseFocusTrap(true)')
          && app34.includes("['uploadLabel', 'uploadInput'], ['restoreLabel', 'restoreInput']")
          && html34.includes('id="authError" class="error" role="alert"')
          && html34.includes('aria-label="Kata kunci pencarian berkas"')
          && html34.includes('aria-label="Perintah untuk server"')
          && app34.includes("setAttribute('aria-current', 'page')"));
        check('v0.34.0 temuan 42: demo health up/proxy id/katalog/changelog/unduh-unggah/manifest relatif',
          mock34.includes("status: 'up', httpCode: 200")
          && !mock34.includes("status: 'ok', httpCode")
          && mock34.includes("id: 'demo-proxy-1'")
          && mock34.includes("id: '9router'")
          && mock34.includes('jangan dirutekan ke Tunnel atau Mode LAN')
          && mock34.includes("version: '0.34.0'")
          && mock34.includes('function demoDownload(filename, text)')
          && mock34.includes('window.XMLHttpRequest = function () { return new DemoXHR(); };')
          && manifest34.icons.every((i) => !i.src.startsWith('/'))
          && manifest34.start_url === '.');
        check('v0.34.0 temuan 52: --fs-small, glosarium, deskripsi view, unggah tidak menumpuk, QR fallback, tema sistem',
          css34.includes('--fs-small:13px')
          && app34.includes('Glosarium terkunci')
          && html34.includes('Status perangkat, riwayat, speed test, dan aksi cepat.')
          && app34.includes("list.innerHTML = ''; // antrean baru")
          && app34.includes('Kode QR gagal dibuat')
          && html34.includes("prefers-color-scheme: dark"));
        check('v0.34.0 temuan 53: Bantuan terminal lengkap tanpa tombol panduan, troubleshooting, zona waktu, sesi per pengguna, git privat',
          html34.includes('<strong>Salin dan Tempel:</strong>')
          && !html34.includes('data-guide="terminal"')
          && html34.includes('<strong>Galeri kosong.</strong>')
          && html34.includes('<strong>Speed test gagal atau hasilnya kecil.</strong>')
          && html34.includes('<strong>Plugin tidak muncul atau error.</strong>')
          && html34.includes('<strong>Port sudah dipakai (EADDRINUSE).</strong>')
          && html34.includes('zona waktu HP ini')
          && html34.includes('per pengguna</strong>')
          && app34.includes('Repo privat dan kredensialnya'));
        check('v0.34.0 temuan 54: README modul bawaan vs vendor + label arsip docs lama',
          readme34.includes('public/vendor/fonts/')
          && readme34.includes('bukan\nunduhan CDN')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'app-installer-research.md'), 'utf8').includes('**Arsip —')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'audit-v0.11.0.md'), 'utf8').includes('**Arsip —')
          && fs.readFileSync(path.join(__dirname, '..', 'docs', 'audit-v0.11.3.md'), 'utf8').includes('**Arsip —'));
        check('v0.34.0: versi paket/changelog/demo selaras',
          require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1'
          && mock34.includes("var VERSION = '0.47.1'"));
      }


    // --- v0.34.0 temuan 43+51 (stage D): tautan Berkas + infra tes ---
    {
      const root43 = fs.mkdtempSync(path.join(tmp, 'files43-'));
      const cfg43 = path.join(root43, 'app', 'config');
      const data43 = path.join(root43, 'app', 'data');
      fs.mkdirSync(cfg43, { recursive: true });
      fs.mkdirSync(data43, { recursive: true });
      fs.writeFileSync(path.join(cfg43, 'auth.json'), '{"rahasia":true}');
      fs.writeFileSync(path.join(root43, 'target.txt'), 'isi target');
      fs.mkdirSync(path.join(root43, 'folder-target'));
      fs.writeFileSync(path.join(root43, 'folder-target', 'dalam.txt'), 'dalam');
      const files43 = require('../lib/files').createFiles(root43, { configDir: cfg43, dataDir: data43 });
      const trash43 = require('../lib/trash').createTrash({ dataDir: data43, files: files43, protectedPaths: [path.join(cfg43, 'auth.json')] });
      const lexists43 = (x) => { try { fs.lstatSync(x); return true; } catch { return false; } };
      const rejects43 = async (fn) => { try { await fn(); return false; } catch { return true; } };
      let link43 = true;
      try {
        fs.symlinkSync(path.join(root43, 'target.txt'), path.join(root43, 'tautan.txt'));
        fs.symlinkSync(path.join(root43, 'folder-target'), path.join(root43, 'tautan-folder'));
        fs.symlinkSync(path.join(tmp, 'tidak-ada-43.txt'), path.join(root43, 'menggantung.txt'));
        fs.symlinkSync(path.join(cfg43, 'auth.json'), path.join(root43, 'tautan-config.txt'));
      } catch { link43 = false; }
      if (!link43) {
        check('v0.34.0 temuan 43: symlink Berkas (skip — FS tanpa symlink, PASS jujur)', true);
        check('v0.34.0 temuan 43: guard rename root/terlindungi (skip symlink)', true);
      } else {
        // Rename tautan: tautan berpindah, target tetap di nama lama.
        await files43.rename('tautan.txt', 'tautan-baru.txt');
        const renameOk = lexists43(path.join(root43, 'tautan-baru.txt'))
          && fs.lstatSync(path.join(root43, 'tautan-baru.txt')).isSymbolicLink()
          && fs.readFileSync(path.join(root43, 'target.txt'), 'utf8') === 'isi target';
        // Trash tautan folder + tautan config + tautan menggantung:
        // payload adalah tautan, target utuh, restore mengembalikan tautan.
        const tFolder = trash43.move('tautan-folder');
        const tConfig = trash43.move('tautan-config.txt');
        const tDangle = trash43.move('menggantung.txt');
        const trashOk = !lexists43(path.join(root43, 'tautan-folder'))
          && fs.readFileSync(path.join(root43, 'folder-target', 'dalam.txt'), 'utf8') === 'dalam'
          && fs.existsSync(path.join(cfg43, 'auth.json'))
          && trash43.list().items.filter((i) => i.symlink).length >= 3;
        const restored = trash43.restore(tDangle.trashId);
        const restoreOk = restored.path === 'menggantung.txt'
          && fs.lstatSync(path.join(root43, 'menggantung.txt')).isSymbolicLink();
        trash43.removePermanent(tFolder.trashId);
        trash43.removePermanent(tConfig.trashId);
        // Remove tautan menggantung hasil restore: hanya tautan hilang.
        await files43.remove('menggantung.txt');
        // API: rename + delete (tong sampah) tautan lewat rute Berkas.
        fs.writeFileSync(path.join(rootDir, 'target43.txt'), 'target api');
        fs.symlinkSync(path.join(rootDir, 'target43.txt'), path.join(rootDir, 'tautan43.txt'));
        const apiRename = await req('POST', '/api/files/rename', { from: 'tautan43.txt', to: 'tautan43-baru.txt' });
        const apiDelete = await req('POST', '/api/files/delete', { path: 'tautan43-baru.txt' });
        const apiOk = apiRename.status === 200 && apiDelete.status === 200
          && fs.readFileSync(path.join(rootDir, 'target43.txt'), 'utf8') === 'target api'
          && !lexists43(path.join(rootDir, 'tautan43-baru.txt'));
        check('v0.34.0 temuan 43: rename/trash/remove/API mengoperasikan tautan, target + config utuh, restore tautan menggantung',
          renameOk && trashOk && restoreOk && apiOk && !lexists43(path.join(root43, 'menggantung.txt')),
          JSON.stringify({ renameOk, trashOk, restoreOk, apiOk, apiRename: apiRename.status, apiDelete: apiDelete.status }));
        const listed43 = await files43.list('');
        const linkEntry = listed43.entries.find((e) => e.name === 'tautan-baru.txt');
        check('v0.34.0 temuan 43: rename akar jail + config/data + menjadi akar/terlindungi ditolak, daftar menandai tautan',
          await rejects43(() => files43.rename('', 'akar-baru'))
          && await rejects43(() => files43.rename('target.txt', ''))
          && await rejects43(() => files43.rename('app/config', 'config-baru'))
          && await rejects43(() => files43.rename('app', 'app-baru'))
          && await rejects43(() => files43.rename('target.txt', 'app/config/target.txt'))
          && await rejects43(() => files43.remove('app/data'))
          && await rejects43(() => trash43.move(''))
          && !!linkEntry && linkEntry.symlink === true && linkEntry.type === 'file',
          JSON.stringify(linkEntry || {}));
      }
      const smokeSrc51 = fs.readFileSync(__filename, 'utf8');
      const fp1 = await freePort();
      const fp2 = await freePort();
      check('v0.34.0 temuan 51: port panel ephemeral, env terisolasi, stdout anak dikonsumsi, polling waitFor',
        PORT > 0 && BASE === 'http://127.0.0.1:' + PORT
        && fp1 > 0 && fp2 > 0
        && process.env.HOME === testHomeDir && process.env.KEINODE_TEST === '1'
        && typeof server._outputTail === 'function' && server._outputTail().includes('KeiNode jalan')
        && await waitFor(() => true, 1000, 10)
        && !smokeSrc51.includes('const PORT = 180' + '99')
        && !smokeSrc51.includes('PORT2 = 181' + '01'),
        'port=' + PORT + ' home=' + process.env.HOME);
    }

    // --- v0.34.1: perintah keinode di $PREFIX/bin (symlink installer) ---
    // Project disalin ke folder temp (tanpa config/data asli) supaya
    // start/stop lewat symlink tidak menyentuh instalasi pemilik.
    {
      const { spawnSync } = require('child_process');
      const { copyDirSync } = require('../lib/compat');
      const projBin = path.join(tmp, 'proj-bin');
      fs.mkdirSync(projBin, { recursive: true });
      for (const name of fs.readdirSync(path.join(__dirname, '..'))) {
        if (['.git', 'config', 'data', 'node_modules', 'audit-shots'].includes(name)) continue;
        copyDirSync(path.join(__dirname, '..', name), path.join(projBin, name));
      }
      const prefixBin = path.join(tmp, 'prefix-bin');
      fs.mkdirSync(path.join(prefixBin, 'bin'), { recursive: true });
      const homeBin = path.join(tmp, 'home-bin');
      fs.mkdirSync(homeBin, { recursive: true });
      const envBin = makeTestEnv({ PREFIX: prefixBin, HOME: homeBin });
      const runBin = (file, args, extraEnv) => spawnSync(file, args, {
        cwd: tmp, env: Object.assign({}, envBin, extraEnv || {}), encoding: 'utf8', timeout: 30000,
      });
      const linkBin = path.join(prefixBin, 'bin', 'keinode');
      const inst1 = runBin(path.join(projBin, 'install.sh'), []);
      const linkOk = (() => { try { return fs.readlinkSync(linkBin) === path.join(projBin, 'keinode'); } catch { return false; } })();
      const inst2 = runBin(path.join(projBin, 'install.sh'), []);
      const linkOk2 = (() => { try { return fs.readlinkSync(linkBin) === path.join(projBin, 'keinode'); } catch { return false; } })();
      // Berkas asing di $PREFIX/bin/keinode tidak boleh ditimpa.
      fs.unlinkSync(linkBin);
      fs.writeFileSync(linkBin, 'milik-orang\n');
      const inst3 = runBin(path.join(projBin, 'install.sh'), []);
      const foreignOk = fs.readFileSync(linkBin, 'utf8') === 'milik-orang\n'
        && ((inst3.stdout || '') + (inst3.stderr || '')).includes('tidak ditimpa');
      fs.unlinkSync(linkBin);
      const inst4 = runBin(path.join(projBin, 'install.sh'), []);
      check('v0.34.1 installer: symlink $PREFIX/bin/keinode dibuat + idempoten + berkas asing tidak ditimpa',
        inst1.status === 0 && linkOk && (inst1.stdout || '').includes('Perintah keinode terpasang')
        && (inst1.stdout || '').includes('keinode start')
        && inst2.status === 0 && linkOk2 && (inst2.stdout || '').includes('sudah terpasang')
        && foreignOk && inst4.status === 0
        && fs.readlinkSync(linkBin) === path.join(projBin, 'keinode'),
        JSON.stringify({ s1: inst1.status, s2: inst2.status, s3: inst3.status, linkOk, foreignOk }));

      // CLI lewat symlink dari cwd lain: start/status/stop port tes.
      const portBin = await freePort();
      const cliStart = runBin(linkBin, ['start'], { PORT: String(portBin) });
      const cliStatus = runBin(linkBin, ['status']);
      let httpBin = 0;
      try { httpBin = (await fetch('http://127.0.0.1:' + portBin + '/api/setup/status')).status; } catch { httpBin = 0; }
      const cliStop = runBin(linkBin, ['stop']);
      const cliStatus2 = runBin(linkBin, ['status']);
      check('v0.34.1 CLI symlink: keinode start/status/stop dari cwd lain, pidfile di folder project',
        cliStart.status === 0 && (cliStart.stdout || '').includes('jalan di background')
        && (cliStatus.stdout || '').includes('running') && httpBin === 200
        && cliStop.status === 0 && (cliStatus2.stdout || '').includes('stopped')
        && !fs.existsSync(path.join(prefixBin, 'bin', 'data')),
        JSON.stringify({ start: cliStart.stdout, status: cliStatus.stdout, httpBin, stop: cliStop.stdout }));

      // start.sh lewat symlink relatif juga menemukan folder project.
      const portStart = await freePort();
      const startLink = path.join(tmp, 'start-link.sh');
      try { fs.symlinkSync(path.relative(tmp, path.join(projBin, 'start.sh')), startLink); } catch { /* abaikan */ }
      const startChild = spawn(startLink, [], {
        cwd: tmp, env: Object.assign({}, envBin, { PORT: String(portStart) }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let startOut = '';
      startChild.stdout.on('data', (d) => { startOut += d; });
      startChild.stderr.on('data', (d) => { startOut += d; });
      const startUp = await waitFor(async () => {
        try { return (await fetch('http://127.0.0.1:' + portStart + '/api/setup/status')).status === 200; }
        catch { return false; }
      }, 10000, 200);
      startChild.kill('SIGTERM');
      await waitFor(() => startChild.exitCode !== null, 5000, 100);
      const readmeBin = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
      const docsBin = fs.readFileSync(path.join(__dirname, '..', 'docs', 'mulai-cepat.md'), 'utf8');
      const helpBin = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      check('v0.34.1 start.sh symlink relatif jalan + README/docs/Bantuan menyebut keinode dari mana saja + rm pelepas',
        startUp && startOut.includes('KeiNode: http://127.0.0.1:' + portStart)
        && readmeBin.includes('keinode start') && readmeBin.includes('rm $PREFIX/bin/keinode')
        && docsBin.includes('$PREFIX/bin/keinode') && docsBin.includes('rm $PREFIX/bin/keinode')
        && helpBin.includes('$PREFIX/bin/keinode')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1',
        startOut.slice(0, 200));

      // --- v0.34.2: keinode restart (berhenti -> tunggu -> nyala lagi) ---
      const portRestart = await freePort();
      const pidfileRestart = path.join(projBin, 'data', 'keinode.pid');
      const readPidRestart = () => { try { return fs.readFileSync(pidfileRestart, 'utf8').trim(); } catch { return ''; } };
      // Restart saat berhenti: langsung menyalakan, dikatakan terus terang.
      const restartStopped = runBin(linkBin, ['restart'], { PORT: String(portRestart) });
      const pidRestart1 = readPidRestart();
      let httpRestart1 = 0;
      try { httpRestart1 = (await fetch('http://127.0.0.1:' + portRestart + '/api/setup/status')).status; } catch { httpRestart1 = 0; }
      check('v0.34.2 restart saat berhenti: langsung menyalakan + HTTP 200',
        restartStopped.status === 0
        && (restartStopped.stdout || '').includes('belum jalan')
        && (restartStopped.stdout || '').includes('jalan di background')
        && pidRestart1 !== '' && httpRestart1 === 200
        && readmeBin.includes('keinode restart') && docsBin.includes('keinode restart')
        && helpBin.includes('keinode restart'),
        JSON.stringify({ out: restartStopped.stdout, pidRestart1, httpRestart1 }));

      // Restart saat jalan: pid berganti, server tetap menjawab.
      const restartRunning = runBin(linkBin, ['restart'], { PORT: String(portRestart) });
      const pidRestart2 = readPidRestart();
      let httpRestart2 = 0;
      try { httpRestart2 = (await fetch('http://127.0.0.1:' + portRestart + '/api/setup/status')).status; } catch { httpRestart2 = 0; }
      const restartStatus = runBin(linkBin, ['status']);
      const restartStop = runBin(linkBin, ['stop']);
      check('v0.34.2 restart saat jalan: pid berganti + HTTP 200 + status running',
        restartRunning.status === 0
        && (restartRunning.stdout || '').includes('menyalakan ulang')
        && (restartRunning.stdout || '').includes('jalan di background')
        && pidRestart2 !== '' && pidRestart2 !== pidRestart1
        && httpRestart2 === 200
        && (restartStatus.stdout || '').includes('running (pid ' + pidRestart2 + ')')
        && restartStop.status === 0,
        JSON.stringify({ out: restartRunning.stdout, pidRestart1, pidRestart2, httpRestart2 }));
    }


    // --- v0.35.0: Tunnel Pinggy (stub ssh palsu, tanpa jaringan) ---
    {
      const { createPinggy, parsePinggyAddress, validatePinggyPort } = require('../lib/pinggy');
      const { EventEmitter } = require('events');
      check('v0.35.0 pinggy: parser alamat HTTP/TCP + ANSI, host server bukan alamat publik',
        parsePinggyAddress('\x1b[32mhttps://abc-123.pinggy.link\x1b[0m', 'http') === 'https://abc-123.pinggy.link'
        && parsePinggyAddress('Forwarding TCP connections from tcp://xyz789.pinggy.online:45678', 'tcp') === 'xyz789.pinggy.online:45678'
        && parsePinggyAddress('\x1b[1mxyz789.pinggy.online:45678\x1b[0m', 'tcp') === 'xyz789.pinggy.online:45678'
        && parsePinggyAddress('connecting to free.pinggy.io:443', 'tcp') === null
        && parsePinggyAddress('tidak ada alamat di sini', 'http') === null);
      let dbBlocked = false;
      try { validatePinggyPort(3306); } catch (e) { dbBlocked = e.statusCode === 400 && /dicadangkan|diblokir/.test(e.message); }
      let pgBlocked = false;
      try { validatePinggyPort(5432); } catch (e) { pgBlocked = e.statusCode === 400; }
      check('v0.35.0 pinggy: port database diblokir, panel/SSH sah, port rusak ditolak',
        dbBlocked && pgBlocked && validatePinggyPort(8080) === 8080 && validatePinggyPort(8022) === 8022
        && (() => { try { validatePinggyPort(0); return false; } catch (e) { return e.statusCode === 400; } })()
        && (() => { try { validatePinggyPort('abc'); return false; } catch (e) { return e.statusCode === 400; } })());

      function fakeSshChild() {
        const c = new EventEmitter();
        c.stdout = new EventEmitter();
        c.stderr = new EventEmitter();
        c.pid = 999999;
        c.killedWith = null;
        c.kill = (sig) => { c.killedWith = sig; setImmediate(() => c.emit('exit', null, sig)); return true; };
        return c;
      }
      let sshArgs = null;
      let sshChild = null;
      const pg = createPinggy({
        panelPort: 8080, getSshPort: () => 8022,
        detectImpl: () => ({ installed: true, version: 'OpenSSH_9.9' }),
        spawnImpl: (bin, args) => { sshArgs = args; sshChild = fakeSshChild(); return sshChild; },
      });
      const pgStart = pg.start({ mode: 'tcp', port: 8022 });
      sshChild.stderr.emit('data', Buffer.from('\x1b[32mForwarding TCP connections from tcp://demo-abc.pinggy.online:45678\x1b[0m\n'));
      const pgOnline = pg.getStatus();
      check('v0.35.0 pinggy: start TCP argv ssh persis + alamat ter-parse + kedaluwarsa ±60 mnt',
        pgStart.ok === true
        && JSON.stringify(sshArgs) === JSON.stringify(['-F', '/dev/null', '-p', '443', '-o', 'BatchMode=yes', '-o', 'PubkeyAuthentication=no', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'ForwardAgent=no', '-o', 'ConnectTimeout=15', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', '-R0:localhost:8022', 'tcp@free.pinggy.io'])
        && pgOnline.status === 'online' && pgOnline.address === 'demo-abc.pinggy.online:45678'
        && pgOnline.expiresAt - pgOnline.startedAt === 3600000 && pgOnline.ttlMinutes === 60,
        JSON.stringify({ sshArgs, pgOnline }).slice(0, 300));
      pg.stop();
      await sleep(50);
      check('v0.35.0 pinggy: stop membunuh proses + status stopped + alamat bersih',
        sshChild.killedWith === 'SIGTERM' && pg.getStatus().status === 'stopped' && pg.getStatus().address === null);

      let httpArgs = null;
      let httpChild = null;
      const pgHttp = createPinggy({
        detectImpl: () => ({ installed: true, version: 'OpenSSH_9.9' }),
        spawnImpl: (bin, args) => { httpArgs = args; httpChild = fakeSshChild(); return httpChild; },
      });
      pgHttp.start({ mode: 'http', port: 8080 });
      httpChild.stdout.emit('data', Buffer.from('https://demo-abc.pinggy.link\n'));
      check('v0.35.0 pinggy: mode HTTP memakai qr@free.pinggy.io + URL https ter-parse',
        httpArgs[httpArgs.length - 1] === 'qr@free.pinggy.io'
        && httpArgs.includes('-R0:localhost:8080')
        && pgHttp.getStatus().status === 'online'
        && pgHttp.getStatus().url === 'https://demo-abc.pinggy.link');
      pgHttp.stop();
      await sleep(50);

      // Kedaluwarsa: ttl kecil, putus sesudah online = expired, bukan error.
      let expChild = null;
      const pgExp = createPinggy({
        ttlMs: 1000,
        detectImpl: () => ({ installed: true, version: 'OpenSSH_9.9' }),
        spawnImpl: () => { expChild = fakeSshChild(); return expChild; },
      });
      pgExp.start({ mode: 'tcp', port: 8022 });
      expChild.stderr.emit('data', Buffer.from('demo-abc.pinggy.online:45678\n'));
      expChild.emit('exit', 0, null);
      check('v0.35.0 pinggy: putus di batas gratis = Kedaluwarsa jujur, alamat lama mati',
        pgExp.getStatus().status === 'expired' && pgExp.getStatus().address === null);

      const pgMissing = createPinggy({ detectImpl: () => ({ installed: false, version: null }) });
      const pgMissingStart = pgMissing.start({ mode: 'tcp', port: 8022 });
      check('v0.35.0 pinggy: ssh belum terpasang dinyatakan + perintah pkg install openssh',
        pgMissingStart.ok === false && pgMissingStart.error === 'ssh-not-installed'
        && /pkg install openssh/.test(pgMissingStart.message));

      const { requiredPermission } = require('../lib/permissions');
      const noAuthPinggy = await fetch(BASE + '/api/pinggy');
      r = await req('GET', '/api/pinggy');
      const pgDbRoute = await req('POST', '/api/pinggy/start', { mode: 'tcp', port: 3306 });
      const pgBadMode = await req('POST', '/api/pinggy/start', { mode: 'udp', port: 8022 });
      check('v0.35.0 pinggy: rute khusus pemilik + tanpa auth 401 + port database/mode rusak 400',
        requiredPermission('GET', '/api/pinggy') === 'owner'
        && requiredPermission('POST', '/api/pinggy/start') === 'owner'
        && noAuthPinggy.status === 401
        && r.status === 200 && typeof r.data.installed === 'boolean' && 'address' in r.data && Array.isArray(r.data.logs)
        && pgDbRoute.status === 400 && pgBadMode.status === 400,
        JSON.stringify({ noAuth: noAuthPinggy.status, db: pgDbRoute.status, mode: pgBadMode.status }));

      const htmlPg = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const appPg = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mockPg = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.35.0 pinggy: kartu + preset + panduan + bantuan + demo + versi',
        htmlPg.includes('Tunnel Pinggy (Gratis, ±60 Menit)') && htmlPg.includes('id="pinggyStart"')
        && htmlPg.includes('id="pinggyPresetSsh"') && htmlPg.includes('pkg install openssh')
        && appPg.includes("'pinggy': { title: 'Tunnel Pinggy'")
        && appPg.includes('ssh -p 443 -R0:localhost:<port> tcp@free.pinggy.io')
        && htmlPg.includes('Tunnel Pinggy</strong> membuka layanan lokal')
        && mockPg.includes("'/api/pinggy'") && mockPg.includes("path === '/api/pinggy/start'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');

      // v0.35.1: bukti HP pemilik — alamat gratis asli berdomain
      // *.run.pinggy-free.link, parser lama macet "Memulai...".
      check('v0.35.1 pinggy: parser domain pinggy-free.link + baris asli screenshot',
        parsePinggyAddress('tcp://mywyn-103-81-110-114.run.pinggy-free.link:12345', 'tcp') === 'mywyn-103-81-110-114.run.pinggy-free.link:12345'
        && parsePinggyAddress('https://mywyn-103-81-110-114.run.pinggy-free.link', 'http') === 'https://mywyn-103-81-110-114.run.pinggy-free.link'
        && parsePinggyAddress('Allocated port 9 for remote forward to localhost:8022', 'tcp') === null
        && parsePinggyAddress('You are not authenticated.', 'tcp') === null
        && parsePinggyAddress('Your tunnel will expire in 60 minutes. Upgrade to Pinggy Pro', 'tcp') === null
        && parsePinggyAddress('connecting to free.pinggy.io:443', 'tcp') === null);
      let realChild = null;
      const pgReal = createPinggy({
        detectImpl: () => ({ installed: true, version: 'OpenSSH_8.1p1' }),
        spawnImpl: () => { realChild = fakeSshChild(); return realChild; },
      });
      pgReal.start({ mode: 'tcp', port: 8022 });
      realChild.stderr.emit('data', Buffer.from([
        'Pseudo-terminal will not be allocated because stdin is not a terminal.',
        'Warning: Permanently added the RSA host key for [free.pinggy.io]:443 to the list of known hosts.',
        'Allocated port 9 for remote forward to localhost:8022',
        'You are not authenticated.',
        'Your tunnel will expire in 60 minutes. Upgrade to Pinggy Pro to get unlimited tunnels.',
        'tcp://mywyn-103-81-110-114.run.pinggy-free.link:12345',
        '',
      ].join('\n')));
      const cssPg = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.35.1 pinggy: status jadi online dari output asli + log membungkus baris panjang',
        pgReal.getStatus().status === 'online'
        && pgReal.getStatus().address === 'mywyn-103-81-110-114.run.pinggy-free.link:12345'
        && /#pinggyLogs\{[^}]*white-space:pre-wrap[^}]*word-break:break-all/.test(cssPg),
        JSON.stringify(pgReal.getStatus()).slice(0, 300));
      pgReal.stop();
      await sleep(50);

      // v0.35.2: bukti HP pemilik mode HTTP — baris upsell memuat
      // dashboard.pinggy.io sebelum alamat tunnel asli, dan Pinggy
      // mencetak dua alias tunnel. Dashboard tidak boleh tertangkap,
      // alias pertama yang sah dipertahankan (tidak berganti).
      check('v0.35.2 pinggy: dashboard/pemasaran ditolak, free.pinggy.net diterima, host tunnel diutamakan',
        parsePinggyAddress('Your tunnel will expire in 60 minutes. Upgrade to Pinggy Pro to get unrestricted tunnels. https://dashboard.pinggy.io', 'http') === null
        && parsePinggyAddress('https://www.pinggy.io https://docs.pinggy.io', 'http') === null
        && parsePinggyAddress('https://nsqer-103-81-110-114.free.pinggy.net', 'http') === 'https://nsqer-103-81-110-114.free.pinggy.net'
        && parsePinggyAddress('https://dashboard.pinggy.io https://bjxow-103-81-110-114.run.pinggy-free.link https://nsqer-103-81-110-114.free.pinggy.net', 'http') === 'https://bjxow-103-81-110-114.run.pinggy-free.link');
      let httpRealChild = null;
      const pgHttpReal = createPinggy({
        detectImpl: () => ({ installed: true, version: 'OpenSSH_8.1p1' }),
        spawnImpl: () => { httpRealChild = fakeSshChild(); return httpRealChild; },
      });
      pgHttpReal.start({ mode: 'http', port: 8080 });
      httpRealChild.stderr.emit('data', Buffer.from([
        'Pseudo-terminal will not be allocated because stdin is not a terminal.',
        'Allocated port 6 for remote forward to localhost:8080',
        'You are not authenticated.',
        'Your tunnel will expire in 60 minutes. Upgrade to Pinggy Pro to get unrestricted tunnels. https://dashboard.pinggy.io',
        'https://bjxow-103-81-110-114.run.pinggy-free.link',
        'https://nsqer-103-81-110-114.free.pinggy.net',
        '',
      ].join('\n')));
      check('v0.35.2 pinggy: urutan log HTTP asli -> alamat run.pinggy-free.link stabil, bukan dashboard/alias kedua',
        pgHttpReal.getStatus().status === 'online'
        && pgHttpReal.getStatus().address === 'https://bjxow-103-81-110-114.run.pinggy-free.link'
        && pgHttpReal.getStatus().url === 'https://bjxow-103-81-110-114.run.pinggy-free.link',
        JSON.stringify(pgHttpReal.getStatus()).slice(0, 300));
      pgHttpReal.stop();
      await sleep(50);
      check('v0.35.2 pinggy: petunjuk Menyambung berubah saat online, tidak tertinggal di kartu Berjalan',
        appPg.includes("pinggyMsg.textContent.indexOf('Menyambung ke Pinggy') === 0")
        && appPg.includes("s.status === 'online'")
        && appPg.includes('Tunnel Pinggy berjalan — alamat publik di atas siap dipakai.'));
    }


    // --- v0.36.0: Tema Kaca (tema ketiga, wallpaper, gauge) ---
    {
      const html360 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app360 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css360 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.36.0 tema: tiga pilihan Klasik Terang/Gelap/Kaca, migrasi nilai lama, header berputar, tersimpan',
        html360.includes('data-theme-choice="light"') && html360.includes('Klasik Terang')
        && html360.includes('data-theme-choice="dark"') && html360.includes('Klasik Gelap')
        && html360.includes('data-theme-choice="glass"')
        && html360.includes("['dark','light','glass','win11','win7','winxp','win95','macos']")
        && app360.includes("const THEME_ORDER = ['light', 'dark', 'glass', 'win11', 'win7', 'winxp', 'win95', 'macos']")
        && app360.includes("localStorage.setItem('keinode-theme', next)")
        && app360.includes("localStorage.setItem('keinode-glass', JSON.stringify(glassCfg))"));
      check('v0.36.0 kaca: enam preset gradasi + unggah 1600px + slider kegelapan/opasitas/blur',
        ['Pegunungan', 'Tengah Malam', 'Aurora', 'Senja', 'Hutan', 'Grafit'].every((n) => app360.includes("name: '" + n + "'"))
        && app360.includes('1600 / Math.max(img.naturalWidth, img.naturalHeight)')
        && html360.includes('id="glassDim"') && html360.includes('id="glassCardOpacity"') && html360.includes('id="glassBlur"')
        && html360.includes('id="wallpaperFile"') && html360.includes('accept="image/jpeg,image/png,image/webp"')
        && css360.includes('body.glass-wallpaper::before') && css360.includes('body.glass-blur::before'));
      check('v0.36.0 dashboard kaca: jam + sapaan pagi/siang/sore/malam + gauge CPU/RAM (kini widget v0.44.2)',
        html360.includes('id="widgetGrid"') && html360.includes('id="widgetEditBtn"')
        && ['Selamat pagi', 'Selamat siang', 'Selamat sore', 'Selamat malam'].every((n) => app360.includes(n))
        && app360.includes("widgetGauge(s ? s.cpu.usagePercent : null, 'CPU')")
        && app360.includes("widgetGauge(s ? s.memory.usedPercent : null, 'RAM')")
        && css360.includes('.widget-grid{display:grid'));
      check('v0.36.0 klasik utuh: neobrutalism krem/tinta/bayangan keras tetap, kaca terpisah data-theme glass',
        css360.includes('--bg:#FFF6E9; --ink:#16130e; --card:#fffdf7; --yellow:#FFC900; --pink:#FF90E8')
        && css360.includes('--sh-lg:5px 5px 0 var(--shadow-color)')
        && css360.includes('.card{background:var(--card);border:2px solid var(--ink);box-shadow:var(--sh-lg)')
        && css360.includes('[data-theme="glass"] .card,')
        && css360.includes('backdrop-filter:blur(var(--glass-card-blur,18px)) saturate(var(--glass-card-saturate,1.5))')
        && css360.includes('@media (prefers-reduced-motion: reduce)'));
      // Wallpaper: tanpa masuk 401, mime/magic salah 400, raksasa 413.
      const wpNoAuth = await fetch(BASE + '/api/wallpaper');
      const wpBadMime = await fetch(BASE + '/api/wallpaper', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'text/plain' }, body: 'bukan gambar' });
      const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      const wpMismatch = await fetch(BASE + '/api/wallpaper', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: pngHead });
      const wpHuge = await fetch(BASE + '/api/wallpaper', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: Buffer.alloc(5 * 1024 * 1024 + 1) });
      check('v0.36.0 wallpaper: tanpa masuk 401, mime/magic tidak cocok 400, di atas 5 MB 413',
        wpNoAuth.status === 401 && wpBadMime.status === 400 && wpMismatch.status === 400 && wpHuge.status === 413,
        [wpNoAuth.status, wpBadMime.status, wpMismatch.status, wpHuge.status].join(','));
      const wpSave = await fetch(BASE + '/api/wallpaper', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: pngHead });
      const wpSaveData = await wpSave.json().catch(() => ({}));
      const wpImg = await fetch(BASE + '/api/wallpaper/image', { headers: { Cookie: cookie } });
      const wpImgNoAuth = await fetch(BASE + '/api/wallpaper/image');
      check('v0.36.0 wallpaper: unggah PNG sah tersimpan + disajikan terautentikasi, tanpa masuk ditolak',
        wpSave.status === 200 && wpSaveData.has === true && wpSaveData.ext === 'png'
        && wpImg.status === 200 && (wpImg.headers.get('content-type') || '').includes('image/png')
        && wpImgNoAuth.status === 401,
        JSON.stringify(wpSaveData).slice(0, 200));
      const wpDel = await req('DELETE', '/api/wallpaper');
      const wpAfter = await req('GET', '/api/wallpaper');
      const wpImgGone = await fetch(BASE + '/api/wallpaper/image', { headers: { Cookie: cookie } });
      check('v0.36.0 wallpaper: hapus bersih, info has=false, gambar 404 sesudahnya',
        wpDel.status === 200 && wpAfter.data.has === false && wpImgGone.status === 404);
      const mock360 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.36.0 panduan tema + Bantuan + demo wallpaper + versi',
        app360.includes("'tema': { title: 'Tema', help: 'Pengaturan'")
        && html360.includes('data-guide="tema"')
        && html360.includes('<strong>Tema:</strong>')
        && mock360.includes("'/api/wallpaper': function () { return wallpaperState; }")
        && mock360.includes("u.pathname === '/api/wallpaper'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.36.1: transparansi Kaca terasa (rentang 5-95, permukaan turunan) ---
    {
      const html361 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app361 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css361 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.36.1 kaca: slider opasitas 5-95 + clamp 5 + bawaan 55, kegelapan 0-85, label persen sinkron',
        html361.includes('id="glassCardOpacity" type="range" min="5" max="95"')
        && html361.includes('id="glassDim" type="range" min="0" max="85"')
        && app361.includes('cardOpacity: 55')
        && app361.includes('Math.min(95, Math.max(5, Math.round(Number(glassCfg.cardOpacity))))')
        && app361.includes('Math.min(95, Math.max(5, Number(glassCfg.cardOpacity) || 55)) / 100')
        && !app361.includes('Math.max(35,')
        && app361.includes("opVal.textContent = glassCfg.cardOpacity + '%'")
        && app361.includes("dimVal.textContent = glassCfg.dim + '%'"));
      check('v0.36.1 kaca: dock/input/kode/tombol turunan alpha slider, tanpa transisi mengejar, versi',
        app361.includes("'--glass-nav-alpha'") && app361.includes("'--glass-input-alpha'") && app361.includes("'--glass-code-alpha'")
        && css361.includes('--nav-bg:rgba(20,24,31,var(--glass-nav-alpha,.65))')
        && css361.includes('--input-bg:rgba(13,16,21,var(--glass-input-alpha,.75))')
        && css361.includes('background:rgba(10,13,18,var(--glass-code-alpha,.75))')
        && css361.includes('calc(.04 + var(--glass-card-alpha,.55) * .12)')
        && !css361.includes('--nav-bg:rgba(20,24,31,.66)')
        && !css361.includes('rgba(10,13,18,.82)')
        && css361.includes('[data-theme="glass"] .card,[data-theme="glass"] .btn')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.36.2: blur kartu Kaca bisa diatur (0px = tajam menembus) ---
    {
      const html362 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app362 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css362 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.36.2 kaca: slider Kekuatan blur kartu 0-30px + bawaan 18 + clamp + label px, toggle Blur wallpaper terpisah',
        html362.includes('Kekuatan blur kartu') && html362.includes('id="glassCardBlur" type="range" min="0" max="30"')
        && html362.includes('id="glassCardBlurVal"') && html362.includes('id="glassBlur"> Blur wallpaper')
        && !html362.includes('Blur latar')
        && app362.includes('cardBlur: 18')
        && app362.includes('Math.min(30, Math.max(0, Math.round(Number(glassCfg.cardBlur))))')
        && app362.includes("cbVal.textContent = glassCfg.cardBlur + 'px'")
        && app362.includes("bindGlassSlider('glassCardBlur', 'cardBlur')"));
      check('v0.36.2 kaca: backdrop-filter var blur+saturasi, saturasi mati di 0px, pra-paint, panduan, versi',
        css362.includes('backdrop-filter:blur(var(--glass-card-blur,18px)) saturate(var(--glass-card-saturate,1.5))')
        && !css362.includes('backdrop-filter:blur(18px)') && !css362.includes('backdrop-filter:blur(20px)')
        && app362.includes("root.style.setProperty('--glass-card-blur', cardBlur + 'px')")
        && app362.includes("root.style.setProperty('--glass-card-saturate', cardBlur > 0 ? '1.5' : '1')")
        && html362.includes("setProperty('--glass-card-blur', blurV + 'px')")
        && app362.includes('Kekuatan blur kartu mengatur buramnya kaca kartu: 0px')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.36.3: terminal tembus Kaca + widget Dashboard ---
    {
      const html363 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app363 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css363 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.36.3 terminal: allowTransparency + alpha slider lantai 65% plafon 92% + live semua tab, Klasik pekat',
        app363.includes('allowTransparency: true')
        && app363.includes('Math.min(0.92, Math.max(0.65, (Number(glassCfg.cardOpacity) || 55) / 100))')
        && app363.includes('background: `rgba(10,13,18,${glassTermAlpha()})`')
        && app363.includes("background: '#16130e'")
        && app363.includes('termThemeTargets.add(tab.term)')
        && app363.includes('term.options.theme = theme')
        && css363.includes('[data-theme="glass"] .term-screen{')
        && css363.includes('.xterm-viewport,[data-theme="glass"] .term-screen .xterm-screen{background:transparent !important}')
        && html363.includes("setProperty('--glass-term-alpha'"));
      check('v0.36.3 widget: gauge Penyimpanan/Baterai + Jaringan/Uptime/Suhu/Beban, data tidak tersedia —',
        ['disk', 'battery', 'network', 'uptime', 'temp', 'load'].every((id) => app363.includes("id: '" + id + "'"))
        && app363.includes("widgetGauge(s && s.disk ? s.disk.usedPercent : null, 'DISK')")
        && app363.includes("widgetGauge(b ? b.percentage : null, 'BATERAI', true)")
        && app363.includes("b && b.temperature != null ? b.temperature + '°C' : '—'")
        && css363.includes('.widget-grid{display:grid'));
      check('v0.36.3 panduan tema terminal/widget + demo + versi',
        app363.includes('Layar Terminal dan editor ikut tembus pandang di keempat tema itu')
        && app363.includes('gauge CPU/RAM/Penyimpanan/Baterai')
        && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8').includes("var VERSION = '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.37.1: halaman masuk (jam/status/wallpaper opt-in/mata) ---
    {
      // Status publik tanpa login: bentuk minimal, tanpa IP/SSID/proses.
      const pubStatus = await fetch(BASE + '/api/public/status');
      const pubData = await pubStatus.json().catch(() => ({}));
      const pubKeys = Object.keys(pubData).sort().join(',');
      check('v0.37.1 status publik: berjalan+hostname+uptime+baterai saja, tanpa IP/SSID/proses/akun',
        pubStatus.status === 200 && pubData.running === true
        && typeof pubData.hostname === 'string' && pubData.hostname.length > 0
        && Number.isFinite(pubData.uptimeSeconds) && pubData.uptimeSeconds >= 0
        && (pubData.battery === null
          || (Number.isFinite(pubData.battery.percent) && typeof pubData.battery.charging === 'boolean'))
        && pubData.loginWallpaper === false
        && pubKeys === 'battery,hostname,loginWallpaper,running,uptimeSeconds'
        && !JSON.stringify(pubData).includes('192.168') && !('network' in pubData) && !('username' in pubData),
        JSON.stringify(pubData).slice(0, 200));
      // Opt-in wallpaper: bawaan mati -> publik 404 walau gambar ada;
      // pemilik menyalakan -> 200; mematikan -> 404 lagi.
      const pngHead370 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      const wpSave370 = await fetch(BASE + '/api/wallpaper', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: pngHead370 });
      const wpSave370Data = await wpSave370.json().catch(() => ({}));
      const pubWpOff = await fetch(BASE + '/api/public/wallpaper');
      const wpToggleNoAuth = await fetch(BASE + '/api/wallpaper/login-visibility', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
      const wpOn = await req('POST', '/api/wallpaper/login-visibility', { enabled: true });
      const pubWpOn = await fetch(BASE + '/api/public/wallpaper');
      const pubStatusOn = await (await fetch(BASE + '/api/public/status')).json().catch(() => ({}));
      const wpOff = await req('POST', '/api/wallpaper/login-visibility', { enabled: false });
      const pubWpOffAgain = await fetch(BASE + '/api/public/wallpaper');
      const wpBadToggle = await req('POST', '/api/wallpaper/login-visibility', { enabled: 'ya' });
      await req('DELETE', '/api/wallpaper');
      check('v0.37.1 wallpaper masuk: opt-in bawaan mati 404, pemilik nyalakan 200, matikan 404, tanpa masuk ditolak',
        wpSave370.status === 200 && wpSave370Data.loginVisible === false
        && pubWpOff.status === 404 && wpToggleNoAuth.status === 401
        && wpOn.status === 200 && wpOn.data.loginVisible === true
        && pubWpOn.status === 200 && (pubWpOn.headers.get('content-type') || '').includes('image/png')
        && pubStatusOn.loginWallpaper === true
        && wpOff.status === 200 && wpOff.data.loginVisible === false
        && pubWpOffAgain.status === 404 && wpBadToggle.status === 400,
        [pubWpOff.status, wpToggleNoAuth.status, pubWpOn.status, pubWpOffAgain.status, wpBadToggle.status].join(','));
      const html370 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app370 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css370 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.37.1 halaman masuk: logo/perangkat/jam/sapaan/status + mata/Caps Lock/ingat pengguna/animasi/goyang',
        html370.includes('id="authDevice"') && html370.includes('id="authGreeting"')
        && html370.includes('id="authTime"') && html370.includes('id="authStatusText"')
        && html370.includes('id="authPassToggle"') && html370.includes('data-fa="eye"')
        && html370.includes('id="authCaps"') && html370.includes('Caps Lock menyala')
        && html370.includes('id="wallpaperLoginVisible"')
        && html370.includes('Tampilkan wallpaper di halaman masuk')
        && app370.includes("api('/api/public/status')")
        && app370.includes("localStorage.setItem('keinode-username', body.username)")
        && app370.includes("localStorage.getItem('keinode-username')")
        && !app370.includes("localStorage.setItem('keinode-password'")
        && app370.includes("e.getModifierState('CapsLock')")
        && app370.includes("pass.type = show ? 'text' : 'password'")
        && app370.includes('shakeAuthCard()')
        && app370.includes("api('/api/wallpaper/login-visibility'")
        && css370.includes('@keyframes authIn') && css370.includes('@keyframes authShake')
        && css370.includes('.auth-eye{flex:0 0 auto;width:44px;height:44px')
        && css370.includes('body.login-wallpaper::before')
        && css370.includes('[data-theme="glass"] .auth-status{'));
      check('v0.37.1 panduan/Bantuan/demo halaman masuk + versi',
        app370.includes("'Halaman masuk ikut berdandan'")
        && app370.includes('Tampilkan wallpaper di halaman masuk membuat wallpaper sendiri')
        && html370.includes('Halaman masuk menampilkan logo, nama perangkat, jam, sapaan')
        && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8').includes("'/api/public/status'")
        && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8').includes("'/api/wallpaper/login-visibility'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.37.1: logo header tidak dobel di layar masuk + terminal terbaca ---
    {
      const html371 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app371 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css371 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      check('v0.37.1 logo: header disembunyikan di layar masuk/setup, logo hero + tombol tema tetap, kembali sesudah masuk',
        css371.includes('body.auth-screen .topbar .logo{display:none}')
        && app371.includes("document.body.classList.add('auth-screen')")
        && app371.includes("document.body.classList.remove('auth-screen')")
        && html371.includes('class="auth-logo"')
        && html371.includes('id="themeToggle"'));
      check('v0.37.1 terminal Kaca: lantai alpha 65% + foreground putih, tetap tembus, versi',
        app371.includes('Math.max(0.65, (Number(glassCfg.cardOpacity) || 55) / 100)')
        && !app371.includes('Math.max(0.25, (Number(glassCfg.cardOpacity)')
        && html371.includes('Math.max(0.65, opV / 100)')
        && app371.includes("foreground: '#ffffff'")
        && css371.includes('brightness(.55)')
        && css371.includes('background:rgba(10,13,18,var(--glass-term-alpha,.65))')
        && app371.includes('allowTransparency: true')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }


    // --- v0.38.0: perbaikan audit tamu langsung (temuan 1-8) ---
    {
      const req38 = async (cookieValue, method, pth, body) => {
        const res = await fetch(BASE + pth, {
          method,
          headers: { 'Content-Type': 'application/json', ...(cookieValue ? { Cookie: cookieValue } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        let data = {};
        try { data = JSON.parse(text); } catch { /* zip/teks */ }
        return { status: res.status, data, text, setCookie: (res.headers.get('set-cookie') || '').split(';')[0] };
      };
      fs.mkdirSync(path.join(rootDir, '.ssh'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, '.ssh', 'id_audit'), 'kunci-rahasia-audit');
      fs.writeFileSync(path.join(rootDir, '.bash_history'), 'perintah-rahasia-audit');
      fs.writeFileSync(path.join(rootDir, '.env'), 'TOKEN=rahasia-audit');
      fs.writeFileSync(path.join(rootDir, 'biasa-audit.txt'), 'isi biasa');
      try { fs.symlinkSync('.ssh', path.join(rootDir, 'tautan-audit')); } catch { /* sudah ada */ }
      await req('POST', '/api/settings/users', {
        username: 'audit-tamu', password: 'password-audit',
        permissions: { dashboard: true, filesWrite: true, serversView: true },
      });
      const login38 = await req38('', 'POST', '/api/login', { username: 'audit-tamu', password: 'password-audit' });
      const c38 = login38.setCookie;
      const list38 = await req38(c38, 'GET', '/api/files?path=');
      const names38 = (list38.data.entries || []).map((e) => e.name);
      const read38 = await req38(c38, 'GET', '/api/files/read?path=' + encodeURIComponent('.ssh/id_audit'));
      const readLink38 = await req38(c38, 'GET', '/api/files/read?path=' + encodeURIComponent('tautan-audit/id_audit'));
      const write38 = await req38(c38, 'POST', '/api/files/write', { path: '.env', content: 'x' });
      const create38 = await req38(c38, 'POST', '/api/files/create', { path: '.config-baru' });
      const del38 = await req38(c38, 'POST', '/api/files/delete', { path: '.bash_history' });
      const search38 = await req38(c38, 'GET', '/api/files/search?q=audit&path=');
      const grep38 = await req38(c38, 'GET', '/api/files/search-content?q=rahasia-audit&path=');
      const dl38 = await req38(c38, 'GET', '/api/files/download?path=' + encodeURIComponent('.bash_history'));
      const zip38 = await req38(c38, 'GET', '/api/files/zip?path=');
      const share38 = await req38(c38, 'POST', '/api/shares', { path: '.bash_history' });
      const normal38 = await req38(c38, 'GET', '/api/files/read?path=biasa-audit.txt');
      const ownerList38 = await req('GET', '/api/files?path=');
      const ownerNames38 = (ownerList38.data.entries || []).map((e) => e.name);
      check('v0.38.0 berkas titik: tamu filesWrite tidak melihat/membaca/menulis/menghapus/mencari/mengunduh .ssh/.env/riwayat (termasuk lewat tautan), ZIP bersih, share 403, berkas biasa tetap bisa, pemilik tetap melihat',
        login38.status === 200 && list38.status === 200
        && !names38.some((n) => n.startsWith('.')) && !names38.includes('tautan-audit')
        && names38.includes('biasa-audit.txt')
        && read38.status === 403 && readLink38.status === 403
        && write38.status === 403 && create38.status === 403 && del38.status === 403
        && !(search38.data.results || []).some((x) => x.path.startsWith('.'))
        && !(grep38.data.matches || []).length
        && dl38.status === 403 && !zip38.text.includes('kunci-rahasia-audit') && !zip38.text.includes('.bash_history')
        && share38.status === 403
        && normal38.status === 200 && normal38.data.content === 'isi biasa'
        && ownerNames38.includes('.ssh') && ownerNames38.includes('.bash_history'),
        JSON.stringify({ names38, read38: read38.status, write38: write38.status, del38: del38.status, dl38: dl38.status }));

      const html38 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const app38 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css38 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const mock38 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.38.0 navigasi: pindah view reset scroll ke atas, ruang bawah dock dicadangkan, spinner muat awal',
        app38.includes('window.scrollTo(0, 0)')
        && css38.includes('scroll-padding-bottom:calc(132px + env(safe-area-inset-bottom))')
        && css38.includes('body{padding-bottom:calc(132px + env(safe-area-inset-bottom))}')
        && html38.includes('id="bootView"') && html38.includes('Memuat KeiNode')
        && css38.includes('.boot-spinner') && app38.includes("hideBoot()"));
      check('v0.38.0 teks sadar peran: deskripsi Dashboard/Berkas/Panel + catatan konsol tamu tanpa janji khusus pemilik',
        app38.includes('function applyRoleCopy()')
        && app38.includes("set('dashboardDesc', 'Status perangkat dan riwayat pemakaian.')")
        && app38.includes('Berkas titik sensitif disembunyikan untuk akun terbatas')
        && app38.includes("'Lihat server dan konsol log.'")
        && app38.includes('Akun terbatas hanya dapat membaca log konsol ini')
        && html38.includes('id="dashboardDesc"') && html38.includes('id="processesDesc"'));
      check('v0.38.0 grafik riwayat: skala tetap 0-100, grid berlabel, sumbu waktu, celah dijelaskan',
        app38.includes('Skala TETAP 0-100%')
        && app38.includes('[0, 50, 100].map')
        && app38.includes('sampel tidak terbaca (celah garis)')
        && html38.includes('id="histCpuStart"') && html38.includes('skala 0–100%')
        && html38.includes('bukan nilai nol'));
      check('v0.38.0 konsol + Bantuan: konsol tergulir terlihat dan terfokus, bagian khusus pemilik ditandai',
        app38.includes("$('logCard').scrollIntoView({ behavior: 'smooth', block: 'start' })")
        && app38.includes("$('logTitle').focus({ preventScroll: true })")
        && html38.includes('id="logTitle" tabindex="-1"')
        && html38.includes('data-help-owner="full"') && html38.includes('data-help-owner="partial"')
        && html38.includes('id="helpLimitedNote"')
        && app38.includes("'Khusus pemilik'") && app38.includes("'Sebagian khusus pemilik'"));
      check('v0.38.0 toolbar Berkas: lokasi, grid aksi sama lebar, pencarian segmented, Daftar/Galeri segmented',
        html38.includes('class="files-toolbar"') && html38.includes('class="files-location"')
        && html38.includes('class="files-actions"') && html38.includes('class="files-search"')
        && html38.includes('class="segmented" role="group" aria-label="Mode pencarian"')
        && html38.includes('aria-label="Mode tampilan berkas"')
        && css38.includes('.files-actions{display:grid;grid-template-columns:1fr 1fr')
        && css38.includes('.segmented{display:flex')
        && !html38.includes('Galeri menampilkan foto') && !html38.includes('filesGalleryNote')
        && app38.includes('termux-setup-storage') && html38.includes('Galeri kosong.'));
      // Galeri video: seed folder Kamera di dalam root tes.
      const camDir = path.join(rootDir, 'storage', 'shared', 'DCIM', 'Camera');
      fs.mkdirSync(camDir, { recursive: true });
      fs.writeFileSync(path.join(camDir, 'VID_uji.mp4'), Buffer.alloc(4096, 7));
      fs.writeFileSync(path.join(camDir, 'IMG_uji.jpg'), Buffer.alloc(1024, 3));
      const gal38 = await req('GET', '/api/gallery?root=0');
      const vidItem38 = (gal38.data.items || []).find((x) => x.name === 'VID_uji.mp4');
      const rangeRes38 = await fetch(BASE + '/api/gallery/view?root=0&path=VID_uji.mp4', {
        headers: { Cookie: cookie, Range: 'bytes=100-199' },
      });
      const rangeBuf38 = Buffer.from(await rangeRes38.arrayBuffer());
      const galGuest38 = await req38(c38, 'GET', '/api/gallery?root=0');
      check('v0.38.0 galeri video: mp4 tampil kind video, Range 206 seek, tamu 403, thumbnail+player di UI',
        gal38.status === 200 && !!vidItem38 && vidItem38.kind === 'video'
        && (gal38.data.items || []).some((x) => x.name === 'IMG_uji.jpg' && x.kind === 'image')
        && rangeRes38.status === 206 && rangeBuf38.length === 100
        && (rangeRes38.headers.get('content-range') || '') === 'bytes 100-199/4096'
        && (rangeRes38.headers.get('content-type') || '').includes('video/mp4')
        && galGuest38.status === 403
        && html38.includes('id="galleryVideo"') && html38.includes('playsinline') && !html38.includes('controls playsinline')
        && app38.includes('preload="none"') && app38.includes("it.kind === 'video'")
        && app38.includes('maksimal 1 GB untuk video')
        && mock38.includes("kind: 'video'"),
        JSON.stringify({ gal: gal38.status, range: rangeRes38.status, guest: galGuest38.status }));
      await req('DELETE', '/api/settings/users/audit-tamu');
      const musicDir = path.join(rootDir, 'storage', 'shared', 'Music');
      fs.mkdirSync(musicDir, { recursive: true });
      fs.writeFileSync(path.join(musicDir, 'lagu-uji.mp3'), Buffer.alloc(2048, 5));
      const galMusic38 = await req('GET', '/api/gallery?root=3');
      const audItem38 = (galMusic38.data.items || []).find((x) => x.name === 'lagu-uji.mp3');
      const audRange38 = await fetch(BASE + '/api/gallery/view?root=3&path=lagu-uji.mp3', {
        headers: { Cookie: cookie, Range: 'bytes=0-99' },
      });
      await audRange38.arrayBuffer();
      check('v0.38.0 galeri audio: folder Music + mp3 kind audio, Range 206 audio/mpeg, pemutar overlay + demo',
        galMusic38.status === 200 && !!audItem38 && audItem38.kind === 'audio'
        && galMusic38.data.folder && galMusic38.data.folder.id === 'Music'
        && audRange38.status === 206
        && (audRange38.headers.get('content-type') || '').includes('audio/mpeg')
        && html38.includes('id="galleryAudio"') && app38.includes("it.kind === 'audio'")
        && app38.includes('200 MB untuk audio')
        && mock38.includes("kind: 'audio'") && mock38.includes("name: 'Music'"),
        JSON.stringify({ gal: galMusic38.status, range: audRange38.status }));
      check('v0.38.0 panduan/demo/versi: berkas titik di panduan pengguna, demo + versi 0.40.0',
        app38.includes('Berkas titik sensitif di folder utama (.ssh, .gnupg, .config, .env, riwayat shell')
        && mock38.includes("var VERSION = '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      check('v0.38.2 thumbnail video: seek eksplisit + canvas + lazy + error state, tanpa fragmen #t=',
        app38.includes('captureVideoThumb') && app38.includes('hydrateVideoThumbs')
        && app38.includes("addEventListener('loadedmetadata'") && app38.includes('Math.min(0.1, d / 2)')
        && app38.includes("addEventListener('seeked'") && app38.includes("document.createElement('canvas')")
        && app38.includes("canvas.toDataURL('image/jpeg'") && app38.includes('gal-thumb')
        && app38.includes('IntersectionObserver') && app38.includes("rootMargin: '240px'")
        && app38.includes('preload="none"') && app38.includes('data-src=')
        && !app38.includes('#t=0.1')
        && app38.includes('Thumbnail tidak tersedia') && app38.includes('gal-video-state')
        && app38.includes("insertAdjacentHTML('beforeend'")
        && css38.includes('.gal-video-state{')
        && css38.includes('.segmented{display:flex;flex:0 1 auto;min-width:0;width:max-content')
        && css38.includes('border-radius:14px;overflow:hidden')
        && css38.includes('.segmented .btn{flex:1 1 0;min-width:0;border:0;border-radius:0')
        && css38.includes('.files-search>.segmented,.files-search>.flex-input,.files-search>.btn{height:48px'));
      check('v0.39.1 pemutar custom: tanpa kontrol native, seek/buffered/prev-next/volume/kecepatan/fullscreen/keyboard/auto-hide',
        html38.includes('id="galleryPlayer"') && html38.includes('id="mpSeek"') && html38.includes('id="mpBigPlay"')
        && html38.includes('id="mpPrev"') && html38.includes('id="mpNext"') && html38.includes('id="mpVolume"')
        && html38.includes('id="mpSpeed"') && html38.includes('id="mpFullscreen"') && html38.includes('id="mpArtwork"')
        && !html38.includes('controls playsinline') && !html38.includes('id="galleryAudio" class="hidden" controls')
        && app38.includes('mpTogglePlay') && app38.includes('mpSyncSeek') && app38.includes('buffered.end')
        && app38.includes('MP_SPEEDS') && app38.includes('controls-hidden') && app38.includes('openGalleryItem')
        && app38.includes("e.key === 'ArrowRight'") && app38.includes('requestFullscreen')
        && app38.includes('Pemutarnya punya KeiNode, bukan browser')
        && css38.includes('.mp-big-play{') && css38.includes('[data-theme="glass"] .mp{')
        && css38.includes('min-width:44px;height:44px')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      check('v0.39.1 pemutar Kaca: bar tembus alpha/blur kartu, seek tanpa kotak, catatan streaming hilang',
        css38.includes('[data-theme="glass"] .mp-top,[data-theme="glass"] .mp-controls{background:rgba(24,28,36,var(--glass-card-alpha,.55))')
        && css38.includes('backdrop-filter:blur(var(--glass-card-blur,18px)) saturate(1.5)')
        && css38.includes('[data-theme="glass"] .gal-overlay{background:rgba(10,13,18,.45)')
        && css38.includes('.mp-seek,.mp-volume{-webkit-appearance:none;appearance:none;height:44px;background:transparent;border:0;box-shadow:none;padding:0;margin:0')
        && css38.includes('[data-theme="glass"] .mp-seek::-webkit-slider-runnable-track')
        && app38.includes("$('galleryNote').classList.add('hidden')")
        && !app38.includes('Video di-stream dari HP ini (maksimal 1 GB')
        && app38.includes('Video dan audio di-stream dari HP ini')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    {
      // v0.40.0 galeri per folder hasil pindai: seed album di luar empat
      // folder lama, folder dalam, dan symlink keluar shared.
      const shared40 = path.join(rootDir, 'storage', 'shared');
      fs.mkdirSync(path.join(shared40, 'Pictures', 'WhatsApp'), { recursive: true });
      fs.writeFileSync(path.join(shared40, 'Pictures', 'WhatsApp', 'IMG_wa.jpg'), Buffer.alloc(512, 1));
      fs.mkdirSync(path.join(shared40, 'Movies', 'Klip'), { recursive: true });
      fs.writeFileSync(path.join(shared40, 'Movies', 'Klip', 'klip.mp4'), Buffer.alloc(1024, 2));
      fs.mkdirSync(path.join(shared40, 'Download'), { recursive: true });
      for (let i = 0; i < 65; i++) {
        fs.writeFileSync(path.join(shared40, 'Download', 'unduh-' + String(i).padStart(2, '0') + '.jpg'), Buffer.alloc(64, 3));
      }
      fs.mkdirSync(path.join(shared40, 'DCIM', 'Camera', 'album-dalam'), { recursive: true });
      fs.writeFileSync(path.join(shared40, 'DCIM', 'Camera', 'album-dalam', 'dalam.jpg'), Buffer.alloc(64, 4));
      const luar40 = path.join(rootDir, 'luar-galeri');
      fs.mkdirSync(luar40, { recursive: true });
      fs.writeFileSync(path.join(luar40, 'rahasia.jpg'), Buffer.alloc(64, 5));
      try { fs.symlinkSync(luar40, path.join(shared40, 'Escape')); } catch {}
      try { fs.symlinkSync(path.join(luar40, 'rahasia.jpg'), path.join(shared40, 'DCIM', 'Camera', 'tautan-keluar.jpg')); } catch {}
      const scan40 = await req('GET', '/api/gallery?folders=1&limit=60&offset=0');
      const folders40 = scan40.data.folders || [];
      const byId40 = Object.fromEntries(folders40.map((f) => [f.id, f]));
      const page2_40 = await req('GET', '/api/gallery?folder=Download&limit=60&offset=60');
      const escapeView40 = await fetch(BASE + '/api/gallery/view?folder=' + encodeURIComponent('DCIM/Camera') + '&path=tautan-keluar.jpg', { headers: { Cookie: cookie } });
      await escapeView40.arrayBuffer();
      const deepView40 = await fetch(BASE + '/api/gallery/view?folder=' + encodeURIComponent('DCIM/Camera/album-dalam') + '&path=dalam.jpg', { headers: { Cookie: cookie } });
      await deepView40.arrayBuffer();
      check('v0.40.0 galeri pindai folder: kategori+jumlah per tipe, bawaan Camera, pagination 60, symlink/deep ditolak',
        scan40.status === 200
        && scan40.data.folder && scan40.data.folder.id === 'DCIM/Camera'
        && byId40['DCIM/Camera'] && byId40['DCIM/Camera'].total === 2
        && byId40['DCIM/Camera'].counts.image === 1 && byId40['DCIM/Camera'].counts.video === 1
        && byId40['Pictures/WhatsApp'] && byId40['Pictures/WhatsApp'].total === 1
        && byId40['Movies/Klip'] && byId40['Movies/Klip'].counts.video === 1
        && byId40['Music'] && byId40['Music'].counts.audio === 1
        && byId40['Download'] && byId40['Download'].total === 65
        && !byId40['Escape'] && !byId40['DCIM/Camera/album-dalam']
        && scan40.data.items.length === 2
        && page2_40.data.total === 65 && page2_40.data.items.length === 5
        && page2_40.data.folders === undefined
        && escapeView40.status !== 200 && deepView40.status !== 200,
        JSON.stringify({ folders: folders40.map((f) => f.id + ':' + f.total), page2: page2_40.data.items && page2_40.data.items.length, esc: escapeView40.status, deep: deepView40.status }));
      const del44 = await req('POST', '/api/gallery/delete', { folder: 'Pictures/WhatsApp', path: 'IMG_wa.jpg' });
      const trash44 = await req('GET', '/api/files/trash?root=storage');
      check('v0.44.5 hapus galeri: berkas hilang permanen, tidak masuk Tong Sampah',
        del44.status === 200
        && !fs.existsSync(path.join(shared40, 'Pictures', 'WhatsApp', 'IMG_wa.jpg'))
        && !JSON.stringify(trash44.data).includes('IMG_wa.jpg'),
        JSON.stringify({ del: del44.status, trash: trash44.status }));
      const app40 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const css40 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const html40 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const mock40 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      const gal40 = fs.readFileSync(path.join(__dirname, '..', 'lib', 'gallery.js'), 'utf8');
      check('v0.40.0 chip folder scrollable + demo folder + batas pindai + versi',
        html40.includes('class="gallery-folders"')
        && css40.includes('.gallery-folders{display:flex;gap:var(--sp-2);overflow-x:auto')
        && css40.includes('.gal-folder-chip{flex:0 0 auto;white-space:nowrap}')
        && app40.includes('renderGalleryFolders') && app40.includes('gal-folder-count')
        && app40.includes("loadGallery(true, true)") && app40.includes("'&folders=1'")
        && app40.includes('Kategori adalah folder hasil pindai')
        && gal40.includes('MAX_SCAN_FOLDERS = 160') && gal40.includes('MAX_SCAN_ENTRIES = 30000')
        && gal40.includes('MAX_FOLDER_ITEMS = 5000')
        && mock40.includes("id: 'Pictures/WhatsApp'") && mock40.includes("var VERSION = '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    {
      // v0.40.0 root Penyimpanan: jail terpisah dari Home.
      const sharedRoot40 = path.join(rootDir, 'storage', 'shared');
      fs.writeFileSync(path.join(sharedRoot40, 'catatan-sdcard.txt'), 'isi sdcard');
      fs.mkdirSync(path.join(sharedRoot40, '.rahasia-sd'), { recursive: true });
      fs.writeFileSync(path.join(sharedRoot40, '.rahasia-sd', 'x.txt'), 'titik sdcard');
      try { fs.symlinkSync(rootDir, path.join(sharedRoot40, 'ke-home')); } catch {}
      const roots40 = await req('GET', '/api/files/roots');
      const listSd40 = await req('GET', '/api/files?root=storage&path=');
      const readSd40 = await req('GET', '/api/files/read?root=storage&path=catatan-sdcard.txt');
      const createSd40 = await req('POST', '/api/files/create?root=storage', { path: 'baru-sd.txt' });
      const escapeSd40 = await req('GET', '/api/files/read?root=storage&path=' + encodeURIComponent('../biasa-audit.txt'));
      const linkSd40 = await req('GET', '/api/files/read?root=storage&path=' + encodeURIComponent('ke-home/biasa-audit.txt'));
      const delSd40 = await req('POST', '/api/files/delete?root=storage', { path: 'baru-sd.txt' });
      const trashSd40 = await req('GET', '/api/files/trash?root=storage');
      const trashHome40 = await req('GET', '/api/files/trash?root=home');
      const restoreSd40 = await req('POST', '/api/files/trash/restore?root=storage', { id: delSd40.data.trashId });
      const restoredSd40 = fs.existsSync(path.join(sharedRoot40, 'baru-sd.txt'));
      // Tamu filesWrite: root Penyimpanan boleh, berkas titik tetap tertutup.
      await req('POST', '/api/settings/users', {
        username: 'sd-tamu', password: 'password-sd',
        permissions: { dashboard: true, filesWrite: true },
      });
      const loginSd40 = await fetch(BASE + '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'sd-tamu', password: 'password-sd' }),
      });
      const cSd40 = (loginSd40.headers.get('set-cookie') || '').split(';')[0];
      await loginSd40.text();
      const guestSd40 = await fetch(BASE + '/api/files?root=storage&path=', { headers: { Cookie: cSd40 } });
      const guestSdData40 = await guestSd40.json();
      const guestDot40 = await fetch(BASE + '/api/files/read?root=storage&path=' + encodeURIComponent('.rahasia-sd/x.txt'), { headers: { Cookie: cSd40 } });
      await guestDot40.text();
      await req('DELETE', '/api/settings/users/sd-tamu');
      const appSd40 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const htmlSd40 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const mockSd40 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.40.0 root Penyimpanan: switcher, jail terpisah, tong sampah per root, tamu titik tertutup, demo',
        roots40.status === 200 && (roots40.data.roots || []).some((r) => r.id === 'storage' && r.available)
        && (listSd40.data.entries || []).some((e) => e.name === 'catatan-sdcard.txt')
        && readSd40.status === 200 && readSd40.data.content === 'isi sdcard'
        && createSd40.status === 201
        && escapeSd40.status !== 200 && linkSd40.status !== 200
        && delSd40.status === 200
        && (trashSd40.data.items || []).some((i) => i.name === 'baru-sd.txt' && i.rootId === 'storage')
        && !(trashHome40.data.items || []).some((i) => i.name === 'baru-sd.txt')
        && restoreSd40.status === 200 && restoredSd40
        && guestSd40.status === 200
        && !(guestSdData40.entries || []).some((e) => e.name.startsWith('.'))
        && guestDot40.status === 403
        && htmlSd40.includes('id="filesRootStorage"') && htmlSd40.includes('Penyimpanan')
        && appSd40.includes('setFilesRoot') && appSd40.includes('withFilesRoot')
        && appSd40.includes('Dua root, masing-masing terkurung')
        && mockSd40.includes("'/api/files/roots'") && mockSd40.includes('catatan-sdcard.txt'),
        JSON.stringify({ roots: roots40.status, read: readSd40.status, esc: escapeSd40.status, link: linkSd40.status, guest: guestSd40.status, dot: guestDot40.status }));
    }

    // v0.41.0 tampilan editor
    {
      const css41 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const app41 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('v0.41.0 editor: baris aktif+gutter+statusbar+findbar panel+permukaan kaca tembus+versi',
        css41.includes('.editor-line.current .editor-code{background:var(--editor-current)}')
        && css41.includes('[data-theme="glass"] .editor-surface{background:rgba(10,13,18,var(--glass-term-alpha,.65))')
        && css41.includes('.editor-statusbar{border-top:2px solid var(--dashed)')
        && app41.includes("editorPrevLineEl.classList.remove('current')")
        && app41.includes('curLineEl.classList.add')
        && require('../package.json').version === '0.47.1');
      check('v0.41.2 gutter ramping: lebar dinamis digit+padding rapat+font kecil+versi',
        css41.includes('--editor-gutter-w:21px') && !css41.includes('--editor-gutter-w:52px')
        && css41.includes('text-align:right;padding:0 4px')
        && css41.includes('font-size:.75em;padding-top:.25em')
        && app41.includes('Math.max(2, String(lineHtml.length).length)')
        && app41.includes("setProperty('--editor-gutter-w'")
        && !app41.includes('scrollWidth - 52')
        && require('../package.json').version === '0.47.1');
      check('v0.41.2 editor layar penuh Kaca+gutter ramping: wallpaper sendiri+panel kaca+alpha terminal+versi',
        css41.includes('[data-theme="glass"] .editor-card.editor-fullscreen,[data-theme="glass"] .editor-card:fullscreen{')
        && css41.includes('body.glass-wallpaper .editor-card:fullscreen')
        && css41.includes('var(--glass-wallpaper-url)')
        && css41.includes('.editor-card:fullscreen .editor-statusbar{')
        && css41.includes('background:rgba(24,28,36,var(--glass-card-alpha,.55))')
        && css41.includes('.editor-card:fullscreen .editor-surface{')
        && app41.includes('digits * editorState.fontSize * 0.45 + 9')
        && require('../package.json').version === '0.47.1');
    }
    // --- v0.41.3: cache-busting aset + editor geser samping ---
    {
      const resHtml = await fetch(BASE + '/');
      const htmlServed = await resHtml.text();
      const resAsset = await fetch(BASE + '/app.js?v=' + require('../package.json').version);
      await resAsset.text();
      const resPlain = await fetch(BASE + '/app.js');
      await resPlain.text();
      const css43 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const app43 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const html43 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      check('v0.41.3 cache-busting+editor geser: html no-cache+aset ?v= immutable+nowrap bawaan+pan-x+versi',
        resHtml.headers.get('cache-control') === 'no-cache'
        && htmlServed.includes('app.js?v=' + require('../package.json').version)
        && htmlServed.includes('style.css?v=' + require('../package.json').version)
        && (resAsset.headers.get('cache-control') || '').includes('immutable')
        && resPlain.headers.get('cache-control') === 'no-cache'
        && app43.includes('wrap: false, fontSize: 13')
        && html43.includes('editor-surface editor-nowrap')
        && css43.includes('touch-action:pan-x pan-y;overscroll-behavior:contain')
        && require('../package.json').version === '0.47.1');
    }
    // --- v0.43.0 stage A: perbaikan backend (auth/tunnel/proses/
    // berkas/database/pinggy/proxy/redaksi status) ---
    {
      const { createAuth, AUTH_LIMITS } = require('../lib/auth');
      const totpA = require('../lib/totp');
      const statusOf = async (fn) => {
        try { await fn(); return 200; } catch (e) { return e.statusCode || 400; }
      };

      // 1a. Ganti password + TOTP memakai bucket lockout login yang sama.
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-auth-'));
        const aA = createAuth(dirA);
        aA.setup('pemilik', 'password-awal-kuat');
        const tokA = await aA.login('pemilik', 'password-awal-kuat', '10.43.0.1');
        let lastA = 0;
        for (let i = 0; i < 5; i++) {
          lastA = await statusOf(() => aA.changePassword(tokA, 'password-salah', 'password-baru-kuat', '10.43.0.1'));
        }
        const loginLockedA = await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.43.0.1'));
        check('stageA auth: 5x password lama salah di ganti-password mengunci login (bucket sama, 429)',
          lastA === 429 && loginLockedA === 429, `last=${lastA} login=${loginLockedA}`);
      }
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-totp-'));
        const aA = createAuth(dirA);
        aA.setup('pemilik', 'password-awal-kuat');
        const tokA = await aA.login('pemilik', 'password-awal-kuat', '10.43.0.2');
        let lastA = 0;
        for (let i = 0; i < 5; i++) {
          lastA = await statusOf(() => aA.beginTotpSetup(tokA, 'password-salah', '10.43.0.2'));
        }
        check('stageA auth: 5x password salah di penyiapan 2FA mengunci bucket login',
          lastA === 429
          && await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.43.0.2')) === 429,
          `last=${lastA}`);
      }
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-totp2-'));
        const aA = createAuth(dirA);
        aA.setup('pemilik', 'password-awal-kuat');
        const tokA = await aA.login('pemilik', 'password-awal-kuat', '10.43.0.3');
        const setupA = await aA.beginTotpSetup(tokA, 'password-awal-kuat', '10.43.0.3');
        let lastA = 0;
        for (let i = 0; i < 5; i++) {
          lastA = await statusOf(() => aA.enableTotp(tokA, 'password-awal-kuat', '000000', '10.43.0.3'));
        }
        const correctLockedA = await statusOf(
          () => aA.enableTotp(tokA, 'password-awal-kuat', totpA.codeAt(setupA.secret), '10.43.0.3'));
        check('stageA auth: 5x kode 2FA salah saat mengaktifkan mengunci bucket (kode benar ikut 429)',
          lastA === 429 && correctLockedA === 429 && aA.totpStatus().enabled === false,
          `last=${lastA} correct=${correctLockedA}`);
      }
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-totp3-'));
        const aA = createAuth(dirA);
        aA.setup('pemilik', 'password-awal-kuat');
        const tokA = await aA.login('pemilik', 'password-awal-kuat', '10.43.0.4');
        const setupA = await aA.beginTotpSetup(tokA, 'password-awal-kuat', '10.43.0.4');
        await aA.enableTotp(tokA, 'password-awal-kuat', totpA.codeAt(setupA.secret), '10.43.0.4');
        let lastA = 0;
        for (let i = 0; i < 5; i++) {
          lastA = await statusOf(() => aA.disableTotp(tokA, 'password-awal-kuat', '000000', '10.43.0.4'));
        }
        check('stageA auth: 5x kode 2FA salah saat menonaktifkan mengunci bucket, 2FA tetap aktif',
          lastA === 429 && aA.totpStatus().enabled === true, `last=${lastA}`);
      }
      // 1b. Plafon per-clientKey semua username + semaphore scrypt.
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-cap-'));
        const aA = createAuth(dirA, { clientAttemptMax: 5 });
        aA.setup('pemilik', 'password-awal-kuat');
        let successA = 0;
        for (let i = 0; i < 6; i++) {
          successA += await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.42.1.1')) === 200 ? 1 : 0;
        }
        for (let i = 0; i < 5; i++) {
          await statusOf(() => aA.login('pengguna-' + i, 'password-salah', '10.42.1.1'));
        }
        const sixthA = await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.42.1.1'));
        const otherClientA = await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.42.1.2'));
        check('stageA auth: plafon percobaan gagal per-clientKey lintas username (bawaan 30/mnt, sukses tidak mengonsumsi), klien lain bebas',
          AUTH_LIMITS.CLIENT_ATTEMPT_MAX === 30 && AUTH_LIMITS.CLIENT_ATTEMPT_WINDOW_MS === 60000
          && successA === 6 && sixthA === 429 && otherClientA === 200,
          `sixth=${sixthA} other=${otherClientA}`);
      }
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-sem-'));
        const aA = createAuth(dirA);
        aA.setup('pemilik', 'password-awal-kuat');
        const resultsA = await Promise.allSettled(
          Array.from({ length: 10 }, (_, i) => aA.login('pemilik', 'password-salah', '10.42.2.' + i)));
        const busyA = resultsA.filter((x) => x.status === 'rejected' && x.reason.statusCode === 429).length;
        check('stageA auth: semaphore scrypt maks 4 bersamaan, kelebihan 429',
          AUTH_LIMITS.SCRYPT_MAX_CONCURRENT === 4 && busyA >= 5
          && resultsA.every((x) => x.status === 'rejected'),
          JSON.stringify(resultsA.map((x) => x.status === 'rejected' ? (x.reason.statusCode || 400) : 200)));
      }
      // 1c. Purge tidak mengeviktasi entri terkunci; penuh terkunci = fail-closed.
      {
        const dirA = fs.mkdtempSync(path.join(tmp, 'stagea-purge-'));
        const aA = createAuth(dirA, { loginMapMax: 2 });
        aA.setup('pemilik', 'password-awal-kuat');
        for (const clientA of ['10.42.3.1', '10.42.3.2']) {
          for (let i = 0; i < 5; i++) await statusOf(() => aA.login('pemilik', 'password-salah', clientA));
        }
        const newClientA = await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.42.3.3'));
        const stillLockedA = await statusOf(() => aA.login('pemilik', 'password-awal-kuat', '10.42.3.1'));
        check('stageA auth: peta penuh entri terkunci menolak klien baru 429 tanpa mengeviktasi kunci lama',
          newClientA === 429 && stillLockedA === 429,
          `new=${newClientA} locked=${stillLockedA}`);
      }

      // 2. Pinggy HTTP ke panel = jalur publik; isActive hanya saat online.
      {
        const { createPinggy } = require('../lib/pinggy');
        const { EventEmitter } = require('events');
        const fakeChildA = () => {
          const c = new EventEmitter();
          c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
          c.pid = 999998; c.kill = () => true;
          return c;
        };
        let childA = null;
        const pgA = createPinggy({
          panelPort: 8080, getSshPort: () => 8022,
          detectImpl: () => ({ installed: true, version: 'OpenSSH_9.9' }),
          spawnImpl: () => { childA = fakeChildA(); return childA; },
        });
        pgA.start({ mode: 'http', port: 8080 });
        const startingA = pgA.isActive() === false && pgA.isHttpPanelOnline() === false;
        childA.stdout.emit('data', Buffer.from('https://demo-stagea.run.pinggy-free.link\n'));
        const onlineA = pgA.isActive() === true && pgA.isHttpPanelOnline() === true;
        pgA.stop();
        const serverSrcA = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
        const tunnelSrcA = fs.readFileSync(path.join(__dirname, '..', 'lib', 'tunnel.js'), 'utf8');
        check('stageA tunnel: isActive hanya online, Pinggy HTTP panel jalur Secure + bucket bersama',
          startingA && onlineA
          && tunnelSrcA.includes("status === 'online'")
          && serverSrcA.includes('isPinggyPanelRequest(req)')
          && serverSrcA.includes("'pinggy-shared'")
          && serverSrcA.includes('auth.beginTotpSetup(s.token, b.password, clientKey(req))')
          && serverSrcA.includes('auth.enableTotp(s.token, b.password, b.code, clientKey(req))')
          && serverSrcA.includes('auth.disableTotp(s.token, b.password, b.code, clientKey(req))')
          && serverSrcA.includes('auth.changePassword(s.token, b.currentPassword, b.newPassword, clientKey(req))'));
      }

      // 3. Proses cadangan: start/stop/restart generik ditolak, internal boleh;
      // konsol tidak menggemakan input mentah; backup skipped>0 ditolak.
      {
        const { createProcesses } = require('../lib/processes');
        const procDirA = fs.mkdtempSync(path.join(tmp, 'stagea-proc-'));
        const procsA = createProcesses(procDirA, procDirA);
        procsA.register({
          name: 'hosting-stagea',
          command: ['node', '-e', 'process.stdin.resume(); setTimeout(()=>{},30000)'],
          cwd: procDirA,
        }, { internal: true });
        const startBlockedA = await statusOf(() => procsA.start('hosting-stagea'));
        const stopBlockedA = await statusOf(() => procsA.stop('hosting-stagea'));
        const restartBlockedA = await statusOf(() => procsA.restart('hosting-stagea'));
        procsA.start('hosting-stagea', { internal: true });
        await sleep(300);
        procsA.writeInput('hosting-stagea', 'token-rahasia-stagea');
        const logsA = procsA.logs('hosting-stagea').join('\n');
        await procsA.stop('hosting-stagea', { internal: true });
        check('stageA proses: start/stop/restart nama cadangan generik 403, internal jalan, input konsol bertopeng',
          startBlockedA === 403 && stopBlockedA === 403 && restartBlockedA === 403
          && !logsA.includes('token-rahasia-stagea') && logsA.includes('***'),
          `start=${startBlockedA} stop=${stopBlockedA} restart=${restartBlockedA} logs=${logsA.slice(0, 160)}`);
      }
      {
        // API v1 control + jalur generik tidak bisa menyentuh proses situs.
        fs.mkdirSync(path.join(rootDir, 'situs-stagea'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'situs-stagea', 'index.html'), 'stagea');
        const siteA = await req('POST', '/api/sites', { name: 'Situs StageA', path: 'situs-stagea' });
        const siteIdA = siteA.data && siteA.data.id;
        await req('POST', `/api/sites/${siteIdA}/start`);
        const procNameA = 'hosting-' + siteIdA;
        const genericStopA = await req('POST', '/api/processes/stop', { name: procNameA });
        const ctrlTokA = await req('POST', '/api/settings/api-tokens', { name: 'stagea-control', scope: 'control' });
        const v1StopA = await fetch(BASE + '/api/v1/processes/' + procNameA + '/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctrlTokA.data.token },
          body: '{}',
        });
        await v1StopA.text();
        const stillRunningA = (await req('GET', '/api/processes')).data
          .some((x) => x.name === procNameA && x.status === 'running');
        await req('POST', `/api/sites/${siteIdA}/stop`);
        await req('DELETE', `/api/sites/${siteIdA}`);
        check('stageA proses: API v1 control + generik ditolak menyentuh proses internal situs (403, tetap jalan)',
          !!siteIdA && genericStopA.status === 403 && v1StopA.status === 403 && stillRunningA,
          `generic=${genericStopA.status} v1=${v1StopA.status} running=${stillRunningA}`);
      }
      {
        const { createServerBackups } = require('../lib/serverbackups');
        const bkRootA = fs.mkdtempSync(path.join(tmp, 'stagea-bk-'));
        const bkCwdA = path.join(bkRootA, 'srv');
        fs.mkdirSync(bkCwdA, { recursive: true });
        fs.writeFileSync(path.join(bkCwdA, 'a.txt'), 'isi');
        const bkA = createServerBackups({
          dataDir: path.join(bkRootA, 'data'),
          processes: { list: () => [{ name: 'srv-a', cwd: bkCwdA, status: 'stopped' }] },
          filesRoot: bkRootA,
          collectZipEntries: async () => ({ entries: [], skipped: 2 }),
          configDir: path.join(bkRootA, 'config'),
        });
        let bkErrA = '';
        try { await bkA.create('srv-a'); } catch (e) { bkErrA = e.message; }
        check('stageA backup server: skipped>0 ditolak jelas, tidak ada ZIP parsial tersimpan',
          /Backup dibatalkan: 2 entri/.test(bkErrA) && bkA.list('srv-a').length === 0,
          bkErrA);
      }

      // 4. Berkas terbatas: folder memuat berkas titik + config/data di akar.
      {
        const { createFiles } = require('../lib/files');
        const { createTrash } = require('../lib/trash');
        const rootA = fs.mkdtempSync(path.join(tmp, 'stagea-files-'));
        fs.mkdirSync(path.join(rootA, 'config'), { recursive: true });
        fs.mkdirSync(path.join(rootA, 'data'), { recursive: true });
        fs.mkdirSync(path.join(rootA, 'proyek', 'sub'), { recursive: true });
        fs.writeFileSync(path.join(rootA, 'config', 'auth.json'), '{}');
        fs.writeFileSync(path.join(rootA, 'proyek', 'sub', '.env'), 'TOKEN=x');
        fs.writeFileSync(path.join(rootA, 'proyek', 'biasa.txt'), 'biasa');
        fs.writeFileSync(path.join(rootA, 'biasa.txt'), 'biasa');
        const filesA = createFiles(rootA, {
          configDir: path.join(rootA, 'config'), dataDir: path.join(rootA, 'data'),
        });
        const trashA = createTrash({ dataDir: path.join(rootA, 'data'), files: filesA });
        const restrictedA = { restricted: true };
        const renameA = await statusOf(() => filesA.rename('proyek', 'proyek-baru', restrictedA));
        const removeA = await statusOf(() => filesA.remove('proyek', restrictedA));
        const trashMoveA = await statusOf(() => trashA.move('proyek', restrictedA));
        const listA = await filesA.list('', restrictedA);
        const namesA = listA.entries.map((e) => e.name);
        // Pemilik memindahkan ke tong sampah; terbatas tidak melihat/
        // memulihkan/mengosongkannya, pemilik tetap bisa memulihkan.
        const movedA = trashA.move('proyek');
        const trashListA = trashA.list(restrictedA);
        const restoreA = await statusOf(() => trashA.restore(movedA.trashId, restrictedA));
        const emptyA = trashA.empty(restrictedA);
        const stillThereA = trashA.list().items.some((i) => i.id === movedA.trashId);
        const ownerRestoreA = await statusOf(() => trashA.restore(movedA.trashId));
        check('stageA berkas: terbatas ditolak rename/remove/trash folder berisi berkas titik, config/data akar tersembunyi, tong sampah terlindungi',
          renameA === 403 && removeA === 403 && trashMoveA === 403
          && !namesA.includes('config') && !namesA.includes('data') && namesA.includes('biasa.txt')
          && !trashListA.items.some((i) => i.id === movedA.trashId)
          && restoreA === 403 && emptyA.removed === 0 && stillThereA && ownerRestoreA === 200,
          JSON.stringify({ renameA, removeA, trashMoveA, namesA, restoreA, emptyA, stillThereA, ownerRestoreA }));
      }

      // 5. Classifier database.
      {
        const dbA = require('../lib/databases');
        const classifyA = (q, e) => { try { return dbA.classifyQuery(q, e).kind; } catch (err) { return 'err' + err.statusCode; } };
        check('stageA database: -- MariaDB hanya komentar ber-spasi/kontrol, shell klien + pg_ls_*/sleep/benchmark ditolak, WITH FOR SHARE tulis',
          classifyA('SELECT 1--1; DROP TABLE x', 'mariadb') === 'err400'
          && classifyA('SELECT 1 -- komentar', 'mariadb') === 'read'
          && classifyA('SELECT 1--', 'mariadb') === 'read'
          && classifyA('SELECT 1\n.shell id', 'sqlite') === 'err400'
          && classifyA('SELECT 1\n\\! id', 'postgresql') === 'err400'
          && classifyA('SELECT * FROM t WHERE x = 1 system id', 'mariadb') === 'err400'
          && classifyA('SELECT 1 source /etc/passwd', 'mariadb') === 'err400'
          && classifyA('SELECT 1 tee /tmp/x', 'mariadb') === 'err400'
          && classifyA('SELECT 1 pager cat', 'mariadb') === 'err400'
          && classifyA('SELECT pg_ls_waldir()', 'postgresql') === 'err403'
          && classifyA('SELECT pg_sleep(5)', 'postgresql') === 'err403'
          && classifyA('SELECT SLEEP(5)', 'mariadb') === 'err403'
          && classifyA('SELECT BENCHMARK(100000, MD5(1))', 'mariadb') === 'err403'
          && classifyA('WITH x AS (SELECT * FROM t FOR SHARE) SELECT * FROM x', 'postgresql') === 'write'
          && classifyA('WITH x AS (SELECT 1) SELECT * FROM x', 'postgresql') === 'read'
          && classifyA("SELECT 'source system .shell'", 'mariadb') === 'read');
      }

      // 6. Pinggy port cadangan + argv ssh; proxy header + boundPort.
      {
        const { validatePinggyPort } = require('../lib/pinggy');
        const blockedA = [3306, 5432, 8090, 8083, 8081, 8082, 8384, 20128]
          .every((port) => { try { validatePinggyPort(port); return false; } catch (e) { return e.statusCode === 400; } });
        const pinggySrcA = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pinggy.js'), 'utf8');
        check('stageA pinggy: port cadangan diblokir kecuali preset panel/SSH, argv ssh -F/BatchMode/ConnectTimeout',
          blockedA && validatePinggyPort(8080) === 8080 && validatePinggyPort(8022) === 8022
          && validatePinggyPort(3000) === 3000
          && validatePinggyPort(9000, { panelPort: 9000 }) === 9000
          && (() => { try { validatePinggyPort(8080, { panelPort: 9000 }); return false; } catch { return true; } })()
          && pinggySrcA.includes("'-F', '/dev/null'")
          && pinggySrcA.includes("'BatchMode=yes'")
          && pinggySrcA.includes("'ConnectTimeout=15'"));
      }
      {
        const proxyLibA = require('../lib/proxy');
        const fwdA = proxyLibA.forwardHeaders({
          headers: {
            host: 'a.local', 'x-real-ip': '1.2.3.4', 'cf-connecting-ip': '5.6.7.8',
            forwarded: 'for=9.9.9.9', connection: 'X-Secret, keep-alive',
            'x-secret': 'v', 'x-ok': '1',
          },
          socket: { remoteAddress: '127.0.0.1' },
        });
        const respA = proxyLibA.sanitizeHeaders({
          connection: 'X-Foo', 'x-foo': '1', 'x-real-ip': '2',
          'cf-connecting-ip': '3', forwarded: 'for=4', 'content-type': 'text/plain',
        });
        const proxyDirA = fs.mkdtempSync(path.join(tmp, 'stagea-proxy-'));
        const proxyA = proxyLibA.createProxy({ dataDir: proxyDirA, panelPort: 8080 });
        const boundPortA = await freePort();
        const otherPortA = await freePort();
        proxyA.setSettings({ port: boundPortA });
        proxyA.addMapping({ hostname: 'satu.local', port: 3000 });
        await proxyA.start();
        proxyA.setSettings({ port: otherPortA }); // berlaku restart; bound tetap boundPortA
        const addBoundA = await statusOf(() => proxyA.addMapping({ hostname: 'dua.local', port: boundPortA }));
        const mapIdA = proxyA.status().mappings[0].id;
        const updBoundA = await statusOf(() => proxyA.updateMapping({ id: mapIdA, port: boundPortA }));
        // State diedit tangan menunjuk boundPort: permintaan 502, bukan berputar.
        const stateA = JSON.parse(fs.readFileSync(path.join(proxyDirA, 'proxy.json'), 'utf8'));
        stateA.mappings[0].port = boundPortA;
        fs.writeFileSync(path.join(proxyDirA, 'proxy.json'), JSON.stringify(stateA));
        const loopStatusA = await new Promise((resolve) => {
          const rq = http.request(
            { host: '127.0.0.1', port: boundPortA, path: '/', headers: { Host: 'satu.local' } },
            (rs) => { rs.resume(); rs.on('end', () => resolve(rs.statusCode)); });
          rq.on('error', () => resolve(0));
          rq.end();
        });
        await proxyA.stop();
        check('stageA proxy: X-Real-IP/CF-Connecting-IP/Forwarded + Connection-listed dibuang dua arah, target boundPort ditolak',
          !('x-real-ip' in fwdA) && !('cf-connecting-ip' in fwdA) && !('forwarded' in fwdA)
          && !('x-secret' in fwdA) && fwdA['x-ok'] === '1'
          && JSON.stringify(respA) === JSON.stringify({ 'content-type': 'text/plain' })
          && addBoundA === 400 && updBoundA === 400 && loopStatusA === 502,
          JSON.stringify({ fwdA, respA, addBoundA, updBoundA, loopStatusA }));
      }

      // 7. Redaksi status non-pemilik + token read; env proses terbatas.
      {
        const { redactStatus } = require('../lib/status');
        const redactedA = redactStatus({
          hostname: 'hp',
          network: {
            interfaces: [{ name: 'wlan0', address: '192.168.1.10' }],
            wifi: { ip: '192.168.1.10', ssid: 'WiFi Rumah', bssid: 'aa:bb:cc:dd:ee:ff' },
          },
        });
        await req('POST', '/api/settings/users', {
          username: 'stagea-tamu', password: 'password-stagea',
          permissions: { dashboard: true, serversView: true },
        });
        const loginA = await fetch(BASE + '/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'stagea-tamu', password: 'password-stagea' }),
        });
        const guestCookieA = (loginA.headers.get('set-cookie') || '').split(';')[0];
        await loginA.text();
        const guestStatusA = await (await fetch(BASE + '/api/status', { headers: { Cookie: guestCookieA } })).json();
        const guestProcsA = await (await fetch(BASE + '/api/processes', { headers: { Cookie: guestCookieA } })).json();
        const readTokA = await req('POST', '/api/settings/api-tokens', { name: 'stagea-read', scope: 'read' });
        const v1StatusA = await (await fetch(BASE + '/api/v1/status', {
          headers: { Authorization: 'Bearer ' + readTokA.data.token },
        })).json();
        const ownerStatusA = await req('GET', '/api/status');
        await req('DELETE', '/api/settings/users/stagea-tamu');
        const cleanA = (obj) => {
          const text = JSON.stringify(obj);
          return !text.includes('"ssid"') && !text.includes('"bssid"') && !text.includes('"interfaces"');
        };
        check('stageA redaksi: dashboard non-pemilik + API read tanpa SSID/BSSID/interfaces, env proses terbatas dibuang utuh',
          cleanA(redactedA) && redactedA.network.wifi.ip === '192.168.1.10'
          && cleanA(guestStatusA) && cleanA(v1StatusA.system)
          && Array.isArray(ownerStatusA.data.network.interfaces)
          && Array.isArray(guestProcsA)
          && guestProcsA.every((x) => !('env' in x) && !('envKeys' in x)),
          JSON.stringify({ guest: guestStatusA.network, v1: v1StatusA.system && v1StatusA.system.network }));
      }
    }

    // --- Stage B frontend/editor: guard per area (statis + fungsional markdown) ---
    {
      const appB = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const cssB = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const htmlB = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      check('stageB editor find: mengetik tidak memilih/mencuri fokus, Enter/Next/Prev memilih',
        appB.includes("$('editorFindInput').addEventListener('input', () => computeEditorFind(false))")
        && !appB.includes('computeEditorFind(true)')
        && appB.includes('function stepEditorMatch(')
        && appB.includes('findPending')
        && appB.includes("stepEditorMatch(e.shiftKey ? -1 : 1)")
        && appB.includes("$('editorFindNext').onclick = () => stepEditorMatch(1)")
        && appB.includes("$('editorFindPrev').onclick = () => stepEditorMatch(-1)"));
      // Fungsional: ekstrak renderer markdown apa adanya dari app.js.
      const mdStart = appB.indexOf('function mdSafeUrl(');
      const mdEnd = appB.indexOf('function renderEditorPreview(');
      const escB = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
      const mdFns = new Function('esc', appB.slice(mdStart, mdEnd) + '\nreturn { mdSafeUrl, renderMarkdown };')(escB);
      check('stageB mdSafeUrl: C0/DEL di mana pun ditolak, URL sah lolos',
        mdFns.mdSafeUrl('java\tscript:alert(1)', false) === null
        && mdFns.mdSafeUrl('\x01https://example.com', false) === null
        && mdFns.mdSafeUrl('https://example.com/\x7f', false) === null
        && mdFns.mdSafeUrl('https://example.com/a\nb', true) === null
        && mdFns.mdSafeUrl('https://example.com/a', false) === 'https://example.com/a'
        && mdFns.mdSafeUrl('/relatif/path', false) === '/relatif/path'
        && mdFns.mdSafeUrl('javascript:alert(1)', false) === null);
      let deepOk = true; let deepOut = '';
      try {
        deepOut = mdFns.renderMarkdown('>'.repeat(300) + ' dalam');
        deepOut += mdFns.renderMarkdown('**'.repeat(300) + 'x' + '**'.repeat(300));
        const deepList = [];
        for (let i = 0; i < 200; i++) deepList.push(' '.repeat(i * 2) + '- item' + i);
        deepOut += mdFns.renderMarkdown(deepList.join('\n'));
      } catch (e) { deepOk = false; }
      check('stageB markdown: rekursi dibatasi ~50 (kutipan/inline/daftar ekstrem tidak stack overflow) + pratinjau error jujur',
        deepOk && deepOut.includes('dalam')
        && appB.includes('const MD_MAX_DEPTH = 50')
        && appB.includes('depth > MD_MAX_DEPTH')
        && appB.includes('Pratinjau gagal dirender: ')
        && appB.includes('Isi berkas tidak berubah'));
      check('stageB root capture: trash seq-guard + aksi/editor/upload terikat root awal, pindah root menutup editor',
        appB.includes('let trashSeq = 0')
        && appB.includes('if (seq !== trashSeq) return')
        && appB.includes("withFilesRoot('/api/files/trash/restore', rootAtStart)")
        && appB.includes("withFilesRoot('/api/files/trash/delete', rootAtStart)")
        && appB.includes("withFilesRoot('/api/files/trash/empty', rootAtStart)")
        && appB.includes('root: rootAtStart, lang, langLabel')
        && appB.includes("withFilesRoot('/api/files/write', rootAtStart)")
        && appB.includes('const uploadRoot = filesRoot')
        && appB.includes('uploadOne(f, row, uploadPath, uploadRoot)')
        && appB.includes('editorOpenSeq++; // pembukaan editor root lama')
        && appB.includes('Pindah root dan buang perubahan itu?'));
      check('stageB player: AbortError diabaikan, aria-valuetext seek, kontrol tahan fokus, label kecepatan memuat nilai kini',
        appB.includes("e.name !== 'AbortError'")
        && appB.includes("seek.setAttribute('aria-valuetext'")
        && appB.includes("$('galleryPlayer').contains(document.activeElement)")
        && cssB.includes('.mp.controls-hidden:focus-within .mp-controls')
        && appB.includes('function mpSyncSpeedLabel(')
        && appB.includes("'Kecepatan putar: ' + label")
        && htmlB.includes('aria-label="Kecepatan putar: 1× — ketuk untuk ganti"'));
      check('stageB CSS: token --sp-5/--fs-lg terdefinisi, segmented menyusut di 320px, summary min-height 44',
        cssB.includes('--sp-5:20px') && cssB.includes('--fs-lg:18px')
        && cssB.includes('.segmented{display:flex;flex:0 1 auto;min-width:0')
        && cssB.includes('.files-viewrow .segmented{flex:1 1 auto;min-width:0}')
        && cssB.includes('.files-viewrow .segmented .btn{min-width:0')
        && !cssB.includes('min-width:104px')
        && cssB.includes('summary{min-height:44px}'));
      check('stageB dialog: QR fallback setAttribute open, panduan fallback mengembalikan fokus',
        appB.includes("else dlg.setAttribute('open', ''); // fallback browser tanpa <dialog> modal")
        && appB.includes('function returnGuideFocus(')
        && appB.includes("else if (dlg) { dlg.removeAttribute('open'); returnGuideFocus(); }")
        && appB.includes("$('guideDialog').addEventListener('close', returnGuideFocus)"));
      check('stageB toast: error role=alert + durasi lebih lama, tumpukan maks 3',
        appB.includes("el.setAttribute('role', type === 'error' ? 'alert' : 'status')")
        && appB.includes("type === 'error' ? 7000 : 3500")
        && appB.includes('while (box.children.length >= 3) box.firstElementChild.remove()'));
      check('stageB busy: helper anti ketuk-ganda aria-busy dipakai berkas/server/situs/trash/backup',
        appB.includes('async function runBusy(btn, fn)')
        && appB.includes("btn.setAttribute('aria-busy', 'true')")
        && appB.includes('await runBusy(b, async () => {')
        && appB.includes("$('procList').querySelectorAll('[data-act]').forEach((b) => b.onclick = () => runBusy(b,")
        && appB.includes("$('siteList').querySelectorAll('[data-siteact]').forEach((b) => b.onclick = () => runBusy(b,")
        && appB.includes("$('trashEmptyBtn').onclick")
        && appB.includes('await runBusy($(\'trashEmptyBtn\')')
        && appB.includes("$('backupCreate').onclick = () => runBusy($('backupCreate')")
        && appB.includes("runBusy($('backupDownloadBtn')"));
      check('stageB routing: hash per view + document.title + fokus judul + izin ditegakkan + Kembali bekerja',
        appB.includes('const VIEW_TITLES = {')
        && appB.includes('function viewFromHash()')
        && appB.includes("document.title = VIEW_TITLES[name] + ' — KeiNode'")
        && appB.includes("history.pushState(null, '', '#/' + name)")
        && appB.includes("window.addEventListener('hashchange'")
        && appB.includes('showView(v || \'dashboard\', { fromHash: true })')
        && appB.includes("title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true })")
        && appB.includes('if (!VIEW_TITLES[name] || !viewAllowed(name))')
        && appB.includes('const hashView = viewFromHash();'));
    }


    // --- Stage C performa/demo/docs: guard per area ---
    {
      const appC = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const htmlC = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const statusSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'status.js'), 'utf8');
      const statusLib = require('../lib/status');
      check('stageC status cache: getprop selamanya, wifi 30 dtk, baterai negatif 5 dtk, single-flight',
        statusLib._BATTERY_NEGATIVE_CACHE_MS === 5000 && statusLib._WIFI_CACHE_MS === 30000
        && statusSrc.includes('let deviceCache = null')
        && statusSrc.includes('if (deviceCache) return Promise.resolve(deviceCache)')
        && statusSrc.includes('wifiInFlight')
        && statusSrc.includes('batteryCache.value.available ? BATTERY_CACHE_MS : BATTERY_NEGATIVE_CACHE_MS'));

      // History: persist pertama langsung, berikutnya ditahan 5 menit,
      // stop() (shutdown/restart) menulis titik yang belum terpersist.
      const { createHistory: createHistoryC } = require('../lib/history');
      const histDirC = fs.mkdtempSync(path.join(tmp, 'hist-stagec-'));
      const histC = createHistoryC(histDirC, async () => ({ cpuUsage: 1 }), { persistMs: 60000 });
      await histC.sample();
      const afterFirst = JSON.parse(fs.readFileSync(path.join(histDirC, 'history.json'), 'utf8')).length;
      await histC.sample();
      const afterSecond = JSON.parse(fs.readFileSync(path.join(histDirC, 'history.json'), 'utf8')).length;
      histC.stop();
      const afterStop = JSON.parse(fs.readFileSync(path.join(histDirC, 'history.json'), 'utf8')).length;
      check('stageC history: persist 5 menit + shutdown, bukan tiap sampel',
        histC.PERSIST_MS === 300000 && afterFirst === 1 && afterSecond === 1 && afterStop === 2,
        JSON.stringify({ afterFirst, afterSecond, afterStop }));

      // Settings: cache mtime — salinan tidak memutasi cache, edit
      // eksternal (mtime berubah) terbaca.
      const { createSettings: createSettingsC } = require('../lib/settings');
      const setDirC = fs.mkdtempSync(path.join(tmp, 'settings-stagec-'));
      const setC = createSettingsC(setDirC);
      setC.setHealthIntervalSec(120);
      const copyC = setC.get();
      copyC.healthIntervalSec = 30;
      const stillCached = setC.get().healthIntervalSec;
      const setFileC = path.join(setDirC, 'settings.json');
      fs.writeFileSync(setFileC, JSON.stringify({ healthIntervalSec: 300 }));
      const future = new Date(Date.now() + 5000);
      fs.utimesSync(setFileC, future, future);
      check('stageC settings: cache mtime + salinan anti-mutasi + edit eksternal terbaca',
        stillCached === 120 && setC.get().healthIntervalSec === 300
        && fs.readFileSync(path.join(__dirname, '..', 'lib', 'settings.js'), 'utf8').includes('cache.mtimeMs === key.mtimeMs'),
        `still=${stillCached} after=${setC.get().healthIntervalSec}`);

      // Health: checkAll menulis health.json sekali + prune entri basi.
      const { createHealth: createHealthC } = require('../lib/health');
      const healthDirC = fs.mkdtempSync(path.join(tmp, 'health-stagec-'));
      fs.writeFileSync(path.join(healthDirC, 'health.json'), JSON.stringify({
        'server:sudah-dihapus': { status: 'up', httpCode: 200, ms: 1, error: null, checkedAt: null, history: [] },
      }));
      const healthC = createHealthC({
        dataDir: healthDirC,
        getTargets: () => [
          { key: 'server:a', name: 'a', port: 12351, running: true },
          { key: 'server:b', name: 'b', port: 12352, running: true },
          { key: 'server:mati', name: 'mati', port: 12353, running: false },
        ],
        probeImpl: async () => ({ status: 'up', httpCode: 200, ms: 2, error: null }),
      });
      const realWriteSync = fs.writeFileSync;
      let healthWrites = 0;
      fs.writeFileSync = function (file, ...rest) {
        if (String(file).includes('health.json')) healthWrites++;
        return realWriteSync.call(fs, file, ...rest);
      };
      try { await healthC.checkAll(); } finally { fs.writeFileSync = realWriteSync; }
      const healthFileC = JSON.parse(fs.readFileSync(path.join(healthDirC, 'health.json'), 'utf8'));
      check('stageC health: persist sekali per checkAll + prune layanan terhapus, yang mati dipertahankan',
        healthWrites === 1 && !('server:sudah-dihapus' in healthFileC)
        && healthFileC['server:a'].status === 'up' && healthFileC['server:b'].status === 'up',
        JSON.stringify({ healthWrites, keys: Object.keys(healthFileC) }));

      // Static gzip + ETag app.js/style.css lewat HTTP mentah.
      const rawGet = (p, headers) => new Promise((resolve, reject) => {
        http.get(BASE + p, { headers }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on('error', reject);
      });
      const gzRes = await rawGet('/app.js', { 'Accept-Encoding': 'gzip' });
      const zlibC = require('zlib');
      const gzOk = gzRes.status === 200 && gzRes.headers['content-encoding'] === 'gzip'
        && !!gzRes.headers.etag && gzRes.headers.vary === 'Accept-Encoding'
        && zlibC.gunzipSync(gzRes.body).toString('utf8') === appC;
      const notModified = await rawGet('/app.js', { 'Accept-Encoding': 'gzip', 'If-None-Match': gzRes.headers.etag });
      const cssRes = await rawGet('/style.css', { 'Accept-Encoding': 'identity' });
      check('stageC static: app.js gzip+ETag+304, style.css ETag identitas',
        gzOk && notModified.status === 304 && notModified.body.length === 0
        && cssRes.status === 200 && !!cssRes.headers.etag && !cssRes.headers['content-encoding'],
        JSON.stringify({ gz: gzRes.headers['content-encoding'], etag: gzRes.headers.etag, nm: notModified.status, cssEtag: cssRes.headers.etag }));

      // Wallpaper stream: open() memberi path untuk streamFile server.
      const { createWallpaper: createWallpaperC } = require('../lib/wallpaper');
      const wpDirC = fs.mkdtempSync(path.join(tmp, 'wallpaper-stagec-'));
      const wpC = createWallpaperC(wpDirC);
      const pngC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3]);
      wpC.save(pngC, 'image/png');
      const openedC = wpC.open();
      const serverSrcC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      check('stageC wallpaper: disajikan stream (open+streamFile), bukan buffer penuh',
        !!openedC && openedC.mime === 'image/png' && openedC.size === pngC.length
        && fs.readFileSync(openedC.file).equals(pngC)
        && serverSrcC.includes('wallpaper.open()') && !serverSrcC.includes('wallpaper.read()'));

      check('stageC frontend poller: hidden+inflight status/history/tunnel, xterm defer berurutan',
        appC.includes('if (statusInFlight || (!force && document.hidden)) return')
        && appC.includes('if (historyInFlight || (!force && document.hidden)) return')
        && appC.includes('if (document.hidden || tunnelPollInFlight) return')
        && htmlC.includes('<script src="vendor/xterm.min.js" defer></script>')
        && htmlC.includes('<script src="vendor/addon-fit.min.js" defer></script>')
        && htmlC.includes('<script src="app.js" defer></script>')
        && htmlC.indexOf('vendor/xterm.min.js') < htmlC.indexOf('src="app.js"'));

      check('stageC frontend galeri/editor/log/glass: antrean thumb 3 + canvas dua sisi + decoding async + toggle prev/current + skip unchanged + slider rAF/change',
        appC.includes('const THUMB_MAX_CONCURRENT = 3')
        && appC.includes('320 / video.videoWidth, 320 / video.videoHeight')
        && appC.includes('decoding="async"') && appC.includes("img.decoding = 'async'")
        && appC.includes('editorPrevLineEl.classList.remove')
        && !appC.includes("lineEls[i].classList.toggle('current'")
        && appC.includes('if (pre.textContent !== text)')
        && appC.includes('requestAnimationFrame(() => {')
        && appC.includes('el.onchange = (e) => { glassCfg[key] = Number(e.target.value); saveGlassCfg();'));

      const mockC = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('stageC demo: sqlite tables + backup server + cf tunnels + uptimeSec + unknown 404 jujur + foto data-URI + video/audio jujur',
        mockC.includes("'/api/databases/sqlite/tables'")
        && mockC.includes('serverBackups') && mockC.includes("'/api/tunnel/cf/tunnels'")
        && mockC.includes('uptimeSec: 93784')
        && mockC.includes('tidak disimulasikan di demo KeiNode')
        && !mockC.includes("else if (method === 'GET') data = { ok: true }")
        && mockC.includes('demoPhotoUri') && mockC.includes('data:image/svg+xml')
        && mockC.includes('tidak punya berkas sungguhan untuk diputar'));

      const fiturC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'fitur.md'), 'utf8');
      const mulaiC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'mulai-cepat.md'), 'utf8');
      const arsC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'arsitektur.md'), 'utf8');
      check('stageC docs/Bantuan: Kaca+gauge empat + Pinggy + root Penyimpanan/storage selaras',
        fiturC.includes('gauge CPU/RAM/Penyimpanan/Baterai')
        && fiturC.includes('**Penyimpanan** (`storage/shared`')
        && mulaiC.includes('Tunnel Pinggy gratis') && mulaiC.includes('termux-setup-storage')
        && arsC.includes('pinggy.js') && arsC.includes('wallpaper.js')
        && htmlC.includes('gauge CPU/RAM/Penyimpanan/Baterai, dan widget Jaringan/Uptime/Suhu baterai/Beban CPU'));

      check('stageC versi: 0.43.0 di semua permukaan',
        require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1'
        && mockC.includes("var VERSION = '0.47.1'")
        && fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8').includes('versi-0.47.1')
        && fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8').includes('## v0.43.0'));
    }


    // --- v0.43.0: lima tema baru (Windows + macOS) ---
    {
      const htmlT = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const cssT = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const appT = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      check('tema v0.43.0 win11: Fluent akrilik + wallpaper bersama + hero',
        htmlT.includes('data-theme-choice="win11"') && htmlT.includes('Windows 11 Fluent')
        && cssT.includes('[data-theme="win11"]') && cssT.includes('[data-theme="win11"] body::before')
        && cssT.includes('[data-theme="win11"] [data-widget="cpu"] .gauge-fill'));
      check('tema v0.43.0 win7: Aero glossy + wallpaper bersama',
        htmlT.includes('data-theme-choice="win7"') && htmlT.includes('Windows 7 Aero')
        && cssT.includes('[data-theme="win7"] .card') && cssT.includes('inset 0 1px 0 rgba(255,255,255,.8)'));
      check('tema v0.43.0 winxp: Luna bilah judul biru + latar tetap',
        htmlT.includes('data-theme-choice="winxp"') && htmlT.includes('Windows XP Luna')
        && cssT.includes('[data-theme="winxp"] .card>h3:first-child') && cssT.includes('#245edb'));
      check('tema v0.43.0 win95: retro bevel + navy + teal',
        htmlT.includes('data-theme-choice="win95"') && htmlT.includes('Windows 95 Retro')
        && cssT.includes('[data-theme="win95"] body{background:#008080}') && cssT.includes('#000080'));
      check('tema v0.43.0 macos: kaca putih + titik lampu + dock',
        htmlT.includes('data-theme-choice="macos"') && cssT.includes('[data-theme="macos"] .card::before')
        && cssT.includes('#ff5f57') && cssT.includes('[data-theme="macos"] .floating-nav{border-radius:24px}'));
      check('tema v0.43.0 pemilih: grid swatch + cycle 8 + pre-paint + guide/demo/versi',
        htmlT.includes('theme-swatch') && htmlT.includes("'win11','win7','winxp','win95','macos'")
        && appT.includes("const THEME_ORDER = ['light', 'dark', 'glass', 'win11', 'win7', 'winxp', 'win95', 'macos']")
        && appT.includes('Delapan tema, satu panel')
        && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8').includes("var VERSION = '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      // QA lane: guard per-tema jangan cuma "selector ada" — tiap tema baru
      // wajib lengkap di semua permukaan (tombol, swatch, label, warna
      // theme-color app+pre-paint, teks aktif putih di atas --active pekat),
      // kalau satu hilang tema itu setengah jadi tapi guard lama tetap hijau.
      const themeLabels43 = { win11: 'Windows 11 Fluent', win7: 'Windows 7 Aero', winxp: 'Windows XP Luna', win95: 'Windows 95 Retro', macos: 'macOS' };
      check('tema v0.43.0 lengkap per tema: tombol+swatch+label+theme-color+aktif terbaca',
        (htmlT.match(/data-theme-choice=/g) || []).length === 8
        && Object.keys(themeLabels43).every((t) =>
          htmlT.includes(`data-theme-choice="${t}"`)
          && cssT.includes(`.theme-choice[data-theme-choice="${t}"] .theme-swatch`)
          && cssT.includes(`[data-theme="${t}"] .theme-choice.active`)
          && appT.includes(`${t}: '${themeLabels43[t]}'`))
        && appT.includes("win11: '#eef4fb', win7: '#7fb6c9', winxp: '#245edb', win95: '#008080', macos: '#f5f5f7'")
        && htmlT.includes("win11:'#eef4fb', win7:'#7fb6c9', winxp:'#245edb', win95:'#008080', macos:'#f5f5f7'"));
      check('tema v0.43.0 partisi latar: wallpaper hanya glass/win11/win7/macos, XP+95 latar tetap',
        appT.includes("const WALLPAPER_THEMES = ['glass', 'win11', 'win7', 'macos']")
        && htmlT.includes("['glass','win11','win7','macos']")
        && appT.includes("glassBox.classList.toggle('hidden', !WALLPAPER_THEMES.includes(t))")
        && cssT.includes('[data-theme="win95"] body{background:#008080}'));
      check('tema v0.43.0 a11y pemilih: target >=44px, aria-pressed sinkron, cycle modulo, reduced-motion utuh',
        cssT.includes('.theme-choice{flex-direction:column;gap:6px;padding:10px 8px;min-height:76px')
        && appT.includes("b.setAttribute('aria-pressed', active ? 'true' : 'false')")
        && appT.includes('THEME_ORDER[(idx + 1) % THEME_ORDER.length]')
        && cssT.includes('@media (prefers-reduced-motion: reduce)')
        && cssT.includes('animation-duration:.01ms!important'));
      // Titik lampu macOS absolut di pojok kartu: judul WAJIB digeser dan
      // kartu tanpa judul tidak boleh ditimpa (QA screenshot v0.43-macos).
      check('tema v0.43.0 macos titik lampu: judul digeser, kartu tanpa judul bebas titik',
        cssT.includes('[data-theme="macos"] .card>h3:first-child')
        && cssT.includes('padding-left:64px')
        && cssT.includes(':not(:has(>h3:first-child,>h1:first-child,>summary:first-child))::before{content:none}'));
      check('audit tampilan v0.43.1: segmented tak menyusut + teks aktif/notice putih + gauge 360 + seek transparan',
        cssT.includes('.files-search .segmented{flex:0 0 132px}')
        && cssT.includes('[data-theme="win95"] .logsrc.active{color:#fff}')
        && cssT.includes('[data-theme="macos"] .editor-notice{color:#fff')
        && cssT.includes('.glass-gauge{width:min(17.5vw,72px)}')
        && cssT.includes('[data-theme="macos"] .mp-volume{background:transparent')
        && htmlT.includes('for="wallpaperFile" tabindex="0"'));
    }


    // --- v0.44.2: custom widget Dashboard ---
    {
      const htmlW = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const cssW = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      const appW = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const mockW = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('widget v0.44.2 registry: 15 widget + bawaan sama seperti hero lama',
        ['clock', 'cpu', 'ram', 'disk', 'battery', 'network', 'uptime', 'temp', 'load',
          'processes', 'servers-online', 'notes', 'shortcuts', 'speedtest', 'schedules']
          .every((id) => appW.includes("id: '" + id + "'"))
        && appW.includes("{ id: 'clock', size: 'wide' }, { id: 'cpu', size: 'small' }, { id: 'ram', size: 'small' }")
        && htmlW.includes('id="widgetGrid"') && htmlW.includes('Atur Widget')
        && htmlW.includes('id="widgetAddPanel"') && htmlW.includes('Reset Bawaan'));
      check('widget v0.44.2 mode edit: goyang+outline, sembunyikan, ukuran, tambah, reset',
        cssW.includes('.widget-grid.editing .widget{outline:2px dashed var(--focus)')
        && cssW.includes('@keyframes widgetWiggle')
        && appW.includes("data-widget-act=\"hide\"") && appW.includes("data-widget-act=\"size\"")
        && appW.includes('data-widget-add=') && appW.includes('Susunan widget dikembalikan ke bawaan')
        && appW.includes('setWidgetEdit(true)') && htmlW.includes('Atur Widget Dashboard'));
      check('widget v0.44.2 seret urutan sentuh/mouse + fallback naik/turun a11y',
        appW.includes("addEventListener('pointerdown'") && appW.includes("addEventListener('pointermove'")
        && appW.includes('setPointerCapture') && appW.includes('applyRenderedOrder(ids)')
        && appW.includes('function moveWidget(id, dir)')
        && appW.includes('aria-label="Pindahkan widget')
        && cssW.includes('touch-action:none'));
      check('widget v0.44.2 persist per perangkat + layout rusak kembali bawaan',
        appW.includes("const WIDGET_KEY = 'keinode-widgets'")
        && appW.includes('localStorage.setItem(WIDGET_KEY, JSON.stringify(widgetLayout))')
        && appW.includes('function loadWidgetLayout()')
        && appW.includes('WIDGET_DEFAULT.map((x) => ({ ...x }))'));
      check('widget v0.44.2 gerbang izin: pemilik/server tidak bocor ke tamu, tanpa polling baru',
        appW.includes("gate: 'owner'") && appW.includes("gate: 'servers'")
        && appW.includes("if (w.gate === 'owner') return isOwner();")
        && appW.includes("if (w.gate === 'servers') return hasPerm('serversView');")
        && appW.includes('widgetData.status = s;') && appW.includes('widgetData.processes = list;')
        && appW.includes('widgetData.notes = notes;') && appW.includes('widgetData.speed = d;')
        && appW.includes('widgetData.schedules = jobs;')
        && !appW.includes('setInterval(updateWidgetBodies'));
      check('widget v0.44.2 panduan/Bantuan/demo/versi selaras',
        appW.includes("'widget': { title: 'Widget Dashboard'")
        && htmlW.includes('<strong>Widget Dashboard:</strong>')
        && !htmlW.includes('data-guide="widget"')
        && mockW.includes("var VERSION = '0.47.1'") && mockW.includes("version: '0.44.2', title: 'Tombol panduan Dashboard dihapus'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1'
        && fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8').includes('versi-0.47.1'));
      check('widget v0.44.2 toggle di Pengaturan + mode edit tetap bisa scroll, seret handle/tahan',
        (htmlW.match(/id="widgetEditBtn"/g) || []).length === 1
        && htmlW.indexOf('id="widgetEditBtn"') > htmlW.indexOf('id="themeCard"')
        && htmlW.includes('id="widgetDoneBtn"')
        && cssW.includes('.widget-grid.editing .widget{outline:2px dashed var(--focus);outline-offset:2px;animation:widgetWiggle .28s ease-in-out infinite alternate;touch-action:pan-y')
        && cssW.includes('.widget-drag-handle{touch-action:none')
        && appW.includes('data-widget-drag=') && appW.includes('}, 350);')
        && appW.includes("showView('dashboard'); setWidgetEdit(true)"));
      check('v0.44.2 tombol panduan widget Dashboard dihapus, topik Bantuan + panduan view lain tetap',
        !htmlW.includes('data-guide="widget"') && !htmlW.includes('class="widget-bar"')
        && !cssW.includes('.widget-bar{')
        && appW.includes("'widget': { title: 'Widget Dashboard'")
        && htmlW.includes('<strong>Widget Dashboard:</strong>')
        && htmlW.includes('data-guide="riwayat"') && htmlW.includes('data-guide="berkas"')
        && htmlW.includes('data-guide="tema"'));
      // Regresi boot v0.44.2: updateGlassClock() dipanggil top-level
      // sebelum `let widgetClockEls`/`let clockPartsCache` dideklarasikan
      // -> ReferenceError TDZ membunuh script sebelum checkAuth(),
      // spinner boot berputar selamanya di HP pemilik. Deklarasi cache
      // jam WAJIB mendahului panggilan top-level pertama, dan penjaga
      // boot di index.html menampilkan pesan bila app.js gagal jalan.
      check('v0.44.3 regresi boot: deklarasi cache jam sebelum panggilan top-level + penjaga boot',
        appW.indexOf('let widgetClockEls') > -1
        && appW.indexOf('let widgetClockEls') < appW.indexOf('\nupdateGlassClock();')
        && appW.indexOf('let clockPartsCache') > -1
        && appW.indexOf('let clockPartsCache') < appW.indexOf('\nupdateGlassClock();')
        && htmlW.includes('KeiNode gagal dimuat')
        && htmlW.includes("document.getElementById('bootView')")
        && mockW.includes("version: '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      check('v0.44.4 widget jam tanpa label terlihat, isi rata tengah, aria/title tetap',
        appW.includes("id: 'clock', label: 'Jam & Sapaan', icon: 'clock', size: 'wide', hideLabel: true")
        && appW.includes('w.hideLabel ? \'\' : `<div class="widget-label">')
        && appW.includes('aria-label="Widget ${esc(w.label)}" title="${esc(w.label)}"')
        && cssW.includes('[data-widget="clock"] .widget-body{text-align:center}')
        && cssW.includes('.w-clock-greet{') && cssW.includes('text-align:center}')
        && cssW.includes('.w-clock-date{text-align:center}')
        && mockW.includes("version: '0.47.1'")
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      check('v0.44.5 aksi galeri tile+viewer/player: hapus permanen, unduh, bagikan, info',
        appW.includes('data-gal-act=') && appW.includes('openGalleryActions')
        && appW.includes("api('/api/gallery/delete'")
        && appW.includes("confirm('Hapus ' + it.name + ' permanen? Berkas langsung dihapus dan tidak bisa dipulihkan.')")
        && appW.includes("toast(it.name + ' dihapus', 'success')")
        && appW.includes("openSharePanel(rel, 'storage')")
        && htmlW.includes('id="galleryActionDialog"') && htmlW.includes('id="mpActions"')
        && htmlW.includes('id="galleryActions"') && htmlW.includes('> Hapus permanen</button>') && htmlW.includes('> Buat link berbagi</button>') && htmlW.includes('> Detail berkas</button>') && !htmlW.includes('Hapus ke Tong Sampah')
        && cssW.includes('.gal-action-btn{position:absolute')
        && fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').includes("p === '/api/gallery/delete'")
        && fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').includes('gallery.removeFile(b.folder, b.path)')
        && !fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').includes("trashForRoot('storage').move(rel)")
        && mockW.includes("path === '/api/gallery/delete'"));
      // --- v0.45.0: sinkron tema ke akun ---
      {
        const appearanceBody = {
          sync: true,
          appearance: {
            theme: 'win11',
            glass: { preset: 'senja', dim: 999, cardOpacity: 5, cardBlur: 0, blur: true, useWallpaper: true },
            widgets: [{ id: 'clock', size: 'wide' }, { id: 'cpu', size: 'small' }],
          },
        };
        const appSave = await req('POST', '/api/appearance', appearanceBody);
        const appGet = await req('GET', '/api/appearance');
        const appBadTheme = await req('POST', '/api/appearance', { sync: true, appearance: { ...appearanceBody.appearance, theme: 'hacked' } });
        const appBadWidget = await req('POST', '/api/appearance', { sync: true, appearance: { ...appearanceBody.appearance, widgets: [{ id: '__proto__', size: 'small' }] } });
        const appBadSync = await req('POST', '/api/appearance', { sync: 'yes' });
        check('v0.45.0 appearance simpan/ambil per akun + validasi nilai (jepit slider, tolak tema/widget asing)',
          appSave.status === 200 && appSave.data.sync === true
          && appGet.status === 200 && appGet.data.sync === true
          && appGet.data.appearance.theme === 'win11'
          && appGet.data.appearance.glass.preset === 'senja'
          && appGet.data.appearance.glass.dim === 85
          && appGet.data.appearance.glass.cardOpacity === 5
          && appGet.data.appearance.glass.cardBlur === 0
          && appGet.data.appearance.widgets.length === 2
          && appBadTheme.status === 400 && appBadWidget.status === 400 && appBadSync.status === 400,
          JSON.stringify(appGet.data).slice(0, 200));
        // Isolasi: pengguna terbatas baru mulai mati, catatannya
        // sendiri, dan tidak mengubah catatan pemilik (body yang
        // menunjuk username lain pun diabaikan).
        await req('POST', '/api/settings/users', { username: 'sinkronuji', password: 'password-sinkron', permissions: { dashboard: true } });
        const loginAs = async (username, password) => {
          const res = await fetch(BASE + '/api/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
          });
          const setCookie = res.headers.get('set-cookie') || '';
          return setCookie.split(';')[0];
        };
        const guestCookie = await loginAs('sinkronuji', 'password-sinkron');
        const guestReq = async (method, body) => {
          const res = await fetch(BASE + '/api/appearance', {
            method, headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
            body: body ? JSON.stringify(body) : undefined,
          });
          return { status: res.status, data: await res.json().catch(() => ({})) };
        };
        const guestBefore = await guestReq('GET');
        const guestSave = await guestReq('POST', {
          sync: true, username: 'pemilik',
          appearance: { theme: 'macos', glass: { preset: 'aurora', dim: 10, cardOpacity: 55, cardBlur: 18, blur: false, useWallpaper: false }, widgets: [{ id: 'ram', size: 'wide' }] },
        });
        const ownerAfter = await req('GET', '/api/appearance');
        const guestOff = await guestReq('POST', { sync: false });
        check('v0.45.0 appearance isolasi antar akun (tamu mulai mati, catatan sendiri, pemilik tak tertimpa)',
          !!guestCookie && guestBefore.status === 200 && guestBefore.data.sync === false
          && guestSave.status === 200 && guestSave.data.appearance.theme === 'macos'
          && ownerAfter.data.sync === true && ownerAfter.data.appearance.theme === 'win11'
          && guestOff.status === 200 && guestOff.data.sync === false
          && guestOff.data.appearance.theme === 'macos',
          JSON.stringify({ guestBefore: guestBefore.data, ownerAfter: ownerAfter.data }).slice(0, 200));
        await req('DELETE', '/api/settings/users/sinkronuji');
        await req('POST', '/api/appearance', { sync: false });
        check('v0.45.0 UI toggle sinkron + panduan tema/widget + demo mock appearance',
          htmlW.includes('id="themeSyncToggle"') && htmlW.includes('Sinkronkan tampilan ke akun')
          && appW.includes('loadAppearanceSync') && appW.includes('queueAppearanceSync')
          && appW.includes("api('/api/appearance'")
          && appW.includes('Sinkronkan tampilan ke akun')
          && mockW.includes("'/api/appearance'")
          && mockW.includes("version: '0.47.1'")
          && require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
      }

    }

      // --- v0.46.0: deploy ZIP Hosting + Jeda Live/sparkline/drag-drop + console ---
      {
        const htmlW = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const appW = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        const cssW = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
        const mockW = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
        const { createZip: mkZip } = require('../lib/zip');
        const deployReq = async (name, buf, overwrite) => {
          const res = await fetch(BASE + '/api/sites/deploy?name=' + encodeURIComponent(name) + (overwrite ? '&overwrite=1' : ''), {
            method: 'POST',
            headers: { 'Content-Type': 'application/zip', ...(cookie ? { Cookie: cookie } : {}) },
            body: buf,
          });
          return { status: res.status, data: await res.json().catch(() => ({})) };
        };
        // ZIP dengan satu folder teratas: prefix dikupas, situs dibuat + Start.
        const zipV1 = mkZip([
          { name: 'blogku/index.html', data: Buffer.from('<h1>Deploy V1</h1>') },
          { name: 'blogku/style.css', data: Buffer.from('body{color:red}') },
        ]);
        const dep1 = await deployReq('Blog Deploy Uji', zipV1, false);
        const depIndex = path.join(rootDir, 'sites', 'blog-deploy-uji', 'index.html');
        let depServed = '';
        for (let attempt = 0; attempt < 20 && dep1.data.port && !depServed.includes('Deploy V1'); attempt++) {
          depServed = await fetch('http://127.0.0.1:' + dep1.data.port + '/').then((r) => r.text()).catch(() => '');
          if (!depServed.includes('Deploy V1')) await sleep(250);
        }
        check('v0.46.0 deploy ZIP Hosting: folder teratas dikupas, situs dibuat + Start + tersaji',
          dep1.status === 201 && dep1.data.status === 'running' && dep1.data.redeploy === false
          && dep1.data.deployed && dep1.data.deployed.files === 2
          && fs.existsSync(depIndex) && fs.readFileSync(depIndex, 'utf8').includes('Deploy V1')
          && !fs.existsSync(path.join(rootDir, 'sites', 'blog-deploy-uji', 'blogku'))
          && depServed.includes('Deploy V1'),
          JSON.stringify(dep1).slice(0, 240));
        // Redeploy tanpa konfirmasi = 409; ZIP tanpa index.html gagal dan
        // situs lama utuh; redeploy sah mengganti isi.
        const depNoConfirm = await deployReq('Blog Deploy Uji', zipV1, false);
        const zipBad = mkZip([{ name: 'readme.txt', data: Buffer.from('tanpa index') }]);
        const depBad = await deployReq('Blog Deploy Uji', zipBad, true);
        const stillV1 = fs.existsSync(depIndex) && fs.readFileSync(depIndex, 'utf8').includes('Deploy V1');
        const zipV2 = mkZip([{ name: 'index.html', data: Buffer.from('<h1>Deploy V2</h1>') }]);
        const dep2 = await deployReq('Blog Deploy Uji', zipV2, true);
        const nowV2 = fs.existsSync(depIndex) && fs.readFileSync(depIndex, 'utf8').includes('Deploy V2')
          && !fs.existsSync(path.join(rootDir, 'sites', 'blog-deploy-uji', 'style.css'));
        check('v0.46.0 redeploy: tanpa konfirmasi 409, ZIP tanpa index.html gagal + situs lama utuh, redeploy sah mengganti isi',
          depNoConfirm.status === 409 && depNoConfirm.data.needsOverwrite === true
          && depBad.status === 400 && /index\.html/.test(depBad.data.error || '') && stillV1
          && dep2.status === 200 && dep2.data.redeploy === true && dep2.data.status === 'running' && nowV2,
          JSON.stringify({ depNoConfirm: depNoConfirm.status, depBad: depBad.status, dep2: dep2.status }).slice(0, 200));
        if (dep1.data.id) await req('DELETE', '/api/sites/' + dep1.data.id);
        check('v0.46.0 UI Jeda Live + sparkline widget + drag-drop Berkas/Hosting + panduan/demo',
          htmlW.includes('id="liveBadge"') && htmlW.includes('id="livePauseBtn"') && htmlW.includes('Jeda Live')
          && htmlW.includes('id="siteDrop"') && htmlW.includes('id="siteZipInput"')
          && appW.includes('livePaused') && appW.includes('Terakhir sinkron')
          && appW.includes('widgetSpark') && appW.includes('pushSpark')
          && appW.includes('queueUpload') && appW.includes("fileListEl.addEventListener('drop'")
          && appW.includes('handleSiteZip') && appW.includes('/api/sites/deploy')
          && appW.includes('Deploy ZIP satu langkah')
          && cssW.includes('.drop-zone') && cssW.includes('.widget-spark')
          && mockW.includes("'/api/sites/deploy'") && mockW.includes("version: '0.47.1'")
          && require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
        // Console pemasangan: banner + langkah + NO_COLOR/non-tty polos.
        const { spawnSync } = require('child_process');
        const cliOut = spawnSync(path.join(__dirname, '..', 'keinode'), [], {
          encoding: 'utf8', env: makeTestEnv({ NO_COLOR: '1' }),
        });
        const installSrc = fs.readFileSync(path.join(__dirname, '..', 'install.sh'), 'utf8');
        const startSrc = fs.readFileSync(path.join(__dirname, '..', 'start.sh'), 'utf8');
        const cliSrc = fs.readFileSync(path.join(__dirname, '..', 'keinode'), 'utf8');
        check('v0.46.0 console install/start/CLI: banner smslant, langkah [n/5], NO_COLOR + pipe tanpa ANSI',
          [installSrc, startSrc, cliSrc].every((src) => src.includes('print_banner()')
            && src.includes('NO_COLOR') && src.includes('[ -t 1 ]'))
          && installSrc.includes('step 1 5') && installSrc.includes('step 5 5')
          && installSrc.includes('Ringkasan:')
          && cliOut.status === 0 && (cliOut.stdout || '').includes('KEINODE')
          && (cliOut.stdout || '').includes('Pakai: keinode')
          && !(cliOut.stdout || '').includes('\x1b['),
          JSON.stringify(cliOut.stdout || '').slice(0, 200));
      }

    // --- v0.47.0: tampilan CLI 1-5 (TUI/status kaya/spinner/doctor/logs -f) ---
    {
      const cli = require('../lib/cli');
      const plain = cli.makeColors(false);
      const colored = cli.makeColors(true);
      check('v0.47.0 unit CLI: format uptime/byte/bar, warna log per level, menu + navigasi melingkar',
        cli.formatUptime(90061) === '1 hari 1 jam' && cli.formatUptime(3661) === '1 jam 1 mnt'
        && cli.formatUptime(61) === '1 mnt 1 dtk' && cli.formatBytes(1610612736) === '1.5 GB'
        && cli.bar(50, 10) === '█████░░░░░' && cli.bar(150, 4) === '████'
        && cli.colorizeLogLine('ERROR gagal', plain) === 'ERROR gagal'
        && cli.colorizeLogLine('ERROR gagal', colored).includes('\x1b[31m')
        && cli.colorizeLogLine('WARN hati-hati', colored).includes('\x1b[33m')
        && cli.colorizeLogLine('[ok] KeiNode jalan', colored).includes('\x1b[32m')
        && cli.MENU_ITEMS.map((i) => i.id).join(',') === 'status,start,stop,restart,logs,tunnel,doctor,quit'
        && cli.nextIndex(0, -1, 8) === 7 && cli.nextIndex(7, 1, 8) === 0
        && cli.parseArgs(['logs', '-f', '--lines', '5']).follow === true);

      // Status/doctor/logs fungsional lewat shell CLI, folder temp
      // terisolasi (KEINODE_DATA_DIR/CONFIG_DIR), tanpa terminal:
      // keluaran kaya tapi polos tanpa ANSI.
      const { spawnSync } = require('child_process');
      const cliData = path.join(tmp, 'cli-data');
      const cliConfig = path.join(tmp, 'cli-config');
      fs.mkdirSync(cliData, { recursive: true });
      fs.mkdirSync(cliConfig, { recursive: true });
      fs.writeFileSync(path.join(cliData, 'keinode.log'),
        'baris biasa\n[ok] KeiNode jalan\nWARN hati-hati\nERROR gagal total\n');
      const cliPort = await freePort();
      const cliEnv = makeTestEnv({
        PORT: String(cliPort), KEINODE_DATA_DIR: cliData, KEINODE_CONFIG_DIR: cliConfig,
      });
      const runCli = (args) => spawnSync(path.join(__dirname, '..', 'keinode'), args, {
        encoding: 'utf8', env: cliEnv, timeout: 30000,
      });
      const stOut = runCli(['status']);
      const docOut = runCli(['doctor']);
      const logOut = runCli(['logs', '2']);
      const logBad = runCli(['logs', 'abc']);
      check('v0.47.0 status kaya + doctor + logs n: panel/CPU/RAM/proses, ringkasan + saran, polos tanpa ANSI',
        stOut.status === 0 && (stOut.stdout || '').includes('stopped')
        && (stOut.stdout || '').includes('Panel    : http://127.0.0.1:' + cliPort)
        && (stOut.stdout || '').includes('CPU      :') && (stOut.stdout || '').includes('RAM      :')
        && (stOut.stdout || '').includes('Baterai  :') && (stOut.stdout || '').includes('Proses   :')
        && !(stOut.stdout || '').includes('\x1b[')
        && docOut.status === 0 && (docOut.stdout || '').includes('KEINODE DOCTOR')
        && (docOut.stdout || '').includes('Node.js') && (docOut.stdout || '').includes('Termux:Boot')
        && (docOut.stdout || '').includes('Ringkasan:') && (docOut.stdout || '').includes('-> ')
        && logOut.status === 0 && (logOut.stdout || '').includes('ERROR gagal total')
        && !(logOut.stdout || '').includes('baris biasa') && !(logOut.stdout || '').includes('\x1b[')
        && logBad.status === 2,
        JSON.stringify({ st: stOut.stdout, doc: (docOut.stdout || '').slice(-200) }).slice(0, 400));

      // logs -f: baris baru yang ditambahkan muncul, SIGINT berhenti bersih.
      const followChild = spawn(path.join(__dirname, '..', 'keinode'), ['logs', '-f'], {
        env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let followOut = '';
      followChild.stdout.on('data', (d) => { followOut += d; });
      await sleep(600);
      fs.appendFileSync(path.join(cliData, 'keinode.log'), 'baris follow uji\n');
      const followSeen = await waitFor(() => followOut.includes('baris follow uji'), 5000, 150);
      followChild.kill('SIGINT');
      const followStopped = await waitFor(() => followChild.exitCode !== null, 5000, 100);
      check('v0.47.0 logs -f: mengikuti baris baru + berhenti bersih saat SIGINT',
        followSeen && followStopped && followOut.includes('mengikuti log'),
        followOut.slice(-200));

      // TUI hanya terminal: tanpa argumen di pipe = usage polos;
      // spinner/progress hanya tty; dokumen/Bantuan/demo selaras.
      const cliSrc47 = fs.readFileSync(path.join(__dirname, '..', 'keinode'), 'utf8');
      const installSrc47 = fs.readFileSync(path.join(__dirname, '..', 'install.sh'), 'utf8');
      const cliJs47 = fs.readFileSync(path.join(__dirname, '..', 'lib', 'cli.js'), 'utf8');
      const noArg = runCli([]);
      const readme47 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
      const docs47 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'mulai-cepat.md'), 'utf8');
      const help47 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const mock47 = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      check('v0.47.0 TUI non-tty usage + spinner/progress tty + README/docs/Bantuan/demo/versi',
        noArg.status === 0 && (noArg.stdout || '').includes('Pakai: keinode {start|stop|restart|status|doctor|logs}')
        && (noArg.stdout || '').includes('menu interaktif') && !(noArg.stdout || '').includes('\x1b[')
        && cliSrc47.includes('spin_wait()') && cliSrc47.includes('[ -t 0 ] && [ -t 1 ]')
        && installSrc47.includes('progress bar')
        && cliJs47.includes('setRawMode(true)') && cliJs47.includes('setRawMode(false)')
        && cliJs47.includes("s === 'q'") && cliJs47.includes("s === 'j'") && cliJs47.includes("s === 'k'")
        && readme47.includes('keinode doctor') && readme47.includes('keinode logs -f')
        && docs47.includes('keinode doctor') && docs47.includes('menu interaktif')
        && help47.includes('keinode doctor') && help47.includes('menu interaktif')
        && mock47.includes("var VERSION = '0.47.1'") && mock47.includes('Tampilan CLI')
        && require('../package.json').version === '0.47.1'
        && require('../lib/changelog').CHANGELOG[0].version === '0.47.1');
    }

    // --- v0.47.1: audit + rapihkan (guard perilaku) ---
    {
      const { createZip: mkZip471 } = require('../lib/zip');
      const { createFiles: createFiles471 } = require('../lib/files');
      const { createSites: createSites471 } = require('../lib/sites');
      const { spawnSync: spawnSync471 } = require('child_process');
      const throws471 = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
      const stubProcesses471 = () => {
        const list471 = [];
        return {
          list: () => list471,
          register: (def) => list471.push({ ...def, status: 'stopped', pid: null }),
          update: (patch) => { const r = list471.find((x) => x.name === patch.name); if (r) Object.assign(r, patch); },
          start: (name) => { const r = list471.find((x) => x.name === name); if (r) { r.status = 'running'; r.pid = 4242; } },
          stop: async (name) => { const r = list471.find((x) => x.name === name); if (r) { r.status = 'stopped'; r.pid = null; } },
          unregister: (name) => { const i = list471.findIndex((x) => x.name === name); if (i >= 0) list471.splice(i, 1); },
        };
      };
      const mkSites471 = (label) => {
        const base = fs.mkdtempSync(path.join(tmp, 'v471-' + label + '-'));
        const root = path.join(base, 'root'); const data = path.join(base, 'data');
        const config = path.join(base, 'config');
        fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(data, { recursive: true });
        fs.mkdirSync(config, { recursive: true });
        const sites = createSites471(data, {
          files: createFiles471(root), processes: stubProcesses471(),
          getLanMode: () => false, getLanIp: () => null,
          configDir: config, homeDir: base, panelPort: 8080,
        });
        return { base, root, data, config, sites };
      };
      const zip471 = (html) => mkZip471([{ name: 'index.html', data: Buffer.from(html) }]);

      // Deploy: port bentrok/tidak sah ditolak SEBELUM tukar, isi lama utuh;
      // deploy ulang mempertahankan port sendiri sah.
      {
        const f = mkSites471('port');
        const a = await f.sites.deployZip({ name: 'Situs A', port: 18101 }, zip471('<h1>A1</h1>'));
        const b = await f.sites.deployZip({ name: 'Situs B', port: 18102 }, zip471('<h1>B1</h1>'));
        const clash = await throws471(() => f.sites.deployZip(
          { name: 'Situs A', port: 18102, overwrite: true }, zip471('<h1>A2</h1>')));
        const invalid = await throws471(() => f.sites.deployZip(
          { name: 'Situs C', port: 'abc' }, zip471('<h1>C</h1>')));
        const keep = await f.sites.deployZip(
          { name: 'Situs A', port: 18101, overwrite: true }, zip471('<h1>A2</h1>'));
        check('v0.47.1 deploy ZIP: port bentrok/tidak sah ditolak sebelum tukar + isi lama utuh, port sendiri boleh dipertahankan',
          a.port === 18101 && b.port === 18102 && !!clash && /sudah dipakai/.test(clash.message)
          && !!invalid && fs.readFileSync(path.join(f.root, 'sites', 'situs-a', 'index.html'), 'utf8').includes('A2')
          && keep.port === 18101 && keep.redeploy === true
          && !fs.existsSync(path.join(f.root, 'sites', 'situs-c')));
      }
      // Deploy: symlink sites/target keluar jail ditolak, target luar utuh;
      // slug menabrak root situs lain ditolak; create root duplikat ditolak.
      {
        const f = mkSites471('link');
        const outside = path.join(f.base, 'luar');
        fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'index.html'), 'LUAR');
        fs.symlinkSync(outside, path.join(f.root, 'sites'));
        const esc1 = await throws471(() => f.sites.deployZip({ name: 'Kabur' }, zip471('<h1>X</h1>')));
        fs.unlinkSync(path.join(f.root, 'sites'));
        fs.mkdirSync(path.join(f.root, 'sites'));
        fs.symlinkSync(outside, path.join(f.root, 'sites', 'kabur'));
        const esc2 = await throws471(() => f.sites.deployZip({ name: 'Kabur', overwrite: true }, zip471('<h1>X</h1>')));
        check('v0.47.1 deploy ZIP: symlink sites/target keluar jail ditolak + folder luar tidak disentuh',
          !!esc1 && !!esc2 && fs.readFileSync(path.join(outside, 'index.html'), 'utf8') === 'LUAR'
          && f.sites.list().length === 0);
        const g = mkSites471('slug');
        fs.mkdirSync(path.join(g.root, 'manual'), { recursive: true });
        fs.writeFileSync(path.join(g.root, 'manual', 'index.html'), 'MANUAL');
        const manual = g.sites.create({ name: 'Manual', path: 'manual', port: 18111 });
        const dupCreate = await throws471(() => g.sites.create({ name: 'Manual Dua', path: 'manual', port: 18112 }));
        // Situs bernama lain yang slug-nya = root situs Manual tidak ada;
        // tabrakan slug: buat situs root sites/terpakai lalu deploy nama
        // lain yang slug-nya sama persis ke root itu.
        const first = await g.sites.deployZip({ name: 'Terpakai', port: 18113 }, zip471('<h1>T1</h1>'));
        fs.renameSync(path.join(g.data, 'sites.json'), path.join(g.data, 'sites.bak'));
        const renamed = JSON.parse(fs.readFileSync(path.join(g.data, 'sites.bak'), 'utf8'));
        renamed.sites.find((s) => s.id === first.id).name = 'Nama Lain';
        fs.writeFileSync(path.join(g.data, 'sites.json'), JSON.stringify(renamed));
        const slugClash = await throws471(() => g.sites.deployZip(
          { name: 'Terpakai', port: 18114, overwrite: true }, zip471('<h1>T2</h1>')));
        check('v0.47.1 situs: create root duplikat + deploy slug menabrak root situs lain ditolak, situs lama utuh',
          !!manual && !!dupCreate && /sudah menjadi root/.test(dupCreate.message)
          && !!slugClash && slugClash.statusCode === 409 && !slugClash.needsOverwrite
          && fs.readFileSync(path.join(g.root, 'sites', 'terpakai', 'index.html'), 'utf8').includes('T1'));
      }
      // Deploy: pencatatan store gagal sesudah tukar -> cadangan dikembalikan.
      {
        const f = mkSites471('rollback');
        fs.mkdirSync(path.join(f.root, 'sites', 'gagal-catat'), { recursive: true });
        fs.writeFileSync(path.join(f.root, 'sites', 'gagal-catat', 'index.html'), 'LAMA');
        fs.mkdirSync(path.join(f.data, 'sites.json')); // save() pasti gagal
        const err = await throws471(() => f.sites.deployZip(
          { name: 'Gagal Catat', overwrite: true }, zip471('<h1>BARU</h1>')));
        check('v0.47.1 deploy ZIP: gagal mencatat situs sesudah tukar mengembalikan isi lama',
          !!err && /isi lama dikembalikan/.test(err.message)
          && fs.readFileSync(path.join(f.root, 'sites', 'gagal-catat', 'index.html'), 'utf8') === 'LAMA');
      }
      // Appearance: hapus user membersihkan catatan; username sama dibuat
      // ulang mulai mati; login trim spasi tepi.
      {
        await req('POST', '/api/settings/users', { username: 'sinkronuji', password: 'password-sinkron', permissions: { dashboard: true } });
        const login471 = async (username, password) => {
          const res = await fetch(BASE + '/api/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
          });
          return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
        };
        const trimmed = await login471('  sinkronuji  ', 'password-sinkron');
        const get471 = async (ck) => {
          const res = await fetch(BASE + '/api/appearance', { headers: { Cookie: ck } });
          return { status: res.status, data: await res.json().catch(() => ({})) };
        };
        const before = await get471(trimmed.cookie);
        await req('DELETE', '/api/settings/users/sinkronuji');
        check('v0.47.1 appearance: deleteUser membersihkan catatan (user dibuat ulang mulai mati) + login username trim',
          trimmed.status === 200 && !!trimmed.cookie
          && before.status === 200 && before.data.sync === false && before.data.appearance === null,
          JSON.stringify(before.data).slice(0, 160));
      }
      // CLI: PORT ramah, doctor tanpa Node, NO_COLOR kosong, pid asing,
      // boot KEINODE_DIR installer + doctor verifikasi, tail seek.
      {
        const cli471 = require('../lib/cli');
        const badPort = spawnSync471(path.join(__dirname, '..', 'keinode'), ['status'], {
          encoding: 'utf8', env: makeTestEnv({ PORT: 'abc' }), timeout: 15000,
        });
        const badPort2 = spawnSync471(path.join(__dirname, '..', 'keinode'), ['doctor'], {
          encoding: 'utf8', env: makeTestEnv({ PORT: '70000' }), timeout: 15000,
        });
        const prevNoColor = process.env.NO_COLOR;
        process.env.NO_COLOR = '';
        const noColorEmpty = cli471.colorsEnabled({ isTTY: true }) === false;
        if (prevNoColor === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = prevNoColor;
        check('v0.47.1 CLI: PORT tidak valid gagal ramah + NO_COLOR kosong menonaktifkan warna',
          badPort.status === 2 && /PORT tidak valid/.test(badPort.stderr || '')
          && badPort2.status === 2 && /PORT tidak valid/.test(badPort2.stderr || '')
          && noColorEmpty && cli471.validPort('8080') === 8080 && cli471.validPort('0') === null);
        const noNodeBin = fs.mkdtempSync(path.join(tmp, 'v471-nonode-'));
        for (const tool of ['bash', 'dirname', 'readlink', 'mkdir', 'tr', 'sed', 'head', 'tail']) {
          try { fs.symlinkSync('/usr/bin/' + tool, path.join(noNodeBin, tool)); } catch { /* abaikan */ }
          try { fs.symlinkSync('/bin/' + tool, path.join(noNodeBin, tool)); } catch { /* abaikan */ }
        }
        const noNodeEnv = makeTestEnv({ PATH: noNodeBin });
        const docNoNode = spawnSync471('/bin/bash', [path.join(__dirname, '..', 'keinode'), 'doctor'], {
          encoding: 'utf8', env: noNodeEnv, timeout: 15000,
        });
        const stNoNode = spawnSync471('/bin/bash', [path.join(__dirname, '..', 'keinode'), 'status'], {
          encoding: 'utf8', env: noNodeEnv, timeout: 15000,
        });
        check('v0.47.1 CLI tanpa Node: doctor pesan jelas + status fallback sederhana',
          docNoNode.status === 1 && /Node\.js tidak ditemukan/.test(docNoNode.stderr || '')
          && /pkg install -y nodejs/.test(docNoNode.stderr || '')
          && stNoNode.status === 0 && /stopped|running/.test(stNoNode.stdout || ''),
          JSON.stringify({ doc: docNoNode.stderr, st: stNoNode.stdout }).slice(0, 240));
        // Pidfile menunjuk node server.js project lain: bukan KeiNode.
        const otherDir = fs.mkdtempSync(path.join(tmp, 'v471-other-'));
        fs.writeFileSync(path.join(otherDir, 'server.js'), 'setInterval(() => {}, 1000);\n');
        const other = spawn(process.execPath, ['server.js'], { cwd: otherDir, stdio: 'ignore' });
        const pidfile471 = path.join(__dirname, '..', 'data', 'keinode.pid');
        const prevPid = fs.existsSync(pidfile471) ? fs.readFileSync(pidfile471, 'utf8') : null;
        try {
          fs.mkdirSync(path.dirname(pidfile471), { recursive: true });
          fs.writeFileSync(pidfile471, String(other.pid));
          const stOther = spawnSync471(path.join(__dirname, '..', 'keinode'), ['status'], {
            encoding: 'utf8', env: makeTestEnv({ PORT: String(await freePort()) }), timeout: 30000,
          });
          check('v0.47.1 CLI pidfile: node server.js folder lain tidak dianggap KeiNode',
            (stOther.stdout || '').includes('stopped') && other.exitCode === null,
            (stOther.stdout || '').slice(0, 200));
        } finally {
          if (prevPid === null) { try { fs.unlinkSync(pidfile471); } catch { /* abaikan */ } }
          else fs.writeFileSync(pidfile471, prevPid);
          other.kill('SIGKILL');
        }
        // Installer menulis KEINODE_DIR $PWD (termasuk spasi + &).
        const projDir = path.join(tmp, 'proj & uji 471');
        fs.mkdirSync(path.join(projDir, 'boot'), { recursive: true });
        for (const f of ['install.sh', 'keinode', 'start.sh', 'package.json']) {
          fs.copyFileSync(path.join(__dirname, '..', f), path.join(projDir, f));
        }
        fs.copyFileSync(path.join(__dirname, '..', 'boot', 'keinode-boot.sh'),
          path.join(projDir, 'boot', 'keinode-boot.sh'));
        const home471 = fs.mkdtempSync(path.join(tmp, 'v471-home-'));
        fs.mkdirSync(path.join(home471, '.termux', 'boot'), { recursive: true });
        const inst = spawnSync471('/bin/bash', ['./install.sh'], {
          cwd: projDir, encoding: 'utf8', timeout: 30000,
          env: makeTestEnv({ HOME: home471, PREFIX: '' }),
        });
        const bootOut = fs.readFileSync(path.join(home471, '.termux', 'boot', 'keinode-boot.sh'), 'utf8');
        const bootLine = bootOut.split('\n').find((l) => l.startsWith('KEINODE_DIR='));
        const bootCheck = spawnSync471('/bin/bash', ['-c',
          'eval "$1"; printf %s "$KEINODE_DIR"', 'x', bootLine || ''],
          { encoding: 'utf8', timeout: 15000 });
        check('v0.47.1 boot: installer menulis KEINODE_DIR $PWD project aktual',
          inst.status === 0 && bootOut.includes('KEINODE_DIR=')
          && bootCheck.stdout === projDir,
          JSON.stringify({ inst: inst.status, bootCheck: bootCheck.stdout }).slice(0, 240));
        // Doctor memverifikasi KEINODE_DIR boot terpasang.
        const bootHome = path.join(testHomeDir, '.termux', 'boot');
        fs.mkdirSync(bootHome, { recursive: true });
        fs.writeFileSync(path.join(bootHome, 'keinode-boot.sh'),
          '#!/bin/sh\nKEINODE_DIR="/folder/lama"\n');
        const docWrong = await cli471.runDoctor(0, 8080);
        fs.writeFileSync(path.join(bootHome, 'keinode-boot.sh'),
          '#!/bin/sh\nKEINODE_DIR="' + path.join(__dirname, '..') + '"\n');
        const docRight = await cli471.runDoctor(0, 8080);
        try { fs.unlinkSync(path.join(bootHome, 'keinode-boot.sh')); } catch { /* abaikan */ }
        const bootOf = (d) => (d.checks || d).find((c) => c.label === 'Termux:Boot');
        check('v0.47.1 doctor: KEINODE_DIR boot salah diperingatkan, benar dinyatakan ok',
          bootOf(docWrong) && bootOf(docWrong).level === 'warn'
          && bootOf(docRight) && bootOf(docRight).level === 'ok',
          JSON.stringify({ wrong: bootOf(docWrong), right: bootOf(docRight) }).slice(0, 240));
        // Tail log seek: berkas besar, hanya ekor yang kembali.
        const bigLog = path.join(tmp, 'v471-big.log');
        fs.writeFileSync(bigLog, 'x'.repeat(1024 * 1024) + '\nbaris-ekor-471\n');
        const { tailLinesFromFile } = require('../lib/logrotate');
        check('v0.47.1 tail log: helper seek mengembalikan ekor berkas besar',
          tailLinesFromFile(bigLog, 1).join('') === 'baris-ekor-471');
      }
      // WebDAV segmen titik.
      {
        const { createWebdav } = require('../lib/webdav');
        const base = fs.mkdtempSync(path.join(tmp, 'v471-dav-'));
        const root = path.join(base, 'root'); const config = path.join(base, 'config');
        fs.mkdirSync(path.join(root, '.ssh'), { recursive: true });
        fs.mkdirSync(config, { recursive: true });
        fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
        fs.writeFileSync(path.join(root, '.ssh', 'id'), 'kunci');
        fs.writeFileSync(path.join(root, 'biasa.txt'), 'halo');
        const dav = createWebdav({ configDir: config, files: createFiles471(root), panelPort: 8080 });
        const davPort = await freePort();
        await dav.updateSettings({ root: '', username: 'dav471', password: 'password-dav-471', port: davPort, readOnly: false });
        await dav.start();
        const auth471 = 'Basic ' + Buffer.from('dav471:password-dav-471').toString('base64');
        const davReq = (method, p, opts = {}) => fetch('http://127.0.0.1:' + davPort + p, {
          method, headers: { Authorization: auth471, ...(opts.headers || {}) }, body: opts.body,
        });
        const listing = await davReq('PROPFIND', '/', { headers: { Depth: '1' } }).then((r) => r.text());
        const getEnv = await davReq('GET', '/.env');
        const getSsh = await davReq('GET', '/.ssh/id');
        const putEnv = await davReq('PUT', '/.env2', { body: 'x' });
        const delEnv = await davReq('DELETE', '/.env');
        const moveEnv = await davReq('MOVE', '/biasa.txt', {
          headers: { Destination: 'http://127.0.0.1:' + davPort + '/.tersembunyi' },
        });
        const getNormal = await davReq('GET', '/biasa.txt');
        await dav.stop();
        check('v0.47.1 WebDAV: segmen titik tidak tampil + GET/PUT/DELETE/MOVE ditolak, berkas biasa jalan',
          !listing.includes('.env') && !listing.includes('.ssh') && listing.includes('biasa.txt')
          && getEnv.status === 403 && getSsh.status === 403 && putEnv.status === 403
          && delEnv.status === 403 && moveEnv.status === 403 && getNormal.status === 200
          && fs.readFileSync(path.join(root, '.env'), 'utf8') === 'SECRET=1');
      }
      // Proxy XFF + Pinggy argv + gallery folder + trash hash.
      {
        const proxyLib471 = require('../lib/proxy');
        const fwd471 = proxyLib471.forwardHeaders({
          headers: { host: 'a.local', 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
          socket: { remoteAddress: '192.168.1.9' },
        });
        check('v0.47.1 proxy: X-Forwarded-For ditimpa IP klien socket saja',
          fwd471['x-forwarded-for'] === '192.168.1.9');
        const { createPinggy: createPinggy471 } = require('../lib/pinggy');
        const { EventEmitter: EE471 } = require('events');
        let args471 = null;
        const pg471 = createPinggy471({
          detectImpl: () => ({ installed: true, version: 'OpenSSH_9.9' }),
          spawnImpl: (bin, args) => {
            args471 = args;
            const c = new EE471(); c.stdout = new EE471(); c.stderr = new EE471();
            c.pid = 999998; c.kill = () => true;
            return c;
          },
        });
        pg471.start({ mode: 'tcp', port: 8022 });
        pg471.stop();
        check('v0.47.1 pinggy: ssh tanpa pubkey/agent pemilik',
          ['PubkeyAuthentication=no', 'IdentitiesOnly=yes', 'IdentityAgent=none', 'ForwardAgent=no']
            .every((o) => args471.includes(o)));
        const { createGallery } = require('../lib/gallery');
        const galRoot = fs.mkdtempSync(path.join(tmp, 'v471-gal-'));
        fs.mkdirSync(path.join(galRoot, 'storage', 'shared', 'DCIM', 'folder.jpg'), { recursive: true });
        const gallery471 = createGallery(galRoot);
        const galErr = await throws471(() => gallery471.removeFile('DCIM', 'folder.jpg'));
        check('v0.47.1 galeri: folder bernama *.jpg ditolak error generik + folder utuh',
          !!galErr && galErr.message === 'Berkas tidak ditemukan'
          && fs.existsSync(path.join(galRoot, 'storage', 'shared', 'DCIM', 'folder.jpg')));
        const trash471 = require('../lib/trash');
        const src471 = path.join(tmp, 'v471-src.bin'); const dst471 = path.join(tmp, 'v471-dst.bin');
        const big471 = Buffer.alloc(2 * 1024 * 1024, 65);
        fs.writeFileSync(src471, big471); fs.writeFileSync(dst471, big471);
        const same471 = trash471._verifyTree(src471, dst471);
        const diff471 = Buffer.from(big471); diff471[diff471.length - 1] = 66;
        fs.writeFileSync(dst471, diff471);
        check('v0.47.1 trash verify: hash chunk membedakan isi beda seukuran berkas besar',
          same471 === true && trash471._verifyTree(src471, dst471) === false);
      }
      // Performa: history since, CPU cache, gzip+ETag index/xterm.
      {
        const histAll = await req('GET', '/api/history');
        const histFuture = await req('GET', '/api/history?since=9999999999999');
        const histBad = await req('GET', '/api/history?since=abc');
        const statusLib471 = require('../lib/status');
        const cpuT0 = Date.now();
        const cpuPair = await Promise.all([
          statusLib471._getCpuUsagePercent(), statusLib471._getCpuUsagePercent(),
        ]);
        const cpuAgain = await statusLib471._getCpuUsagePercent();
        check('v0.47.1 performa: history ?since= memotong server + CPU cache/single-flight',
          histAll.status === 200 && Array.isArray(histAll.data.points)
          && histFuture.status === 200 && histFuture.data.points.length === 0
          && histBad.status === 400
          && cpuPair[0] === cpuPair[1] && cpuAgain === cpuPair[0]
          && Date.now() - cpuT0 < 5000);
        const rawGet471 = (p, headers) => new Promise((resolve, reject) => {
          http.get(BASE + p, { headers: { Cookie: cookie, ...(headers || {}) } }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
          }).on('error', reject);
        });
        const idx471 = await rawGet471('/', { 'Accept-Encoding': 'gzip' });
        const idx304 = await rawGet471('/', {
          'Accept-Encoding': 'gzip', 'If-None-Match': idx471.headers.etag || '',
        });
        const xterm471 = await rawGet471('/vendor/xterm.min.js', { 'Accept-Encoding': 'gzip' });
        check('v0.47.1 performa: gzip+ETag index.html + xterm, If-None-Match 304',
          idx471.status === 200 && idx471.headers['content-encoding'] === 'gzip'
          && !!idx471.headers.etag && idx304.status === 304
          && xterm471.status === 200 && xterm471.headers['content-encoding'] === 'gzip'
          && !!xterm471.headers.etag,
          JSON.stringify({ idx: idx471.headers, xterm: xterm471.headers['content-encoding'] }).slice(0, 240));
      }
      // Frontend/microcopy + demo perilaku + versi.
      {
        const html471 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const app471 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
        const css471 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
        check('v0.47.1 frontend: Hosting dua jalur, sinkron tampilan, galeri label, JEDA·OFFLINE, busy deploy, toast/sheet',
          html471.indexOf('id="siteName"') < html471.indexOf('id="siteDrop"')
          && html471.includes('Jalur 1 — Deploy ZIP') && html471.includes('Jalur 2 — Folder yang sudah ada')
          && html471.includes('Sinkronkan tampilan ke akun') && html471.includes('Windows 95 Retro')
          && html471.includes('aria-live="polite"') && html471.includes('placeholder="Cari berkas…"')
          && app471.includes('JEDA·OFFLINE') && app471.includes('Maks ${max}%')
          && app471.includes('Mengumpulkan tren…') && app471.includes('setSiteDeployBusy')
          && app471.includes('cancelAppearanceSync') && app471.includes('appearanceGeneration')
          && app471.includes("'Situs di-Start'") && app471.includes('ketuk untuk ')
          && css471.includes('body.sheet-open .toast-box') && css471.includes('.gallery-folders')
          && css471.includes('mask-image') && css471.includes('[data-theme="win95"] .live-bar'));
        // Demo dijalankan di vm dengan stub browser minimal.
        const vm471 = require('vm');
        const sandbox471 = {
          console, setTimeout, clearTimeout, URL, Buffer,
          location: { href: 'https://demo.example/' },
          document: {
            addEventListener: () => {}, getElementById: () => null,
            querySelectorAll: () => [], documentElement: {},
            createElement: () => ({ style: {}, appendChild: () => {} }),
            body: { insertBefore: () => {}, firstChild: null },
          },
          fetch: async () => { throw new Error('real fetch'); },
          Response: class {
            constructor(body, opts) { this._body = body; this.status = (opts && opts.status) || 200; }
            async json() { return JSON.parse(this._body); }
            async text() { return this._body; }
          },
          Blob: class {}, XMLHttpRequest: class {}, WebSocket: class {},
        };
        sandbox471.window = sandbox471;
        vm471.createContext(sandbox471);
        vm471.runInContext(fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8'), sandbox471);
        const demoFetch = sandbox471.fetch;
        const galBefore = await demoFetch('/api/gallery?folder=DCIM/Camera&folders=1').then((r) => r.json());
        const galDel = await demoFetch('/api/gallery/delete', {
          method: 'POST', body: JSON.stringify({ folder: 'DCIM/Camera', path: 'IMG_contoh.jpg' }),
        });
        const galAfter = await demoFetch('/api/gallery?folder=DCIM/Camera&folders=1').then((r) => r.json());
        const appBad471 = await demoFetch('/api/appearance', {
          method: 'POST', body: JSON.stringify({ sync: true, appearance: { theme: 'hacked' } }),
        });
        const deployBad471 = await new Promise((resolve) => {
          const xhr = new sandbox471.XMLHttpRequest();
          xhr.open('POST', '/api/sites/deploy?name=Uji&port=8080');
          xhr.onload = () => resolve(xhr);
          xhr.send({ name: 'uji.zip', size: 100 });
        });
        check('v0.47.1 demo: gallery delete benar-benar menghapus + appearance/deploy validasi + label 0.44.3',
          galBefore.total === 2 && galDel.status === 200
          && galAfter.total === 1 && !galAfter.items.some((i) => i.path === 'IMG_contoh.jpg')
          && galAfter.folders.find((f) => f.id === 'DCIM/Camera').total === 1
          && appBad471.status === 400 && deployBad471.status === 400
          && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8')
            .includes("version: '0.44.3', title: 'Perbaikan boot macet'"));
        check('v0.47.1 versi: package/changelog/demo entri teratas selaras',
          require('../package.json').version === '0.47.1'
          && require('../lib/changelog').CHANGELOG[0].version === '0.47.1'
          && fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8')
            .includes("var VERSION = '0.47.1'"));
      }
    }

    // --- Demo statis GitHub Pages: mock + skrip build ada dan konsisten ---
    {
      const mock = fs.readFileSync(path.join(__dirname, '..', 'demo', 'mock.js'), 'utf8');
      const buildDemo = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-demo.js'), 'utf8');
      check('demo: mock API + terminal palsu + label DEMO, build menyuntikkan mock sebelum app.js',
        mock.includes("'/api/setup/status'")
        && mock.includes('Mode demo — perubahan tidak disimpan')
        && mock.includes('window.WebSocket = FakeWebSocket')
        && mock.includes('DEMO — data contoh')
        && buildDemo.includes("'<script src=\"mock.js\" defer></script>\\n<script src=\"app.js\" defer></script>'")
        && buildDemo.includes("'.nojekyll'"));
    }

    // --- v0.26.4: smoke test tidak pernah mengirim notifikasi asli ---
    // Stub termux-notification di depan PATH mencatat semua panggilan dari
    // server tes (termasuk backup fixture bkpsrv/konsol/luar di atas).
    // KEINODE_TEST=1 harus membuat log-nya tetap kosong.
    await sleep(300);
    const notifyCalls = fs.existsSync(notifyLog) ? fs.readFileSync(notifyLog, 'utf8').trim() : '';
    check('notifikasi v0.26.4: server tes (KEINODE_TEST=1) tidak memanggil termux-notification sama sekali',
      notifyCalls === '', notifyCalls.slice(0, 300));
    // Jumlah pemeriksaan dikunci (v0.47.1): menambah/menghapus guard
    // wajib memperbarui angka ini + README/docs/changelog bersamaan.
    const EXPECTED_CHECKS = 836;
    check('jumlah pemeriksaan smoke terkunci ' + EXPECTED_CHECKS,
      passed + failed + 1 === EXPECTED_CHECKS,
      'total=' + (passed + failed + 1));
  } finally {
    await stopChild(server, 10000);
    await new Promise((resolve) => stubServer.close(resolve));
    rmrfSync(tmp, { recursive: true, force: true });
  }
  console.log(`\nHasil: ${passed} PASS, ${failed} FAIL`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('Smoke test error:', e); process.exit(1); });
