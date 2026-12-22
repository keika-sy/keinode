'use strict';
// App Center — katalog apps/catalog.json diperkaya status LIVE:
// - kind 'detected'   : status dari probe HTTP ke port-nya (online/offline). Tidak dikelola.
// - kind 'managed'    : dijalankan/dihentikan lewat registry lib/processes.js
//                       (nama proses tetap: 'app-<id>'), status dari registry itu.
// - kind 'installable': app yang dipasang installer sungguhan (lib/installer.js,
//                       v0.11.0). Belum terpasang -> status 'not-installed' /
//                       'installing' / 'install-failed' dari state installer;
//                       sesudah terpasang berperilaku seperti 'managed'
//                       (proses 'app-<id>' yang didaftarkan installer).
// - kind 'planned'    : belum ada apa-apa — status selalu 'planned', tanpa tombol palsu.
const fs = require('fs');
const path = require('path');
const http = require('http');

const PROBE_TIMEOUT_MS = 800;

function createApps(catalogFile, processes, installer) {
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));

  // Penanda isi per aplikasi dikenal (temuan 48): aplikasi lain yang
  // kebetulan menempati port yang sama tidak boleh terbaca "online".
  // 9Router tidak punya penanda stabil yang diketahui — probenya
  // tetap generik dan itu batas jujurnya.
  const PROBE_MARKERS = {
    nextcloud: /"installed"\s*:/,
    filebrowser: /filebrowser/i,
    syncthing: /syncthing/i,
    'python-fileserver': /directory listing|python/i,
  };
  function probe(port, checkPath, appId) {
    const marker = PROBE_MARKERS[appId] || null;
    return new Promise((resolve) => {
      const rq = http.get({ host: '127.0.0.1', port, path: checkPath || '/', timeout: PROBE_TIMEOUT_MS }, (res) => {
        if (!marker) { res.resume(); resolve(true); return; }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total <= 64 * 1024) chunks.push(c);
          if (total > 64 * 1024) { try { rq.destroy(); } catch { /* abaikan */ } }
        });
        const finish = () => {
          const text = Buffer.concat(chunks).toString('utf8')
            + ' ' + String(res.headers.server || '');
          resolve(marker.test(text));
        };
        res.on('end', finish);
        res.on('error', finish);
        res.on('close', finish);
      });
      rq.on('timeout', () => { rq.destroy(); resolve(false); });
      rq.on('error', () => resolve(false));
    });
  }

  const processName = (entry) => 'app-' + entry.id;

  async function enrich(entry) {
    const base = { ...entry, process: undefined };
    if (entry.kind === 'detected') {
      const online = await probe(entry.port, entry.checkPath, entry.id);
      return { ...base, status: online ? 'online' : 'offline' };
    }
    if (entry.kind === 'managed') {
      const name = processName(entry);
      const reg = processes.list().find((x) => x.name === name);
      const running = !!reg && reg.status === 'running';
      const reachable = running ? await probe(entry.port, entry.checkPath, entry.id) : null;
      return { ...base, status: running ? 'running' : 'stopped', processName: name, reachable };
    }
    if (entry.kind === 'installable') {
      const info = installer
        ? installer.getInstallInfo(entry.id)
        : { installed: false, state: 'idle', stage: null, stageLabel: null, stages: null, error: null };
      const install = {
        ...(entry.install || {}),
        state: info.state, stage: info.stage, stageLabel: info.stageLabel,
        stageStates: info.stages || null, error: info.error || null, installed: !!info.installed,
      };
      // Sertakan ekor log saat memasang/gagal supaya kartu bisa menampilkannya.
      if (installer && (info.state === 'running' || info.state === 'failed')) {
        install.logTail = installer.getStatus(entry.id).logTail;
      }
      if (!info.installed) {
        const status = info.state === 'running' ? 'installing' : info.state === 'failed' ? 'install-failed' : 'not-installed';
        return { ...base, install, status };
      }
      const name = processName(entry);
      const reg = processes.list().find((x) => x.name === name);
      const running = !!reg && reg.status === 'running';
      const reachable = running ? await probe(entry.port, entry.checkPath, entry.id) : null;
      return { ...base, install, status: running ? 'running' : 'stopped', processName: name, reachable };
    }
    // planned (dan kind tak dikenal) — jujur: belum tersedia.
    return { ...base, status: 'planned' };
  }

  async function getAppsStatus() {
    return Promise.all(catalog.map(enrich));
  }

  function findManaged(id) {
    const entry = catalog.find((a) => a.id === id);
    if (!entry) throw new Error('Aplikasi tidak ditemukan');
    if (entry.kind === 'managed') {
      if (!entry.process) throw new Error(`Aplikasi "${entry.name}" tidak dapat dijalankan dari sini`);
      return entry;
    }
    if (entry.kind === 'installable') {
      if (!installer || !installer.isInstalled(id)) {
        throw new Error(`Aplikasi "${entry.name}" belum terpasang — pasang dulu dari kartunya`);
      }
      return entry;
    }
    throw new Error(`Aplikasi "${entry.name}" tidak dikelola KeiNode`);
  }

  async function startApp(id) {
    const entry = findManaged(id);
    const name = processName(entry);
    // Definisi start yang diharapkan SELALU dihitung ulang dari
    // katalog/installer (temuan 47): entri registry yang sudah ada
    // tidak dipercaya apa adanya — registry yang diubah tangan /
    // restore lama bisa menunjuk binary lain dengan nama app-*.
    const def = entry.kind === 'managed'
      ? { command: entry.process.command, cwd: entry.process.cwd }
      : installer.getStartDef(id);
    if (!def || !Array.isArray(def.command) || !def.command.length) {
      throw new Error(`Aplikasi "${entry.name}" tidak dapat dijalankan dari sini`);
    }
    // Binary absolut wajib ada + dapat dieksekusi sebelum start.
    const bin = def.command[0];
    if (typeof bin === 'string' && bin.includes('/')) {
      let ok = false;
      try { fs.accessSync(bin, fs.constants.X_OK); ok = fs.statSync(bin).isFile(); } catch { ok = false; }
      if (!ok) throw new Error(`Program ${entry.name} tidak ditemukan di lokasi yang diharapkan — pasang ulang dari kartunya`);
    }
    const existing = processes.list().find((x) => x.name === name);
    if (!existing) {
      processes.register({ name, command: def.command, cwd: def.cwd }, { internal: true });
    } else if (JSON.stringify(existing.command) !== JSON.stringify(def.command)
      || (existing.cwd || undefined) !== (def.cwd || undefined)) {
      if (existing.status === 'running') {
        throw new Error(`Definisi proses ${entry.name} di registry tidak cocok dengan katalog — hentikan dulu, lalu start lagi agar diperbaiki`);
      }
      processes.update({ name, command: def.command, cwd: def.cwd }, { internal: true });
    }
    processes.start(name, { internal: true });
    return enrich(entry);
  }

  async function stopApp(id) {
    const entry = findManaged(id);
    await processes.stop(processName(entry), { internal: true }); // stop() async (v0.11.1): menunggu exit beneran; toleran bila belum jalan
    return enrich(entry);
  }

  async function uninstallApp(id) {
    const entry = catalog.find((a) => a.id === id);
    if (!entry) throw new Error('Aplikasi tidak ditemukan');
    if (entry.kind !== 'installable' || !installer) {
      throw new Error(`Aplikasi "${entry.name}" tidak dapat dihapus dari sini`);
    }
    await installer.uninstall(id); // async sejak v0.11.4 (N3): menunggu stop proses tuntas
    return enrich(entry);
  }

  return { getAppsStatus, startApp, stopApp, uninstallApp };
}
module.exports = { createApps };
