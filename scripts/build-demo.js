#!/usr/bin/env node
// Bangun demo statis KeiNode untuk GitHub Pages.
// Menyalin public/ apa adanya, menyuntikkan demo/mock.js sebelum app.js,
// dan menulis hasilnya ke folder tujuan (bawaan /tmp/keinode-demo).
// Pemakaian: node scripts/build-demo.js [folder-tujuan]
'use strict';
const fs = require('fs');
const path = require('path');
const { rmrfSync, copyDirSync } = require('../lib/compat');

const root = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] || '/tmp/keinode-demo');

rmrfSync(out, { force: true });
copyDirSync(path.join(root, 'public'), out);
fs.copyFileSync(path.join(root, 'demo', 'mock.js'), path.join(out, 'mock.js'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');

const indexPath = path.join(out, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
if (!html.includes('<script src="app.js" defer></script>')) {
  throw new Error('index.html tidak memuat app.js — suntikan mock dibatalkan');
}
html = html.replace(
  '<script src="app.js" defer></script>',
  '<script src="mock.js" defer></script>\n<script src="app.js" defer></script>',
);
// Cache-busting demo (v0.41.3): aset berversi seperti server sungguhan,
// supaya GitHub Pages tidak menyajikan app.js/style.css basi.
const version = require('../package.json').version;
for (const asset of ['style.css', 'vendor/xterm.min.css', 'vendor/xterm.min.js', 'vendor/addon-fit.min.js', 'fa-icons.js', 'mock.js', 'app.js']) {
  html = html.split('"' + asset + '"').join('"' + asset + '?v=' + version + '"');
}
fs.writeFileSync(indexPath, html);

console.log('Demo statis terbangun di ' + out);
