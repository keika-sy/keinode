'use strict';
// Catatan versi terbundel (v0.25.0) — ringkasan versi terakhir untuk
// penampil changelog di Pengaturan. Repositori KeiNode bersifat privat,
// jadi catatan rilis GitHub tidak selalu dapat dibaca tanpa token;
// daftar ini memastikan pemilik tetap bisa melihat apa yang berubah
// tanpa jaringan. Sumber lengkapnya tetap README (Changelog).
const CHANGELOG = [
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
