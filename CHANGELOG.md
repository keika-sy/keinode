# Changelog

Riwayat versi KeiNode, terbaru di atas. Informasi lengkap project ada di
[README](README.md); berkas ini hanya mencatat perubahan per versi.

Format tiap entri: judul versi, ringkasan perubahan, lalu detailnya.
Entri lama adalah sejarah apa adanya dan tidak ditulis ulang.

## v0.47.1

- **Deploy ZIP Hosting diperkeras**: port (termasuk bentrok/tidak sah), target, dan symlink divalidasi **sebelum** folder ditukar dan diulang tepat sebelum tukar; `sites`/target symlink keluar jail ditolak; slug yang root-nya milik situs lain ditolak 409 tanpa loop konfirmasi; `create` menolak root duplikat (termasuk lewat symlink). Cadangan folder lama hanya dihapus sesudah entri situs berhasil dicatat di store — pencatatan gagal sesudah tukar mengembalikan isi lama dan menyalakan lagi situs yang sebelumnya berjalan. Deploy ulang boleh mempertahankan port-nya sendiri.
- **Sinkron tampilan**: timer debounce dibatalkan saat toggle mati/keluar/ganti akun dan memeriksa username + generasi sebelum POST, jadi tampilan akun lama tidak terkirim ke akun baru. Menghapus pengguna membersihkan catatan appearance-nya; username sama yang dibuat ulang mulai dari bawaan mati. Label menjadi **Sinkronkan tampilan ke akun** di panel, panduan, Bantuan, dan docs.
- **CLI**: `logs -f` mem-pause stdin saat berhenti; SIGINT TUI saat aksi/waitKey memulihkan raw mode tanpa menggantung; `PORT` tidak valid gagal ramah di shell/`start.sh`/server; `doctor` tanpa Node memberi petunjuk `pkg install -y nodejs`; fallback status/logs non-follow hidup lagi (tanpa `exec`); pidfile hanya mengakui `server.js` project ini (argv + cwd); installer menulis `KEINODE_DIR=$PWD` ke skrip Termux:Boot dan `doctor` memverifikasinya; tail log memakai helper seek; kehadiran `NO_COLOR` saja (termasuk kosong) menonaktifkan warna.
- **WebDAV**: semua segmen path diawali titik (`.ssh`, `.env`, `.git`, …) diblokir di PROPFIND/GET/HEAD/PUT/MKCOL/DELETE/MOVE (sumber + tujuan), termasuk root di folder titik dan symlink ke folder titik, dengan peringatan di kartu Pengaturan + panduan.
- **Proxy/Pinggy/galeri/login/trash**: `X-Forwarded-For` ditimpa IP klien socket saja (rantai palsu tidak diteruskan); ssh Pinggy mematikan pubkey/agent (`PubkeyAuthentication=no`, `IdentitiesOnly=yes`, `IdentityAgent=none`, `ForwardAgent=no`); hapus/view galeri folder bernama `*.jpg` menjawab error generik; login memotong spasi tepi username seperti setup; verifikasi Tong Sampah meng-hash per chunk 64 KB, bukan memuat berkas utuh.
- **Performa**: `/api/history?since=` memotong di server (Dashboard meminta 1 jam terakhir; tanpa `since` perilaku lama utuh, `since` rusak = 400); CPU% cache singkat + single-flight; gzip+ETag meluas ke `index.html` (tetap `no-cache`, 304 sah), xterm, fa-icons, dan font (gzip hanya bila lebih kecil); polling proses/konsol/log punya penjaga in-flight.
- **Frontend/microcopy**: form Hosting Nama+Port di atas dengan label Jalur 1 Deploy ZIP / Jalur 2 Folder yang sudah ada + keadaan sibuk deploy (kolom/zona/tombol nonaktif, `aria-busy`); sparkline widget tinggi cadangan + label **Maks** dan rentang waktu jujur; toast pindah ke atas saat sheet Lainnya terbuka; live-bar kontras di tema wallpaper/XP/95, badge **JEDA·OFFLINE** + `aria-live`; tombol galeri **Hapus permanen** / **Buat link berbagi** / **Detail berkas**; chip folder galeri fade tepi; placeholder cari pendek; tombol tema menyebut tema berikutnya; penjelasan Latar & kaca di tema berlatar tetap; Start/Stop konsisten untuk situs, `redeploy` menjadi deploy ulang, **Windows 95 Retro**.
- **Demo/docs**: label changelog demo 0.44.3 diperbaiki, hapus galeri demo benar-benar menghilangkan item + total, appearance demo memvalidasi seperti server, deploy demo memvalidasi nama/port/ZIP/ukuran/`index.html`; README + docs fitur/arsitektur/keamanan/pengembangan disinkronkan; jumlah pemeriksaan smoke dikunci assert akhir suite dan entri teratas changelog dijaga sama dengan versi package.
- **Sengaja ditinggalkan**: thumbnail server-side galeri, ZIP streaming penuh, duplikasi Dashboard widget/statusCards (keputusan desain pemilik), backdrop-blur besar, lazy-load awal, dan tes PTY penuh TUI.
- Smoke test: 836 pemeriksaan (814 sebelumnya + 21 guard perilaku v0.47.1 + 1 kunci jumlah).

## v0.47.0

- **Menu TUI `keinode`**: perintah tanpa argumen di terminal sungguhan membuka menu interaktif (panah atas/bawah atau `j`/`k`, Enter menjalankan, `q`/Ctrl+C keluar): Status, Start, Stop, Restart, Logs, Info Tunnel, Doctor, Keluar. Raw mode selalu dipulihkan (termasuk saat aksi gagal); sesudah aksi, tombol apa saja kembali ke menu. Di pipe/skrip (stdin/stdout bukan terminal) tetap usage polos seperti sebelumnya. Start/stop/restart dari menu lewat shell CLI yang sama, jadi pidfile + verifikasi identitas proses tetap satu jalur.
- **`keinode status` kaya** (`lib/cli.js`, nol dependensi, Node >= 13): versi + hostname + Node, status `running (pid …)`/`stopped`, alamat panel (+ LAN bila Mode LAN aktif), uptime perangkat (API publik lokal) dan panel (`/proc/<pid>`), CPU% delta `/proc/stat` + bar + core/load, RAM `/proc/meminfo` + bar, baterai (API publik, fallback `termux-battery-status`, jujur bila tidak tersedia), dan proses terkelola yang jalan dari `data/processes.json`. Tanpa Node, status jatuh ke bentuk lama `running (pid …)`/`stopped`.
- **`keinode doctor`**: cek Node >= 13 (peringatan EOL Node 13), port panel (menjawab/dipakai proses lain/bebas), folder `config/`+`data/` bisa ditulis, izin `config/auth.json` 0600 + akun pertama, symlink `$PREFIX/bin/keinode`, skrip Termux:Boot, baterai + saran Unrestricted, dan Mode LAN. Tiap temuan membawa saran perbaikan; kode keluar 1 hanya bila ada masalah (bukan peringatan).
- **`keinode logs [n] [-f]`**: tanpa `-f` menampilkan n baris terakhir (bawaan 100) lalu keluar; `-f`/`--follow` mengikuti log langsung (tahan rotasi/truncate, Ctrl+C berhenti). Warna per level di terminal: error merah, peringatan kuning, ok/jalan hijau. Argumen tidak dikenal ditolak dengan petunjuk. Tanpa Node, jatuh ke `tail` polos.
- **Spinner + progress**: `keinode start`/`restart` menampilkan spinner saat menunggu (terminal saja), langkah installer `[n/5]` kini dengan progress bar. `NO_COLOR`, `TERM=dumb`, atau pipe/redirect = teks polos tanpa ANSI seperti sebelumnya; perilaku instalasi/start tidak berubah.
- README, docs Mulai Cepat/Arsitektur/Pengembangan, Bantuan panel, dan demo (versi + entri changelog) diperbarui.
- Smoke test: 814 pemeriksaan (810 sebelumnya + 4 guard v0.47.0: unit helper CLI, status/doctor/logs fungsional, logs -f mengikuti + berhenti, TUI non-tty usage + spinner/progress/dokumen).

## v0.46.0

- **Deploy ZIP Hosting satu langkah**: zona tarik & letakkan (atau ketuk pilih) di kartu Situs Baru menerima ZIP berisi `index.html` di akar atau di dalam satu folder teratas (prefix dikupas), maksimal ZIP 50 MB / isi 100 MB / 2.000 berkas / 50 MB per berkas. Situs dibuat di `sites/<slug>` dan langsung Start (`POST /api/sites/deploy`, khusus pemilik). Redeploy nama yang sama wajib konfirmasi timpa (tanpa itu 409); ZIP diekstrak + divalidasi di folder staging dulu dan folder lama digeser jadi cadangan saat tukar, jadi redeploy gagal (mis. tanpa `index.html`) membuat situs lama tetap utuh dan berjalan.
- **Jeda Live + indikator koneksi Dashboard**: badge ONLINE/OFFLINE/JEDA, waktu terakhir sinkron, tombol Jeda/Lanjutkan Live yang menghentikan polling status/riwayat Dashboard (angka basi ditandai badge JEDA).
- **Sparkline widget CPU/RAM**: garis tren ±2 menit (buffer klien dari status 5 detik yang sama, tanpa polling baru) + label Max di widget CPU dan RAM.
- **Drag-and-drop unggah Berkas**: jatuhkan berkas ke daftar berkas untuk mengunggah ke folder yang sedang dibuka, memakai antrean/progress/konfirmasi timpa yang sama dengan tombol Unggah.
- **Console pemasangan diperbagus**: `install.sh`/`start.sh`/`keinode` CLI menampilkan banner smslant hijau yang sama dengan terminal web, langkah berlabel `[1/5]`–`[5/5]` di installer, cek ok/warn/info berwarna, ringkasan akhir + perintah berikutnya. Warna hanya di terminal sungguhan; `NO_COLOR` atau pipe/redirect = teks polos tanpa ANSI. Perilaku instalasi tidak berubah.
- Panduan Hosting/Berkas/Widget + Bantuan + demo (deploy ZIP disimulasikan di memori, termasuk 409 redeploy) diperbarui.
- Smoke test: 810 pemeriksaan (806 sebelumnya + 4 guard v0.46.0: deploy ZIP fungsional tersaji, redeploy 409/gagal-utuh/sah, UI Live/sparkline/drag-drop/panduan/demo, console banner/langkah/NO_COLOR).

## v0.45.0

- **Sinkron tema ke akun**: toggle **Sinkronkan tema ke akun** di kartu Tema Pengaturan (bawaan mati). Mati = perilaku lama persis, tema/preset/slider kaca/layout widget tersimpan per perangkat di localStorage. Nyala = tampilan disimpan di server per akun (`config/appearance.json`, mode 0600, tulis atomik; rute `GET/POST /api/appearance` untuk semua yang sudah masuk, catatan selalu milik username sesi — body tidak bisa menunjuk akun lain, nilai divalidasi daftar tema/preset/widget + jepit rentang slider). Perangkat lain mengambilnya saat masuk; perubahan tema/slider/widget di perangkat mana pun tersimpan (debounce 600ms). Pemilik dan pengguna terbatas masing-masing punya catatan sendiri; gambar wallpaper tetap khusus pemilik, akun terbatas memakai preset. Panduan tema/widget + Bantuan diperbarui; demo mensimulasikan rute appearance di memori browser.
- Smoke test: 806 pemeriksaan (803 sebelumnya + 3 guard v0.45.0: simpan/ambil + validasi, isolasi antar akun, UI toggle/demo/panduan).

## v0.44.5

- **Hapus galeri permanen**: tombol aksi galeri kini berlabel **Hapus** dan menghapus berkas permanen (`unlink`, validasi jail persis jalur view, khusus pemilik) sesudah konfirmasi menyebut nama dan menegaskan tidak bisa dipulihkan. Sebelumnya berkas masuk Tong Sampah root Penyimpanan sehingga tidak terlihat di kartu Tong Sampah root Home yang sedang aktif; atas pilihan pemilik jalur galeri tidak lagi memakai Tong Sampah. Tong Sampah Berkas biasa tidak berubah.
- Smoke test: 803 pemeriksaan (guard hapus galeri diperbarui menjadi permanen).

## v0.44.4

- **Widget Jam & Sapaan bersih + rata tengah**: label kecil "JAM & SAPAAN" di atas widget jam dihapus; sapaan, jam besar, dan tanggal kini rata tengah di semua tema. Identifikasi widget tetap ada untuk pembaca layar/mode edit lewat `aria-label`/`title` dan chip Tambah Widget.
- **Aksi galeri**: tombol titik tiga di tile galeri + tombol Aksi di viewer foto/pemutar membuka sheet Hapus/Unduh/Bagikan/Info. Hapus lewat `POST /api/gallery/delete` (validasi persis jalur view, khusus pemilik) memindah berkas ke Tong Sampah root Penyimpanan sesudah konfirmasi menyebut nama — bisa dipulihkan. Bagikan membuka panel link berbagi root storage; Info menampilkan jenis, ukuran, waktu, dan path `/sdcard/…`.
- Smoke test: 803 pemeriksaan (800 sebelumnya + 3 guard v0.44.4).

## v0.44.3

- **Perbaikan boot macet (regresi v0.44.2)**: panel berhenti di layar "Memuat KeiNode… Memeriksa sesi masuk." karena `updateGlassClock()` dipanggil top-level sebelum `let widgetClockEls`/`let clockPartsCache` dideklarasikan — `ReferenceError` TDZ membunuh seluruh `app.js` sebelum `checkAuth()` jalan. Deklarasi cache jam dipindah mendahului panggilan pertama. Terbukti di browser headless: sebelum fix boot tidak pernah selesai, sesudah fix boot mencapai layar masuk dan Dashboard (tema Win11, 9 widget, nol exception).
- **Penjaga boot**: script terpisah di `index.html` menampilkan pesan "KeiNode gagal dimuat" + tombol **Muat Ulang** bila spinner boot masih tampil sesudah 10 detik, supaya kegagalan muat tidak lagi diam tanpa penjelasan.
- Smoke test: 800 pemeriksaan (799 sebelumnya + 1 guard regresi boot v0.44.3).

## v0.44.2

- **Tombol panduan Dashboard dihapus**: tombol tanda tanya panduan widget yang berdiri sendiri di bawah kepala Dashboard dihapus (beserta bar-nya) supaya Dashboard bersih. Topik panduan Widget Dashboard tetap ada dan bisa dibaca di Bantuan; tombol panduan di kartu/view lain tidak berubah.
- **Optimasi responsif swarm 3 lane**: (1) polling/render Dashboard berhenti saat view/tab tersembunyi (request status+riwayat 14/mnt → 0 di view lain, segar lagi saat kembali), render widget per sumber + rAF + skip HTML sama, jam di-cache per menit; (2) backdrop-blur dimatikan di permukaan boros (widget mode edit bergoyang, panel player double-blur, sheet/drawer/dialog/toast Win11/Aero/macOS beralpha tinggi), transisi box-shadow dihapus, content-visibility daftar panjang; (3) listener sentuh/pointer passive 2→10, drag widget + player rAF/throttle, animasi keyframes 20/20 transform/opacity-only. Rasa Kaca Bening (opasitas/blur slider) tidak berubah.
- Smoke test: 799 pemeriksaan (798 sebelumnya + 1 guard v0.44.2).

## v0.44.1

- **Atur Widget pindah ke Pengaturan**: tombol **Atur Widget Dashboard** di kartu Tema Pengaturan, lompat ke Dashboard mode edit; tombol di Dashboard dihapus, **Selesai** ada di panel Tambah Widget. Bug mode edit macet tidak bisa scroll diperbaiki: widget `touch-action:pan-y`, seret hanya dari pegangan ⠿ atau tahan 350ms, gerakan sebelum tahan = gulir halaman biasa.
- Smoke test: 798 pemeriksaan (797 sebelumnya + 1 guard v0.44.1).

## v0.44.0

- **Custom widget Dashboard**: grid widget menggantikan hero statis di semua tema, susunan bawaan sama seperti sebelumnya (jam/sapaan lebar penuh, gauge CPU/RAM/Penyimpanan/Baterai, Jaringan/Uptime/Suhu/Beban). Mode edit **Atur Widget**: goyang + outline putus-putus, seret urutan sentuh/mouse (tombol naik/turun untuk keyboard), sembunyikan, ukuran kecil/lebar penuh, panel **Tambah Widget**, **Reset Bawaan**. Widget tambahan: Proses Berjalan, Server Online, Catatan Cepat, Pintasan Aksi, Speedtest Terakhir, Jadwal. Layout tersimpan per perangkat (localStorage), data dari API existing tanpa polling baru; widget pemilik/server tergerbang izin.
- Smoke test: 797 pemeriksaan (791 sebelumnya + 6 guard v0.44.0).

## v0.43.1

- **Audit tampilan swarm (5 lane)**: segmented Nama/Isi Berkas tidak menyusut/terpotong; teks aktif segmented/log Windows 95, peringatan editor, dan ikon audio terbaca (putih di tema biru pekat); kepala halaman Win11/Aero/macOS diberi scrim, deskripsi XP/95 diperkuat; gauge hero empat sejajar di 360px; danger Klasik kontras AA; outline fokus judul view dihilangkan; seek/volume pemutar transparan di tema baru; pilihan tema Aero non-aktif tidak biru penuh; segmented macOS rata wadah; Unggah Wallpaper akses keyboard.
- Smoke test: 791 pemeriksaan (790 sebelumnya + 1 guard v0.43.1).

## v0.43.0

- **Lima tema baru**: Windows 11 Fluent (akrilik terang), Windows 7 Aero (kaca glossy), Windows XP Luna (biru-hijau cerah), Windows 95 retro (abu-abu bevel), dan macOS (kaca putih + titik lampu + dock) di samping Klasik Terang/Gelap/Kaca — total delapan tema, CSS orisinal tanpa aset/logo Microsoft/Apple.
- Windows 11/Windows 7/macOS berbagi wallpaper/preset + slider kaca yang sama dengan Tema Kaca (termasuk hero jam/gauge dan terminal/editor tembus); XP/95 berlatar tetap. Pemilih tema grid kartu contoh warna, tombol header berputar kedelapan tema, tersimpan per perangkat, tanpa kedipan awal.
- Smoke test: 790 pemeriksaan (780 sebelumnya + 10 guard v0.43.0: lima tema + pemilih/versi + QA kelengkapan/a11y).

## v0.42.0

Perbaikan swarm tiga tahap (keamanan backend, frontend/editor, performa/demo/docs):

- **Keamanan backend (tahap A)**: ganti password + setup/aktifkan/nonaktifkan TOTP memakai bucket lockout login yang sama, ditambah plafon percobaan kredensial gagal per klien untuk semua username dan semaphore verifikasi scrypt (kelebihan ditolak 429, bukan diantrekan; entri terkunci tidak pernah dieviktasi). Klasifikasi SQL diperketat: `--` MariaDB hanya komentar bila diikuti spasi/kontrol, perintah klien shell (`.shell`, `\!`, `system`/`source`/`tee`/`pager`) ditolak di mana pun, fungsi penunda (`pg_sleep`/`sleep`/`benchmark`) dan klausa pengunci (`FOR SHARE`/`FOR UPDATE`, termasuk di CTE) bukan baca murni. Folder berisi berkas titik tertutup untuk pengguna terbatas (rename/hapus/trash/restore/empty), entri config/data akar tersembunyi. Pinggy memblokir port cadangan KeiNode kecuali preset panel/SSH saat ini, ssh memakai `-F /dev/null` + `BatchMode` + `ConnectTimeout`. Reverse proxy membuang header identitas (`X-Real-IP`/`CF-Connecting-IP`/`Forwarded` + header yang disebut `Connection`) dua arah dan menolak target sama dengan port ter-bind. Backup server yang melewatkan entri ditolak jelas, bukan ZIP parsial. Proses internal (hosting/aplikasi/database/SSH) tidak bisa disentuh jalur generik; input konsol tidak dicatat mentah ke log. Header CF/XFF + cookie Secure hanya dipercaya saat tunnel Cloudflare/Pinggy benar-benar online (pengunjung Pinggy berbagi satu bucket rate-limit, dinyatakan jujur). Status dashboard non-pemilik + API read tanpa SSID/BSSID/daftar interface, env proses terbatas dibuang utuh.
- **Frontend/editor (tahap B)**: mengetik di cari editor hanya menandai kecocokan terdekat (pending) tanpa memilih/mencuri fokus — Enter/Berikutnya/Sebelumnya yang memilih. URL Markdown menolak karakter kontrol C0/DEL di mana pun, rekursi render Markdown dibatasi ~50, pratinjau gagal dinyatakan apa adanya. Aksi tong sampah/editor/unggahan terikat root awalnya; pindah root menutup editor (konfirmasi bila kotor). Pemutar: `AbortError` diabaikan, seek `aria-valuetext`, kontrol tahan fokus keyboard, label kecepatan memuat nilai kini. CSS: token `--sp-5`/`--fs-lg`, segmented menyusut di 320px, `summary` min-height 44px. Dialog QR/panduan fallback tanpa `<dialog>` modal + fokus kembali. Toast error `role=alert` + durasi lebih lama, tumpukan maks 3. Helper `runBusy` anti ketuk-ganda (`aria-busy`) di berkas/server/situs/trash/backup. Routing hash per view + `document.title` + fokus judul + izin ditegakkan; tombol Kembali/Maju browser bekerja.
- **Performa backend (tahap C)**: `getprop` model/versi Android di-cache selamanya (single-flight), WiFi 30 detik, kegagalan baterai di-cache negatif 5 detik (sukses tetap 30 detik). Riwayat metrik dipersist paling sering 5 menit sekali + saat shutdown/restart. `settings.get()` di-cache per mtime+ukuran (edit tangan tetap terbaca, hasil salinan anti-mutasi). `health.json` ditulis sekali per `checkAll` dan entri layanan terhapus diprune. `app.js`/`style.css` disajikan gzip + ETag per varian encoding (`If-None-Match` cocok → 304, cache memori berkunci mtime+ukuran). Wallpaper disajikan stream, bukan buffer 5 MB per permintaan.
- **Performa frontend (tahap C)**: poller status/riwayat/tunnel berhenti saat tab tersembunyi dan tidak menumpuk permintaan yang masih terbang (muat awal/manual tetap dipaksa). Script vendor xterm + fa-icons + app.js `defer` berurutan. Thumbnail video maksimal 3 bersamaan, canvas terplafon 320px kedua sisi, gambar galeri `decoding="async"`. Sorotan baris editor hanya menyentuh baris sebelumnya + kini. Log/konsol/tunnel tidak ditulis ulang bila isinya sama. Slider Kaca diterapkan sekali per frame (rAF) dan disimpan saat geseran selesai (`change`); tema terminal ikut diperbarui langsung.
- **Demo/docs (tahap C)**: mock demo meniru tabel SQLite (`/api/databases/sqlite/tables`), backup tersimpan per server (daftar/buat/pulihkan/hapus), daftar + pilih tunnel Cloudflare, dan `stats.uptimeSec`; rute yang tidak disimulasikan menjawab 404 jujur (bukan `{ok:true}`), foto galeri tampil data-URI SVG, video/audio contoh dinyatakan tidak punya berkas sungguhan. Docs Tema Kaca/Pinggy/root Penyimpanan diselaraskan (`docs/fitur.md`, `docs/mulai-cepat.md`, `docs/arsitektur.md`, README) dan Bantuan Tema menyebut gauge CPU/RAM/Penyimpanan/Baterai + widget.
- Smoke test: 780 pemeriksaan (769 sebelumnya + 11 guard tahap C: cache status, history persist, settings mtime, health persist/prune, gzip+ETag+304, wallpaper stream, poller/defer, galeri/editor/log/glass, demo, docs/Bantuan, versi semua permukaan).

## v0.41.3

- **Cache-busting aset tampilan**: `index.html` selalu `no-cache` dan merujuk `app.js`/`style.css`/`fa-icons.js`/vendor dengan `?v=<versi>`; aset berversi yang cocok di-cache `immutable`, tanpa versi `no-cache`. Sesudah `git pull`, browser langsung mengambil tampilan baru — tidak perlu lagi menghapus data situs. Demo GitHub Pages memakai penanda versi yang sama.
- **Editor geser samping**: baris panjang tidak lagi dibungkus secara bawaan; kode digeser ke kiri/kanan dengan jari (`touch-action: pan-x pan-y`, overscroll tertahan, gutter nomor baris tetap menempel). Tombol Bungkus baris tetap tersedia.
- Smoke test: 743 pemeriksaan (742 sebelumnya + 1 guard v0.41.3).

## v0.41.2

- **Editor layar penuh Tema Kaca tidak lagi pekat**: Fullscreen API menaruh kartu editor di top layer sehingga wallpaper body tidak terlukis di belakangnya; kini kartu layar penuh membawa wallpaper/preset yang sama sebagai latarnya, toolbar/bilah alat/bilah status jadi panel kaca mengikuti slider opasitas/blur, dan permukaan kode tembus dengan lantai alpha terminal (65%) + brightness supaya tetap terbaca.
- **Gutter nomor baris lebih ramping lagi**: padding 0 4px, font 0,75em, lebar persis mengikuti digit (~21px pada font 13px untuk ≤99 baris, sebelumnya 26px), padding kolom kode diketatkan.
- Smoke test: 742 pemeriksaan (741 sebelumnya + 1 guard v0.41.2).

## v0.41.1

- **Gutter editor ramping**: lebar nomor baris dinamis mengikuti jumlah digit (minimum 2 digit, ~26px pada font 13px vs 52px sebelumnya), padding rapat, font gutter 0,8em. Kolom kode lebih lega di HP; berkas ribuan baris tetap muat.
- Smoke test: 741 pemeriksaan (740 sebelumnya + 1 guard v0.41.1).

## v0.41.0

- **Tampilan editor naik kelas**: toolbar/bilah alat berkelompok rata, nama berkas monospace, bilah cari/ganti berpanel, bilah status monospace, gutter nomor berlatar sendiri, baris aktif tersorot (kode + nomor), seleksi lebih jelas di Klasik Terang/Gelap. Di Tema Kaca permukaan editor tembus mengikuti slider opasitas/blur dengan lantai kepekatan terminal (65%) + brightness supaya terbaca. Perilaku editor tidak berubah.
- Smoke test: 740 pemeriksaan (739 sebelumnya + 1 guard v0.41.0).

## v0.40.0

- **Galeri per folder hasil pindai**: kategori bukan lagi Kamera/Pictures/Screenshots/Music tetap. Server memindai folder tingkat atas `storage/shared` + subfolder `DCIM`/`Pictures`/`Movies`/`Music`/`Download` (batas 160 folder kandidat, 30.000 entri, tanpa mengikuti symlink keluar shared, khusus pemilik seperti sebelumnya); folder berisi media langsung di dalamnya tampil sebagai chip scrollable dengan jumlah total + rincian foto/video/audio. Isi kategori hanya media langsung folder itu (tidak rekursif, jadi album tidak dobel), dimuat 60 per halaman; ganti folder/halaman berikutnya tidak memindai ulang semua folder. Bawaan folder pertama (DCIM/Camera bila ada). Parameter lama `?root=<index>` tetap diterima sebagai alias.
- **Root Penyimpanan di Berkas**: switcher Home Termux / Penyimpanan (`storage/shared` = `/sdcard`) dengan jail terpisah per root; semua operasi Berkas (daftar, baca/tulis editor, buat, unggah, unduh, ZIP, ekstrak, kompres, hapus/tong sampah per root, pencarian, pratinjau, Git, link berbagi) mengikuti root terpilih (`?root=home|storage`) dan tidak bisa menyeberang antar-root, termasuk lewat symlink/`..`. Belum `termux-setup-storage`/izin ditolak = pesan jujur. Pengguna terbatas hanya memakai root Penyimpanan bila punya izin berkas; berkas titik sensitif tetap tertutup untuk mereka dan config/data tetap dilindungi di kedua root.
- Smoke test: 739 pemeriksaan (736 sebelumnya + 3 guard v0.40.0: pindai folder/jumlah/pagination/anti-symlink-keluar + chip scrollable/demo/versi + root Penyimpanan jail terpisah).

## v0.39.1

- **Pemutar rapih di Tema Kaca**: bar atas dan kontrol pemutar tidak lagi hitam pekat — tembus kaca mengikuti slider opasitas/blur kartu dengan border terang dan radius, overlay ikut blur, tombol kaca, tombol putar besar aksen langit tembus. Baris seek bersih tanpa kotak pembungkus (track tipis membulat di Kaca). Catatan "Video di-stream…" di bawah pemutar dihapus (batas putar/codec tetap di panduan galeri + Bantuan); tema Klasik tetap neobrutalism.
- Smoke test: 736 pemeriksaan (735 sebelumnya + 1 guard v0.39.1: pemutar kaca tembus + seek tanpa kotak + catatan hilang + versi).

## v0.39.0

- **Pemutar media custom galeri**: video dan audio tidak lagi memakai kontrol bawaan browser (atribut `controls` dimatikan). Pemutar KeiNode punya tombol putar besar, baris seek dengan bagian yang sudah ter-buffer, waktu berjalan/total, judul + unduh + tutup, sebelumnya/berikutnya di daftar galeri, volume + bisu (slider volume di layar lebar), kecepatan 0,5×–2×, layar penuh untuk video, dan artwork ikon musik untuk audio. Ketuk video untuk putar/jeda; kontrol menyembunyi sendiri saat video berputar dan muncul lagi saat diketuk/digerakkan. Keyboard: Spasi putar/jeda, panah kiri/kanan ±5 detik, panah atas/bawah volume, M bisu, F layar penuh. Gaya mengikuti tema Klasik (neobrutalism) dan Kaca (transparan blur), target sentuh 44px, `prefers-reduced-motion` dihormati. Streaming HTTP Range, plafon putar 1 GB video / 200 MB audio, dan pesan error codec jujur tetap sama.
- Smoke test: 735 pemeriksaan (734 sebelumnya + 1 guard v0.39.0: pemutar custom tanpa kontrol native + versi).

## v0.38.2

- **Thumbnail video galeri benar-benar tampil**: ubin video sebelumnya hanya memakai fragmen `#t=0.1` pada `<video preload="metadata">`, yang di Chrome Android sering tidak melukis frame sehingga thumbnail kosong (bukti HP pemilik). Kini video dimuat malas (IntersectionObserver, `preload="none"` + `data-src`) saat ubin mendekati layar, di-seek eksplisit ke 0,1 detik sesudah `loadedmetadata` (dijaga durasi), lalu frame ditangkap ke canvas menjadi `<img>` thumbnail; tanda putar + label ukuran tetap. Canvas ditolak → frame hasil seek tetap tampil; codec tidak didukung/gagal (termasuk timeout 10 detik) → ikon + label "Thumbnail tidak tersedia", ubin tetap bisa diketuk. Halaman galeri berikutnya kini ditambahkan dengan `insertAdjacentHTML` supaya thumbnail yang sudah jadi tidak ter-parse ulang.
- **Segmented Berkas rapih**: pembungkus Nama/Isi dan Daftar/Galeri kini shrink-wrap persis selebar tombolnya, kolom sama lebar, satu border + satu radius (sudut tombol dipotong `overflow:hidden`), pill aktif mengisi penuh kolomnya tanpa border dobel, dan tinggi baris pencarian (segmented/kolom/Cari) sejajar 48px.
- Smoke test: 734 pemeriksaan (733 sebelumnya + 1 guard v0.38.2: seek/canvas/lazy/error-state thumbnail video + versi).

## v0.38.1

- **Caption galeri di Berkas dihapus**: teks keterangan di bawah segmented Daftar/Galeri ("Galeri menampilkan foto, video… Kosong? Jalankan termux-setup-storage…") dihilangkan atas permintaan pemilik karena membuat tampilan kurang rapih. Informasi prasyarat `termux-setup-storage` tetap tersedia di panduan topik galeri dan bagian Bantuan.

## v0.38.0

Perbaikan audit tamu langsung (akun terbatas ditinjau lewat tunnel di browser; temuan Tinggi + Sedang 1-8 diperbaiki, temuan Rendah 9-12 sengaja tidak disentuh):

- **Berkas titik sensitif tertutup untuk pengguna terbatas**: semua segmen path berawalan titik di folder utama (`.ssh`, `.gnupg`, `.config`, `.env`, `.bash_history`, `.git`, dst.) disembunyikan dari daftar Berkas, pencarian nama/isi, dan tong sampah, serta ditolak server-side (403) untuk baca/tulis/buat/ganti nama/hapus/unduh/pratinjau/unggah/ekstrak/kompres/ZIP/status Git — termasuk lewat symlink bernama biasa yang menunjuk ke sana dan entri arsip bertarget titik. Link berbagi memang sudah khusus pemilik. Pemilik tidak berubah; izin `filesRead`/`filesWrite` untuk berkas biasa tetap seperti sebelumnya.
- **Navigasi**: pindah view selalu reset scroll ke atas; ruang bawah dock melayang dicadangkan (`scroll-padding-bottom` + padding body/view) supaya konten terbawah tidak tertutup pill navigasi.
- **Muat awal**: spinner + teks "Memuat KeiNode…" sampai cek sesi selesai, bukan halaman kosong di koneksi tunnel lambat.
- **Teks sadar peran**: deskripsi Dashboard/Berkas/Panel Server, drawer, intro Panel, dan catatan konsol menyesuaikan peran — tamu tidak lagi dijanjikan speed test, aksi cepat, jadwal, backup, atau kirim perintah konsol.
- **Grafik riwayat**: skala tetap 0–100% dengan garis grid 0/50/100 berlabel, sumbu waktu mulai–selesai, dan celah garis dijelaskan sebagai sampel tidak terbaca (bukan nol) lengkap dengan jumlahnya.
- **Konsol server**: kartu konsol tergulir terlihat (`block:start` + scroll-margin di atas dock) dan judulnya menerima fokus saat dibuka.
- **Bantuan**: bagian khusus pemilik ditandai badge "Khusus pemilik" / "Sebagian khusus pemilik" untuk akun terbatas, dengan catatan penjelas di kartu pencarian Bantuan.
- **Toolbar Berkas dirapihkan**: baris lokasi (path terpotong rapi + Naik), grid aksi sama lebar (Folder Baru/Berkas Baru/ZIP/Unggah, 2 kolom di HP, 4 di layar lebar), baris pencarian segmented Nama/Isi + kolom + Cari, dan Daftar/Galeri sebagai segmented control dengan keterangan galeri di bawahnya.
- **Galeri video + audio**: MP4/WebM/MOV dan MP3/M4A/OGG/WAV/FLAC dari folder galeri yang sama plus folder Music; video tampil dengan thumbnail frame pertama (`<video preload="metadata">`), tanda putar, dan label ukuran, audio sebagai ubin musik berlabel nama/ukuran; ketuk membuka pemutar dengan kontrol di overlay yang sama. Server men-stream dengan HTTP Range (seek tanpa unduh penuh), plafon putar 1 GB video / 200 MB audio (di atas itu 413 + saran unduh), jail/root galeri dan khusus-pemilik sama seperti foto.
- Smoke test: 733 pemeriksaan (724 sebelumnya + 9 guard v0.38.0: API berkas titik tamu sungguhan; navigasi/dock/spinner; teks sadar peran; grafik; konsol+Bantuan; panduan/demo/versi; toolbar Berkas; galeri video + Range; galeri audio + folder Music).

## v0.37.1

Logo masuk tidak dobel + terminal terbaca (bukti screenshot HP pemilik):

- **Logo header disembunyikan di layar masuk/setup**: `body.auth-screen` dipasang `showAuthExtras()` dan dilepas sesudah masuk; CSS menyembunyikan `.topbar .logo` saja — logo besar hero dan tombol tema kanan atas tetap tampil, logo header kembali di dalam panel. Semua tema.
- **Terminal Kaca lebih terbaca**: lantai alpha terminal naik 25% → 65% (pra-paint + `glassTermAlpha()`) dan foreground terminal Kaca menjadi putih penuh; lapisan gelapnya kini di kontainer `.term-screen` (`--glass-term-alpha`) karena viewport xterm dipaksa bening sehingga alpha tema xterm saja tidak pernah terlihat. Tetap tembus wallpaper mengikuti slider Opasitas kartu, plafon 92%, plus `brightness(.55)` pada backdrop terminal.
- Smoke test: 724 pemeriksaan (722 sebelumnya + v0.37.1: logo header layar masuk; lantai alpha terminal 65% + versi; penjaga versi dinaikkan ke 0.37.1).

## v0.37.0

Halaman masuk naik kelas (permintaan pemilik, enam-enamnya):

- **Hero halaman masuk di semua tema**: logo besar, nama perangkat (hostname), jam besar + sapaan + tanggal menurut waktu perangkat, dan pill status publik ringkas (titik hijau Server berjalan · uptime · baterai persen/mengisi daya), rata tengah di atas kartu masuk. Klasik tetap neobrutalism, Kaca tetap kaca transparan.
- **Status publik minimal** `GET /api/public/status` (tanpa login, rate-limit 60/menit per klien): hanya `running`, `hostname`, `uptimeSeconds`, `battery {percent, charging}`, dan bendera `loginWallpaper` — tanpa IP, SSID, proses, atau data akun. Baterai dari cache/single-flight `lib/status.js` yang sama.
- **Wallpaper di halaman masuk, opt-in pemilik** (bawaan mati): centang *Tampilkan wallpaper di halaman masuk* di kartu Tema tersimpan server-side (`loginWallpaper` di `config/settings.json`, boolean ketat) dan berlaku seketika; `GET /api/public/wallpaper` menyajikan gambar hanya bila opt-in menyala, selain itu 404 generik. Rute ubahnya khusus pemilik (default-deny). Lapisan CSS `body.login-wallpaper` terpisah dari wallpaper sesudah masuk dan dilepas saat sesi aktif.
- **Ingat nama pengguna** di localStorage perangkat ini (`keinode-username`, password tidak pernah disimpan), **tombol mata** 44px Font Awesome untuk melihat password yang diketik (`aria-pressed`), **peringatan Caps Lock** lewat `getModifierState`, **animasi masuk** hero+ kartu (transform/opacity, `prefers-reduced-motion` mematikan), dan **goyang kecil** kartu saat masuk gagal. Langkah TOTP tidak berubah.
- Panduan topik `tema` + Bantuan menjelaskan halaman masuk dan opt-in wallpaper; demo mock meniru status publik + opt-in.
- Smoke test: 722 pemeriksaan (718 sebelumnya + v0.37.0: status publik minimal tanpa IP/SSID/proses; opt-in wallpaper bawaan mati 404 → dinyalakan pemilik 200 → dimatikan 404; penanda UI jam/sapaan/logo/status/mata/Caps Lock/ingat pengguna/animasi/goyang; panduan/Bantuan/demo/versi; penjaga versi dinaikkan ke 0.37.0).

## v0.36.3

Terminal tembus pandang + widget Dashboard Kaca (permintaan pemilik):

- **Terminal Kaca tembus wallpaper**: xterm `allowTransparency: true`, tema terminal bersama (`terminalTheme()` di public/app.js) — di Tema Kaca latar `rgba(10,13,18,alpha)` dengan alpha mengikuti slider Opasitas kartu berlantai 25% berplafon 92% (`--glass-term-alpha`, diterapkan pra-paint), kursor/seleksi aksen langit; instance tab terbuka terdaftar dan diperbarui langsung saat slider/tema berubah. Kontainer `.term-screen` + viewport xterm bening dengan backdrop blur kartu. Tema Klasik tetap pekat `#16130e`, palet ANSI/banner/prompt tidak berubah. Editor tidak diubah.
- **Widget Dashboard Kaca**: gauge Penyimpanan + Baterai (invert: rendah = peringatan) melengkapi CPU/RAM dalam satu baris empat, plus widget kecil Jaringan (IP/SSID), Uptime, Suhu baterai, Beban CPU dari `/api/status` yang sama; data tidak tersedia tampil `—`. Hero tetap hanya di Tema Kaca, Klasik tidak berubah.
- Smoke test: 718 pemeriksaan (715 sebelumnya + v0.36.3: allowTransparency/alpha lantai 25%/live semua tab/klasik pekat; gauge+widget+data jujur; panduan/demo/versi; penjaga versi dinaikkan ke 0.36.3).

## v0.36.2

Blur kartu Tema Kaca bisa diatur (bukti HP pemilik: Opasitas kartu 5% + Blur latar mati, kartu tetap terlihat seperti cucian warna pekat):

- **Akar masalah**: kartu/dock selalu memakai `backdrop-filter: blur(18px) saturate(1.5)`; toggle blur lama hanya melembutkan lapisan wallpaper (`body::before`), bukan kartunya. Pada alpha 5% yang terlihat adalah wallpaper terblur berat + saturasi, terbaca sebagai permukaan pekat.
- **Slider Kekuatan blur kartu 0-30px** (bawaan 18px, tersimpan `cardBlur` di `keinode-glass`, nilai lama tanpa kunci ini = 18px): `backdrop-filter` kartu/dialog/sheet/drawer/toast/dock kini `blur(var(--glass-card-blur)) saturate(var(--glass-card-saturate))`; saturasi 1.5 hanya saat blur > 0, pada 0px saturasi 1 (mati) sehingga wallpaper tampil tajam apa adanya menembus kartu. Nilai tersimpan diterapkan sebelum paint pertama.
- Toggle lama tetap, labelnya diluruskan menjadi **Blur wallpaper**. Panduan topik `tema` + Bantuan menjelaskan beda keduanya.
- Smoke test: 715 pemeriksaan (713 sebelumnya + v0.36.2: slider/clamp/bawaan/label px; var CSS + saturasi mati di 0 + versi; penjaga versi dinaikkan ke 0.36.2, penanda historis v0.36.0 disesuaikan ke bentuk var).

## v0.36.1

Transparansi Tema Kaca yang benar-benar terasa (bukti HP pemilik: wallpaper sendiri tampil bagus, tetapi slider opasitas "kayak gak bisa di atur"):

- **Rentang slider diperlebar**: Opasitas kartu 5-95% (sebelumnya 35-95%, terlalu pekat dan sempit — di atas backdrop blur perubahannya nyaris tidak terlihat). Bawaan pengguna baru 55%; nilai tersimpan lama tetap dihormati, hanya dijepit ke rentang baru. Kegelapan latar tetap 0-85%.
- **Semua permukaan ikut slider** (public/app.js `applyGlassVars` + public/style.css): variabel turunan `--glass-nav-alpha` (dock melayang, +10%), `--glass-input-alpha` (input, +20%), dan `--glass-code-alpha` (terminal/editor/log, +20% berlantai 45% supaya teks kode tetap terbaca) menggantikan rgba tetap .66/.72/.82 yang sebelumnya menahan efek slider; kartu/dialog/sheet/drawer/toast sudah lewat `--card`, tombol header dan baris daftar kini turunan `--glass-card-alpha`. Transisi background di Tema Kaca dimatikan supaya perubahan terlihat seketika saat slider digeser, label persen tersinkron, dan nilai tersimpan diterapkan sebelum paint pertama.
- Panduan topik `tema` menyebut rentang 5-95% secara eksplisit.
- Smoke test: 713 pemeriksaan (711 sebelumnya + v0.36.1: rentang slider 5-95 + clamp + bawaan 55 + permukaan turunan; penjaga versi dinaikkan ke 0.36.1).

## v0.36.0

Tema Kaca — tema ketiga di samping Klasik Terang/Gelap:

- **Tema Kaca** (public/style.css, semua aturan `[data-theme="glass"]`): gelap transparan orisinal — kartu charcoal tembus pandang dengan backdrop blur + saturasi, border terang 1px, radius 18px, bayangan lembut (tanpa bayangan keras/border tinta neobrutalism), aksen langit `#7cc4ff`, label kartu kapital kecil, dock kaca melayang. Terminal, editor, dialog Panduan, sheet, drawer, toast, tabel, input, dan badge ikut terbaca; `prefers-reduced-motion` tetap dihormati. Tema Klasik tidak diubah.
- **Pilihan tema**: kartu Tema di Pengaturan (Klasik Terang / Klasik Gelap / Kaca) + tombol header berputar Terang → Gelap → Kaca. Tersimpan per perangkat di localStorage `keinode-theme`; nilai lama `light`/`dark` tetap sah (migrasi), belum pernah memilih tetap mengikuti tema sistem.
- **Wallpaper**: enam preset gradasi orisinal (Pegunungan, Tengah Malam, Aurora, Senja, Hutan, Grafit) + unggah gambar sendiri JPEG/PNG/WebP — diperkecil di perangkat ke sisi terpanjang maksimal 1600px, disimpan server di `data/wallpaper.*` (lib/wallpaper.js, maksimal 5 MB, mime + magic bytes divalidasi, atomik, mode 0600), disajikan terautentikasi khusus pemilik, dapat dihapus. Folder `data/` tetap tertutup dari Berkas. Slider kegelapan latar, opasitas kartu, dan toggle blur tersimpan di `keinode-glass` dan hanya berlaku pada Tema Kaca.
- **Dashboard Kaca**: jam besar, sapaan menurut waktu lokal (Selamat pagi/siang/sore/malam), tanggal, dan gauge lingkaran SVG CPU + RAM dari data status yang sama. Semua kartu info lama tetap ada; hero hanya tampil pada Tema Kaca.
- Panduan topik baru `tema` (43 topik) + Bantuan Pengaturan; demo mock endpoint wallpaper (di memori browser).
- Smoke test: 711 pemeriksaan (703 sebelumnya + v0.36.0: tiga pilihan tema + migrasi, enam preset + unggah 1600px + slider, jam/sapaan/gauge, Klasik utuh, wallpaper 401/mime-magic 400/413, unggah+disajikan terautentikasi, hapus bersih, panduan/demo/versi; penjaga versi dinaikkan ke 0.36.0).

## v0.35.2

Perbaikan alamat HTTP Tunnel Pinggy dari bukti HP pemilik:

- **Dashboard Pinggy bukan alamat publik** (lib/pinggy.js): mode HTTP mencetak baris upsell "...Upgrade to Pinggy Pro... https://dashboard.pinggy.io" sebelum alamat tunnel asli, dan parser mengambil kecocokan pertama sehingga kartu menampilkan dashboard.pinggy.io sebagai alamat publik. Host dashboard/pemasaran Pinggy (dashboard/www/api/docs/blog/help/support/app/account/login di pinggy.io) kini ditolak; domain tunnel `free.pinggy.net` diterima selain `run.pinggy-free.link`. Bila satu baris memuat beberapa calon, host tunnel gratis diutamakan; antarbaris alamat tunnel pertama yang sah dipertahankan sehingga alias kedua Pinggy tidak mengganti alamat yang sudah tampil.
- **Petunjuk kartu Pinggy** tidak lagi tertinggal "Menyambung ke Pinggy…" saat status sudah Berjalan — berubah menjadi pemberitahuan tunnel berjalan dan alamat siap dipakai, tanpa menimpa pesan salin/error lain.
- Smoke test: 703 pemeriksaan (700 sebelumnya + v0.35.2: dashboard/pemasaran ditolak + free.pinggy.net diterima + host tunnel diutamakan, urutan log HTTP asli screenshot menghasilkan alamat run.pinggy-free.link yang stabil, petunjuk Menyambung berubah saat online; penjaga versi dinaikkan ke 0.35.2).

## v0.35.1

Perbaikan Tunnel Pinggy dari bukti HP pemilik:

- **Parser alamat Pinggy** (lib/pinggy.js): alamat gratis asli berbentuk `tcp://<acak>.run.pinggy-free.link:<port>`, sedangkan parser v0.35.0 hanya mengenal `*.pinggy.*` — tunnel tersambung (log menampilkan alamatnya) tetapi status macet "Memulai..." dan alamat publik kosong. Domain yang diterima kini pinggy.io, pinggy.online, pinggy.link, dan pinggy-free.link termasuk subdomain bertingkat `run.*`, untuk mode TCP (`tcp://host:port`) dan HTTP (`https://host`); host server `free.pinggy.io:443` tetap ditolak supaya tidak tertukar alamat publik. Status berubah menjadi berjalan begitu alamat ter-parse.
- **Log ssh Pinggy** di kartu membungkus baris panjang (`white-space:pre-wrap;word-break:break-all`) — sebelumnya baris alamat/peringatan terpotong horizontal di HP.
- Contoh host di Panduan dan alamat demo diselaraskan ke bentuk `*.run.pinggy-free.link`.
- Smoke test: 700 pemeriksaan (698 sebelumnya + v0.35.1: parser baris asli screenshot termasuk "Allocated port 9", "You are not authenticated.", "Your tunnel will expire in 60 minutes.", status online dari urutan output asli, CSS log membungkus; penjaga versi dinaikkan ke 0.35.1).

## v0.35.0

Tunnel Pinggy — gratis tanpa akun, ±60 menit:

- **Kartu Tunnel Pinggy** di halaman Tunnel (lib/pinggy.js): menjalankan `ssh -p 443 -R0:localhost:<port> tcp@free.pinggy.io` (mode TCP, alamat `host:port` untuk SSH/layanan non-web) atau `qr@free.pinggy.io` (mode HTTP, URL https untuk panel/situs) dengan argv tetap tanpa shell, `StrictHostKeyChecking=accept-new`, `ServerAliveInterval=30`, `ExitOnForwardFailure=yes`. Preset Panel KeiNode (port panel) dan SSH Termux (port SSH terkonfigurasi), port lokal manual, Start/Stop, status, alamat publik ter-parse dari output ssh/Pinggy (ANSI dibuang, host server `free.pinggy.io:443` tidak tertukar alamat publik) + tombol Salin, hitung mundur kedaluwarsa, dan log ssh ring buffer.
- **Batas gratis jujur**: ±60 menit lalu putus — status menjadi Kedaluwarsa, alamat lama mati, tidak ada auto-restart; alamat berubah tiap sambungan dan itu dinyatakan di kartu, Panduan, dan Bantuan. `ssh` belum terpasang dinyatakan dengan perintah perbaikannya (`pkg install openssh`).
- **Keamanan**: rute `/api/pinggy*` khusus pemilik (default-deny lib/permissions.js), port database 3306/5432 diblokir seperti rute publik, peringatan password kuat panel/SSH di kartu, tunnel tidak pernah autostart, stop/shutdown/restart KeiNode membunuh process group ssh.
- Panduan topik baru "Tunnel Pinggy" (42 topik), Bantuan Tunnel & Mode LAN + Pemecahan Masalah dilengkapi, demo mock endpoint Pinggy, README/docs fitur diperbarui.
- Smoke test: 698 pemeriksaan (689 sebelumnya + v0.35.0: parser alamat HTTP/TCP + ANSI, validasi port + blokir database, stub ssh palsu start/online/stop + argv persis, rute tanpa auth 401, kartu/panduan/demo; penjaga versi dinaikkan ke 0.35.0).

## v0.34.2

Perintah `keinode restart`:

- **Subcommand restart** — `keinode restart` menghentikan KeiNode yang jalan (hanya pid terverifikasi dari pidfile, logika yang sama dengan `stop`), menunggu sampai prosesnya benar-benar berhenti (polling, maksimal 20 detik) supaya start berikutnya tidak menabrak port yang belum dilepas shutdown anggun, lalu menyalakan lagi lewat jalur `start` yang sama. Bila 20 detik belum berhenti, restart dibatalkan dengan pesan jelas dan pidfile dibiarkan utuh supaya `status`/`stop` tetap menunjuk proses itu. Bila KeiNode belum jalan, `restart` langsung menyalakannya dan mengatakannya terus terang ("KeiNode belum jalan — menyalakan...").
- CLI `keinode` dirapikan jadi fungsi `do_start`/`do_stop`/`do_restart` dengan satu sumber kebenaran `running_pid`, tanpa duplikasi logika bunuh; teks pakai kini `keinode {start|stop|restart|status|logs}`.
- Smoke test: 689 pemeriksaan (687 sebelumnya + v0.34.2: restart saat berhenti menyalakan server, restart saat jalan mengganti pid dan tetap HTTP 200; penjaga versi dinaikkan ke 0.34.2).

## v0.34.1

Perintah `keinode` dari mana saja — installer memasang symlink ke `$PREFIX/bin`:

- **Symlink `$PREFIX/bin/keinode`** — di Termux (`$PREFIX` terisi dan `$PREFIX/bin` ada), `install.sh` membuat symlink `$PREFIX/bin/keinode` -> CLI project, jadi `keinode start`, `keinode status`, `keinode logs`, dan `keinode stop` jalan dari folder mana pun tanpa `cd ~/keinode` dulu. Idempoten: dijalankan ulang melaporkan sudah terpasang, symlink lama yang menunjuk folder project lain diperbarui, dan berkas biasa yang sudah ada di sana **tidak pernah ditimpa** (installer memperingatkan; hapus sendiri bila memang bukan berkas penting, lalu jalankan lagi). Di luar Termux tidak ada yang dipasang. Melepas perintahnya cukup `rm $PREFIX/bin/keinode`.
- **Resolusi symlink di CLI** — `keinode`, `start.sh`, dan `install.sh` mengikuti rantai symlink secara portabel (loop `readlink` satu langkah, tanpa `readlink -f`) untuk menemukan folder project, termasuk symlink relatif dan panggilan lewat PATH; pidfile/log tetap di `data/` folder project, bukan di `$PREFIX/bin`.
- Smoke test: 687 pemeriksaan (684 sebelumnya + v0.34.1: installer membuat symlink di PREFIX sementara + idempoten + berkas asing tidak ditimpa, dan CLI lewat symlink dari cwd lain start/status/stop di port tes; penjaga versi dinaikkan ke 0.34.1).

## v0.34.0

Perbaikan audit frontend + panduan + demo + docs temuan 10–14, 36–42, 52–54, ditutup temuan 43 (symlink Berkas) + 51 (infra tes) — seluruh 54 temuan audit selesai:

- **Sesi kedaluwarsa kembali ke layar masuk (10)** — 401 dari endpoint mana pun ditangani terpusat di `api()` frontend: panel kembali ke layar masuk lewat `checkAuth()` dengan pesan "Sesi berakhir", endpoint login/setup/logout dikecualikan supaya tidak berputar, banyak 401 serentak hanya memicu satu pemeriksaan, dan polling status/riwayat berhenti bersama sesi.
- **Panduan Telegram langkah nyata (11)** — `/newbot` di @BotFather (nama + username berakhiran bot + token), bot wajib diajak bicara/dimasukkan grup dulu, chat ID pribadi dari @userinfobot atau `getUpdates`, chat ID grup negatif berawalan `-100`; tercermin di Panduan, kartu, dan Bantuan.
- **Username admin katalog (12)** — Filebrowser dan Nextcloud masuk sebagai `admin` (yang dibuat hanya password-nya) di katalog, Panduan Katalog, Bantuan, dan formulir pasang; Syncthing ditambah catatan pairing perangkat (Add Remote Device + setujui kedua sisi + bagikan folder).
- **Syarat Termux:API ditulis lengkap (13)** — aplikasi Termux:API dari sumber yang sama dengan Termux + `pkg install termux-api` untuk baterai, Wake Lock, dan notifikasi; `termux-setup-storage` untuk galeri. Diperbarui di empat topik panduan, kartu, dan Bantuan.
- **Demo: pencarian isi + jadwal (14)** — mock `search-content` berbentuk persis API asli (`query/path/matches[{path,line,snippet}]/scanned/skipped/truncated` dan benar-benar mencari isi contoh); jadwal mock memakai `mode/time/intervalMinutes` dengan semantik aslinya (hanya menyalakan, daily zona waktu HP, interval minimal 5) termasuk buat/ubah/hapus simulasi.
- **Klaim repo privat basi dibersihkan (36)** — UI, Panduan Pembaruan, Bantuan, `lib/updates.js` (404 kini `no-release`: belum ada rilis diterbitkan), dan header `lib/changelog.js` menyatakan repo publik tanpa token.
- **Docs diselaraskan (37)** — jumlah tes pengembangan diperbarui, roadmap rilis publik dicentang, kontradiksi SSH kunci-saja vs panduan `passwd` diluruskan (password dulu, kunci opsional) di docs + kartu SSH, arsitektur memuat `compat.js` + `node-version.js`, dan font Archivo + Space Grotesk **ter-vendor lokal** (`public/vendor/fonts/` woff2 subset latin, SIL OFL 1.1, MIME `font/woff2` di server) menggantikan CDN Google Fonts — klaim offline kini benar-benar berlaku untuk font.
- **Race frontend (38)** — penjaga urutan untuk `runSearch`, `openEditor`, dan `refreshConsoleLog` (hasil lama yang selesai belakangan tidak menimpa yang baru); ketikan konsol selama pengiriman tidak tertelan (kolom hanya dikosongkan bila isinya masih persis yang terkirim).
- **Salin jujur (39)** — `copyText()` terpusat mengembalikan boolean (clipboard API lalu fallback `execCommand` yang hasilnya diperiksa); semua jalur salin melaporkan kegagalan apa adanya, terutama token API/secret webhook sekali-tampil dan URL koneksi database berpassword sekali-tampil.
- **Contoh konkret panduan (40)** — jalur menu dashboard Cloudflare untuk token konektor (Networks > Tunnels) dan token API (My Profile > API Tokens, izin Tunnel/DNS terbatas domain), contoh `curl -H "Authorization: Bearer …"`, contoh verifikasi HMAC webhook constant-time atas body mentah, `cp -r` + contoh `manifest.json` plugin, langkah membuat pengguna terbatas, contoh autentikator TOTP + parameter SHA-1/6 digit/30 detik, dan password sesudah restore adalah password dari backup.
- **Aksesibilitas (41)** — jebakan fokus + fokus kembali ke pembuka untuk sheet Lainnya, drawer, dan overlay galeri; label Unggah/Pulihkan dapat dioperasikan Enter/Spasi; label input yang hilang (pencarian, link berbagi, konsol, berkas) dilengkapi; `aria-current="page"` di dock/sheet/drawer; error login `role="alert"`.
- **Demo tidak drift (42)** — kesehatan berbentuk `status: 'up'` + `checkedAt` ISO (situs, proses, `/api/health`, cek manual), pemetaan proxy mock punya `id`/`label` dan tes proxy berbentuk asli, katalog demo memuat 9Router + peringatan penuh Server Berkas Python, catatan versi mock terkini, unduh (tautan/ZIP folder/ekspor/diagnostik/Backup Lengkap) dan unggah (XHR progress) disimulasikan menghasilkan berkas/daftar nyata alih-alih 404 GitHub Pages, ikon `site.webmanifest` berpath relatif + `start_url`/`scope` relatif.
- **Microcopy + token (52)** — `--fs-small` terdefinisi; glosarium dikunci Start/Stop untuk proses terkelola dan Nyalakan/Hentikan untuk Tunnel/proxy; deskripsi view + drawer diperbarui mengikuti fitur; daftar unggah diganti per antrean, bukan menumpuk; kegagalan QR terlihat dengan arahan salin manual; tema awal mengikuti `prefers-color-scheme` bila belum ada pilihan tersimpan.
- **Celah panduan ditutup (53)** — Bantuan Terminal dilengkapi (Salin/Tempel, layar penuh, putus sambungan, khusus pemilik) tanpa mengembalikan tombol panduan terminal; Pemecahan Masalah menambah galeri kosong, speed test gagal/kecil, plugin tidak muncul/error, dan port sudah dipakai; zona waktu jadwal (HP ini), batas sesi 10 **per pengguna** (+ plafon 100), dan catatan kredensial repo Git privat.
- **README + arsip (54)** — pembedaan modul bawaan Node.js (backend) vs aset frontend ter-vendor lokal (xterm, font, ikon FA) ditulis eksplisit; riset installer dan laporan audit lama diberi label arsip sejarah.
- **Symlink Berkas dioperasikan sebagai tautan (43)** — ganti nama, hapus, dan tong sampah kini bekerja pada tautannya sendiri, bukan targetnya (`resolveLinkSafe`: rantai folder induk tetap wajib di dalam jail, komponen terakhir tidak diikuti). Tautan menggantung, menunjuk keluar jail, atau menunjuk ke config/data bisa dibersihkan/dipulihkan sebagai tautan tanpa menyentuh target; payload tong sampah tautan menggantung dikenali lewat lstat dan meta mencatat `symlink`. Akar jail tidak dapat diganti nama/dihapus/dibuang, tidak ada yang boleh diganti nama menjadi akar atau ke lokasi terlindungi (config/data + folder pemuat rahasia), folder tidak dapat dipindah ke dalam dirinya sendiri, dan daftar Berkas menandai entri `symlink` (label "(tautan)" di UI, bentuk sama di demo). DELETE/MOVE WebDAV mengikuti aturan yang sama. Baca/tulis/unduh tetap mengikuti tautan di dalam jail seperti sebelumnya.
- **Infra smoke test tidak flaky (51)** — port panel, instans kedua, proxy, dan WebDAV tes dipilih ephemeral (bukan 18099/18101/18100/18083 tetap) dengan retry spawn bila port keburu diambil; stdout/stderr server anak dikonsumsi ke buffer cincin supaya pipa penuh tidak memblokir server; penghentian anak SIGTERM lalu ditunggu keluar (SIGKILL hanya sesudah tenggat, itu pun ditunggu) sebelum folder temp dihapus; env anak dibangun dari daftar putih dengan HOME/TMPDIR di folder temp + `KEINODE_TEST=1` juga di proses tes (unit notifikasi yang menguji jalur kirim memakai `testMode:false` eksplisit + exec palsu); tidur tetap yang bisa diobservasi diganti polling berbatas (`waitFor`: stop proses, python-fileserver, prompt/resize terminal, lockout WebDAV, konkurensi speed test, pembunuhan pohon terminal, kunci tulis). Tidur yang memang mengukur waktu (TTL, sampler statistik, masa tenggang SIGKILL) tetap tidur.
- Smoke test: 684 pemeriksaan (665 sebelumnya + 19 v0.34.0 per temuan; penjaga versi lama dinaikkan ke 0.34.0 dan alasan 404 pembaruan mengikuti perilaku baru temuan 36).

## v0.33.0

Perbaikan audit backend temuan 15–35 (SEDANG) + backend 44–50:

- **Cookie sesi (15)** — lewat Tunnel HTTPS cookie bernama `__Host-keinode_session` + `Secure` (hanya dipercaya dari peer loopback saat Tunnel aktif dan skema https terverifikasi); LAN HTTP tetap cookie polos karena browser menolak `Secure` di HTTP — risiko berbagi alamat yang sama didokumentasikan di Panduan Mode LAN, Bantuan, dan `docs/keamanan.md` (jangan jalankan aplikasi tak tepercaya di alamat yang sama; pakai hostname khusus panel).
- **SQL per mesin (16)** — strip literal mengikuti mesin (backslash bukan escape di SQLite/PostgreSQL biasa, `E'…'` PostgreSQL, komentar `#` hanya MariaDB, dollar-quote hanya PostgreSQL, kurung siku hanya SQLite); `LOAD DATA`, `LOAD XML`, `HANDLER`, `SELECT … INTO OUTFILE/DUMPFILE` ditolak di semua mode.
- **Rotasi secret peringatan (17)** — sesudah kirim webhook/Telegram konfigurasi dimuat ulang dan hanya field status yang ditulis; snapshot basi tidak menimpa rotasi. Peta dedupe dipangkas 100 entri.
- **Batas masuk (18)** — `CF-Connecting-IP`/`X-Forwarded-For` hanya dipercaya dari loopback saat Tunnel benar-benar aktif; bucket global per username (60 kegagalan, lebih longgar dari per-klien 5 supaya penyerang tidak mudah mengunci pemilik) menutup bypass rotasi alamat.
- **Port WebDAV kustom (19)** — port WebDAV aktif ikut terlarang dinamis untuk proxy, rute publik, situs, SSH, dan pengaturan; 8083 bawaan tetap terlarang, WebDAV sendiri boleh kembali ke sana.
- **Revalidasi auth (20)** — ganti password dan perubahan TOTP memvalidasi ulang sesi + hash (+ secret TOTP) sesudah await scrypt.
- **Clone starter (21, 26)** — hanya https port 443 tanpa kredensial ke host publik (IP literal privat/loopback/metadata dan hasil DNS non-publik ditolak; git me-resolve ulang saat menyambung sehingga DNS rebinding TOCTOU tidak bisa dipin penuh — risiko sisa dinyatakan apa adanya). Folder tujuan menolak subpohon secret dan `.ssh` di segmen mana pun.
- **Adopsi proses (22)** — pid lama hanya diadopsi bila waktu-mulai proses + boot-id cocok (entri lama tanpa sidik jari diadopsi sekali lewat argv+cwd persis lalu sidik jarinya dicatat); restore membuang `lastPid` dan sidik jarinya.
- **Restore berstaging + rollback (23)** — restore backup server mengekstrak/memvalidasi ZIP di staging sebelum mengosongkan folder server dan rollback dari snapshot pra-restore bila salin gagal; restore Backup Lengkap rollback config+data bila gagal di tengah.
- **Installer (24, 46)** — SHA256 Filebrowser v2.63.23 dan Nextcloud 35.0.3 dipin di kode dan diverifikasi sebelum checksum resmi sebagai cross-check; redirect https→http dan skema lain ditolak. Paket Syncthing/Nextcloud lewat manajer paket Termux tetap mengandalkan kepercayaan manajer paket. Password database Nextcloud di-escape literal dollar-quote PostgreSQL lewat stdin, bukan argv.
- **Jadwal (25)** — muatan dinormalisasi (interval dijepit minimum 5 menit, entri rusak dibuang, maks 200), proses internal terlarang ditolak dan tidak pernah due, jadwal harian yang menitnya terlewat dikejar hari yang sama (yang baru dibuat sesudah jamnya menunggu besok).
- **Log (27, 50)** — baris log dicap 8 KB, ekor log dibaca via seek, dan `StringDecoder` per aliran di proses/installer/runtime/database/tunnel/terminal membuat karakter multibyte terbelah chunk tetap utuh.
- **SSH (28)** — status autentikasi password dibaca dari konfigurasi efektif termasuk `Include` (nilai global pertama menang); blok `Match`/Include tak terbaca dinyatakan tidak diketahui, tanpa direktif memakai bawaan OpenSSH aktif. Peringatan bind semua antarmuka menonjol di kartu SSH + `bindWarning`/`listenAddress` di API dan demo.
- **Laporan backup dilewati (29)** — symlink/folder kosong/tak terbaca/berkas khusus dihitung, masuk manifest, tampil di UI sesudah unduh manual (header `X-KeiNode-Backup-Skipped`), dan tercatat di log/notifikasi backup otomatis.
- **Hapus async (30)** — `rmrfSync` meng-chmod pohon readonly sebelum menghapus; jalur HTTP memakai `rmrfAsync` supaya event loop tidak membeku.
- **httpFetch (31)** — redirect beda origin membuang `Authorization`/`Cookie`/`Proxy-Authorization`, gzip/deflate dibuka, body dicap (bawaan 16 MB sesudah dekompresi), respons terputus ditolak.
- **Node 13 (32, 49)** — penjaga statis diperluas (logical assignment, numeric separator, private field, top-level await, `Object.hasOwn`, `structuredClone`, `randomUUID`, `fs.cp`, `Blob`, `URL.canParse`, `findLast`, `toSorted`, dan sejenisnya) dan mencakup `scripts/*.js` + contoh plugin hello (demo/mock adalah kode browser, tidak dipindai). Kartu disk fallback `df -kP` di Node 13, `headersTimeout` 60 detik (`requestTimeout` 0 disengaja untuk unggahan LAN besar, plafon per rute tetap berlaku), zipread menghormati plafon 0 eksplisit + ZIP64 + nama CP437, base64url divalidasi ketat.
- **Ketahanan panel (33, 35)** — handler `unhandledRejection` (panel tetap hidup) dan `uncaughtException` (log + keluar), flag backup otomatis/ambang reset di `finally`, handler sinyal dan restart menangkap penolakan. Pidfile dibersihkan saat shutdown hanya bila milik proses itu; CLI `keinode` memverifikasi cmdline `/proc` sebelum membunuh/melaporkan pid (tanpa `/proc` terbaca pidfile dianggap basi, tidak dibunuh).
- **TOCTOU (44)** — berkas sementara nama acak + `O_EXCL` di seluruh penulis temp, unggahan memvalidasi ulang jail/secret sesudah fsync sebelum rename, link berbagi membuka berkas dulu lalu `fstat` + cek dev/ino + secret sebelum streaming dari fd.
- **Diagnostik + kunci tulis (45)** — sensor token mentah `kn_`, `whsec_`, bot Telegram, JWT, GitHub, AWS, Google, dan password database (`PGPASSWORD`, `DATABASE_URL`, `password=…`); peta kunci tulis berkas dipangkas sesudah selesai.
- **Registry + ZIP (47)** — unduhan backup menolak symlink dan mewajibkan realpath di dalam folder backup; definisi aplikasi terdaftar divalidasi ulang ke katalog sebelum start (binary absolut wajib ada + executable); `lanMode` hanya boolean `true` sungguhan; ZIP menolak nama backslash/absolut/drive/`..` dan plafon ditegakkan selama arsip tumbuh.
- **Cache + probe + PATH (48)** — snapshot `/proc` bersama 2 detik untuk daftar proses (proses baru memicu pindai ulang), situs Hosting wajib penanda `X-KeiNode-Hosting` saat cek kesehatan dan aplikasi dikenal dicek penandanya (server pengguna dan 9Router tetap generik — dinyatakan apa adanya), binary PATH diselesaikan ke path absolut di titik spawn utama.
- **Demo** — mock v0.33.0 memuat bentuk `bindWarning`/`listenAddress` SSH dan catatan versi baru.
- Smoke test: 665 pemeriksaan (648 sebelumnya + 17 v0.33.0 per temuan; dua cek XFF lama ditulis ulang ke perilaku baru temuan 18, fixture zip-slip kini menambal byte nama karena penulis ZIP menolak traversal).

## v0.32.0

Perbaikan audit backend temuan 1–9 (KRITIS+TINGGI):

- **TAR.GZ berplafon di Node 13 (temuan 1)** — `gunzipSync({maxOutputLength})` diabaikan Node 13 sama seperti inflate ZIP, jadi ekstraksi TAR.GZ dari Berkas dan tarball installer Filebrowser bisa mengembang tanpa plafon di HP lama. Kini keduanya lewat `gunzipCapped` di `lib/zipread.js`: jalur native hanya bila probe membuktikan plafon ditegakkan, selain itu parser header gzip (multi-member, FEXTRA/FNAME/FCOMMENT/FHCRC) + decoder inflate berplafon yang sama dengan ZIP, CRC32+ISIZE tiap member diverifikasi. Installer juga memplafon hasil gunzip 256 MB dan menolak entri tar yang melewati akhir data.
- **SSRF webhook IPv6 mapped heksa (temuan 2)** — klasifikasi IP kini parse IPv6 numerik 8 grup: `::ffff:7f00:1` dikenali loopback dan `::ffff:a9fe:a9fe` metadata cloud dalam semua penulisan (dotted/heksa/terkompresi), begitu pula IPv4-compatible, NAT64 `64:ff9b::/96`, dan `fd00:ec2::254` bentuk apa pun. Kedua lapis (validasi URL saat simpan + validasi hasil DNS saat kirim) memakai klasifikasi yang sama.
- **Terminal: cek ulang sesi + bunuh pohon shell (temuan 3)** — auth terminal tidak lagi hanya saat upgrade WebSocket: cookie sesi + peran pemilik diverifikasi ulang tiap 30 detik, sesi yang dicabut/kedaluwarsa/diturunkan menutup WS. Shell di-spawn detached sebagai pemimpin grupnya sendiri dan penutupan WS membunuh seluruh pohon prosesnya (termasuk pekerjaan latar dan shell di dalam PTY `script`, dengan penjaga waktu-mulai anti pid-daur-ulang) — proses adopsi Panel Server tidak disentuh.
- **Hosting: dotfile tidak disajikan (temuan 4)** — segmen path diawali titik (`.env`, `.git/config`, `.ssh/`) menjawab 404 di site-server, termasuk bentuk terenkode dan symlink bernama polos yang menunjuk ke sana; satu-satunya pengecualian `.well-known` di akar situs. Root situs berupa/di dalam folder titik ditolak saat buat/start. Kartu Hosting, Bantuan, dan Panduan memberi peringatan jujur bahwa situs tanpa login dan secret tetap jangan disimpan di folder situs.
- **Git fetch/pull anti konfigurasi jahat (temuan 5)** — konfigurasi repo tidak dipercaya: pindai teks `.git/config` (+ `config.worktree`/commondir) menolak kunci pengeksekusi perintah/pembelok transport yang tidak bisa di-netralkan wildcard (`filter.*.smudge/clean/process`, `include.path`/`includeIf`, `url.insteadOf`, `remote.*.uploadPack/proxy`, `protocol.*.allow`, submodule update, merge/diff driver, proxy/ssl/curlopt http, trace2) dengan pesan menyarankan Terminal untuk repo tepercaya seperti Git LFS; kunci yang bisa ditimpa mutlak (`core.hooksPath`, `core.fsmonitor`, `credential.helper`, `core.gitProxy`, `core.askPass`, `core.sshCommand`) dinetralkan `-c` override + env `GIT_CONFIG_GLOBAL/SYSTEM=/dev/null` + pembersihan env `GIT_*` warisan, jadi repo sah ber-husky tetap bisa fetch. Gitdir/worktree (berkas gitdir, commondir, `core.worktree`, symlink `.git`) wajib di dalam jail untuk semua operasi. Remote fetch/pull hanya https publik tanpa kredensial — file/ssh/git/http, localhost/LAN/metadata (IP literal maupun hasil DNS) ditolak. Konsekuensi jujur: fetch/pull remote lokal/LAN/ssh dan repo berfilter LFS kini lewat Terminal, bukan panel.
- **Restore backup = kredensial root (temuan 6)** — alur baru: `POST /api/backup/restore/preview` menampilkan pratinjau isi (versi, tanggal, akun pemilik yang akan berlaku, pengguna terbatas, hitungan/ukuran config+data, daftar entri terbatas, tanpa hash/secret) sebelum apa pun diterapkan; restore sungguhan mewajibkan password pemilik dimasukkan ulang (header `X-KeiNode-Owner-Password`, diverifikasi scrypt terhadap akun saat ini, kegagalan masuk bucket lockout login yang sama). Format salt/hash akun di backup divalidasi persis bentuk `lib/auth.js` (salt 32 heksa, hash 128 heksa, termasuk pengguna terbatas + secret TOTP) di pratinjau dan restore. UI kartu Data, Panduan Backup, dan Bantuan menyebut backup setara kredensial root. Restore sah pemilik tetap jalan seperti sebelumnya (snapshot pre-restore + restart wajib).
- **Kunci SSH beropsi (temuan 7)** — baris `authorized_keys` beropsi (`restrict,command="...",no-pty ssh-ed25519 ...`, `from="..."`) kini terparse menghormati kutip: tampil di daftar beserta opsinya, blob-nya ikut dedupe saat tambah (409), dan Hapus benar-benar menghapus baris opsi itu. Menempel baris beropsi dari panel tetap ditolak (opsi `command=` adalah keputusan manual Termux).
- **Race dump/query database (temuan 8+9)** — klien admin + konsol query settle di `close` (bukan `exit`) dengan `StringDecoder` per aliran, jadi keluaran tidak terpotong drain pipe dan karakter multibyte yang terbelah chunk tidak rusak. Dump SQL hanya di-rename menimpa dump lama sesudah child `close` berkode 0, WriteStream `finish`, dan berkas tmp terbukti ada + tidak kosong; dump gagal/kosong membuang tmp dan mempertahankan dump lama (sumber tes flaky yang dikenal).
- **Demo** — mock v0.32.0 mencakup pratinjau/restore backup dan kunci SSH beropsi.
- Smoke test: 648 pemeriksaan (636 sebelumnya + 12 v0.32.0: pratinjau+gerbang password restore, dotfile site-server, dan penjaga per temuan 1–9 + UI/panduan/mock/versi; fixture git remote lokal kini menegaskan penolakan https-only).

## v0.31.2

Panduan SSH dilengkapi (pemilik bingung di HP lama: nama pengguna `u0_a146` dari mana, lalu `Permission denied` saat menyambung):

- **Panduan SSH, Bantuan, dan kartu SSH Server** kini menulis urutan lengkapnya: nama pengguna SSH adalah hasil `whoami` di Termux (bentuknya seperti `u0_a146`, beda di tiap HP, dan panel menampilkannya di kartu); pertama kali password SSH harus dibuat dulu dengan `passwd` di Termux (diketik dua kali, huruf tidak kelihatan itu normal) sebelum menyambung; contoh sambung `ssh -p 8022 <nama-pengguna>@<IP-HP>` dari perangkat lain di WiFi yang sama; `Permission denied` berarti password belum dibuat atau salah ketik — jalankan `passwd` lagi; peringatan post-quantum key exchange di OpenSSH versi lama tidak berbahaya; kunci publik hanya alternatif opsional yang lebih aman daripada password.
- Smoke test: 636 pemeriksaan (635 sebelumnya + 1 v0.31.2: panduan/Bantuan/kartu SSH memuat whoami, passwd, contoh sambung, Permission denied, post-quantum, dan versi 0.31.2).

## v0.31.1

Backport Node 13 (bug dari HP Android lama pemilik: Termux mentok di Node v13.0.0 dan tidak bisa diperbarui):

- **KeiNode kini jalan di Node >= 13** — dulu `install.sh` menerima Node v13, mengaku selesai, lalu `./start.sh` mati dengan `SyntaxError: Unexpected token '?'` di `lib/auth.js`. Kode server di-backport: operator nullish diganti cek eksplisit, `fs.rmSync`/`fs.promises.rm`/`fs.cpSync` diganti `rmrfSync`/`copyDirSync`, encoding `base64url` diganti helper manual (hasil identik, token lama tetap sah), dan fetch global + AbortController (API Cloudflare, GitHub Releases) diganti `httpFetch` berbasis modul http/https bawaan dengan redirect + timeout yang sama — semuanya di `lib/compat.js`, tanpa dependensi baru. Smoke test juga jalan di Node 13.
- **Penjaga versi di semua pintu masuk** — di bawah Node 13, `install.sh`, `start.sh`, dan `./keinode start` memeriksa `node -v` di shell dan berhenti nonzero dengan pesan Indonesia yang menyebut versi terdeteksi, syarat >= 13, dan perbaikan persisnya di Termux: `pkg update && pkg upgrade nodejs`. `server.js` memasang penjaga yang sama sebelum `require` apa pun, ditulis sintaks lama supaya Node tua tetap bisa menjalankannya. `./keinode start` juga tidak lagi mengaku jalan bila prosesnya langsung mati — log terakhir ditampilkan.
- **Catatan jujur** — Node 13 sudah end-of-life sejak 2020 dan tidak lagi menerima patch keamanan. Dukungan ini untuk perangkat yang tidak bisa naik versi; bila bisa memakai Node lebih baru, itu pilihan yang lebih aman.
- Smoke test: 635 pemeriksaan (630 sebelumnya + 5 v0.31.1: parser versi Node termasuk v13.0.0 diterima/v12 ditolak, guard shell di tiga skrip, guard server + pindaian statis kode server bebas sintaks/API di atas Node 13, unit compat rmrf/copy/base64url, unit httpFetch redirect/header/timeout).

## v0.31.0

Speed test + riwayat jaringan dan sistem plugin (Stage D):

- **Speed Test Jaringan** — kartu Dashboard khusus pemilik mengukur ping (median 5 permintaan kosong), unduh 10 MB, dan unggah 5 MB ke endpoint tetap `speed.cloudflare.com/__down` + `/__up` (host tidak pernah dari masukan pengguna; redirect tidak diikuti, plafon byte + timeout per fase 20 detik, jalan bersamaan ditolak 409). Hasil + kegagalan (termasuk hasil sebagian) dicatat apa adanya ke `data/speedtest.json`, riwayat maksimal 100 entri dengan grafik unduh/unggah dan tombol hapus riwayat. Jadwal otomatis mati/6/12/24 jam (bawaan mati, tidak pernah menyala sendiri). Peringatan jujur di UI: satu jalan memakai sekitar 15 MB kuota data sungguhan (jadwal 6 jam ≈ 60 MB/hari), hasilnya kecepatan jalur HP ke Cloudflare, bukan WiFi lokal. Pengguna terbatas ditolak 403 untuk melihat/menjalankan/mengubah jadwal. Di mode tes endpoint hanya boleh stub lokal dan tanpa stub speed test menolak jalan — smoke test tidak menghasilkan trafik internet.
- **Sistem plugin** — folder-drop di `data/plugins/<id>/` (`manifest.json`: name/version/description/main/permissions; berkas utama `.js` polos maksimal 512 KB), dipasang dengan menyalin folder lewat Terminal lalu **Pindai Ulang** di Pengaturan (tidak ada unggah ZIP dari panel — keputusan sadar, permukaan ekstraksi arsip tidak ditambah). Folder `data/` tertutup dari Berkas dan pengguna terbatas, jadi pengguna berizin tulis berkas tidak dapat menanam kode plugin. Plugin **mati sebagai bawaan**; hanya pemilik dapat mengaktifkan (rute `/api/plugins/*` default-deny). API resmi tergerbang izin manifest: `registerCard` (kartu Dashboard, teks selalu di-escape), `registerMenu`, `route` GET/POST di `/api/plugins/<id>/…`, `log` (ring buffer per plugin), `notify` (notifikasi Termux, maksimal 10/menit). **Peringatan trust jujur di UI + docs: plugin BUKAN sandbox** — kodenya berjalan seproses dengan hak panel itu sendiri dan izin manifest hanya membatasi API resmi; aktifkan hanya kode yang sudah dibaca dan dipercaya. Mesinnya tetap menjaga: id/manifest divalidasi, symlink folder/manifest/berkas utama dan main traversal ditolak, realpath harus di dalam `data/plugins`, error muat/kartu/rute terisolasi (500 generik, panel tidak jatuh), handler diberi batas waktu, keluaran dibatasi ukurannya. Menonaktifkan mencabut kartu/menu/rute saat itu juga, tetapi kode yang sudah terlanjur jalan baru benar-benar berhenti sesudah KeiNode dijalankan ulang. Contoh plugin `hello` (kartu status + menu + rute status) disemai sekali dalam keadaan mati dan sumbernya ada di `examples/plugins/hello/`. Backup Lengkap ikut memuat kode `data/plugins/` — memulihkan backup berarti memulihkan kode plugin juga.
- **Panduan + demo** — dua topik Panduan baru (Speed Test Jaringan, Plugin; total 41 topik), bagian Bantuan Speed Test & Plugin, mock demo mencakup speed test (riwayat contoh + jalan simulasi) dan plugin hello aktif yang dapat dimatikan/dinyalakan.
- Smoke test: 630 pemeriksaan (618 sebelumnya + 12 penjaga v0.31.0: unit speedtest mode-tes/jadwal/plafon riwayat, API speed test melawan stub lokal dengan plafon byte terbukti dari stub + konkurensi 409 + jadwal/persistensi/hapus, plugin contoh tersemai mati lalu aktif kartu/menu/rute, manifest rusak/izin asing/traversal/symlink invalid, error muat/izin/handler terisolasi, nonaktifkan mencabut rute, pengguna terbatas 403, UI/panduan/mock/versi).

## v0.30.0

Multi-pengguna dan QR link berbagi (Stage C):

- **Pengguna terbatas** — pemilik menambah maksimal 20 akun terbatas di Pengaturan dengan centang izin: lihat Dashboard, baca berkas, tulis berkas (termasuk baca), lihat Panel Server, Start/Stop/Restart server (termasuk lihat). Password hash scrypt di array `users` pada `config/auth.json` yang sama (mode 0600, atomik, fail-closed bila rusak/duplikat); berkas lama tanpa `users` valid apa adanya dan field pemilik (termasuk secret TOTP) tidak pernah disentuh CRUD pengguna. Sesi terikat username+role, izin efektif dibaca ulang tiap permintaan, dan mengubah izin/password atau menghapus pengguna langsung mencabut sesinya; plafon sesi kini per pengguna supaya pengguna terbatas tidak dapat mencabut sesi pemilik. Penegakan server-side default-deny lewat peta rute `lib/permissions.js` — rute tak terdaftar khusus pemilik, jadi Pengaturan, Terminal (WebSocket 403), token API, backup, WebDAV, SSH, tunnel, proxy, hosting, aplikasi, database, log, jadwal, galeri, Papan Tempel, konsol stdin, definisi/perintah pasang/backup server, dan link berbagi selalu tertutup untuk pengguna terbatas; daftar server untuk mereka tanpa perintah/folder/variabel lingkungan. UI menyembunyikan view dan tombol terlarang. Jujur soal batas: TOTP hanya untuk pemilik (pengguna terbatas hanya password), kunci percobaan masuk berlaku untuk semua akun, pengguna terbatas dapat mengganti password sendiri lewat API atau direset pemilik.
- **Halaman unduh + QR link berbagi** — `GET /s/<token>` kini halaman arahan neobrutalism tanpa JS/aset luar berisi hanya nama berkas, ukuran, masa berlaku, dan sisa kuota; unduhan sungguhan di `GET /s/<token>/download` dan kuota hanya terpakai di sana. Semua kegagalan tetap 404 generik yang sama. Kode QR dibuat lokal oleh encoder tulisan tangan `lib/qrcode.js` (mode byte UTF-8, EC level M, versi 1–10, maksimal 213 byte, mask dipilih penalti) dari alamat panel yang sedang dipakai pemilik, tampil saat link dibuat dan dari daftar link (tombol Salin + Kode QR). Origin QR divalidasi http/https tanpa path/kredensial.
- **Panduan + demo** — topik Panduan baru Pengguna Terbatas (total 39 topik), panduan Link Berbagi dan Bantuan menyebut halaman unduh/QR, mock demo mencakup CRUD pengguna + QR contoh asli + role pemilik. Backup Lengkap kini juga memuat hash password pengguna terbatas — peringatan backup di UI/docs menyebutnya.
- Smoke test: 618 pemeriksaan (605 sebelumnya + 13 penjaga v0.30.0: vektor format/versi/generator QR + dekoder independen di tes untuk v1/v4/v8/v10/unicode, matriks izin rute×izin, migrasi/CRUD/revokasi/TOTP-pemilik/lockout/fail-closed auth, integrasi API pengguna terbatas termasuk terminal 403 dan sanitasi daftar server, QR API + landing tanpa bocor path).

## v0.29.0

WebDAV dan konsol query SQL (Stage B):

- **Server WebDAV terkelola** — diatur di Pengaturan: pemilih folder root di dalam jail Berkas, nama pengguna + password khusus WebDAV terpisah dari akun panel (hanya hash scrypt di `config/webdav.json` mode 0600, tidak pernah dikembalikan API), port bawaan 8083, bind 127.0.0.1 dan mode LAN (0.0.0.0) opt-in dengan peringatan HTTP polos di UI. Hanya-baca adalah bawaan; sakelar baca-tulis membuka PUT/DELETE/MKCOL/MOVE (PROPFIND/GET/HEAD/OPTIONS selalu). Setiap permintaan diresolusi ulang lewat canonicalize jail — `../`, symlink keluar jail/menggantung, dan subpohon `config/` + `data/` selalu ditolak dan tidak ditampilkan di PROPFIND. Kegagalan autentikasi Basic dibatasi per alamat klien (5 gagal mengunci 60 detik berlipat sampai 15 menit, termasuk percobaan paralel); unggahan dibatasi 2 GiB per berkas dan ditulis atomik. Layanan menyala lagi bersama KeiNode hanya bila pemilik pernah menyalakannya.
- **Konsol Query SQL** — di kartu Database halaman Aplikasi untuk MariaDB/PostgreSQL (mesin harus berjalan, database pengguna dipilih) dan SQLite (berkas di jail). Satu pernyataan per jalan lewat klien resmi mesin via socket lokal/berkas, tanpa kredensial pengguna database yang diminta, disimpan, atau ditampilkan. Mode hanya-baca bawaan hanya menerima SELECT/WITH…SELECT/PRAGMA baca/EXPLAIN tanpa ANALYZE, diperkuat sesi read-only mesin (MariaDB `SET SESSION TRANSACTION READ ONLY`, PostgreSQL `default_transaction_read_only`, SQLite `-readonly`); fungsi berkas SQL (LOAD_FILE, INTO OUTFILE, pg_read_file, ATTACH, load_extension, COPY berkas/program) ditolak di semua mode. Mode tulis butuh sakelar dibuka dengan konfirmasi dan konfirmasi lagi tiap pernyataan tulis. Hasil tabel dibatasi 200 baris pertama dengan catatan pemotongan jujur, sel sangat panjang dipotong, query melewati 10 detik dihentikan, dan error mesin ditampilkan apa adanya.
- **Panduan + demo** — topik Panduan baru WebDAV (total 38 topik), panduan Database dan Bantuan/Pemecahan Masalah menyebut konsol query, mock demo mencakup WebDAV + konsol query. Backup Lengkap kini juga memuat hash password WebDAV — peringatan backup di UI/docs menyebutnya.
- Smoke test: 605 pemeriksaan (590 sebelumnya + 15 penjaga v0.29.0: WebDAV ujung-ke-ujung di loopback termasuk symlink/traversal/lockout, penggolong + parser query, dan konsol SQLite asli).

## v0.28.0

Token API, webhook keluar, dan peringatan Telegram (Stage A):

- **Token API Bearer** — dibuat di Pengaturan dengan scope `read` (status + daftar proses tersanitasi) atau `control` (tambah start/stop/restart proses) untuk `/api/v1/status`, `/api/v1/processes`, dan `/api/v1/processes/<nama>/start|stop|restart`. Token ditampilkan sekali, hanya hash SHA-256-nya disimpan di `config/api-tokens.json` mode 0600 (maksimal 20), scope bisa diubah, token bisa dicabut, dan kegagalan autentikasi dibatasi per klien. Berkas, terminal, dan pengaturan tidak bisa disentuh token.
- **Webhook keluar** — POST JSON kejadian `process.down`, `process.up`, dan `backup.done` bertanda tangan HMAC-SHA256 atas body mentah (`X-KeiNode-Signature`, plus header event/delivery/timestamp), pilihan kejadian per webhook, tombol Tes, dan hasil pengiriman terakhir yang jujur. Secret tampil sekali saat dibuat/diganti dan tersimpan di `config/alerts.json` mode 0600. Anti-SSRF: hanya http/https tanpa kredensial di URL, alamat metadata cloud selalu ditolak, alamat lokal/LAN/loopback hanya dengan izin eksplisit pemilik (dengan peringatan di UI), semua hasil DNS divalidasi dan koneksi dipin ke alamat tervalidasi, redirect tidak diikuti.
- **Peringatan Telegram** — bot buatan pemilik sendiri (token bot + chat ID di Pengaturan, tersimpan mode 0600, tidak pernah dikembalikan API dan disensor dari log) untuk proses berhenti, baterai rendah, dan penyimpanan hampir penuh. Ambang persen, dedupe per kejadian, cooldown 5 menit–6 jam, tombol Tes, dan error jujur (401 token salah, chat tidak ditemukan, 403 diblokir, 429 dibatasi). Baterai yang sedang mengisi tidak diperingatkan.
- **Panduan + demo** — dua topik Panduan baru (Token API & Webhook, Peringatan Telegram; total 37 topik), Bantuan dan Pemecahan Masalah diperbarui, mock demo mencakup endpoint Pengaturan baru. Backup Lengkap kini juga memuat hash token API, secret webhook, dan token bot Telegram — peringatan backup di UI/docs menyebutnya.
- Smoke test: 590 pemeriksaan (578 sebelumnya + 12 penjaga v0.28.0 dengan stub webhook/Telegram lokal; tidak ada permintaan ke Telegram asli selama tes).

## v0.27.6

Banner terminal smslant persis (pemilik: ASCII sebelumnya kurang rapi):

- **Hasil `figlet -f smslant KEINODE`** — empat baris banner kini persis keluaran figlet smslant dari Termux pemilik (lebar maks 36 kolom), tetap hijau. Baris `v<versi> | KEINODE TERMINAL` dan prompt `user@keinode ❯` tidak berubah. Smoke test: 577 pemeriksaan (penjaga banner diperbarui ke baris persis, tanpa penjaga baru).

## v0.27.5

Baris versi di banner terminal (permintaan pemilik, dari screenshot-nya):

- **v0.27.5 | KEINODE TERMINAL** — di bawah banner slant kini ada baris versi seperti screenshot pemilik (`v0.118.3.64 | UNKNOWN`), pemisah `|` hijau, versi dinamis dari `package.json`. Baris redup info sesi sebelumnya digantikan baris ini supaya bersih. Smoke test: 577 pemeriksaan (penjaga banner diperbarui, tanpa penjaga baru).

## v0.27.4

Banner terminal gaya slant (permintaan pemilik, dari screenshot banner Termux):

- **ASCII KEINODE slant hijau** — banner sambutan terminal kini gaya slant figlet 4 baris (lebar maks 42 kolom, muat di HP pada font 14) berwarna hijau, menggantikan gaya blok v0.27.3. Baris redup info sesi dan prompt `user@keinode ❯` tidak berubah. Smoke test: 577 pemeriksaan (penjaga banner v0.27.3 diperbarui ke slant, tanpa penjaga baru).

## v0.27.3

Banner dan prompt terminal baru (permintaan pemilik):

- **ASCII KEINODE hijau** — sambutan terminal kini banner ASCII sederhana 5 baris (lebar 33 kolom, muat di HP) berwarna hijau, plus satu baris redup info sesi (mode, satu shell per tab, tanpa batas waktu), menggantikan paragraf `[KeiNode] terminal tersambung ...`.
- **Prompt `user@keinode ❯`** — hijau, tanpa folder kerja, di bash/zsh/sh (shell tetap `--norc`/`-f` bersih, prompt dari env tidak ditimpa rc user). Smoke test: 577 pemeriksaan (576 sebelumnya + 1 penjaga banner/prompt v0.27.3).

## v0.27.2

Font terminal bisa sampai 5 (permintaan pemilik: "Sampe 5 bisa?"):

- **Batas bawah 10 → 5** — cubit dua jari, tombol A−/A+, dan validasi `localStorage` memakai konstanta yang sama (`TERM_FONT_MIN`/`TERM_FONT_MAX`), rentang kini 5–20 di semua jalur. Teks Bantuan terminal disesuaikan. Smoke test: 576 pemeriksaan (575 sebelumnya + 1 penjaga rentang font v0.27.2).

## v0.27.1

Scroll terminal tidak lagi mengubah font (laporan pemilik: "Padahal gak di cubit tapi kalau lagi di scroll terminal nya malah membesar dan mengecil"):

- **Akar masalah** — akhir sentuhan (`pointerup`/`pointercancel`) hanya didengar di `#termScreens`. Jari yang terangkat di luar area terminal tidak pernah tercatat selesai, jadi pointer basi tertinggal; sentuhan scroll berikutnya terbaca sebagai jari kedua dan gerakan scroll mengubah jarak ke pointer basi itu.
- **Perbaikan berlapis** — akhir pointer didengar di `window`; semua pointer dibuang saat jendela blur, menu konteks, atau tab tersembunyi; sentuhan baru saat dua pointer tercatat memulai bersih; cubit baru aktif sesudah jarak jari berubah >14px dan >8% (titik awal di-rebase supaya font tidak melompat). Geser satu jari tidak pernah mengubah font.
- **Zoom Ctrl + roda mouse dihapus** — pemilik hanya meminta cubit; roda mouse tidak boleh ikut mengubah font saat scroll. Smoke test: 575 pemeriksaan (574 sebelumnya + 1 penjaga cubit palsu v0.27.1).

## v0.27.0

Cubit untuk zoom terminal (permintaan pemilik: "tambahkan bisa di cubit untuk mengecilkan dan membesarkan terminal"):

- **Pinch dua jari di layar terminal** mengubah ukuran font xterm secara langsung selama gestur — rasio jarak jari terhadap font awal, dibulatkan ke langkah yang sama dengan tombol A−/A+ (rentang 10–20), diterapkan lewat `setTermFont` yang sama sehingga tersimpan di `localStorage`, berlaku untuk semua tab, dan di-fit ulang (resize terkirim ke shell). Penerapan di-throttle per frame animasi dan hanya saat ukuran bulat berubah. Seleksi teks yang mulai terbentuk dibuang saat cubit dimulai.
- **Tidak mengganggu gestur lain** — `touch-action: pan-x pan-y` di `#termScreens` membuat browser tidak mengambil cubit sebagai zoom halaman sementara geser satu jari tetap menggulir scrollback; `touchmove` dua jari dan `gesturestart` dicegah untuk Safari lama. Listener di kontainer `#termScreens` sehingga tetap bekerja saat berganti tab dan di layar penuh.
- **Desktop** — Ctrl + roda mouse (termasuk cubit trackpad) mengubah font terminal, bukan zoom halaman; delta diakumulasi supaya event trackpad yang banyak dan kecil tidak melompat terlalu jauh.
- Bantuan terminal (panel di bawah kontrol + bagian Terminal di Bantuan) menyebut cubit dua jari. Smoke test: 574 pemeriksaan (573 sebelumnya + 1 penjaga pinch v0.27.0).

## v0.26.9

Rel tombol terminal dibersihkan (screenshot pemilik: "ada efek apa kok kayak putih putih gitu"):

- **Mask tepi memudar dihapus** — petunjuk bisa digeser dari v0.26.8 terlihat seperti noda putih yang mengaburkan tombol di ujung rel, bukan affordance yang bersih. Rel kini tanpa fade sama sekali; tombol terpotong di tepi layar itu sendiri sudah menandakan bisa digeser.
- **Padding rel diperbesar** (`6px 6px 8px` + `scroll-padding-inline`) supaya bayangan keras tombol (3px, hover 4px) tidak terpotong wadah geser di sisi mana pun, tema terang maupun gelap. Geseran, snap per tombol, overscroll, dan Hubungkan/Putuskan yang selalu terlihat tidak berubah.
- Smoke test: 573 pemeriksaan (572 sebelumnya + 1 penjaga tanpa-mask v0.26.9).

## v0.26.8

Tombol terminal bisa digeser (permintaan pemilik: "lebih bagus kalau tombol di terminal itu bisa di geser aja"):

- **Satu rel geser** — bar tombol khusus terminal yang tadinya 3 baris menjadi satu baris yang bisa digeser menyamping: Esc/Tab/Ctrl/Alt, panah, Home/End/PgUp/PgDn, simbol `| ~ / - _ : .`, lalu aksi Ctrl+C + ikon Salin/Tempel + A−/A+ + ikon layar penuh, dipisah garis kelompok tipis. Tombol tidak menyusut (lebar tetap 48–64px, tinggi sentuh 44px), snap per tombol, scrollbar disembunyikan, tepi memudar sebagai petunjuk bisa digeser, dan geseran tidak merambat menggeser halaman (`overscroll-behavior`).
- **Hubungkan/Putuskan tetap selalu terlihat** di barisnya sendiri; layar terminal dapat dua baris ruang ekstra, termasuk di layar penuh. Tinggi biasa tetap 68dvh. Ctrl/Alt sticky tidak berubah; handler tombol berkode kini hanya mengikat `data-k` supaya tombol aksi di rel yang sama tidak tertimpa.
- Smoke test: 572 pemeriksaan (penjaga tata letak v0.26.7 diperbarui ke rel geser v0.26.8).

## v0.26.7

Rapihan tata letak Log + Terminal dari screenshot pemilik ("kurang rapih di bagian ini"):

- **Log ringkas** — tombol Panduan `?` pindah sebaris tab Server/Tunnel/Insiden di ujung kanan (sebelumnya baris sendiri membuang ruang vertikal); tab sama lebar. Jumlah baris + muat ulang tiap 5 detik satu baris rapat; Unduh log/Kosongkan log dan keterangan "N baris · sumber" sebaris; celah antarbaris diperkecil sehingga kotak log tampil lebih awal. Kelas `.guide-row` yang tidak lagi terpakai dihapus.
- **Terminal ringkas** — bar tombol khusus dari grid 5 kolom × 4 baris menjadi 3 baris berkelompok logis (Esc/Tab/Ctrl/Alt/↑/↓; ←/→/Home/End/PgUp/PgDn; simbol `| ~ / - _ : .`), tiap tombol sama lebar dalam barisnya, celah 6px, tinggi sentuh tetap 44px. Kontrol: Hubungkan/Putuskan sebaris, lalu satu baris aksi Ctrl+C + ikon Salin/Tempel + A−/A+ + ikon layar penuh (nama aksi di aria-label/title, ikon berganti expand/compress). Di layar penuh hanya layar terminal yang menyerap sisa tinggi; tinggi biasa tetap 68dvh.
- Smoke test: 572 pemeriksaan (568 sebelumnya + 4 penjaga tata letak v0.26.7).

## v0.26.6

Cek konsistensi sesudah perbaikan bug besar v0.26.5 — desain, microcopy, perilaku, dan dokumentasi diselaraskan:

- **Status + badge** — status tunnel `stopping` kini berlabel "Menghentikan…" (sebelumnya "Tidak diketahui") dengan badge berdenyut dan Start/Stop nonaktif selama berhenti. Badge semantik baru `ok`/`flag`/`warn` menggantikan pinjaman `running`/`online`/`manual`/`error` untuk makna lain (runtime Terpasang, tahap Selesai, editor Tersimpan, jadwal/Autostart/Watchdog aktif, git berubah, port database dipakai proses lain).
- **Tema + tata letak** — `color-scheme` terang/gelap dan meta `theme-color` mengikuti tema; tombol Panduan `padding` tidak lagi kalah cascade; label Unggah/Pulihkan sejajar baris tombol; tautan teks dan URL tunnel target sentuh 44px; teks pengguna (hostname, nama situs, nama berkas, label badge) tidak meluber di 360px; urutan drawer Aplikasi→Hosting disamakan dengan sheet; sparkline memakai token per tema; gutter editor menyatu dengan permukaan.
- **Perilaku** — Panel Server menonaktifkan Start saat berjalan dan Stop/Restart saat berhenti seperti kartu Aplikasi/Situs/Tunnel/Proxy/SSH/Database; Restart server netral (Restart KeiNode tetap merah karena menghentikan semuanya); Wake Lock memakai pola toggle pink-aktif yang sama dengan Mode LAN; satu tombol kuning per kelompok aksi (Simpan Token, Ganti, Muat Ulang Status, Muat lebih banyak jadi netral); `api()` mengutamakan `message` manusiawi atas kode error; pesan port SSH disamakan antar-manajer.
- **Dokumentasi** — Panduan + Bantuan Berkas menyebut folder `config/` dan `data/` yang tertutup total; catatan v0.26.5 di README dan changelog terbundel dilengkapi perbaikan backend/keamanan (sebelumnya hanya frontend) dan hitungan tes diperbaiki (478 + 80).
- **Jalur tertutup + konfirmasi** — SQLite menolak membaca/menulis di subpohon `config/`/`data/` dan placeholder tidak lagi mengarah ke `data/`; tombol Batal pada pilihan tujuan ekstraksi kini benar-benar membatalkan (konfirmasi lanjut terpisah); unggah yang menimpa berkas senama minta konfirmasi; gagal menghubungi server berpesan Indonesia; mode tes notifikasi terlihat di Pengaturan; katalog Server Berkas (Python) memperingatkan paparan folder utama termasuk `config/`/`data/`.
- Smoke test: 568 pemeriksaan (558 sebelumnya + 10 penjaga konsistensi v0.26.6).

## v0.26.5

Perbaikan bug menyeluruh dari audit (backend, keamanan, manajer, dan frontend):

- **Keamanan** — alamat aneh (`GET //`) tidak lagi membunuh server tanpa login. Hosting menolak folder sensitif (config/`.ssh`/akar jail) sebagai root situs dan memvalidasi ulang saat start. `auth.json`/`tunnel.json` tidak bocor lewat share publik, ZIP folder, pencarian isi, rename/unggah, maupun tong sampah; subpohon `config/` + `data/` tertutup total dari Pengelola Berkas. Lockout login tidak dapat dilewati request paralel atau header XFF palsu. `auth.json` korup gagal tertutup (setup tidak terbuka) dan penulisan akun atomik.
- **Manajer** — restore backup server menolak folder kerja akar HOME; adopsi proses memverifikasi argv + folder kerja persis dan Stop membunuh seluruh grup proses; crash stream berkas/EPIPE/port proxy rusak ditutup; fragmentasi WebSocket terminal dibatasi dan frame tanpa mask ditolak; tunnel tidak menjalankan dua cloudflared saat stop→start (status jujur `stopping`); validasi port diselaraskan antar-manajer; password installer tidak lagi lewat argv (kecuali Filebrowser, batas CLI upstream yang didokumentasikan).
- **Frontend** — rincian di bawah.

- **Token + editor** — Simpan token konektor/API dengan kolom kosong ditolak (token tersimpan tidak terhapus; Hapus tetap jalur penghapusan eksplisit). Editor menangkap isi sebelum simpan: ketikan selama simpan berjalan tetap ditandai belum disimpan, dan Ctrl+S beruntun tidak mengirim dua penulisan.
- **Password database + unggah + galeri** — password sekali-tampil tidak terhapus render ulang sampai ditutup lewat tombol "Sudah kusimpan"; unggahan tetap masuk folder tujuan awal walau folder berpindah di tengah antrean dan antrean kedua ditolak; Muat Lagi galeri tidak duplikat/melewatkan foto, overlay galeri dapat ditutup Esc/ketuk latar dengan fokus kembali, nama berkas adalah tombol yang dapat difokus keyboard.
- **Masuk + Panduan + loader** — kegagalan menghubungi server menampilkan pesan + Coba Lagi, bukan halaman kosong; Enter bekerja di formulir masuk. "Buka di Bantuan" membersihkan filter pencarian dulu. Loader Berkas/Panel Server/Aplikasi/Log punya penanganan gagal + token urutan anti-balapan.
- **Proxy + statistik + log** — pengaturan reverse proxy yang belum disimpan tidak ditimpa render ulang, Nyalakan Proxy menyimpannya dulu, label pemetaan hanya bila port cocok dengan tujuan terpilih. Polling statistik menyegarkan lebar/nada meter dan me-render ulang saat status/pid/kesehatan berubah; log tunnel dan penampil log tidak menarik posisi baca.
- **Kirim-ganda + aksesibilitas + tautan** — catatan, link berbagi, jadwal, situs, template starter, dan masuk tidak dapat terkirim dua kali; toggle notifikasi nonaktif sampai status pertama termuat; blok kode pratinjau Markdown terbaca di tema terang; tab editor konsisten; aturan flex judul hanya untuk judul ber-tombol Panduan; Hapus Server minta konfirmasi. URL dari server (tunnel, katalog, situs, rilis) hanya dirender bila http/https, dan URL Markdown protocol-relative varian backslash (`/\`, `\\`) ditolak.
- Smoke test: 558 pemeriksaan (478 sebelumnya + 80 penjaga bug v0.26.5).

## v0.26.4

Smoke test tidak lagi mengirim notifikasi asli (laporan pemilik dari screenshot layar kunci: notifikasi "Backup server bkpsrv/konsol selesai dibuat" dan "luar gagal" berulang tiap deploy):

- **Akar masalah** — smoke test menjalankan server sungguhan dengan folder config/data terisolasi, tetapi `notificationsEnabled` bawaan aktif dan `termux-notification` ada di PATH HP, jadi endpoint backup fixture tes mengirim notifikasi beneran.
- **Penjaga mode tes** — server tes kini berjalan dengan `KEINODE_TEST=1`; `notify()` no-op total di mode itu (alasan `test`, status jujur), termasuk instans server kedua di tes. Perilaku produksi tidak berubah.
- **ID notifikasi stabil** — tiap kunci kejadian mendapat `--id` tetap (hash kunci), jadi kejadian berulang mengganti notifikasi lama di laci, bukan menumpuk yang identik. Dedupe 5 menit tetap.
- **Penjaga smoke** — stub `termux-notification` di depan PATH mencatat semua panggilan server tes; log-nya harus tetap kosong di akhir tes.
- Smoke test: 478 pemeriksaan (475 sebelumnya + 3 penjaga mode tes/ID stabil/stub kosong).

## v0.26.3

Tombol Panduan dirapihkan (pemilik sudah membaca isi panduan dan menyetujuinya):

- **Ikon ? saja** — tombol di kepala kartu tidak lagi berteks "Panduan"; hanya ikon tanda tanya dalam kotak 44×44 di pojok kanan atas yang sama, termasuk tombol dinamis Konsol/Backup Server/Edit-Buat Server dan tombol di baris alat editor/galeri. Nama topik tetap terbaca pembaca layar (`aria-label`) dan muncul sebagai tooltip (`title`).
- **Terminal tanpa tombol Panduan** — baris tombol di kartu Terminal dicabut beserta topiknya (35 topik tersisa); penjelasan Terminal tetap ada di Bantuan.
- Smoke test: 475 pemeriksaan (473 sebelumnya + 2 penjaga ikon-saja/Terminal tanpa Panduan).

## v0.26.2

Isi dialog Panduan ditulis ulang (vonis pemilik dari screenshot: "hampir semuanya terlalu generik"):

- **Judul bagian per fitur** — 36 topik tidak lagi berbagi templat *Untuk apa / Syarat / Langkah / Kalau gagal*. Tiap topik menulis 3–4 judulnya sendiri yang menyebut hal sebenarnya: Buat Server ("Server terkelola itu apa", "Server tidak mau jalan?"), Reverse Proxy ("Nama lokal untuk layananmu", "502 atau NXDOMAIN?"), Runtime ("PHP di sini bukan Hosting PHP"), Database ("Password hanya tampil sekali"), dan seterusnya — 128 judul bagian, semuanya unik.
- **Isi konkret** — contoh nilai nyata (`keinode.localhost:8090`, situs port 8100, `["node","app.js"]`, `ssh -p 8022`), bahasa orang kedua langsung, nominalisasi generik dibuang, frasa stok antar-topik dihilangkan. Struktur data berubah menjadi `sections` per topik.
- **Tidak berubah** — tombol/posisi Panduan, dialog, lompat ke Bantuan, peringatan keselamatan, batas jujur, dan ketiadaan Hosting PHP.
- Smoke test: 473 pemeriksaan (471 sebelumnya + 2 penjaga judul generik terlarang/judul unik).

## v0.26.1

Posisi tombol Panduan dinormalkan (permintaan pemilik: sesuaikan posisinya) + cek microcopy dialog:

- **Satu aturan posisi** — tombol **Panduan** selalu pojok kanan atas kepala kartu/subbagian, tidak pernah turun baris: judul panjang yang membungkus, tombol tetap di kanan (360px maupun lebih lebar), termasuk judul dinamis Konsol/Backup Server/Edit-Buat Server. Bobot visual sekunder (bayangan kecil) agar tidak menyaingi aksi utama.
- **Tombol melayang dipindah** — Log dan Diagnostik keluar dari baris aksi ke kepala bagiannya; tiga tombol identik di Berkas dipecah ke kepala Pengelola Berkas, baris alat editor, dan baris Daftar/Galeri; Katalog Aplikasi dan Buat Server mendapat judul berkepala tombol.
- **Microcopy** — label tetap **Panduan** (mudah ditemukan) dengan `aria-label` bertopik per tombol untuk pembaca layar; judul dan isi dialog diaudit konsisten.
- Smoke test: 471 pemeriksaan (469 sebelumnya + 2 penjaga posisi/aria Panduan).

## v0.26.0

Tombol Panduan per fitur (permintaan pemilik: kartu tetap rapi, panduan muncul sebagai dialog):

- **36 topik panduan** — tiap kartu/subbagian fitur (Dashboard, Berkas/editor/galeri/Git/tong sampah/link, Terminal, Panel Server, Hosting, Aplikasi runtime/database/katalog, Tunnel/rute/proxy, Log, Pengaturan akun/2FA/LAN/kesehatan/notifikasi/rotasi/SSH/pembaruan/diagnostik/backup/sesi) punya tombol **Panduan** di kepalanya.
- **Dialog panduan** — native `<dialog>`: Untuk apa, Syarat, Langkah bernomor, Kalau gagal; Esc/ketuk latar/Tutup menutup dan fokus kembali ke tombol. Tombol **Buka di Bantuan** melompat ke bagian Bantuan terkait.
- **Kartu diringkas** — paragraf panduan panjang (rute, proxy, database, runtime, SSH, clone/template, dan lain-lain) pindah ke dialog; kartu menyisakan ringkasan satu baris dan peringatan keselamatan tetap tampil.
- Smoke test: 469 pemeriksaan (465 sebelumnya + 4 penjaga dialog/tombol/topik panduan).

## v0.25.2

Konsistensi + microcopy panduan (dari kebingungan hostname proxy pemilik — teks pandu diperiksa menyeluruh):

- **Kartu fitur menyebut syarat + urutan** — runtime (pasang dulu, PHP hanya runtime, Hosting tetap statis), database (Pasang → Siapkan Data → Start → Buat Database), tunnel mode token dan rute (domain Cloudflare, tunnel dibuat, Mode Token + layanan tujuan berjalan), SSH (paket OpenSSH + kunci host + contoh sambung), kesehatan (port harus diketahui, arti Bermasalah), notifikasi (Termux:API + izin), TOTP (tidak ada kode cadangan, di UI), backup otomatis (tetap di HP yang sama), Mode LAN/Wake Lock/jadwal/link berbagi.
- **Pesan gagal + status kosong menyebut langkah berikutnya** — konflik editor, Tes Rute (sehat/bermasalah, bukan kode mentah), status tunnel Cloudflare diterjemahkan, insiden/tahap tak dikenal tidak lagi menampilkan nilai mentah, konfirmasi hapus pemetaan menyebut akibatnya, buat folder kini melaporkan gagal.
- **Bantuan dipecah + pemecahan masalah ditambah** — paragraf database/rute/proxy dipecah; entri baru NXDOMAIN/502, rute publik, database tidak Start, badge Bermasalah, notifikasi, clone, SSH.
- **Glosarium** — "maks" menjadi "maksimal", "Folder Kerja" menjadi "Folder kerja", angka batas id-ID; katalog aplikasi menyebut syarat/akibat (password admin, paparan folder File Server Python).
- Smoke test: 465 pemeriksaan (461 sebelumnya + 4 penjaga panduan/Bantuan/microcopy).

## v0.25.1

Panduan hostname reverse proxy (dari tes HP pemilik: pemetaan `keinode.locale` menjawab NXDOMAIN dan tujuan mati):

- **Hostname `.localhost` disarankan** — kartu Reverse Proxy dan Bantuan kini terang-terangan menyarankan nama berakhiran `.localhost` (contoh `blogku.localhost`) untuk dibuka di HP ini: Chrome otomatis mengarahkannya ke loopback tanpa DNS. Nama khusus seperti `.local`/`.locale` butuh DNS/hosts yang mengarah ke HP; tanpa itu browser menjawab NXDOMAIN sebelum permintaan sampai ke proxy. Layanan tujuan harus sedang berjalan — tujuan mati membuat proxy menjawab 502. Placeholder contoh diganti `blogku.localhost`.
- **Penanda per pemetaan** — baris pemetaan `.localhost` berlabel "langsung bisa dibuka di HP ini", nama lain berlabel "butuh DNS/hosts" dengan catatan di alamat bukanya.
- **Tombol Tes per pemetaan** — `POST /api/proxy/mappings/test` memprobe layanan tujuan `127.0.0.1:port` (memakai probe kesehatan yang sama) dan melaporkan Sehat/Bermasalah + kode HTTP/ms; resolusi DNS di browser dinyatakan tidak ikut dites.
- Smoke test: 461 pemeriksaan (455 sebelumnya + 6 penjaga panduan/Tes proxy).

## v0.25.0

SSH server, pembaruan, diagnostik, dan rotasi log (ide dari tinjauan AndroidVPS — ide saja, nol kode; tahap akhir fitur 2–10, hosting PHP tetap tidak dibuat):

- **Manajer SSH server** — kartu di Pengaturan: deteksi `sshd` Termux + kunci host, probe banner SSH di port (bawaan 8022, dapat diatur 1024–65535), Start/Stop sebagai proses terkelola `ssh-server`, status autentikasi password dari `sshd_config` bila terbaca (selain itu "tidak diketahui"). Kunci publik `~/.ssh/authorized_keys` didaftar (jenis, komentar, sidik jari SHA256 gaya OpenSSH), ditambah dengan validasi format wire SSH (kunci privat ditolak eksplisit, duplikat 409), dan dihapus per sidik jari; berkas ditulis mode `0600`, baris berformat lain dipertahankan. Kunci privat tidak pernah dibaca/ditampilkan. Peringatan LAN: sshd mendengarkan semua antarmuka.
- **Periksa pembaruan + catatan versi** — tombol di Pengaturan bertanya ke GitHub Releases API `keika-sy/keinode`; repositori privat tanpa token menjawab 404 dan dilaporkan jujur sebagai tidak dapat diperiksa (bukan "sudah terbaru"). Bila rilis publik ada, versi dibandingkan semver dan hanya tautan unduh yang ditawarkan — tidak ada pemasangan otomatis. Catatan versi terbundel (9 versi terakhir) selalu dapat dibaca tanpa jaringan.
- **Ekspor diagnostik** — ZIP berisi ringkasan status perangkat, pengaturan, layanan, kesehatan, insiden, dan ekor log (200 baris/sumber). Penyensoran berlapis: nilai rahasia persis dari `auth.json`/`tunnel.json`, kunci objek berbau password/token/secret/cookie, dan pola Bearer/penugasan token/blok kunci privat/otpauth diganti `[disensor]`. Wajib login.
- **Rotasi log** — berkas log KeiNode (server, pemasangan aplikasi/runtime/database) dibatasi ukuran (bawaan 2 MB, pilihan mati/1/2/5/10 MB di Pengaturan); lewat batas diputar menjadi satu arsip `.1`. Rotasi terjadi saat boot, berkala tiap jam, saat penulis log menulis, dan langsung saat batas diubah. Log konsol Panel Server adalah ring buffer memori 200 baris, dinyatakan apa adanya tidak ikut dirotasi.
- Smoke test: 455 pemeriksaan (436 sebelumnya + 19 penjaga SSH/pembaruan/diagnostik/rotasi/UI).

## v0.24.0

Rute Cloudflare Tunnel dan reverse proxy hostname lokal (ide dari tinjauan AndroidVPS — ide saja, nol kode):

- **Tunnel mode token** — selain Quick Tunnel URL acak, pemilik dapat menyimpan token konektor tunnel Cloudflare miliknya dan menjalankan `cloudflared tunnel run` dari panel. Token tersimpan di `config/tunnel.json` (mode `0600`), diteruskan lewat environment `TUNNEL_TOKEN` (bukan argv), tidak pernah dikembalikan API, dan disensor dari log. Hanya satu mode tunnel berjalan pada satu waktu; tunnel tetap tidak pernah menyala sendiri.
- **Rute hostname publik** — dengan token API Cloudflare terbatas (izin Account Tunnel + Zone DNS, tersimpan 0600 dan tidak pernah ditampilkan lagi), pemilik memilih akun/tunnel, lalu menambah/menghapus rute hostname → `http://localhost:port` (pilihan tujuan situs/server atau port manual). KeiNode memasang ingress (aturan lain dipertahankan, catch-all 404 terakhir) dan membuat/memperbarui CNAME DNS ke tunnel; menghapus rute ikut menghapus CNAME milik tunnel itu saja. Hostname harus FQDN valid tanpa wildcard; port database (3306/5432), panel KeiNode, dan reverse proxy lokal diblokir dari rute publik. **Tes Rute** memprobe layanan lokal dan alamat HTTPS publik. Tanpa token API/pilihan tunnel, UI menjelaskan syaratnya apa adanya.
- **Reverse proxy hostname lokal** — satu port pintu masuk (bawaan 8090, `data/proxy.json`) meneruskan berdasarkan header Host ke `127.0.0.1:port` situs/server (CRUD pemetaan, pilihan tujuan atau port manual). Bind 127.0.0.1 secara bawaan; mode LAN (0.0.0.0) pilihan sadar dengan peringatan. Header diteruskan + `X-Forwarded-For/Host/Proto`, upgrade WebSocket diteruskan sebagai pipa TCP, hostname asing 404 minimal (daftar host tidak dibocorkan), tujuan mati 502. Proxy yang dinyalakan pemilik menyala lagi bersama KeiNode dan berhenti bersamanya.
- **Perlindungan berkas rahasia** — `config/tunnel.json` ikut dilindungi seperti `auth.json`: tidak dibaca/diunduh/diubah/dihapus lewat Berkas, tidak ikut ZIP unduhan/kompres, dan tidak ditimpa ekstraksi arsip. Backup Lengkap tetap memuat seluruh config (termasuk token) — peringatannya diperbarui.
- Smoke test: 436 pemeriksaan (414 sebelumnya + 22 penjaga rute/token/proxy/UI).

## v0.23.0

Manajer database MariaDB/PostgreSQL/SQLite (ide dari tinjauan AndroidVPS — ide saja, nol kode):

- **Database di Aplikasi** — kartu Database di bawah Runtime: MariaDB (3306) dan PostgreSQL (5432) terdeteksi beserta versi dan keadaan data, dipasang lewat paket Termux (`mariadb`/`postgresql`/`sqlite`) sebagai job async berlog langsung, data disiapkan sekali ke `data/databases/<mesin>`, lalu Start/Stop sebagai proses terkelola (`db-mariadb`/`db-postgresql`) yang hanya mendengarkan 127.0.0.1. Port yang sudah dipakai proses lain dilaporkan apa adanya dan tidak diambil alih. Database server berat untuk RAM/baterai — dinyatakan di UI.
- **Keamanan koneksi** — TCP loopback wajib password (PostgreSQL scram-sha-256; user MariaDB berpassword untuk 127.0.0.1/localhost), admin panel menyambung lewat socket unix lokal, SQL dikirim ke klien lewat stdin (bukan argv), identifier divalidasi ketat + di-quote, literal di-escape. Buat database menghasilkan pengguna + password acak yang hanya ditampilkan sekali beserta URL koneksi siap salin; KeiNode tidak menyimpan password itu. Hapus database meminta ketik ulang nama; database sistem dilindungi.
- **SQLite** — berkas `.db`/`.sqlite`/`.sqlite3` di folder utama didaftar (plafon pindai), berkas baru dibuat eksklusif tanpa menimpa, daftar tabel dibaca lewat CLI sqlite3 bila terpasang.
- **Backup** — sebelum Backup Lengkap (unduhan maupun otomatis) dibuat, database yang berjalan di-dump ke `data/databases/dumps/` dan ikut ZIP; yang mati dilewati dengan catatan di `dumps/status.json` (dump lama ditandai basi). Data mentah mesin dan socket/pid/log tidak ikut backup, dan restore tidak menghapus data database yang hidup. Pemulihan dump bersifat manual lewat Terminal/klien; pengguna MariaDB dibuat ulang lewat panel.
- Smoke test: 414 pemeriksaan (397 sebelumnya + 17 penjaga database/SQLite/backup/UI).

## v0.22.0

Manajer runtime dan proyek dari Git/template (ide dari tinjauan AndroidVPS — ide saja, nol kode; hosting PHP sengaja tidak dibuat):

- **Runtime di Aplikasi** — Node.js, PHP, Python, dan Go terdeteksi beserta versinya; tombol **Pasang**/**Perbarui** memasang lewat paket Termux (`pkg install -y nodejs/php/python/golang`, argumen tetap tanpa shell) sebagai job async dengan log langsung. PHP hanya deteksi/pasang runtime-nya, bukan hosting PHP. Paket Termux menyediakan satu versi per runtime dan KeiNode tidak mengganti versi bawaan; versi Node lain dari nvm ditampilkan apa adanya.
- **Buat dari Git** — Panel Server dapat meng-clone repositori publik https secara dangkal (depth 1, branch opsional) ke folder baru di dalam jail, lalu formulir Buat Server terisi nama, folder, saran perintah (script `start`/`main` package.json, `app.py`/`main.py`, `main.go`, atau situs statis), Perintah Pasang, dan variabel `PORT`. URL ssh/file/git dan URL berisi kredensial ditolak; folder berisi ditolak agar tidak tertimpa; clone gagal membersihkan sisanya.
- **Template starter** — folder baru berisi server contoh Node.js, Python, atau Go yang membaca variabel `PORT`, atau situs statis yang diarahkan ke formulir Hosting. Berkas ditulis eksklusif, tidak menimpa isi lama. Template PHP sengaja tidak ada.
- Smoke test: 397 pemeriksaan (385 sebelumnya + 12 penjaga runtime/starter).

## v0.21.1

Perbaikan bug layout Pengaturan dari tangkapan layar pemilik:

- **Halaman Pengaturan mengecil** — baris sesi aktif menampilkan user-agent mentah yang sangat panjang di dalam span flex yang tidak bisa menyusut (`flex:0 0 auto`), sehingga lebar layout membengkak dan seluruh halaman tampil kecil dengan ruang kosong besar di kanan. Meta sesi kini memakai kelas `session-meta` yang membungkus (`flex:1 1 auto;min-width:0;overflow-wrap:anywhere`), meta baris berkas lain (cuplikan pencarian isi, path tong sampah) juga boleh menyusut, dan `body` diberi pengaman `overflow-x:clip`.
- **Label browser ramah** — daftar sesi menampilkan label ringkas seperti "Chrome di Android" atau "Firefox di Windows" (cadangan "Browser lain"), bukan string user-agent mentah.
- Smoke test: 385 pemeriksaan (383 sebelumnya + 2 penjaga layout/label sesi).

## v0.21.0

Manajer Git mini, daftar sesi aktif, dan verifikasi dua langkah (TOTP) opsional:

- **Git mini di Berkas** — folder di dalam repositori Git menampilkan kartu Git: branch (atau HEAD terlepas), bersih/jumlah berkas berubah dengan label Indonesia (Diubah/Baru/Dihapus/Tak terlacak/dll, daftar dibatasi 100), upstream + ahead/behind, commit terakhir (hash pendek, judul, waktu relatif). **Fetch** dan **Pull** tersedia; Pull hanya `--ff-only` dan ditolak 409 bila pohon kerja kotor, tanpa upstream, atau branch berpisah (diverged) — tidak ada merge paksa. Commit/push/reset/checkout sengaja tidak ada di dashboard, tetap lewat Terminal. Git dijalankan `execFile` argumen tetap tanpa shell di akar repo terkurung jail, dengan fsmonitor/hooks/credential-helper/transport `ext::` dimatikan, prompt kredensial mati, timeout, dan output dibatasi. Git belum terpasang dilaporkan apa adanya.
- **Sesi Aktif di Pengaturan** — daftar sesi masuk (waktu masuk, aktivitas terakhir, IP, browser) dengan penanda **Sesi ini**, tombol **Cabut** per sesi lain, dan **Cabut semua sesi lain**; pencabutan berlaku seketika dan sesi sendiri terlindungi dari daftar. Id yang tampil adalah hash token, bukan tokennya. Sesi tetap hanya di memori (restart = semua keluar), kedaluwarsa 7 hari, maksimal 10 sesi aktif (tertua dicabut otomatis).
- **Verifikasi dua langkah (TOTP) opsional** — implementasi RFC 6238 tulisan tangan (HMAC-SHA1, 30 detik, 6 digit, jendela ±1 langkah, perbandingan timing-safe). Penyiapan dari Pengaturan wajib password saat ini; secret base32 + alamat `otpauth://` ditampilkan sekali untuk dimasukkan manual ke aplikasi autentikator (tanpa QR), lalu diaktifkan dengan kode yang valid. Secret tersimpan di `config/auth.json` (mode `0600`) dan tidak pernah dikembalikan API sesudah penyiapan. Masuk dengan 2FA: password benar menjawab `needTotp` tanpa membuat sesi, kode salah ikut bucket penguncian percobaan masuk yang sama, dan kode yang sudah dipakai ditolak (anti-replay). Menonaktifkan wajib password + kode; ganti password mempertahankan 2FA. Tidak ada kode cadangan — kehilangan autentikator dipulihkan lewat jalur hapus `config/auth.json` yang sama seperti lupa password. Backup Lengkap ikut memuat secret 2FA.
- Smoke test: 383 pemeriksaan (366 sebelumnya + 17 penjaga Git/sesi/TOTP).

## v0.20.0

Tab terminal, cek kesehatan layanan, dan notifikasi Termux:

- **Tab terminal** — maksimal 5 tab, tiap tab instance xterm + WebSocket + shell sendiri; beralih tab mempertahankan buffer/scrollback, titik status menunjukkan tersambung/terputus, menutup tab tersambung meminta konfirmasi. Server mencatat sesi dalam peta sesi, menolak sesi ke-6 (429), dan menutup semua shell saat shutdown. Tanpa batas waktu sesi; layar penuh, bar tombol, dan ukuran font (berlaku semua tab) tetap.
- **Cek kesehatan layanan** — Panel Server (port dari variabel `PORT` atau argumen `--port`) dan situs Hosting yang berjalan diperiksa berkala lewat `http://127.0.0.1:<port>/` (timeout 3 detik; hanya loopback + port registry sendiri, tanpa URL pengguna). Badge Sehat (HTTP 2xx/3xx) / Bermasalah / Belum dicek / Mati, baris detail kode HTTP + waktu respons + terakhir dicek, tombol **Cek sekarang**, riwayat 20 cek terakhir tersimpan di `data/health.json`. Interval diatur di Pengaturan (bawaan 1 menit, bisa dimatikan; cek manual tetap bisa).
- **Notifikasi Termux** — kejadian penting (server berhenti sendiri, Watchdog menjalankan ulang/menyerah, backup otomatis dan backup server berhasil/gagal, layanan berubah bermasalah/sehat lagi) dikirim lewat `termux-notification` dengan argumen terpisah tanpa shell. Bawaan aktif tetapi diam bila Termux:API tidak terpasang (statusnya jujur di Pengaturan), kejadian yang sama maksimal 1 kali per 5 menit, kegagalan kirim dicatat ke log insiden, dan tidak pernah memblokir alur utama.
- Smoke test: 366 pemeriksaan (352 sebelumnya + 14 penjaga tab terminal/kesehatan/notifikasi/pengaturan).

## v0.19.0

Arsip, pencarian isi, dan tong sampah di Berkas:

- **Ekstrak arsip** — berkas `.zip` dan `.tar.gz`/`.tgz` punya tombol **Ekstrak**: ke folder baru bernama arsip di sampingnya, atau ke folder yang sedang dibuka. ZIP memakai pembaca yang sudah ada (anti zip-slip + plafon zip-bomb); TAR.GZ memakai parser ustar tulisan tangan + `zlib` bawaan Node (termasuk GNU longname dan header pax `path`). Nama entri absolut/`..` membuat seluruh arsip ditolak; symlink, hardlink, dan perangkat dilewati dan dilaporkan; entri yang menarget `config/auth.json` atau tong sampah juga dilewati. Plafon: arsip maksimal 200 MB, 5.000 entri, total terdekompresi 512 MB, per berkas 256 MB.
- **Kompres** — tombol **Kompres** pada berkas/folder membuat ZIP di sampingnya (tabrakan nama diberi akhiran angka) memakai penulis ZIP STORE dan pengumpul entri yang sama dengan unduh ZIP (plafon 1.000 berkas / 200 MB, yang terlewat dilaporkan). `config/auth.json` dan `data/trash/**` tidak pernah ikut ZIP unduhan, kompres, maupun backup server.
- **Pencarian isi** — mode **Isi** di kolom Cari mencari substring (tanpa peka huruf, bukan regex) di dalam berkas teks secara rekursif dari folder yang dibuka. Berkas biner, berkas di atas 512 KB, symlink, dan folder `node_modules`/`.git`/`data`/`trash` dilewati; plafon 2.000 berkas dipindai, 200 kecocokan, 20 per berkas, anggaran 10 detik — jumlah dipindai/dilewati/dibatasi dilaporkan apa adanya. Ketuk hasil membuka editor tepat di baris itu.
- **Tong Sampah** — Hapus di Berkas kini memindahkan ke `data/trash/<id>/` (payload + `meta.json`: lokasi asal, waktu hapus, ukuran), bukan menghapus permanen. Kartu Tong Sampah menyediakan **Pulihkan** (tabrakan nama diberi akhiran angka), **Hapus permanen**, dan **Kosongkan tong sampah**; isi berumur lebih dari 30 hari dibersihkan otomatis. `config/auth.json` dilindungi dari hapus lewat Berkas, dan tong sampah tidak ikut Backup Lengkap (pemulihan pun tidak menyentuhnya).
- Smoke test: 352 pemeriksaan (336 sebelumnya + 16 penjaga arsip/pencarian isi/tong sampah).

## v0.18.0

Paket pratinjau: Markdown di editor + gambar/PDF di Berkas:

- **Pratinjau Markdown** — berkas `.md`/`.markdown` memakai tombol **Pratinjau** yang sama dengan HTML; renderer tulisan tangan (zero dependency) mendukung judul, tebal/miring, kode inline dan pagar kode, tautan, gambar, daftar bersarang dasar, kutipan, garis, dan tabel dasar dari isi editor saat ini termasuk yang belum disimpan.
- **Aman secara bawaan** — HTML mentah di dalam Markdown selalu di-escape dan ditampilkan sebagai teks; URL tautan/gambar hanya mengizinkan http/https, mailto (tautan), jangkar, dan path relatif — skema seperti `javascript:` dan `data:` diblokir. Tautan atau gambar relatif mungkin tidak termuat.
- **Pratinjau gambar dan PDF** — ketuk nama atau tombol **Pratinjau** pada berkas PNG/JPG/GIF/WebP/SVG/PDF di Berkas untuk melihatnya tanpa mengunduh, lengkap dengan ukuran, dimensi gambar, tombol Unduh, dan Tutup. Edit tetap tersedia untuk SVG dan berkas teks.
- **Endpoint inline terkurung** — `GET /api/files/preview` wajib login, memakai jail yang sama, hanya jenis yang dikenal, `Content-Disposition: inline`, MIME benar, dan `nosniff`; khusus rute ini `X-Frame-Options: SAMEORIGIN` agar PDF tampil di iframe dashboard (rute lain tetap `DENY`), dan SVG diberi CSP sandbox. Gambar maksimal 10 MB, PDF maksimal 25 MB; yang lebih besar ditolak jujur dan tetap bisa diunduh.
- Smoke test: 336 pemeriksaan (328 sebelumnya + 8 penjaga pratinjau Markdown/gambar/PDF).

## v0.17.0

Pratinjau HTML langsung di editor kode:

- **Tombol Pratinjau** — hanya muncul untuk berkas `.html`/`.htm`; merender isi editor saat ini termasuk perubahan yang belum disimpan, tombol **Kode** kembali ke editor, dan **Muat ulang** merender ulang. Area pratinjau sama besar dengan permukaan kode dan mengisi sisa ruang saat layar penuh.
- **Terisolasi (sandbox)** — pratinjau dirender lewat `srcdoc` ke iframe `sandbox="allow-scripts"` saja, tanpa izin origin sama, navigasi atas, atau form; script di dalamnya tidak dapat mengakses sesi atau API KeiNode. Kembali ke tampilan kode, mengganti berkas, atau menutup editor menghentikan pratinjau.
- **Batasan jujur** — CSS/JS inline dan CDN jalan, tetapi berkas relatif seperti `style.css` atau gambar lokal tidak termuat; pakai Hosting untuk situs lengkap. Kontrol cari/ganti, bungkus baris, dan font nonaktif selama pratinjau; status simpan tetap terlihat.
- Smoke test: 328 pemeriksaan (323 sebelumnya + 5 penjaga pratinjau HTML).

## v0.16.6

Pembersihan microcopy ronde 2 dari audit teks v0.16.5:

- **Label tidak ambigu** — Jalankan ulang KeiNode, Folder Baru, Bersihkan pencarian, Buat Server, Batalkan perubahan, Masa berlaku, Batas unduhan, Jumlah baris, Unduh log, Nyalakan/Hentikan Tunnel, dan Wake Lock Termux dengan tombol Kunci/Lepas.
- **Satu istilah Pasang** — Perintah Pasang dan tombol Pasang di Panel Server menggantikan keluarga kata Instal; id dan nilai internal tidak berubah.
- **Pengulangan dipangkas** — catatan meta Mode LAN di Pengaturan dihapus, kalimat status Wake Lock disamakan, Papan Tempel dan grafik riwayat ditulis lebih manusiawi, dan paragraf editor di Bantuan dipecah menjadi tiga bagian pendek.
- **Nilai mentah diterjemahkan** — status baterai, platform/arsitektur, dan nama antarmuka jaringan ditampilkan sebagai label Indonesia; timestamp log insiden memakai format lokal, detail insiden dan tag log konsol memakai kapitalisasi konsisten.
- **Singkatan dan status dirapihkan** — minimal/maksimal, placeholder berhuruf awal besar, jadwal Aktif/Mati, Pemasangan gagal, Belum dijalankan, serta label jenis aplikasi Hanya dipantau/Dikelola KeiNode/Bisa dipasang. Katalog Filebrowser menyebut pemeriksaan checksum-nya secara terang.
- Smoke test: 323 pemeriksaan (317 sebelumnya + 6 penjaga microcopy ronde 2).

## v0.16.5

Logo resmi K-Node menggantikan logo teks:

- **Simbol K-Node** — huruf K blok dengan lubang node di sambungan kedua lengannya; wordmark Archivo 900 di-outline, NODE di kotak kuning bayangan keras. Header dan drawer memakai lockup SVG, otomatis bertukar versi gelap saat tema gelap.
- **Favicon + ikon web** — favicon SVG/ICO (K di atas kuning, tetap kelihatan di tema browser gelap), apple-touch-icon, icon 192/512, maskable, dan webmanifest (PWA) dengan theme-color kuning.
- Server kini menyajikan MIME benar untuk PNG/ICO/webmanifest.
- Smoke test: 317 pemeriksaan (314 sebelumnya + 3 penjaga logo/favicon).

## v0.16.4

Perbaikan jepitan baris alat editor layar penuh dari screenshot HP:

- **Baris alat tidak terjepit lagi** — `overflow-x:auto` pada baris alat dan `overflow:hidden` pada bilah status membuat ukuran minimum flex item jadi 0, sehingga baris Cari/Ganti–Keluar layar penuh terjepit jadi garis tipis dan bilah status hilang. Kini semua baris kontrol `flex:0 0 auto`; hanya permukaan kode yang menyerap sisa tinggi.
- Badge status simpan tidak membungkus dua baris saat layar penuh.
- Smoke test: 314 pemeriksaan (313 sebelumnya + 1 penjaga baris kontrol layar penuh).

## v0.16.3

Perbaikan layar penuh editor kode dari laporan screenshot HP:

- **Fullscreen sungguhan** — tombol Layar penuh editor kini memakai Fullscreen API (`requestFullscreen` pada kartu editor, sama seperti terminal), jadi bilah alamat browser ikut hilang. Overlay CSS hanya cadangan bila API ditolak/tidak tersedia.
- **Keadaan tersinkron** — keluar lewat gestur/tombol sistem browser menyamakan label tombol editor; label terminal tidak lagi ikut berubah saat editor yang fullscreen.
- **Toolbar padat saat layar penuh** — nama berkas memendek dengan elipsis, badge bahasa disembunyikan (tetap ada di bilah status), baris alat satu baris yang bisa digeser, bilah status satu baris; area kode menyerap seluruh sisa tinggi.
- **Animasi tidak mengurung overlay** — stagger view dan panel memakai fill `backwards` agar transform akhir tidak menetap menjadi containing block bagi overlay `position:fixed`.
- Smoke test: 313 pemeriksaan (311 sebelumnya + 2 penjaga layar penuh editor).

## v0.16.2

Polesan animasi tanpa mengubah fitur, tata letak, atau teks:

- **Sistem gerak** — token durasi (`--dur-fast/base/slow`) + easing spring ringan; semua animasi hanya transform + opacity, tanpa geser tata letak.
- **Masuk view berurutan** — view-head lalu kartu-kartu statis muncul bergantian halus, ikon view-head pop kecil; isi daftar yang di-render ulang polling tidak ikut beranimasi.
- **Navigasi hidup** — pill aktif dock bertransisi dengan ikon terangkat, sheet Lainnya naik dari bawah + backdrop memudar, item drawer masuk berurutan.
- **Panel & overlay** — editor, konsol, backup, link berbagi, picker folder, form pasang, bilah cari/ganti, galeri layar penuh, akordeon Bantuan, dan toast masuk dengan fade + naik/zoom mengendap.
- **Mikro-interaksi** — hover terangkat hanya di perangkat tetikus, chip/baris berkas bertransisi, badge memasang berdenyut halus, badge berjalan bertitik hidup.
- **Kurangi gerak dihormati** — `prefers-reduced-motion` mematikan semua animasi/transisi termasuk jeda stagger.
- Smoke test: 311 pemeriksaan (306 sebelumnya + 5 penjaga animasi baru).

## v0.16.1

Pembersihan teks antarmuka (microcopy) tanpa mengubah perilaku, tata letak, atau bentuk API:

- **Tanpa kebocoran internal** — catatan pengembang, jalur berkas repo, dan istilah implementasi dihapus dari UI; penjelasan Immich tetap jujur di Bantuan.
- **Teks lebih ringkas** — paragraf utama dipangkas menjadi satu fakta kunci + peringatan, detail tetap di Bantuan, dan deskripsi view/drawer dibuat paralel.
- **Satu glosarium** — berkas, server, Masuk/Keluar, nama pengguna, ketuk, halaman, Hapus aplikasi, unggah/unduh, dan Link dipakai konsisten; label Start/Stop/Restart dipertahankan.
- **Status dan error manusiawi** — Aktif/Mati, jadwal backup Mati/Harian/Mingguan, waktu aktif detik/menit/jam, serta pesan validasi/backup/installer dalam bahasa Indonesia biasa.
- Smoke test: 306 pemeriksaan (298 sebelumnya + 8 penjaga microcopy baru).

## v0.16.0

Editor teks di Berkas naik kelas menjadi **editor kode** sungguhan — tetap zero dependency, tokenizer tulisan tangan, dan semua akses berkas tetap terkurung jail:

- **Permukaan kode** — kartu editor kini tepat sesudah daftar berkas (sebelum Link Berbagi), membuka + menggulir ke tampilan saat nama berkas/Edit diketuk. Nomor baris (gutter sticky), lapisan sorotan di belakang textarea transparan dengan metrik font identik dan satu kontainer scroll, jadi gutter/sorotan/kursor tidak pernah lepas sinkron — termasuk saat **Bungkus baris** aktif. Tinggi ±60dvh, **Layar penuh** overlay CSS, ukuran font A−/A+, bilah status (baris/kolom, total baris + karakter, bahasa, status simpan, font, bungkus).
- **Sorotan sintaks** — deteksi bahasa dari nama/ekstensi: JavaScript/TypeScript, JSON, HTML (tag/atribut), CSS (selektor/properti), Python, Bash, YAML, Markdown, env, teks biasa. Komentar, string, kata kunci, dan angka disorot; seluruh isi berkas di-escape sebelum dirender (tidak bisa menyuntikkan markup). Berkas sangat besar (>200KB atau >6000 baris) ditampilkan polos dengan catatan jujur di bilah status agar tetap responsif; batas editor tetap 512KB.
- **Perilaku edit** — Tab menyisipkan 2 spasi, Shift+Tab menggeser keluar, Enter menjaga indentasi (ekstra sesudah `{[(` atau `:` di Python/YAML), kurung/kutip tertutup otomatis dengan type-over dan Backspace menghapus pasangan kosong, `Ctrl/Cmd+S` simpan, `Ctrl/Cmd+F` cari/ganti.
- **Cari/Ganti** — sebelumnya/berikutnya, hitungan "n dari m", peka huruf (Aa), Ganti satu, Ganti Semua; hasil dipilih dan digulir ke tampilan.
- **Status kotor + keselamatan** — indikator Belum disimpan/Tersimpan, konfirmasi sebelum menutup/membuka berkas lain/Berkas Baru saat kotor, penjaga `beforeunload`. Tombol **Berkas Baru** membuat berkas kosong secara eksklusif (`POST /api/files/create`, mode `wx`): nama yang sudah ada ditolak 409 dan tidak pernah ditimpa. Baca berkas kini menyertakan `size` + `mtimeMs`; simpan mengirim `expectedMtimeMs` dan ditolak **409 konflik** bila berkas berubah di disk sejak dibuka — teks editor tidak dibuang, pengguna diarahkan menyalin lalu membuka ulang.
- Smoke test: 298 pemeriksaan (285 sebelumnya + 13 baru: create eksklusif/bersarang, create kedua 409 + isi utuh, read size/mtimeMs, write mtime cocok, konflik 409 + isi tidak tertimpa, struktur kartu/toolbar/cari-ganti/status, tokenizer + deteksi bahasa, status kotor/konflik, pintasan/perilaku edit, CSS gutter/sorotan/layar penuh, dokumentasi Bantuan).

## v0.15.1

Ronde konsistensi desain dari audit 390×844 + 360×800 — tidak ada fitur server baru dan tidak ada fitur yang dihapus; identitas neobrutalism, terminal 68dvh, dan zero dependency dipertahankan:

- **Header satu baris (44px)** — hanya hamburger + logo + Bantuan + tema. Duplikat Log/Pengaturan/nama pengguna/Keluar di header dicabut; Log & Pengaturan tetap di sheet Lainnya + drawer, nama pengguna + versi + Keluar kini di footer drawer.
- **View header standar untuk 10 view** — pola ikon + judul + deskripsi satu baris yang sama di Dashboard, Berkas, Terminal, Panel Server, Hosting, Aplikasi, Tunnel, Log, Pengaturan, dan Bantuan. Tombol **Muat Ulang Status** pindah ke slot aksi header Aplikasi (tidak lagi melayang di luar kartu); judul kartu pertama yang duplikat dirapihkan, peringatan Tunnel tetap tampil.
- **Target sentuh 44px + token tipografi** — semua varian `.btn` (button/tautan/label), `.btn.small`, tombol terminal, toggle Bantuan terminal, chip, aksi berkas, dan field/select minimum 44px; dock lima pill kini sama lebar (`flex:1 1 0`) dengan label **Panel Server** utuh. Skala tipe eksplisit (`--fs-body`, `--fs-muted`, `--fs-label`, `--fs-field`, `--fs-btn`, `--fs-h3`, `--fs-h4`, `--fs-view-title`, dst.) dipakai konsisten; `h4` memakai Archivo seperti heading lain dan margin heading dinormalkan.
- **Semantik warna tetap** — kuning = aksi utama/berjalan, pink = aktif/terpilih saja, merah = destruktif/error (`.btn.danger`), netral = sekunder/Stop/tutup, abu = berhenti/tidak aktif, biru = informasi. Diterapkan ke tombol Konsol/Folder/Restore/Stop/Hapus/Bersihkan/Restart, chip aktif, meter normal, toast error, badge, dan bayangan kotak peringatan. Badge Autostart/Watchdog/batas RAM tidak lagi semuanya kuning; status Tunnel berhenti kini abu dengan label Indonesia.
- **Bahasa + ikon satu glosarium** — Files→**Berkas**, Apps→**Aplikasi**, Quick Actions→**Aksi Cepat**, Download→**Unduh**, Upload→**Unggah**, Refresh Status→**Muat Ulang Status**, Logout→**Keluar**, Path→**Lokasi**, Up→**Naik**, File Manager→**Pengelola Berkas**; istilah teknis Start/Stop/Backup/Restore/Terminal/Hosting/Tunnel/Autostart/Watchdog dipertahankan. Label status konsisten Indonesia (Berjalan/Berhenti/Belum terpasang/Gagal) tanpa mengubah nilai status internal. Satu ikon per konsep: Panel Server `server`, Hosting `globe`, Tunnel `wifi` di dock/sheet/drawer/view header/Bantuan.
- **Perbaikan komponen** — duplikat `id="backupList"` diperbaiki (daftar Backup Otomatis Pengaturan kini `autoBackupList`, jadi tidak lagi bisa stuck “Memuat…”); tautan situs resmi aplikasi ditata konsisten (bukan URL biru mentah); spasi dinormalkan ke token 4/8/12/16/24; keadaan kosong picker folder/galeri/backup Pengaturan memakai pola yang sama; fokus keyboard + `prefers-reduced-motion` dipertahankan.
- Smoke test: 285 pemeriksaan (279 sebelumnya dengan 2 cek string yang memang berubah — target tombol kecil 44px dan label dock Panel Server — + 6 cek baru: struktur header satu baris, view header 10 view, keunikan id + `autoBackupList`, target sentuh/tipografi/dock, semantik warna tanpa tombol pink, glosarium bahasa/ikon/status).

## v0.15.0

Ronde polesan atas permintaan pemilik ("tinggal di-upgrade dan dikembangkan terus, dirapihkan, tambahkan tombol help, optimalkan navbar") — tidak ada fitur server baru; yang berubah adalah navigasi, bantuan di dalam app, konsistensi visual, dan tampang README. Tetap zero dependency:

- **View Bantuan baru** — tombol bantuan (ikon `circle-question`) kini menetap di header dan terlihat dari semua view, membuka view **Bantuan**: akordeon per bagian berisi **Mulai Cepat** (5 langkah), panduan per fitur (Dashboard, File Manager + link berbagi, Panel Server — picker folder, builder perintah + deteksi package.json, Perintah Instal, konsol, backup/restore server, env, batas RAM lunak —, Hosting, Apps + catatan jujur status installernya, Terminal, Backup & Restore utama, Jadwal Tugas, Tunnel & Mode LAN + peringatan keamanannya, Log, Pengaturan), **Pemecahan Masalah** (login terkunci — kunci 30 detik berlipat sampai maks 15 menit; konsol adopsi 409 → restart server; proses berhenti sesudah KeiNode restart → Autostart; tunnel tidak tersambung; watchdog menyerah; **lupa password** — tidak ada reset dari UI, pemulihan jujurnya adalah menghapus `config/auth.json` dari Termux lalu setup ulang, persis perilaku `lib/auth.js` saat file itu tidak ada), dan **Tentang** (versi dirender dari `/api/system/info`, lisensi MIT, tautan repo). Ada kolom **pencarian** yang menyaring bagian secara klien dan membuka yang cocok. Ikon FA baru dibenamkan lokal: `circle-question`, `bars`, `ellipsis`, `chevron-down` (path resmi FA Free 6.5.2).
- **Navbar/dock dioptimalkan** — dock melayang dipangkas dari 7 pill menjadi **5 pill**: **Dashboard, Files, Terminal, Server** (label pill Processes diganti "Server", mengikuti judul Panel Server) + **Lainnya**. View sekunder (**Apps, Hosting, Tunnel, Log, Pengaturan, Bantuan**) pindah ke **sheet bawah "Lainnya"** (grid ikon+label 3 kolom; tutup lewat ketuk backdrop / pilih item / Esc). Alasan komposisi: keempat view utama adalah yang dipakai harian (status, file, shell, panel server); Apps/Hosting/Tunnel adalah alur penyiapan berkala, dan Log/Pengaturan memang sejak lama sekunder dari header. Dengan 5 pill, label di layar ≤480px kembali lega (10px, tanpa clipping — sebelumnya 7 pill dipaksa 8.5px). Target sentuh pill ≥44px, `env(safe-area-inset-bottom)` tetap dihormati.
- **Drawer hamburger** — tombol hamburger (ikon `bars`) di kiri header, di samping logo, membuka **drawer navigasi lengkap** dari kiri: **semua 10 view** sebagai daftar menu (ikon + label + deskripsi satu baris), view aktif disorot pink, footer memuat versi KeiNode (dari `/api/system/info`) + tombol Logout yang memakai wiring logout yang sudah ada. Drawer menutup lewat backdrop, tombol ×, Esc, usap ke kiri, atau memilih item. Navigasi kini **terpusat di `showView()`** — ia menyinkronkan status aktif di dock, sheet, dan drawer sekaligus, jadi jalur mana pun (termasuk lompatan Kelola File dari Hosting) konsisten; tidak ada view yang hilang dan semua `id` view tetap sama.
- **Perapihan visual** — grid aksi kartu kini **seragam lintas Panel Server & Apps** mengikuti pola Hosting: `.act-main` (aksi utama 2 kolom), `.act-sub` (lanjutan 2 kolom), `.act-full` (satu tombol selebar kartu) — kartu server tidak lagi satu baris flex berisi 10 tombol yang membungkus tak menentu. Kartu di dalam `.grid` (Apps/Hosting) tidak lagi margin dobel (gap grid + margin kartu). Tombol ikon header naik ke target sentuh min 44×44px. Teks keadaan kosong diseragamkan pola "Belum ada … + satu baris petunjuk" (katalog Apps, daftar backup server).
- **README di-restyle** — tampang profesional modern: emoji di judul seksi & tabel fitur dihapus, baris badge tech-stack (Node.js, JavaScript, Termux, Android, Font Awesome), diagram arsitektur **Mermaid**, callout GitHub (`[!NOTE]`/`[!TIP]`/`[!WARNING]`) untuk catatan keamanan & tunnel/LAN, divider antar seksi, dan footer. Seluruh isi faktual, changelog lama, dan roadmap dipertahankan.
- Smoke test: 279 pemeriksaan (269 lama tetap hijau + 10 baru: markup tombol bantuan/view Bantuan/FAQ auth.json, komposisi dock 5 pill + isi sheet, markup drawer + jangkauan 10 view, wiring navigasi terpusat di app.js, grid aksi seragam + CSS drawer/sheet/bantuan, target sentuh 44px). Tidak ada cek lama yang diubah — cek dock lama hanya menegaskan keberadaan `floatingNav`, yang tetap ada.

## v0.14.0

Panel Server naik kelas lagi — backup menjadi arsip yang bisa dipulihkan, server bisa diedit, dan wizard Buat/Edit Server jauh lebih memandu. Tetap zero dependency:

- **Backup TERSIMPAN per server + restore** — **SEMANTIK BERUBAH dari v0.13.0:** `POST /api/processes/:name/backup` tidak lagi mengunduh ZIP langsung; kini ZIP **disimpan** ke `data/server-backups/<nama>/keinode-server-<nama>-<ts>.zip` (koleksi + plafon yang sama) dan menjawab JSON `{ok, file, size, pruned}`. Baru: `GET /api/processes/:name/backups` (daftar, terbaru dulu), `GET .../backups/download?file=` (validasi basename ketat, terkurung folder backup server itu), `DELETE .../backups/:file`, dan `POST .../backups/restore` — menghentikan server bila jalan, memotret isi cwd saat ini ke snapshot folder `pre-restore-<ts>/` (dengan plafon; snapshot gagal = restore batal sebelum cwd disentuh), mengosongkan cwd, lalu mengekstrak ZIP dengan anti zip-slip. Server **tidak** dinyalakan lagi otomatis (`restartRequired: true`). **Retensi maks 5** backup per server — yang tertua terhapus otomatis saat membuat backup baru dan dilaporkan di respons. Panel Backup per kartu: daftar + Buat / Unduh / Pulihkan (konfirmasi keras) / Hapus.
- **Variabel lingkungan per server** — definisi proses menerima `env {KEY: value}` (kunci pola nama variabel shell, nilai string maks 2000 char, maks 50 entri; tidak valid ditolak 400). Spawn menggabungkan `{...process.env, ...def.env}`. **Kontrak kerahasiaan:** nilai env bisa berisi rahasia, jadi API **tidak pernah mengembalikannya sesudah dibuat** — `describe()` hanya memberi nama kunci (`envKeys`) + nilai tertopeng `'***'`. Form wizard punya textarea `KEY=VALUE` per baris; saat edit, kolom mulai **kosong** = env lama dipertahankan (field env absen di PUT = tidak diubah; field hadir = diganti total; ada centang eksplisit "hapus semua env").
- **Edit Server** — formulir wizard merangkap edit (nama dikunci): command, cwd, Perintah Instal, batas RAM, aksi batas, autostart, watchdog, env. Mengubah **command/cwd server yang sedang berjalan ditolak 409** ("hentikan dulu") — definisi tidak boleh berbohong soal proses yang hidup.
- **Pemakaian disk per server** — `describe()` menyertakan `diskMB` untuk cwd: jalan rekursif (symlink tidak diikuti) dengan plafon 20.000 entri — lewat plafon hasilnya `null` + `diskPartial: true` (mengaku tidak dihitung penuh, bukan angka parsial yang menyamar pasti). Di-cache 60 detik per proses karena daftar proses adalah endpoint polling. Kartu server menampilkan "Disk: X MB".
- **Sparkline riwayat di konsol** — sampler 10 detik yang sama kini mengambil sampel **semua** proses yang jalan ke ring buffer 60 titik (±10 menit) per proses; `describe()` menyertakan `statsHistory`. Konsol menggambar dua sparkline SVG (CPU + RAM) berlabel "riwayat ±10 menit, sampel 10 detik", mengikuti gaya sparkline dashboard.
- **Ekstra konsol** — tombol **Bersihkan Log** (`POST /api/processes/:name/log-clear` — log KeiNode murni buffer memori, jadi mengosongkan buffer adalah seluruh ceritanya) dan **Unduh Log** (mengunduh log yang tampil sebagai `.txt`, murni sisi klien).
- **Picker folder kerja** — tombol **Pilih Folder** di wizard membuka browser folder sederhana di atas `GET /api/files` (jail ditegakkan server): masuk subfolder, naik `..`, **Pakai Folder Ini** mengisi kolom CWD. Path yang ditulis adalah path **relatif** — dan sejak versi ini **cwd relatif diartikan relatif ke root file manager** lalu disimpan sebagai path absolut (sebelumnya cwd diteruskan apa adanya ke spawn). Input teks manual tetap tersedia.
- **Builder perintah start** — chip perintah cepat di wizard (`node server.js`, `node index.js`, `npm start`, `npm run dev`, `npm install` → ke Perintah Instal, `python3 main.py`, `python3 app.py`, `bash start.sh`) yang mengisi kolom Command dan tetap bebas diedit. **Saran otomatis dari folder terpilih:** `package.json` dibaca lewat API file terjail — tiap `scripts` menjadi chip `npm run <nama>` (script `start` disorot; bila package.json ada, preset npm didahulukan), dan file `main.py`/`app.py` memunculkan chip Python-nya. Deteksi yang gagal diam-diam jatuh ke preset statis.
- **Perintah Instal per server** — field opsional `installCommand` (array, validasi sama dengan command) + kolom wizard dengan preset chip sendiri (`npm install`, `npm ci`, `pip install -r requirements.txt`, `pkg install -y …`). Tombol **Instal** di kartu server menjalankan `POST /api/processes/:name/install`: perintah dijalankan **sekali** di cwd server sebagai proses lepas, outputnya masuk **buffer log yang sama** dengan server (awalan `[instal]`, ditutup baris `[instal] selesai (kode 0)` / `[instal] gagal (kode N)`), dan env server ikut berlaku. Server yang sedang jalan atau instal yang sedang berjalan ditolak **409**; start di tengah instal juga ditolak. Selama instal berjalan `describe()` melaporkan `installing: true` dan UI menonaktifkan tombol Start/Instal.
- Smoke test: 269 pemeriksaan (234 lama + 35 baru: backup tersimpan/daftar/unduh/retensi/restore roundtrip + snapshot/traversal, env sampai ke proses + topeng API + kontrak PUT, edit 409/200, diskMB, statsHistory via tick sampler langsung, log-clear, Perintah Instal end-to-end + penolakan 409/400, cwd relatif).

## v0.13.0

Tab Processes naik kelas menjadi **Panel Server** ala Pterodactyl — server kini dipantau dan dikendalikan seperti panel hosting, tetap zero dependency:

- **Statistik live per server** — `describe()`/API proses kini menyertakan `stats {cpuPercent, memMB, uptimeSec}` untuk proses yang jalan, dihitung untuk **seluruh grup proses** (child detached = group leader) dari `/proc/<pid>/stat` (utime+stime) + `/proc/<pid>/status` (VmRSS). CPU% adalah delta jiffies antar pemanggilan: sampel pertama selalu `null` (UI menampilkan "—"), dan kegagalan membaca `/proc` menghasilkan field null — tidak pernah angka karangan. Kartu server menampilkan bar CPU + RAM + uptime yang disegarkan polling ringan tiap 3 detik (hanya baris statistik yang diperbarui, tanpa render ulang kartu).
- **Konsol beneran** — spawn kini eksplisit memakai stdin **pipe**; panel log menjadi konsol: log live (polling 2 detik) + baris perintah yang menulis ke stdin proses lewat `POST /api/processes/:name/console`. Perintah yang dikirim dicatat ke log dengan awalan `> `. Proses **adopsi** (warisan sesi sebelumnya, tanpa ChildProcess) jujur tidak bisa menerima input: API menjawab **409** dan UI menonaktifkan baris perintahnya dengan penjelasan + arahan restart.
- **Template "egg"** — `GET /api/processes/templates`: Node.js App, Python App, Bash Script, Situs Statis (command `null` — wizard mengarahkan ke tab Hosting), dan Kustom. Wizard **Buat Server** memakai chip template untuk mengisi awal command.
- **Backup per server** — `POST /api/processes/:name/backup` mengunduh ZIP (penulis STORE yang sama dengan unduh ZIP Files, plafon 1000 entri/200MB, yang dilewati dilaporkan lewat header `X-Zip-Skipped`) berisi folder cwd server. cwd wajib ter-resolve **di dalam jail file manager** — di luar itu ditolak 400.
- **Batas RAM lunak (soft limit)** — definisi proses menerima `memLimitMB` (0 = mati) + `limitAction` (`none`/`restart`). Sampler 10 detik menjumlah RSS grup; pelampauan dicatat sebagai insiden `mem-limit` dan, bila aksinya `restart`, proses di-restart maks 1x per 5 menit. **Jujur:** Android tidak punya cgroups — ini pemantauan + reaksi, bukan penegakan kernel; UI melabelinya persis begitu ("Batas RAM lunak").
- Smoke test: 234 pemeriksaan (220 lama + 14 baru: shape template, statistik dua sampel, roundtrip konsol echo, konsol ke proses berhenti/hantu, backup ZIP terverifikasi pembaca ZIP + penolakan cwd luar jail, penolakan memLimitMB negatif, unit keputusan batas RAM).

## v0.12.2

Perbaikan isolasi tes Hosting — **tidak ada perubahan perilaku produk**. Di HP pemilik suite turun ke 203/207: keempat kegagalannya di cek Hosting, karena server tes mengambil port alokasi otomatis 8100 yang di HP itu sedang dipakai situs asli pemilik ("mycheck", dilayani instans produksi) — jawaban HTTP yang dinilai datang dari server asing itu, bukan fixture. Kode produk & allocator terbukti benar; tesnya yang tidak terisolasi dari data pemakaian asli. Sekarang:

- **Kondisi HP direproduksi di suite** — di awal blok Hosting, snapshot store diambil, lalu situs dummy "pemilik" ditanam lewat API di port 8100 dan listener-nya dinyalakan; blok itu menegaskan port 8100 diduduki **server asing ber konten non-fixture** (di HP: instans produksinya sendiri), persis keadaan yang menggagalkan run di sana.
- **Cek HTTP pindah ke port kustom khusus** — situs uji memakai port bebas hasil probing di rentang 18900–18919 (ditegaskan bebas sebelum start), dan index fixture memuat **marker acak unik per run**; cek GET/CSS/HEAD menegaskan isi fixture persis (termasuk Content-Length == ukuran fixture), jadi server asing tidak bisa menghasilkan lulus palsu. Cek port-tutup memakai port uji itu sendiri, dan listener dummy ditegaskan tetap hidup sesudahnya.
- **Alokasi otomatis tanpa asumsi nilai** — hanya ditegaskan: port di rentang 8100–8199, unik terhadap semua situs di store, dan tidak menabrak situs lama/dummy.
- **Cleanup terisolasi** — blok Hosting & blok v0.12.1 hanya menghapus situs buatannya sendiri (berdasarkan id) dan di akhir menegaskan store kembali **persis** seperti snapshot awal blok; dummy dibersihkan terakhir.
- Smoke test: 220 pemeriksaan (207 sebelumnya; blok Hosting ditulis ulang + cek isolasi baru).

## v0.12.1

Hosting dirapikan + dikembangkan atas masukan pemilik (v0.12.0 phone-approved, situs jalan di port 8100):

- **Kartu situs rapi** — blok URL (Lokal & LAN) kini kompak: satu baris label + URL monospace, lalu grid 2 kolom **[Buka] [Salin]** tepat di bawahnya (sebelumnya tombol Salin jatuh yatim ke baris sendiri). Aksi kartu jadi grid seragam pola kontrol terminal: **[Start] [Stop]**, **[Autostart] [Hapus]**, **[Log] [Kelola File]** — lebar & tinggi konsisten, state disabled tetap jujur.
- **Tombol Log & Kelola File** — Log melompat ke tab Processes dan membuka log proses `hosting-<id>` (mekanisme `openProcessLog` yang sama dengan kartu proses); Kelola File melompat ke tab Files langsung di folder root situs.
- **Port kustom (opsional)** — formulir Situs Baru menerima port pilihan pemilik: bilangan bulat 1024–65535, bukan port cadangan layanan KeiNode (8080 KeiNode, 8081 Nextcloud, 8082 Filebrowser, 8384 Syncthing, 20128 9Router), tidak dipakai situs lain / proses terdaftar — selain itu ditolak 400 dengan pesan jelas. Kosong = otomatis seperti sebelumnya.
- **Dock 7 item lebih lega** — label dock di layar ≤480px diperkecil (9px → 8.5px) supaya label seperti "Processes"/"Hosting" tidak menyentuh tepi pill aktif; terverifikasi headless 390px tanpa overflow.
- Smoke test: 203 pemeriksaan (195 lama + 8 baru: port kustom & konflik/cadangan/tidak valid, port otomatis tetap default, markup grid URL/aksi + input port, wiring Log/Kelola File).

## v0.12.0

Fitur baru: **Hosting — cPanel mini untuk situs statis** (tab baru di dock). Pemilik membuat situs dari folder mana pun di file manager; tiap situs dilayani server statisnya sendiri di port-nya sendiri dan dikelola seperti cPanel (buat / start / stop / buka / hapus).

- **Server statis mandiri** (`lib/site-server.js`) — proses terpisah per situs (dijalankan registry proses sebagai `hosting-<id>`): hanya GET & HEAD (selain itu 405), folder melayani `index.html`-nya (tanpa daftar isi folder), file hilang 404. Jail ketat: root di-realpath sekali saat start, lalu tiap request divalidasi `resolveSafe()` dari `lib/files.js` — disiplin yang sama persis dengan file manager; `..`, path terenkode, dan symlink kabur semuanya 404. MIME untuk tipe web umum, `Cache-Control: no-cache` untuk HTML dan 1 jam untuk aset, satu baris log per request (tertangkap log proses), SIGTERM ditangani rapi. **Hanya situs statis** — PHP/server-side di luar cakupan dan label UI mengatakannya apa adanya.
- **Manajer situs** (`lib/sites.js`, store `data/sites.json`, penulisan atomik) — validasi: nama wajib & unik (case-insensitive), folder harus ada + berupa folder + di dalam jail. Port dialokasikan otomatis dari rentang **8100–8199** (pertama yang bebas; ikut memeriksa port yang muncul di command proses terdaftar). Host listen mengikuti Mode LAN saat situs di-start (definisi proses diselaraskan tiap start). Toggle **Autostart** per situs tersimpan di store dan disinkronkan ke flag autostart prosesnya. Hapus situs: proses dihentikan dulu (await) lalu dicabut dari registry — **folder & isi situs tidak ikut terhapus**.
- **API** (di balik login + gerbang Origin yang sama): `GET/POST /api/sites`, `POST /api/sites/:id/start|stop`, `PUT /api/sites/:id` (autostart), `DELETE /api/sites/:id`. Status situs menggabungkan state proses (berjalan/berhenti + pid) dan URL efektif (lokal, plus LAN bila Mode LAN benar-benar aktif).
- **UI** — tab **Hosting** di dock (kini 7 tab; ukuran dock diperkecil di layar sempit supaya muat 390px): formulir Situs Baru (nama + folder dengan datalist bantuan, port otomatis), kartu situs bergaya cPanel (badge status, folder, port, URL lokal/LAN dengan tombol Buka + Salin, Start/Stop, toggle Autostart, Hapus dengan konfirmasi yang menegaskan folder tidak ikut terhapus), keadaan kosong dengan arahan. Semua umpan balik lewat toast.
- Smoke test: 195 pemeriksaan (171 lama + 24 baru: API situs tanpa login 401; CRUD situs (buat/duplikat/di luar jail/berupa file/tidak ada), port unik dua situs; server statis langsung (index, MIME + cache aset, traversal terenkode 404, symlink kabur 404, file hilang 404, POST 405, HEAD); autostart persisten + sinkron ke proses; stop menutup port; hapus mencabut proses tapi folder tetap utuh; daftar kosong sesudah cleanup).

## v0.11.4

Hardening ronde 2: lima sisa temuan audit susulan v0.11.3 (`docs/audit-v0.11.3.md`) dibereskan — N1, N2, N3, dan temuan lama #6 + #7. Tidak ada fitur baru yang menghadap pengguna.

- **Proses yatim saat server berhenti/restart (N1, SEDANG)** — dua lapis. (a) *Shutdown rapi:* handler SIGTERM/SIGINT dan rute Restart Server kini memakai rutin yang sama — hentikan SEMUA proses managed lewat `stop()` yang ada, dibatasi total ~6 detik (`Promise.race`) supaya shutdown tidak menggantung; pada restart, proses pengganti di-spawn **sesudah** proses managed berhenti. (b) *Rekonsiliasi boot:* pid proses yang jalan kini dicatat di registry (`lastPid` di `data/processes.json`, dibersihkan saat proses exit). Saat modul proses dibuat, tiap `lastPid` diperiksa: pid mati → catatan dibersihkan; pid hidup + argv di `/proc/<pid>/cmdline` cocok dengan command registry → proses **diadopsi** sebagai running (terlacak lagi, bisa di-stop, ditandai `adopted` di API; log sesi lamanya memang tidak bisa diambil dan dikatakan apa adanya); pid hidup tapi identitas beda (pid dipakai ulang proses lain) → **tidak disentuh**, catatan saja dibersihkan. Di platform tanpa `/proc`, adopsi jatuh ke pemeriksaan keberadaan pid saja. Autostart melewati proses adopsi (sudah `running`) — tidak ada lagi spawn ganda berebut port.
- **Security header (temuan lama #6)** — semua respons server kini membawa `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, dan `Referrer-Policy: no-referrer` (dipasang sekali di awal handler, jadi ikut di API, file statis, unduhan, dan halaman error). **CSP sengaja ditunda**: xterm.js memakai inline style dan CSP ketat berisiko merusak terminal — keputusan sadar, dicatat di komentar kode.
- **Cek Origin (temuan lama #7)** — lapisan defense-in-depth anti-CSRF di atas SameSite=Lax: semua permintaan `/api/*` yang mengubah state (POST/PUT/DELETE, termasuk setup/login/logout) dan upgrade WebSocket terminal kini memeriksa header `Origin` bila ada — host (host:port) harus sama persis dengan header `Host`, selain itu ditolak 403. Permintaan **tanpa** Origin (curl, klien native) tetap lolos; ini lapisan khusus browser, bukan pengganti autentikasi.
- **Race uninstall (N3, RENDAH)** — `uninstall()` di `lib/installer.js` kini async dan **menunggu `stop()` selesai sebelum folder app dihapus**, untuk semua app installable (sebelumnya hanya Nextcloud yang punya mitigasi khusus, dan itu pun sesudah stop fire-and-forget). Rantai route server → `apps.uninstallApp` → installer kini async ujung ke ujung.
- **Bucket lockout lewat tunnel (N2, RENDAH)** — kunci rate-limit login kini dihitung `clientKey()` di server.js: peer loopback (posisi cloudflared) + header `X-Forwarded-For` → kunci memakai entri **pertama** XFF, jadi tiap pengunjung tunnel punya bucket sendiri dan tidak bisa mengunci pemilik; peer non-loopback mengabaikan XFF sepenuhnya (dari LAN header itu bisa dipalsukan), dan loopback tanpa XFF tidak berubah.
- Smoke test: 171 pemeriksaan (153 lama + 18 baru: header keamanan di API + statis, gerbang Origin HTTP (403 / lolos / tanpa Origin) + upgrade WS (403 / 101), rekonsiliasi boot (adopsi / pid mati / pid dipakai-ulang / stop hasil adopsi), urutan uninstall-menunggu-stop dengan processes palsu, shutdown SIGTERM instans kedua membunuh proses managed-nya, dan pemisahan bucket lockout per XFF — ditaruh paling akhir suite seperti cek lockout sebelumnya).

## v0.11.3

Koreksi v0.11.2 atas masukan pemilik: terminal diperbesar jadi 68dvh.

- **Rantai flex satu-layar v0.11.2 dicabut** — aturan `body.on-terminal` (body `100dvh` + rantai flex `#tab-terminal → .term-card → #termWrap` ke `.term-screen`) dan toggle kelasnya di `showView` dihapus total. Di HP pemilik cara itu justru membuat layar xterm menyusut (terukur headless 241px pada viewport uji 390×844) karena header dua baris + bar tombol + baris kontrol ikut memakan satu layar yang sama. Prioritas pemilik: area terminal yang besar; scroll halaman untuk mencapai kontrol di bawah diterima (perilaku pra-v0.11.2 — tidak pernah dikeluhkan; keluhan awalnya hanya paragraf bantuan yang panjang).
- **Layar terminal 68dvh** — `.term-screen{height:68dvh;min-height:340px}`, sengaja lebih besar dari era pra-v0.11.2 (`min(50dvh,440px)`). Terukur headless (Chrome, 390×844): layar xterm **574px** (persis 68% dari 844; v0.11.2 hanya 241px), tanpa overflow horizontal; halaman Terminal kembali scroll vertikal (dokumen 1225px) — memang itu yang diminta. Mode Layar Penuh tidak berubah.
- **Yang dipertahankan dari v0.11.2** — panel Bantuan lipat (tertutup secara default, teks sama persis), baris meta ringkas (status + tombol Bantuan), dan semua pemicu fit ulang xterm (ganti tab, resize, rotasi, buka/tutup Bantuan, perubahan fullscreen).
- Smoke test: 153 pemeriksaan (3 cek terminal v0.11.2 ditulis ulang menjadi cek v0.11.3: bantuan tertutup secara default, aturan `68dvh` + lantai `340px` hadir, tidak ada lagi aturan `body.on-terminal{` maupun toggle `on-terminal` di app.js).

## v0.11.2

Perbaikan tata letak Terminal dari temuan pemakaian di HP: teks penjelasan panjang tidak lagi memakan layar, dan tinggi terminal kini dinamis mengikuti viewport.

- **Bantuan jadi panel lipat** — paragraf penjelasan terminal (±204px, dulu selalu tampil di bawah kontrol) kini bersembunyi di balik tombol **Bantuan** di baris status (tertutup secara default; teksnya sama persis, tidak dikurangi). Baris status menjadi satu baris ringkas tepat di bawah kontrol: status koneksi di kiri, tombol Bantuan di kanan. Membuka/menutup panel memicu fit ulang xterm, dan panel dibatasi `max-height: 32dvh` dengan scroll internal.
- **Tinggi terminal dinamis** — tinggi tetap `min(50dvh, 440px)` dihapus. Selama tab Terminal aktif, `app.js` memasang kelas `body.on-terminal`: body menjadi kolom flex `100dvh`, `<main>` menyerap ruang di antara header dan navbar melayang (padding bawah mode ini 88px, tepat di atas tepi navbar), dan rantai flex `#tab-terminal → .term-card → #termWrap` memberi `#termScreen` seluruh ruang sisa (`flex:1`, `min-height:0`) sesudah bar tombol + baris kontrol. Kelas dicabut begitu pindah tab — view lain tidak berubah sama sekali, dan mode Layar Penuh tidak berubah. FitAddon di-fit ulang pada: ganti tab ke Terminal, resize jendela, rotasi, buka/tutup Bantuan, dan perubahan fullscreen.
- **Terukur headless (Chrome, 390×844)** — sebelum: halaman Terminal setinggi **1289px** (wajib scroll; layar xterm 422px tetapi baris kontrol + status jatuh di bawah lipatan layar). Sesudah: seluruh view pas **844px tanpa scroll dan tanpa overflow horizontal**; `#termWrap` 610px dan terlihat utuh; layar xterm menyerap sisa ruang = **241px** pada viewport uji ini — angka mentahnya lebih kecil dari 422px karena header dua baris (78px) dan bar tombol + kontrol (±347px) kini ikut tinggal di dalam layar yang sama, bukan di halaman scroll terpisah. Bantuan terbuka: panel 213px, layar menyusut otomatis dan kembali persis saat ditutup.
- Smoke test: 153 pemeriksaan (3 baru: panel bantuan + teks tetap di dalamnya, CSS `body.on-terminal` & hilangnya tinggi tetap 50dvh, wiring `on-terminal` + handler Bantuan di app.js).

## v0.11.1

Rilis hardening: lima temuan teratas audit keamanan v0.11.0 (`docs/audit-v0.11.0.md`) dibereskan. Tidak ada fitur baru yang menghadap pengguna selain perilaku keamanan yang kini ditegakkan.

- **Rate limiting login** (temuan 1, TINGGI) — percobaan login dilacak per **(IP + username)**: sesudah **5 kegagalan berurutan** kunci terkunci **30 detik**, dan setiap putaran kunci berikutnya berlipat (1 mnt, 2 mnt, …) sampai plafon **15 menit**. Selama terkunci, login ditolak **429** — bahkan dengan password yang benar — lengkap dengan `retryAfterSeconds` di respons JSON. Login sukses mereset penghitung. Peta pelacakan dibatasi 1000 entri dan entri basi dibersihkan otomatis.
- **Verifikasi password selalu menjalankan scrypt & berjalan async** (temuan 1 + 8) — username yang tidak dikenal diverifikasi terhadap **hash dummy**, jadi waktu respons tidak lagi membocorkan username valid atau bukan (oracle timing ditutup, pesan error memang sudah generik). Scrypt kini lewat `promisify` (thread pool), bukan `scryptSync`, supaya rentetan percobaan login tidak membekukan event loop server.
- **PostgreSQL Nextcloud socket-only** (temuan 2) — postgres untuk Nextcloud kini dijalankan dengan `listen_addresses=''` di kedua jalur start (instance sementara tahap 2 installer dan wrapper `start.sh`): **tidak ada listener TCP sama sekali**, satu-satunya jalur adalah socket unix di folder app. Konfigurasi `occ` memang sudah memakai folder socket sebagai `--database-host` (terverifikasi, tidak berubah).
- **Sesi kedaluwarsa di server** (temuan 3) — sesi ditolak & dibuang sesudah **7 hari** sejak dibuat (selaras `Max-Age` cookie), bukan hanya mengandalkan kedaluwarsa cookie di browser. Catatan: sesi memang hidup di Map in-memory, jadi **restart server selalu memutuskan semua sesi** — perilaku lama yang disengaja.
- **Zip-bomb ditahan dari byte aktual** (temuan 4) — `lib/zipread.js`: `inflateRawSync` kini diberi `maxOutputLength` sebesar sisa budget, dan budget dihitung dari byte aktual hasil dekompresi (plafon gabungan tetap 1GB); header yang berbohong tidak bisa lagi memicu alokasi raksasa. Pemeriksaan ukuran deklarasi dipertahankan sebagai filter awal, dan `extractZip` menegakkan plafon yang sama secara kumulatif antar-entri serta membersihkan file separuh jalan bila ekstraksi gagal di tengah.
- **`stop()` proses dieskalasi** (temuan 5) — child kini di-spawn `detached: true` (memimpin grup prosesnya sendiri). `stop()` menjadi async: SIGTERM, tunggu sampai 3 detik, lalu **SIGKILL ke seluruh grup** (`kill(-pid)`) + child langsung; resolve hanya sesudah exit terkonfirmasi. `restart()` menunggu kematian instans lama sebelum men-spawn pengganti — tidak ada lagi instans ganda tak terlacak. `unregister()` tetap sinkron (stop berjalan di latar).
- Smoke test: 150 pemeriksaan (138 lama + 12 baru: eskalasi stop untuk proses anti-SIGTERM (register + SIGKILL ≥3 dtk + pid benar-benar mati), zip-bomb header-berbohong + plafon `maxOutputLength` + plafon kumulatif extractZip, `listen_addresses=''` di dua jalur start postgres, sesi >7 hari ditolak (unit, Date.now dimanipulasi), paritas pesan error login, dan urutan lockout 400×4 → 429 → password benar tetap 429).

## v0.11.0

App Center naik kelas: dari label "planned" menjadi **installer sungguhan**, mengikuti vonis `docs/app-installer-research.md` (riset feasibility dengan bukti index paket Termux + rilis resmi).

- **Framework installer** (`lib/installer.js`) — install adalah **job async per app**: state persisten di `data/apps/<id>/install.json` (`idle|running|done|failed`, untuk Nextcloud per-tahap), log mengalir ke `data/apps/<id>/install.log`. API: `POST /api/apps/install {id, stage?, adminPassword?}` (202; 400 validasi, 409 bila sedang berjalan/sudah terpasang) dan `GET /api/apps/install-status?id=` (state + tahap + 60 baris log terakhir). Semua langkah adalah argv **tetap dari kode** (`spawn` `shell:false`) — input pengguna tidak pernah diinterpolasi ke perintah. Selesai install, app didaftarkan ke process manager sebagai proses `app-<id>` (autostart & watchdog mati secara default) dan kartu Apps mengambil alih dengan tombol Start/Stop biasa + **Hapus instalan** (`POST /api/apps/:id/uninstall` — stop proses, cabut registry, hapus folder app; dengan `confirm()`).
- **Keamanan password** — password admin Filebrowser & Nextcloud **dibuat pemilik di dialog install**; password DB Nextcloud **dibangkitkan acak** dan hanya disimpan di `data/apps/nextcloud/dbpass` (izin 0600). Tidak satu pun password ditulis ke `install.log`, `install.json`, atau respons API: semua jalur log & pesan error melewati fungsi `redact()` yang menutupi setiap secret yang dikenal. Panjang minimum mengikuti aturan upstream yang benar-benar ditegakkan: **Filebrowser min 12** (CLI v2.63 menolak yang lebih pendek), **Nextcloud min 10** (default `password_policy` NC 35).
- **Filebrowser (one-click, port 8082)** — unduh `linux-arm64-filebrowser.tar.gz` dari rilis resmi **v2.63.23 yang dipin**, verifikasi **SHA256 melawan `filebrowser_2.63.23_checksums.txt`** resmi (gagal = install berhenti), ekstrak binary dengan parser tar internal, `config init` + `users add admin --perm.admin`, start: `filebrowser -d <db> -a 127.0.0.1 -p 8082 -r <root file KeiNode>`. Resep ini terverifikasi di luar HP: checksum cocok dengan rilis asli dan urutan CLI yang sama dijalankan terhadap binary resmi (admin terbuat, `Admin=true`).
- **Syncthing (one-click, port 8384)** — `pkg install -y syncthing`, verifikasi binary di PATH, start: `syncthing serve --home data/apps/syncthing/home --gui-address 127.0.0.1:8384 --no-browser`. Label jujur di kartu: pairing Device ID tetap manual di GUI Syncthing.
- **Nextcloud (installer terpandu 3 tahap, port 8081)** — Tahap 1: `pkg install` PHP 8.5 + php-fpm + ekstensi (gd, pgsql, apcu, redis) + **PostgreSQL** (MariaDB Termux 13.1.2 di luar daftar resmi NC maks 12.3, jadi tidak dipakai) + nginx + cronie. Tahap 2: `initdb` cluster khusus di folder app, role+database `nextcloud` dibuat saat PostgreSQL dinyalakan sementara di socket unix folder app lalu dimatikan lagi. Tahap 3: unduh **Nextcloud 35.0.3** (mendukung PHP 8.3–8.5) + verifikasi `.zip.sha256` resmi, ekstrak dengan `extractZip` baru di `lib/zipread.js` (menulis per entri ke disk, anti zip-slip, membuang segmen `nextcloud/`), tulis konfigurasi nginx (listen 127.0.0.1:8081, fastcgi ke socket php-fpm folder app) + php-fpm, lalu `occ maintenance:install` memakai kredensial DB + password admin dari pemilik, dan `trusted_domains` untuk localhost. Yang didaftarkan ke process manager adalah **satu wrapper** `start.sh` yang menyalakan PostgreSQL + php-fpm + nginx dan mematikan ketiganya lewat trap saat dihentikan. Kartu Nextcloud memuat peringatan RAM ±0,5–1 GB. Batasan jujur: cron latar Nextcloud tidak dijadwalkan (fallback AJAX cron Nextcloud yang dipakai), dan akses LAN butuh menambah `trusted_domains` untuk IP LAN HP secara manual.
- **Immich DIHAPUS dari katalog** — vonis riset: tidak feasible di Termux (wajib Docker + PostgreSQL dengan ekstensi VectorChord yang tidak ada di Termux + RAM minimum resmi 6 GB). Sebagai gantinya tab Apps memuat satu baris penjelasan jujur di bawah katalog. Entri lama Nextcloud `planned` juga hilang — digantikan installer di atas.
- **UI Apps** — kartu installable menampilkan status apa adanya: "Belum terpasang" + tombol Pasang (form password inline untuk Filebrowser), progres tahap + **log install live** (polling `install-status` tiap 2 detik, hanya saat tab Apps terbuka), kegagalan dengan pesan error + ekor log + tombol Coba lagi, tahap-tahap Nextcloud sebagai baris per tahap dengan tombol Jalankan/Ulangi, dan Hapus instalan untuk yang terpasang. Semua umpan balik lewat toast.
- Tes: cakupan App Center ditulis ulang untuk katalog baru (nextcloud `installable`, immich absen) + 15 pemeriksaan installer baru — validasi API (id tak dikenal, tanpa password, password di bawah minimum upstream, stage Nextcloud tidak valid / melompati tahap, app non-installable) dan unit `extractZip` (strip segmen + tolak zip-slip). Job install beneran sengaja TIDAK dijalankan di env tes (tanpa internet & pkg) — yang diuji adalah seluruh jalur validasinya.

## v0.10.0

Dua fitur besar: backup yang bisa benar-benar memulihkan, dan link berbagi per file.

- **Backup Lengkap & Restore** (`lib/backup.js`, penulis ZIP tetap `lib/zip.js`, pembaca baru `lib/zipread.js`) — backup sekarang satu file ZIP berisi **seluruh `config/` (termasuk `auth.json`) + seluruh `data/`** plus manifest `keinode-backup.json` (`{app, version, createdAt, contents}`). Yang tidak ikut: `data/backups/`, snapshot `pre-restore-*`, log & pid runtime, dan file `*.tmp`. `GET /api/backup/download` merakit ZIP ke file temp lalu men-stream-nya sebagai lampiran `keinode-backup-<YYYYMMDD-HHmm>.zip`. UI (Pengaturan > Data) memperingatkan dengan jelas bahwa file backup mengandung hash password + seluruh data dan wajib disimpan pribadi.
- **Restore** (`POST /api/backup/restore`, body mentah ZIP, batas 200MB — pola raw-body yang sama seperti upload file manager) — ZIP dibaca pembaca minimal baru yang mendukung STORE + DEFLATE (`zlib.inflateRawSync`), nama entri divalidasi anti **zip-slip** (path absolut / segmen `..` ditolak), manifest wajib `app === 'KeiNode'`. Isi diekstrak ke folder staging, lalu kondisi config/data saat ini **disnapshot dulu ke `data/pre-restore-<ts>/`** sebelum diganti — restore yang buruk tetap bisa dipulihkan manual. Respons `{ok, restartRequired: true}`; UI meminta restart server sesudahnya.
- **Backup otomatis terjadwal** — pengaturan baru `backupSchedule` (`off|daily|weekly`, default `off`, di `config/settings.json` lewat pola `lib/settings.js` yang sama — field lama `lanMode` tidak lagi tertimpa saat menyimpan). Timer server memeriksa tiap jam (dan sekali setelah boot): backup ditulis ke `data/backups/keinode-backup-<ts>.zip`, **retensi 7 terbaru**. `GET /api/backup/list` mendaftar backup terjadwal + jadwal aktif; `GET /api/backup/download-file?name=` mengunduh satu file (nama divalidasi ketat: basename + pola nama, terjail di `data/backups/`). UI Pengaturan > Data: tombol Unduh Backup Lengkap, Restore dari file… (dengan `confirm()` peringatan keras), pemilih jadwal, dan daftar backup otomatis dengan tombol unduh per file.
- **Link Berbagi per file** (`lib/shares.js`, store `data/shares.json`) — tiap baris file di Files mendapat tombol **Bagikan**: pilih masa berlaku (1 jam / 24 jam / 7 hari / tanpa batas) dan batas unduhan opsional, lalu link publik `GET /s/<token>` (token 32 hex dari `crypto.randomBytes`) siap disalin lengkap dengan URL asal browser. Rute publik **tanpa login**: token tidak dikenal / dicabut / kedaluwarsa / kuota habis / file sudah hilang semuanya menjawab **404 generik yang sama** ("Link tidak tersedia / sudah kedaluwarsa") — tidak membocorkan alasan. Path divalidasi jail `lib/files` saat dibuat **dan** divalidasi ulang saat dilayani; hanya file (folder ditolak dengan saran unduh ZIP dulu). Kartu **Link Berbagi** di tab Files mengelola semua link (status aktif/kedaluwarsa/habis/dicabut, jumlah unduhan, masa berlaku) dengan tombol Cabut (`DELETE /api/shares/<token>` — catatan disimpan, ditandai dicabut). Karena berbasis path, link bekerja lewat localhost, LAN, maupun tunnel selama server bisa dijangkau pembuka. Semantik `ttlHours: 0` = kedaluwarsa seketika (memudahkan pengujian & kasus "batalkan sebelum sempat dipakai").
- Ikon FA `link` ditambahkan ke `public/fa-icons.js` (Font Awesome Free 6.5.2, CC BY 4.0 — dibenamkan lokal seperti ikon lain).
- Smoke test: 123 pemeriksaan (103 lama + 20 baru: berbagi publik tanpa login + pencatatan unduhan, kuota unduhan, kedaluwarsa `ttlHours: 0`, pencabutan, folder & traversal ditolak; jadwal backup tersimpan + nilai liar ditolak, retensi 7 + unduh anti-traversal (unit lib), unduh backup ZIP bermanifest valid, round-trip restore catatan, entri zip-slip ditolak).

## v0.9.0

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

## v0.8.0

Dua pekerjaan: terminal naik kelas ke xterm.js, dan investigasi regresi baterai.

- **Terminal = xterm.js asli, dibenamkan lokal** (`public/vendor/`) — renderer teks sederhana + pembersih ANSI seadanya (penyebab vim/top/nano/htop tampil berantakan) **dihapus total** dan diganti emulator terminal penuh **xterm.js 5.5.0** (`@xterm/xterm`) + **@xterm/addon-fit 0.10.0**, diunduh dari paket npm dan disimpan sebagai file lokal (`vendor/xterm.min.js`, `vendor/xterm.min.css`, `vendor/addon-fit.min.js`) — **tanpa CDN saat runtime**, sejalan dengan preseden Font Awesome. Atribusi: **xterm.js — MIT License, (c) The xterm.js authors** (https://github.com/xtermjs/xterm.js). Konfigurasi: scrollback 5000 baris, cursor berkedip, skema warna gelap yang tetap sama di kedua tema app, ukuran font bisa diatur (lihat di bawah). Bila file vendor gagal dimuat, area terminal menampilkan pesan error yang jelas ("xterm gagal dimuat…") — bukan kotak kosong.
- **Resize terminal beneran** — protokol WebSocket diperluas (terdokumentasi di header `lib/terminal.js`): frame text biasa tetap input mentah; frame JSON `{"type":"resize","cols":N,"rows":N}` adalah pesan kontrol. Di mode PTY, server mengubah winsize PTY **sungguhan** lewat penemuan device `/dev/pts/N` dari `/proc` + `stty -F` — terverifikasi end-to-end: setelah resize 111×40, `stty size` di dalam shell melaporkan `40 111` (kernel mengirim SIGWINCH, aplikasi full-screen menggambar ulang dengan benar). Di mode pipe ukuran hanya dicatat (tidak ada tty). Frontend mengirim resize otomatis dari FitAddon: saat tersambung, saat jendela berubah ukuran, saat HP dirotasi, dan saat tab Terminal dibuka. PTY dari `script` lahir 0×0, jadi server juga menerapkan ukuran default 80×24 begitu shell siap.
- **Bar tombol ekstra untuk HP** — di atas layar terminal: Esc, Tab, **Ctrl & Alt sticky** (ketuk sekali untuk mengaktifkan — tombol menyala pink — lalu ketik hurufnya: a–z menjadi karakter kontrol `\x01`–`\x1a`; input berikutnya juga yang menerapkan, lalu sticky lepas sendiri), panah ↑↓←→ (dengan varian Ctrl+panah `\x1b[1;5*` bila Ctrl sticky aktif), Home, End, PgUp, PgDn, dan simbol `| ~ / - _ : .` yang tidak ada di keyboard HP. Bar membungkus (wrap) di layar sempit, tombol minimum 36px, gaya neobrutalism sama seperti app.
- **Ukuran font terminal** — tombol A− / A+ dan cubit dua jari (rentang 5–20), tersimpan di `localStorage` `keinode-term-font`, berlaku antar sesi browser.
- **Salin & Tempel** — tombol **Salin** menyalin teks yang dipilih di layar terminal (Clipboard API + fallback textarea); tombol **Tempel** membaca clipboard (fallback `prompt()` bila izin ditolak browser) dan mengirimnya lewat `term.paste()` sehingga bracketed-paste aplikasi seperti vim dihormati.
- **Regresi baterai — ketemu penyebab sisi kodenya** — screenshot v0.7.1 menunjukkan kartu baterai "tidak tersedia di perangkat ini" padahal `termux-battery-status` berhasil di hari yang sama. Bukti dari kode lama (`lib/status.js`): probe baterai **tanpa cache sama sekali** dan timeout hanya **2000ms** — jembatan Termux:API bisa lambat menjawab saat app Termux:API dingin/dibekukan Android, dan setiap timeout sesaat langsung dilaporkan sebagai tidak tersedia. Perbaikan: timeout dilonggarkan ke **3000ms**, hasil **sukses di-cache 30 detik** (dashboard mem-poll tiap 5 detik), hasil **gagal tidak pernah di-cache** (panggilan berikutnya selalu mencoba lagi — kegagalan sesaat tidak menempel), dan **single-flight** (panggilan tumpang tindih berbagi satu probe, bukan men-spawn banyak proses). Bentuk jawaban & alasan jujur (`termux-api-not-installed` / `not-termux` / `unavailable`) tidak berubah.
- Smoke test diperluas: 100 pemeriksaan (91 lama + 9 baru: shape baterai dua panggilan status berurutan + `getBattery()` dua kali tanpa crash, aset vendor xterm tersaji & direferensikan HTML + renderer lama hilang, resize JSON di WS tidak merusak sesi — echo tetap jalan — dan input mentah diawali `{` non-JSON tetap diteruskan ke shell).

## v0.7.2

**Audit mobile menyeluruh di viewport HP 390×844** (Chrome DevTools ter-emulasi + probe overflow otomatis di semua view: dashboard, files, galeri, editor, terminal, processes + log proses, apps, tunnel, log, settings, layar login — dengan data stres: command proses 180 karakter tanpa spasi, nama file 90 karakter tanpa spasi, path folder panjang, catatan berisi URL super panjang). Screenshot sebelum/sesudah tersimpan di `audit-shots/`. Temuan & perbaikan:

- **Header meluber +19px di SEMUA view** — baris tombol header (tema/log/pengaturan/user/logout) tidak muat di samping logo pada lebar 390px. Sekarang `.topbar` + `.top-actions` boleh membungkus (wrap) rapi ke baris kedua, `#userBox` jadi flex dengan username terpotong ellipsis, dan logo sedikit mengecil di layar ≤560px.
- **Command proses panjang meluber +904px** — baris command/cwd di kartu proses (kelas baru `.proc-meta`) sekarang `overflow-wrap:anywhere`: token tanpa spasi patah di dalam kartu, tidak lagi menggeser seluruh halaman (dan navbar melayang) keluar layar.
- **Nama file editor meluber +483px** — `#editorName` sekarang `overflow-wrap:anywhere` + `min-width:0`.
- **Kelas bug yang sama diperkeras** di tempat berisi data pengguna lain: `#filePath`, nama file di baris upload, `#galleryName` (overlay galeri), nama proses, dan baris insiden/jadwal — semuanya `overflow-wrap:anywhere`.
- **Target sentuh diperbesar** — tombol `.btn.small` yang tadinya 29px kini minimum 36px tinggi (`min-height:36px`, padding vertikal naik), tombol ikon header minimum 36×36px, checkbox 18px, dan `.btn` kini `inline-flex` supaya `<a class="btn">` (Download/Export/Buka) berperilaku & setinggi tombol asli.
- **Terverifikasi BUKAN bug** (diukur, bukan ditebak): `<pre>` log server/tunnel/proses memang men-scroll di dalam kotaknya sendiri (`overflow:auto`) dan tidak melebar­kan halaman; baris Files hasil perbaikan v0.7.1 bersih (tidak ada nama file terjepit); sparkline SVG, grid galeri, kartu Apps, dan form Jadwal tidak melebar.
- **Hasil probe sesudah perbaikan: 0px overflow di semua 17 pengukuran** (12 view + 5 skenario stres) — `document scrollWidth == clientWidth (390)` di mana-mana, tidak ada elemen interaktif terpotong keluar layar.
- Smoke test +3 pemeriksaan regresi (total 91): style.css tersaji memuat `.proc-meta` + `.logview` + `overflow:auto`, `.btn.small` min-height 36px, dan app.js memakai `.proc-meta`.

## v0.7.1

- **Perbaikan layout baris Files di HP** — sejak ikon Font Awesome (v0.7.0), tombol Edit/Download/Hapus per baris jadi lebih lebar dan nama file terjepit sampai selebar satu karakter. Baris file direstrukturisasi dua tingkat (`.filerow` kolom + `.filemeta`): nama file full-width di baris atas, ukuran + tombol di baris bawah yang boleh membungkus.

## v0.7.0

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

## v0.6.0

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

## v0.5.0

- **Navbar melayang ala iOS** — baris tab lama di atas halaman diganti dock melayang di tengah bawah layar: `position: fixed`, kaca buram (`backdrop-filter: blur(14px)` dengan fallback warna solid), pill pink untuk tab aktif, ikon SVG stroke + label kecil untuk ke-6 tab (Dashboard, Files, Terminal, Processes, Apps, Tunnel). Identitas neobrutalism dipertahankan: border tinta 2px + bayangan keras offset. Konten diberi ruang bawah ±120px supaya tidak tertutup dock.
- **Mode gelap** — semua warna utama frontend kini variabel CSS (`:root` vs `[data-theme="dark"]`: latar `#17140f`, permukaan `#241f18`, teks krem, bayangan keras tetap terlihat). Tombol matahari/bulan di header mengganti tema; pilihan tersimpan di `localStorage` (`keinode-theme`) dan diterapkan sebelum paint pertama lewat script kecil di `<head>`. Layar terminal tetap gelap di kedua tema; kotak peringatan tunnel tetap kuning terbaca.
- **Pencarian file** — `GET /api/files/search?q=&path=`: jalan rekursif di dalam jail dari folder yang diberikan (default root), cocok substring nama (case-insensitive), kedalaman maks 6, hasil maks 200, melewati `node_modules`/`.git` dan symlink yang keluar jail. UI Files: kolom cari di atas daftar; hasil tampil seperti baris file biasa (klik folder = navigasi, file = editor/download), tombol "hasil pencarian" untuk kembali.
- **Download ZIP** — `lib/zip.js` baru: penulis ZIP metode STORE yang ditulis dari nol (CRC32 tabel sendiri; local header + central directory + EOCD standar — terbaca `unzip`/Info-ZIP/Python `zipfile`). `GET /api/files/zip?path=`: file tunggal jadi zip berisi file itu; folder jadi zip berisi isinya (folder itu sendiri sebagai entri akar). Batas: maks 1000 entri & total 200MB; symlink kabur dari jail dan file tak terbaca dilewati dan dilaporkan lewat header `X-Zip-Skipped`. UI: tombol ZIP di baris folder + tombol "ZIP folder ini" di bar path. Catatan jujur: metode STORE = **tanpa kompresi**, ukuran arsip ≈ ukuran asli.
- **Restart server dari dashboard** — kartu **Quick Actions** di Dashboard: tombol Restart (dengan konfirmasi) memanggil `POST /api/system/restart`; server membalas dulu, lalu men-spawn proses server baru (detached, log ke `data/keinode.log`) dan keluar. Dashboard me-poll `/api/setup/status` dan memuat ulang sendiri begitu server baru menjawab. Server kini **selalu menulis pid-nya sendiri** ke `data/keinode.pid` saat listen (file yang sama dipakai CLI), dan listen dilengkapi **retry EADDRINUSE terbatas** — tanpa itu, proses baru hasil restart bisa crash karena port belum dilepas proses lama (bug ini ketahuan dan dibuktikan lewat tes manual restart: pid berganti, server baru menjawab).
- Smoke test diperluas: 46 pemeriksaan (37 lama + pencarian file ×3, ZIP folder & file tunggal ×3, restart tanpa auth 401, aset navbar melayang & tema ×2). Arsip ZIP juga diverifikasi manual di luar smoke dengan `unzip -l`, `unzip -p`, dan Python `zipfile` (`testzip()` bersih).

## v0.4.0

- **App Center hidup** — katalog `apps/catalog.json` naik ke format v2 dengan `kind`: `detected` (9Router — status online/offline dari probe HTTP sungguhan ke port 20128, tidak dikelola), `managed` (File Server Python di port 8000 — Start/Stop sungguhan lewat registry proses, nama proses tetap `app-python-fileserver`), dan `planned` (Nextcloud & Immich — tetap jujur belum tersedia, tanpa tombol). API baru: `GET /api/apps` kini mengembalikan status live, `POST /api/apps/:id/start|stop` hanya untuk kind `managed`.
- **Info perangkat & jaringan** — `/api/status` menambah `device` (model + versi Android dari `getprop`, null di luar Android) dan `network` (alamat IPv4 lokal non-internal + info WiFi dari `termux-wifi-connectioninfo` bila tersedia). Dashboard menampilkan kartu **Jaringan** dan model perangkat di kartu Host.
- **Autostart proses** — entri registry proses punya flag `autostart` (bisa diset saat mendaftar atau diubah lewat `PUT /api/processes` / tombol toggle di UI). Saat server boot, semua proses bertanda autostart dijalankan best-effort; kegagalan dicatat, tidak menggagalkan boot.
- **Termux:Boot** — `boot/keinode-boot.sh`: script untuk `~/.termux/boot/` agar KeiNode menyala setelah HP reboot (syarat: app Termux:Boot terpasang). `install.sh` menyalinnya otomatis bila folder boot / app Termux:Boot terdeteksi; bila tidak, installer mencetak petunjuknya.
- Smoke test diperluas: 37 pemeriksaan (29 lama + status device/network, katalog apps v2, start/stop app managed, penolakan start app planned, persistensi autostart).

## v0.3.0

- **Cloudflare Tunnel opt-in** (tab Tunnel, `lib/tunnel.js`): quick tunnel `cloudflared tunnel --url http://127.0.0.1:<PORT>` yang dikelola sebagai satu proses anak. URL publik `*.trycloudflare.com` di-parse dari output cloudflared sendiri. State hanya di memori — tunnel **tidak pernah menyala sendiri** saat server start, dan ikut mati saat server berhenti. Bila `cloudflared` belum terpasang, API & dashboard menjawab jujur `cloudflared-not-installed` (tidak ada sukses palsu).
- Smoke test diperluas: 29 pemeriksaan (25 lama + 4 tunnel: tanpa auth 401, shape status, start jujur sesuai environment, stop).

## v0.2.0

- **Terminal interaktif** lewat WebSocket yang ditulis dari nol (`lib/terminal.js`, tanpa library): shell sungguhan di tab Terminal, PTY via `script` bila tersedia, fallback pipe bila tidak.
- **Ganti password dari dashboard** — verifikasi password lama, sesi lain diputus.
- Smoke test diperluas: 25 pemeriksaan (18 lama + ganti password + WebSocket terminal).

## v0.1.1

- Fix CPU "0 core" di Android (`/proc/cpuinfo` + CPU % dari `/proc/stat`), kartu baterai jujur soal Termux:API, rapikan baris Files.

## v0.1.0

- MVP pertama: dashboard, file manager jailed, process manager, katalog Apps, CLI.



---
