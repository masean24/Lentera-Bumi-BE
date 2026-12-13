# Lentera Bumi — Backend Proxy, Cache & Push Worker (MAGMA API Hackathon 2026)

Backend **Lentera Bumi** yang berfungsi sebagai server proxy, normalizer, cache persisten, dan pekerja notifikasi Web Push untuk data bencana geologi resmi dari **MAGMA Indonesia, PVMBG (Badan Geologi — Kementerian ESDM)**.

> **Pernyataan Resmi (`Ketentuan Teknis 8.1`):** Lentera Bumi **bukan kanal peringatan resmi PVMBG**. Seluruh status, tingkat aktivitas gunung api, rekomendasi, dan data kebencanaan diteruskan apa adanya dari MAGMA Open API v2 disertai atribusi literal `"MAGMA Indonesia, PVMBG"`, waktu pembaruan sumber, dan penanda kesegaran (`meta.basi`).

---

## 1. Masalah yang Diselesaikan & Fitur Utama

Warga di sekitar gunung api, zona rawan gerakan tanah, atau daerah rawan gempa memerlukan informasi kebencanaan yang cepat, akurat, dan terhubung langsung ke sumber resmi PVMBG. Backend ini bertanggung jawab penuh atas:

1. **Proxy Aman & Hemat Kuota MAGMA Open API v2:** Menjaga `MAGMA_APP_ID`, `MAGMA_SECRET_KEY`, dan token Bearer sepenuhnya di sisi server; autentikasi otomatis maks. **1 login sukses/jam** dengan token terenkripsi **AES-256-GCM**, *single-flight coalescing*, anti-polling `>= 3,5 detik`, penghormatan `429 Retry-After`, serta *stale cache fallback* (`HTTP 200` + `meta.basi: true`) saat server MAGMA lambat atau tidak terjangkau.
2. **Dual-Driver Database (`PostgreSQL` Murni + Fallback `node:sqlite`):**
   - Otomatis memakai **PostgreSQL murni (`pg`, MIT)** saat `DATABASE_URL` diisi — kompatibel dengan PostgreSQL self-host maupun managed PostgreSQL TLS (termasuk Supavisor Pooler IPv4), tanpa SDK proprietary, dilengkapi **lock transaksional atomik** (`FOR UPDATE` + lease, tanpa `pg_advisory_lock`) dan **Row Level Security (`ENABLE ROW LEVEL SECURITY`)** aktif tanpa policy publik pada ke-4 tabel di [`sql/001_init.sql`](sql/001_init.sql).
   - Otomatis fallback ke **`node:sqlite`** bawaan Node.js (`>= 22.13.0`, nol addon native C++) saat `DATABASE_URL` kosong — memudahkan pengujian lokal dan evaluasi juri tanpa setup database eksternal.
3. **100% Kepatuhan Kontrak `v0.2.1` (18 JSON Schema `Ajv2020`) + Endpoint Aditif `v0.3`:** Seluruh respons Tahap 1–3 tervalidasi ketat terhadap `contracts/v0.2.1/*.schema.json` (`additionalProperties: false`), dilengkapi endpoint aditif `v0.3` yang 100% murni data tercatat MAGMA (tanpa persentil, tanpa skor buatan, tanpa koordinat di URL).
4. **Privasi Koordinat Warga (`PRD R4 & R11`):** `POST /api/cek-lokasi` **tidak pernah di-cache dan tidak pernah masuk log**. Pada langganan push jalur GPS, koordinat dibulatkan ke **`0,05°` (± 5 km)** sebelum disimpan dan tidak pernah muncul pada respons API.
5. **Push Worker 4 Jenis Kabar (termasuk R15 via CAP Publik 0 Kuota):** Memantau perubahan level gunung api (`gunung-api`), kajian gempa baru (`gempa`, termasuk zona tsunami & eksklusi jalur kecamatan), abu vulkanik & letusan (`abu-vulkanik` R15 via `/api/public/cap/feed` + `/vona` + `/ven` tanpa memakai kuota `/api/v2`), serta gerakan tanah baru (`gerakan-tanah` R15).
6. **Normalisasi 15+ Quirk MAGMA API v2 & 15 Kontrol Keamanan (Audit 7%):** Sanitasi HTML berbasis AST (`sanitize-html`), anti-XXE XML CAP (`processEntities: false`), anti-blind-SSRF Web Push & proxy media `/api/gambar?u=`, rate limit berbasis `TRUSTED_PROXY_IPS`, kill-switch produksi anti-mock, dan pemusnahan data NDA H+7 (`npm run nda:purge`).

---

## 2. Arsitektur Ringkas

```text
[Klien / Proxy HTTPS]
        │  (X-Forwarded-For ditimpa reverse proxy terpercaya)
        ▼
[Backend Fastify :4000 (Single Replica = 1)]
        ├── Security Layer: Helmet, Trusted-IP Rate Limit, SSRF Guard,
        │   AST HTML Sanitizer, Anti-XXE, Credential & GPS Redaction
        ├── Storage Dual-Driver:
        │   • PostgreSQL (`pg` murni + TLS + RLS di 4 tabel)
        │   • Fallback otomatis `node:sqlite` (zero-setup lokal/juri)
        ├── Push Worker (Auth Loop + CAP Public Loop 60 dtk)
        └── MAGMA Open API v2 (https://vsi.esdm.go.id/data)
```

---

## 3. Daftar Endpoint API & Pemanfaatan MAGMA Open API v2

### A. Kontrak Inti `v0.2.1` (Lolos 100% 18 JSON Schema `contracts/v0.2.1/`)

| Endpoint Backend | Endpoint Resmi MAGMA Open API v2 | Kebijakan Cache & Catatan |
| :--- | :--- | :--- |
| `GET /api/gunung-api?minLevel=` | `GET /api/v2/volcano/list` + `GET /api/v2/volcano/list/status-date` | 1 snapshot `status-date` (TTL 3 mnt); tanpa `?dekat=`; gunung tak cocok tetap dikirim `kode: null` |
| `GET /api/gunung-api/:kode` | Bulk `/api/v2/volcano/var`, `/ven/filter`, `/vona/filter`, `/helicorder`, `/press-release` | Helicorder & visual TTL maks. **3 menit**; stale fallback `meta.basi: true` |
| `GET /api/wilayah/provinsi`, `/kabupaten`, `/kecamatan` | `GET /api/v2/area/provinces`, `/cities`, `/districts` | TTL 24 jam, `meta.basi: false`, nama kapital apa adanya |
| `POST /api/cek-lokasi` | `GET /api/public/geohazard/my-location` + `/volcano/var` | **Nol cache, nol log koordinat** (`PRD R4`), antrean `<= 40 req/dtk`; pisahkan `pemodelan` dari `krb` |
| `GET /api/cek-lokasi/kecamatan/:id` | Area reverse index + `/volcano/list` + `/ground-movement/filter?city_id=` | Multi-kabupaten (`ga_kab_gapi`), fallback provinsi (`PRD R5b`), maks. 5 gerakan tanah |
| `GET /api/gempa`, `/terbaru`, `/:id` | `GET /api/v2/earthquake-tsunami`, `/filter`, `/latest`, `/:id` | Filter tanggal **WIB**; `waktuKejadian.zona = "WIB"` |
| `GET /api/gerakan-tanah`, `/:id` | `GET /api/v2/ground-movement`, `/filter`, `/:id` | Terima `?kabupaten=` nama atau ID; detail cache >= 30 mnt + merge koordinat & ekstraksi kerentanan deterministik |
| `GET /api/gambar?u=` | Allowlist `MAGMA_IMAGE_HOSTS` (tanpa Bearer token) | Anti-SSRF/XSS, tolak SVG/redirect, maks. 5 MB, timeout 5 dtk, TTL 3 mnt (helicorder/`data-feed`/visual) / 10 mnt (foto lain) |
| `GET /api/push/kunci-publik` | VAPID server | Kunci publik Web Push standar |
| `POST/GET/PATCH/DELETE /api/push/langganan` | `my-location` / reverse district + `push_subscriptions` | Bulatkan koordinat **0,05°** sebelum simpan; **maks. 3 lokasi/rumah per perangkat** (`endpoint_hash` non-unik + migrasi otomatis); anti-blind-SSRF host push (incl. `web.push.apple.com`); `Cache-Control: no-store` |
| **Push Worker** | `/volcano/list/status-date`, `/earthquake-tsunami/latest`, `/ground-movement?page=1`, `/api/public/cap/{feed,vona,ven}` | 4 jenis kabar (`gunung-api`, `gempa`, `abu-vulkanik` R15 0-kuota CAP, `gerakan-tanah` R15), jeda >= 3,5 dtk, auto-slowdown > 4.000/hari |

### B. Endpoint Aditif `v0.3`

| Endpoint Backend | Endpoint Resmi MAGMA Open API v2 | Ringkasan |
| :--- | :--- | :--- |
| `GET /api/gunung-api/:kode/tren-gempa?hari=30` | `/volcano/var/:code` (paginasi berbatas maks. 4 hal, cache per hal), `/visual`, `/helicorder`, `/api/public/cap/ven/:uuid` | Pos pengamatan, transisi status nyata (`[]` bila level konstan), hitungan gempa harian murni (tanpa persentil/skor), rekomendasi asli, & poligon CAP resmi |
| `GET /api/gunung-api/:kode/kamera` | `/api/v2/volcano/visual?volcano_code=` | Kamera `CCTV`/`IRCAM`/`THERMAL` lewat `/api/gambar?u=` (TTL 3 mnt) |
| `GET /api/gunung-api/:kode/laporan?halaman=1` | `/api/v2/volcano/var/:code` & `/var/filter` | Riwayat VAR berhalaman + verifikasi foto HEAD ter-cache 10 mnt (`null` bila 404) |
| `GET /api/gunung-api/:kode/letusan?halaman=1` | `/api/v2/volcano/ven/filter?code=` | Riwayat letusan berhalaman |
| `GET /api/gunung-api/:kode/mawar-abu` | `/api/v2/volcano/vona/filter?code=` (maks. 5 hal = 75 VONA, cache 24 jam) | Distribusi arah & warna historis VONA murni (tanpa label aman/tidak aman) |
| `GET /api/kabar-terbaru` | `/api/v2/home/esdm`, `/geohazard-dashboard/rektek`, `/volcano/ven` | Ringkasan kabar lintas bencana |
| `GET /api/laporan-khusus`, `/:route` | `/api/v2/press-release`, `/:route` | Daftar & isi lengkap laporan khusus PVMBG (slug s.d. 200 char, `h2–h4` & `table` tersanitasi ketat tanpa atribut/skrip, detail cache >= 30 mnt) |
| `GET /api/statistik?periode=7` | `/api/v2/geohazard-dashboard/statistics` | Jumlah VAR/VEN/VONA tercatat |
| `GET /api/kesehatan` | Internal server | Healthcheck layanan (tanpa rahasia/kredensial) |

### C. Endpoint Aditif `v0.4–v0.6` (Peta WMS `pmbgi:*`, Jalur Titik Aman, Kontak BPBD, Data Terbuka BMKG + Poligon CAP & Feed Atom 1.0)

| Endpoint Backend | Sumber Resmi / Layanan Open Source | Ringkasan & Kebijakan |
| :--- | :--- | :--- |
| `GET /api/peta/layer` | 7 layer resmi `pmbgi:*` WMS PVMBG (`0` kuota `/api/v2`) | Daftar 7 layer resmi (`KRB_GA_2023_KSP`, `ga_rek`, `zkgt_indonesia`, `krb_gempa_bumi_indonesia`, `krb_tsunami_indonesia`, `peta_potensi_tsunami_indonesia`, `prakiraan_{YYYY}_{M}` dengan fallback otomatis bulan lalu) |
| `GET /api/peta/wms` | `/api/public/geohazard/map-layer/wms` (`GetLegendGraphic`) | Proxy legenda PNG ter-cache **24 jam** + `X-Diperbarui-Sumber` + `ETag`/`304`; menolak `GetCapabilities`, `GetMap`, `GetFeatureInfo`, dan layer di luar whitelist `pmbgi:*` |
| `POST /api/evakuasi/titik-aman` | `/api/public/geohazard/my-location`, `/v2/volcano/vona/filter`, OSM Nominatim + Photon/Overpass + OSRM driving & foot (`OSRM_BASE_URL` / `OSRM_FOOT_BASE_URL` FOSSGIS BSD-2-Clause, self-hostable) | **Nol cache & nol log koordinat** (`Cache-Control: no-store`); hitung sektor aman menjauhi puncak/pantai & menghindari arah abu VONA aktif, temukan tempat umum bernama via OSM Nominatim (patuh `<= 1 req/dtk`) + cadangan Photon/Overpass, verifikasi seluruh kandidat secara berurutan ke `my-location` MAGMA (hanya kandidat terverifikasi aman yang dikembalikan), rute OSRM + guard kecepatan jalan kaki `> 2,2 m/s -> estimasiMenit: null` + fallback `garis-kompas`, serta disclaimer bukan jalur resmi BPBD/BNPB |
| `GET /api/darurat/kontak` | Direktori resmi BPBD (`.go.id`) & layanan darurat nasional (`112/117/115/119`) | Nomor BPBD kabupaten & provinsi terverifikasi berdasarkan `?kodeKabupaten=` (4/6 digit BPS sesuai MAGMA), `?kabupaten=`, atau `?provinsi=`; tanpa koordinat & `0` kuota MAGMA |
| `GET /api/bmkg/peringatan-cuaca` | Data Terbuka BMKG Nowcast CAP v1.2 (`bmkg.go.id/alerts/nowcast/id`, *public domain*) | Peringatan dini cuaca aktif berbasis nama kabupaten/provinsi (nol koordinat, cache 5 mnt, `meta.sumber = "BMKG"`, `tautan` khusus `https://*.bmkg.go.id`) |
| `GET /api/bmkg/peringatan-cuaca/peta` | Poligon resmi `<area><polygon>` CAP v1.2 BMKG (berbagi cache 5 mnt) | Poligon GeoJSON wilayah peringatan cuaca ekstrem aktif se-Indonesia (`?provinsi=` opsional) untuk lapisan hujan di Peta Risiko (`meta.sumber = "BMKG"` terpisah) |
| `GET /api/bmkg/gempa-terkini` | Data Terbuka BMKG TEWS (`https://www.bmkg.go.id/publik/gempa`) | Gempa terkini BMKG apa adanya (cache 2 mnt, `meta.sumber = "BMKG"`, nol interpretasi tambahan) |
| `GET /api/feed/kabar.xml` | Cache status gunung api & laporan khusus MAGMA (`0` kuota tambahan) | Feed terbuka **Atom 1.0** (`application/atom+xml; charset=utf-8`, cache 5 mnt, maks. 30 entri terbaru + atribusi & disclaimer resmi) |

---

## 4. Stack Teknologi (100% Open Source)

| Komponen | Pustaka / Runtime | Lisensi |
| :--- | :--- | :--- |
| Runtime & SQLite fallback | Node.js `>= 22.13.0` (`node:sqlite`) | MIT |
| Web framework & header keamanan | `fastify`, `@fastify/helmet` | MIT |
| Validasi masukan & env | `zod` (`>= 4.6.7`) | MIT |
| Driver PostgreSQL | `pg` (murni protokol PostgreSQL standar) | MIT |
| Web Push standar | `web-push` (VAPID, tidak dimodifikasi) | MPL-2.0 |
| Sanitasi HTML, optimasi gambar & parser XML CAP | `sanitize-html`, `jimp`, `fast-xml-parser` | MIT |
| Pengujian & validasi skema | `typescript`, `vitest`, `ajv`, `ajv-formats` | Apache-2.0 / MIT |

Daftar lengkap versi dan sumber seluruh komponen tersedia di [`docs/SBOM-DAN-LISENSI-BACKEND.md`](docs/SBOM-DAN-LISENSI-BACKEND.md).

---

## 5. Cara Instalasi & Menjalankan

### Prasyarat
- **Node.js `>= 22.13.0`** (disarankan Node 22 LTS / 24 LTS).
- Opsional: PostgreSQL 16. Bila `DATABASE_URL` dikosongkan, backend otomatis menggunakan `node:sqlite` lokal.

### Jalankan Lokal
```bash
npm install
cp .env.example .env
```

Lengkapi `.env` lokal sesuai [`.env.example`](.env.example):
- `MAGMA_APP_ID` dan `MAGMA_SECRET_KEY` (kredensial dari panitia)
- `DATABASE_URL` (opsional; kosongkan untuk fallback `node:sqlite`)
- Generate `TOKEN_ENCRYPTION_KEY` (32 byte hex):
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- Generate `VAPID_PUBLIC_KEY` & `VAPID_PRIVATE_KEY`:
  ```bash
  npm run vapid:generate
  ```

Menjalankan server:
```bash
npm run dev     # mode pengembangan (port 4000; tanpa kredensial MAGMA, set MAGMA_MODE=mock)
# atau build produksi:
npm run build
npm start
```

### Mode Arsip Snapshot Fallback (Evaluasi Juri & Pasca-Nonaktif API Key)
Sesuai **Ketentuan Teknis 2.10 & 8.4** serta arahan panitia (13 Des 2026):
- Saat `MAGMA_MODE=live` dan `ARCHIVE_FALLBACK_ENABLED=true` (default aktif di produksi & pengembangan), backend selalu mengambil data live MAGMA terlebih dahulu.
- Jika server MAGMA tidak terjangkau atau API key dinonaktifkan setelah masa pengembangan, backend otomatis:
  1. Menyajikan arsip cache asli terakhir dari database (`cache_entries`) dengan `meta.basi: true` + timestamp asli sumber agar Frontend menampilkan label **"Data lama"**.
  2. Mempertahankan `cache_entries` (menunda pembersihan > 7 hari) dan menghentikan pengiriman notifikasi push dari data basi.
  3. Untuk cold-start tanpa isi cache (mis. uji lokal juri tanpa kredensial), menyajikan arsip contoh terstruktur dengan `meta.basi: true` tanpa mengotori tabel cache.
- Untuk menghangatkan arsip cache DB sebelum API key dinonaktifkan:
  ```bash
  WARM_BASE_URL=https://lenterabumi.web.id npm run snapshot:warm
  ```

### Self-Host Open Source dengan Docker Compose
Untuk menjalankan backend beserta PostgreSQL 16 lokal secara penuh:
```bash
docker compose up -d --build
```
Templat reverse proxy HTTPS tersedia di [`Caddyfile`](Caddyfile).

---

## 6. Pengujian & Audit Keamanan

```bash
npm run typecheck      # Pengecekan tipe TypeScript ketat (exit 0)
npm run build          # Kompilasi produksi ke dist/ (exit 0)
npm test               # Vitest: 10 suite, 45 skenario (100% 18 JSON Schema v0.2.1 + 3 JSON Schema v0.4 Ajv2020, v0.3, v0.5–v0.6.2 BMKG + poligon CAP & Atom feed, multi-rumah push maks. 3/perangkat, kontak BPBD, 15 quirk, 15 kontrol keamanan, Push Worker, NDA purge, audit fixes v0.6.1, & arsip snapshot fallback v0.6.2)
npm audit              # Audit seluruh dependensi (prod + dev): found 0 vulnerabilities
npm audit --omit=dev   # Audit dependensi produksi: found 0 vulnerabilities (0 High/Critical)
```

---

## 7. Kepatuhan Lisensi, Pernyataan AI & Pemusnahan Data NDA (H+7)

- **Kontrak API Internal:** [`docs/KONTRAK-API.md`](docs/KONTRAK-API.md)
- **SBOM & Lisensi Komponen (`Peraturan 6.5` & `Tech 10.7`):** [`docs/SBOM-DAN-LISENSI-BACKEND.md`](docs/SBOM-DAN-LISENSI-BACKEND.md)
- **Pernyataan Penggunaan AI (`Tech 9`):** [`docs/AI-DISCLOSURE-BACKEND.md`](docs/AI-DISCLOSURE-BACKEND.md)
- **Pemusnahan Data NDA H+7 (`NDA Pasal 7(1)`):**
  Maksimal 7 hari kalender setelah kompetisi berakhir (kecuali bila sistem dilanjutkan oleh PVMBG sesuai *Peraturan 9.1*), jalankan:
  ```bash
  npm run nda:purge
  # Tambahkan --include-push bila menonaktifkan layanan sepenuhnya:
  npm run nda:purge -- --include-push
  ```
  Untuk database PostgreSQL cloud sementara, setelah menjalankan `npm run nda:purge` (atau [`scripts/nda-purge.sql`](scripts/nda-purge.sql)), hapus juga *project* database sementara di dashboard penyedia agar tidak ada sisa salinan data MAGMA.
