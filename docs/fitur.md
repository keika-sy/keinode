# Fitur

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

Daftar fitur KeiNode per kelompok beserta batas jujur tiap fitur.

## Dashboard

**Custom widget**: bagian atas Dashboard adalah grid widget yang bisa diatur di semua tema. Bawaan: jam dan sapaan (lebar penuh), gauge CPU/RAM/Penyimpanan/Baterai, Jaringan, Uptime, Suhu baterai, Beban CPU. Bisa ditambah: Proses Berjalan dan Server Online (izin lihat Panel Server), Catatan Cepat, Speedtest Terakhir, dan Jadwal (khusus pemilik), serta Pintasan Aksi (hanya view yang boleh dibuka akun). Mode edit lewat tombol **Atur Widget Dashboard** di Pengaturan: seret urutan dengan jari/mouse atau tombol panah naik/turun, sembunyikan, ukuran kecil/lebar penuh, panel **Tambah Widget**, dan **Reset Bawaan**. Layout tersimpan per perangkat di localStorage browser (menghapus data situs mengembalikannya ke bawaan), atau ikut akun bila **Sinkronkan tampilan ke akun** dinyalakan dan datanya berasal dari muatan API fitur lain — widget tidak menambah polling.

CPU, RAM, disk, baterai, jaringan, dan info perangkat langsung; grafik riwayat 1 jam terakhir (sparkline; sampel disimpan 24 jam); Aksi Cepat (Jalankan ulang KeiNode, Wake Lock, Mode LAN); Papan Tempel catatan.

**Speed Test Jaringan** (khusus pemilik): ping (median 5 permintaan kosong), unduh 10 MB, dan unggah 5 MB ke endpoint tetap `speed.cloudflare.com/__down` + `/__up`, dengan plafon byte, timeout per fase, dan penolakan jalan bersamaan. Hasil dan kegagalan dicatat apa adanya di `data/speedtest.json` (maksimal 100 entri) dengan grafik unduh/unggah dan daftar riwayat. Jadwal otomatis mati/6/12/24 jam, bawaan mati. Batas jujur: satu jalan memakai sekitar 15 MB kuota data sungguhan (jadwal 6 jam ≈ 60 MB/hari) dan hasilnya kecepatan jalur HP ke Cloudflare, bukan kecepatan WiFi lokal. Pengguna terbatas tidak dapat melihat, menjalankan, atau mengubah jadwalnya.

## Berkas dan Editor

- Dua root terpisah dengan jail masing-masing: **Home Termux** dan **Penyimpanan** (`storage/shared` = `/sdcard`, perlu `termux-setup-storage` sekali; belum disiapkan/izin ditolak dinyatakan jujur). Semua operasi Berkas mengikuti root terpilih dan tidak bisa menyeberang antar-root; pengguna terbatas hanya memakai root Penyimpanan bila punya izin berkas dan berkas titik sensitif tetap tertutup untuk mereka.
- Jelajah berkas terkurung dengan pengecekan `realpath` — serangan `../` dan symlink yang menunjuk keluar folder utama ditolak, dan subpohon `config/` + `data/` milik KeiNode tertutup total.
- **Editor kode**: nomor baris, sorotan sintaks tulisan tangan (JavaScript/TypeScript, JSON, HTML, CSS, Python, Bash, YAML, Markdown, env), cari/ganti, bungkus baris, ukuran font, layar penuh sungguhan, berkas baru eksklusif, dan deteksi konflik simpan.
- **Pratinjau**: HTML terisolasi di iframe sandbox, Markdown aman (HTML mentah di-escape, URL disaring), gambar dan PDF lewat endpoint inline terkurung.
- Unggah multi-berkas dengan progres dan konfirmasi timpa, unduh ZIP, ekstrak ZIP/TAR.GZ anti-traversal, kompres ZIP, pencarian nama dan isi berkas, tong sampah dengan pulihkan dan retensi 30 hari, galeri foto/video/audio per folder hasil pindai penyimpanan bersama (60 per halaman), dan Git mini (status, Fetch, Pull fast-forward saja).
- **Link berbagi** per berkas (`/s/<token>`) dengan masa berlaku, batas unduh, dan pencabutan kapan pun. Pembuka link melihat halaman unduh berisi nama berkas, ukuran, masa berlaku, dan sisa kuota (tanpa path/info server lain); kuota baru terpakai saat tombol Unduh (`/s/<token>/download`) diketuk. Kode QR link dibuat lokal di KeiNode (encoder tulisan tangan mode byte, tanpa layanan luar) dari alamat panel yang sedang dipakai pemilik — buka panel lewat alamat LAN/tunnel agar QR-nya berguna untuk perangkat lain.

## Multi-Pengguna

Akun pertama adalah **pemilik** (akses penuh). Pemilik dapat menambah maksimal 20 **pengguna terbatas** di Pengaturan dengan centang izin: lihat Dashboard, baca berkas, tulis berkas (termasuk baca), lihat Panel Server, Start/Stop/Restart server (termasuk lihat). Menu terlarang disembunyikan dan server menolak permintaan di luar izin (default-deny, termasuk rute yang belum dikenal). Pengaturan, Terminal, token API, backup, WebDAV, SSH, tunnel, hosting, aplikasi, database, log, jadwal, galeri, Papan Tempel, konsol stdin, definisi server, dan membuat link berbagi selalu khusus pemilik. Daftar server untuk pengguna terbatas tanpa perintah/folder/variabel lingkungan. Mengubah izin/password atau menghapus pengguna langsung memutuskan sesinya. TOTP hanya untuk pemilik; kunci percobaan masuk berlaku untuk semua akun. Password semua akun hash scrypt di `config/auth.json` mode `0600`; berkas lama tanpa pengguna terbatas valid apa adanya.

## Terminal

xterm.js sungguhan di atas PTY dengan resize asli, tab maksimal 5 sesi, dan sesi tanpa batas waktu. Bar tombol mobile satu rel yang bisa digeser menyamping (Esc, Tab, Ctrl/Alt sticky, panah, Home/End/PgUp/PgDn, simbol, Salin/Tempel, layar penuh), cubit dua jari untuk mengubah ukuran font (rentang 5–20, sama dengan tombol A−/A+), banner ASCII hijau, dan prompt `user@keinode ❯`.

**Catatan:** **Batasan jujur terminal:** shell diutamakan berjalan di PTY (perintah `script`); tanpa itu fallback pipe non-PTY (aplikasi full-screen tidak dijamin tampil benar dan resize tidak berpengaruh). Shell web sengaja bersih (`bash --norc`) — konfigurasi shell pribadi pemilik tidak dimuat dan tidak diubah. Terminal memberi akses shell penuh dan khusus akun pemilik (pengguna terbatas ditolak); jangan buka KeiNode ke jaringan yang tidak dipercaya.

## Panel Server

Panel ala Pterodactyl untuk program apa pun: daftar, Start/Stop/Restart (SIGTERM lalu SIGKILL grup proses), statistik CPU/RAM langsung per server dengan sparkline, konsol log langsung dengan kirim perintah ke stdin, backup tersimpan per server dengan pemulihan, Edit Server, variabel lingkungan per server (nilai tidak pernah ditampilkan API), Perintah Pasang sekali-jalan, pemilih folder kerja, pembuat perintah dari saran preset dan `package.json`, pemakaian penyimpanan per server, buat proyek dari Git clone https atau template awal (Node/Python/Go/statis), batas RAM lunak yang jujur (pantau dan insiden/restart — bukan cgroups), Autostart, watchdog dengan jeda bertahap dan catatan insiden, Jadwal Tugas, dan cek kesehatan HTTP berkala.

## Hosting

cPanel mini untuk situs statis: buat situs dari folder di dalam folder utama Berkas (di luar `config/`, `data/`, dan `.ssh`), tiap situs berjalan sebagai server sendiri di port 8100–8199, dikelola Start/Stop/Autostart/Hapus ala cPanel. Deploy ZIP satu langkah: tarik & letakkan ZIP berisi `index.html` (akar atau satu folder teratas, maks 50 MB) ke kartu Situs Baru — situs dibuat di `sites/<nama>` dan langsung Start; deploy ulang nama yang sama minta konfirmasi timpa; port/target/symlink divalidasi sebelum folder ditukar dan cadangan lama hanya dihapus sesudah situs tercatat, sehingga kegagalan mengembalikan isi lama. Menghapus situs tidak ikut menghapus foldernya. Hosting PHP **tidak** termasuk — PHP hanya tersedia sebagai runtime (lihat Aplikasi).

## Aplikasi, Runtime, dan Database

- **Runtime** Node.js, PHP, Python, dan Go: deteksi versi serta pasang/perbarui lewat paket Termux dengan log langsung; satu versi per runtime.
- **Database** MariaDB dan PostgreSQL: pasang, siapkan data, Start/Stop loopback saja, buat/hapus database dan pengguna dengan password sekali-tampil dan URL koneksi. SQLite: daftar dan buat berkas, lihat tabel.
- **Konsol Query SQL** di kartu Database: satu pernyataan per jalan untuk MariaDB/PostgreSQL/SQLite, mode hanya-baca bawaan (SELECT/PRAGMA/EXPLAIN), hasil tabel maksimal 200 baris dengan catatan pemotongan, batas waktu 10 detik, error mesin apa adanya. Mode tulis butuh sakelar dibuka + konfirmasi tiap pernyataan; password database tidak pernah diminta/ditampilkan.
- **Katalog aplikasi** (`apps/catalog.json`, kind: detected/managed/installable): Filebrowser sekali ketuk dengan unduhan terverifikasi checksum, Syncthing sekali ketuk lewat paket Termux, Nextcloud pemasangan terpandu 3 tahap dengan unduhan terverifikasi checksum, Server Berkas (Python) terkelola, dan 9Router yang hanya dipantau.

## WebDAV

Server WebDAV terkelola di Pengaturan (port bawaan 8083): folder root dipilih dari dalam jail Berkas, kredensial Basic terpisah dari akun panel (password hanya hash scrypt mode `0600`), hanya-baca sebagai bawaan dengan sakelar baca-tulis, bind loopback dan mode LAN opt-in. Metode PROPFIND/GET/HEAD/PUT/DELETE/MKCOL/MOVE/OPTIONS; unggahan maksimal 2 GiB per berkas. Folder `config/` + `data/` dan symlink yang kabur dari root selalu ditolak. Batas jujur: HTTP polos — di LAN password dan isi berkas tidak terenkripsi; tidak ada penguncian berkas WebDAV (LOCK) dan Depth: infinity ditolak.

## Tunnel dan Proxy

Cloudflare Tunnel yang sepenuhnya manual — tidak pernah menyala sendiri:

- **Quick Tunnel** dengan URL acak per sesi.
- **Mode token** dengan hostname domain sendiri dan **rute hostname publik** (ingress dan DNS lewat API terbatas; port database, panel, dan proxy diblokir dari rute publik; ada Tes Rute lokal dan publik).
- **Reverse proxy hostname lokal** satu port (bawaan 8090, bind loopback; LAN opt-in) — nama `.localhost` langsung bisa dibuka di HP ini tanpa DNS, lengkap dengan tombol Tes per pemetaan.
- Log tunnel langsung dengan token tersensor.
- **Tunnel Pinggy** gratis tanpa akun lewat `ssh` ke `free.pinggy.io` (syarat `pkg install openssh`): mode **TCP** memberi alamat `host:port` untuk layanan non-web seperti SSH Termux (8022), mode **HTTP** memberi URL https untuk panel/situs. Paket gratis hidup **±60 menit** lalu putus (status Kedaluwarsa, tanpa penyambungan otomatis) dan alamat publik **berubah tiap sambungan**; hitung mundur tampil di kartu. Port database 3306/5432 diblokir, preset Panel/SSH tersedia, alamat di-parse dari output ssh sendiri, stop membunuh process group, dan tunnel berhenti bersama KeiNode.

## Backup, Log, dan Pengaturan

Backup ZIP lengkap (config, data, dan dump SQL database yang berjalan) sekali ketuk, pemulihan dengan cadangan sebelumnya, dan jadwal otomatis harian/mingguan dengan retensi 7. Penampil log Server/Tunnel/Insiden dengan rotasi berkas log. Pengaturan mencakup akun dan ganti password, sesi aktif, verifikasi dua langkah TOTP, Mode LAN, kesehatan dan notifikasi Termux, manajer SSH server, periksa pembaruan, catatan versi terbundel, dan ekspor diagnostik tersensor.

## Token API, Webhook, dan Telegram

- **Token API** Bearer untuk `/api/v1/`: scope `read` membaca `GET /api/v1/status` dan `GET /api/v1/processes` (tanpa perintah/cwd/env proses), scope `control` juga boleh `POST /api/v1/processes/<nama>/start|stop|restart`. Token dibuat di Pengaturan, ditampilkan sekali, disimpan hanya sebagai hash SHA-256 di `config/api-tokens.json` (mode `0600`, maksimal 20), scope-nya bisa diubah dan token bisa dicabut kapan pun. Kegagalan autentikasi dibatasi per klien. Berkas, terminal, dan pengaturan tidak pernah bisa disentuh token.
- **Webhook keluar** mengirim POST JSON kejadian `process.down`, `process.up`, dan `backup.done` dengan tanda tangan HMAC-SHA256 atas body mentah di header `X-KeiNode-Signature` (plus `X-KeiNode-Event`/`-Delivery`/`-Timestamp`), lengkap dengan tombol Tes dan hasil pengiriman terakhir. Secret penanda tangan tampil sekali saat dibuat/diganti. Hanya http/https tanpa kredensial di URL; alamat metadata cloud selalu ditolak, alamat lokal/LAN butuh izin eksplisit pemilik, hasil resolusi DNS divalidasi dan koneksi dipin ke alamat tervalidasi, dan redirect tidak diikuti.
- **Peringatan Telegram** lewat bot buatan pemilik sendiri: proses berhenti, baterai rendah, dan penyimpanan hampir penuh, dengan ambang persen, dedupe per kejadian, cooldown pilihan (5 menit–6 jam), dan tombol Tes dengan error jujur (401 token salah, chat tidak ditemukan, 403 diblokir). Token bot + chat ID tersimpan di `config/alerts.json` (mode `0600`) dan tidak pernah dikembalikan API atau ditulis ke log.

## Plugin

Folder-drop di `data/plugins/<id>/`: `manifest.json` (name/version/description/main/permissions) + berkas utama `.js` polos (maksimal 512 KB). Pasang dengan menyalin folder lewat Terminal lalu **Pindai Ulang** di Pengaturan > Plugin — tidak ada unggah ZIP dari panel. API resmi tergerbang izin manifest: `registerCard` (kartu Dashboard, teks di-escape), `registerMenu`, `route` GET/POST di `/api/plugins/<id>/…`, `log`, dan `notify` (maksimal 10/menit). Plugin mati sebagai bawaan, hanya pemilik yang dapat mengaktifkan, dan contoh `hello` (kartu status) disiapkan dalam keadaan mati (sumber di `examples/plugins/hello/`).

**Batas jujur:** plugin **bukan sandbox** — kodenya berjalan di dalam proses KeiNode dengan hak panel itu sendiri, dan izin manifest hanya membatasi API resmi. Aktifkan hanya kode yang sudah dibaca dan dipercaya. Folder plugin sengaja di `data/` (tertutup dari Berkas dan pengguna terbatas) supaya pengguna berizin tulis berkas tidak dapat menanam kode. Manifest rusak, izin asing, `main` traversal, dan symlink ditolak; error muat/kartu/rute terisolasi dan tidak menjatuhkan panel. Menonaktifkan mencabut kartu/menu/rute saat itu juga, tetapi kode yang sudah terlanjur jalan baru benar-benar berhenti sesudah KeiNode dijalankan ulang. Backup Lengkap ikut memuat kode `data/plugins/`.

## Antarmuka

Delapan tema: **Klasik Terang** dan **Klasik Gelap** neobrutalism (krem/gelap hangat, border tinta, bayangan keras, kuning `#FFC900` dan pink `#FF90E8`), **Kaca** (gelap transparan), **Windows 11 Fluent** (akrilik terang), **Windows 7 Aero** (kaca glossy), **Windows XP Luna** (biru-hijau cerah), **Windows 95 Retro** (abu-abu bevel), dan **macOS** (kaca putih + titik lampu + dock) — CSS orisinal tanpa aset/logo Microsoft/Apple, pemilih grid kartu contoh warna di Pengaturan. Kaca/Windows 11/Windows 7/macOS berbagi enam preset gradasi atau wallpaper sendiri (diperkecil di perangkat, maksimal 5 MB, JPEG/PNG/WebP), slider kegelapan latar/opasitas kartu (5–95%)/kekuatan blur kartu (0–30px) + blur wallpaper, terminal dan editor tembus pandang berlantai keterbacaan; XP/95 berlatar tetap. Halaman masuk berlogo/jam/status ringkas dengan wallpaper opt-in pemilik (bawaan mati). Toggle **Sinkronkan tampilan ke akun** di kartu Tema (bawaan mati) menyimpan tema, preset/slider kaca, dan susunan widget di server per akun, jadi perangkat lain yang masuk dengan akun yang sama langsung memakai tampilan yang sama; mati berarti tampilan per perangkat. Dock melayang 5 pill dengan sheet Lainnya dan drawer hamburger, tombol Panduan ikon `?` per fitur dengan dialog spesifik, view Bantuan dengan pencarian dan Pemecahan Masalah, ikon Font Awesome lokal, dan font Archivo + Space Grotesk terbenam lokal — tanpa CDN, tetap jalan offline.

Aksi galeri berlabel **Hapus permanen**, **Unduh**, **Buat link berbagi**, dan **Detail berkas**. WebDAV tidak menampilkan dan tidak melayani berkas/folder diawali titik seperti `.ssh` atau `.env`.
