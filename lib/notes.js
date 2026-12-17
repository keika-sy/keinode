'use strict';
// Papan Tempel — catatan teks pendek yang disimpan di data/notes.json.
// Maks 50 catatan (terbaru di depan, sisanya dibuang), teks maks 10000 karakter.
const fs = require('fs');
const { tempPathFor } = require('./compat');
const path = require('path');
const crypto = require('crypto');

const MAX_NOTES = 50;
const MAX_TEXT = 10000;

function createNotes(dataDir) {
  const file = path.join(dataDir, 'notes.json');

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(raw) ? raw.filter((n) => n && typeof n.text === 'string') : [];
    } catch { return []; }
  }
  function save(notes) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = tempPathFor(file);
    fs.writeFileSync(tmp, JSON.stringify(notes, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function list() { return load(); }

  function add(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Teks catatan tidak boleh kosong');
    if (text.length > MAX_TEXT) throw new Error(`Teks terlalu panjang (maksimal ${MAX_TEXT.toLocaleString('id-ID')} karakter)`);
    const note = { id: Date.now().toString(36) + crypto.randomBytes(4).toString('hex'), text, createdAt: new Date().toISOString() };
    const notes = [note, ...load()].slice(0, MAX_NOTES);
    save(notes);
    return note;
  }

  function remove(id) {
    const notes = load();
    const next = notes.filter((n) => n.id !== id);
    if (next.length === notes.length) throw new Error('Catatan tidak ditemukan');
    save(next);
    return { ok: true };
  }

  function clear() { save([]); return { ok: true }; }

  return { list, add, remove, clear, MAX_NOTES, MAX_TEXT };
}
module.exports = { createNotes };
