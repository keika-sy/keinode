'use strict';
// Ekspor diagnostik (v0.25.0): satu bundel teks berisi ringkasan
// status/layanan/kesehatan/insiden/log untuk dibagikan saat ada
// masalah. Rahasia TIDAK PERNAH ikut: penyensoran berlapis —
// (1) nilai rahasia persis yang diketahui server diganti '[disensor]',
// (2) kunci objek berbau rahasia (password/token/secret/cookie/dll)
//     nilainya diganti apa pun isinya,
// (3) pola teks umum (Bearer …, TUNNEL_TOKEN=…, blok kunci privat,
//     alamat otpauth) disensor di semua teks termasuk log.
// Daftar eksplisit di bawah adalah kontraknya; smoke test menanam
// token palsu dan memastikan tidak muncul di hasil.
const REDACTED = '[disensor]';
const SECRET_KEY_RE = /(pass(word|wd)?|token|secret|cookie|session|api[-_]?key|access[-_]?key|private|credential|totp|salt|hash|authorization|bearer)/i;
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, REDACTED],
  // Header otorisasi / cookie: seluruh nilainya rahasia.
  [/\b(Authorization\s*[:=]\s*)(?:Basic|Bearer|Digest|Token)?\s*\S+/gi, '$1' + REDACTED],
  [/\b(Authorization\s+)(?:Basic|Bearer|Digest|Token)\s+\S+/gi, '$1' + REDACTED],
  [/\b(Cookie\s*[:=]\s*)[^\r\n]+/gi, '$1' + REDACTED],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ' + REDACTED],
  // Token link berbagi publik /s/<32 hex> tidak boleh ikut bundel.
  [/(\/s\/)[0-9a-f]{32}\b/gi, '$1' + REDACTED],
  // Kredensial userinfo di URL: skema://pengguna:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, '$1' + REDACTED + '@'],
  [/(otpauth:\/\/[^\s]*[?&]secret=)[^&\s]+/gi, '$1' + REDACTED],
  // Parameter query rahasia: ?api_key=… &token=… dst.
  [/([?&](?:api[-_]?key|access[-_]?token|token|password|passwd|secret|auth|session|cookie|client[-_]?secret)=)[^&\s"']+/gi, '$1' + REDACTED],
  // Argumen proses: --token nilai, --api-key=nilai, --password nilai, dst.
  [/(--(?:token|api[-_]?key|access[-_]?key|client[-_]?secret|password|passwd|secret|auth|cookie|session)(?:=|\s+))\S+/gi, '$1' + REDACTED],
  // Penugasan env/config umum: API_KEY=…, DB_PASSWORD: …, client_secret=…,
  // aws_secret_access_key=…, session=…, keinode_session=…
  [/\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|cookie|session)[A-Za-z0-9_.-]*\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1' + REDACTED],
  // Token mentah berformat dikenal (temuan 45) — muncul di log apa
  // adanya tanpa label kunci di depannya.
  [/\bkn_[A-Za-z0-9_-]{20,}\b/g, REDACTED], // token API KeiNode
  [/\bwhsec_[A-Za-z0-9_-]{8,}\b/g, REDACTED], // secret webhook
  [/\bbot\d{5,}:[A-Za-z0-9_-]{20,}\b/g, REDACTED], // token bot Telegram (bentuk bot<id>:<secret>)
  [/\b\d{5,}:[A-Za-z0-9_-]{30,}\b/g, REDACTED], // token bot Telegram mentah <id>:<secret>
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, REDACTED], // JWT
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, REDACTED], // token GitHub klasik
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, REDACTED], // token GitHub fine-grained
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED], // AWS access key id
  [/\bAIza[A-Za-z0-9_-]{20,}\b/g, REDACTED], // Google API key
  // Password database dalam bentuk env/argumen khas (temuan 45).
  [/\b((?:PGPASSWORD|MYSQL_PWD|DATABASE_URL|DBPASS|dbpass)\s*[:=]\s*)\S+/g, '$1' + REDACTED],
  [/\b(password\s*=\s*)[^\s;]+/gi, '$1' + REDACTED], // conninfo libpq password=…
  // Pasangan JSON berkunci rahasia.
  [/("?(?:password|passwd|token|secret|apiKey|api_key|access_key|client_secret|cookie|session|authorization)"?\s*[:=]\s*")[^"]*(")/gi, '$1' + REDACTED + '$2'],
];

function redactText(text, secrets = []) {
  let out = String(text == null ? '' : text);
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 6) out = out.split(s).join(REDACTED);
  }
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

function redactValue(value, secrets = []) {
  if (typeof value === 'string') return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, secrets));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY_RE.test(k) ? REDACTED : redactValue(v, secrets);
    }
    return out;
  }
  return value;
}

function tailLines(text, maxLines) {
  const lines = String(text || '').split('\n');
  return lines.slice(-maxLines).join('\n');
}

// Rakit bundel diagnostik sebagai teks polos (mudah dibaca manusia dan
// ditempel ke chat). logs: { namaSumber: teksLog } — tiap sumber
// dipotong 200 baris terakhir. Semua bagian melewati penyensoran.
function buildDiagnostics({ version, generatedAt, status, settings, services, health, incidents, logs, secrets = [] }) {
  const parts = [];
  parts.push('KeiNode — bundel diagnostik');
  parts.push('Dibuat: ' + (generatedAt || new Date().toISOString()));
  parts.push('Versi: ' + version);
  parts.push('Catatan: rahasia (password, token, secret, cookie) disensor otomatis dan tidak ikut bundel ini.');
  const section = (title, body) => {
    parts.push('', '===== ' + title + ' =====', body);
  };
  section('Status perangkat', JSON.stringify(redactValue(status || {}, secrets), null, 2));
  section('Pengaturan', JSON.stringify(redactValue(settings || {}, secrets), null, 2));
  section('Layanan', JSON.stringify(redactValue(services || {}, secrets), null, 2));
  section('Kesehatan layanan', JSON.stringify(redactValue(health || {}, secrets), null, 2));
  section('Insiden terakhir', JSON.stringify(redactValue((incidents || []).slice(-50), secrets), null, 2));
  for (const [name, text] of Object.entries(logs || {})) {
    section('Log: ' + name, redactText(tailLines(text, 200), secrets) || '(kosong)');
  }
  // Lapisan terakhir: saring seluruh bundel sekali lagi.
  return redactText(parts.join('\n') + '\n', secrets);
}

module.exports = { buildDiagnostics, redactText, redactValue, REDACTED, SECRET_KEY_RE };
