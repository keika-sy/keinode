'use strict';
// Webhook keluar + peringatan Telegram (v0.28.0).
//
// Webhook: kejadian process.down / process.up / backup.done dikirim
// sebagai POST JSON bertanda tangan HMAC-SHA256 (header
// X-KeiNode-Signature: sha256=<hex> atas body mentah) supaya penerima
// bisa memastikan pengirimnya KeiNode ini. Secret penanda tangan hanya
// ditampilkan sekali saat dibuat/diganti.
//
// Telegram: bot token + chat id pemilik; peringatan proses berhenti,
// baterai rendah, dan penyimpanan hampir penuh dengan ambang, dedupe,
// dan cooldown. Token bot TIDAK PERNAH dikembalikan API dan tidak pernah
// ditulis ke log (semua pesan error disensor dulu).
//
// Keduanya disimpan di config/alerts.json mode 0600. Berkas korup =
// fail-closed seperti auth/token.
//
// Anti-SSRF webhook: hanya http/https tanpa kredensial di URL; alamat
// metadata cloud selalu ditolak; alamat privat/LAN/loopback hanya boleh
// bila pemilik menyalakan "izinkan alamat lokal" secara sadar. Nama host
// di-resolve, SEMUA hasilnya divalidasi, lalu koneksi dipin ke alamat
// yang sudah divalidasi (lookup kustom) supaya DNS tidak bisa berganti
// di antara pemeriksaan dan koneksi (rebinding). Redirect tidak diikuti.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const { base64urlEncode } = require('./compat');

const WEBHOOK_EVENTS = ['process.down', 'process.up', 'backup.done'];
const COOLDOWN_CHOICES = [5, 15, 30, 60, 180, 360];
const SEND_TIMEOUT_MS = 5000;
const WEBHOOK_DEDUPE_MS = 15 * 1000;

// --- Klasifikasi alamat IP ---------------------------------------------
// 'metadata' selalu ditolak. 'private' (LAN/loopback/ULA/CGNAT) butuh
// izin eksplisit pemilik. 'blocked' (unspecified/multicast/reserved/
// link-local non-metadata) selalu ditolak. Selain itu 'public'.
const METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254']);
const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog']);

// Parse IPv6 menjadi 8 grup 16-bit secara NUMERIK (v0.32.0, audit
// temuan 2). Klasifikasi berbasis teks melewatkan bentuk heksa alamat
// IPv4-mapped: ::ffff:7f00:1 adalah 127.0.0.1 dan ::ffff:a9fe:a9fe
// adalah 169.254.169.254 (metadata), tetapi regex dotted-quad lama
// tidak mengenalinya sehingga keduanya lolos sebagai 'public'.
// Mengembalikan array 8 angka, atau null bila bentuknya tidak sah.
function parseIpv6(ip) {
  let s = String(ip || '').toLowerCase();
  if (!s || s.includes('%')) return null; // zone id tidak pernah tujuan webhook sah
  // Ekor IPv4 dotted-quad (::ffff:127.0.0.1) diubah jadi dua grup heksa.
  const v4 = s.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    s = s.slice(0, v4.index) + hi + ':' + lo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parseSide = (text) => {
    if (text === '') return [];
    const parts = text.split(':');
    const groups = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const head = parseSide(halves[0]);
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const tail = parseSide(halves[1]);
  if (!tail || head.length + tail.length > 7) return null;
  const zeros = new Array(8 - head.length - tail.length).fill(0);
  return head.concat(zeros, tail);
}

function classifyIpv4Octets(a, b) {
  if (a === 0) return 'blocked';                       // 0.0.0.0/8 "this host"
  if (a === 127) return 'private';                     // loopback
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private'; // CGNAT (mis. Tailscale)
  if (a === 169 && b === 254) return 'blocked';        // link-local (metadata dicek pemanggil)
  if (a === 192 && b === 0) return 'blocked';          // 192.0.0.0/24 + TEST-NET-1 192.0.2.0/24 kasar
  if (a === 198 && (b === 18 || b === 19)) return 'blocked'; // benchmarking
  if (a >= 224) return 'blocked';                      // multicast + reserved
  return 'public';
}

function classifyIp(ip) {
  const s = String(ip || '').toLowerCase();
  if (METADATA_IPS.has(s)) return 'metadata';
  if (net.isIPv4(s)) {
    const octets = s.split('.').map(Number);
    if (s === '169.254.169.254' || s === '169.254.170.2' || s === '100.100.100.200') return 'metadata';
    return classifyIpv4Octets(octets[0], octets[1]);
  }
  if (net.isIPv6(s)) {
    const g = parseIpv6(s);
    if (!g) return 'blocked';
    const isZero = (from, to) => g.slice(from, to).every((n) => n === 0);
    if (isZero(0, 8)) return 'blocked';                // :: unspecified
    if (isZero(0, 7) && g[7] === 1) return 'private';  // ::1 loopback
    // IPv4-mapped ::ffff:0:0/96 dalam SEMUA penulisannya (dotted,
    // heksa, terkompresi atau tidak): klasifikasikan IPv4 di ekornya,
    // termasuk metadata di dalamnya.
    if (isZero(0, 5) && g[5] === 0xffff) {
      const a = g[6] >> 8; const b = g[6] & 0xff;
      const c = g[7] >> 8; const d = g[7] & 0xff;
      const dotted = a + '.' + b + '.' + c + '.' + d;
      if (METADATA_IPS.has(dotted)) return 'metadata';
      return classifyIpv4Octets(a, b);
    }
    // IPv4-compatible lama ::a.b.c.d (selain :: dan ::1 di atas) dan
    // NAT64 well-known 64:ff9b::/96 sama-sama membungkus alamat IPv4
    // di 32 bit terakhir — perlakukan persis alamat bungkusannya.
    if ((isZero(0, 6) && !(g[6] === 0 && g[7] <= 1))
      || (g[0] === 0x0064 && g[1] === 0xff9b && isZero(2, 6))) {
      const a = g[6] >> 8; const b = g[6] & 0xff;
      const dotted = a + '.' + b + '.' + (g[7] >> 8) + '.' + (g[7] & 0xff);
      if (METADATA_IPS.has(dotted)) return 'metadata';
      return classifyIpv4Octets(a, b);
    }
    // Metadata IPv6 fd00:ec2::254 dalam penulisan apa pun.
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && isZero(2, 7) && g[7] === 0x254) return 'metadata';
    if ((g[0] & 0xffc0) === 0xfe80) return 'blocked';  // fe80::/10 link-local
    if ((g[0] & 0xfe00) === 0xfc00) return 'private';  // fc00::/7 unique-local
    if ((g[0] & 0xff00) === 0xff00) return 'blocked';  // multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return 'blocked'; // dokumentasi
    if ((g[0] & 0xffc0) === 0xfec0) return 'blocked';  // fec0::/10 site-local usang
    if (g[0] === 0x0100 && isZero(1, 4)) return 'blocked'; // 100::/64 discard-only
    return 'public';
  }
  return 'blocked';
}

// Validasi URL webhook (tanpa DNS — resolusi divalidasi saat kirim).
// Mengembalikan { url, host, isPrivateHost } atau melempar Error jujur.
function validateWebhookUrl(raw, { allowPrivate = false } = {}) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) throw new Error('URL webhook wajib diisi');
  if (text.length > 2048) throw new Error('URL webhook terlalu panjang');
  let u;
  try { u = new URL(text); } catch { throw new Error('URL webhook tidak valid'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('URL webhook harus http:// atau https://');
  if (u.username || u.password) throw new Error('URL webhook tidak boleh memuat nama pengguna/password — pakai secret penanda tangan');
  if (!u.hostname) throw new Error('URL webhook tidak punya nama host');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (METADATA_HOSTS.has(host)) throw new Error('Alamat metadata cloud tidak boleh menjadi tujuan webhook');
  let isPrivateHost = false;
  if (net.isIP(host)) {
    const kind = classifyIp(host);
    if (kind === 'metadata') throw new Error('Alamat metadata cloud tidak boleh menjadi tujuan webhook');
    if (kind === 'blocked') throw new Error('Alamat IP tujuan webhook tidak diizinkan');
    isPrivateHost = kind === 'private';
  } else {
    if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.includes('..')) throw new Error('Nama host webhook tidak valid');
    // Nama yang jelas-jelas lokal diperlakukan sebagai alamat privat
    // walau DNS-nya nanti menjawab apa pun.
    isPrivateHost = host === 'localhost' || /\.(localhost|local|lan|home|internal|intranet)$/.test(host) || !host.includes('.');
  }
  if (isPrivateHost && !allowPrivate) {
    throw new Error('URL webhook menunjuk alamat lokal/LAN — nyalakan "Izinkan alamat lokal" bila itu memang tujuanmu');
  }
  u.hash = '';
  return { url: u.toString(), host, isPrivateHost };
}

function signBody(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', String(secret)).update(body).digest('hex');
}

// POST JSON dengan DNS dipin ke alamat tervalidasi. Mengembalikan
// { status, text } — tidak pernah melempar URL/secret ke pesan error.
async function postJsonPinned(urlText, body, headers, { allowPrivate = false, timeoutMs = SEND_TIMEOUT_MS } = {}) {
  const u = new URL(urlText);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  if (net.isIP(host)) {
    addresses = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }];
  } else {
    try {
      addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new Error('Nama host tujuan tidak dapat ditemukan (DNS gagal)');
    }
    if (!addresses.length) throw new Error('Nama host tujuan tidak dapat ditemukan (DNS kosong)');
  }
  for (const a of addresses) {
    const kind = classifyIp(a.address);
    if (kind === 'metadata') throw new Error('Tujuan ter-resolve ke alamat metadata cloud — ditolak');
    if (kind === 'blocked') throw new Error('Tujuan ter-resolve ke alamat yang tidak diizinkan — ditolak');
    if (kind === 'private' && !allowPrivate) {
      throw new Error('Tujuan ter-resolve ke alamat lokal/LAN — ditolak tanpa izin alamat lokal');
    }
  }
  const pinned = addresses[0];
  const lookup = (hostname, options, callback) => {
    if (options && options.all) callback(null, addresses.map((a) => ({ address: a.address, family: a.family })));
    else callback(null, pinned.address, pinned.family);
  };
  const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(u, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      lookup,
      servername: net.isIP(host) ? undefined : host,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= 16384) chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(new Error('__timeout')); });
    req.on('error', (e) => {
      const code = e && e.code;
      if (e && e.message === '__timeout') reject(new Error(`Tujuan tidak menjawab dalam ${Math.round(timeoutMs / 1000)} detik`));
      else if (code === 'ECONNREFUSED') reject(new Error('Koneksi ditolak tujuan'));
      else if (code === 'ECONNRESET' || code === 'EPIPE') reject(new Error('Koneksi terputus di tengah jalan'));
      else if (code && /CERT|TLS|SSL/.test(code)) reject(new Error('Sertifikat TLS tujuan tidak valid'));
      else reject(new Error('Tidak dapat menyambung ke tujuan'));
    });
    req.end(body);
  });
}

function defaultConfig() {
  return {
    webhook: { enabled: false, url: '', allowPrivate: false, events: [...WEBHOOK_EVENTS], secret: '' },
    telegram: {
      enabled: false, botToken: '', chatId: '',
      rules: { processDown: true, batteryLow: true, batteryThreshold: 20, diskFull: true, diskThreshold: 90 },
      cooldownMinutes: 60,
    },
    state: { telegramLast: {}, webhookLast: {}, lastWebhook: null, lastTelegram: null },
  };
}

function createAlerts(configDir, opts = {}) {
  const file = path.join(configDir, 'alerts.json');
  const version = opts.version || '';
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const nowFn = typeof opts.now === 'function' ? opts.now : Date.now;
  // Basis API Telegram hanya bisa diganti untuk tes (server hanya
  // meneruskannya saat KEINODE_TEST=1); produksi selalu api.telegram.org.
  const telegramApiBase = opts.telegramApiBase || 'https://api.telegram.org';
  const telegramTestBase = !!opts.telegramApiBase;
  const postJson = typeof opts.postJsonImpl === 'function' ? opts.postJsonImpl : postJsonPinned;
  // Keadaan ambang yang sedang aktif (sudah diperingatkan, belum pulih).
  const activeThresholds = { battery: false, disk: false };

  function corruptError() {
    const err = new Error('Berkas peringatan (config/alerts.json) rusak — perbaiki atau hapus berkas itu secara manual');
    err.statusCode = 500;
    err.code = 'ALERTS_CORRUPT';
    return err;
  }
  function normalize(raw) {
    const d = defaultConfig();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
    const w = raw.webhook && typeof raw.webhook === 'object' ? raw.webhook : {};
    d.webhook.enabled = !!w.enabled;
    d.webhook.url = typeof w.url === 'string' ? w.url : '';
    d.webhook.allowPrivate = !!w.allowPrivate;
    d.webhook.events = Array.isArray(w.events) ? w.events.filter((e) => WEBHOOK_EVENTS.includes(e)) : [...WEBHOOK_EVENTS];
    d.webhook.secret = typeof w.secret === 'string' ? w.secret : '';
    const t = raw.telegram && typeof raw.telegram === 'object' ? raw.telegram : {};
    d.telegram.enabled = !!t.enabled;
    d.telegram.botToken = typeof t.botToken === 'string' ? t.botToken : '';
    d.telegram.chatId = typeof t.chatId === 'string' ? t.chatId : '';
    const r = t.rules && typeof t.rules === 'object' ? t.rules : {};
    d.telegram.rules.processDown = r.processDown !== false;
    d.telegram.rules.batteryLow = r.batteryLow !== false;
    d.telegram.rules.diskFull = r.diskFull !== false;
    if (Number.isInteger(r.batteryThreshold) && r.batteryThreshold >= 5 && r.batteryThreshold <= 95) d.telegram.rules.batteryThreshold = r.batteryThreshold;
    if (Number.isInteger(r.diskThreshold) && r.diskThreshold >= 50 && r.diskThreshold <= 99) d.telegram.rules.diskThreshold = r.diskThreshold;
    if (COOLDOWN_CHOICES.includes(t.cooldownMinutes)) d.telegram.cooldownMinutes = t.cooldownMinutes;
    const s = raw.state && typeof raw.state === 'object' ? raw.state : {};
    if (s.telegramLast && typeof s.telegramLast === 'object') d.state.telegramLast = s.telegramLast;
    if (s.webhookLast && typeof s.webhookLast === 'object') d.state.webhookLast = s.webhookLast;
    d.state.lastWebhook = s.lastWebhook && typeof s.lastWebhook === 'object' ? s.lastWebhook : null;
    d.state.lastTelegram = s.lastTelegram && typeof s.lastTelegram === 'object' ? s.lastTelegram : null;
    return d;
  }
  function load() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) {
      if (e && e.code === 'ENOENT') return defaultConfig();
      throw corruptError();
    }
    try { return normalize(JSON.parse(raw)); } catch { throw corruptError(); }
  }
  function save(cfg) {
    fs.mkdirSync(configDir, { recursive: true });
    const tmp = path.join(configDir, `.alerts.json.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(cfg, null, 2));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* best-effort */ }
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* sudah berpindah/hilang */ }
      throw e;
    }
  }
  // Sensor nilai rahasia dari teks apa pun sebelum masuk log/respons.
  function redact(text, cfg) {
    let out = String(text == null ? '' : text);
    const c = cfg || (() => { try { return load(); } catch { return defaultConfig(); } })();
    for (const secret of [c.telegram.botToken, c.telegram.chatId, c.webhook.secret]) {
      if (secret && secret.length >= 4) out = out.split(secret).join('[disensor]');
    }
    out = out.replace(/bot\d{5,}:[A-Za-z0-9_-]+/g, 'bot[disensor]');
    out = out.replace(/whsec_[A-Za-z0-9_-]+/g, '[disensor]');
    return out;
  }
  function publicConfig(cfg) {
    const c = cfg || load();
    return {
      webhook: {
        enabled: c.webhook.enabled,
        url: c.webhook.url,
        allowPrivate: c.webhook.allowPrivate,
        events: [...c.webhook.events],
        hasSecret: !!c.webhook.secret,
        lastDelivery: c.state.lastWebhook,
      },
      telegram: {
        enabled: c.telegram.enabled,
        hasBotToken: !!c.telegram.botToken,
        hasChatId: !!c.telegram.chatId,
        rules: { ...c.telegram.rules },
        cooldownMinutes: c.telegram.cooldownMinutes,
        lastDelivery: c.state.lastTelegram,
      },
      webhookEvents: [...WEBHOOK_EVENTS],
      cooldownChoices: [...COOLDOWN_CHOICES],
    };
  }

  function setWebhook(patch = {}) {
    const cfg = load();
    const allowPrivate = patch.allowPrivate !== undefined ? !!patch.allowPrivate : cfg.webhook.allowPrivate;
    if (patch.url !== undefined) {
      const text = String(patch.url == null ? '' : patch.url).trim();
      cfg.webhook.url = text ? validateWebhookUrl(text, { allowPrivate }).url : '';
      if (!text) cfg.webhook.enabled = false;
    } else if (cfg.webhook.url) {
      // Mengubah izin alamat lokal memvalidasi ulang URL tersimpan.
      validateWebhookUrl(cfg.webhook.url, { allowPrivate });
    }
    cfg.webhook.allowPrivate = allowPrivate;
    if (patch.events !== undefined) {
      if (!Array.isArray(patch.events) || patch.events.some((e) => !WEBHOOK_EVENTS.includes(e))) {
        throw new Error('Daftar kejadian webhook tidak dikenal');
      }
      cfg.webhook.events = [...new Set(patch.events)];
    }
    if (patch.enabled !== undefined) {
      if (patch.enabled && !cfg.webhook.url) throw new Error('Isi URL webhook dulu sebelum mengaktifkannya');
      cfg.webhook.enabled = !!patch.enabled;
    }
    // Secret dibuat otomatis saat webhook pertama kali punya URL;
    // ditampilkan sekali lewat respons penyimpanan ini saja.
    let newSecret = null;
    if (cfg.webhook.url && !cfg.webhook.secret) {
      cfg.webhook.secret = 'whsec_' + base64urlEncode(crypto.randomBytes(32));
      newSecret = cfg.webhook.secret;
    }
    save(cfg);
    return { ...publicConfig(cfg), ...(newSecret ? { webhookSecret: newSecret } : {}) };
  }
  function rotateWebhookSecret() {
    const cfg = load();
    if (!cfg.webhook.url) throw new Error('Isi URL webhook dulu sebelum membuat secret');
    cfg.webhook.secret = 'whsec_' + base64urlEncode(crypto.randomBytes(32));
    save(cfg);
    return { ...publicConfig(cfg), webhookSecret: cfg.webhook.secret };
  }

  function setTelegram(patch = {}) {
    const cfg = load();
    if (patch.clearBotToken) cfg.telegram.botToken = '';
    else if (patch.botToken !== undefined && String(patch.botToken).trim()) {
      const token = String(patch.botToken).trim();
      if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Token bot Telegram tidak valid (bentuknya 123456789:AA…)');
      cfg.telegram.botToken = token;
    }
    if (patch.clearChatId) cfg.telegram.chatId = '';
    else if (patch.chatId !== undefined && String(patch.chatId).trim()) {
      const chatId = String(patch.chatId).trim();
      if (!/^-?\d{1,20}$/.test(chatId) && !/^@[A-Za-z0-9_]{5,32}$/.test(chatId)) {
        throw new Error('Chat ID Telegram tidak valid (angka, atau @namachannel)');
      }
      cfg.telegram.chatId = chatId;
    }
    if (patch.rules !== undefined) {
      const r = patch.rules && typeof patch.rules === 'object' ? patch.rules : {};
      for (const k of ['processDown', 'batteryLow', 'diskFull']) {
        if (r[k] !== undefined) {
          if (typeof r[k] !== 'boolean') throw new Error('Aturan peringatan Telegram tidak valid');
          cfg.telegram.rules[k] = r[k];
        }
      }
      if (r.batteryThreshold !== undefined) {
        if (!Number.isInteger(r.batteryThreshold) || r.batteryThreshold < 5 || r.batteryThreshold > 95) throw new Error('Ambang baterai harus 5–95%');
        cfg.telegram.rules.batteryThreshold = r.batteryThreshold;
      }
      if (r.diskThreshold !== undefined) {
        if (!Number.isInteger(r.diskThreshold) || r.diskThreshold < 50 || r.diskThreshold > 99) throw new Error('Ambang penyimpanan harus 50–99%');
        cfg.telegram.rules.diskThreshold = r.diskThreshold;
      }
    }
    if (patch.cooldownMinutes !== undefined) {
      if (!COOLDOWN_CHOICES.includes(patch.cooldownMinutes)) throw new Error('Pilihan cooldown tidak dikenal');
      cfg.telegram.cooldownMinutes = patch.cooldownMinutes;
    }
    if (patch.enabled !== undefined) {
      if (patch.enabled && (!cfg.telegram.botToken || !cfg.telegram.chatId)) {
        throw new Error('Isi token bot dan chat ID dulu sebelum mengaktifkan peringatan Telegram');
      }
      cfg.telegram.enabled = !!patch.enabled;
    }
    save(cfg);
    return publicConfig(cfg);
  }

  // Catat hasil pengiriman ke config SEGAR (temuan 17): pengiriman
  // menunggu jaringan, dan selama menunggu pemilik bisa merotasi
  // secret webhook / token Telegram / mengubah pengaturan. Menyimpan
  // snapshot cfg dari sebelum await akan MENIMPA rotasi itu kembali
  // ke nilai lama. Jadi: muat ulang, tulis hanya field state, simpan.
  function recordDelivery(kind, result, mutateState) {
    let fresh;
    try { fresh = load(); } catch { return null; }
    const entry = {
      at: nowFn(),
      ok: !!result.ok,
      status: result.status || null,
      event: result.event || null,
      error: result.error ? redact(result.error, fresh) : null,
    };
    if (kind === 'webhook') fresh.state.lastWebhook = entry;
    else fresh.state.lastTelegram = entry;
    if (typeof mutateState === 'function') mutateState(fresh.state);
    // Peta dedupe/cooldown tidak tumbuh tanpa batas.
    for (const mapName of ['webhookLast', 'telegramLast']) {
      const entries = Object.entries(fresh.state[mapName] || {})
        .filter(([, v]) => Number.isFinite(v)).sort((a, b) => b[1] - a[1]).slice(0, 100);
      fresh.state[mapName] = Object.fromEntries(entries);
    }
    try { save(fresh); } catch { /* catatan pengiriman best-effort */ }
    return entry;
  }

  // Kirim satu kejadian webhook. test=true melewati enabled/daftar
  // kejadian/dedupe (tombol Tes), tetapi tidak melewati validasi SSRF.
  async function sendWebhook(event, data = {}, { test = false, key = '' } = {}) {
    const cfg = load();
    const w = cfg.webhook;
    if (!w.url) return { ok: false, skipped: true, reason: 'not-configured', error: 'URL webhook belum diisi' };
    if (!test && !w.enabled) return { ok: false, skipped: true, reason: 'disabled' };
    if (!test && !w.events.includes(event)) return { ok: false, skipped: true, reason: 'not-subscribed' };
    const dedupeKey = `${event}:${key || (data && data.name) || ''}`;
    const now = nowFn();
    if (!test && cfg.state.webhookLast[dedupeKey] && now - cfg.state.webhookLast[dedupeKey] < WEBHOOK_DEDUPE_MS) {
      return { ok: false, skipped: true, reason: 'deduped' };
    }
    if (!w.secret) return { ok: false, error: 'Secret webhook belum dibuat — simpan ulang pengaturan webhook' };
    const deliveryId = crypto.randomBytes(8).toString('hex');
    const payload = {
      id: deliveryId,
      event,
      occurredAt: new Date(now).toISOString(),
      source: 'keinode',
      version,
      data: data || {},
    };
    const body = JSON.stringify(payload);
    let result;
    try {
      validateWebhookUrl(w.url, { allowPrivate: w.allowPrivate });
      const res = await postJson(w.url, body, {
        'User-Agent': `KeiNode/${version || '0'}`,
        'X-KeiNode-Event': event,
        'X-KeiNode-Delivery': deliveryId,
        'X-KeiNode-Timestamp': String(Math.floor(now / 1000)),
        'X-KeiNode-Signature': signBody(w.secret, body),
      }, { allowPrivate: w.allowPrivate });
      if (res.status >= 200 && res.status < 300) result = { ok: true, status: res.status, event };
      else if (res.status >= 300 && res.status < 400) result = { ok: false, status: res.status, event, error: `Penerima menjawab redirect ${res.status} — redirect tidak diikuti, pakai URL tujuan akhir` };
      else result = { ok: false, status: res.status, event, error: `Penerima menjawab HTTP ${res.status}` };
    } catch (e) {
      result = { ok: false, event, error: redact(e.message || 'Pengiriman webhook gagal', cfg) };
    }
    recordDelivery('webhook', result, result.ok
      ? (state) => { state.webhookLast[dedupeKey] = now; }
      : null);
    onLog(`[webhook] ${event} ${result.ok ? `terkirim (HTTP ${result.status})` : `gagal: ${result.error}`}`);
    return result;
  }

  async function sendTelegramText(text, { event = 'telegram' } = {}) {
    const cfg = load();
    const t = cfg.telegram;
    if (!t.botToken || !t.chatId) return { ok: false, skipped: true, reason: 'not-configured', error: 'Token bot / chat ID Telegram belum diisi' };
    const url = `${telegramApiBase.replace(/\/$/, '')}/bot${t.botToken}/sendMessage`;
    const body = JSON.stringify({ chat_id: t.chatId, text: String(text).slice(0, 4096), disable_web_page_preview: true });
    let result;
    try {
      const res = await postJson(url, body, { 'User-Agent': `KeiNode/${version || '0'}` },
        { allowPrivate: telegramTestBase });
      let parsed = null;
      try { parsed = JSON.parse(res.text || ''); } catch { /* bukan JSON */ }
      if (res.status >= 200 && res.status < 300 && parsed && parsed.ok) {
        result = { ok: true, status: res.status, event };
      } else {
        const desc = parsed && parsed.description ? String(parsed.description) : '';
        let error;
        if (res.status === 401) error = 'Telegram menolak token bot (401) — periksa token dari BotFather';
        else if (res.status === 400 && /chat not found/i.test(desc)) error = 'Telegram: chat tidak ditemukan (400) — periksa chat ID, dan pastikan bot sudah diajak bicara / masuk grup';
        else if (res.status === 403) error = 'Telegram menolak pengiriman (403) — bot mungkin diblokir atau dikeluarkan dari grup';
        else if (res.status === 429) error = 'Telegram membatasi laju pengiriman (429) — coba lagi nanti';
        else error = `Telegram menjawab HTTP ${res.status}${desc ? ': ' + desc : ''}`;
        result = { ok: false, status: res.status, event, error: redact(error, cfg) };
      }
    } catch (e) {
      result = { ok: false, event, error: redact(e.message || 'Pengiriman Telegram gagal', cfg) };
    }
    recordDelivery('telegram', result);
    onLog(`[telegram] ${event} ${result.ok ? 'terkirim' : `gagal: ${result.error}`}`);
    return result;
  }

  // Peringatan Telegram dengan dedupe + cooldown per kunci kejadian.
  async function alertTelegram(key, text, { force = false } = {}) {
    const cfg = load();
    if (!force && !cfg.telegram.enabled) return { ok: false, skipped: true, reason: 'disabled' };
    const now = nowFn();
    const cooldownMs = cfg.telegram.cooldownMinutes * 60 * 1000;
    const last = cfg.state.telegramLast[key];
    if (!force && last && now - last < cooldownMs) return { ok: false, skipped: true, reason: 'cooldown' };
    const result = await sendTelegramText(text, { event: key });
    if (result.ok) {
      const fresh = load();
      fresh.state.telegramLast[key] = now;
      // Peta cooldown tidak tumbuh tanpa batas.
      const entries = Object.entries(fresh.state.telegramLast).sort((a, b) => b[1] - a[1]).slice(0, 100);
      fresh.state.telegramLast = Object.fromEntries(entries);
      try { save(fresh); } catch { /* best-effort */ }
    }
    return result;
  }

  // Kejadian proses/backup: webhook (bila berlangganan) + Telegram
  // khusus proses berhenti. Fire-and-forget dari pemanggil.
  function emit(event, data = {}, key = '') {
    const jobs = [sendWebhook(event, data, { key }).catch(() => {})];
    if (event === 'process.down') {
      const cfg = (() => { try { return load(); } catch { return null; } })();
      if (cfg && cfg.telegram.enabled && cfg.telegram.rules.processDown) {
        const name = (data && data.name) || 'layanan';
        const detail = data && data.detail ? ` ${data.detail}` : '';
        jobs.push(alertTelegram(`process-down:${name}`, `KeiNode: proses "${name}" berhenti.${detail}`).catch(() => {}));
      }
    }
    return Promise.all(jobs);
  }

  // Evaluasi ambang baterai/penyimpanan dari satu sampel status.
  // Peringatan hanya saat MENYEBERANGI ambang (lalu cooldown berlaku
  // juga); pulih ke sisi aman mengaktifkan kembali peringatan berikut.
  async function evaluateThresholds(status) {
    const cfg = load();
    const taken = [];
    if (!cfg.telegram.enabled) return taken;
    const rules = cfg.telegram.rules;
    const battery = status && status.battery;
    if (rules.batteryLow && battery && battery.available && typeof battery.percentage === 'number') {
      const charging = /charg/i.test(String(battery.status || '')) && !/discharg/i.test(String(battery.status || ''));
      const low = battery.percentage <= rules.batteryThreshold && !charging;
      if (low && !activeThresholds.battery) {
        activeThresholds.battery = true;
        taken.push(await alertTelegram('battery-low',
          `KeiNode: baterai ${battery.percentage}% (ambang ${rules.batteryThreshold}%) dan tidak mengisi. Colokkan pengisi daya.`));
      } else if (!low) activeThresholds.battery = false;
    }
    const disk = status && status.disk;
    if (rules.diskFull && disk && typeof disk.usedPercent === 'number') {
      const full = disk.usedPercent >= rules.diskThreshold;
      if (full && !activeThresholds.disk) {
        activeThresholds.disk = true;
        taken.push(await alertTelegram('disk-full',
          `KeiNode: penyimpanan terpakai ${disk.usedPercent}% (ambang ${rules.diskThreshold}%). Hapus berkas/backup lama.`));
      } else if (!full) activeThresholds.disk = false;
    }
    return taken;
  }

  async function testWebhook() {
    return sendWebhook('test', { message: 'Tes webhook dari KeiNode — tanda tangan HMAC ada di header X-KeiNode-Signature.' }, { test: true });
  }
  async function testTelegram() {
    const cfg = load();
    if (!cfg.telegram.botToken || !cfg.telegram.chatId) {
      return { ok: false, error: 'Isi dan simpan token bot + chat ID dulu, lalu tes lagi' };
    }
    return sendTelegramText('KeiNode: tes peringatan Telegram berhasil. Peringatan proses berhenti, baterai rendah, dan penyimpanan penuh akan masuk ke chat ini.', { event: 'test' });
  }

  return {
    publicConfig, setWebhook, rotateWebhookSecret, setTelegram,
    sendWebhook, testWebhook, sendTelegramText, alertTelegram, testTelegram,
    emit, evaluateThresholds, redact, file,
    WEBHOOK_EVENTS, COOLDOWN_CHOICES,
  };
}

module.exports = { createAlerts, validateWebhookUrl, classifyIp, parseIpv6, signBody, WEBHOOK_EVENTS, COOLDOWN_CHOICES };
