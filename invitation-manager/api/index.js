// Entry point serverless Vercel: mengekspor aplikasi Express dari server.js.
// Vercel memanggil app ini sebagai handler untuk SEMUA request (lihat vercel.json).
const app = require('../server.js');

module.exports = app;
