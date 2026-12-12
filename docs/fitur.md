# Fitur

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

Daftar fitur KeiNode per kelompok beserta batas jujur tiap fitur.

## Dashboard

CPU, RAM, disk, baterai, jaringan, dan info perangkat langsung; grafik riwayat 1 jam terakhir (sparkline; sampel disimpan 24 jam); Aksi Cepat (Jalankan ulang KeiNode, Wake Lock, Mode LAN); Papan Tempel catatan.

## Berkas dan Editor

- Jelajah berkas terkurung dengan pengecekan `realpath` — serangan `../` dan symlink yang menunjuk keluar folder utama ditolak, dan subpohon `config/` + `data/` milik KeiNode tertutup total.
- **Editor kode**: nomor baris, sorotan sintaks tulisan tangan (JavaScript/TypeScript, JSON, HTML, CSS, Python, Bash, YAML, Markdown, env), cari/ganti, bungkus baris, ukuran font, layar penuh sungguhan, berkas baru eksklusif, dan deteksi konflik simpan.
- **Pratinjau**: HTML terisolasi di iframe sandbox, Markdown aman (HTML mentah di-escape, URL disaring), gambar dan PDF lewat endpoint inline terkurung.
- Unggah multi-berkas dengan progres dan konfirmasi timpa, unduh ZIP, ekstrak ZIP/TAR.GZ anti-traversal, kompres ZIP, pencarian nama dan isi berkas, tong sampah dengan pulihkan dan retensi 30 hari, galeri foto, dan Git mini (status, Fetch, Pull fast-forward saja).
- **Link berbagi** per berkas (`/s/<token>`) dengan masa berlaku, batas unduh, dan pencabutan kapan pun.

## Terminal

xterm.js sungguhan di atas PTY dengan resize asli, tab maksimal 5 sesi, dan sesi tanpa batas waktu. Bar tombol mobile satu rel yang bisa digeser menyamping (Esc, Tab, Ctrl/Alt sticky, panah, Home/End/PgUp/PgDn, simbol, Salin/Tempel, layar penuh), cubit dua jari untuk mengubah ukuran font (rentang 5–20, sama dengan tombol A−/A+), banner ASCII hijau, dan prompt `user@keinode ❯`.

**Catatan:** **Batasan jujur terminal:** shell diutamakan berjalan di PTY (perintah `script`); tanpa itu fallback pipe non-PTY (aplikasi full-screen tidak dijamin tampil benar dan resize tidak berpengaruh). Shell web sengaja bersih (`bash --norc`) — konfigurasi shell pribadi pemilik tidak dimuat dan tidak diubah. Terminal memberi akses shell penuh ke siapa pun yang masuk; jangan buka KeiNode ke jaringan yang tidak dipercaya.

## Panel Server

Panel ala Pterodactyl untuk program apa pun: daftar, Start/Stop/Restart (SIGTERM lalu SIGKILL grup proses), statistik CPU/RAM langsung per server dengan sparkline, konsol log langsung dengan kirim perintah ke stdin, backup tersimpan per server dengan pemulihan, Edit Server, variabel lingkungan per server (nilai tidak pernah ditampilkan API), Perintah Pasang sekali-jalan, pemilih folder kerja, pembuat perintah dari saran preset dan `package.json`, pemakaian penyimpanan per server, buat proyek dari Git clone https atau template awal (Node/Python/Go/statis), batas RAM lunak yang jujur (pantau dan insiden/restart — bukan cgroups), Autostart, watchdog dengan jeda bertahap dan catatan insiden, Jadwal Tugas, dan cek kesehatan HTTP berkala.

## Hosting

cPanel mini untuk situs statis: buat situs dari folder di dalam folder utama Berkas (di luar `config/`, `data/`, dan `.ssh`), tiap situs berjalan sebagai server sendiri di port 8100–8199, dikelola Start/Stop/Autostart/Hapus ala cPanel. Menghapus situs tidak ikut menghapus foldernya. Hosting PHP **tidak** termasuk — PHP hanya tersedia sebagai runtime (lihat Aplikasi).

## Aplikasi, Runtime, dan Database

- **Runtime** Node.js, PHP, Python, dan Go: deteksi versi serta pasang/perbarui lewat paket Termux dengan log langsung; satu versi per runtime.
- **Database** MariaDB dan PostgreSQL: pasang, siapkan data, Start/Stop loopback saja, buat/hapus database dan pengguna dengan password sekali-tampil dan URL koneksi. SQLite: daftar dan buat berkas, lihat tabel.
- **Katalog aplikasi** (`apps/catalog.json`, kind: detected/managed/installable): Filebrowser sekali ketuk dengan unduhan terverifikasi checksum, Syncthing sekali ketuk lewat paket Termux, Nextcloud pemasangan terpandu 3 tahap dengan unduhan terverifikasi checksum, Server Berkas (Python) terkelola, dan 9Router yang hanya dipantau.

## Tunnel dan Proxy

Cloudflare Tunnel yang sepenuhnya manual — tidak pernah menyala sendiri:

- **Quick Tunnel** dengan URL acak per sesi.
- **Mode token** dengan hostname domain sendiri dan **rute hostname publik** (ingress dan DNS lewat API terbatas; port database, panel, dan proxy diblokir dari rute publik; ada Tes Rute lokal dan publik).
- **Reverse proxy hostname lokal** satu port (bawaan 8090, bind loopback; LAN opt-in) — nama `.localhost` langsung bisa dibuka di HP ini tanpa DNS, lengkap dengan tombol Tes per pemetaan.
- Log tunnel langsung dengan token tersensor.

## Backup, Log, dan Pengaturan

Backup ZIP lengkap (config, data, dan dump SQL database yang berjalan) sekali ketuk, pemulihan dengan cadangan sebelumnya, dan jadwal otomatis harian/mingguan dengan retensi 7. Penampil log Server/Tunnel/Insiden dengan rotasi berkas log. Pengaturan mencakup akun dan ganti password, sesi aktif, verifikasi dua langkah TOTP, Mode LAN, kesehatan dan notifikasi Termux, manajer SSH server, periksa pembaruan, catatan versi terbundel, dan ekspor diagnostik tersensor.

## Antarmuka

Neobrutalism (krem, border tinta, bayangan keras, kuning `#FFC900` dan pink `#FF90E8`), dock melayang 5 pill dengan sheet Lainnya dan drawer hamburger, tombol Panduan ikon `?` per fitur dengan dialog spesifik, view Bantuan dengan pencarian dan Pemecahan Masalah, mode gelap, dan ikon Font Awesome lokal — tanpa CDN, tetap jalan offline.
