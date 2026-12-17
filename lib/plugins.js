'use strict';
// Sistem plugin (v0.31.0) — folder-drop di data/plugins/<id>/.
//
// KEJUJURAN TRUST (ditulis juga di UI + docs, jangan dilunakkan):
// plugin adalah kode JavaScript yang berjalan DI DALAM proses KeiNode
// dengan hak yang sama persis dengan panel itu sendiri. Ini BUKAN
// sandbox. Daftar izin di manifest (card/menu/route/log/notify) hanya
// membatasi API resmi yang diberikan KeiNode — plugin jahat tetap bisa
// memakai require('fs')/require('child_process') sendiri. Karena itu:
// - plugin MATI sebagai bawaan; hanya pemilik yang bisa mengaktifkan
//   (rute /api/plugins/* tidak terdaftar di lib/permissions.js, jadi
//   default-deny untuk pengguna terbatas), dan mengaktifkan = sadar
//   menjalankan kode itu;
// - folder plugin di data/plugins (tertutup total dari Berkas dan
//   pengguna terbatas), bukan di jail Berkas — pengguna terbatas
//   berizin tulis berkas tidak dapat menanam/mengubah kode plugin;
// - pemasangan = salin folder lewat Terminal lalu Pindai Ulang di
//   Pengaturan. Tidak ada unggah ZIP dari UI (keputusan sadar v0.31.0:
//   permukaan ekstraksi arsip tidak ditambah untuk fitur ini).
//
// Yang tetap dijaga mesinnya: id folder + manifest divalidasi ketat,
// symlink folder/manifest/berkas utama ditolak, realpath harus tetap
// di dalam data/plugins, error plugin (muat/kartu/rute) diisolasi dan
// tidak menjatuhkan panel, keluaran kartu/rute disanitasi + dibatasi
// ukurannya, handler async diberi batas waktu (catatan jujur: batas
// waktu tidak dapat membunuh handler yang berputar sinkron — itu
// keterbatasan menjalankan kode seproses, sama seperti di atas).
// Menonaktifkan plugin mencabut kartu/menu/rutenya saat itu juga,
// tetapi kode yang sudah terlanjur jalan tidak dapat "di-unexecute"
// (timer/listener yang dibuat plugin sendiri di luar API resmi bisa
// tetap hidup sampai KeiNode dijalankan ulang).
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');

const PLUGIN_PERMISSIONS = ['card', 'menu', 'route', 'log', 'notify'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SUBPATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_-]{0,79}$/;
const MAX_PLUGINS = 50;
const MAX_MANIFEST_BYTES = 16 * 1024;
const MAX_MAIN_BYTES = 512 * 1024;
const MAX_CARDS_PER_PLUGIN = 4;
const MAX_MENU_PER_PLUGIN = 8;
const MAX_ROUTES_PER_PLUGIN = 16;
const MAX_LOG_LINES = 50;
const CARD_TIMEOUT_MS = 2000;
const ROUTE_TIMEOUT_MS = 5000;
const NOTIFY_MAX_PER_MIN = 10;

function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} melewati batas waktu ${ms / 1000} detik`)), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function createPlugins({ dataDir, exampleDir = null, version = '', notify = null, onLog = null } = {}) {
  const pluginsDir = path.join(dataDir, 'plugins');
  const stateFile = path.join(dataDir, 'plugins-state.json');
  // id -> { id, dir, manifest|null, invalid: string|null, enabled,
  //         status: 'disabled'|'active'|'error'|'invalid', error,
  //         cards: [], menu: [], routes: Map, logs: [], notifyTimes: [] }
  let registry = new Map();

  function logLine(p, msg) {
    const line = `${new Date().toISOString()} ${cleanText(msg, 300)}`;
    p.logs.push(line);
    if (p.logs.length > MAX_LOG_LINES) p.logs = p.logs.slice(-MAX_LOG_LINES);
    if (onLog) onLog(`[plugin:${p.id}] ${cleanText(msg, 300)}`);
  }

  function loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const enabled = {};
      if (raw && raw.enabled && typeof raw.enabled === 'object') {
        for (const [k, v] of Object.entries(raw.enabled)) if (ID_RE.test(k) && v === true) enabled[k] = true;
      }
      return enabled;
    } catch { return {}; }
  }
  function saveState() {
    const enabled = {};
    for (const p of registry.values()) if (p.enabled && !p.invalid) enabled[p.id] = true;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = tempPathFor(stateFile);
      fs.writeFileSync(tmp, JSON.stringify({ enabled }, null, 2), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, stateFile);
    } catch { /* disk penuh — keadaan aktif di memori tetap jalan */ }
  }

  // Contoh plugin "hello" disemai SEKALI saat folder data/plugins
  // belum ada sama sekali (boot pertama sesudah v0.31.0), dalam
  // keadaan mati seperti plugin lain. Bila pemilik menghapusnya,
  // folder data/plugins tetap ada jadi tidak disemai ulang.
  function seedExample() {
    if (!exampleDir) return;
    try {
      if (fs.existsSync(pluginsDir)) return;
      const srcManifest = path.join(exampleDir, 'manifest.json');
      const srcMain = path.join(exampleDir, 'index.js');
      if (!fs.existsSync(srcManifest) || !fs.existsSync(srcMain)) return;
      const dest = path.join(pluginsDir, 'hello');
      fs.mkdirSync(dest, { recursive: true });
      fs.copyFileSync(srcManifest, path.join(dest, 'manifest.json'));
      fs.copyFileSync(srcMain, path.join(dest, 'index.js'));
    } catch { /* penyemaian contoh tidak boleh menggagalkan boot */ }
  }

  function readManifest(dir) {
    const manifestPath = path.join(dir, 'manifest.json');
    let lst;
    try { lst = fs.lstatSync(manifestPath); }
    catch { return { error: 'manifest.json tidak ditemukan' }; }
    if (lst.isSymbolicLink() || !lst.isFile()) return { error: 'manifest.json bukan berkas biasa (symlink ditolak)' };
    if (lst.size > MAX_MANIFEST_BYTES) return { error: 'manifest.json terlalu besar (maksimal 16 KB)' };
    let raw;
    try { raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
    catch { return { error: 'manifest.json bukan JSON yang valid' }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'manifest.json harus berupa objek JSON' };
    const name = cleanText(raw.name, 60);
    if (!name) return { error: 'manifest.json: "name" wajib diisi' };
    const ver = cleanText(raw.version, 30);
    if (!ver) return { error: 'manifest.json: "version" wajib diisi' };
    const description = cleanText(raw.description, 300);
    const main = raw.main === undefined ? 'index.js' : raw.main;
    if (typeof main !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.js$/.test(main) || main.includes('..')) {
      return { error: 'manifest.json: "main" harus nama berkas .js polos di folder plugin (tanpa path)' };
    }
    let permissions = [];
    if (raw.permissions !== undefined) {
      if (!Array.isArray(raw.permissions)) return { error: 'manifest.json: "permissions" harus berupa daftar' };
      for (const perm of raw.permissions) {
        if (!PLUGIN_PERMISSIONS.includes(perm)) {
          return { error: `manifest.json: izin tidak dikenal "${cleanText(perm, 30)}" (pilihan: ${PLUGIN_PERMISSIONS.join(', ')})` };
        }
        if (!permissions.includes(perm)) permissions.push(perm);
      }
    }
    const mainPath = path.join(dir, main);
    let mst;
    try { mst = fs.lstatSync(mainPath); }
    catch { return { error: `Berkas utama "${main}" tidak ditemukan` }; }
    if (mst.isSymbolicLink() || !mst.isFile()) return { error: `Berkas utama "${main}" bukan berkas biasa (symlink ditolak)` };
    if (mst.size > MAX_MAIN_BYTES) return { error: `Berkas utama "${main}" terlalu besar (maksimal 512 KB)` };
    return { manifest: { name, version: ver, description, main, permissions } };
  }

  function scan() {
    seedExample();
    const enabledState = loadState();
    const next = new Map();
    let entries = [];
    try { entries = fs.readdirSync(pluginsDir, { withFileTypes: true }); }
    catch { entries = []; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    let pluginsReal = pluginsDir;
    try { pluginsReal = fs.realpathSync(pluginsDir); } catch { /* belum ada */ }
    for (const e of entries) {
      if (next.size >= MAX_PLUGINS) break;
      const id = e.name;
      if (id.startsWith('.')) continue;
      const dir = path.join(pluginsDir, id);
      const prev = registry.get(id);
      const p = {
        id, dir, manifest: null, invalid: null,
        enabled: enabledState[id] === true,
        status: 'disabled', error: null,
        cards: [], menu: [], routes: new Map(),
        logs: prev ? prev.logs : [], notifyTimes: [],
      };
      if (!ID_RE.test(id)) {
        p.invalid = 'Nama folder plugin tidak valid (huruf kecil, angka, dan tanda hubung; maksimal 40 karakter)';
      } else if (e.isSymbolicLink()) {
        p.invalid = 'Folder plugin adalah symlink — ditolak';
      } else if (!e.isDirectory()) {
        continue; // berkas lepas di data/plugins diabaikan
      } else {
        let real = null;
        try { real = fs.realpathSync(dir); } catch { /* di bawah */ }
        if (!real || (real !== pluginsReal && !real.startsWith(pluginsReal + path.sep))) {
          p.invalid = 'Folder plugin menunjuk keluar data/plugins — ditolak';
        } else {
          const { manifest, error } = readManifest(dir);
          if (error) p.invalid = error;
          else p.manifest = manifest;
        }
      }
      if (p.invalid) { p.status = 'invalid'; p.enabled = false; }
      next.set(id, p);
    }
    registry = next;
    return list();
  }

  function requirePerm(p, perm, what) {
    if (!p.manifest.permissions.includes(perm)) {
      throw new Error(`Plugin "${p.id}" memakai ${what} tanpa izin "${perm}" di manifest.json`);
    }
  }

  function buildApi(p) {
    return {
      id: p.id,
      version,
      manifest: { ...p.manifest, permissions: [...p.manifest.permissions] },
      registerCard(card) {
        requirePerm(p, 'card', 'registerCard');
        if (p.cards.length >= MAX_CARDS_PER_PLUGIN) throw new Error(`Maksimal ${MAX_CARDS_PER_PLUGIN} kartu per plugin`);
        if (!card || typeof card !== 'object') throw new Error('registerCard butuh objek { title, body } atau { title, handler }');
        const title = cleanText(card.title, 80);
        if (!title) throw new Error('Kartu plugin butuh title');
        if (typeof card.handler === 'function') p.cards.push({ title, handler: card.handler });
        else p.cards.push({ title, body: cleanText(card.body, 1000) });
      },
      registerMenu(item) {
        requirePerm(p, 'menu', 'registerMenu');
        if (p.menu.length >= MAX_MENU_PER_PLUGIN) throw new Error(`Maksimal ${MAX_MENU_PER_PLUGIN} menu per plugin`);
        if (!item || typeof item !== 'object') throw new Error('registerMenu butuh objek { label, path }');
        const label = cleanText(item.label, 60);
        const sub = String(item.path || '').replace(/^\/+/, '');
        if (!label) throw new Error('Menu plugin butuh label');
        if (!SUBPATH_RE.test(sub) || sub.includes('..')) throw new Error('Menu plugin: path harus subpath rute plugin yang valid');
        p.menu.push({ label, path: sub });
      },
      route(method, subpath, handler) {
        requirePerm(p, 'route', 'route');
        const m = String(method || '').toUpperCase();
        if (m !== 'GET' && m !== 'POST') throw new Error('Rute plugin hanya GET atau POST');
        const sub = String(subpath || '').replace(/^\/+/, '');
        if (!SUBPATH_RE.test(sub) || sub.includes('..')) throw new Error('Rute plugin: subpath tidak valid');
        if (typeof handler !== 'function') throw new Error('Rute plugin butuh handler function');
        if (p.routes.size >= MAX_ROUTES_PER_PLUGIN) throw new Error(`Maksimal ${MAX_ROUTES_PER_PLUGIN} rute per plugin`);
        p.routes.set(`${m} ${sub}`, handler);
      },
      log(msg) {
        requirePerm(p, 'log', 'log');
        logLine(p, msg);
      },
      notify(msg) {
        requirePerm(p, 'notify', 'notify');
        const now = Date.now();
        p.notifyTimes = p.notifyTimes.filter((t) => now - t < 60000);
        if (p.notifyTimes.length >= NOTIFY_MAX_PER_MIN) {
          logLine(p, 'notify ditahan: melebihi batas 10 per menit');
          return false;
        }
        p.notifyTimes.push(now);
        logLine(p, `notify: ${cleanText(msg, 200)}`);
        if (notify) {
          try { notify(`plugin:${p.id}`, `[${p.manifest.name}] ${cleanText(msg, 200)}`); }
          catch { /* notifikasi gagal tidak boleh menjatuhkan plugin/panel */ }
        }
        return true;
      },
    };
  }

  function unload(p) {
    p.cards = [];
    p.menu = [];
    p.routes = new Map();
    if (p.status === 'active' || p.status === 'error') p.status = 'disabled';
    p.error = null;
  }

  function load(p) {
    unload(p);
    if (p.invalid || !p.enabled) { p.status = p.invalid ? 'invalid' : 'disabled'; return p; }
    const mainPath = path.join(p.dir, p.manifest.main);
    try {
      // Muat ulang kode terbaru dari disk (Pindai Ulang / aktifkan
      // ulang sesudah folder diganti) — hanya cache berkas utama
      // plugin ini yang dibuang.
      delete require.cache[require.resolve(mainPath)];
      const mod = require(mainPath);
      const register = typeof mod === 'function' ? mod
        : mod && typeof mod.register === 'function' ? mod.register
        : mod && typeof mod.activate === 'function' ? mod.activate
        : null;
      if (!register) throw new Error('Berkas utama harus mengekspor function(api) atau { register(api) }');
      const maybePromise = register(buildApi(p));
      if (maybePromise && typeof maybePromise.then === 'function') {
        // Registrasi async tidak ditunggu (panel tidak boleh tertahan
        // plugin); penolakan belakangan dicatat, bukan unhandled.
        maybePromise.catch((e) => {
          p.status = 'error';
          p.error = cleanText(e && e.message, 300) || 'Plugin gagal dimuat';
          logLine(p, `error async saat registrasi: ${p.error}`);
        });
      }
      p.status = 'active';
      p.error = null;
      logLine(p, `dimuat (${p.cards.length} kartu, ${p.menu.length} menu, ${p.routes.size} rute)`);
    } catch (e) {
      // Error plugin terisolasi: status error + pesan, panel jalan terus.
      unload(p);
      p.status = 'error';
      p.error = cleanText(e && e.message, 300) || 'Plugin gagal dimuat';
      logLine(p, `gagal dimuat: ${p.error}`);
    }
    return p;
  }

  function publicPlugin(p) {
    return {
      id: p.id,
      name: p.manifest ? p.manifest.name : p.id,
      version: p.manifest ? p.manifest.version : null,
      description: p.manifest ? p.manifest.description : '',
      permissions: p.manifest ? [...p.manifest.permissions] : [],
      enabled: p.enabled,
      status: p.status,
      error: p.invalid || p.error,
      cards: p.status === 'active' ? p.cards.length : 0,
      menu: p.status === 'active' ? p.menu.map((m) => ({ label: m.label, path: m.path })) : [],
      routes: p.status === 'active' ? [...p.routes.keys()] : [],
      logs: p.logs.slice(-20),
    };
  }

  function list() {
    return {
      pluginsDir: 'data/plugins',
      permissions: PLUGIN_PERMISSIONS,
      plugins: [...registry.values()].map(publicPlugin),
    };
  }

  function setEnabled(id, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Pilihan aktif/nonaktif plugin tidak valid');
    const p = registry.get(String(id || ''));
    if (!p) { const e = new Error('Plugin tidak ditemukan'); e.statusCode = 404; throw e; }
    if (p.invalid) { const e = new Error(`Plugin tidak valid: ${p.invalid}`); e.statusCode = 400; throw e; }
    p.enabled = enabled;
    if (enabled) load(p); else unload(p);
    saveState();
    return publicPlugin(p);
  }

  function rescan() {
    scan();
    for (const p of registry.values()) if (p.enabled && !p.invalid) load(p);
    saveState();
    return list();
  }

  // Kartu dashboard dari plugin aktif. Handler yang error/timeout
  // menjadi kartu error jujur untuk plugin itu saja.
  async function cards() {
    const out = [];
    for (const p of registry.values()) {
      if (p.status !== 'active') continue;
      for (const card of p.cards) {
        if (!card.handler) {
          out.push({ pluginId: p.id, pluginName: p.manifest.name, title: card.title, body: card.body, error: null });
          continue;
        }
        try {
          const r = await withTimeout(card.handler(), CARD_TIMEOUT_MS, `Kartu plugin "${p.id}"`);
          const body = typeof r === 'string' ? r : r && typeof r === 'object' ? r.body : '';
          out.push({ pluginId: p.id, pluginName: p.manifest.name, title: card.title, body: cleanText(body, 1000), error: null });
        } catch (e) {
          logLine(p, `kartu "${card.title}" error: ${cleanText(e && e.message, 200)}`);
          out.push({ pluginId: p.id, pluginName: p.manifest.name, title: card.title, body: '', error: 'Kartu plugin ini error — lihat log plugin di Pengaturan.' });
        }
      }
    }
    return { cards: out, menu: [...registry.values()].filter((p) => p.status === 'active')
      .flatMap((p) => p.menu.map((m) => ({ pluginId: p.id, pluginName: p.manifest.name, label: m.label, path: m.path }))) };
  }

  // Dispatch /api/plugins/<id>/<subpath>. Mengembalikan null bila
  // plugin/rute tidak ada (server menjawab 404 generik); error
  // handler menjadi 500 generik + log plugin, panel tidak jatuh.
  async function handleRoute(id, method, subpath, ctx = {}) {
    const p = registry.get(String(id || ''));
    if (!p || p.status !== 'active') return null;
    const sub = String(subpath || '').replace(/^\/+/, '');
    const handler = p.routes.get(`${String(method || '').toUpperCase()} ${sub}`);
    if (!handler) return null;
    try {
      const r = await withTimeout(handler({
        method: String(method || '').toUpperCase(),
        path: sub,
        query: ctx.query || {},
        body: ctx.body || {},
        username: ctx.username || null,
      }), ROUTE_TIMEOUT_MS, `Rute plugin "${p.id}"`);
      if (typeof r === 'string') return { status: 200, body: { ok: true, text: cleanText(r, 4000) } };
      if (r && typeof r === 'object') {
        const status = Number.isInteger(r.status) && r.status >= 200 && r.status <= 599 ? r.status : 200;
        const body = r.json !== undefined ? r.json : r;
        const serialized = JSON.stringify(body);
        if (serialized === undefined || serialized.length > 64 * 1024) {
          return { status: 500, body: { error: 'Respons plugin terlalu besar atau tidak dapat diserialisasi' } };
        }
        return { status, body: JSON.parse(serialized) };
      }
      return { status: 200, body: { ok: true } };
    } catch (e) {
      logLine(p, `rute ${method} ${sub} error: ${cleanText(e && e.message, 200)}`);
      return { status: 500, body: { error: 'Plugin error saat menangani permintaan ini — lihat log plugin di Pengaturan' } };
    }
  }

  function start() {
    scan();
    for (const p of registry.values()) if (p.enabled && !p.invalid) load(p);
  }

  return { start, scan, rescan, list, setEnabled, cards, handleRoute, pluginsDir };
}

module.exports = { createPlugins, PLUGIN_PERMISSIONS };
