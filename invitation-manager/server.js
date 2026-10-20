'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const { initDb, api, genCode, logActivity } = require('./lib/db');
const { hashPassword, verifyPassword, newToken } = require('./lib/auth');
const { csvToGuests, normalizePhone } = require('./lib/csv');
const { PLACEHOLDERS, buildLink, renderMessage, waLink } = require('./lib/message');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7);
const SENDERS = ['Haris', 'Aul'];
const COOKIE_NAME = 'ham_sid';

// Lokasi folder frontend (public/). Di lokal = ./public; di serverless Vercel
// bisa berbeda tergantung cara bundling, jadi kita cari yang benar-benar ada.
const PUBLIC_DIR = (() => {
  const candidates = [
    path.join(__dirname, 'public'),
    path.join(__dirname, '..', 'public'),
    path.join(process.cwd(), 'public'),
    '/var/task/public',
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(path.join(c, 'index.html'))) return c; } catch { /* ignore */ }
  }
  return path.join(__dirname, 'public');
})();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '4mb' }));
app.use(express.text({ limit: '4mb', type: ['text/csv', 'text/plain'] }));

// ---------- Inisialisasi DB (lazy, sekali per instance) ----------
// Di serverless (Vercel) modul bisa di-reuse antar-request; init cukup sekali.
let dbReady = null;
function ensureDb() {
  if (!dbReady) dbReady = initDb();
  return dbReady;
}
app.use(async (req, res, next) => {
  try { await ensureDb(); next(); } catch (e) { next(e); }
});

// ---------- Util ----------

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function currentSession(req) {
  let token = null;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) token = auth.slice(7).trim();
  if (!token) token = req.headers['x-auth-token'] || null;
  if (!token && typeof req.query.token === 'string' && req.query.token) token = req.query.token;
  if (!token) token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const row = await api.get(`
    SELECT s.token, s.expires_at, u.id AS user_id, u.username, u.display_name
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `, [token]);
  if (!row) return null;
  if (String(row.expires_at) < new Date().toISOString()) {
    await api.run('DELETE FROM sessions WHERE token = ?', [token]);
    return null;
  }
  return row;
}

async function requireAuth(req, res, next) {
  try {
    const s = await currentSession(req);
    if (!s) return res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
    req.user = { id: s.user_id, username: s.username, displayName: s.display_name };
    next();
  } catch (e) { next(e); }
}

// Pembatasan sederhana untuk login (anti brute-force ringan, in-memory best-effort).
const loginAttempts = new Map();
function loginLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, resetAt: now + 10 * 60 * 1000 };
  if (now > rec.resetAt) { rec.count = 0; rec.resetAt = now + 10 * 60 * 1000; }
  loginAttempts.set(ip, rec);
  return rec.count >= 8;
}
function bumpLogin(ip) {
  const rec = loginAttempts.get(ip);
  if (rec) rec.count += 1;
}

async function getSettings() {
  const rows = await api.all('SELECT key, value FROM settings');
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return { base_url: out.base_url || '', link_pattern: out.link_pattern || '' };
}

async function getTemplate() {
  return api.get('SELECT body, updated_at, updated_by FROM template WHERE id = 1');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function infoPage(title, message) {
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body{font-family:Georgia,serif;background:#f7f3ea;color:#3a332b;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:20px}
  .b{background:#fff;border:1px solid #e8dfc9;border-radius:16px;padding:36px 28px;max-width:420px;box-shadow:0 6px 24px rgba(58,51,43,.08)}
  h1{font-size:1.3rem;font-weight:400;margin:0 0 10px}
  p{color:#7c6f58;font-size:.95rem;line-height:1.7;margin:0}
</style></head>
<body><div class="b"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div></body></html>`;
}

function sendCookie(res, token) {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

// ---------- Auth ----------

app.post('/api/login', async (req, res, next) => {
  try {
    const ip = req.ip || 'unknown';
    if (loginLimited(ip)) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi 10 menit lagi.' });
    const { username, password } = req.body || {};
    const user = await api.get('SELECT * FROM users WHERE username = ?', [String(username || '').toLowerCase().trim()]);
    if (!user || !verifyPassword(password || '', user.password_hash)) {
      bumpLogin(ip);
      return res.status(401).json({ error: 'Username atau password salah.' });
    }
    await api.run("DELETE FROM sessions WHERE expires_at < datetime('now')");
    const token = newToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    await api.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', [token, user.id, expires]);
    await logActivity(user.username, 'login', `${user.display_name} masuk ke dashboard`);
    sendCookie(res, token);
    // Token juga dikirim di body sebagai cadangan bila cookie diblokir (mis. di iframe preview).
    res.json({ username: user.username, displayName: user.display_name, token });
  } catch (e) { next(e); }
});

app.post('/api/logout', async (req, res, next) => {
  try {
    const s = await currentSession(req);
    if (s) {
      await api.run('DELETE FROM sessions WHERE token = ?', [s.token]);
      await logActivity(s.username, 'logout', `${s.display_name} keluar dari dashboard`);
    }
    clearCookie(res);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ username: req.user.username, displayName: req.user.displayName });
});

app.post('/api/change-password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    const user = await api.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!verifyPassword(currentPassword || '', user.password_hash)) return res.status(401).json({ error: 'Password lama salah.' });
    await api.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), user.id]);
    await logActivity(user.username, 'password', 'Password diganti');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- Statistik & aktivitas ----------

app.get('/api/stats', requireAuth, async (req, res, next) => {
  try {
    const total = Number((await api.get('SELECT COUNT(*) AS c FROM guests')).c);
    const sent = Number((await api.get("SELECT COUNT(*) AS c FROM guests WHERE status = 'sent'")).c);
    const groups = (await api.all(`
      SELECT group_name AS name, COUNT(*) AS total,
             SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent
      FROM guests GROUP BY group_name ORDER BY group_name
    `)).map((g) => ({ name: g.name, total: Number(g.total), sent: Number(g.sent || 0) }));
    const bySender = [];
    for (const name of SENDERS) {
      // eslint-disable-next-line no-await-in-loop
      const r = await api.get("SELECT COUNT(*) AS c FROM guests WHERE status = 'sent' AND sender = ?", [name]);
      bySender.push({ name, sent: Number(r.c) });
    }
    res.json({ total, sent, pending: total - sent, groups, bySender });
  } catch (e) { next(e); }
});

app.get('/api/activity', requireAuth, async (req, res, next) => {
  try { res.json(await api.all('SELECT username, action, detail, created_at FROM activity ORDER BY id DESC LIMIT 15')); }
  catch (e) { next(e); }
});

// ---------- Tamu ----------

app.get('/api/groups', requireAuth, async (req, res, next) => {
  try {
    const rows = await api.all("SELECT DISTINCT group_name FROM guests WHERE group_name <> '' ORDER BY group_name");
    res.json(rows.map((r) => r.group_name));
  } catch (e) { next(e); }
});

app.get('/api/guests', requireAuth, async (req, res, next) => {
  try {
    const { q, group, status, sender } = req.query;
    const where = [];
    const params = [];
    if (q) { where.push('(name LIKE ? OR phone LIKE ? OR group_name LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    if (group) { where.push('group_name = ?'); params.push(group); }
    if (status === 'sent' || status === 'pending') { where.push('status = ?'); params.push(status); }
    if (sender === 'Haris' || sender === 'Aul') { where.push('sender = ?'); params.push(sender); }
    const sql = `SELECT * FROM guests ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name COLLATE NOCASE`;
    res.json(await api.all(sql, params));
  } catch (e) { next(e); }
});

function validateGuestBody(body, { partial = false } = {}) {
  const errors = [];
  const name = body.name !== undefined ? String(body.name).trim() : undefined;
  const phone = body.phone !== undefined ? normalizePhone(body.phone) : undefined;
  const group = body.group !== undefined ? String(body.group).trim() : undefined;
  if (!partial || name !== undefined) {
    if (!name) errors.push('Nama tamu wajib diisi.');
    if (name && name.length > 120) errors.push('Nama terlalu panjang (maks 120 karakter).');
  }
  if (!partial || phone !== undefined) {
    if (!phone) errors.push('Nomor WhatsApp wajib diisi.');
    else if (!/^\d{8,15}$/.test(phone)) errors.push('Nomor WhatsApp tidak valid (gunakan format Indonesia, mis. 0812… atau 62812…).');
  }
  return { errors, name, phone, group };
}

app.post('/api/guests', requireAuth, async (req, res, next) => {
  try {
    const { errors, name, phone, group } = validateGuestBody(req.body || {});
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });
    const dup = await api.get('SELECT id, name FROM guests WHERE phone = ?', [phone]);
    if (dup) return res.status(409).json({ error: `Nomor sudah terdaftar atas nama "${dup.name}".` });
    const info = await api.run('INSERT INTO guests (name, phone, group_name, code) VALUES (?, ?, ?, ?)',
      [name, phone, group || '', await genCode()]);
    await logActivity(req.user.username, 'guest_add', `Menambah tamu "${name}"`);
    res.status(201).json(await api.get('SELECT * FROM guests WHERE id = ?', [info.lastInsertRowid]));
  } catch (e) { next(e); }
});

app.put('/api/guests/:id', requireAuth, async (req, res, next) => {
  try {
    const guest = await api.get('SELECT * FROM guests WHERE id = ?', [req.params.id]);
    if (!guest) return res.status(404).json({ error: 'Tamu tidak ditemukan.' });
    const { errors, name, phone, group } = validateGuestBody(req.body || {}, { partial: true });
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });
    const newName = name !== undefined ? name : guest.name;
    const newPhone = phone !== undefined ? phone : guest.phone;
    const newGroup = group !== undefined ? group : guest.group_name;
    const dup = await api.get('SELECT id FROM guests WHERE phone = ? AND id <> ?', [newPhone, guest.id]);
    if (dup) return res.status(409).json({ error: 'Nomor sudah dipakai tamu lain.' });
    await api.run("UPDATE guests SET name = ?, phone = ?, group_name = ?, updated_at = datetime('now') WHERE id = ?",
      [newName, newPhone, newGroup, guest.id]);
    await logActivity(req.user.username, 'guest_edit', `Mengubah tamu "${newName}"`);
    res.json(await api.get('SELECT * FROM guests WHERE id = ?', [guest.id]));
  } catch (e) { next(e); }
});

app.delete('/api/guests/:id', requireAuth, async (req, res, next) => {
  try {
    const guest = await api.get('SELECT * FROM guests WHERE id = ?', [req.params.id]);
    if (!guest) return res.status(404).json({ error: 'Tamu tidak ditemukan.' });
    await api.run('DELETE FROM guests WHERE id = ?', [guest.id]);
    await logActivity(req.user.username, 'guest_delete', `Menghapus tamu "${guest.name}"`);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/guests/:id/send', requireAuth, async (req, res, next) => {
  try {
    const guest = await api.get('SELECT * FROM guests WHERE id = ?', [req.params.id]);
    if (!guest) return res.status(404).json({ error: 'Tamu tidak ditemukan.' });
    if (guest.status === 'sent') return res.status(409).json({ error: `Tamu ini sudah tercatat terkirim oleh ${guest.sender}.` });
    let sender = req.body && req.body.sender;
    if (!SENDERS.includes(sender)) sender = req.user.displayName;
    await api.run("UPDATE guests SET status = 'sent', sender = ?, sent_at = ?, updated_at = datetime('now') WHERE id = ?",
      [sender, new Date().toISOString(), guest.id]);
    await logActivity(req.user.username, 'mark_sent', `Mencatat undangan terkirim ke "${guest.name}" (petugas: ${sender})`);
    res.json(await api.get('SELECT * FROM guests WHERE id = ?', [guest.id]));
  } catch (e) { next(e); }
});

app.post('/api/guests/:id/undo', requireAuth, async (req, res, next) => {
  try {
    const guest = await api.get('SELECT * FROM guests WHERE id = ?', [req.params.id]);
    if (!guest) return res.status(404).json({ error: 'Tamu tidak ditemukan.' });
    await api.run("UPDATE guests SET status = 'pending', sender = NULL, sent_at = NULL, updated_at = datetime('now') WHERE id = ?", [guest.id]);
    await logActivity(req.user.username, 'mark_undo', `Membatalkan status terkirim "${guest.name}"`);
    res.json(await api.get('SELECT * FROM guests WHERE id = ?', [guest.id]));
  } catch (e) { next(e); }
});

// ---------- Impor / Ekspor CSV ----------

app.post('/api/import', requireAuth, async (req, res, next) => {
  try {
    const csv = typeof req.body === 'string' ? req.body : (req.body && req.body.csv) || '';
    if (!String(csv).trim()) return res.status(400).json({ error: 'Data CSV kosong.' });
    const { guests, errors } = csvToGuests(csv);
    const existingPhones = new Set((await api.all('SELECT phone FROM guests')).map((r) => r.phone));
    const takenCodes = new Set((await api.all('SELECT code FROM guests')).map((r) => r.code));
    let inserted = 0; let duplicates = 0; const dupNames = []; const stmts = []; const seen = new Set();
    for (const g of guests) {
      if (existingPhones.has(g.phone) || seen.has(g.phone)) { duplicates += 1; dupNames.push(g.name); continue; }
      seen.add(g.phone);
      // eslint-disable-next-line no-await-in-loop
      const code = await genCode(takenCodes);
      stmts.push({ sql: 'INSERT INTO guests (name, phone, group_name, code) VALUES (?, ?, ?, ?)', args: [g.name, g.phone, g.group, code] });
      inserted += 1;
    }
    if (stmts.length) await api.batch(stmts);
    await logActivity(req.user.username, 'import', `Impor CSV: ${inserted} tamu baru, ${duplicates} duplikat dilewati`);
    res.json({ inserted, duplicates, duplicateNames: dupNames, errors });
  } catch (e) { next(e); }
});

app.get('/api/export.csv', requireAuth, async (req, res, next) => {
  try {
    const rows = await api.all('SELECT name, phone, group_name, status, sender FROM guests ORDER BY name');
    const escCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = ['nama,nomor whatsapp,kelompok,status,petugas'];
    for (const r of rows) lines.push([r.name, `+${r.phone}`, r.group_name, r.status === 'sent' ? 'terkirim' : 'belum', r.sender || ''].map(escCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tamu-undangan.csv"');
    res.send('\uFEFF' + lines.join('\n'));
  } catch (e) { next(e); }
});

app.get('/api/template.csv', requireAuth, (req, res) => {
  const csv = 'nama,nomor whatsapp,kelompok\nContoh Tamu,081200000001,Keluarga\nTamu Lainnya,081200000002,Sahabat\n';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="contoh-impor-tamu.csv"');
  res.send('\uFEFF' + csv);
});

// ---------- Template pesan & preview ----------

app.get('/api/template', requireAuth, async (req, res, next) => {
  try { res.json({ ...(await getTemplate()), placeholders: PLACEHOLDERS }); }
  catch (e) { next(e); }
});

app.put('/api/template', requireAuth, async (req, res, next) => {
  try {
    const body = req.body && typeof req.body.body === 'string' ? req.body.body : '';
    if (!body.trim()) return res.status(400).json({ error: 'Template pesan tidak boleh kosong.' });
    if (body.length > 4000) return res.status(400).json({ error: 'Template terlalu panjang (maks 4000 karakter).' });
    await api.run("UPDATE template SET body = ?, updated_at = datetime('now'), updated_by = ? WHERE id = 1", [body, req.user.displayName]);
    await logActivity(req.user.username, 'template_edit', 'Memperbarui template pesan');
    res.json({ ...(await getTemplate()), placeholders: PLACEHOLDERS });
  } catch (e) { next(e); }
});

app.post('/api/preview', requireAuth, async (req, res, next) => {
  try {
    const { guestId, body } = req.body || {};
    const guest = await api.get('SELECT * FROM guests WHERE id = ?', [guestId]);
    if (!guest) return res.status(404).json({ error: 'Tamu tidak ditemukan.' });
    const templateBody = typeof body === 'string' ? body : (await getTemplate()).body;
    const { message, link, warnings } = renderMessage(templateBody, guest, await getSettings());
    res.json({ guest: { id: guest.id, name: guest.name, phone: guest.phone }, message, link, warnings, waLink: waLink(guest.phone, message) });
  } catch (e) { next(e); }
});

// ---------- Pengaturan ----------

app.get('/api/settings', requireAuth, async (req, res, next) => {
  try { res.json(await getSettings()); } catch (e) { next(e); }
});

app.put('/api/settings', requireAuth, async (req, res, next) => {
  try {
    const { base_url, link_pattern } = req.body || {};
    const base = String(base_url || '').trim();
    const pattern = String(link_pattern || '').trim();
    if (base && !/^https?:\/\/.+/i.test(base)) return res.status(400).json({ error: 'URL dasar harus diawali http:// atau https://' });
    if (pattern && !pattern.includes('{base_url}')) return res.status(400).json({ error: 'Pola tautan harus memuat {base_url}.' });
    const up = (key, value) => ({ sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [key, value] });
    await api.batch([up('base_url', base), up('link_pattern', pattern || '{base_url}/?to={nama}')]);
    await logActivity(req.user.username, 'settings_edit', base ? `URL dasar diatur: ${base}` : 'URL dasar dikosongkan');
    res.json(await getSettings());
  } catch (e) { next(e); }
});

// ---------- Tautan personal tamu ----------
// /u/{kode} dan /u?u={kode} meneruskan (redirect) ke tautan situs undangan live
// yang dibangun dari Pengaturan (mis. https://haris-aul-nikah.vercel.app/?to=Nama).
async function redirectByCode(req, res) {
  const code = String((req.params && req.params.code) || req.query.u || '').trim();
  if (!/^[a-z0-9]{4,16}$/i.test(code)) {
    return res.status(404).type('html').send(infoPage('Tautan tidak dikenali', 'Periksa kembali tautan undangan Anda, atau hubungi Haris & Aul.'));
  }
  const guest = await api.get('SELECT * FROM guests WHERE code = ?', [code]);
  if (!guest) {
    return res.status(404).type('html').send(infoPage('Tautan tidak dikenali', 'Kode undangan ini tidak terdaftar. Hubungi Haris & Aul untuk tautan yang benar.'));
  }
  const link = buildLink(await getSettings(), guest);
  if (link) return res.redirect(302, link);
  return res.status(503).type('html').send(infoPage('Undangan belum siap', 'URL situs undangan belum diatur di dashboard (menu Pengaturan).'));
}
app.get('/u/:code', async (req, res, next) => { try { await redirectByCode(req, res); } catch (e) { next(e); } });
app.get('/u', async (req, res, next) => { try { await redirectByCode(req, res); } catch (e) { next(e); } });

// Root: dukung pola lama "{base_url}/?u={kode}" lalu teruskan; selain itu tampilkan dashboard.
app.get('/', async (req, res, next) => {
  try {
    const code = String(req.query.u || '').trim();
    if (code) return await redirectByCode(req, res);
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  } catch (e) { next(e); }
});

// ---------- Frontend statis ----------
app.use(express.static(PUBLIC_DIR, {
  etag: false,
  lastModified: false,
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
}));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid.' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
});

// Jalankan server hanya di luar Vercel (di Vercel, app diekspor sebagai handler serverless).
if (!process.env.VERCEL) {
  ensureDb().then(() => {
    app.listen(PORT, HOST, () => {
      console.log(`Haris & Aul - WhatsApp Invitation Manager berjalan di http://${HOST}:${PORT}`);
    });
  }).catch((err) => {
    console.error('Gagal menginisialisasi database:', err);
    process.exit(1);
  });
}

module.exports = app;
