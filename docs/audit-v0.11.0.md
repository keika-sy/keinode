# Audit Keamanan & Kebenaran — KeiNode v0.11.0

> **Arsip — Laporan audit lama.** Dokumen ini catatan sejarah pada tanggalnya dan tidak diperbarui mengikuti versi sekarang; keadaan terkini ada di [README](../README.md), [fitur](fitur.md), dan [CHANGELOG](../CHANGELOG.md). Klaim di dalamnya (versi, jumlah tes, status temuan) berlaku untuk saat ditulis.

Tanggal: 5 Des 2026 · Sifat: **read-only** (tidak ada file project yang diubah, tidak ada deploy)
Model ancaman: penyerang yang bisa mencapai port server (mode LAN `0.0.0.0` / tunnel Cloudflare publik) tapi **tidak punya kredensial**; sudut file/ZIP/link berbahaya; dan aplikasi lain di HP yang sama (loopback tidak diisolasi antar-app di Android).
Verifikasi dasar: `npm test` = **138 PASS, 0 FAIL**; `node --check` bersih di semua file JS.

Ringkasan: **0 KRITIS, 1 TINGGI, 4 SEDANG, sisanya RENDAH/INFO.** Fondasi keamanan project ini kuat (lihat "Yang Sudah Bagus"); temuan di bawah sebagian besar adalah pengerasan (hardening) dan beberapa bug kebenaran.

---

## Temuan

### [TINGGI] 1. Tidak ada rate limiting / lockout di login — brute force bebas lewat LAN/tunnel
- **Bukti:** `lib/auth.js:48-55` (`login()` tanpa penghitung percobaan), `server.js:258-262` (route `/api/login` tanpa pembatas apa pun). Tidak ada delay, lockout, atau CAPTCHA di seluruh codebase.
- **Skenario:** Tunnel publik menyala → siapa pun yang tahu URL `*.trycloudflare.com` (URL pernah dibagikan/difoto) bisa mencoba password tanpa batas. Password minimum hanya 8 karakter dan dipilih manusia. Mitigasi parsial yang sudah ada: scrypt (±50–100 ms/percobaan di CPU HP) membatasi laju ke ±10/detik — tapi itu juga berarti **setiap percobaan login memblokir event loop server** (scryptSync sinkron), jadi serangan brute force sekaligus menjadi DoS terhadap dashboard pemilik.
- **Fix:** Penghitung gagal per-IP + lockout eksponensial (mis. kunci 5 menit setelah 10 gagal), dan/atau delay progresif; pertimbangkan scrypt async agar event loop tidak membeku.

### [SEDANG] 2. PostgreSQL Nextcloud: auth `trust` + tetap mendengarkan TCP localhost
- **Bukti:** `lib/installer.js` `ncStage2()` — `initdb ... --auth=trust`; `ncPgStart()` dan `start.sh` (di `ncStartScript()`) menjalankan postgres dengan `-o "-k <dir> -p 5432"` tanpa membatasi `listen_addresses`. Default PostgreSQL adalah `listen_addresses='localhost'`.
- **Skenario:** Selama stack Nextcloud berjalan, **aplikasi Android lain mana pun di HP** bisa `psql -h 127.0.0.1 -U postgres` tanpa password (trust) dan mendapat akses superuser ke database Nextcloud. Android tidak mengisolasi loopback antar-app.
- **Fix:** Tambahkan `-c listen_addresses=''` pada opsi start postgres (hanya socket unix di folder app — itu satu-satunya jalur yang dipakai nginx/php/occ).

### [SEDANG] 3. Sesi tidak pernah kedaluwarsa di sisi server
- **Bukti:** `lib/auth.js:10` sesi disimpan di `Map` dengan `createdAt`, tapi `getSession()` (`lib/auth.js:84-87`) tidak pernah memeriksa umur sesi. `Max-Age` 7 hari di cookie (`lib/auth.js:88-90`) hanya berlaku di browser.
- **Skenario:** Token yang bocor (mis. dari backup/log/perangkat lain) tetap valid **selamanya** sampai server restart atau pemilik menekan "Logout semua sesi" — tidak ada jendela kedaluwarsa.
- **Fix:** Tolak sesi yang `createdAt`-nya lebih tua dari mis. 7 hari di `getSession()` (dan hapus dari Map).

### [SEDANG] 4. Zip-bomb lewat header ukuran yang berbohong di restore
- **Bukti:** `lib/zipread.js:79-80` — plafon total 1GB dihitung dari `uncompSize` **yang dideklarasikan header**; `lib/zipread.js:97` — `zlib.inflateRawSync(comp)` tanpa `maxOutputLength`. Pemeriksaan `data.length !== uncompSize` (baris 99) berjalan **sesudah** seluruh hasil inflate dialokasikan di memori.
- **Skenario:** ZIP jahat 200MB (batas body restore) dengan entri yang mendeklarasikan ukuran kecil tapi mengembang ke bergiga-giga saat di-inflate → OOM/kill proses server. Teredam sebagian: endpoint restore wajib login, jadi ini relevan untuk sudut "pemilik me-restore backup dari sumber tak tepercaya".
- **Fix:** Sediakan `maxOutputLength` sebesar sisa budget pada `inflateRawSync`, dan hitung budget dari panjang aktual hasil inflate, bukan hanya header.

### [SEDANG] 5. `stop()` proses tidak ada eskalasi SIGKILL & tidak membunuh grup proses
- **Bukti:** `lib/processes.js:218-228` — `stop()` hanya mengirim SIGTERM ke child langsung lalu **langsung menghapus entri dari peta `running`**. `restart()` = stop+start seketika.
- **Skenario:** Proses yang mengabaikan/menangani SIGTERM (atau yang lambat mati) tetap hidup tapi tidak lagi terlacak: dashboard bilang "stopped", Start berikutnya men-spawn instans kedua → konflik port / dua server file berjalan. Anak proses (grandchildren) juga tidak dijangkau kecuali app-nya sendiri memasang trap (wrapper Nextcloud melakukannya — itu pengecualian, bukan aturan).
- **Fix:** Spawn dengan `detached: true` dan bunuh grup (`process.kill(-pid)`), eskalasi SIGKILL setelah jeda (pola yang sudah dipakai `lib/terminal.js` `kill()` dan `lib/tunnel.js` `stop()`), dan jangan hapus entri sebelum event `exit` tiba.

### [RENDAH] 6. Tidak ada security header di respons dashboard
- **Bukti:** `server.js:157-161` (`sendJson`) dan `server.js:183-192` (`serveStatic`) tidak menyetel `X-Content-Type-Options`, `X-Frame-Options`/`Content-Security-Policy: frame-ancestors`, dsb. (Header semacam itu hanya ada di konfigurasi nginx Nextcloud, `lib/installer.js:491`.)
- **Skenario:** Clickjacking: halaman jahat me-iframe dashboard saat pemilik login (lewat tunnel) dan menipu klik. Dampak terbatas (aksi destruktif di UI memakai `confirm()`), tapi murah untuk ditutup.
- **Fix:** Tambahkan `X-Content-Type-Options: nosniff` + `X-Frame-Options: DENY` (atau CSP `frame-ancestors 'none'`) di `sendJson`/`serveStatic`.

### [RENDAH] 7. CSRF & WebSocket hanya bertumpu pada SameSite=Lax
- **Bukti:** Tidak ada pemeriksaan `Origin`/`Referer` di route POST mana pun (`server.js`) maupun di upgrade WebSocket (`lib/terminal.js:262-303` — auth cookie diperiksa, Origin tidak).
- **Penilaian jujur:** Untuk lintas-situs murni, `SameSite=Lax` (`lib/auth.js:89`) memang menahan cookie pada POST lintas-situs dan pada handshake WS lintas-situs di browser modern — jadi ini **bukan** lubang terbuka. Sisa risiko: konteks *same-site* (halaman lain yang disajikan dari IP yang sama di port berbeda — "site" tidak menghitung port) dan perubahan perilaku browser di masa depan.
- **Fix:** Periksa header `Origin` (host-nya harus sama dengan `Host`) pada POST `/api/*` dan pada upgrade `/ws/terminal` — defense-in-depth yang murah.

### [RENDAH] 8. Oracle timing username di login
- **Bukti:** `lib/auth.js:50` — `username !== stored.username || !verifyPassword(...)`: bila username salah, perbandingan short-circuit dan scrypt **tidak dijalankan** → respons jauh lebih cepat. Pesan error-nya sendiri sudah generik (bagus), tinggal tim
...[truncated 10326 chars]