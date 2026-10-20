'use strict';

const crypto = require('crypto');

/** Hash password dengan scrypt (bawaan Node, tanpa dependensi eksternal). */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/** Verifikasi password terhadap hash tersimpan (constant-time). */
function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hash] = parts;
    const test = crypto.scryptSync(String(password), salt, 64);
    const target = Buffer.from(hash, 'hex');
    return test.length === target.length && crypto.timingSafeEqual(test, target);
  } catch {
    return false;
  }
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = { hashPassword, verifyPassword, newToken };
