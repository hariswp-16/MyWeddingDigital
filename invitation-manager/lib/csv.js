'use strict';

/**
 * Parser CSV kecil tanpa dependensi: mendukung tanda kutip ganda,
 * koma di dalam kutipan, CRLF/LF, dan BOM.
 */
function parseCSV(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  // Buang baris yang seluruhnya kosong
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

const HEADER_ALIASES = {
  name: ['nama', 'nama tamu', 'name', 'guest', 'tamu'],
  phone: ['nomor whatsapp', 'no whatsapp', 'nomor wa', 'no wa', 'whatsapp', 'wa', 'nomor', 'no hp', 'nohp', 'phone', 'nomor telepon', 'telepon'],
  group: ['kelompok', 'grup', 'group', 'kategori', 'category'],
};

function matchHeader(cell) {
  const key = String(cell || '').trim().toLowerCase();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(key)) return field;
  }
  return null;
}

/**
 * Ubah teks CSV menjadi daftar tamu.
 * Mendukung baris dengan header (nama,nomor whatsapp,kelompok) maupun tanpa header.
 */
function csvToGuests(text) {
  const rows = parseCSV(text);
  if (rows.length === 0) return { guests: [], errors: ['CSV kosong.'], headerFound: false };

  let map = null;
  let start = 0;
  const firstMatched = rows[0].map(matchHeader);
  if (firstMatched.includes('name') || firstMatched.includes('phone')) {
    map = {};
    firstMatched.forEach((f, idx) => { if (f && map[f] === undefined) map[f] = idx; });
    start = 1;
  }

  const guests = [];
  const errors = [];
  for (let i = start; i < rows.length; i++) {
    const line = i + 1;
    const cells = rows[i];
    let name; let phone; let group = '';
    if (map) {
      name = map.name !== undefined ? cells[map.name] : '';
      phone = map.phone !== undefined ? cells[map.phone] : '';
      group = map.group !== undefined ? (cells[map.group] || '') : '';
    } else {
      [name, phone, group] = [cells[0], cells[1], cells[2] || ''];
    }
    name = String(name || '').trim();
    phone = normalizePhone(phone);
    group = String(group || '').trim();
    if (!name) { errors.push(`Baris ${line}: nama tamu kosong.`); continue; }
    if (!phone) { errors.push(`Baris ${line}: nomor WhatsApp kosong/tidak valid.`); continue; }
    guests.push({ name, phone, group });
  }
  return { guests, errors, headerFound: map !== null };
}

/**
 * Normalisasi nomor WhatsApp Indonesia ke format 62xxx.
 * Contoh: 0812..., +62 812..., 62812... -> 62812...
 */
function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  d = d.replace(/^0+/, '');
  if (!d) return '';
  if (d.startsWith('62')) return d;
  if (d.startsWith('8')) return `62${d}`;
  return d;
}

module.exports = { parseCSV, csvToGuests, normalizePhone };
