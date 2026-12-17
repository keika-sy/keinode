#!/usr/bin/env bash
# Installer KeiNode untuk Termux — di luar Termux cuma memberi panduan, tidak memaksa.
set -e
cd "$(dirname "$0")"

# Penjaga versi Node (v0.31.1): KeiNode mendukung Node >= 13 (HP lama
# pemilik mentok di Node v13.0.0, kode server di-backport ke sana).
# Di bawah 13 ditolak dengan pesan jelas. Periksa `node -v` di shell,
# sebelum Node menjalankan kode apa pun.
check_node_version() {
  if ! command -v node >/dev/null 2>&1; then
    echo "[!] Node.js tidak ditemukan. KeiNode butuh Node.js >= 13." >&2
    echo "    Di Termux, pasang dengan:" >&2
    echo "      pkg install -y nodejs" >&2
    return 1
  fi
  NODE_VERSION="$(node -v 2>/dev/null)"
  NODE_MAJOR="$(printf '%s' "$NODE_VERSION" | sed -n 's/^v\([0-9][0-9]*\).*/\1/p')"
  if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 13 ]; then
    echo "[!] Node.js terlalu lama: ${NODE_VERSION:-tidak diketahui}." >&2
    echo "    KeiNode butuh Node.js >= 13." >&2
    echo "    Di Termux, perbarui dengan:" >&2
    echo "      pkg update && pkg upgrade nodejs" >&2
    echo "    lalu jalankan lagi perintah ini." >&2
    return 1
  fi
}

echo "=== KeiNode Installer ==="
if [ -n "$PREFIX" ] || [ -d /data/data/com.termux ]; then
  echo "[ok] Termux terdeteksi ($PREFIX)"
else
  echo "[info] Bukan Termux. KeiNode tetap bisa jalan di Linux/Node biasa: pastikan Node >= 13 lalu ./start.sh"
fi

if ! command -v node >/dev/null 2>&1; then
  if [ -n "$PREFIX" ]; then
    echo "[*] Node.js belum ada, menginstall via pkg..."
    pkg install -y nodejs git
  else
    echo "[!] Node.js tidak ditemukan. Install Node >= 13 dulu (di Termux: pkg install nodejs)."
    exit 1
  fi
fi
if ! check_node_version; then
  exit 1
fi
echo "[ok] Node: $(node -v)"

mkdir -p config data
chmod +x start.sh keinode boot/keinode-boot.sh || true

# --- Termux:Boot (autostart KeiNode setelah HP reboot) ---
# Hanya dikopi bila folder boot memang ada, atau app Termux:Boot terdeteksi.
# Tidak pernah menghapus apa pun; bila tidak ada, cukup cetak petunjuknya.
BOOT_DIR="$HOME/.termux/boot"
BOOT_DETECTED=0
[ -d "$BOOT_DIR" ] && BOOT_DETECTED=1
if [ "$BOOT_DETECTED" = "0" ] && command -v pm >/dev/null 2>&1; then
  pm list packages 2>/dev/null | grep -q 'com.termux.boot' && BOOT_DETECTED=1 || true
fi
if [ "$BOOT_DETECTED" = "1" ]; then
  mkdir -p "$BOOT_DIR"
  cp boot/keinode-boot.sh "$BOOT_DIR/keinode-boot.sh"
  chmod +x "$BOOT_DIR/keinode-boot.sh"
  echo "[ok] Termux:Boot: boot/keinode-boot.sh disalin ke $BOOT_DIR/ — KeiNode akan start otomatis setelah reboot."
else
  echo "[info] Termux:Boot tidak terdeteksi — autostart setelah reboot BELUM aktif."
  echo "       Mau aktif? Pasang app Termux:Boot (sumber yang sama dengan Termux kamu),"
  echo "       lalu jalankan:  mkdir -p ~/.termux/boot && cp boot/keinode-boot.sh ~/.termux/boot/ && chmod +x ~/.termux/boot/keinode-boot.sh"
fi
echo ""
echo "Selesai. Jalankan:  ./start.sh   (atau: ./keinode start)"
echo "Lalu buka URL yang ditampilkan dan buat akun pertama (setup)."
echo "Password TIDAK punya default — yang kamu buat saat setup itulah satu-satunya."
