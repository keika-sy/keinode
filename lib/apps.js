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

  // Probe satu URL lokal: true bila server apa pun menjawab (kode status berapa pun),
  // false bila koneksi ditolak / timeout.
  function probe(port, checkPath) {
    return new Promise((resolve) => {
      const rq = http.get({ host: '127.0.0.1', port, path: checkPath || '/', timeout: PROBE_TIMEOUT_MS }, (res) => {
        res.resume();
        resolve(true);
      });
      rq.on('timeout', () => { rq.destroy(); resolve(false); });
      rq.on('error', () => resolve(false));
    });
  }

  const processName = (entry) => 'app-' + entry.id;

  async function enrich(entry) {
    const base = { ...entry, process: undefined };
    if (entry.kind === 'detected') {
      const online = await probe(entry.port, entry.checkPath);
      return { ...base, status: online ? 'online' : 'offline' };
    }
    if (entry.kind === 'managed') {
      const name = processName(entry);
      const reg = processes.list().find((x) => x.name === name);
      const running = !!reg && reg.status === 'running';
      const reachable = running ? await probe(entry.port, entry.checkPath) : null;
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
      const reachable = running ? await probe(entry.port, entry.checkPath) : null;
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
    if (!entry) throw new Error('App tidak ditemukan di katalog');
    if (entry.kind === 'managed') {
      if (!entry.process) throw new Error(`App "${entry.name}" tidak punya definisi proses`);
      return entry;
    }
    if (entry.kind === 'installable') {
      if (!installer || !installer.isInstalled(id)) {
        throw new Error(`App "${entry.name}" belum terpasang — pasang dulu lewat installer di kartunya`);
      }
      return entry;
    }
    throw new Error(`App "${entry.name}" tidak dikelola KeiNode (kind=${entry.kind}) — tidak bisa di-start/stop dari sini`);
  }

  async function startApp(id) {
    const entry = findManaged(id);
    const name = processName(entry);
    // Daftarkan ke registry proses saat pertama kali di-start. Untuk
    // installable, definisi start datang dari installer (path dinamis).
    if (!processes.list().some((x) => x.name === name)) {
      const def = entry.kind === 'managed'
        ? { command: entry.process.command, cwd: entry.process.cwd }
        : installer.getStartDef(id);
      if (!def) throw new Error(`Definisi start app "${entry.name}" tidak ditemukan`);
      processes.register({ name, command: def.command, cwd: def.cwd });
    }
    processes.start(name);
    return enrich(entry);
  }

  async function stopApp(id) {
    const entry = findManaged(id);
    await processes.stop(processName(entry)); // stop() async (v0.11.1): menunggu exit beneran; toleran bila belum jalan
    return enrich(entry);
  }

  async function uninstallApp(id) {
    const entry = catalog.find((a) => a.id === id);
    if (!entry) throw new Error('App tidak ditemukan di katalog');
    if (entry.kind !== 'installable' || !installer) {
      throw new Error(`App "${entry.name}" bukan app installer — tidak bisa dihapus dari sini`);
    }
    await installer.uninstall(id); // async sejak v0.11.4 (N3): menunggu stop proses tuntas
    return enrich(entry);
  }

  return { getAppsStatus, startApp, stopApp, uninstallApp };
}
module.exports = { createApps };
