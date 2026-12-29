<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="public/logo.svg">
  <img src="public/logo.svg" alt="KeiNode" width="280">
</picture>

### Mini-server pribadi di HP Android.

Panel self-hosted yang berjalan di Termux, dibuka dari browser.
Tanpa root, tanpa sewa server, tanpa dependensi.

[![versi](https://img.shields.io/badge/versi-0.47.1-FFC900?style=flat-square)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A513-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![lisensi](https://img.shields.io/badge/lisensi-MIT-blue?style=flat-square)](LICENSE)

[Demo](https://keika-sy.github.io/keinode/) · [Fitur](#fitur) · [Mulai Cepat](#mulai-cepat) · [Akses](#akses) ·
[Keamanan](#keamanan) · [Dokumentasi](#dokumentasi)

<img src="docs/assets/dashboard.png" alt="Dashboard KeiNode: status perangkat, jaringan, CPU, RAM, penyimpanan, dan baterai" width="340">

<sub>Dashboard KeiNode, data demo · <a href="https://keika-sy.github.io/keinode/">coba demo langsung</a> ·
<a href="docs/assets/dashboard-desktop.png">tampilan desktop</a></sub>

</div>

---

KeiNode ditulis dari nol hanya dengan modul bawaan Node.js. Tidak ada
`node_modules`, tidak ada backend yang disamarkan, tidak ada akun bawaan.
Setiap berkas di repo ini bisa dibaca dan diperiksa pemiliknya sendiri.
Satu pembedaan jujur: "modul bawaan" itu soal backend Node.js — frontend
memakai aset pihak ketiga yang ter-vendor lokal di `public/vendor/`
(xterm.js + FitAddon, MIT) dan `public/vendor/fonts/` (Archivo + Space
Grotesk, SIL OFL), plus ikon Font Awesome yang terbenam di
`public/fa-icons.js`. Semuanya berkas lokal terbaca di repo ini, bukan
unduhan CDN saat panel dibuka, dan tidak satu pun menjadi dependensi
runtime backend.

Panel mini-server untuk Termux sebenarnya sudah ada, tapi yang pernah
diperiksa backend-nya disamarkan dan tidak bisa diaudit. Untuk panel yang
bisa menjalankan perintah di HP sendiri, itu tidak bisa diterima.
KeiNode adalah jawabannya.

## Fitur

- **Tema** — delapan pilihan: Klasik Terang, Klasik Gelap, Kaca, Windows 11 Fluent, Windows 7 Aero, Windows XP Luna, Windows 95 Retro, dan macOS (CSS orisinal tanpa aset/logo Microsoft/Apple). Kaca/Windows 11/Windows 7/macOS berbagi preset gradasi/wallpaper sendiri, terminal/editor tembus pandang; XP/95 berlatar tetap khas eranya. Halaman masuk berlogo/jam/status dengan wallpaper opt-in.
- **Dashboard** — grid widget yang bisa diatur (Pengaturan → Atur Widget Dashboard: seret urutan, sembunyikan, ukuran kecil/lebar, tambah Proses Berjalan/Server Online/Catatan Cepat/Pintasan Aksi/Speedtest Terakhir/Jadwal; susunan tersimpan per perangkat), CPU, RAM, penyimpanan, baterai, dan jaringan secara langsung, plus speed test ping/unduh/unggah ke Cloudflare dengan riwayat grafik dan jadwal otomatis (sekitar 15 MB kuota per jalan, bawaan mati). Widget CPU/RAM memuat sparkline tren ±2 menit + Maks dan rentang jujur; badge ONLINE/OFFLINE/JEDA + Jeda Live menghentikan polling Dashboard.
- **Berkas & Editor** — pengelola berkas terkurung dua root (Home Termux / Penyimpanan `/sdcard`), unggah drag-and-drop, editor kode, pratinjau HTML/Markdown, galeri foto/video/audio per folder hasil pindai.
- **Terminal** — xterm.js di atas PTY, multi-tab, cubit untuk zoom font.
- **Panel Server** — jalankan program apa pun: konsol, backup, autostart, watchdog.
- **Hosting** — situs statis per folder, port otomatis, deploy ZIP drag-and-drop satu langkah (deploy ulang aman: validasi sebelum tukar, cadangan sampai tercatat). Hosting PHP sengaja tidak dibuat.
- **Aplikasi** — Filebrowser, Syncthing, Nextcloud, runtime, database MariaDB/PostgreSQL/SQLite, dan konsol query SQL hanya-baca sebagai bawaan.
- **WebDAV** — bagikan satu folder terkurung ke klien WebDAV dengan kredensial terpisah, hanya-baca sebagai bawaan, loopback dan LAN opt-in.
- **Tunnel & Proxy** — Cloudflare Tunnel manual, tunnel Pinggy gratis ±60 menit (TCP untuk SSH, HTTP untuk panel), reverse proxy `*.localhost`.
- **Backup** — ZIP lengkap sekali ketuk, jadwal otomatis, pemulihan aman.
- **Multi-Pengguna** — pengguna terbatas dengan izin per fitur (Dashboard, Berkas baca/tulis, Panel Server lihat/kendali); Pengaturan, Terminal, token, dan backup selalu khusus pemilik.
- **Link Berbagi + QR** — halaman unduh publik per berkas dengan masa berlaku/kuota, kode QR dibuat lokal.
- **Plugin** — folder-drop di `data/plugins/` dengan manifest + izin API resmi (kartu/menu/rute/log/notifikasi), mati sebagai bawaan dan khusus pemilik. Bukan sandbox: kode plugin berjalan dengan hak panel itu sendiri.
- **Token API, Webhook & Telegram** — token Bearer scope `read`/`control` untuk `/api/v1/`, webhook HMAC saat proses berhenti/sehat/backup selesai, peringatan Telegram (proses berhenti, baterai rendah, penyimpanan penuh) dengan ambang dan cooldown.

Detail dan batas jujur tiap fitur: [docs/fitur.md](docs/fitur.md)

## Mulai Cepat

Butuh aplikasi [Termux](https://termux.dev) dan Node.js >= 13. Tidak perlu root.
Termux lama di Android lama yang mentok di Node v13 tetap didukung; di bawah
13 installer berhenti dengan pesan jelas. Catatan jujur: Node 13 sudah
end-of-life sejak 2020 dan tidak menerima patch keamanan — bila perangkatmu
bisa memakai Node lebih baru, itu pilihan yang lebih aman.

```bash
pkg install -y git nodejs
git clone https://github.com/keika-sy/keinode.git keinode
cd keinode && chmod +x install.sh start.sh keinode
./install.sh && keinode start
```

`install.sh` memasang symlink `$PREFIX/bin/keinode`, jadi perintah
`keinode` jalan dari folder mana pun — tidak perlu `cd ~/keinode` dulu.
Melepasnya cukup `rm $PREFIX/bin/keinode`.

Buka `http://127.0.0.1:8080` di browser HP, lalu buat akun pertamamu.
Buat akun itu **sebelum** menyalakan Mode LAN atau tunnel.

```bash
keinode          # menu interaktif (panah/j-k, Enter, q)
keinode status   # panel + CPU/RAM/baterai/proses
keinode doctor   # cek Node, port, izin, boot, baterai
keinode restart  # berhenti, tunggu, nyala lagi
keinode logs -f  # ikuti log langsung berwarna
keinode stop     # berhenti
```

Autostart setelah reboot dan opsi lainnya:
[docs/mulai-cepat.md](docs/mulai-cepat.md)

## Akses

Bawaannya panel hanya bisa dibuka dari HP ini di `127.0.0.1:8080`.
Mode LAN membuka ke WiFi yang sama, Cloudflare Tunnel dan Pinggy ke internet.
Keduanya selalu keputusan sadar pemilik, tidak pernah menyala sendiri.

## Keamanan

Password pemilik dan pengguna terbatas disimpan sebagai hash scrypt,
sesi cookie HttpOnly yang bisa dicabut per perangkat, verifikasi dua
langkah TOTP khusus pemilik, penguncian masuk setelah kegagalan
berurutan untuk semua akun, dan izin pengguna terbatas ditegakkan di
server dengan default-deny. Token API hanya disimpan sebagai hash dan
tampil sekali; secret webhook, token bot Telegram, dan hash password
WebDAV tersimpan mode `0600` dan tidak pernah dikembalikan API. Folder `config/` dan `data/` tertutup total
dari pengelola berkas. Model lengkapnya: [docs/keamanan.md](docs/keamanan.md)

## Dokumentasi

| | |
|---|---|
| [Fitur](docs/fitur.md) | Fitur per kelompok dan batasnya |
| [Mulai Cepat](docs/mulai-cepat.md) | Pemasangan, autostart, jalur akses |
| [Arsitektur](docs/arsitektur.md) | Diagram dan struktur project |
| [Keamanan](docs/keamanan.md) | Model keamanan |
| [Pengembangan](docs/pengembangan.md) | Tes dan konvensi |
| [Roadmap](docs/roadmap.md) | Berikutnya, dan yang tidak dibuat |
| [Changelog](CHANGELOG.md) | Riwayat versi |

---

<sub>KeiNode v0.47.1 · 836 pemeriksaan smoke test lolos · rilis publik. Filebrowser sudah terbukti di perangkat nyata;
Syncthing dan Nextcloud belum dibuktikan ujung-ke-ujung.</sub>

## Pengembangan

```bash
npm test
```

836 pemeriksaan smoke test, semuanya harus lolos.

## Kontribusi

Laporan bug dan usulan fitur lewat issue di repo. Konvensi project:
nol dependensi, kode terbaca, label jujur soal batas.
Lihat [docs/pengembangan.md](docs/pengembangan.md).

## Lisensi

MIT — lihat [LICENSE](LICENSE).
