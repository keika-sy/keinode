'use strict';
// Catatan versi terbundel (v0.25.0) — ringkasan versi terakhir untuk
// penampil changelog di Pengaturan. Repositori KeiNode bersifat publik,
// tetapi daftar ini memastikan pemilik tetap bisa melihat apa yang
// berubah tanpa jaringan. Sumber lengkapnya tetap CHANGELOG.md.
const CHANGELOG = [
  { version: '0.47.1', title: 'Audit + rapihkan: deploy aman, WebDAV titik, CLI, performa', notes: [
    'Deploy ZIP Hosting memvalidasi port, target, dan symlink sebelum folder ditukar; cadangan lama hanya dihapus sesudah situs tercatat, dan kegagalan pencatatan mengembalikan isi lama. Root situs duplikat dan tabrakan slug ditolak jelas.',
    'WebDAV memblokir semua berkas/folder diawali titik (.ssh, .env, .git) di daftar dan semua metode. Proxy X-Forwarded-For ditimpa IP klien saja, Pinggy tidak menawarkan kunci/agent SSH pemilik, hapus galeri folder *.jpg error generik.',
    'CLI: PORT tidak valid gagal ramah, doctor tanpa Node memberi petunjuk, status/logs fallback hidup, pidfile terikat server.js project ini, KEINODE_DIR boot ditulis installer dan diverifikasi doctor, NO_COLOR kosong menonaktifkan warna.',
    'Performa: riwayat Dashboard dipotong server (?since= 1 jam), CPU cache + single-flight, gzip+ETag index.html/xterm/font, polling proses/konsol/log anti-tumpuk. Hosting dua jalur jelas, label Sinkronkan tampilan ke akun, Windows 95 Retro, sparkline Maks + rentang jujur, badge JEDA·OFFLINE.',
  ] },
  { version: '0.47.0', title: 'Tampilan CLI: menu, status kaya, doctor, logs -f', notes: [
    'Perintah keinode tanpa argumen di terminal membuka menu interaktif (panah atas/bawah atau j/k, Enter menjalankan, q keluar): Status, Start, Stop, Restart, Logs, Info Tunnel, Doctor. Di pipe/skrip tetap menampilkan usage polos.',
    'keinode status kini kaya: versi, panel + alamat LAN, uptime perangkat/panel, CPU dan RAM dengan bar, baterai, proses terkelola. keinode doctor memeriksa Node, port, izin folder, auth.json, symlink perintah, Termux:Boot, baterai, dan Mode LAN, lengkap dengan saran perbaikan.',
    'keinode logs [n] menampilkan baris terakhir, keinode logs -f mengikuti log langsung berwarna per level (error merah, peringatan kuning). Start/restart punya spinner dan installer progress bar, hanya di terminal sungguhan; NO_COLOR atau pipe tetap teks polos.',
  ] },
  { version: '0.46.0', title: 'Deploy ZIP, Jeda Live, sparkline, drag-drop', notes: [
    'Hosting: tarik & letakkan ZIP berisi index.html (akar atau satu folder teratas) ke kartu Situs Baru untuk deploy satu langkah — situs dibuat dan langsung Start. Redeploy nama yang sama minta konfirmasi timpa dan divalidasi di staging dulu, jadi kegagalan tidak menyentuh situs lama.',
    'Dashboard: badge ONLINE/OFFLINE/JEDA + terakhir sinkron + tombol Jeda Live (menghentikan polling), sparkline tren CPU/RAM ±2 menit + label Max di widget. Berkas: unggah drag-and-drop ke daftar berkas.',
    'Console install.sh/start.sh/keinode berbanner smslant hijau, langkah berlabel, cek ok/warn berwarna, ringkasan + perintah berikutnya; tanpa warna bila NO_COLOR atau pipe.',
  ] },
  { version: '0.45.0', title: 'Sinkron tema ke akun', notes: [
    'Toggle Sinkronkan tema ke akun di kartu Tema Pengaturan, bawaan mati. Dinyalakan, tema + preset/slider kaca + susunan widget disimpan di server per akun (config/appearance.json): perangkat lain yang masuk dengan akun yang sama langsung memakai tampilan yang sama, dan perubahan di perangkat mana pun ikut tersimpan. Dimatikan, tampilan kembali per perangkat seperti sebelumnya. Tiap akun (pemilik maupun pengguna terbatas) punya catatannya sendiri.',
  ] },
  { version: '0.44.5', title: 'Hapus galeri permanen', notes: [
    'Tombol Hapus di aksi galeri kini menghapus berkas permanen sesudah konfirmasi menyebut nama dan menegaskan tidak bisa dipulihkan; tidak lagi masuk Tong Sampah. Tong Sampah Berkas biasa tidak berubah.',
  ] },
  { version: '0.44.4', title: 'Widget jam bersih rata tengah', notes: [
    'Label kecil JAM & SAPAAN di widget jam Dashboard dihapus; sapaan, jam besar, dan tanggal kini rata tengah di semua tema.',
    'Galeri kini punya tombol aksi di tile dan viewer/pemutar: Hapus ke Tong Sampah Penyimpanan (konfirmasi nama, bisa dipulihkan), Unduh, Bagikan link, dan Info berkas.',
  ] },
  { version: '0.44.3', title: 'Perbaikan boot macet', notes: [
    'Memperbaiki panel yang berhenti di layar "Memuat KeiNode…" sesudah update v0.44.2: cache jam widget kini dideklarasikan sebelum panggilan pertamanya, jadi pemeriksaan sesi masuk jalan lagi dan Dashboard tampil normal.',
    'Penjaga boot baru: bila panel gagal dimuat lebih dari 10 detik, layar muat menampilkan pesan dan tombol Muat Ulang, bukan spinner tanpa akhir.',
  ] },
  { version: '0.44.2', title: 'Tombol panduan Dashboard dihapus', notes: [
    'Tombol tanda tanya panduan widget yang berdiri sendiri di Dashboard dihapus supaya bagian atas Dashboard bersih. Panduan Widget Dashboard tetap ada di Bantuan; tombol panduan di view lain tidak berubah.',
    'Optimasi responsif: polling Dashboard berhenti saat view/tab tersembunyi dan segar lagi saat kembali, render widget per sumber digabung per frame, blur dimatikan di permukaan boros (mode edit widget, panel pemutar, sheet/dialog tema terang), listener sentuh passive dan drag ter-throttle per frame. Slider opasitas/blur Kaca tidak berubah.',
  ] },
  { version: '0.44.1', title: 'Atur Widget di Pengaturan + scroll mode edit', notes: [
    'Tombol Atur Widget Dashboard kini di kartu Tema Pengaturan dan membawa ke Dashboard mode edit; tombol di Dashboard dihapus, Selesai ada di panel Tambah Widget. Mode edit tidak lagi mengunci gulir halaman: seret widget dari pegangan atau tahan sebentar, gulir vertikal tetap jalan.',
  ] },
  { version: '0.44.0', title: 'Custom widget Dashboard', notes: [
    'Bagian atas Dashboard kini grid widget yang bisa diatur di semua tema, menggantikan hero statis. Susunan bawaan sama seperti sebelumnya: jam dan sapaan lebar penuh, gauge CPU/RAM/Penyimpanan/Baterai, lalu Jaringan, Uptime, Suhu baterai, dan Beban CPU. Widget tambahan: Proses Berjalan, Server Online, Catatan Cepat, Pintasan Aksi, Speedtest Terakhir, dan Jadwal.',
    'Ketuk Atur Widget untuk mode edit: widget bergoyang dengan garis putus-putus, seret dengan jari/mouse untuk mengubah urutan (tombol panah naik/turun untuk keyboard), tombol x menyembunyikan, tombol ukuran mengubah kecil/lebar penuh, panel Tambah Widget menambah yang belum tampil, dan Reset Bawaan mengembalikan susunan awal. Layout tersimpan per perangkat di browser, bukan di server. Data widget berasal dari muatan API yang sudah ada — tidak ada polling baru. Catatan/Speedtest/Jadwal khusus pemilik, widget server butuh izin Panel Server.',
  ] },
  { version: '0.43.1', title: 'Audit tampilan swarm: perbaikan visual', notes: [
    'Segmented Nama/Isi di Berkas tidak lagi terpotong, label aktif Windows 95 dan peringatan editor terbaca, teks kepala halaman di wallpaper/latar era diberi alas terbaca, gauge Dashboard muat empat sejajar di HP 360px, slider pemutar transparan di tema baru, pilihan tema Aero non-aktif tidak lagi biru penuh, dan Unggah Wallpaper bisa diakses keyboard.',
  ] },
  { version: '0.43.0', title: 'Lima tema baru: Windows + macOS', notes: [
    'Delapan tema total: Klasik Terang, Klasik Gelap, Kaca, Windows 11 Fluent (akrilik terang tembus, aksen biru), Windows 7 Aero (kaca glossy teal-biru), Windows XP Luna (bilah judul biru, taskbar biru, latar langit-bukit), Windows 95 retro (abu-abu bevel kotak, bilah judul navy, latar teal), dan macOS (kaca putih radius besar, titik lampu merah-kuning-hijau, dock). CSS orisinal tanpa aset/logo Microsoft/Apple.',
    'Windows 11, Windows 7, dan macOS berbagi latar gradasi/wallpaper serta slider kegelapan/opasitas/blur yang sama dengan Tema Kaca, termasuk jam/gauge Dashboard dan terminal/editor tembus berlantai keterbacaan. XP dan 95 berlatar tetap khas eranya. Pemilih tema di Pengaturan jadi grid kartu dengan contoh warna; tombol tema header berputar melewati kedelapan tema; pilihan tersimpan per perangkat dan diterapkan sebelum paint pertama.',
  ] },
  { version: '0.42.0', title: 'Perbaikan swarm: keamanan, frontend, performa, demo', notes: [
    'Keamanan backend: ganti password dan TOTP kini memakai bucket lockout login yang sama, ditambah plafon percobaan gagal per klien (semua username) dan semaphore verifikasi scrypt — sesi curi tidak memberi tebakan tanpa batas. Klasifikasi SQL diperketat (komentar -- MariaDB, perintah klien shell, fungsi penunda, klausa pengunci), folder berisi berkas titik tertutup untuk pengguna terbatas, port cadangan KeiNode diblokir dari Pinggy kecuali preset panel/SSH, header identitas klien dibuang dua arah di reverse proxy, backup server yang melewatkan entri ditolak (bukan ZIP parsial), proses internal tidak bisa dibajak jalur generik, input konsol tidak dicatat mentah, header tunnel hanya dipercaya saat tunnel benar-benar online, dan status untuk non-pemilik tidak lagi memuat SSID/BSSID/daftar interface.',
    'Frontend: mengetik di cari editor tidak lagi memilih teks/mencuri fokus (Enter/Berikutnya yang memilih), URL Markdown menolak karakter kontrol dan rekursi render dibatasi, aksi tong sampah/editor/unggahan terikat root awalnya, pemutar media mengabaikan AbortError dan kontrolnya tahan fokus keyboard, dialog punya fallback tanpa <dialog> modal, toast error diumumkan pembaca layar, tombol aksi anti ketuk-ganda, dan rute hash per view membuat tombol Kembali browser bekerja.',
    'Performa: info perangkat getprop di-cache selamanya, WiFi 30 detik, kegagalan baterai 5 detik; riwayat metrik dipersist 5 menit sekali + saat shutdown, health.json ditulis sekali per siklus cek + entri basi diprune, settings di-cache per mtime; app.js/style.css disajikan gzip + ETag (304 bila tidak berubah), wallpaper di-stream; poller status/riwayat/tunnel berhenti saat tab tersembunyi dan tidak menumpuk, xterm dimuat defer, thumbnail video maksimal 3 bersamaan dengan canvas terplafon dua sisi, gambar galeri decoding async, sorotan baris editor hanya menyentuh baris lama+baru, log/konsol tidak ditulis ulang bila sama, slider Kaca diterapkan per frame dan disimpan saat geseran selesai.',
    'Demo dan docs: mock demo kini meniru tabel SQLite, backup tersimpan per server, daftar tunnel Cloudflare, dan stats.uptimeSec; rute yang tidak disimulasikan menjawab 404 jujur, foto galeri tampil sebagai data-URI, video/audio contoh dinyatakan tidak punya berkas sungguhan. Dokumentasi Tema Kaca, Pinggy, dan root Penyimpanan diselaraskan, termasuk gauge empat + widget di Bantuan.',
  ] },
  { version: '0.41.3', title: 'Update langsung kerasa + editor geser samping', notes: ['Aset tampilan kini berversi (?v=<versi>) dan index.html selalu no-cache, jadi sesudah git pull browser langsung mengambil tampilan baru tanpa menghapus data situs. Editor kode: baris panjang tidak lagi dibungkus secara bawaan — geser kode ke samping dengan jari untuk melihat ujungnya, nomor baris tetap menempel; tombol Bungkus baris tetap ada.'] },
  { version: '0.41.2', title: 'Editor layar penuh Kaca + gutter ramping', notes: ['Editor layar penuh di Tema Kaca kini membawa wallpaper/preset sebagai latarnya sendiri (fullscreen tidak melukis wallpaper body di belakangnya), toolbar dan bilah status jadi panel kaca mengikuti slider, permukaan kode tembus dengan lantai keterbacaan. Nomor baris lebih ramping lagi: padding 4px, font 0,75em, lebar persis digit.'] },
  { version: '0.41.1', title: 'Gutter editor ramping', notes: ['Nomor baris editor tidak lagi memakan ruang: lebar gutter mengikuti jumlah digit (minimum 2 digit) dengan padding rapat dan font lebih kecil, jadi kolom kode di HP lebih lega. Berkas ribuan baris tetap muat nomornya.'] },
  { version: '0.41.0', title: 'Tampilan editor naik kelas', notes: [
    'Editor kode dirapihkan: toolbar dan bilah alat berkelompok rata, nama berkas monospace, bilah cari/ganti jadi panel, bilah status monospace bergaris pemisah, gutter nomor baris berlatar sendiri, dan baris tempat kursor berada kini tersorot beserta nomornya.',
    'Di Tema Kaca permukaan editor tembus pandang mengikuti slider opasitas/blur seperti terminal, dengan lantai kepekatan supaya kode tetap terbaca di wallpaper terang. Tema Klasik Terang/Gelap mendapat sorotan baris aktif dan seleksi yang lebih jelas. Semua perilaku editor (simpan, cari/ganti, pratinjau, layar penuh) tidak berubah.',
  ] },
  { version: '0.40.0', title: 'Galeri per folder hasil pindai', notes: [
    'Kategori Galeri tidak lagi empat folder tetap: server memindai folder tingkat atas penyimpanan bersama Android plus subfolder DCIM, Pictures, Movies, Music, dan Download (terbatas 160 folder/30.000 entri), dan folder yang berisi media langsung di dalamnya tampil sebagai chip kategori yang bisa digeser beserta jumlah foto/video/audio-nya.',
    'Pengelola Berkas kini punya switcher root Home Termux / Penyimpanan (storage/shared = /sdcard) dengan jail terpisah per root: semua operasi berkas (daftar, editor, unggah, ZIP, ekstrak, tong sampah, pencarian, Git, link berbagi) bekerja di root terpilih dan tidak bisa menyeberang ke root lain. Penyimpanan belum disiapkan/izin ditolak dinyatakan jujur; pengguna terbatas hanya memakai root Penyimpanan bila punya izin berkas dan berkas titik tetap tertutup untuk mereka.',
    'Mengetuk chip hanya memuat isi folder itu, 60 per halaman dengan tombol Muat lebih banyak; halaman berikutnya tidak memindai ulang semua folder, jadi galeri besar tidak lagi menumpuk ratusan item di Kamera dan terasa lag. Folder yang lebih dalam dari batas pindai tidak tampil — dinyatakan jujur di panduan.',
  ] },
  { version: '0.39.1', title: 'Pemutar rapih di Tema Kaca', notes: [
    'Bar atas dan kontrol pemutar media di Tema Kaca kini tembus kaca mengikuti slider opasitas dan blur kartu, tombol kaca, tombol putar besar aksen langit, dan baris seek bersih tanpa kotak pembungkus.',
    'Catatan streaming di bawah pemutar dihapus; batas putar dan codec tetap dijelaskan di panduan galeri dan Bantuan. Tema Klasik tetap neobrutalism.',
  ] },
  { version: '0.39.0', title: 'Pemutar media custom galeri', notes: [
    'Video dan audio di Galeri kini diputar dengan pemutar custom KeiNode, bukan kontrol bawaan browser: tombol putar besar, baris seek dengan bagian ter-buffer, waktu berjalan/total, sebelumnya/berikutnya, volume dan bisu, kecepatan 0,5x-2x, layar penuh video, dan artwork musik untuk audio.',
    'Ketuk video untuk putar/jeda, kontrol menyembunyi sendiri saat video berputar. Keyboard: Spasi, panah kiri/kanan 5 detik, panah atas/bawah volume, M bisu, F layar penuh. Streaming Range dan batas putar tetap sama; codec tidak didukung tampil sebagai pesan jujur di pemutar.',
  ] },
  { version: '0.38.2', title: 'Thumbnail video galeri benar-benar tampil', notes: [
    'Ubin video di Galeri sebelumnya hanya mengandalkan fragmen #t=0.1 pada elemen video, yang di Chrome Android sering tidak melukis frame apa pun sehingga thumbnail kosong (bukti HP pemilik). Kini thumbnail dibuat aktif: video dimuat malas saat ubin mendekati layar, di-seek eksplisit ke 0,1 detik sesudah metadata terbaca, lalu frame-nya ditangkap ke canvas menjadi gambar thumbnail; tanda putar dan label ukuran tetap.',
    'Segmented Nama/Isi dan Daftar/Galeri di Berkas dirapihkan: pembungkusnya persis selebar tombol, kolom sama lebar, satu border dan radius, pill aktif mengisi penuh, tinggi baris pencarian sejajar.',
    'Bila canvas ditolak browser, frame hasil seek pada elemen video tetap ditampilkan. Bila codec tidak didukung atau thumbnail gagal dibuat, ubin menampilkan ikon + label Thumbnail tidak tersedia dan tetap bisa diketuk untuk mencoba memutar/mengunduh.',
  ] },
  { version: '0.38.1', title: 'Caption galeri di Berkas dihapus', notes: [
    'Teks keterangan di bawah tombol Daftar/Galeri di Berkas dihapus atas permintaan pemilik karena membuat tampilan kurang rapih. Informasi prasyarat termux-setup-storage tetap ada di panduan galeri dan Bantuan.',
  ] },
  { version: '0.38.0', title: 'Perbaikan audit tamu langsung', notes: [
    'Pengguna terbatas tidak lagi dapat mengakses berkas titik sensitif di folder utama (.ssh, .gnupg, .config, .env, riwayat shell, dan sejenisnya): disembunyikan dari daftar/pencarian/tong sampah dan ditolak server untuk dibaca, ditulis, dihapus, diunduh, diekstrak, dikompres, atau di-ZIP — termasuk lewat symlink. Pemilik tidak berubah; izin berkas biasa tetap seperti sebelumnya.',
    'Pindah view selalu mulai dari atas, ruang bawah untuk dock melayang dicadangkan supaya konten terbawah tidak tertutup, dan ada spinner Memuat KeiNode sampai cek sesi selesai. Deskripsi Dashboard/Berkas/Panel Server dan catatan konsol kini sadar peran (tidak menjanjikan speed test/aksi cepat/jadwal/backup/kirim perintah kepada tamu).',
    'Grafik riwayat berskala tetap 0-100% dengan garis grid berlabel, sumbu waktu, dan penjelasan celah sampel. Konsol server tergulir terlihat dan terfokus saat dibuka. Bantuan menandai bagian Khusus pemilik / Sebagian khusus pemilik untuk akun terbatas.',
    'Toolbar Berkas dirapihkan berkelompok: baris lokasi, grid aksi sama lebar, baris pencarian Nama/Isi + kolom + Cari, dan Daftar/Galeri sebagai segmented control. Galeri kini menampilkan video MP4/WebM/MOV dan audio MP3/M4A/OGG/WAV/FLAC (termasuk folder Music) dengan thumbnail frame pertama/ubin musik dan pemutar langsung (streaming Range, maksimal 1 GB video / 200 MB audio untuk diputar).',
  ] },
  { version: '0.37.1', title: 'Logo masuk tidak dobel + terminal terbaca', notes: [
    'Halaman masuk/setup tidak lagi menampilkan dua logo: logo kecil di header disembunyikan selama layar masuk tampil (logo besar hero tetap, tombol tema kanan atas tetap ada), dan logo header kembali sesudah masuk — di semua tema.',
    'Terminal Tema Kaca tetap tembus pandang tetapi lantai alpha-nya naik dari 25% ke 65% dengan teks putih penuh, karena di wallpaper terang banner/prompt nyaris tidak terbaca (bukti HP pemilik).',
  ] },
  { version: '0.37.0', title: 'Halaman masuk naik kelas', notes: [
    'Halaman masuk kini menampilkan logo besar, nama perangkat, jam besar + sapaan + tanggal, dan status server ringkas (berjalan, uptime, baterai) di atas kartu masuk — di semua tema, rata tengah. Status publiknya sengaja minimal dan dibatasi rate-limit: tanpa IP, nama WiFi, proses, atau data akun.',
    'Wallpaper sendiri bisa tampil di halaman masuk sebelum login bila pemilik menyalakan Tampilkan wallpaper di halaman masuk di kartu Tema (bawaan mati, tersimpan di server). Nama pengguna terakhir diingat di perangkat ini (password tidak pernah disimpan), ada tombol mata untuk melihat password yang diketik, peringatan Caps Lock, animasi masuk halus, dan goyang kecil bila masuk gagal.',
  ] },
  { version: '0.36.3', title: 'Terminal tembus pandang + widget Dashboard Kaca', notes: [
    'Layar Terminal kini ikut tembus pandang di Tema Kaca (permintaan pemilik): xterm allowTransparency dengan alpha mengikuti slider Opasitas kartu, berlantai 25% supaya teks tetap terbaca dan berplafon 92%, berubah langsung saat slider/tema digeser di semua tab terbuka. Kontainer terminal bening dengan blur kartu; tema Klasik tetap pekat seperti semula, warna banner/prompt tidak berubah.',
    'Dashboard Tema Kaca bertambah widget: gauge lingkaran Penyimpanan dan Baterai (baterai rendah berwarna peringatan) di samping CPU/RAM, plus widget kecil Jaringan (IP + SSID), Uptime, Suhu baterai, dan Beban CPU dari data status yang sama — yang tidak tersedia tampil —. Tema Klasik tidak berubah.',
  ] },
  { version: '0.36.2', title: 'Blur kartu Tema Kaca bisa diatur', notes: [
    'Kartu Tema Kaca sebelumnya selalu memakai backdrop blur 18px, jadi pada Opasitas kartu 5% pun wallpaper di belakangnya terlihat seperti cucian warna buram yang pekat (bukti HP pemilik) — toggle blur lama hanya melembutkan lapisan wallpaper, bukan kartunya.',
    'Slider baru Kekuatan blur kartu 0-30px (bawaan 18px): 0px membuat wallpaper terlihat tajam menembus kartu dan dock, saturasi ikut mati pada 0px. Toggle lama tetap ada dengan label jujur Blur wallpaper. Nilai tersimpan lama tanpa pengaturan ini memakai 18px seperti sebelumnya.',
  ] },
  { version: '0.36.1', title: 'Transparansi Tema Kaca yang terasa', notes: [
    'Slider Opasitas kartu Tema Kaca diperlebar ke 5-95% (sebelumnya 35-95% dan efeknya nyaris tidak terlihat di atas wallpaper, bukti HP pemilik) dengan bawaan 55% untuk pengguna baru; nilai tersimpan lama tetap dihormati.',
    'Transparansi kini menggerakkan semua permukaan sekaligus: kartu, dock melayang, dialog/sheet/drawer, tombol header, input, dan permukaan terminal/editor (berlantai 45% supaya teks kode tetap terbaca), tanpa transisi yang mengejar di belakang slider. Kegelapan latar 0-85% tetap dan label persen tersinkron saat digeser.',
  ] },
  { version: '0.36.0', title: 'Tema Kaca', notes: [
    'Tema ketiga Kaca di samping Klasik Terang dan Klasik Gelap (neobrutalism tidak berubah): kartu kaca transparan blur+saturasi di atas latar gradasi atau wallpaper sendiri, border terang tipis, radius besar, bayangan lembut, aksen langit, dan dock kaca melayang. Tombol tema di header berputar Terang ke Gelap ke Kaca; pilihan eksplisit ada di kartu Tema Pengaturan dan tersimpan per perangkat, nilai lama terang/gelap tetap sah.',
    'Enam preset gradasi latar (Pegunungan, Tengah Malam, Aurora, Senja, Hutan, Grafit) plus unggah wallpaper sendiri JPEG/PNG/WebP: gambar diperkecil di perangkat ke sisi terpanjang maksimal 1600px, disimpan di data/wallpaper.* (maksimal 5 MB, mime + magic bytes divalidasi, khusus pemilik, tertutup dari Berkas). Slider kegelapan latar, opasitas kartu, dan toggle blur hanya berlaku pada Tema Kaca.',
    'Dashboard Tema Kaca menampilkan jam besar, sapaan menurut waktu lokal (pagi/siang/sore/malam), tanggal, dan gauge lingkaran CPU + RAM dari data status yang sama; semua info Dashboard lama tetap ada dan tema Klasik tidak berubah.',
  ] },
  { version: '0.35.2', title: 'Perbaikan alamat HTTP Tunnel Pinggy', notes: [
    'Mode HTTP Pinggy mencetak tautan dashboard.pinggy.io pada baris upsell sebelum alamat tunnel asli, dan kartu sempat menampilkannya sebagai alamat publik. Parser kini menolak host dashboard/pemasaran Pinggy, menerima alias free.pinggy.net, mengutamakan host tunnel gratis run.pinggy-free.link/free.pinggy.net, dan mempertahankan alamat tunnel pertama yang sah supaya tidak berganti ke alias berikutnya.',
    'Petunjuk "Menyambung ke Pinggy…" tidak lagi tertinggal saat status sudah Berjalan; kartu menyatakan tunnel berjalan dan alamat publik siap dipakai.',
  ] },
  { version: '0.35.1', title: 'Perbaikan alamat Tunnel Pinggy', notes: [
    'Alamat publik Pinggy gratis ternyata berdomain *.run.pinggy-free.link (bukti screenshot HP pemilik), sedangkan parser v0.35.0 hanya mengenal *.pinggy.* — tunnel tersambung tetapi status macet "Memulai..." dan alamat publik kosong. Parser kini menerima pinggy.io, pinggy.online, pinggy.link, dan pinggy-free.link termasuk subdomain run.*, tetap menolak host server free.pinggy.io:443, dan status berubah menjadi berjalan begitu alamat ter-parse.',
    'Log ssh Pinggy di kartu membungkus baris panjang (pre-wrap + break-all) supaya alamat dan peringatan ssh tidak terpotong di layar HP.',
  ] },
  { version: '0.35.0', title: 'Tunnel Pinggy gratis ±60 menit', notes: [
    'Kartu Tunnel Pinggy baru di halaman Tunnel: membuka layanan lokal ke internet lewat ssh ke free.pinggy.io, gratis tanpa akun dan tanpa cloudflared (syarat pkg install openssh). Mode TCP memberi alamat host:port untuk layanan non-web — contoh utamanya SSH Termux 8022, disambung dari mana pun dengan ssh -p <port-publik> <nama-pengguna>@<host-publik>. Mode HTTP memberi URL https untuk panel KeiNode atau situs web. Preset Panel/SSH, alamat publik + tombol Salin, log ssh, dan Panduan langkah konkret.',
    'Batas jujur paket gratis dinyatakan di kartu dan Panduan: tunnel hidup ±60 menit lalu kedaluwarsa (hitung mundur tampil, status Kedaluwarsa, tanpa penyambungan otomatis supaya akses publik tidak terbuka tanpa disadari) dan alamat berubah setiap kali menyambung ulang. Port database 3306/5432 diblokir, rute khusus pemilik, tunnel tidak pernah menyala sendiri dan berhenti bersama KeiNode (process group dibunuh).',
  ] },
  { version: '0.34.2', title: 'Perintah keinode restart', notes: [
    'CLI kini punya keinode restart: menghentikan KeiNode yang jalan (pid terverifikasi), menunggu sampai benar-benar berhenti supaya port tidak ditabrak shutdown anggun, lalu menyalakan lagi. Bila 20 detik belum berhenti, restart dibatalkan apa adanya dengan pesan jelas; bila KeiNode belum jalan, restart langsung menyalakannya dan mengatakannya terus terang.',
  ] },
  { version: '0.34.1', title: 'Perintah keinode dari mana saja ($PREFIX/bin)', notes: [
    'install.sh kini memasang symlink $PREFIX/bin/keinode ke CLI project di Termux, jadi keinode start/status/logs/stop jalan dari folder mana pun tanpa cd ~/keinode dulu. Pemasangan idempoten (dijalankan ulang aman, symlink lama ke folder lain diperbarui), berkas biasa yang sudah ada di sana tidak pernah ditimpa — installer memperingatkan dan berhenti di situ. Melepas perintahnya cukup rm $PREFIX/bin/keinode.',
    'CLI keinode, start.sh, dan install.sh mengikuti rantai symlink untuk menemukan folder project (readlink satu langkah, tanpa bergantung readlink -f), jadi memanggil lewat symlink tidak lagi salah folder.',
  ] },
  { version: '0.34.0', title: 'Perbaikan audit frontend, panduan, demo, dan docs (temuan 10–14, 36–43, 51–54)', notes: [
    "Sesi kedaluwarsa (401) dari endpoint mana pun kini mengembalikan panel ke layar masuk lewat satu jalur terpusat, tanpa putaran pada endpoint login/setup dan tanpa polling yang terus menembak.",
    "Panduan dilengkapi langkah nyata: membuat bot Telegram di BotFather + chat ID pribadi (@userinfobot/getUpdates) dan grup (-100), username admin Filebrowser/Nextcloud selalu admin, pairing Syncthing, syarat Termux:API (aplikasi sumber sama + pkg install termux-api) untuk baterai/Wake Lock/notifikasi, dan termux-setup-storage untuk galeri.",
    "Contoh konkret ditambahkan: jalur menu dashboard Cloudflare untuk token konektor dan token API, curl Authorization Bearer, verifikasi HMAC webhook, cp -r + contoh manifest plugin, langkah membuat pengguna terbatas, parameter TOTP, dan password sesudah restore adalah password dari backup.",
    "Klaim repositori privat yang basi dibersihkan (repo sudah publik) di UI, panduan, dan pesan pemeriksaan pembaruan; docs diselaraskan (jumlah tes, roadmap rilis publik, SSH password passwd vs kunci opsional, arsitektur compat.js/node-version.js, label arsip dokumen lama).",
    "Font Archivo + Space Grotesk kini terbenam lokal (woff2 subset latin, SIL OFL) — tidak ada lagi CDN Google Fonts, panel tetap berfont penuh saat offline.",
    "Race frontend ditutup dengan penjaga urutan (pencarian, editor, log konsol) dan ketikan konsol tidak tertelan saat pengiriman; salin yang gagal dinyatakan jujur, terutama token/secret/password sekali-tampil.",
    "Aksesibilitas: jebakan fokus + fokus kembali untuk sheet/drawer/galeri, unggah/pulihkan bisa dioperasikan keyboard, label input yang hilang dilengkapi, aria-current navigasi, dan error login role=alert.",
    "Demo diselaraskan dengan API asli: bentuk pencarian isi, jadwal mode/time/intervalMinutes, kesehatan status up, id pemetaan proxy, katalog 9Router + peringatan Server Berkas Python, catatan versi terkini, unduh/unggah simulasi yang tidak 404, dan ikon manifest berpath relatif.",
    "Symlink di Berkas kini diganti nama/dihapus/dibuang ke tong sampah sebagai tautannya sendiri, bukan targetnya — termasuk tautan menggantung atau yang menunjuk keluar jail/ke config; akar jail dan folder config/data tidak dapat diganti nama, dan daftar Berkas menandai entri tautan.",
    "Microcopy dikunci: Start/Stop untuk proses terkelola, Nyalakan/Hentikan untuk Tunnel/proxy; --fs-small terdefinisi, deskripsi view diperbarui, daftar unggah tidak menumpuk, kegagalan QR terlihat, dan tema awal mengikuti prefers-color-scheme.",
  ] },
  { version: '0.33.0', title: 'Perbaikan audit backend (temuan 15–35 + 44–50)', notes: [
    "Cookie sesi lewat Tunnel HTTPS kini bernama __Host-keinode_session dengan flag Secure, jadi aplikasi lain di hostname yang sama tidak dapat menimpanya; lewat LAN HTTP flag Secure tidak mungkin dipakai browser, sehingga risiko cookie berbagi alamat yang sama didokumentasikan jujur di Panduan Mode LAN, Bantuan, dan docs/keamanan.md — jangan jalankan aplikasi tidak tepercaya di alamat yang sama dengan panel, pakai hostname khusus panel.",
    "Konsol SQL menggolongkan literal per mesin (backslash bukan escape di SQLite/PostgreSQL biasa, komentar # hanya MariaDB, dollar-quote hanya PostgreSQL) dan menolak LOAD DATA/LOAD XML/HANDLER serta SELECT INTO OUTFILE/DUMPFILE di semua mode.",
    "Peringatan webhook/Telegram tidak lagi menimpa rotasi secret/token dengan snapshot basi: sesudah pengiriman, konfigurasi dimuat ulang dan hanya field status yang ditulis.",
    "Batas percobaan masuk: header X-Forwarded-For/CF-Connecting-IP hanya dipercaya dari loopback saat Tunnel benar-benar aktif, dan ada bucket global per nama pengguna (60 kegagalan) sehingga memutar alamat klien tidak lagi memberi tebakan tanpa batas; ambang global lebih longgar dari per-klien (5) supaya penyerang tidak mudah mengunci pemilik.",
    "Port WebDAV kustom kini ikut terlarang dinamis untuk proxy, rute publik, situs, dan SSH; port bawaan 8083 tetap terlarang.",
    "Ganti password dan perubahan 2FA memvalidasi ulang sesi + hash sesudah verifikasi scrypt, jadi perubahan yang berlomba tidak saling menimpa.",
    "Clone starter hanya https port 443 ke host publik: IP literal privat/loopback/metadata dan hasil DNS non-publik ditolak (git tetap me-resolve ulang saat menyambung, jadi DNS rebinding TOCTOU tidak bisa dipin penuh dari panel — risiko sisa dinyatakan apa adanya). Folder tujuan menolak subpohon secret dan .ssh di segmen mana pun.",
    "Adopsi proses memverifikasi waktu-mulai proses + boot-id sebelum mengadopsi pid lama, dan restore membuang lastPid; pid daur-ulang tidak lagi diadopsi sebagai servermu.",
    "Restore backup server mengekstrak+memvalidasi ZIP di staging sebelum mengosongkan folder server, dan restore Backup Lengkap rollback ke snapshot pra-restore bila gagal di tengah.",
    "Unduhan installer Filebrowser dan Nextcloud diverifikasi SHA256 yang dipin di kode (bukan hanya checksum dari server yang sama) dan redirect https ke http ditolak; paket Syncthing/Nextcloud lewat manajer paket tetap mengandalkan kepercayaan manajer paket Termux.",
    "Jadwal tugas dinormalisasi saat dimuat (interval minimum 5 menit, entri rusak dibuang), proses internal terlarang ditolak, dan jadwal harian yang menitnya terlewat dikejar di hari yang sama (jadwal yang baru dibuat sesudah jamnya menunggu besok).",
    "Baris log dibatasi 8 KB dan ekor log dibaca lewat seek, bukan seluruh berkas; karakter multibyte yang terbelah chunk tidak lagi rusak di log proses/installer/runtime/database/tunnel/terminal.",
    "Status autentikasi password SSH dibaca dari konfigurasi efektif termasuk Include; bila tidak terbaca atau hanya dalam blok Match dinyatakan tidak diketahui. Peringatan SSH mendengarkan semua antarmuka kini menonjol di kartu SSH.",
    "Backup melaporkan entri yang dilewati (symlink, folder kosong, tak terbaca, berkas khusus): tampil di UI sesudah unduh manual, tercatat di log/notifikasi backup otomatis, dan masuk manifest.",
    "Penghapusan pohon readonly tidak lagi gagal, dan penghapusan besar dari jalur HTTP berjalan asinkron supaya panel tidak membeku.",
    "Fetch internal membuang header Authorization/Cookie saat redirect beda origin, membuka gzip/deflate, membatasi ukuran body, dan menolak respons terputus.",
    "Penjaga statis Node 13 diperluas (sintaks/API baru + cakupan scripts dan contoh plugin); handler unhandledRejection/uncaughtException dan reset flag backup otomatis di finally membuat panel tidak mati diam-diam.",
    "Tong sampah lintas filesystem menyalin + memverifikasi hash sebelum sumber dihapus, dan rollback yang gagal mempertahankan salinan di tong sampah, bukan menghapusnya.",
    "Pidfile dibersihkan saat shutdown hanya bila milik proses itu sendiri, dan CLI keinode memverifikasi cmdline /proc sebelum membunuh/melaporkan pid sebagai KeiNode.",
    "Berkas sementara memakai nama acak + O_EXCL, unggahan dan link berbagi memvalidasi ulang sesudah membuka berkas (anti symlink TOCTOU), kunci tulis berkas dipangkas, dan diagnostik menyensor token API/webhook/Telegram/GitHub/AWS/Google/JWT serta password database mentah.",
    "Password database Nextcloud di-escape sebagai literal dollar-quote PostgreSQL; unduhan backup menolak symlink; definisi aplikasi terdaftar divalidasi ulang ke katalog sebelum start; Mode LAN hanya menyala dari boolean true sungguhan; ZIP menolak nama backslash/traversal dan plafon ditegakkan selama arsip tumbuh.",
    "Daftar proses memakai cache snapshot /proc, situs Hosting wajib membalas penanda KeiNode saat cek kesehatan (server pengguna dan 9Router tetap generik — dinyatakan apa adanya), binary PATH diselesaikan ke path absolut, kartu disk punya fallback df di Node 13, timeout header HTTP dipasang, ZIP64/nama CP437 dibaca, dan base64url divalidasi ketat.",
  ] },
  { version: '0.32.0', title: 'Perbaikan audit keamanan backend (temuan 1–9)', notes: [
    'Arsip TAR.GZ dan tarball installer kini di-gunzip dengan plafon yang benar-benar ditegakkan juga di Node 13 (decoder berplafon, multi-member, CRC diverifikasi) — sebelumnya maxOutputLength diabaikan diam-diam di HP lama sehingga arsip bomb bisa mengembang tanpa batas.',
    'Webhook anti-SSRF kini mem-parse IPv6 secara numerik: alamat IPv4-mapped bentuk heksa seperti ::ffff:7f00:1 (loopback) dan ::ffff:a9fe:a9fe (metadata cloud) dikenali dan ditolak di validasi URL maupun saat pengiriman.',
    'Sesi terminal dicek ulang berkala (cookie + peran pemilik); sesi yang dicabut menutup terminal dan membunuh seluruh pohon shell termasuk pekerjaan latarnya, bukan hanya shell terdepan.',
    'Hosting tidak lagi menyajikan berkas/folder diawali titik (.env, .git/config) — 404, termasuk lewat symlink — kecuali .well-known untuk verifikasi domain; folder titik juga tidak bisa jadi root situs.',
    'Fetch/pull Git dari panel hanya untuk remote https publik dan menolak konfigurasi repo yang memuat perintah (filter smudge/clean, gitProxy, include.path, url.insteadOf, uploadPack, dan sejenisnya) serta gitdir/worktree di luar folder KeiNode. Repo Git LFS dan remote lokal/ssh/LAN tetap bisa lewat Terminal.',
    'Restore Backup Lengkap kini menampilkan pratinjau isi dulu (versi, tanggal, akun pemilik yang akan berlaku, jumlah berkas) dan meminta password pemilik dimasukkan ulang dengan lockout yang sama seperti login — sesi cookie saja tidak cukup untuk mengganti akun pemilik. Format hash akun di backup juga divalidasi ketat.',
    'Kunci SSH beropsi di authorized_keys (restrict, command="...", from="...") kini tampil di daftar beserta opsinya, tidak bisa diduplikat, dan Hapus benar-benar menghapusnya.',
    'Race dump dan query database ditutup: hasil ditunggu sampai aliran benar-benar selesai (close + decoder multibyte), dan dump yang gagal/kosong tidak lagi menimpa dump bagus sebelumnya.',
  ] },
  { version: '0.31.2', title: 'Panduan SSH: whoami dan passwd', notes: [
    'Panduan SSH, Bantuan, dan kartu SSH Server kini menjelaskan urutan yang dulu hilang: nama pengguna seperti u0_a146 berasal dari whoami di Termux (beda di tiap HP, panel menampilkannya), password SSH harus dibuat dulu dengan passwd di Termux sebelum menyambung (huruf tidak kelihatan saat diketik itu normal), contoh sambung ssh -p 8022 <nama-pengguna>@<IP-HP> di WiFi yang sama, Permission denied berarti password belum dibuat/salah, peringatan post-quantum di OpenSSH lama tidak berbahaya, dan kunci publik hanya alternatif opsional yang lebih aman.',
  ] },
  { version: '0.31.1', title: 'Dukungan Node 13 untuk HP lama', notes: [
    'KeiNode kini jalan di Node.js >= 13. Di HP Android lama dengan Termux yang mentok di Node v13.0.0, dulu installer menerima lalu server mati dengan SyntaxError; sekarang kode server di-backport ke Node 13 (lib/compat.js) dan benar-benar jalan di sana. Di bawah 13, install.sh, ./start.sh, ./keinode start, dan awal server.js berhenti dengan pesan jelas + perintah perbaikannya (pkg update && pkg upgrade nodejs). Catatan jujur: Node 13 sudah end-of-life sejak 2020 tanpa patch keamanan — bila bisa memakai Node lebih baru, itu lebih aman.',
  ] },
  { version: '0.31.0', title: 'Speed test dan plugin', notes: [
    'Speed Test Jaringan di Dashboard: ping, unduh 10 MB, dan unggah 5 MB ke speed.cloudflare.com dengan grafik + riwayat 100 entri dan jadwal otomatis mati/6/12/24 jam (bawaan mati). Satu jalan memakai sekitar 15 MB kuota data — peringatannya tertulis di kartu; khusus pemilik, pengguna terbatas tidak dapat menjalankannya.',
    'Sistem plugin folder-drop di data/plugins/: manifest.json + index.js, izin API resmi card/menu/route/log/notify, mati sebagai bawaan dan hanya pemilik yang dapat mengaktifkan. Plugin BUKAN sandbox — kodenya berjalan di dalam KeiNode dengan hak panel itu sendiri, jadi aktifkan hanya yang sudah dibaca dan dipercaya. Contoh hello (kartu status) disiapkan dalam keadaan mati; error plugin terisolasi dan tidak menjatuhkan panel.',
  ] },
  { version: '0.30.0', title: 'Multi-pengguna dan QR link berbagi', notes: [
    'Pengguna terbatas di Pengaturan dengan izin per fitur: lihat Dashboard, baca berkas, tulis berkas, lihat Panel Server, dan Start/Stop/Restart server. Menu terlarang disembunyikan dan server menolak permintaan di luar izin (default-deny); Pengaturan, Terminal, token API, backup, dan link berbagi selalu khusus pemilik. TOTP hanya untuk pemilik, kunci percobaan masuk berlaku untuk semua akun, dan mengubah izin/password atau menghapus pengguna langsung memutuskan sesinya.',
    'Link berbagi kini membuka halaman unduh berisi nama berkas, ukuran, masa berlaku, dan sisa kuota; kuota baru terpakai saat tombol Unduh diketuk. Kode QR link dibuat lokal di KeiNode (encoder tulisan tangan, tanpa layanan luar) dan tampil saat link dibuat maupun dari daftar link.',
  ] },
  { version: '0.29.0', title: 'WebDAV dan konsol query SQL', notes: [
    'Server WebDAV terkelola di Pengaturan: folder root terkurung jail Berkas, kredensial terpisah dari akun panel (password hanya hash scrypt), hanya-baca sebagai bawaan dengan sakelar baca-tulis, bind loopback dan mode LAN opt-in dengan peringatan HTTP polos. PROPFIND/GET/PUT/DELETE/MKCOL/MOVE; folder config/ dan data/ selalu tertutup termasuk lewat symlink, dan salah password berulang mengunci sementara.',
    'Konsol Query SQL di kartu Database Aplikasi untuk MariaDB, PostgreSQL, dan SQLite: satu pernyataan per jalan, mode hanya-baca bawaan (SELECT/PRAGMA/EXPLAIN), hasil tabel dibatasi 200 baris dengan catatan pemotongan, batas waktu query, dan error mesin ditampilkan apa adanya. Mode tulis butuh sakelar dibuka dan konfirmasi; password database tidak pernah diminta atau ditampilkan.',
  ] },
  { version: '0.28.0', title: 'Token API, webhook, peringatan Telegram', notes: [
    'Token API Bearer di Pengaturan dengan scope read (status + daftar proses) dan control (tambah start/stop/restart proses) lewat /api/v1/. Token hanya ditampilkan sekali dan disimpan sebagai hash; bisa diubah scope-nya dan dicabut kapan pun.',
    'Webhook keluar bertanda tangan HMAC-SHA256 untuk kejadian proses berhenti, proses sehat lagi, dan backup selesai, lengkap dengan tombol Tes. Tujuan alamat lokal/LAN butuh izin eksplisit; alamat metadata cloud selalu ditolak dan redirect tidak diikuti.',
    'Peringatan Telegram lewat bot buatanmu sendiri untuk proses berhenti, baterai rendah, dan penyimpanan hampir penuh — dengan ambang, dedupe, cooldown, dan tombol Tes. Token bot dan chat ID tidak pernah ditampilkan lagi sesudah disimpan.',
  ] },
  { version: '0.27.6', title: 'Banner terminal smslant persis', notes: [
    'Banner ASCII KEINODE kini hasil persis figlet -f smslant dari Termux pemilik, menggantikan gambar slant manual sebelumnya yang kurang rapi. Baris v<versi> | KEINODE TERMINAL dan prompt user@keinode ❯ tidak berubah.',
  ] },
  { version: '0.27.5', title: 'Baris versi di banner terminal', notes: [
    'Di bawah banner slant kini ada baris v<versi> | KEINODE TERMINAL seperti screenshot pemilik, pemisahnya hijau dan versinya mengikuti package.json. Baris info sesi redup sebelumnya digantikan baris ini supaya bersih.',
  ] },
  { version: '0.27.4', title: 'Banner terminal gaya slant', notes: [
    'Banner ASCII KEINODE di terminal kini gaya slant hijau 4 baris seperti banner Termux, menggantikan gaya blok sebelumnya. Baris info sesi redup dan prompt user@keinode ❯ tidak berubah.',
  ] },
  { version: '0.27.3', title: 'Banner dan prompt terminal baru', notes: [
    'Terminal kini menyambut dengan ASCII KEINODE hijau sederhana dan satu baris info sesi redup, menggantikan paragraf sambutan lama.',
    'Prompt shell menjadi user@keinode ❯ hijau, tanpa folder kerja.',
  ] },
  { version: '0.27.2', title: 'Font terminal bisa sampai 5', notes: [
    'Batas bawah ukuran font terminal turun dari 10 ke 5 — cubit dua jari dan tombol A−/A+ kini rentang 5–20, tersimpan otomatis dan berlaku di semua tab.',
  ] },
  { version: '0.27.1', title: 'Scroll terminal tidak lagi mengubah font', notes: [
    'Perbaikan cubit palsu: menggulir terminal dengan satu jari tidak lagi membuat font membesar atau mengecil. Sentuhan yang terangkat di luar area terminal kini selalu tercatat selesai, dan cubit baru aktif sesudah jarak dua jari berubah cukup jauh.',
    'Zoom Ctrl + roda mouse dihapus; ukuran font hanya berubah lewat cubit dua jari atau tombol A−/A+.',
  ] },
  { version: '0.27.0', title: 'Cubit untuk zoom terminal', notes: [
    'Cubit dua jari di layar terminal untuk memperkecil atau memperbesar font, berubah langsung selama gestur — jalur yang sama dengan tombol A−/A+ (rentang 10–20, tersimpan otomatis, berlaku di semua tab dan layar penuh).',
    'Geser satu jari tetap menggulir riwayat layar, dan cubit tidak lagi menjadi zoom halaman. Di desktop, Ctrl + roda mouse mengubah font terminal juga.',
  ] },
  { version: '0.26.9', title: 'Rel tombol terminal bersih', notes: [
    'Efek tepi memudar pada rel tombol terminal dihapus — di layar terlihat seperti noda putih yang mengaburkan tombol di ujung rel.',
    'Rel diberi ruang padding yang cukup supaya bayangan keras tombol tidak terpotong wadah geser, di tema terang maupun gelap.',
    'Geseran, snap per tombol, dan Hubungkan/Putuskan yang selalu terlihat tidak berubah.',
  ] },
  { version: '0.26.8', title: 'Tombol terminal bisa digeser', notes: [
    'Baris tombol terminal kini satu rel yang bisa digeser menyamping: Esc/Tab/Ctrl/Alt, panah, Home/End/PgUp/PgDn, simbol, lalu Ctrl+C, Salin, Tempel, ukuran font, dan layar penuh. Tepi yang memudar menandakan masih ada tombol di samping.',
    'Hubungkan dan Putuskan tetap selalu terlihat. Layar terminal dapat ruang lebih besar karena tiga baris tombol menjadi satu.',
    'Tombol tidak menyusut, tinggi sentuh tetap 44px, dan geseran tidak merambat menggeser halaman.',
  ] },
  { version: '0.26.7', title: 'Log dan Terminal lebih ringkas', notes: [
    'Log: tombol ? kini sebaris tab Server/Tunnel/Insiden di ujung kanan, bukan baris sendiri. Jumlah baris dan muat ulang satu baris rapat, Unduh/Kosongkan dan keterangan jumlah baris sebaris, kotak log tampil lebih awal.',
    'Terminal: tombol khusus jadi tiga baris berkelompok (Esc/Tab/Ctrl/Alt/panah, navigasi, simbol), bukan grid tinggi empat baris. Salin, Tempel, dan layar penuh jadi tombol ikon; layar terminal dapat ruang lebih besar, termasuk di layar penuh.',
    'Target sentuh tetap 44px dan tinggi terminal biasa tetap 68dvh.',
  ] },
  { version: '0.26.6', title: 'Konsistensi sesudah perbaikan besar', notes: [
    'Status tunnel Menghentikan… kini berlabel benar (sebelumnya Tidak diketahui) dan tombol Start/Stop nonaktif selama berhenti.',
    'Badge memakai makna warna yang sama di semua kartu: kuning selesai/berjalan, pink penanda aktif, amber peringatan. Tema gelap kini ikut mewarnai kontrol bawaan browser.',
    'Panduan dan Bantuan Berkas menyebut folder config/ dan data/ yang tertutup; catatan v0.26.5 dilengkapi perbaikan backend dan keamanannya.',
    'Urutan menu drawer disamakan dengan sheet, Panel Server menonaktifkan Start/Stop seperti kartu lain, dan pesan error API selalu menampilkan kalimatnya, bukan kodenya.',
  ] },
  { version: '0.26.5', title: 'Perbaikan bug menyeluruh hasil audit', notes: [
    'Keamanan: alamat aneh tidak lagi membunuh server tanpa login; Hosting menolak folder sensitif; auth.json dan token tidak bocor lewat share, ZIP, pencarian, rename, unggah, atau tong sampah. Folder config/ dan data/ kini tertutup total dari Pengelola Berkas.',
    'Lockout login tidak dapat dilewati request paralel atau header palsu, dan file akun korup tidak membuka setup. Restore backup tidak dapat menghapus folder utama; Stop server membunuh seluruh grup proses; tunnel berstatus jujur Menghentikan… saat berhenti.',
    'Simpan token dengan kolom kosong tidak lagi menghapus token tersimpan; penghapusan hanya lewat tombol Hapus. Editor tidak lagi menandai ketikan selama simpan sebagai tersimpan, dan Ctrl+S beruntun tidak mengirim dua penulisan.',
    'Password database sekali-tampil tidak terhapus render ulang sampai ditutup sendiri. Unggahan tetap ke folder tujuan awal, galeri tidak duplikat saat Muat Lagi diketuk dua kali, dan Hapus Server kini minta konfirmasi.',
    'Panel yang gagal menghubungi server menampilkan pesan + Coba Lagi (bukan halaman kosong) dan Enter bekerja di formulir masuk. Panduan membuka bagian Bantuan walau filter pencarian aktif; loader utama tidak lagi balapan dan melaporkan kegagalan.',
    'Pengaturan reverse proxy yang belum disimpan tidak ditimpa dan Nyalakan Proxy menyimpannya dulu. Meter statistik server, log yang sedang dibaca, toggle notifikasi, dan kirim-ganda formulir diperbaiki; tautan dari server hanya http/https.',
  ] },
  { version: '0.26.4', title: 'Smoke test tidak lagi mengirim notifikasi', notes: [
    'Smoke test menjalankan server sungguhan di HP; backup fixture tes (bkpsrv/konsol/luar) dulu mengirim notifikasi asli ke layar kunci setiap deploy. Kini server tes berjalan dengan KEINODE_TEST=1 dan notifikasi mati total di mode itu.',
    'Notifikasi kejadian yang sama kini memakai ID stabil, jadi pengulangan mengganti notifikasi lama di laci, bukan menumpuk yang identik.',
    'Perilaku notifikasi normal tidak berubah.',
  ] },
  { version: '0.26.3', title: 'Tombol Panduan jadi ikon ? saja', notes: [
    'Tombol Panduan di kepala kartu kini ikon tanda tanya saja tanpa teks, kotak 44x44 di pojok kanan atas yang sama; nama topik tetap ada untuk pembaca layar dan tooltip.',
    'Terminal tidak lagi punya tombol Panduan; penjelasan Terminal tetap ada di Bantuan.',
    'Isi panduan 35 topik lain tidak berubah.',
  ] },
  { version: '0.26.2', title: 'Panduan ditulis ulang, tidak generik lagi', notes: [
    '36 topik Panduan tidak lagi memakai templat judul yang sama; tiap fitur menulis judul bagiannya sendiri, misalnya "502 atau NXDOMAIN?" di Reverse Proxy dan "Server tidak mau jalan?" di Buat Server.',
    'Isi ditulis konkret dengan contoh nyata (keinode.localhost:8090, port 8100, perintah ["node","app.js"]) dan bahasa langsung.',
    'Peringatan keselamatan dan batas jujur tetap sama; Hosting PHP tetap dinyatakan tidak ada.',
  ] },
  { version: '0.26.1', title: 'Posisi tombol Panduan dinormalkan', notes: [
    'Tombol Panduan selalu di pojok kanan atas kepala kartu/subbagian dan tidak turun baris saat judul panjang.',
    'Tombol yang dulu melayang di baris aksi (Log, Diagnostik, Berkas/Editor/Galeri, Katalog, Buat Server) pindah ke kepala bagiannya masing-masing.',
    'Setiap tombol Panduan mengumumkan topiknya ke pembaca layar (aria-label).',
  ] },
  { version: '0.26.0', title: 'Tombol Panduan per fitur', notes: [
    'Tiap kartu fitur punya tombol Panduan yang membuka dialog Untuk apa/Syarat/Langkah/Kalau gagal.',
    'Kartu diringkas satu baris; penjelasan panjang pindah ke dialog, Bantuan tetap rujukan lengkap.',
    'Dialog dapat melompat ke bagian Bantuan terkait.',
  ] },
  { version: '0.25.2', title: 'Konsistensi + microcopy panduan', notes: [
    'Kartu fitur kini menyebut syarat dan urutan langkah: runtime, database, tunnel/rute, SSH, kesehatan, notifikasi, backup.',
    'Pesan gagal dan status kosong menyebut langkah berikutnya; nilai mentah tidak lagi tampil.',
    'Bantuan dipecah lebih ringkas dan Pemecahan Masalah ditambah NXDOMAIN/502, database, rute, SSH, notifikasi.',
  ] },
  { version: '0.25.1', title: 'Panduan hostname reverse proxy', notes: [
    'Hostname .localhost disarankan untuk dibuka di HP ini tanpa DNS; nama khusus ditandai butuh DNS/hosts.',
    'Tombol Tes per pemetaan memeriksa layanan tujuan (Sehat/Bermasalah).',
  ] },
  { version: '0.25.0', title: 'SSH, pembaruan, diagnostik, rotasi log', notes: [
    'Manajer SSH server di Pengaturan: status sshd, Start/Stop, port, dan kelola kunci publik authorized_keys.',
    'Periksa pembaruan ke GitHub Releases (jujur bila repo privat) + penampil catatan versi terbundel.',
    'Ekspor diagnostik ZIP tersensor rahasia untuk dibagikan saat ada masalah.',
    'Rotasi log berkas: batas ukuran dapat diatur, satu arsip .1 disimpan.',
  ] },
  { version: '0.24.0', title: 'Rute Cloudflare Tunnel + reverse proxy', notes: [
    'Tunnel mode token dan rute hostname publik (ingress + DNS) dari panel.',
    'Reverse proxy hostname lokal satu port, loopback secara bawaan.',
    'Token tunnel/API tersimpan 0600 dan dilindungi seperti auth.json.',
  ] },
  { version: '0.23.0', title: 'Manajer database', notes: [
    'MariaDB/PostgreSQL terkelola loopback + SQLite di Berkas.',
    'Buat database menghasilkan pengguna + password sekali tampil + URL koneksi.',
    'Dump database disegarkan sebelum Backup Lengkap.',
  ] },
  { version: '0.22.0', title: 'Runtime + proyek starter', notes: [
    'Deteksi/pasang Node, PHP, Python, Go lewat paket Termux.',
    'Buat proyek dari Git clone https publik atau template starter.',
    'Hosting PHP sengaja tidak dibuat.',
  ] },
  { version: '0.21.1', title: 'Perbaikan layout Pengaturan', notes: [
    'Baris sesi tidak lagi mengecilkan seluruh halaman; label browser ringkas.',
  ] },
  { version: '0.21.0', title: 'Git mini, sesi aktif, 2FA', notes: [
    'Kartu Git di Berkas: status, Fetch, Pull --ff-only.',
    'Daftar sesi aktif + cabut sesi; verifikasi dua langkah TOTP opsional.',
  ] },
  { version: '0.20.0', title: 'Tab terminal, kesehatan, notifikasi', notes: [
    'Terminal sampai 5 tab; cek kesehatan layanan berkala.',
    'Notifikasi Termux untuk kejadian penting.',
  ] },
  { version: '0.19.0', title: 'Arsip, pencarian isi, tong sampah', notes: [
    'Ekstrak ZIP/TAR.GZ, kompres ZIP, cari isi berkas, tong sampah Berkas.',
  ] },
  { version: '0.18.0', title: 'Pratinjau Markdown/gambar/PDF', notes: [
    'Pratinjau Markdown di editor; pratinjau gambar dan PDF di Berkas.',
  ] },
];

module.exports = { CHANGELOG };
