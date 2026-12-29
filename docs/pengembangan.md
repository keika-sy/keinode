# Pengembangan

> Bagian dari dokumentasi KeiNode. Informasi lengkap ada di [README](../README.md); dokumen ini pendamping per topik.

```bash
npm test
```

Smoke test menjalankan server sungguhan di port ephemeral (dipilih bebas sesaat sebelum spawn, bukan port tetap) dengan folder config/data/HOME sementara dan env daftar-putih, lalu memeriksa alur akun dan masuk, Berkas dan editor, Panel Server, Hosting, Aplikasi dan pemasang, runtime, database, tunnel dan rute, reverse proxy, SSH, backup dan pemulihan, keamanan (penguncian masuk, kurungan berkas, kebocoran rahasia, adopsi proses), serta struktur dan microcopy antarmuka. Notifikasi dimatikan total selama tes (`KEINODE_TEST=1`) dan stub `termux-notification` harus tetap kosong. Total saat ini: **836 pemeriksaan** (jumlahnya dikunci assert di akhir suite).

Konvensi project:

- Nol dependensi runtime; kode baru harus terbaca dan tidak disamarkan.
- Label jujur: batas dan kegagalan dinyatakan apa adanya di UI.
- Setiap fitur atau perbaikan disertai penjaga smoke test.
- Repo ini sumber kebenaran; state khusus HP (`config/`, `data/`) tidak pernah masuk repo.

## Kontribusi

KeiNode sudah rilis publik sejak v0.27.6. Laporan bug dan usulan fitur dicatat lewat issue di repo; perubahan kode mengikuti konvensi di atas — nol dependensi, kode terbaca, label jujur, dan penjaga smoke test untuk setiap perubahan perilaku.
