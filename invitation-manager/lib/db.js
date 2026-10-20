'use strict';

/**
 * Lapisan database — DUAL BACKEND dengan satu antarmuka async:
 *
 *  1) LOKAL (default, dipakai di sandbox/preview & `npm start`):
 *     SQLite via sql.js (WASM) yang dipersist ke satu file data/app.db.
 *
 *  2) REMOTE (dipakai di Vercel): libSQL/Turso lewat HTTP (@libsql/client/http,
 *     murni JS tanpa binary native). Diaktifkan bila TURSO_DATABASE_URL di-set.
 *
 * Semua fungsi mengembalikan Promise agar satu kode jalan di kedua backend.
 * PENTING untuk serverless: setiap operasi di-await sebelum merespons.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hashPassword } = require('./auth');

const REMOTE_URL = process.env.TURSO_DATABASE_URL || process.env.LIBSQL_DATABASE_URL || '';
const REMOTE_TOKEN = process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || '';
const IS_REMOTE = Boolean(REMOTE_URL);

const DATA_DIR = process.env.DB_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db');

// Nilai default (URL asli milik pengguna, sudah diverifikasi mempersonalisasi ?to=nama).
const DEFAULT_BASE_URL = 'https://haris-aul-nikah.vercel.app';
const DEFAULT_LINK_PATTERN = '{base_url}/?to={nama}';

let impl = null; // { run, get, all, exec, batch }

// ---------- Backend 1: sql.js (lokal) ----------

let sqljsDb = null;
let saveTimer = null;

function persistSqljs() {
  if (!sqljsDb) return;
  const data = sqljsDb.export();
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, Buffer.from(data));
  fs.renameSync(tmp, DB_PATH);
}
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; persistSqljs(); }, 120);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}
function lastIdSqljs() {
  const r = sqljsDb.exec('SELECT last_insert_rowid() AS id');
  return r.length ? r[0].values[0][0] : 0;
}
function makeSqljs() {
  return {
    async run(sql, args = []) {
      sqljsDb.run(sql, args);
      const info = { changes: sqljsDb.getRowsModified(), lastInsertRowid: lastIdSqljs() };
      scheduleSave();
      return info;
    },
    async get(sql, args = []) {
      const st = sqljsDb.prepare(sql);
      try { if (args.length) st.bind(args); return st.step() ? st.getAsObject() : undefined; }
      finally { st.free(); }
    },
    async all(sql, args = []) {
      const st = sqljsDb.prepare(sql);
      try { if (args.length) st.bind(args); const out = []; while (st.step()) out.push(st.getAsObject()); return out; }
      finally { st.free(); }
    },
    async exec(sql) { sqljsDb.exec(sql); scheduleSave(); },
    async batch(stmts) {
      sqljsDb.run('BEGIN');
      try { for (const s of stmts) sqljsDb.run(s.sql, s.args || []); sqljsDb.run('COMMIT'); scheduleSave(); }
      catch (e) { sqljsDb.run('ROLLBACK'); throw e; }
    },
  };
}

// ---------- Backend 2: libSQL / Turso (remote, HTTP) ----------

function toPlain(v) { return typeof v === 'bigint' ? Number(v) : v; }
function makeLibsql(client) {
  const norm = (res) => res.rows.map((row) => {
    const o = {};
    res.columns.forEach((c, i) => { o[c] = toPlain(row[i]); });
    return o;
  });
  return {
    async run(sql, args = []) {
      const res = await client.execute({ sql, args });
      return { changes: Number(res.rowsAffected || 0), lastInsertRowid: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : 0 };
    },
    async get(sql, args = []) { const rows = norm(await client.execute({ sql, args })); return rows[0]; },
    async all(sql, args = []) { return norm(await client.execute({ sql, args })); },
    async exec(sql) { await client.executeMultiple(sql); },
    async batch(stmts) { await client.batch(stmts.map((s) => ({ sql: s.sql, args: s.args || [] })), 'write'); },
  };
}

// ---------- Antarmuka publik (proxy ke impl aktif) ----------

const api = {
  run: (sql, args) => impl.run(sql, args),
  get: (sql, args) => impl.get(sql, args),
  all: (sql, args) => impl.all(sql, args),
  exec: (sql) => impl.exec(sql),
  batch: (stmts) => impl.batch(stmts),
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

async function genCode(taken) {
  let code = '';
  do {
    code = crypto.randomBytes(4).toString('hex').slice(0, 6);
    if (taken && taken.has(code)) continue;
    // eslint-disable-next-line no-await-in-loop
  } while (await api.get('SELECT 1 AS x FROM guests WHERE code = ?', [code]));
  if (taken) taken.add(code);
  return code;
}

async function logActivity(username, action, detail = '') {
  await api.run('INSERT INTO activity (username, action, detail) VALUES (?, ?, ?)', [username, action, detail]);
}

async function ensureSeed() {
  const userCount = (await api.get('SELECT COUNT(*) AS c FROM users')).c;
  if (Number(userCount) === 0) {
    const users = [
      { username: 'haris', display_name: 'Haris', password: process.env.HARIS_PASSWORD || 'haris123' },
      { username: 'aul', display_name: 'Aul', password: process.env.AUL_PASSWORD || 'aul123' },
    ];
    for (const u of users) {
      // eslint-disable-next-line no-await-in-loop
      await api.run('INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
        [u.username, u.display_name, hashPassword(u.password)]);
    }
    console.log('[seed] Pengguna haris & aul dibuat.');
  }

  if (!(await api.get('SELECT 1 AS x FROM template WHERE id = 1'))) {
    await api.run("INSERT INTO template (id, body, updated_at, updated_by) VALUES (1, ?, datetime('now'), 'sistem')",
      [DEFAULT_TEMPLATE]);
    console.log('[seed] Template pesan default dibuat.');
  }

  const upsertSetting = (key, value) => ({
    sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
    args: [key, value],
  });
  await api.batch([
    upsertSetting('base_url', DEFAULT_BASE_URL),
    upsertSetting('link_pattern', DEFAULT_LINK_PATTERN),
  ]);

  // Migrasi: bila URL belum diatur & pola masih default hosted lama, arahkan ke situs live.
  const baseRow = await api.get("SELECT value FROM settings WHERE key = 'base_url'");
  const patternRow = await api.get("SELECT value FROM settings WHERE key = 'link_pattern'");
  const oldPatterns = ['{base_url}/?u={kode}', '{base_url}/u/{kode}'];
  if (baseRow && String(baseRow.value).trim() === '' && patternRow && oldPatterns.includes(patternRow.value)) {
    await api.run('UPDATE settings SET value = ? WHERE key = ?', [DEFAULT_BASE_URL, 'base_url']);
    await api.run('UPDATE settings SET value = ? WHERE key = ?', [DEFAULT_LINK_PATTERN, 'link_pattern']);
  }

  const guestCount = (await api.get('SELECT COUNT(*) AS c FROM guests')).c;
  if (Number(guestCount) === 0) {
    const taken = new Set();
    const stmts = [];
    for (let i = 0; i < SAMPLE_GUESTS.length; i++) {
      const g = SAMPLE_GUESTS[i];
      const sentBy = i === 5 ? 'Haris' : i === 8 ? 'Aul' : null;
      // eslint-disable-next-line no-await-in-loop
      const code = await genCode(taken);
      stmts.push({
        sql: 'INSERT INTO guests (name, phone, group_name, status, sender, sent_at, code) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [g.name, g.phone, g.group, sentBy ? 'sent' : 'pending', sentBy, sentBy ? new Date().toISOString() : null, code],
      });
    }
    await api.batch(stmts);
    console.log(`[seed] ${SAMPLE_GUESTS.length} tamu contoh dibuat.`);
  }
}

async function initDb() {
  if (IS_REMOTE) {
    // eslint-disable-next-line global-require
    const { createClient } = require('@libsql/client/http');
    const client = createClient({ url: REMOTE_URL, authToken: REMOTE_TOKEN || undefined });
    impl = makeLibsql(client);
    console.log('[db] Backend: libSQL/Turso (remote HTTP).');
  } else {
    // eslint-disable-next-line global-require
    const initSqlJs = require('sql.js');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const SQL = await initSqlJs();
    sqljsDb = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
    sqljsDb.run('PRAGMA foreign_keys = ON;');
    impl = makeSqljs();
    console.log(`[db] Backend: SQLite lokal (sql.js) di ${DB_PATH}`);
    for (const sig of ['SIGINT', 'SIGTERM']) {
      process.on(sig, () => { try { persistSqljs(); } catch { /* ignore */ } process.exit(0); });
    }
    process.on('exit', () => { try { persistSqljs(); } catch { /* ignore */ } });
  }
  await impl.exec(SCHEMA);
  await ensureSeed();
  if (!IS_REMOTE) persistSqljs();
}

module.exports = { initDb, api, genCode, logActivity, persistSqljs, IS_REMOTE };
