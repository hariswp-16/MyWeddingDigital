'use strict';

/**
 * Generator pesan undangan.
 * Placeholder yang didukung pada template:
 *   {nama}  -> nama tamu
 *   {link}  -> tautan undangan personal (dibangun dari Pengaturan)
 * Pola tautan mendukung:
 *   {base_url} -> URL dasar website undangan (diisi nanti setelah situs tayang)
 *   {kode}     -> kode unik milik tiap tamu
 *   {nama}     -> nama tamu (URL-encoded, untuk query string)
 */

const PLACEHOLDERS = [
  { token: '{nama}', desc: 'Nama tamu' },
  { token: '{link}', desc: 'Tautan undangan personal untuk tamu' },
];

function buildLink(settings, guest) {
  const base = String(settings.base_url || '').trim().replace(/\/+$/, '');
  const pattern = String(settings.link_pattern || '').trim();
  if (!base || !pattern) return '';
  return pattern
    .split('{base_url}').join(base)
    .split('{kode}').join(guest.code || '')
    .split('{nama}').join(encodeURIComponent(guest.name || ''));
}

/**
 * Render template menjadi pesan personal untuk satu tamu.
 * Mengembalikan { message, link, warnings } — TIDAK mengirim apa pun.
 */
function renderMessage(body, guest, settings) {
  const link = buildLink(settings, guest);
  const warnings = [];
  if (!link) {
    warnings.push('URL dasar atau pola tautan belum diatur di menu Pengaturan — placeholder {link} diganti teks penanda.');
  }
  const message = String(body || '')
    .split('{nama}').join(guest.name || '')
    .split('{link}').join(link || '(tautan undangan belum diatur)');
  return { message, link, warnings };
}

/** Tautan manual WhatsApp (dibuka oleh pengguna, bukan dikirim otomatis). */
function waLink(phone, message) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

module.exports = { PLACEHOLDERS, buildLink, renderMessage, waLink };
