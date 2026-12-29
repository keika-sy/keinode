#!/usr/bin/env bash
# Start KeiNode di foreground. Untuk background pakai: ./keinode start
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
step() { printf '%s\n' "${C_BOLD}[$1/$2]${C_RESET} $3"; }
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

if ! check_node_version; then
  exit 1
fi
PORT="${PORT:-8080}"
case "$PORT" in
  ''|*[!0-9]*)
    warn "PORT tidak valid: \"$PORT\" — pakai bilangan bulat 1–65535, mis. PORT=8080 ./start.sh"
    exit 2 ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  warn "PORT tidak valid: \"$PORT\" — pakai bilangan bulat 1–65535, mis. PORT=8080 ./start.sh"
  exit 2
fi
print_banner
ok "Node: $(node -v)"
printf '%s\n' "${C_BOLD}KeiNode: http://127.0.0.1:${PORT}${C_RESET} (foreground — Ctrl+C untuk berhenti)"
exec node server.js
