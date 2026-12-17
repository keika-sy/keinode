# Roadmap

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

## Berikutnya

- [ ] Pembuktian pemasangan **Syncthing** dan **Nextcloud** ujung-ke-ujung di HP pemilik (installer sudah ada, vonis perangkat belum).
- [ ] **Vaultwarden** sebagai installer eksperimental terpandu (riset: berisiko — tidak ada binary resmi dan tidak ada di repo Termux; bukan sekali ketuk).
- [x] Rilis publik: repositori publik sejak v0.27.6, demo GitHub Pages, dan catatan rilis per versi di CHANGELOG.

## Diputuskan Tidak

- **Hosting PHP** — tidak dipilih pemilik; PHP hanya runtime, Hosting tetap situs statis.
- **Immich** — tidak dapat dijalankan di Termux (butuh Docker, ekstensi VectorChord, RAM ≥ 6 GB). Bukti: [riset installer aplikasi](app-installer-research.md).
- **Jellyfin dan Seafile** — tidak layak di Termux, tidak masuk katalog.
