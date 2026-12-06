#!/usr/bin/env bash
# Start KeiNode di foreground. Untuk background pakai: ./keinode start
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8080}"
echo "KeiNode: http://127.0.0.1:${PORT}"
exec node server.js
