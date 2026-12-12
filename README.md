<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="public/logo.svg">
  <img src="public/logo.svg" alt="KeiNode" width="280">
</picture>

### Mini-server pribadi di HP Android.

Panel self-hosted yang berjalan di Termux, dibuka dari browser.
Tanpa root, tanpa sewa server, tanpa dependensi.

[![versi](https://img.shields.io/badge/versi-0.27.6-FFC900?style=flat-square)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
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

Panel mini-server untuk Termux sebenarnya sudah ada, tapi yang pernah
diperiksa backend-nya disamarkan dan tidak bisa diaudit. Untuk panel yang
bisa menjalankan perintah di HP sendiri, itu tidak bisa diterima.
KeiNode adalah jawabannya.

## Fitur

- **Dashboard** — CPU, RAM, penyimpanan, baterai, dan jaringan secara langsung.
- **Berkas & Editor** — pengelola berkas terkurung, editor kode, pratinjau HTML/Markdown.
- **Terminal** — xterm.js di atas PTY, multi-tab, cubit untuk zoom font.
- **Panel Server** — jalankan program apa pun: konsol, backup, autostart, watchdog.
- **Hosting** — situs statis per folder, port otomatis. Hosting PHP sengaja tidak dibuat.
- **Aplikasi** — Filebrowser, Syncthing, Nextcloud, runtime, dan database MariaDB/PostgreSQL/SQLite.
- **Tunnel & Proxy** — Cloudflare Tunnel manual, reverse proxy `*.localhost`.
- **Backup** — ZIP lengkap sekali ketuk, jadwal otomatis, pemulihan aman.

Detail dan batas jujur tiap fitur: [docs/fitur.md](docs/fitur.md)

## Mulai Cepat

Butuh aplikasi [Termux](https://termux.dev). Tidak perlu root.

```bash
pkg install -y git nodejs
git clone https://github.com/keika-sy/keinode.git keinode
cd keinode && chmod +x install.sh start.sh keinode
./install.sh && ./keinode start
```

Buka `http://127.0.0.1:8080` di browser HP, lalu buat akun pertamamu.
Buat akun itu **sebelum** menyalakan Mode LAN atau tunnel.

```bash
./keinode status   # pastikan hidup
./keinode logs     # log server
./keinode stop     # berhenti
```

Autostart setelah reboot dan opsi lainnya:
[docs/mulai-cepat.md](docs/mulai-cepat.md)

## Akses

Bawaannya panel hanya bisa dibuka dari HP ini di `127.0.0.1:8080`.
Mode LAN membuka ke WiFi yang sama, Cloudflare Tunnel ke internet.
Keduanya selalu keputusan sadar pemilik, tidak pernah menyala sendiri.

## Keamanan

Password disimpan sebagai hash scrypt, sesi cookie HttpOnly yang bisa
dicabut per perangkat, verifikasi dua langkah TOTP, dan penguncian masuk
setelah kegagalan berurutan. Folder `config/` dan `data/` tertutup total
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

<sub>KeiNode v0.27.6 · 577 pemeriksaan smoke test lolos · rilis publik pertama. Filebrowser sudah terbukti di perangkat nyata;
Syncthing dan Nextcloud belum dibuktikan ujung-ke-ujung.</sub>

## Pengembangan

```bash
npm test
```

577 pemeriksaan smoke test, semuanya harus lolos.

## Kontribusi

Laporan bug dan usulan fitur lewat issue di repo. Konvensi project:
nol dependensi, kode terbaca, label jujur soal batas.
Lihat [docs/pengembangan.md](docs/pengembangan.md).

## Lisensi

MIT — lihat [LICENSE](LICENSE).
