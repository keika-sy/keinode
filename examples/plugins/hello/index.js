'use strict';
// Plugin contoh KeiNode (v0.31.0) — "Halo Status".
//
// Plugin berjalan di dalam proses KeiNode dengan hak panel itu
// sendiri (bukan sandbox). Izin di manifest.json membatasi API resmi
// di bawah ini saja. Salin folder ini ke data/plugins/hello/ lalu
// Pindai Ulang + Aktifkan di Pengaturan > Plugin.
module.exports = function register(api) {
  const startedAt = Date.now();

  api.registerCard({
    title: 'Halo dari plugin',
    handler: () => {
      const menit = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
      return `Plugin contoh aktif sejak ${menit} menit lalu di KeiNode v${api.version}. Kartu ini dirender plugin, teksnya selalu di-escape panel.`;
    },
  });

  api.registerMenu({ label: 'Status plugin contoh', path: 'status' });

  api.route('GET', 'status', () => ({
    ok: true,
    plugin: api.id,
    keinodeVersion: api.version,
    activeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  }));

  api.log('plugin contoh dimuat');
};
