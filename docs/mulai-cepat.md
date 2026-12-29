# Mulai Cepat

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

Pemasangan, akun pertama, autostart, dan jalur akses KeiNode.

## Pemasangan

Syarat: aplikasi Termux dan Node.js >= 13 dari paket Termux. Termux lama di Android lama yang mentok di Node v13.0.0 tetap didukung — kode server KeiNode di-backport ke Node 13. Bila `node -v` menunjukkan versi di bawah 13, perbarui dulu dengan `pkg update && pkg upgrade nodejs`; `install.sh`, `start.sh`, dan `./keinode start` akan berhenti dengan pesan itu daripada mati dengan SyntaxError. Catatan jujur: Node 13 sudah end-of-life sejak 2020 dan tidak lagi menerima patch keamanan. Dukungan ini ada untuk perangkat yang tidak bisa naik versi; bila perangkatmu bisa memakai Node lebih baru, itu pilihan yang lebih aman.

```bash
pkg install -y git nodejs
git clone https://github.com/keika-sy/keinode.git keinode
cd keinode
chmod +x install.sh start.sh keinode
./install.sh
./start.sh
```

Lalu buka `http://127.0.0.1:8080` di browser HP dan buat akun pertama (nama pengguna dan password minimal 8 karakter — tidak ada akun atau password bawaan).

`install.sh` juga memasang symlink `$PREFIX/bin/keinode` ke CLI project, jadi perintah `keinode` tersedia dari folder mana pun di Termux — tidak perlu `cd ~/keinode` dulu. Pemasangan ulang aman (idempoten); berkas biasa yang sudah ada di `$PREFIX/bin/keinode` tidak pernah ditimpa, installer akan memperingatkan. Melepas perintahnya cukup:

```bash
rm $PREFIX/bin/keinode
```

Menjalankan di latar belakang, dari folder mana pun:

```bash
keinode          # menu interaktif di terminal (panah/j-k, Enter, q)
keinode start    # latar belakang (spinner saat menyalakan)
keinode status   # panel + uptime/CPU/RAM/baterai/proses/alamat
keinode doctor   # cek Node, port, izin folder, Termux:Boot, baterai + saran
keinode restart  # berhenti, tunggu sampai benar-benar berhenti, nyala lagi
keinode logs     # 100 baris log terakhir (keinode logs 50 untuk 50 baris)
keinode logs -f  # ikuti log langsung, berwarna per level, Ctrl+C berhenti
keinode stop
```

**Catatan:** Sesudah `keinode start`, pastikan server benar-benar hidup dengan `keinode status`, dan pakai `keinode logs -f` untuk mengikuti log server tanpa membuka halaman KeiNode. Dari folder project, `./keinode ...` tetap bisa dipakai seperti sebelumnya.

## Autostart setelah Reboot (Termux:Boot)

Agar KeiNode (dan proses bertanda Autostart) menyala sendiri setelah HP reboot:

1. Pasang aplikasi **Termux:Boot** dari sumber yang sama dengan aplikasi Termux kamu (F-Droid / GitHub Termux), lalu buka aplikasi itu minimal satu kali.
2. Salin skrip boot yang disediakan repo ini:

   ```bash
   mkdir -p ~/.termux/boot
   cp boot/keinode-boot.sh ~/.termux/boot/
   chmod +x ~/.termux/boot/keinode-boot.sh
   ```

   `install.sh` melakukan langkah ini otomatis bila folder `~/.termux/boot` sudah ada atau aplikasi Termux:Boot terdeteksi.
3. Reboot HP untuk membuktikan.

Skrip boot menunggu jaringan sebentar, mengambil wake-lock bila `termux-wake-lock` tersedia, lalu menjalankan `./keinode start` di `$HOME/keinode` (ubah variabel `KEINODE_DIR` di skrip bila proyekmu di tempat lain). Tanpa aplikasi Termux:Boot, folder `~/.termux/boot` tidak pernah dieksekusi — tidak ada cara lain yang jujur di Android standar. Atur juga baterai Termux ke **Unrestricted** agar Android tidak membunuh prosesnya.

## Akses

| Jalur | Cara | Catatan |
|---|---|---|
| HP ini | `http://127.0.0.1:8080` | Bawaan; hanya loopback |
| Jaringan lokal | Mode LAN di Pengaturan, lalu buka alamat IP HP port 8080 | Opt-in; semua perangkat di WiFi yang sama dapat mencoba masuk |
| Internet | Cloudflare Tunnel (Quick Tunnel atau mode token + rute) | Manual penuh; mati bersama server; password kuat wajib |
| Internet sementara | Tunnel Pinggy gratis (`pkg install openssh`): TCP untuk SSH Termux, HTTP untuk panel | ±60 menit lalu putus, alamat berubah tiap sambungan, tanpa penyambungan otomatis; port database diblokir; password kuat wajib |
| Nama lokal | Reverse proxy, mis. `http://blogku.localhost:8090` | Untuk layanan di HP ini; `.localhost` tanpa DNS |
| SSH | Manajer SSH di Pengaturan | Password SSH dibuat dulu dengan `passwd` di Termux (nama pengguna = `whoami`, mis. `u0_a146`); kunci publik opsional yang lebih aman, dikelola panel |

Agar root **Penyimpanan** di Berkas dan Galeri bisa membaca `/sdcard`, jalankan `termux-setup-storage` sekali di Termux dan izinkan akses penyimpanannya; tanpa itu panel menyatakannya jujur dan root Home Termux tetap bekerja seperti biasa.

Konfigurasi lewat variabel lingkungan:

| Variabel | Bawaan | Keterangan |
|---|---|---|
| `PORT` | `8080` | Port panel KeiNode |
| `KEINODE_HOST` | `127.0.0.1` | Alamat yang didengarkan; mengalahkan Mode LAN |
| `KEINODE_ROOT` | `$HOME` | Folder utama Pengelola Berkas |
| `KEINODE_CONFIG_DIR` | `config/` | Folder akun dan pengaturan |
| `KEINODE_DATA_DIR` | `data/` | Folder data runtime |
