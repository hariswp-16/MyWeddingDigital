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

## ☁️ Deploy ke Vercel + Turso (step by step)

Dashboard dijalankan di **Vercel** (serverless). Karena filesystem Vercel sementara
(ephemeral) & read-only, aplikasi memakai database hosted **Turso** (libSQL) agar data
**persisten** dan **dibagi kedua pengguna**. Semua konfigurasi deploy **sudah disiapkan** di
repo ini — Anda tinggal membuat DB Turso lalu menghubungkannya di Vercel.

Alur singkat: **(A)** Buat DB Turso → dapat *URL* & *token* → **(B)** Impor repo di Vercel,
set *Root Directory* + *Environment Variables* → Deploy → **(C)** Verifikasi.

---

### A. Buat database Turso

Bisa lewat **web** (paling mudah, tanpa terminal) atau **CLI**. Hasilnya sama: sebuah
**Database URL** dan sebuah **Auth Token**.

#### Opsi A1 — Lewat web (disarankan)

1. Buka **https://turso.tech** → **Sign Up** (bisa pakai akun GitHub).
2. Setelah masuk, buka **https://turso.tech/app** → **Create Database**.
3. **Nama**: mis. `haris-aul`. **Region/Location**: pilih **Washington D.C. (`iad`)** agar
   selaras dengan server Vercel paket gratis (US East) sehingga respons tercepat;
   **Singapore (`sin`)** juga boleh.
4. Pilih paket **Free** → **Create**.
5. Buka database yang baru dibuat, cari bagian **Connect** / **Credentials**:
   - Salin **URL** — bentuknya `https://haris-aul-<org>.turso.io`.
   - Klik **Create Token** → salin **token**-nya (string panjang).

#### Opsi A2 — Lewat CLI (terminal)

```bash
# 1. Pasang Turso CLI (sekali saja)
curl -sSfL https://get.tur.so/install.sh | bash
#    tutup lalu buka lagi terminal agar perintah `turso` dikenali

# 2. Daftar / login
turso auth signup           # atau: turso auth login

# 3. Buat database (iad = US East selaras Vercel; atau sin = Singapore)
turso db create haris-aul --location iad

# 4. Ambil URL database
turso db show haris-aul --url
#    → https://haris-aul-<org>.turso.io      (SALIN ini)

# 5. Buat token baca/tulis
turso db tokens create haris-aul
#    → string token panjang                  (SALIN ini)
```

> 📌 **Simpan dua nilai ini** — akan ditempel di Vercel pada bagian B:
> `TURSO_DATABASE_URL` = `https://haris-aul-<org>.turso.io` · `TURSO_AUTH_TOKEN` = token.

---

### B. Deploy ke Vercel

Repo ini sudah ada di GitHub (`hariswp-16/MyWeddingDigital`).

1. Buka **https://vercel.com/new** → masuk dengan **GitHub** → izinkan Vercel mengakses repo.
2. Cari repo **MyWeddingDigital** → klik **Import**.
3. Di layar **Configure Project** (bagian paling penting):
   - **Root Directory**: klik **Edit**, isi persis:
     ```
     invitation-manager
     ```
     ⚠️ **Wajib.** Aplikasi ada di subfolder `invitation-manager/` (di sinilah `vercel.json`,
     `api/`, dan `public/` berada). Tanpa ini, deploy gagal atau salah saji.
   - **Framework Preset**: **Other**.
   - **Build Command**: *(kosongkan)*.
   - **Install Command**: `npm install` (bawaan).
   - **Node.js Version**: otomatis (sudah dikunci **20.x** lewat `engines` di `package.json`).
4. **Sebelum** klik Deploy, tambahkan **Environment Variables** (Key → Value → Add):

   | Key | Value |
   |---|---|
   | `TURSO_DATABASE_URL` | `https://haris-aul-<org>.turso.io` (dari bagian A) |
   | `TURSO_AUTH_TOKEN` | token Turso (dari bagian A) |
   | `HARIS_PASSWORD` | password kuat untuk pengguna `haris` |
   | `AUL_PASSWORD` | password kuat untuk pengguna `aul` |

5. Klik **Deploy**. Tunggu 1–2 menit. Anda dapat URL seperti
   `https://myweddingdigital-xxxx.vercel.app`.

> 💡 **Sudah terlanjur deploy tapi lupa isi env var?** Buka **Settings → Environment
> Variables**, tambahkan, lalu **Redeploy** (tab Deployments → menu ⋯ → Redeploy).

---

### C. Verifikasi

1. Buka URL Vercel → muncul **halaman login**.
2. Login `haris` + `HARIS_PASSWORD` yang Anda tentukan.
3. Pastikan daftar tamu, statistik, dan tautan personal tiap tamu mengarah ke
   `https://haris-aul-nikah.vercel.app/?to=...`; buka `/u/{kode}` → ter-redirect ke situs live.
4. **Pastikan memakai Turso (bukan sql.js):** di Vercel Dashboard → project → **Deployments**
   → deployment aktif → **Functions** → **Logs**, cari baris:
   `[db] Backend: libSQL/Turso (remote HTTP).`
5. **Uji persistensi:** tambah satu tamu, lalu **Redeploy** (atau tunggu cold-start). Bila tamu
   itu masih ada, Turso bekerja benar.

Pada **request pertama**, aplikasi otomatis membuat tabel + seed (pengguna `haris`/`aul`,
template WA, pengaturan ke situs live, 12 tamu contoh) ke Turso.

---

### Cara kerja deploy (sudah dikonfigurasi di repo)

- `api/index.js` — mengekspor aplikasi Express sebagai handler serverless Vercel.
- `vercel.json` — meneruskan **semua** request (`/(.*)`) ke fungsi itu, dan menyertakan
  folder `public/**` ke bundle fungsi agar frontend ikut tersaji.
- `server.js` — tidak memanggil `listen()` ketika `process.env.VERCEL` di-set; inisialisasi
  DB dilakukan lazy dan di-cache per instance hangat.
- `@libsql/client/http` — murni JS, tanpa binary native yang merepotkan build Vercel.

### Catatan penting & jebakan umum

- **Root Directory = `invitation-manager`** — penyebab #1 deploy gagal bila terlewat.
- **`TURSO_DATABASE_URL` wajib diisi.** Bila kosong, aplikasi jatuh ke sql.js yang **tidak
  bisa menyimpan** di Vercel → semua data tereset setiap cold-start.
- `HARIS_PASSWORD`/`AUL_PASSWORD` hanya dipakai saat DB Turso **pertama kali** dibuat;
  setelah itu ganti lewat menu **Pengaturan** di dashboard.
- **Region:** pilih region Turso yang dekat dengan server Vercel (US East / `iad`) agar
  respons cepat; paket gratis Vercel menjalankan fungsi di US East.
- Setelah lancar, Anda bisa memasang **domain sendiri** (Settings → Domains).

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
