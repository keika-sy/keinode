// KeiNode demo statis (GitHub Pages) — mock API di browser.
// UI asli dari public/ dipakai apa adanya; berkas ini mencegat fetch
// /api/* dan WebSocket terminal, lalu menjawab dengan data contoh.
// Tidak ada server, tidak ada data asli, perubahan hanya di memori.
(function () {
  'use strict';
  var VERSION = '0.27.6';
  var now = Date.now();
  var iso = function (t) { return new Date(t).toISOString(); };

  // ---------- Data contoh ----------
  var files = {
    '': [
      { name: 'proyekku', path: 'proyekku', type: 'dir', size: 4096, mtime: iso(now - 864e5) },
      { name: 'situsku', path: 'situsku', type: 'dir', size: 4096, mtime: iso(now - 1728e5) },
      { name: 'catatan.txt', path: 'catatan.txt', type: 'file', size: 128, mtime: iso(now - 36e5) },
      { name: 'README.md', path: 'README.md', type: 'file', size: 214, mtime: iso(now - 2592e5) },
    ],
    proyekku: [
      { name: 'index.js', path: 'proyekku/index.js', type: 'file', size: 342, mtime: iso(now - 864e5) },
      { name: 'package.json', path: 'proyekku/package.json', type: 'file', size: 96, mtime: iso(now - 864e5) },
    ],
    situsku: [
      { name: 'index.html', path: 'situsku/index.html', type: 'file', size: 512, mtime: iso(now - 1728e5) },
      { name: 'style.css', path: 'situsku/style.css', type: 'file', size: 288, mtime: iso(now - 1728e5) },
    ],
  };
  var contents = {
    'README.md': '# Halo dari KeiNode\n\nIni berkas contoh di **mode demo**.\n\nSemua data di halaman ini contoh — tidak ada HP sungguhan di belakangnya.\n',
    'catatan.txt': 'Catatan contoh.\nTerminal, berkas, dan server di demo ini hanya simulasi di browser.\n',
    'proyekku/index.js': '// api-demo — server contoh\nconst http = require("http");\nhttp.createServer((req, res) => {\n  res.end(JSON.stringify({ ok: true, dari: "api-demo" }));\n}).listen(3000);\nconsole.log("api-demo jalan di port 3000");\n',
    'proyekku/package.json': '{\n  "name": "proyekku",\n  "scripts": { "start": "node index.js" }\n}\n',
    'situsku/index.html': '<!doctype html>\n<html lang="id">\n<head><meta charset="utf-8"><title>Situsku</title></head>\n<body><h1>Halo, ini situsku</h1><p>Di-hosting dari HP lewat KeiNode.</p></body>\n</html>\n',
    'situsku/style.css': 'body { font-family: sans-serif; margin: 2rem; }\nh1 { color: #17140f; }\n',
  };
  var notes = [
    { id: 'demo1', text: 'Selamat datang di demo KeiNode — semua data di sini contoh.', createdAt: iso(now - 36e5) },
    { id: 'demo2', text: 'Coba buka Terminal lalu ketik: help', createdAt: iso(now - 72e5) },
  ];
  function proc(name, command, cwd, status, port) {
    return {
      name: name, command: command, cwd: cwd, autostart: true, watchdog: false,
      memLimitMB: 0, limitAction: 'none', installCommand: null, installing: false,
      env: {}, envKeys: [], diskMB: 12, diskPartial: false, status: status,
      port: port, pid: status === 'running' ? 12345 : null, adopted: false,
      uptimeSeconds: status === 'running' ? 93784 : null,
      stats: status === 'running' ? { cpuPercent: 2.4, memMB: 48 } : null,
      statsHistory: [], restartCount: 0, lastExit: null, pendingRestart: false, health: null,
    };
  }
  var processes = [
    proc('api-demo', ['node', 'index.js'], 'proyekku', 'running', 3000),
    proc('bot-contoh', ['python3', 'app.py'], 'proyekku', 'stopped', null),
  ];
  var sites = [{
    id: 'demo-site', name: 'situsku', root: 'situsku', port: 8100, autostart: true,
    createdAt: iso(now - 1728e5), processName: 'hosting-demo-site', status: 'running', pid: 12346,
    urls: { local: 'http://127.0.0.1:8100', lan: null },
    health: { status: 'ok', httpCode: 200, ms: 12, error: null, checkedAt: now, history: [] },
  }];
  var shares = [{
    token: 'demo-share-token', path: 'README.md', createdAt: iso(now - 36e5),
    expiresAt: iso(now + 864e5), maxDownloads: 5, downloads: 1, revoked: false,
    status: 'aktif', url: '/s/demo-share-token',
  }];
  var schedules = [{
    id: 'demo-sched', name: 'Restart api-demo tiap malam', processName: 'api-demo',
    action: 'restart', cron: '0 3 * * *', enabled: true, lastRunAt: now - 864e5,
  }];
  var apps = [
    { id: 'filebrowser', name: 'Filebrowser', kind: 'installable', port: 8082, url: 'http://127.0.0.1:8082', homepage: 'https://filebrowser.org', checkPath: '/', status: 'online', description: 'Pengelola berkas web dengan berbagi link dan pratinjau. KeiNode mengunduh rilis resmi dan memeriksa checksum-nya.', install: { kind: 'download', version: '2.63.23', state: 'idle', stage: null, stageLabel: null, stageStates: null, error: null, installed: true } },
    { id: 'syncthing', name: 'Syncthing', kind: 'installable', port: 8384, url: 'http://127.0.0.1:8384', homepage: 'https://syncthing.net', checkPath: '/', status: 'not-installed', description: 'Sinkronisasi folder antarperangkat tanpa cloud.', install: { kind: 'pkg', state: 'idle', stage: null, stageLabel: null, stageStates: null, error: null, installed: false } },
    { id: 'nextcloud', name: 'Nextcloud', kind: 'installable', port: 8081, url: 'http://127.0.0.1:8081', homepage: 'https://nextcloud.com', checkPath: '/status.php', status: 'not-installed', description: 'Cloud pribadi untuk berkas, kalender, dan kontak. Pemasangan terpandu 3 tahap dengan PostgreSQL lokal.', warning: 'Membutuhkan RAM sekitar 0,5–1 GB saat berjalan.', install: { kind: 'staged', stages: ['Paket Termux (PHP, PostgreSQL, nginx)', 'Database PostgreSQL', 'Aplikasi Nextcloud'], version: '35.0.3', state: 'idle', stage: null, stageLabel: null, stageStates: { 1: { state: 'idle', error: null, finishedAt: null }, 2: { state: 'idle', error: null, finishedAt: null }, 3: { state: 'idle', error: null, finishedAt: null } }, error: null, installed: false } },
    { id: 'python-fileserver', name: 'Server Berkas (Python)', kind: 'managed', port: 8000, url: 'http://127.0.0.1:8000', homepage: '', checkPath: '/', status: 'stopped', processName: 'app-python-fileserver', reachable: null, description: 'Server berkas sederhana dari Python untuk folder utama KeiNode, hanya di alamat lokal HP ini.' },
  ];
  var changelog = [
    { version: '0.27.6', title: 'Banner terminal smslant', notes: ['Banner ASCII KEINODE hasil persis figlet -f smslant dari Termux.'] },
    { version: '0.27.0', title: 'Cubit untuk zoom terminal', notes: ['Cubit dua jari mengubah ukuran font terminal 5–20.'] },
    { version: '0.26.0', title: 'Tombol Panduan per fitur', notes: ['Tiap kartu fitur punya dialog panduan sendiri.'] },
    { version: '0.25.0', title: 'SSH, pembaruan, diagnostik', notes: ['Manajer SSH, periksa pembaruan, ekspor diagnostik tersensor.'] },
    { version: '0.24.0', title: 'Rute Tunnel + reverse proxy', notes: ['Cloudflare Tunnel mode token dan reverse proxy hostname lokal.'] },
  ];

  function status() {
    var cpu = 14 + Math.round(Math.random() * 14);
    return {
      hostname: 'keinode', platform: 'android', arch: 'arm64', nodeVersion: 'v24.0.0',
      device: { model: 'HP Android', androidVersion: '15' },
      network: { interfaces: [{ name: 'wlan0', address: '192.168.1.10' }], wifi: { ssid: 'WiFi Rumah' } },
      uptimeSeconds: 277200, processUptimeSeconds: 259200,
      cpu: { count: 8, model: 'ARM64', loadavg: [0.42, 0.38, 0.35], usagePercent: cpu },
      memory: { total: 8589934592, free: 4980736000, used: 3609198592, usedPercent: 42 },
      disk: { total: 274877906944, free: 151182848000, used: 123695058944, usedPercent: 45 },
      battery: { available: true, percentage: 78, status: 'DISCHARGING', temperature: 31.2, health: 'GOOD' },
      time: new Date().toISOString(),
    };
  }
  function history() {
    var points = [];
    for (var i = 59; i >= 0; i--) {
      points.push({
        t: now - i * 60000,
        cpuUsage: 12 + Math.round(10 * Math.abs(Math.sin(i / 6))),
        ramPercent: 40 + Math.round(4 * Math.sin(i / 9)),
        batteryPercent: 82 - Math.round((59 - i) / 15),
        diskPercent: 45,
      });
    }
    return { points: points };
  }

  var routes = {
    '/api/setup/status': function () { return { setup: true, authenticated: true, username: 'demo' }; },
    '/api/status': status,
    '/api/history': history,
    '/api/notes': function () { return notes; },
    '/api/processes': function () { return processes; },
    '/api/processes/templates': function () {
      return [
        { id: 'node', name: 'Node.js App', command: ['node', 'server.js'], desc: 'Aplikasi Node.js dengan berkas utama server.js' },
        { id: 'python', name: 'Python App', command: ['python3', 'app.py'], desc: 'Aplikasi Python dengan berkas utama app.py' },
        { id: 'bash', name: 'Bash Script', command: ['bash', 'start.sh'], desc: 'Skrip Bash dengan berkas utama start.sh' },
        { id: 'static', name: 'Situs Statis (Hosting)', command: null, desc: 'Situs statis dibuat di halaman Hosting' },
        { id: 'custom', name: 'Kustom', command: [], desc: 'Isi perintah sendiri sebagai daftar teks JSON' },
      ];
    },
    '/api/processes/incidents': function () { return []; },
    '/api/processes/logs': function () {
      return { logs: ['api-demo jalan di port 3000', 'GET / 200 3ms', 'GET /health 200 1ms'] };
    },
    '/api/apps': function () { return apps; },
    '/api/apps/install-status': function () { return { state: 'idle', error: null, logTail: [] }; },
    '/api/sites': function () { return sites; },
    '/api/runtimes': function () {
      return [
        { id: 'node', name: 'Node.js', pkg: 'nodejs', installed: true, version: '24.0.0', extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'php', name: 'PHP', pkg: 'php', installed: false, version: null, extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'python', name: 'Python', pkg: 'python', installed: true, version: '3.12.3', extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
        { id: 'go', name: 'Go', pkg: 'golang', installed: false, version: null, extraVersions: [], install: { state: 'idle', error: null, logTail: [] } },
      ];
    },
    '/api/runtimes/install-status': function () { return { state: 'idle', error: null, logTail: [] }; },
    '/api/databases': function () {
      var job = { kind: null, state: 'idle', error: null, logTail: [] };
      return [
        { id: 'mariadb', name: 'MariaDB', pkg: 'mariadb', port: 3306, installed: false, version: null, initialized: false, running: false, external: false, managedStatus: null, processName: 'db-mariadb', dataDir: 'data/databases/mariadb', job: job },
        { id: 'postgresql', name: 'PostgreSQL', pkg: 'postgresql', port: 5432, installed: false, version: null, initialized: false, running: false, external: false, managedStatus: null, processName: 'db-postgresql', dataDir: 'data/databases/postgresql', job: job },
        { id: 'sqlite', name: 'SQLite', pkg: 'sqlite', port: null, installed: true, version: '3.45.1', initialized: true, running: false, external: false, managedStatus: null, processName: null, dataDir: null, job: job },
      ];
    },
    '/api/databases/job': function () { return { kind: null, state: 'idle', error: null, logTail: [] }; },
    '/api/databases/list': function () { return { databases: [] }; },
    '/api/databases/sqlite': function () { return { files: [], scanned: 6, truncated: false }; },
    '/api/proxy': function () {
      return {
        running: true, port: 8090, lan: false, enabled: true, boundHost: '127.0.0.1', boundPort: 8090, lastError: null,
        mappings: [{ hostname: 'blogku.localhost', port: 8100, createdAt: iso(now - 864e5) }],
      };
    },
    '/api/tunnel': function () {
      return { installed: true, version: '2026.11.0', status: 'stopped', mode: 'quick', url: null, startedAt: null, hasConnectorToken: false, hasApiToken: false, accountId: null, tunnelId: null, logs: [] };
    },
    '/api/tunnel/routes': function () { return { configured: false, hasApiToken: false, accountId: null, tunnelId: null, routes: [] }; },
    '/api/ssh': function () {
      return { installed: true, sshdPath: '/data/data/com.termux/files/usr/bin/sshd', port: 8022, running: false, managed: false, managedStatus: null, hostKeys: true, passwordAuth: 'tidak diketahui', username: 'demo', keys: [], otherLines: 0 };
    },
    '/api/shares': function () { return shares; },
    '/api/schedules': function () { return schedules; },
    '/api/backup/list': function () { return { backups: [], schedule: 'off' }; },
    '/api/health': function () { return { intervalSec: 60, notifications: { enabled: true, available: true, testMode: false }, items: {} }; },
    '/api/system/info': function () { return { name: 'KeiNode', version: VERSION, nodeVersion: 'v24.0.0', uptimeSeconds: 259200, port: 8080, host: '127.0.0.1' }; },
    '/api/system/lan': function () { return { lanMode: false, effectiveHost: '127.0.0.1', restartRequired: false, lanUrl: null }; },
    '/api/system/wakelock': function () { return { state: 'held' }; },
    '/api/auth/sessions': function () {
      return { sessions: [{ id: 'demo-session', current: true, username: 'demo', createdAt: now - 36e5, lastSeenAt: now, ip: '127.0.0.1', userAgent: navigator.userAgent }] };
    },
    '/api/auth/totp': function () { return { enabled: false }; },
    '/api/updates': function () { return { currentVersion: VERSION, changelog: changelog }; },
    '/api/settings/log-rotation': function () { return { logMaxMB: 2, files: 1 }; },
    '/api/gallery': function () {
      return {
        roots: [
          { index: 0, name: 'Kamera', path: 'storage/shared/DCIM/Camera', exists: false },
          { index: 1, name: 'Pictures', path: 'storage/shared/Pictures', exists: false },
          { index: 2, name: 'Screenshots', path: 'storage/shared/DCIM/Screenshots', exists: false },
        ],
        root: 0, total: 0, items: [],
      };
    },
    '/api/files': function (q) {
      var p = q.get('path') || '';
      return { path: p, entries: files[p] || [] };
    },
    '/api/files/read': function (q) {
      var p = q.get('path') || '';
      var c = contents[p];
      if (c == null) return { error: 'Berkas tidak ditemukan di demo' };
      return { path: p, content: c, size: c.length, mtimeMs: now - 864e5 };
    },
    '/api/files/trash': function () { return { items: [], totalSize: 0, retentionDays: 30 }; },
    '/api/files/search': function (q) {
      var needle = (q.get('q') || '').toLowerCase();
      var hits = [];
      Object.keys(files).forEach(function (dir) {
        files[dir].forEach(function (e) { if (e.name.toLowerCase().includes(needle)) hits.push(e); });
      });
      return { results: hits };
    },
    '/api/files/search-content': function () { return { results: [] }; },
    '/api/git/status': function () { return { repo: false }; },
    '/api/logs': function (q) {
      var source = q.get('source') || 'server';
      var lines = source === 'tunnel'
        ? []
        : ['[demo] KeiNode v' + VERSION + ' jalan di http://127.0.0.1:8080', '[demo] api-demo jalan di port 3000', '[demo] situsku jalan di port 8100'];
      return { source: source, lines: lines, note: lines.length ? null : 'Belum ada log ' + source + '.' };
    },
  };

  function demoToast() {
    if (typeof window.toast === 'function') window.toast('Mode demo — perubahan tidak disimpan', 'info');
  }

  // Mutasi: simulasikan seperlunya di memori + toast demo.
  function mutate(path, method, body) {
    demoToast();
    if (path === '/api/notes' && method === 'POST' && body && body.text) {
      var n = { id: 'demo' + Math.random().toString(36).slice(2, 8), text: String(body.text), createdAt: iso(Date.now()) };
      notes.unshift(n); return n;
    }
    if (path.indexOf('/api/notes/') === 0 && method === 'DELETE') {
      var id = decodeURIComponent(path.slice('/api/notes/'.length));
      notes = notes.filter(function (n) { return n.id !== id; });
      return { ok: true };
    }
    if (path.indexOf('/api/processes/') === 0 && body && body.name) {
      var act = path.slice('/api/processes/'.length);
      processes.forEach(function (p) {
        if (p.name !== body.name) return;
        if (act === 'start' || act === 'restart') { p.status = 'running'; p.pid = 12345; p.uptimeSeconds = 5; p.port = p.port || 3000; }
        if (act === 'stop') { p.status = 'stopped'; p.pid = null; p.uptimeSeconds = null; }
      });
      return { ok: true };
    }
    if (/^\/api\/sites\/[^/]+\/(start|stop|restart)$/.test(path)) {
      var sact = path.split('/').pop();
      sites.forEach(function (s) { s.status = sact === 'stop' ? 'stopped' : 'running'; s.pid = sact === 'stop' ? null : 12346; });
      return { ok: true };
    }
    if (path === '/api/files/write' && body && body.path) {
      contents[body.path] = String(body.content || '');
      return { ok: true, size: contents[body.path].length, mtimeMs: Date.now() };
    }
    if (path === '/api/updates/check') {
      return { currentVersion: VERSION, changelog: changelog, available: true, updateAvailable: false, latestVersion: VERSION, message: 'KeiNode ini sudah versi terbaru yang dirilis.' };
    }
    if (path === '/api/health/check') return { ok: true, status: 'ok', httpCode: 200, ms: 12 };
    if (path === '/api/proxy/mappings/test') return { ok: true, status: 'ok', httpCode: 200, ms: 9 };
    return { ok: true };
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input.url;
    var u;
    try { u = new URL(url, location.href); } catch (e) { return realFetch(input, init); }
    if (u.pathname.indexOf('/api/') !== 0) return realFetch(input, init);
    var method = ((init && init.method) || 'GET').toUpperCase();
    var body = null;
    try { body = init && init.body ? JSON.parse(init.body) : null; } catch (e) { /* abaikan */ }
    var data;
    if (method === 'GET' && routes[u.pathname]) data = routes[u.pathname](u.searchParams);
    else if (method === 'GET') data = { ok: true };
    else data = mutate(u.pathname, method, body);
    var statusCode = data && data.error ? 404 : 200;
    return Promise.resolve(new Response(JSON.stringify(data), {
      status: statusCode, headers: { 'Content-Type': 'application/json' },
    }));
  };

  // ---------- Terminal palsu ----------
  var BANNER = [
    '   __ ___________  ______  ___  ____',
    '  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/',
    ' / ,< / _/_/ //    / /_/ / // / _/',
    '/_/|_/___/___/_/|_/\\____/____/___/',
  ];
  function FakeWebSocket() {
    this.readyState = 0;
    this._line = '';
    var self = this;
    setTimeout(function () {
      self.readyState = 1;
      if (self.onopen) self.onopen();
      self._write('\x1b[32m' + BANNER.join('\r\n') + '\x1b[0m\r\n');
      self._write('\x1b[90mv' + VERSION + ' \x1b[32m|\x1b[90m KEINODE TERMINAL (DEMO)\x1b[0m\r\n');
      self._prompt();
    }, 60);
  }
  FakeWebSocket.OPEN = 1;
  FakeWebSocket.prototype._write = function (s) { if (this.onmessage) this.onmessage({ data: s }); };
  FakeWebSocket.prototype._prompt = function () { this._write('\x1b[32muser@keinode ❯\x1b[0m '); };
  FakeWebSocket.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose();
  };
  FakeWebSocket.prototype.send = function (data) {
    data = String(data);
    if (data.charAt(0) === '{') return; // resize
    for (var i = 0; i < data.length; i++) {
      var ch = data[i];
      if (ch === '\r' || ch === '\n') {
        this._write('\r\n');
        this._run(this._line.trim());
        this._line = '';
        this._prompt();
      } else if (ch === '\x7f') {
        if (this._line) { this._line = this._line.slice(0, -1); this._write('\b \b'); }
      } else if (ch === '\x03') {
        this._write('^C\r\n'); this._line = ''; this._prompt();
      } else if (ch >= ' ') {
        this._line += ch; this._write(ch);
      }
    }
  };
  FakeWebSocket.prototype._run = function (cmd) {
    if (!cmd) return;
    var parts = cmd.split(/\s+/);
    var out = null;
    switch (parts[0]) {
      case 'help': out = 'Perintah demo: help, ls, pwd, whoami, date, echo, uname, clear\r\nTerminal asli KeiNode menjalankan shell Termux sungguhan.'; break;
      case 'ls': out = 'proyekku  situsku  catatan.txt  README.md'; break;
      case 'pwd': out = '/data/data/com.termux/files/home'; break;
      case 'whoami': out = 'demo'; break;
      case 'date': out = new Date().toString(); break;
      case 'echo': out = parts.slice(1).join(' '); break;
      case 'uname': out = 'Linux keinode aarch64 Android'; break;
      case 'clear': this._write('\x1b[2J\x1b[H'); return;
      default: out = 'demo: perintah "' + parts[0] + '" tidak dijalankan — ini terminal contoh. Ketik help.';
    }
    this._write(out + '\r\n');
  };
  window.WebSocket = FakeWebSocket;

  // ---------- Label DEMO ----------
  document.addEventListener('DOMContentLoaded', function () {
    var bar = document.createElement('div');
    bar.textContent = 'DEMO — data contoh, perubahan tidak disimpan · ';
    bar.style.cssText = 'background:#FFC900;color:#17140f;'
      + 'font:700 13px/1.4 system-ui,sans-serif;text-align:center;padding:6px 10px;'
      + 'border-bottom:2px solid #17140f';
    var a = document.createElement('a');
    a.href = 'https://github.com/keika-sy/keinode';
    a.textContent = 'Pasang KeiNode asli';
    a.style.cssText = 'color:#17140f;text-decoration:underline';
    bar.appendChild(a);
    document.body.insertBefore(bar, document.body.firstChild);
    document.title = 'KeiNode — Demo';
  });
})();
