'use strict';
// Tabel port cadangan bersama (audit manager): satu sumber kebenaran
// untuk port yang sudah dimiliki layanan KeiNode sendiri, supaya
// validator situs/proxy/SSH/rute tidak lagi berbeda-beda dan bolong
// (dulu situs menerima 3306/5432/8090/8022, proxy menerima target
// panel, SSH menerima 8080/3306/8090, dst).
//
// Peran dinamis: panel (env PORT, bawaan 8080), reverse proxy (bawaan
// 8090, bisa diganti pemilik), SSH (bawaan 8022, bisa diganti).
// Pemilik peran itu sendiri boleh memakai port-nya: proxy listen 8090
// dan SSH 8022 tetap sah lewat opsi allow: ['proxy'] / ['ssh'].
// Panel tidak pernah boleh diambil siapa pun, termasuk bila PORT
// digeser ke angka yang kebetulan sama dengan port peran lain.
const STATIC_RESERVED = new Map([
  [3306, 'MariaDB'],
  [5432, 'PostgreSQL'],
  [8081, 'Nextcloud'],
  [8082, 'Filebrowser'],
  [8083, 'WebDAV KeiNode'],
  [8384, 'Syncthing'],
  [20128, '9Router'],
]);
const DEFAULT_PANEL_PORT = 8080;
const DEFAULT_PROXY_PORT = 8090;
const DEFAULT_SSH_PORT = 8022;
const DEFAULT_WEBDAV_PORT = 8083;

function intOr(value, fallback) {
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : fallback;
}

// Label pemilik port bila port ini cadangan, selain itu null.
// opts: { panelPort, proxyPort, sshPort, webdavPort,
//         allow: ['proxy'|'ssh'|'webdav'] }
// webdavPort = port WebDAV SAAT INI (temuan 19): pemilik bisa
// memindahkannya dari 8083, dan port barunya sama cadangannya dengan
// peran dinamis lain — situs/proxy/rute publik/SSH tidak boleh
// mengklaim/menunjuknya diam-diam.
function reservedPortLabel(port, opts = {}) {
  const panelPort = intOr(opts.panelPort, DEFAULT_PANEL_PORT);
  const proxyPort = intOr(opts.proxyPort, DEFAULT_PROXY_PORT);
  const sshPort = intOr(opts.sshPort, DEFAULT_SSH_PORT);
  const webdavPort = intOr(opts.webdavPort, DEFAULT_WEBDAV_PORT);
  const allow = new Set(opts.allow || []);
  if (port === panelPort) return 'KeiNode (panel utama)';
  if (port === proxyPort && !allow.has('proxy')) return 'reverse proxy KeiNode';
  if (port === sshPort && !allow.has('ssh')) return 'SSH server KeiNode';
  if (port === webdavPort && !allow.has('webdav')) return 'WebDAV KeiNode';
  // allowPorts: pengecualian eksplisit per pemanggil (mis. port TUJUAN
  // proxy/rute boleh menunjuk aplikasi KeiNode 8081/8082/8384/20128 —
  // menunjuk bukan mengklaim; panel/proxy/SSH/database tetap terblokir
  // karena pemeriksaan di atas berjalan lebih dulu).
  if (Array.isArray(opts.allowPorts) && opts.allowPorts.includes(port)) return null;
  if (port === DEFAULT_WEBDAV_PORT && allow.has('webdav')) return null;
  if (STATIC_RESERVED.has(port)) return STATIC_RESERVED.get(port);
  if (port === DEFAULT_WEBDAV_PORT && !allow.has('webdav')) return 'WebDAV KeiNode';
  // Angka bawaan peran tetap cadangan walau peran digeser pemilik:
  // layanan lama/pengaturan lama bisa masih menunjuk ke sana.
  if (port === DEFAULT_PROXY_PORT && !allow.has('proxy')) return 'reverse proxy KeiNode';
  if (port === DEFAULT_SSH_PORT && !allow.has('ssh')) return 'SSH server KeiNode';
  if (port === DEFAULT_PANEL_PORT) return 'KeiNode (panel utama)';
  return null;
}

function assertPortNotReserved(port, opts = {}) {
  const label = reservedPortLabel(port, opts);
  if (label) {
    const e = new Error(`Port ${port} dicadangkan untuk ${label} — pilih port lain`);
    e.statusCode = 400;
    throw e;
  }
  return port;
}

module.exports = {
  STATIC_RESERVED, DEFAULT_PANEL_PORT, DEFAULT_PROXY_PORT, DEFAULT_SSH_PORT, DEFAULT_WEBDAV_PORT,
  reservedPortLabel, assertPortNotReserved,
};
