'use strict';
// Dashboard KeiNode — vanilla JS, fetch API saja.
// Glosarium terkunci (temuan 52): proses terkelola (server, situs,
// aplikasi, database, SSH, WebDAV) memakai Start/Stop; saklar jaringan
// (Tunnel, Mode Token, reverse proxy) memakai Nyalakan/Hentikan.
// Jangan dicampur per konsep yang sama.
const $ = (id) => document.getElementById(id);
let currentPath = '';
let filesRoot = 'home'; // 'home' | 'storage' (storage/shared = /sdcard)
function withFilesRoot(url, root) { return url + (url.includes('?') ? '&' : '?') + 'root=' + (root || filesRoot); }
let editorPath = '';
let statusTimer = null;
let historyTimer = null;

// Sesi kedaluwarsa di tengah pemakaian (temuan 10): 401 dari endpoint
// mana pun mengembalikan ke layar masuk lewat checkAuth() — satu jalur
// terpusat di api(), bukan tiap pemanggil menebak sendiri. Endpoint
// masuk/setup/logout dikecualikan supaya tidak berputar (401 saat login
// memang harus tampil sebagai error login), dan penjaga authRedirecting
// membuat banyak 401 serentak (polling) hanya memicu satu checkAuth().
let authRedirecting = false;
function handleSessionExpired(path) {
  if (authRedirecting || !currentRole) return;
  if (/^\/api\/(login|setup|logout)(\/|\?|$)/.test(path)) return;
  authRedirecting = true;
  Promise.resolve()
    .then(() => checkAuth())
    .then(() => {
      if (!$('authView').classList.contains('hidden')) {
        $('authError').textContent = 'Sesi berakhir — masuk lagi untuk melanjutkan.';
      }
    })
    .catch(() => { /* checkAuth menampilkan kegagalannya sendiri */ })
    .finally(() => { authRedirecting = false; });
}
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  } catch {
    throw new Error('Tidak dapat menghubungi KeiNode — periksa Termux masih berjalan, lalu coba lagi');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) handleSessionExpired(path);
    const err = new Error(data.message || data.error || ('Permintaan gagal — coba lagi sebentar lagi')); err.status = res.status; err.code = data.error; throw err;
  }
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// URL dari server yang akan jadi href: hanya http/https yang boleh.
// Skema lain (javascript:, data:, dsb) dari data katalog/rilis/tunnel
// tidak pernah dirender sebagai tautan yang dapat diklik.
const safeHttpUrl = (u) => { const v = String(u || '').trim(); return /^https?:\/\//i.test(v) ? v : null; };
const fmtBytes = (n) => { if (n == null) return '—'; if (n < 1024) return n + ' byte'; const u = ['KB','MB','GB','TB']; let i = 0; n /= 1024; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(1) + ' ' + u[i]; };

// ---------- Toast (pengganti alert) ----------
// Notifikasi kecil neobrutalism menumpuk di atas navbar melayang, hilang
// sendiri ~3,5 detik. type: 'success' (kuning) | 'error' (merah) | 'info'
// (kartu biasa). Konfirmasi destruktif TETAP memakai confirm() bawaan.
function toast(msg, type = 'info') {
  const box = $('toastBox');
  if (!box) return;
  // Tumpukan dibatasi 3: toast tertua dibuang supaya rentetan error
  // tidak menutupi layar; error hidup lebih lama + role=alert supaya
  // pembaca layar mengumumkannya segera (info/sukses cukup status).
  while (box.children.length >= 3) box.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (type !== 'info' ? ' ' + type : '');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'error' ? 'triangle-exclamation' : type === 'success' ? 'check' : 'bolt';
  el.innerHTML = faIcon(ic, 'ic ic-inline') + ' ' + esc(msg);
  box.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 320); }, type === 'error' ? 7000 : 3500);
}

// Anti ketuk-ganda aksi daftar utama: tombol dinonaktifkan +
// aria-busy selama aksi berjalan, ketukan kedua diabaikan, keadaan
// disabled asal dipulihkan sesudahnya (termasuk saat gagal/batal).
async function runBusy(btn, fn) {
  if (!btn || btn.disabled || btn.getAttribute('aria-busy') === 'true') return false;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try { await fn(); return true; }
  finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
}

// ---------- Keadaan kosong ----------
// Ikon FA besar redup + satu baris arahan, menggantikan teks polos
// "belum ada …" yang tersebar di tiap daftar.
function emptyState(icon, text) {
  return `<div class="empty-state">${faIcon(icon, 'ic')}<p>${esc(text)}</p></div>`;
}

// ---------- Salin teks (temuan 39) ----------
// Mengembalikan boolean jujur: true hanya bila teks benar-benar masuk
// clipboard. Di HTTP LAN navigator.clipboard sering tidak ada, jadi
// fallback execCommand dipakai — dan hasil false-nya tidak boleh
// dilaporkan sebagai "tersalin", apalagi untuk token/password yang
// hanya tampil sekali.
async function copyText(text) {
  const v = String(text == null ? '' : text);
  if (!v) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(v);
      return true;
    }
  } catch { /* jatuh ke fallback di bawah */ }
  return copyTextFallback(v);
}
async function copyWithToast(text, okMsg) {
  const ok = await copyText(text);
  if (ok) toast(okMsg, 'success');
  else toast('Gagal menyalin otomatis — salin manual teksnya', 'error');
  return ok;
}

// ---------- Auth ----------
// Multi-pengguna (v0.30.0): role + izin efektif dari /api/setup/status.
// UI menyembunyikan view/tombol terlarang; penegakan sesungguhnya di
// server (lib/permissions.js), jadi menyembunyikan di sini murni soal
// kerapian, bukan keamanan.
let currentUsername = '';
let currentRole = null;
let currentPermissions = null;
const isOwner = () => currentRole === 'owner';
const hasPerm = (name) => isOwner() || !!(currentPermissions && currentPermissions[name]);
function viewAllowed(name) {
  if (isOwner()) return true;
  if (name === 'dashboard') return hasPerm('dashboard');
  if (name === 'files') return hasPerm('filesRead');
  if (name === 'processes') return hasPerm('serversView');
  if (name === 'bantuan') return true;
  return false; // terminal, apps, hosting, tunnel, log, settings
}
function applyPermissionUi() {
  document.querySelectorAll('.tab[data-tab]').forEach((x) => x.classList.toggle('hidden', !viewAllowed(x.dataset.tab)));
  document.querySelectorAll('[data-nav]').forEach((x) => x.classList.toggle('hidden', !viewAllowed(x.dataset.nav)));
  const hide = (id, cond) => { const el = $(id); if (el) el.classList.toggle('hidden', cond); };
  hide('quickActionsCard', !isOwner());
  hide('notesCard', !isOwner());
  hide('speedtestCard', !isOwner());
  hide('pluginCard', !isOwner());
  hide('shareCard', !isOwner());
  hide('viewGalleryBtn', !isOwner());
  hide('filesViewRow', !isOwner());
  hide('gitFetchBtn', !isOwner());
  hide('gitPullBtn', !isOwner());
  hide('mkdirBtn', !hasPerm('filesWrite'));
  hide('newFileBtn', !hasPerm('filesWrite'));
  hide('uploadLabel', !hasPerm('filesWrite'));
  hide('editorSave', !hasPerm('filesWrite'));
  hide('starterCard', !isOwner());
  hide('procFormCard', !isOwner());
  hide('scheduleCard', !isOwner());
  hide('consoleInput', !isOwner());
  hide('consoleSend', !isOwner());
  hide('consoleClear', !isOwner());
  applyRoleCopy();
}
// Teks sadar peran (v0.38.0, audit tamu): deskripsi view tidak lagi
// menjanjikan fitur khusus pemilik (speed test, aksi cepat, jadwal,
// backup, kirim perintah konsol) kepada pengguna terbatas.
function applyRoleCopy() {
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  if (isOwner()) {
    set('dashboardDesc', 'Status perangkat, riwayat, speed test, dan aksi cepat.');
    set('drawerDashboardDesc', 'Status perangkat, riwayat, speed test, aksi cepat');
    set('filesDesc', 'Berkas, editor, galeri, tong sampah, dan link berbagi.');
    set('processesDesc', 'Server, konsol, jadwal, dan backup per server.');
    set('drawerProcessesDesc', 'Server, konsol, jadwal, backup');
    const intro = $('processesIntro'); if (intro) intro.innerHTML = 'Pantau CPU/RAM, buka konsol, dan buat backup tiap server. <strong>Batas RAM bersifat lunak:</strong> KeiNode memantau dan bereaksi, bukan membatasi secara paksa.';
  } else {
    set('dashboardDesc', 'Status perangkat dan riwayat pemakaian.');
    set('drawerDashboardDesc', 'Status perangkat dan riwayat');
    set('filesDesc', 'Berkas dan editor. Berkas titik sensitif disembunyikan untuk akun terbatas.');
    const canControl = hasPerm('serversControl');
    set('processesDesc', canControl
      ? 'Server dan konsol log. Start, Stop, dan Restart sesuai izin akunmu.'
      : 'Lihat server dan konsol log.');
    set('drawerProcessesDesc', canControl ? 'Server, konsol, Start/Stop' : 'Server dan konsol log');
    set('processesIntro', canControl
      ? 'Pantau CPU/RAM, buka konsol log, dan Start/Stop/Restart server sesuai izin akunmu.'
      : 'Pantau CPU/RAM dan buka konsol log server.');
  }
  // Bantuan (v0.38.0): bagian khusus pemilik ditandai untuk akun
  // terbatas supaya tidak mencari menu yang memang tidak tampil.
  hide0('helpLimitedNote', isOwner());
  document.querySelectorAll('#tab-bantuan [data-help-owner]').forEach((sec) => {
    const summary = sec.querySelector('summary');
    if (!summary) return;
    let badge = summary.querySelector('.help-owner-badge');
    if (isOwner()) {
      if (badge) badge.remove();
      sec.classList.remove('help-unavailable');
      return;
    }
    const full = sec.dataset.helpOwner === 'full';
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'badge help-owner-badge ' + (full ? 'warn' : 'manual');
      summary.appendChild(badge);
    }
    badge.textContent = full ? 'Khusus pemilik' : 'Sebagian khusus pemilik';
    sec.classList.toggle('help-unavailable', full);
  });
}
function hide0(id, cond) { const el = $(id); if (el) el.classList.toggle('hidden', cond); }
let authBusy = false;
// Halaman masuk (v0.37.0): jam/sapaan, status publik minimal, ingat
// nama pengguna (localStorage saja — password TIDAK pernah disimpan),
// tombol mata, peringatan Caps Lock, goyang saat gagal.
let authPublicAt = 0;
let authClockMinute = -1;
function updateAuthClock() {
  const t = $('authTime'); if (!t) return;
  const now = new Date();
  // Tick jam 20 detik, tampilannya beresolusi menit: dalam menit yang
  // sama tidak ada yang berubah, jadi lewati format tanggal + tulis DOM.
  const minute = Math.floor(now.getTime() / 60000);
  if (minute === authClockMinute) return;
  authClockMinute = minute;
  t.textContent = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const g = $('authGreeting'); if (g) g.textContent = greetingForHour(now.getHours());
  const d = $('authDate');
  if (d) d.textContent = now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
async function loadAuthPublic() {
  // Sekali per 15 detik cukup: checkAuth bisa terpanggil beruntun
  // (401 dari polling) dan status publik tidak berubah secepat itu.
  if (Date.now() - authPublicAt < 15000) return;
  authPublicAt = Date.now();
  try {
    const s = await api('/api/public/status');
    if (s.hostname) $('authDevice').textContent = s.hostname;
    const parts = ['Server berjalan'];
    if (s.uptimeSeconds != null) parts.push('uptime ' + fmtUptime(s.uptimeSeconds));
    if (s.battery && s.battery.percent != null) {
      parts.push('baterai ' + Math.round(s.battery.percent) + '%' + (s.battery.charging ? ' (mengisi daya)' : ''));
    }
    $('authStatusText').textContent = parts.join(' · ');
    $('authStatus').classList.remove('off');
    // Wallpaper sendiri di halaman masuk hanya bila pemilik
    // mengizinkannya (opt-in Pengaturan > Tema, bawaan mati).
    if (s.loginWallpaper) {
      document.documentElement.style.setProperty('--login-wallpaper-url', "url('/api/public/wallpaper')");
      document.body.classList.add('login-wallpaper');
    } else {
      document.body.classList.remove('login-wallpaper');
    }
  } catch {
    $('authStatusText').textContent = 'Server tidak terjangkau';
    $('authStatus').classList.add('off');
  }
}
function showAuthExtras() {
  // Layar masuk/setup: logo kecil header disembunyikan (logo besar hero
  // sudah tampil), tombol tema kanan atas tetap ada (v0.37.1).
  document.body.classList.add('auth-screen');
  updateAuthClock();
  loadAuthPublic();
  // Ingat nama pengguna terakhir di perangkat ini saja.
  try {
    const remembered = localStorage.getItem('keinode-username');
    if (remembered && !$('authUser').value) $('authUser').value = remembered;
  } catch { /* mode privat dsb */ }
}
function shakeAuthCard() {
  const card = $('authCard'); if (!card) return;
  card.classList.remove('auth-shake');
  void card.offsetWidth; // mulai ulang animasi goyang
  card.classList.add('auth-shake');
}
async function checkAuth() {
  let s;
  const hideBoot = () => { const b = $('bootView'); if (b) b.classList.add('hidden'); };
  try {
    s = await api('/api/setup/status');
  } catch (e) {
    // Server tidak terjangkau: jangan tinggalkan halaman kosong —
    // tampilkan pesan + tombol Coba Lagi di kartu masuk.
    $('appView').classList.add('hidden');
    $('helpBtn').classList.add('hidden'); $('menuBtn').classList.add('hidden');
    $('authView').classList.remove('hidden');
    $('authTitle').textContent = 'KeiNode Tidak Terjangkau';
    $('authHint').textContent = 'Panel gagal menghubungi server KeiNode. Periksa Termux masih berjalan, lalu coba lagi.';
    $('authError').textContent = e.message;
    $('authBtn').textContent = 'Coba Lagi';
    $('authBtn').disabled = false;
    $('authBtn').onclick = () => checkAuth();
    hideBoot();
    showAuthExtras();
    return;
  }
  if (!s.authenticated) {
    // Polling berhenti bersama sesi: tanpa ini timer status terus
    // menembak endpoint terautentikasi dan memicu 401 berulang.
    clearInterval(statusTimer); clearInterval(historyTimer);
    currentUsername = ''; currentRole = null; currentPermissions = null;
    cancelAppearanceSync();
    setWidgetEdit(false);
    for (const k of Object.keys(widgetData)) widgetData[k] = null;
    $('appView').classList.add('hidden');
    $('helpBtn').classList.add('hidden'); $('menuBtn').classList.add('hidden');
    $('authView').classList.remove('hidden');
    $('authTitle').textContent = s.setup ? 'Masuk KeiNode' : 'Buat Akun KeiNode';
    $('authHint').textContent = s.setup ? 'Masuk dengan akun yang sudah dibuat.' : 'Buat nama pengguna dan password (minimal 8 karakter). Password hanya disimpan sebagai hash.';
    $('authBtn').textContent = s.setup ? 'Masuk' : 'Buat akun dan masuk';
    $('authBtn').disabled = false;
    $('authBtn').onclick = async () => {
      if (authBusy) return;
      authBusy = true; $('authBtn').disabled = true;
      try {
        const body = { username: $('authUser').value.trim(), password: $('authPass').value };
        const code = $('authTotp').value.trim();
        if (code) body.totpCode = code;
        const d = await api(s.setup ? '/api/login' : '/api/setup', { method: 'POST', body: JSON.stringify(body) });
        // Nama pengguna diingat di perangkat ini (bukan password).
        try { localStorage.setItem('keinode-username', body.username); } catch { /* mode privat dsb */ }
        if (d && d.needTotp) {
          // Password benar, 2FA aktif: tampilkan kolom kode, belum masuk.
          $('authTotpRow').classList.remove('hidden');
          $('authHint').textContent = 'Masukkan kode 6 digit dari aplikasi autentikator.';
          $('authError').textContent = '';
          $('authTotp').focus();
          return;
        }
        await checkAuth();
      } catch (e) { $('authError').textContent = e.message; shakeAuthCard(); }
      finally { authBusy = false; $('authBtn').disabled = false; }
    };
    hideBoot();
    showAuthExtras();
    return;
  }
  hideBoot();
  document.body.classList.remove('login-wallpaper');
  document.body.classList.remove('auth-screen');
  $('authView').classList.add('hidden'); $('appView').classList.remove('hidden');
  $('helpBtn').classList.remove('hidden'); $('menuBtn').classList.remove('hidden');
  if ((s.username || '') !== currentUsername) cancelAppearanceSync();
  currentUsername = s.username || '';
  currentRole = s.role || null;
  currentPermissions = s.permissions || null;
  $('drawerUserName').textContent = (s.username || '—') + (isOwner() ? '' : ' · Pengguna terbatas');
  applyPermissionUi();
  await loadAppearanceSync();
  renderWidgets();
  // Rute hash dihormati sesudah masuk (tautan #/files dsb. tetap
  // mendarat di view-nya); tanpa hash, Dashboard — atau view pertama
  // yang diizinkan untuk akun terbatas. showView menegakkan izin.
  const hashView = viewFromHash();
  if (hashView) showView(hashView, { fromHash: true, focus: false });
  else if (!viewAllowed('dashboard')) {
    showView(['files', 'processes', 'bantuan'].find((v) => viewAllowed(v)) || 'bantuan', { focus: false });
  } else {
    currentView = 'dashboard';
    document.title = VIEW_TITLES.dashboard + ' — KeiNode';
    if (location.hash !== '#/dashboard') history.replaceState(null, '', '#/dashboard');
  }
  if (hasPerm('dashboard') && !statusLoadedOnce) renderStatusSkeleton();
  if (hasPerm('dashboard')) { loadStatus(true); loadHistory(true); }
  if (hasPerm('filesRead')) { loadFiles(''); loadTrash(); }
  if (hasPerm('serversView')) loadProcesses();
  if (isOwner()) {
    loadApps(); loadSites(); loadTemplates(); loadNotes();
    loadWakelock(); loadLan(); loadShares();
    loadSpeedtest(); loadPluginCards();
    loadWallpaperInfo();
  }
  clearInterval(statusTimer);
  if (hasPerm('dashboard')) statusTimer = setInterval(loadStatus, 5000);
  // Riwayat cukup diambil tiap 30 detik (sesuai irama sampler di server).
  clearInterval(historyTimer);
  if (hasPerm('dashboard')) historyTimer = setInterval(loadHistory, 30000);
}
['authUser', 'authPass', 'authTotp'].forEach((id) => {
  $(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('authBtn').click(); }
  });
});
// Tombol mata: lihat/sembunyikan password yang sedang diketik.
if ($('authPassToggle')) $('authPassToggle').onclick = () => {
  const pass = $('authPass');
  const show = pass.type === 'password';
  pass.type = show ? 'text' : 'password';
  $('authPassToggle').setAttribute('aria-pressed', show ? 'true' : 'false');
  $('authPassToggle').title = show ? 'Sembunyikan password' : 'Tampilkan password';
  $('authPassToggle').setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
  pass.focus();
};
// Peringatan Caps Lock saat mengetik password.
['keydown', 'keyup'].forEach((type) => {
  $('authPass').addEventListener(type, (e) => {
    const caps = !!(e.getModifierState && e.getModifierState('CapsLock'));
    $('authCaps').classList.toggle('hidden', !caps);
  });
});
$('authPass').addEventListener('blur', () => $('authCaps').classList.add('hidden'));
// ---------- Tema: Klasik Terang / Klasik Gelap / Kaca (v0.36.0) ----------
// Tema awal diterapkan script kecil di <head> (localStorage
// 'keinode-theme'; nilai lama light/dark tetap sah = Klasik).
// Tombol header berputar Terang -> Gelap -> Kaca; pilihan eksplisit
// ada di kartu Tema Pengaturan. Pengaturan Kaca (preset, kegelapan,
// opasitas kartu, blur) tersimpan di 'keinode-glass' perangkat ini;
// wallpaper unggahan tinggal di server (data/wallpaper.*).
const THEME_ORDER = ['light', 'dark', 'glass', 'win11', 'win7', 'winxp', 'win95', 'macos'];
const THEME_LABEL = { light: 'Klasik Terang', dark: 'Klasik Gelap', glass: 'Kaca', win11: 'Windows 11 Fluent', win7: 'Windows 7 Aero', winxp: 'Windows XP Luna', win95: 'Windows 95 Retro', macos: 'macOS' };
const THEME_COLORS = { light: '#FFC900', dark: '#17140f', glass: '#0f1115', win11: '#eef4fb', win7: '#7fb6c9', winxp: '#245edb', win95: '#008080', macos: '#f5f5f7' };
// Tema yang memakai latar gradasi/wallpaper + slider kaca yang sama.
const WALLPAPER_THEMES = ['glass', 'win11', 'win7', 'macos'];
const GLASS_PRESETS = [
  { id: 'pegunungan', name: 'Pegunungan', css: 'linear-gradient(168deg,#2b6ea6 0%,#1b4a73 42%,#0b2438 78%,#071623 100%)' },
  { id: 'tengah-malam', name: 'Tengah Malam', css: 'linear-gradient(155deg,#101736 0%,#1a2450 48%,#0a0f26 100%)' },
  { id: 'aurora', name: 'Aurora', css: 'radial-gradient(72% 46% at 12% 8%,rgba(45,212,191,.42),transparent 68%),radial-gradient(64% 42% at 88% 30%,rgba(167,139,250,.36),transparent 70%),linear-gradient(180deg,#06121f,#0a1a2c)' },
  { id: 'senja', name: 'Senja', css: 'linear-gradient(172deg,#241038 0%,#571f52 46%,#93361c 88%,#5c2413 100%)' },
  { id: 'hutan', name: 'Hutan', css: 'linear-gradient(164deg,#07231b 0%,#0e3d2c 52%,#123f24 100%)' },
  { id: 'grafit', name: 'Grafit', css: 'linear-gradient(180deg,#23262e 0%,#101216 100%)' },
];
let glassCfg = { preset: 'pegunungan', dim: 45, cardOpacity: 55, cardBlur: 18, blur: false, useWallpaper: false };
try {
  const savedGlass = JSON.parse(localStorage.getItem('keinode-glass') || 'null');
  if (savedGlass && typeof savedGlass === 'object') glassCfg = { ...glassCfg, ...savedGlass };
} catch { /* mode privat dsb */ }
// Normalisasi sekali: nilai tersimpan pemilik dihormati, hanya dijepit
// ke rentang slider (opasitas 5-95, kegelapan 0-85); nilai rusak -> bawaan.
glassCfg.cardOpacity = Number.isFinite(Number(glassCfg.cardOpacity)) && glassCfg.cardOpacity !== '' && glassCfg.cardOpacity != null
  ? Math.min(95, Math.max(5, Math.round(Number(glassCfg.cardOpacity)))) : 55;
glassCfg.dim = Number.isFinite(Number(glassCfg.dim)) && glassCfg.dim !== '' && glassCfg.dim != null
  ? Math.min(85, Math.max(0, Math.round(Number(glassCfg.dim)))) : 45;
// Blur kartu terpisah dari blur wallpaper (toggle lama): nilai lama tanpa
// cardBlur -> bawaan 18px; 0px = wallpaper tajam menembus kartu.
glassCfg.cardBlur = Number.isFinite(Number(glassCfg.cardBlur)) && glassCfg.cardBlur !== '' && glassCfg.cardBlur != null
  ? Math.min(30, Math.max(0, Math.round(Number(glassCfg.cardBlur)))) : 18;
let wallpaperInfo = { has: false, loginVisible: false };
function saveGlassCfg() {
  try { localStorage.setItem('keinode-glass', JSON.stringify(glassCfg)); } catch { /* mode privat */ }
  queueAppearanceSync();
}
// Sinkron tampilan ke akun (v0.45.0): toggle di kartu Tema, bawaan
// mati. Mati = persis perilaku lama (localStorage per perangkat).
// Nyala = tema + preset/slider kaca + layout widget disimpan server
// per akun (POST /api/appearance, username dari sesi); perangkat
// lain mengambilnya saat masuk (loadAppearanceSync di checkAuth).
// Gambar wallpaper sudah di server; yang ikut hanya pilihan pakainya.
let appearanceSync = false;
let applyingAppearance = false;
let appearancePushTimer = null;
// Generasi sinkron tampilan: naik tiap toggle/logout/ganti akun,
// supaya timer debounce lama tidak pernah POST sesudah sinkron
// dimatikan atau sesi berganti akun (v0.47.1).
let appearanceGeneration = 0;
function cancelAppearanceSync() {
  appearanceGeneration++;
  clearTimeout(appearancePushTimer);
  appearancePushTimer = null;
  appearanceSync = false;
}
function collectAppearance() {
  return {
    theme: currentTheme(),
    glass: { ...glassCfg },
    widgets: (typeof widgetLayout !== 'undefined' ? widgetLayout : []).map((x) => ({ id: x.id, size: x.size })),
  };
}
function queueAppearanceSync() {
  if (!appearanceSync || applyingAppearance || !currentUsername) return;
  const usernameAtQueue = currentUsername;
  const generationAtQueue = appearanceGeneration;
  clearTimeout(appearancePushTimer);
  appearancePushTimer = setTimeout(async () => {
    appearancePushTimer = null;
    // Cek ulang tepat sebelum POST: toggle-off/logout/ganti akun
    // sesudah timer dijadwalkan membatalkan kiriman ini.
    if (!appearanceSync || currentUsername !== usernameAtQueue
      || appearanceGeneration !== generationAtQueue) return;
    try {
      await api('/api/appearance', { method: 'POST', body: JSON.stringify({ sync: true, appearance: collectAppearance() }) });
    } catch {
      if (currentUsername !== usernameAtQueue || appearanceGeneration !== generationAtQueue) return;
      const msg = $('themeMsg');
      if (msg) msg.textContent = 'Sinkron tampilan gagal tersimpan ke server — periksa koneksi, lalu ubah lagi tampilannya.';
    }
  }, 600);
}
function applyAppearance(a) {
  if (!a || typeof a !== 'object') return;
  applyingAppearance = true;
  try {
    if (a.glass && typeof a.glass === 'object') {
      glassCfg = { ...glassCfg, ...a.glass };
      glassCfg.cardOpacity = Number.isFinite(Number(glassCfg.cardOpacity)) && glassCfg.cardOpacity != null && glassCfg.cardOpacity !== ''
        ? Math.min(95, Math.max(5, Math.round(Number(glassCfg.cardOpacity)))) : 55;
      glassCfg.dim = Number.isFinite(Number(glassCfg.dim)) && glassCfg.dim != null && glassCfg.dim !== ''
        ? Math.min(85, Math.max(0, Math.round(Number(glassCfg.dim)))) : 45;
      glassCfg.cardBlur = Number.isFinite(Number(glassCfg.cardBlur)) && glassCfg.cardBlur != null && glassCfg.cardBlur !== ''
        ? Math.min(30, Math.max(0, Math.round(Number(glassCfg.cardBlur)))) : 18;
      glassCfg.blur = glassCfg.blur === true;
      glassCfg.useWallpaper = glassCfg.useWallpaper === true;
      if (!GLASS_PRESETS.some((x) => x.id === glassCfg.preset)) glassCfg.preset = GLASS_PRESETS[0].id;
      saveGlassCfg();
    }
    if (Array.isArray(a.widgets)) {
      widgetLayout = sanitizeWidgetLayout(a.widgets);
      saveWidgetLayout();
      renderWidgets();
    }
    if (THEME_ORDER.includes(a.theme)) setTheme(a.theme);
    else { applyGlassVars(); syncThemeUi(); }
  } finally { applyingAppearance = false; }
}
async function loadAppearanceSync() {
  const usernameAtLoad = currentUsername;
  const generationAtLoad = appearanceGeneration;
  try {
    const d = await api('/api/appearance');
    if (currentUsername !== usernameAtLoad || appearanceGeneration !== generationAtLoad) return;
    appearanceSync = !!(d && d.sync);
    if (appearanceSync && d.appearance) applyAppearance(d.appearance);
  } catch {
    if (currentUsername === usernameAtLoad && appearanceGeneration === generationAtLoad) appearanceSync = false;
  }
  syncThemeUi();
}
if ($('themeSyncToggle')) $('themeSyncToggle').onchange = async (e) => {
  const enabled = !!e.target.checked;
  // Timer debounce lama dibatalkan dulu di kedua arah: mematikan
  // tidak boleh disusul POST sync:true dari perubahan sebelumnya.
  const wasSync = appearanceSync;
  cancelAppearanceSync();
  appearanceSync = wasSync;
  try {
    await api('/api/appearance', {
      method: 'POST',
      body: JSON.stringify(enabled ? { sync: true, appearance: collectAppearance() } : { sync: false }),
    });
    appearanceSync = enabled;
    toast(enabled ? 'Tampilan disinkronkan ke akun — perangkat lain ikut tampilan ini' : 'Sinkron tampilan mati — tampilan kembali per perangkat', 'success');
  } catch (err) {
    e.target.checked = appearanceSync;
    toast(err.message, 'error');
  }
};
function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return THEME_ORDER.includes(t) ? t : 'light';
}
// Terminal ikut tema: Klasik pekat seperti semula; Kaca tembus pandang
// (v0.36.3, permintaan pemilik "terminal bisa gak di tembus") dengan
// alpha mengikuti slider Opasitas kartu, berlantai 65% supaya teks
// tetap terbaca di atas wallpaper terang (25% terbukti terlalu bening
// di HP pemilik, 45% pun masih pucat, v0.37.1), berplafon 92%. Instance
// xterm yang sudah terbuka didaftarkan di sini supaya slider/tema
// mengubahnya langsung tanpa menyambung ulang.
const termThemeTargets = new Set();
function glassTermAlpha() {
  return Math.min(0.92, Math.max(0.65, (Number(glassCfg.cardOpacity) || 55) / 100));
}
function terminalTheme() {
  const palette = {
    black: '#3a342a', red: '#ff6b6b', green: '#69db7c', yellow: '#ffd43b',
    blue: '#74c0fc', magenta: '#e599f7', cyan: '#66d9e8', white: '#f1f3f5',
    brightBlack: '#868e96', brightRed: '#ff8787', brightGreen: '#8ce99a', brightYellow: '#ffe066',
    brightBlue: '#91caff', brightMagenta: '#eebefa', brightCyan: '#99e9f2', brightWhite: '#ffffff',
  };
  if (WALLPAPER_THEMES.includes(currentTheme())) {
    const accent = currentTheme() === 'glass' ? '#7cc4ff' : '#4da3ff';
    return {
      ...palette,
      background: `rgba(10,13,18,${glassTermAlpha()})`,
      foreground: '#ffffff', cursor: accent, cursorAccent: '#0a141f',
      selectionBackground: 'rgba(77,163,255,.38)', selectionForeground: '#ffffff',
    };
  }
  // XP/95: seleksi biru/navy era-nya (pink Klasik janggal di kulit itu);
  // latar xterm Win95 hitam pekat menyatu kontainernya yang #000.
  if (currentTheme() === 'winxp') {
    return {
      ...palette,
      background: '#16130e', foreground: '#f5f2e4', cursor: '#ffffff', cursorAccent: '#16130e',
      selectionBackground: '#245edb', selectionForeground: '#ffffff',
    };
  }
  if (currentTheme() === 'win95') {
    return {
      ...palette,
      background: '#000000', foreground: '#c0c0c0', cursor: '#c0c0c0', cursorAccent: '#000000',
      selectionBackground: '#000080', selectionForeground: '#ffffff',
    };
  }
  return {
    ...palette,
    background: '#16130e', foreground: '#e6f2d8', cursor: '#ffc900', cursorAccent: '#16130e',
    selectionBackground: '#ff90e8', selectionForeground: '#16130e',
  };
}
function applyTerminalTheme() {
  const theme = terminalTheme();
  for (const term of termThemeTargets) {
    try { term.options.theme = theme; } catch { /* instance sudah dibuang */ }
  }
}
function applyGlassVars() {
  const root = document.documentElement;
  const preset = GLASS_PRESETS.find((x) => x.id === glassCfg.preset) || GLASS_PRESETS[0];
  root.dataset.glassPreset = preset.id;
  root.style.setProperty('--glass-preset', preset.css);
  root.style.setProperty('--glass-dim', String(Math.min(85, Math.max(0, Number(glassCfg.dim) || 0)) / 100));
  const cardAlpha = Math.min(95, Math.max(5, Number(glassCfg.cardOpacity) || 55)) / 100;
  root.style.setProperty('--glass-card-alpha', String(cardAlpha));
  // Permukaan turunan ikut slider supaya efeknya terasa di mana-mana:
  // dock/header sedikit lebih pekat dari kartu, input lebih pekat lagi
  // (teks isian tetap terbaca), permukaan kode/terminal berlantai 45%.
  root.style.setProperty('--glass-nav-alpha', String(Math.min(0.95, cardAlpha + 0.1)));
  root.style.setProperty('--glass-input-alpha', String(Math.min(0.92, cardAlpha + 0.2)));
  root.style.setProperty('--glass-code-alpha', String(Math.min(0.92, Math.max(0.45, cardAlpha + 0.2))));
  root.style.setProperty('--glass-term-alpha', String(glassTermAlpha()));
  const cardBlur = Math.min(30, Math.max(0, Number(glassCfg.cardBlur) || 0));
  root.style.setProperty('--glass-card-blur', cardBlur + 'px');
  root.style.setProperty('--glass-card-saturate', cardBlur > 0 ? '1.5' : '1');
  document.body.classList.toggle('glass-blur', !!glassCfg.blur);
  document.body.classList.toggle('glass-wallpaper', !!(glassCfg.useWallpaper && wallpaperInfo.has));
  if (glassCfg.useWallpaper && wallpaperInfo.has) {
    root.style.setProperty('--glass-wallpaper-url', `url('/api/wallpaper/image?v=${wallpaperInfo.updatedAt || 0}')`);
  } else {
    root.style.removeProperty('--glass-wallpaper-url');
  }
}
function syncThemeUi() {
  const t = currentTheme();
  document.querySelectorAll('[data-theme-choice]').forEach((b) => {
    const active = b.dataset.themeChoice === t;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  document.querySelectorAll('[data-glass-preset]').forEach((b) => {
    const active = !glassCfg.useWallpaper && b.dataset.glassPreset === glassCfg.preset;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const dim = $('glassDim'); if (dim) dim.value = glassCfg.dim;
  const dimVal = $('glassDimVal'); if (dimVal) dimVal.textContent = glassCfg.dim + '%';
  const op = $('glassCardOpacity'); if (op) op.value = glassCfg.cardOpacity;
  const opVal = $('glassCardVal'); if (opVal) opVal.textContent = glassCfg.cardOpacity + '%';
  const cb = $('glassCardBlur'); if (cb) cb.value = glassCfg.cardBlur;
  const cbVal = $('glassCardBlurVal'); if (cbVal) cbVal.textContent = glassCfg.cardBlur + 'px';
  const blur = $('glassBlur'); if (blur) blur.checked = !!glassCfg.blur;
  const loginWp = $('wallpaperLoginVisible'); if (loginWp) loginWp.checked = !!wallpaperInfo.loginVisible;
  const syncTg = $('themeSyncToggle'); if (syncTg) syncTg.checked = !!appearanceSync;
  const del = $('wallpaperDelete'); if (del) del.classList.toggle('hidden', !wallpaperInfo.has);
  const state = $('wallpaperState');
  if (state) state.textContent = wallpaperInfo.has
    ? (glassCfg.useWallpaper ? 'Wallpaper sendiri aktif' : 'Wallpaper tersimpan — ketuk Unggah untuk mengganti, atau pilih preset untuk kembali ke gradasi')
    : 'Belum ada wallpaper sendiri';
  const glassBox = $('glassSettings');
  if (glassBox) glassBox.classList.toggle('hidden', !WALLPAPER_THEMES.includes(t));
  const glassNote = $('glassThemeNote');
  if (glassNote) {
    const fixed = !WALLPAPER_THEMES.includes(t);
    glassNote.classList.toggle('hidden', !fixed);
    if (fixed) {
      glassNote.textContent = 'Latar & kaca hanya berlaku untuk tema Kaca, Windows 11 Fluent, Windows 7 Aero, dan macOS. Tema sekarang (' + THEME_LABEL[t] + ') berlatar tetap khas eranya, jadi preset wallpaper dan slider kaca disembunyikan.';
    }
  }
  const toggle = $('themeToggle');
  if (toggle) {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(t) + 1) % THEME_ORDER.length];
    toggle.title = 'Tema sekarang: ' + THEME_LABEL[t] + ' — ketuk untuk ' + THEME_LABEL[next];
    toggle.setAttribute('aria-label', toggle.title);
  }
}
function setTheme(next) {
  if (!THEME_ORDER.includes(next)) next = 'light';
  document.documentElement.dataset.theme = next;
  const tc = document.getElementById('themeColor');
  if (tc) tc.content = THEME_COLORS[next] || '#FFC900';
  try { localStorage.setItem('keinode-theme', next); } catch { /* mode privat dsb */ }
  queueAppearanceSync();
  applyGlassVars();
  syncThemeUi();
  applyTerminalTheme();
  updateGlassClock();
}
$('themeToggle').onclick = () => {
  const idx = THEME_ORDER.indexOf(currentTheme());
  setTheme(THEME_ORDER[(idx + 1) % THEME_ORDER.length]);
  toast('Tema: ' + THEME_LABEL[currentTheme()]);
};
document.querySelectorAll('[data-theme-choice]').forEach((b) => {
  b.onclick = () => setTheme(b.dataset.themeChoice);
});
function renderGlassPresets() {
  const box = $('wallpaperPresets');
  if (!box) return;
  box.innerHTML = GLASS_PRESETS.map((pr) => `<button type="button" class="wallpaper-preset" data-glass-preset="${esc(pr.id)}" style="background:${esc(pr.css)}" aria-label="Preset latar ${esc(pr.name)}"><span>${esc(pr.name)}</span></button>`).join('');
  box.querySelectorAll('[data-glass-preset]').forEach((b) => {
    b.onclick = () => {
      glassCfg.preset = b.dataset.glassPreset;
      glassCfg.useWallpaper = false;
      saveGlassCfg(); applyGlassVars(); syncThemeUi();
      if (!WALLPAPER_THEMES.includes(currentTheme())) setTheme('glass');
    };
  });
}
async function loadWallpaperInfo() {
  if (!isOwner()) { wallpaperInfo = { has: false }; applyGlassVars(); syncThemeUi(); return; }
  try { wallpaperInfo = await api('/api/wallpaper'); }
  catch { wallpaperInfo = { has: false }; }
  applyGlassVars(); syncThemeUi();
}
// Perkecil gambar di perangkat ini sebelum unggah: sisi terpanjang
// maksimal 1600px, keluar sebagai JPEG/PNG/WebP sesuai aslinya.
function resizeWallpaper(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ? file.type : 'image/jpeg';
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (blob) resolve(blob); else reject(new Error('Gambar tidak dapat diproses'));
        }, mime, 0.88);
      } catch (e) { URL.revokeObjectURL(url); reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Berkas itu bukan gambar yang terbaca')); };
    img.src = url;
  });
}
document.querySelectorAll('label.upload-label[tabindex]').forEach((l)=>{l.addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();l.click();}});});
if ($('wallpaperFile')) $('wallpaperFile').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const msg = $('themeMsg');
  try {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Format harus JPEG, PNG, atau WebP');
    if (msg) msg.textContent = 'Memperkecil dan mengunggah wallpaper…';
    const blob = await resizeWallpaper(file);
    if (blob.size > 5 * 1024 * 1024) throw new Error('Sesudah diperkecil ukurannya masih di atas 5 MB — pilih gambar lain');
    const res = await fetch('/api/wallpaper', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Unggah wallpaper gagal');
    wallpaperInfo = data;
    glassCfg.useWallpaper = true;
    saveGlassCfg(); applyGlassVars(); syncThemeUi();
    if (!WALLPAPER_THEMES.includes(currentTheme())) setTheme('glass');
    if (msg) msg.textContent = 'Wallpaper terpasang.';
    toast('Wallpaper terpasang', 'success');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    toast(err.message, 'error');
  }
};
if ($('wallpaperDelete')) $('wallpaperDelete').onclick = async () => {
  if (!confirm('Hapus wallpaper sendiri? Latar kembali ke preset gradasi.')) return;
  try {
    wallpaperInfo = await api('/api/wallpaper', { method: 'DELETE' });
    glassCfg.useWallpaper = false;
    saveGlassCfg(); applyGlassVars(); syncThemeUi();
    toast('Wallpaper dihapus', 'success');
  } catch (err) { toast(err.message, 'error'); }
};
// Slider Kaca (v0.42.0): geseran memicu puluhan event input per detik
// — terapkan variabel CSS paling sering sekali per frame (rAF), dan
// simpan ke localStorage hanya saat geseran selesai (change), bukan
// tiap event. Nilai di glassCfg tetap mutakhir seketika.
let glassRafPending = false;
function scheduleGlassApply() {
  if (glassRafPending) return;
  glassRafPending = true;
  requestAnimationFrame(() => {
    glassRafPending = false;
    applyGlassVars(); syncThemeUi();
    if (typeof applyTerminalTheme === 'function') applyTerminalTheme();
  });
}
function bindGlassSlider(id, key) {
  const el = $(id);
  if (!el) return;
  el.oninput = (e) => { glassCfg[key] = Number(e.target.value); scheduleGlassApply(); };
  el.onchange = (e) => { glassCfg[key] = Number(e.target.value); saveGlassCfg(); scheduleGlassApply(); };
}
bindGlassSlider('glassDim', 'dim');
bindGlassSlider('glassCardOpacity', 'cardOpacity');
bindGlassSlider('glassCardBlur', 'cardBlur');
if ($('glassBlur')) $('glassBlur').onchange = (e) => { glassCfg.blur = !!e.target.checked; saveGlassCfg(); applyGlassVars(); syncThemeUi(); };
// Opt-in wallpaper halaman masuk (v0.37.0): pilihan pemilik di server,
// bukan per perangkat — berlaku untuk siapa pun yang membuka panel.
if ($('wallpaperLoginVisible')) $('wallpaperLoginVisible').onchange = async (e) => {
  const enabled = !!e.target.checked;
  try {
    wallpaperInfo = await api('/api/wallpaper/login-visibility', { method: 'POST', body: JSON.stringify({ enabled }) });
    syncThemeUi();
    toast(enabled ? 'Wallpaper tampil di halaman masuk' : 'Wallpaper disembunyikan dari halaman masuk', 'success');
  } catch (err) {
    e.target.checked = !!wallpaperInfo.loginVisible;
    toast(err.message, 'error');
  }
};
// Jam + sapaan Dashboard Kaca (hanya tampil di tema Kaca via CSS).
function greetingForHour(h) {
  if (h >= 4 && h < 11) return 'Selamat pagi';
  if (h >= 11 && h < 15) return 'Selamat siang';
  if (h >= 15 && h < 19) return 'Selamat sore';
  return 'Selamat malam';
}
// Cache jam widget (v0.44.2): dideklarasikan SEBELUM panggilan
// top-level updateGlassClock() di bawah — updateWidgetClock()
// membacanya, dan `let` yang dideklarasikan sesudah panggilan
// pertama melempar ReferenceError (TDZ) yang membunuh seluruh
// script sebelum checkAuth() sempat jalan (boot macet v0.44.2).
let clockPartsCache = null;
let widgetClockEls = null;
function updateGlassClock() {
  updateAuthClock();
  updateWidgetClock();
}
setInterval(updateGlassClock, 20000);
renderGlassPresets();
applyGlassVars();
syncThemeUi();
updateGlassClock();

// ---------- Custom widget Dashboard (v0.44.0) ----------
// Grid widget menggantikan hero statis. Susunan bawaan sama seperti
// hero lama (jam lebar penuh, gauge CPU/RAM/Penyimpanan/Baterai,
// Jaringan/Uptime/Suhu/Beban). Layout (urutan, ukuran kecil/lebar,
// yang disembunyikan) tersimpan per perangkat di localStorage —
// bukan di server, jadi HP dan laptop bisa beda susunan. Data dari
// API yang sudah ada dan sudah dimuat fitur lain (status 5 detik,
// proses, catatan, speed test, jadwal): widget tidak menambah
// polling baru, ia hanya ikut membaca hasil muatan yang sama.
// Widget khusus pemilik (catatan/speedtest/jadwal) dan widget server
// (butuh izin serversView) tidak dirender untuk akun yang tidak
// berhak, walau layout tersimpan memuatnya.
const WIDGET_KEY = 'keinode-widgets';
const widgetData = { status: null, net: null, processes: null, notes: null, speed: null, schedules: null };
let widgetEdit = false;
function widgetAllowed(w) {
  if (!hasPerm('dashboard')) return false;
  if (w.gate === 'owner') return isOwner();
  if (w.gate === 'servers') return hasPerm('serversView');
  return true;
}
function widgetGauge(pct, label, invert) {
  const C = 2 * Math.PI * 36;
  const ok = pct != null && isFinite(pct);
  const clamped = ok ? Math.min(100, Math.max(0, pct)) : 0;
  const tone = !ok ? '' : invert
    ? (clamped <= 20 ? ' hot' : clamped <= 40 ? ' warn' : '')
    : (clamped >= 90 ? ' hot' : clamped >= 70 ? ' warn' : '');
  return `<div class="glass-gauge"><svg viewBox="0 0 84 84" role="img" aria-label="Gauge ${esc(label)}">`
    + `<circle class="gauge-track" cx="42" cy="42" r="36"></circle>`
    + `<circle class="gauge-fill${tone}" cx="42" cy="42" r="36" style="stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - clamped / 100)).toFixed(1)}"></circle></svg>`
    + `<div class="gauge-center"><strong>${ok ? Math.round(clamped) + '%' : '—'}</strong><span>${esc(label)}</span></div></div>`;
}
function widgetValue(big, sub) {
  return `<div class="widget-big">${esc(big)}</div><div class="widget-sub">${esc(sub || '')}</div>`;
}
function clockParts() {
  const now = new Date();
  // Beresolusi menit (sapaan/jam/tanggal): cache per menit+pengguna
  // supaya tick 20 detik dan render widget tidak memformat ulang
  // tanggal locale berkali-kali dalam menit yang sama.
  const key = Math.floor(now.getTime() / 60000) + '|' + currentUsername;
  if (clockPartsCache && clockPartsCache.key === key) return clockPartsCache.parts;
  const parts = {
    greet: greetingForHour(now.getHours()) + (currentUsername ? ', ' + currentUsername : ''),
    time: String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'),
    date: now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  };
  clockPartsCache = { key, parts };
  return parts;
}
// Elemen jam widget di-cache (di-invalidate renderWidgets tiap grid
// dibangun ulang); tick 20 detik tidak lagi querySelector berulang
// dan hanya menulis textContent yang benar-benar berubah.
function updateWidgetClock() {
  if (document.hidden) return;
  // Isi body jam bisa diganti flush widget (menit berganti) sehingga
  // elemen cache terlepas dari DOM — query ulang bila sudah detached.
  if (widgetClockEls && widgetClockEls.time && !widgetClockEls.time.isConnected) widgetClockEls = null;
  if (!widgetClockEls) {
    const el = document.querySelector('[data-widget="clock"]');
    if (!el) return;
    widgetClockEls = {
      greet: el.querySelector('.w-clock-greet'),
      time: el.querySelector('.w-clock-time'),
      date: el.querySelector('.w-clock-date'),
    };
  }
  const p = clockParts();
  const { greet, time, date } = widgetClockEls;
  if (greet && greet.textContent !== p.greet) greet.textContent = p.greet;
  if (time && time.textContent !== p.time) time.textContent = p.time;
  if (date && date.textContent !== p.date) date.textContent = p.date;
}
// Sparkline mini widget CPU/RAM (v0.46.0): buffer klien dari status
// 5 detik yang sudah mengalir — ±2 menit (24 sampel), tanpa polling
// baru. Nilai null dilewati, bukan digambar nol.
const sparkBuffers = { cpu: [], ram: [] };
function pushSpark(key, value) {
  if (value == null || !isFinite(value)) return;
  const buf = sparkBuffers[key];
  const now = Date.now();
  buf.push({ t: now, v: Math.min(100, Math.max(0, Number(value))) });
  // Jendela jujur ±2 menit menurut cap waktu, bukan jumlah sampel:
  // tab tersembunyi/jeda tidak lagi menyamar sebagai "2 mnt".
  while (buf.length > 24 || (buf.length && now - buf[0].t > 120000)) buf.shift();
}
function widgetSpark(key) {
  const buf = sparkBuffers[key];
  const W = 100, H = 26, PAD = 2;
  if (buf.length < 2) {
    // Tinggi cadangan sama dengan sparkline penuh: widget tidak
    // melompat saat sampel kedua tiba.
    return `<svg class="widget-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"></svg>`
      + '<div class="widget-sub widget-max">Mengumpulkan tren…</div>';
  }
  const pts = buf.map((pt, i) => (PAD + (i / (buf.length - 1)) * (W - 2 * PAD)).toFixed(1)
    + ',' + (H - PAD - (pt.v / 100) * (H - 2 * PAD)).toFixed(1)).join(' ');
  const max = Math.round(Math.max(...buf.map((pt) => pt.v)));
  const spanSec = Math.max(1, Math.round((buf[buf.length - 1].t - buf[0].t) / 1000));
  const span = spanSec < 60 ? 'rentang ' + spanSec + ' dtk'
    : 'rentang ' + (spanSec / 60).toFixed(spanSec % 60 ? 1 : 0).replace('.', ',') + ' mnt';
  return `<svg class="widget-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`
    + `<div class="widget-sub widget-max">Maks ${max}% · ${span}</div>`;
}
const WIDGETS = [
  { id: 'clock', label: 'Jam & Sapaan', icon: 'clock', size: 'wide', hideLabel: true, render: () => {
    const p = clockParts();
    return `<div class="w-clock-greet">${esc(p.greet)}</div><div class="w-clock-time">${esc(p.time)}</div><div class="widget-sub w-clock-date">${esc(p.date)}</div>`;
  } },
  { id: 'cpu', label: 'CPU', icon: 'microchip', size: 'small', render: () => {
    const s = widgetData.status;
    return widgetGauge(s ? s.cpu.usagePercent : null, 'CPU')
      + `<div class="widget-sub widget-center">${s ? esc(s.cpu.count + ' inti · beban ' + Number(s.cpu.loadavg[0] || 0).toFixed(2)) : 'Memuat…'}</div>`
      + widgetSpark('cpu');
  } },
  { id: 'ram', label: 'RAM', icon: 'memory', size: 'small', render: () => {
    const s = widgetData.status;
    return widgetGauge(s ? s.memory.usedPercent : null, 'RAM')
      + `<div class="widget-sub widget-center">${s ? esc(fmtBytes(s.memory.used) + ' / ' + fmtBytes(s.memory.total)) : 'Memuat…'}</div>`
      + widgetSpark('ram');
  } },
  { id: 'disk', label: 'Penyimpanan', icon: 'hard-drive', size: 'small', render: () => {
    const s = widgetData.status;
    return widgetGauge(s && s.disk ? s.disk.usedPercent : null, 'DISK')
      + `<div class="widget-sub widget-center">${s ? (s.disk ? esc(fmtBytes(s.disk.used) + ' / ' + fmtBytes(s.disk.total)) : 'Tidak tersedia') : 'Memuat…'}</div>`;
  } },
  { id: 'battery', label: 'Baterai', icon: 'battery-three-quarters', size: 'small', render: () => {
    const s = widgetData.status;
    const b = s && s.battery && s.battery.available ? s.battery : null;
    return widgetGauge(b ? b.percentage : null, 'BATERAI', true)
      + `<div class="widget-sub widget-center">${s ? (b ? esc(batteryStatusLabel(b.status)) : 'Termux:API belum terpasang') : 'Memuat…'}</div>`;
  } },
  { id: 'network', label: 'Jaringan', icon: 'wifi', size: 'small', render: () => {
    const n = widgetData.net;
    return widgetValue(n ? n.big : '—', n ? n.sub : 'Memuat…');
  } },
  { id: 'uptime', label: 'Uptime', icon: 'clock', size: 'small', render: () => {
    const s = widgetData.status;
    return widgetValue(s ? fmtUptime(s.uptimeSeconds) : '—', s ? 'KeiNode ' + fmtUptime(s.processUptimeSeconds) : 'Memuat…');
  } },
  { id: 'temp', label: 'Suhu Baterai', icon: 'battery-three-quarters', size: 'small', render: () => {
    const s = widgetData.status;
    const b = s && s.battery && s.battery.available ? s.battery : null;
    return widgetValue(b && b.temperature != null ? b.temperature + '°C' : '—',
      s ? (b ? batteryStatusLabel(b.status) : 'Termux:API') : 'Memuat…');
  } },
  { id: 'load', label: 'Beban CPU', icon: 'gauge-high', size: 'small', render: () => {
    const s = widgetData.status;
    return widgetValue(s && s.cpu.loadavg && s.cpu.loadavg[0] != null ? Number(s.cpu.loadavg[0]).toFixed(2) : '—',
      s ? s.cpu.count + ' inti' : 'Memuat…');
  } },
  { id: 'processes', label: 'Proses Berjalan', icon: 'server', size: 'wide', gate: 'servers', render: () => {
    const list = widgetData.processes;
    if (!list) return widgetValue('—', 'Memuat…');
    if (!list.length) return widgetValue('0', 'Belum ada server terdaftar.');
    return list.slice(0, 4).map((pr) => `<div class="widget-row"><span class="widget-dot${pr.status === 'running' ? '' : ' off'}"></span><span class="widget-row-name">${esc(pr.name)}</span><span class="widget-sub">${esc(PROCESS_STATUS_LABEL[pr.status] || pr.status)}${pr.stats && pr.stats.cpuPercent != null ? ' · CPU ' + esc(pr.stats.cpuPercent) + '%' : ''}${pr.stats && pr.stats.memMB != null ? ' · ' + esc(pr.stats.memMB) + ' MB' : ''}</span></div>`).join('')
      + (list.length > 4 ? `<div class="widget-sub">+${list.length - 4} server lain di Panel Server</div>` : '');
  } },
  { id: 'servers-online', label: 'Server Online', icon: 'server', size: 'small', gate: 'servers', render: () => {
    const list = widgetData.processes;
    if (!list) return widgetValue('—', 'Memuat…');
    const running = list.filter((pr) => pr.status === 'running');
    return widgetValue(running.length + ' / ' + list.length,
      running.length ? running.map((pr) => pr.name).join(', ') : 'Tidak ada yang berjalan');
  } },
  { id: 'notes', label: 'Catatan Cepat', icon: 'note-sticky', size: 'small', gate: 'owner', render: () => {
    const notes = widgetData.notes;
    if (!notes) return widgetValue('—', 'Memuat…');
    if (!notes.length) return widgetValue('Kosong', 'Belum ada catatan di Papan Tempel.');
    const last = notes[notes.length - 1];
    return `<div class="widget-note">${esc(last.text)}</div><div class="widget-sub">${notes.length} catatan · terbaru ${esc(new Date(last.createdAt).toLocaleDateString('id-ID'))}</div>`;
  } },
  { id: 'shortcuts', label: 'Pintasan Aksi', icon: 'bolt', size: 'wide', render: () => {
    const items = [
      ['files', 'folder', 'Berkas'], ['terminal', 'terminal', 'Terminal'],
      ['processes', 'server', 'Server'], ['settings', 'gear', 'Pengaturan'],
      ['bantuan', 'circle-question', 'Bantuan'],
    ].filter(([view]) => viewAllowed(view));
    return `<div class="widget-shortcuts">${items.map(([view, icon, label]) =>
      `<button type="button" class="btn small widget-shortcut" data-widget-nav="${view}">${faIcon(icon, 'ic')}<span>${label}</span></button>`).join('')}</div>`;
  } },
  { id: 'speedtest', label: 'Speedtest Terakhir', icon: 'gauge-high', size: 'small', gate: 'owner', render: () => {
    const d = widgetData.speed;
    if (!d) return widgetValue('—', 'Memuat…');
    const history = d.history || [];
    const last = history[history.length - 1];
    if (!last) return widgetValue('Belum ada', 'Belum pernah dijalankan.');
    if (!last.ok) return widgetValue('Gagal', new Date(last.t).toLocaleDateString('id-ID') + ' · lihat kartu Speed Test');
    return widgetValue(fmtMbps(last.downloadMbps), `Unggah ${fmtMbps(last.uploadMbps)} · ping ${last.pingMs} ms · ${new Date(last.t).toLocaleDateString('id-ID')}`);
  } },
  { id: 'schedules', label: 'Jadwal', icon: 'calendar-days', size: 'small', gate: 'owner', render: () => {
    const jobs = widgetData.schedules;
    if (!jobs) return widgetValue('—', 'Memuat…');
    const active = jobs.filter((j) => j.enabled);
    if (!jobs.length) return widgetValue('Kosong', 'Belum ada jadwal tugas.');
    return widgetValue(active.length + ' aktif', active.length
      ? active.slice(0, 2).map((j) => j.name + ' · ' + schedDesc(j)).join(' · ')
      : 'Semua jadwal mati');
  } },
];
const WIDGET_BY_ID = Object.fromEntries(WIDGETS.map((w) => [w.id, w]));
const WIDGET_DEFAULT = [
  { id: 'clock', size: 'wide' }, { id: 'cpu', size: 'small' }, { id: 'ram', size: 'small' },
  { id: 'disk', size: 'small' }, { id: 'battery', size: 'small' },
  { id: 'network', size: 'small' }, { id: 'uptime', size: 'small' },
  { id: 'temp', size: 'small' }, { id: 'load', size: 'small' },
];
function sanitizeWidgetLayout(raw) {
  if (!Array.isArray(raw)) return WIDGET_DEFAULT.map((x) => ({ ...x }));
  const seen = new Set();
  const layout = [];
  for (const item of raw) {
    if (!item || typeof item.id !== 'string' || !Object.prototype.hasOwnProperty.call(WIDGET_BY_ID, item.id) || seen.has(item.id) || layout.length >= WIDGETS.length) continue;
    seen.add(item.id);
    layout.push({ id: item.id, size: item.size === 'wide' ? 'wide' : 'small' });
  }
  return layout;
}
function loadWidgetLayout() {
  try {
    return sanitizeWidgetLayout(JSON.parse(localStorage.getItem(WIDGET_KEY) || 'null'));
  } catch { return WIDGET_DEFAULT.map((x) => ({ ...x })); }
}
let widgetLayout = loadWidgetLayout();
function saveWidgetLayout() {
  try { localStorage.setItem(WIDGET_KEY, JSON.stringify(widgetLayout)); } catch { /* mode privat dsb */ }
  queueAppearanceSync();
}
function visibleWidgets() {
  return widgetLayout.filter((item) => WIDGET_BY_ID[item.id] && widgetAllowed(WIDGET_BY_ID[item.id]));
}
// Elemen body widget hasil render terakhir: updateWidgetBodies
// memakai daftar ini, bukan querySelectorAll tiap tick polling.
let widgetBodyEls = [];
function renderWidgets() {
  const grid = $('widgetGrid');
  if (!grid) return;
  const visible = visibleWidgets();
  grid.classList.toggle('editing', widgetEdit);
  const bodyHtml = {};
  grid.innerHTML = visible.map((item) => {
    const w = WIDGET_BY_ID[item.id];
    const controls = widgetEdit ? `<div class="widget-controls">
      <button type="button" tabindex="-1" aria-hidden="true" class="btn small widget-drag-handle" data-widget-drag="${w.id}" title="Seret untuk mengatur urutan">⠿</button>
      <button type="button" class="btn small danger" data-widget-act="hide" data-widget-id="${w.id}" aria-label="Sembunyikan widget ${esc(w.label)}" title="Sembunyikan">${faIcon('xmark', 'ic ic-inline')}</button>
      <button type="button" class="btn small" data-widget-act="size" data-widget-id="${w.id}" aria-label="Ubah ukuran widget ${esc(w.label)}" title="Ukuran kecil / lebar penuh">${faIcon(item.size === 'wide' ? 'compress' : 'expand', 'ic ic-inline')}</button>
      <button type="button" class="btn small" data-widget-act="up" data-widget-id="${w.id}" aria-label="Pindahkan widget ${esc(w.label)} ke atas" title="Naik">${faIcon('arrow-up', 'ic ic-inline')}</button>
      <button type="button" class="btn small" data-widget-act="down" data-widget-id="${w.id}" aria-label="Pindahkan widget ${esc(w.label)} ke bawah" title="Turun">${faIcon('chevron-down', 'ic ic-inline')}</button>
    </div>` : '';
    const inner = w.render();
    bodyHtml[w.id] = inner;
    return `<section class="card widget${item.size === 'wide' ? ' wide' : ''}" data-widget="${w.id}" aria-label="Widget ${esc(w.label)}" title="${esc(w.label)}">`
      + controls
      + (w.hideLabel ? '' : `<div class="widget-label">${faIcon(w.icon, 'ic ic-inline')} ${esc(w.label)}</div>`)
      + `<div class="widget-body" data-widget-body="${w.id}">${inner}</div></section>`;
  }).join('') || '<p class="muted widget-empty">Semua widget disembunyikan. Atur dari Pengaturan → Atur Widget Dashboard.</p>';
  // Prime cache HTML persis string hasil render (bukan serialisasi
  // innerHTML browser): update pertama sesudah grid dibangun tidak
  // lagi menulis ulang body yang isinya belum berubah.
  widgetBodyEls = [...grid.querySelectorAll('[data-widget-body]')];
  widgetBodyEls.forEach((body) => { body._widgetHtml = bodyHtml[body.dataset.widgetBody]; });
  widgetClockEls = null;
  const chips = $('widgetAddChips');
  if (chips) {
    const added = new Set(widgetLayout.map((x) => x.id));
    const chipsHtml = WIDGETS.filter(widgetAllowed).map((w) => added.has(w.id)
      ? `<button type="button" class="btn small widget-chip added" disabled aria-label="Widget ${esc(w.label)} sudah ditampilkan">${faIcon('check', 'ic ic-inline')} ${esc(w.label)}</button>`
      : `<button type="button" class="btn small widget-chip" data-widget-add="${w.id}" aria-label="Tambah widget ${esc(w.label)}">${faIcon('plus', 'ic ic-inline')} ${esc(w.label)}</button>`).join('');
    if (chips._chipsHtml !== chipsHtml) { chips._chipsHtml = chipsHtml; chips.innerHTML = chipsHtml; }
  }
}
// Segarkan isi widget tanpa membangun ulang grid: polling status
// 5 detik tidak boleh mengganggu mode edit/seret/fokus tombol.
// Hanya widget yang datanya berubah yang dirender ulang (sumber:
// status/proses/catatan/speedtest/jadwal; tanpa argumen = semua),
// dan beberapa sumber yang tiba dalam frame yang sama digabung
// jadi satu pass rAF. Saat tab tersembunyi/view lain, pending
// dipertahankan dan di-flush showView('dashboard')/visibilitychange
// — data tetap tersimpan di widgetData, tidak ada yang hilang.
const WIDGET_SOURCE_IDS = {
  status: ['cpu', 'ram', 'disk', 'battery', 'network', 'uptime', 'temp', 'load'],
  processes: ['processes', 'servers-online'],
  notes: ['notes'],
  speed: ['speedtest'],
  schedules: ['schedules'],
};
let widgetPendingIds = new Set();
let widgetPendingAll = false;
let widgetRafPending = false;
function updateWidgetBodies(source) {
  const ids = source && WIDGET_SOURCE_IDS[source];
  if (ids) ids.forEach((id) => widgetPendingIds.add(id));
  else widgetPendingAll = true;
  if (widgetRafPending) return;
  widgetRafPending = true;
  requestAnimationFrame(flushWidgetBodies);
}
function flushWidgetBodies() {
  widgetRafPending = false;
  if (document.hidden || currentView !== 'dashboard') return;
  const all = widgetPendingAll;
  const pending = widgetPendingIds;
  widgetPendingAll = false;
  widgetPendingIds = new Set();
  for (const body of widgetBodyEls) {
    const id = body.dataset.widgetBody;
    if (!all && !pending.has(id)) continue;
    const w = WIDGET_BY_ID[id];
    if (!w) continue;
    const html = w.render();
    if (body._widgetHtml !== html) { body._widgetHtml = html; body.innerHTML = html; }
  }
}
function applyRenderedOrder(ids) {
  // Urutan hasil seret hanya memuat widget yang terlihat; widget
  // terlarang untuk akun ini mempertahankan slotnya di layout penuh.
  const visibleIds = new Set(ids);
  let i = 0;
  widgetLayout = widgetLayout.map((item) => {
    if (!visibleIds.has(item.id)) return item;
    const nextId = ids[i++];
    return { ...widgetLayout.find((x) => x.id === nextId) };
  });
}
function moveWidget(id, dir) {
  const visible = visibleWidgets().map((x) => x.id);
  const idx = visible.indexOf(id);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= visible.length) return;
  [visible[idx], visible[swap]] = [visible[swap], visible[idx]];
  applyRenderedOrder(visible);
  saveWidgetLayout();
  renderWidgets();
  const btn = document.querySelector(`[data-widget-act="${dir < 0 ? 'up' : 'down'}"][data-widget-id="${id}"]`);
  if (btn) btn.focus();
}
function setWidgetEdit(on) {
  widgetEdit = !!on;
  const btn = $('widgetEditBtn');
  if (btn) {
    btn.innerHTML = faIcon('pen', 'ic ic-inline') + ' Atur Widget Dashboard';
    btn.setAttribute('aria-pressed', widgetEdit ? 'true' : 'false');
    btn.classList.toggle('yellow', widgetEdit);
  }
  const panel = $('widgetAddPanel');
  if (panel) panel.classList.toggle('hidden', !widgetEdit);
  renderWidgets();
}
if ($('widgetEditBtn')) $('widgetEditBtn').onclick = () => { showView('dashboard'); setWidgetEdit(true); window.scrollTo(0, 0); };
if ($('widgetDoneBtn')) $('widgetDoneBtn').onclick = () => { setWidgetEdit(false); const g=$('widgetGrid'); if(g){g.setAttribute('tabindex','-1');g.focus();} };
if ($('widgetResetBtn')) $('widgetResetBtn').onclick = () => {
  widgetLayout = WIDGET_DEFAULT.map((x) => ({ ...x }));
  saveWidgetLayout();
  renderWidgets();
  toast('Susunan widget dikembalikan ke bawaan', 'success');
};
if ($('widgetAddPanel')) $('widgetAddPanel').addEventListener('click', (e) => {
  const add = e.target.closest('[data-widget-add]');
  if (!add) return;
  const w = WIDGET_BY_ID[add.dataset.widgetAdd];
  if (!w || widgetLayout.some((x) => x.id === w.id)) return;
  widgetLayout.push({ id: w.id, size: w.size });
  saveWidgetLayout();
  renderWidgets();
  const done=$('widgetDoneBtn'); if(done) done.focus();
});
if ($('widgetGrid')) {
  $('widgetGrid').addEventListener('click', (e) => {
    const nav = e.target.closest('[data-widget-nav]');
    if (nav && !widgetEdit) { showView(nav.dataset.widgetNav); return; }
    const btn = e.target.closest('[data-widget-act]');
    if (!btn) return;
    const id = btn.dataset.widgetId;
    if (btn.dataset.widgetAct === 'hide') {
      widgetLayout = widgetLayout.filter((x) => x.id !== id);
      saveWidgetLayout(); renderWidgets();
      const first=document.querySelector('#widgetGrid [data-widget-act="hide"]')||$('widgetDoneBtn'); if(first) first.focus();
    } else if (btn.dataset.widgetAct === 'size') {
      const item = widgetLayout.find((x) => x.id === id);
      if (item) item.size = item.size === 'wide' ? 'small' : 'wide';
      saveWidgetLayout(); renderWidgets();
      const again = document.querySelector(`[data-widget-act="size"][data-widget-id="${id}"]`);
      if (again) again.focus();
    } else if (btn.dataset.widgetAct === 'up') moveWidget(id, -1);
    else if (btn.dataset.widgetAct === 'down') moveWidget(id, 1);
  });
  // Seret urutan (sentuh + mouse, Pointer Events): mulai sesudah
  // geseran melewati ambang supaya ketukan tombol tetap ketukan.
  // Urutan DOM diubah langsung saat melewati widget lain, lalu
  // disimpan saat dilepas. Tombol naik/turun tetap ada untuk
  // keyboard/pembaca layar.
  let drag = null;
  // Gerakan seret diterapkan sekali per frame (rAF): pointermove bisa
  // datang lebih rapat dari refresh layar, dan tiap penerapan membaca
  // layout (elementFromPoint + getBoundingClientRect) lalu mungkin
  // memindah node — tanpa throttle itu layout thrash per event.
  // preventDefault tetap sinkron di handler pointermove; yang ditunda
  // hanya penerapan transform/urutan dari koordinat terakhir.
  const applyDragMove = () => {
    if (!drag || !drag.pending) return;
    const { x, y } = drag.pending;
    drag.pending = null;
    drag.raf = 0;
    drag.el.style.transform = `translate(${x - drag.startX}px, ${y - drag.startY}px)`;
    const over = document.elementFromPoint(x, y);
    const target = over && over.closest ? over.closest('.widget') : null;
    if (target && target !== drag.el && target.parentElement === drag.el.parentElement) {
      const rect = target.getBoundingClientRect();
      const after = y > rect.top + rect.height / 2
        || (Math.abs(y - (rect.top + rect.height / 2)) < rect.height / 2 && x > rect.left + rect.width / 2);
      target.parentElement.insertBefore(drag.el, after ? target.nextSibling : target);
      // Titik awal digeser mengikuti posisi baru supaya widget tidak
      // melompat saat transform dihitung ulang dari titik lama.
      drag.el.style.transform = '';
      drag.startX = x;
      drag.startY = y;
    }
  };
  $('widgetGrid').addEventListener('pointerdown', (e) => {
    if (!widgetEdit || e.button > 0 || drag) return;
    const handle = e.target.closest('[data-widget-drag]');
    if (!handle && e.target.closest('button, a, input, select, textarea')) return;
    const el = e.target.closest('.widget');
    if (!el) return;
    drag = { el, id: el.dataset.widget, startX: e.clientX, startY: e.clientY, active: false, pointerId: e.pointerId, armed: !!handle, timer: null, raf: 0, pending: null, order: [...document.querySelectorAll('#widgetGrid .widget')].map((n) => n.dataset.widget) };
    if (handle) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
    else {
      // Tahan 350ms untuk mulai seret; gerakan sebelum itu = gulir
      // halaman biasa (mode edit tidak lagi mengunci scroll).
      drag.timer = setTimeout(() => {
        if (drag && drag.el === el) { drag.armed = true; drag.active = true; el.classList.add('dragging'); if (navigator.vibrate) navigator.vibrate(10); }
      }, 350);
    }
  }, { passive: true });
  // Tahan lama di Android memicu menu konteks; di mode edit tahan
  // adalah awal seret, jadi menu itu ditahan selama mode edit saja.
  $('widgetGrid').addEventListener('contextmenu', (e) => { if (widgetEdit) e.preventDefault(); });
  $('widgetGrid').addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.armed) {
      if (Math.hypot(dx, dy) > 10) { clearTimeout(drag.timer); drag = null; }
      return;
    }
    if (!drag.active && Math.hypot(dx, dy) < 8) return;
    if (!drag.active) { drag.active = true; drag.el.classList.add('dragging'); }
    e.preventDefault();
    drag.pending = { x: e.clientX, y: e.clientY };
    if (!drag.raf) {
      const d = drag;
      drag.raf = requestAnimationFrame(() => { if (drag === d) applyDragMove(); });
    }
  });
  const endDrag = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    clearTimeout(drag.timer);
    if (drag.raf) cancelAnimationFrame(drag.raf);
    // Terapkan gerakan terakhir yang belum sempat seframe supaya
    // urutan akhir sesuai posisi lepas, bukan posisi frame lalu.
    if (!cancelled && drag.active) applyDragMove();
    const wasActive = drag.active;
    const dragOrderSnapshot = drag.order;
    drag.el.classList.remove('dragging');
    drag.el.style.transform = '';
    drag = null;
    if (!wasActive) return;
    if (cancelled) { applyRenderedOrder(dragOrderSnapshot); saveWidgetLayout(); renderWidgets(); return; }
    const ids = [...document.querySelectorAll('#widgetGrid .widget')].map((el) => el.dataset.widget);
    applyRenderedOrder(ids);
    saveWidgetLayout();
    renderWidgets();
  };
  // Dilepas di mana pun (termasuk di atas dock/luar grid) tetap
  // mengakhiri seret dan menyimpan urutan.
  window.addEventListener('pointerup', endDrag, { passive: true });
  window.addEventListener('pointercancel', (e) => endDrag(e, true), { passive: true });
}
renderWidgets();

// ---------- Tabs & views ----------
// v0.15.0 — navigasi terpusat di showView(): ia SATU-SATUNYA yang
// mengganti view sekaligus menyinkronkan status aktif di dock, sheet
// "Lainnya", dan drawer — jadi jalur mana pun yang dipakai (pill dock,
// item sheet/drawer, tombol Bantuan, lompatan Kelola Berkas) tampilannya
// konsisten. Dock = 5 pill (Dashboard, Berkas, Terminal, Panel Server,
// Lainnya); view sekunder tinggal di sheet + drawer; drawer hamburger
// memuat SEMUA view.
const MORE_VIEWS = ['apps', 'hosting', 'tunnel', 'log', 'settings', 'bantuan'];
// Rute hash per view (#/dashboard, #/files, …): tombol Kembali browser
// berpindah view, tautan view bisa dibagikan/disimpan, judul dokumen
// dan fokus mengikuti view aktif. Izin tetap ditegakkan showView —
// hash view terlarang mendarat di view pertama yang diizinkan.
const VIEW_TITLES = {
  dashboard: 'Dashboard', terminal: 'Terminal', files: 'Berkas',
  processes: 'Panel Server', tunnel: 'Tunnel', apps: 'Aplikasi',
  hosting: 'Hosting', log: 'Log', settings: 'Pengaturan', bantuan: 'Bantuan',
};
let currentView = 'dashboard';
function viewFromHash() {
  const m = /^#\/([a-z]+)$/.exec(location.hash || '');
  return m && VIEW_TITLES[m[1]] ? m[1] : null;
}
function showView(name, opts = {}) {
  const requested = name;
  if (!VIEW_TITLES[name] || !viewAllowed(name)) {
    name = ['dashboard', 'files', 'processes', 'bantuan'].find((v) => viewAllowed(v)) || 'bantuan';
  }
  currentView = name;
  document.title = VIEW_TITLES[name] + ' — KeiNode';
  if (name !== requested) {
    // View diminta terlarang/tidak dikenal: samakan hash dengan yang
    // benar-benar tampil tanpa menambah entri riwayat baru.
    if (location.hash !== '#/' + name) history.replaceState(null, '', '#/' + name);
  } else if (!opts.fromHash && location.hash !== '#/' + name) {
    history.pushState(null, '', '#/' + name);
  }
  document.querySelectorAll('.tabpage').forEach((x) => x.classList.add('hidden'));
  $('tab-' + name).classList.remove('hidden');
  document.querySelectorAll('.tab[data-tab]').forEach((x) => {
    x.classList.toggle('active', x.dataset.tab === name);
    if (x.dataset.tab === name) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current');
  });
  $('moreNavBtn').classList.toggle('active', MORE_VIEWS.includes(name));
  if (MORE_VIEWS.includes(name)) $('moreNavBtn').setAttribute('aria-current', 'page');
  else $('moreNavBtn').removeAttribute('aria-current');
  document.querySelectorAll('[data-nav]').forEach((x) => {
    x.classList.toggle('active', x.dataset.nav === name);
    if (x.dataset.nav === name) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current');
  });
  closeSheet();
  closeDrawer();
  // Pindah view selalu mulai dari atas (v0.38.0): posisi scroll view
  // sebelumnya tidak boleh membuat judul view baru hilang ke atas.
  window.scrollTo(0, 0);
  // Fokus ke judul view: pembaca layar/keyboard mulai dari judul,
  // bukan dari tombol nav yang baru diketuk di view lama.
  if (opts.focus !== false) {
    const title = document.querySelector('#tab-' + name + ' .view-title');
    if (title) { title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true }); }
  }
  if (name === 'dashboard') {
    // Polling status/riwayat berhenti saat view lain (lihat
    // loadStatus/loadHistory): flush widget yang tertunda dari
    // widgetData, lalu segarkan hanya bila datanya sudah basi.
    updateWidgetBodies();
    refreshDashboardIfStale();
    // Widget membaca cache muatan fitur lain; segarkan sumbernya
    // sekali saat Dashboard dibuka (bukan polling baru).
    const ids = new Set(visibleWidgets().map((x) => x.id));
    if (hasPerm('serversView') && (ids.has('processes') || ids.has('servers-online'))) loadProcesses();
    if (isOwner() && ids.has('notes')) loadNotes();
    if (isOwner() && ids.has('speedtest')) loadSpeedtest();
    if (isOwner() && ids.has('schedules')) loadSchedules();
  }
  if (name === 'tunnel') loadTunnel();
  if (name === 'apps') loadApps();
  if (name === 'hosting') loadSites();
  if (name === 'files') { loadShares(); loadTrash(); }
  if (name === 'processes') loadProcesses();
  if (name === 'log') loadLogs();
  if (name === 'settings') loadSettings();
  if (name === 'bantuan') loadHelpMeta();
  // Terminal: kontainer baru saja terlihat — sesuaikan cols/rows xterm.
  if (name === 'terminal' && typeof fitTerm === 'function') setTimeout(fitTerm, 60);
}
document.querySelectorAll('.tab').forEach((t) => t.onclick = () => showView(t.dataset.tab));
$('helpBtn').onclick = () => showView('bantuan');
// Kembali/Maju browser: hash berubah -> tampilkan view-nya tanpa
// mendorong entri baru. Hash kosong/tidak dikenal = Dashboard
// (atau view pertama yang diizinkan, ditegakkan showView).
window.addEventListener('hashchange', () => {
  if (!currentRole) return; // belum masuk: rute diterapkan checkAuth
  const v = viewFromHash();
  if (v && v === currentView) return;
  showView(v || 'dashboard', { fromHash: true });
});

// ---------- Jebakan fokus overlay (temuan 41) ----------
// Sheet/drawer/galeri adalah dialog modal buatan sendiri: Tab tidak
// boleh kabur ke halaman di belakangnya, dan fokus kembali ke tombol
// pembukanya saat ditutup. (Dialog Panduan/QR memakai <dialog>
// showModal bawaan browser yang sudah menjebak fokus sendiri.)
let focusTrap = null;
function trapFocus(container, opener) {
  releaseFocusTrap(false);
  const handler = (e) => {
    if (e.key !== 'Tab') return;
    const items = [...container.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.offsetParent !== null);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  };
  focusTrap = { container, opener: opener || null, handler };
  document.addEventListener('keydown', handler, true);
}
function releaseFocusTrap(returnFocus) {
  if (!focusTrap) return;
  const { opener, handler } = focusTrap;
  focusTrap = null;
  document.removeEventListener('keydown', handler, true);
  if (returnFocus && opener && document.contains(opener)) opener.focus();
}

// ---------- Sheet "Lainnya" ----------
function openSheet() {
  document.body.classList.add('sheet-open');
  $('moreSheet').classList.remove('hidden');
  $('sheetBackdrop').classList.remove('hidden');
  trapFocus($('moreSheet'), $('moreNavBtn'));
  const first = $('moreSheet').querySelector('.sheet-item:not(.hidden)');
  if (first) first.focus();
}
function closeSheet() {
  if ($('moreSheet').classList.contains('hidden')) return;
  document.body.classList.remove('sheet-open');
  $('moreSheet').classList.add('hidden');
  $('sheetBackdrop').classList.add('hidden');
  releaseFocusTrap(true);
}
$('moreNavBtn').onclick = () => {
  if ($('moreSheet').classList.contains('hidden')) openSheet(); else closeSheet();
};
$('sheetBackdrop').onclick = closeSheet;

// ---------- Drawer hamburger (menu lengkap) ----------
function openDrawer() {
  $('navDrawer').classList.add('open');
  $('navDrawer').setAttribute('aria-hidden', 'false');
  $('drawerBackdrop').classList.remove('hidden');
  trapFocus($('navDrawer'), $('menuBtn'));
  $('drawerClose').focus();
}
function closeDrawer() {
  if (!$('navDrawer').classList.contains('open')) return;
  // Fokus keluar dulu sebelum aria-hidden: elemen berfokus di dalam
  // subtree aria-hidden membingungkan pembaca layar.
  releaseFocusTrap(true);
  $('navDrawer').classList.remove('open');
  $('navDrawer').setAttribute('aria-hidden', 'true');
  $('drawerBackdrop').classList.add('hidden');
}
$('menuBtn').onclick = openDrawer;
$('drawerClose').onclick = closeDrawer;
$('drawerBackdrop').onclick = closeDrawer;
$('drawerLogout').onclick = async () => { cancelAppearanceSync(); try { await api('/api/logout', { method: 'POST' }); location.reload(); } catch (e) { toast(e.message, 'error'); } };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); closeSheet(); } });
// Usap ke kiri di atas drawer = tutup.
let drawerTouchX = null;
$('navDrawer').addEventListener('touchstart', (e) => { drawerTouchX = e.changedTouches[0].clientX; }, { passive: true });
$('navDrawer').addEventListener('touchend', (e) => {
  if (drawerTouchX == null) return;
  const dx = e.changedTouches[0].clientX - drawerTouchX;
  drawerTouchX = null;
  if (dx < -50) closeDrawer();
}, { passive: true });
// Item sheet + drawer memakai atribut data-nav yang sama.
document.querySelectorAll('[data-nav]').forEach((b) => b.onclick = () => showView(b.dataset.nav));

// ---------- Bantuan ----------
// Versi aplikasi untuk footer drawer + bagian Tentang di Bantuan:
// diambil sekali dari /api/system/info (sumber yang sama dengan
// Pengaturan), bukan konstanta yang ditulis tangan di dua tempat.
let helpMetaLoaded = false;
async function loadHelpMeta() {
  if (helpMetaLoaded) return;
  try {
    const info = await api('/api/system/info');
    document.querySelectorAll('.js-app-version').forEach((el) => { el.textContent = 'v' + info.version; });
    $('drawerVersion').textContent = `${info.name} v${info.version}`;
    helpMetaLoaded = true;
  } catch { /* biarkan placeholder */ }
}
// Filter klien sederhana: sembunyikan bagian yang teksnya tidak
// mengandung kata kunci; bagian yang cocok dibuka otomatis.
$('helpSearch').addEventListener('input', () => {
  const q = $('helpSearch').value.trim().toLowerCase();
  let anyVisible = false;
  document.querySelectorAll('#tab-bantuan [data-help]').forEach((sec) => {
    const hit = !q || sec.textContent.toLowerCase().includes(q);
    sec.classList.toggle('hidden', !hit);
    if (hit) { anyVisible = true; if (q) sec.open = true; }
  });
  $('helpNoResult').classList.toggle('hidden', anyVisible);
});


// ---------- Panduan per fitur (v0.26.0, isi ditulis ulang v0.26.2) ----------
// Tombol "Panduan" di kepala kartu membuka dialog ini, jadi kartu tetap
// ringkas (satu baris ringkasan) dan penjelasan panjang tinggal di sini.
// Tiap topik menulis judul bagiannya sendiri (sections: [judul, jenis,
// isi] dengan jenis 'p' | 'ul' | 'ol') — tanpa templat judul yang sama
// di semua topik. Bantuan tetap rujukan lengkap yang dapat dicari; dialog
// dapat melompat ke bagiannya lewat tombol "Buka di Bantuan".
const GUIDE_TOPICS = {
  'tema': { title: 'Tema', help: 'Pengaturan', sections: [
    ['Delapan tema, satu panel', 'p', 'Klasik Terang dan Klasik Gelap adalah tampilan neobrutalism KeiNode (krem/gelap hangat, garis tinta, bayangan keras). Kaca adalah tema gelap transparan. Lima tema baru (v0.43.0): Windows 11 Fluent (akrilik terang tembus, sudut membulat, aksen biru), Windows 7 Aero (kaca glossy teal-biru), Windows XP Luna (biru-hijau cerah, bilah judul biru), Windows 95 Retro (abu-abu bevel kotak di atas teal), dan macOS (kaca putih radius besar, titik lampu merah-kuning-hijau, dock). Isi dan fitur panel sama persis di kedelapannya — yang berubah hanya kulitnya.'],
    ['Mengganti tema', 'ol', [
      'Buka Pengaturan, kartu Tema di paling atas, lalu ketuk kartu tema yang diinginkan (ada contoh warnanya).',
      'Jalan pintasnya tombol tema di kanan atas panel: tiap ketukan berputar melewati kedelapan tema.',
      'Pilihan tersimpan di perangkat yang membuka panel, jadi HP dan laptop bisa memakai tema berbeda — kecuali sinkron ke akun dinyalakan (bagian berikutnya).',
    ]],
    ['Sinkronkan tampilan ke akun', 'ul', [
      'Toggle Sinkronkan tampilan ke akun di kartu Tema (bawaan mati). Mati: tema, preset, slider kaca, dan susunan widget hanya tersimpan di perangkat ini.',
      'Dinyalakan: tampilan akunmu disimpan di server. Perangkat lain yang masuk dengan akun yang sama langsung memakai tema, latar, slider, dan susunan widget yang sama; perubahan di perangkat mana pun ikut tersimpan untuk yang lain.',
      'Tiap akun punya catatannya sendiri — tema pemilik dan tema pengguna terbatas tidak saling menimpa. Gambar wallpaper sendiri tetap khusus pemilik; akun terbatas yang tersinkron memakai preset gradasi.',
      'Matikan toggle untuk kembali per perangkat; tampilan terakhir di server tetap disimpan, jadi menyalakan lagi tidak mulai dari nol.',
    ]],
    ['Wallpaper dan preset latar', 'p', 'Tema Kaca, Windows 11, Windows 7, dan macOS berbagi latar yang sama: enam preset gradasi (Pegunungan, Tengah Malam, Aurora, Senja, Hutan, Grafit) atau gambar sendiri — ketuk Unggah Wallpaper, pilih JPEG/PNG/WebP, gambar diperkecil di perangkat ini ke sisi terpanjang maksimal 1600px lalu disimpan di HP server (maksimal 5 MB). Wallpaper hanya dapat diakses sesudah masuk sebagai pemilik, kecuali kamu menyalakan Tampilkan wallpaper di halaman masuk di kartu Tema (bawaan mati). XP dan 95 berlatar tetap khas eranya dan tidak memakai wallpaper. Hapus Wallpaper mengembalikannya ke preset.'],
    ['Jam, gauge, dan terminal tembus', 'p', 'Dashboard semua tema menampilkan grid widget yang bisa diatur (jam, sapaan, gauge CPU/RAM/Penyimpanan/Baterai, dan widget Jaringan/Uptime/Suhu baterai/Beban CPU sebagai bawaan; lihat Panduan Widget Dashboard). Layar Terminal dan editor ikut tembus pandang di keempat tema itu — kepekatannya mengikuti slider Opasitas kartu (berlantai 65% supaya teks tetap terbaca); di tema Klasik, XP, dan 95 terminal tetap pekat.'],
    ['Halaman masuk ikut berdandan', 'ul', [
      'Di semua tema, halaman masuk menampilkan logo besar, nama perangkat, jam dan sapaan menurut waktu perangkat ini, serta status ringkas server (berjalan, uptime, baterai) — tanpa IP, nama WiFi, atau data akun.',
      'Tampilkan wallpaper di halaman masuk membuat wallpaper sendiri terlihat sebelum login pada tema yang memakai wallpaper. Nyalakan hanya bila kamu tidak keberatan siapa pun yang membuka panel melihat gambarnya.',
      'Nama pengguna terakhir diingat di perangkat ini; password tidak pernah disimpan. Tombol mata di samping kolom password memperlihatkan yang sedang diketik, dan peringatan muncul bila Caps Lock menyala.',
    ]],
    ['Teks susah dibaca di atas wallpaper?', 'ul', [
      'Naikkan Kegelapan latar supaya gambar lebih redup di belakang kartu.',
      'Opasitas kartu mengatur transparansi kartu, dock, dan dialog sekaligus: 5% paling tembus pandang, 95% paling pekat. Naikkan bila teks susah dibaca.',
      'Kekuatan blur kartu mengatur buramnya kaca kartu: 0px membuat wallpaper terlihat tajam menembus kartu (paling terasa saat Opasitas kartu kecil), 30px paling buram. Blur wallpaper melembutkan gambar latarnya sendiri.',
      'Ketiganya berlaku pada tema Kaca, Windows 11, Windows 7, dan macOS, dan tersimpan di perangkat ini (atau di akun bila sinkron dinyalakan).',
    ]],
  ] },
  'widget': { title: 'Widget Dashboard', help: 'Dashboard', sections: [
    ['Dashboard yang susunannya punyamu', 'p', 'Bagian atas Dashboard adalah grid widget: jam dan sapaan, gauge CPU/RAM/Penyimpanan/Baterai, Jaringan, Uptime, Suhu baterai, dan Beban CPU tampil sebagai bawaan. Widget lain yang bisa ditambah: Proses Berjalan, Server Online, Catatan Cepat, Pintasan Aksi, Speedtest Terakhir, dan Jadwal. Datanya dari muatan yang sama dengan kartu fitur lain, jadi widget tidak menambah polling atau kuota.'],
    ['Mengatur susunannya', 'ol', [
      'Buka Pengaturan lalu ketuk Atur Widget Dashboard. Kamu dibawa ke Dashboard mode edit: widget bergoyang dengan garis putus-putus dan panel Tambah Widget muncul di bawah grid. Halaman tetap bisa digulir; seret dari pegangan ⠿ atau tahan widget sebentar untuk mengatur urutan, ketuk Selesai di panel untuk keluar.',
      'Seret widget dengan jari atau mouse untuk mengubah urutan; tombol panah naik/turun di tiap widget melakukan hal yang sama untuk keyboard.',
      'Tombol × menyembunyikan widget, tombol ukuran mengubah kecil menjadi lebar penuh atau sebaliknya.',
      'Ketuk chip di panel Tambah Widget untuk menampilkan widget yang belum ada, lalu ketuk Selesai.',
    ]],
    ['Tersimpan di perangkat ini, atau ikut akun', 'p', 'Bawaan susunan widget tersimpan di browser perangkat yang membuka panel, jadi HP dan laptop bisa berbeda dan menghapus data situs mengembalikannya ke bawaan. Bila Sinkronkan tampilan ke akun di kartu Tema Pengaturan dinyalakan, susunan widget ikut disimpan di server per akun dan sama di semua perangkat. Reset Bawaan di panel Tambah Widget mengembalikan susunan awal kapan pun.'],
    ['Widget yang tidak muncul untuk akun terbatas', 'ul', [
      'Catatan Cepat, Speedtest Terakhir, dan Jadwal khusus pemilik — pengguna terbatas tidak melihatnya walau susunan tersimpan memuatnya.',
      'Proses Berjalan dan Server Online butuh izin lihat Panel Server.',
      'Pintasan Aksi hanya menampilkan view yang boleh dibuka akunmu.',
    ]],
    ['Sparkline CPU/RAM dan Jeda Live', 'p', 'Widget CPU dan RAM memuat garis tren kecil ±2 menit terakhir beserta label Maks dan rentang waktunya, dari status 5 detik yang sama (tanpa polling tambahan). Di atas grid ada badge ONLINE/OFFLINE/JEDA, waktu terakhir sinkron, dan tombol Jeda Live: menjeda menghentikan polling Dashboard supaya angka tidak bergerak (badge JEDA menandainya basi), Lanjutkan Live langsung menyegarkan.'],
    ['Angkanya tanda pisah (—)?', 'p', 'Berarti datanya memang tidak tersedia di HP ini, misalnya baterai dan suhu tanpa Termux:API lengkap (aplikasi Termux:API dari sumber yang sama dengan Termux, plus pkg install termux-api). Widget tidak mengarang angka pengganti.'],
  ] },
  'riwayat': { title: 'Riwayat', help: 'Dashboard', sections: [
    ['Grafik satu jam terakhir', 'p', 'CPU, RAM, dan baterai dicatat tiap 30 detik, lalu digambar sebagai grafik satu jam terakhir di Dashboard dengan skala tetap 0-100% (garis grid 0/50/100% dan jam mulai-selesai di bawahnya), jadi garis datar di tengah berarti pemakaian sekitar 50%. Dari sini kamu bisa melihat apakah server yang baru dinyalakan membuat HP panas atau baterai turun lebih cepat.'],
    ['Kenapa ada celah pada garis?', 'p', 'Celah berarti sampel pada menit itu tidak terbaca — bukan nilai nol dan bukan grafiknya rusak. Jumlah sampel yang tidak terbaca ditulis di samping judul grafik. Sesudah KeiNode baru menyala grafik memang kosong dulu; tunggu beberapa menit sampai sampel terkumpul.'],
    ['Baterai tidak terbaca?', 'p', 'Angka baterai datang dari perintah termux-battery-status milik Termux:API. Syaratnya dua-duanya: aplikasi Termux:API terpasang dari sumber yang sama dengan Termux (F-Droid dengan F-Droid, Play Store dengan Play Store — campuran sumber sering gagal diam-diam), dan paketnya di dalam Termux: pkg install termux-api. Keduanya belum lengkap, kolom baterai kosong terus.'],
  ] },
  'speedtest': { title: 'Speed Test Jaringan', help: 'Speed Test', sections: [
    ['Ping, unduh, unggah ke Cloudflare', 'p', 'Tombol Jalankan Speed Test mengukur ping (median 5 permintaan kosong), kecepatan unduh 10 MB, dan unggah 5 MB ke speed.cloudflare.com dari HP ini. Hasilnya kecepatan jalur HP ke Cloudflare — bukan kecepatan WiFi lokal, dan bukan kecepatan perangkat lain.'],
    ['Kuota yang terpakai nyata', 'p', 'Satu jalan memakai sekitar 15 MB kuota. Di WiFi tidak masalah; di data seluler itu kuota sungguhan yang terpotong. Jadwal otomatis 6 jam berarti sekitar 60 MB per hari, jadi bawaannya mati dan tidak pernah menyala sendiri.'],
    ['Membaca grafik dan riwayatnya', 'p', 'Grafik menggambar unduh dan unggah dari riwayat (maksimal 100 entri, tersimpan di HP ini). Jalan yang gagal tetap tercatat dengan alasannya, termasuk hasil sebagian — misalnya ping terbaca tetapi unduh terputus.'],
    ['Hasilnya kecil atau gagal terus?', 'ul', [
      'Periksa HP benar-benar tersambung internet dan tidak sedang di VPN yang lambat.',
      'Ulangi di WiFi yang sama pada jam berbeda — jaringan ramai memang menurunkan hasil.',
      'Khusus pemilik: pengguna terbatas tidak dapat menjalankan speed test maupun mengubah jadwalnya.',
    ]],
  ] },
  'plugin': { title: 'Plugin', help: 'Speed Test', sections: [
    ['Plugin itu kode, bukan tema', 'p', 'Plugin adalah folder berisi manifest.json dan index.js di data/plugins/ yang dapat menambah kartu Dashboard, menu, rute /api/plugins/<nama>/…, log, dan notifikasi. Izinnya dinyatakan di manifest: card, menu, route, log, notify. Contoh hello sudah disiapkan dalam keadaan mati — aktifkan untuk melihat kartu statusnya.'],
    ['Bukan sandbox — baca sebelum mengaktifkan', 'p', 'Kode plugin berjalan di dalam KeiNode dengan hak panel itu sendiri. Izin manifest hanya membatasi API resmi; plugin jahat tetap dapat membaca berkas dan menjalankan perintah di HP ini. Aktifkan hanya plugin yang kodenya sudah kamu baca dan percaya, sama seperti menjalankan skrip dari internet di Terminal.'],
    ['Memasang plugin baru', 'ol', [
      'Salin folder plugin ke data/plugins/<nama>/ lewat Terminal (folder data/ tertutup dari Berkas demi keamanan), contohnya dari folder unduhan: cp -r ~/storage/downloads/plugin-cuaca ~/keinode/data/plugins/cuaca — sesuaikan lokasi KeiNode-mu.',
      'Pastikan di dalam folder itu ada manifest.json dan index.js (contoh manifest di bawah).',
      'Buka Pengaturan > Plugin, ketuk Pindai Ulang Plugin.',
      'Baca nama, izin, dan statusnya, lalu ketuk Aktifkan. Plugin baru selalu mati sampai langkah ini.',
    ]],
    ['Contoh manifest.json plugin cuaca', 'p', 'Isi minimalnya: {"name":"Cuaca Hari Ini","version":"1.0.0","description":"Kartu cuaca di Dashboard","main":"index.js","permissions":["card","log"]} — name adalah nama tampil plugin, main nama berkas utama polos di folder yang sama, dan permissions hanya berisi izin yang benar-benar dipakai (card/menu/route/log/notify). Nama foldernya (data/plugins/cuaca/) menjadi id plugin. Contoh lengkap yang bisa dibaca ada di plugin hello bawaan.'],
    ['Error, menonaktifkan, dan backup', 'ul', [
      'Plugin yang error saat dimuat atau saat kartunya/rutenya dipanggil dicatat di log plugin dan tidak menjatuhkan panel.',
      'Menonaktifkan mencabut kartu, menu, dan rutenya saat itu juga, tetapi kode yang sudah terlanjur jalan baru benar-benar berhenti sesudah KeiNode dijalankan ulang.',
      'Backup Lengkap ikut memuat kode di data/plugins/ — memulihkan backup berarti memulihkan kode plugin itu juga.',
      'Tidak ada unggah ZIP plugin dari panel; pemasangan memang lewat folder supaya kamu melihat persis kode yang masuk.',
    ]],
  ] },
  'aksi-cepat': { title: 'Aksi Cepat', help: 'Dashboard', sections: [
    ['Tiga tombol, tiga akibat beda', 'ul', [
      'Jalankan ulang KeiNode: panel berhenti lalu menyala lagi, halaman dimuat ulang sendiri. Pakai ini sesudah mengubah pengaturan atau kalau panel terasa macet.',
      'Wake Lock: tombol Kunci menahan Android menidurkan Termux, Lepas mengembalikan seperti semula.',
      'Mode LAN: membuka panel ke perangkat lain di WiFi yang sama. Detailnya ada di Panduan Mode LAN.',
    ]],
    ['Sebelum menjalankan ulang', 'p', 'Server, situs, aplikasi, dan tunnel ikut berhenti bersama KeiNode. Yang Autostart-nya mati tidak menyala lagi — nyalakan manual dari kartunya. Kamu juga harus masuk lagi, karena sesi masuk hanya disimpan di memori.'],
    ['Tombolnya tidak berefek?', 'ul', [
      'Wake Lock gagal: Termux:API belum lengkap — aplikasi Termux:API dari sumber yang sama dengan Termux, plus pkg install termux-api di dalam Termux.',
      'Alamat LAN tidak terbuka: perangkat lain harus satu WiFi, dan KeiNode harus sudah dijalankan ulang sesudah Mode LAN dinyalakan.',
    ]],
  ] },
  'papan-tempel': { title: 'Papan Tempel', help: 'Dashboard', sections: [
    ['Catatan yang ikut pindah perangkat', 'p', 'Tulis teks di HP, salin dari laptop — asal keduanya masuk ke KeiNode yang sama. Cocok untuk link, potongan perintah, atau alamat IP yang malas diketik ulang.'],
    ['Memakai papan tempel', 'ol', [
      'Tulis catatan di Dashboard, ketuk Simpan Catatan.',
      'Di perangkat lain buka Dashboard KeiNode yang sama, lalu salin catatan yang kamu butuhkan.',
    ]],
    ['Jangan taruh password di sini', 'p', 'Catatan tersimpan apa adanya dan terlihat siapa pun yang masuk ke akun KeiNode ini. Maksimal 50 catatan; catatan ke-51 membuang yang tertua otomatis.'],
    ['Catatan tidak muncul di perangkat lain?', 'p', 'Hampir selalu karena perangkat itu masuk ke KeiNode atau akun yang berbeda. Samakan dulu alamat panel dan akunnya.'],
  ] },
  'berkas': { title: 'Pengelola Berkas', help: 'Pengelola Berkas', sections: [
    ['Dua root, masing-masing terkurung', 'p', 'Pengelola Berkas punya switcher Home Termux dan Penyimpanan (storage/shared, yaitu /sdcard). Tiap root adalah jail terpisah: operasi di satu root tidak bisa menyeberang ke root lain, lokasi di luar root terpilih dan symlink yang menunjuk keluar ditolak, jadi panel tidak bisa dipakai mengintip folder aplikasi lain. Penyimpanan baru bisa dibuka sesudah termux-setup-storage dijalankan sekali dan izin penyimpanannya disetujui; bila belum, panel mengatakannya terus terang. Pengguna terbatas hanya bisa memakai root Penyimpanan bila punya izin berkas, dan berkas titik sensitif tetap disembunyikan untuk mereka di kedua root. Folder config/ dan data/ milik KeiNode sendiri juga tertutup total dari Berkas — akun, token, dan data internal hanya dikelola lewat UI fiturnya masing-masing, bukan diedit sebagai berkas.'],
    ['Cari nama vs cari isi', 'ul', [
      'Mode Nama mencari nama berkas, misalnya "config".',
      'Mode Isi mencari teks di dalam berkas. Ketuk hasilnya dan editor terbuka tepat di baris itu.',
      'Ketuk folder untuk masuk, Naik untuk kembali.',
    ]],
    ['Tarik & letakkan untuk mengunggah', 'p', 'Di laptop/desktop, berkas bisa ditarik dari file manager dan diletakkan ke daftar berkas untuk diunggah ke folder yang sedang dibuka — antrean, progress, dan konfirmasi timpa berkas senama sama persis dengan tombol Unggah. Di HP tombol Unggah tetap jalurnya.'],
    ['Arsip ZIP dan TAR.GZ', 'ul', [
      'Berkas .zip dan .tar.gz punya tombol Ekstrak; berkas dan folder punya tombol Kompres.',
      'Arsip yang berisi lokasi berbahaya ditolak seluruhnya, bukan diekstrak sebagian.',
    ]],
    ['Pencarian isi melewatkan apa?', 'p', 'Berkas biner, berkas di atas 512 KB, dan folder node_modules, .git, config, serta data dilewati. Jadi "tidak ditemukan" belum tentu teksnya tidak ada.'],
  ] },
  'editor': { title: 'Editor Kode & Pratinjau', help: 'Pengelola Berkas', sections: [
    ['Edit langsung dari daftar berkas', 'p', 'Ketuk nama berkas teks atau tombol Edit. Sorotan sintaks mengikuti bahasanya — JavaScript, Python, HTML, dan kawan-kawan. Simpan pakai tombol Simpan atau Ctrl/Cmd+S.'],
    ['Pratinjau HTML dan Markdown', 'ul', [
      'Berkas .html dan .md punya tombol Pratinjau yang me-render isi editor saat ini, termasuk perubahan yang belum disimpan.',
      'Pratinjau HTML tidak memuat berkas relatif seperti style.css di folder yang sama. Untuk situs lengkap pakai Hosting.',
    ]],
    ['Berkas besar tampil polos', 'p', 'Batas editor 512 KB. Di atas 200 KB atau 6.000 baris sorotan sintaks dimatikan supaya HP tidak tersendat — isinya tetap bisa diedit.'],
    ['Simpan ditolak karena konflik?', 'p', 'Artinya berkas berubah di disk sejak kamu membukanya, misalnya diubah lewat Terminal. Salin isi editor, tutup, buka ulang berkasnya, lalu tempel kembali perubahanmu.'],
  ] },
  'galeri': { title: 'Galeri', help: 'Pengelola Berkas', sections: [
    ['Kategori adalah folder hasil pindai', 'p', 'Galeri memindai folder tingkat atas penyimpanan bersama Android plus subfolder DCIM, Pictures, Movies, Music, dan Download. Folder yang berisi foto/video/audio langsung di dalamnya tampil sebagai chip kategori beserta jumlahnya — geser baris chip-nya, ketuk foldernya, dan hanya isi folder itu yang dimuat 60 per halaman supaya tidak lag. Folder yang lebih dalam dari itu tidak dipindai. Ketuk foto untuk ukuran penuh atau video (MP4/WebM/MOV) dan audio (MP3/M4A/OGG/WAV/FLAC) untuk diputar langsung di panel, lalu tombol Unduh bila perlu. Thumbnail video adalah frame pertamanya; audio tampil sebagai ubin musik.'],
    ['Galeri kosong?', 'p', 'Galeri membaca folder bersama Android lewat ~/storage, yang baru ada sesudah termux-setup-storage dijalankan sekali di Termux dan izin penyimpanannya disetujui. Belum pernah? Jalankan termux-setup-storage, setujui dialog izin Android, lalu muat ulang galeri. Folder tanpa media langsung di dalamnya tidak tampil sebagai kategori; media di folder yang lebih dalam dari tingkat atas/subfolder DCIM/Pictures/Movies/Music/Download juga tidak dipindai.'],
    ['Kenapa foto besar lambat?', 'p', 'Pratinjau memakai berkas asli, bukan thumbnail kecil. Foto belasan MB memang butuh waktu dimuat lewat WiFi.'],
    ['Pemutarnya punya KeiNode, bukan browser', 'p', 'Video dan audio dibuka dengan pemutar custom KeiNode: tombol putar besar, baris seek dengan bagian yang sudah ter-buffer, waktu berjalan/total, sebelumnya/berikutnya di daftar galeri, volume dan bisu, kecepatan 0,5×–2×, dan layar penuh untuk video. Ketuk video untuk putar/jeda; kontrol menyembunyi sendiri saat video berputar dan muncul lagi saat diketuk. Di keyboard: Spasi putar/jeda, panah kiri/kanan geser 5 detik, panah atas/bawah volume, M bisu, F layar penuh.'],
    ['Hapus, unduh, bagikan dari galeri', 'p', 'Tombol titik tiga di pojok tile (atau tombol Aksi di viewer/pemutar) membuka Hapus permanen, Unduh, Buat link berbagi, dan Detail berkas. Hapus permanen menghapus berkas sesudah konfirmasi menyebut namanya — tidak masuk Tong Sampah dan tidak bisa dipulihkan. Buat link berbagi membuka panel link berbagi untuk berkas itu di Penyimpanan.'],
    ['Video/audio tidak berputar?', 'p', 'Video dan audio di-stream dari HP ini dan dapat di-seek, maksimal 1 GB untuk video dan 200 MB untuk audio dari panel (di atas itu unduh saja). Codec yang tidak didukung browser tetap tidak berputar dan thumbnail-nya tampil sebagai Thumbnail tidak tersedia — unduh lalu putar di aplikasi HP.'],
  ] },
  'git-berkas': { title: 'Git di Berkas', help: 'Pengelola Berkas', sections: [
    ['Status repo tanpa membuka terminal', 'p', 'Buka folder yang ada di dalam repositori Git dan kartu Git muncul sendiri: branch aktif, berkas berubah, dan berapa commit tertinggal dari remote. Syaratnya Git terpasang — pkg install git.'],
    ['Fetch dan Pull, bedanya', 'ul', [
      'Fetch hanya mengambil kabar dari remote; berkasmu tidak berubah.',
      'Pull mengambil perubahan, dan hanya fast-forward. KeiNode tidak akan membuat merge commit diam-diam.',
    ]],
    ['Pull ditolak?', 'p', 'Ada berkas lokal yang berubah atau branch-mu berpisah dari remote. Selesaikan lewat Terminal, tempat kamu bisa melihat konfliknya dengan jelas. Kartu Git tidak muncul berarti folder itu bukan repositori.'],
    ['Repo privat dan kredensialnya', 'p', 'Fetch/Pull dari kartu ini hanya untuk remote https publik tanpa kredensial — panel tidak menyimpan token atau password Git. Repo privat: atur kredensialnya sendiri di Terminal (mis. token akses pribadi lewat credential helper Git, atau kunci SSH), lalu fetch/pull repo itu dari Terminal. Jangan menempel token Git ke URL remote yang tersimpan di .git/config — token itu ikut terbaca siapa pun yang membuka folder repo.'],
  ] },
  'tong-sampah': { title: 'Tong Sampah', help: 'Pengelola Berkas', sections: [
    ['Hapus di Berkas belum benar-benar hilang', 'p', 'Tombol Hapus memindahkan berkas ke tong sampah, bukan menghapus permanen. Salah hapus masih bisa diselamatkan dari sini.'],
    ['Memulihkan berkas', 'p', 'Pulihkan mengembalikan berkas ke lokasi asalnya. Kalau nama itu sudah terisi berkas lain, hasil pulihan diberi akhiran angka supaya tidak menimpa.'],
    ['Kapan isinya hilang sendiri?', 'p', 'Isi berumur lebih dari 30 hari dihapus otomatis, dan tong sampah tidak ikut Backup Lengkap. Berkas yang benar-benar penting jangan dititipkan di sini.'],
  ] },
  'link-berbagi': { title: 'Link Berbagi', help: 'Pengelola Berkas', sections: [
    ['Satu berkas, satu link publik', 'p', 'Siapa pun yang memegang link bisa mengunduh berkas itu tanpa masuk ke KeiNode. Anggap linknya seperti kunci: kirim hanya ke orang yang memang boleh mengambilnya.'],
    ['Membuat linknya', 'ol', [
      'Ketuk Bagikan pada berkas.',
      'Atur masa berlaku dan batas unduhannya.',
      'Ketuk Buat Link, lalu salin linknya atau tunjukkan kode QR-nya untuk dipindai penerima.',
    ]],
    ['Halaman unduh dan kode QR', 'p', 'Pembuka link melihat halaman unduh berisi nama berkas, ukuran, masa berlaku, dan sisa kuota — tidak ada info lain. Kuota baru terpakai saat tombol Unduh diketuk, jadi membuka halamannya saja tidak membakar kuota. Kode QR dibuat lokal di KeiNode dari alamat yang sedang kamu pakai membuka panel; bila kamu membuka panel lewat localhost, QR-nya juga menunjuk localhost dan tidak berguna untuk HP lain — buka panel lewat alamat LAN atau tunnel dulu.'],
    ['Penerima tidak bisa membuka?', 'p', 'Link menunjuk ke KeiNode di HP ini, jadi penerima harus bisa menjangkaunya: satu WiFi dengan Mode LAN aktif, atau Tunnel sedang menyala. Dari internet tanpa tunnel, link tidak akan terbuka.'],
    ['Link mati sendiri', 'p', 'Masa berlaku habis, kuota unduhan tercapai, atau link sudah kamu cabut — ketiganya membuat link berhenti bekerja. Buat link baru bila masih dibutuhkan.'],
  ] },
  'pengguna': { title: 'Pengguna Terbatas', help: 'Pengguna Terbatas', sections: [
    ['Membuat akun tamu langkah demi langkah', 'ol', [
      'Buka Pengaturan > Pengguna Terbatas, isi nama pengguna (mis. tamu) dan password minimal 8 karakter.',
      'Centang izinnya: Lihat Dashboard, Baca berkas, Tulis berkas, Lihat Panel Server, dan/atau Start/Stop/Restart server. Izin tulis otomatis mencakup baca; kendali server mencakup lihat.',
      'Ketuk Tambah Pengguna, lalu berikan nama + password itu ke orangnya. Ia masuk dari halaman masuk yang sama dan hanya melihat menu yang diizinkan.',
      'Mau mengubahnya nanti: centang ulang lalu Simpan Izin, atau Reset Password — keduanya langsung memutuskan sesi pengguna itu.',
    ]],
    ['Akun tamu dengan izin seperlunya', 'p', 'Pengguna terbatas cocok untuk keluarga atau teman yang hanya perlu melihat Dashboard, membaca berkas, atau menyalakan server — tanpa memberi password pemilik. Centang izinnya satu per satu; tanpa centang, ia hanya dapat membuka Bantuan.'],
    ['Yang tidak pernah bisa mereka buka', 'p', 'Pengaturan, Terminal, token API, backup, WebDAV, SSH, tunnel, hosting, aplikasi, database, log, jadwal, galeri, Papan Tempel, dan membuat link berbagi selalu khusus pemilik. Berkas titik sensitif di folder utama (.ssh, .gnupg, .config, .env, riwayat shell, dan sejenisnya) juga disembunyikan dari pengguna terbatas dan ditolak server untuk dibaca, diubah, diunduh, atau dihapus — walau izin tulis berkasnya menyala. Penegakannya di server: mengetik alamat API-nya manual tetap ditolak.'],
    ['Mengubah izin atau menghapus', 'ul', [
      'Simpan Izin (atau reset password) langsung memutuskan sesi pengguna itu; ia masuk lagi dengan izin terbaru.',
      'Hapus Pengguna langsung memutuskan sesinya dan ia tidak dapat masuk lagi.',
      'Akun pemilik tidak dapat diubah atau dihapus dari daftar ini.',
    ]],
    ['2FA dan kunci masuk', 'p', 'Verifikasi dua langkah (TOTP) hanya untuk akun pemilik — pengguna terbatas masuk hanya dengan password, jadi beri password yang kuat. Kunci percobaan masuk yang gagal berlaku untuk semua akun.'],
  ] },
  'git-template': { title: 'Buat dari Git atau Template', help: 'Panel Server', sections: [
    ['Clone repo publik, atau mulai dari template', 'p', 'Dua jalan pintas menuju server baru: ambil proyek jadi dari GitHub, atau mulai dari rangka kosong Node, Python, Go, dan situs statis. Keduanya berakhir di formulir Buat Server yang sudah terisi.'],
    ['Clone dari GitHub', 'ol', [
      'Isi URL https repo publik dan nama folder tujuan yang masih baru/kosong.',
      'Ketuk Clone. Hanya https publik tanpa kredensial — repo privat clone lewat Terminal sesudah kredensial Git diatur di sana (token akses pribadi atau kunci SSH); panel tidak menyimpan kredensial Git dan URL berisi token ditolak.',
      'Periksa formulir Buat Server yang terisi otomatis, sesuaikan perintahnya, lalu buat servernya.',
    ]],
    ['Template starter', 'p', 'Pilih bahasa, isi nama folder, ketuk Buat Template. Runtime bahasanya harus sudah terpasang di Aplikasi, bagian Runtime — template Node tidak jalan tanpa Node.'],
    ['Clone gagal atau server tidak jalan?', 'ul', [
      'Clone gagal: periksa ejaan URL, nama branch, dan koneksi internet HP.',
      'Server template langsung berhenti: hampir selalu runtime bahasanya belum terpasang.',
      'Dependensi belum dipasang? Jalankan perintah Pasang di kartu server sebelum Start.',
    ]],
  ] },
  'buat-server': { title: 'Buat Server', help: 'Panel Server', sections: [
    ['Server terkelola itu apa', 'p', 'Program yang kamu daftarkan di sini dapat Start dan Stop dari panel, lognya terbaca di Konsol, foldernya bisa di-backup, dan Watchdog menjalankannya ulang kalau berhenti sendiri. Bot, API kecil, dan server game ringan cocok tinggal di sini.'],
    ['Sebelum membuat server', 'ul', [
      'Runtime bahasanya terpasang — server Node butuh Node, server Python butuh Python. Cek di Aplikasi, bagian Runtime.',
      'Kamu tahu perintah menjalankannya dan folder kerjanya, misalnya folder proyek bot-mu.',
    ]],
    ['Membuat server pertamamu', 'ol', [
      'Isi nama, perintah, dan folder kerja. Saran perintah dari package.json bisa diketuk bila tersedia.',
      'Perintah ditulis sebagai daftar teks JSON: ["node","app.js"]. Tiap kata terpisah, karena perintah dijalankan tanpa shell.',
      'Ketuk Buat Server, lalu Start pada kartunya dan buka Konsol untuk melihat log pertamanya.',
      'Ada perintah Pasang, misalnya npm install? Jalankan sekali lewat tombol Pasang saat server berhenti.',
    ]],
    ['Server tidak mau jalan?', 'ul', [
      'Pipa (|) dan && tidak bekerja — tidak ada shell yang menafsirkannya. Pisahkan tiap kata di daftar JSON, atau bungkus dalam skrip.',
      'Langsung berhenti sesudah Start: baca baris terakhir log konsolnya, sebabnya hampir selalu tertulis di sana.',
      'Batas RAM terlampaui: batasnya lunak. KeiNode mencatat atau menjalankan ulang servernya, bukan membatasi paksa seperti cgroup.',
    ]],
  ] },
  'insiden': { title: 'Insiden Terakhir', help: 'Panel Server', sections: [
    ['Server berhenti sendiri? Catatannya di sini', 'p', 'Setiap server yang berhenti di luar perintah Stop, atau dijalankan ulang Watchdog, dicatat di kartu ini beserta waktunya. Ini tempat pertama melihat kalau bot tiba-tiba diam.'],
    ['Membaca insiden terakhir', 'p', 'Catat server mana yang bermasalah dan kapan, lalu buka Konsol server itu. Insiden memberi tahu "kapan dan apa", log konsol memberi tahu "kenapa".'],
    ['Watchdog menyerah setelah lima kali', 'p', 'Watchdog berhenti mencoba setelah 5 kali menjalankan ulang dalam 10 menit, supaya HP tidak terkuras putaran jalankan-ulang. Perbaiki sebabnya di log, baru Start lagi manual.'],
  ] },
  'jadwal': { title: 'Jadwal Tugas', help: 'Panel Server', sections: [
    ['Server menyala sendiri pada jamnya', 'p', 'Jadwal menyalakan server tujuan pada jam tertentu tiap hari, atau tiap interval. Servernya harus sudah dibuat di Panel Server lebih dulu.'],
    ['Harian atau interval', 'ol', [
      'Pilih server, pilih mode harian atau interval, isi jam/intervalnya.',
      'Ketuk Tambah Jadwal.',
      'Jadwal hanya menyalakan. Server yang sudah berjalan dilewati, dan jadwal tidak pernah menghentikan server.',
    ]],
    ['Jam jadwal mengikuti jam HP ini', 'p', 'Mode harian memakai zona waktu perangkat HP ini (jam yang tampil di HP), bukan zona waktu browser yang membuka panel. Panel dibuka dari laptop di zona lain pun, jadwal 07:30 tetap berarti 07:30 di HP. Ganti zona waktu HP berarti jadwal ikut bergeser.'],
    ['Jadwal tidak menyalakan?', 'p', 'KeiNode harus sedang berjalan pada jam itu. Kalau Termux ditidurkan Android, jadwal ikut tertidur — Wake Lock di Aksi Cepat membantu. Jadwal harian yang menitnya terlewat karena KeiNode mati tetap dikejar di hari yang sama begitu KeiNode menyala lagi; jadwal yang baru dibuat sesudah jamnya hari ini menunggu besok.'],
  ] },
  'konsol': { title: 'Konsol Server', help: 'Panel Server', sections: [
    ['Log, grafik, dan stdin servermu', 'p', 'Konsol menampilkan keluaran server secara langsung, grafik CPU/RAM prosesnya, dan kolom untuk mengirim perintah ke stdin — berguna untuk server yang menunggu masukan, misalnya perintah stop bawaan programnya.'],
    ['Mengirim perintah ke server', 'p', 'Ketik perintahnya lalu Enter atau tombol Kirim. Yang kamu kirim masuk ke stdin program, bukan ke shell.'],
    ['Tidak bisa mengetik perintah?', 'p', 'Server itu berasal dari sesi KeiNode sebelumnya dan diadopsi apa adanya, jadi pipa stdin-nya tidak dimiliki sesi ini. Jalankan ulang servernya dari panel, sesudah itu konsol bisa menerima perintah lagi.'],
  ] },
  'backup-server': { title: 'Backup Server', help: 'Panel Server', sections: [
    ['Cadangan folder satu server', 'p', 'Backup menyalin folder server ini saja — bukan seluruh KeiNode. Berguna sebelum utak-atik konfigurasi atau pembaruan besar.'],
    ['Membuat dan memulihkan', 'ol', [
      'Ketuk Buat Backup pada kartu server.',
      'Pulihkan menghentikan server, mencadangkan isi folder saat ini, lalu menggantinya dengan isi backup pilihanmu.',
      'Start lagi servernya sesudah pulih.',
    ]],
    ['Backup lama hilang?', 'p', 'Hanya 5 backup terbaru per server yang disimpan; yang keenam mendorong yang tertua keluar. Backup yang tidak boleh hilang, unduh dan simpan di luar HP.'],
  ] },
  'tunnel-quick': { title: 'Quick Tunnel', help: 'Tunnel & Mode LAN', sections: [
    ['URL publik acak, hidup sebentar', 'p', 'Quick Tunnel memberi panel KeiNode alamat publik berbentuk acak dari Cloudflare, bisa dibuka dari mana pun tanpa domain sendiri. Cocok untuk akses darurat, bukan alamat tetap.'],
    ['Menyalakan Quick Tunnel', 'ol', [
      'Pastikan cloudflared terpasang: pkg install cloudflared.',
      'Ketuk Nyalakan Tunnel dan tunggu URL publiknya tampil.',
      'Salin URL untuk dibuka dari perangkat lain. Selesai? Hentikan Tunnel.',
    ]],
    ['Halaman masukmu terbuka ke internet', 'p', 'Selama tunnel menyala, siapa pun yang tahu URL bisa mencapai halaman masuk KeiNode. Password kuat bukan pilihan di sini — dan aktifkan TOTP kalau belum.'],
    ['URL berubah terus?', 'p', 'Memang acak dan berganti tiap dinyalakan. Untuk hostname tetap milik domainmu sendiri, pakai Mode Token. URL tidak tampil sama sekali? Periksa log cloudflared dan koneksi internet.'],
  ] },
  'pinggy': { title: 'Tunnel Pinggy', help: 'Tunnel & Mode LAN', sections: [
    ['Gratis tanpa akun, hidup ±60 menit', 'p', 'Pinggy membuka layanan di HP ini ke internet lewat ssh ke free.pinggy.io — tanpa akun dan tanpa memasang cloudflared. Paket gratisnya hidup sekitar 60 menit lalu putus sendiri, dan alamat publiknya berubah setiap kali menyambung ulang. Cocok untuk akses darurat sementara, bukan alamat tetap.'],
    ['TCP untuk SSH, HTTP untuk panel', 'ul', [
      'Mode TCP memberi alamat host:port (mis. abc123.run.pinggy-free.link:45678) untuk layanan non-web. Contoh utama: SSH Termux — dari perangkat lain jalankan ssh -p 45678 nama-pengguna-termux@abc123.run.pinggy-free.link.',
      'Mode HTTP memberi URL https untuk layanan web seperti panel KeiNode (port 8080) atau situs Hosting — tinggal buka URL-nya di browser.',
      'Di balik layar KeiNode menjalankan ssh -p 443 -R0:localhost:<port> tcp@free.pinggy.io (mode TCP) atau qr@free.pinggy.io (mode HTTP). Kamu tidak perlu mengetiknya sendiri.',
    ]],
    ['Menyalakan Pinggy dari kartu ini', 'ol', [
      'Pastikan ssh terpasang di Termux: pkg install openssh. Kartu ini menampilkannya bila belum.',
      'Pilih mode dan port lokal tujuan, atau ketuk preset Panel KeiNode (8080) / SSH Termux (8022). Preset SSH mengubah mode ke TCP, preset Panel ke HTTP.',
      'Pastikan layanan tujuannya sedang berjalan — untuk SSH, sshd harus menyala (Pengaturan > SSH Server); tunnel hanya meneruskan, tidak menyalakan.',
      'Ketuk Nyalakan Pinggy dan tunggu alamat publiknya tampil, lalu Salin.',
      'Selesai? Hentikan Pinggy. Hitung mundur di kartu menunjukkan sisa waktu ±60 menitnya.',
    ]],
    ['Alamat berubah dan kedaluwarsa itu normal', 'ul', [
      'Sesudah ±60 menit statusnya menjadi Kedaluwarsa dan alamat lama mati. Nyalakan lagi untuk alamat baru — tidak ada penyambungan ulang otomatis, supaya akses publik tidak terbuka tanpa kamu sadari.',
      'Alamat tidak tampil sama sekali? Baca log ssh Pinggy di kartu ini: biasanya internet HP bermasalah, port tujuan mati, atau ssh belum terpasang.',
      'Port database 3306/5432 ditolak memang disengaja — database tidak pernah dibuka ke internet.',
    ]],
    ['Siapa pun yang tahu alamatnya bisa mencoba masuk', 'p', 'Selama Pinggy menyala, halaman masuk panel atau pintu SSH terbuka ke internet. Password panel/SSH wajib kuat, aktifkan TOTP untuk panel, dan hentikan tunnel begitu selesai. Jangan bagikan alamat publiknya ke orang yang tidak kamu percaya.'],
  ] },
  'tunnel-token': { title: 'Tunnel Mode Token', help: 'Tunnel & Mode LAN', sections: [
    ['Hostname domainmu sendiri lewat tunnel', 'p', 'Mode Token menjalankan tunnel Cloudflare milikmu, sehingga layanan di HP bisa dibuka lewat hostname seperti blog.domainmu.com — tetap, tidak acak seperti Quick Tunnel.'],
    ['Yang disiapkan di Cloudflare dulu', 'ul', [
      'Domain terdaftar di Cloudflare.',
      'cloudflared terpasang di Termux: pkg install cloudflared.',
      'Tunnel dibuat dan token konektornya disalin (jalur menunya di bawah).',
    ]],
    ['Mengambil token konektor di dashboard Cloudflare', 'ol', [
      'Buka one.dash.cloudflare.com, masuk, lalu menu Networks > Tunnels (di dashboard baru: Networking > Tunnels).',
      'Create a tunnel > Cloudflared > beri nama (mis. keinode-hp) > Save tunnel.',
      'Di halaman Install and run a connector, salin token dari perintah yang ditampilkan — potongan panjang sesudah --token. Itulah yang ditempel di kartu ini; perintah lengkapnya tidak perlu dijalankan, KeiNode yang menjalankan cloudflared-nya.',
      'Token yang sama bisa dilihat lagi kapan pun: Networks > Tunnels > nama tunnel > Configure > token konektor ditampilkan di sana.',
    ]],
    ['Urutan menyalakannya', 'ol', [
      'Simpan token konektor di kartu ini. Token tersimpan terproteksi dan tidak pernah ditampilkan lagi.',
      'Ketuk Nyalakan Mode Token.',
      'Atur hostname-nya di kartu Rute Hostname Publik.',
    ]],
    ['Tidak tersambung?', 'ul', [
      'Token salah atau kedaluwarsa, atau internet HP bermasalah — log cloudflared menyebut sebabnya.',
      'Mode tunnel lain sedang berjalan: hanya satu mode pada satu waktu, hentikan dulu yang menyala.',
    ]],
  ] },
  'rute': { title: 'Rute Hostname Publik', help: 'Tunnel & Mode LAN', sections: [
    ['blog.domainmu.com menuju port di HP ini', 'p', 'Rute mengarahkan satu hostname domainmu ke satu layanan lokal, misalnya blog.domainmu.com ke situs Hosting di port 8100. KeiNode mengatur ingress tunnel dan catatan DNS-nya lewat API Cloudflare.'],
    ['Syarat sebelum Tambah Rute', 'ul', [
      'Domain terdaftar di Cloudflare dan tunnel sudah dibuat.',
      'Mode Token sedang berjalan, dan layanan tujuan sedang berjalan juga.',
      'Token API Cloudflare terbatas dengan izin Account Tunnel dan Zone DNS (jalur menunya di bawah).',
    ]],
    ['Membuat token API di dashboard Cloudflare', 'ol', [
      'Buka dash.cloudflare.com > foto profil kanan atas > My Profile > API Tokens > Create Token > Create Custom Token.',
      'Beri nama (mis. keinode-rute), tambahkan dua izin: Account > Cloudflare Tunnel > Edit, dan Zone > DNS > Edit.',
      'Account Resources: akunmu. Zone Resources: Include > Specific zone > domainmu saja — jangan All zones.',
      'Continue to summary > Create Token, lalu salin token yang tampil sekali itu ke kartu Rute Hostname Publik. Account ID ada di halaman ringkasan domain (Overview, kolom kanan) bila panel tidak menemukannya sendiri.',
    ]],
    ['Memasang rute', 'ol', [
      'Simpan token API, ketuk Muat Tunnel, pilih tunnel-nya.',
      'Tambah Rute: isi hostname, pilih tujuan situs/server atau isi port manual.',
      'Ketuk Tes Rute untuk memeriksa layanan lokal dan alamat publiknya sekaligus.',
    ]],
    ['Rute tidak terbuka, atau port ditolak?', 'ul', [
      'Tidak terbuka: periksa layanan tujuan hidup, Mode Token menyala, lalu beri waktu DNS menyebar.',
      'Port ditolak memang disengaja: port database, panel KeiNode, dan reverse proxy diblokir dari rute publik.',
    ]],
  ] },
  'proxy': { title: 'Reverse Proxy Hostname Lokal', help: 'Tunnel & Mode LAN', sections: [
    ['Nama lokal untuk layananmu', 'p', 'Reverse proxy adalah satu pintu masuk di port 8090 yang meneruskan permintaan berdasarkan hostname. blogku.localhost:8090 bisa menuju situs di port 8100, panel.localhost:8090 menuju panel di 8080 — kamu mengingat nama, bukan nomor port.'],
    ['Yang harus hidup dulu', 'ul', [
      'Layanan tujuan harus sedang berjalan. Proxy meneruskan, bukan menyalakan.',
      'Di HP ini pakai nama berakhiran .localhost, contoh keinode.localhost — browser mengarahkannya ke HP ini tanpa DNS.',
    ]],
    ['Memasang pemetaan', 'ol', [
      'Nyalakan Proxy, port bawaannya 8090.',
      'Tambah pemetaan: blogku.localhost ke port 8100.',
      'Ketuk Tes untuk memastikan tujuannya menjawab, lalu buka http://blogku.localhost:8090/.',
    ]],
    ['502 atau NXDOMAIN?', 'ul', [
      '502: kamu sampai ke proxy, tetapi layanan tujuan mati. Nyalakan situs/servernya, atau aktifkan Autostart-nya.',
      'NXDOMAIN: nama seperti blogku.locale tidak dikenal browser. Nama khusus butuh DNS/hosts; pakai akhiran .localhost.',
      '404 dari proxy: hostname tidak ada di daftar pemetaan — periksa ejaannya.',
    ]],
  ] },
  'runtime': { title: 'Runtime', help: 'Aplikasi', sections: [
    ['Node, PHP, Python, Go — pasang yang dipakai saja', 'p', 'Runtime adalah bahasa pemrograman untuk menjalankan servermu. Bot Node butuh Node.js, skrip Python butuh Python. Pasang hanya yang benar-benar dipakai supaya penyimpanan tidak habis.'],
    ['Memasang runtime tidak menyalakan apa-apa', 'p', 'Pemasangan lewat paket Termux bisa berlangsung beberapa menit dan memakai data internet. Sesudah terpasang tidak ada layanan yang menyala sendiri — runtime baru bekerja saat servermu Start. Pasang runtime dulu, baru buat server berbahasa itu.'],
    ['Satu runtime, satu versi', 'p', 'Termux menyediakan satu versi per runtime, yang terbaru dari repositorinya. Perbarui lewat tombol yang sama bila versi baru tersedia.'],
    ['PHP di sini bukan Hosting PHP', 'p', 'PHP yang terpasang hanya runtime-nya, untuk skrip yang kamu jalankan sebagai server sendiri. Hosting KeiNode tetap hanya situs statis — tidak ada PHP-FPM atau WordPress di sini.'],
  ] },
  'database': { title: 'Database', help: 'Aplikasi', sections: [
    ['MariaDB, PostgreSQL, SQLite di HP ini', 'p', 'Untuk aplikasi yang butuh menyimpan data terstruktur. MariaDB dan PostgreSQL adalah server database sungguhan; SQLite cukup berkas .db yang dibuka aplikasi langsung.'],
    ['Urutan yang benar', 'ol', [
      'Pasang mesinnya, lalu Siapkan Data sekali saja.',
      'Start mesinnya.',
      'Buat Database — kamu menerima nama database, pengguna, password, dan URL koneksi.',
      'SQLite lebih sederhana: buat berkas .db, lalu pakai dari aplikasi.',
    ]],
    ['Password hanya tampil sekali', 'p', 'Password database yang baru dibuat hanya ditampilkan saat itu juga dan tidak disimpan KeiNode. Salin beserta URL koneksinya ke tempat aman. Hilang? Buat database/pengguna baru.'],
    ['Hanya aplikasi di HP ini, dan berat', 'ul', [
      'MariaDB/PostgreSQL hanya mendengarkan 127.0.0.1 — aplikasi di perangkat lain tidak bisa menyambung.',
      'Keduanya memakan RAM dan baterai. Stop bila selesai dipakai.',
      'Tidak mau Start: port dipakai proses lain, atau data belum disiapkan.',
      'Backup hanya mengambil dump dari database yang sedang berjalan; memulihkannya manual lewat Terminal.',
      'Konsol Query SQL di kartu yang sama menjalankan satu pernyataan dengan mode hanya-baca sebagai bawaan (SELECT/PRAGMA/EXPLAIN, hasil maks 200 baris); mode tulis butuh sakelar dibuka + konfirmasi.',
    ]],
  ] },
  'katalog': { title: 'Katalog Aplikasi', help: 'Aplikasi', sections: [
    ['Filebrowser, Syncthing, Nextcloud, dan kawan-kawan', 'p', 'Aplikasi server siap pakai yang dipasang dan dijalankan dari panel, tanpa kamu mengurus unduhan dan konfigurasinya manual.'],
    ['Memasang aplikasi', 'ul', [
      'Pemasangan butuh internet dan ruang penyimpanan yang cukup.',
      'Filebrowser dan Nextcloud meminta password admin buatanmu sendiri — nama pengguna admin-nya selalu admin, yang kamu buat hanya password-nya. Masuk pertama kali sebagai admin dengan password itu, lalu catat di tempat aman.',
      'Ikuti tahap pemasangannya sampai selesai; jangan tutup panel di tengah jalan.',
    ]],
    ['Syncthing: pasangkan perangkatnya dulu', 'p', 'Syncthing tidak punya akun admin. Sesudah Start, buka halaman Syncthing dari kartunya, lalu tambahkan perangkat lain lewat Add Remote Device dengan Device ID perangkat itu (di aplikasi Syncthing perangkat tujuan: menu > Show device ID), dan setujui permintaan pasangan yang muncul di kedua sisi. Folder baru ikut tersinkron sesudah kamu membagikannya ke perangkat yang sudah berpasangan — memasang aplikasinya saja belum menyinkronkan apa pun.'],
    ['Sesudah terpasang', 'p', 'Start dari kartunya, lalu buka alamat lokal yang tampil. Aplikasi berhenti bersama KeiNode; aktifkan Autostart bila tersedia dan kamu ingin ia menyala lagi sendiri. Pemasangan gagal? Log pemasangan di kartu aplikasi menyebut tahap yang bermasalah.'],
    ['Menghapus aplikasi menghapus datanya', 'p', 'Hapus aplikasi membuang folder beserta seluruh datanya dan tidak dapat dibatalkan. Cadangkan dulu yang penting.'],
  ] },
  'hosting': { title: 'Hosting', help: 'Hosting', sections: [
    ['Situs statis dengan port sendiri', 'p', 'Hosting menyajikan folder berisi HTML, CSS, dan JavaScript apa adanya — portofolio, halaman dokumentasi, atau hasil build frontend. Tiap situs mendapat port sendiri dan diperlakukan seperti server terkelola.'],
    ['Deploy ZIP satu langkah', 'ol', [
      'Siapkan ZIP situs statis yang memuat index.html di akar ZIP, atau di dalam satu folder teratas (folder itu dikupas otomatis). Maksimal 50 MB, isi sesudah diekstrak maksimal 100 MB / 2.000 berkas.',
      'Di kartu Situs Baru, tarik & letakkan ZIP ke zona Deploy (atau ketuk zona itu untuk memilih berkas). Nama situs dari kolom Nama situs, atau dari nama berkas ZIP bila kosong.',
      'Situs langsung dibuat di folder sites/<nama> dan di-Start. ZIP tanpa index.html ditolak dan tidak ada yang berubah.',
      'Deploy ulang nama yang sama: panel minta konfirmasi timpa dulu, ZIP baru diekstrak dan divalidasi di folder sementara, dan isi lama hanya diganti sesudah ZIP baru terbukti sah — deploy ulang yang gagal membuat situs lama tetap utuh dan tetap berjalan.',
    ]],
    ['Membuat situs pertamamu', 'ol', [
      'Siapkan folder berisi index.html.',
      'Isi nama dan foldernya; kosongkan Port untuk otomatis di rentang 8100–8199.',
      'Ketuk Buat Situs, lalu Start pada kartunya.',
      'Aktifkan Autostart agar situs menyala lagi bersama KeiNode.',
    ]],
    ['Dibuka dari perangkat lain?', 'p', 'Mode LAN harus sudah aktif sebelum situs dinyalakan. Situs yang Start saat panel masih loopback hanya bisa dibuka dari HP ini — jalankan ulang KeiNode dengan Mode LAN, lalu Start lagi situsnya.'],
    ['PHP tidak jalan di sini', 'p', 'Hosting hanya statis: tidak ada PHP dan tidak ada kode server-side. Berkas .php akan disajikan sebagai teks, bukan dijalankan. Menghapus situs dari daftar tidak menghapus foldernya.'],
    ['.env dan .git tidak ikut terbuka', 'p', 'Folder situs sering folder proyek yang ikut memuat .env dan .git/config. Berkas/folder diawali titik tidak pernah disajikan (404) — termasuk lewat symlink bernama polos — dan folder diawali titik tidak bisa jadi root situs. Satu-satunya pengecualian .well-known di akar situs untuk verifikasi domain/ACME. Situs tetap tanpa login, jadi secret tetap jangan disimpan di folder situs.'],
  ] },
  'log': { title: 'Log', help: 'Log', sections: [
    ['Tiga sumber log, satu tempat', 'p', 'Log server KeiNode, log tunnel cloudflared, dan catatan insiden dibaca dari sini tanpa membuka Terminal. Saat ada yang aneh, ini tempat melihatnya.'],
    ['Membaca dan mengunduh', 'ul', [
      'Pilih sumber dan jumlah baris yang ditampilkan.',
      'Unduh log untuk dibagikan atau disimpan.',
      'Hanya log server yang dapat dikosongkan dari sini.',
    ]],
    ['Log kosong?', 'p', 'Sumber itu belum menghasilkan baris apa pun — misalnya tunnel yang belum pernah dinyalakan. Nyalakan layanannya dulu, lalu baca lagi.'],
  ] },
  'akun': { title: 'Akun & Password', help: 'Pengaturan & Akun', sections: [
    ['Password akun KeiNode', 'p', 'Satu akun menjaga seluruh panel: berkas, terminal, server, semuanya. Password tersimpan sebagai hash, bukan teks asli, dan tidak ada password bawaan.'],
    ['Mengganti password', 'ol', [
      'Isi password saat ini dan password baru, minimal 8 karakter.',
      'Ketuk Ganti Password.',
      'Sesi di perangkat lain langsung diputus; perangkat ini tetap masuk.',
    ]],
    ['Lupa password?', 'p', 'Tidak ada tombol reset di aplikasi — itu disengaja, supaya orang lain tidak bisa mengambil alih panelmu. Jalan keluarnya dari Termux: hapus config/auth.json, lalu buat akun baru saat panel dibuka. Langkah lengkapnya di Bantuan.'],
  ] },
  'totp': { title: 'Verifikasi Dua Langkah (TOTP)', help: 'Pengaturan & Akun', sections: [
    ['Password saja tidak cukup lagi', 'p', 'Dengan TOTP aktif, masuk memerlukan password plus kode 6 digit dari aplikasi autentikator yang berganti tiap 30 detik. Password bocor pun panel tetap terkunci. Sangat disarankan bila Tunnel sering menyala.'],
    ['Mengaktifkan kode 6 digit', 'ol', [
      'Ketuk Siapkan dan masukkan password saat ini.',
      'Secret ditampilkan sekali — masukkan ke aplikasi autentikator saat itu juga.',
      'Konfirmasi dengan kode 6 digit dari autentikator.',
      'Menonaktifkan juga wajib password plus kode yang sah.',
    ]],
    ['Autentikator yang cocok dan parameternya', 'p', 'Google Authenticator, Microsoft Authenticator, Aegis, dan 2FAS semuanya cocok: tambah akun manual (Enter a setup key / Masukkan kunci penyiapan), isi nama akun bebas (mis. KeiNode), tempel secret-nya, jenisnya Time-based (berbasis waktu). Parameter KeiNode standar: TOTP SHA-1, 6 digit, periode 30 detik — alamat otpauth yang ditampilkan panel sudah memuat semuanya bila autentikatormu menerima tempel alamat. Kode berganti tiap 30 detik; jam HP yang meleset jauh membuat kode selalu ditolak.'],
    ['Tidak ada kode cadangan', 'p', 'KeiNode tidak menerbitkan kode pemulihan. Autentikator hilang berarti akun harus dibuat ulang dari Termux seperti lupa password. Simpan secret-nya di tempat aman saat pertama tampil.'],
    ['Kode ditolak?', 'p', 'Pastikan jam perangkat tepat — kode TOTP bergantung waktu — dan kode itu belum pernah dipakai; kode yang sama tidak diterima dua kali.'],
  ] },
  'mode-lan': { title: 'Mode LAN', help: 'Tunnel & Mode LAN', sections: [
    ['Panel dibuka dari laptop satu WiFi', 'p', 'Tanpa Mode LAN panel hanya mendengarkan 127.0.0.1, artinya hanya browser di HP ini. Mode LAN membukanya ke jaringan WiFi yang sama sehingga laptop dan tablet bisa ikut masuk — tetap wajib masuk.'],
    ['Menyalakan Mode LAN', 'ol', [
      'Nyalakan Mode LAN di Pengaturan atau Aksi Cepat.',
      'Jalankan ulang KeiNode supaya alamat dengarnya berubah.',
      'Buka alamat yang tampil, misalnya http://192.168.1.10:8080, di perangkat lain.',
    ]],
    ['Alamat tidak terbuka?', 'p', 'Perangkat lain beda WiFi, atau KeiNode belum dijalankan ulang sesudah Mode LAN dinyalakan. Dua sebab itu menutupi hampir semua kasus.'],
    ['Matikan sesudah selesai', 'p', 'Selama Mode LAN aktif, halaman masuk terbuka ke seluruh jaringan lokal. Di WiFi publik jangan dinyalakan; selesai pakai, matikan dan jalankan ulang.'],
    ['Cookie sesi di alamat yang sama', 'p', 'Lewat Tunnel (HTTPS) cookie sesi memakai nama __Host- dengan flag Secure, jadi aplikasi lain di hostname yang sama tidak dapat menimpanya. Lewat Mode LAN (HTTP polos) flag Secure tidak mungkin dipakai — browser menolaknya di HTTP — sehingga cookie sesi berbagi ruang nama dengan aplikasi lain di alamat IP/hostname yang sama: aplikasi tidak tepercaya di alamat yang sama dapat mencoba menimpa cookie panel. Jangan menjalankan aplikasi tidak tepercaya di alamat yang sama dengan panel, dan untuk akses rutin dari luar lebih aman memakai hostname khusus panel lewat Tunnel.'],
  ] },
  'kesehatan': { title: 'Cek Kesehatan Layanan', help: 'Panel Server', sections: [
    ['KeiNode mengetuk port layananmu', 'p', 'Berkala, KeiNode membuka alamat lokal tiap server dan situs yang berjalan untuk memastikan mereka benar-benar menjawab — bukan sekadar prosesnya hidup.'],
    ['Sehat vs Bermasalah', 'ul', [
      'Sehat: layanan menjawab HTTP 2xx atau 3xx.',
      'Bermasalah: tidak menjawab, atau menjawab error. Periksa log konsol dan port-nya.',
      'Atur interval pemeriksaannya, atau Mati untuk manual lewat tombol Cek sekarang.',
    ]],
    ['Server tidak ikut diperiksa?', 'p', 'Port server harus diketahui KeiNode, dari variabel PORT atau argumen --port pada perintahnya. Server tanpa port yang terbaca dilewati, bukan dinyatakan bermasalah.'],
    ['Situs diperiksa penandanya', 'p', 'Situs Hosting wajib membalas dengan penanda khusus KeiNode; layanan asing yang kebetulan menduduki port situs dinyatakan bermasalah, bukan sehat. Server pengguna tidak punya penanda baku, jadi pemeriksaannya tetap generik: menjawab HTTP 2xx/3xx dianggap sehat.'],
  ] },
  'notifikasi': { title: 'Notifikasi Termux', help: 'Pengaturan & Akun', sections: [
    ['Kejadian penting jadi notifikasi Android', 'p', 'Server berhenti sendiri, Watchdog menjalankan ulang, backup selesai, layanan berubah sehat/bermasalah — semuanya dikirim sebagai notifikasi, jadi kamu tahu tanpa membuka panel.'],
    ['Dua syarat Termux:API sebelum saklar dinyalakan', 'p', 'Notifikasi dikirim lewat perintah termux-notification. Syaratnya dua-duanya: aplikasi Termux:API terpasang dari sumber yang sama dengan Termux (F-Droid dengan F-Droid, Play Store dengan Play Store — campuran sumber sering gagal diam-diam), dan paketnya di dalam Termux: pkg install termux-api. Sesudah itu beri izin notifikasi untuk aplikasi Termux:API di pengaturan Android, baru nyalakan saklar Notifikasi di Pengaturan.'],
    ['Notifikasi tidak muncul?', 'p', 'Periksa berurutan: aplikasi Termux:API terpasang dari sumber yang sama dengan Termux, paket termux-api terpasang (pkg install termux-api), dan izin notifikasi Termux:API tidak diblokir Android. Status di kartu Pengaturan ditulis jujur — kalau tertulis tidak tersedia, di situlah masalahnya.'],
  ] },
  'rotasi-log': { title: 'Rotasi Log', help: 'Pengaturan & Akun', sections: [
    ['Log tidak tumbuh tanpa batas', 'p', 'Berkas log server dan pemasangan yang melewati batas ukuran diputar: isinya menjadi arsip .1 dan berkas baru dimulai dari kosong. Penyimpanan HP tidak habis oleh log lama.'],
    ['Satu arsip .1, tidak lebih', 'p', 'Hanya satu arsip yang disimpan; putaran berikutnya menimpa arsip sebelumnya. Log lama yang hilang karena rotasi memang tidak bisa dikembalikan. Pilih batasnya di Pengaturan, atau Mati bila kamu mengelola sendiri.'],
    ['Log konsol tidak ikut diputar', 'p', 'Log konsol tiap server adalah buffer di memori, bukan berkas, jadi rotasi tidak menyentuhnya. Ia hilang saat server atau KeiNode berhenti.'],
  ] },
  'ssh': { title: 'SSH Server', help: 'Pengaturan & Akun', sections: [
    ['Masuk ke Termux dari laptop', 'p', 'SSH server membuat Termux di HP ini bisa dimasuki dari perangkat lain di WiFi yang sama dengan keyboard sungguhan — enak untuk edit konfigurasi panjang atau transfer berkas.'],
    ['Nama pengguna seperti u0_a146 itu dari whoami', 'p', 'Nama pengguna SSH adalah nama pengguna Termux di HP ini, bentuknya seperti u0_a146 dan angkanya beda di tiap HP. Panel menampilkannya di kartu ini ("pengguna u0_a146"); untuk memeriksa sendiri, jalankan whoami di Termux. Nama itulah yang dipakai sebelum tanda @ saat menyambung.'],
    ['Pertama kali: buat password SSH dulu, baru menyambung', 'ol', [
      'Pasang OpenSSH di Termux: pkg install openssh, lalu buat kunci host sekali: ssh-keygen -A.',
      'Buat password SSH di Termux HP ini: jalankan passwd, ketik password baru dua kali. Hurufnya memang tidak kelihatan saat diketik — itu normal, tetap lanjutkan. Tanpa langkah ini tidak ada password yang bisa diterima SSH.',
      'Ketuk Start SSH di kartu ini. Port bawaannya 8022.',
      'Dari laptop atau HP lain di WiFi yang sama: ssh -p 8022 <nama-pengguna>@<IP-HP>, contohnya ssh -p 8022 u0_a146@192.168.1.6. Masukkan password yang dibuat dengan passwd tadi.',
    ]],
    ['Permission denied, bukan berarti rusak', 'ul', [
      'Permission denied, please try again artinya password-nya belum dibuat atau salah ketik. Jalankan passwd lagi di Termux HP ini untuk membuat/menggantinya, lalu sambung ulang.',
      'Periksa nama pengguna (hasil whoami), port 8022, alamat IP HP, dan kedua perangkat di WiFi yang sama.',
      'Peringatan post-quantum key exchange di OpenSSH versi lama itu tidak berbahaya dan bukan error — abaikan saja, sambungan tetap jalan.',
      'Kunci publik sifatnya opsional dan lebih aman daripada password: tempel kunci .pub perangkat penyambung di kartu ini. Kunci privat jangan pernah ditempel di mana pun.',
      'Ingat: SSH mendengarkan semua antarmuka jaringan (0.0.0.0/::), jadi perangkat lain di jaringan yang sama dapat mencoba masuk. Matikan SSH bila tidak dipakai.',
    ]],
    ['Status autentikasi password', 'p', 'Panel membaca konfigurasi efektif sshd (termasuk berkas Include) untuk menyatakan autentikasi password aktif atau nonaktif. Bila konfigurasi tidak terbaca atau nilainya hanya berlaku dalam blok Match, panel menyatakan tidak diketahui — itu bukan berarti aktif maupun nonaktif, periksa sshd_config sendiri bila ragu.'],
  ] },
  'pembaruan': { title: 'Pembaruan & Catatan Versi', help: 'Pengaturan & Akun', sections: [
    ['Ada versi baru atau tidak?', 'p', 'Periksa Pembaruan menanyakan rilis terbaru KeiNode di GitHub dan membandingkannya dengan versi yang sedang berjalan di HP ini. Butuh internet.'],
    ['Catatan versi tanpa internet', 'p', 'Ringkasan perubahan versi-versi terakhir terbundel di aplikasi, jadi tetap terbaca tanpa jaringan dari kartu ini.'],
    ['Tidak ada pasang otomatis', 'p', 'KeiNode tidak memperbarui dirinya sendiri. Mengunduh dan memasang versi baru tetap keputusan dan tindakanmu.'],
    ['Periksa gagal bukan berarti terbaru', 'p', 'Repositori KeiNode bersifat publik, jadi pemeriksaan tidak butuh token. Kalau tetap gagal — internet mati, GitHub membatasi permintaan, atau belum ada rilis yang diterbitkan — artinya "tidak dapat diperiksa", bukan "sudah versi terbaru".'],
  ] },
  'diagnostik': { title: 'Ekspor Diagnostik', help: 'Pengaturan & Akun', sections: [
    ['Satu ZIP untuk menjelaskan masalahmu', 'p', 'Bundel diagnostik berisi ringkasan status, log terakhir, dan insiden — cukup untuk menunjukkan apa yang terjadi tanpa kamu menyalin satu-satu dari layar.'],
    ['Secret disensor dulu', 'p', 'Password, token tunnel/API, dan secret lain disensor otomatis sebelum bundel dibuat. Tetap periksa isinya sendiri sebelum membagikan ke siapa pun.'],
    ['Mengunduhnya', 'p', 'Ketuk Unduh Diagnostik, simpan ZIP-nya, kirim ke orang yang membantumu. Isinya terasa kurang? Memang hanya log dan insiden terakhir yang disertakan, bukan seluruh riwayat.'],
  ] },
  'backup-data': { title: 'Backup & Pemulihan Data', help: 'Backup dan Pemulihan', sections: [
    ['Dua macam backup, beda isi', 'ul', [
      'Ekspor JSON: daftar server, jadwal, catatan, pengaturan, dan ringkasan riwayat — tanpa password. Aman dibagikan sebagai contoh konfigurasi.',
      'Backup Lengkap: seluruh data KeiNode, untuk memulihkan panel seperti semula.',
    ]],
    ['Backup Lengkap setara kredensial root', 'p', 'Di dalamnya ada hash password pemilik dan pengguna terbatas, secret 2FA, token tunnel/API, dan kode plugin. Siapa pun yang memegang berkas ini dan bisa masuk panel dapat mengambil alih akun pemilik lewat pemulihan. Simpan di tempat pribadi, jangan kirim ke grup atau unggah ke tempat publik.'],
    ['Pratinjau dulu, password lagi, baru pulihkan', 'ol', [
      'Pilih berkas backup; KeiNode menampilkan pratinjau isinya: versi, tanggal, akun pemilik yang akan berlaku, dan jumlah berkas config/data.',
      'Periksa akun pemilik dan tanggalnya memang yang kamu maksud — sesudah pulih, akun itulah yang berlaku.',
      'Masukkan ulang password pemilik saat ini untuk menerapkan; sesi login saja tidak cukup, dan password salah berulang mengunci seperti login.',
      'Sesudah selesai jalankan ulang KeiNode sendiri, lalu masuk dengan password dari backup itu — bukan password yang berlaku sebelum pemulihan. Backup lama berarti password lama; lupa password saat backup dibuat berarti akun hasil pulihan tidak bisa dimasuki (jalan keluarnya hapus config/auth.json dari Termux seperti lupa password).',
    ]],
    ['Backup otomatis tetap di HP ini', 'p', 'Backup Otomatis menyimpan tujuh terbaru di HP yang sama. Itu melindungi dari salah hapus, bukan dari HP hilang atau rusak — unduh Backup Lengkap sesekali ke tempat lain.'],
    ['Ada yang dilewati dari backup?', 'p', 'Symlink, folder kosong, berkas tak terbaca, dan berkas khusus (socket/FIFO/perangkat) tidak ikut ZIP backup. Sesudah unduh manual, panel menampilkan laporan jumlah yang dilewati per jenis; backup otomatis mencatatnya di log dan notifikasi. Angka bukan nol berarti ada isi yang tidak ikut — periksa sebelum mengandalkan backup itu.'],
  ] },
  'sesi': { title: 'Sesi Aktif', help: 'Pengaturan & Akun', sections: [
    ['Siapa saja yang sedang masuk?', 'p', 'Daftar perangkat yang sesinya masih berlaku, lengkap dengan label browsernya. Lihat ada perangkat asing? Cabut saat itu juga.'],
    ['Mencabut perangkat', 'ul', [
      'Cabut memutuskan perangkat itu seketika; ia harus masuk lagi dengan password.',
      'Keluar semua sesi memutus semuanya, termasuk perangkat yang sedang kamu pakai ini.',
      'Maksimal 10 sesi aktif per pengguna; sesi ke-11 milik pengguna yang sama mencabut sesi tertuanya sendiri, bukan sesi pengguna lain. Plafon keseluruhan 100 sesi untuk semua pengguna.',
    ]],
    ['Sesi ini tidak bisa dicabut dari daftar', 'p', 'Sengaja, supaya kamu tidak mengunci diri sendiri tanpa sadar. Mau memutus perangkat ini juga? Pakai Keluar semua sesi.'],
    ['Menjalankan ulang memutus semua sesi', 'p', 'Sesi hanya disimpan di memori server. KeiNode berhenti, semua sesi gugur, semua perangkat masuk lagi. Itu juga sebabnya mengganti password dan menjalankan ulang terasa "mengeluarkan" semua orang.'],
  ] },
  'api-webhook': { title: 'Token API & Webhook', help: 'Pengaturan & Akun', sections: [
    ['Skrip lain membaca dan mengendalikan KeiNode', 'p', 'Token API adalah kunci Bearer untuk /api/v1/: GET /api/v1/status dan GET /api/v1/processes untuk scope read, ditambah POST /api/v1/processes/<nama>/start, stop, dan restart untuk scope control. Berkas, terminal, dan pengaturan tidak pernah bisa disentuh token.'],
    ['Token hanya tampil sekali', 'ol', [
      'Isi nama yang menjelaskan pemakainya, misalnya skrip-monitor, pilih scope sekecil yang cukup.',
      'Ketuk Buat Token dan salin tokennya saat itu juga — yang tersimpan hanya hash-nya.',
      'Token bocor atau tidak dipakai? Cabut dari daftar; scope dan nama bisa diubah tanpa membuat token baru.',
    ]],
    ['Memakai token dari curl', 'p', 'Token dikirim sebagai header Authorization. Contoh membaca status dari perangkat lain di WiFi yang sama (ganti IP dan tokennya): curl -H "Authorization: Bearer <redacted>" http://192.168.1.10:8080/api/v1/status — dan scope control menyalakan server dengan: curl -X POST -H "Authorization: Bearer <redacted>" http://192.168.1.10:8080/api/v1/processes/api-demo/start. Token salah atau sudah dicabut menjawab 401; scope read yang meminta start menjawab 403.'],
    ['Webhook: KeiNode yang mengetuk pintumu', 'p', 'Saat proses berhenti, sehat lagi, atau backup selesai, KeiNode mengirim POST JSON ke URL pilihanmu dengan header X-KeiNode-Signature berisi HMAC-SHA256 atas body mentah. Penerima yang memverifikasi tanda tangan itu tahu pengirimnya benar KeiNode ini. Secret-nya tampil sekali saat webhook pertama disimpan atau diganti.'],
    ['Memverifikasi tanda tangan di penerima', 'p', 'Header X-KeiNode-Signature berbentuk sha256=<heksa>. Penerima menghitung HMAC-SHA256 atas body mentah persis seperti diterima (jangan parse lalu stringify ulang — urutan/spasi mengubah hasil) dengan secret webhook sebagai kunci, lalu membandingkannya secara constant-time. Contoh Node.js: const crypto = require("crypto"); const hitung = "sha256=" + crypto.createHmac("sha256", SECRET).update(bodyMentah).digest("hex"); const cocok = crypto.timingSafeEqual(Buffer.from(hitung), Buffer.from(req.headers["x-keinode-signature"] || "")); — tolak permintaan yang tidak cocok.'],
    ['Tujuan lokal harus kamu izinkan sendiri', 'ul', [
      'Penerima di WiFi yang sama (mis. Home Assistant) butuh centang Izinkan alamat lokal/LAN.',
      'Alamat metadata cloud selalu ditolak, dan redirect tidak diikuti — pakai URL tujuan akhir.',
      'Tes Webhook mengirim kejadian test dan hasil pengiriman terakhir tampil di kartu.',
    ]],
  ] },
  'webdav': { title: 'WebDAV', help: 'Pengaturan & Akun', sections: [
    ['Folder HP dibuka ke klien WebDAV', 'p', 'WebDAV membagikan satu folder di dalam folder utama Berkas ke aplikasi yang mendukung WebDAV — pengelola berkas, aplikasi sinkron, atau komputer di jaringan yang sama — tanpa memasang aplikasi server tambahan.'],
    ['Menyalakan dengan aman', 'ol', [
      'Pilih folder root yang memang mau dibagikan, bukan seluruh folder utama bila tidak perlu.',
      'Buat nama pengguna dan password khusus WebDAV, terpisah dari akun panel.',
      'Biarkan hanya-baca menyala bila klien cukup membaca/mengunduh.',
      'Ketuk Start, lalu sambungkan klien ke alamat yang tampil di kartu.',
    ]],
    ['LAN berarti HTTP polos', 'p', 'Bawaannya WebDAV hanya mendengarkan 127.0.0.1, jadi hanya aplikasi di HP ini yang dapat menyambung. Mode LAN membuka ke WiFi yang sama, tetapi sambungannya tidak terenkripsi: password dan isi berkas dapat dibaca pihak lain di jaringan. Gunakan password kuat, jangan buka LAN di WiFi publik, dan Stop bila selesai.'],
    ['Yang tidak pernah terbuka', 'ul', [
      'Folder config/ dan data/ KeiNode selalu tertutup, termasuk lewat symlink yang menunjuk ke sana.',
      'Berkas/folder diawali titik seperti .ssh, .env, dan .git tidak ditampilkan dan tidak dapat diakses lewat WebDAV — root folder utama pun tidak membocorkannya.',
      'Symlink yang kabur dari folder root ditolak.',
      'Salah password berulang mengunci sementara per alamat klien.',
      'Port atau LAN yang diganti berlaku sesudah Stop lalu Start; folder, kredensial, dan hanya-baca berlaku langsung.',
    ]],
  ] },
  'telegram': { title: 'Peringatan Telegram', help: 'Pengaturan & Akun', sections: [
    ['Bot milikmu sendiri yang mengabari', 'p', 'Peringatan Telegram dikirim lewat bot yang kamu buat sendiri di BotFather, bukan bot bersama. Proses berhenti, baterai rendah, dan penyimpanan hampir penuh masuk sebagai pesan ke chat pilihanmu.'],
    ['Membuat bot di BotFather', 'ol', [
      'Di Telegram, buka @BotFather (centang biru), kirim /newbot.',
      'Isi nama bot (bebas, mis. KeiNode HPku), lalu username bot yang wajib berakhiran bot, mis. keinode_hpku_bot.',
      'BotFather membalas token berbentuk 123456789:AAE... — salin token itu; itulah token bot untuk kartu ini. Token bocor? /revoke di BotFather, lalu isi token baru di sini.',
    ]],
    ['Chat ID pribadi: tanya @userinfobot', 'ol', [
      'Buka bot barumu, ketuk Start dan kirim pesan apa pun (mis. halo). Langkah ini wajib: Telegram melarang bot mengirim ke orang yang belum pernah mengajaknya bicara.',
      'Buka @userinfobot dan ketuk Start — ia membalas Id: 123456789. Angka itulah chat ID pribadi kamu.',
      'Alternatif tanpa bot lain: buka https://api.telegram.org/bot<token>/getUpdates di browser sesudah mengirim pesan ke botmu, lalu baca "chat":{"id":123456789,...} di jawabannya.',
    ]],
    ['Chat ID grup: awalan -100', 'ol', [
      'Masukkan bot ke grup tujuan (info grup > Tambah anggota > username bot), lalu kirim satu pesan di grup itu. Bot yang belum pernah melihat pesan grup tidak bisa mengirim ke sana.',
      'Buka https://api.telegram.org/bot<token>/getUpdates dan cari "chat":{"id":-1001234567890,"type":"supergroup"} — chat ID grup selalu negatif dan grup super diawali -100. Salin utuh termasuk tanda minusnya.',
      'Peringatan masuk ke grup berarti semua anggota grup membacanya. Untuk peringatan pribadi, chat ID pribadi lebih tepat.',
    ]],
    ['Mengisi dan mengetesnya di kartu ini', 'ol', [
      'Isi token bot + chat ID di kartu Peringatan Telegram, nyalakan saklarnya, simpan.',
      'Ketuk Tes Telegram sampai pesan tes masuk ke chat tujuan. Belum masuk? Baca pesan errornya di bawah.',
    ]],
    ['Ambang dan cooldown anti banjir', 'p', 'Baterai dan penyimpanan diperingatkan saat menyebrangi ambang yang kamu atur, bukan setiap menit selama masih rendah/penuh. Kejadian yang sama juga ditahan cooldown pilihanmu, jadi proses yang berhenti berulang tidak membanjiri chat.'],
    ['Token tidak pernah ditampilkan lagi', 'ul', [
      'Sesudah disimpan, token bot dan chat ID tidak dikembalikan ke halaman ini — kolom kosong saat menyimpan berarti memakai nilai tersimpan.',
      'Tes gagal 401: token bot salah. Chat tidak ditemukan: chat ID salah atau bot belum diajak bicara. 403: bot diblokir atau dikeluarkan dari grup.',
      'Hapus Token/Chat ID Tersimpan mematikan nilainya; sesudah itu peringatan berhenti sampai diisi lagi.',
    ]],
  ] },
};
function guideBtn(topic) {
  const t = GUIDE_TOPICS[topic] ? GUIDE_TOPICS[topic].title : topic;
  return `<button type="button" class="btn small guide-btn" data-guide="${esc(topic)}" aria-haspopup="dialog" aria-label="Panduan: ${esc(t)}" title="Panduan: ${esc(t)}">${faIcon('circle-question', 'ic ic-inline')}</button>`;
}
// Tombol statis di HTML: ikon ? saja tanpa teks (v0.26.3), jadi nama
// topiknya wajib ada di aria-label + title tooltip untuk semua tombol.
document.querySelectorAll('[data-guide]').forEach((b) => {
  const g = GUIDE_TOPICS[b.dataset.guide];
  if (g) { b.setAttribute('aria-label', 'Panduan: ' + g.title); b.setAttribute('title', 'Panduan: ' + g.title); }
});
let guideOpener = null;
let guideHelpKeyword = '';
function openGuide(topic, opener) {
  const g = GUIDE_TOPICS[topic];
  const dlg = $('guideDialog');
  if (!g || !dlg) return;
  guideOpener = opener || null;
  guideHelpKeyword = g.help || '';
  $('guideTitle').textContent = 'Panduan: ' + g.title;
  $('guideBody').innerHTML = g.sections.map(([judul, jenis, isi]) => {
    if (jenis === 'p') return `<h4>${esc(judul)}</h4><p>${esc(isi)}</p>`;
    const tag = jenis === 'ol' ? 'ol' : 'ul';
    return `<h4>${esc(judul)}</h4><${tag}>${isi.map((x) => `<li>${esc(x)}</li>`).join('')}</${tag}>`;
  }).join('');
  $('guideHelpBtn').classList.toggle('hidden', !guideHelpKeyword);
  if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
  else dlg.setAttribute('open', '');
  $('guideClose').focus();
}
function returnGuideFocus() {
  if (guideOpener && document.contains(guideOpener)) guideOpener.focus();
  guideOpener = null;
}
function closeGuide() {
  const dlg = $('guideDialog');
  if (dlg && typeof dlg.close === 'function' && dlg.open) dlg.close(); // event close mengembalikan fokus
  else if (dlg) { dlg.removeAttribute('open'); returnGuideFocus(); } // fallback tanpa <dialog>: tidak ada event close
}
document.addEventListener('click', (e) => {
  const b = e.target.closest ? e.target.closest('[data-guide]') : null;
  if (b) openGuide(b.dataset.guide, b);
});
$('guideClose').onclick = closeGuide;
$('guideDialog').addEventListener('click', (e) => {
  const dlg = $('guideDialog');
  const r = dlg.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeGuide();
});
$('guideDialog').addEventListener('close', returnGuideFocus);
$('guideHelpBtn').onclick = () => {
  closeGuide();
  // Bersihkan filter Bantuan dulu: bagian tujuan bisa sedang
  // disembunyikan kata kunci pencarian, lompatan akan mendarat
  // di elemen hidden dan terlihat tidak terjadi apa-apa.
  if ($('helpSearch').value) {
    $('helpSearch').value = '';
    $('helpSearch').dispatchEvent(new Event('input'));
  }
  showView('bantuan');
  const sec = [...document.querySelectorAll('#tab-bantuan [data-help]')]
    .find((x) => x.querySelector('summary') && x.querySelector('summary').textContent.includes(guideHelpKeyword));
  if (sec) { sec.classList.remove('hidden'); sec.open = true; setTimeout(() => sec.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }
};

// ---------- Dashboard ----------
// Kelas ambang meter: '' (biru informasi) | 'warn' (amber) | 'hot' (merah).
// Normal: warn >= 70%, hot >= 90%. Terbalik (baterai — yang bahaya justru
// sisa kecil): warn <= 40%, hot <= 20%.
function meterTone(pct, invert) {
  if (invert) return pct <= 20 ? 'hot' : pct <= 40 ? 'warn' : '';
  return pct >= 90 ? 'hot' : pct >= 70 ? 'warn' : '';
}
function statCard(title, big, sub, wide, icon, opts = {}) {
  const m = /^(\d{1,3})%$/.exec(String(big));
  const pct = m ? Math.min(100, Number(m[1])) : null;
  const bar = m ? `<div class="meter"><div class="meter-fill ${meterTone(pct, opts.invert)}" style="width:${pct}%"></div></div>` : '';
  const ic = icon ? faIcon(icon, 'ic ic-inline') + ' ' : '';
  const dot = opts.dot ? '<span class="live-dot" title="Status terakhir berhasil dimuat"></span>' : '';
  return `<div class="card stat${wide ? ' wide' : ''}"><div class="muted">${dot}${ic}${esc(title)}</div><div class="big">${esc(big)}</div>${bar}<div class="muted">${esc(sub || '')}</div></div>`;
}
// Skeleton kartu status selama /api/status pertama masih dalam perjalanan —
// diganti data asli begitu jawaban pertama tiba (atau tetap bila gagal).
let statusLoadedOnce = false;
let lastStatusAt = 0;
let lastStatusCardsHtml = null;
// Jeda Live + indikator koneksi (v0.46.0): jeda menghentikan polling
// status/riwayat Dashboard (angka yang tampil jadi basi dan badge
// mengatakannya), badge ONLINE/OFFLINE mengikuti hasil poll terakhir
// + event online/offline browser, terakhir sinkron = poll sukses
// terakhir. Lanjutkan langsung menyegarkan.
let livePaused = false;
let liveOnline = true;
let lastSyncAt = 0;
function renderLive() {
  const badge = $('liveBadge');
  const sync = $('liveSync');
  const btn = $('livePauseBtn');
  if (!badge || !sync || !btn) return;
  const state = livePaused
    ? (liveOnline ? 'JEDA' : 'JEDA·OFFLINE')
    : (liveOnline ? 'ONLINE' : 'OFFLINE');
  badge.textContent = state;
  badge.className = 'badge ' + (livePaused ? 'live-paused' : liveOnline ? 'online' : 'error')
    + (livePaused && !liveOnline ? ' live-offline' : '');
  sync.textContent = 'Terakhir sinkron: ' + (lastSyncAt
    ? new Date(lastSyncAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '—');
  btn.innerHTML = livePaused
    ? faIcon('play', 'ic ic-inline') + ' Lanjutkan Live'
    : faIcon('pause', 'ic ic-inline') + ' Jeda Live';
  btn.setAttribute('aria-pressed', livePaused ? 'true' : 'false');
}
if ($('livePauseBtn')) $('livePauseBtn').onclick = () => {
  livePaused = !livePaused;
  renderLive();
  if (!livePaused) { loadStatus(true); loadHistory(true); }
};
window.addEventListener('online', () => { liveOnline = true; renderLive(); if (!livePaused) loadStatus(true); });
window.addEventListener('offline', () => { liveOnline = false; renderLive(); });
function renderStatusSkeleton() {
  lastStatusCardsHtml = null;
  const one = (wide) => `<div class="card stat${wide ? ' wide' : ''}" aria-hidden="true"><div class="skel-line" style="width:38%"></div><div class="skel-line skel-big"></div><div class="skel-line" style="width:82%"></div></div>`;
  $('statusCards').innerHTML = [one(true), one(true), one(false), one(false), one(false), one(false), one(true)].join('');
}
const BATTERY_STATUS_LABEL = {
  CHARGING: 'Mengisi daya',
  DISCHARGING: 'Tidak mengisi',
  FULL: 'Penuh',
  NOT_CHARGING: 'Tidak mengisi',
  UNKNOWN: 'Status tidak diketahui',
};
function batteryStatusLabel(status) {
  return BATTERY_STATUS_LABEL[String(status || '').trim().toUpperCase()] || 'Status tidak diketahui';
}
function devicePlatformLabel(platform, arch) {
  const platformLabel = { linux: 'Linux', android: 'Android', darwin: 'macOS', win32: 'Windows' }[String(platform || '').toLowerCase()];
  const archLabel = { arm64: 'ARM64', aarch64: 'ARM64', arm: 'ARM', x64: 'x86-64', ia32: 'x86' }[String(arch || '').toLowerCase()];
  return [platformLabel, archLabel].filter(Boolean).join(' · ');
}
function networkInterfaceLabel(name) {
  const n = String(name || '').toLowerCase();
  if (n.startsWith('wlan')) return 'WiFi';
  if (/^(rmnet|ccmni)/.test(n)) return 'Data seluler';
  if (n.startsWith('eth')) return 'Ethernet';
  if (/^(tun|tap|wg|vpn)/.test(n)) return 'VPN';
  return 'Jaringan';
}
// Poller hemat (v0.42.0): tab tersembunyi tidak mem-poll, dan poll
// yang masih terbang tidak ditumpuk poll berikutnya (koneksi tunnel
// lambat membuat permintaan 5 detik saling menumpuk). Muat awal/
// manual memakai force=true supaya tetap jalan walau tab belum fokus.
// View selain Dashboard juga tidak mem-poll: kartu status + widget
// hanya tampil di Dashboard, dan showView('dashboard') menyegarkan
// lagi bila data sudah basi (refreshDashboardIfStale).
let statusInFlight = false;
async function loadStatus(force) {
  if (livePaused && !force) return;
  if (statusInFlight || (!force && document.hidden)) return;
  if (!force && currentView !== 'dashboard') return;
  statusInFlight = true;
  try {
    const s = await api('/api/status');
    const dev = s.device || {};
    const devText = dev.model ? ` · ${dev.model}${dev.androidVersion ? ' · Android ' + dev.androidVersion : ''}` : '';
    const ifs = [...((s.network && s.network.interfaces) || [])].sort((a, b) => {
      const prio = (n) => n.startsWith('wlan') ? 0 : /^(rmnet|ccmni|eth)/.test(n) ? 1 : /^(tun|tap|wg|vpn)/.test(n) ? 9 : 5;
      return prio(a.name) - prio(b.name);
    });
    const wifi = s.network && s.network.wifi;
    const wifiOn = wifi && (wifi.ssid || wifi.ip);
    const netBig = ifs.length ? ifs[0].address : (wifi && wifi.ip) || '—';
    const netSub = [
      ...ifs
        .filter((i) => !(wifiOn && wifi.ip && i.address === wifi.ip && String(i.name).startsWith('wlan')))
        .map((i) => `${networkInterfaceLabel(i.name)}: ${i.address}`),
      wifiOn ? `WiFi: ${wifi.ssid || ''}${wifi.ip ? ' · ' + wifi.ip : ''}` : 'WiFi: tidak terhubung',
    ].filter(Boolean).join(' · ') || 'Tidak tersedia di perangkat ini';
    const cards = [
      statCard('Perangkat', s.hostname, `${devicePlatformLabel(s.platform, s.arch)} · Node ${s.nodeVersion}${devText}`, true, 'gauge-high', { dot: true }),
      statCard('Jaringan', netBig, netSub, true, 'wifi'),
      statCard('CPU', s.cpu.usagePercent != null ? s.cpu.usagePercent + '%' : (s.cpu.loadavg[0] ?? 0).toFixed(2) + ' beban', `${s.cpu.count} inti · beban ${(s.cpu.loadavg[0] ?? 0).toFixed(2)}${s.cpu.model ? ' · ' + s.cpu.model : ''}`, false, 'microchip'),
      statCard('RAM', s.memory.usedPercent + '%', `${fmtBytes(s.memory.used)} / ${fmtBytes(s.memory.total)}`, false, 'memory'),
      statCard('Penyimpanan', s.disk ? s.disk.usedPercent + '%' : '—', s.disk ? `${fmtBytes(s.disk.used)} / ${fmtBytes(s.disk.total)}` : 'Tidak tersedia', false, 'hard-drive'),
      statCard('Baterai', s.battery && s.battery.available ? (s.battery.percentage + '%') : '—', s.battery && s.battery.available ? `${batteryStatusLabel(s.battery.status)}${s.battery.temperature != null ? ' · ' + s.battery.temperature + '°C' : ''}` : (s.battery && s.battery.reason === 'termux-api-not-installed' ? 'Termux:API belum terpasang' : 'Tidak tersedia di perangkat ini'), false, 'battery-three-quarters', { invert: true }),
      statCard('Waktu aktif', fmtUptime(s.uptimeSeconds), `KeiNode berjalan ${fmtUptime(s.processUptimeSeconds)}`, true, 'clock'),
    ];
    lastStatusAt = Date.now();
    lastSyncAt = lastStatusAt; liveOnline = true; renderLive();
    pushSpark('cpu', s.cpu.usagePercent); pushSpark('ram', s.memory.usedPercent);
    const cardsEl = $('statusCards');
    const cardsHtml = cards.join('');
    // Poll 5 detik tidak membangun ulang 7 kartu bila HTML-nya sama
    // persis (nilai stabil); yang berubah tetap ditulis seketika.
    if (lastStatusCardsHtml !== cardsHtml) {
      lastStatusCardsHtml = cardsHtml;
      cardsEl.innerHTML = cardsHtml;
    }
    // Widget Dashboard membaca status yang sama (v0.44.0) — tanpa
    // permintaan tambahan; yang tidak tersedia tampil —.
    widgetData.status = s;
    widgetData.net = {
      big: netBig,
      sub: wifiOn ? (wifi.ssid || 'WiFi') : (ifs.length ? networkInterfaceLabel(ifs[0].name) : 'Tidak terhubung'),
    };
    updateWidgetBodies('status');
    if (!statusLoadedOnce) {
      // Stagger masuk hanya untuk render pertama; polling berikutnya diam.
      statusLoadedOnce = true;
      cardsEl.classList.add('stagger');
      setTimeout(() => cardsEl.classList.remove('stagger'), 800);
    }
  } catch (e) {
    // Polling gagal (sesi habis dsb): titik status di kartu Host memerah.
    // Cache HTML dibuang supaya sukses berikutnya (walau nilainya
    // sama) membangun ulang kartu dan titik merahnya hilang.
    lastStatusCardsHtml = null;
    liveOnline = false; renderLive();
    const dot = document.querySelector('.live-dot');
    if (dot) dot.classList.add('off');
  } finally { statusInFlight = false; }
}

// ---------- Riwayat / grafik (sparkline SVG, vanilla) ----------
// Elemen grafik statis di index.html: cache per id supaya tick
// riwayat 30 detik tidak getElementById 12x untuk 3 grafik.
const sparkEls = {};
function sparkEl(id) { return sparkEls[id] || (sparkEls[id] = $(id)); }
function drawSpark(svgId, metaId, points, key) {
  const svg = sparkEl(svgId);
  const meta = sparkEl(metaId);
  const startEl = sparkEl(svgId + 'Start');
  const endEl = sparkEl(svgId + 'End');
  const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  const setSvg = (html) => { if (svg._sparkHtml !== html) { svg._sparkHtml = html; svg.innerHTML = html; } };
  const fmtClock = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const vals = points.filter((pt) => pt[key] != null);
  // Skala TETAP 0-100% (v0.38.0): skala otomatis lama membuat CPU
  // 50-51% terlihat datar menempel bawah tanpa konteks. Garis grid
  // 0/50/100 berlabel + sumbu waktu di bawah grafik.
  const W = 300, H = 72, PADL = 30, PADR = 6, PADT = 8, PADB = 10;
  const yFor = (v) => H - PADB - (Math.min(100, Math.max(0, v)) / 100) * (H - PADT - PADB);
  const grid = [0, 50, 100].map((v) => {
    const y = yFor(v).toFixed(1);
    return `<line x1="${PADL}" y1="${y}" x2="${W - PADR}" y2="${y}" style="stroke:var(--dashed)" stroke-width="1" stroke-dasharray="3 3"/>`
      + `<text x="${PADL - 4}" y="${Number(y) + 3}" text-anchor="end">${v}%</text>`;
  }).join('');
  if (vals.length < 2) {
    setSvg(grid);
    setText(meta, 'Belum ada data');
    setText(startEl, '—');
    setText(endEl, '—');
    return;
  }
  const t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
  // Pecah jadi segmen per rangkaian nilai non-null (null = celah
  // sampel tidak terbaca, bukan garis karangan dan bukan nol).
  const segs = [];
  let cur = [];
  let gaps = 0;
  for (const pt of points) {
    if (pt[key] == null) { gaps++; if (cur.length) segs.push(cur); cur = []; continue; }
    const x = PADL + ((pt.t - t0) / Math.max(1, t1 - t0)) * (W - PADL - PADR);
    cur.push(x.toFixed(1) + ',' + yFor(pt[key]).toFixed(1));
  }
  if (cur.length) segs.push(cur);
  setSvg(grid + segs.filter((seg) => seg.length > 1)
    .map((seg) => `<polyline points="${seg.join(' ')}" fill="none" style="stroke:var(--focus)" stroke-width="2" stroke-linejoin="round"/>`).join(''));
  const nums = vals.map((pt) => pt[key]);
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const last = nums[nums.length - 1];
  setText(meta, `Terendah ${min}% · Tertinggi ${max}% · Terakhir ${last}%`
    + (gaps ? ` · ${gaps} sampel tidak terbaca (celah garis)` : ''));
  setText(startEl, fmtClock(t0));
  setText(endEl, fmtClock(t1));
}
let historyInFlight = false;
let lastHistoryAt = 0;
async function loadHistory(force) {
  if (livePaused && !force) return;
  if (historyInFlight || (!force && document.hidden)) return;
  if (!force && currentView !== 'dashboard') return;
  historyInFlight = true;
  try {
    // Server memotong ?since= (v0.47.1): hanya 1 jam terakhir yang
    // dikirim, bukan 24 jam titik. Filter klien tetap sebagai jaga.
    const d = await api('/api/history?since=' + (Date.now() - 60 * 60 * 1000));
    lastHistoryAt = Date.now();
    const cutoff = Date.now() - 60 * 60 * 1000;
    const pts = (d.points || []).filter((pt) => pt.t >= cutoff);
    drawSpark('histCpu', 'histCpuMeta', pts, 'cpuUsage');
    drawSpark('histRam', 'histRamMeta', pts, 'ramPercent');
    drawSpark('histBatt', 'histBattMeta', pts, 'batteryPercent');
  } catch (e) { /* sesi habis dsb — abaikan */ }
  finally { historyInFlight = false; }
}
// Kembali ke Dashboard/tab terlihat sesudah polling berhenti
// (view lain/tab tersembunyi): segarkan hanya yang sudah melewati
// irama poll-nya, supaya bolak-balik view tidak menambah request.
function refreshDashboardIfStale() {
  if (livePaused || document.hidden || currentView !== 'dashboard' || !hasPerm('dashboard')) return;
  const now = Date.now();
  if (now - lastStatusAt >= 5000) loadStatus();
  if (now - lastHistoryAt >= 30000) loadHistory();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  updateGlassClock();
  updateWidgetBodies();
  refreshDashboardIfStale();
});


// ---------- Speed test + riwayat jaringan (v0.31.0, khusus pemilik) ----------
// Satu jalan memakai sekitar 15 MB kuota (unduh 10 MB + unggah 5 MB
// ke speed.cloudflare.com) — peringatan itu tertulis permanen di
// kartu, bukan hanya toast sesudah terlanjur jalan.
let speedRunning = false;
function fmtMbps(v) { return v == null ? '—' : (Math.round(v * 10) / 10) + ' Mbps'; }
function renderSpeedtest(d) {
  widgetData.speed = d; updateWidgetBodies('speed');
  const history = d.history || [];
  const last = history[history.length - 1];
  $('speedScheduleSel').value = d.schedule || 'off';
  if (!last) {
    $('speedLatest').innerHTML = '<p class="muted">Belum pernah dijalankan. Ketuk Jalankan Speed Test untuk pengukuran pertama.</p>';
  } else if (!last.ok) {
    $('speedLatest').innerHTML = `<p><span class="badge error">Gagal</span> <span class="muted">${esc(new Date(last.t).toLocaleString('id-ID'))} · ${last.trigger === 'schedule' ? 'terjadwal' : 'manual'}</span></p>`
      + `<p class="muted">${esc(last.error || 'Speed test gagal')}${last.pingMs != null ? ` Ping terakhir terbaca ${esc(last.pingMs)} ms.` : ''}</p>`;
  } else {
    $('speedLatest').innerHTML = `<div class="row"><strong>Ping ${esc(last.pingMs)} ms</strong><strong>Unduh ${esc(fmtMbps(last.downloadMbps))}</strong><strong>Unggah ${esc(fmtMbps(last.uploadMbps))}</strong></div>`
      + `<p class="muted">Terakhir ${esc(new Date(last.t).toLocaleString('id-ID'))} · ${last.trigger === 'schedule' ? 'terjadwal' : 'manual'} · data terpakai ${esc(fmtBytes((last.downBytes || 0) + (last.upBytes || 0)))}</p>`;
  }
  // Grafik dua garis (unduh kuning/focus, unggah pink/active) dari
  // entri yang berhasil; entri gagal dilewati, bukan digambar nol.
  const okPts = history.filter((e) => e.ok && e.downloadMbps != null);
  const svg = $('speedChart');
  if (okPts.length < 2) {
    svg.innerHTML = '';
    $('speedChartMeta').textContent = okPts.length ? 'Satu hasil — grafik butuh minimal dua' : 'Belum ada data';
  } else {
    const W = 300, H = 60, PAD = 5;
    const max = Math.max(...okPts.flatMap((e) => [e.downloadMbps || 0, e.uploadMbps || 0]), 1);
    const t0 = okPts[0].t, t1 = okPts[okPts.length - 1].t || t0 + 1;
    const line = (key, color) => {
      const pts = okPts.filter((e) => e[key] != null).map((e) => {
        const x = PAD + ((e.t - t0) / Math.max(1, t1 - t0)) * (W - 2 * PAD);
        const y = H - PAD - (e[key] / max) * (H - 2 * PAD);
        return x.toFixed(1) + ',' + y.toFixed(1);
      });
      return pts.length > 1 ? `<polyline points="${pts.join(' ')}" fill="none" style="stroke:${color}" stroke-width="2" stroke-linejoin="round"/>` : '';
    };
    svg.innerHTML = line('downloadMbps', 'var(--focus)') + line('uploadMbps', 'var(--active)');
    $('speedChartMeta').textContent = `${okPts.length} hasil · tertinggi ${fmtMbps(max)}`;
  }
  $('speedHistory').innerHTML = history.slice(-8).reverse().map((e) => e.ok
    ? `<div class="row"><span>${esc(new Date(e.t).toLocaleString('id-ID'))}</span><span class="muted">${e.trigger === 'schedule' ? 'terjadwal' : 'manual'}</span><strong>${esc(fmtMbps(e.downloadMbps))} ↓ · ${esc(fmtMbps(e.uploadMbps))} ↑ · ${esc(e.pingMs)} ms</strong></div>`
    : `<div class="row"><span>${esc(new Date(e.t).toLocaleString('id-ID'))}</span><span class="badge error">Gagal</span><span class="muted">${esc(e.error || '')}</span></div>`
  ).join('');
  $('speedClearBtn').disabled = !history.length;
}
async function loadSpeedtest() {
  if (!isOwner()) return;
  try { renderSpeedtest(await api('/api/speedtest')); } catch { /* dicoba lagi saat Dashboard dibuka */ }
}
$('speedRunBtn').onclick = async () => {
  if (speedRunning) return;
  speedRunning = true;
  $('speedRunBtn').disabled = true;
  $('speedMsg').textContent = 'Mengukur ping, unduh 10 MB, lalu unggah 5 MB — jangan tutup halaman ini…';
  try {
    const d = await api('/api/speedtest/run', { method: 'POST', body: '{}' });
    renderSpeedtest(d);
    $('speedMsg').textContent = d.entry && d.entry.ok
      ? `Selesai: unduh ${fmtMbps(d.entry.downloadMbps)}, unggah ${fmtMbps(d.entry.uploadMbps)}, ping ${d.entry.pingMs} ms.`
      : 'Gagal: ' + ((d.entry && d.entry.error) || 'tidak diketahui');
    if (d.entry && d.entry.ok) toast('Speed test selesai', 'success');
  } catch (e) { $('speedMsg').textContent = e.message; toast(e.message, 'error'); }
  finally { speedRunning = false; $('speedRunBtn').disabled = false; }
};
$('speedScheduleSel').onchange = async () => {
  const v = $('speedScheduleSel').value;
  if (v !== 'off' && !confirm(`Jalankan speed test otomatis tiap ${v.replace('h', ' jam')}? Tiap jalan memakai sekitar 15 MB kuota data, termasuk di data seluler.`)) {
    loadSpeedtest(); // kembalikan pilihan ke keadaan tersimpan
    return;
  }
  try {
    renderSpeedtest(await api('/api/speedtest/schedule', { method: 'POST', body: JSON.stringify({ schedule: v }) }));
    toast(v === 'off' ? 'Jadwal speed test dimatikan' : 'Jadwal speed test disimpan', 'success');
  } catch (e) { toast(e.message, 'error'); loadSpeedtest(); }
};
$('speedClearBtn').onclick = async () => {
  if (!confirm('Hapus seluruh riwayat speed test? Hasil pengukuran tidak dapat dikembalikan.')) return;
  try { await api('/api/speedtest/history', { method: 'DELETE' }); loadSpeedtest(); toast('Riwayat speed test dihapus', 'success'); }
  catch (e) { toast(e.message, 'error'); }
};

// ---------- Plugin (v0.31.0, khusus pemilik) ----------
// Kartu/menu plugin dirender sebagai TEKS yang di-escape — plugin
// tidak pernah menyuntikkan HTML/JS ke panel lewat API resmi. (Kode
// plugin sendiri tetap berjalan seproses dengan hak panel; itu
// peringatan trust di kartu Pengaturan, bukan sesuatu yang bisa
// diselesaikan escaping.)
async function loadPluginCards() {
  if (!isOwner()) return;
  try {
    const d = await api('/api/plugins/cards');
    const cards = d.cards || [];
    const menu = d.menu || [];
    $('pluginCard').classList.toggle('hidden', !cards.length && !menu.length);
    $('pluginCards').innerHTML = cards.map((c) => `
      <div class="plugin-card-item">
        <h4>${esc(c.title)} <span class="badge">${esc(c.pluginName)}</span></h4>
        <p class="${c.error ? 'error' : 'muted'}">${esc(c.error || c.body || '')}</p>
      </div>`).join('');
    $('pluginMenu').innerHTML = menu.map((m) =>
      `<button class="btn small" data-plugin-menu="${esc(m.pluginId)}" data-plugin-path="${esc(m.path)}">${esc(m.label)}</button>`).join('');
    $('pluginMenu').querySelectorAll('[data-plugin-menu]').forEach((b) => b.onclick = async () => {
      $('pluginMenuOut').textContent = 'Memanggil rute plugin…';
      try {
        const r = await api(`/api/plugins/${encodeURIComponent(b.dataset.pluginMenu)}/${b.dataset.pluginPath.split('/').map(encodeURIComponent).join('/')}`);
        $('pluginMenuOut').textContent = typeof r.text === 'string' ? r.text : JSON.stringify(r);
      } catch (e) { $('pluginMenuOut').textContent = e.message; }
    });
  } catch { /* plugin mati semua / sesi habis — kartu tetap tersembunyi */ }
}
const PLUGIN_STATUS_LABEL = { active: 'Aktif', disabled: 'Mati', error: 'Error', invalid: 'Tidak valid' };
function renderPlugins(d) {
  const plugins = d.plugins || [];
  $('pluginList').innerHTML = plugins.map((pl) => `
    <div class="plugin-row">
      <h4>${esc(pl.name)} <span class="badge ${pl.status === 'active' ? 'ok' : pl.status === 'error' || pl.status === 'invalid' ? 'error' : 'planned'}">${esc(PLUGIN_STATUS_LABEL[pl.status] || pl.status)}</span>
      ${pl.version ? `<span class="muted">v${esc(pl.version)}</span>` : ''} <span class="muted">data/plugins/${esc(pl.id)}/</span></h4>
      ${pl.description ? `<p class="muted">${esc(pl.description)}</p>` : ''}
      <p class="muted">Izin API resmi: ${pl.permissions.length ? pl.permissions.map((x) => `<span class="badge">${esc(x)}</span>`).join(' ') : 'tidak ada'}${pl.status === 'active' ? ` · ${pl.cards} kartu · ${pl.menu.length} menu · ${pl.routes.length} rute` : ''}</p>
      ${pl.error ? `<p class="error">${esc(pl.error)}</p>` : ''}
      <div class="row">
        ${pl.status === 'invalid'
          ? '<span class="muted">Perbaiki folder/manifest-nya lewat Terminal, lalu Pindai Ulang.</span>'
          : `<button class="btn small ${pl.enabled ? '' : 'yellow'}" data-plugin-toggle="${esc(pl.id)}" data-plugin-enabled="${pl.enabled ? '1' : '0'}">${pl.enabled ? 'Nonaktifkan' : 'Aktifkan'}</button>`}
      </div>
      ${pl.logs && pl.logs.length ? `<details><summary>Log plugin (${pl.logs.length})</summary><pre class="plugin-log">${esc(pl.logs.join('\n'))}</pre></details>` : ''}
    </div>`).join('') || emptyState('code', 'Belum ada plugin di data/plugins/. Salin folder plugin lewat Terminal, lalu Pindai Ulang.');
  $('pluginList').querySelectorAll('[data-plugin-toggle]').forEach((b) => b.onclick = async () => {
    const enable = b.dataset.pluginEnabled !== '1';
    if (enable && !confirm('Aktifkan plugin ini? Kodenya akan berjalan di dalam KeiNode dengan hak panel itu sendiri — ini bukan sandbox. Aktifkan hanya bila kamu sudah membaca dan mempercayai kodenya.')) return;
    b.disabled = true;
    try {
      await api(`/api/plugins/${encodeURIComponent(b.dataset.pluginToggle)}/enable`, { method: 'POST', body: JSON.stringify({ enabled: enable }) });
      toast(enable ? 'Plugin diaktifkan' : 'Plugin dinonaktifkan', 'success');
      loadPlugins(); loadPluginCards();
    } catch (e) { toast(e.message, 'error'); b.disabled = false; }
  });
}
async function loadPlugins() {
  try { renderPlugins(await api('/api/plugins')); } catch { /* dicoba lagi saat Pengaturan dibuka */ }
}
$('pluginRescanBtn').onclick = async () => {
  $('pluginRescanBtn').disabled = true;
  try {
    renderPlugins(await api('/api/plugins/rescan', { method: 'POST', body: '{}' }));
    $('pluginMsg').textContent = 'Folder data/plugins/ dipindai ulang; plugin yang aktif dimuat ulang dari disk.';
    loadPluginCards();
  } catch (e) { toast(e.message, 'error'); }
  finally { $('pluginRescanBtn').disabled = false; }
};

// ---------- Wake Lock & Mode LAN (Aksi Cepat) ----------
async function loadWakelock() {
  try {
    const d = await api('/api/system/wakelock');
    $('wlState').textContent = `Status: ${{ locked: 'Aktif', unlocked: 'Mati', unknown: 'Belum diketahui' }[d.state] || 'Belum diketahui'}`;
    // Pola toggle yang sama dengan Mode LAN: aktif = pink (.active).
    $('wlLock').classList.toggle('active', d.state === 'locked');
    $('wlUnlock').classList.toggle('active', d.state === 'unlocked');
  } catch { /* abaikan */ }
}
async function wakelockAction(action) {
  try {
    const d = await api('/api/system/wakelock', { method: 'POST', body: JSON.stringify({ action }) });
    if (d.ok === false) { toast('Wake Lock gagal: ' + (d.error === 'termux-api-not-available' ? 'Termux:API tidak tersedia di perangkat ini — pasang aplikasi Termux:API dulu' : 'perintah tidak berhasil dijalankan — periksa aplikasi Termux:API lalu coba lagi'), 'error'); return; }
    loadWakelock();
  } catch (e) { toast(e.message, 'error'); }
}
$('wlLock').onclick = () => wakelockAction('acquire');
$('wlUnlock').onclick = () => wakelockAction('release');

let lanCurrent = false;
function renderLan(d) {
  lanCurrent = !!d.lanMode;
  for (const id of ['lanToggle', 'setLanToggle']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = 'Mode LAN: ' + (d.lanMode ? 'Aktif' : 'Mati');
    el.classList.toggle('active', !!d.lanMode);
  }
  for (const id of ['lanState', 'setLanState']) {
    const el = $(id);
    if (el) el.textContent = `Mendengarkan di ${d.effectiveHost}${d.restartRequired ? ' — jalankan ulang KeiNode untuk menerapkan perubahan' : ''}`;
  }
  // Alamat akses perangkat lain — ditampilkan HANYA saat server benar-benar
  // sudah bind LAN (lanUrl dari server), lengkap dengan tombol salin.
  const show = !!d.lanUrl;
  for (const [box, url] of [['lanUrlBox', 'lanUrl'], ['setLanUrlBox', 'setLanUrl']]) {
    const b = $(box);
    if (!b) continue;
    b.classList.toggle('hidden', !show);
    if (show) $(url).textContent = d.lanUrl;
  }
}
async function copyLanUrl() {
  const url = $('lanUrl').textContent;
  if (!url) return;
  await copyWithToast(url, 'Alamat LAN tersalin');
}
$('lanCopy').onclick = (e) => copyLanUrl(e.currentTarget);
$('setLanCopy').onclick = (e) => copyLanUrl(e.currentTarget);
async function loadLan() {
  try { renderLan(await api('/api/system/lan')); } catch { /* abaikan */ }
}
$('lanToggle').onclick = async () => {
  try { renderLan(await api('/api/system/lan', { method: 'POST', body: JSON.stringify({ lanMode: !lanCurrent }) })); }
  catch (e) { toast(e.message, 'error'); }
};

// ---------- Papan Tempel ----------
async function loadNotes() {
  try {
    const notes = await api('/api/notes');
    widgetData.notes = notes; updateWidgetBodies('notes');
    $('notesList').innerHTML = notes.map((n) => `
      <div class="note-item">
        <div class="note-text">${esc(n.text)}</div>
        <div class="row note-actions">
          <span class="muted">${esc(new Date(n.createdAt).toLocaleString('id-ID'))}</span>
          <button class="btn small" data-note="copy" data-id="${esc(n.id)}">${faIcon('copy', 'ic ic-inline')} Salin</button>
          <button class="btn small danger" data-note="del" data-id="${esc(n.id)}">${faIcon('trash', 'ic ic-inline')} Hapus</button>
        </div>
      </div>`).join('') || emptyState('note-sticky', 'Belum ada catatan. Tulis catatan pertama lewat kolom di atas.');
    $('notesList').querySelectorAll('[data-note]').forEach((b) => b.onclick = async () => {
      const note = notes.find((x) => x.id === b.dataset.id);
      if (b.dataset.note === 'copy' && note) {
        if (await copyText(note.text)) { b.innerHTML = faIcon('check', 'ic ic-inline') + ' Tersalin'; setTimeout(() => { b.innerHTML = faIcon('copy', 'ic ic-inline') + ' Salin'; }, 1500); }
        else prompt('Salin otomatis gagal — salin teks ini manual:', note.text);
      }
      if (b.dataset.note === 'del' && confirm('Hapus catatan ini? Catatan tidak dapat dikembalikan.')) {
        try { await api('/api/notes/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' }); } catch (e) { toast(e.message, 'error'); }
        loadNotes();
      }
    });
  } catch { /* abaikan */ }
}
$('noteAdd').onclick = async () => {
  if ($('noteAdd').disabled) return;
  const text = $('noteText').value;
  if (!text.trim()) { $('noteMsg').textContent = 'Teks masih kosong.'; $('noteMsg').className = 'error'; return; }
  $('noteAdd').disabled = true;
  try {
    await api('/api/notes', { method: 'POST', body: JSON.stringify({ text }) });
    $('noteText').value = ''; $('noteMsg').textContent = 'Tersimpan.'; $('noteMsg').className = '';
    loadNotes();
  } catch (e) { $('noteMsg').textContent = e.message; $('noteMsg').className = 'error'; }
  finally { $('noteAdd').disabled = false; }
};

// ---------- Berkas ----------
// Satu renderer baris dipakai daftar folder biasa DAN hasil pencarian,
// supaya aksi (edit/unduh/zip/hapus + klik nama) konsisten di keduanya.
// Hasil pencarian tidak punya field `name` terpisah — tampilkan path penuhnya.
// Pratinjau gambar/PDF di Berkas (v0.18.0). Gambar dirender lewat tag
// <img> (script di dalam SVG tidak jalan di konteks img) dan PDF lewat
// iframe penampil bawaan browser; keduanya dari endpoint inline yang
// wajib login dan terkurung jail. Batas ukuran sama dengan server.
const FILE_PREVIEW_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
const FILE_PREVIEW_IMAGE_MAX = 10 * 1024 * 1024;
const FILE_PREVIEW_PDF_MAX = 25 * 1024 * 1024;
function filePreviewKind(p) {
  const ext = String(p || '').split('.').pop().toLowerCase();
  if (FILE_PREVIEW_IMAGE_EXTS.includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  return null;
}
function openFilePreview(p, size, root) {
  const previewRoot = root || filesRoot;
  const kind = filePreviewKind(p);
  if (!kind) return;
  const cap = kind === 'pdf' ? FILE_PREVIEW_PDF_MAX : FILE_PREVIEW_IMAGE_MAX;
  if (size != null && Number(size) > cap) {
    toast(kind === 'pdf' ? 'PDF terlalu besar untuk pratinjau (maksimal 25 MB) — unduh saja' : 'Gambar terlalu besar untuk pratinjau (maksimal 10 MB) — unduh saja', 'error');
    return;
  }
  const src = withFilesRoot('/api/files/preview?path=' + encodeURIComponent(p), previewRoot);
  $('filePreviewName').textContent = p;
  $('filePreviewMeta').textContent = size != null ? fmtBytes(Number(size)) : '';
  $('filePreviewDownload').href = withFilesRoot('/api/files/download?path=' + encodeURIComponent(p), previewRoot);
  const img = $('filePreviewImage');
  const pdf = $('filePreviewPdf');
  img.classList.toggle('hidden', kind !== 'image');
  pdf.classList.toggle('hidden', kind !== 'pdf');
  if (kind === 'image') {
    pdf.src = '';
    img.onload = () => {
      if (img.naturalWidth) $('filePreviewMeta').textContent = (size != null ? fmtBytes(Number(size)) + ' · ' : '') + img.naturalWidth + ' × ' + img.naturalHeight + ' piksel';
    };
    img.onerror = () => { $('filePreviewNote').textContent = 'Pratinjau gambar gagal dimuat. Berkas tetap dapat diunduh.'; };
    img.alt = 'Pratinjau ' + p;
    img.src = src;
    $('filePreviewNote').textContent = 'Pratinjau memakai berkas asli (maksimal 10 MB).';
  } else {
    img.removeAttribute('src');
    pdf.src = src;
    $('filePreviewNote').textContent = 'PDF ditampilkan penampil bawaan browser (maksimal 25 MB).';
  }
  $('filePreviewCard').classList.remove('hidden');
  $('filePreviewCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeFilePreview() {
  $('filePreviewCard').classList.add('hidden');
  $('filePreviewImage').removeAttribute('src');
  $('filePreviewPdf').src = '';
}
$('filePreviewClose').onclick = closeFilePreview;

function fileRowHtml(e, root) {
  const rowRoot = root || filesRoot;
  const label = e.name || e.path;
  const kind = e.type === 'file' ? filePreviewKind(e.path) : null;
  const ext = String(e.path || '').split('.').pop().toLowerCase();
  // Edit hanya untuk berkas teks dan SVG; gambar biner/PDF tidak dibuka
  // di editor teks.
  const canEdit = e.type === 'file' && (!kind || ext === 'svg');
  const lowerPath = String(e.path || '').toLowerCase();
  const isArchive = e.type === 'file' && (lowerPath.endsWith('.zip') || lowerPath.endsWith('.tar.gz') || lowerPath.endsWith('.tgz'));
  return `
    <div class="filerow">
      <button type="button" class="name" data-path="${esc(e.path)}" data-type="${e.type}" data-size="${e.size == null ? '' : e.size}">${e.type === 'dir' ? faIcon('folder', 'ic ic-folder') : faIcon('file', 'ic ic-file')} ${esc(label)}${e.symlink ? ' <span class="muted">(tautan)</span>' : ''}</button>
      <div class="filemeta">
      <span class="muted">${e.type === 'file' ? fmtBytes(e.size) : ''}</span>
      <span class="fileactions">
        ${e.type === 'file' ? `${kind ? `<button class="btn small" data-act="preview" data-path="${esc(e.path)}" data-size="${e.size == null ? '' : e.size}">${faIcon('eye', 'ic ic-inline')} Pratinjau</button>` : ''}
        ${canEdit && hasPerm('filesWrite') ? `<button class="btn small" data-act="edit" data-path="${esc(e.path)}">${faIcon('pen', 'ic ic-inline')} Edit</button>` : ''}
        <a class="btn small" href="${withFilesRoot('/api/files/download?path=' + encodeURIComponent(e.path), rowRoot)}">${faIcon('download', 'ic ic-inline')} Unduh</a>
        ${isOwner() ? `<button class="btn small" data-act="share" data-path="${esc(e.path)}">${faIcon('link', 'ic ic-inline')} Bagikan</button>` : ''}` : `<a class="btn small" href="${withFilesRoot('/api/files/zip?path=' + encodeURIComponent(e.path), rowRoot)}">${faIcon('file-zipper', 'ic ic-inline')} ZIP</a>`}
        ${isArchive && hasPerm('filesWrite') ? `<button class="btn small" data-act="extract" data-path="${esc(e.path)}">${faIcon('file-zipper', 'ic ic-inline')} Ekstrak</button>` : ''}
        ${hasPerm('filesWrite') ? `<button class="btn small" data-act="compress" data-path="${esc(e.path)}">${faIcon('file-zipper', 'ic ic-inline')} Kompres</button>
        <button class="btn small danger" data-act="del" data-path="${esc(e.path)}">${faIcon('trash', 'ic ic-inline')} Hapus</button>` : ''}
      </span>
      </div>
    </div>`;
}
function bindFileRows(root) {
  // Root ditangkap saat daftar dirender: aksi pada baris ini selalu
  // menyentuh root asal barisnya, bukan root yang kebetulan aktif
  // saat permintaan selesai/berjalan.
  const rowRoot = root || filesRoot;
  $('fileList').querySelectorAll('.name').forEach((el) => el.onclick = () => {
    clearSearch();
    if (el.dataset.type === 'dir') loadFiles(el.dataset.path);
    else if (filePreviewKind(el.dataset.path)) openFilePreview(el.dataset.path, el.dataset.size === '' ? null : Number(el.dataset.size), rowRoot);
    else openEditor(el.dataset.path, { root: rowRoot });
  });
  $('fileList').querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
    if (b.dataset.act === 'preview') openFilePreview(b.dataset.path, b.dataset.size === '' ? null : Number(b.dataset.size), rowRoot);
    if (b.dataset.act === 'edit') openEditor(b.dataset.path, { root: rowRoot });
    if (b.dataset.act === 'share') openSharePanel(b.dataset.path, rowRoot);
    if (b.dataset.act === 'extract') {
      // Batal harus benar-benar membatalkan: pilihan tujuan dan
      // konfirmasi lanjut adalah dua langkah terpisah.
      const toFolder = confirm('Ekstrak ' + b.dataset.path + ' ke folder baru di sampingnya?\n\nOK = folder baru, Batal = folder ini.');
      if (!confirm('Lanjutkan ekstraksi ke ' + (toFolder ? 'folder baru' : 'folder ini') + '? Berkas senama dapat tertimpa.')) return;
      await runBusy(b, async () => {
        try {
          const d = await api(withFilesRoot('/api/files/extract', rowRoot), { method: 'POST', body: JSON.stringify({ path: b.dataset.path, dest: toFolder ? 'folder' : 'here' }) });
          toast('Terekstrak ' + d.extracted + ' berkas ke /' + d.dest + (d.skipped ? ' (' + d.skipped + ' dilewati)' : ''), 'success');
          if (rowRoot === filesRoot) loadFiles(currentPath);
        } catch (e) { toast(e.message, 'error'); }
      });
    }
    if (b.dataset.act === 'compress') {
      await runBusy(b, async () => {
        try {
          const d = await api(withFilesRoot('/api/files/compress', rowRoot), { method: 'POST', body: JSON.stringify({ path: b.dataset.path }) });
          toast('ZIP dibuat: /' + d.path + (d.skipped ? ' (' + d.skipped + ' dilewati)' : ''), 'success');
          if (rowRoot === filesRoot) loadFiles(currentPath);
        } catch (e) { toast(e.message, 'error'); }
      });
    }
    if (b.dataset.act === 'del' && confirm('Pindahkan ' + b.dataset.path + ' ke tong sampah? Masih dapat dipulihkan dari Tong Sampah.')) {
      await runBusy(b, async () => {
        try {
          await api(withFilesRoot('/api/files/delete', rowRoot), { method: 'POST', body: JSON.stringify({ path: b.dataset.path }) });
          toast('Dipindahkan ke tong sampah', 'success');
          if (rowRoot === filesRoot) { loadFiles(currentPath); loadTrash(); }
        } catch (e) { toast(e.message, 'error'); }
      });
    }
  });
}
let filesSeq = 0;
async function loadFiles(p) {
  const seq = ++filesSeq;
  const rootAtStart = filesRoot;
  clearSearch();
  try {
    const data = await api(withFilesRoot('/api/files?path=' + encodeURIComponent(p), rootAtStart));
    if (seq !== filesSeq) return; // navigasi lebih baru sudah menang
    currentPath = data.path;
    $('filePath').textContent = (rootAtStart === 'storage' ? '/sdcard/' : '~/') + data.path;
    $('fileList').innerHTML = data.entries.map((e) => fileRowHtml(e, rootAtStart)).join('') || emptyState('folder', 'Folder ini kosong. Unggah berkas atau buat folder baru untuk mulai.');
    bindFileRows(rootAtStart);
    loadGit(currentPath, rootAtStart);
  } catch (e) { if (seq === filesSeq) toast(e.message, 'error'); }
}
// Switcher root Berkas (v0.40.0): Home Termux / Penyimpanan
// (storage/shared = /sdcard), jail terpisah per root di server.
async function setFilesRoot(rootId) {
  if (rootId === filesRoot) return;
  // Editor terikat root asalnya: pindah root menutupnya (perubahan
  // belum tersimpan wajib dikonfirmasi dulu, batal = tetap di root ini).
  if (editorState.open && editorState.dirty &&
      !confirm('Ada perubahan yang belum disimpan di editor. Pindah root dan buang perubahan itu?')) return;
  try {
    const d = await api('/api/files/roots');
    const target = (d.roots || []).find((r) => r.id === rootId);
    if (target && !target.available) {
      $('filesRootNote').textContent = target.error || 'Penyimpanan tidak tersedia.';
      $('filesRootNote').classList.remove('hidden');
      toast(target.error || 'Penyimpanan tidak tersedia', 'error');
      return;
    }
  } catch (e) { toast(e.message, 'error'); return; }
  filesRoot = rootId;
  currentPath = '';
  editorOpenSeq++; // pembukaan editor root lama yang masih terbang tidak boleh mendarat
  if (editorState.open) {
    if (editorState.fullscreen) await setEditorFullscreen(false);
    resetEditorPreview();
    editorState.open = false; editorState.dirty = false;
    $('editorCard').classList.add('hidden');
  }
  $('sharePanel').classList.add('hidden');
  $('filesRootHome').classList.toggle('active', rootId === 'home');
  $('filesRootStorage').classList.toggle('active', rootId === 'storage');
  $('filesRootHome').setAttribute('aria-pressed', String(rootId === 'home'));
  $('filesRootStorage').setAttribute('aria-pressed', String(rootId === 'storage'));
  $('filesRootNote').textContent = rootId === 'storage'
    ? 'Penyimpanan bersama Android (/sdcard). Berkas di sini di luar Home Termux.'
    : '';
  $('filesRootNote').classList.toggle('hidden', rootId !== 'storage');
  closeFilePreview();
  loadFiles('');
  loadTrash();
}
$('filesRootHome').onclick = () => setFilesRoot('home');
$('filesRootStorage').onclick = () => setFilesRoot('storage');
// ---------- Git mini (v0.21.0): status + Fetch + Pull fast-forward ----------
let gitSeq = 0;
function fmtRelative(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'baru saja';
  if (min < 60) return min + ' menit lalu';
  const jam = Math.floor(min / 60);
  if (jam < 24) return jam + ' jam lalu';
  const hari = Math.floor(jam / 24);
  if (hari < 30) return hari + ' hari lalu';
  return new Date(ms).toLocaleDateString('id-ID');
}
// Label browser ramah dari user-agent (v0.21.1): UA mentah panjang tidak
// pernah ditampilkan — selain tidak terbaca, ia melebarkan layout halaman.
function friendlyUserAgent(ua) {
  const s = String(ua || '');
  if (!s) return '';
  const browser =
    /Edg\//.test(s) ? 'Edge' :
    /OPR\/|Opera/.test(s) ? 'Opera' :
    /FxiOS\/|Firefox\//.test(s) ? 'Firefox' :
    /CriOS\/|Chrome\//.test(s) ? 'Chrome' :
    /Safari\//.test(s) ? 'Safari' : '';
  const os =
    /Android/.test(s) ? 'Android' :
    /iPhone/.test(s) ? 'iPhone' :
    /iPad/.test(s) ? 'iPad' :
    /Windows/.test(s) ? 'Windows' :
    /Macintosh|Mac OS X/.test(s) ? 'macOS' :
    /Linux/.test(s) ? 'Linux' : '';
  if (browser && os) return browser + ' di ' + os;
  if (browser) return browser;
  if (os) return 'Browser di ' + os;
  return 'Browser lain';
}
function renderGit(d) {
  const card = $('gitCard');
  if (!d || !d.repo) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  if (!d.available) {
    $('gitBody').innerHTML = '<p class="muted">Folder ini repositori Git, tetapi Git belum terpasang di Termux (<code>pkg install git</code>).</p>';
    $('gitFetchBtn').disabled = true;
    $('gitPullBtn').disabled = true;
    return;
  }
  $('gitFetchBtn').disabled = false;
  $('gitPullBtn').disabled = false;
  const branchLabel = d.detached ? 'HEAD terlepas (detached)' : (d.branch || '—');
  const sync = d.upstream
    ? ` · upstream ${esc(d.upstream)} · ahead ${d.ahead ?? 0} · behind ${d.behind ?? 0}`
    : ' · tanpa upstream';
  const state = d.clean
    ? '<span class="badge ok">Bersih</span>'
    : `<span class="badge warn">${d.changedCount} berkas berubah</span>`;
  const last = d.lastCommit
    ? `<p class="muted">Commit terakhir: <code>${esc(d.lastCommit.hash)}</code> ${esc(d.lastCommit.subject)} · ${esc(fmtRelative(d.lastCommit.at))}</p>`
    : '<p class="muted">Belum ada commit.</p>';
  const list = (d.changed || []).map((c) => `
      <div class="filerow">
        <span class="name">${faIcon('file', 'ic ic-file')} ${esc(c.path)}</span>
        <div class="filemeta"><span class="muted">${esc(c.label)}</span></div>
      </div>`).join('');
  const more = d.changedTruncated ? `<p class="muted">…dan ${d.changedCount - d.changed.length} berkas berubah lainnya.</p>` : '';
  $('gitBody').innerHTML = `
    <p><strong>Branch:</strong> ${esc(branchLabel)}${sync} ${state}</p>
    <p class="muted">Akar repositori: /${esc(d.root || '')}</p>
    ${last}${list}${more}`;
}
async function loadGit(p, root) {
  const seq = ++gitSeq;
  const rootAtStart = root || filesRoot;
  try {
    const d = await api(withFilesRoot('/api/git/status?path=' + encodeURIComponent(p || ''), rootAtStart));
    if (seq !== gitSeq) return; // folder sudah berpindah
    renderGit(d);
  } catch { if (seq === gitSeq) $('gitCard').classList.add('hidden'); }
}
async function gitAction(kind) {
  const btn = kind === 'pull' ? $('gitPullBtn') : $('gitFetchBtn');
  btn.disabled = true;
  $('gitMsg').textContent = kind === 'pull' ? 'Pull berjalan…' : 'Fetch berjalan…';
  try {
    const d = await api('/api/git/' + kind, { method: 'POST', body: JSON.stringify({ path: currentPath, root: filesRoot }) });
    $('gitMsg').textContent = '';
    toast((kind === 'pull' ? 'Pull selesai' : 'Fetch selesai'), 'success');
    if (d.status) renderGit(d.status); else loadGit(currentPath);
    if (kind === 'pull') loadFiles(currentPath);
  } catch (e) {
    $('gitMsg').textContent = e.message;
    toast(e.message, 'error');
  } finally { btn.disabled = false; }
}
$('gitFetchBtn').onclick = () => gitAction('fetch');
$('gitPullBtn').onclick = () => gitAction('pull');
// ---------- Pencarian berkas (rekursif, dari folder yang sedang dibuka) ----------
let searchSeq = 0;
function clearSearch() {
  searchSeq++; // hasil pencarian yang masih terbang tidak boleh mendarat
  $('searchClear').classList.add('hidden');
  $('searchInfo').classList.add('hidden');
}
let searchMode = 'name';
function setSearchMode(mode) {
  searchMode = mode;
  $('searchModeName').classList.toggle('active', mode === 'name');
  $('searchModeContent').classList.toggle('active', mode === 'content');
  $('searchModeName').setAttribute('aria-pressed', String(mode === 'name'));
  $('searchModeContent').setAttribute('aria-pressed', String(mode === 'content'));
  $('searchInput').placeholder = mode === 'content' ? 'Cari isi…' : 'Cari berkas…';
}
$('searchModeName').onclick = () => setSearchMode('name');
$('searchModeContent').onclick = () => setSearchMode('content');
async function runSearch() {
  const q = $('searchInput').value.trim();
  if (!q) return;
  // Penjaga urutan (temuan 38): pencarian lambat yang selesai belakangan
  // tidak boleh menimpa hasil pencarian yang lebih baru.
  const seq = ++searchSeq;
  const mode = searchMode;
  const pathAtStart = currentPath;
  const rootAtStart = filesRoot;
  try {
    if (mode === 'content') {
      const data = await api(withFilesRoot('/api/files/search-content?q=' + encodeURIComponent(q) + '&path=' + encodeURIComponent(pathAtStart), rootAtStart));
      if (seq !== searchSeq) return;
      $('searchInfo').textContent = `${data.matches.length} kecocokan untuk "${q}" di /${data.path} — ${data.scanned} berkas dipindai, ${data.skipped} dilewati${data.truncated ? ' (hasil dibatasi)' : ''}`;
      $('searchInfo').classList.remove('hidden');
      $('searchClear').classList.remove('hidden');
      $('fileList').innerHTML = data.matches.map((m) => `
        <div class="filerow">
          <button type="button" class="name" data-grep-path="${esc(m.path)}" data-grep-line="${m.line}">${faIcon('file-lines', 'ic ic-file')} ${esc(m.path)}:${m.line}</button>
          <div class="filemeta"><span class="muted">${esc(m.snippet)}</span></div>
        </div>`).join('') || emptyState('magnifying-glass', 'Tidak ada isi berkas yang cocok dengan pencarian itu. Coba kata kunci lain.');
      $('fileList').querySelectorAll('[data-grep-path]').forEach((el) => el.onclick = () => {
        clearSearch();
        openEditorAtLine(el.dataset.grepPath, Number(el.dataset.grepLine), rootAtStart);
      });
      return;
    }
    const data = await api(withFilesRoot('/api/files/search?q=' + encodeURIComponent(q) + '&path=' + encodeURIComponent(pathAtStart), rootAtStart));
    if (seq !== searchSeq) return;
    $('searchInfo').textContent = `${data.results.length} hasil untuk "${q}" di /${data.path}${data.truncated ? ' (dibatasi 200 hasil pertama)' : ''}`;
    $('searchInfo').classList.remove('hidden');
    $('searchClear').classList.remove('hidden');
    $('fileList').innerHTML = data.results.map((e) => fileRowHtml(e, rootAtStart)).join('') || emptyState('magnifying-glass', 'Tidak ada berkas yang cocok dengan pencarian itu. Coba kata kunci lain.');
    bindFileRows(rootAtStart);
  } catch (e) { if (seq === searchSeq) toast(e.message, 'error'); }
}
// ---------- Tong sampah (v0.19.0) ----------
let trashSeq = 0;
async function loadTrash() {
  const seq = ++trashSeq;
  const rootAtStart = filesRoot;
  try {
    const data = await api(withFilesRoot('/api/files/trash', rootAtStart));
    if (seq !== trashSeq) return; // muatan/root lebih baru sudah menang
    const items = data.items || [];
    $('trashList').innerHTML = items.map((i) => `
      <div class="filerow">
        <span class="name">${faIcon(i.isDir ? 'folder' : 'file', i.isDir ? 'ic ic-folder' : 'ic ic-file')} ${esc(i.name)}</span>
        <div class="filemeta">
          <span class="muted">dari /${esc(i.originalPath)} · dihapus ${esc(new Date(i.deletedAt).toLocaleString('id-ID'))} · ${fmtBytes(i.size)}</span>
          ${hasPerm('filesWrite') ? `<span class="fileactions">
            <button class="btn small" data-trash-restore="${esc(i.id)}">${faIcon('rotate-right', 'ic ic-inline')} Pulihkan</button>
            <button class="btn small danger" data-trash-del="${esc(i.id)}" data-trash-name="${esc(i.name)}">${faIcon('trash', 'ic ic-inline')} Hapus permanen</button>
          </span>` : ''}
        </div>
      </div>`).join('') || emptyState('trash', 'Tong sampah kosong. Berkas yang dihapus dari Berkas akan muncul di sini.');
    $('trashInfo').textContent = items.length ? items.length + ' isi · ' + fmtBytes(data.totalSize) : '';
    $('trashEmptyBtn').classList.toggle('hidden', !items.length || !hasPerm('filesWrite'));
    $('trashList').querySelectorAll('[data-trash-restore]').forEach((b) => b.onclick = () => runBusy(b, async () => {
      try {
        const d = await api(withFilesRoot('/api/files/trash/restore', rootAtStart), { method: 'POST', body: JSON.stringify({ id: b.dataset.trashRestore }) });
        toast('Dipulihkan ke /' + d.path, 'success');
        loadTrash(); if (rootAtStart === filesRoot) loadFiles(currentPath);
      } catch (e) { toast(e.message, 'error'); }
    }));
    $('trashList').querySelectorAll('[data-trash-del]').forEach((b) => b.onclick = async () => {
      if (!confirm('Hapus permanen ' + b.dataset.trashName + '? Ini tidak dapat dibatalkan.')) return;
      await runBusy(b, async () => {
        try {
          await api(withFilesRoot('/api/files/trash/delete', rootAtStart), { method: 'POST', body: JSON.stringify({ id: b.dataset.trashDel }) });
          toast('Dihapus permanen', 'success');
          loadTrash();
        } catch (e) { toast(e.message, 'error'); }
      });
    });
  } catch { /* abaikan — daftar dicoba lagi saat Berkas dibuka */ }
}
$('trashEmptyBtn').onclick = async () => {
  if (!confirm('Kosongkan tong sampah? Semua isinya dihapus permanen dan tidak dapat dibatalkan.')) return;
  const rootAtStart = filesRoot;
  await runBusy($('trashEmptyBtn'), async () => {
    try {
      const d = await api(withFilesRoot('/api/files/trash/empty', rootAtStart), { method: 'POST', body: '{}' });
      toast('Tong sampah dikosongkan (' + d.removed + ' isi)', 'success');
      loadTrash();
    } catch (e) { toast(e.message, 'error'); }
  });
};
// ---------- Kode QR link berbagi (v0.30.0) ----------
// Matriks modul datang dari server (encoder lokal lib/qrcode.js);
// di sini hanya digambar jadi SVG dengan quiet zone 4 modul.
function qrSvgHtml(qr) {
  const size = qr.size;
  let d = '';
  (qr.rows || []).forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '1') d += `M${x} ${y}h1v1h-1z`;
  });
  return `<svg viewBox="-4 -4 ${size + 8} ${size + 8}" role="img" aria-label="Kode QR link berbagi">`
    + `<rect x="-4" y="-4" width="${size + 8}" height="${size + 8}" fill="#ffffff"/>`
    + `<path d="${d}" fill="#16130e"/></svg>`;
}
async function fetchShareQr(token) {
  return api('/api/shares/' + token + '/qr?origin=' + encodeURIComponent(location.origin));
}
async function openQrDialog(token) {
  try {
    const qr = await fetchShareQr(token);
    $('qrDialogBox').innerHTML = qrSvgHtml(qr);
    $('qrDialogUrl').textContent = qr.url;
    const dlg = $('qrDialog');
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
    else dlg.setAttribute('open', ''); // fallback browser tanpa <dialog> modal
    $('qrClose').focus();
  } catch (e) { toast(e.message, 'error'); }
}
$('qrClose').onclick = () => {
  const dlg = $('qrDialog');
  if (typeof dlg.close === 'function' && dlg.open) dlg.close();
  else dlg.removeAttribute('open');
};

// ---------- Link Berbagi per berkas (v0.10.0) ----------
let shareTargetPath = '';
let shareTargetRoot = 'home';
function openSharePanel(p, root) {
  shareTargetPath = p;
  shareTargetRoot = root || filesRoot;
  $('shareTarget').textContent = p;
  $('shareResult').classList.add('hidden');
  $('shareQrBox').classList.add('hidden');
  $('shareQrBox').innerHTML = '';
  $('sharePanel').classList.remove('hidden');
  $('sharePanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('shareClose').onclick = () => $('sharePanel').classList.add('hidden');
$('shareCreate').onclick = async () => {
  if ($('shareCreate').disabled) return;
  $('shareCreate').disabled = true;
  try {
    const ttlVal = $('shareTtl').value;
    const maxVal = $('shareMaxDl').value.trim();
    const d = await api('/api/shares', {
      method: 'POST',
      body: JSON.stringify({
        path: shareTargetPath,
        root: shareTargetRoot,
        ttlHours: ttlVal === '' ? null : Number(ttlVal),
        maxDownloads: maxVal === '' ? null : Number(maxVal),
      }),
    });
    $('shareUrl').value = location.origin + d.url;
    $('shareResult').dataset.token = d.token;
    $('shareResult').classList.remove('hidden');
    toast('Link berbagi dibuat', 'success');
    try {
      const qr = await fetchShareQr(d.token);
      $('shareQrBox').innerHTML = qrSvgHtml(qr);
      $('shareQrBox').classList.remove('hidden');
    } catch {
      // QR gagal tidak menggagalkan linknya, tapi kegagalannya terlihat
      // (temuan 52) — bukan kotak kosong yang membingungkan.
      $('shareQrBox').innerHTML = '<p class="muted">Kode QR gagal dibuat — salin linknya manual, atau ketuk Kode QR untuk mencoba lagi.</p>';
      $('shareQrBox').classList.remove('hidden');
    }
    loadShares();
  } catch (e) { toast(e.message, 'error'); }
  finally { $('shareCreate').disabled = false; }
};
$('shareQrBtn').onclick = () => {
  const token = $('shareResult').dataset.token;
  if (token) openQrDialog(token);
};
$('shareCopy').onclick = async (e) => {
  const url = $('shareUrl').value;
  if (!url) return;
  await copyWithToast(url, 'Alamat link tersalin');
};
const SHARE_STATUS_LABEL = { aktif: 'Aktif', kedaluwarsa: 'Kedaluwarsa', habis: 'Kuota habis', dicabut: 'Dicabut' };
async function loadShares() {
  if (!isOwner()) return;
  try {
    const list = await api('/api/shares');
    $('shareList').innerHTML = (list || []).map((s) => `
      <div class="filerow">
        <span class="name">${faIcon('file', 'ic ic-file')} ${esc(s.path)}</span>
        <div class="filemeta">
          <span class="muted">${esc(SHARE_STATUS_LABEL[s.status] || 'Tidak diketahui')} · diunduh ${s.downloads}${s.maxDownloads != null ? ' / ' + s.maxDownloads : ''} · ${s.expiresAt ? 'sampai ' + esc(new Date(s.expiresAt).toLocaleString('id-ID')) : 'tanpa batas waktu'}</span>
          <span class="fileactions">
            ${s.status === 'aktif' ? `<button class="btn small" data-share-copy="${esc(s.token)}">${faIcon('copy', 'ic ic-inline')} Salin</button>
            <button class="btn small" data-share-qr="${esc(s.token)}">Kode QR</button>
            <button class="btn small danger" data-revoke="${esc(s.token)}">${faIcon('xmark', 'ic ic-inline')} Cabut</button>` : ''}
          </span>
        </div>
      </div>`).join('') || emptyState('link', 'Belum ada link berbagi. Pakai tombol Bagikan pada berkas untuk membuat yang pertama.');
    $('shareList').querySelectorAll('[data-share-qr]').forEach((b) => b.onclick = () => openQrDialog(b.dataset.shareQr));
    $('shareList').querySelectorAll('[data-share-copy]').forEach((b) => b.onclick = async () => {
      const url = location.origin + '/s/' + b.dataset.shareCopy;
      await copyWithToast(url, 'Alamat link tersalin');
    });
    $('shareList').querySelectorAll('[data-revoke]').forEach((b) => b.onclick = async () => {
      if (!confirm('Cabut link berbagi ini? Link langsung berhenti bekerja.')) return;
      try { await api('/api/shares/' + b.dataset.revoke, { method: 'DELETE' }); toast('Link dicabut', 'success'); loadShares(); }
      catch (e) { toast(e.message, 'error'); }
    });
  } catch { /* abaikan — daftar dicoba lagi saat tab dibuka */ }
}

$('searchBtn').onclick = runSearch;
$('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
$('searchClear').onclick = () => loadFiles(currentPath);
$('zipCurrentBtn').onclick = () => { const rootAtStart = filesRoot; location.href = withFilesRoot('/api/files/zip?path=' + encodeURIComponent(currentPath), rootAtStart); };
// ---------- Editor kode (v0.16.0) ----------
// Upgrade editor teks lama: nomor baris, sorotan sintaks tulisan tangan
// (zero dependency, semua isi berkas di-escape sebelum masuk innerHTML),
// cari/ganti, bungkus baris, ukuran font, layar penuh, status kotor,
// berkas baru eksklusif, dan deteksi konflik simpan lewat mtimeMs.
const editorState = {
  open: false, path: '', root: 'home', lang: 'text', langLabel: 'Teks biasa',
  savedContent: '', mtimeMs: null, size: 0, dirty: false,
  wrap: false, fontSize: 13, fullscreen: false, plainLarge: false, preview: false, saving: false,
  findMatches: [], findIndex: -1, findCase: false, findPending: false,
};
let editorRenderTimer = null;
let editorPrevLineEl = null; // baris .current terakhir (toggle hemat, v0.42.0)
let editorCurrentLineIdx = -1;

function detectEditorLanguage(p) {
  const base = String(p || '').split('/').pop().toLowerCase();
  if (base === '.env' || base.startsWith('.env.') || base.endsWith('.env')) return ['env', 'Env'];
  const ext = base.includes('.') ? base.split('.').pop() : '';
  const map = {
    js: ['javascript', 'JavaScript'], mjs: ['javascript', 'JavaScript'],
    cjs: ['javascript', 'JavaScript'], jsx: ['javascript', 'JavaScript'],
    ts: ['typescript', 'TypeScript'], tsx: ['typescript', 'TypeScript'],
    json: ['json', 'JSON'], html: ['html', 'HTML'], htm: ['html', 'HTML'],
    css: ['css', 'CSS'], py: ['python', 'Python'],
    sh: ['bash', 'Bash'], bash: ['bash', 'Bash'], zsh: ['bash', 'Bash'],
    yaml: ['yaml', 'YAML'], yml: ['yaml', 'YAML'],
    md: ['markdown', 'Markdown'], markdown: ['markdown', 'Markdown'],
  };
  return map[ext] || ['text', 'Teks biasa'];
}

// Tokenizer generik: aturan [kelas, regex sticky] dicoba berurutan di
// posisi saat ini; karakter yang tidak cocok jadi teks polos. Token
// bersebelahan sekelas digabung. Semua teks di-escape saat dirender.
function scanWithRules(code, rules) {
  const tokens = [];
  const push = (cls, text) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.cls === cls) last.text += text;
    else tokens.push({ cls, text });
  };
  let i = 0;
  while (i < code.length) {
    let matched = false;
    for (const [cls, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(code);
      if (m && m.index === i && m[0].length > 0) { push(cls, m[0]); i += m[0].length; matched = true; break; }
    }
    if (!matched) { push('', code[i]); i += 1; }
  }
  return tokens;
}
const kwRe = (words) => new RegExp('\\b(?:' + words.join('|') + ')\\b', 'y');
const NUM_RE = () => /\b0[xX][0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y;
const IDENT_RE = () => /[A-Za-z_$][\w$]*/y;

function tokenizeCode(code, lang) {
  const jsKw = 'const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|this|typeof|instanceof|in|of|try|catch|finally|throw|async|await|yield|import|from|export|default|delete|void|null|undefined|true|false';
  const tsKw = jsKw + '|interface|type|enum|implements|readonly|public|private|protected|abstract|as|keyof|namespace|declare';
  switch (lang) {
    case 'javascript':
    case 'typescript':
      return scanWithRules(code, [
        ['tok-comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y],
        ['tok-string', /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/y],
        ['tok-keyword', kwRe((lang === 'typescript' ? tsKw : jsKw).split('|'))],
        ['tok-number', NUM_RE()],
        ['tok-variable', /[A-Za-z_$][\w$]*(?=\s*\()/y],
        ['tok-prop', /[A-Za-z_$][\w$]*(?=\s*:)/y],
        ['', IDENT_RE()],
      ]);
    case 'json':
      return scanWithRules(code, [
        ['tok-key', /"(?:\\.|[^"\\])*"(?=\s*:)/y],
        ['tok-string', /"(?:\\.|[^"\\])*"/y],
        ['tok-keyword', kwRe(['true', 'false', 'null'])],
        ['tok-number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y],
      ]);
    case 'css':
      return scanWithRules(code, [
        ['tok-comment', /\/\*[\s\S]*?\*\//y],
        ['tok-string', /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/y],
        ['tok-keyword', /@[A-Za-z-]+/y],
        ['tok-selector', /^[^\n{};]+(?=\s*\{)/my],
        ['tok-prop', /[A-Za-z-]+(?=\s*:)/y],
        ['tok-number', /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|dvh|dvw|s|ms|fr|deg)?\b/y],
        ['', /[A-Za-z-]+/y],
      ]);
    case 'python':
      return scanWithRules(code, [
        ['tok-comment', /#[^\n]*/y],
        ['tok-string', /(?:[rbfuRBFU]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/y],
        ['tok-variable', /@[A-Za-z_][\w.]*/y],
        ['tok-keyword', kwRe('def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|pass|break|continue|and|or|not|in|is|lambda|yield|async|await|global|nonlocal|assert|del|None|True|False'.split('|'))],
        ['tok-number', NUM_RE()],
        ['tok-variable', /[A-Za-z_]\w*(?=\s*\()/y],
        ['', /[A-Za-z_]\w*/y],
      ]);
    case 'bash':
      return scanWithRules(code, [
        ['tok-comment', /#[^\n]*/y],
        ['tok-string', /"(?:\\.|[^"\\])*"|'[^']*'/y],
        ['tok-variable', /\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\$[@*#?$!0-9-]/y],
        ['tok-keyword', kwRe('if|then|else|elif|fi|for|while|until|do|done|case|esac|function|return|local|export|readonly|declare|set|shift|echo|cd|exit|source'.split('|'))],
        ['tok-number', NUM_RE()],
        ['', /[A-Za-z_][\w-]*/y],
      ]);
    case 'yaml':
      return scanWithRules(code, [
        ['tok-comment', /#[^\n]*/y],
        ['tok-key', /^[ \t]*-?[ \t]*[^\s:#][^:\n]*?(?=\s*:)/my],
        ['tok-string', /"(?:\\.|[^"\\])*"|'[^'\n]*'/y],
        ['tok-keyword', kwRe(['true', 'false', 'null', 'yes', 'no', 'on', 'off'])],
        ['tok-number', NUM_RE()],
        ['tok-variable', /[&*][A-Za-z0-9_-]+/y],
        ['', /[^\s:#]+/y],
      ]);
    case 'env':
      return scanWithRules(code, [
        ['tok-comment', /^[ \t]*#[^\n]*/my],
        ['tok-key', /^[A-Za-z_][A-Za-z0-9_]*(?==)/my],
        ['tok-string', /"(?:\\.|[^"\\])*"|'[^'\n]*'/y],
        ['tok-number', NUM_RE()],
        ['', /[^\s=]+/y],
      ]);
    case 'markdown':
      return scanWithRules(code, [
        ['tok-code', /^```[^\n]*\n[\s\S]*?(?:^```[^\n]*$|$)/my],
        ['tok-heading', /^#{1,6}\s[^\n]*/my],
        ['tok-code', /`[^`\n]+`/y],
        ['tok-string', /\[[^\]\n]*\]\([^)\n]*\)/y],
        ['tok-keyword', /\*\*[^*\n]+\*\*/y],
        ['tok-number', /^\s*\d+\./my],
      ]);
    case 'html': {
      const tokens = [];
      const push = (cls, text) => {
        if (!text) return;
        const last = tokens[tokens.length - 1];
        if (last && last.cls === cls) last.text += text;
        else tokens.push({ cls, text });
      };
      const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/?[A-Za-z][^>]*>|&[A-Za-z]+;|&#\d+;/g;
      let last = 0; let m;
      while ((m = re.exec(code)) !== null) {
        if (m.index > last) push('', code.slice(last, m.index));
        const t = m[0];
        if (t.startsWith('<!--')) push('tok-comment', t);
        else if (t.startsWith('<!')) push('tok-keyword', t);
        else if (t.startsWith('&')) push('tok-number', t);
        else {
          // Di dalam tag: nama tag, nama atribut, dan nilai string dibedakan.
          const parts = t.match(/<\/?[A-Za-z][\w-]*|\/?>|[A-Za-z_:][\w:.-]*(?=\s*=)|"(?:[^"]*)"|'(?:[^']*)'|[^\s<>\/=]+|\s+|=/g) || [t];
          for (const part of parts) {
            if (/^<\/?[A-Za-z]/.test(part) || part === '>' || part === '/>') push('tok-tag', part);
            else if (/^["']/.test(part)) push('tok-string', part);
            else if (/^[A-Za-z_:][\w:.-]*$/.test(part)) push('tok-attr', part);
            else push('', part);
          }
        }
        last = m.index + t.length;
      }
      if (last < code.length) push('', code.slice(last));
      return tokens;
    }
    default:
      return [{ cls: '', text: code }];
  }
}

// Hasilkan HTML per baris logis. Token yang membentang beberapa baris
// (komentar blok, template string) dipecah per baris supaya tiap baris
// bisa jadi satu .editor-line dengan gutter-nya sendiri.
function highlightToLineHtml(code, lang, plain) {
  const lines = [''];
  const append = (cls, text) => {
    const parts = text.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push('');
      if (part) lines[lines.length - 1] += cls ? `<span class="${cls}">${esc(part)}</span>` : esc(part);
    });
  };
  if (plain || lang === 'text') append('', code);
  else for (const tok of tokenizeCode(code, lang)) append(tok.cls, tok.text);
  return lines;
}

function editorNotice(msg) {
  const el = $('editorNotice');
  if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
  el.textContent = msg;
  el.classList.remove('hidden');
}
function updateEditorStatus() {
  const ta = $('editorText');
  const before = ta.value.slice(0, ta.selectionStart || 0);
  const line = before.split('\n').length;
  const col = before.length - before.lastIndexOf('\n');
  const totalLines = ta.value.split('\n').length;
  $('editorStatusPos').textContent = `Baris ${line}, Kolom ${col}`;
  $('editorStatusMeta').textContent =
    `${totalLines} baris · ${ta.value.length} karakter · ${editorState.langLabel} · ` +
    `${editorState.dirty ? 'Belum disimpan' : 'Tersimpan'} · Font ${editorState.fontSize}px · ` +
    `Bungkus baris ${editorState.wrap ? 'aktif' : 'mati'}` +
    (editorState.plainLarge ? ' · sorotan dimatikan (berkas besar)' : '') +
    (editorState.preview ? ' · Pratinjau' : '');
  // Hanya baris sebelumnya + baris kini yang disentuh (v0.42.0) —
  // berkas ribuan baris tidak lagi memindai semua .editor-line tiap
  // ketukan/geser kursor.
  editorCurrentLineIdx = line - 1;
  const curLineEl = $('editorLines').children[editorCurrentLineIdx] || null;
  if (editorPrevLineEl && editorPrevLineEl !== curLineEl) editorPrevLineEl.classList.remove('current');
  if (curLineEl) curLineEl.classList.add('current');
  editorPrevLineEl = curLineEl;
  const badge = $('editorDirty');
  badge.textContent = editorState.dirty ? 'Belum disimpan' : 'Tersimpan';
  badge.className = 'badge ' + (editorState.dirty ? 'warn' : 'ok');
}
function syncEditorLayout() {
  const linesEl = $('editorLines');
  const ta = $('editorText');
  ta.style.height = linesEl.offsetHeight + 'px';
  const gw = parseFloat(getComputedStyle($('editorCard')).getPropertyValue('--editor-gutter-w')) || 21;
  ta.style.width = editorState.wrap ? '' : Math.max(0, linesEl.scrollWidth - gw) + 'px';
}
function renderEditorHighlight() {
  if (editorState.preview) return; // permukaan kode tersembunyi; tata letak dijaga
  const surface = $('editorSurface');
  const keepTop = surface.scrollTop; const keepLeft = surface.scrollLeft;
  const lineHtml = highlightToLineHtml($('editorText').value, editorState.lang, editorState.plainLarge);
  // Gutter ramping: lebar mengikuti jumlah digit nomor baris terbesar
  // (minimum 2 digit), bukan tetap 52px yang memakan ruang kode di HP.
  const digits = Math.max(2, String(lineHtml.length).length);
  $('editorCard').style.setProperty('--editor-gutter-w',
    Math.ceil(digits * editorState.fontSize * 0.45 + 9) + 'px');
  $('editorLines').innerHTML = lineHtml.map((html, i) =>
    `<div class="editor-line"><span class="editor-gutter">${i + 1}</span><span class="editor-code">${html}</span></div>`).join('');
  // Baris dibangun ulang: ref lama yatim, sorotan baris kini
  // diterapkan lagi dari indeks tersimpan.
  editorPrevLineEl = $('editorLines').children[editorCurrentLineIdx] || null;
  if (editorPrevLineEl) editorPrevLineEl.classList.add('current');
  syncEditorLayout();
  surface.scrollTop = keepTop; surface.scrollLeft = keepLeft;
  requestAnimationFrame(syncEditorLayout);
}
function scheduleEditorRender() {
  clearTimeout(editorRenderTimer);
  editorRenderTimer = setTimeout(renderEditorHighlight, editorState.plainLarge ? 150 : 70);
}
function onEditorInput() {
  editorState.dirty = $('editorText').value !== editorState.savedContent;
  updateEditorStatus();
  scheduleEditorRender();
  if (!$('editorFindBar').classList.contains('hidden')) computeEditorFind(false);
}
function confirmDiscardEditor() {
  return !editorState.open || !editorState.dirty ||
    confirm('Ada perubahan yang belum disimpan di editor. Buang perubahan itu?');
}

// ---------- Pratinjau HTML (v0.17.0) + Markdown (v0.18.0) ----------
// HTML (.html/.htm): isi editor saat ini (termasuk yang belum disimpan)
// dirender lewat srcdoc ke iframe sandbox="allow-scripts" SAJA: tanpa
// izin origin sama, script pratinjau berjalan di origin buram dan tidak
// bisa menyentuh sesi/API KeiNode. Berkas relatif tidak termuat.
// Markdown (.md/.markdown): dirender renderer tulisan tangan di bawah ke
// div pratinjau. Semua HTML mentah di-escape (tidak pernah diteruskan),
// dan URL tautan/gambar disaring daftar izin.
function isEditorHtml() { return editorState.lang === 'html'; }
function isEditorMarkdown() { return editorState.lang === 'markdown'; }
function isEditorPreviewable() { return isEditorHtml() || isEditorMarkdown(); }

// URL Markdown yang boleh dipakai: http/https, mailto (tautan saja),
// jangkar #..., dan path relatif. Skema lain (javascript:, data:,
// vbscript:, file:, dsb) dan URL protocol-relative // ditolak.
function mdSafeUrl(url, isImage) {
  // Karakter kontrol C0/DEL di mana pun ditolak mentah-mentah: browser
  // membuang tab/newline di dalam URL, jadi "java\tscript:" atau
  // "\x01javascript:" tidak boleh lolos lewat trim/pemeriksaan skema.
  if (/[\u0000-\u001f\u007f]/.test(String(url || ''))) return null;
  const u = String(url || '').trim();
  // Protocol-relative semua varian garis miring/backslash (//, /\, \/,
  // \\) ditolak: browser memperlakukan backslash seperti garis miring
  // di URL, jadi /\host jahat sama saja dengan //host jahat.
  if (!u || /^[/\\][/\\]/.test(u)) return null;
  if (u.startsWith('#')) return isImage ? null : u;
  if (/^https?:/i.test(u)) return u;
  if (!isImage && /^mailto:/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null;
  return u; // relatif: path, ./, ../, /path, ?query
}
const MD_MAX_DEPTH = 50;
function renderMarkdownInline(text, depth = 0) {
  if (depth > MD_MAX_DEPTH) return esc(text); // bersarang ekstrem: teks polos, bukan stack overflow
  const re = /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\n]+?)\*|_([^_\n]+?)_/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    out += esc(text.slice(last, m.index));
    if (m[2] != null) out += '<code>' + esc(m[2]) + '</code>';
    else if (m[3] != null) {
      const src = mdSafeUrl(m[4], true);
      out += src ? `<img src="${esc(src)}" alt="${esc(m[3])}" loading="lazy" referrerpolicy="no-referrer">` : esc('[gambar: ' + m[3] + ']');
    } else if (m[5] != null) {
      const href = mdSafeUrl(m[6], false);
      out += href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${renderMarkdownInline(m[5], depth + 1)}</a>` : renderMarkdownInline(m[5], depth + 1);
    } else if (m[7] != null || m[8] != null) out += '<strong>' + renderMarkdownInline(m[7] != null ? m[7] : m[8], depth + 1) + '</strong>';
    else if (m[9] != null) out += '<del>' + renderMarkdownInline(m[9], depth + 1) + '</del>';
    else out += '<em>' + renderMarkdownInline(m[10] != null ? m[10] : m[11], depth + 1) + '</em>';
    last = m.index + m[0].length;
  }
  out += esc(text.slice(last));
  return out;
}
function mdSplitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}
// Daftar bersarang dasar: item dikumpulkan dulu, lalu dirender rekursif
// berdasarkan indentasi. Item yang lebih dalam dari induknya menjadi
// subdaftar di dalam <li> sebelumnya.
function renderMarkdownList(items, start, baseIndent, depth = 0) {
  if (depth > MD_MAX_DEPTH) {
    // Daftar bersarang ekstrem diratakan jadi teks, bukan rekursi tanpa batas.
    return { html: '<ul>' + items.slice(start).map((it) => '<li>' + esc(it.text) + '</li>').join('') + '</ul>', next: items.length };
  }
  const ordered = items[start].ordered;
  let html = ordered ? (items[start].num !== 1 ? `<ol start="${items[start].num}">` : '<ol>') : '<ul>';
  let i = start;
  while (i < items.length && items[i].indent >= baseIndent) {
    if (items[i].indent > baseIndent) break;
    if (items[i].ordered !== ordered) break;
    let inner = renderMarkdownInline(items[i].text, depth + 1);
    i++;
    while (i < items.length && items[i].indent > baseIndent) {
      const sub = renderMarkdownList(items, i, items[i].indent, depth + 1);
      inner += sub.html;
      i = sub.next;
    }
    html += '<li>' + inner + '</li>';
  }
  html += ordered ? '</ol>' : '</ul>';
  return { html, next: i };
}
function renderMarkdown(src, depth = 0) {
  if (depth > MD_MAX_DEPTH) return '<p>' + esc(src) + '</p>'; // kutipan bersarang ekstrem: teks polos
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isBlockStart = (line, idx) =>
    /^```/.test(line) || /^#{1,6}\s/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) ||
    /^>/.test(line) || /^\s*([-*+]|\d+[.)])\s+/.test(line) ||
    (line.includes('|') && idx + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[idx + 1]) && lines[idx + 1].includes('-'));
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^```([^\s`]*)\s*$/);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++; // lewati pagar penutup (atau akhir berkas)
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderMarkdownInline(heading[2], depth + 1)}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
      out.push('<blockquote>' + renderMarkdown(buf.join('\n'), depth + 1) + '</blockquote>');
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = mdSplitTableRow(line);
      i += 2;
      let table = '<table><thead><tr>' + head.map((c) => '<th>' + renderMarkdownInline(c, depth + 1) + '</th>').join('') + '</tr></thead><tbody>';
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = mdSplitTableRow(lines[i]);
        table += '<tr>' + head.map((_, c) => '<td>' + renderMarkdownInline(cells[c] || '', depth + 1) + '</td>').join('') + '</tr>';
        i++;
      }
      out.push(table + '</tbody></table>');
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const items = [];
      while (i < lines.length) {
        const mm = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (!mm) break;
        const indent = mm[1].replace(/\t/g, '  ').length;
        let text = mm[3];
        const task = text.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) text = (task[1].toLowerCase() === 'x' ? '☑ ' : '☐ ') + task[2];
        items.push({ indent, ordered: /\d/.test(mm[2]), num: parseInt(mm[2], 10) || 1, text });
        i++;
      }
      let idx = 0;
      while (idx < items.length) {
        const part = renderMarkdownList(items, idx, items[idx].indent, depth + 1);
        out.push(part.html);
        idx = part.next;
      }
      continue;
    }
    const buf = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], i)) { buf.push(lines[i].trim()); i++; }
    out.push('<p>' + renderMarkdownInline(buf.join(' '), depth + 1) + '</p>');
  }
  return out.join('\n');
}
function renderEditorPreview() {
  try {
    if (isEditorMarkdown()) {
      $('editorMarkdownPreview').innerHTML = renderMarkdown($('editorText').value);
    } else {
      $('editorPreviewFrame').srcdoc = $('editorText').value;
    }
  } catch (e) {
    // Gagal render dinyatakan apa adanya di area pratinjau — bukan
    // pratinjau kosong/basi yang terlihat seperti berkas kosong.
    $('editorMarkdownPreview').classList.remove('hidden');
    $('editorMarkdownPreview').innerHTML = '<p class="error">Pratinjau gagal dirender: ' + esc(e && e.message ? e.message : 'kesalahan tidak diketahui') + '. Isi berkas tidak berubah — kembali ke Kode untuk mengeditnya.</p>';
  }
}
function syncEditorPreviewUI() {
  const previewable = isEditorPreviewable();
  const on = previewable && editorState.preview;
  editorState.preview = on;
  const btn = $('editorPreviewToggle');
  btn.classList.toggle('hidden', !previewable);
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.innerHTML = faIcon(on ? 'code' : 'eye', 'ic ic-inline') + (on ? ' Kode' : ' Pratinjau');
  $('editorPreviewReload').classList.toggle('hidden', !on);
  $('editorSurface').classList.toggle('hidden', on);
  $('editorPreviewWrap').classList.toggle('hidden', !on);
  $('editorPreviewFrame').classList.toggle('hidden', isEditorMarkdown());
  $('editorMarkdownPreview').classList.toggle('hidden', !isEditorMarkdown());
  $('editorPreviewNote').textContent = isEditorMarkdown()
    ? 'HTML mentah ditampilkan sebagai teks dan tautan berbahaya diblokir; tautan atau gambar relatif mungkin tidak termuat.'
    : 'CSS/JS inline dan CDN jalan; berkas relatif (mis. style.css, gambar lokal) tidak termuat — pakai Hosting untuk situs lengkap.';
  // Kontrol kode tidak relevan saat pratinjau: nonaktifkan konsisten.
  $('editorFindToggle').disabled = on;
  $('editorWrapToggle').disabled = on;
  $('editorFontMinus').disabled = on;
  $('editorFontPlus').disabled = on;
  if (on) setEditorFindOpen(false);
}
function setEditorPreview(on) {
  if (on && !isEditorPreviewable()) return;
  editorState.preview = !!on;
  syncEditorPreviewUI();
  if (editorState.preview) renderEditorPreview();
  else {
    $('editorPreviewFrame').srcdoc = ''; // hentikan script pratinjau
    $('editorMarkdownPreview').innerHTML = '';
    renderEditorHighlight();
  }
  updateEditorStatus();
}
function resetEditorPreview() {
  editorState.preview = false;
  $('editorPreviewFrame').srcdoc = '';
  $('editorMarkdownPreview').innerHTML = '';
  syncEditorPreviewUI();
}
$('editorPreviewToggle').onclick = () => setEditorPreview(!editorState.preview);
$('editorPreviewReload').onclick = () => {
  if (!editorState.preview) return;
  // Kosongkan dulu supaya nilai srcdoc yang sama tetap dirender ulang.
  $('editorPreviewFrame').srcdoc = '';
  $('editorMarkdownPreview').innerHTML = '';
  requestAnimationFrame(() => { if (editorState.preview) renderEditorPreview(); });
};

let editorOpenSeq = 0;
async function openEditor(p, opts = {}) {
  if (!opts.skipDirtyConfirm && !confirmDiscardEditor()) return false;
  // Penjaga urutan (temuan 38): dua berkas dibuka beruntun, yang
  // selesai belakangan tapi diminta lebih dulu tidak boleh menang.
  const seq = ++editorOpenSeq;
  const rootAtStart = opts.root || filesRoot;
  try {
    const d = await api(withFilesRoot('/api/files/read?path=' + encodeURIComponent(p), rootAtStart));
    if (seq !== editorOpenSeq) return false;
    editorPath = d.path;
    const [lang, langLabel] = detectEditorLanguage(d.path);
    const lineCount = d.content.split('\n').length;
    Object.assign(editorState, {
      open: true, path: d.path, root: rootAtStart, lang, langLabel,
      savedContent: d.content, mtimeMs: d.mtimeMs, size: d.size, dirty: false,
      plainLarge: d.content.length > 200 * 1024 || lineCount > 6000,
      findMatches: [], findIndex: -1, findPending: false, preview: false,
    });
    $('editorName').textContent = d.path;
    $('editorLang').textContent = langLabel;
    $('editorText').value = d.content;
    $('editorText').setSelectionRange(0, 0);
    resetEditorPreview(); // berkas baru selalu mulai dari tampilan kode
    editorNotice(editorState.plainLarge
      ? 'Berkas besar ditampilkan tanpa sorotan sintaks agar editor tetap responsif.'
      : '');
    $('editorCard').classList.remove('hidden');
    renderEditorHighlight();
    updateEditorStatus();
    $('editorSurface').scrollTop = 0; $('editorSurface').scrollLeft = 0;
    $('editorCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  } catch (e) { if (seq === editorOpenSeq) toast(e.message, 'error'); return false; }
}

// Buka editor lalu lompat ke baris tertentu (hasil pencarian isi v0.19.0).
async function openEditorAtLine(p, line, root) {
  const ok = await openEditor(p, { root });
  if (!ok) return false;
  const ta = $('editorText');
  const lines = ta.value.split('\n');
  const target = Math.min(Math.max(1, Number(line) || 1), lines.length);
  let offset = 0;
  for (let i = 0; i < target - 1; i++) offset += lines[i].length + 1;
  ta.focus();
  ta.setSelectionRange(offset, offset + (lines[target - 1] || '').length);
  const row = $('editorLines').children[target - 1];
  if (row) $('editorSurface').scrollTop = Math.max(0, row.offsetTop - 60);
  updateEditorStatus();
  return true;
}

async function saveEditor() {
  // Penjaga in-flight: Ctrl+S beruntun / ketuk Simpan dua kali tidak
  // boleh mengirim dua penulisan (yang kedua akan konflik mtime).
  if (!editorState.open || editorState.saving) return;
  const btn = $('editorSave');
  // Tangkap isi + path SEBELUM await: ketikan selama simpan berjalan
  // belum ikut tersimpan, jadi status kotor harus membandingkannya
  // dengan tangkapan ini, bukan menganggap semuanya tersimpan.
  const content = $('editorText').value;
  const path = editorState.path;
  const rootAtStart = editorState.root || filesRoot;
  editorState.saving = true;
  btn.disabled = true;
  try {
    const d = await api(withFilesRoot('/api/files/write', rootAtStart), {
      method: 'POST',
      body: JSON.stringify({ path, content, expectedMtimeMs: editorState.mtimeMs }),
    });
    if (editorState.path === path && editorState.root === rootAtStart) {
      editorState.savedContent = content;
      editorState.mtimeMs = d.mtimeMs; editorState.size = d.size;
      editorState.dirty = $('editorText').value !== content;
    }
    editorNotice('');
    updateEditorStatus();
    toast('Berkas tersimpan', 'success');
    if (rootAtStart === filesRoot) loadFiles(currentPath);
  } catch (e) {
    if (e.status === 409) {
      // Teks editor TIDAK dibuang — pengguna memutuskan sendiri langkahnya.
      editorNotice('Berkas berubah sejak dibuka, jadi simpan ditolak agar perubahan lain tidak tertimpa. Salin isi editor bila perlu, lalu buka ulang berkasnya.');
      toast('Berkas berubah sejak dibuka — salin isinya bila perlu, tutup editor, lalu buka ulang berkasnya', 'error');
    } else toast(e.message, 'error');
  } finally { editorState.saving = false; btn.disabled = false; }
}
$('editorSave').onclick = saveEditor;

// Layar penuh editor memakai Fullscreen API sungguhan (bilah alamat browser
// ikut hilang), sama seperti terminal. Overlay CSS .editor-fullscreen hanya
// cadangan bila API ditolak/tidak tersedia di browser itu.
function syncEditorFullscreenUI(on) {
  editorState.fullscreen = on;
  $('editorCard').classList.toggle('editor-fullscreen', on);
  document.body.classList.toggle('editor-fullscreen-open', on);
  const btn = $('editorFullscreenToggle');
  btn.setAttribute('aria-pressed', String(on));
  btn.innerHTML = faIcon(on ? 'compress' : 'expand', 'ic ic-inline') + (on ? ' Keluar layar penuh' : ' Layar penuh');
  requestAnimationFrame(() => { renderEditorHighlight(); });
}
async function setEditorFullscreen(on) {
  const card = $('editorCard');
  if (!on) {
    if (document.fullscreenElement === card) {
      try { await document.exitFullscreen(); } catch { /* abaikan */ }
    }
    editorState.nativeFullscreen = false;
    syncEditorFullscreenUI(false);
    return;
  }
  // Pasang tata letak layar penuh dulu, lalu minta fullscreen native.
  // Bila permintaan ditolak, overlay CSS tetap jadi layar penuh cadangan.
  syncEditorFullscreenUI(true);
  if (card.requestFullscreen && document.fullscreenElement !== card) {
    try { await card.requestFullscreen({ navigationUI: 'hide' }); }
    catch {
      try { await card.requestFullscreen(); } catch { /* cadangan overlay */ }
    }
  }
  if (editorState.open) syncEditorFullscreenUI(true);
}
// Keluar lewat gestur/tombol sistem browser: samakan keadaan UI editor.
// editorState.nativeFullscreen membedakan fullscreen API dari overlay
// cadangan, yang tidak memicu fullscreenchange sama sekali.
document.addEventListener('fullscreenchange', () => {
  const card = $('editorCard');
  if (document.fullscreenElement === card) {
    editorState.nativeFullscreen = true;
    syncEditorFullscreenUI(true);
  } else if (editorState.nativeFullscreen) {
    editorState.nativeFullscreen = false;
    syncEditorFullscreenUI(false);
  }
});
$('editorFullscreenToggle').onclick = () => setEditorFullscreen(!editorState.fullscreen);

$('editorClose').onclick = async () => {
  if (!confirmDiscardEditor()) return;
  if (editorState.fullscreen) await setEditorFullscreen(false);
  resetEditorPreview();
  editorState.open = false; editorState.dirty = false;
  $('editorCard').classList.add('hidden');
};

$('newFileBtn').onclick = async () => {
  if (!confirmDiscardEditor()) return;
  const name = prompt('Nama berkas baru di folder ini:');
  if (!name || !name.trim()) return;
  const target = (currentPath ? currentPath + '/' : '') + name.trim();
  const rootAtStart = filesRoot;
  const pathAtStart = currentPath;
  try {
    const d = await api(withFilesRoot('/api/files/create', rootAtStart), { method: 'POST', body: JSON.stringify({ path: target }) });
    toast('Berkas baru dibuat', 'success');
    if (rootAtStart === filesRoot) await loadFiles(pathAtStart);
    await openEditor(d.path, { skipDirtyConfirm: true, root: rootAtStart });
  } catch (e) { toast(e.message, 'error'); }
};

$('editorWrapToggle').onclick = () => {
  if (editorState.preview) return;
  editorState.wrap = !editorState.wrap;
  const btn = $('editorWrapToggle');
  btn.classList.toggle('active', editorState.wrap);
  btn.setAttribute('aria-pressed', String(editorState.wrap));
  $('editorSurface').classList.toggle('editor-wrap', editorState.wrap);
  $('editorSurface').classList.toggle('editor-nowrap', !editorState.wrap);
  renderEditorHighlight();
  updateEditorStatus();
};
function setEditorFontSize(px) {
  if (editorState.preview) return;
  editorState.fontSize = Math.min(20, Math.max(11, px));
  $('editorCard').style.setProperty('--editor-font-size', editorState.fontSize + 'px');
  renderEditorHighlight();
  updateEditorStatus();
}
$('editorFontMinus').onclick = () => setEditorFontSize(editorState.fontSize - 1);
$('editorFontPlus').onclick = () => setEditorFontSize(editorState.fontSize + 1);
window.addEventListener('resize', () => { if (editorState.open) syncEditorLayout(); });
window.addEventListener('beforeunload', (e) => {
  if (editorState.open && editorState.dirty) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Cari / Ganti ----------
function computeEditorFind(selectFirst) {
  const q = $('editorFindInput').value;
  const text = $('editorText').value;
  editorState.findMatches = [];
  if (q) {
    const hay = editorState.findCase ? text : text.toLowerCase();
    const needle = editorState.findCase ? q : q.toLowerCase();
    let idx = hay.indexOf(needle);
    while (idx !== -1) { editorState.findMatches.push(idx); idx = hay.indexOf(needle, idx + Math.max(1, needle.length)); }
  }
  if (!editorState.findMatches.length) { editorState.findIndex = -1; editorState.findPending = false; }
  else if (selectFirst) {
    const cur = $('editorText').selectionStart || 0;
    const next = editorState.findMatches.findIndex((m) => m >= cur);
    selectEditorMatch(next === -1 ? 0 : next);
    return;
  } else {
    // Mengetik hanya menghitung + menandai kecocokan terdekat sebagai
    // pending: fokus tetap di kolom cari, seleksi editor tidak disentuh.
    // Enter/Berikutnya/Sebelumnya yang memilihnya (stepEditorMatch).
    const cur = $('editorText').selectionStart || 0;
    const next = editorState.findMatches.findIndex((m) => m >= cur);
    editorState.findIndex = next === -1 ? 0 : next;
    editorState.findPending = true;
  }
  updateEditorFindCount();
}
function updateEditorFindCount() {
  const m = editorState.findMatches.length;
  $('editorFindCount').textContent = m
    ? `${editorState.findIndex + 1} dari ${m}`
    : 'Tidak ditemukan';
}
function stepEditorMatch(dir) {
  // Kecocokan pending (baru diketik) dipilih apa adanya dulu; langkah
  // berikutnya baru maju/mundur dari kecocokan yang sudah terpilih.
  if (editorState.findPending && editorState.findIndex >= 0) selectEditorMatch(editorState.findIndex);
  else selectEditorMatch(editorState.findIndex + dir);
}
function selectEditorMatch(i) {
  const matches = editorState.findMatches;
  if (!matches.length) { updateEditorFindCount(); return; }
  editorState.findPending = false;
  editorState.findIndex = ((i % matches.length) + matches.length) % matches.length;
  const start = matches[editorState.findIndex];
  const ta = $('editorText');
  ta.focus();
  ta.setSelectionRange(start, start + $('editorFindInput').value.length);
  const lineIdx = ta.value.slice(0, start).split('\n').length - 1;
  const row = $('editorLines').children[lineIdx];
  const surface = $('editorSurface');
  if (row) surface.scrollTop = Math.max(0, row.offsetTop - 60);
  if (!editorState.wrap) {
    const col = start - (ta.value.lastIndexOf('\n', start - 1) + 1);
    const charW = editorState.fontSize * 0.6;
    surface.scrollLeft = Math.max(0, col * charW - surface.clientWidth / 2);
  }
  updateEditorFindCount();
  updateEditorStatus();
}
function setEditorFindOpen(on) {
  $('editorFindBar').classList.toggle('hidden', !on);
  $('editorFindToggle').setAttribute('aria-expanded', String(on));
  $('editorFindToggle').classList.toggle('active', on);
  if (on) {
    const sel = $('editorText').value.slice($('editorText').selectionStart, $('editorText').selectionEnd);
    if (sel && !sel.includes('\n')) $('editorFindInput').value = sel;
    computeEditorFind(false);
    $('editorFindInput').focus();
    $('editorFindInput').select();
  }
}
$('editorFindToggle').onclick = () => { if (!editorState.preview) setEditorFindOpen($('editorFindBar').classList.contains('hidden')); };
$('editorFindClose').onclick = () => { setEditorFindOpen(false); $('editorText').focus(); };
$('editorFindInput').addEventListener('input', () => computeEditorFind(false));
$('editorFindInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); stepEditorMatch(e.shiftKey ? -1 : 1); }
});
$('editorFindNext').onclick = () => stepEditorMatch(1);
$('editorFindPrev').onclick = () => stepEditorMatch(-1);
$('editorCaseToggle').onclick = () => {
  editorState.findCase = !editorState.findCase;
  $('editorCaseToggle').classList.toggle('active', editorState.findCase);
  $('editorCaseToggle').setAttribute('aria-pressed', String(editorState.findCase));
  computeEditorFind(false);
};
$('editorReplaceOne').onclick = () => {
  const q = $('editorFindInput').value;
  if (!q || editorState.findIndex < 0) return;
  const start = editorState.findMatches[editorState.findIndex];
  editorReplaceRange(start, start + q.length, $('editorReplaceInput').value);
  computeEditorFind(false);
};
$('editorReplaceAll').onclick = () => {
  const q = $('editorFindInput').value;
  if (!q || !editorState.findMatches.length) return;
  const count = editorState.findMatches.length;
  const ta = $('editorText');
  let next;
  if (editorState.findCase) next = ta.value.split(q).join($('editorReplaceInput').value);
  else next = ta.value.replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => $('editorReplaceInput').value);
  editorReplaceRange(0, ta.value.length, next, ta.selectionStart, ta.selectionStart);
  computeEditorFind(false);
  toast(`${count} teks diganti`, 'success');
};

// ---------- Perilaku mengetik ----------
function editorReplaceRange(start, end, text, selStart, selEnd) {
  const ta = $('editorText');
  ta.focus();
  ta.setRangeText(text, start, end, 'end');
  if (selStart != null) ta.setSelectionRange(selStart, selEnd == null ? selStart : selEnd);
  onEditorInput();
}
$('editorText').addEventListener('input', onEditorInput);
$('editorText').addEventListener('click', updateEditorStatus);
$('editorText').addEventListener('keyup', updateEditorStatus);
document.addEventListener('selectionchange', () => {
  if (editorState.open && document.activeElement === $('editorText')) updateEditorStatus();
});
$('editorText').addEventListener('keydown', (e) => {
  const ta = $('editorText');
  const start = ta.selectionStart; const end = ta.selectionEnd;
  const value = ta.value;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveEditor(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setEditorFindOpen(true); return; }
  if (e.key === 'Escape' && editorState.fullscreen && !editorState.nativeFullscreen) { setEditorFullscreen(false); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    if (!e.shiftKey && start === end) { editorReplaceRange(start, end, '  ', start + 2); return; }
    const selEndLine = value.indexOf('\n', end);
    const blockEnd = selEndLine === -1 ? value.length : selEndLine;
    const block = value.slice(lineStart, blockEnd);
    if (e.shiftKey) {
      const out = block.replace(/^(?: {1,2}|\t)/gm, '');
      const removedFirst = (block.match(/^(?: {1,2}|\t)/) || [''])[0].length;
      editorReplaceRange(lineStart, blockEnd, out,
        Math.max(lineStart, start - removedFirst), Math.max(lineStart, end - (block.length - out.length)));
    } else {
      const indented = block.replace(/^/gm, '  ');
      const lineCount = block.split('\n').length;
      editorReplaceRange(lineStart, blockEnd, indented, start + 2, end + 2 * lineCount);
    }
    return;
  }
  if (e.key === 'Enter' && start === end) {
    e.preventDefault();
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const beforeCursor = value.slice(lineStart, start);
    const indent = (beforeCursor.match(/^[ \t]*/) || [''])[0];
    const trimmed = beforeCursor.trimEnd();
    const opensBlock = /[{[(]$/.test(trimmed) ||
      ((editorState.lang === 'python' || editorState.lang === 'yaml') && trimmed.endsWith(':'));
    const nextChar = value[start] || '';
    if (opensBlock && /[}\])]/.test(nextChar)) {
      const inner = '\n' + indent + '  ';
      editorReplaceRange(start, end, inner + '\n' + indent, start + inner.length);
    } else {
      const insert = '\n' + indent + (opensBlock ? '  ' : '');
      editorReplaceRange(start, end, insert, start + insert.length);
    }
    return;
  }
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = { ')': '(', ']': '[', '}': '{' };
  const quotes = new Set(['"', "'", '`']);
  if (e.key === 'Backspace' && start === end && start > 0) {
    const prev = value[start - 1]; const next = value[start] || '';
    if ((pairs[prev] && pairs[prev] === next) || (quotes.has(prev) && prev === next)) {
      e.preventDefault();
      editorReplaceRange(start - 1, start + 1, '', start - 1);
    }
    return;
  }
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
  const nextChar = value[end] || '';
  const prevChar = start > 0 ? value[start - 1] : '';
  // Ketik karakter penutup yang sudah ada di depan kursor: lewati saja.
  if (start === end && (closers[e.key] || quotes.has(e.key)) && nextChar === e.key) {
    e.preventDefault();
    ta.setSelectionRange(start + 1, start + 1);
    updateEditorStatus();
    return;
  }
  if (pairs[e.key] || quotes.has(e.key)) {
    const close = pairs[e.key] || e.key;
    if (quotes.has(e.key) && /[A-Za-z0-9_]/.test(prevChar)) return; // apostrof dsb.
    if (quotes.has(e.key) && /[A-Za-z0-9_]/.test(nextChar) && start === end) return;
    e.preventDefault();
    if (start !== end) {
      const selected = value.slice(start, end);
      editorReplaceRange(start, end, e.key + selected + close, start + 1, end + 1);
    } else {
      editorReplaceRange(start, end, e.key + close, start + 1);
    }
  }
});
$('fileUp').onclick = () => { const parts = currentPath.split('/').filter(Boolean); parts.pop(); loadFiles(parts.join('/')); };
$('mkdirBtn').onclick = async () => { const n = prompt('Nama folder baru (tanpa garis miring):'); if (!n) return; const rootAtStart = filesRoot; const pathAtStart = currentPath; try { await api(withFilesRoot('/api/files/mkdir', rootAtStart), { method: 'POST', body: JSON.stringify({ path: (pathAtStart ? pathAtStart + '/' : '') + n }) }); toast('Folder dibuat', 'success'); if (rootAtStart === filesRoot) loadFiles(pathAtStart); } catch (e) { toast(e.message, 'error'); } };
// ---------- Unggah multi-berkas + progress (XHR per berkas, berurutan) ----------
// Endpoint server tetap raw-body (?name=) — XHR dipakai supaya dapat
// event progress per berkas. Berkas diunggah SATU PER SATU (antre) agar
// progres jelas dan koneksi HP tidak jebol.
function uploadOne(file, row, uploadPath, uploadRoot) {
  return new Promise((resolve) => {
    const bar = row.querySelector('.meter-fill');
    const label = row.querySelector('.upload-status');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', withFilesRoot('/api/files/upload?path=' + encodeURIComponent(uploadPath) + '&name=' + encodeURIComponent(file.name), uploadRoot));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) { const pct = Math.round((e.loaded / e.total) * 100); bar.style.width = pct + '%'; label.textContent = pct + '%'; }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { bar.style.width = '100%'; label.innerHTML = faIcon('check', 'ic ic-inline') + ' Selesai'; }
      else { let msg = 'Unggahan gagal (kode ' + xhr.status + ')'; try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* abaikan */ } label.innerHTML = faIcon('xmark', 'ic ic-inline') + ' ' + esc(msg); }
      resolve();
    };
    xhr.onerror = () => { label.innerHTML = faIcon('xmark', 'ic ic-inline') + ' Koneksi gagal'; resolve(); };
    xhr.send(file);
  });
}
// Label berkas sebagai tombol keyboard (temuan 41): Enter/Spasi pada
// label unggah/pulihkan membuka pemilih berkas, sama seperti ketukan.
[['uploadLabel', 'uploadInput'], ['restoreLabel', 'restoreInput']].forEach(([labelId, inputId]) => {
  const label = $(labelId);
  if (!label) return;
  label.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(inputId).click(); }
  });
});
let uploadInFlight = false;
// Satu antrean unggah untuk pemilih berkas DAN drag-and-drop (v0.46.0):
// jalur server, konfirmasi timpa, dan progress-nya persis sama.
async function queueUpload(files) {
  if (!files.length) return;
  if (uploadInFlight) { toast('Unggahan sebelumnya masih berjalan — tunggu antreannya selesai', 'error'); return; }
  // Folder tujuan ditangkap sekali: berpindah folder di tengah antrean
  // tidak boleh memindahkan sisa berkas ke folder yang baru dibuka.
  const uploadPath = currentPath;
  const uploadRoot = filesRoot; // antrean terikat root saat mulai, pindah root tidak membelokkannya
  // Unggah menimpa berkas senama: minta konfirmasi dulu, seperti
  // jalur buat/rename/SQLite yang menolak menimpa diam-diam.
  const existing = new Set([...document.querySelectorAll('#fileList .name')].map((el) => (el.dataset.path || '').split('/').pop()));
  const clash = files.filter((f) => existing.has(f.name)).map((f) => f.name);
  if (clash.length && !confirm(clash.length + ' berkas sudah ada di folder ini dan akan ditimpa:\n' + clash.join('\n') + '\n\nLanjutkan unggahan?')) return;
  uploadInFlight = true;
  const list = $('uploadList');
  list.innerHTML = ''; // antrean baru menggantikan daftar lama, tidak menumpuk
  try {
  for (const f of files) {
    const row = document.createElement('div');
    row.className = 'upload-row';
    row.innerHTML = `<div class="row" style="margin-bottom:0"><span>${faIcon('upload', 'ic ic-inline')} ${esc(f.name)}</span><span class="muted">${fmtBytes(f.size)}</span><span class="upload-status muted">Antre…</span></div><div class="meter"><div class="meter-fill" style="width:0%"></div></div>`;
    list.appendChild(row);
    await uploadOne(f, row, uploadPath, uploadRoot);
  }
  } finally { uploadInFlight = false; }
  if (uploadRoot === filesRoot && currentPath === uploadPath) loadFiles(uploadPath);
}
$('uploadInput').onchange = (ev) => {
  const files = [...(ev.target.files || [])];
  ev.target.value = '';
  queueUpload(files);
};
// Drag-and-drop unggah di Berkas (v0.46.0): jatuhkan berkas ke daftar
// berkas = unggah ke folder yang sedang dibuka. Drop di tempat lain
// dicegah supaya browser tidak menavigasi membuka berkas itu.
['dragover', 'drop'].forEach((type) => document.addEventListener(type, (e) => e.preventDefault()));
{
  const fileListEl = $('fileList');
  if (fileListEl) {
    fileListEl.addEventListener('dragenter', (e) => { e.preventDefault(); fileListEl.classList.add('drag-over'); });
    fileListEl.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    fileListEl.addEventListener('dragleave', (e) => { if (!fileListEl.contains(e.relatedTarget)) fileListEl.classList.remove('drag-over'); });
    fileListEl.addEventListener('drop', (e) => {
      e.preventDefault();
      fileListEl.classList.remove('drag-over');
      if (!hasPerm('filesWrite')) { toast('Akunmu tidak punya izin menulis berkas', 'error'); return; }
      const dropped = [...((e.dataTransfer && e.dataTransfer.files) || [])];
      if (dropped.length) queueUpload(dropped);
    });
  }
}

// ---------- Galeri foto + video + audio (di dalam tab Berkas) ----------
let galleryFolderSel = null; // null = folder pertama hasil pindai server
let galleryFolders = []; // kategori folder hasil pindai (chip)
let galleryLoading = false;
let galleryOpener = null;
let galleryOffset = 0;
let galleryTotal = 0;
let galleryItems = []; // item yang sudah dimuat (untuk prev/next pemutar)
let galleryIndex = -1;
const GALLERY_PAGE = 60;
function galleryViewUrl(it) {
  return '/api/gallery/view?folder=' + encodeURIComponent(it.folder || '') + '&path=' + encodeURIComponent(it.path);
}
// Aksi media galeri (v0.44.4): tombol ⋯ di tile + player/viewer membuka
// sheet yang sama — Hapus permanen (konfirmasi nama, tidak bisa dipulihkan),
// Unduh, Bagikan link (panel link berbagi root storage), Info detail.
// Galeri khusus pemilik, jadi aksi ini tidak pernah tampil ke tamu.
let galleryActionItem = null;
let galleryActionOpener = null;
const GALLERY_KIND_LABEL = { image: 'Foto', video: 'Video', audio: 'Audio' };
function galleryRelPath(it) { return it.folder ? it.folder + '/' + it.path : it.path; }
function galleryInfoText(it) {
  const when = it.mtime ? new Date(it.mtime).toLocaleString('id-ID') : 'tidak diketahui';
  return (GALLERY_KIND_LABEL[it.kind] || 'Media') + ' · ' + fmtBytes(it.size || 0)
    + ' · ' + when + ' · /sdcard/' + galleryRelPath(it);
}
function openGalleryActions(it, opener) {
  if (!it) return;
  galleryActionItem = it;
  galleryActionOpener = opener || null;
  $('galleryActionTitle').textContent = it.name;
  $('galleryActionInfo').textContent = galleryInfoText(it);
  const dlg = $('galleryActionDialog');
  if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
  else dlg.setAttribute('open', '');
  $('galleryActDownload').focus();
}
function closeGalleryActions() {
  const dlg = $('galleryActionDialog');
  if (typeof dlg.close === 'function' && dlg.open) dlg.close();
  else dlg.removeAttribute('open');
  if (galleryActionOpener && document.contains(galleryActionOpener)) galleryActionOpener.focus();
  galleryActionOpener = null;
}
$('galleryActionClose').onclick = closeGalleryActions;
$('galleryActDownload').onclick = () => {
  if (!galleryActionItem) return;
  location.href = galleryViewUrl(galleryActionItem) + '&dl=1';
  closeGalleryActions();
};
$('galleryActShare').onclick = () => {
  if (!galleryActionItem) return;
  const rel = galleryRelPath(galleryActionItem);
  closeGalleryActions();
  closeGallery();
  openSharePanel(rel, 'storage');
};
$('galleryActInfo').onclick = () => {
  if (!galleryActionItem) return;
  $('galleryActionInfo').textContent = galleryInfoText(galleryActionItem);
  toast(galleryActionItem.name + ' — ' + galleryInfoText(galleryActionItem), 'success');
};
$('galleryActDelete').onclick = async (e) => {
  const it = galleryActionItem;
  if (!it) return;
  if (!confirm('Hapus ' + it.name + ' permanen? Berkas langsung dihapus dan tidak bisa dipulihkan.')) return;
  await runBusy(e.currentTarget, async () => {
    try {
      await api('/api/gallery/delete', { method: 'POST', body: JSON.stringify({ folder: it.folder || '', path: it.path }) });
      toast(it.name + ' dihapus', 'success');
      closeGalleryActions();
      closeGallery();
      loadGallery(true, true);
    } catch (err) { toast(err.message, 'error'); }
  });
};
$('mpActions').onclick = (e) => openGalleryActions(galleryItems[galleryIndex], e.currentTarget);
$('galleryActions').onclick = (e) => openGalleryActions(galleryItems[galleryIndex], e.currentTarget);
// Thumbnail video: fragmen waktu saja sering tidak melukis frame di
// Chrome Android (ubin kosong, bukti HP pemilik). Jadi: muat metadata
// saat ubin mendekati layar (lazy), seek eksplisit ke 0,1 detik, lalu
// tangkap frame-nya ke canvas menjadi <img>. Bila canvas ditolak
// (taint dsb.) video hasil seek tetap ditampilkan; bila codec tidak
// didukung/gagal, ubin menampilkan ikon + label jujur, tetap bisa diketuk.
let galleryThumbObserver = null;
// Antrean thumbnail video (v0.42.0): maksimal 3 video dimuat+di-seek
// bersamaan — membuka galeri berisi puluhan video tidak lagi
// menembakkan puluhan stream Range sekaligus ke HP server.
const THUMB_MAX_CONCURRENT = 3;
let thumbActive = 0;
const thumbQueue = [];
function pumpThumbQueue() {
  while (thumbActive < THUMB_MAX_CONCURRENT && thumbQueue.length) {
    const tile = thumbQueue.shift();
    if (!document.contains(tile)) continue; // galeri sudah diganti/direset
    const video = tile.querySelector('video');
    if (!video) continue;
    thumbActive++;
    captureVideoThumb(tile, video, () => { thumbActive--; pumpThumbQueue(); });
  }
}
function enqueueVideoThumb(tile) {
  if (tile.dataset.thumbState) return;
  tile.dataset.thumbState = 'loading';
  thumbQueue.push(tile);
  pumpThumbQueue();
}
function captureVideoThumb(tile, video, onDone) {
  let released = false;
  const release = () => { if (!released) { released = true; if (onDone) onDone(); } };
  const state = tile.querySelector('.gal-video-state');
  let settled = false;
  const fail = () => {
    if (settled) return; settled = true; release();
    tile.dataset.thumbState = 'error';
    if (state) {
      state.innerHTML = faIcon('triangle-exclamation', 'ic') + '<span>Thumbnail tidak tersedia</span>';
      state.classList.remove('hidden');
    }
    video.removeAttribute('src'); video.load();
  };
  const timer = setTimeout(fail, 10000);
  const done = () => { settled = true; clearTimeout(timer); tile.dataset.thumbState = 'done'; if (state) state.classList.add('hidden'); release(); };
  video.addEventListener('error', fail, { once: true });
  video.addEventListener('loadedmetadata', () => {
    const d = video.duration;
    if (!isFinite(d) || d <= 0) { fail(); return; }
    try { video.currentTime = Math.min(0.1, d / 2); } catch (e) { fail(); }
  }, { once: true });
  video.addEventListener('seeked', () => {
    if (settled) return;
    if (!video.videoWidth || !video.videoHeight) { fail(); return; }
    try {
      // Plafon kedua sisi (v0.42.0): video potret tinggi tidak menghasilkan canvas raksasa.
      const scale = Math.min(1, 320 / video.videoWidth, 320 / video.videoHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = document.createElement('img');
      img.className = 'gal-thumb';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.src = canvas.toDataURL('image/jpeg', 0.72);
      tile.insertBefore(img, video);
      video.classList.add('hidden');
      video.removeAttribute('src'); video.load();
    } catch (e) {
      // Canvas ditolak: frame hasil seek di elemen video tetap terlihat.
    }
    done();
  }, { once: true });
  video.src = video.dataset.src;
  video.load();
}
function hydrateVideoThumbs(scope) {
  const tiles = [...scope.querySelectorAll('.gal-item[data-gkind="video"]:not([data-thumb-state])')];
  if (!tiles.length) return;
  const start = (tile) => enqueueVideoThumb(tile);
  if (!('IntersectionObserver' in window)) { tiles.forEach(start); return; }
  if (!galleryThumbObserver) {
    galleryThumbObserver = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { galleryThumbObserver.unobserve(en.target); start(en.target); } });
    }, { rootMargin: '240px' });
  }
  tiles.forEach((t) => galleryThumbObserver.observe(t));
}

// ---------- Pemutar media custom (v0.39.0) ----------
// Kontrol bawaan browser dimatikan (tanpa atribut controls); semua
// kontrol di bawah ini milik KeiNode. Streaming tetap Range dari server.
const MP_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
let mpMedia = null; // elemen <video>/<audio> aktif
let mpKind = null;
let mpHideTimer = null;
let mpSeeking = false;
function mpFmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), d = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(d).padStart(2, '0');
}
function mpShowControls() {
  $('galleryPlayer').classList.remove('controls-hidden');
  clearTimeout(mpHideTimer);
  if (mpKind === 'video' && mpMedia && !mpMedia.paused && !mpMedia.ended) {
    mpHideTimer = setTimeout(() => {
      // Fokus keyboard masih di dalam kontrol: jangan sembunyikan
      // kontrol yang sedang dipakai — jadwalkan pemeriksaan ulang.
      if ($('galleryPlayer').contains(document.activeElement)) { mpShowControls(); return; }
      $('galleryPlayer').classList.add('controls-hidden');
    }, 2600);
  }
}
function mpSyncPlayBtn() {
  const playing = mpMedia && !mpMedia.paused && !mpMedia.ended;
  $('mpPlay').innerHTML = faIcon(playing ? 'pause' : 'play', 'ic');
  $('mpPlay').setAttribute('aria-label', playing ? 'Jeda' : 'Putar');
  $('mpBigPlay').classList.toggle('hidden', !!playing);
}
function mpSyncSeek() {
  if (!mpMedia) return;
  const dur = mpMedia.duration;
  $('mpCurrent').textContent = mpFmtTime(mpMedia.currentTime);
  $('mpDuration').textContent = mpFmtTime(dur);
  const seek = $('mpSeek');
  if (!mpSeeking && isFinite(dur) && dur > 0) seek.value = Math.round((mpMedia.currentTime / dur) * 1000);
  const played = isFinite(dur) && dur > 0 ? (mpMedia.currentTime / dur) * 100 : 0;
  let buffered = 0;
  try {
    if (mpMedia.buffered && mpMedia.buffered.length && isFinite(dur) && dur > 0) {
      buffered = (mpMedia.buffered.end(mpMedia.buffered.length - 1) / dur) * 100;
    }
  } catch (e) { /* buffered belum siap */ }
  seek.style.setProperty('--mp-played', played + '%');
  seek.style.setProperty('--mp-buffered', Math.max(buffered, played) + '%');
  seek.setAttribute('aria-valuetext', mpFmtTime(mpMedia.currentTime) + ' dari ' + mpFmtTime(dur));
}
function mpSyncVolume() {
  if (!mpMedia) return;
  const muted = mpMedia.muted || mpMedia.volume === 0;
  $('mpMute').innerHTML = faIcon(muted ? 'volume-xmark' : 'volume-high', 'ic');
  $('mpMute').setAttribute('aria-label', muted ? 'Bunyikan' : 'Bisukan');
  const vol = $('mpVolume');
  vol.value = Math.round((muted ? 0 : mpMedia.volume) * 100);
  vol.style.setProperty('--mp-vol', vol.value + '%');
}
function mpTogglePlay() {
  if (!mpMedia) return;
  if (mpMedia.paused || mpMedia.ended) {
    const pr = mpMedia.play();
    // AbortError = putar dibatalkan pause/ganti media yang sah,
    // bukan kegagalan codec — jangan tampilkan error palsu.
    if (pr && pr.catch) pr.catch((e) => { if (!e || e.name !== 'AbortError') mpShowError(); });
  } else mpMedia.pause();
  mpShowControls();
}
function mpShowError() {
  const err = $('mpError');
  err.textContent = (mpKind === 'audio' ? 'Audio' : 'Video') + ' tidak dapat diputar di browser ini — codec mungkin tidak didukung, atau berkas melebihi batas putar panel. Unduh lalu putar di aplikasi HP.';
  err.classList.remove('hidden');
  $('mpBigPlay').classList.add('hidden');
}
function mpStopMedia(el) {
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
}
function mpBindMedia(el) {
  if (el.dataset.mpBound) return;
  el.dataset.mpBound = '1';
  el.controls = false;
  ['play', 'pause', 'ended'].forEach((ev) => el.addEventListener(ev, () => { if (mpMedia === el) { mpSyncPlayBtn(); mpShowControls(); } }));
  ['timeupdate', 'durationchange', 'loadedmetadata', 'progress', 'seeked'].forEach((ev) => el.addEventListener(ev, () => { if (mpMedia === el) mpSyncSeek(); }));
  el.addEventListener('volumechange', () => { if (mpMedia === el) mpSyncVolume(); });
  el.addEventListener('error', () => { if (mpMedia === el && el.getAttribute('src')) mpShowError(); });
}
function openGalleryItem(index, opener) {
  const it = galleryItems[index];
  if (!it) return;
  galleryIndex = index;
  if (opener) galleryOpener = opener;
  const isVideo = it.kind === 'video';
  const isAudio = it.kind === 'audio';
  const isMedia = isVideo || isAudio;
  $('galleryFull').classList.toggle('hidden', isMedia);
  $('galleryPlayer').classList.toggle('hidden', !isMedia);
  $('galleryFooter').classList.toggle('hidden', isMedia);
  $('galleryName').textContent = it.name;
  $('galleryDownload').href = galleryViewUrl(it) + '&dl=1';
  if (isMedia) {
    mpKind = it.kind;
    mpMedia = isVideo ? $('galleryVideo') : $('galleryAudio');
    mpStopMedia(isVideo ? $('galleryAudio') : $('galleryVideo'));
    $('galleryFull').src = '';
    $('galleryVideo').classList.toggle('hidden', !isVideo);
    $('galleryAudio').classList.add('hidden');
    $('mpArtwork').classList.toggle('hidden', !isAudio);
    $('mpTitle').textContent = it.name;
    $('mpDownload').href = galleryViewUrl(it) + '&dl=1';
    $('mpError').classList.add('hidden');
    $('mpFullscreen').classList.toggle('hidden', !isVideo);
    $('mpPrev').disabled = index <= 0;
    $('mpNext').disabled = index >= galleryItems.length - 1;
    mpBindMedia(mpMedia);
    mpMedia.controls = false;
    mpMedia.src = galleryViewUrl(it);
    mpMedia.playbackRate = MP_SPEEDS[Number($('mpSpeed').dataset.idx || 2)];
    $('mpSeek').value = 0;
    mpSyncSeek(); mpSyncVolume(); mpSyncPlayBtn();
    $('galleryNote').classList.add('hidden');
    mpShowControls();
  } else {
    mpMedia = null; mpKind = null;
    mpStopMedia($('galleryVideo'));
    mpStopMedia($('galleryAudio'));
    $('galleryFull').src = galleryViewUrl(it);
    $('galleryFull').alt = it.name;
    $('galleryNote').classList.remove('hidden');
    $('galleryNote').textContent = 'Foto besar dapat lambat dimuat karena pratinjau memakai berkas asli.';
  }
  $('galleryOverlay').classList.remove('hidden');
  trapFocus($('galleryOverlay'), opener || galleryOpener);
  (isMedia ? $('mpPlay') : $('galleryClose')).focus();
}
$('mpPlay').onclick = mpTogglePlay;
$('mpBigPlay').onclick = mpTogglePlay;
$('mpStage').addEventListener('click', (e) => {
  if (e.target === $('galleryVideo') || e.target === $('mpArtwork')) mpTogglePlay();
});
$('mpSeek').addEventListener('input', () => {
  mpSeeking = true;
  if (mpMedia && isFinite(mpMedia.duration) && mpMedia.duration > 0) {
    $('mpCurrent').textContent = mpFmtTime(($('mpSeek').value / 1000) * mpMedia.duration);
    $('mpSeek').style.setProperty('--mp-played', ($('mpSeek').value / 10) + '%');
    $('mpSeek').setAttribute('aria-valuetext', mpFmtTime(($('mpSeek').value / 1000) * mpMedia.duration) + ' dari ' + mpFmtTime(mpMedia.duration));
  }
  mpShowControls();
});
$('mpSeek').addEventListener('change', () => {
  if (mpMedia && isFinite(mpMedia.duration) && mpMedia.duration > 0) {
    mpMedia.currentTime = ($('mpSeek').value / 1000) * mpMedia.duration;
  }
  mpSeeking = false;
  mpShowControls();
});
$('mpMute').onclick = () => { if (mpMedia) { mpMedia.muted = !mpMedia.muted; mpSyncVolume(); } };
$('mpVolume').addEventListener('input', () => {
  if (!mpMedia) return;
  mpMedia.volume = $('mpVolume').value / 100;
  mpMedia.muted = mpMedia.volume === 0;
  mpSyncVolume();
});
$('mpSpeed').dataset.idx = '2';
function mpSyncSpeedLabel() {
  const idx = Number($('mpSpeed').dataset.idx || 2);
  const label = String(MP_SPEEDS[idx]).replace('.', ',') + '×';
  $('mpSpeed').textContent = label;
  $('mpSpeed').setAttribute('aria-label', 'Kecepatan putar: ' + label + ' — ketuk untuk ganti');
  $('mpSpeed').title = 'Kecepatan putar: ' + label + ' — ketuk untuk ganti';
}
mpSyncSpeedLabel();
$('mpSpeed').onclick = () => {
  const idx = (Number($('mpSpeed').dataset.idx || 2) + 1) % MP_SPEEDS.length;
  $('mpSpeed').dataset.idx = String(idx);
  mpSyncSpeedLabel();
  if (mpMedia) mpMedia.playbackRate = MP_SPEEDS[idx];
};
$('mpPrev').onclick = () => openGalleryItem(galleryIndex - 1);
$('mpNext').onclick = () => openGalleryItem(galleryIndex + 1);
$('mpFullscreen').onclick = async () => {
  const player = $('galleryPlayer');
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (player.requestFullscreen) await player.requestFullscreen();
    else if ($('galleryVideo').webkitEnterFullscreen) $('galleryVideo').webkitEnterFullscreen();
  } catch (e) { /* fullscreen ditolak browser: pemutar tetap tampil */ }
};
$('mpClose').onclick = () => closeGallery();
// pointermove di atas pemutar bisa sangat rapat; mpShowControls
// membongkar-pasang timer sembunyi tiap panggilan, jadi reset timer
// cukup tiap 300ms (timer sembunyi sendiri 2600ms). Kontrol yang
// sedang tersembunyi tetap dimunculkan seketika.
let mpLastShow = 0;
$('galleryPlayer').addEventListener('pointermove', () => {
  const now = performance.now();
  if (now - mpLastShow < 300 && !$('galleryPlayer').classList.contains('controls-hidden')) return;
  mpLastShow = now;
  mpShowControls();
}, { passive: true });
$('galleryPlayer').addEventListener('pointerdown', mpShowControls, { passive: true });
$('galleryPlayer').addEventListener('focusin', mpShowControls);

function renderGalleryFolders(activeId) {
  // Chip kategori = folder hasil pindai server, satu baris bisa digeser.
  $('galleryRoots').innerHTML = galleryFolders.map((f) => {
    const c = f.counts || {};
    const detail = `${f.path} — ${c.image || 0} foto, ${c.video || 0} video, ${c.audio || 0} audio`;
    return `<button class="btn small chip gal-folder-chip${f.id === activeId ? ' active' : ''}" data-folder="${esc(f.id)}" title="${esc(detail)}" aria-label="${esc(detail)}" aria-pressed="${f.id === activeId}">${esc(f.label || f.name)} <span class="gal-folder-count">${f.total}</span></button>`;
  }).join('');
  $('galleryRoots').querySelectorAll('[data-folder]').forEach((b) => {
    b.onclick = () => { galleryFolderSel = b.dataset.folder; loadGallery(true, false); };
  });
}
async function loadGallery(reset, scanFolders) {
  // Ketuk Muat Lagi dua kali tidak boleh mengambil halaman yang sama
  // dua kali (duplikat) atau melompat offset (foto terlewat).
  // Pindai folder hanya saat galeri dibuka; ganti folder/halaman
  // berikutnya hanya memuat folder terpilih (anti lag).
  if (galleryLoading) return;
  galleryLoading = true;
  $('galleryMore').disabled = true;
  if (reset) { galleryOffset = 0; galleryItems = []; $('galleryGrid').innerHTML = ''; }
  try {
    const qs = `?limit=${GALLERY_PAGE}&offset=${galleryOffset}`
      + (galleryFolderSel != null ? '&folder=' + encodeURIComponent(galleryFolderSel) : '')
      + (scanFolders ? '&folders=1' : '');
    const d = await api('/api/gallery' + qs);
    galleryTotal = d.total;
    if (Array.isArray(d.folders)) galleryFolders = d.folders;
    if (d.folder) galleryFolderSel = d.folder.id;
    renderGalleryFolders(galleryFolderSel);
    const shown = Math.min(galleryOffset + GALLERY_PAGE, d.total);
    $('galleryInfo').textContent = d.total
      ? `${d.total} media di ${d.folder ? d.folder.path : ''} — menampilkan ${shown}${d.truncated ? ' (pindai dibatasi, sebagian folder mungkin tidak tampil)' : ''}`
      : 'Tidak ada folder berisi foto, video, atau audio yang ditemukan. Jalankan termux-setup-storage sekali di Termux bila belum.';
    if (reset && d.total === 0) $('galleryGrid').innerHTML = emptyState('image', 'Tidak ada media di folder ini. Pilih folder lain di atas.');
    const baseIdx = galleryItems.length;
    $('galleryGrid').insertAdjacentHTML('beforeend', d.items.map((it, i) => {
      const tile = it.kind === 'audio'
        ? `<button class="gal-item gal-audio" data-gpath="${esc(it.path)}" data-gfolder="${esc(it.folder || '')}" data-gname="${esc(it.name)}" data-gkind="audio" aria-label="Audio ${esc(it.name)}"><span class="gal-audio-icon" aria-hidden="true">${faIcon('play', 'ic')}</span><span class="gal-audio-name">${esc(it.name)}</span><span class="gal-kind">Audio · ${esc(fmtBytes(it.size || 0))}</span></button>`
        : it.kind === 'video'
        ? `<button class="gal-item" data-gpath="${esc(it.path)}" data-gfolder="${esc(it.folder || '')}" data-gname="${esc(it.name)}" data-gkind="video" aria-label="Video ${esc(it.name)}"><video preload="none" muted playsinline data-src="${galleryViewUrl(it)}"></video><span class="gal-video-state" aria-hidden="true">${faIcon('image', 'ic')}<span>Memuat thumbnail…</span></span><span class="gal-play" aria-hidden="true">${faIcon('play', 'ic')}</span><span class="gal-kind">Video · ${esc(fmtBytes(it.size || 0))}</span></button>`
        : `<button class="gal-item" data-gpath="${esc(it.path)}" data-gfolder="${esc(it.folder || '')}" data-gname="${esc(it.name)}" data-gkind="image" aria-label="${esc(it.name)}"><img loading="lazy" decoding="async" src="${galleryViewUrl(it)}" alt="${esc(it.name)}"></button>`;
      return `<div class="gal-tile">${tile}<button type="button" class="gal-action-btn" data-gal-act="${baseIdx + i}" aria-label="Aksi untuk ${esc(it.name)}" title="Aksi">${faIcon('ellipsis', 'ic')}</button></div>`;
    }).join(''));
    galleryItems = galleryItems.concat(d.items);
    hydrateVideoThumbs($('galleryGrid'));
    $('galleryGrid').querySelectorAll('.gal-item').forEach((el, idx) => el.onclick = () => openGalleryItem(idx, el));
    $('galleryGrid').querySelectorAll('[data-gal-act]').forEach((b) => b.onclick = () => openGalleryActions(galleryItems[Number(b.dataset.galAct)], b));
    galleryOffset += d.items.length;
    $('galleryMore').classList.toggle('hidden', galleryOffset >= galleryTotal);
  } catch (e) { $('galleryInfo').textContent = 'Gagal memuat galeri: ' + e.message; }
  finally { galleryLoading = false; $('galleryMore').disabled = false; }
}
$('galleryMore').onclick = () => loadGallery(false, false);
function closeGallery() {
  if ($('galleryOverlay').classList.contains('hidden')) return;
  $('galleryOverlay').classList.add('hidden');
  $('galleryFull').src = '';
  const vid = $('galleryVideo');
  if (vid) { vid.pause(); vid.removeAttribute('src'); vid.load(); }
  const aud = $('galleryAudio');
  if (aud) { aud.pause(); aud.removeAttribute('src'); aud.load(); }
  clearTimeout(mpHideTimer);
  mpMedia = null; mpKind = null; galleryIndex = -1;
  $('galleryPlayer').classList.add('hidden');
  $('galleryPlayer').classList.remove('controls-hidden');
  releaseFocusTrap(false);
  if (galleryOpener && document.contains(galleryOpener)) galleryOpener.focus();
  galleryOpener = null;
}
$('galleryClose').onclick = closeGallery;
$('galleryOverlay').addEventListener('click', (e) => { if (e.target === $('galleryOverlay')) closeGallery(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeGallery(); return; }
  if ($('galleryOverlay').classList.contains('hidden') || !mpMedia) return;
  const tag = (e.target && e.target.tagName) || '';
  if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'INPUT') { e.preventDefault(); mpTogglePlay(); }
  else if (e.key === 'ArrowRight' && tag !== 'INPUT') { e.preventDefault(); mpMedia.currentTime = Math.min((mpMedia.duration || 0), mpMedia.currentTime + 5); mpShowControls(); }
  else if (e.key === 'ArrowLeft' && tag !== 'INPUT') { e.preventDefault(); mpMedia.currentTime = Math.max(0, mpMedia.currentTime - 5); mpShowControls(); }
  else if (e.key === 'ArrowUp' && tag !== 'INPUT') { e.preventDefault(); mpMedia.muted = false; mpMedia.volume = Math.min(1, mpMedia.volume + 0.1); }
  else if (e.key === 'ArrowDown' && tag !== 'INPUT') { e.preventDefault(); mpMedia.volume = Math.max(0, mpMedia.volume - 0.1); }
  else if (e.key === 'm' || e.key === 'M') { mpMedia.muted = !mpMedia.muted; mpSyncVolume(); }
  else if ((e.key === 'f' || e.key === 'F') && mpKind === 'video') $('mpFullscreen').click();
});
$('viewListBtn').onclick = () => {
  $('viewListBtn').classList.add('active'); $('viewGalleryBtn').classList.remove('active');
  $('viewListBtn').setAttribute('aria-pressed', 'true'); $('viewGalleryBtn').setAttribute('aria-pressed', 'false');
  $('galleryView').classList.add('hidden'); $('fileList').classList.remove('hidden');
};
$('viewGalleryBtn').onclick = () => {
  $('viewGalleryBtn').classList.add('active'); $('viewListBtn').classList.remove('active');
  $('viewGalleryBtn').setAttribute('aria-pressed', 'true'); $('viewListBtn').setAttribute('aria-pressed', 'false');
  $('fileList').classList.add('hidden'); $('galleryView').classList.remove('hidden');
  loadGallery(true, true);
};

// ---------- Panel Server ----------
// Konsol proses: log live + kirim perintah ke stdin (v0.13.0).
// openProcessLog dipakai tombol Konsol di kartu server DAN tombol Log
// di kartu situs Hosting — mekanisme yang sama persis.
let consoleName = null;
let consoleAdopted = false;
// Sparkline mini dari deret angka (null = celah, bukan garis karangan) —
// gaya sama dengan sparkline dashboard (polyline biru di viewBox 300x60).
function drawMiniSpark(svg, meta, values, unit) {
  const nums = values.filter((v) => v != null);
  if (nums.length < 2) { svg.innerHTML = ''; meta.textContent = 'Belum ada data'; return; }
  const W = 300, H = 60, PAD = 5;
  let min = Math.min(...nums);
  let max = Math.max(...nums);
  if (max - min < 1) { max = min + 1; }
  const segs = [];
  let cur = [];
  values.forEach((v, i) => {
    if (v == null) { if (cur.length) segs.push(cur); cur = []; return; }
    const x = PAD + (i / Math.max(1, values.length - 1)) * (W - 2 * PAD);
    const y = H - PAD - ((v - min) / (max - min)) * (H - 2 * PAD);
    cur.push(x.toFixed(1) + ',' + y.toFixed(1));
  });
  if (cur.length) segs.push(cur);
  svg.innerHTML = segs.filter((s) => s.length > 1).map((s) => `<polyline points="${s.join(' ')}" fill="none" style="stroke:var(--focus)" stroke-width="2" stroke-linejoin="round"/>`).join('');
  meta.textContent = `Terendah ${min}${unit} · Tertinggi ${max}${unit} · Terakhir ${nums[nums.length - 1]}${unit}`;
}
// Gambar dua sparkline konsol (CPU + RAM) dari statsHistory proses
// konsol — data datang dari polling daftar proses (refreshProcStats).
function drawConsoleSparks() {
  if (!consoleName) return;
  const pr = lastProcList.find((x) => x.name === consoleName);
  const hist = (pr && pr.statsHistory) || [];
  drawMiniSpark($('consCpuSpark'), $('consCpuMeta'), hist.map((h) => h.cpu), '%');
  drawMiniSpark($('consRamSpark'), $('consRamMeta'), hist.map((h) => h.memMB), ' MB');
}
let consoleLogSeq = 0;
let consoleLogInFlight = null; // { name, promise }
function refreshConsoleLog() {
  if (!consoleName) return Promise.resolve();
  // Polling 2 detik tidak menumpuk permintaan server yang sama
  // (v0.47.1); ganti server tetap meminta yang baru.
  if (consoleLogInFlight && consoleLogInFlight.name === consoleName) {
    return consoleLogInFlight.promise;
  }
  const promise = refreshConsoleLogNow().finally(() => {
    if (consoleLogInFlight && consoleLogInFlight.promise === promise) consoleLogInFlight = null;
  });
  consoleLogInFlight = { name: consoleName, promise };
  return promise;
}
async function refreshConsoleLogNow() {
  // Penjaga urutan (temuan 38): polling 2 detik + ganti server bisa
  // membuat log server lama mendarat sesudah log server baru.
  const seq = ++consoleLogSeq;
  const nameAtStart = consoleName;
  try {
    const d = await api('/api/processes/logs?name=' + encodeURIComponent(nameAtStart));
    if (seq !== consoleLogSeq || consoleName !== nameAtStart) return;
    const pre = $('logText');
    const text = (d.logs || []).join('\n') || 'Log kosong. Server belum berjalan atau sudah berhenti.';
    // Lewati penulisan ulang bila isi sama (v0.42.0): polling 2 detik
    // tidak memaksa layout ulang <pre> besar tanpa perubahan.
    if (pre.textContent !== text) {
      const nearBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;
      pre.textContent = text;
      if (nearBottom) pre.scrollTop = pre.scrollHeight;
    }
    drawConsoleSparks();
  } catch { /* abaikan — polling berikutnya mencoba lagi */ }
}
async function openProcessLog(name) {
  consoleName = name;
  const pr = (typeof lastProcList !== 'undefined' ? lastProcList : []).find((x) => x.name === name);
  consoleAdopted = !!(pr && pr.adopted);
  $('logTitle').innerHTML = 'Konsol: ' + esc(name) + ' ' + guideBtn('konsol');
  // Proses adopsi tidak punya stdin yang bisa dijangkau — katakan
  // jujur di UI dan nonaktifkan baris perintahnya.
  $('consoleInput').disabled = consoleAdopted;
  $('consoleSend').disabled = consoleAdopted;
  $('consoleNote').textContent = !isOwner()
    ? 'Akun terbatas hanya dapat membaca log konsol ini. Log diperbarui otomatis.'
    : consoleAdopted
      ? 'Server berasal dari sesi KeiNode sebelumnya, jadi konsol hanya dapat membaca log. Jalankan ulang server untuk mengirim perintah.'
      : 'Perintah dikirim satu baris ke server. Log diperbarui otomatis.';
  $('logCard').classList.remove('hidden');
  await refreshConsoleLog();
  // Konsol dibuka terlihat + terfokus (v0.38.0): kartu bisa jauh di
  // bawah daftar server, jadi gulir ke judulnya dan pindahkan fokus.
  $('logCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('logTitle').focus({ preventScroll: true });
  const pre = $('logText');
  pre.scrollTop = pre.scrollHeight;
}
// Polling konsol: tiap 2 detik selama tab Panel Server aktif & konsol terbuka.
setInterval(() => {
  if (!consoleName) return;
  if ($('tab-processes').classList.contains('hidden')) return;
  if ($('logCard').classList.contains('hidden')) return;
  refreshConsoleLog();
}, 2000);
async function sendConsoleInput() {
  if (!consoleName || consoleAdopted) return;
  const input = $('consoleInput').value;
  const nameAtStart = consoleName;
  try {
    await api('/api/processes/' + encodeURIComponent(nameAtStart) + '/console', { method: 'POST', body: JSON.stringify({ input }) });
    // Ketikan baru selama pengiriman berjalan tidak boleh tertelan
    // (temuan 38): kosongkan hanya bila isinya masih persis yang terkirim.
    if ($('consoleInput').value === input) $('consoleInput').value = '';
    setTimeout(refreshConsoleLog, 300);
  } catch (e) { toast(e.message, 'error'); }
}
$('consoleSend').onclick = sendConsoleInput;
$('consoleInput').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); sendConsoleInput(); } });
// Ekstra konsol (v0.14.0): bersihkan log (buffer memori server) +
// unduh log sebagai .txt (murni sisi klien, dari teks yang tampil).
$('consoleClear').onclick = async () => {
  if (!consoleName) return;
  if (!confirm(`Kosongkan log konsol "${consoleName}"? Isi log saat ini akan hilang.`)) return;
  try {
    await api('/api/processes/' + encodeURIComponent(consoleName) + '/log-clear', { method: 'POST', body: '{}' });
    toast('Log konsol dikosongkan', 'success');
    refreshConsoleLog();
  } catch (e) { toast(e.message, 'error'); }
};
$('consoleDownload').onclick = () => {
  if (!consoleName) return;
  const blob = new Blob([$('logText').textContent || ''], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'keinode-log-' + consoleName + '.txt';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// Badge + baris detail kesehatan layanan (v0.20.0). running=false ->
// Mati (tidak diperiksa); belum pernah dicek -> Belum dicek.
function healthBadgeHtml(health, running) {
  if (!health) return '';
  if (!running) return ' <span class="badge health-off">Kesehatan: Mati</span>';
  if (health.status === 'up') return ' <span class="badge health-up">Sehat</span>';
  if (health.status === 'down') return ' <span class="badge health-down">Bermasalah</span>';
  return ' <span class="badge health-unknown">Belum dicek</span>';
}
function healthLineHtml(health, running) {
  if (!health || !running || !health.checkedAt) return '';
  const when = new Date(health.checkedAt).toLocaleTimeString('id-ID');
  const what = health.httpCode
    ? `HTTP ${health.httpCode}`
    : health.error === 'timeout' ? 'tidak menjawab' : 'koneksi ditolak';
  const ms = health.ms == null ? '' : ` · ${health.ms} ms`;
  return `<div class="muted health-line">${faIcon('gauge-high', 'ic ic-inline')} Kesehatan: ${esc(what)}${ms} · terakhir dicek ${esc(when)}</div>`;
}
async function checkHealthNow(key, reload) {
  try {
    await api('/api/health/check', { method: 'POST', body: JSON.stringify({ key }) });
    toast('Kesehatan layanan diperiksa', 'success');
  } catch (e) { toast(e.message, 'error'); }
  reload();
}
function fmtUptime(sec) {
  if (sec == null) return '—';
  if (sec < 60) return sec + ' detik';
  if (sec < 3600) return Math.floor(sec / 60) + ' menit';
  if (sec < 86400) return Math.floor(sec / 3600) + ' jam ' + Math.floor((sec % 3600) / 60) + ' menit';
  return Math.floor(sec / 86400) + ' hari ' + Math.floor((sec % 86400) / 3600) + ' jam';
}
// Bar statistik live satu server: CPU (bar relatif 100%) + RAM
// (bar relatif ke batas lunak bila ada, selain itu teks saja).
// Nilai null dari server ditampilkan '—', bukan angka karangan.
function procStatsHtml(pr) {
  if (pr.status !== 'running') return '';
  const st = pr.stats || {};
  const cpuTxt = st.cpuPercent == null ? '—' : st.cpuPercent + '%';
  const cpuW = st.cpuPercent == null ? 0 : Math.min(100, st.cpuPercent);
  const memTxt = st.memMB == null ? '—' : st.memMB + ' MB';
  let memBar = '';
  if (st.memMB != null && pr.memLimitMB > 0) {
    const pct = Math.min(100, Math.round((st.memMB / pr.memLimitMB) * 100));
    memBar = `<div class="meter"><div class="meter-fill ${meterTone(pct)}" data-meter="mem" style="width:${pct}%"></div></div>`;
  }
  return `<div class="proc-stats" data-stats-for="${esc(pr.name)}">
    <div class="muted">${faIcon('microchip', 'ic ic-inline')} CPU <strong data-stat="cpu">${cpuTxt}</strong> · ${faIcon('memory', 'ic ic-inline')} RAM <strong data-stat="mem">${memTxt}</strong>${pr.memLimitMB > 0 ? ` / batas lunak ${pr.memLimitMB} MB` : ''} · ${faIcon('clock', 'ic ic-inline')} waktu aktif <strong data-stat="up">${fmtUptime(st.uptimeSec)}</strong></div>
    <div class="meter"><div class="meter-fill ${st.cpuPercent == null ? '' : meterTone(cpuW)}" data-meter="cpu" style="width:${cpuW}%"></div></div>${memBar}</div>`;
}
// Segarkan HANYA baris statistik kartu yang sudah ada (tanpa render
// ulang seluruh kartu) — polling live Panel Server tiap 3 detik.
let anyInstallingRendered = false;
let procStatsInFlight = false;
async function refreshProcStats() {
  if ($('tab-processes').classList.contains('hidden') || procStatsInFlight) return;
  procStatsInFlight = true;
  try {
    const list = await api('/api/processes');
    widgetData.processes = list; updateWidgetBodies('processes');
    const prev = lastProcList;
    lastProcList = list;
    // Status instal berubah (mulai/selesai) -> render ulang kartu penuh
    // supaya badge 'menginstal…' dan tombol Start/Instal ikut berubah;
    // polling biasa hanya menyentuh baris statistik.
    const anyInst = list.some((pr) => pr.installing);
    if (anyInst !== anyInstallingRendered) { anyInstallingRendered = anyInst; loadProcesses(); return; }
    // Status/pid/kesehatan berubah (crash, restart, badge sehat) juga
    // butuh render penuh — polling statistik saja akan membiarkan badge
    // dan tombol basi. Meter yang baru harus muncul pun sama.
    const structuralChange = prev.length !== list.length || list.some((pr) => {
      const old = prev.find((x) => x.name === pr.name);
      if (!old) return true;
      if (old.status !== pr.status || (old.pid || null) !== (pr.pid || null)) return true;
      if (JSON.stringify(old.health || null) !== JSON.stringify(pr.health || null)) return true;
      const el = document.querySelector(`[data-stats-for="${CSS.escape(pr.name)}"]`);
      if (pr.status === 'running' && !el) return true;
      if (el && pr.memLimitMB > 0 && pr.stats && pr.stats.memMB != null && !el.querySelector('[data-meter="mem"]')) return true;
      return false;
    });
    if (structuralChange) { loadProcesses(); return; }
    for (const pr of list) {
      const el = document.querySelector(`[data-stats-for="${CSS.escape(pr.name)}"]`);
      if (el && pr.stats) {
        const cpu = el.querySelector('[data-stat="cpu"]');
        const mem = el.querySelector('[data-stat="mem"]');
        const up = el.querySelector('[data-stat="up"]');
        if (cpu) cpu.textContent = pr.stats.cpuPercent == null ? '—' : pr.stats.cpuPercent + '%';
        if (mem) mem.textContent = pr.stats.memMB == null ? '—' : pr.stats.memMB + ' MB';
        if (up) up.textContent = fmtUptime(pr.stats.uptimeSec);
        // Lebar + nada meter ikut segar, bukan hanya angka teksnya.
        const cpuFill = el.querySelector('[data-meter="cpu"]');
        if (cpuFill) {
          const w = pr.stats.cpuPercent == null ? 0 : Math.min(100, pr.stats.cpuPercent);
          cpuFill.style.width = w + '%';
          cpuFill.className = 'meter-fill' + (pr.stats.cpuPercent == null ? '' : ' ' + meterTone(w));
        }
        const memFill = el.querySelector('[data-meter="mem"]');
        if (memFill && pr.memLimitMB > 0 && pr.stats.memMB != null) {
          const pct = Math.min(100, Math.round((pr.stats.memMB / pr.memLimitMB) * 100));
          memFill.style.width = pct + '%';
          memFill.className = 'meter-fill ' + meterTone(pct);
        }
      }
    }
  } catch { /* abaikan */ } finally { procStatsInFlight = false; }
}
setInterval(refreshProcStats, 3000);

let lastProcList = [];
let procSeq = 0;
const PROCESS_STATUS_LABEL = { running: 'Berjalan', stopped: 'Berhenti', crashed: 'Gagal' };
async function loadProcesses() {
  const seq = ++procSeq;
  let list;
  try {
    list = await api('/api/processes');
  } catch (e) { if (seq === procSeq) toast(e.message, 'error'); return; }
  if (seq !== procSeq) return; // muatan lebih baru sudah menang
  lastProcList = list;
  widgetData.processes = list; updateWidgetBodies('processes');
  anyInstallingRendered = list.some((pr) => pr.installing);
  $('procList').innerHTML = list.map((pr) => `
    <div class="card"><div class="row"><strong>${esc(pr.name)}</strong> <span class="badge ${esc(pr.status)}">${esc(PROCESS_STATUS_LABEL[pr.status] || 'Tidak diketahui')}${pr.pid ? ' · pid ' + pr.pid : ''}</span>${pr.installing ? ' <span class="badge installing">Memasang…</span>' : ''}${pr.autostart ? ' <span class="badge flag">Autostart</span>' : ''}${pr.watchdog ? ' <span class="badge flag">Watchdog</span>' : ''}${pr.memLimitMB > 0 ? ` <span class="badge flag">Batas RAM lunak ${pr.memLimitMB} MB${pr.limitAction === 'restart' ? ' · jalankan ulang' : ''}</span>` : ''}${pr.restartCount ? ` <span class="badge">Dijalankan ulang ${pr.restartCount}×</span>` : ''}${healthBadgeHtml(pr.health, pr.status === 'running')}</div>
    <div class="muted proc-meta">${pr.command ? esc(pr.command.join(' ')) + ' · folder: ' + esc(pr.cwd) + ' · ' : ''} ${faIcon('hard-drive', 'ic ic-inline')} Penyimpanan: ${pr.diskMB == null ? (pr.diskPartial ? '— (terlalu banyak berkas)' : '—') : pr.diskMB + ' MB'}${pr.installCommand ? ` · perintah pasang: ${esc(pr.installCommand.join(' '))}` : ''}${pr.envKeys && pr.envKeys.length ? ` · variabel: ${esc(pr.envKeys.join(', '))}` : ''}${pr.lastExit ? ` · terakhir berhenti (kode ${pr.lastExit.code == null ? 'tidak diketahui' : pr.lastExit.code}${pr.lastExit.signal ? ', sinyal ' + esc(pr.lastExit.signal) : ''})` : ''}</div>
    ${procStatsHtml(pr)}
    ${healthLineHtml(pr.health, pr.status === 'running')}
    <div class="act-main">
      ${hasPerm('serversControl') ? `<button class="btn small yellow" data-act="start" data-name="${esc(pr.name)}" ${pr.installing || pr.status === 'running' ? 'disabled' : ''}>${faIcon('play', 'ic ic-inline')} Start</button>
      <button class="btn small" data-act="stop" data-name="${esc(pr.name)}" ${pr.status === 'running' ? '' : 'disabled'}>${faIcon('stop', 'ic ic-inline')} Stop</button>
      <button class="btn small" data-act="restart" data-name="${esc(pr.name)}" ${pr.status === 'running' ? '' : 'disabled'}>${faIcon('rotate-right', 'ic ic-inline')} Restart</button>` : ''}
      <button class="btn small" data-act="logs" data-name="${esc(pr.name)}">${faIcon('terminal', 'ic ic-inline')} Konsol</button>
    </div>
    ${isOwner() ? `<div class="act-sub">
      ${pr.installCommand ? `<button class="btn small" data-act="install" data-name="${esc(pr.name)}" ${pr.installing || pr.status === 'running' ? 'disabled' : ''}>${faIcon('download', 'ic ic-inline')} Pasang</button>` : ''}
      <button class="btn small" data-act="backup" data-name="${esc(pr.name)}">${faIcon('file-zipper', 'ic ic-inline')} Backup</button>
      <button class="btn small" data-act="edit" data-name="${esc(pr.name)}">${faIcon('pen', 'ic ic-inline')} Edit</button>
      <button class="btn small danger" data-act="del" data-name="${esc(pr.name)}">${faIcon('trash', 'ic ic-inline')} Hapus</button>
    </div>
    <div class="act-sub">
      <button class="btn small${pr.autostart ? ' active' : ''}" data-act="autostart" data-name="${esc(pr.name)}" data-on="${pr.autostart ? '1' : ''}">${pr.autostart ? 'Autostart: Aktif' : 'Autostart: Mati'}</button>
      <button class="btn small${pr.watchdog ? ' active' : ''}" data-act="watchdog" data-name="${esc(pr.name)}" data-on="${pr.watchdog ? '1' : ''}">${pr.watchdog ? 'Watchdog: Aktif' : 'Watchdog: Mati'}</button>
    </div>
    ${pr.health ? `<div class="act-sub"><button class="btn small" data-act="health" data-name="${esc(pr.name)}" ${pr.status === 'running' ? '' : 'disabled'}>${faIcon('gauge-high', 'ic ic-inline')} Cek sekarang</button></div>` : ''}` : ''}
    </div>`).join('') || '<div class="card">' + emptyState('server', isOwner() ? 'Belum ada server terdaftar. Buat server lewat formulir di atas.' : 'Belum ada server terdaftar.') + '</div>';
  $('procList').querySelectorAll('[data-act]').forEach((b) => b.onclick = () => runBusy(b, async () => {
    const name = b.dataset.name;
    try {
      if (b.dataset.act === 'logs') { await openProcessLog(name); }
      else if (b.dataset.act === 'backup') { await openBackupsPanel(name); }
      else if (b.dataset.act === 'edit') { openEditServer(name); }
      else if (b.dataset.act === 'install') {
        await api('/api/processes/' + encodeURIComponent(name) + '/install', { method: 'POST', body: '{}' });
        toast(`Perintah Pasang "${name}" dijalankan — lihat hasilnya di Konsol`, 'success');
      }
      else if (b.dataset.act === 'del') {
        if (!confirm(`Hapus server "${name}"? Server akan dihentikan dan definisinya dihapus, tetapi folder dan isinya tetap ada.`)) return;
        await api('/api/processes', { method: 'DELETE', body: JSON.stringify({ name }) });
        toast(`Server "${name}" dihapus (foldernya tetap utuh)`, 'success');
      }
      else if (b.dataset.act === 'autostart') { await api('/api/processes', { method: 'PUT', body: JSON.stringify({ name, autostart: !b.dataset.on }) }); }
      else if (b.dataset.act === 'watchdog') { await api('/api/processes', { method: 'PUT', body: JSON.stringify({ name, watchdog: !b.dataset.on }) }); }
      else if (b.dataset.act === 'health') { await checkHealthNow('server:' + name, loadProcesses); return; }
      else await api('/api/processes/' + b.dataset.act, { method: 'POST', body: JSON.stringify({ name }) });
    } catch (e) { toast(e.message, 'error'); }
    loadProcesses();
  }));
  loadIncidents();
  if (isOwner()) loadSchedules();
}
// ---------- Backup tersimpan per server (v0.14.0) ----------
// POST /backup kini MENYIMPAN zip di server (retensi 5); panel ini
// mendaftar backup tersimpan + Unduh / Pulihkan / Hapus per berkas.
let backupName = null;
// fmtBytes: pakai helper global di awal file (satu definisi saja).
async function openBackupsPanel(name) {
  backupName = name;
  $('backupTitle').innerHTML = 'Backup Server: ' + esc(name) + ' ' + guideBtn('backup-server');
  $('backupCard').classList.remove('hidden');
  $('backupCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  await renderBackups();
}
async function renderBackups() {
  if (!backupName) return;
  try {
    const d = await api('/api/processes/' + encodeURIComponent(backupName) + '/backups');
    const list = d.backups || [];
    $('backupList').innerHTML = list.map((b) => `
      <div class="bkp-row">
        <div class="bkp-meta"><strong>${esc(b.file)}</strong><br>
        <span class="muted">${fmtBytes(b.size)} · ${esc(new Date(b.createdAt).toLocaleString('id-ID'))}</span></div>
        <div class="row">
          <a class="btn small" href="/api/processes/${encodeURIComponent(backupName)}/backups/download?file=${encodeURIComponent(b.file)}">${faIcon('download', 'ic ic-inline')} Unduh</a>
          <button class="btn small danger" data-bkp-restore="${esc(b.file)}">${faIcon('rotate-right', 'ic ic-inline')} Pulihkan</button>
          <button class="btn small danger" data-bkp-del="${esc(b.file)}">${faIcon('trash', 'ic ic-inline')} Hapus</button>
        </div>
      </div>`).join('') || emptyState('file-zipper', 'Belum ada backup tersimpan untuk server ini. Buat lewat tombol Buat Backup di atas.');
    $('backupList').querySelectorAll('[data-bkp-restore]').forEach((b) => b.onclick = async () => {
      const file = b.dataset.bkpRestore;
      if (!confirm(`Pulihkan backup "${file}" ke server "${backupName}"?\n\nServer akan dihentikan, isi folder saat ini dicadangkan dulu, lalu diganti dengan isi backup. Server tidak dinyalakan lagi otomatis.`)) return;
      await runBusy(b, async () => { try {
        const r = await api('/api/processes/' + encodeURIComponent(backupName) + '/backups/restore', { method: 'POST', body: JSON.stringify({ file }) });
        toast(`Backup dipulihkan (${r.files} berkas). Nyalakan server bila sudah siap.`, 'success');
        loadProcesses();
      } catch (e) { toast(e.message, 'error'); }
      renderBackups();
      });
    });
    $('backupList').querySelectorAll('[data-bkp-del]').forEach((b) => b.onclick = async () => {
      const file = b.dataset.bkpDel;
      if (!confirm(`Hapus backup "${file}"? Backup tidak dapat dikembalikan.`)) return;
      await runBusy(b, async () => { try {
        await api('/api/processes/' + encodeURIComponent(backupName) + '/backups/' + encodeURIComponent(file), { method: 'DELETE' });
        toast('Backup dihapus', 'success');
      } catch (e) { toast(e.message, 'error'); }
      renderBackups();
      });
    });
  } catch (e) { $('backupList').innerHTML = '<p class="muted">Gagal memuat backup: ' + esc(e.message) + '</p>'; }
}
$('backupCreate').onclick = () => runBusy($('backupCreate'), async () => {
  if (!backupName) return;
  try {
    const r = await api('/api/processes/' + encodeURIComponent(backupName) + '/backup', { method: 'POST', body: '{}' });
    toast(`Backup tersimpan: ${r.file} (${fmtBytes(r.size)})${r.pruned && r.pruned.length ? ' · ' + r.pruned.length + ' backup lama terhapus' : ''}`, 'success');
  } catch (e) { toast(e.message, 'error'); }
  renderBackups();
});
$('backupClose').onclick = () => { $('backupCard').classList.add('hidden'); backupName = null; };

// ---------- Formulir Buat Server: template "egg" (v0.13.0) ----------
let procTemplates = [];
async function loadTemplates() {
  try {
    procTemplates = await api('/api/processes/templates');
    $('tplChips').innerHTML = procTemplates.map((t) => `<button class="btn small tpl-chip" data-tpl="${esc(t.id)}">${esc(t.name)}</button>`).join('');
    $('tplChips').querySelectorAll('[data-tpl]').forEach((b) => b.onclick = () => applyTemplate(b.dataset.tpl));
  } catch { $('tplChips').innerHTML = '<span class="muted">Template tidak termuat — isi perintah manual.</span>'; }
}
function applyTemplate(id) {
  const t = procTemplates.find((x) => x.id === id);
  if (!t) return;
  document.querySelectorAll('.tpl-chip').forEach((x) => x.classList.toggle('active', x.dataset.tpl === id));
  $('tplDesc').textContent = t.desc || '';
  if (t.command === null) {
    // Situs statis bukan proses panel ini — arahkan ke tab Hosting.
    toast('Situs statis dibuat di halaman Hosting', 'info');
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'hosting'));
    showView('hosting');
    return;
  }
  $('procCmd').value = t.command.length ? JSON.stringify(t.command) : '';
  if (t.command.length) $('procCmd').focus();
}

// ---------- Buat dari Git / Template starter (v0.22.0) ----------
let starterKind = 'node';
document.querySelectorAll('.starter-chip').forEach((b) => b.onclick = () => {
  starterKind = b.dataset.starter;
  document.querySelectorAll('.starter-chip').forEach((x) => x.classList.toggle('active', x === b));
});
function prefillProjectForm(r) {
  if (r.kind === 'static') {
    $('siteName').value = r.name || '';
    $('sitePath').value = r.path || '';
    toast('Folder situs siap — lengkapi formulir Hosting lalu ketuk Buat Situs', 'success');
    showView('hosting');
    return;
  }
  if (editingName) closeEditServer();
  $('procName').value = r.name || '';
  $('procCmd').value = r.command ? JSON.stringify(r.command) : '';
  $('procInstall').value = r.installCommand ? JSON.stringify(r.installCommand) : '';
  $('procCwd').value = r.path || '';
  const env = r.env || {};
  $('procEnv').value = Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n');
  toast(r.command ? 'Proyek siap — periksa formulir lalu ketuk Buat Server' : 'Folder siap — isi Perintah lalu ketuk Buat Server', 'success');
  $('procFormTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('cloneGo').onclick = async () => {
  const url = $('cloneUrl').value.trim();
  const folder = $('cloneFolder').value.trim();
  const branch = $('cloneBranch').value.trim();
  if (!url || !folder) { toast('URL repositori dan nama folder wajib diisi', 'error'); return; }
  $('cloneGo').disabled = true;
  $('starterMsg').textContent = 'Meng-clone… repositori besar dapat berlangsung lama.';
  try {
    const r = await api('/api/projects/clone', { method: 'POST', body: JSON.stringify({ url, folder, branch }) });
    $('starterMsg').textContent = '';
    prefillProjectForm(r);
  } catch (e) {
    $('starterMsg').textContent = '';
    toast(e.message, 'error');
  } finally { $('cloneGo').disabled = false; }
};
$('starterGo').onclick = async () => {
  if ($('starterGo').disabled) return;
  const folder = $('starterFolder').value.trim();
  if (!folder) { toast('Nama folder template wajib diisi', 'error'); return; }
  $('starterGo').disabled = true;
  try {
    const r = await api('/api/projects/template', { method: 'POST', body: JSON.stringify({ kind: starterKind, folder }) });
    prefillProjectForm(r);
  } catch (e) { toast(e.message, 'error'); }
  finally { $('starterGo').disabled = false; }
};

// ---------- Builder perintah wizard (v0.14.0) ----------
// Chip preset statis + saran otomatis dari folder terpilih (script di
// package.json / file main.py|app.py). Klik chip = mengisi kolom
// Command (atau kolom Perintah Instal untuk chip bertarget 'install');
// sesudah itu kolom tetap bebas diedit. Semua kegagalan deteksi
// diam-diam jatuh ke preset statis.
const CMD_PRESETS = [
  { label: 'node server.js', cmd: ['node', 'server.js'] },
  { label: 'node index.js', cmd: ['node', 'index.js'] },
  { label: 'npm start', cmd: ['npm', 'start'] },
  { label: 'npm run dev', cmd: ['npm', 'run', 'dev'] },
  { label: 'npm install', cmd: ['npm', 'install'], target: 'install' },
  { label: 'python3 main.py', cmd: ['python3', 'main.py'] },
  { label: 'python3 app.py', cmd: ['python3', 'app.py'] },
  { label: 'bash start.sh', cmd: ['bash', 'start.sh'] },
];
const INSTALL_PRESETS = [
  { label: 'npm install', cmd: ['npm', 'install'] },
  { label: 'npm ci', cmd: ['npm', 'ci'] },
  { label: 'pip install -r requirements.txt', cmd: ['pip', 'install', '-r', 'requirements.txt'] },
  { label: 'pkg install -y …', cmd: ['pkg', 'install', '-y', 'PAKET'], note: 'Ganti PAKET dengan nama paket Termux di kolom Perintah Pasang.' },
];
let cmdSuggest = { scripts: null, hasPkg: false, pyFiles: [] };
function fillCmdChip(chip) {
  const target = chip.target === 'install' ? $('procInstall') : $('procCmd');
  target.value = JSON.stringify(chip.cmd);
  target.focus();
  if (chip.note) toast(chip.note, 'info');
}
function renderCmdChips() {
  const chips = [];
  const seen = new Set();
  const add = (c) => { const k = (c.target || 'cmd') + ':' + JSON.stringify(c.cmd); if (seen.has(k)) return; seen.add(k); chips.push(c); };
  // Saran folder tampil paling depan: satu chip per script package.json
  // (script 'start' disorot) dan chip untuk berkas .py utama terdeteksi.
  if (cmdSuggest.scripts) {
    for (const name of cmdSuggest.scripts) add({ label: 'npm run ' + name, cmd: ['npm', 'run', name], hot: name === 'start' });
  }
  for (const f of cmdSuggest.pyFiles) add({ label: 'python3 ' + f, cmd: ['python3', f], hot: true });
  const statics = CMD_PRESETS.slice();
  if (cmdSuggest.hasPkg) {
    // package.json ada di folder: preset npm didahulukan (sort stabil).
    statics.sort((a, b) => (b.cmd[0] === 'npm' ? 1 : 0) - (a.cmd[0] === 'npm' ? 1 : 0));
  }
  for (const c of statics) add(c);
  $('cmdChips').innerHTML = chips.map((c, i) => `<button class="btn small cmd-chip${c.hot ? ' suggested' : ''}" data-chip="${i}">${esc(c.label)}${c.target === 'install' ? ' → Pasang' : ''}</button>`).join('');
  $('cmdChips').querySelectorAll('[data-chip]').forEach((b) => b.onclick = () => fillCmdChip(chips[Number(b.dataset.chip)]));
  $('installChips').innerHTML = INSTALL_PRESETS.map((c, i) => `<button class="btn small cmd-chip" data-ichip="${i}">${esc(c.label)}</button>`).join('');
  $('installChips').querySelectorAll('[data-ichip]').forEach((b) => b.onclick = () => fillCmdChip({ ...INSTALL_PRESETS[Number(b.dataset.ichip)], target: 'install' }));
}
renderCmdChips();
// Deteksi isi folder untuk saran perintah — membaca package.json lewat
// API baca berkas yang sama-sama terkurung jail. Kegagalan apa pun
// (folder tak terbaca, package.json rusak) tidak bersuara: preset
// statis tetap tampil apa adanya.
async function detectFolderSuggest(relPath, entries) {
  const sug = { scripts: null, hasPkg: false, pyFiles: [] };
  try {
    let ents = entries;
    if (!ents) { const d = await api('/api/files?path=' + encodeURIComponent(relPath)); ents = d.entries || []; }
    sug.pyFiles = ents.filter((e) => e.type === 'file' && (e.name === 'main.py' || e.name === 'app.py')).map((e) => e.name);
    if (ents.some((e) => e.type === 'file' && e.name === 'package.json')) {
      sug.hasPkg = true;
      try {
        const r = await api('/api/files/read?path=' + encodeURIComponent((relPath ? relPath + '/' : '') + 'package.json'));
        const pkg = JSON.parse(r.content);
        if (pkg && pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)) {
          const names = Object.keys(pkg.scripts);
          if (names.length) sug.scripts = names;
        }
      } catch { /* package.json tidak terbaca/rusak — preset npm statis tetap tampil */ }
    }
  } catch { /* folder tidak terbaca — preset statis */ }
  cmdSuggest = sug;
  renderCmdChips();
  if (sug.scripts || sug.pyFiles.length) {
    $('cmdChipsHint').textContent = 'Saran dari folder terpilih ditampilkan paling depan. Ketuk saran untuk mengisi Perintah.';
  }
}

// ---------- Picker folder kerja (v0.14.0) ----------
// Browser folder sederhana di atas GET /api/files — jail ditegakkan
// server; picker ini hanya menavigasi folder. "Pakai Folder Ini"
// menulis path RELATIF ke kolom CWD (server mengartikannya relatif ke
// root Pengelola Berkas). Input manual tetap tersedia sebagai cadangan.
let fpPath = '';
let fpEntries = [];
async function fpLoad(p) {
  try {
    const d = await api('/api/files?path=' + encodeURIComponent(p));
    fpPath = d.path || '';
    fpEntries = d.entries || [];
    $('fpPath').textContent = '/' + (fpPath ? fpPath + '/' : '');
    const dirs = fpEntries.filter((e) => e.type === 'dir');
    $('fpList').innerHTML =
      (fpPath ? `<button class="btn small fp-item" data-fp-up="1">${faIcon('arrow-up', 'ic ic-inline')} .. (folder induk)</button>` : '')
      + dirs.map((e) => `<button class="btn small fp-item" data-fp-dir="${esc(e.path)}">${faIcon('folder', 'ic ic-inline')} ${esc(e.name)}</button>`).join('')
      + (!dirs.length ? emptyState('folder', 'Tidak ada subfolder di sini — folder ini sendiri bisa dipakai.') : '');
    const up = $('fpList').querySelector('[data-fp-up]');
    if (up) up.onclick = () => fpLoad(fpPath.split('/').slice(0, -1).join('/'));
    $('fpList').querySelectorAll('[data-fp-dir]').forEach((b) => b.onclick = () => fpLoad(b.dataset.fpDir));
  } catch (e) { toast(e.message, 'error'); }
}
$('cwdPick').onclick = () => {
  $('folderPicker').classList.remove('hidden');
  const cur = $('procCwd').value.trim();
  // Path absolut (mis. bawaan form Edit) tidak bisa dipetakan balik ke
  // jail dari UI — mulai dari root saja. Path relatif dipakai langsung.
  fpLoad(cur && !cur.startsWith('/') ? cur : '');
};
$('fpClose').onclick = () => $('folderPicker').classList.add('hidden');
$('fpUse').onclick = () => {
  $('procCwd').value = fpPath;
  $('folderPicker').classList.add('hidden');
  toast(fpPath ? 'Folder kerja dipilih: ' + fpPath : 'Folder kerja: folder utama Berkas', 'success');
  detectFolderSuggest(fpPath, fpEntries);
};

// Parse kolom env "KEY=VALUE per baris" -> objek. Baris kosong dan
// baris diawali '#' dilewati. Throw dengan pesan jelas untuk baris
// yang tidak berbentuk KEY=VALUE (server tetap memvalidasi ulang).
function parseEnvText(text) {
  const out = {};
  for (const rawLine of String(text || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) throw new Error(`Baris variabel tidak valid: "${line}". Gunakan format KEY=VALUE.`);
    out[line.slice(0, eq).trim()] = line.slice(eq + 1);
  }
  return out;
}

// ---------- Edit Server (v0.14.0) ----------
// Form Buat Server merangkap form Edit: nama dikunci, field diisi dari
// definisi. env TIDAK pernah ditampilkan nilainya (API menopengnya) —
// kolom env mulai kosong; kosong = pertahankan, terisi = ganti total,
// centang "hapus semua" = kirim env {} eksplisit.
let editingName = null;
function openEditServer(name) {
  const pr = lastProcList.find((x) => x.name === name);
  if (!pr) return;
  editingName = name;
  $('procFormTitle').innerHTML = faIcon('pen', 'ic ic-inline') + ' Edit Server: ' + esc(name) + ' ' + guideBtn('buat-server');
  $('procName').value = pr.name;
  $('procName').disabled = true;
  $('procCmd').value = JSON.stringify(pr.command);
  $('procInstall').value = pr.installCommand ? JSON.stringify(pr.installCommand) : '';
  $('procCwd').value = pr.cwd || '';
  $('procMemLimit').value = pr.memLimitMB > 0 ? String(pr.memLimitMB) : '';
  $('procLimitAction').value = pr.limitAction || 'none';
  $('procAutostart').checked = !!pr.autostart;
  $('procWatchdog').checked = !!pr.watchdog;
  $('procEnv').value = '';
  $('procEnvClear').checked = false;
  $('procEnvClearRow').classList.remove('hidden');
  $('procEnvHint').textContent = 'Variabel saat ini: ' + (pr.envKeys && pr.envKeys.length ? pr.envKeys.join(', ') : 'tidak ada') + '. Nilainya tidak ditampilkan. Kosongkan untuk mempertahankan nilai lama.';
  $('procAdd').textContent = 'Simpan Perubahan';
  $('procCancelEdit').classList.remove('hidden');
  $('procName').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function closeEditServer() {
  editingName = null;
  $('procFormTitle').innerHTML = faIcon('plus', 'ic ic-inline') + ' Buat Server ' + guideBtn('buat-server');
  $('procName').disabled = false;
  $('procName').value = '';
  $('procCmd').value = '';
  $('procInstall').value = '';
  $('procCwd').value = '';
  $('folderPicker').classList.add('hidden');
  cmdSuggest = { scripts: null, hasPkg: false, pyFiles: [] };
  renderCmdChips();
  $('procMemLimit').value = '';
  $('procLimitAction').value = 'none';
  $('procAutostart').checked = false;
  $('procWatchdog').checked = false;
  $('procEnv').value = '';
  $('procEnvClear').checked = false;
  $('procEnvClearRow').classList.add('hidden');
  $('procEnvHint').textContent = 'Nilai variabel tidak ditampilkan lagi setelah disimpan. Saat mengedit, kosongkan untuk mempertahankan nilai lama.';
  $('procAdd').textContent = 'Buat Server';
  $('procCancelEdit').classList.add('hidden');
}
$('procCancelEdit').onclick = closeEditServer;

$('procAdd').onclick = async () => {
  try {
    const command = JSON.parse($('procCmd').value);
    const memRaw = $('procMemLimit').value.trim();
    const instRaw = $('procInstall').value.trim();
    const payload = { command, cwd: $('procCwd').value.trim() || undefined, autostart: $('procAutostart').checked, watchdog: $('procWatchdog').checked, memLimitMB: memRaw === '' ? undefined : Number(memRaw), limitAction: $('procLimitAction').value };
    // Perintah Instal: kolom terisi -> JSON-nya dikirim; saat EDIT kolom
    // kosong berarti perintah instal dihapus (null eksplisit); saat
    // BUAT kolom kosong berarti memang tidak ada (field tidak dikirim).
    if (instRaw !== '') {
      try { payload.installCommand = JSON.parse(instRaw); }
      catch { throw new Error('Perintah Pasang harus berupa daftar teks JSON, contoh: ["npm","install"]'); }
    } else if (editingName) payload.installCommand = null;
    if (editingName) {
      payload.name = editingName;
      // Kontrak env edit: kolom terisi -> ganti total; centang hapus ->
      // env {} eksplisit; kolom kosong tanpa centang -> field env TIDAK
      // dikirim, server mempertahankan env lama.
      if ($('procEnvClear').checked) payload.env = {};
      else if ($('procEnv').value.trim() !== '') payload.env = parseEnvText($('procEnv').value);
      await api('/api/processes', { method: 'PUT', body: JSON.stringify(payload) });
      toast('Server "' + editingName + '" diperbarui', 'success');
      closeEditServer();
    } else {
      payload.name = $('procName').value.trim();
      if ($('procEnv').value.trim() !== '') payload.env = parseEnvText($('procEnv').value);
      await api('/api/processes', { method: 'POST', body: JSON.stringify(payload) });
      toast('Server ditambahkan', 'success');
      $('procEnv').value = '';
      $('procInstall').value = '';
    }
    loadProcesses();
  } catch (e) { toast(e.message, 'error'); }
};

// ---------- Insiden watchdog ----------
const INCIDENT_EVENT_LABEL = { exit: 'Berhenti', 'gave-up': 'Menyerah', 'auto-restart': 'Dijalankan ulang otomatis', 'mem-limit': 'Batas RAM' };
async function loadIncidents() {
  try {
    const list = await api('/api/processes/incidents');
    const last5 = (Array.isArray(list) ? list : []).slice(-5).reverse();
    $('incidentList').innerHTML = last5.map((i) => `
      <div class="incident-row"><span class="badge${i.event === 'gave-up' ? ' error' : ''}">${esc(INCIDENT_EVENT_LABEL[i.event] || 'Kejadian lain')}</span> <strong>${esc(i.process)}</strong>
      <span class="muted">${esc(new Date(i.t).toLocaleString('id-ID'))}</span><br><span class="muted">${esc(i.detail)}</span></div>`).join('') || emptyState('triangle-exclamation', 'Belum ada insiden tercatat. Server yang berhenti sendiri atau dijalankan ulang Watchdog akan muncul di sini.');
  } catch { /* abaikan */ }
}

// ---------- Jadwal Tugas ----------
function schedDesc(j) {
  return j.mode === 'daily' ? `Harian · pukul ${j.time}` : `Tiap ${j.intervalMinutes} menit`;
}
async function loadSchedules() {
  try {
    const jobs = await api('/api/schedules');
    widgetData.schedules = jobs; updateWidgetBodies('schedules');
    $('schedList').innerHTML = jobs.map((j) => `
      <div class="sched-row"><strong>${esc(j.name)}</strong> → ${esc(j.processName)} <span class="badge ${j.enabled ? 'flag' : 'stopped'}">${j.enabled ? 'Aktif' : 'Mati'}</span><br>
      <span class="muted">${esc(schedDesc(j))}${j.lastRunAt ? ' · terakhir dijalankan: ' + esc(new Date(j.lastRunAt).toLocaleString('id-ID')) : ''}</span>
      <div class="row note-actions">
        <button class="btn small${j.enabled ? ' active' : ''}" data-sched="toggle" data-id="${esc(j.id)}" data-on="${j.enabled ? '1' : ''}">${j.enabled ? 'Nonaktifkan' : 'Aktifkan'}</button>
        <button class="btn small danger" data-sched="del" data-id="${esc(j.id)}">Hapus</button>
      </div></div>`).join('') || emptyState('calendar-days', 'Belum ada jadwal. Tambah jadwal lewat formulir di bawah.');
    $('schedList').querySelectorAll('[data-sched]').forEach((b) => b.onclick = async () => {
      try {
        if (b.dataset.sched === 'toggle') await api('/api/schedules/' + encodeURIComponent(b.dataset.id), { method: 'PUT', body: JSON.stringify({ enabled: !b.dataset.on }) });
        else if (b.dataset.sched === 'del' && confirm('Hapus jadwal ini? Jadwal tidak akan berjalan lagi.')) await api('/api/schedules/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
      } catch (e) { toast(e.message, 'error'); }
      loadSchedules();
    });
    // Isi dropdown proses dari registry terakhir yang dimuat.
    const sel = $('schedProcess');
    const prev = sel.value;
    sel.innerHTML = lastProcList.map((pr) => `<option value="${esc(pr.name)}">${esc(pr.name)}</option>`).join('') || '<option value="">Belum ada server terdaftar</option>';
    if (prev) sel.value = prev;
  } catch { /* abaikan */ }
}
$('schedMode').onchange = () => {
  const daily = $('schedMode').value === 'daily';
  $('schedTimeRow').classList.toggle('hidden', !daily);
  $('schedIntervalRow').classList.toggle('hidden', daily);
};
$('schedAdd').onclick = async () => {
  if ($('schedAdd').disabled) return;
  const mode = $('schedMode').value;
  const body = {
    name: $('schedName').value.trim() || undefined,
    processName: $('schedProcess').value,
    mode,
    time: mode === 'daily' ? $('schedTime').value : undefined,
    intervalMinutes: mode === 'interval' ? Number($('schedInterval').value) : undefined,
  };
  $('schedAdd').disabled = true;
  try {
    await api('/api/schedules', { method: 'POST', body: JSON.stringify(body) });
    $('schedMsg').textContent = 'Jadwal tersimpan.'; $('schedMsg').className = '';
    loadSchedules();
  } catch (e) { $('schedMsg').textContent = e.message; $('schedMsg').className = 'error'; }
  finally { $('schedAdd').disabled = false; }
};

// ---------- Aksi Cepat: Restart Server ----------
$('restartBtn').onclick = async () => {
  if (!confirm('Jalankan ulang KeiNode sekarang? Halaman akan terputus sebentar dan tunnel ikut berhenti.')) return;
  const msg = $('restartMsg');
  try { await api('/api/system/restart', { method: 'POST' }); }
  catch (e) { /* koneksi bisa putus tepat saat server keluar — itu justru tanda restart jalan */ }
  msg.textContent = 'KeiNode dijalankan ulang, tunggu sebentar…';
  $('restartBtn').disabled = true;
  // Polling sampai server baru menjawab, lalu muat ulang halaman.
  const t0 = Date.now();
  const poll = setInterval(async () => {
    try {
      const res = await fetch('/api/setup/status');
      if (res.ok) { clearInterval(poll); location.reload(); return; }
    } catch { /* server belum naik */ }
    if (Date.now() - t0 > 30000) { clearInterval(poll); msg.textContent = 'KeiNode belum menjawab setelah 30 detik. Periksa Termux.'; $('restartBtn').disabled = false; }
  }, 1000);
};

// ---------- Ganti Password ----------
$('cpBtn').onclick = async () => {
  const msg = $('cpMsg');
  try {
    await api('/api/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: $('cpCurrent').value, newPassword: $('cpNew').value }) });
    msg.textContent = 'Password berhasil diganti. Sesi lain diputus; sesi ini tetap masuk.';
    msg.className = ''; $('cpCurrent').value = ''; $('cpNew').value = '';
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};

// ---------- Terminal (xterm.js vendored lokal + WebSocket, multi-tab v0.20.0) ----------
// Renderer = xterm.js (public/vendor/, MIT) — emulator terminal penuh:
// ANSI lengkap, aplikasi full-screen (vim/top/nano/htop) dirender benar
// selama shell berjalan di mode PTY (lewat `script`, lihat lib/terminal.js).
// Tiap tab = instance xterm + WebSocket + shell sendiri (maksimal 5,
// sama dengan batas sesi server); beralih tab mempertahankan buffer
// dan scrollback tab lain. Protokol WS: string = input mentah; JSON
// {"type":"resize",cols,rows} = kontrol ukuran per sesi. Output server
// selalu text mentah -> tab.term.write().
const TERM_MAX_TABS = 5;
let termTabs = [];       // {id, label, el, term, fit, ws, status}
let activeTermId = null;
let termSeq = 0;
let ctrlArmed = false;  // sticky Ctrl: input berikutnya diubah jadi karakter kontrol
let altArmed = false;   // sticky Alt: input berikutnya didahului ESC

// v0.27.2: batas bawah font terminal 5 (permintaan pemilik:
// "Sampe 5 bisa?") — satu konstanta untuk cubit, A−/A+, dan
// validasi localStorage supaya rentangnya tidak pernah drift.
const TERM_FONT_MIN = 5;
const TERM_FONT_MAX = 20;
let termFontSize = 13;
try {
  const saved = parseInt(localStorage.getItem('keinode-term-font'), 10);
  if (Number.isFinite(saved)) termFontSize = Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, saved));
} catch { /* mode privat dsb */ }

function activeTermTab() { return termTabs.find((t) => t.id === activeTermId) || null; }
function termSend(data, tab) {
  const t = tab || activeTermTab();
  if (t && t.ws && t.ws.readyState === WebSocket.OPEN) t.ws.send(data);
}
function termSendResize(tab) {
  const t = tab || activeTermTab();
  if (t && t.term) termSend(JSON.stringify({ type: 'resize', cols: t.term.cols, rows: t.term.rows }), t);
}
function fitTerm(tab) {
  const t = tab || activeTermTab();
  if (!t || !t.term || !t.fit) return;
  try { t.fit.fit(); } catch { /* kontainer lagi hidden — abaikan */ }
  termSendResize(t);
}

const TERM_STATUS_TEXT = {
  idle: 'Belum tersambung', connecting: 'Menghubungkan…',
  connected: 'Tersambung', disconnected: 'Terputus', failed: 'Koneksi gagal',
};
function syncTermControls() {
  const t = activeTermTab();
  if (!t) return;
  $('termStatus').textContent = TERM_STATUS_TEXT[t.status] || 'Belum tersambung';
  $('termConnect').disabled = !!t.ws;
  $('termDisconnect').disabled = !t.ws;
}
function renderTermTabs() {
  const bar = $('termTabs');
  bar.innerHTML = termTabs.map((t) => `
    <div class="term-tab ${t.id === activeTermId ? 'active' : ''} ${t.status === 'connected' || t.status === 'connecting' ? 'connected' : t.status === 'disconnected' || t.status === 'failed' ? 'disconnected' : ''}" role="tab" aria-selected="${t.id === activeTermId}">
      <button class="term-tab-main" data-termtab="${t.id}" title="${esc(t.label)} — ${esc(TERM_STATUS_TEXT[t.status] || '')}"><span class="term-tab-dot"></span>${esc(t.label)}</button>
      <button class="term-tab-close" data-termtab-close="${t.id}" aria-label="Tutup ${esc(t.label)}" title="Tutup tab">×</button>
    </div>`).join('')
    + `<button id="termTabAdd" class="term-tab-add" aria-label="Tab terminal baru" title="Tab terminal baru (maksimal ${TERM_MAX_TABS})" ${termTabs.length >= TERM_MAX_TABS ? 'disabled' : ''}>+</button>`;
  bar.querySelectorAll('[data-termtab]').forEach((b) => b.onclick = () => switchTermTab(b.dataset.termtab));
  bar.querySelectorAll('[data-termtab-close]').forEach((b) => b.onclick = () => closeTermTab(b.dataset.termtabClose));
  const add = $('termTabAdd');
  if (add) add.onclick = () => createTermTab(true);
}
function switchTermTab(id) {
  const t = termTabs.find((x) => x.id === id);
  if (!t) return;
  activeTermId = id;
  for (const x of termTabs) x.el.classList.toggle('hidden', x.id !== id);
  renderTermTabs();
  syncTermControls();
  if (t.term) { setTimeout(() => { fitTerm(t); t.term.focus(); }, 30); }
}
function createTermTab(connect) {
  if (termTabs.length >= TERM_MAX_TABS) {
    toast(`Maksimal ${TERM_MAX_TABS} tab terminal — tutup tab lain dulu`, 'error');
    return null;
  }
  termSeq++;
  const el = document.createElement('div');
  el.className = 'term-screen hidden';
  $('termScreens').appendChild(el);
  const tab = { id: 'tab-' + termSeq, label: 'Tab ' + termSeq, el, term: null, fit: null, ws: null, status: 'idle' };
  termTabs.push(tab);
  switchTermTab(tab.id);
  if (connect) connectTermTab(tab);
  return tab;
}
function closeTermTab(id) {
  const idx = termTabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = termTabs[idx];
  if (tab.ws && !confirm(`Tutup ${tab.label}? Shell di tab ini akan diakhiri.`)) return;
  if (tab.ws) { try { tab.ws.close(); } catch { /* abaikan */ } tab.ws = null; }
  if (tab.term) { termThemeTargets.delete(tab.term); try { tab.term.dispose(); } catch { /* abaikan */ } }
  tab.el.remove();
  termTabs.splice(idx, 1);
  if (!termTabs.length) { createTermTab(false); return; }
  if (activeTermId === id) switchTermTab(termTabs[Math.min(idx, termTabs.length - 1)].id);
  else renderTermTabs();
}

// Ubah satu chunk input seolah Ctrl ditahan: a-z -> \x01-\x1a, spasi -> \x00,
// [ -> ESC, \ -> \x1c, ] -> \x1d, ^ -> \x1e, _ -> \x1f, ? -> \x7f.
function ctrlTransform(data) {
  const map = { ' ': '\x00', '[': '\x1b', '\\': '\x1c', ']': '\x1d', '^': '\x1e', '_': '\x1f', '?': '\x7f' };
  return String(data).split('').map((ch) => {
    const c = ch.toLowerCase();
    if (c >= 'a' && c <= 'z') return String.fromCharCode(c.charCodeAt(0) - 96);
    return map[ch] !== undefined ? map[ch] : ch;
  }).join('');
}

// Satu-satunya jalur input dari xterm (onData) — menerapkan sticky Ctrl/Alt,
// selalu ke tab pemilik instance xterm itu.
function termKeyInput(data, tab) {
  let out = String(data);
  if (ctrlArmed) { ctrlArmed = false; out = ctrlTransform(out); }
  if (altArmed) { altArmed = false; out = '\x1b' + out; }
  syncModButtons();
  termSend(out, tab);
}

// Jalur input dari tombol bar ekstra. ctrlSeq = varian bila sticky Ctrl aktif
// (mis. panah -> \x1b[1;5A); tanpa varian, karakter tunggal ditransform biasa.
function termKeyButton(seq, ctrlSeq) {
  let out = seq;
  if (ctrlArmed) {
    ctrlArmed = false;
    out = ctrlSeq !== undefined ? ctrlSeq : (seq.length === 1 ? ctrlTransform(seq) : seq);
  }
  if (altArmed) { altArmed = false; out = '\x1b' + out; }
  syncModButtons();
  termSend(out);
  const t = activeTermTab();
  if (t && t.term) t.term.focus();
}

function syncModButtons() {
  document.querySelectorAll('#termKeys .tmod').forEach((b) => {
    const armed = b.dataset.k === 'ctrl' ? ctrlArmed : altArmed;
    b.classList.toggle('armed', armed);
    b.setAttribute('aria-pressed', armed ? 'true' : 'false');
  });
}

const TERM_KEYS = {
  esc: ['\x1b'], tab: ['\t'],
  up: ['\x1b[A', '\x1b[1;5A'], down: ['\x1b[B', '\x1b[1;5B'],
  right: ['\x1b[C', '\x1b[1;5C'], left: ['\x1b[D', '\x1b[1;5D'],
  home: ['\x1b[H', '\x1b[1;5H'], end: ['\x1b[F', '\x1b[1;5F'],
  pgup: ['\x1b[5~'], pgdn: ['\x1b[6~'],
  pipe: ['|'], tilde: ['~'], slash: ['/'], dash: ['-'],
  underscore: ['_'], colon: [':'], dot: ['.'],
};
// Hanya tombol berkode (data-k); tombol aksi di rel yang sama
// (Ctrl+C/Salin/Tempel/font/layar penuh) punya handler sendiri.
document.querySelectorAll('#termKeys .tkey[data-k]').forEach((b) => {
  b.onclick = () => {
    const t = activeTermTab();
    if (b.dataset.k === 'ctrl') { ctrlArmed = !ctrlArmed; syncModButtons(); if (t && t.term) t.term.focus(); return; }
    if (b.dataset.k === 'alt') { altArmed = !altArmed; syncModButtons(); if (t && t.term) t.term.focus(); return; }
    const def = TERM_KEYS[b.dataset.k];
    if (def) termKeyButton(def[0], def[1]);
  };
});

// Buat instance xterm untuk satu tab (lazy, saat pertama kali Hubungkan).
// Return false + tampilkan pesan jujur bila file vendor gagal dimuat —
// layar tidak boleh jadi kotak kosong tanpa penjelasan.
function initTermTab(tab) {
  if (tab.term) return true;
  const TerminalCtor = window.Terminal;
  const FitCtor = window.FitAddon && (window.FitAddon.FitAddon || window.FitAddon);
  if (!TerminalCtor || !FitCtor) {
    tab.el.innerHTML = '<p class="error" style="padding:14px">Terminal gagal dimuat. Muat ulang halaman.</p>';
    tab.status = 'failed';
    renderTermTabs(); syncTermControls();
    return false;
  }
  tab.term = new TerminalCtor({
    fontFamily: "ui-monospace, Menlo, Consolas, 'Liberation Mono', monospace",
    fontSize: termFontSize,
    scrollback: 5000,
    cursorBlink: true,
    // Transparansi selalu diizinkan supaya Tema Kaca bisa tembus
    // pandang; tema Klasik tetap pekat lewat warna latarnya.
    allowTransparency: true,
    theme: terminalTheme(),
  });
  termThemeTargets.add(tab.term);
  tab.fit = new FitCtor();
  tab.term.loadAddon(tab.fit);
  tab.term.open(tab.el);
  tab.term.onData((data) => termKeyInput(data, tab));
  tab.term.onResize(() => termSendResize(tab));
  return true;
}

function connectTermTab(tab) {
  if (!tab || tab.ws) return;
  if (!initTermTab(tab)) return;
  const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  tab.status = 'connecting';
  renderTermTabs(); syncTermControls();
  const ws = new WebSocket(proto + location.host + '/ws/terminal');
  tab.ws = ws;
  ws.onopen = () => {
    tab.status = 'connected';
    renderTermTabs(); syncTermControls();
    fitTerm(tab);
    if (tab.id === activeTermId) tab.term.focus();
  };
  ws.onmessage = (ev) => { if (tab.term) tab.term.write(String(ev.data)); };
  ws.onclose = () => {
    if (tab.term) tab.term.write('\r\n[KeiNode] Koneksi terminal tertutup.\r\n');
    if (tab.ws === ws) tab.ws = null;
    if (tab.status !== 'failed') tab.status = 'disconnected';
    ctrlArmed = false; altArmed = false; syncModButtons();
    renderTermTabs(); syncTermControls();
  };
  ws.onerror = () => {
    tab.status = 'failed';
    renderTermTabs(); syncTermControls();
  };
}
$('termConnect').onclick = () => connectTermTab(activeTermTab());
$('termDisconnect').onclick = () => { const t = activeTermTab(); if (t && t.ws) t.ws.close(); };
// Layar penuh: #termWrap (tab + layar + bar tombol + kontrol) jadi elemen
// fullscreen supaya bar tombol tetap kelihatan di bawah terminal.
// Keluar/masuk fullscreen mengubah ukuran kontainer -> fit ulang tab aktif.
$('termFull').onclick = () => {
  const wrap = $('termWrap');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
};
document.addEventListener('fullscreenchange', () => {
  const fs = document.fullscreenElement === $('termWrap');
  // v0.26.7: tombol layar penuh ikon saja; nama aksinya di
  // aria-label/title supaya tetap jelas untuk pembaca layar.
  $('termFull').innerHTML = faIcon(fs ? 'compress' : 'expand', 'ic ic-inline');
  $('termFull').setAttribute('aria-label', fs ? 'Keluar layar penuh' : 'Layar penuh');
  $('termFull').title = fs ? 'Keluar layar penuh' : 'Layar penuh';
  setTimeout(fitTerm, 60);
});
// Bantuan terminal: teks penjelasan yang dulu selalu tampil sebagai
// paragraf panjang di bawah kontrol kini panel lipat (default tertutup).
// Membuka/menutup panel mengubah tinggi layar -> fit ulang tab aktif.
$('termHelpToggle').onclick = () => {
  const open = $('termHelp').classList.toggle('hidden') === false;
  $('termHelpToggle').setAttribute('aria-expanded', String(open));
  setTimeout(fitTerm, 50);
};
$('termCtrlC').onclick = () => {
  ctrlArmed = false; altArmed = false; syncModButtons();
  termSend('\x03');
  const t = activeTermTab();
  if (t && t.term) t.term.focus();
};

function setTermFont(size) {
  termFontSize = Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, size));
  try { localStorage.setItem('keinode-term-font', String(termFontSize)); } catch { /* abaikan */ }
  // Ukuran font berlaku untuk semua tab; yang tersembunyi di-fit saat
  // diaktifkan lagi.
  for (const t of termTabs) if (t.term) t.term.options.fontSize = termFontSize;
  fitTerm();
}
$('termFontUp').onclick = () => setTermFont(termFontSize + 1);
$('termFontDown').onclick = () => setTermFont(termFontSize - 1);

// v0.27.0: cubit dua jari di layar terminal untuk memperkecil/
// memperbesar font (permintaan pemilik) — jalur yang sama dengan
// A−/A+ (rentang 5–20, tersimpan di localStorage, berlaku semua
// tab), berubah langsung selama gestur. CSS touch-action:pan-x
// pan-y di #termScreens membuat browser tidak mengambil cubit
// sebagai zoom halaman, sementara geser satu jari tetap scroll
// scrollback seperti biasa. Listener dipasang di kontainer
// #termScreens (tetap ada saat tab berganti / layar penuh).
(function initTermPinchZoom() {
  const screens = $('termScreens');
  if (!screens) return;
  // v0.27.1: cubit palsu saat scroll (laporan pemilik). Akarnya:
  // pointerup/pointercancel dulu hanya didengar di #termScreens —
  // jari yang terangkat di luar area terminal (di atas rel tombol,
  // dock, atau sesudah browser mengambil alih scroll) tidak pernah
  // tercatat selesai, jadi pointer basi itu tertinggal di map.
  // Sentuhan scroll berikutnya lalu terbaca sebagai "jari kedua"
  // dan gerakan scroll mengubah jarak ke pointer basi = font
  // membesar/mengecil padahal tidak dicubit. Perbaikannya berlapis:
  // akhir pointer didengar di window, semua pointer dibuang saat
  // blur/menu konteks/tab tersembunyi, dan cubit baru aktif
  // sesudah jarak jari berubah cukup jauh (ambang di bawah).
  const pointers = new Map(); // pointerId -> {x, y} (sentuhan saja)
  let pinch = null; // {startDist, startFont, active}
  let rafPending = false;
  let pendingFont = null;
  const dist = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const applyPending = () => {
    rafPending = false;
    if (pendingFont !== null && pendingFont !== termFontSize) setTermFont(pendingFont);
    pendingFont = null;
  };
  const clearAll = () => { pointers.clear(); pinch = null; pendingFont = null; };
  screens.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    // Dua pointer sudah tercatat tapi ada sentuhan baru: yang lama
    // pasti basi (akhirnya terlewat) — mulai bersih dari sentuhan ini.
    if (pointers.size >= 2) clearAll();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      pinch = { startDist: dist(), startFont: termFontSize, active: false };
      // Cubit bukan seleksi teks: buang seleksi yang mungkin mulai
      // terbentuk dari jari pertama.
      const t = activeTermTab();
      if (t && t.term && t.term.clearSelection) t.term.clearSelection();
    }
  }, { passive: true });
  screens.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    if (e.buttons === 0) { clearAll(); return; } // pointer sudah lepas
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || pointers.size !== 2 || pinch.startDist <= 0) return;
    const d = dist();
    if (!pinch.active) {
      // Ambang aktivasi: sentuhan kedua yang tidak sengaja (telapak,
      // jari penopang saat scroll) tidak mengubah font sebelum jarak
      // jari benar-benar berubah >14px dan >8%. Saat aktif, titik
      // awal di-rebase supaya font tidak melompat.
      if (Math.abs(d - pinch.startDist) <= 14 || Math.abs(d / pinch.startDist - 1) <= 0.08) return;
      pinch = { startDist: d, startFont: termFontSize, active: true };
      return;
    }
    e.preventDefault();
    const target = Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, Math.round(pinch.startFont * (dist() / pinch.startDist))));
    if (target === termFontSize && pendingFont === null) return;
    pendingFont = target;
    if (!rafPending) { rafPending = true; requestAnimationFrame(applyPending); }
  }, { passive: false });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  // Akhir pointer di window (bukan hanya #termScreens): jari bisa
  // terangkat di mana pun sesudah scroll/cubit.
  window.addEventListener('pointerup', endPointer, { passive: true });
  window.addEventListener('pointercancel', endPointer, { passive: true });
  window.addEventListener('blur', clearAll);
  screens.addEventListener('contextmenu', clearAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearAll(); });
  // Safari lama: cegah zoom halaman dari cubit dua jari di terminal.
  screens.addEventListener('touchmove', (e) => {
    if (e.touches.length >= 2) e.preventDefault();
  }, { passive: false });
  screens.addEventListener('gesturestart', (e) => e.preventDefault());
  // v0.27.1: zoom Ctrl + roda mouse dihapus — pemilik hanya meminta
  // cubit, dan roda mouse tidak boleh ikut mengubah font saat scroll.
})();

function copyTextFallback(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy') === true; } catch { ok = false; }
  ta.remove();
  return ok;
}
$('termCopy').onclick = async () => {
  const t = activeTermTab();
  if (!t || !t.term) { $('termStatus').textContent = 'Ketuk Hubungkan untuk memulai terminal'; return; }
  const sel = t.term.getSelection();
  if (!sel) { $('termStatus').textContent = 'Tidak ada teks terpilih'; return; }
  $('termStatus').textContent = await copyText(sel)
    ? 'Teks tersalin'
    : 'Gagal menyalin otomatis — pilih teksnya lalu salin manual';
};
$('termPaste').onclick = async () => {
  const t = activeTermTab();
  if (!t || !t.term) { $('termStatus').textContent = 'Ketuk Hubungkan untuk memulai terminal'; return; }
  let text = '';
  try { text = await navigator.clipboard.readText(); }
  catch { text = window.prompt('Tempel teks di sini untuk dikirim ke terminal:') || ''; }
  if (!text) return;
  // term.paste() menghormati bracketed-paste aplikasi (vim dkk.); fallback kirim mentah.
  if (typeof t.term.paste === 'function') t.term.paste(text); else termSend(text, t);
  t.term.focus();
};

// Ukuran terminal mengikuti kontainer: resize jendela / rotasi HP.
window.addEventListener('resize', () => { if (!$('tab-terminal').classList.contains('hidden')) fitTerm(); });
window.addEventListener('orientationchange', () => setTimeout(fitTerm, 150));

// Tab pertama selalu ada (belum tersambung sampai Hubungkan diketuk).
createTermTab(false);

// ---------- Tunnel (Cloudflare, opt-in) ----------
const TUNNEL_STATUS_LABEL = { stopped: 'Berhenti', starting: 'Memulai…', online: 'Berjalan', stopping: 'Menghentikan…', error: 'Gagal' };
let tunnelState = null;
function renderTunnel(s) {
  tunnelState = s;
  $('tunInstalled').textContent = s.installed ? ('Terpasang' + (s.version ? ' · ' + s.version : '')) : 'Tidak terpasang';
  const badge = $('tunStatus');
  badge.textContent = TUNNEL_STATUS_LABEL[s.status] || 'Tidak diketahui';
  badge.className = 'badge ' + s.status;
  badge.style.background = '';
  const safeTunUrl = safeHttpUrl(s.url);
  if (safeTunUrl) {
    $('tunUrl').textContent = s.url; $('tunUrl').href = safeTunUrl;
    $('tunUrl').classList.remove('hidden'); $('tunCopy').classList.remove('hidden'); $('tunNoUrl').classList.add('hidden');
  } else {
    $('tunUrl').classList.add('hidden'); $('tunCopy').classList.add('hidden'); $('tunNoUrl').classList.remove('hidden');
  }
  $('tunNotInstalled').classList.toggle('hidden', !!s.installed);
  const busy = s.status === 'starting' || s.status === 'online' || s.status === 'stopping';
  $('tunStart').disabled = !s.installed || busy;
  $('tunStartToken').disabled = !s.installed || busy || !s.hasConnectorToken;
  $('tunStop').disabled = s.status === 'stopped' || s.status === 'stopping';
  $('tunTokenState').textContent = s.hasConnectorToken ? 'Tersimpan (tidak ditampilkan)' : 'Belum disimpan';
  $('cfTokenState').textContent = s.hasApiToken ? 'Tersimpan (tidak ditampilkan)' : 'Belum disimpan';
  $('tunModeState').textContent = busy
    ? (s.mode === 'token' ? 'Mode token (hostname sendiri)' : 'Quick Tunnel (URL acak)')
    : 'Tidak berjalan';
  const tunPre = $('tunLogs');
  const tunText = (s.logs && s.logs.length) ? s.logs.join('\n') : 'Belum ada log.';
  if (tunPre.textContent !== tunText) {
    const tunNearBottom = tunPre.scrollTop + tunPre.clientHeight >= tunPre.scrollHeight - 40;
    tunPre.textContent = tunText;
    if (tunNearBottom) tunPre.scrollTop = tunPre.scrollHeight;
  }
}
async function loadTunnel() {
  try {
    renderTunnel(await api('/api/tunnel'));
    loadPinggy();
    loadCfRoutes();
    loadProxy();
    loadRouteTargets();
  } catch (e) { /* sesi habis dsb */ }
}

// ---------- Tunnel Pinggy (v0.35.0, gratis ±60 menit) ----------
const PINGGY_STATUS_LABEL = { stopped: 'Berhenti', starting: 'Memulai…', online: 'Berjalan', stopping: 'Menghentikan…', expired: 'Kedaluwarsa', error: 'Gagal' };
let pinggyState = null;
function pinggyCountdownText(s) {
  if (!s || s.status !== 'online' || !s.expiresAt) return '';
  const sisaMs = s.expiresAt - Date.now();
  if (sisaMs <= 0) return '· melewati batas ±60 menit, sebentar lagi putus';
  const menit = Math.floor(sisaMs / 60000);
  const detik = Math.floor((sisaMs % 60000) / 1000);
  return '· sisa ±' + menit + ' mnt ' + String(detik).padStart(2, '0') + ' dtk (alamat berubah sesudahnya)';
}
function renderPinggy(s) {
  pinggyState = s;
  $('pinggyInstalled').textContent = s.installed ? ('Terpasang' + (s.version ? ' · ' + s.version : '')) : 'Tidak terpasang';
  const badge = $('pinggyStatus');
  badge.textContent = PINGGY_STATUS_LABEL[s.status] || 'Tidak diketahui';
  badge.className = 'badge ' + s.status;
  badge.style.background = '';
  $('pinggyCountdown').textContent = pinggyCountdownText(s);
  const addr = s.address || null;
  const safeUrl = s.mode === 'http' ? safeHttpUrl(addr) : null;
  if (safeUrl) {
    $('pinggyAddressLink').textContent = addr; $('pinggyAddressLink').href = safeUrl;
    $('pinggyAddressLink').classList.remove('hidden');
    $('pinggyAddress').classList.add('hidden');
  } else if (addr) {
    $('pinggyAddress').textContent = addr;
    $('pinggyAddress').classList.remove('hidden');
    $('pinggyAddressLink').classList.add('hidden');
  } else {
    $('pinggyAddressLink').classList.add('hidden');
    $('pinggyAddress').classList.add('hidden');
  }
  $('pinggyNoAddress').classList.toggle('hidden', !!addr);
  $('pinggyCopy').classList.toggle('hidden', !addr);
  $('pinggyNotInstalled').classList.toggle('hidden', !!s.installed);
  const busy = s.status === 'starting' || s.status === 'online' || s.status === 'stopping';
  $('pinggyStart').disabled = !s.installed || busy;
  $('pinggyStop').disabled = !busy || s.status === 'stopping';
  $('pinggyMode').disabled = busy;
  $('pinggyPort').disabled = busy;
  $('pinggyPresetPanel').disabled = busy;
  $('pinggyPresetSsh').disabled = busy;
  if (busy && s.mode) $('pinggyMode').value = s.mode;
  if (busy && s.localPort) $('pinggyPort').value = s.localPort;
  if (s.panelPort) $('pinggyPresetPanel').textContent = 'Panel KeiNode (' + s.panelPort + ')';
  if (s.sshPort) $('pinggyPresetSsh').textContent = 'SSH Termux (' + s.sshPort + ')';
  const pinggyMsg = $('pinggyMsg');
  if (pinggyMsg.textContent.indexOf('Menyambung ke Pinggy') === 0) {
    if (s.status === 'online') {
      pinggyMsg.textContent = 'Tunnel Pinggy berjalan — alamat publik di atas siap dipakai.';
      pinggyMsg.className = '';
    } else if (s.status !== 'starting') {
      pinggyMsg.textContent = '';
      pinggyMsg.className = '';
    }
  }
  const pre = $('pinggyLogs');
  const pinggyText = (s.logs && s.logs.length) ? s.logs.join('\n') : 'Belum ada log.';
  if (pre.textContent !== pinggyText) {
    const nearBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;
    pre.textContent = pinggyText;
    if (nearBottom) pre.scrollTop = pre.scrollHeight;
  }
}
async function loadPinggy() {
  try { renderPinggy(await api('/api/pinggy')); } catch (e) { /* sesi habis dsb */ }
}
$('pinggyPresetPanel').onclick = () => {
  $('pinggyMode').value = 'http';
  $('pinggyPort').value = (pinggyState && pinggyState.panelPort) || 8080;
};
$('pinggyPresetSsh').onclick = () => {
  $('pinggyMode').value = 'tcp';
  $('pinggyPort').value = (pinggyState && pinggyState.sshPort) || 8022;
};
$('pinggyStart').onclick = async () => {
  const port = Number($('pinggyPort').value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    $('pinggyMsg').textContent = 'Port lokal harus bilangan bulat 1–65535.';
    $('pinggyMsg').className = 'error';
    return;
  }
  try {
    const s = await api('/api/pinggy/start', { method: 'POST', body: JSON.stringify({ mode: $('pinggyMode').value, port }) });
    if (s && s.ok === false) {
      $('pinggyMsg').textContent = 'Gagal: ' + (s.message || 'tunnel Pinggy tidak dapat dimulai');
      $('pinggyMsg').className = 'error';
    } else {
      $('pinggyMsg').textContent = 'Menyambung ke Pinggy… alamat publik tampil sesudah tersambung.';
      $('pinggyMsg').className = '';
    }
    renderPinggy(s);
  } catch (e) { $('pinggyMsg').textContent = e.message; $('pinggyMsg').className = 'error'; }
};
$('pinggyStop').onclick = async () => {
  try { renderPinggy(await api('/api/pinggy/stop', { method: 'POST' })); $('pinggyMsg').textContent = ''; $('pinggyMsg').className = ''; }
  catch (e) { $('pinggyMsg').textContent = e.message; $('pinggyMsg').className = 'error'; }
};
$('pinggyCopy').onclick = async () => {
  if (!pinggyState || !pinggyState.address) return;
  $('pinggyMsg').textContent = await copyText(pinggyState.address)
    ? 'Alamat publik Pinggy tersalin.'
    : 'Gagal menyalin otomatis — salin manual: ' + pinggyState.address;
  $('pinggyMsg').className = '';
};
async function startTunnelMode(mode) {
  try {
    const s = await api('/api/tunnel/start', { method: 'POST', body: JSON.stringify({ mode }) });
    if (s && s.ok === false) {
      $('tunMsg').textContent = 'Gagal: ' + (s.message || (s.error === 'cloudflared-not-installed' ? 'cloudflared belum terpasang' : 'tunnel tidak dapat dimulai'));
      $('tunMsg').className = 'error';
    } else { $('tunMsg').textContent = ''; $('tunMsg').className = ''; }
    renderTunnel(s);
  } catch (e) { $('tunMsg').textContent = e.message; $('tunMsg').className = 'error'; }
}
$('tunStart').onclick = () => startTunnelMode('quick');
$('tunStartToken').onclick = () => startTunnelMode('token');
$('tunTokenSave').onclick = async () => {
  // Simpan dengan kolom kosong TIDAK boleh menghapus token tersimpan —
  // penghapusan hanya lewat tombol Hapus Token yang eksplisit.
  if (!$('tunConnectorToken').value.trim()) {
    toast('Token konektor masih kosong — token tersimpan tidak diubah. Pakai Hapus Token untuk menghapusnya.', 'error');
    return;
  }
  try {
    const s = await api('/api/tunnel/token', { method: 'POST', body: JSON.stringify({ connectorToken: $('tunConnectorToken').value }) });
    $('tunConnectorToken').value = '';
    $('tunTokenMsg').textContent = 'Token konektor tersimpan.';
    $('tunTokenMsg').className = '';
    renderTunnel(s);
  } catch (e) { $('tunTokenMsg').textContent = e.message; $('tunTokenMsg').className = 'error'; }
};
$('tunTokenClear').onclick = async () => {
  if (!confirm('Hapus token konektor tersimpan? Mode token tidak dapat dinyalakan sampai token baru disimpan.')) return;
  try {
    const s = await api('/api/tunnel/token', { method: 'POST', body: JSON.stringify({ connectorToken: '' }) });
    $('tunTokenMsg').textContent = 'Token konektor dihapus.';
    $('tunTokenMsg').className = '';
    renderTunnel(s);
  } catch (e) { $('tunTokenMsg').textContent = e.message; $('tunTokenMsg').className = 'error'; }
};

// Pilihan tujuan rute/proxy dari situs Hosting + server Panel yang
// portnya diketahui; port manual tetap tersedia.
async function loadRouteTargets() {
  try {
    const [sites, procs] = await Promise.all([
      api('/api/sites').catch(() => []),
      api('/api/processes').catch(() => []),
    ]);
    const opts = ['<option value="">— port manual di bawah —</option>'];
    for (const s of sites || []) opts.push(`<option value="${esc(s.port)}">Situs: ${esc(s.name)} (port ${esc(s.port)})</option>`);
    for (const d of procs || []) {
      if (d.port && !String(d.name).startsWith('hosting-') && !String(d.name).startsWith('db-')) {
        opts.push(`<option value="${esc(d.port)}">Server: ${esc(d.name)} (port ${esc(d.port)})</option>`);
      }
    }
    for (const id of ['cfRouteTarget', 'proxyTarget']) {
      const sel = $(id);
      const keep = sel.value;
      sel.innerHTML = opts.join('');
      sel.value = keep;
    }
  } catch { /* pilihan tujuan hanya bantuan */ }
}
$('cfRouteTarget').onchange = () => { if ($('cfRouteTarget').value) $('cfRoutePort').value = $('cfRouteTarget').value; };
$('proxyTarget').onchange = () => { if ($('proxyTarget').value) $('proxyTargetPort').value = $('proxyTarget').value; };

function cfMsg(text, isError) {
  $('cfMsg').textContent = text;
  $('cfMsg').className = isError ? 'error' : '';
}
async function loadCfRoutes() {
  try {
    const d = await api('/api/tunnel/routes');
    if (!d.configured) {
      $('cfRouteList').innerHTML = '<p class="muted">' + esc(d.hasApiToken
        ? 'Pilih akun dan tunnel dulu untuk melihat rute.'
        : 'Simpan token API dan pilih tunnel untuk melihat rute.') + '</p>';
      return;
    }
    $('cfRouteList').innerHTML = (d.routes || []).length
      ? d.routes.map((r) => `
        <div class="filerow">
          <span class="name">${faIcon('globe', 'ic ic-file')} ${esc(r.hostname)}</span>
          <div class="filemeta">
            <span class="muted session-meta">ke ${esc(r.service)}${r.port ? '' : ' (di luar KeiNode)'}</span>
            <span class="fileactions">
              <button class="btn small" data-cftest="${esc(r.hostname)}" data-cfport="${esc(r.port || '')}">Tes</button>
              <button class="btn small danger" data-cfdel="${esc(r.hostname)}">Hapus rute</button>
            </span>
          </div>
        </div>`).join('')
      : emptyState('globe', 'Belum ada rute hostname di tunnel ini. Isi formulir Tambah Rute di bawah untuk membuat yang pertama.');
    $('cfRouteList').querySelectorAll('[data-cfdel]').forEach((b) => b.onclick = async () => {
      if (!confirm(`Hapus rute ${b.dataset.cfdel}? Hostname itu tidak lagi membuka layanan lokal.`)) return;
      try {
        const out = await api('/api/tunnel/routes', { method: 'DELETE', body: JSON.stringify({ hostname: b.dataset.cfdel }) });
        cfMsg(`Rute ${out.hostname} dihapus. DNS: ${out.dns.action}.`);
        loadCfRoutes();
      } catch (e) { cfMsg(e.message, true); }
    });
    $('cfRouteList').querySelectorAll('[data-cftest]').forEach((b) => b.onclick = () => {
      $('cfRouteHost').value = b.dataset.cftest;
      if (b.dataset.cfport) $('cfRoutePort').value = b.dataset.cfport;
      testCfRoute();
    });
  } catch (e) {
    $('cfRouteList').innerHTML = '<p class="muted">' + esc(e.message) + '</p>';
  }
}
$('cfTokenSave').onclick = async () => {
  if (!$('cfApiToken').value.trim()) {
    toast('Token API masih kosong — token tersimpan tidak diubah. Pakai Hapus Token API untuk menghapusnya.', 'error');
    return;
  }
  try {
    const s = await api('/api/tunnel/api-token', {
      method: 'POST',
      body: JSON.stringify({ apiToken: $('cfApiToken').value, accountId: $('cfAccountId').value }),
    });
    $('cfApiToken').value = '';
    cfMsg('Token API tersimpan. Ketuk Muat Tunnel untuk memilih tunnel.');
    renderTunnel(s);
  } catch (e) { cfMsg(e.message, true); }
};
$('cfTokenClear').onclick = async () => {
  if (!confirm('Hapus token API tersimpan beserta pilihan akun/tunnel? Rute yang sudah terpasang di Cloudflare tidak ikut terhapus.')) return;
  try {
    const s = await api('/api/tunnel/api-token', { method: 'POST', body: JSON.stringify({ apiToken: '' }) });
    cfMsg('Token API dihapus.');
    renderTunnel(s);
    loadCfRoutes();
  } catch (e) { cfMsg(e.message, true); }
};
$('cfLoadTunnels').onclick = async () => {
  try {
    cfMsg('Memuat daftar tunnel dari Cloudflare…');
    const d = await api('/api/tunnel/cf/tunnels');
    const opts = ['<option value="">— pilih tunnel —</option>'];
    for (const acct of d.accounts || []) {
      for (const t of acct.tunnels || []) {
        opts.push(`<option value="${esc(acct.accountId)}|${esc(t.id)}">${esc(t.name)} — ${esc(acct.accountName)}${t.status ? ' (' + esc({ healthy: 'sehat', inactive: 'tidak aktif', degraded: 'terganggu', down: 'mati' }[t.status] || 'status tidak diketahui') + ')' : ''}</option>`);
      }
    }
    $('cfTunnelSel').innerHTML = opts.join('');
    if (d.selected && d.selected.accountId && d.selected.tunnelId) {
      $('cfTunnelSel').value = d.selected.accountId + '|' + d.selected.tunnelId;
    }
    cfMsg(opts.length > 1 ? 'Pilih tunnel lalu ketuk Pakai Tunnel Ini.' : 'Tidak ada tunnel di akun ini. Buat tunnel dulu di Cloudflare Zero Trust.');
  } catch (e) { cfMsg(e.message, true); }
};
$('cfSelectTunnel').onclick = async () => {
  const [accountId, tunnelId] = String($('cfTunnelSel').value || '').split('|');
  if (!accountId || !tunnelId) { cfMsg('Pilih tunnel dulu.', true); return; }
  try {
    const s = await api('/api/tunnel/cf/select', { method: 'POST', body: JSON.stringify({ accountId, tunnelId }) });
    cfMsg('Tunnel terpilih. Rute di bawah adalah rute tunnel ini.');
    renderTunnel(s);
    loadCfRoutes();
  } catch (e) { cfMsg(e.message, true); }
};
$('cfRouteAdd').onclick = async () => {
  try {
    cfMsg('Memasang rute dan DNS di Cloudflare…');
    const out = await api('/api/tunnel/routes', {
      method: 'POST',
      body: JSON.stringify({ hostname: $('cfRouteHost').value, port: Number($('cfRoutePort').value) }),
    });
    cfMsg(`Rute ${out.hostname} ke port ${out.port} terpasang. DNS: ${out.dns.action}${out.dns.zone ? ' (zona ' + out.dns.zone + ')' : ''}. Pastikan tunnel Mode Token dan layanan tujuan berjalan, lalu ketuk Tes Rute.`);
    loadCfRoutes();
  } catch (e) { cfMsg(e.message, true); }
};
async function testCfRoute() {
  try {
    cfMsg('Mengetes layanan lokal dan alamat publik…');
    const d = await api('/api/tunnel/routes/test', {
      method: 'POST',
      body: JSON.stringify({ hostname: $('cfRouteHost').value, port: Number($('cfRoutePort').value) }),
    });
    const fmt = (x) => x.ok ? `sehat (HTTP ${x.httpCode}, ${x.ms} ms)` : `bermasalah (${x.httpCode ? 'HTTP ' + x.httpCode : x.error === 'timeout' ? 'tidak menjawab (timeout)' : x.error === 'ECONNREFUSED' ? 'koneksi ditolak — layanan tidak berjalan' : 'tidak dapat dijangkau'}, ${x.ms} ms)`;
    cfMsg(`Tes ${d.hostname}: lokal ${fmt(d.local)}; publik ${fmt(d.publik)}.`, !(d.local.ok && d.publik.ok));
  } catch (e) { cfMsg(e.message, true); }
}
$('cfRouteTest').onclick = testCfRoute;

// ---------- Reverse proxy hostname lokal ----------
function proxyMsg(text, isError) {
  $('proxyMsg').textContent = text;
  $('proxyMsg').className = isError ? 'error' : '';
}
let proxySettingsDirty = false;
function renderProxy(s) {
  const badge = $('proxyStatus');
  badge.textContent = s.running ? 'Berjalan' : 'Berhenti';
  badge.className = 'badge ' + (s.running ? 'online' : 'stopped');
  $('proxyBound').textContent = s.running
    ? `mendengarkan ${s.boundHost}:${s.boundPort}`
    : (s.lastError || '');
  // Pengaturan yang belum disimpan tidak ditimpa render ulang
  // (muat ulang daftar pemetaan dsb. tidak boleh membuang ketikan).
  if (!proxySettingsDirty) {
    $('proxyPort').value = s.port;
    $('proxyLan').checked = !!s.lan;
  }
  $('proxyStart').disabled = !!s.running;
  $('proxyStop').disabled = !s.running;
  const isLocalhostName = (h) => h === 'localhost' || String(h).endsWith('.localhost');
  $('proxyList').innerHTML = (s.mappings || []).length
    ? s.mappings.map((m) => `
      <div class="filerow">
        <span class="name">${faIcon('globe', 'ic ic-file')} ${esc(m.hostname)}${m.label ? ' <span class="badge planned">' + esc(m.label) + '</span>' : ''} ${isLocalhostName(m.hostname)
          ? '<span class="badge ok">Langsung bisa dibuka di HP ini</span>'
          : '<span class="badge planned">Butuh DNS/hosts</span>'}</span>
        <div class="filemeta">
          <span class="muted session-meta">ke 127.0.0.1:${esc(m.port)}${s.running ? ' — buka http://' + esc(m.hostname) + ':' + esc(s.boundPort) + '/' : ''}${isLocalhostName(m.hostname) ? '' : ' (nama ini hanya terbuka bila DNS/hosts mengarahkannya ke HP ini)'}</span>
          <span class="fileactions"><button class="btn small" data-proxytest="${esc(m.id)}">Tes</button><button class="btn small danger" data-proxydel="${esc(m.id)}" data-proxyhost="${esc(m.hostname)}">Hapus</button></span>
        </div>
      </div>`).join('')
    : emptyState('globe', 'Belum ada pemetaan hostname. Tambah pemetaan .localhost di bawah, nyalakan proxy, lalu buka alamatnya di browser.');
  $('proxyList').querySelectorAll('[data-proxytest]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      const d = await api('/api/proxy/mappings/test', { method: 'POST', body: JSON.stringify({ id: b.dataset.proxytest }) });
      const detail = d.httpCode ? `HTTP ${d.httpCode}` : (d.error === 'refused' ? 'koneksi ditolak — layanan tujuan tidak berjalan' : d.error || 'tidak menjawab');
      proxyMsg(`Tes ${d.hostname} → 127.0.0.1:${d.port}: ${d.label} (${detail}, ${d.ms} ms). ${d.dnsNote}`, !d.ok);
    } catch (e) { proxyMsg(e.message, true); }
    b.disabled = false;
  });
  $('proxyList').querySelectorAll('[data-proxydel]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Hapus pemetaan ${b.dataset.proxyhost}? Hostname itu tidak lagi diteruskan ke layanan tujuannya.`)) return;
    try {
      renderProxy(await api('/api/proxy/mappings', { method: 'DELETE', body: JSON.stringify({ id: b.dataset.proxydel }) }));
      proxyMsg('Pemetaan dihapus.');
    } catch (e) { proxyMsg(e.message, true); }
  });
}
async function loadProxy() {
  try { renderProxy(await api('/api/proxy')); } catch { /* sesi habis dsb */ }
}
async function saveProxySettings() {
  const s = await api('/api/proxy/settings', {
    method: 'POST',
    body: JSON.stringify({ port: Number($('proxyPort').value), lan: $('proxyLan').checked }),
  });
  proxySettingsDirty = false;
  renderProxy(s);
  return s;
}
$('proxyPort').addEventListener('input', () => { proxySettingsDirty = true; });
$('proxyLan').addEventListener('change', () => { proxySettingsDirty = true; });
$('proxySettingsSave').onclick = async () => {
  try {
    await saveProxySettings();
    proxyMsg('Pengaturan proxy tersimpan. Berlaku saat proxy dinyalakan ulang.');
  } catch (e) { proxyMsg(e.message, true); }
};
$('proxyStart').onclick = async () => {
  try {
    // Nyalakan dengan pengaturan yang terlihat di formulir: simpan
    // dulu bila ada perubahan belum tersimpan, jangan diam-diam
    // memakai port/LAN lama dari server.
    if (proxySettingsDirty) await saveProxySettings();
    renderProxy(await api('/api/proxy/start', { method: 'POST', body: '{}' }));
    proxyMsg('Reverse proxy berjalan.');
  } catch (e) { proxyMsg(e.message, true); }
};
$('proxyStop').onclick = async () => {
  try {
    renderProxy(await api('/api/proxy/stop', { method: 'POST', body: '{}' }));
    proxyMsg('Reverse proxy berhenti.');
  } catch (e) { proxyMsg(e.message, true); }
};
$('proxyAdd').onclick = async () => {
  try {
    const target = $('proxyTarget');
    // Label tujuan hanya bila port yang dikirim benar-benar port
    // tujuan terpilih — port manual yang diubah sesudah memilih
    // tidak boleh memakai nama layanan lain.
    const label = (target.value && Number($('proxyTargetPort').value) === Number(target.value))
      ? target.options[target.selectedIndex].textContent.replace(/\s*\(port \d+\)$/, '') : '';
    renderProxy(await api('/api/proxy/mappings', {
      method: 'POST',
      body: JSON.stringify({ hostname: $('proxyHost').value, port: Number($('proxyTargetPort').value), label }),
    }));
    $('proxyHost').value = '';
    proxyMsg('Pemetaan ditambahkan. Ketuk Tes untuk memeriksa layanan tujuan, lalu buka alamat hostname-nya.');
  } catch (e) { proxyMsg(e.message, true); }
};
$('tunStop').onclick = async () => {
  try { await api('/api/tunnel/stop', { method: 'POST' }); $('tunMsg').textContent = ''; loadTunnel(); }
  catch (e) { $('tunMsg').textContent = e.message; $('tunMsg').className = 'error'; }
};
$('tunCopy').onclick = async () => {
  if (!tunnelState || !tunnelState.url) return;
  $('tunMsg').textContent = await copyText(tunnelState.url)
    ? 'Alamat tunnel tersalin.'
    : 'Gagal menyalin otomatis — salin manual: ' + tunnelState.url;
  $('tunMsg').className = '';
};
// Polling tunnel: tiap 5 dtk selama tab Tunnel aktif ATAU tunnel sedang
// starting/online. Hanya status proses — rute Cloudflare tidak diambil
// berkala supaya API Cloudflare tidak dipukul terus-menerus. Pinggy
// ikut dipolling dengan aturan sama (alamat + hitung mundur ±60 menit).
let tunnelPollInFlight = false;
setInterval(async () => {
  if (document.hidden || tunnelPollInFlight) return;
  const tabActive = !$('tab-tunnel').classList.contains('hidden');
  const busy = tunnelState && (tunnelState.status === 'starting' || tunnelState.status === 'online');
  const pinggyBusy = pinggyState && (pinggyState.status === 'starting' || pinggyState.status === 'online' || pinggyState.status === 'stopping');
  if (!tabActive && !busy && !pinggyBusy) return;
  tunnelPollInFlight = true;
  try {
    if (tabActive || busy) {
      try { renderTunnel(await api('/api/tunnel')); } catch { /* sesi habis dsb */ }
    }
    if (tabActive || pinggyBusy) await loadPinggy();
  } finally { tunnelPollInFlight = false; }
}, 5000);

// ---------- Aplikasi ----------
const APP_STATUS_LABEL = { online: 'Berjalan', offline: 'Berhenti', running: 'Berjalan', stopped: 'Berhenti', planned: 'Direncanakan', 'not-installed': 'Belum terpasang', installing: 'Memasang…', 'install-failed': 'Pemasangan gagal' };
const APP_KIND_LABEL = { detected: 'Hanya dipantau', managed: 'Dikelola KeiNode', installable: 'Bisa dipasang', planned: 'Direncanakan' };
const NC_STAGE_LABEL = { idle: 'Belum dijalankan', running: 'Berjalan…', done: 'Selesai', failed: 'Gagal' };
const installPollers = {}; // id aplikasi -> interval polling install-status

function stopInstallPoll(id) {
  if (installPollers[id]) { clearInterval(installPollers[id]); delete installPollers[id]; }
}
function startInstallPoll(id) {
  stopInstallPoll(id);
  installPollers[id] = setInterval(async () => {
    if ($('tab-apps').classList.contains('hidden')) { stopInstallPoll(id); return; }
    try {
      const s = await api('/api/apps/install-status?id=' + encodeURIComponent(id));
      const stageEl = document.querySelector(`[data-install-stage="${id}"]`);
      if (stageEl) stageEl.textContent = s.stageLabel || 'Memasang…';
      const pre = document.querySelector(`[data-install-log="${id}"]`);
      if (pre) { pre.textContent = (s.logTail || []).join('\n'); pre.scrollTop = pre.scrollHeight; }
      if (s.state !== 'running') {
        stopInstallPoll(id);
        if (s.state === 'failed') toast('Pemasangan gagal — lihat log aplikasi', 'error');
        else if (s.installed) toast('Aplikasi terpasang', 'success');
        else toast('Tahap pemasangan selesai', 'success');
        loadApps();
      }
    } catch { /* polling gagal sesaat — abaikan, coba lagi siklus berikut */ }
  }, 2000);
}

async function doInstall(id, body) {
  try {
    await api('/api/apps/install', { method: 'POST', body: JSON.stringify({ id, ...body }) });
    toast('Pemasangan dimulai', 'success');
  } catch (e) { toast(e.message, 'error'); }
  loadApps();
}

// Form password admin (Filebrowser & tahap 3 Nextcloud): password dibuat
// pemilik saat memasang — tidak ada password bawaan di mana pun.
function installFormHtml(formKey, appId, label) {
  return `<div class="install-form hidden" id="iform-${formKey}">
    <label>${esc(label)} <input type="password" id="ipass-${formKey}" autocomplete="new-password"></label>
    <div class="row">
      <button class="btn small yellow" data-install-go="${formKey}">${faIcon('download', 'ic ic-inline')} Mulai Pasang</button>
      <button class="btn small" data-install-cancel="${formKey}">Batal</button>
    </div></div>`;
}

function installableHtml(a) {
  const ins = a.install || {};
  const parts = [];
  if (a.warning) parts.push(`<p class="muted">${faIcon('triangle-exclamation', 'ic ic-inline')} ${esc(a.warning)}</p>`);
  if (ins.installed) {
    parts.push(`<div class="act-main">
      <button class="btn small yellow" data-appact="start" data-id="${esc(a.id)}" ${a.status === 'running' ? 'disabled' : ''}>${faIcon('play', 'ic ic-inline')} Start</button>
      <button class="btn small" data-appact="stop" data-id="${esc(a.id)}" ${a.status === 'running' ? '' : 'disabled'}>${faIcon('stop', 'ic ic-inline')} Stop</button>
    </div>
    <div class="act-full">
      <button class="btn small danger" data-uninstall="${esc(a.id)}" data-name="${esc(a.name)}">${faIcon('trash', 'ic ic-inline')} Hapus aplikasi</button>
    </div>`);
    return parts.join('');
  }
  if (a.status === 'installing') {
    parts.push(`<p>Tahap: <strong data-install-stage="${esc(a.id)}">${esc(ins.stageLabel || 'Memasang…')}</strong></p>
    <pre class="install-log" data-install-log="${esc(a.id)}">${esc((ins.logTail || []).join('\n'))}</pre>
    <p class="muted">Log diperbarui tiap 2 detik. Jangan jalankan ulang KeiNode selama pemasangan.</p>`);
    return parts.join('');
  }
  // Belum terpasang (atau gagal): tombol pasang / coba lagi.
  if (a.status === 'install-failed') {
    parts.push(`<p class="error">${faIcon('triangle-exclamation', 'ic ic-inline')} Pemasangan gagal: ${esc(ins.error || 'penyebab tidak diketahui')}</p>
    <pre class="install-log">${esc((ins.logTail || []).join('\n'))}</pre>`);
  }
  const btnLabel = a.status === 'install-failed' ? 'Coba Lagi' : 'Pasang';
  if (ins.kind === 'staged') {
    const labels = Array.isArray(ins.stages) ? ins.stages : [];
    const states = ins.stageStates || {};
    const anyRunning = [1, 2, 3].some((n) => (states[n] || {}).state === 'running');
    parts.push(labels.map((lab, i) => {
      const n = i + 1;
      const st = (states[n] || {}).state || 'idle';
      const prereqOk = n === 1 || ((states[n - 1] || {}).state === 'done');
      const canRun = prereqOk && !anyRunning;
      return `<div class="stage-row">
        <span class="badge ${st === 'done' ? 'ok' : st === 'failed' ? 'install-failed' : st === 'running' ? 'installing' : 'not-installed'}">Tahap ${n}: ${esc(NC_STAGE_LABEL[st] || 'Tidak diketahui')}</span>
        <span>${esc(lab)}</span>
        ${canRun ? `<button class="btn small yellow" data-ncstage="${n}">${st === 'failed' ? 'Ulangi tahap ' + n : 'Jalankan tahap ' + n}</button>` : ''}
      </div>`;
    }).join(''));
    parts.push(installFormHtml('nextcloud-3', a.id, 'Password admin Nextcloud (minimal 10 karakter) — masuk nanti sebagai pengguna admin'));
  } else if (ins.kind === 'download') {
    parts.push(`<div class="row"><button class="btn small yellow" data-install="${esc(a.id)}">${faIcon('download', 'ic ic-inline')} ${btnLabel}</button></div>`);
    parts.push(installFormHtml(a.id, a.id, `Password admin ${a.name} (minimal 12 karakter) — masuk nanti sebagai pengguna admin, tidak ada password bawaan`));
  } else {
    parts.push(`<div class="row"><button class="btn small yellow" data-install="${esc(a.id)}">${faIcon('download', 'ic ic-inline')} ${btnLabel}</button></div>`);
  }
  return parts.join('');
}

// ---------- Runtime (v0.22.0) ----------
const runtimePollers = {};
function stopRuntimePoll(id) {
  if (runtimePollers[id]) { clearInterval(runtimePollers[id]); delete runtimePollers[id]; }
}
function startRuntimePoll(id) {
  stopRuntimePoll(id);
  runtimePollers[id] = setInterval(async () => {
    if ($('tab-apps').classList.contains('hidden')) { stopRuntimePoll(id); return; }
    try {
      const s = await api('/api/runtimes/install-status?id=' + encodeURIComponent(id));
      const pre = document.querySelector(`[data-runtime-log="${id}"]`);
      if (pre) { pre.textContent = (s.logTail || []).join('\n'); pre.scrollTop = pre.scrollHeight; }
      if (s.state !== 'running') {
        stopRuntimePoll(id);
        toast(s.state === 'failed' ? 'Pemasangan runtime gagal — lihat log' : 'Runtime terpasang', s.state === 'failed' ? 'error' : 'success');
        loadRuntimes();
      }
    } catch { /* polling gagal sesaat — coba lagi siklus berikut */ }
  }, 2000);
}
async function loadRuntimes() {
  const box = $('runtimeList');
  if (!box) return;
  try {
    const runtimes = await api('/api/runtimes');
    box.innerHTML = runtimes.map((r) => {
      const ins = r.install || {};
      const installing = ins.state === 'running';
      return `<div class="filerow">
        <span class="name">${esc(r.name)} <span class="badge ${r.installed ? 'ok' : 'not-installed'}">${r.installed ? 'Terpasang' : 'Belum terpasang'}</span></span>
        <div class="filemeta">
          <span class="muted">${r.installed ? 'Versi ' + esc(r.version) : 'Paket Termux: ' + esc(r.pkg)}${r.extraVersions && r.extraVersions.length ? ' · versi nvm lain: ' + esc(r.extraVersions.join(', ')) : ''}</span>
          <span class="fileactions"><button class="btn small ${r.installed ? '' : 'yellow'}" data-runtime-install="${esc(r.id)}" ${installing ? 'disabled' : ''}>${faIcon('download', 'ic ic-inline')} ${installing ? 'Memasang…' : r.installed ? 'Perbarui' : 'Pasang'}</button></span>
        </div>
        ${installing || ins.state === 'failed' ? `<pre class="install-log" data-runtime-log="${esc(r.id)}">${esc((ins.logTail || []).join('\n'))}</pre>` : ''}
        ${ins.state === 'failed' && ins.error ? `<p class="error">${esc(ins.error)}</p>` : ''}
      </div>`;
    }).join('');
    box.querySelectorAll('[data-runtime-install]').forEach((b) => b.onclick = async () => {
      if (!confirm('Pasang/perbarui runtime ini lewat paket Termux? Prosesnya dapat berlangsung beberapa menit dan memakai data.')) return;
      try {
        await api('/api/runtimes/install', { method: 'POST', body: JSON.stringify({ id: b.dataset.runtimeInstall }) });
        toast('Pemasangan runtime dimulai', 'success');
      } catch (e) { toast(e.message, 'error'); }
      loadRuntimes();
    });
    runtimes.forEach((r) => { if (r.install && r.install.state === 'running') startRuntimePoll(r.id); });
  } catch (e) {
    box.innerHTML = '<p class="muted">Status runtime tidak termuat. Ketuk Muat Ulang Status di atas untuk mencoba lagi.</p>';
  }
}

// ---------- Database (v0.23.0) ----------
const databasePollers = {};
function stopDatabasePoll(id) {
  if (databasePollers[id]) { clearInterval(databasePollers[id]); delete databasePollers[id]; }
}
function startDatabasePoll(id) {
  stopDatabasePoll(id);
  databasePollers[id] = setInterval(async () => {
    if ($('tab-apps').classList.contains('hidden')) { stopDatabasePoll(id); return; }
    try {
      const s = await api('/api/databases/job?engine=' + encodeURIComponent(id));
      const pre = document.querySelector(`[data-database-log="${id}"]`);
      if (pre) { pre.textContent = (s.logTail || []).join('\n'); pre.scrollTop = pre.scrollHeight; }
      if (s.state !== 'running') {
        stopDatabasePoll(id);
        toast(s.state === 'failed' ? 'Pekerjaan database gagal — lihat log' : 'Database siap', s.state === 'failed' ? 'error' : 'success');
        loadDatabases();
      }
    } catch { /* polling gagal sesaat — coba lagi siklus berikut */ }
  }, 2000);
}
async function loadDatabaseList(engine, box) {
  try {
    const d = await api('/api/databases/list?engine=' + encodeURIComponent(engine));
    const userDbs = (d.databases || []).filter((x) => !x.system);
    box.innerHTML = userDbs.length ? userDbs.map((x) => `
      <div class="filerow">
        <span class="name">${esc(x.name)}</span>
        <div class="filemeta">
          <span class="muted">Database pengguna</span>
          <span class="fileactions"><button class="btn small danger" data-db-drop="${esc(engine)}" data-db-name="${esc(x.name)}">${faIcon('trash', 'ic ic-inline')} Hapus</button></span>
        </div>
      </div>`).join('')
      : '<p class="muted">Belum ada database pengguna. Buat lewat formulir di bawah.</p>';
    box.querySelectorAll('[data-db-drop]').forEach((b) => b.onclick = async () => {
      const name = b.dataset.dbName;
      const confirmName = prompt(`Hapus database "${name}" beserta seluruh isinya? Ketik ulang nama database untuk mengonfirmasi:`);
      if (confirmName === null) return;
      const dropUser = confirm('Sekalian hapus pengguna dengan nama yang sama bila ada?');
      try {
        await api('/api/databases/drop', { method: 'POST', body: JSON.stringify({ engine: b.dataset.dbDrop, name, confirmName, username: name, dropUser }) });
        toast('Database dihapus', 'success');
      } catch (e) { toast(e.message, 'error'); }
      loadDatabases();
    });
  } catch (e) {
    box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}
let dbPasswordShown = false;
async function loadDatabases() {
  const box = $('databaseList');
  if (!box) return;
  // Password sekali-tampil sedang dibaca: render ulang apa pun
  // (Muat Ulang Status, polling selesai, buka tab) tidak boleh
  // menghapusnya. Hanya tombol tutup di kotak password yang
  // mengakhiri keadaan ini.
  if (dbPasswordShown) { loadSqlite(); return; }
  // Jangan render ulang saat pemilik mengetik di formulir buat database
  // atau sedang membaca password sekali-tampil.
  const ae = document.activeElement;
  if (ae && box.contains(ae) && (ae.tagName === 'INPUT')) return;
  try {
    const engines = await api('/api/databases');
    box.innerHTML = engines.filter((e) => e.port).map((e) => {
      const job = e.job || {};
      const busy = job.state === 'running';
      const stateBadge = e.running
        ? '<span class="badge running">Berjalan</span>'
        : e.external ? '<span class="badge warn">Port dipakai proses lain</span>'
        : e.installed ? '<span class="badge stopped">Berhenti</span>'
        : '<span class="badge not-installed">Belum terpasang</span>';
      return `<div class="filerow">
        <span class="name">${esc(e.name)} ${stateBadge}</span>
        <div class="filemeta">
          <span class="muted">${e.installed ? 'Versi ' + esc(e.version || '?') : 'Paket Termux: ' + esc(e.pkg)} · port ${e.port} (127.0.0.1 saja) · data ${e.initialized ? 'sudah disiapkan' : 'belum disiapkan'}</span>
          <span class="fileactions">
            <button class="btn small ${e.installed ? '' : 'yellow'}" data-db-install="${esc(e.id)}" ${busy ? 'disabled' : ''}>${faIcon('download', 'ic ic-inline')} ${busy && job.kind === 'install' ? 'Memasang…' : e.installed ? 'Perbarui' : 'Pasang'}</button>
            ${e.installed && !e.initialized ? `<button class="btn small yellow" data-db-init="${esc(e.id)}" ${busy ? 'disabled' : ''}>${busy && job.kind === 'init' ? 'Menyiapkan…' : 'Siapkan Data'}</button>` : ''}
            ${e.initialized && !e.running ? `<button class="btn small yellow" data-db-start="${esc(e.id)}" ${busy || e.external ? 'disabled' : ''}>${faIcon('play', 'ic ic-inline')} Start</button>` : ''}
            ${e.running ? `<button class="btn small" data-db-stop="${esc(e.id)}">${faIcon('stop', 'ic ic-inline')} Stop</button>` : ''}
          </span>
        </div>
        ${busy || job.state === 'failed' ? `<pre class="install-log" data-database-log="${esc(e.id)}">${esc((job.logTail || []).join('\n'))}</pre>` : ''}
        ${job.state === 'failed' && job.error ? `<p class="error">${esc(job.error)}</p>` : ''}
        ${e.external ? '<p class="muted">Port menjawab tetapi bukan proses KeiNode — panel tidak mengambil alih database itu.</p>' : ''}
        ${e.running ? `
        <div data-db-dbs="${esc(e.id)}"><p class="muted">Memuat database…</p></div>
        <label>Nama database baru <input data-db-newname="${esc(e.id)}" placeholder="Contoh: toko" autocomplete="off"></label>
        <label>Nama pengguna <input data-db-newuser="${esc(e.id)}" placeholder="Kosongkan untuk sama dengan nama database" autocomplete="off"></label>
        <div class="row"><button class="btn small yellow" data-db-create="${esc(e.id)}">${faIcon('plus', 'ic ic-inline')} Buat Database</button></div>
        <div data-db-created="${esc(e.id)}"></div>` : ''}
      </div>`;
    }).join('');
    box.querySelectorAll('[data-db-install]').forEach((b) => b.onclick = async () => {
      if (!confirm('Pasang/perbarui database ini lewat paket Termux? Unduhannya besar dan dapat berlangsung beberapa menit.')) return;
      try { await api('/api/databases/install', { method: 'POST', body: JSON.stringify({ engine: b.dataset.dbInstall }) }); toast('Pemasangan database dimulai', 'success'); }
      catch (err) { toast(err.message, 'error'); }
      loadDatabases();
    });
    box.querySelectorAll('[data-db-init]').forEach((b) => b.onclick = async () => {
      if (!confirm('Siapkan folder data database ini di data/databases/? Hanya dilakukan sekali.')) return;
      try { await api('/api/databases/init', { method: 'POST', body: JSON.stringify({ engine: b.dataset.dbInit }) }); toast('Menyiapkan data database', 'success'); }
      catch (err) { toast(err.message, 'error'); }
      loadDatabases();
    });
    box.querySelectorAll('[data-db-start]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await api('/api/databases/start', { method: 'POST', body: JSON.stringify({ engine: b.dataset.dbStart }) }); toast('Database berjalan', 'success'); }
      catch (err) { toast(err.message, 'error'); }
      loadDatabases();
    });
    box.querySelectorAll('[data-db-stop]').forEach((b) => b.onclick = async () => {
      try { await api('/api/databases/stop', { method: 'POST', body: JSON.stringify({ engine: b.dataset.dbStop }) }); toast('Database dihentikan', 'success'); }
      catch (err) { toast(err.message, 'error'); }
      loadDatabases();
    });
    box.querySelectorAll('[data-db-create]').forEach((b) => b.onclick = async () => {
      const engine = b.dataset.dbCreate;
      const name = box.querySelector(`[data-db-newname="${engine}"]`).value.trim();
      const username = box.querySelector(`[data-db-newuser="${engine}"]`).value.trim();
      if (!name) { toast('Nama database wajib diisi', 'error'); return; }
      try {
        const d = await api('/api/databases/create', { method: 'POST', body: JSON.stringify({ engine, name, username: username || undefined }) });
        const out = box.querySelector(`[data-db-created="${engine}"]`);
        // Password hanya tampil di sini, sekali. Tidak disimpan di mana pun.
        dbPasswordShown = true;
        out.innerHTML = `<div class="warnbox">
          <strong>Database "${esc(d.database)}" dibuat — simpan sekarang, password hanya ditampilkan sekali.</strong>
          <p>Pengguna: <code>${esc(d.username)}</code><br>Password: <code>${esc(d.password)}</code><br>URL koneksi: <code>${esc(d.connectionUrl)}</code></p>
          <div class="row"><button class="btn small yellow" data-db-copyurl>${faIcon('copy', 'ic ic-inline')} Salin URL Koneksi</button><button class="btn small" data-db-dismiss>Sudah kusimpan — tutup</button></div>
        </div>`;
        out.querySelector('[data-db-dismiss]').onclick = () => {
          dbPasswordShown = false;
          out.innerHTML = '';
          loadDatabases();
        };
        out.querySelector('[data-db-copyurl]').onclick = async () => {
          const copied = await copyText(d.connectionUrl);
          if (copied) toast('URL koneksi tersalin', 'success');
          else toast('Gagal menyalin otomatis — salin manual URL koneksi di atas, password hanya tampil sekali', 'error');
        };
        toast('Database dibuat', 'success');
        const listBox = box.querySelector(`[data-db-dbs="${engine}"]`);
        if (listBox) loadDatabaseList(engine, listBox);
      } catch (err) { toast(err.message, 'error'); }
    });
    engines.forEach((e) => {
      if (e.job && e.job.state === 'running') startDatabasePoll(e.id);
      if (e.running) {
        const listBox = box.querySelector(`[data-db-dbs="${e.id}"]`);
        if (listBox) loadDatabaseList(e.id, listBox);
      }
    });
  } catch (e) {
    box.innerHTML = '<p class="muted">Status database tidak termuat. Ketuk Muat Ulang Status di atas untuk mencoba lagi.</p>';
  }
  loadSqlite();
  if (!queryTargetsLoaded) { queryTargetsLoaded = true; loadQueryTargets(); }
}
async function loadSqlite() {
  const box = $('sqliteList');
  if (!box) return;
  try {
    const d = await api('/api/databases/sqlite');
    box.innerHTML = (d.files || []).length ? d.files.map((f) => `
      <div class="filerow">
        <span class="name">${esc(f.path)}</span>
        <div class="filemeta">
          <span class="muted">${fmtBytes(f.size)}</span>
          <span class="fileactions"><button class="btn small" data-sqlite-tables="${esc(f.path)}">${faIcon('list-ul', 'ic ic-inline')} Tabel</button></span>
        </div>
        <div data-sqlite-out="${esc(f.path)}"></div>
      </div>`).join('') + (d.truncated ? '<p class="muted">Daftar dibatasi — sebagian berkas mungkin tidak tampil.</p>' : '')
      : emptyState('database', 'Belum ada berkas SQLite ditemukan. Buat berkas baru lewat kolom di bawah.');
    box.querySelectorAll('[data-sqlite-tables]').forEach((b) => b.onclick = async () => {
      const out = box.querySelector(`[data-sqlite-out="${CSS.escape(b.dataset.sqliteTables)}"]`);
      try {
        const t = await api('/api/databases/sqlite/tables?path=' + encodeURIComponent(b.dataset.sqliteTables));
        out.innerHTML = t.tables === null
          ? `<p class="muted">${esc(t.note || 'Tabel tidak dapat dibaca.')}</p>`
          : t.tables.length ? `<p class="muted">Tabel: ${t.tables.map(esc).join(', ')}</p>` : '<p class="muted">Belum ada tabel di berkas ini. Tabel dibuat oleh aplikasi yang memakai berkas SQLite ini.</p>';
      } catch (err) { out.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
    });
  } catch (e) {
    box.innerHTML = '<p class="muted">Daftar SQLite tidak termuat.</p>';
  }
}
$('sqliteCreate').onclick = async () => {
  const p = $('sqliteNewPath').value.trim();
  if (!p) { toast('Lokasi berkas SQLite wajib diisi', 'error'); return; }
  try {
    await api('/api/databases/sqlite/create', { method: 'POST', body: JSON.stringify({ path: p }) });
    $('sqliteNewPath').value = '';
    toast('Berkas SQLite dibuat', 'success');
    loadSqlite();
  } catch (e) { toast(e.message, 'error'); }
};


// ---------- Konsol Query SQL (v0.29.0) ----------
let queryTargetsLoaded = false;
function queryTargetHint() {
  const engine = $('queryEngine').value;
  $('queryTargetLabel').textContent = engine === 'sqlite' ? 'Berkas SQLite' : 'Nama database';
  $('queryTarget').placeholder = engine === 'sqlite' ? 'Contoh: proyekku/toko.db' : 'Contoh: toko';
}
async function loadQueryTargets() {
  queryTargetHint();
  const engine = $('queryEngine').value;
  const list = $('queryTargetList');
  list.innerHTML = '';
  try {
    if (engine === 'sqlite') {
      const d = await api('/api/databases/sqlite');
      list.innerHTML = (d.files || []).map((f) => `<option value="${esc(f.path)}"></option>`).join('');
    } else {
      const d = await api('/api/databases/list?engine=' + encodeURIComponent(engine));
      list.innerHTML = (d.databases || []).filter((x) => !x.system)
        .map((x) => `<option value="${esc(x.name)}"></option>`).join('');
    }
  } catch { /* mesin mati/belum siap: kolom tetap bisa diisi manual, error jujur saat query dijalankan */ }
}
$('queryEngine').onchange = loadQueryTargets;
$('queryReadOnly').onchange = () => {
  const box = $('queryReadOnly');
  if (!box.checked) {
    const ok = confirm('Buka mode tulis konsol query? Pernyataan INSERT/UPDATE/DELETE/DROP akan benar-benar mengubah database dan tidak dapat dibatalkan dari sini.');
    if (!ok) { box.checked = true; return; }
  }
  $('queryWriteWarn').classList.toggle('hidden', box.checked);
};
$('queryRun').onclick = async () => {
  const engine = $('queryEngine').value;
  const target = $('queryTarget').value.trim();
  const sql = $('querySql').value.trim();
  const readOnly = $('queryReadOnly').checked;
  const out = $('queryResult');
  if (!target) { toast(engine === 'sqlite' ? 'Lokasi berkas SQLite wajib diisi' : 'Nama database wajib diisi', 'error'); return; }
  if (!sql) { toast('SQL kosong — tulis satu pernyataan dulu', 'error'); return; }
  const body = { engine, sql, readOnly };
  if (engine === 'sqlite') body.path = target; else body.database = target;
  // Konfirmasi kedua khusus pernyataan tulis: kata pertama bukan
  // SELECT/PRAGMA/EXPLAIN murni dianggap berpotensi mengubah data.
  const firstWord = (sql.replace(/^\(+/, '').match(/^[A-Za-z]+/) || [''])[0].toUpperCase();
  if (!readOnly && !['SELECT', 'PRAGMA', 'EXPLAIN', 'WITH'].includes(firstWord)) {
    if (!confirm(`Jalankan pernyataan ${firstWord || 'tulis'} ini ke ${target}? Perubahan tidak dapat dibatalkan dari konsol.`)) return;
    body.confirmWrite = true;
  }
  const btn = $('queryRun');
  btn.disabled = true;
  out.innerHTML = '<p class="muted">Menjalankan query…</p>';
  try {
    const d = await api('/api/databases/query', { method: 'POST', body: JSON.stringify(body) });
    const meta = `${esc(d.keyword)} · ${d.readOnly ? 'hanya-baca' : 'tulis'} · ${d.durationMs} ms`
      + (d.columns.length ? ` · menampilkan ${d.returnedRows} dari ${d.rowCount} baris terbaca` : '');
    let html = `<p class="muted">${meta}</p>`;
    if (d.message) html += `<p>${esc(d.message)}</p>`;
    if (d.note) html += `<p class="muted">${faIcon('triangle-exclamation', 'ic ic-inline')} ${esc(d.note)}</p>`;
    if (d.columns.length) {
      html += '<div class="query-result-wrap"><table class="query-result"><thead><tr>'
        + d.columns.map((c) => `<th>${esc(c)}</th>`).join('')
        + '</tr></thead><tbody>'
        + (d.rows.length
          ? d.rows.map((row) => '<tr>' + row.map((cell) => (cell === null
            ? '<td class="query-null">NULL</td>'
            : `<td>${esc(String(cell))}</td>`)).join('') + '</tr>').join('')
          : `<tr><td colspan="${d.columns.length}" class="muted">0 baris.</td></tr>`)
        + '</tbody></table></div>';
    } else if (!d.message) {
      html += '<p class="muted">Tidak ada baris hasil.</p>';
    }
    out.innerHTML = html;
  } catch (e) {
    out.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  } finally {
    btn.disabled = false;
  }
};

// ---------- WebDAV (v0.29.0, Pengaturan) ----------
let webdavLoaded = false;
function renderWebdav(d) {
  const state = d.running
    ? `Berjalan di ${d.boundHost}:${d.boundPort} · ${d.readOnly ? 'hanya-baca' : 'baca-tulis'} · root ${d.root || 'folder utama'}`
    : 'Berhenti';
  const addr = d.lan && d.lanUrl ? ` · alamat LAN ${d.lanUrl}` : ` · alamat ${d.url}`;
  $('webdavState').textContent = state + addr
    + (d.hasPassword ? ` · pengguna ${d.username}` : ' · kredensial belum diatur')
    + (d.restartRequired ? ' · port/LAN baru berlaku sesudah Stop lalu Start' : '')
    + (!d.rootValid && d.rootError ? ' · ' + d.rootError : '')
    + (d.lastError && !d.running ? ' · ' + d.lastError : '');
  $('webdavStartBtn').disabled = d.running;
  $('webdavStopBtn').disabled = !d.running;
  // Jangan menimpa ketikan pemilik saat render ulang.
  const ae = document.activeElement;
  const typing = ae && ['webdavRoot', 'webdavUsername', 'webdavPassword', 'webdavPort'].includes(ae.id);
  if (!typing) {
    $('webdavRoot').value = d.root || '';
    $('webdavUsername').value = d.username || '';
    $('webdavPort').value = d.port;
    $('webdavReadOnly').checked = d.readOnly;
    $('webdavLan').checked = d.lan;
  }
}
async function loadWebdav() {
  try {
    renderWebdav(await api('/api/settings/webdav'));
    if (!webdavLoaded) {
      webdavLoaded = true;
      try {
        const d = await api('/api/files?path=');
        $('webdavFolderList').innerHTML = (d.entries || []).filter((e) => e.type === 'dir')
          .map((e) => `<option value="${esc(e.path)}"></option>`).join('');
      } catch { /* pemilih folder tetap bisa diketik manual */ }
    }
  } catch { /* abaikan — dicoba lagi saat Pengaturan dibuka */ }
}
async function saveWebdav() {
  const lan = $('webdavLan').checked;
  const body = {
    root: $('webdavRoot').value.trim(),
    username: $('webdavUsername').value.trim(),
    password: $('webdavPassword').value,
    port: Number($('webdavPort').value),
    readOnly: $('webdavReadOnly').checked,
    lan,
  };
  const d = await api('/api/settings/webdav', { method: 'POST', body: JSON.stringify(body) });
  $('webdavPassword').value = '';
  renderWebdav(d);
  return d;
}
$('webdavSaveBtn').onclick = async () => {
  const msg = $('webdavMsg');
  if ($('webdavLan').checked
    && !confirm('Izinkan WebDAV diakses perangkat lain di WiFi yang sama? Sambungannya HTTP polos: password dan isi berkas tidak terenkripsi di jaringan.')) return;
  try {
    await saveWebdav();
    msg.textContent = 'Pengaturan WebDAV disimpan. Port/LAN baru berlaku sesudah Stop lalu Start; folder, kredensial, dan hanya-baca berlaku langsung.';
    msg.className = '';
    toast('Pengaturan WebDAV disimpan', 'success');
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('webdavStartBtn').onclick = async () => {
  const msg = $('webdavMsg');
  try {
    await saveWebdav();
    const d = await api('/api/settings/webdav/start', { method: 'POST', body: '{}' });
    renderWebdav(d);
    msg.textContent = `WebDAV berjalan di ${d.lan && d.lanUrl ? d.lanUrl : d.url} (${d.readOnly ? 'hanya-baca' : 'baca-tulis'}). Sambungkan klien WebDAV dengan nama pengguna dan password WebDAV.`;
    msg.className = '';
    toast('WebDAV berjalan', 'success');
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; loadWebdav(); }
};
$('webdavStopBtn').onclick = async () => {
  const msg = $('webdavMsg');
  try {
    const d = await api('/api/settings/webdav/stop', { method: 'POST', body: '{}' });
    renderWebdav(d);
    msg.textContent = 'WebDAV dihentikan.';
    msg.className = '';
    toast('WebDAV dihentikan', 'success');
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};


let appsSeq = 0;
async function loadApps() {
  // Jangan render ulang saat pemilik sedang mengetik password di form
  // install — innerHTML baru akan menghapus ketikannya.
  const ae = document.activeElement;
  if (ae && ae.type === 'password' && $('appList').contains(ae)) return;
  const seq = ++appsSeq;
  loadRuntimes();
  loadDatabases();
  let apps;
  try {
    apps = await api('/api/apps');
  } catch (e) { if (seq === appsSeq) toast(e.message, 'error'); return; }
  if (seq !== appsSeq) return; // muatan lebih baru sudah menang
  $('appList').innerHTML = apps.map((a) => {
    const label = APP_STATUS_LABEL[a.status] || 'Tidak diketahui';
    const controllable = a.kind === 'managed' || (a.kind === 'installable' && a.install && a.install.installed);
    const safeAppUrl = safeHttpUrl(a.url);
    const safeHomepage = safeHttpUrl(a.homepage);
    const canOpen = !!safeAppUrl && ((a.kind === 'detected' && a.status === 'online') || (controllable && a.status === 'running'));
    return `
    <div class="card"><h3>${esc(a.name)}</h3><p>${esc(a.description)}</p>
    <span class="badge ${esc(a.status)}">${esc(label)}</span> <span class="muted">${esc(APP_KIND_LABEL[a.kind] || 'Aplikasi')} · port ${a.port}</span>
    ${canOpen ? `<div class="act-full"><a class="btn small yellow" href="${esc(safeAppUrl)}" target="_blank" rel="noopener">Buka</a></div>` : ''}
    ${a.kind === 'managed' ? `<div class="act-main">
      <button class="btn small yellow" data-appact="start" data-id="${esc(a.id)}" ${a.status === 'running' ? 'disabled' : ''}>${faIcon('play', 'ic ic-inline')} Start</button>
      <button class="btn small" data-appact="stop" data-id="${esc(a.id)}" ${a.status === 'running' ? '' : 'disabled'}>${faIcon('stop', 'ic ic-inline')} Stop</button>
    </div>` : ''}
    ${a.kind === 'installable' ? installableHtml(a) : ''}
    ${safeHomepage ? `<p><a class="app-homepage" href="${esc(safeHomepage)}" target="_blank" rel="noopener">${faIcon('globe', 'ic ic-inline')} Situs resmi</a></p>` : ''}</div>`;
  }).join('') || '<div class="card">' + emptyState('table-cells-large', 'Belum ada aplikasi di katalog. Coba muat ulang lewat tombol Muat Ulang Status di atas.') + '</div>';
  $('appList').querySelectorAll('[data-appact]').forEach((b) => b.onclick = async () => {
    try { await api(`/api/apps/${encodeURIComponent(b.dataset.id)}/${b.dataset.appact}`, { method: 'POST' }); }
    catch (e) { toast(e.message, 'error'); }
    loadApps();
  });
  $('appList').querySelectorAll('[data-install]').forEach((b) => b.onclick = () => {
    const form = $('iform-' + b.dataset.install);
    if (form) form.classList.remove('hidden'); // app unduhan: minta password admin dulu
    else doInstall(b.dataset.install, {});
  });
  $('appList').querySelectorAll('[data-ncstage]').forEach((b) => b.onclick = () => {
    const n = Number(b.dataset.ncstage);
    if (n === 3) { const f = $('iform-nextcloud-3'); if (f) f.classList.remove('hidden'); }
    else doInstall('nextcloud', { stage: n });
  });
  $('appList').querySelectorAll('[data-install-cancel]').forEach((b) => b.onclick = () => {
    const f = $('iform-' + b.dataset.installCancel);
    if (f) f.classList.add('hidden');
  });
  $('appList').querySelectorAll('[data-install-go]').forEach((b) => b.onclick = () => {
    const key = b.dataset.installGo;
    const input = $('ipass-' + key);
    const pw = input ? input.value : '';
    // Minimum mengikuti aturan upstream: Filebrowser 12, Nextcloud 10.
    const min = key === 'nextcloud-3' ? 10 : 12;
    if (!pw || pw.length < min) { toast(`Password admin minimal ${min} karakter`, 'error'); return; }
    if (key === 'nextcloud-3') doInstall('nextcloud', { stage: 3, adminPassword: pw });
    else doInstall(key, { adminPassword: pw });
  });
  $('appList').querySelectorAll('[data-uninstall]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Hapus aplikasi ${b.dataset.name}? Folder, data, dan databasenya akan dihapus dan tidak dapat dikembalikan.`)) return;
    try { await api(`/api/apps/${encodeURIComponent(b.dataset.uninstall)}/uninstall`, { method: 'POST' }); toast('Aplikasi dihapus', 'success'); }
    catch (e) { toast(e.message, 'error'); }
    loadApps();
  });
  // Polling progres untuk aplikasi yang sedang dipasang.
  apps.forEach((a) => { if (a.status === 'installing') startInstallPoll(a.id); });
}
$('appsRefresh').onclick = () => loadApps();

// ---------- Hosting (cPanel mini situs statis) ----------
// Blok URL kompak (v0.12.1): satu baris label + URL (monospace, boleh
// patah), lalu grid 2 kolom [Buka] [Salin] tepat di bawahnya — struktur
// yang sama persis untuk Lokal & LAN, tidak ada tombol yatim lagi.
function siteUrlBlock(label, url) {
  url = safeHttpUrl(url);
  if (!url) return '';
  return `<div class="site-urlblock">
    <div class="site-url-line"><span class="muted">${esc(label)}:</span> <code>${esc(url)}</code></div>
    <div class="site-url-actions">
      <a class="btn small yellow" href="${esc(url)}" target="_blank" rel="noopener">${faIcon('globe', 'ic ic-inline')} Buka</a>
      <button class="btn small" data-sitecopy="${esc(url)}">${faIcon('copy', 'ic ic-inline')} Salin</button>
    </div>
  </div>`;
}
async function loadSites() {
  try {
    const sites = await api('/api/sites');
    $('siteList').innerHTML = sites.map((s) => `
    <div class="card"><h3>${esc(s.name)}</h3>
    <span class="badge ${s.status === 'running' ? 'running' : 'stopped'}">${s.status === 'running' ? 'Berjalan' : 'Berhenti'}</span>${healthBadgeHtml(s.health, s.status === 'running')} <span class="muted">port ${s.port}${s.pid ? ' · pid ' + s.pid : ''}</span>
    <p class="muted proc-meta">${faIcon('folder', 'ic ic-inline')} /${esc(s.root)}</p>
    ${healthLineHtml(s.health, s.status === 'running')}
    ${siteUrlBlock('Lokal', s.urls && s.urls.local)}
    ${siteUrlBlock('LAN', s.urls && s.urls.lan)}
    <div class="site-actions-main">
      <button class="btn small yellow" data-siteact="start" data-id="${esc(s.id)}" ${s.status === 'running' ? 'disabled' : ''}>${faIcon('play', 'ic ic-inline')} Start</button>
      <button class="btn small" data-siteact="stop" data-id="${esc(s.id)}" ${s.status === 'running' ? '' : 'disabled'}>${faIcon('stop', 'ic ic-inline')} Stop</button>
    </div>
    <div class="site-actions-sub">
      <button class="btn small${s.autostart ? ' active' : ''}" data-siteact="autostart" data-id="${esc(s.id)}" data-on="${s.autostart ? '1' : ''}">${s.autostart ? 'Autostart: Aktif' : 'Autostart: Mati'}</button>
      <button class="btn small danger" data-siteact="del" data-id="${esc(s.id)}" data-name="${esc(s.name)}">${faIcon('trash', 'ic ic-inline')} Hapus</button>
    </div>
    <div class="site-actions-sub">
      <button class="btn small" data-sitelog="${esc(s.processName)}">${faIcon('file-lines', 'ic ic-inline')} Log</button>
      <button class="btn small" data-sitefiles="${esc(s.root)}">${faIcon('folder', 'ic ic-inline')} Kelola Berkas</button>
    </div>
    <div class="site-actions-sub">
      <button class="btn small" data-sitehealth="${esc(s.id)}" ${s.status === 'running' ? '' : 'disabled'}>${faIcon('gauge-high', 'ic ic-inline')} Cek sekarang</button>
    </div></div>`).join('') || '<div class="card">' + emptyState('globe', 'Belum ada situs. Siapkan folder berisi index.html di Berkas, lalu buat situs di atas.') + '</div>';
    $('siteList').querySelectorAll('[data-siteact]').forEach((b) => b.onclick = () => runBusy(b, async () => {
      const id = b.dataset.id;
      try {
        if (b.dataset.siteact === 'del') {
          if (!confirm(`Hapus situs "${b.dataset.name}"? Situs akan di-Stop, tetapi folder dan isinya tetap ada.`)) return;
          await api('/api/sites/' + encodeURIComponent(id), { method: 'DELETE' });
          toast('Situs dihapus (foldernya tetap utuh)', 'success');
        } else if (b.dataset.siteact === 'autostart') {
          await api('/api/sites/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ autostart: !b.dataset.on }) });
        } else {
          await api(`/api/sites/${encodeURIComponent(id)}/${b.dataset.siteact}`, { method: 'POST' });
          toast(b.dataset.siteact === 'start' ? 'Situs di-Start' : 'Situs di-Stop', 'success');
        }
      } catch (e) { toast(e.message, 'error'); }
      loadSites();
    }));
    $('siteList').querySelectorAll('[data-sitehealth]').forEach((b) => b.onclick = () => runBusy(b, () => checkHealthNow('site:' + b.dataset.sitehealth, loadSites)));
    $('siteList').querySelectorAll('[data-sitecopy]').forEach((b) => b.onclick = async () => {
      await copyWithToast(b.dataset.sitecopy, 'Alamat situs tersalin');
    });
    // Log: pindah ke tab Panel Server, lalu buka log proses hosting-<id>
    // lewat openProcessLog — mekanisme log yang sama dengan kartu proses.
    $('siteList').querySelectorAll('[data-sitelog]').forEach((b) => b.onclick = async () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'processes'));
      showView('processes');
      try { await openProcessLog(b.dataset.sitelog); }
      catch (e) { toast(e.message, 'error'); }
    });
    // Kelola Berkas: pindah ke tab Berkas, langsung navigasi ke folder
    // root situs ini lewat loadFiles (fungsi navigasi Berkas yang ada).
    $('siteList').querySelectorAll('[data-sitefiles]').forEach((b) => b.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'files'));
      showView('files');
      loadFiles(b.dataset.sitefiles);
    });
    loadSiteFolderHints();
  } catch { /* sesi habis dsb — abaikan */ }
}
// Datalist folder untuk kolom lokasi: folder tingkat atas root Pengelola Berkas
// (sekadar bantuan ketik — validasi sesungguhnya tetap di server).
async function loadSiteFolderHints() {
  try {
    const d = await api('/api/files?path=');
    $('siteFolderList').innerHTML = (d.entries || []).filter((e) => e.type === 'dir').map((e) => `<option value="${esc(e.path)}">`).join('');
  } catch { /* abaikan */ }
}
$('siteAdd').onclick = async () => {
  if ($('siteAdd').disabled) return;
  const name = $('siteName').value.trim();
  const path = $('sitePath').value.trim();
  if (!name) { toast('Nama situs wajib diisi', 'error'); return; }
  if (!path) { toast('Folder situs wajib diisi', 'error'); return; }
  const payload = { name, path };
  const portRaw = $('sitePort').value.trim();
  if (portRaw) {
    const port = Number(portRaw);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) { toast('Port harus bilangan bulat 1024–65535 — atau kosongkan untuk otomatis', 'error'); return; }
    payload.port = port;
  }
  $('siteAdd').disabled = true;
  try {
    const s = await api('/api/sites', { method: 'POST', body: JSON.stringify(payload) });
    toast(`Situs "${s.name}" dibuat di port ${s.port}. Ketuk Start untuk menjalankannya.`, 'success');
    $('siteName').value = ''; $('sitePath').value = ''; $('sitePort').value = '';
    loadSites();
  } catch (e) { toast(e.message, 'error'); }
  finally { $('siteAdd').disabled = false; }
};

// Deploy ZIP Hosting (v0.46.0): tarik & letakkan / pilih ZIP berisi
// index.html -> situs dibuat + Start. Nama dari kolom Nama situs atau
// nama berkas ZIP. Nama situs yang sudah ada = deploy ulang: server
// menjawab 409 needsOverwrite, konfirmasi timpa dulu baru kirim ulang
// dengan overwrite=1 (isi lama diganti sesudah ZIP baru terbukti sah).
let siteDeployBusy = false;
function setSiteDeployBusy(busy) {
  siteDeployBusy = busy;
  const drop = $('siteDrop');
  if (drop) {
    drop.setAttribute('aria-busy', busy ? 'true' : 'false');
    drop.setAttribute('aria-disabled', busy ? 'true' : 'false');
    drop.classList.toggle('busy', busy);
  }
  for (const id of ['siteName', 'sitePort', 'sitePath', 'siteZipInput']) {
    const el = $(id); if (el) el.disabled = busy;
  }
  const add = $('siteAdd');
  if (add) { add.disabled = busy; add.setAttribute('aria-busy', busy ? 'true' : 'false'); }
}
function deploySiteZip(file, overwrite) {
  return new Promise((resolve) => {
    const name = $('siteName').value.trim() || file.name.replace(/\.zip$/i, '');
    const portRaw = $('sitePort').value.trim();
    const qs = '?name=' + encodeURIComponent(name)
      + (portRaw ? '&port=' + encodeURIComponent(portRaw) : '')
      + (overwrite ? '&overwrite=1' : '');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/sites/deploy' + qs);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) $('siteDeployMsg').textContent = 'Mengunggah ' + file.name + '… ' + Math.round((e.loaded / e.total) * 100) + '%';
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* abaikan */ }
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => resolve({ status: 0, data: { error: 'Koneksi gagal saat deploy' } });
    xhr.send(file);
  });
}
async function handleSiteZip(file) {
  if (!file || siteDeployBusy) return;
  if (!/\.zip$/i.test(file.name)) { toast('Deploy Hosting hanya menerima berkas .zip', 'error'); return; }
  if (file.size > 50 * 1024 * 1024) { toast('ZIP terlalu besar (maksimal 50 MB)', 'error'); return; }
  setSiteDeployBusy(true);
  $('siteDeployMsg').textContent = 'Mendeploy ' + file.name + '…';
  try {
    let r = await deploySiteZip(file, false);
    if (r.status === 409 && r.data.needsOverwrite) {
      if (!confirm((r.data.error || 'Situs sudah ada') + '\n\nIsi situs lama diganti isi ZIP ini. Lanjutkan?')) {
        $('siteDeployMsg').textContent = 'Deploy dibatalkan — situs lama tidak disentuh.';
        return;
      }
      r = await deploySiteZip(file, true);
    }
    if (r.status >= 200 && r.status < 300) {
      const d = r.data;
      $('siteDeployMsg').textContent = '';
      toast(`Situs "${d.name}" ${d.redeploy ? 'di-deploy ulang' : 'dibuat'} di port ${d.port} (${d.deployed ? d.deployed.files : '?'} berkas)${d.status === 'running' ? ' dan berjalan' : ''}.`, 'success');
      if (d.startError) toast('Situs dibuat tetapi gagal Start: ' + d.startError, 'error');
      loadSites();
    } else {
      $('siteDeployMsg').textContent = '';
      toast(r.data.error || ('Deploy gagal (kode ' + r.status + ')'), 'error');
    }
  } finally { setSiteDeployBusy(false); }
}
{
  const drop = $('siteDrop');
  const input = $('siteZipInput');
  if (drop && input) {
    drop.addEventListener('click', () => { if (!siteDeployBusy) input.click(); });
    drop.addEventListener('keydown', (e) => {
      if (siteDeployBusy) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      input.value = '';
      handleSiteZip(f);
    });
    drop.addEventListener('dragenter', (e) => { e.preventDefault(); drop.classList.add('drag-over'); });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    drop.addEventListener('dragleave', (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('drag-over'); });
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('drag-over');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      handleSiteZip(f);
    });
  }
}

// ---------- Log (view dari sheet/drawer) ----------
let logSource = 'server';
const LOG_SOURCE_LABEL = { server: 'Server', tunnel: 'Tunnel', incidents: 'Insiden' };
let logTimer = null;
let logsSeq = 0;
let logsInFlight = null; // { key, promise }
function loadLogs() {
  // Auto-refresh/manual tidak menumpuk permintaan sumber+baris yang
  // sama (v0.47.1); ganti sumber/jumlah baris tetap meminta baru.
  const key = logSource + '|' + $('logLinesSel').value;
  if (logsInFlight && logsInFlight.key === key) return logsInFlight.promise;
  const promise = loadLogsNow().finally(() => {
    if (logsInFlight && logsInFlight.promise === promise) logsInFlight = null;
  });
  logsInFlight = { key, promise };
  return promise;
}
async function loadLogsNow() {
  const seq = ++logsSeq;
  const source = logSource;
  try {
    const d = await api(`/api/logs?source=${source}&lines=${encodeURIComponent($('logLinesSel').value)}`);
    if (seq !== logsSeq) return; // sumber/muatan lebih baru sudah menang
    const hasLines = !!(d.lines && d.lines.length);
    const pre = $('logViewPre');
    const text = hasLines ? d.lines.join('\n') : '';
    if (pre.textContent !== text) {
      const nearBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;
      pre.textContent = text;
      if (nearBottom) pre.scrollTop = pre.scrollHeight;
    }
    pre.classList.toggle('hidden', !hasLines);
    $('logEmpty').classList.toggle('hidden', hasLines);
    if (d.note) { $('logNote').textContent = d.note; $('logNote').classList.remove('hidden'); }
    else $('logNote').classList.add('hidden');
    // Hanya log server yang bisa dibersihkan.
    $('logClear').disabled = source !== 'server';
    $('logMsg').textContent = `${(d.lines || []).length} baris · sumber: ${LOG_SOURCE_LABEL[source] || source}`;
  } catch (e) {
    if (seq === logsSeq) { $('logMsg').textContent = e.message; toast(e.message, 'error'); }
  }
}
document.querySelectorAll('.logsrc').forEach((b) => b.onclick = () => {
  document.querySelectorAll('.logsrc').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  logSource = b.dataset.source;
  loadLogs();
});
$('logLinesSel').onchange = () => loadLogs();
$('logAutoRefresh').onchange = () => {
  clearInterval(logTimer); logTimer = null;
  if ($('logAutoRefresh').checked) logTimer = setInterval(() => { if (!$('tab-log').classList.contains('hidden')) loadLogs(); }, 5000);
};
$('logDownload').onclick = () => {
  const blob = new Blob([$('logViewPre').textContent], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `keinode-log-${logSource}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('logClear').onclick = async () => {
  if (logSource !== 'server') return;
  if (!confirm('Kosongkan log server? Isi log saat ini akan hilang.')) return;
  try {
    await api('/api/logs/clear', { method: 'POST', body: JSON.stringify({ source: 'server' }) });
    toast('Log server dikosongkan', 'success');
    loadLogs();
  } catch (e) { toast(e.message, 'error'); }
};

// ---------- Pengaturan (view dari sheet/drawer) ----------
async function loadSettings() {
  $('setUserName').textContent = currentUsername || '—';
  try {
    const info = await api('/api/system/info');
    $('setSysInfo').textContent = `Mendengarkan di ${info.host}:${info.port} · Waktu aktif ${fmtUptime(info.uptimeSeconds)}`;
    $('aboutInfo').textContent = `${info.name} v${info.version} · Node ${info.nodeVersion}`;
  } catch { /* abaikan */ }
  try {
    const d = await api('/api/system/lan');
    renderLan(d); // sinkronkan kontrol + kotak alamat LAN di Dashboard + Pengaturan
  } catch { /* abaikan */ }
  loadHealthSettings();
  loadSsh();
  loadUpdates();
  loadLogRotation();
  loadBackups();
  loadSessions();
  loadTotp();
  loadApiTokens();
  loadAlerts();
  loadWebdav();
  loadUsers();
  loadPlugins();
}
// Pengguna terbatas (v0.30.0, Pengaturan; rute API khusus pemilik).
const USER_PERM_LABELS = [
  ['dashboard', 'Lihat Dashboard'],
  ['filesRead', 'Baca berkas'],
  ['filesWrite', 'Tulis berkas (termasuk baca)'],
  ['serversView', 'Lihat Panel Server'],
  ['serversControl', 'Start/Stop/Restart server (termasuk lihat)'],
];
function readPermCheckboxes(prefix) {
  const out = {};
  for (const [name] of USER_PERM_LABELS) {
    const el = $(prefix + name.charAt(0).toUpperCase() + name.slice(1));
    out[name] = !!(el && el.checked);
  }
  return out;
}
async function loadUsers() {
  try {
    const d = await api('/api/settings/users');
    const users = d.users || [];
    $('userList').innerHTML =
      `<div class="user-row"><h4>${esc(d.owner.username)} <span class="badge flag">Pemilik</span></h4>`
      + '<p class="muted">Akses penuh. Akun pemilik tidak dapat diubah atau dihapus dari daftar ini.</p></div>'
      + (users.map((u) => `
      <div class="user-row" data-user-row="${esc(u.username)}">
        <h4>${esc(u.username)} <span class="badge">Pengguna terbatas</span></h4>
        <div class="user-perms">
          ${USER_PERM_LABELS.map(([name, label]) => `<label class="checkrow"><input type="checkbox" data-user-perm="${name}" ${u.permissions && u.permissions[name] ? 'checked' : ''}> ${esc(label)}</label>`).join('')}
        </div>
        <label>Password baru (kosongkan bila tidak diganti) <input type="password" data-user-pass autocomplete="new-password"></label>
        <div class="row">
          <button class="btn small yellow" data-user-save="${esc(u.username)}">Simpan Izin</button>
          <button class="btn small danger" data-user-del="${esc(u.username)}">${faIcon('trash', 'ic ic-inline')} Hapus Pengguna</button>
        </div>
      </div>`).join('')
      || emptyState('user', 'Belum ada pengguna terbatas. Tambah lewat formulir di bawah.'));
    $('userList').querySelectorAll('[data-user-save]').forEach((b) => b.onclick = async () => {
      const row = b.closest('[data-user-row]');
      const permissions = {};
      row.querySelectorAll('[data-user-perm]').forEach((c) => { permissions[c.dataset.userPerm] = c.checked; });
      const password = row.querySelector('[data-user-pass]').value;
      try {
        await api('/api/settings/users/' + encodeURIComponent(b.dataset.userSave), {
          method: 'PUT',
          body: JSON.stringify(password ? { permissions, password } : { permissions }),
        });
        toast('Izin "' + b.dataset.userSave + '" disimpan — sesinya diputuskan, ia masuk lagi dengan izin terbaru', 'success');
        loadUsers();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('userList').querySelectorAll('[data-user-del]').forEach((b) => b.onclick = async () => {
      if (!confirm('Hapus pengguna "' + b.dataset.userDel + '"? Sesinya langsung diputuskan dan ia tidak dapat masuk lagi.')) return;
      try {
        await api('/api/settings/users/' + encodeURIComponent(b.dataset.userDel), { method: 'DELETE' });
        toast('Pengguna "' + b.dataset.userDel + '" dihapus', 'success');
        loadUsers();
      } catch (e) { toast(e.message, 'error'); }
    });
  } catch { /* abaikan — dicoba lagi saat Pengaturan dibuka */ }
}
$('newUserBtn').onclick = async () => {
  const msg = $('userMsg');
  if ($('newUserBtn').disabled) return;
  $('newUserBtn').disabled = true;
  try {
    const d = await api('/api/settings/users', {
      method: 'POST',
      body: JSON.stringify({
        username: $('newUserName').value.trim(),
        password: $('newUserPass').value,
        permissions: readPermCheckboxes('newUserPerm'),
      }),
    });
    $('newUserName').value = '';
    $('newUserPass').value = '';
    msg.textContent = 'Pengguna "' + d.username + '" dibuat. Beri tahu nama pengguna dan passwordnya lewat jalur aman.';
    msg.className = '';
    toast('Pengguna terbatas dibuat', 'success');
    loadUsers();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
  finally { $('newUserBtn').disabled = false; }
};
// Sesi aktif + verifikasi dua langkah (v0.21.0).
async function loadSessions() {
  try {
    const d = await api('/api/auth/sessions');
    const list = d.sessions || [];
    $('sessionList').innerHTML = list.map((x) => `
      <div class="filerow">
        <span class="name">${faIcon('user', 'ic ic-file')} ${esc(x.ip || 'Alamat tidak diketahui')}${x.current ? ' <span class="badge flag">Sesi ini</span>' : ''}</span>
        <div class="filemeta">
          <span class="muted session-meta">Masuk ${esc(x.createdAt ? new Date(x.createdAt).toLocaleString('id-ID') : '—')} · aktivitas terakhir ${esc(fmtRelative(x.lastSeenAt))}${friendlyUserAgent(x.userAgent) ? ' · ' + esc(friendlyUserAgent(x.userAgent)) : ''}</span>
          ${x.current ? '' : `<span class="fileactions"><button class="btn small danger" data-revoke-session="${esc(x.id)}">${faIcon('xmark', 'ic ic-inline')} Cabut</button></span>`}
        </div>
      </div>`).join('') || emptyState('user', 'Tidak ada sesi aktif. Muat ulang halaman untuk melihat sesi ini.');
    $('revokeOthersBtn').disabled = !list.some((x) => !x.current);
    $('sessionList').querySelectorAll('[data-revoke-session]').forEach((b) => b.onclick = async () => {
      if (!confirm('Cabut sesi ini? Perangkat itu langsung keluar.')) return;
      try {
        await api('/api/auth/sessions/revoke', { method: 'POST', body: JSON.stringify({ id: b.dataset.revokeSession }) });
        toast('Sesi dicabut', 'success');
        loadSessions();
      } catch (e) { toast(e.message, 'error'); }
    });
  } catch { /* abaikan — dicoba lagi saat Pengaturan dibuka */ }
}
$('revokeOthersBtn').onclick = async () => {
  if (!confirm('Cabut semua sesi lain? Perangkat lain langsung keluar; sesi ini tetap masuk.')) return;
  try {
    const d = await api('/api/auth/sessions/revoke-others', { method: 'POST', body: '{}' });
    toast(d.revoked ? d.revoked + ' sesi lain dicabut' : 'Tidak ada sesi lain', 'success');
    loadSessions();
  } catch (e) { toast(e.message, 'error'); }
};
async function loadTotp() {
  try {
    const d = await api('/api/auth/totp');
    $('totpState').textContent = d.enabled
      ? 'Aktif — masuk memerlukan password + kode 6 digit dari aplikasi autentikator.'
      : 'Belum aktif. Aktifkan agar masuk memerlukan kode 6 digit selain password.';
    $('totpSetupBox').classList.toggle('hidden', !!d.enabled);
    $('totpDisableBox').classList.toggle('hidden', !d.enabled);
    if (!d.enabled) $('totpSecretBox').classList.add('hidden');
  } catch { /* abaikan */ }
}
$('totpSetupBtn').onclick = async () => {
  const msg = $('totpMsg');
  try {
    const d = await api('/api/auth/totp/setup', { method: 'POST', body: JSON.stringify({ password: $('totpPass').value }) });
    $('totpSecret').value = d.secretGrouped || d.secret;
    $('totpUrl').value = d.otpauthUrl;
    $('totpSecretBox').classList.remove('hidden');
    msg.textContent = 'Secret dibuat. Masukkan ke aplikasi autentikator, lalu ketik kodenya untuk mengaktifkan.';
    msg.className = '';
    $('totpCode').focus();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('totpEnableBtn').onclick = async () => {
  const msg = $('totpMsg');
  try {
    await api('/api/auth/totp/enable', { method: 'POST', body: JSON.stringify({ password: $('totpPass').value, code: $('totpCode').value.trim() }) });
    $('totpPass').value = ''; $('totpCode').value = '';
    $('totpSecret').value = ''; $('totpUrl').value = '';
    msg.textContent = 'Verifikasi dua langkah aktif. Masuk berikutnya memakai kode langkah selanjutnya.';
    msg.className = '';
    toast('Verifikasi dua langkah aktif', 'success');
    loadTotp();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('totpDisableBtn').onclick = async () => {
  const msg = $('totpMsg');
  if (!confirm('Nonaktifkan verifikasi dua langkah? Masuk kembali hanya dengan password.')) return;
  try {
    await api('/api/auth/totp/disable', { method: 'POST', body: JSON.stringify({ password: $('totpDisPass').value, code: $('totpDisCode').value.trim() }) });
    $('totpDisPass').value = ''; $('totpDisCode').value = '';
    msg.textContent = 'Verifikasi dua langkah nonaktif.';
    msg.className = '';
    toast('Verifikasi dua langkah nonaktif', 'success');
    loadTotp();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
// Cek kesehatan + notifikasi Termux (v0.20.0) di Pengaturan.
let notifyEnabled = true;
let notifyLoaded = false;
let notifyBusy = false;
function renderHealthSettings(d) {
  $('healthIntervalSel').value = String(d.intervalSec);
  notifyEnabled = !!(d.notifications && d.notifications.enabled);
  notifyLoaded = true;
  const testMode = !!(d.notifications && d.notifications.testMode);
  $('notifyToggle').disabled = notifyBusy || testMode;
  $('notifyToggle').textContent = testMode ? 'Notifikasi: Mode tes' : 'Notifikasi: ' + (notifyEnabled ? 'Aktif' : 'Mati');
  $('notifyToggle').classList.toggle('active', notifyEnabled && !testMode);
  $('notifyState').textContent = testMode
    ? 'Mode tes aktif (KEINODE_TEST=1): notifikasi dimatikan total, pengaturanmu tidak berubah'
    : d.notifications && d.notifications.available
      ? 'termux-notification terdeteksi'
      : 'termux-notification tidak terdeteksi — pasang Termux:API agar notifikasi terkirim';
}
async function loadHealthSettings() {
  try { renderHealthSettings(await api('/api/health')); } catch { /* abaikan */ }
}
$('healthIntervalSel').onchange = async () => {
  try {
    const d = await api('/api/health/settings', { method: 'POST', body: JSON.stringify({ intervalSec: Number($('healthIntervalSel').value) }) });
    renderHealthSettings(d);
    toast('Interval cek kesehatan: ' + (d.intervalSec === 0 ? 'Mati' : d.intervalSec + ' detik'), 'success');
  } catch (e) { toast(e.message, 'error'); loadHealthSettings(); }
};
$('notifyToggle').onclick = async () => {
  // Sebelum status pertama termuat, nilai bawaan notifyEnabled bisa
  // berlawanan dengan keadaan server — toggle saat itu membalik ke
  // arah yang salah. Nonaktif sampai render pertama + selama kirim.
  if (!notifyLoaded || notifyBusy) return;
  notifyBusy = true; $('notifyToggle').disabled = true;
  try {
    const d = await api('/api/health/settings', { method: 'POST', body: JSON.stringify({ notificationsEnabled: !notifyEnabled }) });
    renderHealthSettings(d);
    toast('Notifikasi Termux: ' + (d.notifications.enabled ? 'Aktif' : 'Mati'), 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { notifyBusy = false; $('notifyToggle').disabled = !notifyLoaded; }
};
// SSH server, pembaruan, rotasi log (v0.25.0) di Pengaturan.
async function loadSsh() {
  try {
    const d = await api('/api/ssh');
    $('sshState').textContent = !d.installed
      ? 'sshd belum terpasang — pasang dari Termux: pkg install openssh, lalu buat kunci host: ssh-keygen -A.'
      : `sshd ${d.running ? 'menjawab' : 'tidak menjawab'} di port ${d.port}`
        + (d.username ? ` · pengguna ${d.username}` : '')
        + ` · kunci host ${d.hostKeys ? 'ada' : 'belum ada'}`
        + ` · autentikasi password ${d.passwordAuth}`
        + (d.managed ? ` · proses panel: ${d.managedStatus === 'running' ? 'berjalan' : 'berhenti'}` : '');
    if (d.bindWarning) $('sshBindWarning').textContent = d.bindWarning;
    $('sshPortInput').value = d.port;
    $('sshStartBtn').disabled = !d.installed || d.running;
    $('sshStopBtn').disabled = !(d.managed && d.managedStatus === 'running');
    $('sshKeyList').innerHTML = (d.keys || []).map((k) => `
      <div class="filerow">
        <span class="name">${faIcon('lock', 'ic ic-file')} ${esc(k.type)}${k.comment ? ' · ' + esc(k.comment) : ''}</span>
        <div class="filemeta">
          <span class="muted session-meta">${esc(k.fingerprint)}${k.options ? ' · opsi: ' + esc(k.options) : ''}</span>
          <span class="fileactions"><button class="btn small danger" data-remove-key="${esc(k.fingerprint)}">Hapus</button></span>
        </div>
      </div>`).join('')
      + (d.otherLines ? `<p class="muted">${d.otherLines} baris lain di authorized_keys dipertahankan apa adanya.</p>` : '')
      || emptyState('lock', 'Belum ada kunci publik yang diizinkan. Tempel kunci .pub perangkat lain di bawah agar perangkat itu dapat masuk lewat SSH.');
    $('sshKeyList').querySelectorAll('[data-remove-key]').forEach((b) => b.onclick = async () => {
      if (!confirm('Hapus kunci ini dari authorized_keys? Perangkat itu tidak dapat masuk lagi lewat SSH.')) return;
      try {
        await api('/api/ssh/keys/remove', { method: 'POST', body: JSON.stringify({ fingerprint: b.dataset.removeKey }) });
        toast('Kunci SSH dihapus', 'success');
        loadSsh();
      } catch (e) { toast(e.message, 'error'); }
    });
  } catch { /* abaikan — dicoba lagi saat Pengaturan dibuka */ }
}
$('sshStartBtn').onclick = async () => {
  try { await api('/api/ssh/start', { method: 'POST', body: '{}' }); toast('SSH server dijalankan', 'success'); loadSsh(); }
  catch (e) { toast(e.message, 'error'); loadSsh(); }
};
$('sshStopBtn').onclick = async () => {
  if (!confirm('Stop SSH server dari panel ini? Sesi SSH yang tersambung akan putus.')) return;
  try { await api('/api/ssh/stop', { method: 'POST', body: '{}' }); toast('SSH server dihentikan', 'success'); loadSsh(); }
  catch (e) { toast(e.message, 'error'); loadSsh(); }
};
$('sshPortBtn').onclick = async () => {
  try {
    const d = await api('/api/ssh/port', { method: 'POST', body: JSON.stringify({ port: Number($('sshPortInput').value) }) });
    toast('Port SSH: ' + d.port + ' (berlaku saat SSH dijalankan berikutnya)', 'success');
    loadSsh();
  } catch (e) { toast(e.message, 'error'); }
};
$('sshKeyAddBtn').onclick = async () => {
  const msg = $('sshMsg');
  try {
    const d = await api('/api/ssh/keys', { method: 'POST', body: JSON.stringify({ key: $('sshKeyInput').value.trim() }) });
    $('sshKeyInput').value = '';
    msg.textContent = 'Kunci ditambahkan: ' + d.key.fingerprint;
    msg.className = '';
    toast('Kunci SSH ditambahkan', 'success');
    loadSsh();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
async function loadUpdates() {
  try {
    const d = await api('/api/updates');
    $('updateState').textContent = `Versi saat ini v${d.currentVersion}. Ketuk Periksa Pembaruan untuk bertanya ke GitHub Releases.`;
    $('changelogList').innerHTML = (d.changelog || []).map((c) => `
      <details class="help-card" data-changelog>
        <summary>v${esc(c.version)} — ${esc(c.title)}</summary>
        <div class="help-body"><ul>${(c.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>
      </details>`).join('') || emptyState('download', 'Catatan versi belum tersedia. Ketuk Periksa Pembaruan untuk memeriksa rilis terbaru.');
  } catch { /* abaikan */ }
}
$('updateCheckBtn').onclick = async () => {
  $('updateState').textContent = 'Memeriksa GitHub Releases…';
  try {
    const d = await api('/api/updates/check', { method: 'POST', body: '{}' });
    const safeReleaseUrl = safeHttpUrl(d.url);
    $('updateState').innerHTML = esc(d.message)
      + (d.available && safeReleaseUrl ? ` <a class="text-link" href="${esc(safeReleaseUrl)}" target="_blank" rel="noopener">Buka halaman rilis</a>` : '');
    if (d.available && d.notes) toast(d.updateAvailable ? 'Pembaruan tersedia: v' + d.latestVersion : 'Sudah versi terbaru', 'success');
  } catch (e) { $('updateState').textContent = e.message; }
};
async function loadLogRotation() {
  try {
    const d = await api('/api/settings/log-rotation');
    $('logMaxSel').value = String(d.logMaxMB);
  } catch { /* abaikan */ }
}
$('logMaxSel').onchange = async () => {
  try {
    const d = await api('/api/settings/log-rotation', { method: 'POST', body: JSON.stringify({ logMaxMB: Number($('logMaxSel').value) }) });
    toast('Rotasi log: ' + (d.logMaxMB === 0 ? 'Mati' : 'maksimal ' + d.logMaxMB + ' MB') + (d.rotated ? ` · ${d.rotated} berkas dirotasi` : ''), 'success');
  } catch (e) { toast(e.message, 'error'); loadLogRotation(); }
};
$('setLanToggle').onclick = async () => {
  try {
    const cur = await api('/api/system/lan');
    await api('/api/system/lan', { method: 'POST', body: JSON.stringify({ lanMode: !cur.lanMode }) });
    loadSettings(); loadLan(); // jaga kontrol di Dashboard tetap sinkron
  } catch (e) { toast(e.message, 'error'); }
};
$('clearHistoryBtn').onclick = async () => {
  if (!confirm('Hapus semua riwayat grafik? Data tidak dapat dikembalikan.')) return;
  try {
    const d = await api('/api/history', { method: 'DELETE' });
    $('dataMsg').textContent = `Riwayat dihapus (${d.cleared ?? 0} titik).`;
    $('dataMsg').className = '';
    loadHistory(true);
  } catch (e) { $('dataMsg').textContent = e.message; $('dataMsg').className = 'error'; }
};
$('clearNotesBtn').onclick = async () => {
  if (!confirm('Hapus semua catatan Papan Tempel? Catatan tidak dapat dikembalikan.')) return;
  try {
    await api('/api/notes', { method: 'DELETE' });
    $('dataMsg').textContent = 'Semua catatan dihapus.';
    $('dataMsg').className = '';
    loadNotes();
  } catch (e) { $('dataMsg').textContent = e.message; $('dataMsg').className = 'error'; }
};
// ---------- Backup Lengkap, Restore & Backup Otomatis (v0.10.0) ----------
async function loadBackups() {
  try {
    const d = await api('/api/backup/list');
    $('backupScheduleSel').value = d.schedule || 'off';
    $('autoBackupList').innerHTML = (d.backups || []).map((b) => `
      <div class="row">
        <span>${faIcon('file-zipper', 'ic ic-inline')} ${esc(b.name)}</span>
        <span class="muted">${fmtBytes(b.size)} · ${esc(new Date(b.mtime).toLocaleString('id-ID'))}</span>
        <a class="btn small" href="/api/backup/download-file?name=${encodeURIComponent(b.name)}">${faIcon('download', 'ic ic-inline')} Unduh</a>
      </div>`).join('') || emptyState('hard-drive', 'Belum ada backup otomatis. Pilih jadwal di atas untuk membuat backup berkala.');
  } catch { /* abaikan */ }
}
// Unduh Backup Lengkap lewat fetch supaya laporan berkas yang
// dilewati (header X-KeiNode-Backup-Skipped) bisa ditampilkan,
// bukan hilang begitu saja di unduhan biasa (temuan 29).
$('backupDownloadBtn').onclick = () => runBusy($('backupDownloadBtn'), async () => {
  const btn = $('backupDownloadBtn');
  $('backupDownloadMsg').textContent = 'Menyiapkan backup…';
  try {
    const res = await fetch('/api/backup/download', { credentials: 'same-origin' });
    if (!res.ok) {
      let msg = 'Unduh backup gagal (' + res.status + ')';
      try { const d = await res.json(); if (d && d.error) msg = d.error; } catch { /* abaikan */ }
      throw new Error(msg);
    }
    let skipped = null;
    try { skipped = JSON.parse(res.headers.get('X-KeiNode-Backup-Skipped') || 'null'); } catch { skipped = null; }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const m = /filename="([^"]+)"/.exec(disp);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = m ? m[1] : 'keinode-backup.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (skipped && skipped.total > 0) {
      $('backupDownloadMsg').textContent = `Backup terunduh, tetapi ${skipped.total} entri dilewati dan TIDAK ikut ZIP: ${skipped.symlink} symlink, ${skipped.emptyDir} folder kosong, ${skipped.unreadable} tak terbaca, ${skipped.special} berkas khusus. Periksa isi config/data sebelum mengandalkan backup ini.`;
      toast('Backup terunduh dengan ' + skipped.total + ' entri dilewati', 'error');
    } else {
      $('backupDownloadMsg').textContent = 'Backup terunduh lengkap — tidak ada entri yang dilewati.';
      toast('Backup Lengkap terunduh', 'success');
    }
  } catch (e) {
    $('backupDownloadMsg').textContent = e.message;
    toast(e.message, 'error');
  }
});
$('backupScheduleSel').onchange = async () => {
  try {
    const d = await api('/api/backup/schedule', { method: 'POST', body: JSON.stringify({ schedule: $('backupScheduleSel').value }) });
    toast('Jadwal backup otomatis: ' + ({ off: 'Mati', daily: 'Harian', weekly: 'Mingguan' }[d.backupSchedule] || 'Tidak diketahui'), 'success');
  } catch (e) { toast(e.message, 'error'); }
};
// Restore dua langkah (v0.32.0): pilih berkas -> pratinjau isi dari
// server (belum menerapkan apa pun) -> password pemilik dimasukkan
// ulang -> berkas yang sama diunggah ke /restore. Password dikirim
// sebagai header encodeURIComponent, tidak pernah disimpan UI.
let restoreFile = null;
function hideRestorePreview() {
  restoreFile = null;
  $('restorePreview').classList.add('hidden');
  $('restorePassword').value = '';
  $('restoreMsg').textContent = '';
}
$('restoreInput').onchange = async (ev) => {
  const f = (ev.target.files || [])[0];
  ev.target.value = '';
  if (!f) return;
  hideRestorePreview();
  try {
    const res = await fetch('/api/backup/restore/preview', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: f });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || ('Pratinjau gagal (kode ' + res.status + ')'));
    restoreFile = f;
    const when = d.createdAt ? new Date(d.createdAt).toLocaleString('id-ID') : 'tanggal tidak diketahui';
    const listed = (d.entries || []).slice(0, 12).map((e) => esc(e.name)).join(', ');
    $('restorePreviewBody').innerHTML =
      '<p class="muted">Berkas <strong>' + esc(f.name) + '</strong> · KeiNode v' + esc(d.version || '?') + ' · dibuat ' + esc(when) + '</p>'
      + '<p class="muted">Akun pemilik sesudah pulih: <strong>' + esc(d.ownerUsername || '(tidak ada config)') + '</strong>'
      + (d.limitedUsers ? ' · ' + d.limitedUsers + ' pengguna terbatas' : '')
      + ' · ' + d.configFiles + ' berkas config (' + fmtBytes(d.configBytes) + ')'
      + ' · ' + d.dataFiles + ' berkas data (' + fmtBytes(d.dataBytes) + ')</p>'
      + (listed ? '<p class="muted">Isi antara lain: ' + listed + (d.entriesTruncated || d.totalFiles > 12 ? ', …' : '') + '</p>' : '')
      + '<p class="muted"><strong>' + esc(d.warning || '') + '</strong> Pengaturan dan data saat ini diganti; kondisi sekarang dicadangkan dulu ke snapshot pre-restore. Setelah selesai, KeiNode harus dijalankan ulang.</p>';
    $('restorePreview').classList.remove('hidden');
    $('restorePreview').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $('restorePassword').focus();
  } catch (e) { toast(e.message, 'error'); }
};
$('restoreCancel').onclick = hideRestorePreview;
$('restoreConfirm').onclick = async () => {
  if (!restoreFile) return;
  const password = $('restorePassword').value;
  if (!password) { $('restoreMsg').textContent = 'Masukkan password pemilik dulu.'; return; }
  if (!confirm('Pulihkan backup ini sekarang?\n\nAkun pemilik, pengaturan, dan data saat ini akan diganti dengan isi backup. Kondisi sekarang dicadangkan dulu. Setelah selesai, KeiNode harus dijalankan ulang.')) return;
  $('restoreConfirm').disabled = true;
  try {
    const res = await fetch('/api/backup/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'X-KeiNode-Owner-Password': encodeURIComponent(password) },
      body: restoreFile,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || ('Pemulihan gagal (kode ' + res.status + ')'));
    hideRestorePreview();
    toast('Pemulihan selesai — jalankan ulang KeiNode untuk menerapkan', 'success');
  } catch (e) {
    $('restoreMsg').textContent = e.message;
    $('restorePassword').value = '';
  } finally { $('restoreConfirm').disabled = false; }
};
$('logoutAllBtn').onclick = async () => {
  if (!confirm('Keluar dari semua sesi, termasuk perangkat lain? Kamu harus masuk lagi.')) return;
  cancelAppearanceSync();
  try { await api('/api/logout-all', { method: 'POST' }); } catch { /* sesi memang diputus */ }
  location.reload();
};

// ---------- Token API, webhook, Telegram (v0.28.0) ----------
function deliveryText(d) {
  if (!d) return 'Belum ada pengiriman.';
  const when = d.at ? new Date(d.at).toLocaleString('id-ID') : 'waktu tidak diketahui';
  return d.ok
    ? `Pengiriman terakhir berhasil (${d.event || 'kejadian'}${d.status ? ', HTTP ' + d.status : ''}) · ${when}`
    : `Pengiriman terakhir gagal (${d.event || 'kejadian'}): ${d.error || 'tidak diketahui'} · ${when}`;
}
async function copyOnceValue(inputId, msgId) {
  const v = $(inputId).value;
  const ok = await copyText(v);
  // Nilai ini hanya tampil sekali: kegagalan salin wajib dinyatakan
  // apa adanya dan kolomnya jangan ditutup sebelum tersimpan manual.
  $(msgId).textContent = ok
    ? 'Tersalin. Simpan di tempat aman.'
    : 'Gagal menyalin otomatis — nilai ini hanya tampil sekali, salin manual dari kolom di atas sebelum menutupnya.';
  $(msgId).className = ok ? '' : 'error';
  if (!ok) { $(inputId).focus(); $(inputId).select(); }
  return ok;
}
async function loadApiTokens() {
  try {
    const d = await api('/api/settings/api-tokens');
    $('apiTokenList').innerHTML = (d.tokens || []).map((t) => `
      <div class="filerow">
        <span class="name">${faIcon('lock', 'ic ic-file')} ${esc(t.name)} <span class="badge flag">${esc(t.scope)}</span></span>
        <div class="filemeta">
          <span class="muted session-meta">${esc(t.prefix)} · dibuat ${esc(t.createdAt ? new Date(t.createdAt).toLocaleString('id-ID') : '—')} · terakhir dipakai ${esc(t.lastUsedAt ? fmtRelative(t.lastUsedAt) : 'belum pernah')}</span>
          <span class="fileactions">
            <button class="btn small" data-token-scope="${esc(t.id)}" data-scope="${esc(t.scope)}">${t.scope === 'read' ? 'Jadikan control' : 'Jadikan read'}</button>
            <button class="btn small danger" data-token-revoke="${esc(t.id)}">${faIcon('xmark', 'ic ic-inline')} Cabut</button>
          </span>
        </div>
      </div>`).join('')
      || emptyState('lock', 'Belum ada token API. Buat token pertama di bawah untuk skrip atau aplikasi lain.');
    $('apiTokenList').querySelectorAll('[data-token-revoke]').forEach((b) => b.onclick = async () => {
      if (!confirm('Cabut token ini? Skrip yang memakainya langsung ditolak.')) return;
      try {
        await api('/api/settings/api-tokens', { method: 'DELETE', body: JSON.stringify({ id: b.dataset.tokenRevoke }) });
        toast('Token API dicabut', 'success');
        loadApiTokens();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('apiTokenList').querySelectorAll('[data-token-scope]').forEach((b) => b.onclick = async () => {
      const next = b.dataset.scope === 'read' ? 'control' : 'read';
      try {
        await api('/api/settings/api-tokens', { method: 'PUT', body: JSON.stringify({ id: b.dataset.tokenScope, scope: next }) });
        toast('Scope token: ' + next, 'success');
        loadApiTokens();
      } catch (e) { toast(e.message, 'error'); }
    });
  } catch { /* abaikan — dicoba lagi saat Pengaturan dibuka */ }
}
$('apiTokenCreateBtn').onclick = async () => {
  const msg = $('apiTokenMsg');
  try {
    const d = await api('/api/settings/api-tokens', {
      method: 'POST',
      body: JSON.stringify({ name: $('apiTokenName').value.trim(), scope: $('apiTokenScope').value }),
    });
    $('apiTokenName').value = '';
    $('apiTokenOnce').value = d.token;
    $('apiTokenOnceBox').classList.remove('hidden');
    msg.textContent = 'Token "' + d.name + '" (' + d.scope + ') dibuat. Salin sekarang.';
    msg.className = '';
    loadApiTokens();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('apiTokenCopyBtn').onclick = () => copyOnceValue('apiTokenOnce', 'apiTokenMsg');
$('apiTokenOnceCloseBtn').onclick = () => { $('apiTokenOnce').value = ''; $('apiTokenOnceBox').classList.add('hidden'); };

let alertsLoaded = false;
function renderAlerts(d) {
  alertsLoaded = true;
  const w = d.webhook || {};
  const t = d.telegram || {};
  $('webhookUrl').value = w.url || '';
  $('webhookEnabled').checked = !!w.enabled;
  $('webhookAllowPrivate').checked = !!w.allowPrivate;
  const events = w.events || [];
  $('webhookEvDown').checked = events.includes('process.down');
  $('webhookEvUp').checked = events.includes('process.up');
  $('webhookEvBackup').checked = events.includes('backup.done');
  $('webhookState').textContent = (w.url
    ? `Webhook ${w.enabled ? 'aktif' : 'nonaktif'} · secret ${w.hasSecret ? 'tersimpan' : 'belum ada'} · `
    : 'Webhook belum diatur. ') + deliveryText(w.lastDelivery);
  $('telegramEnabled').checked = !!t.enabled;
  const rules = t.rules || {};
  $('telegramRuleDown').checked = rules.processDown !== false;
  $('telegramRuleBattery').checked = rules.batteryLow !== false;
  $('telegramBatteryThreshold').value = rules.batteryThreshold ?? 20;
  $('telegramRuleDisk').checked = rules.diskFull !== false;
  $('telegramDiskThreshold').value = rules.diskThreshold ?? 90;
  $('telegramCooldown').value = String(t.cooldownMinutes ?? 60);
  $('telegramState').textContent = `Peringatan Telegram ${t.enabled ? 'aktif' : 'nonaktif'} · token bot ${t.hasBotToken ? 'tersimpan' : 'belum diisi'} · chat ID ${t.hasChatId ? 'tersimpan' : 'belum diisi'} · `
    + deliveryText(t.lastDelivery);
}
async function loadAlerts() {
  try { renderAlerts(await api('/api/settings/alerts')); } catch { /* abaikan */ }
}
function showWebhookSecret(d) {
  if (!d || !d.webhookSecret) return false;
  $('webhookSecretOnce').value = d.webhookSecret;
  $('webhookSecretBox').classList.remove('hidden');
  return true;
}
$('webhookSaveBtn').onclick = async () => {
  const msg = $('webhookMsg');
  const events = [];
  if ($('webhookEvDown').checked) events.push('process.down');
  if ($('webhookEvUp').checked) events.push('process.up');
  if ($('webhookEvBackup').checked) events.push('backup.done');
  try {
    const d = await api('/api/settings/alerts/webhook', {
      method: 'POST',
      body: JSON.stringify({
        url: $('webhookUrl').value.trim(),
        enabled: $('webhookEnabled').checked,
        allowPrivate: $('webhookAllowPrivate').checked,
        events,
      }),
    });
    renderAlerts(d);
    msg.textContent = showWebhookSecret(d)
      ? 'Webhook tersimpan. Salin secret penanda tangannya sekarang.'
      : 'Pengaturan webhook tersimpan.';
    msg.className = '';
    toast('Webhook tersimpan', 'success');
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('webhookRotateBtn').onclick = async () => {
  const msg = $('webhookMsg');
  if (!confirm('Ganti secret webhook? Penerima yang masih memakai secret lama akan menolak tanda tangan berikutnya.')) return;
  try {
    const d = await api('/api/settings/alerts/webhook/rotate-secret', { method: 'POST', body: '{}' });
    renderAlerts(d);
    showWebhookSecret(d);
    msg.textContent = 'Secret baru dibuat. Salin sekarang dan perbarui penerima.';
    msg.className = '';
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('webhookSecretCopyBtn').onclick = () => copyOnceValue('webhookSecretOnce', 'webhookMsg');
$('webhookSecretCloseBtn').onclick = () => { $('webhookSecretOnce').value = ''; $('webhookSecretBox').classList.add('hidden'); };
$('webhookTestBtn').onclick = async () => {
  const msg = $('webhookMsg');
  msg.textContent = 'Mengirim tes webhook…';
  msg.className = '';
  try {
    const d = await api('/api/settings/alerts/webhook/test', { method: 'POST', body: '{}' });
    msg.textContent = d.ok ? `Tes webhook terkirim (HTTP ${d.status}).` : 'Tes webhook gagal: ' + (d.error || 'tidak diketahui');
    msg.className = d.ok ? '' : 'error';
    loadAlerts();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('telegramSaveBtn').onclick = async () => {
  const msg = $('telegramMsg');
  try {
    const d = await api('/api/settings/alerts/telegram', {
      method: 'POST',
      body: JSON.stringify({
        botToken: $('telegramBotToken').value.trim(),
        chatId: $('telegramChatId').value.trim(),
        enabled: $('telegramEnabled').checked,
        cooldownMinutes: Number($('telegramCooldown').value),
        rules: {
          processDown: $('telegramRuleDown').checked,
          batteryLow: $('telegramRuleBattery').checked,
          batteryThreshold: Number($('telegramBatteryThreshold').value),
          diskFull: $('telegramRuleDisk').checked,
          diskThreshold: Number($('telegramDiskThreshold').value),
        },
      }),
    });
    $('telegramBotToken').value = '';
    $('telegramChatId').value = '';
    renderAlerts(d);
    msg.textContent = 'Pengaturan Telegram tersimpan. Ketuk Tes Telegram untuk memastikan.';
    msg.className = '';
    toast('Telegram tersimpan', 'success');
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('telegramTestBtn').onclick = async () => {
  const msg = $('telegramMsg');
  msg.textContent = 'Mengirim tes Telegram…';
  msg.className = '';
  try {
    const d = await api('/api/settings/alerts/telegram/test', { method: 'POST', body: '{}' });
    msg.textContent = d.ok ? 'Tes Telegram terkirim — periksa chat tujuan.' : 'Tes Telegram gagal: ' + (d.error || 'tidak diketahui');
    msg.className = d.ok ? '' : 'error';
    loadAlerts();
  } catch (e) { msg.textContent = e.message; msg.className = 'error'; }
};
$('telegramClearTokenBtn').onclick = async () => {
  if (!confirm('Hapus token bot Telegram tersimpan? Peringatan berhenti sampai token baru diisi.')) return;
  try {
    renderAlerts(await api('/api/settings/alerts/telegram', { method: 'POST', body: JSON.stringify({ clearBotToken: true, enabled: false }) }));
    toast('Token bot Telegram dihapus', 'success');
  } catch (e) { toast(e.message, 'error'); }
};
$('telegramClearChatBtn').onclick = async () => {
  if (!confirm('Hapus chat ID Telegram tersimpan? Peringatan berhenti sampai chat ID baru diisi.')) return;
  try {
    renderAlerts(await api('/api/settings/alerts/telegram', { method: 'POST', body: JSON.stringify({ clearChatId: true, enabled: false }) }));
    toast('Chat ID Telegram dihapus', 'success');
  } catch (e) { toast(e.message, 'error'); }
};

checkAuth();
