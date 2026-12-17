# Audit Lanjutan Keamanan & Kebenaran — KeiNode v0.11.3

> **Arsip — Laporan audit lama.** Dokumen ini catatan sejarah pada tanggalnya dan tidak diperbarui mengikuti versi sekarang; keadaan terkini ada di [README](../README.md), [fitur](fitur.md), dan [CHANGELOG](../CHANGELOG.md). Klaim di dalamnya (versi, jumlah tes, status temuan) berlaku untuk saat ditulis.

Tanggal: 6 Des 2026 · Sifat: **read-only** (tidak ada file project yang diubah selain laporan ini, tidak ada deploy)
Tujuan: (1) verifikasi klaim perbaikan Top-5 dari audit v0.11.0 yang dikerjakan di v0.11.1, (2) status temuan RENDAH/INFO lama, (3) pindai isu baru di permukaan perubahan v0.11.1–v0.11.3, (4) pindai rahasia di pohon project.
Verifikasi dasar: `npm test` = **153 PASS, 0 FAIL** (138 cek lama + 12 regresi v0.11.1 + 3 cek layout v0.11.3); `node --check` bersih di semua file JS. Tidak ada repo git di pohon ini (bukan repository), jadi perbandingan dilakukan terhadap referensi file:baris audit v0.11.0.

> **Catatan integritas dokumen:** `docs/audit-v0.11.0.md` di disk **terpotong** — hanya 6.642 byte / 50 baris dan berhenti di tengah kalimat temuan #8. Temuan RENDAH/INFO #9 dan seterusnya dari audit pertama **tidak tersimpan di file** dan tidak bisa diverifikasi ulang satu per satu dari dokumen. Yang bisa diverifikasi hanya #6, #7, #8 (lihat Bagian 2). Ini dicatat sebagai temuan dokumentasi [INFO] N5.

---

## Bagian 1 — Verifikasi Top-5 v0.11.1

| # | Temuan v0.11.0 | Vonis | Bukti utama |
|---|---|---|---|
| 1 | [TINGGI] Login tanpa rate limiting + scryptSync memblokir event loop | **FIXED** (dengan catatan RENDAH baru N2) | `lib/auth.js:96–132`, `server.js:258–270` |
| 2 | [SEDANG] PostgreSQL Nextcloud trust + TCP localhost | **FIXED** | `lib/installer.js:407` (jalur sementara), `lib/installer.js:571` (wrapper runtime) |
| 3 | [SEDANG] Sesi tidak pernah kedaluwarsa di server | **FIXED** | `lib/auth.js:138–145` + semua jalur auth memakai `getSession()` |
| 4 | [SEDANG] Zip-bomb via header berbohong di restore | **FIXED** | `lib/zipread.js:105–141`; kedua konsumen lewat jalur yang sama |
| 5 | [SEDANG] `stop()` tanpa eskalasi SIGKILL/grup | **FIXED** (dengan efek samping baru N1) | `lib/processes.js:238–262` |

### 1. Rate limiting login — FIXED
- Kunci per `IP|username` (`lib/auth.js:107`), diperiksa **sebelum** verifikasi apa pun (`lib/auth.js:110`) — password benar pun ditolak 429 selama terkunci; route meneruskan `statusCode` + `retryAfterSeconds` (`server.js:264–269`).
- Ambang 5 gagal berurutan → kunci 30 dtk, berlipat (lockLevel persisten per kunci), plafon 15 mnt (`lib/auth.js:33–36, 118–128`). Login sukses menghapus kunci itu (`lib/auth.js:130`) — reset hanya untuk kunci yang sukses, bukan global.
- **Dummy verify beneran constant-work:** username tak cocok tetap menjalankan `verifyPassword()` terhadap hash dummy dengan parameter scrypt yang sama (`lib/auth.js:114–115`, dummy dibuat di `:44–47`). Ini sekaligus menutup temuan #8 (oracle timing) — lihat Bagian 2.
- **Async:** `verifyPassword` memakai `promisify(crypto.scrypt)` (`lib/auth.js:30, 68–72`); tidak ada lagi scryptSync di jalur login. (scryptSync tersisa di `hashPassword` — setup/ganti password, frekuensi rendah, sesudah auth; bukan jalur serangan.)
- Regresi diuji: suite memuat cek lockout 429 + password benar selama lockout tetap 429 (ditaruh paling akhir suite, `test/smoke.js:755+`).
- Catatan: kunci memakai `req.socket.remoteAddress` mentah tanpa mempercayai `X-Forwarded-For` (`server.js:254, 260`) — benar untuk LAN; konsekuensi lewat tunnel dibahas di temuan baru N2.

### 2. PostgreSQL socket-only — FIXED
- `-c listen_addresses=''` hadir di **kedua** jalur: `ncPgStart()` (`lib/installer.js:407`, dipakai tahap 2 di `:443` dan tahap 3 di `:612`) dan skrip wrapper runtime `start.sh` yang digenerate (`lib/installer.js:571`). Tidak ada listener TCP; `initdb --auth=trust` (`:438`) kini hanya menjangkau socket unix di folder app yang privat — sesuai desain perbaikan.
- Smoke test menghitung kemunculan `listen_addresses=` ≥ 2 di sumber installer (`test/smoke.js:353–354`).

### 3. Kedaluwarsa sesi server-side — FIXED
- `validSession()` menolak + membuang sesi berumur > 7 hari (`lib/auth.js:138–145`, `SESSION_MAX_AGE_MS` di `:32`); purge oportunistik juga berjalan tiap login (`:105`).
- Ditegakkan di **semua** jalur terautentikasi: gerbang `/api/*` (`server.js:299`), status setup (`server.js:248`), `changePassword` (`lib/auth.js:157`), dan **upgrade WebSocket terminal** (`lib/terminal.js:262` — memakai `auth.getSession(req)` yang sama sebelum upgrade).
- Rute publik `/s/<token>` memang tanpa sesi by design — tidak terpengaruh, sesuai harapan.

### 4. Zip-bomb — FIXED
- `forEachEntry()` menegakkan dua lapis: filter deklarasi header + plafon **aktual kumulatif**; `inflateRawSync` diberi `maxOutputLength = sisa budget` (`lib/zipread.js:120–141`). Jalur STORE juga dibatasi terhadap sisa budget (`:124–126`). `ERR_BUFFER_TOO_LARGE` dibungkus jadi pesan batas yang jelas.
- **Semua konsumen tertutup:** restore backup memakai `readZip` (`lib/backup.js:121`) dan installer Nextcloud memakai `extractZip` (`lib/installer.js:595`) — keduanya lewat `forEachEntry` yang sama; tidak ada pemanggil zipread lain. `extractZip` tetap memverifikasi target di dalam destDir + anti zip-slip di `validateEntryName` (`lib/zipread.js:34–44, 158–165`).
- Regresi diuji: header berbohong, plafon `maxOutputLength`, dan plafon kumulatif extractZip (`test/smoke.js:298–345`).

### 5. Eskalasi `stop()` — FIXED, dengan efek samping (N1)
- `stop()` kini async: SIGTERM → poll exit 100 ms sampai 3 dtk → SIGKILL ke **grup** (`process.kill(-pid)`) + child langsung → tunggu ≤ 2 dtk (`lib/processes.js:238–262`). Spawn memakai `detached: true` (`:143`) supaya child memimpin grupnya.
- Kasus tepi terverifikasi di kode: proses sudah mati → `running.get(name)` kosong, return segera; kegagalan spawn → event `error` menandai `exited` lewat `handleExit` sehingga `stop()` tidak menggantung; **jaga pid-reuse:** `handleExit` hanya menghapus entri bila `cur.child === child` (`:167–168`) dan pembersihan akhir `stop()` memakai perbandingan identitas yang sama (`:261`) — event telat tidak bisa menghapus instans baru.
- `restart()` = `await stop()` lalu `start()` (`:264`) — dobel-spawn saat restart tertutup.
- Regresi diuji dengan proses anti-SIGTERM beneran (`test/smoke.js:153–173`).
- **Tapi** perubahan `detached: true` membawa konsekuensi siklus hidup baru — lihat temuan N1.

---

## Bagian 2 — Status temuan RENDAH/INFO audit v0.11.0

Yang tersimpan di dokumen audit lama hanya #6, #7, #8 (dokumen terpotong, lihat catatan di atas). Statusnya terhadap kode v0.11.3:

| # | Temuan | Status |
|---|---|---|
| 6 [RENDAH] Tidak ada security header (`nosniff`, `X-Frame-Options`/CSP) di respons dashboard | **STILL OPEN** — `server.js` `sendJson`/`serveStatic` tetap tanpa header keamanan; satu-satunya `X-Content-Type-Options`/`X-Frame-Options` di codebase ada di config nginx hasil generate Nextcloud (`lib/installer.js:496–497`), bukan di server KeiNode sendiri. |
| 7 [RENDAH] CSRF & WebSocket hanya bertumpu pada SameSite=Lax (tanpa cek Origin) | **STILL OPEN** — tidak ada pemeriksaan `Origin`/`Referer` di route POST `server.js` maupun di upgrade `lib/terminal.js:256–275`. Penilaian audit lama tetap berlaku: bukan lubang terbuka (SameSite=Lax menahan lintas-situs di browser modern), murni defense-in-depth yang belum dipasang. |
| 8 [RENDAH] Oracle timing username di login | **FIXED (insidental, lewat perbaikan #1)** — verifikasi dummy membuat scrypt selalu jalan untuk username valid maupun tidak (`lib/auth.js:114–115`); pesan error tetap generik. |
| 9+ [RENDAH/INFO] | **TIDAK DAPAT DIVERIFIKASI** — teksnya tidak tersimpan di `docs/audit-v0.11.0.md` (dokumen terpotong di tengah #8). Tidak diada-adakan di sini; bila daftar aslinya masih ada di catatan lain, kirimkan untuk diverifikasi. |

---

## Bagian 3 — Temuan baru di permukaan perubahan v0.11.1–v0.11.3

### [SEDANG] N1. Proses managed `detached` jadi yatim saat server berhenti/restart — tidak ada rekonsiliasi
- **Bukti:** spawn kini `detached: true` (`lib/processes.js:143`); handler shutdown server hanya menghentikan tunnel/history/scheduler (`server.js:549–557`) — **tidak** menghentikan proses managed. Peta `running` hanya di memori; saat boot, `startAutostart()` men-spawn ulang entri autostart tanpa memeriksa apakah instans lama masih hidup (`server.js` `onListen`).
- **Skenario:** Pemilik menekan Restart Server di dashboard (atau deploy `./keinode stop; start`) selagi Python File Server / Filebrowser berjalan → instans lama tetap hidup sebagai yatim di grup prosesnya sendiri, memegang port-nya, sementara dashboard menampilkan "stopped". Start manual/autostart berikutnya men-spawn instans kedua yang gagal bind port (atau dua server berbagi port bergantian) — dan `stop()` tidak bisa lagi menjangkau yatim itu karena entri `running`-nya sudah hilang. Ini regresi kebenaran yang dibawa oleh perbaikan #5 (sebelumnya child satu grup dengan server; pola lama punya masalah sebaliknya, tapi yatim tak terlacak ini baru).
- **Fix:** Hentikan semua proses managed di handler shutdown server (await `stop()` per entri sebelum `server.close`), atau simpan pid di registry dan rekonsiliasi saat boot (adopsi/bunuh yatim sebelum autostart).

### [RENDAH] N2. Bucket lockout menyatu lewat tunnel — penyerang bisa mengunci pemilik
- **Bukti:** kunci lockout = `req.socket.remoteAddress|username` (`server.js:254`, `lib/auth.js:107`). Lewat Cloudflare Tunnel, cloudflared selalu menyambung dari `127.0.0.1` — **semua** percobaan (penyerang maupun pemilik dari HP-nya sendiri, juga `127.0.0.1`) berbagi satu bucket.
- **Skenario:** Siapa pun yang tahu URL tunnel bisa sengaja gagal login 5× setiap kunci berakhir → pemilik terkunci dari login-nya sendiri terus-menerus (maks 15 mnt per ronde). Sisi baiknya: brute force lewat tunnel juga jadi efektif per-akun, bukan per-IP. Ini trade-off ketersediaan, bukan kebocoran. Catatan tambahan: tidak ada penghitung global per-username, jadi dari banyak IP LAN berbeda-beda tiap bucket tetap terpisah (di LAN rumah risikonya kecil).
- **Fix:** Tambahkan penghitung per-username global dengan ambang lebih longgar (mis. 20 gagal/jam → kunci akun singkat) di samping kunci per-IP, dan/atau kecualikan kunci untuk kegagalan yang datang saat bucket sedang dipakai sesi valid — yang sederhana: kunci global per-username saja sudah menutup DoS penguncian berulang tanpa melemahkan anti-brute-force.

### [RENDAH] N3. `uninstall()` menghapus folder app selagi `stop()` async masih berjalan
- **Bukti:** `lib/installer.js:712–731` — `uninstall()` memanggil `processes.stop(name)` fire-and-forget lalu **langsung** `fs.rmSync(appDir(id), { recursive: true, force: true })`. `stop()` bisa butuh sampai ±5 detik (SIGTERM 3 dtk + SIGKILL 2 dtk). Untuk Nextcloud ada mitigasi khusus (`pg_ctl stop` sinkron, `:721–728`); Filebrowser/Syncthing tidak.
- **Skenario:** Uninstall app yang prosesnya bandel → folder (termasuk binary & data) terhapus di bawah proses yang masih berjalan; proses yatim itu lalu tidak bisa di-stop dari dashboard karena registrasinya ikut dihapus (`unregister` di `:729`).
- **Fix:** Jadikan `uninstall` async dan `await processes.stop(name)` sebelum `rmSync`.

### [INFO] N4. Password installer lewat argv proses
- **Bukti:** password admin Filebrowser/Nextcloud dan `dbpass` diteruskan sebagai argv (`lib/installer.js:360, 618` — `--database-pass`, dsb). Semua jalur log & respons API melewati `redact()` (`:199–205`) dan terverifikasi tidak bocor ke `install.log`/status; `dbpass` dibangkitkan acak hex di perangkat (`:388`), disimpan mode 0600, dan ikut diregistrasi ke daftar rahasia redaksi (`:385, 671–672`). Interpolasi SQL memakai dbpass hex saja (`:446`) — tidak ada permukaan injeksi.
- **Sisa risiko:** argv terbaca lewat `/proc/<pid>/cmdline` oleh proses lain satu UID selama perintah berjalan singkat itu. Android modern membatasi akses `/proc` antar-app, jadi paparannya kecil dan polanya lazim; dicatat sebagai residual yang diterima, bukan temuan yang menuntut perbaikan.

### [INFO] N5. Dokumen audit v0.11.0 terpotong di disk
- **Bukti:** `docs/audit-v0.11.0.md` = 6.642 byte, 50 baris, berakhir di tengah kalimat temuan #8. Temuan #9+ (bagian dari 12 RENDAH + 6 INFO yang dilaporkan ringkasannya) tidak tersimpan.
- **Fix:** Tulis ulang dokumen audit dari sumber aslinya bila masih ada; untuk audit berikutnya, verifikasi ukuran/akhir file sesudah menulis.

### [INFO] N6. Hal-hal yang diperiksa dan bersih
- **Toggle Bantuan terminal (v0.11.2):** murni `classList.toggle('hidden')` + `aria-expanded` (`public/app.js:800–802`) — tidak ada `innerHTML` baru, tidak ada permukaan XSS baru. Perubahan v0.11.2/v0.11.3 terbatas di CSS/toggle kelas; aturan `.term-screen{height:68dvh}` sesuai klaim v0.11.3.
- **zipread tanpa ZIP64:** ukuran dibaca sebagai UInt32 — arsip ZIP64/>4GB akan gagal parse (gagal tertutup, bukan lubang). Keterbatasan kebenaran lama, bukan regresi.
- **Purge peta lockout:** entri dibuang oportunistik (TTL 1 jam / LRU di atas 1000 entri, `lib/auth.js:91–103`) — secara teori banjir kunci sampah bisa mengusir catatan lockout aktif; skenarionya rumit dan dampaknya hanya melemahkan, bukan membuka. INFO saja.

---

## Bagian 4 — Pindai rahasia (secrets scan)

**Vonis: BERSIH — pohon project aman untuk dipublikasikan ke GitHub apa adanya.**

- `config/` dan `data/` di pohon VM **kosong** (tidak ada `auth.json`, `settings.json`, file data, log, atau `dbpass` yang ikut tersalin ke sini — semua itu hanya hidup di HP).
- `.gitignore` sudah mencakup `config/auth.json`, `config/settings.json`, `data/`, `node_modules/`, `*.log`, dan `audit-shots/` — jadi bahkan di instalasi yang hidup, file sensitif tidak akan ter-commit secara tidak sengaja.
- Pindai pola di seluruh pohon (password/secret/token/api-key literal, `ghp_`, `sk-`, `AKIA`, blok `PRIVATE KEY`, URL tunnel live): **nol kredensial literal**. Semua kata "password/token" yang ditemukan adalah referensi kode/komentar. URL `*.trycloudflare.com` di README hanya disebut sebagai pola generik, bukan URL live.
- `audit-shots/` (di-gitignore) berisi screenshot UI dari instance audit sekali pakai; `10-tunnel.png` sudah diperiksa visual: status tunnel *stopped*, tidak ada URL publik, username yang tampil adalah akun uji "audit". Tetap jangan bagikan folder ini sembarangan di masa depan — screenshot sesi live bisa memuat URL tunnel/isi file.
- Satu-satunya rahasia yang dibangkitkan kode, `dbpass` Nextcloud, dibuat **di perangkat saat install** (`lib/installer.js:388`, acak 24 byte hex, file 0600, diredaksi dari semua log) — tidak pernah ada di pohon sumber.

---

## Ringkasan & prioritas

- Top-5 audit v0.11.0: **5/5 FIXED beneran** di kode v0.11.3, masing-masing dengan cek regresi di suite (153/153 hijau). Dua membawa catatan: N1 (efek samping yatim dari `detached`) dan N2 (bucket lockout tunnel).
- Temuan lama yang masih terbuka dan terverifikasi: **#6 (security header)** dan **#7 (cek Origin)** — keduanya RENDAH, murah ditutup. #8 tertutup insidental. #9+ tidak dapat diverifikasi karena dokumen audit lama terpotong (N5).
- Temuan baru: **1 SEDANG (N1), 2 RENDAH (N2, N3), 3 INFO (N4–N6)**. Tidak ada KRITIS/TINGGI baru.
- Prioritas perbaikan berikutnya: (1) N1 — rekonsiliasi/stop proses managed saat shutdown, (2) #6+#7 — header keamanan + cek Origin (satu ronde hardening kecil), (3) N3 — uninstall menunggu stop, (4) N2 — penghitung lockout global per-username.
