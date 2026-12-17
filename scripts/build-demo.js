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
if (!html.includes('<script src="app.js"></script>')) {
  throw new Error('index.html tidak memuat app.js — suntikan mock dibatalkan');
}
html = html.replace(
  '<script src="app.js"></script>',
  '<script src="mock.js"></script>\n<script src="app.js"></script>',
);
fs.writeFileSync(indexPath, html);

console.log('Demo statis terbangun di ' + out);
