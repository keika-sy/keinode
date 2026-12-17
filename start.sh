#!/usr/bin/env bash
# Start KeiNode di foreground. Untuk background pakai: ./keinode start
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

if ! check_node_version; then
  exit 1
fi
PORT="${PORT:-8080}"
echo "KeiNode: http://127.0.0.1:${PORT}"
exec node server.js
