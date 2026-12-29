'use strict';
// Sinkron tampilan ke akun (v0.45.0) — tema + preset/slider kaca +
// layout widget Dashboard disimpan di server PER AKUN
// (config/appearance.json), supaya perangkat lain yang masuk dengan
// akun yang sama membuka panel dengan tampilan yang sama.
//
// Bawaan MATI per akun: tanpa opt-in toggle "Sinkronkan tema ke
// akun" di Pengaturan, tampilan tetap per perangkat (localStorage)
// persis seperti sebelumnya. Gambar wallpaper sendiri sudah tinggal
// di server (data/wallpaper.*); di sini hanya pilihan memakainya
// (useWallpaper) yang ikut tersinkron.
//
// Nilai dari klien TIDAK dipercaya: tema/preset/widget harus dari
// daftar yang dikenal, angka dijepit ke rentang slider, boolean
// harus boolean asli. Berkas mode 0600, tulis atomik tmp+rename.
const fs = require('fs');
const path = require('path');
const { tempPathFor } = require('./compat');

const THEMES = ['light', 'dark', 'glass', 'win11', 'win7', 'winxp', 'win95', 'macos'];
const PRESETS = ['pegunungan', 'tengah-malam', 'aurora', 'senja', 'hutan', 'grafit'];
const WIDGET_IDS = [
  'clock', 'cpu', 'ram', 'disk', 'battery', 'network', 'uptime',
  'temp', 'load', 'processes', 'servers-online', 'notes',
  'shortcuts', 'speedtest', 'schedules',
];

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || v === '' || v == null) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// null = tidak sah (tema/preset/widget tak dikenal, bentuk rusak).
function normalizeAppearance(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!THEMES.includes(raw.theme)) return null;
  const g = raw.glass && typeof raw.glass === 'object' && !Array.isArray(raw.glass) ? raw.glass : null;
  if (!g || !PRESETS.includes(g.preset)) return null;
  if (!Array.isArray(raw.widgets) || raw.widgets.length > WIDGET_IDS.length) return null;
  const seen = new Set();
  const widgets = [];
  for (const item of raw.widgets) {
    if (!item || typeof item !== 'object' || !WIDGET_IDS.includes(item.id) || seen.has(item.id)) return null;
    seen.add(item.id);
    widgets.push({ id: item.id, size: item.size === 'wide' ? 'wide' : 'small' });
  }
  return {
    theme: raw.theme,
    glass: {
      preset: g.preset,
      dim: clampInt(g.dim, 0, 85, 45),
      cardOpacity: clampInt(g.cardOpacity, 5, 95, 55),
      cardBlur: clampInt(g.cardBlur, 0, 30, 18),
      blur: g.blur === true,
      useWallpaper: g.useWallpaper === true,
    },
    widgets,
  };
}

function createAppearance(configDir) {
  const file = path.join(configDir, 'appearance.json');
  // Cache mtime seperti lib/settings.js: GET dipanggil tiap boot
  // panel; berkas hanya dibaca ulang bila berubah di disk.
  let cache = null; // { mtimeMs, size, users: Map }
  function statKey() {
    try { const st = fs.statSync(file); return { mtimeMs: st.mtimeMs, size: st.size }; }
    catch { return { mtimeMs: null, size: null }; }
  }
  function load() {
    const key = statKey();
    if (cache && cache.mtimeMs === key.mtimeMs && cache.size === key.size) return cache.users;
    const users = new Map();
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const src = raw && typeof raw === 'object' && raw.users && typeof raw.users === 'object' ? raw.users : {};
      for (const name of Object.keys(src)) {
        const rec = src[name];
        if (!rec || typeof rec !== 'object') continue;
        users.set(name, {
          sync: rec.sync === true,
          appearance: normalizeAppearance(rec.appearance),
          updatedAt: Number.isFinite(rec.updatedAt) ? rec.updatedAt : null,
        });
      }
    } catch { /* belum ada / rusak = semua akun bawaan mati */ }
    cache = { ...key, users };
    return users;
  }
  function save(users) {
    fs.mkdirSync(configDir, { recursive: true });
    const out = { users: {} };
    for (const [name, rec] of users) {
      // defineProperty: username "__proto__" tidak boleh mengotori
      // prototipe objek hasil serialisasi.
      Object.defineProperty(out.users, name, { value: rec, enumerable: true, writable: true, configurable: true });
    }
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
    cache = { ...statKey(), users };
  }
  function get(username) {
    const rec = load().get(username);
    if (!rec) return { sync: false, appearance: null, updatedAt: null };
    return { sync: rec.sync, appearance: rec.appearance, updatedAt: rec.updatedAt };
  }
  // body: { sync: boolean, appearance?: {...} }. Menyalakan sinkron
  // wajib membawa tampilan saat ini (perangkat yang menyalakan jadi
  // sumber kebenaran pertama); mematikan mempertahankan tampilan
  // terakhir tersimpan supaya menyalakan lagi tidak kehilangan apa pun
  // (klien tetap mengirim tampilannya saat menyalakan ulang).
  function set(username, body) {
    if (!body || typeof body !== 'object' || typeof body.sync !== 'boolean') {
      throw new Error('Pilihan sinkron tema tidak valid');
    }
    const users = new Map(load());
    const prev = users.get(username) || { sync: false, appearance: null, updatedAt: null };
    let appearance = prev.appearance;
    if (body.appearance !== undefined) {
      appearance = normalizeAppearance(body.appearance);
      if (!appearance) throw new Error('Data tampilan tidak valid');
    }
    if (body.sync && !appearance) throw new Error('Data tampilan tidak valid');
    const rec = { sync: body.sync, appearance, updatedAt: Date.now() };
    users.set(username, rec);
    save(users);
    return { ...rec };
  }
  // Akun dihapus = catatan tampilannya ikut dibersihkan (v0.47.1):
  // username yang sama dibuat ulang nanti mulai dari bawaan mati,
  // bukan mewarisi tampilan akun lama.
  function remove(username) {
    const users = new Map(load());
    if (!users.delete(username)) return { ok: true, removed: false };
    save(users);
    return { ok: true, removed: true };
  }
  return { get, set, remove, file };
}

module.exports = { createAppearance, normalizeAppearance, THEMES, PRESETS, WIDGET_IDS };
