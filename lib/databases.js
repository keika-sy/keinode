'use strict';
// Manajer database (v0.23.0) — MariaDB, PostgreSQL, SQLite di Termux.
//
// Model keamanan (jujur, tanpa janji berlebihan):
// - Server database hanya mendengarkan 127.0.0.1 (loopback). Tidak ada
//   mode LAN/publik dari sini; aplikasi Android lain di HP yang sama
//   tetap bisa MENYENTUH port loopback, jadi autentikasi TCP wajib
//   password: PostgreSQL memakai scram-sha-256 untuk koneksi host dan
//   trust HANYA untuk socket unix di folder data KeiNode; MariaDB root
//   hanya lewat socket unix (autentikasi socket bawaan), user buatan
//   panel selalu berpassword untuk 127.0.0.1/localhost.
// - Admin panel menyambung lewat socket unix lokal, bukan TCP.
// - Password user dibuat acak, ditampilkan SEKALI dalam respons buat
//   database, tidak disimpan KeiNode, tidak masuk log. SQL dikirim ke
//   klien lewat stdin (bukan argv), identifier divalidasi ketat dan
//   tetap di-quote, literal password di-escape.
// - Data mentah mesin (data/databases/mariadb|postgresql) TIDAK ikut
//   Backup Lengkap (berkas hidup tidak konsisten + besar); yang ikut
//   adalah dump SQL di data/databases/dumps/ yang disegarkan sebelum
//   backup dibuat. Pemulihan dump bersifat manual (impor lewat
//   Terminal/klien) — dinyatakan apa adanya di UI/Bantuan.
const { appendWithRotation, tailLinesFromFile, makeLineFeeder } = require('./logrotate');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { base64urlEncode, tempPathFor, resolveBinary } = require('./compat');

const ENGINES = [
  { id: 'mariadb', name: 'MariaDB', pkg: 'mariadb', port: 3306, serverBins: ['mariadbd', 'mysqld'], clientBins: ['mariadb', 'mysql'], dumpBins: ['mariadb-dump', 'mysqldump'], processName: 'db-mariadb' },
  { id: 'postgresql', name: 'PostgreSQL', pkg: 'postgresql', port: 5432, serverBins: ['postgres'], clientBins: ['psql'], dumpBins: ['pg_dumpall'], processName: 'db-postgresql' },
  { id: 'sqlite', name: 'SQLite', pkg: 'sqlite', port: null, serverBins: ['sqlite3'], clientBins: ['sqlite3'], dumpBins: [], processName: null },
];
const SYSTEM_DATABASES = {
  mariadb: ['information_schema', 'mysql', 'performance_schema', 'sys'],
  postgresql: ['postgres', 'template0', 'template1'],
};
const RESERVED = new Set([
  'root', 'admin', 'postgres', 'mysql', 'mariadb', 'system', 'public',
  'information_schema', 'performance_schema', 'pg_catalog', 'template0', 'template1',
  'select', 'table', 'user', 'database', 'grant', 'drop', 'create', 'alter', 'delete', 'insert', 'update',
]);
const IDENT_RE = /^[a-z][a-z0-9_]{0,31}$/;
const LOG_TAIL_LINES = 60;
const SQLITE_EXTS = ['.db', '.sqlite', '.sqlite3'];
const SQLITE_SCAN_MAX_ENTRIES = 20000;
const SQLITE_SCAN_MAX_FILES = 100;
const SQLITE_SCAN_MAX_DEPTH = 6;

function httpError(statusCode, message) {
  const e = new Error(message);
  e.statusCode = statusCode;
  return e;
}

// Identifier database/user: huruf kecil, angka, underscore; diawali
// huruf; maks 32. Ketat dengan sengaja — nama eksotis tetap bisa dibuat
// manual lewat Terminal, panel hanya menerima nama yang aman di-quote.
function validateIdentifier(value, label) {
  const v = String(value || '').trim();
  if (!IDENT_RE.test(v)) {
    throw httpError(400, `${label} hanya boleh huruf kecil, angka, dan underscore, diawali huruf, maksimal 32 karakter`);
  }
  if (RESERVED.has(v)) throw httpError(400, `${label} "${v}" adalah nama cadangan sistem — pilih nama lain`);
  return v;
}
function isSystemDatabase(engine, name) {
  return (SYSTEM_DATABASES[engine] || []).includes(String(name || '').toLowerCase());
}
function quoteIdent(engine, ident) {
  const v = validateIdentifier(ident, 'Nama');
  return engine === 'mariadb' ? '`' + v + '`' : '"' + v + '"';
}
// Literal string SQL: escape backslash + kutip tunggal (berlaku MariaDB
// dan PostgreSQL standard_conforming_strings). Password buatan panel
// sendiri hanya [A-Za-z0-9_-], ini pengaman kedua.
function sqlLiteral(value) {
  return "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
}
function generatePassword() {
  return base64urlEncode(crypto.randomBytes(18));
}
function connectionUrl(engine, { username, password, database }) {
  const def = ENGINES.find((e) => e.id === engine);
  if (!def || !def.port) throw httpError(400, 'Mesin database tidak dikenal');
  const scheme = engine === 'mariadb' ? 'mysql' : 'postgresql';
  return `${scheme}://${encodeURIComponent(username)}:${encodeURIComponent(password)}@127.0.0.1:${def.port}/${encodeURIComponent(database)}`;
}
function parseDbVersion(engine, output) {
  const text = String(output || '');
  let m = null;
  if (engine === 'mariadb') m = text.match(/Ver\s+(\d+\.\d+\.\d+[^\s]*)/i) || text.match(/(\d+\.\d+\.\d+)-MariaDB/i);
  else if (engine === 'postgresql') m = text.match(/postgres(?:ql)?\s+\(PostgreSQL\)\s+(\d+(?:\.\d+)?[^\s]*)/i) || text.match(/PostgreSQL\s+(\d+(?:\.\d+)?)/i);
  else if (engine === 'sqlite') m = text.match(/^(\d+\.\d+\.\d+)/m);
  if (m) return m[1];
  const generic = text.match(/(\d+\.\d+\.\d+)/);
  return generic ? generic[1] : null;
}
function buildListSql(engine) {
  if (engine === 'mariadb') return 'SHOW DATABASES;';
  if (engine === 'postgresql') return 'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname;';
  throw httpError(400, 'Mesin database tidak dikenal');
}
function buildCreateSql(engine, { database, username, password }) {
  const db = validateIdentifier(database, 'Nama database');
  const user = validateIdentifier(username, 'Nama pengguna');
  const pw = sqlLiteral(password);
  if (engine === 'mariadb') {
    return [
      `CREATE USER ${sqlLiteral(user)}@'127.0.0.1' IDENTIFIED BY ${pw};`,
      `CREATE USER ${sqlLiteral(user)}@'localhost' IDENTIFIED BY ${pw};`,
      `CREATE DATABASE ${quoteIdent(engine, db)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
      `GRANT ALL PRIVILEGES ON ${quoteIdent(engine, db)}.* TO ${sqlLiteral(user)}@'127.0.0.1';`,
      `GRANT ALL PRIVILEGES ON ${quoteIdent(engine, db)}.* TO ${sqlLiteral(user)}@'localhost';`,
    ].join('\n');
  }
  if (engine === 'postgresql') {
    return [
      `CREATE ROLE ${quoteIdent(engine, user)} LOGIN PASSWORD ${pw};`,
      `CREATE DATABASE ${quoteIdent(engine, db)} OWNER ${quoteIdent(engine, user)};`,
    ].join('\n');
  }
  throw httpError(400, 'Mesin database tidak dikenal');
}
function buildDropSql(engine, { database, username, dropUser }) {
  const db = validateIdentifier(database, 'Nama database');
  const lines = [];
  if (engine === 'mariadb') {
    lines.push(`DROP DATABASE ${quoteIdent(engine, db)};`);
    if (dropUser && username) {
      const user = validateIdentifier(username, 'Nama pengguna');
      lines.push(`DROP USER IF EXISTS ${sqlLiteral(user)}@'127.0.0.1';`);
      lines.push(`DROP USER IF EXISTS ${sqlLiteral(user)}@'localhost';`);
    }
  } else if (engine === 'postgresql') {
    lines.push(`DROP DATABASE ${quoteIdent(engine, db)} WITH (FORCE);`);
    if (dropUser && username) lines.push(`DROP ROLE IF EXISTS ${quoteIdent(engine, validateIdentifier(username, 'Nama pengguna'))};`);
  } else {
    throw httpError(400, 'Mesin database tidak dikenal');
  }
  return lines.join('\n');
}
function installArgs(def) { return ['pkg', 'install', '-y', def.pkg]; }


// --- Konsol query (v0.29.0) ---
// Satu pernyataan SQL per jalan, lewat klien resmi mesin yang sama
// dengan manajer ini (socket lokal untuk MariaDB/PostgreSQL, berkas
// jail untuk SQLite). Kredensial pengguna database tidak pernah
// diminta/disimpan/ditampilkan: admin panel memakai socket lokal
// (root/postgres) — karena itu konsol hanya untuk pemilik yang sudah
// masuk panel, dan mode hanya-baca adalah bawaan.
//
// Hanya-baca: hanya SELECT / WITH…SELECT / PRAGMA baca / EXPLAIN
// (tanpa ANALYZE). Pertahanan berlapis: penggolong di bawah +
// transaksi/sesi read-only mesin (MariaDB SET SESSION TRANSACTION
// READ ONLY, PostgreSQL default_transaction_read_only, SQLite
// -readonly). Fungsi berkas (LOAD_FILE, pg_read_file, INTO OUTFILE,
// ATTACH, load_extension, COPY ke berkas/program) ditolak di semua
// mode — SQL tidak boleh menjadi jalan membaca config/ KeiNode.
// Mode tulis butuh sakelar dibuka + konfirmasi eksplisit per jalan.
const QUERY_MAX_ROWS = 200;
const QUERY_MAX_SQL_CHARS = 20000;
const QUERY_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const QUERY_MAX_CELL_CHARS = 2000;
const QUERY_WRITE_KEYWORDS = new Set([
  'insert', 'update', 'delete', 'replace', 'create', 'drop', 'alter',
  'truncate', 'grant', 'revoke', 'vacuum', 'reindex', 'analyze',
  'call', 'copy', 'lock', 'rename', 'merge', 'upsert',
]);

// Buang komentar + isi literal string/identifier ter-quote supaya
// penggolong membaca struktur pernyataan, bukan isi datanya.
// Literal diganti '' (penanda string kosong) agar pola seperti
// COPY … TO '' tetap terdeteksi.
// Pengupasan literal PER MESIN (temuan 16): backslash hanya escape di
// string MariaDB/MySQL dan string E'...' PostgreSQL. Di SQLite dan
// string standar PostgreSQL, '\'' adalah string berisi backslash yang
// BERAKHIR di kutip kedua — memperlakukannya sebagai escape membuat
// penggolong menelan sisa pernyataan (mis. ; DROP TABLE) ke dalam
// "literal" yang sebenarnya sudah berakhir di mesin. Komentar # hanya
// MariaDB; dollar-quote hanya PostgreSQL; kurung siku hanya SQLite.
function stripSqlForAnalysis(sql, engine) {
  const eng = engine === 'sqlite' ? 'sqlite' : (engine === 'postgresql' || engine === 'postgres') ? 'postgres' : 'mariadb';
  const s = String(sql || '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const next = s[i + 1] || '';
    if (c === '-' && next === '-') {
      // MariaDB: '--' hanya komentar bila diikuti spasi/karakter
      // kontrol/EOF. '--1' adalah minus-minus-1 di mesin; menelannya
      // sebagai komentar menyembunyikan sisa pernyataan (mis.
      // '; DROP ...') dari penggolong. Mesin lain: '--' selalu komentar.
      const after = s[i + 2];
      if (eng !== 'mariadb' || after === undefined || /[\s\x00-\x1f\x7f]/.test(after)) {
        while (i < s.length && s[i] !== '\n') i++;
        continue;
      }
    }
    if (c === '#' && eng === 'mariadb') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    // String E'...' PostgreSQL: backslash adalah escape di dalamnya.
    if (eng === 'postgres' && (c === 'E' || c === 'e') && next === "'"
      && !/[A-Za-z0-9_$]/.test(s[i - 1] || '')) {
      i += 2;
      while (i < s.length) {
        if (s[i] === '\\') { i += 2; continue; }
        if (s[i] === "'") {
          if (s[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      out += "''";
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i++;
      while (i < s.length) {
        if (s[i] === '\\' && quote === "'" && eng === 'mariadb') { i += 2; continue; }
        if (s[i] === quote) {
          if (s[i + 1] === quote) { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      out += quote === "'" ? "''" : ' ident ';
      continue;
    }
    if (c === '[' && eng === 'sqlite') {
      while (i < s.length && s[i] !== ']') i++;
      i++;
      out += ' ident ';
      continue;
    }
    if (c === '$' && eng === 'postgres') {
      const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(s.slice(i));
      if (m) {
        const tag = m[0];
        const end = s.indexOf(tag, i + tag.length);
        i = end === -1 ? s.length : end + tag.length;
        out += "''";
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

function classifyQuery(sql, engine) {
  const raw = String(sql == null ? '' : sql).trim();
  if (!raw) throw httpError(400, 'SQL kosong — tulis satu pernyataan dulu');
  if (raw.length > QUERY_MAX_SQL_CHARS) {
    throw httpError(400, `SQL terlalu panjang (maksimal ${QUERY_MAX_SQL_CHARS} karakter)`);
  }
  if (raw.includes('/*!')) {
    // Komentar kondisional MariaDB/MySQL BENAR-BENAR dieksekusi mesin,
    // jadi isinya tidak boleh lolos dari penggolong.
    throw httpError(403, 'Komentar kondisional /*!…*/ tidak diizinkan di konsol query');
  }
  if (raw.startsWith('.') || raw.startsWith('\\')) {
    throw httpError(400, 'Perintah titik/garis miring klien (.shell, \\d, dan sejenisnya) tidak diizinkan di konsol query');
  }
  const analysis = stripSqlForAnalysis(raw, engine).trim();
  const body = analysis.replace(/;\s*$/, '');
  if (!body) throw httpError(400, 'SQL kosong — tulis satu pernyataan dulu');
  if (body.includes(';')) {
    throw httpError(400, 'Satu pernyataan per jalan — pisahkan pernyataan dengan titik koma menjadi jalan terpisah');
  }
  const lower = ' ' + body.toLowerCase().replace(/\s+/g, ' ') + ' ';
  // Perintah klien (shell escape) di mana pun sesudah pengupasan
  // literal/komentar — bukan hanya di awal: '.shell' SQLite,
  // '\\!'/'\\copy' psql, dan system/source/tee/pager klien
  // MariaDB bisa menyelinap sesudah pernyataan/komentar. Isi
  // literal string sudah dikupas, jadi kata yang sama di dalam
  // data tidak ikut tertolak; nama kolom persis kata itu memang
  // ikut tertolak (fail-closed, konsol ini untuk pemilik).
  if (body.includes('\\')
    || /(^|[\s;])\.[a-zA-Z]/.test(body)
    || /\b(system|source|tee|pager)\b/.test(lower)) {
    throw httpError(400, 'Perintah klien (.shell, \\d, system, source, tee, pager, dan sejenisnya) tidak diizinkan di konsol query');
  }
  const blocked = [
    [/\bload_file\s*\(/, 'LOAD_FILE'],
    [/\bload\s+data\b/, 'LOAD DATA INFILE'],
    [/\bload\s+xml\b/, 'LOAD XML INFILE'],
    [/\bhandler\b/, 'HANDLER'],
    [/\bselect\b[^;]*\binto\s+(outfile|dumpfile)\b/, 'SELECT INTO OUTFILE/DUMPFILE'],
    [/\binto\s+(outfile|dumpfile)\b/, 'INTO OUTFILE/DUMPFILE'],
    [/\bpg_read_(binary_)?file\s*\(/, 'pg_read_file'],
    [/\bpg_ls_[a-z_]+\s*\(/, 'pg_ls_*'],
    [/\bpg_stat_file\s*\(/, 'pg_stat_file'],
    [/\blo_(import|export)\s*\(/, 'lo_import/lo_export'],
    [/\bdblink/, 'dblink'],
    [/\bload_extension\s*\(/, 'load_extension'],
    [/\breadfile\s*\(/, 'readfile'],
    [/\bwritefile\s*\(/, 'writefile'],
    [/\battach\b/, 'ATTACH'],
    [/\bdetach\b/, 'DETACH'],
    [/\bcopy\b[^;]*\b(to|from)\s+''/, 'COPY ke/dari berkas'],
    [/\bcopy\b[^;]*\bprogram\b/, 'COPY PROGRAM'],
    [/\bvacuum\b[^;]*\binto\b/, 'VACUUM INTO'],
    // Fungsi penunda: mengunci koneksi/worker tanpa hasil berguna
    // di konsol (DoS kecil) — ditolak di semua mode.
    [/\bpg_sleep(_for|_until)?\s*\(/, 'pg_sleep'],
    [/\bsleep\s*\(/, 'SLEEP'],
    [/\bbenchmark\s*\(/, 'BENCHMARK'],
  ];
  for (const [re, label] of blocked) {
    if (re.test(lower)) {
      throw httpError(403, `${label} tidak diizinkan di konsol query — SQL tidak boleh membaca/menulis berkas di luar database`);
    }
  }
  const first = (/^\(?\s*([a-z]+)/.exec(body.toLowerCase()) || [])[1] || '';
  if (['begin', 'commit', 'rollback', 'start', 'savepoint', 'release', 'set', 'reset', 'use'].includes(first)) {
    throw httpError(400, 'Pengaturan sesi/transaksi tidak diizinkan di konsol query — tiap jalan adalah satu pernyataan mandiri');
  }
  const words = new Set(lower.split(/[^a-z_]+/).filter(Boolean));
  let kind = 'write';
  // Bentuk yang menulis/mengunci digolongkan 'write' (bukan ditolak
  // mutlak): mode hanya-baca menolaknya, mode tulis berkonfirmasi
  // boleh menjalankannya. Fungsi berkas di atas tetap ditolak selalu.
  const sideEffectFn = /\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_create_restore_point|pg_switch_wal|pg_promote|pg_backup_start|pg_backup_stop|set_config|nextval|setval|get_lock|release_lock)\s*\(/.test(lower);
  if (first === 'select') {
    kind = (sideEffectFn || /\binto\b/.test(lower)
      || /\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/.test(lower)
      || /\block\s+in\s+share\s+mode\b/.test(lower)) ? 'write' : 'read';
  } else if (first === 'with') {
    const hasWrite = [...QUERY_WRITE_KEYWORDS].some((w) => words.has(w));
    // Klausa pengunci (FOR SHARE/FOR UPDATE/dst.) di dalam CTE
    // maupun SELECT utama sama menulis/menguncinya dengan bentuk
    // SELECT polos — bukan baca murni.
    const locking = /\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/.test(lower)
      || /\block\s+in\s+share\s+mode\b/.test(lower);
    kind = (!hasWrite && !sideEffectFn && !locking && words.has('select') && !/\binto\b/.test(lower)) ? 'read' : 'write';
  } else if (first === 'pragma') {
    kind = (body.includes('=')
      || /\b(writable_schema|wal_checkpoint|optimize|incremental_vacuum)\b/.test(lower)
      || /\bjournal_mode\s*\(/.test(lower)) ? 'write' : 'read';
  } else if (first === 'explain') {
    kind = /\banalyze\b/.test(lower) ? 'write' : 'read';
  }
  return { kind, keyword: first.toUpperCase() };
}

// Parser CSV (keluaran psql --csv): kutip ganda, koma, baris baru di
// dalam kutip. Mengembalikan array baris array string.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}
// Keluaran batch MariaDB: tab antar kolom, escape \t \n \r \\ \0,
// NULL tampil sebagai teks NULL.
function unescapeBatchCell(cell) {
  if (cell === 'NULL') return null;
  return cell.replace(/\\(.)/g, (m, c) => ({ t: '\t', n: '\n', r: '\r', '0': '\0', '\\': '\\' }[c] || c));
}
function parseTabBatch(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (!lines.length) return { columns: [], rows: [] };
  const columns = lines[0].split('\t');
  const rows = lines.slice(1).map((line) => {
    const cells = line.split('\t').map(unescapeBatchCell);
    while (cells.length < columns.length) cells.push(null);
    return cells.slice(0, columns.length);
  });
  return { columns, rows };
}
// Keluaran sqlite3 -json: array objek; hasil kosong = keluaran
// kosong; keluaran terpotong plafon diselamatkan per baris objek.
function parseSqliteJson(text) {
  const s = String(text || '').trim();
  if (!s) return { columns: [], rows: [] };
  let objects = null;
  try {
    const parsed = JSON.parse(s);
    if (Array.isArray(parsed)) objects = parsed;
  } catch { /* coba selamatkan per baris di bawah */ }
  if (!objects) {
    objects = [];
    for (const line of s.split('\n')) {
      const t = line.trim().replace(/,$/, '');
      if (t.startsWith('{') && t.endsWith('}')) {
        try { objects.push(JSON.parse(t)); } catch { /* baris rusak dilewati */ }
      }
    }
  }
  if (!objects.length) return { columns: [], rows: [] };
  const columns = Object.keys(objects[0]);
  const rows = objects.map((o) => columns.map((c) => (o[c] === undefined ? null : o[c])));
  return { columns, rows };
}
function capQueryRows(columns, rows) {
  let cellTruncated = false;
  const capped = rows.slice(0, QUERY_MAX_ROWS).map((row) => row.map((cell) => {
    if (typeof cell === 'string' && cell.length > QUERY_MAX_CELL_CHARS) {
      cellTruncated = true;
      return cell.slice(0, QUERY_MAX_CELL_CHARS) + '…';
    }
    return cell;
  }));
  return {
    columns,
    rows: capped,
    rowCount: rows.length,
    returnedRows: capped.length,
    truncated: rows.length > QUERY_MAX_ROWS,
    cellTruncated,
  };
}

// Bunuh grup proses child detached (group leader); jatuh ke leader
// saja bila grup sudah tidak ada.
function killGroupProcess(child, sig) {
  if (!child) return;
  if (child.pid) {
    try { process.kill(-child.pid, sig); return; }
    catch (e) { if (e && e.code === 'EPERM') return; }
  }
  try { child.kill(sig); } catch { /* sudah mati */ }
}

// Jalankan klien query dan kumpulkan keluarannya (v0.32.0, audit
// temuan 9). Dua race lama ditutup:
// - Settle di 'close', BUKAN 'exit': 'exit' bisa datang selagi pipe
//   stdout/stderr masih menyimpan data yang belum terbaca, sehingga
//   hasil query terpotong acak. 'close' dijamin sesudah stdio tutup.
// - StringDecoder per aliran: karakter multibyte UTF-8 yang terbelah
//   di batas chunk tidak lagi menjadi U+FFFD.
function spawnQueryClientProcess(bin, args, input, envExtra, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      shell: false, detached: true,
      env: { ...process.env, PGCONNECT_TIMEOUT: '5', ...(envExtra || {}) },
    });
    let out = '';
    let err = '';
    let outBytes = 0;
    let timedOut = false;
    let outputTruncated = false;
    let settled = false;
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    const settle = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
    const timer = setTimeout(() => { timedOut = true; killGroupProcess(child, 'SIGKILL'); }, timeoutMs);
    if (timer.unref) timer.unref();
    if (child.stdout) {
      child.stdout.on('data', (c) => {
        outBytes += c.length;
        if (outBytes > QUERY_MAX_OUTPUT_BYTES) {
          if (!outputTruncated) { outputTruncated = true; killGroupProcess(child, 'SIGKILL'); }
          return;
        }
        out += outDecoder.write(c);
      });
      child.stdout.on('error', () => {});
    }
    if (child.stderr) {
      child.stderr.on('data', (c) => { err += errDecoder.write(c); if (err.length > 8192) err = err.slice(-8192); });
      child.stderr.on('error', () => {});
    }
    if (child.stdin) child.stdin.on('error', () => {});
    child.on('error', (e) => settle(reject, httpError(500, `Gagal menjalankan klien database: ${e.message}`)));
    child.on('close', (code) => {
      out += outDecoder.end();
      err += errDecoder.end();
      settle(resolve, { code, stdout: out, stderr: err, timedOut, outputTruncated });
    });
    try { child.stdin.end(input.endsWith('\n') ? input : input + '\n'); } catch { /* EPIPE ditangani handler */ }
  });
}

// Dump ke berkas tujuan secara atomik (v0.32.0, audit temuan 8).
// Race lama: settle di 'exit' lalu ws.end() — data yang masih di pipe
// bisa hilang/terpotong, dan dump separuh menimpa dump bagus lewat
// rename (sumber tes flaky yang dikenal). Sekarang rename hanya
// sesudah SEMUA terbukti: child 'close' berkode 0, WriteStream
// 'finish', berkas tmp ada dan TIDAK kosong. Gagal di titik mana pun
// = tmp dibuang, dump lama utuh.
function spawnDumpToFileProcess(argv, destFile) {
  return new Promise((resolve, reject) => {
    const tmp = tempPathFor(destFile);
    const ws = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
    const child = spawn(argv[0], argv.slice(1), {
      shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PGCONNECT_TIMEOUT: '5' },
    });
    let err = '';
    let settled = false;
    let childCode = null;
    let childClosed = false;
    let wsFinished = false;
    let wsError = null;
    const errDecoder = new StringDecoder('utf8');
    const cleanupTmp = () => { try { fs.unlinkSync(tmp); } catch { /* abaikan */ } };
    const settle = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
    const timer = setTimeout(() => killGroupProcess(child, 'SIGKILL'), 120000);
    if (timer.unref) timer.unref();
    function maybeFinish() {
      if (settled || !childClosed || !wsFinished) return;
      err += errDecoder.end();
      if (wsError) {
        cleanupTmp();
        return settle(reject, new Error(`Gagal menulis berkas dump: ${wsError.message}`));
      }
      if (childCode !== 0) {
        cleanupTmp();
        return settle(reject, new Error((err.trim().split('\n').slice(0, 2).join(' ') || `dump gagal (kode ${childCode})`).slice(0, 300)));
      }
      let size = 0;
      try { size = fs.statSync(tmp).size; } catch { size = 0; }
      if (!size) {
        cleanupTmp();
        return settle(reject, new Error('Dump kosong — dump lama dipertahankan'));
      }
      try {
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, destFile);
      } catch (e) { cleanupTmp(); return settle(reject, e); }
      settle(resolve, size);
    }
    // Error WriteStream (disk penuh, folder hilang) TIDAK boleh
    // menjatuhkan server: bunuh dump, tolak sesudah keduanya tutup.
    ws.on('error', (e) => {
      wsError = e;
      killGroupProcess(child, 'SIGKILL');
      // 'finish' tidak datang sesudah error; anggap aliran selesai
      // supaya maybeFinish tetap jalan begitu child tutup.
      wsFinished = true;
      maybeFinish();
    });
    ws.on('finish', () => { wsFinished = true; maybeFinish(); });
    if (child.stdout) {
      child.stdout.on('error', () => {});
      child.stdout.pipe(ws);
    } else {
      ws.end();
    }
    if (child.stderr) {
      child.stderr.on('data', (c) => { err += errDecoder.write(c); if (err.length > 8192) err = err.slice(-8192); });
      child.stderr.on('error', () => {});
    }
    child.on('error', (e) => {
      try { ws.destroy(); } catch { /* abaikan */ }
      cleanupTmp();
      settle(reject, e);
    });
    child.on('close', (code) => {
      childCode = code;
      childClosed = true;
      maybeFinish();
    });
  });
}

function createDatabases({ dataDir, files, processes, getLogMaxBytes, jobTimeoutMs, queryTimeoutMs }) {
  const baseDir = path.join(dataDir, 'databases');
  const dumpsDir = path.join(baseDir, 'dumps');
  const jobs = new Map(); // engineId -> { kind, state, error, startedAt, finishedAt }
  const JOB_TIMEOUT_MS = Number.isFinite(jobTimeoutMs) && jobTimeoutMs > 0 ? jobTimeoutMs : 30 * 60 * 1000;
  // Bunuh seluruh grup proses job (child di-spawn detached sebagai
  // group leader); jatuh ke leader saja bila grup sudah tidak ada.
  function killGroup(child, sig) { killGroupProcess(child, sig); }

  function def(id) {
    const d = ENGINES.find((e) => e.id === id);
    if (!d) throw httpError(400, 'Mesin database tidak dikenal');
    return d;
  }
  function serverDef(id) {
    const d = def(id);
    if (!d.processName) throw httpError(400, `${d.name} tidak punya server — berkasnya dikelola langsung`);
    return d;
  }
  function engineDir(id) { return path.join(baseDir, id); }
  function socketPath(id) { return path.join(baseDir, id + '.sock'); }
  function logFile(id) { return path.join(baseDir, id + '.log'); }
  function logTail(id) {
    return tailLinesFromFile(logFile(id), LOG_TAIL_LINES);
  }
  function which(bin) {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (!dir) continue;
      const full = path.join(dir, bin);
      try { fs.accessSync(full, fs.constants.X_OK); return full; } catch { /* lanjut */ }
    }
    return null;
  }
  function firstBin(bins) {
    for (const b of bins) { const p = which(b); if (p) return p; }
    return null;
  }
  function probeVersion(d) {
    const bin = firstBin(d.serverBins);
    if (!bin) return Promise.resolve(null);
    return new Promise((resolve) => {
      execFile(bin, ['--version'], { timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return resolve(null);
        resolve(parseDbVersion(d.id, String(stdout || '') + '\n' + String(stderr || '')));
      });
    });
  }
  function isInitialized(id) {
    if (id === 'mariadb') return fs.existsSync(path.join(engineDir(id), 'mysql'));
    if (id === 'postgresql') return fs.existsSync(path.join(engineDir(id), 'PG_VERSION'));
    return true;
  }
  function managedState(d) {
    if (!d.processName || !processes) return null;
    const found = processes.list().find((p) => p.name === d.processName);
    return found ? found.status : null;
  }
  function portOpen(port) {
    return new Promise((resolve) => {
      const sock = net.connect({ host: '127.0.0.1', port });
      const done = (v) => { try { sock.destroy(); } catch { /* abaikan */ } resolve(v); };
      sock.setTimeout(800);
      sock.once('connect', () => done(true));
      sock.once('timeout', () => done(false));
      sock.once('error', () => done(false));
    });
  }

  async function status() {
    const out = [];
    for (const d of ENGINES) {
      const version = await probeVersion(d);
      const managed = managedState(d);
      const open = d.port ? await portOpen(d.port) : false;
      const job = jobs.get(d.id) || null;
      out.push({
        id: d.id, name: d.name, pkg: d.pkg, port: d.port,
        installed: version !== null, version,
        initialized: d.processName ? isInitialized(d.id) : true,
        // running = proses terkelola KeiNode jalan; external = port
        // menjawab tetapi bukan proses kita (mis. database bawaan yang
        // pemilik nyalakan sendiri) — panel tidak mengelolanya.
        running: managed === 'running',
        external: !!d.port && open && managed !== 'running',
        managedStatus: managed,
        processName: d.processName,
        dataDir: d.processName ? 'data/databases/' + d.id : null,
        job: job
          ? { kind: job.kind, state: job.state, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt, logTail: job.state === 'running' || job.state === 'failed' ? logTail(d.id) : [] }
          : { kind: null, state: 'idle', error: null, logTail: [] },
      });
    }
    return out;
  }
  function jobStatus(id) {
    const d = def(id);
    const job = jobs.get(d.id) || { kind: null, state: 'idle', error: null, startedAt: null, finishedAt: null };
    return { id: d.id, ...job, logTail: logTail(d.id) };
  }

  // Job async generik (pasang paket / siapkan data) dengan log berkas,
  // pola yang sama dengan manajer runtime. argv tetap dari tabel/kode
  // ini; tidak ada masukan pengguna di argv selain pilihan mesin.
  function runJob(d, kind, argv, { onDone } = {}) {
    const existing = jobs.get(d.id);
    if (existing && existing.state === 'running') {
      throw httpError(409, `Pekerjaan ${d.name} masih berjalan — tunggu sampai selesai`);
    }
    fs.mkdirSync(baseDir, { recursive: true });
    const job = { kind, state: 'running', error: null, startedAt: new Date().toISOString(), finishedAt: null };
    jobs.set(d.id, job);
    const log = (line) => {
      try { appendWithRotation(logFile(d.id), String(line).replace(/\r/g, '') + '\n', getLogMaxBytes ? getLogMaxBytes() : 2 * 1024 * 1024); } catch { /* abaikan */ }
    };
    try { fs.writeFileSync(logFile(d.id), `===== ${kind === 'install' ? 'Pasang' : 'Siapkan data'} ${d.name} (${job.startedAt}) =====\n`); } catch { /* abaikan */ }
    log(`$ ${argv.join(' ')}`);
    let child;
    try {
      child = spawn(resolveBinary(argv[0]), argv.slice(1), { shell: false, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      job.state = 'failed'; job.error = `Gagal menjalankan perintah: ${e.message}`; job.finishedAt = new Date().toISOString();
      log(job.error);
      return jobStatus(d.id);
    }
    const feedOut = makeLineFeeder(log);
    const feedErr = makeLineFeeder(log);
    if (child.stdout) child.stdout.on('data', (c) => feedOut.push(c));
    if (child.stderr) child.stderr.on('data', (c) => feedErr.push(c));
    // Batas total job: pkg/init yang menggantung tidak boleh mengunci
    // mesin selamanya — SIGTERM grup, lalu SIGKILL grup.
    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      log(`===== Melewati batas ${Math.round(JOB_TIMEOUT_MS / 1000)} detik — dihentikan paksa =====`);
      killGroup(child, 'SIGTERM');
      const hard = setTimeout(() => killGroup(child, 'SIGKILL'), 5000);
      if (hard.unref) hard.unref();
    }, JOB_TIMEOUT_MS);
    if (killTimer.unref) killTimer.unref();
    child.on('error', (e) => {
      clearTimeout(killTimer);
      feedOut.flush(); feedErr.flush();
      job.state = 'failed';
      job.error = e.code === 'ENOENT'
        ? `Perintah ${argv[0]} tidak ditemukan — fitur ini tersedia di Termux`
        : `Gagal menjalankan perintah: ${e.message}`;
      job.finishedAt = new Date().toISOString();
      log(`===== Gagal: ${job.error} =====`);
    });
    child.on('exit', async (code) => {
      clearTimeout(killTimer);
      feedOut.flush(); feedErr.flush();
      if (job.state !== 'running') return;
      if (code !== 0) {
        job.state = 'failed';
        job.error = timedOut
          ? `Pekerjaan ${d.name} melewati batas waktu dan dihentikan paksa — lihat log`
          : `Pekerjaan ${d.name} gagal (kode ${code == null ? 'tidak diketahui' : code}) — lihat log`;
        job.finishedAt = new Date().toISOString();
        log(`===== Gagal: ${job.error} =====`);
        return;
      }
      try { if (onDone) await onDone(log); }
      catch (e) {
        job.state = 'failed'; job.error = e.message; job.finishedAt = new Date().toISOString();
        log(`===== Gagal: ${job.error} =====`);
        return;
      }
      job.state = 'done';
      job.finishedAt = new Date().toISOString();
      log('===== Selesai =====');
    });
    return jobStatus(d.id);
  }

  function startInstall(id) {
    const d = def(id);
    return runJob(d, 'install', installArgs(d), {
      onDone: async (log) => {
        const version = await probeVersion(d);
        if (version === null) throw new Error(`${d.name} tidak ditemukan setelah pemasangan paket`);
        log(`${d.name} ${version} terpasang.`);
      },
    });
  }

  function writeMariaConfig() {
    const dir = engineDir('mariadb');
    fs.mkdirSync(dir, { recursive: true });
    const cnf = [
      '[mysqld]',
      `datadir=${dir}`,
      `socket=${socketPath('mariadb')}`,
      `pid-file=${path.join(baseDir, 'mariadb.pid')}`,
      'bind-address=127.0.0.1',
      'port=3306',
      'skip-name-resolve=ON',
      'character-set-server=utf8mb4',
      'collation-server=utf8mb4_unicode_ci',
      // RAM HP terbatas: cache kecil, jujur soal trade-off kinerja.
      'innodb-buffer-pool-size=64M',
      'max-connections=50',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(baseDir, 'mariadb.cnf'), cnf);
  }
  function writePgAutoConf() {
    const dir = engineDir('postgresql');
    const conf = [
      '# Ditulis KeiNode (v0.23.0) — loopback saja, socket lokal untuk admin panel.',
      "listen_addresses = '127.0.0.1'",
      'port = 5432',
      `unix_socket_directories = '${baseDir.replace(/'/g, "''")}'`,
      'max_connections = 50',
      "shared_buffers = '64MB'",
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'postgresql.auto.conf'), conf);
  }

  function startInit(id) {
    const d = serverDef(id);
    if (managedState(d) === 'running') throw httpError(409, `${d.name} sedang berjalan — hentikan dulu`);
    if (isInitialized(d.id)) throw httpError(409, `Data ${d.name} sudah disiapkan`);
    fs.mkdirSync(baseDir, { recursive: true });
    if (d.id === 'mariadb') {
      const bin = firstBin(['mariadb-install-db', 'mysql_install_db']);
      if (!bin) throw httpError(400, 'MariaDB belum terpasang — pasang dulu lewat tombol Pasang');
      writeMariaConfig();
      fs.mkdirSync(engineDir(d.id), { recursive: true });
      return runJob(d, 'init', [bin, `--defaults-file=${path.join(baseDir, 'mariadb.cnf')}`, `--datadir=${engineDir(d.id)}`, '--skip-test-db'], {
        onDone: async (log) => {
          if (!isInitialized(d.id)) throw new Error('Folder data MariaDB tidak terbentuk — lihat log');
          log('Data MariaDB siap. Root hanya lewat socket lokal; user panel selalu berpassword.');
        },
      });
    }
    const initdb = which('initdb');
    if (!initdb) throw httpError(400, 'PostgreSQL belum terpasang — pasang dulu lewat tombol Pasang');
    return runJob(d, 'init', [initdb, '-D', engineDir(d.id), '-U', 'postgres', '--auth-local=trust', '--auth-host=scram-sha-256', '--encoding=UTF8'], {
      onDone: async (log) => {
        if (!isInitialized(d.id)) throw new Error('Folder data PostgreSQL tidak terbentuk — lihat log');
        writePgAutoConf();
        log('Data PostgreSQL siap. TCP loopback wajib password (scram); socket lokal untuk admin panel.');
      },
    });
  }

  function processCommand(d) {
    if (d.id === 'mariadb') {
      const bin = firstBin(d.serverBins);
      if (!bin) throw httpError(400, 'MariaDB belum terpasang — pasang dulu lewat tombol Pasang');
      writeMariaConfig();
      return [bin, `--defaults-file=${path.join(baseDir, 'mariadb.cnf')}`];
    }
    const bin = firstBin(d.serverBins);
    if (!bin) throw httpError(400, 'PostgreSQL belum terpasang — pasang dulu lewat tombol Pasang');
    writePgAutoConf();
    return [bin, '-D', engineDir(d.id)];
  }
  function ensureProcessDef(d) {
    const command = processCommand(d);
    const existing = processes.list().find((p) => p.name === d.processName);
    if (!existing) {
      processes.register({ name: d.processName, command, cwd: baseDir, autostart: false, watchdog: false }, { internal: true });
    } else if (existing.status !== 'running' && JSON.stringify(existing.command) !== JSON.stringify(command)) {
      processes.update({ name: d.processName, command, cwd: baseDir }, { internal: true });
    }
  }
  async function start(id) {
    const d = serverDef(id);
    if (!isInitialized(d.id)) throw httpError(409, `Data ${d.name} belum disiapkan — ketuk Siapkan Data dulu`);
    if (managedState(d) === 'running') {
      // Jangan percaya label saja: definisi terdaftar wajib persis
      // perintah database ini (nama db-* bisa dibajak definisi lain
      // sebelum penjaga nama cadangan ada). Beda = tolak jujur,
      // bukan mengklaim database berjalan.
      const existing = processes.list().find((p) => p.name === d.processName);
      const expected = processCommand(d);
      if (!existing || JSON.stringify(existing.command) !== JSON.stringify(expected)
        || path.resolve(existing.cwd || '') !== path.resolve(baseDir)) {
        throw httpError(409, `Definisi proses ${d.processName} tidak cocok dengan ${d.name} — hentikan proses itu dulu, panel tidak mengambil alihnya`);
      }
      return { ok: true, alreadyRunning: true };
    }
    if (await portOpen(d.port)) {
      throw httpError(409, `Port ${d.port} sudah dipakai proses lain — hentikan database lain itu dulu, panel tidak mengambil alihnya`);
    }
    fs.mkdirSync(baseDir, { recursive: true });
    ensureProcessDef(d);
    processes.start(d.processName, { internal: true });
    // Tunggu port menjawab (maks ~15 detik); proses yang langsung mati
    // dilaporkan jujur, bukan diklaim berjalan.
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await portOpen(d.port)) return { ok: true };
      if (managedState(d) !== 'running') break;
    }
    const tail = processes.logs(d.processName).slice(-5).join(' | ');
    throw httpError(500, `${d.name} tidak kunjung menjawab di port ${d.port}${tail ? ' — log terakhir: ' + tail : ''}`);
  }
  async function stop(id) {
    const d = serverDef(id);
    if (managedState(d) === null) return { ok: true, alreadyStopped: true };
    await processes.stop(d.processName, { internal: true });
    return { ok: true };
  }

  // Klien admin lewat socket unix lokal. SQL lewat stdin, bukan argv.
  function runClient(d, sql, { redact = [] } = {}) {
    return new Promise((resolve, reject) => {
      const bin = firstBin(d.clientBins);
      if (!bin) return reject(httpError(400, `Klien ${d.name} tidak ditemukan — pasang dulu paketnya`));
      const args = d.id === 'mariadb'
        ? [`--socket=${socketPath(d.id)}`, '--user=root', '--batch', '--skip-column-names']
        : ['-h', baseDir, '-p', String(d.port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
      const child = spawn(bin, args, { shell: false, detached: true, env: { ...process.env, PGCONNECT_TIMEOUT: '5' } });
      let out = ''; let err = ''; let settled = false;
      // Settle di 'close' + StringDecoder (audit v0.32.0 temuan 9):
      // 'exit' bisa mendahului drain pipe dan chunk bisa membelah
      // karakter multibyte — keduanya memotong/mengacak hasil.
      const outDecoder = new StringDecoder('utf8');
      const errDecoder = new StringDecoder('utf8');
      const settle = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
      const timer = setTimeout(() => killGroup(child, 'SIGKILL'), 20000);
      if (timer.unref) timer.unref();
      if (child.stdout) {
        child.stdout.on('data', (c) => {
          if (out.length > 2 * 1024 * 1024) { killGroup(child, 'SIGKILL'); return; }
          out += outDecoder.write(c);
        });
        child.stdout.on('error', () => {});
      }
      if (child.stderr) {
        child.stderr.on('data', (c) => { err += errDecoder.write(c); if (err.length > 8192) err = err.slice(-8192); });
        child.stderr.on('error', () => {});
      }
      // EPIPE di stdin (klien mati sebelum SQL selesai ditulis) TIDAK
      // boleh menjatuhkan server — kegagalan aslinya dilaporkan lewat
      // exit code / error di bawah.
      if (child.stdin) child.stdin.on('error', () => {});
      child.on('error', (e) => settle(reject, httpError(500, `Gagal menjalankan klien ${d.name}: ${e.message}`)));
      child.on('close', (code) => {
        out += outDecoder.end();
        err += errDecoder.end();
        if (code === 0) return settle(resolve, out);
        let msg = (err || out || `klien ${d.name} gagal (kode ${code})`).trim().split('\n').slice(0, 3).join(' ');
        for (const secret of redact) if (secret) msg = msg.split(secret).join('***');
        settle(reject, httpError(500, msg.slice(0, 400)));
      });
      try { child.stdin.end(sql.endsWith('\n') ? sql : sql + '\n'); } catch { /* EPIPE ditangani handler di atas */ }
    });
  }
  function requireRunning(d) {
    if (managedState(d) !== 'running') {
      throw httpError(409, `${d.name} tidak berjalan sebagai proses KeiNode — nyalakan dulu dari panel`);
    }
  }
  async function listDatabases(id) {
    const d = serverDef(id);
    requireRunning(d);
    const out = await runClient(d, buildListSql(d.id));
    const names = out.split('\n').map((s) => s.trim()).filter(Boolean);
    return names.map((name) => ({ name, system: isSystemDatabase(d.id, name) }));
  }
  async function createDatabase(id, { name, username } = {}) {
    const d = serverDef(id);
    const database = validateIdentifier(name, 'Nama database');
    const user = validateIdentifier(username || name, 'Nama pengguna');
    if (isSystemDatabase(d.id, database)) throw httpError(400, 'Nama itu database sistem — pilih nama lain');
    requireRunning(d);
    const existing = await listDatabases(d.id);
    if (existing.some((x) => x.name.toLowerCase() === database)) {
      throw httpError(409, `Database "${database}" sudah ada`);
    }
    const password = generatePassword();
    await runClient(d, buildCreateSql(d.id, { database, username: user, password }), { redact: [password] });
    return {
      ok: true, engine: d.id, database, username: user,
      // Ditampilkan sekali ke pemilik; KeiNode tidak menyimpannya.
      password,
      connectionUrl: connectionUrl(d.id, { username: user, password, database }),
      host: '127.0.0.1', port: d.port,
      note: 'Password ini hanya ditampilkan sekali — simpan sekarang.',
    };
  }
  async function dropDatabase(id, { name, confirmName, username, dropUser } = {}) {
    const d = serverDef(id);
    const database = validateIdentifier(name, 'Nama database');
    if (isSystemDatabase(d.id, database)) throw httpError(400, 'Database sistem tidak dapat dihapus dari panel');
    if (String(confirmName || '') !== database) {
      throw httpError(400, `Ketik ulang nama database "${database}" untuk mengonfirmasi penghapusan`);
    }
    requireRunning(d);
    const user = dropUser && username ? validateIdentifier(username, 'Nama pengguna') : null;
    await runClient(d, buildDropSql(d.id, { database, username: user, dropUser: !!user }));
    return { ok: true, dropped: database, droppedUser: user };
  }

  // --- SQLite: berkas di dalam jail Berkas ---
  function scanSqlite() {
    const found = [];
    let scanned = 0;
    let truncated = false;
    const skipDirs = new Set(['node_modules', '.git', '.cache']);
    function walk(dir, rel, depth) {
      if (truncated || depth > SQLITE_SCAN_MAX_DEPTH) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (truncated) return;
        scanned++;
        if (scanned > SQLITE_SCAN_MAX_ENTRIES) { truncated = true; return; }
        const full = path.join(dir, e.name);
        const childRel = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) {
          // Subpohon config/data KeiNode tertutup seperti di Berkas.
          if (!skipDirs.has(e.name) && !(files.isInProtectedSubtree && files.isInProtectedSubtree(full))) walk(full, childRel, depth + 1);
        } else if (e.isFile() && SQLITE_EXTS.includes(path.extname(e.name).toLowerCase())
          && !(files.isInProtectedSubtree && files.isInProtectedSubtree(full))) {
          let st = null;
          try { st = fs.statSync(full); } catch { /* abaikan */ }
          found.push({ path: childRel, name: e.name, size: st ? st.size : null, mtime: st ? st.mtime.toISOString() : null });
          if (found.length >= SQLITE_SCAN_MAX_FILES) { truncated = true; return; }
        }
      }
    }
    walk(files.root, '', 0);
    return { files: found, scanned, truncated };
  }
  async function createSqlite(userPath) {
    const rel = String(userPath || '').trim();
    if (!rel) throw httpError(400, 'Lokasi berkas SQLite wajib diisi');
    if (!SQLITE_EXTS.includes(path.extname(rel).toLowerCase())) {
      throw httpError(400, 'Nama berkas SQLite harus berakhiran .db, .sqlite, atau .sqlite3');
    }
    const abs = files.resolveSafe(rel);
    if (abs === files.root) throw httpError(400, 'Lokasi berkas SQLite tidak valid');
    if (files.isInProtectedSubtree && files.isInProtectedSubtree(abs)) {
      throw httpError(403, 'Lokasi itu dilindungi — pilih folder di luar config/ dan data/ KeiNode');
    }
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    let fh;
    try { fh = await fs.promises.open(abs, 'wx'); }
    catch (e) {
      if (e.code === 'EEXIST') throw httpError(409, 'Berkas sudah ada — tidak ditimpa');
      throw e;
    }
    await fh.close();
    // Berkas 0 byte adalah database SQLite kosong yang sah; bila CLI
    // ada, VACUUM menulis header-nya sekalian. Gagal = tetap sah.
    const bin = which('sqlite3');
    if (bin) {
      await new Promise((resolve) => {
        execFile(bin, [abs, 'VACUUM;'], { timeout: 10000, windowsHide: true }, () => resolve());
      });
    }
    const st = await fs.promises.stat(abs);
    return { ok: true, path: files.toRelative ? files.toRelative(abs) : rel, size: st.size };
  }
  async function sqliteTables(userPath) {
    const abs = files.resolveSafe(String(userPath || ''));
    if (files.isInProtectedSubtree && files.isInProtectedSubtree(abs)) {
      throw httpError(403, 'Lokasi itu dilindungi — pilih folder di luar config/ dan data/ KeiNode');
    }
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw httpError(404, 'Berkas SQLite tidak ditemukan');
    if (!SQLITE_EXTS.includes(path.extname(abs).toLowerCase())) throw httpError(400, 'Bukan berkas SQLite');
    const bin = which('sqlite3');
    if (!bin) return { path: userPath, tables: null, note: 'sqlite3 belum terpasang — pasang paket sqlite untuk melihat tabel' };
    const out = await new Promise((resolve, reject) => {
      execFile(bin, ['-readonly', '-noheader', '-list', abs,
        "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 200;"],
      { timeout: 10000, maxBuffer: 256 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        if (err) return reject(httpError(500, `Gagal membaca berkas SQLite: ${String(stderr || err.message).trim().split('\n')[0].slice(0, 200)}`));
        resolve(String(stdout || ''));
      });
    });
    return { path: userPath, tables: out.split('\n').map((s) => s.trim()).filter(Boolean) };
  }

  // --- Konsol query (v0.29.0): lihat classifyQuery di atas ---
  const QUERY_TIMEOUT_MS = Number.isFinite(queryTimeoutMs) && queryTimeoutMs > 0 ? queryTimeoutMs : 10000;
  function spawnQueryClient(bin, args, input, envExtra = {}) {
    return spawnQueryClientProcess(bin, args, input, envExtra, QUERY_TIMEOUT_MS);
  }
  function queryClientError(engineName, result) {
    if (result.timedOut) {
      return httpError(504, `Query melewati batas waktu ${Math.round(QUERY_TIMEOUT_MS / 1000)} detik dan dihentikan — persempit query-nya (mis. tambah WHERE/LIMIT)`);
    }
    const msg = String(result.stderr || result.stdout || '').trim().split('\n')
      .map((l) => l.trim()).filter(Boolean).slice(0, 3).join(' ');
    return httpError(400, (msg || `Klien ${engineName} gagal (kode ${result.code})`).slice(0, 500));
  }
  async function resolveSqliteQueryFile(userPath) {
    const abs = files.resolveSafe(String(userPath || ''));
    if (files.isInProtectedSubtree && files.isInProtectedSubtree(abs)) {
      throw httpError(403, 'Lokasi itu dilindungi — pilih berkas di luar config/ dan data/ KeiNode');
    }
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw httpError(404, 'Berkas SQLite tidak ditemukan');
    if (!SQLITE_EXTS.includes(path.extname(abs).toLowerCase())) throw httpError(400, 'Bukan berkas SQLite (.db/.sqlite/.sqlite3)');
    return abs;
  }
  // input: { engine, database?, path?, sql, readOnly?, confirmWrite? }
  // readOnly bawaan true. Pernyataan tulis hanya jalan bila
  // readOnly === false DAN confirmWrite === true (UI membuka sakelar
  // dengan konfirmasi, lalu mengonfirmasi lagi tiap pernyataan tulis).
  async function runQuery(input = {}) {
    const startedAt = Date.now();
    const readOnly = input.readOnly !== false;
    const { kind, keyword } = classifyQuery(input.sql, input.engine);
    if (kind === 'write' && readOnly) {
      throw httpError(403, `Pernyataan ${keyword} mengubah data — konsol dalam mode hanya-baca. Buka sakelar tulis dan konfirmasi untuk menjalankannya.`);
    }
    if (kind === 'write' && input.confirmWrite !== true) {
      throw httpError(400, 'Pernyataan tulis butuh konfirmasi eksplisit sebelum dijalankan');
    }
    const sql = String(input.sql).trim().replace(/;\s*$/, '');
    const dml = ['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(keyword);
    let columns = [];
    let rows = [];
    let affectedRows = null;
    let message = null;
    let outputTruncated = false;
    let targetLabel = null;

    if (input.engine === 'sqlite') {
      const abs = await resolveSqliteQueryFile(input.path);
      targetLabel = String(input.path || '');
      const bin = which('sqlite3');
      if (!bin) throw httpError(400, 'sqlite3 belum terpasang — pasang paket sqlite dulu untuk memakai konsol query');
      const explain = keyword === 'EXPLAIN';
      const args = [];
      if (readOnly) args.push('-readonly');
      args.push('-bail');
      if (explain) args.push('-header', '-list', '-separator', '\t');
      else args.push('-json');
      args.push(abs);
      const script = dml ? `${sql};\nSELECT changes() AS __keinode_affected;` : sql + ';';
      const result = await spawnQueryClient(bin, args, script);
      outputTruncated = result.outputTruncated;
      if (result.timedOut || (result.code !== 0 && !outputTruncated)) throw queryClientError('SQLite', result);
      if (explain) {
        ({ columns, rows } = parseTabBatch(result.stdout));
      } else {
        ({ columns, rows } = parseSqliteJson(result.stdout));
        if (dml && columns.length === 1 && columns[0] === '__keinode_affected' && rows.length === 1) {
          affectedRows = Number(rows[0][0]);
          columns = []; rows = [];
        }
      }
    } else {
      const d = serverDef(input.engine);
      requireRunning(d);
      const database = String(input.database || '').trim();
      if (!database) throw httpError(400, 'Pilih database tujuan dulu');
      const existing = await listDatabases(d.id);
      const found = existing.find((x) => x.name === database);
      if (!found) throw httpError(404, `Database "${database}" tidak ditemukan di ${d.name}`);
      if (found.system && database !== 'information_schema') {
        throw httpError(403, 'Database sistem tidak dapat di-query dari konsol — pilih database pengguna');
      }
      targetLabel = database;
      const bin = firstBin(d.clientBins);
      if (!bin) throw httpError(400, `Klien ${d.name} tidak ditemukan — pasang dulu paketnya`);
      if (d.id === 'mariadb') {
        const args = [`--socket=${socketPath(d.id)}`, '--user=root', '--batch', `--database=${database}`];
        const script = (readOnly ? 'SET SESSION TRANSACTION READ ONLY;\n' : '')
          + sql + ';\n'
          + (dml ? 'SELECT ROW_COUNT() AS __keinode_affected;\n' : '');
        const result = await spawnQueryClient(bin, args, script);
        outputTruncated = result.outputTruncated;
        if (result.timedOut || (result.code !== 0 && !outputTruncated)) throw queryClientError(d.name, result);
        if (dml) {
          const parsed = parseTabBatch(result.stdout);
          if (parsed.columns.length === 1 && parsed.columns[0] === '__keinode_affected' && parsed.rows.length === 1) {
            affectedRows = Number(parsed.rows[0][0]);
          } else { columns = parsed.columns; rows = parsed.rows; }
        } else {
          ({ columns, rows } = parseTabBatch(result.stdout));
        }
      } else {
        const args = ['-h', baseDir, '-p', String(d.port), '-U', 'postgres', '-d', database,
          '-v', 'ON_ERROR_STOP=1', '--csv', '-P', 'null=NULL'];
        const env = readOnly ? { PGOPTIONS: '-c default_transaction_read_only=on' } : {};
        const result = await spawnQueryClient(bin, args, sql + ';\n', env);
        outputTruncated = result.outputTruncated;
        if (result.timedOut || (result.code !== 0 && !outputTruncated)) throw queryClientError(d.name, result);
        const csvRows = parseCsv(result.stdout);
        // Tag perintah psql (UPDATE 3, CREATE TABLE, …) tampil sesudah
        // keluaran CSV; pisahkan dari data.
        const tagRe = /^(INSERT \d+|UPDATE|DELETE|MERGE|COPY) (\d+)$/;
        const ddlRe = /^(CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|VACUUM|ANALYZE|REINDEX|COMMENT)( [A-Z]+)*$/;
        if (csvRows.length) {
          const last = csvRows[csvRows.length - 1];
          if (last.length === 1 && tagRe.test(last[0])) {
            affectedRows = Number(tagRe.exec(last[0])[2]);
            csvRows.pop();
          } else if (last.length === 1 && ddlRe.test(last[0]) && kind === 'write') {
            message = last[0];
            csvRows.pop();
          }
        }
        if (csvRows.length) {
          columns = csvRows[0];
          rows = csvRows.slice(1).map((r) => {
            const cells = r.map((c) => (c === 'NULL' ? null : c));
            while (cells.length < columns.length) cells.push(null);
            return cells.slice(0, columns.length);
          });
        }
      }
    }

    const capped = capQueryRows(columns, rows);
    const truncated = capped.truncated || outputTruncated;
    const notes = [];
    if (truncated) notes.push(`Hasil dibatasi ${QUERY_MAX_ROWS} baris pertama${capped.rowCount > QUERY_MAX_ROWS ? ` dari ${capped.rowCount} baris terbaca` : ''} — tambah LIMIT/WHERE untuk melihat sisanya.`);
    if (capped.cellTruncated) notes.push('Sebagian sel sangat panjang dipotong tampilannya.');
    if (kind === 'write' && affectedRows !== null && Number.isFinite(affectedRows)) {
      message = `${affectedRows} baris terpengaruh.`;
    } else if (kind === 'write' && !message && !columns.length) {
      message = 'Pernyataan selesai dijalankan.';
    }
    return {
      ok: true,
      engine: input.engine,
      target: targetLabel,
      readOnly,
      kind,
      keyword,
      columns: capped.columns,
      rows: capped.rows,
      rowCount: capped.rowCount,
      returnedRows: capped.returnedRows,
      truncated,
      affectedRows: Number.isFinite(affectedRows) ? affectedRows : null,
      message,
      note: notes.length ? notes.join(' ') : null,
      durationMs: Date.now() - startedAt,
    };
  }

  // --- Dump untuk Backup Lengkap ---
  function spawnDumpToFile(argv, destFile) {
    return spawnDumpToFileProcess(argv, destFile);
  }
  // Segarkan dump kedua mesin server sebelum backup dibuat. Mesin yang
  // tidak berjalan dilewati dengan catatan jujur di status.json (dump
  // lama, bila ada, dipertahankan dan ditandai basi).
  async function refreshDumps() {
    fs.mkdirSync(dumpsDir, { recursive: true });
    const report = { generatedAt: new Date().toISOString(), engines: {} };
    for (const d of ENGINES.filter((e) => e.processName)) {
      const dest = path.join(dumpsDir, d.id + '.sql');
      const hasOld = fs.existsSync(dest);
      if (managedState(d) !== 'running') {
        report.engines[d.id] = {
          state: 'skipped',
          note: isInitialized(d.id)
            ? `${d.name} tidak berjalan saat backup dibuat — dump dilewati${hasOld ? ', dump lama dipertahankan (basi)' : ''}`
            : `${d.name} belum disiapkan — tidak ada yang di-dump`,
          staleDump: hasOld,
        };
        continue;
      }
      try {
        const dbs = (await listDatabases(d.id)).filter((x) => !x.system).map((x) => x.name);
        if (!dbs.length) {
          report.engines[d.id] = { state: 'skipped', note: `${d.name} berjalan tetapi belum ada database pengguna`, staleDump: hasOld };
          continue;
        }
        const bin = firstBin(d.dumpBins);
        if (!bin) throw new Error(`Program dump ${d.name} tidak ditemukan`);
        const argv = d.id === 'mariadb'
          ? [bin, `--socket=${socketPath(d.id)}`, '--user=root', '--routines', '--events', '--databases', ...dbs]
          : [bin, '-h', baseDir, '-p', String(d.port), '-U', 'postgres', '--clean', '--if-exists'];
        const size = await spawnDumpToFile(argv, dest);
        report.engines[d.id] = { state: 'dumped', databases: dbs, size, note: d.id === 'mariadb' ? 'Dump database pengguna (user/grant dibuat ulang lewat panel saat pemulihan manual)' : 'Dump pg_dumpall (termasuk role; pemulihan manual lewat psql)' };
      } catch (e) {
        report.engines[d.id] = { state: 'failed', note: `Dump ${d.name} gagal: ${e.message}`, staleDump: hasOld };
      }
    }
    report.note = 'Pemulihan dump bersifat manual: impor berkas .sql ini lewat Terminal/klien database. Data mentah mesin tidak ikut backup.';
    fs.writeFileSync(path.join(dumpsDir, 'status.json'), JSON.stringify(report, null, 2) + '\n');
    return report;
  }

  return {
    status, jobStatus, startInstall, startInit, start, stop,
    listDatabases, createDatabase, dropDatabase,
    scanSqlite, createSqlite, sqliteTables, refreshDumps, runQuery,
    baseDir, dumpsDir,
  };
}
module.exports = {
  createDatabases, ENGINES, validateIdentifier, isSystemDatabase,
  quoteIdent, sqlLiteral, connectionUrl, parseDbVersion,
  buildListSql, buildCreateSql, buildDropSql, installArgs,
  classifyQuery, stripSqlForAnalysis, parseCsv, parseTabBatch, parseSqliteJson,
  capQueryRows, QUERY_MAX_ROWS,
  _spawnQueryClient: spawnQueryClientProcess, _spawnDumpToFile: spawnDumpToFileProcess,
};
