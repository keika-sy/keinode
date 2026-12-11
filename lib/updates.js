'use strict';
// Periksa pembaruan (v0.25.0): tanya GitHub Releases API untuk rilis
// terbaru keika-sy/keinode. Repositori ini PRIVAT — tanpa token, API
// menjawab 404, dan itu dilaporkan apa adanya (bukan dianggap "sudah
// terbaru"). Tidak ada pemasangan otomatis: yang ditawarkan hanya
// tautan unduh rilis, keputusan tetap di pemilik.
const { CHANGELOG } = require('./changelog');

const REPO = 'keika-sy/keinode';

// Bandingkan versi semver sederhana 'x.y.z' (awalan v dan akhiran
// -prerelease/+build diabaikan). Mengembalikan -1/0/1, atau null bila
// salah satu tidak dapat dibaca sebagai versi.
function parseSemver(v) {
  const m = String(v || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

async function checkUpdates({ currentVersion, fetchImpl, timeoutMs = 8000 }) {
  const doFetch = fetchImpl || globalThis.fetch;
  const base = { currentVersion, changelog: CHANGELOG };
  if (typeof doFetch !== 'function') {
    return { ...base, available: false, reason: 'no-fetch', message: 'Pemeriksaan pembaruan tidak tersedia di Node ini.' };
  }
  // Deadline absolut sampai body JSON selesai dibaca: timer lama
  // dibersihkan begitu header tiba, jadi body menggantung tidak
  // pernah timeout. Race memastikan batas berlaku walau fetch
  // mengabaikan signal abort.
  const ctrl = new AbortController();
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch { /* abaikan */ }
      const e = new Error('timeout');
      e.name = 'AbortError';
      reject(e);
    }, timeoutMs);
    if (timer.unref) timer.unref();
  });
  let res;
  try {
    res = await Promise.race([doFetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'KeiNode/' + currentVersion },
      signal: ctrl.signal,
    }), deadline]);
  } catch (e) {
    clearTimeout(timer);
    return { ...base, available: false, reason: 'network', message: 'Tidak dapat menghubungi GitHub (' + (e.name === 'AbortError' ? 'timeout' : e.message) + '). Periksa koneksi internet HP ini.' };
  }
  if (res.status === 404) {
    clearTimeout(timer);
    return {
      ...base, available: false, reason: 'private-or-no-release',
      message: 'Repositori KeiNode bersifat privat atau belum punya rilis publik, jadi pembaruan tidak dapat diperiksa tanpa token. Catatan versi terbundel di bawah tetap dapat dibaca.',
    };
  }
  if (res.status === 403 || res.status === 429) {
    clearTimeout(timer);
    return { ...base, available: false, reason: 'rate-limited', message: 'GitHub membatasi permintaan pemeriksaan saat ini. Coba lagi nanti.' };
  }
  if (!res.ok) {
    clearTimeout(timer);
    return { ...base, available: false, reason: 'http-' + res.status, message: `GitHub menjawab kode ${res.status} saat memeriksa pembaruan.` };
  }
  let data;
  try { data = await Promise.race([res.json(), deadline]); }
  catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') {
      return { ...base, available: false, reason: 'network', message: 'Tidak dapat menghubungi GitHub (timeout). Periksa koneksi internet HP ini.' };
    }
    return { ...base, available: false, reason: 'bad-json', message: 'Jawaban GitHub tidak dapat dibaca.' };
  }
  clearTimeout(timer);
  const latestVersion = String(data.tag_name || '').replace(/^v/, '');
  const cmp = compareSemver(latestVersion, currentVersion);
  if (cmp === null) {
    return { ...base, available: false, reason: 'bad-version', message: 'Tag rilis terbaru tidak terbaca sebagai versi.' };
  }
  // Tautan hanya diterima bila benar-benar menunjuk repo ini di GitHub.
  const url = typeof data.html_url === 'string' && data.html_url.startsWith(`https://github.com/${REPO}/`)
    ? data.html_url : `https://github.com/${REPO}/releases`;
  return {
    ...base,
    available: true,
    updateAvailable: cmp > 0,
    latestVersion,
    releaseName: String(data.name || data.tag_name || '').slice(0, 200),
    publishedAt: data.published_at || null,
    notes: String(data.body || '').slice(0, 4000),
    url,
    message: cmp > 0
      ? `Versi ${latestVersion} tersedia. Unduh dari halaman rilis — pemasangan tetap manual, tidak ada yang dipasang otomatis.`
      : 'KeiNode ini sudah versi terbaru yang dirilis.',
  };
}

module.exports = { checkUpdates, compareSemver, parseSemver, REPO };
