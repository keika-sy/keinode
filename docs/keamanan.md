# Model Keamanan

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

- **Akun pertama:** saat pertama jalan belum ada akun. Pemilik membuat nama pengguna dan password (minimal 8 karakter). Siapa pun yang dapat menjangkau panel sebelum akun dibuat dapat mengklaimnya — buat akun sebelum menyalakan Mode LAN atau tunnel.
- Password hanya disimpan sebagai **hash scrypt + salt** di `config/auth.json` (mode `0600`, masuk `.gitignore`, ditulis atomik). Password asli tidak pernah disimpan. Berkas akun yang korup gagal tertutup: penyiapan akun tidak terbuka untuk siapa pun.
- Masuk menghasilkan token sesi acak sebagai cookie **HttpOnly**, kedaluwarsa di server sesudah 7 hari, dan menjalankan ulang KeiNode memutuskan semua sesi. **Sesi aktif** dapat dilihat dan dicabut per perangkat (maksimal 10).
- **Verifikasi dua langkah TOTP** opsional: kunci rahasia hanya tampil sekali saat penyiapan, API tidak pernah mengembalikannya, kode yang sudah dipakai ditolak, kode salah ikut penguncian masuk, dan tidak ada kode cadangan — pemulihan kehilangan autentikator adalah menghapus `config/auth.json` lalu membuat akun baru.
- Percobaan masuk dibatasi: 5 kegagalan berurutan per IP dan nama pengguna mengunci percobaan berikutnya (30 detik, berlipat sampai maksimal 15 menit, respons 429), termasuk terhadap permintaan paralel dan header `X-Forwarded-For` palsu. Verifikasi selalu menjalankan scrypt (termasuk hash boneka untuk nama tak dikenal) secara asinkron.
- Secara bawaan KeiNode hanya mendengarkan di **127.0.0.1**. Membukanya ke jaringan adalah keputusan sadar pemilik.
- **Cloudflare Tunnel** membuka akses dari internet tetapi manual penuh: tidak menyala otomatis dan mati bersama server. Selama tunnel menyala, pelindung layanan yang dirutekan adalah autentikasi layanan itu sendiri — password kuat wajib. Token konektor/API tersimpan di `config/tunnel.json` (mode `0600`), tidak pernah dikembalikan API atau ditulis ke log, dan diteruskan ke cloudflared lewat environment, bukan argv. Rute publik memblokir port database, panel, dan reverse proxy.
- **Reverse proxy lokal** hanya mendengarkan loopback secara bawaan; mode LAN membukanya ke WiFi yang sama atas pilihan sadar pemilik. Hostname tidak dikenal tidak membocorkan daftar pemetaan.
- **SSH server** mendengarkan semua antarmuka pada port-nya. Gunakan autentikasi kunci; kunci privat tidak pernah dibaca atau ditampilkan panel, dan `authorized_keys` ditulis mode `0600`.
- **Pengelola Berkas** memakai pengecekan `realpath` di semua jalur (jelajah, unduh, ZIP, pencarian, link berbagi, tong sampah, ekstraksi); subpohon `config/` dan `data/` tertutup total, dan Hosting menolak folder sensitif sebagai folder akar situs.
- **Diagnostik** menyensor password, token, kunci rahasia, dan cookie secara berlapis sebelum bundel dibuat, tetapi tetap perlakukan hasilnya sebagai data pribadi perangkatmu.
- Server terdaftar dijalankan tanpa shell — perintah harus berupa daftar teks JSON `["node", "app.js"]`, bukan teks shell.

**Catatan:** Tunnel dan Mode LAN sama-sama memperluas jangkauan KeiNode. Tunnel membuka halaman masuk ke internet; Mode LAN membukanya ke semua perangkat di WiFi yang sama. Keduanya manual dan tidak pernah menyala sendiri — nyalakan hanya selama dibutuhkan, dan matikan lagi sesudahnya.

Batas yang diketahui: cookie sesi tidak memakai flag `Secure` karena akses LAN berjalan di HTTP; batas RAM Panel Server bersifat lunak karena Android/Termux tidak menyediakan cgroups; dan backup otomatis tetap tersimpan di HP yang sama, jadi bukan pengganti salinan di luar perangkat.
