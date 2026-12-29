# Arsitektur

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

```mermaid
flowchart LR
    B["Browser<br/>HP / perangkat lain"] -->|"HTTP + WebSocket"| S["KeiNode — server.js<br/>127.0.0.1:8080"]
    S --> P["Panel Server<br/>server terkelola"]
    S --> H["Hosting<br/>server statis per situs"]
    S --> A["Aplikasi terpasang<br/>Filebrowser · Syncthing · Nextcloud"]
    S --> F["Pengelola Berkas<br/>terkurung realpath"]
    S --> T["Terminal<br/>PTY via WebSocket"]
    S --> D["Database<br/>MariaDB · PostgreSQL · SQLite"]
    S --> TN["Tunnel manual<br/>Cloudflare · Pinggy ±60 mnt"]
    S --> PX["Reverse proxy lokal<br/>hostname → port"]
    S --> WD["WebDAV<br/>folder terkurung, hanya-baca bawaan"]
```

Satu proses Node.js melayani API, frontend statis, dan WebSocket terminal. Layanan terkelola (server Panel, situs Hosting, aplikasi, database, tunnel, SSH) berjalan sebagai proses anak yang dipantau, dihentikan per grup, dan diadopsi ulang secara terverifikasi sesudah KeiNode dijalankan ulang. Reverse proxy dan WebDAV adalah layanan HTTP terkelola di dalam proses KeiNode sendiri (Start/Stop dari panel, enabled persisten, berhenti bersama KeiNode).

## Struktur Project

```
keinode/
  server.js            titik masuk, routing HTTP + API + WebSocket
  keinode              CLI start/stop/restart/status/doctor/logs + menu TUI (lib/cli.js)
  install.sh           pemasangan Termux
  start.sh             jalan di latar depan
  boot/                skrip Termux:Boot untuk autostart setelah reboot
  apps/catalog.json    katalog aplikasi (kind: detected/managed/installable)
  lib/
    auth.js            akun pemilik + pengguna terbatas, sesi, lockout, TOTP
    permissions.js     peta rute -> izin pengguna terbatas (default-deny)
    qrcode.js          encoder QR tulisan tangan (mode byte, EC M, v1-10)
    totp.js            TOTP RFC 6238 tulisan tangan
    files.js           Pengelola Berkas terkurung (realpath)
    archive.js         ekstrak ZIP/TAR.GZ aman
    trash.js           tong sampah Berkas (retensi 30 hari)
    shares.js          link berbagi publik per berkas
    gallery.js         galeri foto/video/audio per folder hasil pindai penyimpanan bersama (storage/shared)
    git.js             Git mini (status/fetch/pull --ff-only)
    terminal.js        WebSocket dari nol + jembatan shell (PTY/pipe)
    processes.js       Panel Server: proses, konsol, watchdog, insiden
    serverbackups.js   backup folder per server
    starter.js         proyek dari Git clone + template starter
    sites.js           manajer situs Hosting
    site-server.js     server statis per situs
    apps.js            katalog aplikasi: deteksi dan kelola
    installer.js       pemasangan aplikasi katalog
    runtime.js         deteksi/pasang runtime bahasa
    databases.js       manajer MariaDB/PostgreSQL/SQLite + konsol query
    webdav.js          server WebDAV terkelola (jail, Basic auth, lockout)
    tunnel.js          pengelola cloudflared (manual)
    pinggy.js          tunnel Pinggy gratis ±60 menit lewat ssh (TCP/HTTP)
    wallpaper.js       wallpaper Tema Kaca (magic bytes, maks 5 MB, di data/)
    cfroutes.js        rute hostname Cloudflare (ingress + DNS)
    proxy.js           reverse proxy hostname lokal
    ssh.js             manajer SSH server + authorized_keys
    health.js          cek kesehatan HTTP berkala
    notify.js          notifikasi Termux (anti-duplikat, ID stabil)
    apitokens.js       token API Bearer /api/v1 (hash saja, scope read/control)
    alerts.js          webhook HMAC anti-SSRF + peringatan Telegram (ambang/cooldown)
    backup.js          Backup Lengkap ZIP + pemulihan + jadwal
    diagnostics.js     bundel diagnostik tersensor rahasia
    updates.js         periksa pembaruan GitHub Releases
    changelog.js       catatan versi terbundel
    logrotate.js       rotasi berkas log
    history.js         riwayat metrik dashboard
    speedtest.js       speed test Cloudflare terplafon + riwayat/jadwal
    plugins.js         plugin folder-drop data/plugins (bukan sandbox)
    notes.js           Papan Tempel
    scheduler.js       Jadwal Tugas
    settings.js        pengaturan server (Mode LAN, SSH, dan lain-lain)
    status.js          status sistem + baterai Termux
    ports.js           tabel port cadangan antar-manajer
    zip.js             penulis ZIP metode STORE dari nol
    zipread.js         pembaca ZIP anti zip-slip/zip-bomb
    compat.js          shim kompatibilitas Node 13 (httpFetch, rmrf, salin pohon, temp O_EXCL)
    node-version.js    penjaga versi Node >= 13 (sintaks lama, pesan jelas di bawah 13)
  public/              frontend terbaca (index.html, style.css, app.js)
    fa-icons.js        ikon Font Awesome Free terbenam lokal
    vendor/            xterm.js + FitAddon ter-vendor lokal (MIT, atribusi di berkas)
      fonts/           Archivo + Space Grotesk woff2 subset latin (SIL OFL 1.1, tanpa CDN)
    logo.svg           logo resmi K-Node (+ varian gelap, favicon, ikon PWA)
  config/              auth.json, settings.json, tunnel.json, api-tokens.json, alerts.json, webdav.json (gitignored, tertutup dari Berkas)
  examples/plugins/    sumber plugin contoh hello (disemai mati ke data/plugins)
  data/                data runtime, backup, database, log, plugins/ (gitignored, tertutup dari Berkas)
  docs/                dokumentasi per topik, riset installer, laporan audit
  test/smoke.js        smoke test otomatis (nol dependensi)
```

- **Riwayat + aset (v0.47.1)**: `/api/history?since=<ms>` memotong titik di server (Dashboard 1 jam terakhir; tanpa parameter semua titik seperti sebelumnya). CPU% memakai cache singkat + single-flight. `index.html`, xterm, fa-icons, dan font ikut gzip+ETag (index tetap `no-cache` dengan 304 sah; font hanya di-gzip bila lebih kecil).
