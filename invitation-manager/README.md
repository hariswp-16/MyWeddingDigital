# Haris & Aul — WhatsApp Invitation Manager

Dashboard **privat** untuk mengelola daftar tamu pernikahan dan menyiapkan pengiriman
undangan personal melalui WhatsApp. Aplikasi ini **mandiri** — tidak mengakses, mengubah,
atau bergantung pada proyek website undangan digital.

> ✅ **Situs undangan live:** https://haris-aul-nikah.vercel.app
> Tautan personal tiap tamu dibangun dari situs ini dengan pola `{base_url}/?to={nama}`.
> Situs Vercel tersebut **mempersonalisasi sendiri** sapaan "Dear, Nama Tamu" berdasarkan
> parameter `?to=` (diverifikasi: `?to=Budi Santoso` → "Dear, Budi Santoso"). Setiap pesan
> WA yang dibuat dashboard otomatis memuat nama tamu + tautan personalnya, siap kirim manual.
>
> ☁️ **Dashboard siap di-deploy ke Vercel.** Untuk itu aplikasi memakai database hosted
> (Turso/libSQL) agar data persisten dan dibagi kedua pengguna. Saat dijalankan lokal,
> aplikasi otomatis memakai database file `sql.js`. Lihat **Deploy ke Vercel + Turso** di bawah.

## Fitur

- 🔐 Login dua pengguna (Haris & Aul) — dashboard tidak dapat diakses tanpa login.
- 👥 CRUD tamu: nama, nomor WhatsApp, kelompok, status pengiriman, petugas pengirim.
- 🔍 Pencarian + filter (kelompok, status, petugas).
- ⬆ Impor kontak via CSV (deteksi nomor duplikat) + ekspor CSV.
- ✉️ Template pesan yang dapat diedit dengan placeholder `{nama}` dan `{link}`.
- 👁 Preview pesan personal per tamu (live saat mengetik).
- 💬 Tombol membuka WhatsApp (`wa.me`) dengan nomor & pesan sudah terisi — **pengiriman
  tetap manual oleh manusia**, tanpa API tidak resmi dan tanpa pengiriman otomatis.
- ✔ Pencatatan manual status terkirim + petugas (mencegah undangan terkirim dua kali).
- 🖼 Menu **Undangan**: pratinjau tautan personal per tamu (iframe ke situs live) + tombol
  buka/salin tautan.
- 🔗 Tombol salin tautan undangan personal untuk tiap tamu.
- ⚙️ Pengaturan URL dasar + pola tautan personal (`{base_url}`, `{nama}`, `{kode}`).
- 📱 Desain responsif untuk HP Android maupun desktop.

## Arsitektur

```
┌──────────────┐   HTTPS    ┌────────────────────────────────┐
│ Browser (HP/ │◄──────────►│ Node.js + Express (async)      │
│ desktop)     │            │  • REST API + sesi             │
│ HTML/JS polos│            │  • static frontend             │
└──────────────┘            │  • /u/{kode} → 302 ke situs live│
                            └──────────────┬─────────────────┘
                                           │ SQL async (satu antarmuka)
                        ┌──────────────────┴───────────────────┐
          ┌─────────────▼─────────────┐   ┌────────────────────▼───────────────────┐
          │ sql.js (WASM) — LOKAL     │   │ Turso / libSQL — HTTP (REMOTE)          │
          │ file data/app.db          │ATAU│ aktif bila TURSO_DATABASE_URL di-set    │
          │ (pratinjau/pengembangan)  │   │ (Vercel / produksi)                     │
          └───────────────────────────┘   └─────────────────────────────────────────┘
```

- **Backend:** Node.js + Express, sepenuhnya **async** — setiap operasi DB di-`await`
  sebelum merespons (penting untuk serverless: tidak ada tulis "fire-and-forget").
- **Database (dual-backend, satu antarmuka):**
  - **sql.js** (lokal, default): SQLite yang dikompilasi ke WebAssembly, dipersist ke satu
    file `data/app.db`. Tanpa kompilasi native → sangat portabel. Dipakai saat
    `TURSO_DATABASE_URL` **tidak** di-set.
  - **Turso / libSQL** (remote): lewat HTTP memakai `@libsql/client/http` (murni JS, tanpa
    binary native → aman untuk Vercel). Aktif saat `TURSO_DATABASE_URL` di-set; data
    persisten dan dibagi kedua pengguna.
- **Autentikasi:** cookie `HttpOnly` + `SameSite=Lax` (plus token Bearer/query sebagai
  cadangan bila cookie diblokir, mis. di dalam iframe). Password di-hash **scrypt**. Sesi
  disimpan di tabel DB (kedaluwarsa 7 hari). Pembatasan laju login sederhana (in-memory,
  best-effort).
- **Frontend:** HTML/CSS/JavaScript murni tanpa build step.
- **WhatsApp:** tautan `https://wa.me/<nomor>?text=<pesan>` dibuka oleh klik pengguna.
  Tidak ada bot, tidak ada API tidak resmi.
- **Tautan tamu:** route `/u/{kode}` melakukan **redirect (302)** ke tautan situs live yang
  dibangun dari Pengaturan — dashboard tidak lagi meng-hosting file template besar.

## Placeholder & tautan

| Token | Pada | Diganti dengan |
|---|---|---|
| `{nama}` | template pesan | nama tamu |
| `{link}` | template pesan | tautan personal (hasil pola di bawah) |
| `{base_url}` | pola tautan | URL dasar dari Pengaturan |
| `{nama}` | pola tautan | nama tamu (URL-encoded) |
| `{kode}` | pola tautan | kode unik 6 karakter tiap tamu |

Pola default yang disarankan: `{base_url}/?to={nama}` →
`https://haris-aul-nikah.vercel.app/?to=Budi%20Santoso`.

## Menjalankan lokal

```bash
cd invitation-manager
npm install
npm start          # http://localhost:3000 — memakai file sql.js data/app.db
```

Saat pertama dijalankan, database otomatis di-seed: pengguna `haris`/`aul`, template pesan
default, pengaturan yang menunjuk ke situs live Vercel, dan 12 tamu contoh.

### Variabel lingkungan

Lihat `.env.example`. Ringkasan:

| Variabel | Default | Keterangan |
|---|---|---|
| `TURSO_DATABASE_URL` | *(kosong)* | URL Turso/libSQL. Bila diisi → DB remote (untuk Vercel). Bila kosong → sql.js lokal. |
| `TURSO_AUTH_TOKEN` | *(kosong)* | Token untuk DB Turso. |
| `HARIS_PASSWORD` | `haris123` | Password awal `haris` (hanya saat DB pertama dibuat). |
| `AUL_PASSWORD` | `aul123` | Password awal `aul`. |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Server lokal (diabaikan di Vercel). |
| `SESSION_DAYS` | `7` | Masa berlaku sesi (hari). |
| `DB_PATH` | `data/app.db` | Lokasi file sql.js lokal. |

## ☁️ Deploy ke Vercel + Turso

Dashboard bisa di-deploy ke Vercel (serverless). Karena filesystem Vercel bersifat sementara
(ephemeral) dan read-only, aplikasi memakai **Turso** (libSQL hosted) agar data persisten dan
dibagi. Semua konfigurasi deploy **sudah disiapkan** di repo ini.

### 1) Buat database Turso

Lewat [dashboard Turso](https://turso.tech/app) **atau** CLI:

```bash
curl -sSfL https://get.tur.so/install.sh | bash   # pasang CLI (sekali)
turso auth signup                                  # atau: turso auth login

turso db create haris-aul                          # buat database
turso db show haris-aul --url                      # → https://haris-aul-<org>.turso.io
turso db tokens create haris-aul                   # → token read/write
```

Catat **URL** dan **token**-nya.

### 2) Deploy ke Vercel

1. Repo ini sudah di GitHub. Buka [vercel.com/new](https://vercel.com/new) → **Import** repo.
2. Di pengaturan proyek, set **Root Directory** = `invitation-manager`
   (aplikasi ada di subfolder itu; `vercel.json`, `api/`, dan `public/` ada di dalamnya).
3. Framework Preset: **Other**. Build Command: *(kosong)*. Install Command: `npm install`.
   Runtime Node otomatis **20.x** (lihat `engines` di `package.json`).
4. Tambahkan **Environment Variables** (Settings → Environment Variables):
   - `TURSO_DATABASE_URL` = `https://haris-aul-<org>.turso.io`
   - `TURSO_AUTH_TOKEN` = token dari langkah 1
   - `HARIS_PASSWORD` = password kuat (untuk seed awal)
   - `AUL_PASSWORD` = password kuat (untuk seed awal)
5. Klik **Deploy**.

Pada request pertama, aplikasi otomatis membuat tabel + seed (pengguna, template, pengaturan,
tamu contoh) di Turso.

### Cara kerja deploy (sudah dikonfigurasi)

- `api/index.js` — mengekspor aplikasi Express sebagai handler serverless Vercel.
- `vercel.json` — meneruskan **semua** request (`/(.*)`) ke fungsi itu, dan menyertakan
  folder `public/**` ke bundle fungsi agar frontend ikut tersaji.
- `server.js` — tidak memanggil `listen()` ketika `process.env.VERCEL` di-set; inisialisasi
  DB dilakukan lazy dan di-cache per instance hangat.
- `@libsql/client/http` — murni JS, tanpa binary native yang merepotkan build Vercel.

### Verifikasi setelah deploy

- Buka URL Vercel → muncul halaman login.
- Login `haris`/`aul` (password dari env var).
- Cek daftar tamu, tautan personal ke `https://haris-aul-nikah.vercel.app/?to=...`, dan
  buka `/u/{kode}` → ter-redirect ke situs live.

> **Penting:** `HARIS_PASSWORD`/`AUL_PASSWORD` hanya dipakai saat DB Turso **pertama kali**
> dibuat. Setelah itu, ganti password lewat menu **Pengaturan** di dashboard.

## Format CSV impor

```csv
nama,nomor whatsapp,kelompok
Budi Santoso,0812 3456 7890,Keluarga
"Sari, Dewi",+62 812-3456-7891,Sahabat
```

- Baris judul opsional; alias kolom dikenali otomatis (`nama`, `nomor whatsapp`, `kelompok`, dst.).
- Nomor dinormalisasi otomatis ke `62xxx` (`0812…`, `+62 812…`, `62812…` semuanya diterima).
- Nomor yang sudah terdaftar dilewati dan dilaporkan (anti duplikat).
- Unduh contoh: menu Tamu → Impor CSV → "Unduh contoh CSV" (`/api/template.csv`).

## Alur penggunaan Haris & Aul

1. Login sebagai `haris` atau `aul`.
2. Impor/isi daftar tamu, atur kelompoknya.
3. Di **Pengaturan**, pastikan URL dasar (`https://haris-aul-nikah.vercel.app`) dan pola
   (`{base_url}/?to={nama}`) sudah benar — ini sudah menjadi default.
4. Edit template pesan WA sekali di menu **Template WA**.
5. Buka daftar tamu → klik **💬 WA** → WhatsApp terbuka dengan pesan personal berisi tautan
   personal → tekan kirim di WhatsApp.
6. Konfirmasi pencatatan → status menjadi "Terkirim oleh Haris/Aul" dan terlihat oleh
   pasangan Anda (mencegah tamu yang sama dikirimi dua kali).
7. Menu **Undangan** menampilkan pratinjau tautan personal tiap tamu; salin bila perlu.

## Batasan yang disengaja

- Tidak ada pengiriman otomatis/massal — setiap undangan dikirim manual lewat aplikasi
  WhatsApp pengguna.
- Tidak ada integrasi API WhatsApp tidak resmi apa pun.
- `/u/{kode}` bersifat publik (tanpa login) karena hanya meneruskan tamu ke tautan
  personalnya di situs live; dashboard-nya sendiri tetap privat. Kode tamu acak 6 karakter.
- Pembatasan laju login bersifat best-effort in-memory (di serverless tidak dibagi antar
  instance); sesi yang tersimpan di DB tetap persisten.
