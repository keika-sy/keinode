#!/data/data/com.termux/files/usr/bin/bash
# KeiNode — script Termux:Boot.
#
# SYARAT: app Termux:Boot harus terpasang (dari sumber yang sama dengan app
# Termux kamu, mis. F-Droid / GitHub releases Termux). Tanpa app itu, folder
# ~/.termux/boot tidak pernah dieksekusi Android — script ini tidak akan jalan.
#
# Cara pasang:
#   mkdir -p ~/.termux/boot
#   cp boot/keinode-boot.sh ~/.termux/boot/
#   chmod +x ~/.termux/boot/keinode-boot.sh
# Lalu reboot HP sekali untuk membuktikan. Buka app Termux:Boot minimal satu
# kali setelah install (syarat Android agar komponen boot-nya aktif).
#
# KEINODE_DIR di bawah ditulis installer ($PWD project saat ./install.sh
# jalan). Nilai bawaan $HOME/keinode hanya untuk salin manual; bila
# project dipindah, jalankan ./install.sh lagi dari folder barunya
# (keinode doctor memverifikasi baris ini menunjuk project yang benar).
KEINODE_DIR="$HOME/keinode"

# Beri waktu sistem & jaringan bangun dulu (maks ~30 detik, tidak memblokir
# selamanya — KeiNode sendiri hanya bind localhost, jaringan hanya perlu
# untuk fitur yang mengakses keluar seperti tunnel).
sleep 5
for i in 1 2 3 4 5; do
  if ping -c 1 -W 2 1.1.1.1 >/dev/null 2>&1; then break; fi
  sleep 5
done

# Cegah Android membekukan Termux (best-effort, abaikan bila tidak tersedia).
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

if [ -x "$KEINODE_DIR/keinode" ]; then
  cd "$KEINODE_DIR" && ./keinode start
else
  echo "keinode-boot: $KEINODE_DIR/keinode tidak ditemukan — KeiNode tidak dijalankan." >&2
fi
