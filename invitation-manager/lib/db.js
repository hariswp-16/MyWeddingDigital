'use strict';

/**
 * Lapisan database: SQLite via sql.js (SQLite asli yang dikompilasi ke WebAssembly,
 * murni JavaScript — tanpa kompilasi native saat instalasi).
 *
 * Seluruh data disimpan dalam SATU file (data/app.db) di server sehingga dapat
 * dipakai bersama oleh Haris dan Aul dari perangkat mana pun. Perubahan ditulis
 * ke disk secara terjadwal (debounce) dan saat proses berhenti.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const initSqlJs = require('sql.js');
const { hashPassword } = require('./auth');

const DATA_DIR = process.env.DB_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db');

let db = null;
let saveTimer = null;

function persist() {
  if (!db) return;
  const data = db.export();
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, Buffer.from(data));
  fs.renameSync(tmp, DB_PATH);
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; persist(); }, 120);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

function lastId() {
  const res = db.exec('SELECT last_insert_rowid() AS id');
  return res.length ? res[0].values[0][0] : 0;
}

const api = {
  run(sql, params = []) {
    db.run(sql, params);
    const info = { changes: db.getRowsModified(), lastInsertRowid: lastId() };
    scheduleSave();
    return info;
  },
  get(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      if (params.length) stmt.bind(params);
      if (stmt.step()) return stmt.getAsObject();
      return undefined;
    } finally {
      stmt.free();
    }
  },
  all(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      if (params.length) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  },
  exec(sql) { db.exec(sql); scheduleSave(); },
  transaction(fn) {
    return (...args) => {
      db.run('BEGIN');
      try {
        const result = fn(...args);
        db.run('COMMIT');
        scheduleSave();
        return result;
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
    };
  },
};

// ---------- Skema ----------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  group_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent')),
  sender TEXT,
  sent_at TEXT,
  code TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS template (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  updated_at TEXT,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_guests_status ON guests(status);
CREATE INDEX IF NOT EXISTS idx_guests_group ON guests(group_name);
`;

// ---------- Seed awal (hanya saat database masih kosong) ----------

const DEFAULT_TEMPLATE = `Assalamu'alaikum Warahmatullahi Wabarakatuh,

Kepada Yth. {nama},

Dengan memohon rahmat dan ridha Allah SWT, tanpa mengurangi rasa hormat kami mengundang Bapak/Ibu/Saudara/i untuk hadir dan memberikan doa restu pada acara resepsi pernikahan kami:

💍 Haris & Aul

Detail waktu, lokasi, dan informasi acara selengkapnya dapat dilihat melalui tautan berikut:
🔗 {link}

Kehadiran dan doa restu Bapak/Ibu/Saudara/i merupakan kebahagiaan terbesar bagi kami. Terima kasih atas perhatiannya.

Wassalamu'alaikum Warahmatullahi Wabarakatuh.

Kami yang berbahagia,
Haris & Aul`;

// Situs undangan live (URL asli dari pengguna, sudah diverifikasi mempersonalisasi
// sapaan "Dear, Nama Tamu" melalui parameter ?to=nama).
const DEFAULT_BASE_URL = 'https://haris-aul-nikah.vercel.app';
const DEFAULT_LINK_PATTERN = '{base_url}/?to={nama}';

const SAMPLE_GUESTS = [
  { name: 'Budi Santoso', phone: '6281234567001', group: 'Keluarga Haris' },
  { name: 'Siti Rahayu', phone: '6281234567002', group: 'Keluarga Haris' },
  { name: 'Agus Wijaya', phone: '6281234567003', group: 'Keluarga Aul' },
  { name: 'Dewi Lestari', phone: '6281234567004', group: 'Keluarga Aul' },
  { name: 'Ratna Juwita', phone: '6281234567005', group: 'Keluarga Aul' },
  { name: 'Rizky Pratama', phone: '6281234567006', group: 'Sahabat' },
  { name: 'Andi Saputra', phone: '6281234567007', group: 'Sahabat' },
  { name: 'Fajar Ramadhan', phone: '6281234567008', group: 'Rekan Kerja' },
  { name: 'Intan Permatasari', phone: '6281234567009', group: 'Rekan Kerja' },
  { name: 'Hendra Gunawan', phone: '6281234567010', group: 'Tetangga' },
  { name: 'Maya Sari', phone: '6281234567011', group: 'Tetangga' },
  { name: 'Yusuf Maulana', phone: '6281234567012', group: 'Sahabat' },
];

function genCode() {
  let code = '';
  do {
    code = crypto.randomBytes(4).toString('hex').slice(0, 6);
  } while (api.get('SELECT 1 AS x FROM guests WHERE code = ?', [code]));
  return code;
}

function logActivity(username, action, detail = '') {
  api.run('INSERT INTO activity (username, action, detail) VALUES (?, ?, ?)', [username, action, detail]);
}

function ensureSeed() {
  const userCount = api.get('SELECT COUNT(*) AS c FROM users').c;
  if (userCount === 0) {
    const users = [
      { username: 'haris', display_name: 'Haris', password: process.env.HARIS_PASSWORD || 'haris123' },
      { username: 'aul', display_name: 'Aul', password: process.env.AUL_PASSWORD || 'aul123' },
    ];
    for (const u of users) {
      api.run('INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
        [u.username, u.display_name, hashPassword(u.password)]);
    }
    console.log('[seed] Pengguna haris & aul dibuat.');
  }

  if (!api.get('SELECT 1 AS x FROM template WHERE id = 1')) {
    api.run('INSERT INTO template (id, body, updated_at, updated_by) VALUES (1, ?, datetime(\'now\'), \'sistem\')',
      [DEFAULT_TEMPLATE]);
    console.log('[seed] Template pesan default dibuat.');
  }

  const upsertSetting = (key, value) => api.run(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO NOTHING
  `, [key, value]);
  // Default: situs undangan live milik pengguna (URL asli, sudah diverifikasi
  // mempersonalisasi sapaan via parameter ?to=nama).
  upsertSetting('base_url', DEFAULT_BASE_URL);
  upsertSetting('link_pattern', DEFAULT_LINK_PATTERN);

  // Migrasi: bila pengguna belum pernah mengatur URL (masih kosong) dan pola
  // masih default lama (hosted), arahkan ke situs live.
  const baseRow = api.get("SELECT value FROM settings WHERE key = 'base_url'");
  const patternRow = api.get("SELECT value FROM settings WHERE key = 'link_pattern'");
  const oldPatterns = ['{base_url}/?u={kode}', '{base_url}/u/{kode}'];
  if (baseRow && String(baseRow.value).trim() === '' && patternRow && oldPatterns.includes(patternRow.value)) {
    api.run('UPDATE settings SET value = ? WHERE key = ?', [DEFAULT_BASE_URL, 'base_url']);
    api.run('UPDATE settings SET value = ? WHERE key = ?', [DEFAULT_LINK_PATTERN, 'link_pattern']);
  }

  const guestCount = api.get('SELECT COUNT(*) AS c FROM guests').c;
  if (guestCount === 0) {
    const seedAll = api.transaction(() => {
      SAMPLE_GUESTS.forEach((g, i) => {
        // Dua tamu dicontohkan sudah terkirim agar alur pencatatan terlihat.
        const sentBy = i === 5 ? 'Haris' : i === 8 ? 'Aul' : null;
        api.run(`
          INSERT INTO guests (name, phone, group_name, status, sender, sent_at, code)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [
          g.name, g.phone, g.group,
          sentBy ? 'sent' : 'pending',
          sentBy,
          sentBy ? new Date().toISOString() : null,
          genCode(),
        ]);
      });
    });
    seedAll();
    console.log(`[seed] ${SAMPLE_GUESTS.length} tamu contoh dibuat.`);
  }
}

async function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
    console.log(`[db] Database dimuat dari ${DB_PATH}`);
  } else {
    db = new SQL.Database();
    console.log('[db] Database baru dibuat.');
  }
  db.run('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  ensureSeed();
  persist();

  // Pastikan semua perubahan tersimpan saat proses berhenti.
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { try { persist(); } catch { /* ignore */ } process.exit(0); });
  }
  process.on('exit', () => { try { persist(); } catch { /* ignore */ } });
}

module.exports = { initDb, api, genCode, logActivity, persist };
