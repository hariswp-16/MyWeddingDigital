'use strict';

/* ============================ Util ============================ */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtPhone(p) { return p ? `+${p}` : ''; }

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
    + ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

const state = {
  me: null,
  view: 'dashboard',
  guests: [],
  groups: [],
  filters: { q: '', group: '', status: '', sender: '' },
  stats: null,
  template: null,
  settings: null,
  previewGuestId: null,
};

// Token sesi cadangan: dipakai bila cookie diblokir (mis. di iframe preview).
let authToken = null;
try { authToken = localStorage.getItem('ham_token'); } catch { /* storage diblokir */ }

function saveToken(token) {
  authToken = token || null;
  try {
    if (authToken) localStorage.setItem('ham_token', authToken);
    else localStorage.removeItem('ham_token');
  } catch { /* storage diblokir — token tetap ada di memori */ }
}

async function api(path, opts = {}) {
  const headers = {};
  if (opts.body && typeof opts.body === 'string') headers['Content-Type'] = 'application/json';
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
    headers['X-Auth-Token'] = authToken;
  }
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers });
  if (res.status === 401) {
    let msg = 'Sesi berakhir, silakan login ulang.';
    try { const d = await res.json(); if (d.error) msg = d.error; } catch { /* ignore */ }
    if (path !== '/api/login') {
      saveToken(null);
      state.me = null;
      renderLogin();
    }
    throw new Error(msg);
  }
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan.');
  return data;
}

// Unduh file lewat fetch (membawa token bila cookie diblokir), bukan <a href>.
async function downloadFile(path, filename) {
  const headers = authToken
    ? { Authorization: `Bearer ${authToken}`, 'X-Auth-Token': authToken }
    : {};
  const res = await fetch(path, { credentials: 'same-origin', headers });
  if (!res.ok) throw new Error('Gagal mengunduh file.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function errToast(e) { toast(e.message || 'Terjadi kesalahan.', 'error'); }

/* ============================ Modal ============================ */

function openModal(html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  $('.modal-overlay').addEventListener('mousedown', (e) => { if (e.target.classList.contains('modal-overlay')) closeModal(); });
  return $('.modal');
}

function closeModal() { $('#modal-root').innerHTML = ''; }

function confirmDialog(title, message, { okLabel = 'Ya, lanjutkan', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = openModal(`
      <h3>${esc(title)}</h3>
      <p>${message}</p>
      <div class="modal-actions">
        <button class="btn ghost" data-act="cancel">Batal</button>
        <button class="btn ${danger ? 'danger' : ''}" data-act="ok">${esc(okLabel)}</button>
      </div>
    `);
    m.addEventListener('click', (e) => {
      const act = e.target.dataset.act;
      if (!act) return;
      closeModal();
      resolve(act === 'ok');
    });
  });
}

/* ============================ Login ============================ */

function renderLogin() {
  $('#app').innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="emblem">💍</div>
        <h1>Haris &amp; Aul</h1>
        <p class="sub">WhatsApp Invitation Manager</p>
        <form id="login-form">
          <div id="login-error"></div>
          <div class="field">
            <label for="login-user">Username</label>
            <input id="login-user" type="text" autocomplete="username" required placeholder="haris atau aul">
          </div>
          <div class="field">
            <label for="login-pass">Password</label>
            <input id="login-pass" type="password" autocomplete="current-password" required>
          </div>
          <button class="btn" style="width:100%" id="login-btn">Masuk</button>
        </form>
        <div class="login-hint">
          Dashboard privat — hanya untuk <b>Haris</b> &amp; <b>Aul</b>.<br>
          Demo awal: <code>haris / haris123</code> atau <code>aul / aul123</code>
          (ganti lewat variabel lingkungan <code>HARIS_PASSWORD</code> / <code>AUL_PASSWORD</code>).
        </div>
        <div class="btn-row" style="margin-top:12px;justify-content:center">
          <button class="btn ghost small" data-fill="haris">Isi akun Haris</button>
          <button class="btn ghost small" data-fill="aul">Isi akun Aul</button>
          <button class="btn ghost small" id="reset-app" title="Hapus sesi tersimpan & muat ulang versi terbaru">⟳ Muat ulang app</button>
        </div>
      </div>
    </div>
  `;
  $('#reset-app').addEventListener('click', () => {
    try { localStorage.clear(); } catch { /* ignore */ }
    saveToken(null);
    location.reload();
  });
  $$('[data-fill]').forEach((b) => b.addEventListener('click', () => {
    $('#login-user').value = b.dataset.fill;
    $('#login-pass').value = b.dataset.fill === 'haris' ? 'haris123' : 'aul123';
    $('#login-pass').focus();
  }));
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#login-btn');
    const errBox = $('#login-error');
    btn.disabled = true;
    errBox.innerHTML = '';
    try {
      const me = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username: $('#login-user').value, password: $('#login-pass').value }),
      });
      saveToken(me.token);
      // Verifikasi sesi langsung, supaya kegagalan tampak jelas di halaman login.
      state.me = await api('/api/me');
      await enterApp();
    } catch (err) {
      // Tulis ulang ke elemen terbaru (form mungkin baru saja di-render ulang).
      const box = $('#login-error');
      if (box) box.innerHTML = `<div class="login-error">${esc(err.message)}</div>`;
      const b = $('#login-btn');
      if (b) b.disabled = false;
    }
  });
}

/* ============================ App shell ============================ */

const VIEWS = [
  { id: 'dashboard', label: '📊 Dashboard' },
  { id: 'guests', label: '👥 Tamu' },
  { id: 'invitation', label: '🖼 Undangan' },
  { id: 'template', label: '✉️ Template WA' },
  { id: 'settings', label: '⚙️ Pengaturan' },
];

async function enterApp() {
  $('#app').innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <span class="emblem">💍</span>
          <span class="t">Haris &amp; Aul<span class="s">WhatsApp Invitation Manager</span></span>
        </div>
        <span style="flex:1"></span>
        <span class="user-chip"><span class="dot"></span>${esc(state.me.displayName)}</span>
        <button class="icon-btn" id="logout-btn" title="Keluar">Keluar</button>
      </div>
      <nav class="tabs" id="tabs">
        ${VIEWS.map((v) => `<button class="tab" data-view="${v.id}">${v.label}</button>`).join('')}
      </nav>
    </header>
    <main class="main" id="view"></main>
  `;
  $('#logout-btn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch { /* ignore */ }
    saveToken(null);
    state.me = null;
    renderLogin();
  });
  $('#tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (btn) setView(btn.dataset.view);
  });
  setView('dashboard');
}

function setView(view) {
  state.view = view;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  if (location.hash !== `#/${view}`) history.replaceState(null, '', `#/${view}`);
  const router = { dashboard: renderDashboard, guests: renderGuests, invitation: renderInvitation, template: renderTemplate, settings: renderSettings };
  (router[view] || renderDashboard)();
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Personalisasi sisi klien (untuk pratinjau cepat, meniru logika server).
function personalizeClient(html, name) {
  const safe = esc(name);
  let out = String(html).split('{nama}').join(safe);
  for (const phrase of ['Nama Tamu', 'Dear Tamu Undangan', 'Kepada Yth. Tamu Undangan', 'Kepada Yth Tamu Undangan', 'Tamu Undangan yang Terhormat', 'Tamu Undangan']) {
    out = out.replace(new RegExp(escapeRegExp(phrase), 'gi'), safe);
  }
  return out;
}

function fmtSize(bytes) {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

async function ensureSettings() {
  if (!state.settings) state.settings = await api('/api/settings');
  return state.settings;
}

function buildInviteLink(settings, guest, baseOverride) {
  const base = String(baseOverride || settings.base_url || '').trim().replace(/\/+$/, '');
  const pattern = String(settings.link_pattern || '').trim() || '{base_url}/u/{kode}';
  return pattern
    .split('{base_url}').join(base)
    .split('{kode}').join(guest.code || '')
    .split('{nama}').join(encodeURIComponent(guest.name || ''));
}

async function copyInviteLink(guest) {
  try {
    const settings = await ensureSettings();
    let base = String(settings.base_url || '').trim();
    let fallback = false;
    if (!base) { base = location.origin; fallback = true; }
    const link = buildInviteLink(settings, guest, base);
    try {
      await navigator.clipboard.writeText(link);
      toast(`Tautan undangan "${guest.name}" disalin.`, 'success');
    } catch {
      window.prompt('Salin tautan undangan ini:', link);
    }
    if (fallback) toast('Info: URL dasar belum diatur — dipakai URL aplikasi saat ini.');
  } catch (e) { errToast(e); }
}

/* ============================ Dashboard ============================ */

async function renderDashboard() {
  const view = $('#view');
  view.innerHTML = '<p>Memuat…</p>';
  try {
    const [stats, activity] = await Promise.all([api('/api/stats'), api('/api/activity')]);
    state.stats = stats;
    const pct = stats.total ? Math.round((stats.sent / stats.total) * 100) : 0;
    view.innerHTML = `
      <h2 class="view-title">Dashboard</h2>
      <p class="view-sub">Ringkasan pengiriman undangan WhatsApp — dicatat bersama oleh Haris &amp; Aul.</p>

      <div class="stat-grid">
        <div class="stat"><div class="n">${stats.total}</div><div class="l">Total tamu</div></div>
        <div class="stat green"><div class="n">${stats.sent}</div><div class="l">Sudah terkirim</div></div>
        <div class="stat gold"><div class="n">${stats.pending}</div><div class="l">Belum terkirim</div></div>
      </div>

      <div class="card">
        <h3>Progres pengiriman — ${pct}%</h3>
        <div class="progress-outer"><div class="progress-inner" style="width:${pct}%"></div></div>
        <span style="color:var(--muted);font-size:.82rem">${stats.sent} dari ${stats.total} tamu</span>
      </div>

      <div class="two-col">
        <div class="card">
          <h3>Per kelompok tamu</h3>
          ${stats.groups.length ? `
          <table class="simple">
            <thead><tr><th>Kelompok</th><th>Tamu</th><th>Terkirim</th><th>Sisa</th></tr></thead>
            <tbody>
              ${stats.groups.map((g) => `
                <tr>
                  <td>${esc(g.name || '(tanpa kelompok)')}</td>
                  <td>${g.total}</td>
                  <td>${g.sent}</td>
                  <td>${g.total - g.sent}</td>
                </tr>`).join('')}
            </tbody>
          </table>` : '<p style="color:var(--muted)">Belum ada tamu.</p>'}
        </div>
        <div>
          <div class="card">
            <h3>Petugas pengirim</h3>
            ${stats.bySender.map((s) => `
              <div style="display:flex;align-items:center;gap:10px;padding:6px 0">
                <span class="badge gold">👤 ${esc(s.name)}</span>
                <span style="color:var(--muted);font-size:.88rem">${s.sent} undangan tercatat terkirim</span>
              </div>`).join('')}
          </div>
          <div class="card">
            <h3>Aktivitas terakhir</h3>
            ${activity.length ? `
            <ul class="activity-list">
              ${activity.map((a) => `
                <li>
                  <span class="who">${esc(a.username)}</span>
                  <span>${esc(a.detail || a.action)}</span>
                  <span class="when">${esc(fmtDate(a.created_at))}</span>
                </li>`).join('')}
            </ul>` : '<p style="color:var(--muted)">Belum ada aktivitas.</p>'}
          </div>
        </div>
      </div>
    `;
  } catch (e) { errToast(e); view.innerHTML = ''; }
}

/* ============================ Tamu ============================ */

async function loadGroups() {
  state.groups = await api('/api/groups');
}

async function loadGuests() {
  const p = new URLSearchParams();
  const f = state.filters;
  if (f.q) p.set('q', f.q);
  if (f.group) p.set('group', f.group);
  if (f.status) p.set('status', f.status);
  if (f.sender) p.set('sender', f.sender);
  state.guests = await api(`/api/guests?${p.toString()}`);
}

function statusBadge(g) {
  if (g.status === 'sent') {
    const when = g.sent_at ? ` · ${fmtDate(g.sent_at)}` : '';
    return `<span class="badge sent">✔ Terkirim oleh ${esc(g.sender || '?')}${when}</span>`;
  }
  return '<span class="badge pending">⏳ Belum dikirim</span>';
}

function guestRow(g) {
  return `
    <div class="guest ${g.status === 'sent' ? 'is-sent' : 'is-pending'}" data-id="${g.id}">
      <div class="who">
        <div class="name">${esc(g.name)}</div>
        <div class="phone">${esc(fmtPhone(g.phone))} · kode: <span class="code">${esc(g.code)}</span></div>
      </div>
      <div class="meta">
        ${g.group_name ? `<span class="badge group">${esc(g.group_name)}</span>` : '<span class="badge group" style="opacity:.5">tanpa kelompok</span>'}
        ${statusBadge(g)}
      </div>
      <div class="actions">
        <button class="btn small gold" data-act="wa" title="Buka WhatsApp dengan pesan personal">💬 WA</button>
        <button class="btn small ghost" data-act="link" title="Salin tautan undangan personal">🔗</button>
        ${g.status === 'pending'
          ? '<button class="btn small" data-act="sent" title="Catat sudah terkirim">✔ Tandai</button>'
          : '<button class="btn small ghost" data-act="undo" title="Batalkan status terkirim">↩ Batal</button>'}
        <button class="btn small ghost" data-act="edit" title="Edit">✎</button>
        <button class="btn small ghost" data-act="del" title="Hapus">🗑</button>
      </div>
    </div>
  `;
}

async function renderGuests() {
  const view = $('#view');
  view.innerHTML = '<p>Memuat…</p>';
  try {
    await Promise.all([loadGroups(), loadGuests()]);
  } catch (e) { errToast(e); view.innerHTML = ''; return; }

  const groupOpts = state.groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
  view.innerHTML = `
    <h2 class="view-title">Daftar Tamu <span style="color:var(--muted);font-size:.9rem;font-weight:400">(${state.guests.length} ditampilkan)</span></h2>
    <div class="toolbar">
      <input class="search" id="g-search" type="text" placeholder="🔍 Cari nama / nomor / kelompok…" value="${esc(state.filters.q)}">
      <select id="g-group">
        <option value="">Semua kelompok</option>
        ${state.groups.map((g) => `<option value="${esc(g)}" ${state.filters.group === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
      </select>
      <select id="g-status">
        <option value="">Semua status</option>
        <option value="pending" ${state.filters.status === 'pending' ? 'selected' : ''}>Belum dikirim</option>
        <option value="sent" ${state.filters.status === 'sent' ? 'selected' : ''}>Terkirim</option>
      </select>
      <select id="g-sender">
        <option value="">Semua petugas</option>
        <option value="Haris" ${state.filters.sender === 'Haris' ? 'selected' : ''}>Petugas: Haris</option>
        <option value="Aul" ${state.filters.sender === 'Aul' ? 'selected' : ''}>Petugas: Aul</option>
      </select>
      <button class="btn" id="g-add">＋ Tambah</button>
      <button class="btn ghost" id="g-import">⬆ Impor CSV</button>
      <button class="btn ghost" id="g-export">⬇ Ekspor</button>
    </div>
    <div class="guest-list" id="guest-list"></div>
    <datalist id="group-list">${groupOpts}</datalist>
  `;
  paintGuestList();

  $('#g-search').addEventListener('input', debounce((e) => { state.filters.q = e.target.value.trim(); refreshGuestList(); }, 250));
  $('#g-group').addEventListener('change', (e) => { state.filters.group = e.target.value; refreshGuestList(); });
  $('#g-status').addEventListener('change', (e) => { state.filters.status = e.target.value; refreshGuestList(); });
  $('#g-sender').addEventListener('change', (e) => { state.filters.sender = e.target.value; refreshGuestList(); });
  $('#g-add').addEventListener('click', () => guestFormModal(null));
  $('#g-import').addEventListener('click', importModal);
  $('#g-export').addEventListener('click', async () => {
    try { await downloadFile('/api/export.csv', 'tamu-undangan.csv'); } catch (e) { errToast(e); }
  });

  $('#guest-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const row = e.target.closest('.guest');
    const guest = state.guests.find((g) => g.id === Number(row.dataset.id));
    if (!guest) return;
    const act = btn.dataset.act;
    if (act === 'wa') openWhatsApp(guest);
    else if (act === 'link') copyInviteLink(guest);
    else if (act === 'sent') markSent(guest);
    else if (act === 'undo') undoSent(guest);
    else if (act === 'edit') guestFormModal(guest);
    else if (act === 'del') deleteGuest(guest);
  });
}

function paintGuestList() {
  const list = $('#guest-list');
  if (!list) return;
  list.innerHTML = state.guests.length
    ? state.guests.map(guestRow).join('')
    : '<div class="empty">Tidak ada tamu yang cocok.<br>Coba ubah pencarian/filter, atau tambahkan tamu baru.</div>';
}

async function refreshGuestList() {
  try {
    await loadGuests();
    paintGuestList();
    const counter = $('.view-title span');
    if (counter) counter.textContent = `(${state.guests.length} ditampilkan)`;
  } catch (e) { errToast(e); }
}

/* ---------- Aksi tamu ---------- */

async function openWhatsApp(guest) {
  try {
    if (guest.status === 'sent') {
      const ok = await confirmDialog(
        'Undangan sudah tercatat terkirim',
        `Tamu <b>${esc(guest.name)}</b> sudah dicatat terkirim oleh <b>${esc(guest.sender || '?')}</b>${guest.sent_at ? ` pada ${esc(fmtDate(guest.sent_at))}` : ''}.<br><br>Tetap buka WhatsApp untuk tamu ini? (untuk mencegah undangan terkirim dua kali)`,
        { okLabel: 'Ya, buka WhatsApp', danger: true },
      );
      if (!ok) return;
    }
    const p = await api('/api/preview', { method: 'POST', body: JSON.stringify({ guestId: guest.id }) });
    window.open(p.waLink, '_blank', 'noopener');
    if (guest.status === 'pending') {
      const ok = await confirmDialog(
        'Catat sebagai terkirim?',
        `Jika pesan untuk <b>${esc(guest.name)}</b> sudah Anda kirim di WhatsApp, catat sekarang agar tidak terkirim dua kali.`,
        { okLabel: '✔ Ya, sudah terkirim' },
      );
      if (ok) markSent(guest);
    }
  } catch (e) { errToast(e); }
}

async function markSent(guest, sender) {
  try {
    await api(`/api/guests/${guest.id}/send`, { method: 'POST', body: JSON.stringify({ sender: sender || state.me.displayName }) });
    toast(`Undangan ke "${guest.name}" dicatat terkirim.`, 'success');
    await refreshGuestList();
  } catch (e) { errToast(e); }
}

async function undoSent(guest) {
  const ok = await confirmDialog('Batalkan status terkirim?', `Status tamu <b>${esc(guest.name)}</b> akan kembali menjadi "Belum dikirim".`, { okLabel: 'Ya, batalkan', danger: true });
  if (!ok) return;
  try {
    await api(`/api/guests/${guest.id}/undo`, { method: 'POST' });
    toast('Status dikembalikan menjadi belum dikirim.');
    await refreshGuestList();
  } catch (e) { errToast(e); }
}

async function deleteGuest(guest) {
  const ok = await confirmDialog('Hapus tamu?', `Tamu <b>${esc(guest.name)}</b> akan dihapus permanen.`, { okLabel: 'Hapus', danger: true });
  if (!ok) return;
  try {
    await api(`/api/guests/${guest.id}`, { method: 'DELETE' });
    toast('Tamu dihapus.');
    await Promise.all([loadGroups(), refreshGuestList()]);
  } catch (e) { errToast(e); }
}

function guestFormModal(guest) {
  const isEdit = Boolean(guest);
  const m = openModal(`
    <h3>${isEdit ? 'Edit Tamu' : 'Tambah Tamu'}</h3>
    <div id="form-error"></div>
    <form id="guest-form">
      <div class="field">
        <label for="f-name">Nama tamu *</label>
        <input id="f-name" type="text" required maxlength="120" value="${esc(guest?.name || '')}">
      </div>
      <div class="field">
        <label for="f-phone">Nomor WhatsApp *</label>
        <input id="f-phone" type="text" required placeholder="0812… atau 62812…" value="${esc(guest ? fmtPhone(guest.phone) : '')}">
        <div class="hint">Nomor otomatis dinormalisasi ke format 62xxx untuk tautan wa.me.</div>
      </div>
      <div class="field">
        <label for="f-group">Kelompok tamu</label>
        <input id="f-group" type="text" list="group-list" placeholder="mis. Keluarga, Sahabat, Rekan Kerja" value="${esc(guest?.group_name || '')}">
      </div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="f-cancel">Batal</button>
        <button class="btn">${isEdit ? 'Simpan Perubahan' : 'Tambah Tamu'}</button>
      </div>
    </form>
  `);
  m.querySelector('#f-cancel').addEventListener('click', closeModal);
  m.querySelector('#guest-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      name: m.querySelector('#f-name').value,
      phone: m.querySelector('#f-phone').value,
      group: m.querySelector('#f-group').value,
    };
    try {
      if (isEdit) await api(`/api/guests/${guest.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      else await api('/api/guests', { method: 'POST', body: JSON.stringify(payload) });
      closeModal();
      toast(isEdit ? 'Data tamu diperbarui.' : 'Tamu ditambahkan.', 'success');
      await Promise.all([loadGroups(), refreshGuestList()]);
    } catch (err) {
      m.querySelector('#form-error').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
  });
}

function importModal() {
  const m = openModal(`
    <h3>Impor Kontak dari CSV</h3>
    <p style="color:var(--muted);font-size:.88rem;margin-top:0">
      Format kolom: <code>nama, nomor whatsapp, kelompok</code> — dengan atau tanpa baris judul.
      Nomor yang sudah terdaftar akan dilewati (tidak akan dibuat duplikat).
      <button class="chip" id="imp-sample" type="button">⬇ Unduh contoh CSV</button>
    </p>
    <div class="field">
      <label for="imp-file">Pilih file CSV</label>
      <input id="imp-file" type="file" accept=".csv,text/csv,text/plain">
    </div>
    <div class="field">
      <label for="imp-text">…atau tempel isi CSV di sini</label>
      <textarea id="imp-text" rows="6" placeholder="nama,nomor whatsapp,kelompok&#10;Budi Santoso,0812xxxxxxx,Keluarga"></textarea>
    </div>
    <div id="imp-report"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="imp-cancel">Tutup</button>
      <button class="btn" id="imp-go">⬆ Proses Impor</button>
    </div>
  `);
  m.querySelector('#imp-cancel').addEventListener('click', closeModal);
  m.querySelector('#imp-sample').addEventListener('click', async () => {
    try { await downloadFile('/api/template.csv', 'contoh-impor-tamu.csv'); } catch (e) { errToast(e); }
  });
  m.querySelector('#imp-go').addEventListener('click', async () => {
    const fileInput = m.querySelector('#imp-file');
    let csv = m.querySelector('#imp-text').value;
    if (fileInput.files.length) csv = await fileInput.files[0].text();
    if (!csv.trim()) {
      m.querySelector('#imp-report').innerHTML = '<div class="error-box">Pilih file atau tempel isi CSV terlebih dahulu.</div>';
      return;
    }
    try {
      const r = await api('/api/import', { method: 'POST', body: JSON.stringify({ csv }) });
      const parts = [`✔ <b>${r.inserted}</b> tamu baru ditambahkan.`, `⚠ <b>${r.duplicates}</b> nomor duplikat dilewati.`];
      if (r.errors.length) parts.push(`✖ ${r.errors.length} baris gagal:<ul>${r.errors.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join('')}${r.errors.length > 8 ? '<li>…</li>' : ''}</ul>`);
      m.querySelector('#imp-report').innerHTML = `<div class="import-report card" style="margin:12px 0 0">${parts.join('<br>')}</div>`;
      await Promise.all([loadGroups(), refreshGuestList()]);
    } catch (e) {
      m.querySelector('#imp-report').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
    }
  });
}

/* ============================ Undangan ============================ */

async function renderInvitation() {
  const view = $('#view');
  view.innerHTML = '<p>Memuat…</p>';
  try {
    const [inv, guests, settings] = await Promise.all([
      api('/api/invitation'), api('/api/guests'), api('/api/settings'),
    ]);
    state.settings = settings;
    const configured = Boolean((settings.base_url || '').trim());

    function linkFor(guest) {
      if (!guest) return '#';
      return configured ? buildInviteLink(settings, guest) : `/u/${encodeURIComponent(guest.code)}`;
    }
    const sampleGuest = guests[0] || { name: 'Nama Tamu', code: '' };
    const sampleLink = linkFor(sampleGuest);

    view.innerHTML = `
      <h2 class="view-title">Halaman Undangan</h2>
      <p class="view-sub">
        Undangan tamu disajikan situs live Anda. Nama tamu otomatis menggantikan
        <span class="badge gold">Nama Tamu</span> lewat parameter
        <span class="badge gold">?to=nama</span> — setiap pesan WA memuat tautan ini.
      </p>

      ${configured ? `
      <div class="card">
        <h3>🔗 Situs undangan live</h3>
        <p style="margin:0 0 6px;font-size:.92rem">Tautan personal tamu kini mengarah ke situs Anda:</p>
        <p style="margin:0 0 10px"><code style="word-break:break-all;background:var(--gold-soft);padding:2px 6px;border-radius:6px">${esc(sampleLink)}</code></p>
        <p style="margin:0;color:var(--muted);font-size:.85rem">
          URL dasar: <code>${esc(settings.base_url)}</code> · Pola: <code>${esc(settings.link_pattern)}</code>
        </p>
        <div class="btn-row" style="margin-top:12px">
          <a class="btn ghost small" href="${esc(settings.base_url)}" target="_blank" rel="noopener" style="text-decoration:none">↗ Buka situs undangan</a>
          <button class="btn ghost small" id="inv-goto-settings">⚙️ Ubah URL / pola</button>
        </div>
      </div>` : `
      <div class="warn-box">⚠ URL dasar belum diatur, jadi tautan personal masih memakai salinan di aplikasi ini (<code>/u/{kode}</code>). Buka <b>Pengaturan</b> dan isi URL Vercel Anda (mis. <code>https://haris-aul-nikah.vercel.app</code>) dengan pola <code>{base_url}/?to={nama}</code> agar tautan mengarah ke situs live.</div>`}

      <div class="two-col">
        <div class="card">
          <h3>Pratinjau sebagai tamu</h3>
          <div class="field">
            <label for="inv-guest">Pilih tamu</label>
            <select id="inv-guest">
              ${guests.map((g) => `<option value="${esc(g.code)}" data-id="${g.id}" data-name="${esc(g.name)}">${esc(g.name)}${g.group_name ? ` (${esc(g.group_name)})` : ''}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="inv-link">Tautan personal tamu ini</label>
            <input id="inv-link" type="text" readonly value="${esc(sampleLink)}" style="font-size:.82rem">
          </div>
          <iframe id="inv-frame" title="Pratinjau undangan" style="width:100%;height:440px;border:1px solid var(--line);border-radius:12px;background:#fff"></iframe>
          <div class="hint" style="color:var(--muted);font-size:.78rem;margin-top:6px">
            Bila pratinjau di atas kosong (situs live memblokir iframe), gunakan tombol "Buka di tab baru".
          </div>
          <div class="btn-row" style="margin-top:10px">
            <a class="btn small" id="inv-open" href="${esc(sampleLink)}" target="_blank" rel="noopener" style="text-decoration:none">↗ Buka di tab baru</a>
            <button class="btn ghost small" id="inv-copy">🔗 Salin tautan</button>
          </div>
        </div>

        <div class="card">
          <h3>Salinan template di aplikasi <span class="badge gold">${esc(fmtSize(inv.size))}</span></h3>
          <p style="color:var(--muted);font-size:.9rem;line-height:1.7;margin:0 0 12px">
            Aplikasi ini menyimpan salinan template (foto & font ter-embed) sebagai
            <b>cadangan</b> dan memakainya bila URL dasar belum diatur. Personalisasi nama
            tetap berjalan. Terakhir diperbarui ${inv.updated_at ? esc(fmtDate(inv.updated_at)) : '-'}
            oleh ${esc(inv.updated_by || '-')}.
          </p>
          <div class="btn-row">
            <button class="btn ghost" id="inv-download">⬇ Unduh HTML salinan</button>
          </div>
        </div>
      </div>
    `;

    const frame = $('#inv-frame');
    const guestSel = $('#inv-guest');
    const openLink = $('#inv-open');
    const linkInput = $('#inv-link');

    function currentGuest() {
      const opt = guestSel.selectedOptions[0];
      if (!opt) return null;
      return { id: Number(opt.dataset.id), code: opt.value, name: opt.dataset.name };
    }
    function updatePreview() {
      const g = currentGuest();
      if (!g) return;
      const url = linkFor(g);
      linkInput.value = url;
      openLink.href = url;
      frame.removeAttribute('srcdoc');
      frame.src = url;
    }
    guestSel.addEventListener('change', updatePreview);
    updatePreview();

    $('#inv-copy').addEventListener('click', () => {
      const g = currentGuest();
      if (g) copyInviteLink(g);
    });
    $('#inv-download').addEventListener('click', async () => {
      try { await downloadFile('/api/invitation/download', 'undangan-haris-aul.html'); }
      catch (e) { errToast(e); }
    });
    const gotoBtn = $('#inv-goto-settings');
    if (gotoBtn) gotoBtn.addEventListener('click', () => setView('settings'));
  } catch (e) { errToast(e); view.innerHTML = ''; }
}

/* ============================ Template ============================ */

async function renderTemplate() {
  const view = $('#view');
  view.innerHTML = '<p>Memuat…</p>';
  try {
    const [tpl, guests] = await Promise.all([api('/api/template'), api('/api/guests')]);
    state.template = tpl;
    if (!state.previewGuestId || !guests.some((g) => g.id === state.previewGuestId)) {
      state.previewGuestId = guests[0]?.id ?? null;
    }
    view.innerHTML = `
      <h2 class="view-title">Template Pesan</h2>
      <p class="view-sub">Edit sekali, kirim personal ke setiap tamu. Placeholder:
        ${tpl.placeholders.map((p) => `<span class="badge gold">${esc(p.token)} = ${esc(p.desc)}</span>`).join(' ')}
      </p>
      <div class="two-col">
        <div class="card">
          <h3>Isi template</h3>
          <div id="tpl-error"></div>
          <textarea id="tpl-body" class="template-editor">${esc(tpl.body)}</textarea>
          <div class="chip-row">
            ${tpl.placeholders.map((p) => `<button class="chip" data-token="${esc(p.token)}">${esc(p.token)} <span style="opacity:.7">＋</span></button>`).join('')}
          </div>
          <div class="btn-row" style="margin-top:6px">
            <button class="btn" id="tpl-save">💾 Simpan Template</button>
            <span style="color:var(--muted);font-size:.8rem;align-self:center">
              Terakhir disimpan ${tpl.updated_at ? esc(fmtDate(tpl.updated_at)) : '-'} oleh ${esc(tpl.updated_by || '-')}.
            </span>
          </div>
        </div>
        <div class="card">
          <h3>Preview personal</h3>
          <div class="field">
            <label for="tpl-guest">Preview untuk tamu</label>
            <select id="tpl-guest">
              ${guests.map((g) => `<option value="${g.id}" ${g.id === state.previewGuestId ? 'selected' : ''}>${esc(g.name)} ${g.group_name ? `(${esc(g.group_name)})` : ''}</option>`).join('')}
            </select>
          </div>
          <div id="tpl-warn"></div>
          <div class="preview-box"><div class="bubble" id="tpl-preview">Memuat…</div>
          <div class="bubble-meta" id="tpl-meta"></div></div>
          <div class="btn-row" style="margin-top:12px">
            <button class="btn gold" id="tpl-open-wa">💬 Buka WhatsApp untuk tamu ini</button>
          </div>
        </div>
      </div>
    `;

    const bodyEl = $('#tpl-body');
    const runPreview = debounce(refreshPreview, 350);

    async function refreshPreview(saveBody) {
      const guestId = Number($('#tpl-guest').value);
      if (!guestId) { $('#tpl-preview').textContent = 'Belum ada tamu untuk preview.'; return; }
      try {
        const payload = { guestId };
        if (saveBody !== undefined) payload.body = saveBody;
        else payload.body = bodyEl.value;
        const p = await api('/api/preview', { method: 'POST', body: JSON.stringify(payload) });
        $('#tpl-preview').textContent = p.message;
        $('#tpl-meta').textContent = `${p.message.length} karakter · tujuan ${fmtPhone(p.guest.phone)}`;
        $('#tpl-warn').innerHTML = p.warnings.map((w) => `<div class="warn-box">⚠ ${esc(w)}</div>`).join('');
      } catch (e) { errToast(e); }
    }

    bodyEl.addEventListener('input', runPreview);
    $('#tpl-guest').addEventListener('change', (e) => { state.previewGuestId = Number(e.target.value); runPreview(); });
    $$('.chip[data-token]').forEach((c) => c.addEventListener('click', () => {
      const token = c.dataset.token;
      const start = bodyEl.selectionStart; const end = bodyEl.selectionEnd;
      bodyEl.value = bodyEl.value.slice(0, start) + token + bodyEl.value.slice(end);
      bodyEl.focus();
      bodyEl.selectionStart = bodyEl.selectionEnd = start + token.length;
      runPreview();
    }));
    $('#tpl-save').addEventListener('click', async () => {
      try {
        state.template = await api('/api/template', { method: 'PUT', body: JSON.stringify({ body: bodyEl.value }) });
        toast('Template disimpan.', 'success');
        refreshPreview();
      } catch (e) {
        $('#tpl-error').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
      }
    });
    $('#tpl-open-wa').addEventListener('click', async () => {
      const guestId = Number($('#tpl-guest').value);
      const guest = guests.find((g) => g.id === guestId);
      if (!guest) return;
      try {
        const p = await api('/api/preview', { method: 'POST', body: JSON.stringify({ guestId, body: bodyEl.value }) });
        window.open(p.waLink, '_blank', 'noopener');
      } catch (e) { errToast(e); }
    });

    refreshPreview();
  } catch (e) { errToast(e); view.innerHTML = ''; }
}

/* ============================ Pengaturan ============================ */

async function renderSettings() {
  const view = $('#view');
  view.innerHTML = '<p>Memuat…</p>';
  try {
    const settings = await api('/api/settings');
    state.settings = settings;
    const configured = Boolean(settings.base_url);
    view.innerHTML = `
      <h2 class="view-title">Pengaturan</h2>

      <div class="card">
        <h3>🔗 Tautan undangan personal</h3>
        ${configured
          ? ''
          : '<div class="warn-box">⚠ URL dasar <b>belum diatur</b>, jadi placeholder <code>{link}</code> pada pesan WA masih menampilkan teks penanda. Karena halaman undangan kini terpasang di aplikasi ini (menu <b>Undangan</b>), Anda bisa langsung memakai URL aplikasi ini dengan tombol di bawah, atau menunggu URL final bila aplikasi di-deploy ke domain sendiri.</div>'}
        <div id="set-error"></div>
        <form id="set-form">
          <div class="field">
            <label for="s-base">URL dasar aplikasi / website undangan</label>
            <input id="s-base" type="url" placeholder="https://undangan-haris-aul.example.com" value="${esc(settings.base_url)}">
            <div class="hint">
              <button type="button" class="btn ghost small" id="s-use-current" style="margin-top:6px">📍 Gunakan URL aplikasi ini (${esc(location.origin)})</button>
            </div>
          </div>
          <div class="field">
            <label for="s-pattern">Pola tautan personal</label>
            <input id="s-pattern" type="text" value="${esc(settings.link_pattern)}">
            <div class="hint">
              Token: <code>{base_url}</code> (wajib), <code>{nama}</code> nama tamu (URL-encoded), <code>{kode}</code> kode unik tiap tamu.<br>
              Situs eksternal yg personalisasi via parameter nama (mis. Vercel Anda): <code>{base_url}/?to={nama}</code><br>
              Salinan di aplikasi ini (via kode tamu): <code>{base_url}/u/{kode}</code><br>
              Contoh hasil: <code>${esc(settings.base_url || 'https://haris-aul-nikah.vercel.app')}/?to=Budi%20Santoso</code>
            </div>
          </div>
          <button class="btn">💾 Simpan Pengaturan</button>
        </form>
      </div>

      <div class="card">
        <h3>🔒 Ganti password saya (${esc(state.me.displayName)})</h3>
        <div id="pw-msg"></div>
        <form id="pw-form">
          <div class="field">
            <label for="p-cur">Password lama</label>
            <input id="p-cur" type="password" required autocomplete="current-password">
          </div>
          <div class="field">
            <label for="p-new">Password baru (min. 6 karakter)</label>
            <input id="p-new" type="password" required minlength="6" autocomplete="new-password">
          </div>
          <button class="btn ghost">Ganti Password</button>
        </form>
      </div>

      <div class="card">
        <h3>ℹ️ Cara kerja pengiriman</h3>
        <p style="font-size:.9rem;color:var(--muted);margin:0">
          Aplikasi ini <b>tidak mengirim pesan otomatis</b> dan tidak memakai API WhatsApp tidak resmi.
          Tombol "💬 WA" membuka aplikasi WhatsApp Anda dengan nomor tujuan dan pesan yang sudah terisi,
          lalu Anda menekan tombol kirim sendiri. Setelah itu, catat statusnya dengan tombol "✔ Tandai"
          supaya undangan tidak terkirim dua kali — status ini tersimpan di database dan terlihat oleh Haris maupun Aul.
        </p>
      </div>
    `;

    $('#s-use-current').addEventListener('click', () => {
      $('#s-base').value = location.origin;
      toast('URL aplikasi disalin ke kolom — klik Simpan untuk mengaktifkan.');
    });

    $('#set-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        state.settings = await api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ base_url: $('#s-base').value, link_pattern: $('#s-pattern').value }),
        });
        toast('Pengaturan disimpan.', 'success');
        renderSettings();
      } catch (err) {
        $('#set-error').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      }
    });

    $('#pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/change-password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword: $('#p-cur').value, newPassword: $('#p-new').value }),
        });
        $('#pw-msg').innerHTML = '<div class="import-report card" style="background:var(--sent-soft)">✔ Password berhasil diganti.</div>';
        $('#pw-form').reset();
      } catch (err) {
        $('#pw-msg').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      }
    });
  } catch (e) { errToast(e); view.innerHTML = ''; }
}

/* ============================ Boot ============================ */

(async function boot() {
  const hashView = (location.hash || '').replace('#/', '');
  if (VIEWS.some((v) => v.id === hashView)) state.view = hashView;
  try {
    state.me = await api('/api/me');
    await enterApp();
    if (state.view !== 'dashboard') setView(state.view);
  } catch {
    renderLogin();
  }
})();
