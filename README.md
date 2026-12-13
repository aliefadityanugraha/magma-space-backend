# GEOPULSE / ARAHBUMI — Evacuation & Emergency Coordination API

Layanan backend ringan berbasis **Fastify** dan **Firebase Realtime Database** untuk mendukung fitur **Evakuasi & Koordinasi Darurat (`/evakuasi`)** pada aplikasi PWA **GEOPULSE / ARAHBUMI**.

Dokumen ini menjadi pedoman teknis resmi terkait arsitektur, spesifikasi endpoint, aturan validasi parameter, manajemen retensi data, serta kepatuhan keamanan dan privasi (**UU PDP**).

---

## 1. Arsitektur & Teknologi

- **Runtime & Framework:** Node.js + Fastify
- **Autentikasi:** Firebase Authentication (verifikasi token via `firebase-admin`)
- **Database Utama:** Firebase Realtime Database
- **Keamanan & Perlindungan:**
  - `@fastify/cors` — Membatasi origin hanya pada domain frontend PWA resmi.
  - `@fastify/helmet` — Menambahkan header keamanan HTTP standar.
  - `@fastify/rate-limit` — Mencegah _flooding_ pada siklus _update_ lokasi 10–15 detik.
  - `JSON Schema` (Ajv bawaan Fastify) — Validasi ketat seluruh input koordinat dan teks.

### Struktur Direktori

```text
magma-space-backend/
├── src/
│   ├── plugins/
│   │   ├── firebase.js         # Inisialisasi firebase-admin, authenticate, & getUserProfile
│   │   ├── cors.js             # Konfigurasi origin frontend resmi
│   │   └── rateLimit.js        # Pengaturan batas request per user/IP
│   ├── routes/
│   │   ├── auth.js             # Endpoint inisialisasi profil & verifikasi sesi
│   │   ├── locations.js        # Endpoint update lokasi, status aman, & agregat publik
│   │   ├── meetingPoints.js    # Endpoint titik kumpul relawan/petugas
│   │   └── familyCircles.js    # Endpoint buat, gabung, & cabut lingkar keluarga
│   ├── schemas/
│   │   └── evacuationSchema.js # JSON Schema validasi parameter, payload, & sanitizeText
│   ├── jobs/
│   │   └── cleanupExpired.js   # Pembersihan data lokasi kedaluwarsa (> 24 jam) & agregat
│   └── app.js                  # Registrasi plugin, error handler, cleanup job, & route utama
├── scripts/
│   └── test-endpoints.mjs      # Live server HTTP smoke test otomatis
├── test/
│   ├── helpers/
│   │   └── mockFirebase.js     # Mock in-memory Firebase RTDB & Auth untuk pengujian
│   ├── integration/
│   │   └── endpoints.test.js   # Integration test alur lengkap seluruh endpoint
│   ├── jobs/
│   │   └── cleanupExpired.test.js
│   ├── plugins/
│   │   └── firebase.test.js
│   ├── routes/
│   │   ├── auth.test.js
│   │   ├── locations.test.js
│   │   ├── meetingPoints.test.js
│   │   └── familyCircles.test.js
│   └── schemas/
│       └── evacuationSchema.test.js
├── .env.example                # Template variabel lingkungan
├── .gitignore
├── package.json
├── readme.md
└── server.js                   # Entry point server
```

---

## 2. Aturan Utama Keamanan & Privasi (UU PDP)

Seluruh pengembangan fitur maupun perubahan endpoint di masa depan wajib mematuhi 6 prinsip berikut:

1. **Persetujuan Eksplisit (Opt-In):**
   - Server menolak pengiriman lokasi jika field `consentGiven !== true`.
   - Lokasi hanya dikirim ketika pengguna sadar menekan tombol **"Bagikan Lokasi Darurat"** di frontend.
2. **Akses Terbatas & Role-Based Access Control (RBAC):**
   - Pemantauan koordinat individu hanya dapat diakses oleh akun dengan peran terverifikasi (`volunteer` / `officer`) atau anggota lingkar keluarga dengan kode/token privat yang masih aktif.
   - Peran awal user baru saat mendaftar dibatasi pada `citizen` atau `volunteer` (peran `officer` hanya diberikan secara manual/admin).
3. **Retensi Data Terbatas (Maksimal 24 Jam):**
   - Sistem tidak boleh menyimpan riwayat pergerakan (_location history_) jangka panjang.
   - Node lokasi aktif di-_overwrite_ (`/activeLocations/{uid}`) setiap pembaruan dan otomatis kedaluwarsa setelah 24 jam (`expiresAt`).
   - Saat pengguna menekan **"Saya Sudah Aman"**, data lokasi aktif segera dihapus (`null`).
4. **Agregat Tanpa Identitas untuk Tampilan Publik:**
   - Endpoint publik (`GET /api/v1/locations/public-zones`) hanya boleh mengembalikan jumlah/kepadatan per zona atau desa, tanpa `uid`, nama, kontak, maupun koordinat presisi individu.
5. **Wajib HTTPS & Keamanan Transport:**
   - Seluruh komunikasi API produksi berjalan di atas HTTPS dan koordinat dikirim lewat `POST` JSON body (bukan query string URL) agar tidak tercatat di access log proxy/server.
6. **Validasi Anti-Spoofing & Sanitasi Input:**
   - Validasi ketat rentang koordinat geografis (`lat`: `-90..90`, `lng`: `-180..180`), akurasi GPS (`accuracy`), serta sanitasi teks catatan agar bebas tag HTML/script.

---

## 3. Struktur Node Firebase Realtime Database

```json
{
  "users": {
    "{uid}": {
      "uid": "string",
      "displayName": "string",
      "role": "citizen | volunteer | officer",
      "createdAt": 1797168000000
    }
  },
  "activeLocations": {
    "{uid}": {
      "uid": "string",
      "displayName": "string",
      "role": "citizen | volunteer | officer",
      "lat": -7.8166,
      "lng": 112.0114,
      "accuracy": 12.5,
      "status": "SOS | EVACUATING | SHARING",
      "note": "string (maks 140 karakter)",
      "zoneKey": "string",
      "consentGiven": true,
      "updatedAt": 1797168015000,
      "expiresAt": 1797254415000
    }
  },
  "publicZoneAggregates": {
    "{zoneKey}": {
      "zoneKey": "string",
      "zoneName": "string",
      "activeCount": 4,
      "sosCount": 1,
      "updatedAt": 1797168015000
    }
  },
  "familyCircles": {
    "{circleCode}": {
      "ownerUid": "string",
      "active": true,
      "expiresAt": 1797254415000,
      "members": {
        "{uid}": true
      }
    }
  },
  "meetingPoints": {
    "{pointId}": {
      "id": "string",
      "name": "string",
      "lat": -7.8210,
      "lng": 112.0180,
      "capacityStatus": "AVAILABLE | LIMITED | FULL",
      "notes": "string",
      "createdBy": "{uid}",
      "updatedAt": 1797168015000
    }
  }
}
```

---

## 4. Spesifikasi Endpoint API (`/api/v1`)

### Header Standar

Untuk endpoint bertanda `[Auth Required]`, sertakan header berikut (verifikasi token berjalan pada fase `preValidation` sebelum validasi schema, sehingga request tanpa token valid selalu membalas `401 UNAUTHORIZED`):

```http
Authorization: Bearer <FIREBASE_ID_TOKEN>
Content-Type: application/json
```

### Health Check

- **Method & Path:** `GET /health` `[Public]`
- **Deskripsi:** Mengecek kesiapan server API.

**Response `200 OK`:**

```json
{
  "ok": true,
  "status": "healthy",
  "timestamp": 1797168015000
}
```

### A. Autentikasi & Profil Pengguna

#### 1. Inisialisasi Profil User Baru

- **Method & Path:** `POST /api/v1/auth/register-profile` `[Auth Required]`
- **Deskripsi:** Menyimpan profil dasar user ke node `/users/{uid}` setelah pendaftaran akun di Firebase Auth berhasil. Bersifat idempoten.

**Request Body:**

```json
{
  "displayName": "Andi Pratama",
  "role": "citizen"
}
```

**Aturan Parameter:**

- `displayName` (`string`, wajib): Panjang 2–60 karakter, tag HTML dihapus.
- `role` (`string`, opsional): Default `"citizen"`. Nilai yang diizinkan saat registrasi mandiri hanya `"citizen"` atau `"volunteer"`.

**Response `200 OK`:**

```json
{
  "ok": true,
  "user": {
    "uid": "firebase_uid_123",
    "displayName": "Andi Pratama",
    "role": "citizen",
    "createdAt": 1797168000000
  }
}
```

#### 2. Verifikasi Sesi Login

- **Method & Path:** `POST /api/v1/auth/session-verify` `[Auth Required]`
- **Deskripsi:** Memverifikasi token login aktif serta mengecek apakah user sedang memiliki siaran lokasi aktif yang belum kedaluwarsa.
- **Request Body:** `{}` (kosong/opsional)

**Response `200 OK`:**

```json
{
  "ok": true,
  "user": {
    "uid": "firebase_uid_123",
    "displayName": "Andi Pratama",
    "role": "citizen"
  },
  "activeSharing": false
}
```

### B. Pelaporan & Pemantauan Lokasi Darurat

#### 3. Kirim / Perbarui Lokasi Aktif (Siklus 10–15 Detik)

- **Method & Path:** `POST /api/v1/locations` `[Auth Required]`
- **Deskripsi:** Memperbarui posisi pengguna secara berkala setiap 10–15 detik selama siaran lokasi aktif.
- **Rate Limit:** Maksimal 8 request / menit per `uid`.

**Request Body:**

```json
{
  "consentGiven": true,
  "lat": -7.8166,
  "lng": 112.0114,
  "accuracy": 14.2,
  "status": "SOS",
  "note": "Membutuhkan evakuasi lansia di RT 03",
  "zoneKey": "jatim-kediri-mojoroto"
}
```

**Aturan Parameter:**

- `consentGiven` (`boolean`, wajib): Harus bernilai `true`. Jika `false`, balas `400 Bad Request`.
- `lat` (`number`, wajib): Rentang `-90` hingga `90`.
- `lng` (`number`, wajib): Rentang `-180` hingga `180`.
- `accuracy` (`number`, wajib): Rentang `0.5` hingga `5000` (meter).
- `status` (`string`, wajib): Enum `["SOS", "EVACUATING", "SHARING"]`.
- `note` (`string`, opsional): Maksimal 140 karakter, plain text.
- `zoneKey` (`string`, opsional, default `"umum"`): Maksimal 64 karakter alfanumerik/tanda hubung (`-`).

**Response `200 OK`:**

```json
{
  "ok": true,
  "updatedAt": 1797168015000,
  "expiresAt": 1797254415000
}
```

#### 4. Ambil Lokasi Aktif Terotorisasi

- **Method & Path:** `GET /api/v1/locations` `[Auth Required]`
- **Deskripsi:** Mengambil koordinat aktif yang belum kedaluwarsa (`expiresAt > now`) sesuai hak akses peminta.

**Query Parameters:**

- `scope` (`string`, opsional, default `"family"`): Enum `["family", "responders"]`.
- `circleCode` (`string`, opsional): Kode privat lingkar keluarga (6–16 karakter alfanumerik, tidak membedakan huruf besar/kecil), wajib jika `scope=family`. Kode dibuat lewat `POST /api/v1/family-circles`.

**Aturan Otorisasi:**

- `scope=family`: Hanya mengembalikan lokasi anggota keluarga yang terdaftar di `circleCode` tersebut dan belum dicabut.
- `scope=responders`: Hanya dapat diakses oleh akun dengan peran `"volunteer"` atau `"officer"` (`403 Forbidden` jika diakses oleh `"citizen"` biasa).

**Response `200 OK`:**

```json
{
  "ok": true,
  "count": 1,
  "items": [
    {
      "uid": "firebase_uid_123",
      "displayName": "Andi Pratama",
      "role": "citizen",
      "lat": -7.8166,
      "lng": 112.0114,
      "accuracy": 14.2,
      "status": "SOS",
      "note": "Membutuhkan evakuasi lansia di RT 03",
      "updatedAt": 1797168015000,
      "expiresAt": 1797254415000
    }
  ]
}
```

#### 5. Ambil Agregat Zona Publik (Tanpa Identitas)

- **Method & Path:** `GET /api/v1/locations/public-zones` `[Public]`
- **Deskripsi:** Menyediakan ringkasan jumlah warga yang berbagi lokasi / butuh bantuan per zona untuk ditampilkan sebagai area agregat di peta umum.

**Query Parameters:**

- `zoneKey` (`string`, opsional): Filter berdasarkan kode zona tertentu.

**Response `200 OK`:**

```json
{
  "ok": true,
  "zones": [
    {
      "zoneKey": "jatim-kediri-mojoroto",
      "zoneName": "Kec. Mojoroto, Kota Kediri",
      "activeCount": 4,
      "sosCount": 1,
      "updatedAt": 1797168015000
    }
  ]
}
```

#### 6. Tandai "Saya Sudah Aman" & Hapus Lokasi Aktif

- **Method & Path:** `POST /api/v1/locations/safe` `[Auth Required]`
- **Deskripsi:** Menghentikan siaran lokasi milik pengguna yang sedang login, menghapus node `/activeLocations/{uid}`, dan mengurangi hitungan agregat zona terkait.
- **Request Body:** `{ "reason": "SAFE" }` (opsional)

**Response `200 OK`:**

```json
{
  "ok": true,
  "sharingActive": false,
  "clearedAt": 1797169200000
}
```

### C. Titik Kumpul & Posko Evakuasi

#### 7. Daftar Titik Kumpul

- **Method & Path:** `GET /api/v1/meeting-points` `[Public]`

**Query Parameters:**

- `status` (`string`, opsional): Enum `["AVAILABLE", "LIMITED", "FULL"]`.

**Response `200 OK`:**

```json
{
  "ok": true,
  "items": [
    {
      "id": "mp_01",
      "name": "Lapangan Brawijaya / Posko Utama",
      "lat": -7.8210,
      "lng": 112.0180,
      "capacityStatus": "AVAILABLE",
      "notes": "Akses jalan utama lancar, tersedia pos medis",
      "updatedAt": 1797165000000
    }
  ]
}
```

#### 8. Tambah / Perbarui Titik Kumpul Relawan

- **Method & Path:** `POST /api/v1/meeting-points` `[Auth Required: volunteer | officer]`
- **Deskripsi:** Menambahkan titik kumpul baru ke peta evakuasi. Mengembalikan `403 Forbidden` jika `role === "citizen"`.

**Request Body:**

```json
{
  "name": "Balai Desa Wukirsari",
  "lat": -7.6543,
  "lng": 110.4321,
  "capacityStatus": "AVAILABLE",
  "notes": "Kapasitas 200 orang, akses roda 4 aman"
}
```

**Aturan Parameter:**

- `name` (`string`, wajib): Panjang 3–100 karakter.
- `lat` (`number`, wajib): Rentang `-90` hingga `90`.
- `lng` (`number`, wajib): Rentang `-180` hingga `180`.
- `capacityStatus` (`string`, wajib): Enum `["AVAILABLE", "LIMITED", "FULL"]`.
- `notes` (`string`, opsional): Maksimal 200 karakter.

**Response `200 OK`:**

```json
{
  "ok": true,
  "item": {
    "id": "mp_01",
    "name": "Balai Desa Wukirsari",
    "lat": -7.6543,
    "lng": 110.4321,
    "capacityStatus": "AVAILABLE",
    "notes": "Kapasitas 200 orang, akses roda 4 aman",
    "updatedAt": 1797168015000
  }
}
```

### D. Lingkar Keluarga (Family Circle)

Lingkar keluarga memberi akses lokasi `scope=family` hanya kepada anggota yang memegang kode privat. Kode berlaku selama `FAMILY_CIRCLE_TTL_HOURS` (default 24 jam) dan dapat dicabut kapan saja oleh pembuatnya.

#### 9. Buat Lingkar Keluarga

- **Method & Path:** `POST /api/v1/family-circles` `[Auth Required]`
- **Deskripsi:** Membuat kode lingkar keluarga baru (8 karakter, tanpa karakter ambigu seperti `0/O` dan `1/I/L`). Pembuat otomatis menjadi `ownerUid` sekaligus anggota pertama.
- **Request Body:** `{}`

**Response `200 OK`:**

```json
{
  "ok": true,
  "circle": {
    "circleCode": "K7QX2MPA",
    "ownerUid": "firebase_uid_123",
    "active": true,
    "expiresAt": 1797254415000,
    "memberCount": 1
  }
}
```

#### 10. Gabung ke Lingkar Keluarga

- **Method & Path:** `POST /api/v1/family-circles/join` `[Auth Required]`
- **Deskripsi:** Menambahkan user yang login ke `members` lingkar keluarga. Bersifat idempoten. Kode tidak membedakan huruf besar/kecil.
- **Rate Limit:** Maksimal 10 request / menit untuk mencegah tebak-tebakan kode.

**Request Body:**

```json
{
  "circleCode": "K7QX2MPA"
}
```

**Response `200 OK`:** sama dengan format `circle` pada endpoint pembuatan.

**Error:** `403 FORBIDDEN` jika kode tidak ada, sudah dicabut, atau kedaluwarsa (pesan sengaja disamakan agar keberadaan kode tidak bocor).

#### 11. Cabut Kode Lingkar Keluarga

- **Method & Path:** `POST /api/v1/family-circles/revoke` `[Auth Required: owner]`
- **Deskripsi:** Menonaktifkan lingkar keluarga (`active: false`). Setelah dicabut, seluruh anggota langsung kehilangan akses `scope=family`. Mengembalikan `403 Forbidden` jika peminta bukan `ownerUid`.

**Request Body:**

```json
{
  "circleCode": "K7QX2MPA"
}
```

**Response `200 OK`:**

```json
{
  "ok": true,
  "circleCode": "K7QX2MPA",
  "active": false,
  "revokedAt": 1797169200000
}
```

---

## 5. Kode Status Error Standar

Seluruh respons error menggunakan format JSON seragam:

```json
{
  "ok": false,
  "code": "UNAUTHORIZED",
  "message": "Penjelasan singkat penyebab error."
}
```

| HTTP Status | Kode Error | Penyebab Umum |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Parameter koordinat di luar batas, format salah, atau `consentGiven` tidak bernilai `true`. |
| `401` | `UNAUTHORIZED` | Header `Authorization` tidak ada, token kedaluwarsa, atau token Firebase tidak valid. |
| `403` | `FORBIDDEN` | Peran pengguna tidak memiliki izin (misal `citizen` mencoba membuat titik kumpul atau mengakses `scope=responders`). |
| `429` | `RATE_LIMITED` | Pengiriman pembaruan lokasi melebihi batas frekuensi yang diizinkan (lebih cepat dari interval 10–15 detik). |
| `500` | `INTERNAL_ERROR` | Kesalahan koneksi ke Firebase Realtime Database atau server internal. |

---

## 6. Variabel Lingkungan (`.env`)

```env
PORT=4000
NODE_ENV=production
ALLOWED_ORIGINS=https://arahbumi.id,http://localhost:5173

FIREBASE_PROJECT_ID=your-firebase-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-firebase-project-id.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
FIREBASE_DATABASE_URL=https://your-firebase-project-id-default-rtdb.asia-southeast1.firebasedatabase.app

LOCATION_TTL_HOURS=24
FAMILY_CIRCLE_TTL_HOURS=24
CLEANUP_INTERVAL_MINUTES=15
```

---

## 7. Menjalankan Proyek & Pengujian Otomatis

### Prasyarat

- **Node.js** `>= 20.0.0`
- Proyek Firebase dengan **Authentication** dan **Realtime Database** aktif

### Instalasi & Menjalankan Server

```bash
# 1. Salin template environment lalu isi kredensial Firebase
cp .env.example .env

# 2. Pasang dependensi
npm install

# 3. Jalankan server (mode development dengan auto-reload)
npm run dev

# Atau mode produksi
npm start
```

### Pengujian Otomatis

Seluruh tes menggunakan test runner bawaan Node.js (`node:test`) tanpa dependensi tambahan:

```bash
# Jalankan seluruh unit test & integration test (offline / mock Firebase)
npm test

# Jalankan integration test alur lengkap seluruh endpoint saja
npm run test:endpoints

# Jalankan smoke test ke server yang sedang berjalan (baca PORT/BASE_URL dari .env)
npm run test:live

# Jalankan live test termasuk endpoint ber-autentikasi
FIREBASE_ID_TOKEN="<token_firebase>" npm run test:live
```

---

## 8. Menjalankan dengan Docker

File terkait: `Dockerfile` (multi-stage, image `node:20-alpine`, berjalan sebagai user non-root `node`), `docker-compose.yml`, dan `.dockerignore`.

> [!IMPORTANT]
> File `.env` dan file JSON service account Firebase **tidak** ikut masuk ke image (dikecualikan oleh `.dockerignore`). Kredensial dimuat saat container berjalan lewat `env_file: .env`.

```bash
# 1. Siapkan .env (sama seperti menjalankan tanpa Docker)
cp .env.example .env

# 2. Build & jalankan di background
docker compose up -d --build

# 3. Cek status & health check
docker compose ps
docker compose logs -f api

# 4. Smoke test dari host
npm run test:live

# Hentikan container
docker compose down
```

**Menjalankan unit test di dalam Docker** (build gagal jika ada test yang gagal):

```bash
docker build --target test -t magma-space-backend:test .
```

**Catatan:**

- Port mengikuti variabel `PORT` di `.env` dan hanya di-bind ke `127.0.0.1`. Akses publik sebaiknya melalui reverse proxy (Nginx / Caddy) dengan HTTPS.
- Container berjalan dengan filesystem `read_only`, `no-new-privileges`, rotasi log (`10m` × 3 file), dan `restart: unless-stopped`.
- Status container dipantau lewat `HEALTHCHECK` ke endpoint `GET /health`.

---

## 9. Checklist Sebelum Deploy ke Produksi (VPS)

- [ ] Seluruh traffic menuju API dibungkus SSL/TLS (HTTPS) melalui Nginx / Caddy / Cloudflare.
- [ ] Firebase Realtime Database Rules diatur agar akses tulis langsung dari publik diblokir (`".write": false` pada node sensitif) sehingga seluruh mutasi wajib melewati validasi backend Fastify.
- [ ] Job pembersihan berkala (`cleanupExpired.js`) berjalan aktif menghapus node `/activeLocations` yang melewati `expiresAt` (24 jam).
- [ ] Variabel `ALLOWED_ORIGINS` hanya berisi domain frontend produksi dan environment testing resmi.
