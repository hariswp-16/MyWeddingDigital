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
CREATE TABLE IF NOT EXISTS invitation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  html TEXT NOT NULL,
  updated_at TEXT,
  updated_by TEXT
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

// Template CONTOH halaman undangan — diganti dengan template asli pengguna
// lewat dashboard (menu "Undangan"). Token {nama} dan frasa "Dear Tamu Undangan"
// diganti otomatis dengan nama tamu saat halaman dibuka.
const DEFAULT_INVITATION = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Undangan Pernikahan Haris &amp; Aul</title>
<style>
  :root { --gold:#b99a5b; --ink:#3a332b; --soft:#f7f3ea; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:Georgia,'Times New Roman',serif; background:var(--soft); color:var(--ink); text-align:center; }
  .hero { padding:72px 20px 48px; background:linear-gradient(180deg,#efe7d6,var(--soft)); }
  .hero .small { letter-spacing:.35em; text-transform:uppercase; font-size:.75rem; color:var(--gold); }
  h1 { font-size:2.5rem; margin:14px 0 6px; font-weight:400; }
  .amp { color:var(--gold); font-style:italic; }
  .date { margin-top:10px; color:#7c6f58; font-size:.95rem; }
  .card { max-width:560px; margin:26px auto; background:#fff; border:1px solid #e8dfc9; border-radius:16px; padding:28px 22px; box-shadow:0 6px 24px rgba(58,51,43,.08); }
  .greeting { color:var(--gold); font-style:italic; margin-bottom:8px; }
  .guest-name { font-size:1.45rem; margin:2px 0 14px; }
  .card p { line-height:1.8; font-size:.98rem; }
  h2 { font-size:1.1rem; letter-spacing:.12em; text-transform:uppercase; color:var(--gold); margin-bottom:8px; font-weight:400; }
  footer { padding:30px 20px 64px; color:#7c6f58; font-size:.92rem; }
  footer .sign { margin-top:12px; }
  .note { font-size:.78rem; color:#9b8f77; margin-top:14px; }
</style>
</head>
<body>
  <!-- ============================================================
       TEMPLATE CONTOH. Ganti seluruh isi ini dengan template
       undangan asli Anda melalui dashboard (menu "Undangan").
       Nama tamu: tulis token {nama}, ATAU biarkan frasa
       "Dear Tamu Undangan" — keduanya diganti otomatis.
       ============================================================ -->
  <section class="hero">
    <div class="small">The Wedding Of</div>
    <h1>Haris <span class="amp">&amp;</span> Aul</h1>
    <div class="date">[Tanggal acara — lengkapi lewat editor]</div>
  </section>

  <section class="card">
    <p class="greeting">Kepada Yth. Bapak/Ibu/Saudara/i,</p>
    <div class="guest-name">Dear Tamu Undangan,</div>
    <p>Dengan memohon rahmat dan ridha Allah SWT, tanpa mengurangi rasa hormat kami mengundang Anda untuk hadir dan memberikan doa restu pada acara pernikahan kami.</p>
  </section>

  <section class="card">
    <h2>Akad Nikah</h2>
    <p>[Waktu &amp; tempat akad — lengkapi lewat editor]</p>
  </section>

  <section class="card">
    <h2>Resepsi</h2>
    <p>[Waktu &amp; tempat resepsi — lengkapi lewat editor]</p>
  </section>

  <footer>
    <p>Kehadiran dan doa restu Anda merupakan kebahagiaan terbesar bagi kami.</p>
    <p class="sign">Kami yang berbahagia,<br><strong>Haris &amp; Aul</strong></p>
    <p class="note">Halaman ini template contoh dari dashboard — ganti dengan template undangan asli Anda.</p>
  </footer>
</body>
</html>`;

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
  // URL dasar sengaja dikosongkan — diisi SETELAH website undangan tayang.
  upsertSetting('base_url', '');
  upsertSetting('link_pattern', '{base_url}/u/{kode}');

  // Halaman undangan kini dihosting di aplikasi ini (/u/{kode}).
  // Bila pengguna belum pernah mengatur URL & pola masih default lama, perbarui.
  const baseRow = api.get("SELECT value FROM settings WHERE key = 'base_url'");
  const patternRow = api.get("SELECT value FROM settings WHERE key = 'link_pattern'");
  if (baseRow && String(baseRow.value).trim() === '' && patternRow && patternRow.value === '{base_url}/?u={kode}') {
    api.run("UPDATE settings SET value = '{base_url}/u/{kode}' WHERE key = 'link_pattern'");
  }

  if (!api.get('SELECT 1 AS x FROM invitation WHERE id = 1')) {
    api.run('INSERT INTO invitation (id, html, updated_at, updated_by) VALUES (1, ?, datetime(\'now\'), \'sistem\')',
      [DEFAULT_INVITATION]);
    console.log('[seed] Halaman undangan contoh dibuat.');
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
