'use strict';
// Proyek dari Git clone + template starter (v0.22.0, Panel Server).
// Template PHP SENGAJA tidak ada — pemilik menolak hosting PHP.
//
// Keamanan:
// - URL clone hanya https, tanpa kredensial tertanam, tanpa port
//   aneh-aneh; ssh/file/git/ext ditolak. Clone argv tetap via execFile
//   (tanpa shell), prompt kredensial mati, timeout, output dibatasi,
//   folder tujuan selalu di dalam jail Berkas dan tidak menimpa yang
//   sudah ada; clone gagal membersihkan sisa foldernya.
// - Template menulis berkas secara eksklusif ('wx') ke folder baru /
//   folder kosong; folder berisi ditolak, tidak ada yang ditimpa.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const dns = require('dns');
const net = require('net');
const { rmrfSync, resolveBinary } = require('./compat');
const { classifyIp } = require('./alerts');

const CLONE_TIMEOUT_MS = 180 * 1000;
const MAX_OUTPUT = 1024 * 1024;

function httpError(statusCode, message) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

// Validasi URL clone: https saja, host ada, TANPA userinfo (kredensial
// di URL tidak boleh masuk log/riwayat), tanpa spasi/kontrol.
function validateCloneUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) throw httpError(400, 'URL repositori wajib diisi');
  if (/[\s\x00-\x1f\x7f]/.test(url)) throw httpError(400, 'URL repositori tidak valid');
  let u;
  try { u = new URL(url); } catch { throw httpError(400, 'URL repositori tidak valid — contoh: https://github.com/pemilik/repo.git'); }
  if (u.protocol !== 'https:') throw httpError(400, 'Hanya URL https yang diterima untuk clone (ssh/file/git ditolak)');
  if (u.username || u.password) throw httpError(400, 'URL tidak boleh berisi kredensial — gunakan repositori publik https');
  // Port hanya 443 (temuan 21): clone https ke port layanan lokal
  // (panel/WebDAV/aplikasi tetangga) adalah SSRF dari proses panel.
  if (u.port && u.port !== '443') throw httpError(400, 'URL clone hanya boleh port 443 (https standar)');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw httpError(400, 'URL repositori tidak valid — host tidak dikenal');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
    || host === 'metadata.google.internal' || host === 'metadata.goog') {
    throw httpError(400, 'Host clone adalah alamat lokal/metadata — hanya repositori publik https yang diterima');
  }
  if (net.isIP(host)) {
    // Literal IP privat/loopback/link-local/metadata/reserved ditolak;
    // IP publik literal tetap boleh.
    if (classifyIp(host) !== 'public') {
      throw httpError(400, 'Host clone adalah alamat IP lokal/privat — hanya repositori publik https yang diterima');
    }
  } else if (!host.includes('.')) {
    throw httpError(400, 'URL repositori tidak valid — host tidak dikenal');
  }
  if (u.pathname === '/' || u.pathname === '') throw httpError(400, 'URL repositori tidak valid — jalur repo kosong');
  return u.toString();
}

function validateBranch(raw) {
  const branch = String(raw || '').trim();
  if (!branch) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes('..') || branch.endsWith('/') || branch.endsWith('.lock')) {
    throw httpError(400, 'Nama branch tidak valid');
  }
  return branch;
}

// Nama folder proyek: path relatif sederhana di dalam jail.
function validateFolder(raw) {
  const folder = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!folder) throw httpError(400, 'Nama folder wajib diisi');
  if (folder.length > 120) throw httpError(400, 'Nama folder terlalu panjang (maksimal 120 karakter)');
  const segments = folder.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[\x00-\x1f\x7f<>:"|?*]/.test(seg)) {
      throw httpError(400, 'Nama folder tidak valid — gunakan huruf, angka, titik, strip, garis bawah');
    }
  }
  if (segments[0] === 'data' || segments[0] === 'config') {
    throw httpError(400, 'Folder data/config KeiNode tidak dapat dipakai untuk proyek');
  }
  // .ssh di segmen mana pun (temuan 26): proyek tidak boleh ditanam
  // di dalam folder kunci SSH, di kedalaman berapa pun.
  if (segments.some((seg) => seg.toLowerCase() === '.ssh')) {
    throw httpError(400, 'Folder .ssh tidak dapat dipakai untuk proyek');
  }
  return segments.join('/');
}

// Saran perintah mulai dari isi folder proyek (package.json dsb.).
function suggestStart(absDir) {
  const has = (name) => fs.existsSync(path.join(absDir, name));
  if (has('package.json')) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(absDir, 'package.json'), 'utf8'));
      if (pkg.scripts && typeof pkg.scripts.start === 'string' && pkg.scripts.start.trim()) {
        return { kind: 'server', command: ['npm', 'start'], installCommand: has('package-lock.json') ? ['npm', 'ci'] : ['npm', 'install'] };
      }
      if (typeof pkg.main === 'string' && pkg.main.trim() && has(pkg.main)) {
        return { kind: 'server', command: ['node', pkg.main], installCommand: ['npm', 'install'] };
      }
    } catch { /* package.json rusak — lanjut ke tebakan berkas */ }
    for (const f of ['server.js', 'index.js', 'app.js', 'main.js']) {
      if (has(f)) return { kind: 'server', command: ['node', f], installCommand: ['npm', 'install'] };
    }
    return { kind: 'server', command: ['npm', 'start'], installCommand: ['npm', 'install'] };
  }
  for (const f of ['app.py', 'main.py']) {
    if (has(f)) return { kind: 'server', command: ['python3', f], installCommand: has('requirements.txt') ? ['pip', 'install', '-r', 'requirements.txt'] : null };
  }
  if (has('main.go')) return { kind: 'server', command: ['go', 'run', '.'], installCommand: null };
  if (has('index.html')) return { kind: 'static', command: null, installCommand: null };
  return { kind: 'server', command: null, installCommand: null };
}

const TEMPLATES = {
  node: {
    name: 'Node.js',
    files: (folder) => ({
      'package.json': JSON.stringify({
        name: path.basename(folder).toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
        version: '0.1.0',
        private: true,
        main: 'index.js',
        scripts: { start: 'node index.js' },
      }, null, 2) + '\n',
      'index.js': `'use strict';
// Server HTTP sederhana — port dari variabel PORT (bawaan 3000).
const http = require('http');
const port = parseInt(process.env.PORT || '3000', 10);
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<h1>Halo dari KeiNode</h1><p>Server Node.js kamu berjalan.</p>');
}).listen(port, '127.0.0.1', () => console.log('Berjalan di http://127.0.0.1:' + port));
`,
      'README.md': '# Proyek Node.js\n\nJalankan dengan `npm start`. Port diatur lewat variabel `PORT`.\n',
    }),
    command: ['npm', 'start'],
    env: { PORT: '3000' },
  },
  python: {
    name: 'Python',
    files: () => ({
      'app.py': `# Server HTTP sederhana — port dari variabel PORT (bawaan 8000).
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = "<h1>Halo dari KeiNode</h1><p>Server Python kamu berjalan.</p>".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"Berjalan di http://127.0.0.1:{port}", flush=True)
    HTTPServer(("127.0.0.1", port), Handler).serve_forever()
`,
      'README.md': '# Proyek Python\n\nJalankan dengan `python3 app.py`. Port diatur lewat variabel `PORT`.\n',
    }),
    command: ['python3', 'app.py'],
    env: { PORT: '8000' },
  },
  go: {
    name: 'Go',
    files: (folder) => ({
      'go.mod': `module ${path.basename(folder).toLowerCase().replace(/[^a-z0-9-]+/g, '-')}\n\ngo 1.21\n`,
      'main.go': `package main

import (
	"fmt"
	"net/http"
	"os"
)

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, "<h1>Halo dari KeiNode</h1><p>Server Go kamu berjalan.</p>")
	})
	fmt.Println("Berjalan di http://127.0.0.1:" + port)
	http.ListenAndServe("127.0.0.1:"+port, nil)
}
`,
      'README.md': '# Proyek Go\n\nJalankan dengan `go run .`. Port diatur lewat variabel `PORT`.\n',
    }),
    command: ['go', 'run', '.'],
    env: { PORT: '3000' },
  },
  static: {
    name: 'Situs Statis',
    files: () => ({
      'index.html': `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Situsku</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.5}</style>
</head>
<body>
<h1>Halo dari KeiNode</h1>
<p>Situs statis kamu berjalan. Edit berkas ini dari Pengelola Berkas.</p>
</body>
</html>
`,
    }),
    command: null,
    env: {},
  },
};

function createStarter(files) {
  // Folder tujuan harus baru/kosong — proyek tidak pernah menimpa isi lama.
  function prepareTarget(folderRaw) {
    const folder = validateFolder(folderRaw);
    const abs = files.resolveSafe(folder);
    if (abs === files.root) throw httpError(400, 'Nama folder tidak valid');
    // Subtree rahasia bersarang (temuan 26): tujuan yang berada di
    // dalam / memuat config/data rahasia atau .ssh (termasuk lewat
    // symlink yang sudah ada) ditolak, bukan hanya segmen pertama.
    if ((files.isSecretPath && files.isSecretPath(abs))
      || (files.isInProtectedSubtree && files.isInProtectedSubtree(abs))) {
      throw httpError(403, 'Folder tujuan berada di area rahasia KeiNode — pilih folder lain');
    }
    if (fs.existsSync(abs)) {
      const st = fs.statSync(abs);
      if (!st.isDirectory()) throw httpError(409, 'Sudah ada berkas dengan nama itu — pilih nama folder lain');
      if (fs.readdirSync(abs).length > 0) throw httpError(409, 'Folder sudah berisi — pilih nama folder lain agar tidak tertimpa');
      return { folder, abs, existed: true };
    }
    return { folder, abs, existed: false };
  }

  function resultFor(folder, abs, extra = {}) {
    const suggestion = suggestStart(abs);
    return {
      ok: true,
      path: folder,
      name: path.basename(folder),
      kind: suggestion.kind,
      command: suggestion.command,
      installCommand: suggestion.installCommand,
      env: suggestion.kind === 'server' && suggestion.command ? { PORT: '3000' } : {},
      ...extra,
    };
  }

  // Nama host di-resolve dan SEMUA hasilnya wajib IP publik sebelum
  // git dijalankan (temuan 21). Sisa risiko yang jujur: git me-resolve
  // ulang saat koneksi, jadi DNS yang berganti di antara pemeriksaan
  // dan clone (rebinding) tidak dapat dipin dari sini tanpa proxy —
  // pemeriksaan ini menutup host yang memang menunjuk lokal/privat.
  async function assertCloneHostPublic(cleanUrl) {
    const host = new URL(cleanUrl).hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) return; // sudah diklasifikasi di validateCloneUrl
    let addresses;
    try { addresses = await dns.promises.lookup(host, { all: true }); }
    catch { throw httpError(400, 'Host repositori tidak dapat di-resolve — periksa URL dan jaringan'); }
    if (!addresses.length || addresses.some((a) => classifyIp(a.address) !== 'public')) {
      throw httpError(400, 'Host repositori ter-resolve ke alamat lokal/privat — hanya repositori publik https yang diterima');
    }
  }

  async function clone({ url, folder, branch } = {}) {
    const cleanUrl = validateCloneUrl(url);
    await assertCloneHostPublic(cleanUrl);
    const cleanBranch = validateBranch(branch);
    const target = prepareTarget(folder);
    fs.mkdirSync(path.dirname(target.abs), { recursive: true });
    const args = ['--no-pager', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
      '-c', 'credential.helper=', 'clone', '--depth', '1'];
    if (cleanBranch) args.push('--branch', cleanBranch);
    args.push('--', cleanUrl, target.abs);
    return new Promise((resolve, reject) => {
      execFile(resolveBinary('git'), args, {
        timeout: CLONE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: '',
          SSH_ASKPASS: '',
          GIT_SSH_COMMAND: 'ssh -oBatchMode=yes',
          LC_ALL: 'C',
        },
      }, (err, stdout, stderr) => {
        const output = String(stderr || stdout || '').trim();
        const tail = output.length > 2000 ? output.slice(-2000) : output;
        if (err) {
          // Bersihkan sisa clone gagal supaya nama folder bisa dipakai lagi.
          try { rmrfSync(target.abs, { recursive: true, force: true }); } catch { /* abaikan */ }
          if (err.code === 'ENOENT') return reject(httpError(400, 'Git tidak terpasang di Termux (pkg install git)'));
          const msg = err.killed
            ? 'Clone kehabisan waktu — periksa jaringan lalu coba lagi'
            : 'Clone gagal — periksa URL, branch, dan jaringan (hanya repositori publik https)';
          const e = httpError(400, msg);
          e.detail = tail;
          return reject(e);
        }
        resolve(resultFor(target.folder, target.abs, { output: tail || 'Clone selesai.' }));
      });
    });
  }

  function createTemplate({ kind, folder } = {}) {
    const tpl = TEMPLATES[kind];
    if (!tpl) throw httpError(400, 'Template tidak ditemukan');
    const target = prepareTarget(folder);
    fs.mkdirSync(target.abs, { recursive: true });
    const written = [];
    try {
      for (const [name, content] of Object.entries(tpl.files(target.folder))) {
        fs.writeFileSync(path.join(target.abs, name), content, { flag: 'wx' });
        written.push(name);
      }
    } catch (e) {
      for (const name of written) { try { fs.unlinkSync(path.join(target.abs, name)); } catch { /* abaikan */ } }
      if (!target.existed) { try { fs.rmdirSync(target.abs); } catch { /* abaikan */ } }
      throw e;
    }
    return {
      ok: true,
      path: target.folder,
      name: path.basename(target.folder),
      kind: kind === 'static' ? 'static' : 'server',
      command: tpl.command,
      installCommand: null,
      env: tpl.env,
      files: written,
    };
  }

  return {
    clone,
    createTemplate,
    templates: () => Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name })),
    _validateCloneUrl: validateCloneUrl,
    _validateBranch: validateBranch,
    _validateFolder: validateFolder,
    _assertCloneHostPublic: assertCloneHostPublic,
    _suggestStart: suggestStart,
  };
}
module.exports = { createStarter, validateCloneUrl, validateBranch, validateFolder, suggestStart, TEMPLATES };
