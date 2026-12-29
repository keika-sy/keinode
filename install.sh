#!/usr/bin/env bash
# Installer KeiNode untuk Termux — di luar Termux cuma memberi panduan, tidak memaksa.
set -e
# Temukan folder project walau dipanggil lewat symlink $PREFIX/bin/keinode
# (v0.34.1): ikuti rantai symlink manual — readlink satu langkah itu
# portabel, readlink -f tidak dijamin ada di semua coreutils.
_keinode_self="$0"
case "$_keinode_self" in
  */*) ;;
  *) _keinode_found="$(command -v "$_keinode_self" 2>/dev/null || true)"
     [ -n "$_keinode_found" ] && _keinode_self="$_keinode_found" ;;
esac
while [ -L "$_keinode_self" ]; do
  _keinode_dir="$(cd "$(dirname "$_keinode_self")" && pwd)"
  _keinode_target="$(readlink "$_keinode_self")"
  case "$_keinode_target" in
    /*) _keinode_self="$_keinode_target" ;;
    *) _keinode_self="$_keinode_dir/$_keinode_target" ;;
  esac
done
cd "$(dirname "$_keinode_self")"

# --- Console pemasangan (v0.46.0): banner smslant hijau yang sama
# dengan terminal web, langkah [n/total], cek ok/warn/fail berwarna.
# Warna HANYA bila stdout terminal sungguhan dan NO_COLOR tidak
# disetel (pipe/redirect/log = teks polos tanpa kode ANSI).
if [ -t 1 ] && [ -z "${NO_COLOR+x}" ] && [ "${TERM:-}" != "dumb" ]; then
  C_GREEN=$(printf '\033[32m'); C_YELLOW=$(printf '\033[33m'); C_RED=$(printf '\033[31m')
  C_DIM=$(printf '\033[90m'); C_BOLD=$(printf '\033[1m'); C_RESET=$(printf '\033[0m')
else
  C_GREEN=''; C_YELLOW=''; C_RED=''; C_DIM=''; C_BOLD=''; C_RESET=''
fi
keinode_version() {
  sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json 2>/dev/null | head -n 1
}
print_banner() {
  printf '%s\n' "${C_GREEN}   __ ___________  ______  ___  ____${C_RESET}"
  printf '%s\n' "${C_GREEN}  / //_/ __/  _/ |/ / __ \\/ _ \\/ __/${C_RESET}"
  printf '%s\n' "${C_GREEN} / ,< / _/_/ //    / /_/ / // / _/${C_RESET}"
  printf '%s\n' "${C_GREEN}/_/|_/___/___/_/|_/\\____/____/___/${C_RESET}"
  printf '%s\n' "${C_DIM}v$(keinode_version) ${C_GREEN}|${C_DIM} KEINODE${C_RESET}"
}
# Langkah + progress bar (v0.47.0): bar hanya terminal sungguhan,
# pipe/NO_COLOR tetap teks polos [n/total] seperti sebelumnya.
step() {
  if [ -t 1 ] && [ -z "${NO_COLOR+x}" ] && [ "${TERM:-}" != "dumb" ]; then
    _bar=''; _i=0
    while [ "$_i" -lt "$2" ]; do
      if [ "$_i" -lt "$1" ]; then _bar="${_bar}█"; else _bar="${_bar}░"; fi
      _i=$((_i + 1))
    done
    printf '%s\n' "${C_BOLD}[$1/$2]${C_RESET} ${C_GREEN}${_bar}${C_RESET} $3"
  else
    printf '%s\n' "${C_BOLD}[$1/$2]${C_RESET} $3"
  fi
}
ok() { printf '%s\n' "${C_GREEN}[ok]${C_RESET} $*"; }
warn() { printf '%s\n' "${C_YELLOW}[!]${C_RESET} $*" >&2; }
info() { printf '%s\n' "${C_DIM}[info]${C_RESET} $*"; }

# Penjaga versi Node (v0.31.1): KeiNode mendukung Node >= 13 (HP lama
# pemilik mentok di Node v13.0.0, kode server di-backport ke sana).
# Di bawah 13 ditolak dengan pesan jelas. Periksa `node -v` di shell,
# sebelum Node menjalankan kode apa pun.
check_node_version() {
  if ! command -v node >/dev/null 2>&1; then
    warn "Node.js tidak ditemukan. KeiNode butuh Node.js >= 13." >&2
    echo "    Di Termux, pasang dengan:" >&2
    echo "      pkg install -y nodejs" >&2
    return 1
  fi
  NODE_VERSION="$(node -v 2>/dev/null)"
  NODE_MAJOR="$(printf '%s' "$NODE_VERSION" | sed -n 's/^v\([0-9][0-9]*\).*/\1/p')"
  if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 13 ]; then
    warn "Node.js terlalu lama: ${NODE_VERSION:-tidak diketahui}." >&2
    echo "    KeiNode butuh Node.js >= 13." >&2
    echo "    Di Termux, perbarui dengan:" >&2
    echo "      pkg update && pkg upgrade nodejs" >&2
    echo "    lalu jalankan lagi perintah ini." >&2
    return 1
  fi
}

print_banner
echo ""
step 1 5 "Memeriksa lingkungan"
if [ -n "$PREFIX" ] || [ -d /data/data/com.termux ]; then
  ok "Termux terdeteksi ($PREFIX)"
else
  info "Bukan Termux. KeiNode tetap bisa jalan di Linux/Node biasa: pastikan Node >= 13 lalu ./start.sh"
fi

if ! command -v node >/dev/null 2>&1; then
  if [ -n "$PREFIX" ]; then
    step 2 5 "Memasang Node.js via pkg (belum ada)"
    pkg install -y nodejs git
  else
    warn "Node.js tidak ditemukan. Install Node >= 13 dulu (di Termux: pkg install nodejs)."
    exit 1
  fi
fi
step 2 5 "Memeriksa Node.js (>= 13)"
if ! check_node_version; then
  exit 1
fi
ok "Node: $(node -v)"

step 3 5 "Menyiapkan folder config/ dan data/"
mkdir -p config data
chmod +x start.sh keinode boot/keinode-boot.sh || true

step 4 5 "Memasang perintah keinode (dari mana saja)"
# --- Perintah `keinode` dari mana saja (v0.34.1) ---
# Di Termux, $PREFIX/bin ada di PATH: symlink ke CLI project membuat
# `keinode start` jalan dari folder mana pun, tanpa cd ~/keinode dulu.
# Idempoten; berkas biasa milik orang lain tidak pernah ditimpa.
BIN_INSTALLED=0
if [ -n "${PREFIX:-}" ] && [ -d "$PREFIX/bin" ]; then
  BIN_LINK="$PREFIX/bin/keinode"
  BIN_TARGET="$PWD/keinode"
  if [ -L "$BIN_LINK" ]; then
    BIN_OLD="$(readlink "$BIN_LINK")"
    if [ "$BIN_OLD" = "$BIN_TARGET" ]; then
      BIN_INSTALLED=1
      ok "Perintah keinode sudah terpasang: $BIN_LINK -> $BIN_TARGET"
    elif ln -sfn "$BIN_TARGET" "$BIN_LINK" 2>/dev/null; then
      BIN_INSTALLED=1
      ok "Perintah keinode diperbarui: $BIN_LINK -> $BIN_TARGET (sebelumnya: $BIN_OLD)"
    else
      warn "Gagal memperbarui symlink $BIN_LINK — pakai ./keinode dari folder ini."
    fi
  elif [ -e "$BIN_LINK" ]; then
    warn "$BIN_LINK sudah ada dan bukan symlink — tidak ditimpa."
    echo "    Bila itu bukan berkas penting, hapus sendiri (rm $BIN_LINK) lalu jalankan lagi ./install.sh"
  elif ln -s "$BIN_TARGET" "$BIN_LINK" 2>/dev/null; then
    BIN_INSTALLED=1
    ok "Perintah keinode terpasang: $BIN_LINK -> $BIN_TARGET"
  else
    warn "Gagal membuat symlink $BIN_LINK — pakai ./keinode dari folder ini."
  fi
elif [ -n "${PREFIX:-}" ]; then
  info "$PREFIX/bin tidak ditemukan — perintah keinode tidak dipasang; pakai ./keinode dari folder ini."
fi

step 5 5 "Autostart Termux:Boot"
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
  # KEINODE_DIR ditulis $PWD project ini saat install (v0.47.1):
  # project di folder mana pun tetap autostart; memindah project =
  # jalankan ./install.sh lagi (keinode doctor memverifikasinya).
  _boot_tmp="$BOOT_DIR/.keinode-boot.sh.tmp-$$"
  _boot_dir_esc="$(printf '%s' "$PWD" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\$/\\$/g; s/`/\\`/g; s/&/\\&/g; s/|/\\|/g')"
  sed "s|^KEINODE_DIR=.*|KEINODE_DIR=\"$_boot_dir_esc\"|" boot/keinode-boot.sh > "$_boot_tmp"
  chmod +x "$_boot_tmp"
  mv "$_boot_tmp" "$BOOT_DIR/keinode-boot.sh"
  ok "Termux:Boot: boot/keinode-boot.sh disalin ke $BOOT_DIR/ (KEINODE_DIR=$PWD) — KeiNode akan start otomatis setelah reboot."
else
  info "Termux:Boot tidak terdeteksi — autostart setelah reboot BELUM aktif."
  echo "       Mau aktif? Pasang app Termux:Boot (sumber yang sama dengan Termux kamu), buka sekali,"
  echo "       lalu jalankan lagi ./install.sh dari folder ini supaya KEINODE_DIR tertulis benar."
fi
echo ""
printf '%s\n' "${C_BOLD}Ringkasan:${C_RESET} KeiNode v$(keinode_version) siap di $PWD"
if [ "$BIN_INSTALLED" = "1" ]; then
  echo "Selesai. Jalankan dari mana saja:  keinode start   (atau ./start.sh untuk foreground)"
  echo "Perintah lain: keinode (menu) | keinode status | keinode doctor | keinode logs -f | keinode stop"
  echo "Mau melepas perintahnya:  rm $PREFIX/bin/keinode"
else
  echo "Selesai. Jalankan:  ./start.sh   (atau: ./keinode start)"
fi
echo "Lalu buka URL yang ditampilkan dan buat akun pertama (setup)."
echo "Password TIDAK punya default — yang kamu buat saat setup itulah satu-satunya."
