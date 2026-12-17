# Riset Feasibility: Installer One-Click App Center KeiNode

> **Arsip — Riset lama.** Dokumen ini catatan sejarah pada tanggalnya dan tidak diperbarui mengikuti versi sekarang; keadaan terkini ada di [README](../README.md), [fitur](fitur.md), dan [CHANGELOG](../CHANGELOG.md). Klaim di dalamnya (versi, jumlah tes, status temuan) berlaku untuk saat ditulis.

Tanggal riset: 5 Desember 2026
Perangkat target: Infinix X6885, Android 16, arm64, RAM ±7,5 GB, Node v26, Termux (apt/pkg berfungsi)
Konteks: App Center KeiNode saat ini mencantumkan Nextcloud (port 8081) dan Immich (2283) sebagai "planned" tanpa tombol install. Dokumen ini adalah riset SEBELUM janji — tidak ada implementasi yang dilakukan.

## Bukti dasar: index paket Termux (dicek langsung)

Sumber: `https://packages-cf.termux.dev/apt/termux-main/dists/stable/main/binary-aarch64/Packages` (diunduh & diperiksa 5 Des 2026).

| Paket | Versi di Termux | Catatan |
|---|---|---|
| php (+ php-fpm, php-apache) | 8.5.13 | Ekstensi inti (curl, zip, xml, mbstring, intl, gmp, bcmath, sqlite) TERBUNDLET di paket utama — terlihat dari Depends: libcurl, libgmp, libicu, libxml2, libxslt, libzip, oniguruma, libsqlite |
| php-gd, php-pgsql, php-apcu, php-redis, php-imagick, php-ldap, php-sodium | 8.5.13 / apcu 5.1.28 / redis 6.3.0 / imagick 3.8.1 | Paket terpisah, semua ADA |
| mariadb | 13.1.2 | ADA |
| postgresql | 18.7 | ADA — tapi lihat catatan VectorChord di bagian Immich |
| redis | 8.12.1 | ADA (valkey TIDAK ADA) |
| nginx / apache2 | 1.31.10 / 2.4.71 | ADA |
| ffmpeg | 9.1 | ADA |
| imagemagick, libvips | 7.1.2.36, 8.19.0 | ADA |
| syncthing | 2.1.7 | ADA — sama dengan rilis upstream terbaru |
| cronie, termux-services, cloudflared | 1.7.2, 0.13, 2026.12.0 | ADA |
| golang, rust, python, nodejs | 1.27.4, 1.100.1, 3.14.10, 26.14.0 | ADA |
| docker / podman | — | **TIDAK ADA** (dan memang tidak bisa jalan tanpa root) |
| pgvector / VectorChord / pgvecto.rs | — | **TIDAK ADA** (0 hasil di seluruh index) |
| filebrowser / vaultwarden / seafile / jellyfin | — | TIDAK ADA sebagai paket Termux |

Batasan platform yang berlaku untuk SEMUA app di bawah (bukan teori — sudah terbukti dari pengalaman tunnel KeiNode di HP ini):

- Android 12+ membunuh *phantom processes* (batas ±32 proses anak lintas aplikasi) dan proses yang dianggap boros CPU/baterai — lihat peringatan Termux yang dikutip di https://shounok.fyi/nextcloud-on-old-android-phone/
- Termux harus dibiarkan jalan dengan baterai "Tidak dibatasi"; kalau Termux mati, semua app anak ikut mati.
- Model supervisi KeiNode: satu perintah start, log ke stdout/file, bisa di-stop. App multi-proses butuh script wrapper (lihat Nextcloud).

---

## 1. Nextcloud (katalog: port 8081) — FEASIBLE, tapi one-click "bertenaga besar"

### Requirement resmi
- PHP 8.3 / 8.4 / 8.5 (8.5 direkomendasikan untuk rilis Nextcloud saat ini), ekstensi: ctype, curl, dom, gd, hash, json, libxml, mbstring, openssl, posix, session, simplexml, xml, zip, zlib, fileinfo, intl; opsional tapi dianjurkan: gmp, bcmath, exif, apcu/redis (memcache), imagick.
- Database: MariaDB 10.11–12.3, MySQL 8.4/9.7, PostgreSQL 14–18, atau SQLite (hanya untuk instance kecil/testing menurut dokumentasi).
- Web server: Apache 2.4 + mod_php/php-fpm, atau nginx + php-fpm.
- Sumber: tabel requirement terdokumentasi di https://shounok.fyi/nextcloud-on-old-android-phone/

### Kesesuaian dengan Termux di HP ini
- PHP 8.5.13 Termux = PAS di range resmi. Semua ekstensi wajib tersedia (bundlet + paket php-gd dkk.).
- **Catatan versi DB:** MariaDB Termux 13.1.2 berada DI LUAR daftar resmi Nextcloud (maks 12.3). Kemungkinan besar tetap jalan, tapi tidak terdaftar resmi. Mitigasi: pakai **PostgreSQL 18.7** (di dalam range resmi 14–18) atau **SQLite** untuk pemakaian 1 pengguna — keduanya didukung Nextcloud dan paketnya ada.
- nginx 1.31.10 + php-fpm 8.5.13: ada.
- Redis 8.12.1 + php-redis: ada, untuk memcache (opsional).

### Bukti komunitas: TERBUKTI JALAN (native Termux, tanpa proot)
- Repo lengkap dengan script: https://github.com/rigopablog/termux-nextcloud-server — Nextcloud penuh (MariaDB + PHP-FPM + nginx) di Termux native, tanpa root, disupervisi runit (termux-services), cron tiap 5 menit, Termux:Boot untuk autostart, dites di HP Samsung/Android modern.
- Panduan forum resmi Nextcloud (jalur proot/Ubuntu — bukti tambahan, bukan jalur yang disarankan): https://help.nextcloud.com/t/installing-nextcloud-on-an-android-tv-box-using-termux-and-anlinux-ubuntu/248257
- Artikel hardening yang jujur soal risiko Android-sebagai-server: https://shounok.fyi/nextcloud-on-old-android-phone/

### Fit sumber daya & supervisi
- RAM realistis: MariaDB ±150–400 MB + pool php-fpm ±200–500 MB + nginx kecil → total ±0,5–1 GB. Muat di 7,5 GB, tapi ini app terberat di daftar ini.
- Disk: tarball Nextcloud ±250 MB + data pengguna.
- **Bukan satu proses**: mysqld + php-fpm + nginx + crond. Process manager KeiNode tidak bisa mensupervisi 4 proses sebagai "satu app" secara langsung → installer harus membuat **satu script wrapper** (start: nyalakan mysqld, php-fpm, nginx; stop: matikan ketiganya; status: cek port 8081) dan mendaftarkan wrapper itu sebagai satu managed app. Pola ini sudah terbukti di repo komunitas di atas (mereka memakai runit; KeiNode bisa memakai wrapper + watchdog-nya sendiri).
- Port: resep komunitas memakai 8080 — di KeiNode harus digeser ke **8081** (8080 milik KeiNode), dan IP LAN HP wajib dimasukkan ke `trusted_domains` Nextcloud, kalau tidak Nextcloud menolak dengan error 400.

### Kerangka resep install (outline)
1. `pkg install -y nginx php php-fpm php-gd php-pgsql php-apcu php-redis postgresql cronie` (pilih PostgreSQL; atau mariadb dengan catatan versi di atas).
2. Init DB + buat database/user `nextcloud` dengan password acak yang dibangkitkan installer (JANGAN password default).
3. Unduh tarball Nextcloud server resmi, ekstrak ke `~/keinode-apps/nextcloud/`, data dir terpisah.
4. `php occ maintenance:install --database pgsql ...` dengan kredensial dari langkah 2; admin user dibuat dari UI setup KeiNode.
5. Tulis konfigurasi nginx (listen 8081, fastcgi ke socket php-fpm) + config php-fpm pool.
6. Daftarkan wrapper `nextcloud.sh start|stop|status` sebagai managed app di KeiNode; tambahkan entri cron Nextcloud (`php -f cron.php` tiap 5 menit) lewat scheduler KeiNode.

**Verdict: FEASIBLE — bangun sebagai "one-click terpandu" (installer multi-langkah dengan progress), bukan one-click instan. Urutan bangun: setelah Filebrowser & Syncthing.**

---

## 2. Immich (katalog: port 2283) — NOT FEASIBLE di perangkat ini

### Requirement keras (resmi)
- 4 service: immich-server (Node), immich-machine-learning (Python/ONNX), **PostgreSQL 14–17 dengan ekstensi VectorChord** (dulu pgvecto.rs), dan Redis/Valkey.
- Immich **memeriksa versi VectorChord setiap boot dan MENOLAK start** bila tidak cocok — PostgreSQL polos tidak bisa dipakai. Sumber: https://railway.com/deploy/immich-photo-server ("Immich checks the VectorChord version on every boot and refuses to start if it is incompatible, so a stock PostgreSQL image will not work").
- Metode install resmi satu-satunya: Docker Compose (atau Kubernetes). Sumber: https://immich.app/download dan https://selfhosting.sh/apps/immich/
- RAM resmi: minimum 6 GB untuk seluruh stack (4 GB hanya bila ML dimatikan), rekomendasi 8 GB. Sumber: https://www.ssdnodes.com/learn/immich-ram-and-storage-requirements

### Kenapa gugur di Termux/HP ini — hard blocker berlapis
1. **VectorChord tidak ada di Termux.** Index paket Termux (dicek langsung) memiliki 0 paket pgvector/VectorChord/pgvecto.rs. PostgreSQL Termux 18.7 adalah build polos. Ini blocker mutlak: server Immich tidak akan boot.
2. **Tidak ada Docker** di Termux (dan Docker tidak bisa jalan di Android tanpa root) — jalur install resmi tertutup.
3. **RAM**: HP ini 7,5 GB TOTAL yang dibagi dengan Android + Termux + KeiNode. Minimum resmi Immich 6 GB hanya untuk stack-nya saja. Tidak realistis.
4. **Bukti komunitas justru menguatkan vonis**: satu-satunya port Termux yang ada adalah proyek heroik tidak resmi — PostgreSQL dipaksa jalan di dalam proot Debian (karena butuh glibc), Node dipin ke v20 (Node terbaru "silent startup failures" di Bionic; Termux saat ini mengirim Node 26), sharp/bcrypt dikompilasi ulang dari source melawan libvips Termux, dependensi ML (ONNX Runtime, InsightFace) dikompilasi dari nol, plus patch source Immich. Sumber: https://dev.to/gennyi07/immich-on-androidtermux-without-docker-root-or-glibc-aarch64-port-301i dan referensi maintainer Immich bahwa jalur non-Docker "completely unsupported/community": https://github.com/immich-app/immich/discussions/9783

Itu bukan fondasi untuk tombol one-click; itu proyek riset tersendiri yang akan rusak di setiap update Immich.

**Verdict: NOT FEASIBLE. Rekomendasi jujur: HAPUS Immich dari katalog "planned". Ganti labelnya menjadi penjelasan "Immich butuh Docker + PostgreSQL VectorChord — tidak bisa jalan di Termux; jalankan di VPS/PC". Menjanjikan ini sebagai "direncanakan" adalah janji palsu.**

---

## 3. Filebrowser — FEASIBLE, kandidat one-click pertama

(File manager web satu binary Go — fungsi mirip File Manager KeiNode tapi matang: multi-user, share link, editor, preview.)

### Fakta
- Satu binary Go statis, tanpa dependensi runtime, database internal (BoltDB), UI web ter-embed.
- **Binary arm64 resmi ADA**: rilis terakhir upstream `v2.63.23` menyediakan `linux-arm64-filebrowser.tar.gz` (diverifikasi langsung via GitHub API, 5 Des 2026): https://github.com/filebrowser/filebrowser/releases
- Script install resmi Filebrowser secara eksplisit mendukung Termux (menangani `$PREFIX`): https://filebrowser.org/installation
- **Catatan keberlanjutan**: repo upstream `filebrowser/filebrowser` diarsipkan 1 September 2026 (rilis terakhir v2.63.23). Masih aman dipakai lokal, tapi pengembangan berhenti. Penerus yang aktif: **FileBrowser Quantum** (`gtsteffaniak/filebrowser`), juga menyediakan binary `linux-arm64-filebrowser` (terverifikasi di rilis v2.1.0-stable via GitHub API): https://github.com/gtsteffaniak/filebrowser/releases — Sumber kabar arsip & penerus: https://www.linuxpro.com.br/en/2026/09/filebrowser-quantum-o-sucessor-do-file-browser-que-foi-arquivado/
- Binary Go statis umumnya jalan di Termux (tidak terikat glibc) — konsisten dengan dukungan Termux eksplisit di script resminya.

### Fit sumber daya & supervisi
- RAM idle ±10–30 MB. Disk: binary ±30 MB. Satu proses, log ke stdout, start command tunggal: `filebrowser -a 127.0.0.1 -p <port> -r <root> -d <db>`. Sempurna untuk model process manager KeiNode.
- Port: default Filebrowser 8080 bentrok dengan KeiNode → installer menetapkan port sendiri (mis. 8082) dan root default ke folder share KeiNode.

### Kerangka resep install (outline)
1. Unduh `linux-arm64-filebrowser.tar.gz` dari rilis yang DIPIN versinya (jangan `latest` buta), verifikasi checksum SHA256 dari rilis.
2. Ekstrak ke `~/keinode-apps/filebrowser/`, `chmod +x`.
3. Init database + buat user admin dengan password yang dibangkitkan/diminta di UI KeiNode (bukan `admin/admin` default upstream!).
4. Daftarkan sebagai managed app: start `filebrowser -p 8082 -r ~/storage/shared ...`, health check HTTP ke port-nya.

**Verdict: FEASIBLE PENUH — one-click beneran. Bangun pertama.**

---

## 4. Syncthing — FEASIBLE, one-click termudah

(Sinkronisasi folder antar perangkat, P2P, tanpa cloud — beda fungsi dari Filebrowser: ini sync, bukan file server web.)

### Fakta
- **Sudah ada di repo Termux: syncthing 2.1.7** — sama persis dengan rilis upstream terbaru v2.1.7 (diverifikasi via GitHub API): https://github.com/syncthing/syncthing/releases
- Install = `pkg install -y syncthing`. Tidak perlu unduh binary, tidak perlu build.
- Satu proses daemon, UI web di port 8384, log ke stdout. RAM ±50–150 MB tergantung jumlah file yang diindeks.
- Di HP ini Syncthing justru app paling "asli Android" dari daftar: memang dirancang untuk jalan lama di latar belakang.

### Catatan jujur
- Fungsi tumpang tindih sebagian dengan kebutuhan "akses file dari perangkat lain", tapi Syncthing = replikasi folder (file ikut tersalin ke perangkat lain), bukan sekadar akses. Tetap layak katalog karena banyak dicari dan nyaris nol risiko.
- Pengguna tetap harus pairing Device ID antar perangkat — installer KeiNode hanya memasang + menjalankan + menampilkan link UI-nya; pairing tetap manual di UI Syncthing (jujur di label).

### Kerangka resep install (outline)
1. `pkg install -y syncthing`
2. Daftarkan managed app: start `syncthing serve --no-browser --gui-address=127.0.0.1:8384`, health check ke 8384.

**Verdict: FEASIBLE PENUH — one-click beneran, risiko paling rendah. Bangun bersamaan/sebelum Filebrowser pun bisa.**

---

## 5. Vaultwarden — RISKY (jangan one-click dulu)

(Server password manager kompatibel Bitwarden, Rust + SQLite.)

### Fakta
- Resource fit SEBENARNYA SEMPURNA untuk HP: satu binary Rust, idle RAM hanya ±10–30 MB, SQLite default. Sumber: https://danian.co/vaultwarden
- **TAPI**: Vaultwarden tidak mendistribusikan binary resmi — jalur resmi hanya Docker image atau build dari source. Tidak ada di repo Termux (dicek langsung).
- Build dari source di HP: `rust` 1.100.1 ada di Termux, jadi secara teori bisa — tapi kompilasi Vaultwarden + dependensinya di HP adalah pekerjaan puluhan menit sampai jam, RAM besar saat linking, butuh juga aset web-vault terpisah. **Tidak ditemukan bukti komunitas yang berhasil menjalankannya di Termux.**
- Web vault butuh konteks aman (HTTPS atau localhost): dari HP lain via LAN http:// biasa, web vault tidak akan berfungsi penuh (WebCrypto) — harus lewat tunnel HTTPS (KeiNode sudah punya Cloudflare Tunnel, jadi ini bisa diatasi, tapi menambah kompleksitas setup).

**Verdict: RISKY — tawarkan nanti sebagai "install eksperimental terpandu" bila pemilik mau, JANGAN jadikan one-click dan jangan dijanjikan jadwalnya. Bila suatu hari Termux/upstream menyediakan binary arm64 resmi, nilai ulang.**

---

## 6. Kandidat yang dinilai sekilas dan DITOLAK

- **Jellyfin**: tidak ada di repo Termux; berbasis .NET dengan kebutuhan ffmpeg berat untuk transcoding di CPU HP; tidak ada jalur install Termux yang terawat. Tolak dari katalog.
- **Seafile**: tidak ada di repo Termux; stack Python multi-komponen (Seahub/Gunicorn, memcached, DB) yang rapuh di Termux; tidak ada bukti komunitas Termux yang meyakinkan. Tolak dari katalog.

---

## Rekomendasi akhir (peringkat)

| Urutan | App | Status katalog yang jujur | Tindakan |
|---|---|---|---|
| 1 | **Filebrowser** (pin v2.63.23, atau Quantum) | One-click beneran | **Bangun pertama.** Unduh binary arm64 resmi + checksum, port 8082, password admin bukan default. |
| 2 | **Syncthing** | One-click beneran | **Bangun kedua (atau bareng).** `pkg install syncthing`, daftarkan sebagai managed app, label jujur: pairing tetap manual. |
| 3 | **Nextcloud** | One-click terpandu (multi-service) | **Bangun ketiga.** PostgreSQL 18 (hindari MariaDB 13 yang di luar daftar resmi), nginx di 8081, wrapper start/stop sebagai satu managed app, cron via scheduler KeiNode. Ekspektasi RAM ±0,5–1 GB harus ditulis di UI. |
| 4 | **Vaultwarden** | Eksperimental / manual terpandu | Jangan one-click. Tawarkan hanya bila pemilik sadar risikonya (build source lama, butuh HTTPS untuk web vault). |
| 5 | **Immich** | **Hapus dari katalog** | Ganti dengan penjelasan jujur: butuh Docker + PostgreSQL VectorChord; tidak bisa di Termux. Arahkan ke VPS bila pemilik ingin Immich. |
| — | Jellyfin, Seafile | Jangan dicantumkan | Tidak ada jalur Termux yang layak. |

Prinsip yang dipakai di seluruh dokumen ini: label katalog harus sesuai bukti. "Planned" hanya untuk yang resepnya sudah terbukti (Filebrowser, Syncthing, Nextcloud); sisanya diberi label apa adanya atau dihapus.
