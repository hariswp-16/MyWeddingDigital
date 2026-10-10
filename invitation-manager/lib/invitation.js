'use strict';

/**
 * Penyimpanan template halaman undangan berbasis FILE (bukan kolom database),
 * karena template asli berukuran besar (±10 MB, gambar & font ter-embed base64).
 *
 * - Template aktif disimpan di data/invitation.html.
 * - Template asli yang ikut dengan aplikasi ada di templates/<nama>/index.html
 *   dan dipasang otomatis saat pertama kali dijalankan.
 * - Bila tidak ada template bawaan, dipakai template contoh kecil.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DB_DIR || path.join(__dirname, '..', 'data');
const INV_PATH = process.env.INVITATION_PATH || path.join(DATA_DIR, 'invitation.html');
const META_PATH = `${INV_PATH}.meta.json`;
const TEMPLATES_DIR = path.join(__dirname, '..', 'templates');

// Batas ukuran: di atas ini dashboard tidak memuat HTML ke editor teks
// (diganti alur unduh/unggah file), tapi halaman tamu tetap berfungsi.
const MAX_INLINE_EDIT = 512 * 1024;        // 512 KB
const MAX_HTML_SIZE = 20 * 1024 * 1024;    // 20 MB

// Template contoh kecil (fallback bila template bawaan tidak ada).
const FALLBACK_INVITATION = `<!doctype html>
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
  .card { max-width:560px; margin:26px auto; background:#fff; border:1px solid #e8dfc9; border-radius:16px; padding:28px 22px; box-shadow:0 6px 24px rgba(58,51,43,.08); }
  .guest-name { font-size:1.45rem; margin:2px 0 14px; }
  .card p { line-height:1.8; font-size:.98rem; }
  h2 { font-size:1.1rem; letter-spacing:.12em; text-transform:uppercase; color:var(--gold); margin-bottom:8px; font-weight:400; }
  footer { padding:30px 20px 64px; color:#7c6f58; font-size:.92rem; }
</style>
</head>
<body>
  <!-- TEMPLATE CONTOH — ganti dengan template asli Anda (menu Undangan). -->
  <section class="hero">
    <div class="small">The Wedding Of</div>
    <h1>Haris <span class="amp">&amp;</span> Aul</h1>
  </section>
  <section class="card">
    <p>Kepada Yth. Bapak/Ibu/Saudara/i,</p>
    <div class="guest-name">Nama Tamu</div>
    <p>Tanpa mengurangi rasa hormat, kami mengundang Anda untuk hadir dan memberikan doa restu pada acara pernikahan kami.</p>
  </section>
  <section class="card">
    <h2>Resepsi</h2>
    <p>[Waktu &amp; tempat — lengkapi lewat dashboard]</p>
  </section>
  <footer>Kami yang berbahagia,<br><strong>Haris &amp; Aul</strong></footer>
</body>
</html>`;

let cache = { mtime: 0, html: null };

function findBundledTemplate() {
  try {
    for (const dir of fs.readdirSync(TEMPLATES_DIR)) {
      const p = path.join(TEMPLATES_DIR, dir, 'index.html');
      if (fs.existsSync(p)) return p;
    }
  } catch { /* folder templates tidak ada */ }
  return null;
}

function writeMeta(by) {
  const meta = { updated_at: new Date().toISOString(), updated_by: by || 'sistem' };
  fs.writeFileSync(META_PATH, JSON.stringify(meta));
}

function initInvitation() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(INV_PATH)) return;
  const bundled = findBundledTemplate();
  if (bundled) {
    fs.copyFileSync(bundled, INV_PATH);
    writeMeta('sistem');
    console.log(`[invitation] Template asli dipasang dari ${path.relative(process.cwd(), bundled)}`);
  } else {
    fs.writeFileSync(INV_PATH, FALLBACK_INVITATION);
    writeMeta('sistem');
    console.log('[invitation] Template contoh dibuat (template bawaan tidak ditemukan).');
  }
}

function readHtml() {
  const st = fs.statSync(INV_PATH);
  if (cache.html !== null && cache.mtime === st.mtimeMs) return cache.html;
  cache = { mtime: st.mtimeMs, html: fs.readFileSync(INV_PATH, 'utf8') };
  return cache.html;
}

function getMeta() {
  const st = fs.statSync(INV_PATH);
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8')); } catch { /* tanpa meta */ }
  return {
    size: st.size,
    updated_at: meta.updated_at || st.mtime.toISOString(),
    updated_by: meta.updated_by || 'sistem',
    inline: st.size <= MAX_INLINE_EDIT,
  };
}

function saveHtml(html, by) {
  const tmp = `${INV_PATH}.tmp`;
  fs.writeFileSync(tmp, html, 'utf8');
  fs.renameSync(tmp, INV_PATH);
  writeMeta(by);
  cache = { mtime: 0, html: null };
}

module.exports = {
  initInvitation,
  readHtml,
  getMeta,
  saveHtml,
  INV_PATH,
  MAX_INLINE_EDIT,
  MAX_HTML_SIZE,
};
