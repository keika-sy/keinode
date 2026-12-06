# KeiNode

KeiNode adalah dashboard mini-server untuk HP Android: mengubah ponsel (lewat Termux) menjadi personal cloud kecil dan gateway untuk layanan AI di rumah sendiri. Project ini **ditulis dari nol** — bukan fork, bukan salinan project lain — dengan satu prinsip yang tidak ditawar: semua kode harus bisa dibaca dan diaudit oleh pemiliknya sendiri.

## Kenapa dari nol?

Server yang bisa menjalankan perintah, membaca file, dan membuka akses jaringan adalah server yang harus bisa diperiksa. Karena itu KeiNode:

- **Zero dependency** — hanya memakai modul bawaan Node.js (`http`, `fs`, `path`, `os`, `crypto`, `child_process`). Tidak ada `node_modules`, tidak ada rantai pasok yang tidak jelas, dan sangat ringan untuk Termux.
- **Tidak ada kode yang disamarkan (obfuscated)** — buka file apa pun, isinya terbaca.
- **Tidak ada password default** — lihat model keamanan di bawah.

## Changelog

### v0.11.3

Koreksi v0.11.2 atas masukan pemilik: terminal diperbesar jadi 68dvh.

- **Rantai flex satu-layar v0.11.2 dicabut** — aturan `body.on-terminal` (body `100dvh` + rantai flex `#tab-terminal → .term-card → #termWrap` ke `.term-screen`) dan toggle kelasnya di `showView` dihapus total. Di HP pemilik cara itu justru membuat layar xterm menyusut (terukur headless 241px pada viewport uji 390×844) karena header dua baris + bar tombol + baris kontrol ikut memakan satu layar yang sama. Prioritas pemilik: area terminal yang besar; scroll halaman untuk mencapai kontrol di bawah diterima (perilaku pra-v0.11.2 — tidak pernah dikeluhkan; keluhan awalnya hanya paragraf bantuan yang panjang).
- **Layar terminal 68dvh** — `.term-screen{height:68dvh;min-height:340px}`, sengaja lebih besar dari era pra-v0.11.2 (`min(50dvh,440px)`). Terukur headless (Chrome, 390×844): layar xterm **574px** (persis 68% dari 844; v0.11.2 hanya 241px), tanpa overflow horizontal; halaman Terminal kembali scroll vertikal (dokumen 1225px) — memang itu yang diminta. Mode Layar Penuh tidak berubah.
- **Yang dipertahankan dari v0.11.2** — panel Bantuan lipat (tertutup secara default, teks sama persis), baris meta ringkas (status + tombol Bantuan), dan semua pemicu fit ulang xterm (ganti tab, resize, rotasi, buka/tutup Bantuan, perubahan fullscreen).
- Smoke test: 153 pemeriksaan (3 cek terminal v0.11.2 ditulis ulang menjadi cek v0.11.3: bantuan tertutup secara default, aturan `68dvh` + lantai `340px` hadir, tidak ada lagi aturan `body.on-terminal{` maupun toggle `on-terminal` di app.js).

### v0.11.2

Perbaikan tata letak Terminal dari temuan pemakaian di HP: teks penjelasan panjang tidak lagi memakan layar, dan tinggi terminal kini dinamis mengikuti viewport.

- **Bantuan jadi panel lipat** — paragraf penjelasan terminal (±204px, dulu selalu tampil di bawah kontrol) kini bersembunyi di balik tombol **Bantuan** di baris status (tertutup secara default; teksnya sama persis, tidak dikurangi). Baris status menjadi satu baris ringkas tepat di bawah kontrol: status koneksi di kiri, tombol Bantuan di kanan. Membuka/menutup panel memicu fit ulang xterm, dan panel dibatasi `max-height: 32dvh` dengan scroll internal.
- **Tinggi terminal dinamis** — tinggi tetap `min(50dvh, 440px)` dihapus. Selama tab Terminal aktif, `app.js` memasang kelas `body.on-terminal`: body menjadi kolom flex `100dvh`, `<main>` menyerap ruang di antara header dan navbar melayang (padding bawah mode ini 88px, tepat di atas tepi navbar), dan rantai flex `#tab-terminal → .term-card → #termWrap` memberi `#termScreen` seluruh ruang sisa (`flex:1`, `min-height:0`) sesudah bar tombol + baris kontrol. Kelas dicabut begitu pindah tab — view lain tidak berubah sama sekali, dan mode Layar Penuh tidak berubah. FitAddon di-fit ulang pada: ganti tab ke Terminal, resize jendela, rotasi, buka/tutup Bantuan, dan perubahan fullscreen.
- **Terukur headless (Chrome, 390×844)** — sebelum: halaman Terminal setinggi **1289px** (wajib scroll; layar xterm 422px tetapi baris kontrol + status jatuh di bawah lipatan layar). Sesudah: seluruh view pas **844px tanpa scroll dan tanpa overflow horizontal**; `#termWrap` 610px dan terlihat utuh; layar xterm menyerap sisa ruang = **241px** pada viewport uji ini — angka mentahnya lebih kecil dari 422px karena header dua baris (78px) dan bar tombol + kontrol (±347px) kini ikut tinggal di dalam layar yang sama, bukan di halaman scroll terpisah. Bantuan terbuka: panel 213px, layar menyusut otomatis dan kembali persis saat ditutup.
- Smoke test: 153 pemeriksaan (3 baru: panel bantuan + teks tetap di dalamnya, CSS `body.on-terminal` & hilangnya tinggi tetap 50dvh, wiring `on-terminal` + handler Bantuan di app.js).

### v0.11.1

Rilis hardening: lima temuan teratas audit keamanan v0.11.0 (`docs/audit-v0.11.0.md`) dibereskan. Tidak ada fitur baru yang menghadap pengguna selain perilaku keamanan yang kini ditegakkan.

- **Rate limiting login** (temuan 1, TINGGI) — percobaan login dilacak per **(IP + username)**: sesudah **5 kegagalan berurutan** kunci terkunci **30 detik**, dan setiap putaran kunci berikutnya berlipat (1 mnt, 2 mnt, …) sampai plafon **15 menit**. Selama terkunci, login ditolak **429** — bahkan dengan password yang benar — lengkap dengan `retryAfterSeconds` di respons JSON. Login sukses mereset penghitung. Peta pelacakan dibatasi 1000 entri dan entri basi dibersihkan otomatis.
- **Verifikasi password selalu menjalankan scrypt & berjalan async** (temuan 1 + 8) — username yang tidak dikenal diverifikasi terhadap **hash dummy**, jadi waktu respons tidak lagi membocorkan username valid atau bukan (oracle timing ditutup, pesan error memang sudah generik). Scrypt kini lewat `promisify` (thread pool), bukan `scryptSync`, supaya rentetan percobaan login tidak membekukan event loop server.
- **PostgreSQL Nextcloud socket-only** (temuan 2) — postgres untuk Nextcloud kini dijalankan dengan `listen_addresses=''` di kedua jalur start (instance sementara tahap 2 installer dan wrapper `start.sh`): **tidak ada listener TCP sama sekali**, satu-satunya jalur adalah socket unix di folder app. Konfigurasi `occ` memang sudah memakai folder socket sebagai `--database-host` (terverifikasi, tidak berubah).
- **Sesi kedaluwarsa di server** (temuan 3) — sesi ditolak & dibuang sesudah **7 hari** sejak dibuat (selaras `Max-Age` cookie), bukan hanya mengandalkan kedaluwarsa cookie di browser. Catatan: sesi memang hidup di Map in-memory, jadi **restart server selalu memutuskan semua sesi** — perilaku lama yang disengaja.
- **Zip-bomb ditahan dari byte aktual** (temuan 4) — `lib/zipread.js`: `inflateRawSync` kini diberi `maxOutputLength` sebesar sisa budget, dan budget dihitung dari byte aktual hasil dekompresi (plafon gabungan tetap 1GB); header yang berbohong tidak bisa lagi memicu alokasi raksasa. Pemeriksaan ukuran deklarasi dipertahankan sebagai filter awal, dan `extractZip` menegakkan plafon yang sama secara kumulatif antar-entri serta membersihkan file separuh jalan bila ekstraksi gagal di tengah.
- **`stop()` proses dieskalasi** (temuan 5) — child kini di-spawn `detached: true` (memimpin grup prosesnya sendiri). `stop()` menjadi async: SIGTERM, tunggu sampai 3 detik, lalu **SIGKILL ke seluruh grup** (`kill(-pid)`) + child langsung; resolve hanya sesudah exit terkonfirmasi. `restart()` menunggu kematian instans lama sebelum men-spawn pengganti — tidak ada lagi instans ganda tak terlacak. `unregister()` tetap sinkron (stop berjalan di latar).
- Smoke test: 150 pemeriksaan (138 lama + 12 baru: eskalasi stop untuk proses anti-SIGTERM (register + SIGKILL ≥3 dtk + pid benar-benar mati), zip-bomb header-berbohong + plafon `maxOutputLength` + plafon kumulatif extractZip, `listen_addresses=''` di dua jalur start postgres, sesi >7 hari ditolak (unit, Date.now dimanipulasi), paritas pesan error login, dan urutan lockout 400×4 → 429 → password benar tetap 429).

### v0.11.0

App Center naik kelas: dari label "planned" menjadi **installer sungguhan**, mengikuti vonis `docs/app-installer-research.md` (riset feasibility dengan bukti index paket Termux + rilis resmi).

- **Framework installer** (`lib/installer.js`) — install adalah **job async per app**: state persisten di `data/apps/<id>/install.json` (`idle|running|done|failed`, untuk Nextcloud per-tahap), log mengalir ke `data/apps/<id>/install.log`. API: `POST /api/apps/install {id, stage?, adminPassword?}` (202; 400 validasi, 409 bila sedang berjalan/sudah terpasang) dan `GET /api/apps/install-status?id=` (state + tahap + 60 baris log terakhir). Semua langkah adalah argv **tetap dari kode** (`spawn` `shell:false`) — input pengguna tidak pernah diinterpolasi ke perintah. Selesai install, app didaftarkan ke process manager sebagai proses `app-<id>` (autostart & watchdog mati secara default) dan kartu Apps mengambil alih dengan tombol Start/Stop biasa + **Hapus instalan** (`POST /api/apps/:id/uninstall` — stop proses, cabut registry, hapus folder app; dengan `confirm()`).
- **Keamanan password** — password admin Filebrowser & Nextcloud **dibuat pemilik di dialog install**; password DB Nextcloud **dibangkitkan acak** dan hanya disimpan di `data/apps/nextcloud/dbpass` (izin 0600). Tidak satu pun password ditulis ke `install.log`, `install.json`, atau respons API: semua jalur log & pesan error melewati fungsi `redact()` yang menutupi setiap secret yang dikenal. Panjang minimum mengikuti aturan upstream yang benar-benar ditegakkan: **Filebrowser min 12** (CLI v2.63 menolak yang lebih pendek), **Nextcloud min 10** (default `password_policy` NC 35).
- **Filebrowser (one-click, port 8082)** — unduh `linux-arm64-filebrowser.tar.gz` dari rilis resmi **v2.63.23 yang dipin**, verifikasi **SHA256 melawan `filebrowser_2.63.23_checksums.txt`** resmi (gagal = install berhenti), ekstrak binary dengan parser tar internal, `config init` + `users add admin --perm.admin`, start: `filebrowser -d <db> -a 127.0.0.1 -p 8082 -r <root file KeiNode>`. Resep ini terverifikasi di luar HP: checksum cocok dengan rilis asli dan urutan CLI yang sama dijalankan terhadap binary resmi (admin terbuat, `Admin=true`).
- **Syncthing (one-click, port 8384)** — `pkg install -y syncthing`, verifikasi binary di PATH, start: `syncthing serve --home data/apps/syncthing/home --gui-address 127.0.0.1:8384 --no-browser`. Label jujur di kartu: pairing Device ID tetap manual di GUI Syncthing.
- **Nextcloud (installer terpandu 3 tahap, port 8081)** — Tahap 1: `pkg install` PHP 8.5 + php-fpm + ekstensi (gd, pgsql, apcu, redis) + **PostgreSQL** (MariaDB Termux 13.1.2 di luar daftar resmi NC maks 12.3, jadi tidak dipakai) + nginx + cronie. Tahap 2: `initdb` cluster khusus di folder app, role+database `nextcloud` dibuat saat PostgreSQL dinyalakan sementara di socket unix folder app lalu dimatikan lagi. Tahap 3: unduh **Nextcloud 35.0.3** (mendukung PHP 8.3–8.5) + verifikasi `.zip.sha256` resmi, ekstrak dengan `extractZip` baru di `lib/zipread.js` (menulis per entri ke disk, anti zip-slip, membuang segmen `nextcloud/`), tulis konfigurasi nginx (listen 127.0.0.1:8081, fastcgi ke socket php-fpm folder app) + php-fpm, lalu `occ maintenance:install` memakai kredensial DB + password admin dari pemilik, dan `trusted_domains` untuk localhost. Yang didaftarkan ke process manager adalah **satu wrapper** `start.sh` yang menyalakan PostgreSQL + php-fpm + nginx dan mematikan ketiganya lewat trap saat dihentikan. Kartu Nextcloud memuat peringatan RAM ±0,5–1 GB. Batasan jujur: cron latar Nextcloud tidak dijadwalkan (fallback AJAX cron Nextcloud yang dipakai), dan akses LAN butuh menambah `trusted_domains` untuk IP LAN HP secara manual.
- **Immich DIHAPUS dari katalog** — vonis riset: tidak feasible di Termux (wajib Docker + PostgreSQL dengan ekstensi VectorChord yang tidak ada di Termux + RAM minimum resmi 6 GB). Sebagai gantinya tab Apps memuat satu baris penjelasan jujur di bawah katalog. Entri lama Nextcloud `planned` juga hilang — digantikan installer di atas.
- **UI Apps** — kartu installable menampilkan status apa adanya: "Belum terpasang" + tombol Pasang (form password inline untuk Filebrowser), progres tahap + **log install live** (polling `install-status` tiap 2 detik, hanya saat tab Apps terbuka), kegagalan dengan pesan error + ekor log + tombol Coba lagi, tahap-tahap Nextcloud sebagai baris per tahap dengan tombol Jalankan/Ulangi, dan Hapus instalan untuk yang terpasang. Semua umpan balik lewat toast.
- Tes: cakupan App Center ditulis ulang untuk katalog baru (nextcloud `installable`, immich absen) + 15 pemeriksaan installer baru — validasi API (id tak dikenal, tanpa password, password di bawah minimum upstream, stage Nextcloud tidak valid / melompati tahap, app non-installable) dan unit `extractZip` (strip segmen + tolak zip-slip). Job install beneran sengaja TIDAK dijalankan di env tes (tanpa internet & pkg) — yang diuji adalah seluruh jalur validasinya.

### v0.10.0

Dua fitur besar: backup yang bisa benar-benar memulihkan, dan link berbagi per file.

- **Backup Lengkap & Restore** (`lib/backup.js`, penulis ZIP tetap `lib/zip.js`, pembaca baru `lib/zipread.js`) — backup sekarang satu file ZIP berisi **seluruh `config/` (termasuk `auth.json`) + seluruh `data/`** plus manifest `keinode-backup.json` (`{app, version, createdAt, contents}`). Yang tidak ikut: `data/backups/`, snapshot `pre-restore-*`, log & pid runtime, dan file `*.tmp`. `GET /api/backup/download` merakit ZIP ke file temp lalu men-stream-nya sebagai lampiran `keinode-backup-<YYYYMMDD-HHmm>.zip`. UI (Pengaturan > Data) memperingatkan dengan jelas bahwa file backup mengandung hash password + seluruh data dan wajib disimpan pribadi.
- **Restore** (`POST /api/backup/restore`, body mentah ZIP, batas 200MB — pola raw-body yang sama seperti upload file manager) — ZIP dibaca pembaca minimal baru yang mendukung STORE + DEFLATE (`zlib.inflateRawSync`), nama entri divalidasi anti **zip-slip** (path absolut / segmen `..` ditolak), manifest wajib `app === 'KeiNode'`. Isi diekstrak ke folder staging, lalu kondisi config/data saat ini **disnapshot dulu ke `data/pre-restore-<ts>/`** sebelum diganti — restore yang buruk tetap bisa dipulihkan manual. Respons `{ok, restartRequired: true}`; UI meminta restart server sesudahnya.
- **Backup otomatis terjadwal** — pengaturan baru `backupSchedule` (`off|daily|weekly`, default `off`, di `config/settings.json` lewat pola `lib/settings.js` yang sama — field lama `lanMode` tidak lagi tertimpa saat menyimpan). Timer server memeriksa tiap jam (dan sekali setelah boot): backup ditulis ke `data/backups/keinode-backup-<ts>.zip`, **retensi 7 terbaru**. `GET /api/backup/list` mendaftar backup terjadwal + jadwal aktif; `GET /api/backup/download-file?name=` mengunduh satu file (nama divalidasi ketat: basename + pola nama, terjail di `data/backups/`). UI Pengaturan > Data: tombol Unduh Backup Lengkap, Restore dari file… (dengan `confirm()` peringatan keras), pemilih jadwal, dan daftar backup otomatis dengan tombol unduh per file.
- **Link Berbagi per file** (`lib/shares.js`, store `data/shares.json`) — tiap baris file di Files mendapat tombol **Bagikan**: pilih masa berlaku (1 jam / 24 jam / 7 hari / tanpa batas) dan batas unduhan opsional, lalu link publik `GET /s/<token>` (token 32 hex dari `crypto.randomBytes`) siap disalin lengkap dengan URL asal browser. Rute publik **tanpa login**: token tidak dikenal / dicabut / kedaluwarsa / kuota habis / file sudah hilang semuanya menjawab **404 generik yang sama** ("Link tidak tersedia / sudah kedaluwarsa") — tidak membocorkan alasan. Path divalidasi jail `lib/files` saat dibuat **dan** divalidasi ulang saat dilayani; hanya file (folder ditolak dengan saran unduh ZIP dulu). Kartu **Link Berbagi** di tab Files mengelola semua link (status aktif/kedaluwarsa/habis/dicabut, jumlah unduhan, masa berlaku) dengan tombol Cabut (`DELETE /api/shares/<token>` — catatan disimpan, ditandai dicabut). Karena berbasis path, link bekerja lewat localhost, LAN, maupun tunnel selama server bisa dijangkau pembuka. Semantik `ttlHours: 0` = kedaluwarsa seketika (memudahkan pengujian & kasus "batalkan sebelum sempat dipakai").
- Ikon FA `link` ditambahkan ke `public/fa-icons.js` (Font Awesome Free 6.5.2, CC BY 4.0 — dibenamkan lokal seperti ikon lain).
- Smoke test: 123 pemeriksaan (103 lama + 20 baru: berbagi publik tanpa login + pencatatan unduhan, kuota unduhan, kedaluwarsa `ttlHours: 0`, pencabutan, folder & traversal ditolak; jadwal backup tersimpan + nilai liar ditolak, retensi 7 + unduh anti-traversal (unit lib), unduh backup ZIP bermanifest valid, round-trip restore catatan, entri zip-slip ditolak).

### v0.9.0

Upgrade UI/UX menyeluruh — polesan, BUKAN ganti identitas. Neobrutalism yang sama (krem, border tinta 2px, bayangan keras offset, kuning #FFC900 + pink #FF90E8, Archivo + Space Grotesk, dock melayang, ikon Font Awesome lokal, tema terang/gelap):

- **Token desain terpusat** (`public/style.css` `:root`) — skala spasi `--sp-1..6` (kelipatan 4), radius `--radius`/`--radius-pill`, bayangan keras `--sh-sm/md/lg/press`, skala tipe `--fs-*`, easing `--ease-out`/`--ease-in-out`. Seluruh komponen (kartu, tombol, input, dock, galeri, bar tombol terminal) kini memakai token yang sama: ritme padding, radius, dan bayangan selaras.
- **Micro-interactions** — status tekan seragam di semua `.btn`/`.tkey`/`.gal-item` (geser 2px + bayangan menyusut, transisi transform & box-shadow 120ms ease-out kuat); transisi ganti view (fade + geser 6px, 220ms, murni CSS dari lepasnya kelas `.hidden`); pill aktif dock bertransisi warna 180ms; ganti tema bertransisi warna latar/teks 250ms; kartu status dashboard masuk berjenjang (stagger 40–200ms) **hanya pada render pertama**, bukan tiap polling.
- **Toast menggantikan `alert()`** — `toast(msg, type)` + wadah `#toastBox`: notifikasi neobrutalism menumpuk di atas dock, masuk dari bawah, hilang sendiri ~3,5 detik; varian sukses (kuning) & error (pink). Semua `alert()` di `app.js` diganti toast; `confirm()` tetap dipakai khusus aksi destruktif. Aksi salin alamat LAN, simpan file, tambah proses, dan bersihkan log kini memberi umpan balik toast.
- **Loading & keadaan kosong** — kartu status menampilkan **skeleton shimmer** selama `/api/status` pertama dalam perjalanan, diganti data asli saat tiba. Keadaan kosong yang layak (ikon FA + arahan Bahasa Indonesia) untuk: folder kosong, hasil pencarian nihil, belum ada proses, catatan kosong, jadwal kosong, insiden kosong, log kosong (elemen `#logEmpty` menggantikan `<pre>` kosong), galeri tanpa foto, katalog aplikasi kosong.
- **Polesan data-viz** — meter CPU/RAM/Disk berwarna ambang (pink → amber ≥70% → merah ≥90%) lewat helper `meterTone()`; meter baterai memakai arah terbalik (amber ≤40%, merah ≤20% — yang berbahaya dari baterai adalah sisa kecil). Kartu Host punya **titik status hidup** berdenyut hijau selama polling berhasil, memerah saat polling gagal. Angka statistik memakai `tabular-nums` supaya tidak bergeser saat berubah.
- **Tema gelap dirapikan** — warna bayangan dipisah dari tinta (`--shadow-color`: gelap pekat `#050403` di tema gelap, bukan krem yang terlihat kotor); teks redup kini warna token `--faded` per tema (bukan `opacity`, yang di atas kartu gelap jadi keruh dan susah dibaca).
- **Aksesibilitas dasar** — cincin fokus `:focus-visible` berwarna aksen per tema, `@media (prefers-reduced-motion: reduce)` mematikan animasi/transform baru, `aria-label` di tombol galeri, warna highlight sentuh kuning.
- **Audit mobile diulang** (metode v0.7.2: instance sekali pakai + Chrome DevTools ter-emulasi 390×844 + data stres, semua view termasuk terminal, editor, galeri, log, settings): **overflow halaman 0px di semua view**, sebelum dan sesudah — tidak ada regresi layout. Screenshot di `audit-shots/ui-v09/`.
- Smoke test: 103 pemeriksaan (100 lama + 3 baru: token/toast/skeleton di CSS, wadah toast di HTML, `toast()` dipakai & nol `alert(` di app.js).

### v0.8.0

Dua pekerjaan: terminal naik kelas ke xterm.js, dan investigasi regresi baterai.

- **Terminal = xterm.js asli, dibenamkan lokal** (`public/vendor/`) — renderer teks sederhana + pembersih ANSI seadanya (penyebab vim/top/nano/htop tampil berantakan) **dihapus total** dan diganti emulator terminal penuh **xterm.js 5.5.0** (`@xterm/xterm`) + **@xterm/addon-fit 0.10.0**, diunduh dari paket npm dan disimpan sebagai file lokal (`vendor/xterm.min.js`, `vendor/xterm.min.css`, `vendor/addon-fit.min.js`) — **tanpa CDN saat runtime**, sejalan dengan preseden Font Awesome. Atribusi: **xterm.js — MIT License, (c) The xterm.js authors** (https://github.com/xtermjs/xterm.js). Konfigurasi: scrollback 5000 baris, cursor berkedip, skema warna gelap yang tetap sama di kedua tema app, ukuran font bisa diatur (lihat di bawah). Bila file vendor gagal dimuat, area terminal menampilkan pesan error yang jelas ("xterm gagal dimuat…") — bukan kotak kosong.
- **Resize terminal beneran** — protokol WebSocket diperluas (terdokumentasi di header `lib/terminal.js`): frame text biasa tetap input mentah; frame JSON `{"type":"resize","cols":N,"rows":N}` adalah pesan kontrol. Di mode PTY, server mengubah winsize PTY **sungguhan** lewat penemuan device `/dev/pts/N` dari `/proc` + `stty -F` — terverifikasi end-to-end: setelah resize 111×40, `stty size` di dalam shell melaporkan `40 111` (kernel mengirim SIGWINCH, aplikasi full-screen menggambar ulang dengan benar). Di mode pipe ukuran hanya dicatat (tidak ada tty). Frontend mengirim resize otomatis dari FitAddon: saat tersambung, saat jendela berubah ukuran, saat HP dirotasi, dan saat tab Terminal dibuka. PTY dari `script` lahir 0×0, jadi server juga menerapkan ukuran default 80×24 begitu shell siap.
- **Bar tombol ekstra untuk HP** — di atas layar terminal: Esc, Tab, **Ctrl & Alt sticky** (ketuk sekali untuk mengaktifkan — tombol menyala pink — lalu ketik hurufnya: a–z menjadi karakter kontrol `\x01`–`\x1a`; input berikutnya juga yang menerapkan, lalu sticky lepas sendiri), panah ↑↓←→ (dengan varian Ctrl+panah `\x1b[1;5*` bila Ctrl sticky aktif), Home, End, PgUp, PgDn, dan simbol `| ~ / - _ : .` yang tidak ada di keyboard HP. Bar membungkus (wrap) di layar sempit, tombol minimum 36px, gaya neobrutalism sama seperti app.
- **Ukuran font terminal** — tombol A− / A+ (rentang 10–20), tersimpan di `localStorage` `keinode-term-font`, berlaku antar sesi browser.
- **Salin & Tempel** — tombol **Salin** menyalin teks yang dipilih di layar terminal (Clipboard API + fallback textarea); tombol **Tempel** membaca clipboard (fallback `prompt()` bila izin ditolak browser) dan mengirimnya lewat `term.paste()` sehingga bracketed-paste aplikasi seperti vim dihormati.
- **Regresi baterai — ketemu penyebab sisi kodenya** — screenshot v0.7.1 menunjukkan kartu baterai "tidak tersedia di perangkat ini" padahal `termux-battery-status` berhasil di hari yang sama. Bukti dari kode lama (`lib/status.js`): probe baterai **tanpa cache sama sekali** dan timeout hanya **2000ms** — jembatan Termux:API bisa lambat menjawab saat app Termux:API dingin/dibekukan Android, dan setiap timeout sesaat langsung dilaporkan sebagai tidak tersedia. Perbaikan: timeout dilonggarkan ke **3000ms**, hasil **sukses di-cache 30 detik** (dashboard mem-poll tiap 5 detik), hasil **gagal tidak pernah di-cache** (panggilan berikutnya selalu mencoba lagi — kegagalan sesaat tidak menempel), dan **single-flight** (panggilan tumpang tindih berbagi satu probe, bukan men-spawn banyak proses). Bentuk jawaban & alasan jujur (`termux-api-not-installed` / `not-termux` / `unavailable`) tidak berubah.
- Smoke test diperluas: 100 pemeriksaan (91 lama + 9 baru: shape baterai dua panggilan status berurutan + `getBattery()` dua kali tanpa crash, aset vendor xterm tersaji & direferensikan HTML + renderer lama hilang, resize JSON di WS tidak merusak sesi — echo tetap jalan — dan input mentah diawali `{` non-JSON tetap diteruskan ke shell).

### v0.7.2

**Audit mobile menyeluruh di viewport HP 390×844** (Chrome DevTools ter-emulasi + probe overflow otomatis di semua view: dashboard, files, galeri, editor, terminal, processes + log proses, apps, tunnel, log, settings, layar login — dengan data stres: command proses 180 karakter tanpa spasi, nama file 90 karakter tanpa spasi, path folder panjang, catatan berisi URL super panjang). Screenshot sebelum/sesudah tersimpan di `audit-shots/`. Temuan & perbaikan:

- **Header meluber +19px di SEMUA view** — baris tombol header (tema/log/pengaturan/user/logout) tidak muat di samping logo pada lebar 390px. Sekarang `.topbar` + `.top-actions` boleh membungkus (wrap) rapi ke baris kedua, `#userBox` jadi flex dengan username terpotong ellipsis, dan logo sedikit mengecil di layar ≤560px.
- **Command proses panjang meluber +904px** — baris command/cwd di kartu proses (kelas baru `.proc-meta`) sekarang `overflow-wrap:anywhere`: token tanpa spasi patah di dalam kartu, tidak lagi menggeser seluruh halaman (dan navbar melayang) keluar layar.
- **Nama file editor meluber +483px** — `#editorName` sekarang `overflow-wrap:anywhere` + `min-width:0`.
- **Kelas bug yang sama diperkeras** di tempat berisi data pengguna lain: `#filePath`, nama file di baris upload, `#galleryName` (overlay galeri), nama proses, dan baris insiden/jadwal — semuanya `overflow-wrap:anywhere`.
- **Target sentuh diperbesar** — tombol `.btn.small` yang tadinya 29px kini minimum 36px tinggi (`min-height:36px`, padding vertikal naik), tombol ikon header minimum 36×36px, checkbox 18px, dan `.btn` kini `inline-flex` supaya `<a class="btn">` (Download/Export/Buka) berperilaku & setinggi tombol asli.
- **Terverifikasi BUKAN bug** (diukur, bukan ditebak): `<pre>` log server/tunnel/proses memang men-scroll di dalam kotaknya sendiri (`overflow:auto`) dan tidak melebar­kan halaman; baris Files hasil perbaikan v0.7.1 bersih (tidak ada nama file terjepit); sparkline SVG, grid galeri, kartu Apps, dan form Jadwal tidak melebar.
- **Hasil probe sesudah perbaikan: 0px overflow di semua 17 pengukuran** (12 view + 5 skenario stres) — `document scrollWidth == clientWidth (390)` di mana-mana, tidak ada elemen interaktif terpotong keluar layar.
- Smoke test +3 pemeriksaan regresi (total 91): style.css tersaji memuat `.proc-meta` + `.logview` + `overflow:auto`, `.btn.small` min-height 36px, dan app.js memakai `.proc-meta`.

### v0.7.1

- **Perbaikan layout baris Files di HP** — sejak ikon Font Awesome (v0.7.0), tombol Edit/Download/Hapus per baris jadi lebih lebar dan nama file terjepit sampai selebar satu karakter. Baris file direstrukturisasi dua tingkat (`.filerow` kolom + `.filemeta`): nama file full-width di baris atas, ukuran + tombol di baris bawah yang boleh membungkus.

### v0.7.0

Tiga pekerjaan: ikon Font Awesome lokal, view Log, dan view Pengaturan.

- **Ikon Font Awesome 6 Free (Solid), dibenamkan lokal** (`public/fa-icons.js`) — SEMUA ikon emoji (folder/file di baris Files, panah upload/download, kunci wake lock, dsb.) dan SVG gambar-tangan di navbar melayang diganti ikon Font Awesome asli. File ini berisi path SVG 44 ikon yang dipakai saja, diekstrak dari paket `@fortawesome/fontawesome-free@6.5.2`, plus helper `faIcon(name)` dan hidrasi placeholder `<i data-fa="...">` di HTML statis. **Tanpa CDN** — ikon tetap tampil saat HP offline. Ikon dirender sebagai SVG inline `fill: currentColor`, jadi ikut tema terang/gelap. Catatan: ikon `calendar-clock` ternyata tidak ada di paket Free 6.5.2 (404), jadi Jadwal Tugas memakai `calendar-days`. **Atribusi: Font Awesome Free oleh Fonticons, Inc. — ikon berlisensi CC BY 4.0, kode helper MIT** (https://fontawesome.com/license/free). Sisa karakter non-ikon di UI hanyalah tipografi teks (mis. tanda "x" untuk jumlah restart dan pemisah "·").
- **View Log** (tombol ikon file-lines di header — navbar bawah tetap 6 tab) — `GET /api/logs?source=server|tunnel|incidents&lines=N` (N 1–1000, default 200; source tak dikenal → 400). Sumber *server* = tail file `data/keinode.log` (bila file belum ada: daftar kosong + catatan penjelas, bukan error); *tunnel* = ring buffer log cloudflared; *incidents* = catatan watchdog terformat. UI: chip sumber, pilihan 100/300/1000 baris, area `<pre>` gelap, toggle auto-refresh 5 detik, tombol Download (.txt dari baris yang tampil), dan "Bersihkan log" (`POST /api/logs/clear`) — **hanya log server yang bisa dibersihkan**, sumber lain ditolak jujur (400).
- **View Pengaturan** (tombol ikon gear di header) — lima section:
  - **Akun**: username yang sedang login + form Ganti Password (**pindah ke sini** dari Dashboard; API `POST /api/change-password` tidak berubah).
  - **Server**: host efektif + port + uptime (`GET /api/system/info` — juga menyajikan nama & versi app), dan toggle Mode LAN yang sama dengan Quick Actions Dashboard (kedua kontrol membaca/menulis setting yang sama; perubahan tetap berlaku setelah restart).
  - **Data**: tombol **Export Backup** — `GET /api/settings/export` mengunduh `keinode-backup.json` berisi `{exportedAt, version, processes (definisi saja: name/command/cwd/autostart/watchdog), schedules, notes, settings, historySummary}` (tanpa data auth/secret). Zona berbahaya: **Hapus riwayat grafik** (`DELETE /api/history` — method baru `clear()` di `lib/history.js`, mengosongkan memori + file) dan **Hapus semua catatan** (`DELETE /api/notes` yang sudah ada), keduanya dengan `confirm()`.
  - **Sesi**: **Logout semua sesi** — `POST /api/logout-all` memanggil `logoutAll()` baru di `lib/auth.js` (membersihkan seluruh Map sesi, termasuk sesi pemanggil); UI kembali ke layar login.
  - **Tentang**: nama + versi app, versi Node, dan catatan "dibangun dari nol, zero dependency" + atribusi Font Awesome.
- Smoke test diperluas: 88 pemeriksaan (70 lama + 18 baru: system/info, log tanpa auth 401, shape log 3 sumber, source bogus 400, clear non-server 400, clear server + GET kosong, export berisi kunci data pengguna + proses definisi-saja, DELETE history mengosongkan, aset ikon FA tersaji + tidak ada emoji folder/file di HTML/app.js, dan logout-all di paling akhir: sesi lama 401, login lagi berhasil, sesi baru berfungsi).

### v0.6.0

Delapan fitur baru sekaligus (semua zero-dependency, semua state baru di `data/` / `config/` seperti fitur lama):

- **Grafik riwayat** (`lib/history.js`) — sampler di server mengambil snapshot status tiap 30 detik (CPU %, RAM %, baterai %, disk %) dan menyimpannya ke `data/history.json` (maks 2880 titik = ±24 jam, dimuat lagi saat boot, penulisan atomik tmp+rename). `GET /api/history` melayani titik-titiknya; Dashboard menggambar tiga sparkline SVG (CPU/RAM/Baterai) untuk 1 jam terakhir dengan label min/maks/terakhir. Nilai yang tidak terbaca digambar sebagai celah garis, bukan diisi angka karangan.
- **Penjaga proses / watchdog** (`lib/processes.js`) — flag `watchdog` per proses (register / `PUT` / toggle UI). Proses watchdog yang mati BUKAN karena stop/restart manual di-restart otomatis dengan backoff 5 → 15 → 30 detik, maks 5 restart per jendela geser 10 menit; lewat dari itu statusnya `crashed` dan watchdog menyerah. `describe()` kini menyertakan `restartCount`, `lastExit`, dan `pendingRestart`. Kejadian `exit` / `auto-restart` / `gave-up` dicatat ke `data/incidents.json` (maks 100) dan tampil di `GET /api/processes/incidents` + daftar "Insiden Terakhir" di tab Processes.
- **Wake Lock** — Quick Actions Dashboard: tombol Kunci/Lepas memanggil `termux-wake-lock` / `termux-wake-unlock` (`POST /api/system/wakelock`), status dibaca dari `GET /api/system/wakelock`. **Batasan jujur:** command Termux itu tidak bisa ditanya statusnya, jadi status yang ditampilkan adalah *asumsi dari aksi terakhir lewat dashboard* (labelnya persis begitu di UI) dan kembali `unknown` setiap server restart. Bila perintahnya tidak ada, API menjawab jujur `{ok:false, error:"termux-api-not-available"}`.
- **Galeri foto** (di tab Files, `lib/gallery.js`) — toggle Daftar | Galeri. Galeri memindai root standar Android relatif terhadap root file manager: `storage/shared/DCIM/Camera`, `storage/shared/Pictures`, `storage/shared/DCIM/Screenshots` (chip per root, nonaktif bila foldernya tidak ada), rekursif maks kedalaman 3, file `.jpg/.jpeg/.png/.webp/.gif`, urut mtime terbaru, paginasi 60/halaman (`GET /api/gallery`). Karena `storage/shared` adalah symlink yang realpath-nya keluar dari jail root, endpoint galeri punya izinnya sendiri (`isPathAllowed`: di dalam jail ATAU di dalam root galeri yang ter-resolve) — **jail file manager umum tidak dilonggarkan**. Foto tampil lewat `GET /api/gallery/view` (MIME benar, `Cache-Control: private, max-age=3600`; `&dl=1` untuk download). **Batasan jujur:** pratinjau memakai file asli — belum ada thumbnail server-side, jadi foto besar dimuat penuh dan bisa lambat.
- **Upload multi-file + progress** — input upload kini `multiple`; tiap file diunggah berurutan lewat `XMLHttpRequest` ke endpoint raw-body yang sama, dengan bar progress per file (nama, %, selesai/gagal). Jalur file tunggal lama tetap jalan lewat alur yang sama.
- **Papan Tempel** (`lib/notes.js`) — catatan teks bersama di `data/notes.json` (maks 50, terbaru di depan, teks maks 10000 karakter). API: `GET/POST /api/notes`, `DELETE /api/notes/:id`, `DELETE /api/notes` (hapus semua). UI: kartu lebar di Dashboard — textarea + Simpan, daftar catatan dengan waktu, tombol Salin (Clipboard API + fallback prompt manual) dan Hapus.
- **Jadwal Tugas** (`lib/scheduler.js`) — definisi di `data/schedules.json`: `{processName, mode: daily "HH:MM" | interval menit (min 5), enabled, lastRunAt}`. Timer server mengecek tiap 30 detik; jadwal yang tiba menjalankan prosesnya lewat process manager — bila proses sedang berjalan, run itu dilewati (dan dicatat). API CRUD: `GET/POST /api/schedules`, `PUT/DELETE /api/schedules/:id`; `processName` divalidasi harus ada di registry. UI di tab Processes: daftar jadwal (toggle aktif + hapus) dan form tambah (dropdown proses dari registry, mode, jam / interval).
- **Mode LAN** (`lib/settings.js`, `config/settings.json`) — toggle di Quick Actions: `{lanMode}` tersimpan; host listen ditentukan saat boot: env `KEINODE_HOST` selalu menang, selain itu `lanMode` → `0.0.0.0`, default `127.0.0.1`. `GET/POST /api/system/lan` melaporkan `effectiveHost` + apakah restart diperlukan. **Batasan jujur:** perubahan baru berlaku **setelah restart server** (UI mengatakannya dan tombol Restart yang ada tinggal dipakai). Peringatan di UI: Mode LAN membuka dashboard ke perangkat lain di WiFi yang sama — login tetap wajib, matikan lagi bila selesai.
- Smoke test diperluas: 70 pemeriksaan (46 lama + 24 baru: flag watchdog + toggle PUT, endpoint insiden, unit-test logika murni watchdog (backoff & jendela give-up), history 401 + shape, CRUD notes ×5, CRUD + validasi schedules ×5, wake lock dua bentuk jujur ×2, Mode LAN ×3, galeri shape + root kosong ×2). Jalur positif galeri dan perilaku crash→auto-restart watchdog diverifikasi manual di luar smoke (bukan bagian smoke karena timing-nya flaky).

### v0.5.0

- **Navbar melayang ala iOS** — baris tab lama di atas halaman diganti dock melayang di tengah bawah layar: `position: fixed`, kaca buram (`backdrop-filter: blur(14px)` dengan fallback warna solid), pill pink untuk tab aktif, ikon SVG stroke + label kecil untuk ke-6 tab (Dashboard, Files, Terminal, Processes, Apps, Tunnel). Identitas neobrutalism dipertahankan: border tinta 2px + bayangan keras offset. Konten diberi ruang bawah ±120px supaya tidak tertutup dock.
- **Mode gelap** — semua warna utama frontend kini variabel CSS (`:root` vs `[data-theme="dark"]`: latar `#17140f`, permukaan `#241f18`, teks krem, bayangan keras tetap terlihat). Tombol matahari/bulan di header mengganti tema; pilihan tersimpan di `localStorage` (`keinode-theme`) dan diterapkan sebelum paint pertama lewat script kecil di `<head>`. Layar terminal tetap gelap di kedua tema; kotak peringatan tunnel tetap kuning terbaca.
- **Pencarian file** — `GET /api/files/search?q=&path=`: jalan rekursif di dalam jail dari folder yang diberikan (default root), cocok substring nama (case-insensitive), kedalaman maks 6, hasil maks 200, melewati `node_modules`/`.git` dan symlink yang keluar jail. UI Files: kolom cari di atas daftar; hasil tampil seperti baris file biasa (klik folder = navigasi, file = editor/download), tombol "✕ hasil pencarian" untuk kembali.
- **Download ZIP** — `lib/zip.js` baru: penulis ZIP metode STORE yang ditulis dari nol (CRC32 tabel sendiri; local header + central directory + EOCD standar — terbaca `unzip`/Info-ZIP/Python `zipfile`). `GET /api/files/zip?path=`: file tunggal jadi zip berisi file itu; folder jadi zip berisi isinya (folder itu sendiri sebagai entri akar). Batas: maks 1000 entri & total 200MB; symlink kabur dari jail dan file tak terbaca dilewati dan dilaporkan lewat header `X-Zip-Skipped`. UI: tombol ZIP di baris folder + tombol "⬇ ZIP folder ini" di bar path. Catatan jujur: metode STORE = **tanpa kompresi**, ukuran arsip ≈ ukuran asli.
- **Restart server dari dashboard** — kartu **Quick Actions** di Dashboard: tombol Restart (dengan konfirmasi) memanggil `POST /api/system/restart`; server membalas dulu, lalu men-spawn proses server baru (detached, log ke `data/keinode.log`) dan keluar. Dashboard me-poll `/api/setup/status` dan memuat ulang sendiri begitu server baru menjawab. Server kini **selalu menulis pid-nya sendiri** ke `data/keinode.pid` saat listen (file yang sama dipakai CLI), dan listen dilengkapi **retry EADDRINUSE terbatas** — tanpa itu, proses baru hasil restart bisa crash karena port belum dilepas proses lama (bug ini ketahuan dan dibuktikan lewat tes manual restart: pid berganti, server baru menjawab).
- Smoke test diperluas: 46 pemeriksaan (37 lama + pencarian file ×3, ZIP folder & file tunggal ×3, restart tanpa auth 401, aset navbar melayang & tema ×2). Arsip ZIP juga diverifikasi manual di luar smoke dengan `unzip -l`, `unzip -p`, dan Python `zipfile` (`testzip()` bersih).

### v0.4.0

- **App Center hidup** — katalog `apps/catalog.json` naik ke format v2 dengan `kind`: `detected` (9Router — status online/offline dari probe HTTP sungguhan ke port 20128, tidak dikelola), `managed` (File Server Python di port 8000 — Start/Stop sungguhan lewat registry proses, nama proses tetap `app-python-fileserver`), dan `planned` (Nextcloud & Immich — tetap jujur belum tersedia, tanpa tombol). API baru: `GET /api/apps` kini mengembalikan status live, `POST /api/apps/:id/start|stop` hanya untuk kind `managed`.
- **Info perangkat & jaringan** — `/api/status` menambah `device` (model + versi Android dari `getprop`, null di luar Android) dan `network` (alamat IPv4 lokal non-internal + info WiFi dari `termux-wifi-connectioninfo` bila tersedia). Dashboard menampilkan kartu **Jaringan** dan model perangkat di kartu Host.
- **Autostart proses** — entri registry proses punya flag `autostart` (bisa diset saat mendaftar atau diubah lewat `PUT /api/processes` / tombol toggle di UI). Saat server boot, semua proses bertanda autostart dijalankan best-effort; kegagalan dicatat, tidak menggagalkan boot.
- **Termux:Boot** — `boot/keinode-boot.sh`: script untuk `~/.termux/boot/` agar KeiNode menyala setelah HP reboot (syarat: app Termux:Boot terpasang). `install.sh` menyalinnya otomatis bila folder boot / app Termux:Boot terdeteksi; bila tidak, installer mencetak petunjuknya.
- Smoke test diperluas: 37 pemeriksaan (29 lama + status device/network, katalog apps v2, start/stop app managed, penolakan start app planned, persistensi autostart).

### v0.3.0

- **Cloudflare Tunnel opt-in** (tab Tunnel, `lib/tunnel.js`): quick tunnel `cloudflared tunnel --url http://127.0.0.1:<PORT>` yang dikelola sebagai satu proses anak. URL publik `*.trycloudflare.com` di-parse dari output cloudflared sendiri. State hanya di memori — tunnel **tidak pernah menyala sendiri** saat server start, dan ikut mati saat server berhenti. Bila `cloudflared` belum terpasang, API & dashboard menjawab jujur `cloudflared-not-installed` (tidak ada sukses palsu).
- Smoke test diperluas: 29 pemeriksaan (25 lama + 4 tunnel: tanpa auth 401, shape status, start jujur sesuai environment, stop).

### v0.2.0

- **Terminal interaktif** lewat WebSocket yang ditulis dari nol (`lib/terminal.js`, tanpa library): shell sungguhan di tab Terminal, PTY via `script` bila tersedia, fallback pipe bila tidak.
- **Ganti password dari dashboard** — verifikasi password lama, sesi lain diputus.
- Smoke test diperluas: 25 pemeriksaan (18 lama + ganti password + WebSocket terminal).

### v0.1.1

- Fix CPU "0 core" di Android (`/proc/cpuinfo` + CPU % dari `/proc/stat`), kartu baterai jujur soal Termux:API, rapikan baris Files.

### v0.1.0

- MVP pertama: dashboard, file manager jailed, process manager, katalog Apps, CLI.

## Fitur (v0.8.0)

- **View Log, view Pengaturan (Akun/Server/Data/Sesi/Tentang + export backup + logout semua sesi), dan ikon Font Awesome 6 Free yang dibenamkan lokal** — tiga pekerjaan v0.7.0, didokumentasikan lengkap di Changelog v0.7.0 di atas.
- **Grafik riwayat, watchdog proses, wake lock, galeri foto, upload multi-file + progress, Papan Tempel, Jadwal Tugas, Mode LAN** — delapan fitur v0.6.0, didokumentasikan lengkap di Changelog v0.6.0 di atas (termasuk batasan jujurnya masing-masing).

- **Dashboard status** — hostname, platform, model perangkat + versi Android (bila `getprop` tersedia), CPU/load, RAM, disk, baterai (di Termux, lewat `termux-battery-status` bila tersedia), jaringan (IP lokal + SSID/IP WiFi lewat Termux:API bila tersedia), uptime. Auto-refresh 5 detik.
- **Navigasi dock melayang + mode gelap** — navbar bawah melayang ala iOS (blur kaca, pill aktif) untuk ke-6 tab, dan tema terang/gelap yang bisa diganti dari header dan diingat browser. Detailnya di Changelog v0.5.0.
- **Quick Actions** — kartu di Dashboard dengan tombol **Restart Server**: konfirmasi → server men-spawn penggantinya lalu keluar → halaman memuat ulang sendiri saat server baru menjawab.
- **File manager berpenjara (jailed)** — jelajah, baca/edit file teks (maks 512KB), tulis, buat folder, rename, hapus, download, upload, **pencarian rekursif** berdasarkan nama, dan **download ZIP** (file atau seluruh folder, metode STORE tanpa kompresi). Semua path dijamin tetap di dalam root.
- **Process manager sederhana** — daftarkan proses (command sebagai array, tanpa shell), start/stop/restart, lihat status & pid, dan baca log terakhir (±200 baris). Flag **autostart** per proses: proses bertanda autostart dijalankan otomatis setiap server KeiNode boot.
- **App Center (tab Apps)** — katalog dengan status live: 9Router *dideteksi* (probe HTTP ke port 20128 → badge online/offline + tombol Buka bila online), File Server Python *dikelola* (Start/Stop beneran lewat process manager, port 8000), dan tiga app **bisa dipasang beneran** lewat installer v0.11.0 (lihat Changelog): Filebrowser (unduh binary resmi + verifikasi checksum, port 8082), Syncthing (`pkg install`, port 8384), Nextcloud (installer terpandu 3 tahap, port 8081). Immich tidak ada di katalog — tidak feasible di Termux, alasannya ditulis jujur di tab Apps & `docs/app-installer-research.md`. Tombol Refresh mem-probe ulang saat itu juga.
- **CLI `keinode`** — `start`, `stop`, `status`, `logs`.
- **Terminal interaktif (tab Terminal)** — WebSocket server buatan sendiri di `lib/terminal.js` (handshake + frame RFC 6455 secukupnya, hanya Node builtins). Upgrade wajib membawa cookie sesi yang valid; tanpa login ditolak `401` sebelum upgrade. Setiap koneksi mendapat satu shell sendiri (`cwd` = root file manager, `TERM=xterm-256color`), dan sesi tidak dibatasi waktu (keputusan pemilik, v0.8.3 — putuskan sendiri dari tombol Putuskan). Frontend-nya **xterm.js** (vendored lokal di `public/vendor/`, MIT — lihat Changelog v0.8.0): emulator terminal penuh dengan resize PTY sungguhan (pesan kontrol JSON `{"type":"resize",...}`), bar tombol ekstra HP (Esc/Tab/Ctrl & Alt sticky/panah/Home/End/PgUp/PgDn/simbol), pengatur ukuran font persisten, dan tombol Salin/Tempel clipboard.
- **Ganti password** — form di tab Dashboard (section Pengaturan). Password lama diverifikasi ke hash scrypt, password baru (min 8) disimpan sebagai hash + salt baru, dan **semua sesi lain diputus**; sesi yang sedang dipakai tetap login.
- **Cloudflare Tunnel (tab Tunnel)** — quick tunnel opt-in lewat `cloudflared` (perlu dipasang terpisah: `pkg install cloudflared`). Satu tombol Start menjalankan `cloudflared tunnel --url http://127.0.0.1:<PORT server> --no-autoupdate`; URL publik `https://<acak>.trycloudflare.com` muncul di dashboard (bisa dibuka & disalin) begitu cloudflared sendiri mengumumkannya. Tab ini menampilkan status (stopped/starting/online/error), versi cloudflared, dan 100 baris log terakhir cloudflared. **Peringatan:** tunnel membuat dashboard bisa diakses dari internet dan halaman login terbuka publik — pakai password yang kuat. Tunnel tidak menyimpan state di disk, tidak menyala otomatis, dan mati saat server berhenti.

### Batasan terminal (jujur)

- Shell diutamakan berjalan di **PTY** memakai perintah `script` (util-linux — tersedia di Termux & Linux umumnya). Bila `script` tidak ada, fallback-nya shell langsung lewat pipe (**mode non-PTY**).
- Di mode PTY, frontend kini emulator terminal penuh (xterm.js) dan resize ukuran diteruskan ke PTY sungguhan — aplikasi full-screen seperti `vim`/`top`/`nano`/`htop` tampil dan berfungsi sebagaimana mestinya. Di mode non-PTY tetap **tidak dijamin**: tanpa tty, aplikasi full-screen umumnya menolak jalan atau tampil rusak, dan resize tidak berpengaruh (tidak ada tty untuk diubah).
- Shell yang dipakai terminal web sengaja bersih (`bash --norc`, fallback `zsh -f`/`sh`) dengan prompt sederhana `keinode:\w$` — konfigurasi shell login pemilik (mis. zsh + powerlevel10k) tidak dimuat di sini; shell Termux asli pemilik tidak diubah sama sekali.
- Terminal ini memberi akses shell penuh ke siapa pun yang login — sama kuatnya dengan login itu sendiri. Jangan buka KeiNode ke jaringan yang tidak dipercaya.

## Model keamanan

- **First-run setup:** saat pertama jalan belum ada akun sama sekali. Pemilik membuat username + password (minimal 8 karakter) lewat halaman setup.
- Password hanya disimpan sebagai **hash scrypt + salt** di `config/auth.json` (mode `0600`, masuk `.gitignore`). Password asli tidak pernah disimpan.
- Login menghasilkan token sesi acak yang dikirim sebagai cookie **HttpOnly**. Sesi **kedaluwarsa di server sesudah 7 hari** (v0.11.1), dan restart server selalu memutuskan semua sesi.
- Login dibatasi laju (v0.11.1): 5 kegagalan berurutan per (IP + username) mengunci percobaan berikutnya (30 detik, berlipat sampai maks 15 menit, respons 429). Verifikasi password selalu menjalankan scrypt — termasuk untuk username yang tidak dikenal (hash dummy) — dan berjalan async agar tidak membekukan server.
- Server secara default hanya bind ke **127.0.0.1** (localhost). Membukanya ke jaringan adalah keputusan sadar pemilik, bukan default.
- **Pengecualian tunnel:** fitur Cloudflare Tunnel (v0.3.0) memang membuka akses dari internet, tapi sifatnya opt-in penuh — tidak menyala otomatis, hanya menyala bila pemilik menekan Start, URL-nya acak per sesi, dan tunnel mati bersama server. Selama tunnel menyala, satu-satunya pelindung dashboard adalah login — password kuat wajib.
- File manager memakai pengecekan `realpath`: serangan `../` dan symlink yang menunjuk keluar root ditolak.
- Proses yang didaftarkan dijalankan dengan `shell: false` — command harus berupa array `["node", "app.js"]`, bukan string shell.

## Install di Termux

```bash
pkg install -y git nodejs
git clone <repo-keinode-kamu> keinode
cd keinode
chmod +x install.sh start.sh keinode
./install.sh
./start.sh
```

Lalu buka `http://127.0.0.1:8080` di browser HP, dan buat akun pertama di halaman setup.

Menjalankan di background:

```bash
./keinode start    # background + pidfile
./keinode status
./keinode logs
./keinode stop
```

### Autostart setelah reboot (Termux:Boot)

Agar KeiNode (dan proses-proses bertanda autostart) menyala sendiri setelah HP reboot:

1. Pasang app **Termux:Boot** dari sumber yang sama dengan app Termux kamu (F-Droid / GitHub Termux), lalu buka app itu minimal satu kali.
2. Salin script boot yang disediakan repo ini:

   ```bash
   mkdir -p ~/.termux/boot
   cp boot/keinode-boot.sh ~/.termux/boot/
   chmod +x ~/.termux/boot/keinode-boot.sh
   ```

   `install.sh` melakukan langkah ini otomatis bila folder `~/.termux/boot` sudah ada atau app Termux:Boot terdeteksi.
3. Reboot HP untuk membuktikan.

Script boot menunggu jaringan sebentar, mengambil wake-lock (bila `termux-wake-lock` tersedia), lalu menjalankan `./keinode start` di `$HOME/keinode` (ubah variabel `KEINODE_DIR` di script bila project kamu di tempat lain). Tanpa app Termux:Boot, folder `~/.termux/boot` tidak pernah dieksekusi — tidak ada cara lain yang jujur di Android stok.

## Pemakaian

- **Dashboard** — pantau kondisi HP server.
- **Files** — root default adalah `$HOME`. Ganti dengan env `KEINODE_ROOT=/path/tertentu`. Upload di MVP bersifat **raw-body**: klien mengirim isi file apa adanya dengan nama di query `?name=nama-file` (bukan multipart/form-data). Kolom **Cari** mencari nama file/folder secara rekursif dari folder yang sedang dibuka; tombol **ZIP** di baris folder (atau "⬇ ZIP folder ini" untuk folder yang sedang dibuka) mengunduh arsip `.zip` — ingat, tanpa kompresi (STORE), jadi ukurannya sebesar aslinya.
- **Tema** — tombol matahari/bulan di kanan atas header. Pilihan tema disimpan di browser (per perangkat), bukan di server.
- **Processes** — contoh mendaftarkan server Node lain: nama `webku`, command `["node","server.js"]`. Centang **Autostart** (atau tombol toggle di baris proses) agar proses itu ikut jalan setiap KeiNode boot.
- **Apps** — kartu katalog dengan status live: badge hasil probe/registry saat halaman dimuat (tombol Refresh untuk cek ulang). App *managed* (File Server Python) punya tombol Start/Stop; app *detected* (9Router) hanya dimonitor; app *planned* belum bisa apa-apa dan memang ditampilkan begitu.
- **Terminal** — klik "Hubungkan", lalu ketuk/klik layar terminal dan ketik langsung (di HP, ketukan membuka keyboard). Bar tombol di atas layar menyediakan Esc, Tab, Ctrl/Alt *sticky* (ketuk, lalu ketik hurufnya), panah, Home/End/PgUp/PgDn, dan simbol yang tidak ada di keyboard HP. Tombol A−/A+ mengatur ukuran font (tersimpan di browser), Salin menyalin teks terpilih, Tempel mengirim isi clipboard ke shell. Ukuran terminal menyesuaikan layar secara otomatis (termasuk saat HP dirotasi). Klik "Putuskan" untuk menutup shell.
- **Tunnel** — buka tab Tunnel, baca kotak peringatannya, lalu tekan "Start Tunnel". URL publik tampil begitu status berubah jadi `online`; bagikan hanya ke orang yang dipercaya, dan tekan "Stop Tunnel" bila sudah selesai. Bila cloudflared belum terpasang, tab ini menampilkan perintah install-nya dan tombol Start nonaktif.
- **Log** — tombol ikon dokumen di header membuka view Log: pilih sumber (Server / Tunnel / Insiden) dan jumlah baris, aktifkan auto-refresh bila mau memantau, Download untuk menyimpan baris yang tampil sebagai `.txt`, dan "Bersihkan log" (khusus log server) untuk mengosongkan `data/keinode.log`.
- **Pengaturan** — tombol ikon gear di header: ganti password (di section Akun), Mode LAN + info server, Export Backup JSON, hapus riwayat grafik / semua catatan (zona berbahaya, selalu dengan konfirmasi), dan Logout semua sesi (di section Sesi).
- **Ganti password** — di view Pengaturan, section "Akun". Setelah ganti, perangkat/sesi lain harus login ulang dengan password baru.

Konfigurasi lewat environment variable: `PORT` (default 8080), `KEINODE_HOST` (default `127.0.0.1`), `KEINODE_ROOT`, `KEINODE_CONFIG_DIR`, `KEINODE_DATA_DIR`.

## Struktur project

```
keinode/
  server.js          entry point, routing HTTP + API
  lib/
    auth.js          setup/login, hash scrypt, sesi
    status.js        status sistem + baterai Termux
    files.js         file manager jailed (realpath check)
    processes.js     registry proses + ring-buffer log + flag autostart + watchdog & insiden
    terminal.js      WebSocket server dari nol + jembatan ke shell (PTY/pipe)
    tunnel.js        pengelola proses cloudflared (quick tunnel opt-in, state in-memory)
    apps.js          App Center: probe app 'detected', kelola app 'managed' via registry proses
    zip.js           penulis ZIP metode STORE dari nol (CRC32 sendiri) untuk download folder/file
    history.js       sampler riwayat metrik 30 detik -> data/history.json (grafik dashboard)
    notes.js         Papan Tempel -> data/notes.json
    scheduler.js     Jadwal Tugas (daily/interval) -> data/schedules.json
    gallery.js       galeri foto folder standar Android (izin path terpisah dari jail files)
    settings.js      pengaturan server (Mode LAN) -> config/settings.json
  public/            frontend (index.html, style.css, app.js, fa-icons.js — file terpisah, terbaca; navbar dock melayang + tema terang/gelap via variabel CSS; fa-icons.js = ikon Font Awesome Free terbenam lokal)
    vendor/          library frontend vendored lokal (bukan kode KeiNode): xterm.min.js + xterm.min.css + addon-fit.min.js — xterm.js, MIT License, (c) The xterm.js authors
  apps/catalog.json  katalog aplikasi format v2 (kind: detected/managed/planned)
  boot/              keinode-boot.sh — script Termux:Boot untuk autostart setelah reboot
  config/            auth.json + settings.json (gitignored)
  data/              processes.json, incidents.json, history.json, notes.json, schedules.json, pid, log (gitignored)
  test/smoke.js      smoke test otomatis (zero dependency)
  install.sh         installer Termux
  start.sh           start foreground
  keinode            CLI start/stop/status/logs
```

## Tes

```bash
npm test
```

Smoke test menjalankan server sungguhan di port tes dengan folder sementara, lalu memeriksa alur setup → login → status (termasuk field device & network) → files → processes (termasuk persistensi flag autostart) → tunnel (tanpa auth 401; start menjawab jujur sesuai ada/tidaknya cloudflared di environment tes) → App Center (katalog per kind; start app belum terpasang ditolak; File Server Python di-start → port 8000 harus menjawab → di-stop) → installer v0.11.0 (katalog installable + immich absen; install-status awal; seluruh jalur validasi install: id tak dikenal, tanpa/di bawah minimum password, stage Nextcloud tidak valid/melompat; unit extractZip anti zip-slip) → watchdog (persistensi flag, endpoint insiden, unit-test logika backoff/jendela) → riwayat (401 tanpa auth + shape) → Papan Tempel (CRUD) → Jadwal Tugas (CRUD + validasi) → wake lock (dua bentuk jawaban jujur) → Mode LAN (persistensi di settings.json) → galeri (shape + root kosong) → pencarian file (substring, case-insensitive, jail) → ZIP (magic `PK`, isi folder & file tunggal) → restart tanpa auth (401) → aset frontend (penanganan tema `keinode-theme` + navbar melayang `floatingNav` ada di HTML) → info sistem → log viewer (3 sumber + penolakan source asing & clear non-server + clear server) → export backup (kunci data + definisi-saja) → hapus riwayat → aset ikon Font Awesome (tersaji, tanpa emoji folder/file) → shape baterai (dua panggilan status berurutan + `getBattery()` dua kali, bentuk jujur di semua environment) → aset vendor xterm.js (tersaji, direferensikan HTML, renderer lama hilang) → ganti password → terminal WebSocket (upgrade tanpa auth ditolak 401; dengan auth, perintah `echo` harus kembali lewat frame WS; pesan resize JSON tidak merusak sesi; input diawali `{` non-JSON tetap diteruskan) → logout semua sesi (sesi lama 401, login lagi, sesi baru berfungsi). Total 138 pemeriksaan.

## Roadmap

### Selesai

- [x] **v0.1** — MVP: dashboard monitoring (CPU/RAM/disk/baterai/jaringan), file manager terkurung (anti path traversal & symlink escape), manajer proses, katalog aplikasi, autentikasi first-run (scrypt, tanpa password default)
- [x] **v0.2** — Terminal interaktif (PTY) + ganti password
- [x] **v0.3** — Cloudflare Tunnel opt-in (tidak pernah menyala otomatis)
- [x] **v0.4** — App Center hidup: deteksi 9Router, Python File Server terkelola, info perangkat, autostart proses
- [x] **v0.5–v0.6** — Navbar melayang ala iOS, mode gelap, pencarian file, unduh ZIP, grafik riwayat, watchdog proses, galeri, unggah multi-file, papan catatan, penjadwal tugas, Mode LAN
- [x] **v0.7** — Penampil log, halaman Pengaturan, ikon Font Awesome (tanpa emoji di UI), audit mobile menyeluruh (0px overflow)
- [x] **v0.8** — Terminal xterm.js sungguhan + bar tombol mobile + mode Layar Penuh; sesi terminal tanpa batas waktu; perbaikan probe baterai
- [x] **v0.9** — Polesan UI/UX menyeluruh: design token, toast (tanpa `alert()`), skeleton loading, status meter berwarna ambang
- [x] **v0.10** — Backup & restore lengkap (ZIP, snapshot pra-restore, anti zip-slip, jadwal otomatis) + link berbagi per file (`/s/<token>`, TTL & batas unduh)
- [x] **v0.11** — Installer aplikasi sungguhan: Filebrowser & Syncthing one-click, Nextcloud terpandu 3 tahap (PostgreSQL socket-only)
- [x] **v0.11.1** — Hardening audit Top-5: rate limit login + scrypt async, sesi kedaluwarsa 7 hari, plafon zip-bomb, eskalasi SIGKILL stop proses (lihat `docs/audit-v0.11.0.md`)
- [x] **v0.11.3** — Terminal 68dvh + panel Bantuan lipat; audit susulan: Top-5 terverifikasi fixed (lihat `docs/audit-v0.11.3.md`)

### Berikutnya

- [ ] **Hardening ronde 2** (dari audit v0.11.3): rekonsiliasi proses yatim saat server restart (N1), security headers (`nosniff`/`X-Frame-Options`), cek Origin untuk WebSocket & endpoint sensitif, perbaikan race `uninstall()` (N3)
- [ ] **Vaultwarden** sebagai installer eksperimental terpandu (riset: RISKY — tidak ada binary resmi & tidak ada di repo Termux; jangan one-click)

### Diputuskan tidak

- **Immich** — tidak dapat dijalankan di Termux (butuh Docker + ekstensi database VectorChord + RAM ≥6GB). Bukti: `docs/app-installer-research.md`
- **Jellyfin & Seafile** — tidak layak di Termux, tidak masuk katalog

## Lisensi

MIT.
