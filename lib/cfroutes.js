'use strict';
// Rute Cloudflare Tunnel (v0.24.0): hostname publik -> http://localhost:port
// diatur lewat API Cloudflare dengan token API terbatas milik pemilik
// (disimpan lib/tunnel.js di config/tunnel.json 0600, tidak pernah
// dikembalikan/dilog). Alur:
//   daftar akun/tunnel -> pilih tunnel -> baca ingress -> tambah/hapus
//   rute (PUT konfigurasi ingress + CNAME DNS dibuat/diperbarui) ->
//   tes rute (probe lokal + probe HTTPS publik).
// Aturan jujur/aman:
// - Hostname harus FQDN valid (ada titik, label sah, tanpa wildcard).
// - Port tujuan 1024–65535; port database (3306/5432), panel KeiNode,
//   dan reverse proxy lokal DIBLOKIR dari rute publik.
// - Aturan ingress lain yang sudah ada dipertahankan; catch-all 404
//   selalu terakhir.
// - Semua panggilan API ber-timeout dan error Cloudflare diteruskan
//   apa adanya (tanpa token) supaya pemilik tahu izin apa yang kurang.
const http = require('http');
const https = require('https');
const { assertPortNotReserved } = require('./ports');
const { httpFetch } = require('./compat');

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
// Tujuan rute publik yang diblokir: database, panel, proxy, SSH.
// Aplikasi KeiNode (8081/8082/8384/20128) boleh dirutekan publik
// atas pilihan sadar pemilik — menunjuk bukan mengklaim.
const TARGET_ALLOW_PORTS = [8081, 8082, 8384, 20128];

function fail(message, statusCode = 400) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

function validateHostname(input, { requireDot = true } = {}) {
  const host = String(input || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) throw fail('Hostname wajib diisi');
  if (host.length > 253) throw fail('Hostname terlalu panjang (maksimal 253 karakter)');
  if (host.includes('*')) throw fail('Hostname wildcard tidak didukung; tulis hostname lengkap');
  if (requireDot && !host.includes('.')) throw fail('Hostname harus nama domain lengkap, contoh: blog.contoh.com');
  const labels = host.split('.');
  for (const label of labels) {
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      throw fail(`Hostname tidak valid: bagian "${label}" tidak sah`);
    }
  }
  if (/^\d+$/.test(labels[labels.length - 1])) throw fail('Hostname tidak valid: bagian terakhir tidak boleh hanya angka');
  return host;
}

function validateRoutePort(input, { panelPort = 8080, proxyPort = 8090, sshPort = 8022, webdavPort } = {}) {
  const port = Number(input);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail('Port tujuan harus bilangan bulat 1024–65535');
  }
  try {
    assertPortNotReserved(port, { panelPort, proxyPort, sshPort, webdavPort, allowPorts: TARGET_ALLOW_PORTS });
  } catch (e) { throw fail(e.message + ' dan diblokir dari rute publik'); }
  return port;
}

// Ingress Cloudflare: aturan hostname berurutan, catch-all (tanpa
// hostname) wajib terakhir. Aturan asing yang sudah ada dipertahankan.
function buildIngress(existing, hostname, port) {
  const host = validateHostname(hostname);
  const rules = (Array.isArray(existing) ? existing : [])
    .filter((r) => r && typeof r === 'object' && r.hostname && String(r.hostname).toLowerCase() !== host)
    .map((r) => ({ ...r }));
  rules.push({ hostname: host, service: `http://localhost:${port}` });
  rules.push({ service: 'http_status:404' });
  return rules;
}
function removeFromIngress(existing, hostname) {
  const host = validateHostname(hostname);
  const rules = (Array.isArray(existing) ? existing : [])
    .filter((r) => r && typeof r === 'object' && r.hostname && String(r.hostname).toLowerCase() !== host)
    .map((r) => ({ ...r }));
  rules.push({ service: 'http_status:404' });
  return rules;
}
function parseRoutes(ingress) {
  return (Array.isArray(ingress) ? ingress : [])
    .filter((r) => r && r.hostname)
    .map((r) => {
      const m = String(r.service || '').match(/^https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)$/);
      return { hostname: String(r.hostname).toLowerCase(), service: r.service || '', port: m ? Number(m[1]) : null };
    });
}
function buildDnsRecord(hostname, tunnelId) {
  return {
    type: 'CNAME',
    name: validateHostname(hostname),
    content: `${tunnelId}.cfargotunnel.com`,
    proxied: true,
    ttl: 1,
  };
}
// Zona pemilik hostname = zona terpanjang yang menjadi akhiran hostname.
function findZoneForHostname(zones, hostname) {
  const host = validateHostname(hostname);
  let best = null;
  for (const z of zones || []) {
    const name = String((z && z.name) || '').toLowerCase();
    if (name && (host === name || host.endsWith('.' + name))) {
      if (!best || name.length > String(best.name).length) best = z;
    }
  }
  return best;
}

function probe(urlString, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const started = Date.now();
    let u;
    try { u = new URL(urlString); } catch { return resolve({ ok: false, error: 'URL tidak valid', ms: 0 }); }
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(deadline); resolve(r); } };
    // Deadline absolut: mencakup koneksi + header. Body tidak
    // ditunggu — header tiba = layanan menjawab.
    const deadline = setTimeout(() => {
      try { req.destroy(); } catch { /* abaikan */ }
      done({ ok: false, error: 'timeout', ms: Date.now() - started });
    }, timeoutMs);
    if (deadline.unref) deadline.unref();
    let req;
    try {
      req = lib.request(u, { method: 'GET', headers: { 'User-Agent': 'KeiNode-route-test' } }, (res) => {
        const code = res.statusCode;
        try { res.destroy(); } catch { /* abaikan */ }
        done({ ok: code >= 200 && code < 400, httpCode: code, ms: Date.now() - started });
      });
    } catch (e) {
      return done({ ok: false, error: e.code || e.message, ms: Date.now() - started });
    }
    req.on('error', (e) => done({ ok: false, error: e.code || e.message, ms: Date.now() - started }));
    req.end();
  });
}

function createCfRoutes({ tunnel, panelPort = 8080, getProxyPort = () => 8090, getSshPort = () => 8022, getWebdavPort = () => undefined, fetchImpl = null, apiBase = CF_API_BASE, timeoutMs = 10000 }) {
  // Node 13 tidak punya fetch global: bawaan memakai httpFetch
  // (modul https) dari lib/compat.js; fetchImpl hanya untuk tes.
  const doFetch = fetchImpl || httpFetch;

  async function cf(pathname, { method = 'GET', body } = {}) {
    const { apiToken } = tunnel.readSecrets();
    if (!apiToken) throw fail('Token API Cloudflare belum disimpan. Simpan token terbatas (izin Tunnel + DNS) dulu untuk mengelola rute.', 409);
    // Deadline absolut sampai BODY selesai dibaca — timer lama
    // dibersihkan begitu header tiba, jadi body yang menggantung
    // tidak pernah timeout. Race memastikan batas berlaku walau
    // transport mengabaikan timeoutMs (mis. fetch palsu di tes).
    let timer = null;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error('timeout');
        e.name = 'AbortError';
        reject(e);
      }, timeoutMs);
      if (timer.unref) timer.unref();
    });
    let res; let data = null;
    try {
      res = await Promise.race([doFetch(apiBase + pathname, {
        method,
        timeoutMs,
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), deadline]);
      try { data = await Promise.race([res.json(), deadline]); }
      catch (e) {
        if (e && e.name === 'AbortError') throw e;
        data = null; // bukan JSON
      }
    } catch (e) {
      throw fail(`Gagal menghubungi API Cloudflare: ${e.name === 'AbortError' ? `timeout ${Math.round(timeoutMs / 1000)} detik` : e.message}`, 502);
    } finally { clearTimeout(timer); }
    if (!res.ok || !data || data.success === false) {
      const detail = data && Array.isArray(data.errors) && data.errors.length
        ? data.errors.map((x) => x.message).filter(Boolean).join('; ')
        : `HTTP ${res.status}`;
      throw fail(`Cloudflare menolak permintaan: ${detail}`, res.status === 401 || res.status === 403 ? 403 : 502);
    }
    return data.result;
  }

  function selection() {
    const s = tunnel.readSecrets();
    return { accountId: s.accountId, tunnelId: s.tunnelId, hasApiToken: !!s.apiToken };
  }
  function requireSelection() {
    const s = selection();
    if (!s.hasApiToken) throw fail('Token API Cloudflare belum disimpan. Simpan token terbatas (izin Tunnel + DNS) dulu untuk mengelola rute.', 409);
    if (!s.accountId || !s.tunnelId) throw fail('Pilih akun dan tunnel Cloudflare dulu.', 409);
    return s;
  }

  async function listAccountsAndTunnels() {
    const s = selection();
    if (!s.hasApiToken) throw fail('Token API Cloudflare belum disimpan. Simpan token terbatas (izin Tunnel + DNS) dulu untuk mengelola rute.', 409);
    let accounts = [];
    if (s.accountId) {
      accounts = [{ id: s.accountId, name: 'Akun tersimpan' }];
    } else {
      const result = await cf('/accounts?per_page=50');
      accounts = (Array.isArray(result) ? result : []).map((a) => ({ id: a.id, name: a.name || a.id }));
      if (!accounts.length) throw fail('Token API tidak menemukan akun. Periksa izin token atau isi Account ID manual.', 403);
    }
    const out = [];
    for (const acct of accounts) {
      const tunnels = await cf(`/accounts/${acct.id}/cfd_tunnel?is_deleted=false&per_page=50`);
      out.push({
        accountId: acct.id,
        accountName: acct.name,
        tunnels: (Array.isArray(tunnels) ? tunnels : []).map((t) => ({
          id: t.id, name: t.name || t.id, status: t.status || null,
        })),
      });
    }
    return { accounts: out, selected: { accountId: s.accountId || null, tunnelId: s.tunnelId || null } };
  }

  async function getIngress() {
    const s = requireSelection();
    const result = await cf(`/accounts/${s.accountId}/cfd_tunnel/${s.tunnelId}/configurations`);
    const ingress = result && result.config && Array.isArray(result.config.ingress) ? result.config.ingress : [];
    return { ingress, routes: parseRoutes(ingress) };
  }
  async function putIngress(ingress) {
    const s = requireSelection();
    await cf(`/accounts/${s.accountId}/cfd_tunnel/${s.tunnelId}/configurations`, {
      method: 'PUT',
      body: { config: { ingress } },
    });
  }

  async function upsertDns(hostname) {
    const s = requireSelection();
    const zones = await cf('/zones?per_page=50&status=active');
    const zone = findZoneForHostname(Array.isArray(zones) ? zones : [], hostname);
    if (!zone) throw fail(`Zona DNS untuk ${hostname} tidak ditemukan di akun Cloudflare ini. Pastikan domainnya ada di akun yang sama dan token punya izin DNS.`, 404);
    const record = buildDnsRecord(hostname, s.tunnelId);
    const existing = await cf(`/zones/${zone.id}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`);
    const found = Array.isArray(existing) ? existing[0] : null;
    if (found) {
      await cf(`/zones/${zone.id}/dns_records/${found.id}`, { method: 'PUT', body: record });
      return { zone: zone.name, action: 'diperbarui' };
    }
    await cf(`/zones/${zone.id}/dns_records`, { method: 'POST', body: record });
    return { zone: zone.name, action: 'dibuat' };
  }
  async function deleteDnsIfOurs(hostname) {
    const s = requireSelection();
    const zones = await cf('/zones?per_page=50&status=active');
    const zone = findZoneForHostname(Array.isArray(zones) ? zones : [], hostname);
    if (!zone) return { zone: null, action: 'zona tidak ditemukan, DNS tidak disentuh' };
    const existing = await cf(`/zones/${zone.id}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`);
    const found = Array.isArray(existing) ? existing[0] : null;
    if (!found) return { zone: zone.name, action: 'tidak ada CNAME' };
    if (String(found.content || '').toLowerCase() !== `${s.tunnelId}.cfargotunnel.com`) {
      return { zone: zone.name, action: 'CNAME bukan milik tunnel ini, tidak dihapus' };
    }
    await cf(`/zones/${zone.id}/dns_records/${found.id}`, { method: 'DELETE' });
    return { zone: zone.name, action: 'dihapus' };
  }

  async function listRoutes() {
    const s = selection();
    if (!s.hasApiToken || !s.accountId || !s.tunnelId) {
      return { configured: false, hasApiToken: s.hasApiToken, accountId: s.accountId || null, tunnelId: s.tunnelId || null, routes: [] };
    }
    const { routes } = await getIngress();
    return { configured: true, hasApiToken: true, accountId: s.accountId, tunnelId: s.tunnelId, routes };
  }

  // Mutasi ingress+DNS diserialkan: dua tambah/hapus bersamaan yang
  // sama-sama membaca ingress lama lalu PUT akan saling menimpa
  // (lost update). Antrean mutex memastikan baca-ubah-tulis utuh.
  let mutationQueue = Promise.resolve();
  function serialized(fn) {
    const run = mutationQueue.then(fn, fn);
    mutationQueue = run.catch(() => {});
    return run;
  }

  function addRoute(input = {}) { return serialized(() => addRouteInner(input)); }
  async function addRouteInner(input = {}) {
    const hostname = validateHostname(input.hostname);
    const port = validateRoutePort(input.port, { panelPort, proxyPort: getProxyPort(), sshPort: getSshPort(), webdavPort: getWebdavPort() });
    requireSelection();
    const { ingress } = await getIngress();
    await putIngress(buildIngress(ingress, hostname, port));
    let dns;
    try {
      dns = await upsertDns(hostname);
    } catch (e) {
      // Ingress sudah terpasang tetapi DNS gagal — laporkan apa adanya
      // supaya pemilik tahu rute belum bisa dibuka dari publik.
      throw fail(`Rute ingress terpasang, tetapi DNS gagal: ${e.message}`, e.statusCode || 502);
    }
    const { routes } = await getIngress();
    return { ok: true, hostname, port, dns, routes };
  }

  function removeRoute(input = {}) { return serialized(() => removeRouteInner(input)); }
  async function removeRouteInner(input = {}) {
    const hostname = validateHostname(input.hostname);
    requireSelection();
    const { ingress } = await getIngress();
    await putIngress(removeFromIngress(ingress, hostname));
    let dns;
    try { dns = await deleteDnsIfOurs(hostname); }
    catch (e) { dns = { zone: null, action: `gagal diperiksa: ${e.message}` }; }
    const { routes } = await getIngress();
    return { ok: true, hostname, dns, routes };
  }

  async function testRoute(input = {}) {
    const hostname = validateHostname(input.hostname);
    const port = validateRoutePort(input.port, { panelPort, proxyPort: getProxyPort(), sshPort: getSshPort(), webdavPort: getWebdavPort() });
    const [local, publik] = await Promise.all([
      probe(`http://127.0.0.1:${port}/`),
      probe(`https://${hostname}/`, 8000),
    ]);
    return { hostname, port, local, publik };
  }

  return { listAccountsAndTunnels, listRoutes, addRoute, removeRoute, testRoute };
}

module.exports = {
  createCfRoutes, validateHostname, validateRoutePort,
  buildIngress, removeFromIngress, parseRoutes, buildDnsRecord, findZoneForHostname,
};
