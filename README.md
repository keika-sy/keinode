<div align="center">

# KeiNode

**Mini-server pribadi untuk HP Android — ubah ponselmu jadi personal cloud kecil, langsung dari Termux.**

[![Version](https://img.shields.io/badge/version-0.27.6-FFC900?style=for-the-badge&labelColor=17140f)](https://github.com/keika-sy/keinode/releases)
[![License](https://img.shields.io/badge/license-MIT-FF90E8?style=for-the-badge&labelColor=17140f)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-built--in_only-339933?style=for-the-badge&labelColor=17140f&logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/dependencies-0-00C2A8?style=for-the-badge&labelColor=17140f)](package.json)
[![Platform](https://img.shields.io/badge/platform-Termux_%C2%B7_Android-A4C639?style=for-the-badge&labelColor=17140f&logo=android&logoColor=white)](https://termux.dev)

[![Node.js](https://img.shields.io/badge/Node.js-built--in_only-339933?style=for-the-badge&labelColor=17140f&logo=node.js&logoColor=white)](https://nodejs.org)
[![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-F7DF1E?style=for-the-badge&labelColor=17140f&logo=javascript&logoColor=black)](https://developer.mozilla.org/docs/Web/JavaScript)
[![Termux](https://img.shields.io/badge/Termux-Android_terminal-000000?style=for-the-badge&labelColor=17140f)](https://termux.dev)
[![Android](https://img.shields.io/badge/Android-16-A4C639?style=for-the-badge&labelColor=17140f&logo=android&logoColor=white)](https://www.android.com)
[![Font Awesome](https://img.shields.io/badge/Font_Awesome-6.5.2_local-528DD7?style=for-the-badge&labelColor=17140f&logo=font-awesome&logoColor=white)](https://fontawesome.com)

[Fitur](#fitur) · [Pemasangan](#pasang-di-termux) · [Keamanan](#model-keamanan) · [Roadmap](#roadmap) · [Changelog](#changelog)

</div>

---

KeiNode adalah dashboard mini-server untuk HP Android: memantau perangkat, mengelola berkas dan server, membuka terminal, memasang aplikasi server, sampai membagikan berkas — semua dari browser HP. Project ini **ditulis dari nol** — bukan fork, bukan salinan project lain — dengan satu prinsip yang tidak ditawar: **semua kode harus bisa dibaca dan diaudit oleh pemiliknya sendiri.**

---

## Arsitektur

```mermaid
flowchart LR
    B["Browser<br/>HP / perangkat lain"] -->|"HTTP + WebSocket"| S["KeiNode — server.js<br/>127.0.0.1:8080"]
    S --> P["Panel Server<br/>server terkelola"]
    S --> H["Hosting<br/>server statis per situs"]
    S --> A["Aplikasi terpasang<br/>Filebrowser · Syncthing · Nextcloud"]
    S --> F["Pengelola Berkas<br/>jail realpath"]
    S --> T["Terminal<br/>PTY via WebSocket"]
    S --> TN["Cloudflare Tunnel<br/>manual saja"]
```

## Kenapa dari nol?

Server yang bisa menjalankan perintah, membaca berkas, dan membuka akses jaringan adalah server yang harus bisa diperiksa. Karena itu KeiNode:

- **Zero dependency** — hanya modul bawaan Node.js (`http`, `fs`, `path`, `os`, `crypto`, `child_process`, `zlib`). Tidak ada `node_modules`, tidak ada rantai pasok yang tidak jelas, sangat ringan untuk Termux.
- **Tidak ada kode yang disamarkan (obfuscated)** — buka berkas apa pun, isinya terbaca.
- **Tidak ada password bawaan** — akun pertama dibuat pemilik sendiri saat pertama kali dijalankan (lihat [Model Keamanan](#model-keamanan)).

---

## Changelog

<details>
<summary><b>Riwayat versi lengkap (v0.1.0 – v0.27.6)</b> — klik untuk membuka</summary>


### v0.27.6

Banner terminal smslant persis (pemilik: ASCII sebelumnya kurang rapi):

- **Hasil `figlet -f smslant KEINODE`** — empat baris banner kini persis keluaran figlet smslant dari Termux pemilik (lebar maks 36 kolom), tetap hijau. Baris `v<versi> | KEINODE TERMINAL` dan prompt `user@keinode ❯` tidak berubah. Smoke test: 577 pemeriksaan (penjaga banner diperbarui ke baris persis, tanpa penjaga baru).

### v0.27.5

Baris versi di banner terminal (permintaan pemilik, dari screenshot-nya):

- **v0.27.5 | KEINODE TERMINAL** — di bawah banner slant kini ada baris versi seperti screenshot pemilik (`v0.118.3.64 | UNKNOWN`), pemisah `|` hijau, versi dinamis dari `package.json`. Baris redup info sesi sebelumnya digantikan baris ini supaya bersih. Smoke test: 577 pemeriksaan (penjaga banner diperbarui, tanpa penjaga baru).

### v0.27.4

Banner terminal gaya slant (permintaan pemilik, dari screenshot banner Termux):

- **ASCII KEINODE slant hijau** — banner sambutan terminal kini gaya slant figlet 4 baris (lebar maks 42 kolom, muat di HP pada font 14) berwarna hijau, menggantikan gaya blok v0.27.3. Baris redup info sesi dan prompt `user@keinode ❯` tidak berubah. Smoke test: 577 pemeriksaan (penjaga banner v0.27.3 diperbarui ke slant, tanpa penjaga baru).

### v0.27.3

Banner dan prompt terminal baru (permintaan pemilik):

- **ASCII KEINODE hijau** — sambutan terminal kini banner ASCII sederhana 5 baris (lebar 33 kolom, muat di HP) berwarna hijau, plus satu baris redup info sesi (mode, satu shell per tab, tanpa batas waktu), menggantikan paragraf `[KeiNode] terminal tersambung ...`.
- **Prompt `user@keinode ❯`** — hijau, tanpa folder kerja, di bash/zsh/sh (shell tetap `--norc`/`-f` bersih, prompt dari env tidak ditimpa rc user). Smoke test: 577 pemeriksaan (576 sebelumnya + 1 penjaga banner/prompt v0.27.3).

### v0.27.2

Font terminal bisa sampai 5 (permintaan pemilik: "Sampe 5 bisa?"):

- **Batas bawah 10 → 5** — cubit dua jari, tombol A−/A+, dan validasi `localStorage` memakai konstanta yang sama (`TERM_FONT_MIN`/`TERM_FONT_MAX`), rentang kini 5–20 di semua jalur. Teks Bantuan terminal disesuaikan. Smoke test: 576 pemeriksaan (575 sebelumnya + 1 penjaga rentang font v0.27.2).

### v0.27.1

Scroll terminal tidak lagi mengubah font (laporan pemilik: "Padahal gak di cubit tapi kalau lagi di scroll terminal nya malah membesar dan mengecil"):

- **Akar masalah** — akhir sentuhan (`pointerup`/`pointercancel`) hanya didengar di `#termScreens`. Jari yang terangkat di luar area terminal tidak pernah tercatat selesai, jadi pointer basi tertinggal; sentuhan scroll berikutnya terbaca sebagai jari kedua dan gerakan scroll mengubah jarak ke pointer basi itu.
- **Perbaikan berlapis** — akhir pointer didengar di `window`; semua pointer dibuang saat jendela blur, menu konteks, atau tab tersembunyi; sentuhan baru saat dua pointer tercatat memulai bersih; cubit baru aktif sesudah jarak jari berubah >14px dan >8% (titik awal di-rebase supaya font tidak melompat). Geser satu jari tidak pernah mengubah font.
- **Zoom Ctrl + roda mouse dihapus** — pemilik hanya meminta cubit; roda mouse tidak boleh ikut mengubah font saat scroll. Smoke test: 575 pemeriksaan (574 sebelumnya + 1 penjaga cubit palsu v0.27.1).

### v0.27.0

Cubit untuk zoom terminal (permintaan pemilik: "tambahkan bisa di cubit untuk mengecilkan dan membesarkan terminal"):

- **Pinch dua jari di layar terminal** mengubah ukuran font xterm secara langsung selama gestur — rasio jarak jari terhadap font awal, dibulatkan ke langkah yang sama dengan tombol A−/A+ (rentang 10–20), diterapkan lewat `setTermFont` yang sama sehingga tersimpan di `localStorage`, berlaku untuk semua tab, dan di-fit ulang (resize terkirim ke shell). Penerapan di-throttle per frame animasi dan hanya saat ukuran bulat berubah. Seleksi teks yang mulai terbentuk dibuang saat cubit dimulai.
- **Tidak mengganggu gestur lain** — `touch-action: pan-x pan-y` di `#termScreens` membuat browser tidak mengambil cubit sebagai zoom halaman sementara geser satu jari tetap menggulir scrollback; `touchmove` dua jari dan `gesturestart` dicegah untuk Safari lama. Listener di kontainer `#termScreens` sehingga tetap bekerja saat berganti tab dan di layar penuh.
- **Desktop** — Ctrl + roda mouse (termasuk cubit trackpad) mengubah font terminal, bukan zoom halaman; delta diakumulasi supaya event trackpad yang banyak dan kecil tidak melompat terlalu jauh.
- Bantuan terminal (panel di bawah kontrol + bagian Terminal di Bantuan) menyebut cubit dua jari. Smoke test: 574 pemeriksaan (573 sebelumnya + 1 penjaga pinch v0.27.0).

### v0.26.9

Rel tombol terminal dibersihkan (screenshot pemilik: "ada efek apa kok kayak putih putih gitu"):

- **Mask tepi memudar dihapus** — petunjuk bisa digeser dari v0.26.8 terlihat seperti noda putih yang mengaburkan tombol di ujung rel, bukan affordance yang bersih. Rel kini tanpa fade sama sekali; tombol terpotong di tepi layar itu sendiri sudah menandakan bisa digeser.
- **Padding rel diperbesar** (`6px 6px 8px` + `scroll-padding-inline`) supaya bayangan keras tombol (3px, hover 4px) tidak terpotong wadah geser di sisi mana pun, tema terang maupun gelap. Geseran, snap per tombol, overscroll, dan Hubungkan/Putuskan yang selalu terlihat tidak berubah.
- Smoke test: 573 pemeriksaan (572 sebelumnya + 1 penjaga tanpa-mask v0.26.9).

### v0.26.8

Tombol terminal bisa digeser (permintaan pemilik: "lebih bagus kalau tombol di terminal itu bisa di geser aja"):

- **Satu rel geser** — bar tombol khusus terminal yang tadinya 3 baris menjadi satu baris yang bisa digeser menyamping: Esc/Tab/Ctrl/Alt, panah, Home/End/PgUp/PgDn, simbol `| ~ / - _ : .`, lalu aksi Ctrl+C + ikon Salin/Tempel + A−/A+ + ikon layar penuh, dipisah garis kelompok tipis. Tombol tidak menyusut (lebar tetap 48–64px, tinggi sentuh 44px), snap per tombol, scrollbar disembunyikan, tepi memudar sebagai petunjuk bisa digeser, dan geseran tidak merambat menggeser halaman (`overscroll-behavior`).
- **Hubungkan/Putuskan tetap selalu terlihat** di barisnya sendiri; layar terminal dapat dua baris ruang ekstra, termasuk di layar penuh. Tinggi biasa tetap 68dvh. Ctrl/Alt sticky tidak berubah; handler tombol berkode kini hanya mengikat `data-k` supaya tombol aksi di rel yang sama tidak tertimpa.
- Smoke test: 572 pemeriksaan (penjaga tata letak v0.26.7 diperbarui ke rel geser v0.26.8).

### v0.26.7

Rapihan tata letak Log + Terminal dari screenshot pemilik ("kurang rapih di bagian ini"):

- **Log ringkas** — tombol Panduan `?` pindah sebaris tab Server/Tunnel/Insiden di ujung kanan (sebelumnya baris sendiri membuang ruang vertikal); tab sama lebar. Jumlah baris + muat ulang tiap 5 detik satu baris rapat; Unduh log/Kosongkan log dan keterangan "N baris · sumber" sebaris; celah antarbaris diperkecil sehingga kotak log tampil lebih awal. Kelas `.guide-row` yang tidak lagi terpakai dihapus.
- **Terminal ringkas** — bar tombol khusus dari grid 5 kolom × 4 baris menjadi 3 baris berkelompok logis (Esc/Tab/Ctrl/Alt/↑/↓; ←/→/Home/End/PgUp/PgDn; simbol `| ~ / - _ : .`), tiap tombol sama lebar dalam barisnya, celah 6px, tinggi sentuh tetap 44px. Kontrol: Hubungkan/Putuskan sebaris, lalu satu baris aksi Ctrl+C + ikon Salin/Tempel + A−/A+ + ikon layar penuh (nama aksi di aria-label/title, ikon berganti expand/compress). Di layar penuh hanya layar terminal yang menyerap sisa tinggi; tinggi biasa tetap 68dvh.
- Smoke test: 572 pemeriksaan (568 sebelumnya + 4 penjaga tata letak v0.26.7).

### v0.26.6

Cek konsistensi sesudah perbaikan bug besar v0.26.5 — desain, microcopy, perilaku, dan dokumentasi diselaraskan:

- **Status + badge** — status tunnel `stopping` kini berlabel "Menghentikan…" (sebelumnya "Tidak diketahui") dengan badge berdenyut dan Start/Stop nonaktif selama berhenti. Badge semantik baru `ok`/`flag`/`warn` menggantikan pinjaman `running`/`online`/`manual`/`error` untuk makna lain (runtime Terpasang, tahap Selesai, editor Tersimpan, jadwal/Autostart/Watchdog aktif, git berubah, port database dipakai proses lain).
- **Tema + tata letak** — `color-scheme` terang/gelap dan meta `theme-color` mengikuti tema; tombol Panduan `padding` tidak lagi kalah cascade; label Unggah/Pulihkan sejajar baris tombol; tautan teks dan URL tunnel target sentuh 44px; teks pengguna (hostname, nama situs, nama berkas, label badge) tidak meluber di 360px; urutan drawer Aplikasi→Hosting disamakan dengan sheet; sparkline memakai token per tema; gutter editor menyatu dengan permukaan.
- **Perilaku** — Panel Server menonaktifkan Start saat berjalan dan Stop/Restart saat berhenti seperti kartu Aplikasi/Situs/Tunnel/Proxy/SSH/Database; Restart server netral (Restart KeiNode tetap merah karena menghentikan semuanya); Wake Lock memakai pola toggle pink-aktif yang sama dengan Mode LAN; satu tombol kuning per kelompok aksi (Simpan Token, Ganti, Muat Ulang Status, Muat lebih banyak jadi netral); `api()` mengutamakan `message` manusiawi atas kode error; pesan port SSH disamakan antar-manajer.
- **Dokumentasi** — Panduan + Bantuan Berkas menyebut folder `config/` dan `data/` yang tertutup total; catatan v0.26.5 di README dan changelog terbundel dilengkapi perbaikan backend/keamanan (sebelumnya hanya frontend) dan hitungan tes diperbaiki (478 + 80).
- **Jalur tertutup + konfirmasi** — SQLite menolak membaca/menulis di subpohon `config/`/`data/` dan placeholder tidak lagi mengarah ke `data/`; tombol Batal pada pilihan tujuan ekstraksi kini benar-benar membatalkan (konfirmasi lanjut terpisah); unggah yang menimpa berkas senama minta konfirmasi; gagal menghubungi server berpesan Indonesia; mode tes notifikasi terlihat di Pengaturan; katalog Server Berkas (Python) memperingatkan paparan folder utama termasuk `config/`/`data/`.
- Smoke test: 568 pemeriksaan (558 sebelumnya + 10 penjaga konsistensi v0.26.6).

### v0.26.5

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

### v0.26.4

Smoke test tidak lagi mengirim notifikasi asli (laporan pemilik dari screenshot layar kunci: notifikasi "Backup server bkpsrv/konsol selesai dibuat" dan "luar gagal" berulang tiap deploy):

- **Akar masalah** — smoke test menjalankan server sungguhan dengan folder config/data terisolasi, tetapi `notificationsEnabled` bawaan aktif dan `termux-notification` ada di PATH HP, jadi endpoint backup fixture tes mengirim notifikasi beneran.
- **Penjaga mode tes** — server tes kini berjalan dengan `KEINODE_TEST=1`; `notify()` no-op total di mode itu (alasan `test`, status jujur), termasuk instans server kedua di tes. Perilaku produksi tidak berubah.
- **ID notifikasi stabil** — tiap kunci kejadian mendapat `--id` tetap (hash kunci), jadi kejadian berulang mengganti notifikasi lama di laci, bukan menumpuk yang identik. Dedupe 5 menit tetap.
- **Penjaga smoke** — stub `termux-notification` di depan PATH mencatat semua panggilan server tes; log-nya harus tetap kosong di akhir tes.
- Smoke test: 478 pemeriksaan (475 sebelumnya + 3 penjaga mode tes/ID stabil/stub kosong).

### v0.26.3

Tombol Panduan dirapihkan (pemilik sudah membaca isi panduan dan menyetujuinya):

- **Ikon ? saja** — tombol di kepala kartu tidak lagi berteks "Panduan"; hanya ikon tanda tanya dalam kotak 44×44 di pojok kanan atas yang sama, termasuk tombol dinamis Konsol/Backup Server/Edit-Buat Server dan tombol di baris alat editor/galeri. Nama topik tetap terbaca pembaca layar (`aria-label`) dan muncul sebagai tooltip (`title`).
- **Terminal tanpa tombol Panduan** — baris tombol di kartu Terminal dicabut beserta topiknya (35 topik tersisa); penjelasan Terminal tetap ada di Bantuan.
- Smoke test: 475 pemeriksaan (473 sebelumnya + 2 penjaga ikon-saja/Terminal tanpa Panduan).

### v0.26.2

Isi dialog Panduan ditulis ulang (vonis pemilik dari screenshot: "hampir semuanya terlalu generik"):

- **Judul bagian per fitur** — 36 topik tidak lagi berbagi templat *Untuk apa / Syarat / Langkah / Kalau gagal*. Tiap topik menulis 3–4 judulnya sendiri yang menyebut hal sebenarnya: Buat Server ("Server terkelola itu apa", "Server tidak mau jalan?"), Reverse Proxy ("Nama lokal untuk layananmu", "502 atau NXDOMAIN?"), Runtime ("PHP di sini bukan Hosting PHP"), Database ("Password hanya tampil sekali"), dan seterusnya — 128 judul bagian, semuanya unik.
- **Isi konkret** — contoh nilai nyata (`keinode.localhost:8090`, situs port 8100, `["node","app.js"]`, `ssh -p 8022`), bahasa orang kedua langsung, nominalisasi generik dibuang, frasa stok antar-topik dihilangkan. Struktur data berubah menjadi `sections` per topik.
- **Tidak berubah** — tombol/posisi Panduan, dialog, lompat ke Bantuan, peringatan keselamatan, batas jujur, dan ketiadaan Hosting PHP.
- Smoke test: 473 pemeriksaan (471 sebelumnya + 2 penjaga judul generik terlarang/judul unik).

### v0.26.1

Posisi tombol Panduan dinormalkan (permintaan pemilik: sesuaikan posisinya) + cek microcopy dialog:

- **Satu aturan posisi** — tombol **Panduan** selalu pojok kanan atas kepala kartu/subbagian, tidak pernah turun baris: judul panjang yang membungkus, tombol tetap di kanan (360px maupun lebih lebar), termasuk judul dinamis Konsol/Backup Server/Edit-Buat Server. Bobot visual sekunder (bayangan kecil) agar tidak menyaingi aksi utama.
- **Tombol melayang dipindah** — Log dan Diagnostik keluar dari baris aksi ke kepala bagiannya; tiga tombol identik di Berkas dipecah ke kepala Pengelola Berkas, baris alat editor, dan baris Daftar/Galeri; Katalog Aplikasi dan Buat Server mendapat judul berkepala tombol.
- **Microcopy** — label tetap **Panduan** (mudah ditemukan) dengan `aria-label` bertopik per tombol untuk pembaca layar; judul dan isi dialog diaudit konsisten.
- Smoke test: 471 pemeriksaan (469 sebelumnya + 2 penjaga posisi/aria Panduan).

### v0.26.0

Tombol Panduan per fitur (permintaan pemilik: kartu tetap rapi, panduan muncul sebagai dialog):

- **36 topik panduan** — tiap kartu/subbagian fitur (Dashboard, Berkas/editor/galeri/Git/tong sampah/link, Terminal, Panel Server, Hosting, Aplikasi runtime/database/katalog, Tunnel/rute/proxy, Log, Pengaturan akun/2FA/LAN/kesehatan/notifikasi/rotasi/SSH/pembaruan/diagnostik/backup/sesi) punya tombol **Panduan** di kepalanya.
- **Dialog panduan** — native `<dialog>`: Untuk apa, Syarat, Langkah bernomor, Kalau gagal; Esc/ketuk latar/Tutup menutup dan fokus kembali ke tombol. Tombol **Buka di Bantuan** melompat ke bagian Bantuan terkait.
- **Kartu diringkas** — paragraf panduan panjang (rute, proxy, database, runtime, SSH, clone/template, dan lain-lain) pindah ke dialog; kartu menyisakan ringkasan satu baris dan peringatan keselamatan tetap tampil.
- Smoke test: 469 pemeriksaan (465 sebelumnya + 4 penjaga dialog/tombol/topik panduan).

### v0.25.2

Konsistensi + microcopy panduan (dari kebingungan hostname proxy pemilik — teks pandu diperiksa menyeluruh):

- **Kartu fitur menyebut syarat + urutan** — runtime (pasang dulu, PHP hanya runtime, Hosting tetap statis), database (Pasang → Siapkan Data → Start → Buat Database), tunnel mode token dan rute (domain Cloudflare, tunnel dibuat, Mode Token + layanan tujuan berjalan), SSH (paket OpenSSH + kunci host + contoh sambung), kesehatan (port harus diketahui, arti Bermasalah), notifikasi (Termux:API + izin), TOTP (tidak ada kode cadangan, di UI), backup otomatis (tetap di HP yang sama), Mode LAN/Wake Lock/jadwal/link berbagi.
- **Pesan gagal + status kosong menyebut langkah berikutnya** — konflik editor, Tes Rute (sehat/bermasalah, bukan kode mentah), status tunnel Cloudflare diterjemahkan, insiden/tahap tak dikenal tidak lagi menampilkan nilai mentah, konfirmasi hapus pemetaan menyebut akibatnya, buat folder kini melaporkan gagal.
- **Bantuan dipecah + pemecahan masalah ditambah** — paragraf database/rute/proxy dipecah; entri baru NXDOMAIN/502, rute publik, database tidak Start, badge Bermasalah, notifikasi, clone, SSH.
- **Glosarium** — "maks" menjadi "maksimal", "Folder Kerja" menjadi "Folder kerja", angka batas id-ID; katalog aplikasi menyebut syarat/akibat (password admin, paparan folder File Server Python).
- Smoke test: 465 pemeriksaan (461 sebelumnya + 4 penjaga panduan/Bantuan/microcopy).

### v0.25.1

Panduan hostname reverse proxy (dari tes HP pemilik: pemetaan `keinode.locale` menjawab NXDOMAIN dan tujuan mati):

- **Hostname `.localhost` disarankan** — kartu Reverse Proxy dan Bantuan kini terang-terangan menyarankan nama berakhiran `.localhost` (contoh `blogku.localhost`) untuk dibuka di HP ini: Chrome otomatis mengarahkannya ke loopback tanpa DNS. Nama khusus seperti `.local`/`.locale` butuh DNS/hosts yang mengarah ke HP; tanpa itu browser menjawab NXDOMAIN sebelum permintaan sampai ke proxy. Layanan tujuan harus sedang berjalan — tujuan mati membuat proxy menjawab 502. Placeholder contoh diganti `blogku.localhost`.
- **Penanda per pemetaan** — baris pemetaan `.localhost` berlabel "langsung bisa dibuka di HP ini", nama lain berlabel "butuh DNS/hosts" dengan catatan di alamat bukanya.
- **Tombol Tes per pemetaan** — `POST /api/proxy/mappings/test` memprobe layanan tujuan `127.0.0.1:port` (memakai probe kesehatan yang sama) dan melaporkan Sehat/Bermasalah + kode HTTP/ms; resolusi DNS di browser dinyatakan tidak ikut dites.
- Smoke test: 461 pemeriksaan (455 sebelumnya + 6 penjaga panduan/Tes proxy).

### v0.25.0

SSH server, pembaruan, diagnostik, dan rotasi log (ide dari tinjauan AndroidVPS — ide saja, nol kode; tahap akhir fitur 2–10, hosting PHP tetap tidak dibuat):

- **Manajer SSH server** — kartu di Pengaturan: deteksi `sshd` Termux + kunci host, probe banner SSH di port (bawaan 8022, dapat diatur 1024–65535), Start/Stop sebagai proses terkelola `ssh-server`, status autentikasi password dari `sshd_config` bila terbaca (selain itu "tidak diketahui"). Kunci publik `~/.ssh/authorized_keys` didaftar (jenis, komentar, sidik jari SHA256 gaya OpenSSH), ditambah dengan validasi format wire SSH (kunci privat ditolak eksplisit, duplikat 409), dan dihapus per sidik jari; berkas ditulis mode `0600`, baris berformat lain dipertahankan. Kunci privat tidak pernah dibaca/ditampilkan. Peringatan LAN: sshd mendengarkan semua antarmuka.
- **Periksa pembaruan + catatan versi** — tombol di Pengaturan bertanya ke GitHub Releases API `keika-sy/keinode`; repositori privat tanpa token menjawab 404 dan dilaporkan jujur sebagai tidak dapat diperiksa (bukan "sudah terbaru"). Bila rilis publik ada, versi dibandingkan semver dan hanya tautan unduh yang ditawarkan — tidak ada pemasangan otomatis. Catatan versi terbundel (9 versi terakhir) selalu dapat dibaca tanpa jaringan.
- **Ekspor diagnostik** — ZIP berisi ringkasan status perangkat, pengaturan, layanan, kesehatan, insiden, dan ekor log (200 baris/sumber). Penyensoran berlapis: nilai rahasia persis dari `auth.json`/`tunnel.json`, kunci objek berbau password/token/secret/cookie, dan pola Bearer/penugasan token/blok kunci privat/otpauth diganti `[disensor]`. Wajib login.
- **Rotasi log** — berkas log KeiNode (server, pemasangan aplikasi/runtime/database) dibatasi ukuran (bawaan 2 MB, pilihan mati/1/2/5/10 MB di Pengaturan); lewat batas diputar menjadi satu arsip `.1`. Rotasi terjadi saat boot, berkala tiap jam, saat penulis log menulis, dan langsung saat batas diubah. Log konsol Panel Server adalah ring buffer memori 200 baris, dinyatakan apa adanya tidak ikut dirotasi.
- Smoke test: 455 pemeriksaan (436 sebelumnya + 19 penjaga SSH/pembaruan/diagnostik/rotasi/UI).

### v0.24.0

Rute Cloudflare Tunnel dan reverse proxy hostname lokal (ide dari tinjauan AndroidVPS — ide saja, nol kode):

- **Tunnel mode token** — selain Quick Tunnel URL acak, pemilik dapat menyimpan token konektor tunnel Cloudflare miliknya dan menjalankan `cloudflared tunnel run` dari panel. Token tersimpan di `config/tunnel.json` (mode `0600`), diteruskan lewat environment `TUNNEL_TOKEN` (bukan argv), tidak pernah dikembalikan API, dan disensor dari log. Hanya satu mode tunnel berjalan pada satu waktu; tunnel tetap tidak pernah menyala sendiri.
- **Rute hostname publik** — dengan token API Cloudflare terbatas (izin Account Tunnel + Zone DNS, tersimpan 0600 dan tidak pernah ditampilkan lagi), pemilik memilih akun/tunnel, lalu menambah/menghapus rute hostname → `http://localhost:port` (pilihan tujuan situs/server atau port manual). KeiNode memasang ingress (aturan lain dipertahankan, catch-all 404 terakhir) dan membuat/memperbarui CNAME DNS ke tunnel; menghapus rute ikut menghapus CNAME milik tunnel itu saja. Hostname harus FQDN valid tanpa wildcard; port database (3306/5432), panel KeiNode, dan reverse proxy lokal diblokir dari rute publik. **Tes Rute** memprobe layanan lokal dan alamat HTTPS publik. Tanpa token API/pilihan tunnel, UI menjelaskan syaratnya apa adanya.
- **Reverse proxy hostname lokal** — satu port pintu masuk (bawaan 8090, `data/proxy.json`) meneruskan berdasarkan header Host ke `127.0.0.1:port` situs/server (CRUD pemetaan, pilihan tujuan atau port manual). Bind 127.0.0.1 secara bawaan; mode LAN (0.0.0.0) pilihan sadar dengan peringatan. Header diteruskan + `X-Forwarded-For/Host/Proto`, upgrade WebSocket diteruskan sebagai pipa TCP, hostname asing 404 minimal (daftar host tidak dibocorkan), tujuan mati 502. Proxy yang dinyalakan pemilik menyala lagi bersama KeiNode dan berhenti bersamanya.
- **Perlindungan berkas rahasia** — `config/tunnel.json` ikut dilindungi seperti `auth.json`: tidak dibaca/diunduh/diubah/dihapus lewat Berkas, tidak ikut ZIP unduhan/kompres, dan tidak ditimpa ekstraksi arsip. Backup Lengkap tetap memuat seluruh config (termasuk token) — peringatannya diperbarui.
- Smoke test: 436 pemeriksaan (414 sebelumnya + 22 penjaga rute/token/proxy/UI).

### v0.23.0

Manajer database MariaDB/PostgreSQL/SQLite (ide dari tinjauan AndroidVPS — ide saja, nol kode):

- **Database di Aplikasi** — kartu Database di bawah Runtime: MariaDB (3306) dan PostgreSQL (5432) terdeteksi beserta versi dan keadaan data, dipasang lewat paket Termux (`mariadb`/`postgresql`/`sqlite`) sebagai job async berlog langsung, data disiapkan sekali ke `data/databases/<mesin>`, lalu Start/Stop sebagai proses terkelola (`db-mariadb`/`db-postgresql`) yang hanya mendengarkan 127.0.0.1. Port yang sudah dipakai proses lain dilaporkan apa adanya dan tidak diambil alih. Database server berat untuk RAM/baterai — dinyatakan di UI.
- **Keamanan koneksi** — TCP loopback wajib password (PostgreSQL scram-sha-256; user MariaDB berpassword untuk 127.0.0.1/localhost), admin panel menyambung lewat socket unix lokal, SQL dikirim ke klien lewat stdin (bukan argv), identifier divalidasi ketat + di-quote, literal di-escape. Buat database menghasilkan pengguna + password acak yang hanya ditampilkan sekali beserta URL koneksi siap salin; KeiNode tidak menyimpan password itu. Hapus database meminta ketik ulang nama; database sistem dilindungi.
- **SQLite** — berkas `.db`/`.sqlite`/`.sqlite3` di folder utama didaftar (plafon pindai), berkas baru dibuat eksklusif tanpa menimpa, daftar tabel dibaca lewat CLI sqlite3 bila terpasang.
- **Backup** — sebelum Backup Lengkap (unduhan maupun otomatis) dibuat, database yang berjalan di-dump ke `data/databases/dumps/` dan ikut ZIP; yang mati dilewati dengan catatan di `dumps/status.json` (dump lama ditandai basi). Data mentah mesin dan socket/pid/log tidak ikut backup, dan restore tidak menghapus data database yang hidup. Pemulihan dump bersifat manual lewat Terminal/klien; pengguna MariaDB dibuat ulang lewat panel.
- Smoke test: 414 pemeriksaan (397 sebelumnya + 17 penjaga database/SQLite/backup/UI).

### v0.22.0

Manajer runtime dan proyek dari Git/template (ide dari tinjauan AndroidVPS — ide saja, nol kode; hosting PHP sengaja tidak dibuat):

- **Runtime di Aplikasi** — Node.js, PHP, Python, dan Go terdeteksi beserta versinya; tombol **Pasang**/**Perbarui** memasang lewat paket Termux (`pkg install -y nodejs/php/python/golang`, argumen tetap tanpa shell) sebagai job async dengan log langsung. PHP hanya deteksi/pasang runtime-nya, bukan hosting PHP. Paket Termux menyediakan satu versi per runtime dan KeiNode tidak mengganti versi bawaan; versi Node lain dari nvm ditampilkan apa adanya.
- **Buat dari Git** — Panel Server dapat meng-clone repositori publik https secara dangkal (depth 1, branch opsional) ke folder baru di dalam jail, lalu formulir Buat Server terisi nama, folder, saran perintah (script `start`/`main` package.json, `app.py`/`main.py`, `main.go`, atau situs statis), Perintah Pasang, dan variabel `PORT`. URL ssh/file/git dan URL berisi kredensial ditolak; folder berisi ditolak agar tidak tertimpa; clone gagal membersihkan sisanya.
- **Template starter** — folder baru berisi server contoh Node.js, Python, atau Go yang membaca variabel `PORT`, atau situs statis yang diarahkan ke formulir Hosting. Berkas ditulis eksklusif, tidak menimpa isi lama. Template PHP sengaja tidak ada.
- Smoke test: 397 pemeriksaan (385 sebelumnya + 12 penjaga runtime/starter).

### v0.21.1

Perbaikan bug layout Pengaturan dari tangkapan layar pemilik:

- **Halaman Pengaturan mengecil** — baris sesi aktif menampilkan user-agent mentah yang sangat panjang di dalam span flex yang tidak bisa menyusut (`flex:0 0 auto`), sehingga lebar layout membengkak dan seluruh halaman tampil kecil dengan ruang kosong besar di kanan. Meta sesi kini memakai kelas `session-meta` yang membungkus (`flex:1 1 auto;min-width:0;overflow-wrap:anywhere`), meta baris berkas lain (cuplikan pencarian isi, path tong sampah) juga boleh menyusut, dan `body` diberi pengaman `overflow-x:clip`.
- **Label browser ramah** — daftar sesi menampilkan label ringkas seperti "Chrome di Android" atau "Firefox di Windows" (cadangan "Browser lain"), bukan string user-agent mentah.
- Smoke test: 385 pemeriksaan (383 sebelumnya + 2 penjaga layout/label sesi).

### v0.21.0

Manajer Git mini, daftar sesi aktif, dan verifikasi dua langkah (TOTP) opsional:

- **Git mini di Berkas** — folder di dalam repositori Git menampilkan kartu Git: branch (atau HEAD terlepas), bersih/jumlah berkas berubah dengan label Indonesia (Diubah/Baru/Dihapus/Tak terlacak/dll, daftar dibatasi 100), upstream + ahead/behind, commit terakhir (hash pendek, judul, waktu relatif). **Fetch** dan **Pull** tersedia; Pull hanya `--ff-only` dan ditolak 409 bila pohon kerja kotor, tanpa upstream, atau branch berpisah (diverged) — tidak ada merge paksa. Commit/push/reset/checkout sengaja tidak ada di dashboard, tetap lewat Terminal. Git dijalankan `execFile` argumen tetap tanpa shell di akar repo terkurung jail, dengan fsmonitor/hooks/credential-helper/transport `ext::` dimatikan, prompt kredensial mati, timeout, dan output dibatasi. Git belum terpasang dilaporkan apa adanya.
- **Sesi Aktif di Pengaturan** — daftar sesi masuk (waktu masuk, aktivitas terakhir, IP, browser) dengan penanda **Sesi ini**, tombol **Cabut** per sesi lain, dan **Cabut semua sesi lain**; pencabutan berlaku seketika dan sesi sendiri terlindungi dari daftar. Id yang tampil adalah hash token, bukan tokennya. Sesi tetap hanya di memori (restart = semua keluar), kedaluwarsa 7 hari, maksimal 10 sesi aktif (tertua dicabut otomatis).
- **Verifikasi dua langkah (TOTP) opsional** — implementasi RFC 6238 tulisan tangan (HMAC-SHA1, 30 detik, 6 digit, jendela ±1 langkah, perbandingan timing-safe). Penyiapan dari Pengaturan wajib password saat ini; secret base32 + alamat `otpauth://` ditampilkan sekali untuk dimasukkan manual ke aplikasi autentikator (tanpa QR), lalu diaktifkan dengan kode yang valid. Secret tersimpan di `config/auth.json` (mode `0600`) dan tidak pernah dikembalikan API sesudah penyiapan. Masuk dengan 2FA: password benar menjawab `needTotp` tanpa membuat sesi, kode salah ikut bucket penguncian percobaan masuk yang sama, dan kode yang sudah dipakai ditolak (anti-replay). Menonaktifkan wajib password + kode; ganti password mempertahankan 2FA. Tidak ada kode cadangan — kehilangan autentikator dipulihkan lewat jalur hapus `config/auth.json` yang sama seperti lupa password. Backup Lengkap ikut memuat secret 2FA.
- Smoke test: 383 pemeriksaan (366 sebelumnya + 17 penjaga Git/sesi/TOTP).

### v0.20.0

Tab terminal, cek kesehatan layanan, dan notifikasi Termux:

- **Tab terminal** — maksimal 5 tab, tiap tab instance xterm + WebSocket + shell sendiri; beralih tab mempertahankan buffer/scrollback, titik status menunjukkan tersambung/terputus, menutup tab tersambung meminta konfirmasi. Server mencatat sesi dalam peta sesi, menolak sesi ke-6 (429), dan menutup semua shell saat shutdown. Tanpa batas waktu sesi; layar penuh, bar tombol, dan ukuran font (berlaku semua tab) tetap.
- **Cek kesehatan layanan** — Panel Server (port dari variabel `PORT` atau argumen `--port`) dan situs Hosting yang berjalan diperiksa berkala lewat `http://127.0.0.1:<port>/` (timeout 3 detik; hanya loopback + port registry sendiri, tanpa URL pengguna). Badge Sehat (HTTP 2xx/3xx) / Bermasalah / Belum dicek / Mati, baris detail kode HTTP + waktu respons + terakhir dicek, tombol **Cek sekarang**, riwayat 20 cek terakhir tersimpan di `data/health.json`. Interval diatur di Pengaturan (bawaan 1 menit, bisa dimatikan; cek manual tetap bisa).
- **Notifikasi Termux** — kejadian penting (server berhenti sendiri, Watchdog menjalankan ulang/menyerah, backup otomatis dan backup server berhasil/gagal, layanan berubah bermasalah/sehat lagi) dikirim lewat `termux-notification` dengan argumen terpisah tanpa shell. Bawaan aktif tetapi diam bila Termux:API tidak terpasang (statusnya jujur di Pengaturan), kejadian yang sama maksimal 1 kali per 5 menit, kegagalan kirim dicatat ke log insiden, dan tidak pernah memblokir alur utama.
- Smoke test: 366 pemeriksaan (352 sebelumnya + 14 penjaga tab terminal/kesehatan/notifikasi/pengaturan).

### v0.19.0

Arsip, pencarian isi, dan tong sampah di Berkas:

- **Ekstrak arsip** — berkas `.zip` dan `.tar.gz`/`.tgz` punya tombol **Ekstrak**: ke folder baru bernama arsip di sampingnya, atau ke folder yang sedang dibuka. ZIP memakai pembaca yang sudah ada (anti zip-slip + plafon zip-bomb); TAR.GZ memakai parser ustar tulisan tangan + `zlib` bawaan Node (termasuk GNU longname dan header pax `path`). Nama entri absolut/`..` membuat seluruh arsip ditolak; symlink, hardlink, dan perangkat dilewati dan dilaporkan; entri yang menarget `config/auth.json` atau tong sampah juga dilewati. Plafon: arsip maksimal 200 MB, 5.000 entri, total terdekompresi 512 MB, per berkas 256 MB.
- **Kompres** — tombol **Kompres** pada berkas/folder membuat ZIP di sampingnya (tabrakan nama diberi akhiran angka) memakai penulis ZIP STORE dan pengumpul entri yang sama dengan unduh ZIP (plafon 1.000 berkas / 200 MB, yang terlewat dilaporkan). `config/auth.json` dan `data/trash/**` tidak pernah ikut ZIP unduhan, kompres, maupun backup server.
- **Pencarian isi** — mode **Isi** di kolom Cari mencari substring (tanpa peka huruf, bukan regex) di dalam berkas teks secara rekursif dari folder yang dibuka. Berkas biner, berkas di atas 512 KB, symlink, dan folder `node_modules`/`.git`/`data`/`trash` dilewati; plafon 2.000 berkas dipindai, 200 kecocokan, 20 per berkas, anggaran 10 detik — jumlah dipindai/dilewati/dibatasi dilaporkan apa adanya. Ketuk hasil membuka editor tepat di baris itu.
- **Tong Sampah** — Hapus di Berkas kini memindahkan ke `data/trash/<id>/` (payload + `meta.json`: lokasi asal, waktu hapus, ukuran), bukan menghapus permanen. Kartu Tong Sampah menyediakan **Pulihkan** (tabrakan nama diberi akhiran angka), **Hapus permanen**, dan **Kosongkan tong sampah**; isi berumur lebih dari 30 hari dibersihkan otomatis. `config/auth.json` dilindungi dari hapus lewat Berkas, dan tong sampah tidak ikut Backup Lengkap (pemulihan pun tidak menyentuhnya).
- Smoke test: 352 pemeriksaan (336 sebelumnya + 16 penjaga arsip/pencarian isi/tong sampah).

### v0.18.0

Paket pratinjau: Markdown di editor + gambar/PDF di Berkas:

- **Pratinjau Markdown** — berkas `.md`/`.markdown` memakai tombol **Pratinjau** yang sama dengan HTML; renderer tulisan tangan (zero dependency) mendukung judul, tebal/miring, kode inline dan pagar kode, tautan, gambar, daftar bersarang dasar, kutipan, garis, dan tabel dasar dari isi editor saat ini termasuk yang belum disimpan.
- **Aman secara bawaan** — HTML mentah di dalam Markdown selalu di-escape dan ditampilkan sebagai teks; URL tautan/gambar hanya mengizinkan http/https, mailto (tautan), jangkar, dan path relatif — skema seperti `javascript:` dan `data:` diblokir. Tautan atau gambar relatif mungkin tidak termuat.
- **Pratinjau gambar dan PDF** — ketuk nama atau tombol **Pratinjau** pada berkas PNG/JPG/GIF/WebP/SVG/PDF di Berkas untuk melihatnya tanpa mengunduh, lengkap dengan ukuran, dimensi gambar, tombol Unduh, dan Tutup. Edit tetap tersedia untuk SVG dan berkas teks.
- **Endpoint inline terkurung** — `GET /api/files/preview` wajib login, memakai jail yang sama, hanya jenis yang dikenal, `Content-Disposition: inline`, MIME benar, dan `nosniff`; khusus rute ini `X-Frame-Options: SAMEORIGIN` agar PDF tampil di iframe dashboard (rute lain tetap `DENY`), dan SVG diberi CSP sandbox. Gambar maksimal 10 MB, PDF maksimal 25 MB; yang lebih besar ditolak jujur dan tetap bisa diunduh.
- Smoke test: 336 pemeriksaan (328 sebelumnya + 8 penjaga pratinjau Markdown/gambar/PDF).

### v0.17.0

Pratinjau HTML langsung di editor kode:

- **Tombol Pratinjau** — hanya muncul untuk berkas `.html`/`.htm`; merender isi editor saat ini termasuk perubahan yang belum disimpan, tombol **Kode** kembali ke editor, dan **Muat ulang** merender ulang. Area pratinjau sama besar dengan permukaan kode dan mengisi sisa ruang saat layar penuh.
- **Terisolasi (sandbox)** — pratinjau dirender lewat `srcdoc` ke iframe `sandbox="allow-scripts"` saja, tanpa izin origin sama, navigasi atas, atau form; script di dalamnya tidak dapat mengakses sesi atau API KeiNode. Kembali ke tampilan kode, mengganti berkas, atau menutup editor menghentikan pratinjau.
- **Batasan jujur** — CSS/JS inline dan CDN jalan, tetapi berkas relatif seperti `style.css` atau gambar lokal tidak termuat; pakai Hosting untuk situs lengkap. Kontrol cari/ganti, bungkus baris, dan font nonaktif selama pratinjau; status simpan tetap terlihat.
- Smoke test: 328 pemeriksaan (323 sebelumnya + 5 penjaga pratinjau HTML).

### v0.16.6

Pembersihan microcopy ronde 2 dari audit teks v0.16.5:

- **Label tidak ambigu** — Jalankan ulang KeiNode, Folder Baru, Bersihkan pencarian, Buat Server, Batalkan perubahan, Masa berlaku, Batas unduhan, Jumlah baris, Unduh log, Nyalakan/Hentikan Tunnel, dan Wake Lock Termux dengan tombol Kunci/Lepas.
- **Satu istilah Pasang** — Perintah Pasang dan tombol Pasang di Panel Server menggantikan keluarga kata Instal; id dan nilai internal tidak berubah.
- **Pengulangan dipangkas** — catatan meta Mode LAN di Pengaturan dihapus, kalimat status Wake Lock disamakan, Papan Tempel dan grafik riwayat ditulis lebih manusiawi, dan paragraf editor di Bantuan dipecah menjadi tiga bagian pendek.
- **Nilai mentah diterjemahkan** — status baterai, platform/arsitektur, dan nama antarmuka jaringan ditampilkan sebagai label Indonesia; timestamp log insiden memakai format lokal, detail insiden dan tag log konsol memakai kapitalisasi konsisten.
- **Singkatan dan status dirapihkan** — minimal/maksimal, placeholder berhuruf awal besar, jadwal Aktif/Mati, Pemasangan gagal, Belum dijalankan, serta label jenis aplikasi Hanya dipantau/Dikelola KeiNode/Bisa dipasang. Katalog Filebrowser menyebut pemeriksaan checksum-nya secara terang.
- Smoke test: 323 pemeriksaan (317 sebelumnya + 6 penjaga microcopy ronde 2).

### v0.16.5

Logo resmi K-Node menggantikan logo teks:

- **Simbol K-Node** — huruf K blok dengan lubang node di sambungan kedua lengannya; wordmark Archivo 900 di-outline, NODE di kotak kuning bayangan keras. Header dan drawer memakai lockup SVG, otomatis bertukar versi gelap saat tema gelap.
- **Favicon + ikon web** — favicon SVG/ICO (K di atas kuning, tetap kelihatan di tema browser gelap), apple-touch-icon, icon 192/512, maskable, dan webmanifest (PWA) dengan theme-color kuning.
- Server kini menyajikan MIME benar untuk PNG/ICO/webmanifest.
- Smoke test: 317 pemeriksaan (314 sebelumnya + 3 penjaga logo/favicon).

### v0.16.4

Perbaikan jepitan baris alat editor layar penuh dari screenshot HP:

- **Baris alat tidak terjepit lagi** — `overflow-x:auto` pada baris alat dan `overflow:hidden` pada bilah status membuat ukuran minimum flex item jadi 0, sehingga baris Cari/Ganti–Keluar layar penuh terjepit jadi garis tipis dan bilah status hilang. Kini semua baris kontrol `flex:0 0 auto`; hanya permukaan kode yang menyerap sisa tinggi.
- Badge status simpan tidak membungkus dua baris saat layar penuh.
- Smoke test: 314 pemeriksaan (313 sebelumnya + 1 penjaga baris kontrol layar penuh).

### v0.16.3

Perbaikan layar penuh editor kode dari laporan screenshot HP:

- **Fullscreen sungguhan** — tombol Layar penuh editor kini memakai Fullscreen API (`requestFullscreen` pada kartu editor, sama seperti terminal), jadi bilah alamat browser ikut hilang. Overlay CSS hanya cadangan bila API ditolak/tidak tersedia.
- **Keadaan tersinkron** — keluar lewat gestur/tombol sistem browser menyamakan label tombol editor; label terminal tidak lagi ikut berubah saat editor yang fullscreen.
- **Toolbar padat saat layar penuh** — nama berkas memendek dengan elipsis, badge bahasa disembunyikan (tetap ada di bilah status), baris alat satu baris yang bisa digeser, bilah status satu baris; area kode menyerap seluruh sisa tinggi.
- **Animasi tidak mengurung overlay** — stagger view dan panel memakai fill `backwards` agar transform akhir tidak menetap menjadi containing block bagi overlay `position:fixed`.
- Smoke test: 313 pemeriksaan (311 sebelumnya + 2 penjaga layar penuh editor).

### v0.16.2

Polesan animasi tanpa mengubah fitur, tata letak, atau teks:

- **Sistem gerak** — token durasi (`--dur-fast/base/slow`) + easing spring ringan; semua animasi hanya transform + opacity, tanpa geser tata letak.
- **Masuk view berurutan** — view-head lalu kartu-kartu statis muncul bergantian halus, ikon view-head pop kecil; isi daftar yang di-render ulang polling tidak ikut beranimasi.
- **Navigasi hidup** — pill aktif dock bertransisi dengan ikon terangkat, sheet Lainnya naik dari bawah + backdrop memudar, item drawer masuk berurutan.
- **Panel & overlay** — editor, konsol, backup, link berbagi, picker folder, form pasang, bilah cari/ganti, galeri layar penuh, akordeon Bantuan, dan toast masuk dengan fade + naik/zoom mengendap.
- **Mikro-interaksi** — hover terangkat hanya di perangkat tetikus, chip/baris berkas bertransisi, badge memasang berdenyut halus, badge berjalan bertitik hidup.
- **Kurangi gerak dihormati** — `prefers-reduced-motion` mematikan semua animasi/transisi termasuk jeda stagger.
- Smoke test: 311 pemeriksaan (306 sebelumnya + 5 penjaga animasi baru).

### v0.16.1

Pembersihan teks antarmuka (microcopy) tanpa mengubah perilaku, tata letak, atau bentuk API:

- **Tanpa kebocoran internal** — catatan pengembang, jalur berkas repo, dan istilah implementasi dihapus dari UI; penjelasan Immich tetap jujur di Bantuan.
- **Teks lebih ringkas** — paragraf utama dipangkas menjadi satu fakta kunci + peringatan, detail tetap di Bantuan, dan deskripsi view/drawer dibuat paralel.
- **Satu glosarium** — berkas, server, Masuk/Keluar, nama pengguna, ketuk, halaman, Hapus aplikasi, unggah/unduh, dan Link dipakai konsisten; label Start/Stop/Restart dipertahankan.
- **Status dan error manusiawi** — Aktif/Mati, jadwal backup Mati/Harian/Mingguan, waktu aktif detik/menit/jam, serta pesan validasi/backup/installer dalam bahasa Indonesia biasa.
- Smoke test: 306 pemeriksaan (298 sebelumnya + 8 penjaga microcopy baru).

### v0.16.0

Editor teks di Berkas naik kelas menjadi **editor kode** sungguhan — tetap zero dependency, tokenizer tulisan tangan, dan semua akses berkas tetap terkurung jail:

- **Permukaan kode** — kartu editor kini tepat sesudah daftar berkas (sebelum Link Berbagi), membuka + menggulir ke tampilan saat nama berkas/Edit diketuk. Nomor baris (gutter sticky), lapisan sorotan di belakang textarea transparan dengan metrik font identik dan satu kontainer scroll, jadi gutter/sorotan/kursor tidak pernah lepas sinkron — termasuk saat **Bungkus baris** aktif. Tinggi ±60dvh, **Layar penuh** overlay CSS, ukuran font A−/A+, bilah status (baris/kolom, total baris + karakter, bahasa, status simpan, font, bungkus).
- **Sorotan sintaks** — deteksi bahasa dari nama/ekstensi: JavaScript/TypeScript, JSON, HTML (tag/atribut), CSS (selektor/properti), Python, Bash, YAML, Markdown, env, teks biasa. Komentar, string, kata kunci, dan angka disorot; seluruh isi berkas di-escape sebelum dirender (tidak bisa menyuntikkan markup). Berkas sangat besar (>200KB atau >6000 baris) ditampilkan polos dengan catatan jujur di bilah status agar tetap responsif; batas editor tetap 512KB.
- **Perilaku edit** — Tab menyisipkan 2 spasi, Shift+Tab menggeser keluar, Enter menjaga indentasi (ekstra sesudah `{[(` atau `:` di Python/YAML), kurung/kutip tertutup otomatis dengan type-over dan Backspace menghapus pasangan kosong, `Ctrl/Cmd+S` simpan, `Ctrl/Cmd+F` cari/ganti.
- **Cari/Ganti** — sebelumnya/berikutnya, hitungan "n dari m", peka huruf (Aa), Ganti satu, Ganti Semua; hasil dipilih dan digulir ke tampilan.
- **Status kotor + keselamatan** — indikator Belum disimpan/Tersimpan, konfirmasi sebelum menutup/membuka berkas lain/Berkas Baru saat kotor, penjaga `beforeunload`. Tombol **Berkas Baru** membuat berkas kosong secara eksklusif (`POST /api/files/create`, mode `wx`): nama yang sudah ada ditolak 409 dan tidak pernah ditimpa. Baca berkas kini menyertakan `size` + `mtimeMs`; simpan mengirim `expectedMtimeMs` dan ditolak **409 konflik** bila berkas berubah di disk sejak dibuka — teks editor tidak dibuang, pengguna diarahkan menyalin lalu membuka ulang.
- Smoke test: 298 pemeriksaan (285 sebelumnya + 13 baru: create eksklusif/bersarang, create kedua 409 + isi utuh, read size/mtimeMs, write mtime cocok, konflik 409 + isi tidak tertimpa, struktur kartu/toolbar/cari-ganti/status, tokenizer + deteksi bahasa, status kotor/konflik, pintasan/perilaku edit, CSS gutter/sorotan/layar penuh, dokumentasi Bantuan).

### v0.15.1

Ronde konsistensi desain dari audit 390×844 + 360×800 — tidak ada fitur server baru dan tidak ada fitur yang dihapus; identitas neobrutalism, terminal 68dvh, dan zero dependency dipertahankan:

- **Header satu baris (44px)** — hanya hamburger + logo + Bantuan + tema. Duplikat Log/Pengaturan/nama pengguna/Keluar di header dicabut; Log & Pengaturan tetap di sheet Lainnya + drawer, nama pengguna + versi + Keluar kini di footer drawer.
- **View header standar untuk 10 view** — pola ikon + judul + deskripsi satu baris yang sama di Dashboard, Berkas, Terminal, Panel Server, Hosting, Aplikasi, Tunnel, Log, Pengaturan, dan Bantuan. Tombol **Muat Ulang Status** pindah ke slot aksi header Aplikasi (tidak lagi melayang di luar kartu); judul kartu pertama yang duplikat dirapihkan, peringatan Tunnel tetap tampil.
- **Target sentuh 44px + token tipografi** — semua varian `.btn` (button/tautan/label), `.btn.small`, tombol terminal, toggle Bantuan terminal, chip, aksi berkas, dan field/select minimum 44px; dock lima pill kini sama lebar (`flex:1 1 0`) dengan label **Panel Server** utuh. Skala tipe eksplisit (`--fs-body`, `--fs-muted`, `--fs-label`, `--fs-field`, `--fs-btn`, `--fs-h3`, `--fs-h4`, `--fs-view-title`, dst.) dipakai konsisten; `h4` memakai Archivo seperti heading lain dan margin heading dinormalkan.
- **Semantik warna tetap** — kuning = aksi utama/berjalan, pink = aktif/terpilih saja, merah = destruktif/error (`.btn.danger`), netral = sekunder/Stop/tutup, abu = berhenti/tidak aktif, biru = informasi. Diterapkan ke tombol Konsol/Folder/Restore/Stop/Hapus/Bersihkan/Restart, chip aktif, meter normal, toast error, badge, dan bayangan kotak peringatan. Badge Autostart/Watchdog/batas RAM tidak lagi semuanya kuning; status Tunnel berhenti kini abu dengan label Indonesia.
- **Bahasa + ikon satu glosarium** — Files→**Berkas**, Apps→**Aplikasi**, Quick Actions→**Aksi Cepat**, Download→**Unduh**, Upload→**Unggah**, Refresh Status→**Muat Ulang Status**, Logout→**Keluar**, Path→**Lokasi**, Up→**Naik**, File Manager→**Pengelola Berkas**; istilah teknis Start/Stop/Backup/Restore/Terminal/Hosting/Tunnel/Autostart/Watchdog dipertahankan. Label status konsisten Indonesia (Berjalan/Berhenti/Belum terpasang/Gagal) tanpa mengubah nilai status internal. Satu ikon per konsep: Panel Server `server`, Hosting `globe`, Tunnel `wifi` di dock/sheet/drawer/view header/Bantuan.
- **Perbaikan komponen** — duplikat `id="backupList"` diperbaiki (daftar Backup Otomatis Pengaturan kini `autoBackupList`, jadi tidak lagi bisa stuck “Memuat…”); tautan situs resmi aplikasi ditata konsisten (bukan URL biru mentah); spasi dinormalkan ke token 4/8/12/16/24; keadaan kosong picker folder/galeri/backup Pengaturan memakai pola yang sama; fokus keyboard + `prefers-reduced-motion` dipertahankan.
- Smoke test: 285 pemeriksaan (279 sebelumnya dengan 2 cek string yang memang berubah — target tombol kecil 44px dan label dock Panel Server — + 6 cek baru: struktur header satu baris, view header 10 view, keunikan id + `autoBackupList`, target sentuh/tipografi/dock, semantik warna tanpa tombol pink, glosarium bahasa/ikon/status).

### v0.15.0

Ronde polesan atas permintaan pemilik ("tinggal di-upgrade dan dikembangkan terus, dirapihkan, tambahkan tombol help, optimalkan navbar") — tidak ada fitur server baru; yang berubah adalah navigasi, bantuan di dalam app, konsistensi visual, dan tampang README. Tetap zero dependency:

- **View Bantuan baru** — tombol bantuan (ikon `circle-question`) kini menetap di header dan terlihat dari semua view, membuka view **Bantuan**: akordeon per bagian berisi **Mulai Cepat** (5 langkah), panduan per fitur (Dashboard, File Manager + link berbagi, Panel Server — picker folder, builder perintah + deteksi package.json, Perintah Instal, konsol, backup/restore server, env, batas RAM lunak —, Hosting, Apps + catatan jujur status installernya, Terminal, Backup & Restore utama, Jadwal Tugas, Tunnel & Mode LAN + peringatan keamanannya, Log, Pengaturan), **Pemecahan Masalah** (login terkunci — kunci 30 detik berlipat sampai maks 15 menit; konsol adopsi 409 → restart server; proses berhenti sesudah KeiNode restart → Autostart; tunnel tidak tersambung; watchdog menyerah; **lupa password** — tidak ada reset dari UI, pemulihan jujurnya adalah menghapus `config/auth.json` dari Termux lalu setup ulang, persis perilaku `lib/auth.js` saat file itu tidak ada), dan **Tentang** (versi dirender dari `/api/system/info`, lisensi MIT, tautan repo). Ada kolom **pencarian** yang menyaring bagian secara klien dan membuka yang cocok. Ikon FA baru dibenamkan lokal: `circle-question`, `bars`, `ellipsis`, `chevron-down` (path resmi FA Free 6.5.2).
- **Navbar/dock dioptimalkan** — dock melayang dipangkas dari 7 pill menjadi **5 pill**: **Dashboard, Files, Terminal, Server** (label pill Processes diganti "Server", mengikuti judul Panel Server) + **Lainnya**. View sekunder (**Apps, Hosting, Tunnel, Log, Pengaturan, Bantuan**) pindah ke **sheet bawah "Lainnya"** (grid ikon+label 3 kolom; tutup lewat ketuk backdrop / pilih item / Esc). Alasan komposisi: keempat view utama adalah yang dipakai harian (status, file, shell, panel server); Apps/Hosting/Tunnel adalah alur penyiapan berkala, dan Log/Pengaturan memang sejak lama sekunder dari header. Dengan 5 pill, label di layar ≤480px kembali lega (10px, tanpa clipping — sebelumnya 7 pill dipaksa 8.5px). Target sentuh pill ≥44px, `env(safe-area-inset-bottom)` tetap dihormati.
- **Drawer hamburger** — tombol hamburger (ikon `bars`) di kiri header, di samping logo, membuka **drawer navigasi lengkap** dari kiri: **semua 10 view** sebagai daftar menu (ikon + label + deskripsi satu baris), view aktif disorot pink, footer memuat versi KeiNode (dari `/api/system/info`) + tombol Logout yang memakai wiring logout yang sudah ada. Drawer menutup lewat backdrop, tombol ×, Esc, usap ke kiri, atau memilih item. Navigasi kini **terpusat di `showView()`** — ia menyinkronkan status aktif di dock, sheet, dan drawer sekaligus, jadi jalur mana pun (termasuk lompatan Kelola File dari Hosting) konsisten; tidak ada view yang hilang dan semua `id` view tetap sama.
- **Perapihan visual** — grid aksi kartu kini **seragam lintas Panel Server & Apps** mengikuti pola Hosting: `.act-main` (aksi utama 2 kolom), `.act-sub` (lanjutan 2 kolom), `.act-full` (satu tombol selebar kartu) — kartu server tidak lagi satu baris flex berisi 10 tombol yang membungkus tak menentu. Kartu di dalam `.grid` (Apps/Hosting) tidak lagi margin dobel (gap grid + margin kartu). Tombol ikon header naik ke target sentuh min 44×44px. Teks keadaan kosong diseragamkan pola "Belum ada … + satu baris petunjuk" (katalog Apps, daftar backup server).
- **README di-restyle** — tampang profesional modern: emoji di judul seksi & tabel fitur dihapus, baris badge tech-stack (Node.js, JavaScript, Termux, Android, Font Awesome), diagram arsitektur **Mermaid**, callout GitHub (`[!NOTE]`/`[!TIP]`/`[!WARNING]`) untuk catatan keamanan & tunnel/LAN, divider antar seksi, dan footer. Seluruh isi faktual, changelog lama, dan roadmap dipertahankan.
- Smoke test: 279 pemeriksaan (269 lama tetap hijau + 10 baru: markup tombol bantuan/view Bantuan/FAQ auth.json, komposisi dock 5 pill + isi sheet, markup drawer + jangkauan 10 view, wiring navigasi terpusat di app.js, grid aksi seragam + CSS drawer/sheet/bantuan, target sentuh 44px). Tidak ada cek lama yang diubah — cek dock lama hanya menegaskan keberadaan `floatingNav`, yang tetap ada.

### v0.14.0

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

### v0.13.0

Tab Processes naik kelas menjadi **Panel Server** ala Pterodactyl — server kini dipantau dan dikendalikan seperti panel hosting, tetap zero dependency:

- **Statistik live per server** — `describe()`/API proses kini menyertakan `stats {cpuPercent, memMB, uptimeSec}` untuk proses yang jalan, dihitung untuk **seluruh grup proses** (child detached = group leader) dari `/proc/<pid>/stat` (utime+stime) + `/proc/<pid>/status` (VmRSS). CPU% adalah delta jiffies antar pemanggilan: sampel pertama selalu `null` (UI menampilkan "—"), dan kegagalan membaca `/proc` menghasilkan field null — tidak pernah angka karangan. Kartu server menampilkan bar CPU + RAM + uptime yang disegarkan polling ringan tiap 3 detik (hanya baris statistik yang diperbarui, tanpa render ulang kartu).
- **Konsol beneran** — spawn kini eksplisit memakai stdin **pipe**; panel log menjadi konsol: log live (polling 2 detik) + baris perintah yang menulis ke stdin proses lewat `POST /api/processes/:name/console`. Perintah yang dikirim dicatat ke log dengan awalan `> `. Proses **adopsi** (warisan sesi sebelumnya, tanpa ChildProcess) jujur tidak bisa menerima input: API menjawab **409** dan UI menonaktifkan baris perintahnya dengan penjelasan + arahan restart.
- **Template "egg"** — `GET /api/processes/templates`: Node.js App, Python App, Bash Script, Situs Statis (command `null` — wizard mengarahkan ke tab Hosting), dan Kustom. Wizard **Buat Server** memakai chip template untuk mengisi awal command.
- **Backup per server** — `POST /api/processes/:name/backup` mengunduh ZIP (penulis STORE yang sama dengan unduh ZIP Files, plafon 1000 entri/200MB, yang dilewati dilaporkan lewat header `X-Zip-Skipped`) berisi folder cwd server. cwd wajib ter-resolve **di dalam jail file manager** — di luar itu ditolak 400.
- **Batas RAM lunak (soft limit)** — definisi proses menerima `memLimitMB` (0 = mati) + `limitAction` (`none`/`restart`). Sampler 10 detik menjumlah RSS grup; pelampauan dicatat sebagai insiden `mem-limit` dan, bila aksinya `restart`, proses di-restart maks 1x per 5 menit. **Jujur:** Android tidak punya cgroups — ini pemantauan + reaksi, bukan penegakan kernel; UI melabelinya persis begitu ("Batas RAM lunak").
- Smoke test: 234 pemeriksaan (220 lama + 14 baru: shape template, statistik dua sampel, roundtrip konsol echo, konsol ke proses berhenti/hantu, backup ZIP terverifikasi pembaca ZIP + penolakan cwd luar jail, penolakan memLimitMB negatif, unit keputusan batas RAM).

### v0.12.2

Perbaikan isolasi tes Hosting — **tidak ada perubahan perilaku produk**. Di HP pemilik suite turun ke 203/207: keempat kegagalannya di cek Hosting, karena server tes mengambil port alokasi otomatis 8100 yang di HP itu sedang dipakai situs asli pemilik ("mycheck", dilayani instans produksi) — jawaban HTTP yang dinilai datang dari server asing itu, bukan fixture. Kode produk & allocator terbukti benar; tesnya yang tidak terisolasi dari data pemakaian asli. Sekarang:

- **Kondisi HP direproduksi di suite** — di awal blok Hosting, snapshot store diambil, lalu situs dummy "pemilik" ditanam lewat API di port 8100 dan listener-nya dinyalakan; blok itu menegaskan port 8100 diduduki **server asing ber konten non-fixture** (di HP: instans produksinya sendiri), persis keadaan yang menggagalkan run di sana.
- **Cek HTTP pindah ke port kustom khusus** — situs uji memakai port bebas hasil probing di rentang 18900–18919 (ditegaskan bebas sebelum start), dan index fixture memuat **marker acak unik per run**; cek GET/CSS/HEAD menegaskan isi fixture persis (termasuk Content-Length == ukuran fixture), jadi server asing tidak bisa menghasilkan lulus palsu. Cek port-tutup memakai port uji itu sendiri, dan listener dummy ditegaskan tetap hidup sesudahnya.
- **Alokasi otomatis tanpa asumsi nilai** — hanya ditegaskan: port di rentang 8100–8199, unik terhadap semua situs di store, dan tidak menabrak situs lama/dummy.
- **Cleanup terisolasi** — blok Hosting & blok v0.12.1 hanya menghapus situs buatannya sendiri (berdasarkan id) dan di akhir menegaskan store kembali **persis** seperti snapshot awal blok; dummy dibersihkan terakhir.
- Smoke test: 220 pemeriksaan (207 sebelumnya; blok Hosting ditulis ulang + cek isolasi baru).

### v0.12.1

Hosting dirapikan + dikembangkan atas masukan pemilik (v0.12.0 phone-approved, situs jalan di port 8100):

- **Kartu situs rapi** — blok URL (Lokal & LAN) kini kompak: satu baris label + URL monospace, lalu grid 2 kolom **[Buka] [Salin]** tepat di bawahnya (sebelumnya tombol Salin jatuh yatim ke baris sendiri). Aksi kartu jadi grid seragam pola kontrol terminal: **[Start] [Stop]**, **[Autostart] [Hapus]**, **[Log] [Kelola File]** — lebar & tinggi konsisten, state disabled tetap jujur.
- **Tombol Log & Kelola File** — Log melompat ke tab Processes dan membuka log proses `hosting-<id>` (mekanisme `openProcessLog` yang sama dengan kartu proses); Kelola File melompat ke tab Files langsung di folder root situs.
- **Port kustom (opsional)** — formulir Situs Baru menerima port pilihan pemilik: bilangan bulat 1024–65535, bukan port cadangan layanan KeiNode (8080 KeiNode, 8081 Nextcloud, 8082 Filebrowser, 8384 Syncthing, 20128 9Router), tidak dipakai situs lain / proses terdaftar — selain itu ditolak 400 dengan pesan jelas. Kosong = otomatis seperti sebelumnya.
- **Dock 7 item lebih lega** — label dock di layar ≤480px diperkecil (9px → 8.5px) supaya label seperti "Processes"/"Hosting" tidak menyentuh tepi pill aktif; terverifikasi headless 390px tanpa overflow.
- Smoke test: 203 pemeriksaan (195 lama + 8 baru: port kustom & konflik/cadangan/tidak valid, port otomatis tetap default, markup grid URL/aksi + input port, wiring Log/Kelola File).

### v0.12.0

Fitur baru: **Hosting — cPanel mini untuk situs statis** (tab baru di dock). Pemilik membuat situs dari folder mana pun di file manager; tiap situs dilayani server statisnya sendiri di port-nya sendiri dan dikelola seperti cPanel (buat / start / stop / buka / hapus).

- **Server statis mandiri** (`lib/site-server.js`) — proses terpisah per situs (dijalankan registry proses sebagai `hosting-<id>`): hanya GET & HEAD (selain itu 405), folder melayani `index.html`-nya (tanpa daftar isi folder), file hilang 404. Jail ketat: root di-realpath sekali saat start, lalu tiap request divalidasi `resolveSafe()` dari `lib/files.js` — disiplin yang sama persis dengan file manager; `..`, path terenkode, dan symlink kabur semuanya 404. MIME untuk tipe web umum, `Cache-Control: no-cache` untuk HTML dan 1 jam untuk aset, satu baris log per request (tertangkap log proses), SIGTERM ditangani rapi. **Hanya situs statis** — PHP/server-side di luar cakupan dan label UI mengatakannya apa adanya.
- **Manajer situs** (`lib/sites.js`, store `data/sites.json`, penulisan atomik) — validasi: nama wajib & unik (case-insensitive), folder harus ada + berupa folder + di dalam jail. Port dialokasikan otomatis dari rentang **8100–8199** (pertama yang bebas; ikut memeriksa port yang muncul di command proses terdaftar). Host listen mengikuti Mode LAN saat situs di-start (definisi proses diselaraskan tiap start). Toggle **Autostart** per situs tersimpan di store dan disinkronkan ke flag autostart prosesnya. Hapus situs: proses dihentikan dulu (await) lalu dicabut dari registry — **folder & isi situs tidak ikut terhapus**.
- **API** (di balik login + gerbang Origin yang sama): `GET/POST /api/sites`, `POST /api/sites/:id/start|stop`, `PUT /api/sites/:id` (autostart), `DELETE /api/sites/:id`. Status situs menggabungkan state proses (berjalan/berhenti + pid) dan URL efektif (lokal, plus LAN bila Mode LAN benar-benar aktif).
- **UI** — tab **Hosting** di dock (kini 7 tab; ukuran dock diperkecil di layar sempit supaya muat 390px): formulir Situs Baru (nama + folder dengan datalist bantuan, port otomatis), kartu situs bergaya cPanel (badge status, folder, port, URL lokal/LAN dengan tombol Buka + Salin, Start/Stop, toggle Autostart, Hapus dengan konfirmasi yang menegaskan folder tidak ikut terhapus), keadaan kosong dengan arahan. Semua umpan balik lewat toast.
- Smoke test: 195 pemeriksaan (171 lama + 24 baru: API situs tanpa login 401; CRUD situs (buat/duplikat/di luar jail/berupa file/tidak ada), port unik dua situs; server statis langsung (index, MIME + cache aset, traversal terenkode 404, symlink kabur 404, file hilang 404, POST 405, HEAD); autostart persisten + sinkron ke proses; stop menutup port; hapus mencabut proses tapi folder tetap utuh; daftar kosong sesudah cleanup).

### v0.11.4

Hardening ronde 2: lima sisa temuan audit susulan v0.11.3 (`docs/audit-v0.11.3.md`) dibereskan — N1, N2, N3, dan temuan lama #6 + #7. Tidak ada fitur baru yang menghadap pengguna.

- **Proses yatim saat server berhenti/restart (N1, SEDANG)** — dua lapis. (a) *Shutdown rapi:* handler SIGTERM/SIGINT dan rute Restart Server kini memakai rutin yang sama — hentikan SEMUA proses managed lewat `stop()` yang ada, dibatasi total ~6 detik (`Promise.race`) supaya shutdown tidak menggantung; pada restart, proses pengganti di-spawn **sesudah** proses managed berhenti. (b) *Rekonsiliasi boot:* pid proses yang jalan kini dicatat di registry (`lastPid` di `data/processes.json`, dibersihkan saat proses exit). Saat modul proses dibuat, tiap `lastPid` diperiksa: pid mati → catatan dibersihkan; pid hidup + argv di `/proc/<pid>/cmdline` cocok dengan command registry → proses **diadopsi** sebagai running (terlacak lagi, bisa di-stop, ditandai `adopted` di API; log sesi lamanya memang tidak bisa diambil dan dikatakan apa adanya); pid hidup tapi identitas beda (pid dipakai ulang proses lain) → **tidak disentuh**, catatan saja dibersihkan. Di platform tanpa `/proc`, adopsi jatuh ke pemeriksaan keberadaan pid saja. Autostart melewati proses adopsi (sudah `running`) — tidak ada lagi spawn ganda berebut port.
- **Security header (temuan lama #6)** — semua respons server kini membawa `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, dan `Referrer-Policy: no-referrer` (dipasang sekali di awal handler, jadi ikut di API, file statis, unduhan, dan halaman error). **CSP sengaja ditunda**: xterm.js memakai inline style dan CSP ketat berisiko merusak terminal — keputusan sadar, dicatat di komentar kode.
- **Cek Origin (temuan lama #7)** — lapisan defense-in-depth anti-CSRF di atas SameSite=Lax: semua permintaan `/api/*` yang mengubah state (POST/PUT/DELETE, termasuk setup/login/logout) dan upgrade WebSocket terminal kini memeriksa header `Origin` bila ada — host (host:port) harus sama persis dengan header `Host`, selain itu ditolak 403. Permintaan **tanpa** Origin (curl, klien native) tetap lolos; ini lapisan khusus browser, bukan pengganti autentikasi.
- **Race uninstall (N3, RENDAH)** — `uninstall()` di `lib/installer.js` kini async dan **menunggu `stop()` selesai sebelum folder app dihapus**, untuk semua app installable (sebelumnya hanya Nextcloud yang punya mitigasi khusus, dan itu pun sesudah stop fire-and-forget). Rantai route server → `apps.uninstallApp` → installer kini async ujung ke ujung.
- **Bucket lockout lewat tunnel (N2, RENDAH)** — kunci rate-limit login kini dihitung `clientKey()` di server.js: peer loopback (posisi cloudflared) + header `X-Forwarded-For` → kunci memakai entri **pertama** XFF, jadi tiap pengunjung tunnel punya bucket sendiri dan tidak bisa mengunci pemilik; peer non-loopback mengabaikan XFF sepenuhnya (dari LAN header itu bisa dipalsukan), dan loopback tanpa XFF tidak berubah.
- Smoke test: 171 pemeriksaan (153 lama + 18 baru: header keamanan di API + statis, gerbang Origin HTTP (403 / lolos / tanpa Origin) + upgrade WS (403 / 101), rekonsiliasi boot (adopsi / pid mati / pid dipakai-ulang / stop hasil adopsi), urutan uninstall-menunggu-stop dengan processes palsu, shutdown SIGTERM instans kedua membunuh proses managed-nya, dan pemisahan bucket lockout per XFF — ditaruh paling akhir suite seperti cek lockout sebelumnya).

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
- **Ukuran font terminal** — tombol A− / A+ dan cubit dua jari (rentang 5–20), tersimpan di `localStorage` `keinode-term-font`, berlaku antar sesi browser.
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
- **Pencarian file** — `GET /api/files/search?q=&path=`: jalan rekursif di dalam jail dari folder yang diberikan (default root), cocok substring nama (case-insensitive), kedalaman maks 6, hasil maks 200, melewati `node_modules`/`.git` dan symlink yang keluar jail. UI Files: kolom cari di atas daftar; hasil tampil seperti baris file biasa (klik folder = navigasi, file = editor/download), tombol "hasil pencarian" untuk kembali.
- **Download ZIP** — `lib/zip.js` baru: penulis ZIP metode STORE yang ditulis dari nol (CRC32 tabel sendiri; local header + central directory + EOCD standar — terbaca `unzip`/Info-ZIP/Python `zipfile`). `GET /api/files/zip?path=`: file tunggal jadi zip berisi file itu; folder jadi zip berisi isinya (folder itu sendiri sebagai entri akar). Batas: maks 1000 entri & total 200MB; symlink kabur dari jail dan file tak terbaca dilewati dan dilaporkan lewat header `X-Zip-Skipped`. UI: tombol ZIP di baris folder + tombol "ZIP folder ini" di bar path. Catatan jujur: metode STORE = **tanpa kompresi**, ukuran arsip ≈ ukuran asli.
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

</details>

---

## Fitur

| Area | Yang bisa dilakukan |
|---|---|
| **Dashboard** | CPU / RAM / disk / baterai / jaringan / info perangkat, grafik riwayat 1 jam terakhir (sparkline; sampel disimpan 24 jam), Aksi Cepat (Jalankan ulang KeiNode, Wake Lock, Mode LAN), Papan Tempel catatan |
| **Pengelola Berkas** | Jelajah, **editor kode** (nomor baris, sorotan sintaks JS/TS/JSON/HTML/CSS/Python/Bash/YAML/Markdown/env, cari/ganti, bungkus baris, font, layar penuh, **pratinjau HTML terisolasi + Markdown aman**, **pratinjau gambar/PDF**, berkas baru eksklusif, deteksi konflik simpan), unggah multi-berkas + progress, pencarian nama + **isi berkas**, **ekstrak ZIP/TAR.GZ + kompres ZIP**, **tong sampah** (pulihkan/hapus permanen, bersih otomatis 30 hari), unduh ZIP, galeri foto, **Git mini** (status/Fetch/Pull fast-forward) — semuanya **terkurung (jailed)** anti `../` & symlink escape |
| **Terminal** | xterm.js sungguhan (PTY + resize asli), bar tombol mobile (Esc/Tab/Ctrl sticky/panah/simbol), Layar penuh, zoom font, Salin/Tempel, sesi tanpa batas waktu |
| **Panel Server** | Panel ala Pterodactyl: register/start/stop/restart (SIGTERM → SIGKILL grup), **statistik live CPU/RAM per server** + sparkline riwayat ±10 menit, **konsol** (log live + kirim perintah ke stdin, kosongkan/unduh log), **backup tersimpan per server + pemulihan** (retensi 5, cadangan sebelum pemulihan), **Edit Server**, **variabel lingkungan per server** (nilai tidak pernah ditampilkan API), **Perintah Pasang** sekali-jalan per server, **pemilih folder kerja** + **builder perintah** (saran preset + saran dari package.json/folder), pemakaian penyimpanan per server, **Buat dari Git** (clone https dangkal + saran perintah) dan **template starter** (Node/Python/Go/statis), template (Node/Python/Bash), **batas RAM lunak** (pantau + insiden/restart — bukan cgroups), autostart, **watchdog** (backoff + catatan insiden), Jadwal Tugas (harian/interval) |
| **Aplikasi** | **Runtime** Node.js/PHP/Python/Go (deteksi versi + pasang/perbarui lewat paket Termux, log langsung; satu versi per runtime) · **Database** MariaDB/PostgreSQL (pasang + siapkan data + Start/Stop loopback, buat/hapus database + pengguna berpassword sekali-tampil + URL koneksi) dan SQLite (daftar/buat berkas + tabel) · 9Router *hanya dipantau* · Server Berkas (Python) *dikelola KeiNode* · **Filebrowser** sekali ketuk (unduhan diverifikasi checksum) · **Syncthing** sekali ketuk (paket Termux) · **Nextcloud** pemasangan terpandu 3 tahap (unduhan diverifikasi checksum) |
| **Hosting** | cPanel mini situs statis: buat situs dari folder di dalam folder utama Berkas (di luar `config/`/`data/`/`.ssh`), tiap situs server sendiri di port 8100–8199 (otomatis), Start/Stop/Autostart/Hapus ala cPanel — folder tidak ikut terhapus saat situs dihapus |
| **Tunnel** | Cloudflare Tunnel **manual** (tidak pernah menyala sendiri): Quick Tunnel URL acak per sesi, **mode token** hostname sendiri, **rute hostname publik** (ingress + DNS via API terbatas, port database/panel diblokir, tes rute lokal+publik), **reverse proxy hostname lokal** satu port (bind loopback bawaan, LAN opt-in), log live tersensor token |
| **Backup dan Pemulihan** | Backup ZIP lengkap (config + data + dump SQL database yang berjalan) sekali ketuk, pemulihan dengan cadangan sebelumnya (dump diimpor manual), jadwal otomatis harian/mingguan (retensi 7) |
| **Link Berbagi** | Link publik per berkas `/s/<token>` dengan masa berlaku & batas unduh, bisa dicabut kapan pun, kegagalan selalu 404 generik |
| **Keamanan** | **Sesi Aktif** (daftar perangkat masuk + cabut per sesi/semuanya, maksimal 10) dan **verifikasi dua langkah TOTP** opsional (secret tampil sekali, anti-replay, kode salah ikut penguncian masuk) |
| **UI** | Neobrutalism (krem, border tinta, bayangan keras, kuning #FFC900 + pink #FF90E8), dock melayang ala iOS (5 pill + sheet Lainnya + drawer hamburger), view Bantuan bawaan, mode gelap, ikon Font Awesome lokal — **tanpa CDN, tetap jalan offline** |

> [!NOTE]
> **Batasan jujur terminal:** shell diutamakan berjalan di PTY (perintah `script`); tanpa itu fallback pipe non-PTY (aplikasi full-screen tidak dijamin tampil benar dan resize tidak berpengaruh). Shell web sengaja bersih (`bash --norc`) — konfigurasi shell pribadi pemilik tidak dimuat dan tidak diubah. Terminal memberi akses shell penuh ke siapa pun yang masuk; jangan buka KeiNode ke jaringan yang tidak dipercaya.

---

## Model Keamanan

- **Akun pertama:** saat pertama jalan belum ada akun. Pemilik membuat nama pengguna dan password (minimal 8 karakter).
- Password hanya disimpan sebagai **hash scrypt + salt** di `config/auth.json` (mode `0600`, masuk `.gitignore`). Password asli tidak pernah disimpan.
- Masuk menghasilkan token sesi acak yang dikirim sebagai cookie **HttpOnly**. Sesi **kedaluwarsa di server sesudah 7 hari** (v0.11.1), dan menjalankan ulang KeiNode selalu memutuskan semua sesi.
- **Sesi aktif** (v0.21.0) dapat dilihat dan dicabut per perangkat dari Pengaturan; daftar hanya menampilkan hash token. Maksimal 10 sesi — yang tertua dicabut otomatis.
- **Verifikasi dua langkah TOTP** (v0.21.0, opsional): secret hanya tampil sekali saat penyiapan dan tersimpan di `config/auth.json` yang sama (mode `0600`); API tidak pernah mengembalikannya lagi. Kode yang sudah dipakai ditolak, kode salah ikut penguncian percobaan masuk, dan tidak ada kode cadangan — pemulihan kehilangan autentikator adalah menghapus `config/auth.json` lalu membuat akun baru.
- Percobaan masuk dibatasi (v0.11.1): 5 kegagalan berurutan per IP dan nama pengguna mengunci percobaan berikutnya (30 detik, berlipat sampai maks 15 menit, respons 429). Verifikasi password selalu menjalankan scrypt — termasuk untuk nama pengguna yang tidak dikenal (hash dummy) — dan berjalan async agar tidak membekukan server.
- Secara bawaan KeiNode hanya mendengarkan di **127.0.0.1**. Membukanya ke jaringan adalah keputusan sadar pemilik.
- **Pengecualian tunnel:** fitur Cloudflare Tunnel memang membuka akses dari internet, tapi sifatnya manual penuh — tidak menyala otomatis, hanya menyala bila pemilik menekan Nyalakan Tunnel, dan tunnel mati bersama server. Quick Tunnel URL-nya acak per sesi; mode token (v0.24.0) memakai hostname domain pemilik lewat rute. Selama tunnel menyala, satu-satunya pelindung layanan yang dirutekan adalah autentikasi layanan itu sendiri — password kuat wajib.
- **Token tunnel/API** (v0.24.0) tersimpan di `config/tunnel.json` (mode `0600`), tidak pernah dikembalikan API atau ditulis ke log (log disensor), dan token konektor diteruskan ke cloudflared lewat environment, bukan argv. Berkasnya dilindungi dari Berkas/ZIP/ekstraksi seperti `auth.json`; Backup Lengkap tetap memuatnya. Rute publik memblokir port database, panel KeiNode, dan reverse proxy lokal.
- **Reverse proxy lokal** (v0.24.0) hanya mendengarkan 127.0.0.1 secara bawaan; mode LAN membukanya ke WiFi yang sama atas pilihan sadar pemilik. Hostname tidak dikenal tidak membocorkan daftar pemetaan.
- **SSH server** (v0.25.0) mendengarkan semua antarmuka pada port-nya — perangkat lain di jaringan yang sama dapat mencoba masuk. Gunakan autentikasi kunci; kunci privat tidak pernah dibaca atau ditampilkan panel, dan `authorized_keys` ditulis mode `0600`.
- **Diagnostik** (v0.25.0) menyensor password/token/secret/cookie secara berlapis sebelum bundel dibuat, tetapi tetap perlakukan hasilnya sebagai data pribadi perangkatmu.

> [!WARNING]
> Tunnel dan Mode LAN sama-sama memperluas jangkauan KeiNode. Tunnel membuka halaman masuk ke internet; Mode LAN membukanya ke semua perangkat di WiFi yang sama. Keduanya manual dan tidak pernah menyala sendiri — nyalakan hanya selama dibutuhkan, dan matikan lagi sesudahnya.
- Pengelola Berkas memakai pengecekan `realpath`: serangan `../` dan symlink yang menunjuk keluar folder utama ditolak.
- Server yang didaftarkan dijalankan tanpa shell — perintah harus berupa daftar teks JSON `["node", "app.js"]`, bukan string shell.

---

## Pasang di Termux

```bash
pkg install -y git nodejs
git clone https://github.com/keika-sy/keinode.git keinode
cd keinode
chmod +x install.sh start.sh keinode
./install.sh
./start.sh
```

Lalu buka `http://127.0.0.1:8080` di browser HP, dan buat akun pertama.

Menjalankan di latar belakang:

```bash
./keinode start    # background + pidfile
./keinode status
./keinode logs
./keinode stop
```

> [!TIP]
> Sesudah `./keinode start`, pastikan server benar-benar hidup dengan `./keinode status`, dan pakai `./keinode logs` untuk melihat log server tanpa membuka halaman KeiNode.

### Autostart setelah reboot (Termux:Boot)

Agar KeiNode (dan proses-proses bertanda autostart) menyala sendiri setelah HP reboot:

1. Pasang aplikasi **Termux:Boot** dari sumber yang sama dengan aplikasi Termux kamu (F-Droid / GitHub Termux), lalu buka app itu minimal satu kali.
2. Salin skrip boot yang disediakan repo ini:

   ```bash
   mkdir -p ~/.termux/boot
   cp boot/keinode-boot.sh ~/.termux/boot/
   chmod +x ~/.termux/boot/keinode-boot.sh
   ```

   `install.sh` melakukan langkah ini otomatis bila folder `~/.termux/boot` sudah ada atau aplikasi Termux:Boot terdeteksi.
3. Reboot HP untuk membuktikan.

Skrip boot menunggu jaringan sebentar, mengambil wake-lock (bila `termux-wake-lock` tersedia), lalu menjalankan `./keinode start` di `$HOME/keinode` (ubah variabel `KEINODE_DIR` di skrip bila proyek kamu di tempat lain). Tanpa aplikasi Termux:Boot, folder `~/.termux/boot` tidak pernah dieksekusi — tidak ada cara lain yang jujur di Android stok.

---

## Pemakaian

- **Navigasi** — tiga jalur yang konsisten: dock bawah sama lebar (Dashboard, Berkas, Terminal, Panel Server + pill **Lainnya** yang membuka sheet berisi Aplikasi, Hosting, Tunnel, Log, Pengaturan, Bantuan), tombol **hamburger** di kiri header satu baris (drawer berisi semua view + nama pengguna + versi + Keluar), dan tombol ikon Bantuan + tema di header.
- **Dashboard** — pantau kondisi HP server.
- **Berkas** — root default adalah `$HOME`. Ganti dengan env `KEINODE_ROOT=/path/tertentu`. Unggah mengirim isi berkas apa adanya. Kolom **Cari** mode **Nama** mencari nama berkas/folder dan mode **Isi** mencari teks di dalam berkas, keduanya rekursif dari folder yang sedang dibuka. Tombol **ZIP** di baris folder (atau "ZIP folder ini") mengunduh arsip `.zip`; **Ekstrak** membuka arsip ZIP/TAR.GZ dan **Kompres** membuat ZIP di samping berkas/folder — ingat, tanpa kompresi (STORE), jadi ukurannya sebesar aslinya. **Hapus** memindahkan ke **Tong Sampah** (dapat dipulihkan; bersih otomatis sesudah 30 hari).
- **Tema** — tombol matahari/bulan di kanan atas header. Pilihan tema disimpan di browser (per perangkat), bukan di server.
- **Panel Server** — contoh mendaftarkan server Node lain: nama `webku`, perintah `["node","server.js"]`. Centang **Autostart** (atau tombol toggle di kartu server) agar server itu ikut menyala setiap KeiNode dimulai.
- **Aplikasi** — kartu katalog dengan status live: status diperiksa saat halaman dimuat (tombol **Muat Ulang Status** di header view untuk cek ulang). Aplikasi *dikelola KeiNode* (Server Berkas (Python)) punya tombol Start/Stop; aplikasi *hanya dipantau* (9Router) tidak dikendalikan dari sini; aplikasi yang dapat dipasang (Filebrowser, Syncthing, Nextcloud) dipasang dari kartunya.
- **Terminal** — ketuk "Hubungkan", lalu ketuk layar terminal dan ketik langsung (di HP, ketukan membuka keyboard). Bar tombol di bawah layar terminal menyediakan Esc, Tab, Ctrl/Alt *sticky* (ketuk, lalu ketik hurufnya), panah, Home/End/PgUp/PgDn, dan simbol yang tidak ada di keyboard HP. Tombol A−/A+ mengatur ukuran font (tersimpan di browser) — atau cubit dua jari langsung di layar terminal untuk memperkecil/memperbesarnya. Salin menyalin teks terpilih, Tempel mengirim isi clipboard ke shell. Ukuran terminal menyesuaikan layar secara otomatis (termasuk saat HP dirotasi). Ketuk "Putuskan" untuk menutup shell.
- **Tunnel** — buka halaman Tunnel dan baca kotak peringatannya. Quick Tunnel: tekan "Nyalakan Tunnel", URL publik tampil begitu status **Berjalan**. Hostname sendiri: simpan token konektor, simpan token API terbatas, muat + pilih tunnel, tambah rute hostname ke port situs/server, lalu tekan "Nyalakan Mode Token" dan gunakan **Tes Rute**. Reverse proxy lokal: tambah pemetaan hostname (mis. `blogku.local`) ke port tujuan, lalu nyalakan proxy (bawaan port 8090, loopback saja). Bila cloudflared belum terpasang, halaman ini menampilkan perintah pemasangannya.
- **Log** — menu Lainnya / drawer membuka view Log: pilih sumber (Server / Tunnel / Insiden) dan jumlah baris, aktifkan muat ulang otomatis bila mau memantau, Unduh log untuk menyimpan baris yang tampil sebagai `.txt`, dan "Kosongkan log" (khusus log server) untuk mengosongkan `data/keinode.log`.
- **Pengaturan** — menu Lainnya / drawer membuka view Pengaturan: ganti password (di bagian Akun), Mode LAN + info server, Ekspor Backup JSON, hapus riwayat grafik / semua catatan (zona berbahaya, selalu dengan konfirmasi), dan Keluar semua sesi (di bagian Sesi).
- **Bantuan** — tombol ikon tanda tanya di header (atau menu Lainnya / drawer): panduan per fitur, pencarian bantuan, dan Pemecahan Masalah (termasuk jalur pemulihan lupa password).
- **Ganti password** — di view Pengaturan, section "Akun". Setelah ganti, perangkat/sesi lain harus masuk lagi dengan password baru.

Konfigurasi lewat environment variable: `PORT` (default 8080), `KEINODE_HOST` (default `127.0.0.1`), `KEINODE_ROOT`, `KEINODE_CONFIG_DIR`, `KEINODE_DATA_DIR`.

---

## Struktur Project

```
keinode/
  server.js          entry point, routing HTTP + API
  lib/
    auth.js          akun/masuk, hash scrypt, sesi aktif, TOTP 2FA
    totp.js          TOTP RFC 6238 tulisan tangan (base32 + HMAC-SHA1)
    git.js           Git mini: status/fetch/pull --ff-only terkurung jail
    runtime.js       deteksi/pasang runtime Node/PHP/Python/Go via paket Termux
    starter.js       clone https dangkal + template starter Node/Python/Go/statis
    databases.js     manajer MariaDB/PostgreSQL/SQLite (loopback, socket admin, dump backup)
    status.js        status sistem + baterai Termux
    files.js         Pengelola Berkas terkurung (realpath check)
    processes.js     daftar server + log + autostart + watchdog & insiden
    terminal.js      WebSocket server dari nol + jembatan ke shell (PTY/pipe)
    tunnel.js        pengelola cloudflared (tunnel manual)
    apps.js          Aplikasi: periksa aplikasi terdeteksi dan kelola aplikasi terdaftar
    zip.js           penulis ZIP metode STORE dari nol (CRC32 sendiri) untuk unduh folder/berkas
    zipread.js       pembaca ZIP (STORE + DEFLATE via zlib) anti zip-slip/zip-bomb
    archive.js       ekstrak ZIP/TAR.GZ dari Berkas (parser ustar tulisan tangan)
    trash.js         tong sampah Berkas -> data/trash (pulihkan, retensi 30 hari)
    history.js       sampler riwayat metrik 30 detik -> data/history.json (grafik dashboard)
    notes.js         Papan Tempel -> data/notes.json
    scheduler.js     Jadwal Tugas (daily/interval) -> data/schedules.json
    gallery.js       galeri foto folder standar Android (izin lokasi terpisah dari Berkas)
    ssh.js           manajer SSH server + authorized_keys kunci publik
    updates.js       periksa pembaruan GitHub Releases (jujur soal repo privat)
    changelog.js     catatan versi terbundel untuk Pengaturan
    diagnostics.js   bundel diagnostik tersensor rahasia
    logrotate.js     rotasi berkas log (satu arsip .1)
    backup.js        Backup Lengkap ZIP + restore + jadwal otomatis
    cfroutes.js      rute hostname Cloudflare Tunnel (ingress + DNS)
    health.js        cek kesehatan HTTP layanan berkala
    installer.js     pemasangan aplikasi katalog (unduh/pkg/bertahap)
    notify.js        notifikasi Termux (dedupe + ID stabil + mode tes)
    ports.js         tabel port cadangan bersama antar-manajer
    proxy.js         reverse proxy hostname lokal
    serverbackups.js backup folder per server Panel
    shares.js        link berbagi publik per berkas
    site-server.js   server statis per situs Hosting
    sites.js         manajer situs Hosting
    starter.js       proyek dari Git clone + template starter
    auth.js          akun, sesi, lockout, TOTP
    git.js           Git mini di Berkas (status/fetch/pull --ff-only)
    runtime.js       deteksi/pasang runtime bahasa
    settings.js      pengaturan server (Mode LAN) -> config/settings.json
  public/            frontend (index.html, style.css, app.js, fa-icons.js — berkas terpisah, terbaca; navbar dock melayang + tema terang/gelap via variabel CSS; fa-icons.js = ikon Font Awesome Free terbenam lokal)
    vendor/          library frontend vendored lokal (bukan kode KeiNode): xterm.min.js + xterm.min.css + addon-fit.min.js — xterm.js, MIT License, (c) The xterm.js authors
  apps/catalog.json  katalog aplikasi format v2 (kind: detected/managed/installable)
  boot/              keinode-boot.sh — script Termux:Boot untuk autostart setelah reboot
  config/            auth.json + settings.json + tunnel.json (gitignored, tertutup dari Berkas)
  data/              processes.json, sites.json, shares.json, health.json, incidents.json, history.json, notes.json, schedules.json, trash/, databases/, apps/, backups/, pid, log (gitignored, tertutup dari Berkas)
  test/smoke.js      smoke test otomatis (zero dependency)
  install.sh         skrip pemasangan Termux
  start.sh           start foreground
  keinode            CLI start/stop/status/logs
```

---

## Tes

```bash
npm test
```

Smoke test menjalankan server sungguhan di port tes dengan folder sementara, lalu memeriksa alur buat akun → masuk → status (termasuk field device & network) → berkas → server (termasuk persistensi flag autostart) → tunnel (tanpa auth 401; start menjawab jujur sesuai ada/tidaknya cloudflared di environment tes) → App Center (katalog per kind; start app belum terpasang ditolak; File Server Python di-start → port 8000 harus menjawab → di-stop) → pemasangan v0.11.0 (katalog installable + immich absen; status pemasangan awal; seluruh jalur validasi pemasangan: id tak dikenal, tanpa/di bawah minimum password, tahap Nextcloud tidak valid/melompat; unit extractZip anti zip-slip) → watchdog (persistensi flag, endpoint insiden, unit-test logika backoff/jendela) → riwayat (401 tanpa auth + shape) → Papan Tempel (CRUD) → Jadwal Tugas (CRUD + validasi) → wake lock (dua bentuk jawaban jujur) → Mode LAN (persistensi di settings.json) → galeri (shape + root kosong) → pencarian berkas (substring, case-insensitive, jail) → ZIP (magic `PK`, isi folder dan berkas tunggal) → restart tanpa auth (401) → aset frontend (penanganan tema `keinode-theme` + navbar melayang `floatingNav` ada di HTML) → info sistem → penampil log (3 sumber + penolakan sumber asing dan pengosongan log non-server) → export backup (kunci data + definisi-saja) → hapus riwayat → aset ikon Font Awesome (tersaji, tanpa emoji folder/berkas) → shape baterai (dua panggilan status berurutan + `getBattery()` dua kali, bentuk jujur di semua environment) → aset vendor xterm.js (tersaji, direferensikan HTML, renderer lama hilang) → ganti password → terminal WebSocket (upgrade tanpa auth ditolak 401; dengan auth, perintah `echo` harus kembali lewat frame WS; pesan resize JSON tidak merusak sesi; input diawali `{` non-JSON tetap diteruskan) → keluar semua sesi (sesi lama 401, masuk lagi, sesi baru berfungsi) → konsistensi desain v0.15.1 (header satu baris, view header 10 view, id unik, target 44px/dock sama lebar, semantik warna, glosarium) → editor kode v0.16.0 (buat berkas eksklusif, konflik simpan, struktur/tokenizer/perilaku editor) → microcopy v0.16.1 (kebocoran internal, glosarium, deskripsi, status, peringatan) → animasi v0.16.2 (token gerak, keyframes view/sheet/panel/galeri/badge, kurangi gerak) → layar penuh editor v0.16.3 (Fullscreen API + cadangan overlay, sinkronisasi keadaan, toolbar padat) → v0.16.4 (baris kontrol layar penuh tidak terjepit) → logo K-Node v0.16.5 (lockup SVG terang/gelap, favicon, ikon web, MIME aset) → microcopy v0.16.6 (label tidak ambigu, istilah Pasang, nilai mentah diterjemahkan, Bantuan editor dipecah) → pratinjau HTML v0.17.0 (tombol khusus HTML, sandbox allow-scripts saja, srcdoc isi saat ini, reset keadaan, CSS layar penuh) → pratinjau v0.18.0 (renderer Markdown escape + saring URL, panel gambar/PDF, endpoint inline wajib login/jail/MIME/SAMEORIGIN khusus PDF, CSP sandbox SVG, batas 10/25 MB) → arsip/isi/tong sampah v0.19.0 (ekstrak ZIP/TAR.GZ anti traversal + symlink/hardlink dilewati, kompres ZIP valid + tabrakan nama, pencarian isi per baris + lewati biner/node_modules/data, tong sampah pindah/pulihkan tabrakan/permanen/kosongkan/retensi 30 hari, backup tanpa tong sampah, wajib login) → tab terminal/kesehatan/notifikasi v0.20.0 (5 sesi WS diterima + sesi ke-6 429 + peta sesi bersih, probe HTTP up 200/302/down 500/refused, transisi + riwayat health.json, checkKey 404/409, argumen notifikasi tanpa shell + dedupe 5 menit + binary absen no-op, pengaturan interval/notifikasi persisten + validasi, API kesehatan + interval tidak valid 400) → Git/sesi/TOTP v0.21.0 (vektor RFC 4226, aktifkan/needTotp/replay/kode berikut/ganti password mempertahankan 2FA/nonaktifkan, 5 kode salah lockout 429, daftar sesi + cabut + sesi ini 409 + langsung 401, status TOTP tanpa secret, Git status bersih/kotor label Indonesia + pull kotor 409 + fetch behind + pull fast-forward + diverged 409 + bukan repo) → layout sesi v0.21.1 (meta sesi membungkus + overflow-x clip, label browser ramah + UA mentah tidak dirender) → runtime/starter v0.22.0 (parse versi 4 runtime, argumen pkg tetap, daftar runtime terdeteksi, clone hanya https publik tanpa kredensial + folder jail, template Node/statis + tabrakan 409, template PHP absen) → database v0.23.0 (identifier ketat + nama cadangan, SQL buat/hapus MariaDB+PostgreSQL ter-escape, URL koneksi + parse versi, status tiga mesin, buat/hapus tidak valid 400 + database sistem dilindungi, SQLite buat/409/ekstensi/daftar/tabel/jail, backup memuat dump dan mengecualikan data mentah+socket, UI database) → rute tunnel/proxy v0.24.0 (hostname/port validasi + port terblokir, ingress/DNS builder + zona terpanjang, klien CF fetch palsu PUT ingress + CNAME + token hanya di header, token tersimpan 0600 + tidak dikembalikan + log tersensor, rute belum terkonfigurasi jujur, proxy matching/header + live proxy host asing 404, CRUD/start/stop proxy API, UI) → SSH/pembaruan/diagnostik/rotasi v0.25.0 (parse kunci publik + sidik jari + kunci privat ditolak, authorized_keys 0600/duplikat/hapus, start tanpa sshd 409, semver + repo privat jujur + rilis baru terdeteksi, diagnostik menyensor token palsu unit + unduhan ZIP, rotasi log unit + API, UI) → panduan proxy v0.25.1 (*.localhost valid + deteksi langsung-bisa-dibuka, Tes pemetaan sehat/mati/tak dikenal, panduan NXDOMAIN/502 + badge DNS + tombol Tes) → konsistensi/microcopy panduan v0.25.2 (syarat/urutan kartu fitur, Bantuan pemecahan masalah baru, pesan langkah berikut + nilai mentah absen, glosarium maksimal/Folder kerja) → tombol Panduan v0.26.0 (dialog native + 36 topik, tombol di kepala kartu, lompat ke Bantuan, kartu diringkas) → posisi Panduan v0.26.1 (pojok kanan atas, aria-label bertopik) → panduan anti-generik v0.26.2 (judul templat dilarang, 128 judul bagian unik, frasa stok absen) → ikon Panduan v0.26.3 (ikon ? saja tanpa teks, kotak 44×44, aria-label + title bertopik, Terminal tanpa tombol Panduan, 35 topik) → notifikasi tes v0.26.4 (KEINODE_TEST=1 no-op total, --id stabil per kejadian, stub termux-notification harus kosong) → perbaikan backend/manajer + bug frontend v0.26.5 (token kosong ditolak, editor tangkap-isi + in-flight, password database tidak terhapus render, unggah folder tertangkap, galeri anti ketuk-ganda + overlay aksesibel, checkAuth Coba Lagi + Enter, Panduan bersihkan filter, loader token urutan, proxy kotor/Start simpan-dulu/label port, meter statistik segar, kirim-ganda enam formulir, log near-bottom, notifikasi menunggu status, href http/https + Markdown anti protocol-relative backslash). Total 573 pemeriksaan.

---

## Roadmap

### Selesai

- [x] **v0.1** — MVP: dashboard monitoring (CPU/RAM/disk/baterai/jaringan), file manager terkurung (anti path traversal & symlink escape), manajer proses, katalog aplikasi, autentikasi first-run (scrypt, tanpa password default)
- [x] **v0.2** — Terminal interaktif (PTY) + ganti password
- [x] **v0.3** — Cloudflare Tunnel opt-in (tidak pernah menyala otomatis)
- [x] **v0.4** — App Center hidup: deteksi 9Router, Python File Server terkelola, info perangkat, autostart proses
- [x] **v0.5–v0.6** — Navbar melayang ala iOS, mode gelap, pencarian berkas, unduh ZIP, grafik riwayat, watchdog proses, galeri, unggah multi-file, papan catatan, penjadwal tugas, Mode LAN
- [x] **v0.7** — Penampil log, halaman Pengaturan, ikon Font Awesome (tanpa emoji di UI), audit mobile menyeluruh (0px overflow)
- [x] **v0.8** — Terminal xterm.js sungguhan + bar tombol mobile + mode Layar penuh; sesi terminal tanpa batas waktu; perbaikan probe baterai
- [x] **v0.9** — Polesan UI/UX menyeluruh: design token, toast (tanpa `alert()`), skeleton loading, status meter berwarna ambang
- [x] **v0.10** — Backup & restore lengkap (ZIP, cadangan sebelum pemulihan, anti zip-slip, jadwal otomatis) + link berbagi per file (`/s/<token>`, TTL & batas unduh)
- [x] **v0.11** — Installer aplikasi sungguhan: Filebrowser & Syncthing sekali ketuk, Nextcloud terpandu 3 tahap (PostgreSQL socket-only)
- [x] **v0.11.1** — Hardening audit Top-5: rate limit login + scrypt async, sesi kedaluwarsa 7 hari, plafon zip-bomb, eskalasi SIGKILL stop proses (lihat `docs/audit-v0.11.0.md`)
- [x] **v0.11.3** — Terminal 68dvh + panel Bantuan lipat; audit susulan: Top-5 terverifikasi fixed (lihat `docs/audit-v0.11.3.md`)
- [x] **v0.11.4** — Hardening ronde 2: rekonsiliasi proses yatim + shutdown rapi (N1), security headers (temuan lama #6), cek Origin HTTP & WebSocket (#7), uninstall menunggu stop (N3), bucket lockout per X-Forwarded-For lewat tunnel (N2)
- [x] **v0.12.0** — cPanel mini: tab Hosting (situs statis per port, dikelola seperti cPanel)
- [x] **v0.13.0** — Panel Server ala Pterodactyl: statistik live CPU/RAM per server, konsol stdin, template egg, backup per server, batas RAM lunak
- [x] **v0.14.0** — Panel Server lanjutan: backup tersimpan + restore (retensi 5), env per server (tertutupi API), Edit Server, disk per server, sparkline riwayat konsol, ekstra konsol, picker folder, builder perintah + saran folder, Perintah Instal per server
- [x] **v0.15.0** — Polesan: view Bantuan di dalam app (akordeon + pencarian + FAQ jujur), navbar dioptimalkan (dock 5 pill + sheet Lainnya), drawer hamburger berisi semua view, grid aksi kartu seragam, README di-restyle modern (diagram Mermaid + callout)
- [x] **v0.15.1** — Konsistensi desain: header satu baris 44px, view header standar 10 view, target sentuh 44px + dock sama lebar, token tipografi, semantik warna tetap, glosarium bahasa/ikon Indonesia, perbaikan duplikat id backup
- [x] **v0.16.0** — Editor kode di Berkas: nomor baris + sorotan sintaks tulisan tangan (JS/TS/JSON/HTML/CSS/Python/Bash/YAML/Markdown/env), cari/ganti, bungkus baris/font/layar penuh, berkas baru eksklusif, deteksi konflik simpan via mtime
- [x] **v0.16.1** — Pembersihan microcopy: teks UI ringkas, satu glosarium, status/error manusiawi, tanpa kebocoran internal
- [x] **v0.16.2** — Animasi: sistem gerak token durasi/easing, masuk view berurutan, sheet/drawer/panel/galeri/toast beranimasi, kurangi gerak dihormati
- [x] **v0.16.3** — Layar penuh editor sungguhan: Fullscreen API + cadangan overlay, toolbar padat, sinkronisasi keluar sistem
- [x] **v0.16.4** — Baris alat/bilah status editor layar penuh tidak terjepit (flex none)
- [x] **v0.16.5** — Logo resmi K-Node: lockup SVG terang/gelap, favicon, ikon web/PWA
- [x] **v0.16.6** — Microcopy ronde 2: label jelas, istilah Pasang, status/nilai mentah manusiawi, Bantuan ringkas
- [x] **v0.17.0** — Pratinjau HTML di editor kode: render isi saat ini (termasuk belum disimpan) di iframe sandbox terisolasi, khusus `.html`/`.htm`
- [x] **v0.18.0** — Paket pratinjau: Markdown aman di editor (HTML mentah di-escape, URL disaring) + gambar/PDF di Berkas lewat endpoint inline terkurung (batas 10/25 MB)
- [x] **v0.19.0** — Arsip + pencarian isi + tong sampah di Berkas: ekstrak ZIP/TAR.GZ aman, kompres ZIP, grep substring per baris, hapus = pindah ke tong sampah (retensi 30 hari)
- [x] **v0.20.0** — Tab terminal (maksimal 5 sesi), cek kesehatan Panel Server + Hosting (loopback saja, riwayat 20), notifikasi Termux (anti banjir 5 menit)
- [x] **v0.21.0** — Git mini di Berkas (status/Fetch/Pull fast-forward saja), Sesi Aktif + cabut sesi, verifikasi dua langkah TOTP opsional (anti-replay)
- [x] **v0.21.1** — Perbaikan layout Pengaturan: meta sesi membungkus, label browser ramah menggantikan user-agent mentah, pengaman overflow-x
- [x] **v0.22.0** — Manajer runtime (Node/PHP/Python/Go via paket Termux) + proyek dari Git clone/template starter (tanpa PHP hosting)
- [x] **v0.23.0** — Manajer database MariaDB/PostgreSQL/SQLite (loopback saja, password sekali-tampil, dump ikut Backup Lengkap)
- [x] **v0.24.0** — Rute Cloudflare Tunnel (mode token + ingress/DNS via API terbatas) dan reverse proxy hostname lokal (satu port, loopback bawaan)
- [x] **v0.25.0** — Manajer SSH server + authorized_keys, periksa pembaruan + catatan versi terbundel, ekspor diagnostik tersensor, rotasi log berkas
- [x] **v0.25.1** — Panduan hostname reverse proxy: `.localhost` tanpa DNS, penanda butuh DNS/hosts, tombol Tes pemetaan
- [x] **v0.25.2** — Konsistensi + microcopy panduan: syarat/urutan di kartu fitur, Bantuan pemecahan masalah diperluas, pesan gagal menyebut langkah berikutnya
- [x] **v0.26.0** — Tombol Panduan per fitur: dialog Untuk apa/Syarat/Langkah/Kalau gagal di tiap kartu, kartu diringkas, lompat ke Bantuan
- [x] **v0.26.1** — Posisi tombol Panduan dinormalkan: selalu pojok kanan atas, tidak turun baris, aria-label bertopik
- [x] **v0.26.2** — Isi Panduan ditulis ulang anti-generik: judul bagian spesifik per fitur, contoh konkret, tanpa templat judul yang sama
- [x] **v0.26.3** — Tombol Panduan jadi ikon ? saja tanpa teks; Terminal tanpa tombol Panduan
- [x] **v0.26.4** — Smoke test tidak lagi mengirim notifikasi asli (KEINODE_TEST); ID notifikasi stabil per kejadian
- [x] **v0.26.5** — Perbaikan bug menyeluruh hasil audit: keamanan (server tak mati oleh alamat aneh, Hosting folder sensitif, kebocoran auth.json, lockout, akun korup), manajer (restore/adopsi/tunnel/port), dan frontend (token, editor, password database, unggah/galeri, Panduan/loader, proxy, kirim-ganda)
- [x] **v0.26.6** — Konsistensi sesudah perbaikan besar: label stopping, badge semantik, color-scheme, paritas disabled, dokumentasi v0.26.5 dilengkapi
- [x] **v0.26.7** — Log + Terminal ringkas: ? sebaris tab Log, keybar terminal 3 baris berkelompok, aksi ikon, layar dapat ruang maksimal
- [x] **v0.26.8** — tombol terminal satu rel geser menyamping (khusus + aksi), Hubungkan/Putuskan tetap terlihat, layar dapat ruang ekstra
- [x] **v0.26.9** — mask fade rel terminal dihapus (noda putih), padding rel cukup untuk bayangan tombol
- [x] **v0.27.6** — banner terminal persis hasil `figlet -f smslant KEINODE` dari Termux pemilik
- [x] **v0.27.5** — baris `v<versi> | KEINODE TERMINAL` di bawah banner slant (pemisah hijau, versi dari package.json)
- [x] **v0.27.4** — banner terminal ASCII KEINODE gaya slant hijau (4 baris, maks 42 kolom)
- [x] **v0.27.3** — banner ASCII KEINODE hijau + prompt `user@keinode ❯`
- [x] **v0.27.2** — batas bawah font terminal 5 (cubit + A−/A+, rentang 5–20)
- [x] **v0.27.1** — scroll satu jari tidak lagi mengubah font terminal (pointer basi dibersihkan, ambang aktivasi cubit, zoom roda mouse dihapus)
- [x] **v0.27.0** — cubit dua jari di terminal mengubah ukuran font (jalur A−/A+, tersimpan, semua tab)

### Berikutnya

- [ ] **Vaultwarden** sebagai installer eksperimental terpandu (riset: RISKY — tidak ada binary resmi & tidak ada di repo Termux; jangan sekali ketuk)

### Diputuskan tidak

- **Immich** — tidak dapat dijalankan di Termux (butuh Docker + ekstensi database VectorChord + RAM ≥6GB). Bukti: `docs/app-installer-research.md`
- **Jellyfin & Seafile** — tidak layak di Termux, tidak masuk katalog

---

## Lisensi

MIT.

---

<div align="center">

**KeiNode** — mini-server pribadi dari HP Android. Dibangun dari nol, zero dependency, semua kode bisa diaudit.

[github.com/keika-sy/keinode](https://github.com/keika-sy/keinode)

</div>
