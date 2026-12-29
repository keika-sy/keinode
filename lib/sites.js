'use strict';
// Hosting — cPanel mini untuk SITUS STATIS (v0.12.0). Pemilik membuat
// "situs" (nama + folder di dalam jail file manager); tiap situs
// dilayani server statis mandiri (lib/site-server.js) di port-nya
// sendiri, dan dikelola persis seperti proses KeiNode lain lewat
// lib/processes.js (nama proses: 'hosting-<id>').
//
// Aturan jujur:
// - Hanya situs statis (HTML/CSS/JS/aset). PHP & server-side lain di
//   luar cakupan — label UI mengatakannya apa adanya.
// - Menghapus situs menghentikan + mencabut prosesnya, tetapi folder
//   dan isi situs TIDAK ikut dihapus.
// - Port otomatis dialokasikan dari rentang 8100–8199: pertama yang
//   bebas — tidak dipakai situs lain dan tidak muncul di command
//   proses terdaftar mana pun. Pemilik juga boleh memilih port
//   sendiri (v0.12.1): bilangan bulat 1024–65535, BUKAN port yang
//   dicadangkan layanan KeiNode lain, dan tidak sedang dipakai situs
//   lain / diklaim proses terdaftar — selain itu ditolak 400.
// - Host listen mengikuti pengaturan Mode LAN SAAT situs di-start
//   (lanMode -> 0.0.0.0, selain itu 127.0.0.1), sama seperti server
//   utama; definisi proses diselaraskan tiap start supaya perubahan
//   Mode LAN ikut terbawa pada start berikutnya.
// Store: data/sites.json { sites: [{id, name, root, port, autostart,
// createdAt}] } — root disimpan relatif terhadap root file manager,
// penulisan atomik (tmp + rename) seperti store lain.
const fs = require('fs');
const { tempPathFor, rmrfSync } = require('./compat');
const { extractArchive } = require('./archive');
const path = require('path');
const crypto = require('crypto');
const { assertPortNotReserved, reservedPortLabel } = require('./ports');

const PORT_MIN = 8100;
const PORT_MAX = 8199;
// Port milik layanan KeiNode sendiri tidak boleh dipakai situs —
// tabel bersamanya di lib/ports.js (panel dinamis, proxy, SSH,
// MariaDB, PostgreSQL, Nextcloud, Filebrowser, Syncthing, 9Router).
const SITE_SERVER = path.join(__dirname, 'site-server.js');

function createSites(dataDir, { files, processes, getLanMode, getLanIp, configDir, homeDir, panelPort = 8080, getProxyPort, getSshPort, getWebdavPort }) {
  const file = path.join(dataDir, 'sites.json');

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const arr = raw && Array.isArray(raw.sites) ? raw.sites : [];
      return arr.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.root === 'string' && Number.isInteger(s.port));
    } catch { return []; }
  }
  function save(sites) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify({ sites }, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  const processName = (site) => 'hosting-' + site.id;

  // Folder sensitif yang TIDAK BOLEH jadi root situs (situs dilayani
  // TANPA autentikasi): folder config/data KeiNode dan .ssh. Root
  // situs juga tidak boleh folder utama Berkas itu sendiri, tidak
  // boleh di dalam folder sensitif, dan tidak boleh MEMUAT folder
  // sensitif (melayani folder induknya sama saja membuka isinya,
  // mis. root = folder KeiNode yang memuat config/auth.json).
  // Semua perbandingan realpath supaya symlink tidak bisa menyelinap.
  function canonical(p) {
    try { return fs.realpathSync(p); } catch { return path.resolve(String(p)); }
  }
  function sensitiveDirs() {
    const dirs = [dataDir, configDir,
      homeDir ? path.join(homeDir, '.ssh') : null,
      path.join(files.root, '.ssh')].filter(Boolean);
    return [...new Set(dirs.map(canonical))];
  }
  const insideOrEq = (base, abs) => abs === base || abs.startsWith(base + path.sep);
  function validateSiteRoot(abs) {
    const real = canonical(abs);
    const jailRoot = canonical(files.root);
    if (real === jailRoot) {
      throw new Error('Folder utama Berkas tidak boleh jadi root situs — situs dilayani tanpa login, buat subfolder khusus situs dulu');
    }
    if (typeof files.isInProtectedSubtree === 'function' && files.isInProtectedSubtree(real)) {
      throw new Error('Folder config/data KeiNode tidak boleh dilayani sebagai situs');
    }
    if (typeof files.isSecretPath === 'function' && files.isSecretPath(real)) {
      throw new Error('Folder itu memuat berkas rahasia KeiNode dan tidak boleh dilayani sebagai situs');
    }
    for (const dir of sensitiveDirs()) {
      if (insideOrEq(dir, real) || insideOrEq(real, dir)) {
        throw new Error('Folder sensitif (config/data KeiNode atau .ssh) tidak boleh dilayani sebagai situs');
      }
    }
    // Root situs tidak boleh folder titik / di dalam folder titik
    // (.git, .ssh, .config...): isinya memang tidak disajikan
    // site-server, tetapi root seperti itu hampir pasti salah pilih
    // folder proyek — tolak di pintu buat/start (v0.32.0 temuan 4).
    const relSegs = path.relative(jailRoot, real).split(path.sep).filter(Boolean);
    if (relSegs.some((seg) => seg.length > 1 && seg.startsWith('.'))) {
      throw new Error('Folder diawali titik (mis. .git atau .ssh) tidak boleh jadi root situs — pilih folder situs biasa');
    }
    return real;
  }

  // Port yang "terpakai" oleh registry proses: nilai sesudah --port/-p,
  // bentuk --port=N, atau argumen angka polos di dalam rentang situs —
  // supaya situs baru tidak dialokasikan ke port yang sudah diklaim
  // proses terdaftar (yang mungkin sedang berhenti saat ini).
  function scanCmdPorts(cmd) {
    const ports = [];
    const arr = Array.isArray(cmd) ? cmd : [];
    for (let i = 0; i < arr.length; i++) {
      const a = String(arr[i]);
      if ((a === '--port' || a === '-p') && arr[i + 1] !== undefined && /^\d+$/.test(String(arr[i + 1]))) ports.push(Number(arr[i + 1]));
      else if (/^--port=\d+$/.test(a)) ports.push(Number(a.slice('--port='.length)));
      else if (/^\d+$/.test(a)) { const n = Number(a); if (n >= PORT_MIN && n <= PORT_MAX) ports.push(n); }
    }
    return ports;
  }

  function registryPorts() {
    const used = new Set();
    for (const d of processes.list()) {
      for (const p of scanCmdPorts(d.command)) used.add(p);
      // env PORT tidak terlihat di command (dan nilai env ditopeng API),
      // tetapi describe().port sudah mengangkatnya dari env PORT.
      if (Number.isInteger(d.port)) used.add(d.port);
    }
    return used;
  }

  // Nama proses terdaftar yang mengklaim port ini (untuk pesan error).
  function registryPortOwner(port) {
    for (const d of processes.list()) {
      if (scanCmdPorts(d.command).includes(port) || d.port === port) return d.name;
    }
    return null;
  }

  function portOpts() {
    return {
      panelPort,
      proxyPort: typeof getProxyPort === 'function' ? getProxyPort() : undefined,
      sshPort: typeof getSshPort === 'function' ? getSshPort() : undefined,
      webdavPort: typeof getWebdavPort === 'function' ? getWebdavPort() : undefined,
    };
  }

  function allocatePort(sites) {
    const used = registryPorts();
    for (const s of sites) used.add(s.port);
    for (let p = PORT_MIN; p <= PORT_MAX; p++) if (!used.has(p) && !reservedPortLabel(p, portOpts())) return p;
    throw new Error(`Rentang port situs (${PORT_MIN}–${PORT_MAX}) habis — hapus situs lama dulu`);
  }

  // Validasi port pilihan pemilik (v0.12.1). Mengembalikan port yang
  // lolos, atau melempar Error berpesan jelas (route mengubahnya 400).
  function validateCustomPort(sites, raw, excludeId) {
    const port = typeof raw === 'number' ? raw : (/^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : NaN);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error('Port harus bilangan bulat antara 1024–65535 (atau kosongkan untuk port otomatis)');
    }
    assertPortNotReserved(port, portOpts());
    const clash = sites.find((s) => s.port === port && s.id !== excludeId);
    if (clash) throw new Error(`Port ${port} sudah dipakai situs "${clash.name}" — pilih port lain`);
    const owner = registryPortOwner(port);
    // Redeploy situs yang sama boleh mempertahankan port-nya sendiri
    // (proses hosting-<id> memang mengklaim port itu).
    if (owner && owner !== 'hosting-' + excludeId) throw new Error(`Port ${port} sudah dipakai server "${owner}" — pilih port lain`);
    return port;
  }

  // Root kanonik situs tersimpan, atau null bila root-nya kini tidak
  // dapat diresolusi (folder hilang/symlink kabur) — untuk deteksi
  // tabrakan root tanpa menjatuhkan operasi situs lain.
  function storedRootReal(site) {
    try { return canonical(files.resolveSafe(site.root)); } catch { return null; }
  }
  function assertRootNotDuplicated(sites, abs, excludeId) {
    const real = canonical(abs);
    const clash = sites.find((x) => x.id !== excludeId && storedRootReal(x) === real);
    if (clash) {
      throw new Error(`Folder itu sudah menjadi root situs "${clash.name}" — satu folder hanya boleh dilayani satu situs`);
    }
    return real;
  }

  function findSite(sites, id) {
    const s = sites.find((x) => x.id === id);
    if (!s) throw new Error('Situs tidak ditemukan');
    return s;
  }

  function describe(site) {
    const pname = processName(site);
    const reg = processes.list().find((x) => x.name === pname);
    const running = !!reg && reg.status === 'running';
    const lanIp = typeof getLanIp === 'function' ? getLanIp() : null;
    return {
      id: site.id, name: site.name, root: site.root, port: site.port,
      autostart: site.autostart === true,
      createdAt: site.createdAt || null,
      processName: pname,
      status: running ? 'running' : 'stopped',
      pid: reg && reg.pid ? reg.pid : null,
      urls: {
        local: `http://127.0.0.1:${site.port}`,
        lan: lanIp ? `http://${lanIp}:${site.port}` : null,
      },
    };
  }

  function list() { return load().map(describe); }

  function create(input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('Nama situs wajib diisi');
    if (name.length > 60) throw new Error('Nama situs maksimal 60 karakter');
    if (typeof input.path !== 'string' || !input.path.trim()) throw new Error('Folder situs wajib diisi');
    const sites = load();
    if (sites.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Situs bernama "${name}" sudah ada — pakai nama lain`);
    }
    // files.resolveSafe melempar bila path keluar jail (../ / symlink kabur).
    let abs;
    try { abs = files.resolveSafe(input.path); }
    catch (e) {
      if (e && e.message && e.message.includes('di luar root')) throw e;
      throw new Error(`Folder "${input.path}" tidak ditemukan di folder utama Berkas`);
    }
    let st;
    try { st = fs.statSync(abs); }
    catch { throw new Error(`Folder "${input.path}" tidak ditemukan di folder utama Berkas`); }
    if (!st.isDirectory()) throw new Error('Folder situs harus berupa folder, bukan berkas');
    abs = validateSiteRoot(abs);
    assertRootNotDuplicated(sites, abs, null);
    let id = crypto.randomBytes(4).toString('hex');
    while (sites.some((s) => s.id === id)) id = crypto.randomBytes(4).toString('hex');
    // Port: pilihan pemilik bila diisi (divalidasi ketat), selain itu
    // otomatis dari rentang situs seperti sebelumnya.
    const hasCustomPort = input.port !== undefined && input.port !== null && String(input.port).trim() !== '';
    const site = {
      id, name,
      root: path.relative(files.root, abs).split(path.sep).join('/'),
      port: hasCustomPort ? validateCustomPort(sites, input.port) : allocatePort(sites),
      autostart: false,
      createdAt: new Date().toISOString(),
    };
    sites.push(site);
    save(sites);
    return describe(site);
  }

  // Command proses untuk situs ini — dibangun ulang tiap start supaya
  // host selalu mengikuti Mode LAN terkini.
  function desiredDef(site) {
    // Validasi ulang saat start: entri lama di store atau symlink yang
    // diganti sesudah situs dibuat tidak boleh menghidupkan situs
    // sensitif yang dulu lolos / dibuat sebelum penjaga ini ada.
    const abs = validateSiteRoot(files.resolveSafe(site.root));
    const host = getLanMode() ? '0.0.0.0' : '127.0.0.1';
    const denyArgs = [];
    for (const dir of sensitiveDirs()) denyArgs.push('--deny', dir);
    return {
      name: processName(site),
      command: [process.execPath, SITE_SERVER, '--root', abs, '--port', String(site.port), '--host', host,
        '--jail-root', canonical(files.root), ...denyArgs],
      cwd: abs,
      autostart: site.autostart === true,
      watchdog: false,
    };
  }

  function start(id) {
    const site = findSite(load(), id);
    const def = desiredDef(site);
    const existing = processes.list().find((x) => x.name === def.name);
    if (!existing) {
      processes.register(def, { internal: true });
    } else {
      // Selaraskan definisi warisan (host/port/autostart bisa berubah
      // sejak pendaftaran pertama) — update() memvalidasi ulang.
      const patch = { name: def.name };
      if (JSON.stringify(existing.command) !== JSON.stringify(def.command)) patch.command = def.command;
      if (existing.cwd !== def.cwd) patch.cwd = def.cwd;
      if (existing.autostart !== def.autostart) patch.autostart = def.autostart;
      if (patch.command !== undefined || patch.cwd !== undefined || patch.autostart !== undefined) processes.update(patch, { internal: true });
    }
    processes.start(def.name, { internal: true });
    return describe(site);
  }

  async function stop(id) {
    const site = findSite(load(), id);
    await processes.stop(processName(site), { internal: true }); // toleran bila belum jalan / belum terdaftar
    return describe(site);
  }

  // Hapus situs: proses dihentikan DULU (await — pola N3: tidak ada
  // penghapusan selagi stop masih berjalan), lalu dicabut dari registry
  // & store. Folder situs SENGAJA tidak disentuh.
  async function remove(id) {
    const sites = load();
    const site = findSite(sites, id);
    await processes.stop(processName(site), { internal: true });
    if (processes.list().some((x) => x.name === processName(site))) processes.unregister(processName(site), { internal: true });
    save(sites.filter((s) => s.id !== id));
    return { ok: true, id };
  }

  function setAutostart(id, value) {
    if (typeof value !== 'boolean') throw new Error('Pilihan Autostart tidak valid');
    const sites = load();
    const site = findSite(sites, id);
    site.autostart = value;
    save(sites);
    // Jaga flag proses tetap sinkron supaya autostart boot server
    // (lib/processes startAutostart) menghormati pilihan yang sama.
    if (processes.list().some((x) => x.name === processName(site))) {
      processes.update({ name: processName(site), autostart: value }, { internal: true });
    }
    return describe(site);
  }

  // Deploy ZIP satu langkah (v0.46.0): ekstrak ke staging dulu,
  // validasi index.html (di akar ZIP atau di dalam SATU folder
  // teratas — prefix folder itu dikupas), baru tukar ke folder
  // situs. Redeploy yang gagal di tahap mana pun sebelum tukar
  // tidak menyentuh situs lama sama sekali. Plafon deploy lebih
  // ketat dari ekstrak Berkas: ZIP 50 MB (rute), isi 100 MB,
  // 2.000 entri, 50 MB per berkas.
  const DEPLOY_MAX_ENTRIES = 2000;
  const DEPLOY_MAX_TOTAL = 100 * 1024 * 1024;
  const DEPLOY_MAX_PER_FILE = 50 * 1024 * 1024;
  function slugify(name) {
    const slug = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return slug || 'situs';
  }
  function countTree(dir) {
    let filesCount = 0; let bytes = 0;
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const abs = path.join(cur, entry.name);
        if (entry.isDirectory()) stack.push(abs);
        else if (entry.isFile()) { filesCount++; bytes += fs.statSync(abs).size; }
      }
    }
    return { filesCount, bytes };
  }
  async function deployZip(input = {}, buf) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('Nama situs wajib diisi');
    if (name.length > 60) throw new Error('Nama situs maksimal 60 karakter');
    if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('Berkas ZIP kosong');
    const sites = load();
    const existing = sites.find((s) => s.name.toLowerCase() === name.toLowerCase()) || null;
    const overwrite = input.overwrite === true;
    if (existing && !overwrite) {
      const err = new Error(`Situs "${existing.name}" sudah ada — konfirmasi untuk menimpa isinya (deploy ulang)`);
      err.statusCode = 409; err.needsOverwrite = true;
      throw err;
    }
    // SEMUA validasi yang bisa gagal (port, target, symlink, tabrakan
    // root) selesai SEBELUM staging/tukar: deploy yang ditolak tidak
    // pernah menyentuh folder situs lama (v0.47.1).
    const hasCustomPort = input.port !== undefined && input.port !== null && String(input.port).trim() !== '';
    const desiredPort = hasCustomPort
      ? validateCustomPort(sites, input.port, existing ? existing.id : null)
      : (existing ? existing.port : allocatePort(sites));
    const jailRoot = canonical(files.root);
    // Kandidat leksikal di dalam jail (induk dikanonikkan, komponen
    // terakhir apa adanya) + tolak symlink induk/target yang kabur.
    const lexicalInJail = (rel) => {
      const abs = files.resolveLinkSafe
        ? files.resolveLinkSafe(rel)
        : path.join(files.root, rel);
      if (!insideOrEq(jailRoot, abs)) throw new Error('Folder tujuan deploy berada di luar folder utama Berkas');
      return abs;
    };
    const assertNoEscapingSymlink = (abs, label) => {
      let lst = null;
      try { lst = fs.lstatSync(abs); } catch { return; }
      if (!lst.isSymbolicLink()) return;
      let real = null;
      try { real = files.canonicalize ? files.canonicalize(abs) : fs.realpathSync(abs); } catch { real = null; }
      if (!real || !insideOrEq(jailRoot, real)) {
        throw new Error(`${label} adalah symlink yang menunjuk keluar folder utama Berkas — deploy ditolak, ganti symlink itu dengan folder biasa dulu`);
      }
    };
    let targetAbs; let targetRel;
    if (existing) {
      targetRel = existing.root;
      targetAbs = lexicalInJail(targetRel);
      assertNoEscapingSymlink(targetAbs, 'Folder situs lama');
      // Root lama wajib tetap sah (bukan config/data/.ssh/titik dan
      // tidak kabur jail) sebelum apa pun ditukar.
      validateSiteRoot(files.resolveSafe(targetRel));
      assertRootNotDuplicated(sites, targetAbs, existing.id);
    } else {
      targetRel = 'sites/' + slugify(name);
      const sitesDir = lexicalInJail('sites');
      assertNoEscapingSymlink(sitesDir, 'Folder sites');
      if (fs.existsSync(sitesDir) && !fs.statSync(sitesDir).isDirectory()) {
        throw new Error('Folder sites di folder utama Berkas bukan folder — deploy ditolak');
      }
      targetAbs = lexicalInJail(targetRel);
      assertNoEscapingSymlink(targetAbs, `Folder ${targetRel}`);
      // Slug yang menabrak root situs LAIN ditolak tegas (bukan
      // menimpa situs itu, bukan membuat root duplikat): pemilik
      // mengganti nama deploy atau memakai nama situs pemilik root.
      const rootClash = sites.find((x) => storedRootReal(x) === canonical(targetAbs));
      if (rootClash) {
        const err = new Error(`Folder ${targetRel} sudah menjadi root situs "${rootClash.name}" — deploy dengan nama situs itu untuk deploy ulang, atau pakai nama lain`);
        err.statusCode = 409;
        throw err;
      }
      // Tujuan baru pun wajib lolos aturan root situs (mis. folder
      // sites hasil symlink ke config ditolak di sini, sebelum tukar).
      validateSiteRoot(targetAbs);
      let targetLst = null;
      try { targetLst = fs.lstatSync(targetAbs); } catch { /* belum ada */ }
      if (targetLst && !overwrite) {
        const err = new Error(`Folder ${targetRel} sudah ada — konfirmasi untuk menimpa isinya`);
        err.statusCode = 409; err.needsOverwrite = true;
        throw err;
      }
    }
    // Staging di dalam jail (folder titik, tidak pernah jadi root
    // situs dan tidak disajikan): nama acak, dibersihkan selalu.
    const staging = path.join(files.root, '.keinode-deploy-' + crypto.randomBytes(6).toString('hex'));
    let contentDir = null;
    let extractedInfo = null;
    try {
      fs.mkdirSync(staging);
      const result = extractArchive(buf, 'zip', staging, {
        maxEntries: DEPLOY_MAX_ENTRIES,
        maxTotalUncompressed: DEPLOY_MAX_TOTAL,
        maxPerFile: DEPLOY_MAX_PER_FILE,
        shouldSkip: (target) => (typeof files.isInProtectedSubtree === 'function' && files.isInProtectedSubtree(target)),
      });
      if (!result.extracted) throw new Error('ZIP tidak berisi berkas yang dapat dideploy');
      // Tentukan akar isi: index.html di akar, atau satu folder
      // teratas tunggal yang memuat index.html (prefix dikupas).
      if (fs.existsSync(path.join(staging, 'index.html'))) {
        contentDir = staging;
      } else {
        const top = fs.readdirSync(staging, { withFileTypes: true })
          .filter((e) => e.name !== '__MACOSX');
        const dirs = top.filter((e) => e.isDirectory());
        if (dirs.length === 1 && top.length === 1 && fs.existsSync(path.join(staging, dirs[0].name, 'index.html'))) {
          contentDir = path.join(staging, dirs[0].name);
        }
      }
      if (!contentDir) {
        throw new Error('ZIP tidak memuat index.html di akar atau di dalam satu folder teratas — deploy dibatalkan, situs lama tidak disentuh');
      }
      const tree = countTree(contentDir);
      if (tree.filesCount > DEPLOY_MAX_ENTRIES) throw new Error('Isi ZIP terlalu banyak berkas (maksimal 2.000)');
      if (tree.bytes > DEPLOY_MAX_TOTAL) throw new Error('Isi ZIP terlalu besar (maksimal 100 MB sesudah diekstrak)');
      extractedInfo = { files: tree.filesCount, bytes: tree.bytes, skipped: result.skipped };
      // Validasi ulang tepat sebelum tukar (symlink bisa diganti
      // selama ekstraksi): port + target + tabrakan root.
      if (hasCustomPort) validateCustomPort(load(), input.port, existing ? existing.id : null);
      assertNoEscapingSymlink(path.dirname(targetAbs), 'Folder induk situs');
      assertNoEscapingSymlink(targetAbs, 'Folder situs');
      validateSiteRoot(targetAbs);
      // Tukar: folder lama digeser jadi cadangan dulu, isi baru
      // masuk. Cadangan TIDAK dihapus sebelum entri situs berhasil
      // dibuat/diperbarui di store — gagal di tahap itu = isi baru
      // dibuang dan cadangan dikembalikan utuh.
      const wasRunning = existing ? describe(existing).status === 'running' : false;
      if (wasRunning) await stop(existing.id);
      fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
      const backupDir = path.join(files.root, '.keinode-deploy-old-' + crypto.randomBytes(6).toString('hex'));
      let movedOld = false;
      let swapped = false;
      const rollback = () => {
        try { rmrfSync(targetAbs, { recursive: true, force: true }); } catch { /* abaikan */ }
        if (movedOld) {
          try { fs.renameSync(backupDir, targetAbs); movedOld = false; } catch { /* abaikan */ }
        }
        if (wasRunning && existing) { try { start(existing.id); } catch { /* abaikan */ } }
      };
      try {
        let targetLst = null;
        try { targetLst = fs.lstatSync(targetAbs); } catch { /* belum ada */ }
        if (targetLst) { fs.renameSync(targetAbs, backupDir); movedOld = true; }
        fs.renameSync(contentDir, targetAbs);
        swapped = true;
        contentDir = null; // sudah jadi folder situs, jangan dibersihkan
      } catch (e) {
        if (movedOld && !fs.existsSync(targetAbs)) {
          try { fs.renameSync(backupDir, targetAbs); movedOld = false; } catch { /* abaikan */ }
        }
        if (wasRunning && existing) { try { start(existing.id); } catch { /* abaikan */ } }
        throw new Error('Deploy gagal saat menukar folder situs: ' + e.message);
      }
      let site = existing;
      try {
        if (!site) {
          const created = create({ name, path: targetRel, port: desiredPort });
          site = load().find((s) => s.id === created.id);
          if (!site) throw new Error('Situs gagal dicatat sesudah deploy');
        } else if (site.port !== desiredPort) {
          const all = load();
          const rec = findSite(all, site.id);
          rec.port = desiredPort;
          save(all);
          site = rec;
        }
      } catch (e) {
        if (swapped) rollback();
        throw new Error('Deploy gagal mencatat situs, isi lama dikembalikan: ' + e.message);
      }
      // Entri situs sah tercatat — barulah cadangan boleh dihapus.
      if (movedOld) { try { rmrfSync(backupDir, { recursive: true, force: true }); } catch { /* abaikan */ } }
      let described = describe(site);
      // Situs baru langsung Start; deploy ulang menyalakan lagi bila
      // sebelumnya berjalan.
      if (!existing || wasRunning) {
        try { described = start(site.id); }
        catch (e) { described = { ...describe(site), startError: e.message }; }
      }
      return { ...described, deployed: extractedInfo, redeploy: !!existing };
    } finally {
      try { rmrfSync(staging, { recursive: true, force: true }); } catch { /* abaikan */ }
    }
  }

  return { list, create, start, stop, remove, setAutostart, deployZip, PORT_MIN, PORT_MAX };
}
module.exports = { createSites };
