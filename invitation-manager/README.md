# Haris & Aul — WhatsApp Invitation Manager

Dashboard **privat** untuk mengelola daftar tamu pernikahan dan menyiapkan pengiriman
undangan personal melalui WhatsApp. Aplikasi ini **mandiri** — tidak mengakses, mengubah,
atau bergantung pada proyek website undangan digital.

> ⚠️ **Status integrasi website undangan:** BELUM terhubung. URL dasar dan pola tautan
> personal sengaja dibiarkan dapat dikonfigurasi di menu **Pengaturan** dan baru diisi
> **setelah** website undangan benar-benar dipublikasikan. Sampai saat itu, placeholder
> `{link}` menampilkan teks penanda — tidak ada URL yang dikarang.

## Fitur

- 🔐 Login dua pengguna (Haris & Aul) — dashboard tidak dapat diakses tanpa login.
- 👥 CRUD tamu: nama, nomor WhatsApp, kelompok, status pengiriman, petugas pengirim.
- 🔍 Pencarian + filter (kelompok, status, petugas).
- ⬆ Impor kontak via CSV (dengan atau tanpa baris judul, deteksi nomor duplikat) + ekspor CSV.
- ✉️ Template pesan yang dapat diedit dengan placeholder `{nama}` dan `{link}`.
- 👁 Preview pesan personal per tamu (live saat mengetik).
- 💬 Tombol membuka WhatsApp (`wa.me`) dengan nomor & pesan sudah terisi — **pengiriman
  tetap manual oleh manusia**, tanpa API tidak resmi dan tanpa pengiriman otomatis.
- ✔ Pencatatan manual status terkirim + petugas (Haris/Aul) untuk mencegah undangan
  terkirim dua kali (peringatan muncul bila tamu yang sudah terkirim dibuka lagi).
- ⚙️ Pengaturan URL dasar + pola tautan personal (`{base_url}`, `{kode}`, `{nama}`).
- 📱 Desain responsif untuk HP Android maupun desktop.

## Arsitektur

```
┌──────────────┐   HTTPS    ┌───────────────────────────────┐
│ Browser (HP/ │◄──────────►│ Node.js + Express             │
│ desktop)     │            │  • REST API + sesi (cookie)   │
│ HTML/JS polos│            │  • static frontend            │
└──────────────┘            └──────────────┬────────────────┘
                                           │ SQL
                            ┌──────────────▼────────────────┐
                            │ SQLite via sql.js (WASM)      │
                            │ data/app.db — satu file       │
                            └───────────────────────────────┘
```

- **Backend:** Node.js + Express. Semua data dibaca/ditulis lewat API di server,
  sehingga kedua pengguna melihat data yang sama di perangkat apa pun.
- **Database:** SQLite dalam satu file (`data/app.db`) melalui `sql.js` (SQLite asli
  yang dikompilasi ke WebAssembly — tanpa kompilasi native saat instalasi, sehingga
  sangat portabel). Dipilih karena aplikasi ini berskala kecil (dua pengguna, ribuan
  baris tamu), bebas server tambahan, dan mudah di-backup (cukup salin satu file).
  Struktur sudah relasional penuh sehingga mudah dimigrasikan ke PostgreSQL bila
  kebutuhan berkembang.
- **Autentikasi:** sesi berbasis cookie `HttpOnly` + `SameSite=Lax`. Password di-hash
  dengan **scrypt** (modul crypto bawaan Node). Sesi disimpan di tabel `sessions`
  dengan kedaluwarsa 7 hari. Ada pembatasan laju login sederhana (anti brute-force).
- **Frontend:** HTML/CSS/JavaScript murni tanpa build step — ringan dan cepat di HP.
- **WhatsApp:** tautan `https://wa.me/<nomor>?text=<pesan>` yang dibuka oleh klik
  pengguna. Tidak ada bot, tidak ada API tidak resmi.

### Placeholder pesan & tautan

| Token | Pada | Diganti dengan |
|---|---|---|
| `{nama}` | template pesan | nama tamu |
| `{link}` | template pesan | tautan personal hasil racikan pola di bawah |
| `{base_url}` | pola tautan | URL dasar dari Pengaturan |
| `{kode}` | pola tautan | kode unik 6 karakter milik tiap tamu |
| `{nama}` | pola tautan | nama tamu (URL-encoded, untuk query string) |

## Menjalankan

```bash
npm install
npm start          # http://0.0.0.0:3000
```

### Variabel lingkungan

| Variabel | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port server |
| `HOST` | `0.0.0.0` | Alamat bind |
| `HARIS_PASSWORD` | `haris123` | Password awal pengguna `haris` (digunakan hanya saat database pertama dibuat) |
| `AUL_PASSWORD` | `aul123` | Password awal pengguna `aul` |
| `SESSION_DAYS` | `7` | Masa berlaku sesi (hari) |
| `DB_PATH` | `data/app.db` | Lokasi file database |

Data contoh (12 tamu, 2 di antaranya sudah dicatat terkirim) dibuat otomatis saat
server pertama kali dijalankan. Ganti password default melalui menu **Pengaturan**
atau variabel lingkungan sebelum peluncuran.

### Docker

```bash
docker build -t haris-aul-manager .
docker run -d --name ham -p 3000:3000 \
  -e HARIS_PASSWORD=... -e AUL_PASSWORD=... \
  -v ham-data:/app/data haris-aul-manager
```

Volume `/app/data` menyimpan database — backup cukup dengan menyalin file `app.db`.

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
3. Edit template pesan sekali di menu **Template**.
4. Buka daftar tamu → klik **💬 WA** pada tamu → WhatsApp terbuka dengan pesan personal → tekan kirim di WhatsApp.
5. Konfirmasi pencatatan → status menjadi "Terkirim oleh Haris/Aul" dan terlihat oleh pasangan Anda, sehingga tamu yang sama tidak dikirimi dua kali.
6. Setelah website undangan tayang: isi URL dasar & pola tautan di **Pengaturan**; `{link}` langsung aktif di semua pesan.

## Batasan yang disengaja

- Tidak ada pengiriman otomatis / massal — setiap undangan dikirim manual lewat aplikasi WhatsApp pengguna.
- Tidak ada integrasi API WhatsApp tidak resmi apa pun.
- Tautan undangan personal baru berfungsi setelah URL website undangan yang sebenarnya dimasukkan.
