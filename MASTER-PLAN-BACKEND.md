# Master Plan Backend — Lentera Bumi (MAGMA API Hackathon 2026)

> **Status:** Siap Implementasi Penuh (`v0.2.1` Terkunci + `v0.3` Resmi Aditif yang Disetujui PM/FE)  
> **Target Waktu:** 10–13 Desember 2026 (Pengumpulan sebelum 14 Desember 2026)  
> **Lingkungan Target:** VPS Coolify (FE Next.js + BE Fastify dalam 1 Project) + **Supabase Cloud PostgreSQL** (via driver standar `pg` + TLS) + fallback `node:sqlite` lokal/juri

---

## Prompt Siap Pakai untuk Session Baru

Buka folder `lentera-bumi-backend/` sebagai workspace di session baru, lalu tempel prompt berikut:

```text
Baca tuntas MASTER-PLAN-BACKEND.md, seluruh 18 file skema di contracts/v0.2.1/, dokumen serah terima FE di docs/fe-handoff/, dan seluruh aturan resmi di .local-aturan/ (Peraturan_MAGMA_API_Hack_2026.pdf, NDA_hackathon2026.docx.pdf, magma_api_v2_reference.md).

Setelah membaca semuanya, bangun backend Lentera Bumi secara lengkap sesuai rencana di MASTER-PLAN-BACKEND.md:
1. Dual-driver DB: PostgreSQL via DATABASE_URL (kompatibel penuh dengan Supabase Cloud Supavisor TLS — murni driver `pg` tanpa SDK proprietary, lock transaksional atomik, + SQL RLS wajib di `sql/001_init.sql`) dengan fallback otomatis `node:sqlite` bawaan Node untuk dev/juri tanpa setup PostgreSQL.
2. Seluruh endpoint v0.2.1 (Tahap 1, 2, 3 + Push Worker 4 jenis kabar incl. R15 via CAP publik) yang 100% lolos validasi Ajv2020 terhadap seluruh 18 schema di contracts/v0.2.1/.
3. Seluruh endpoint aditif v0.3 yang disetujui PM/FE (tanpa angka buatan sendiri, tanpa skor/persentil, tanpa koordinat di URL).
4. Seluruh kontrol keamanan (audit 7% incl. RLS Supabase), normalisasi 15 quirk MAGMA v2, Dockerfile/docker-compose/Caddyfile, skrip nda:purge, SBOM lisensi, AI disclosure, serta tes vitest + npm audit --omit=dev (0 High/Critical) + smoke test di port 4000.
```

---

## 1. Konteks Proyek & Peta Berkas di Folder Ini

Seluruh bahan sudah dikumpulkan rapi di folder `lentera-bumi-backend/` agar session baru punya konteks penuh tanpa mencemari repositori GitHub dengan dokumen NDA:

| Path | Isi | Status Git / Docker |
| :--- | :--- | :--- |
| `MASTER-PLAN-BACKEND.md` | Rencana induk arsitektur, kontrak, keamanan, & verifikasi | Di-commit ke repo private BE |
| `.env.example` | Templat variabel lingkungan lokal & Coolify | Di-commit ke repo private BE |
| `.gitignore` & `.dockerignore` | Memblokir `.local-aturan/`, `.env`, `*.sqlite*`, `data/` | Di-commit ke repo private BE |
| `contracts/v0.2.1/*.schema.json` | **18 JSON Schema 2020-12** resmi dari FE (`additionalProperties: false`) | Di-commit ke repo private BE |
| `docs/fe-handoff/` | `PRD.md` v1.4, `KONTRAK-API.md` v0.2.1, `HANDOFF-BACKEND.md`, `RISET-44-ENDPOINT-MAGMA.md`, `mocks/data.ts` | Referensi kontrak (jangan ubah isinya) |
| `.local-aturan/` | `Peraturan_MAGMA_API_Hack_2026.pdf`, `NDA_hackathon2026.docx.pdf`, `magma_api_v2_reference.md` | **Di-gitignore & di-dockerignore (WAJIB lokal saja!)** |

> **Aturan Keras NDA (`NDA_hackathon2026.docx.pdf` Pasal 4(2) & 6(1)):**  
> Repo GitHub Frontend maupun Backend **WAJIB berstatus PRIVATE**. Folder `.local-aturan/` tidak boleh pernah masuk commit Git maupun Docker image produksi.

---

## 2. Arsitektur Sistem, Topologi Coolify + Supabase Cloud & Strategi Simpan Data

### A. Topologi Coolify VPS + Supabase Cloud PostgreSQL
Frontend (Next.js) dan Backend berada di **2 repositori GitHub terpisah** dan di-deploy dalam **1 Project Coolify yang sama** sebagai 2 *resources* aplikasi, sedangkan basis data PostgreSQL memakai **Supabase Cloud** lewat koneksi TLS standar:

```text
[Warga / Browser / PWA]
        │  HTTPS (Caddy/Traefik proxy Coolify menimpa X-Forwarded-For dgn IP asli)
        ▼
[Resource 1: Frontend Next.js]  ──(Next.js rewrites /api/* -> BACKEND_URL internal)──▶  [Resource 2: Backend Fastify :4000]
   - Domain HTTPS publik                                                                    - TANPA domain publik (jaringan internal Docker)
   - Repo GitHub FE (Private)                                                               - Single replica (= 1) untuk Push Worker & rate state
                                                                                            - Repo GitHub BE (Private)
                                                                                                      │
                                                                                                      ├──▶ [Supabase Cloud PostgreSQL (TLS / Pooler IPv4)]
                                                                                                      │      (Murni via driver `pg` — TANPA SDK Supabase)
                                                                                                      └──▶ [MAGMA Open API v2: https://vsi.esdm.go.id/data]
```

**Catatan Konfigurasi Coolify & Supabase:**
- **Resource Backend** berjalan di `HOST=0.0.0.0`, `PORT=4000`, dan **cukup dibuka di jaringan internal Coolify** (tidak perlu diekspos ke domain publik). Frontend cukup mengisi `BACKEND_URL=http://<nama-service-internal-backend>:4000`.
- **Single Replica (`replicas = 1`):** Backend wajib berjalan sebagai 1 kontainer persisten agar Push Worker terjadwal tidak mengirim notifikasi ganda dan state rate-limiter/antrean tetap konsisten.
- **Opsional Header Rahasia Internal:** Jika kelak FE & BE dipindah ke VPS berbeda lewat HTTPS publik, aktifkan `INTERNAL_PROXY_SECRET` (`X-Internal-Proxy-Secret`) dan validasi `TRUSTED_PROXY_IPS`.

### B. Strategi Database: Supabase Cloud (`pg` Murni) + 4 Pengaman Wajib + Fallback `node:sqlite`
Backend wajib memakai abstraksi `StorageRepository` dengan 2 driver otomatis:

1. **PostgreSQL (`pg`, lisensi MIT) — Target Utama Supabase Cloud & Docker Self-Host:**
   - **Kepatuhan Open-Source (`Ketentuan Teknis 10.1, 10.2, 10.5`):** Backend terhubung **murni lewat protokol standar PostgreSQL (`pg` + `DATABASE_URL`)** dan **DILARANG menginstal `@supabase/supabase-js` atau fitur *proprietary* Supabase**. Sediakan juga `postgres:16-alpine` di `docker-compose.yml` sebagai *open-source drop-in replacement* agar PVMBG dapat melakukan *self-host* penuh pasca lomba. *(Opsional: tetap konfirmasi Q3 di klinik jika hosting cloud DB perlu dicatat.)*
   - **4 Pengaman Wajib Supabase Cloud:**
     1. **Pakai URL Supavisor Pooler IPv4 + TLS:** Di `.env` Coolify dan laptop Windows, gunakan host **Supavisor Pooler IPv4** (`aws-0-ap-southeast-1.pooler.supabase.com:5432`, atau `:6543`) dengan `ssl: { rejectUnauthorized: true }` (atau mode `DATABASE_SSL=auto`), karena host langsung `db.<ref>.supabase.co` sering hanya memakai IPv6 yang gagal di Docker/Coolify IPv4.
     2. **Lock Transaksional Atomik (Bukan `pg_advisory_lock`!):** Supabase Connection Pooler (terutama mode transaksi `:6543`) tidak menjamin *session-level advisory lock*. Implementasikan `withLoginLock()` memakai **transaksi SQL atomik + kolom *lease* (`BEGIN; SELECT ... FOR UPDATE` / `lock_until` pada `auth_tokens`)** sehingga penguncian `1 login/jam` aman di Supabase Pooler maupun PostgreSQL biasa.
     3. **Wajib Aktifkan Row Level Security (`RLS`) di `sql/001_init.sql`:** Supabase secara default membuka PostgREST Data API (`rest/v1`) untuk peran `anon`/`authenticated`. Maka `sql/001_init.sql` **WAJIB** mengeksekusi `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` (tanpa policy `anon`/`authenticated`) pada ke-4 tabel (`cache_entries`, `auth_tokens`, `push_subscriptions`, `worker_state`) agar API REST publik Supabase terkunci total sementara koneksi backend `postgres` tetap berjalan penuh!
     4. **Penghancuran NDA H+7 (`NDA Pasal 7(1)`):** Setelah kompetisi selesai (maks. H+7), jalankan `npm run nda:purge` pada database Supabase **dan** hapus *project* sementara di dashboard Supabase (kecuali dilanjutkan oleh PVMBG).
2. **SQLite Bawaan Node (`node:sqlite`, nol dependensi native C++) — Fallback Otomatis:**
   - Aktif otomatis saat `DATABASE_URL` kosong (`./data/lentera-bumi.sqlite` lokal atau `:memory:` di Vitest).
   - Memastikan juri Top 6 (yang memeriksa kode di luar lingkungan Supabase) tetap dapat menjalankan backend seketika dengan `npm install && npm start` tanpa setup database apa pun.

### C. Simpan Data MAGMA di Supabase sebagai Fallback Gangguan & Batas NDA 7 Hari
**YA — menyimpan cache & snapshot respons MAGMA di Supabase PostgreSQL kita SANGAT DISARANKAN**, dengan 4 pagar aturan ketat:
1. **Wajib & Mendukung `Ketentuan Teknis 3.4` + `8.4`:** Jika server MAGMA lambat, `429`, atau down saat demo/penilaian, backend mengembalikan **HTTP 200 dari cache PostgreSQL dengan `meta.basi: true`** (frontend otomatis menampilkan label `"Data lama"`). HTTP `503 SUMBER_TIDAK_TERSEDIA` hanya dikembalikan bila cache benar-benar kosong.
2. **Pengecualian Keras (`PRD R4`):** Endpoint **`POST /api/cek-lokasi` (dan koordinat GPS warga) DILARANG KERAS disimpan ke tabel `cache_entries`, database, maupun log**. Titik GPS hanya boleh disimpan dalam bentuk terbulatkan **`0,05°`** (~5 km) pada tabel `push_subscriptions`.
3. **Batas Kesegaran (`meta.basi`):** Simpan `fetched_at` dan `source_updated_at` pada setiap cache. Jangan pernah menyajikan data yang melewati TTL tanpa penandaan `meta.basi: true` (`Ketentuan Teknis 8.4`). Khusus `volcano/helicorder` & `volcano/visual`, TTL wajib **maksimal 3 menit** (sesuai `KONTRAK-API.md` v0.2.1).
4. **Kepatuhan NDA 7 Hari (`NDA Pasal 7(1)–(2)`):** Sediakan TTL auto-purge berkala dan perintah **`npm run nda:purge`** (`scripts/nda-purge.ts` + `scripts/nda-purge.sql`) yang menghapus seluruh isi `cache_entries`, `auth_tokens`, dan `worker_state` maksimal 7 hari kalender setelah kompetisi berakhir (kecuali bila sistem dilanjutkan/diambil alih oleh PVMBG berdasarkan *Peraturan 9.1*).

### D. Proteksi Batas `1 Login Sukses / Jam` (Laptop Lokal ↔ Coolify ↔ Supabase)
MAGMA `POST /api/login/stakeholder` membatasi **maksimal 1 login sukses/jam** dan **10 gagal/jam** per `app_id`:
* Karena laptop lokal dan Coolify sama-sama dapat terhubung ke **Supabase Cloud** lewat `DATABASE_URL` (atau menyimpan token terenkripsi via AES-256-GCM di `auth_tokens`), kedua lingkungan berbagi token aktif yang sama secara otomatis!
* Implementasikan `withLoginLock()` berbasis transaksi atomik + fallback `MAGMA_BEARER_TOKEN` opsional di `.env`, serta *circuit-breaker* pada `401` / `403` agar bug konfigurasi tidak membakar kuota 10 gagal/jam.

---

## 3. Stack Teknis & Kepatuhan Lisensi Open Source (`Ketentuan Teknis 10`)

Semua pustaka runtime wajib 100% *open source* berlisensi permisif (tanpa GPL/AGPL, tanpa layanan LLM eksternal, tanpa SDK berbayar):

| Paket | Peran | Lisensi |
| :--- | :--- | :--- |
| `fastify` | Web framework HTTP & *plugin lifecycle* | MIT |
| `@fastify/helmet` | Header keamanan (`CSP`, `nosniff`, `HSTS`, `X-Frame-Options`) | MIT |
| `zod` (`>= 4.6.7`) | Validasi input/env (versi `4.6.7+` menutup kerentanan high GHSA-mrhx-c7xc-m3w5!) | MIT |
| `pg` | Driver PostgreSQL murni untuk Supabase Cloud & self-host (tanpa SDK proprietary Supabase) | MIT |
| `node:sqlite` | Driver SQLite zero-setup lokal/juri (bawaan Node >= 22) | MIT (Node.js) |
| `web-push` | Pengiriman Web Push VAPID tanpa Firebase/FCM proprietary | MPL-2.0 *(tidak dimodifikasi)* |
| `sanitize-html` | Sanitasi HTML berbasis AST (`p, br, ol, ul, li, strong, em`) | MIT |
| `fast-xml-parser` | Parser XML CAP v1.2 & Atom feed (`processEntities: false` anti-XXE) | MIT |
| Dev/Test: `typescript`, `tsx`, `vitest`, `ajv`, `ajv-formats` | Typecheck & validasi ketat terhadap 18 JSON Schema `v0.2.1` | Apache-2.0 / MIT |

---

## 4. Spesifikasi Lengkap Endpoint (`v0.2.1` Terkunci + `v0.3` Disetujui)

### Kelompok A — Kontrak Inti `v0.2.1` (Wajib 100% Lolos 18 JSON Schema `additionalProperties: false`)
Semua endpoint di Kelompok A **tidak boleh menambah atau mengubah 1 field pun** di luar `contracts/v0.2.1/*.schema.json`:

1. **Tahap 1 (Inti Demo):**
   - `GET /api/gunung-api` (query opsional `?minLevel=1..4`; **TANPA `?dekat=`** sesuai v0.2.1; nama tidak cocok tetap dikirim dengan `kode: null`)
   - `GET /api/gunung-api/:kode` (kode huruf besar, tidak ditemukan → `404 TIDAK_DITEMUKAN`; `letusanTerakhir` dari `ven/filter?code=`, `vonaTerakhir` dari `vona/filter?code=`, `laporanTerakhir` dari bulk `volcano/var`, `helicorder` dari Pag-C 0-indexed `volcano/helicorder?volcano_code=&page=0&size=1`, `laporanKhusus` dari `press-release?volcode=`)
   - `GET /api/wilayah/provinsi`, `GET /api/wilayah/kabupaten?provinsi=`, `GET /api/wilayah/kecamatan?kabupaten=` (nama kapital apa adanya dari `/api/v2/area/**`; TTL 24 jam, `basi: false`)
   - `POST /api/cek-lokasi` (`{ lat, lng }` validasi `-11.5..6.5` & `94.5..141.5`, antrean `<= 40 req/detik` ke `public/geohazard/my-location`, **nol log & nol cache**, pisahkan `pemodelan` (`volcano_advisory`) dari `krb`, paksa `tsunami.tahun` menjadi `string`, isi `gunungTerdekat` top-3 + `jarakKm`, dan `rekomendasiHtml` dari VAR gunung KRB)
   - `GET /api/cek-lokasi/kecamatan/:id` (pakai *reverse district index* dari cache area, cocokkan multi-kabupaten `ga_kab_gapi` terpisah koma, dan `gerakanTanahTerbaru` maks. 5 item via `ground-movement/filter?city_id=`)

2. **Tahap 2 (Push Notifikasi & Worker R15):**
   - `GET /api/push/kunci-publik`
   - `POST /api/push/langganan` (validasi ketat host push resmi termasuk `web.push.apple.com`, bulatkan koordinat ke `0,05°` **sebelum simpan**, respons tanpa titik koordinat, upsert via `SHA-256(endpoint)`, header `Location`)
   - `GET /api/push/langganan/:id`, `PATCH /api/push/langganan/:id` (`minProperties: 1`, `uniqueItems: true`, `maxItems: 4`), `DELETE /api/push/langganan/:id` (`204` tanpa body, hapus seketika)
   - **Push Worker Terjadwal** (`src/worker/pushWorker.ts`):
     - Jeda antarpanggilan ke MAGMA minimal **>= 3,5 detik**; auto-slowdown jika pemakaian harian `/api/v2` melewati **4.000/5.000 req/hari** (`PRD Lampiran A`).
     - Memicu **seluruh 4 jenis kabar** (`gunung-api`, `gempa`, **`abu-vulkanik` R15 lewat `public/cap/feed` + `/cap/vona/` + `/cap/ven/` yang 0 kuota setiap 60 detik**, dan **`gerakan-tanah` R15 lewat `ground-movement/latest`**).
     - Payload `PesanPush` wajib lolos `pesan-push.schema.json` (memuat `"MAGMA Indonesia, PVMBG"`, jam terbit, `"Bukan kanal peringatan resmi."`, `tautan` diawali `/`, dan `tag` anti-duplikat), serta langsung menghapus langganan jika push service membalas `404` / `410`.

3. **Tahap 3 (Halaman Lanjutan & Proxy Media):**
   - `GET /api/gempa` (`?halaman=1`, plus dukungan query filter opsional `?cari=&dari=&sampai=` memakai `earthquake-tsunami/filter` dalam WIB)
   - `GET /api/gempa/terbaru` & `GET /api/gempa/:id`
   - `GET /api/gerakan-tanah` (`?halaman=1`, menerima `?kabupaten=` baik berupa **nama** `"SLEMAN"` maupun **ID numerik** `"3404"` sesuai `RISET T3`, plus opsional `?provinsi=&cari=`)
   - `GET /api/gerakan-tanah/:id` (menggabungkan koordinat & wilayah dari cache list + ekstraksi deterministik kerentanan & teks bersih dari HTML `laporan.deskripsi` / `rekomendasi[]`)
   - `GET /api/gambar?u=` (proxy gambar aman; TTL **3 menit** untuk URL helicorder/visual, **10 menit** untuk foto lainnya)

### Kelompok B — Endpoint Aditif `v0.3` yang Disetujui PM/FE
Seluruh endpoint berikut memakai pembungkus standar `{ data, meta }` (`meta.sumber: "MAGMA Indonesia, PVMBG"`), **100% murni data resmi MAGMA** (*nol angka buatan sendiri, nol persentil, nol radius Keefer, nol pecah regex km, nol koordinat di URL*):

1. **`GET /api/gunung-api/:kode/tren-gempa?hari=30`** *(maks. `hari=90`, default `30`)*:
   - `posPengamatan`: daftar stasiun & pembuat laporan dari `volcano/visual`, `volcano/helicorder`, & `var.dibuat_oleh`.
   - `riwayatStatus`: tanggal berlaku dari `status-date` + transisi status tercatat pada periode `var/filter`.
   - `jumlahGuguranPerHari`: array `{ tanggal, guguran, hembusan, vulkanikDangkal, vulkanikDalam, tektonikLokal }` — **murni angka tercatat per hari hasil parsing `gempa.deskripsi[]`, TANPA persentil dan TANPA rata-rata 7 vs 30 hari**.
   - `rekomendasiHtml`: **teks rekomendasi PVMBG apa adanya** (sanitasi `<ol><li>`) + `poligonCapVen`: poligon GeoJSON resmi dari `GET /api/public/cap/ven/:uuid` bila tersedia (`null` jika tidak ada) — **TANPA pecah regex menjadi angka km/arah**.
2. **`GET /api/gunung-api/:kode/kamera`** *(sesuai `RISET-44-ENDPOINT-MAGMA.md` T2)*:
   - Mengembalikan `{ id, stasiun, sensor: "CCTV"|"IRCAM"|"THERMAL", diambil: string|null, gambar: string }[]` dari `volcano/visual?volcano_code=` dengan URL gambar lewat `/api/gambar?u=`.
   - Sediakan juga env flag `INCLUDE_KAMERA_IN_DETAIL=false` (set `true` hanya setelah FE memperbarui schema Zod `GET.gunung-api.kode`).
3. **`GET /api/gunung-api/:kode/laporan?halaman=1`** & **`GET /api/gunung-api/:kode/letusan?halaman=1`**:
   - Riwayat VAR (`var/:code`) dan riwayat letusan (`ven/filter?code=`) yang dinormalkan mulai halaman 1.
4. **`GET /api/kabar-terbaru`**:
   - Ringkasan lintas bencana dari `home/esdm`, `geohazard-dashboard/rektek`, dan `volcano/ven` terbaru.
5. **`GET /api/laporan-khusus`** (`?halaman=1&gunung=&cari=`) & **`GET /api/laporan-khusus/:route`**:
   - Daftar dan isi lengkap `press-release` (`contentHtml` tersanitasi, `lampiran`, `peta`, `gambar` lewat proxy). Wajib di-cache 30 menit karena `press-release/:route` menaikkan *hit counter* MAGMA.
6. **`GET /api/statistik?periode=7`**:
   - Data langsung dari `geohazard-dashboard/statistics?period=` (`var`, `ven`, `vona`).
7. **`GET /api/gunung-api/:kode/mawar-abu`**:
   - Statistik historis VONA (`volcano/vona/filter` 1–2 tahun, di-cache 24 jam per gunung) berupa **tabel/distribusi arah historis tercatat murni di halaman detail gunung**, tanpa label aman/tidak aman dan tanpa dikaitkan ke lokasi warga.
8. **`GET /api/kesehatan`**:
   - Healthcheck internal untuk Coolify & CI (`status`, `mode`, `dbDriver`, `uptimeSeconds`, tanpa membocorkan kredensial/rahasia).

---

## 5. Daftar 15 Normalisasi Quirk MAGMA API v2 (Wajib di `src/magma/`)

| # | Quirk / Sumber | Penanganan Wajib di Backend |
| :-: | :--- | :--- |
| 1 | `ven/latest` & `vona/latest` bersifat nasional | Di detail gunung `/:kode`, wajib pakai `ven/filter?code=` dan `vona/filter?code=` (`RISET T1`). |
| 2 | `volcano/var` `gempa.grafik` selalu `""` | Abaikan; ambil gambar helicorder dari `GET /api/v2/volcano/helicorder?volcano_code=&page=0&size=1`, dan bangun `tren-gempa` dari `gempa.deskripsi[]`. |
| 3 | 3 format paginasi berbeda | Normalisasi `Pag-A` (Laravel 1-indexed), `Pag-B` datar (`var/filter` 1-indexed), dan `Pag-C` 0-indexed (`visual`, `helicorder`). |
| 4 | `ground-movement/:id` tidak punya koordinat & wilayah | Gabungkan metadata `latitude`, `longitude`, `provinsi`, `kabupaten_kota`, `kecamatan`, `kelurahan` dari cache list `ground-movement`. |
| 5 | `ground-movement/:id` `tingkat_kerentanan: []`, `peta: null` | Ekstrak kalimat kerentanan secara deterministik dari HTML `laporan.deskripsi`; jangan pernah mengarang nilai jika tidak tertulis. |
| 6 | Jam `ground-movement/:id` memakai tanda hubung (`12-21-00`) | Normalkan selalu ke `"YYYY-MM-DD HH:MM:SS"` (`Waktu.lokal`) dengan `zona` dari `time_zone` sumber (`RISET T5`). |
| 7 | Tanggal `home/esdm` berformat `d-m-Y` (`07-12-2026`) | Konversi ke `"YYYY-MM-DD"` untuk semua tanggal tanpa jam (`RISET T5`). |
| 8 | Filter `start_date`/`end_date` campuran UTC vs WIB | Gunakan **UTC** untuk `var/filter`, `ven/filter`, `vona/filter`, dan **WIB** untuk `earthquake-tsunami/filter` (`RISET T5`). |
| 9 | `laporanTerakhir.periode` tidak ada di JSON `var` | Turunkan dari akhiran `noticenumber` (`0600`/`1200`/`1800`/`2400`) + zona waktu gunung (`timezone_type: 7=WIB, 8=WITA, 9=WIT`). |
| 10 | `vona` tidak punya field `time_zone` | Konversi `issued_utc` ke zona waktu gunung dalam format persis `"YYYY-MM-DD HH:MM:SS"`. |
| 11 | `press-release/:route`, `ground-movement/:id`, `/latest` menaikkan `hit` | Wajib di-cache minimal 30 menit agar trafik warga tidak menggembungkan counter MAGMA (`RISET T4`). |
| 12 | `volcano/list` 24 jam vs `status-date` 3 menit | Satukan sumber `level` di seluruh endpoint dari 1 snapshot `status-date` ber-TTL **3 menit** agar tidak pernah bentrok antarhalaman (`Tech 8.6`). |
| 13 | Pencocokan nama gunung (`Ili`/`Ile Lewotolok`) & multi-kabupaten | Normalisasi token nama gunung + simpan `kode: null` bila tetap tidak cocok; pecah koma `ga_kab_gapi` untuk gunung lintas kabupaten. |
| 14 | `tsunami.tahun` & wilayah pesisir `null` pada `my-location` | Koersi `tsunami.tahun` ke `string`; aman terhadap `provinsi/kab_kota: null`. |
| 15 | Antrean `my-location` 60 req/s & kuota 5.000/hari | Bungkus `my-location` dengan *semaphore/rate queue* (`<= 40 req/s`, tanpa cache); gunakan bulk `volcano/var` untuk menekan kuota (`RISET T6, T7`). |

---

## 6. Checklist Wajib 15 Kontrol Keamanan (Audit 7%) & NDA

Setiap butir di bawah ini wajib terimplementasi dan teruji otomatis sebelum pengumpulan:

1. **Kill-Switch Anti-Mock Production (`Tech 8.6`):** Saat `NODE_ENV=production`, server **wajib menolak start** jika `MAGMA_MODE !== 'live'` atau kredensial MAGMA/enkripsi/VAPID kosong.
2. **Enkripsi Token & Penguncian `1 Login / Jam` (`Tech 3.2`):** Token Bearer MAGMA dienkripsi AES-256-GCM di PostgreSQL/SQLite; login dilindungi `withLoginLock()` berbasis transaksi atomik (`FOR UPDATE` / lease DB agar aman di Supavisor Pooler) + *circuit-breaker* pada `401`/`403`.
3. **RLS Supabase Wajib Aktif & Tanpa SDK Proprietary (`Tech 7.1, 10.5`):** Koneksi ke Supabase Cloud hanya lewat driver standar `pg` + TLS; `sql/001_init.sql` wajib mengaktifkan `ENABLE ROW LEVEL SECURITY` (tanpa policy publik `anon`/`authenticated`) pada ke-4 tabel agar Data API PostgREST Supabase tertutup rapat.
4. **Scrubbing Kredensial Query-Param Login (`Tech 2.7–2.9`, `NDA Pasal 6(2)`):** Karena `POST /api/login/stakeholder` mengirim `app_id` & `secret_key` via query params, semua logger Fastify, wrapper error HTTP, dan stack trace wajib men-strip query params & header `Authorization`.
5. **Privasi Koordinat & Redaction Log (`PRD R4`):** Path `/api/push/langganan/*` serta field/query `lat`, `lng`, `dekat` di-redact dari semua log; `POST /api/cek-lokasi` tidak menyentuh cache/DB/log.
6. **Anti-Blind-SSRF Web Push (`Tech 7.1`):** Endpoint langganan push wajib `https://`, `length <= 2048`, tanpa kredensial URL, DNS tidak mengarah ke IP privat/loopback/link-local, dan hostname cocok dengan allowlist resmi (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com`, `*.notify.windows.com`).
7. **Hardening Skema Push (`Tech 7.1`):** Enforce `maxLength` (`p256dh/auth <= 200`, `idKecamatan <= 32`), `uniqueItems: true, maxItems: 4` pada `jenis`, `minProperties: 1` pada `PATCH`, CSPRNG UUIDv4, `Cache-Control: no-store`, dan `Referrer-Policy: no-referrer`.
8. **Anti-SSRF & Anti-XSS Proxy Media `/api/gambar?u=` (`Tech 5.1, 7.1`):** Hanya `https:`, exact host allowlist `MAGMA_IMAGE_HOSTS`, blokir IP privat, `redirect: 'error'`, **jangan pernah sertakan Bearer token MAGMA**, verifikasi upstream `Content-Type` hanya `image/{jpeg,png,webp,gif}` (tolak SVG/HTML), batas ukuran `5 MB`, timeout `5 detik`, dan kembalikan header `X-Content-Type-Options: nosniff` + `CSP: default-src 'none'`.
9. **Sanitasi HTML Berbasis AST (`Tech 7.1`):** Gunakan `sanitize-html` dengan daftar putih ketat `['p', 'br', 'ol', 'ul', 'li', 'strong', 'em']` dan `allowedAttributes: {}` (nol atribut).
10. **Parser XML Anti-XXE:** `fast-xml-parser` wajib menonaktifkan pemrosesan entitas eksternal/DTD (`processEntities: false`) saat membaca XML CAP v1.2.
11. **Rate Limit Per IP Terpercaya (`Tech 3.4, 7.1`):** Percayai `X-Forwarded-For` hanya jika koneksi socket datang dari `TRUSTED_PROXY_IPS`; kembalikan `429 TERLALU_SERING` + header `Retry-After`.
12. **Header Keamanan & Tanpa Upload/Admin (`Tech 7.1`):** Pasang `@fastify/helmet`; nol endpoint upload berkas, nol endpoint admin tanpa autentikasi, nol penyimpanan PII.
13. **Repo Private & Perlindungan `.local-aturan/` (`NDA Pasal 4(2)`):** Kedua repo GitHub private, nol secret di git history, `.local-aturan/` ter-gitignore & ter-dockerignore.
14. **Audit Dependensi & SBOM (`Reg. 6.5`, `Tech. 7.2, 10.7`):** `npm audit --omit=dev` **wajib 0 kerentanan High/Critical**; sertakan `docs/SBOM-DAN-LISENSI-BACKEND.md` & `docs/AI-DISCLOSURE-BACKEND.md` untuk digabung ke repo FE.
15. **Pemusnahan Data NDA H+7 (`NDA Pasal 7(1)`):** Skrip `npm run nda:purge` (`scripts/nda-purge.ts` + `scripts/nda-purge.sql`) tersedia dan terdokumentasi di `README.md`, termasuk instruksi hapus *project* Supabase sementara pasca lomba.

---

## 7. Urutan Implementasi & Verifikasi di Session Baru

1. **Fondasi & Konfigurasi:** `package.json`, `tsconfig.json`, `src/config.ts`, `src/types.ts`, `src/security/{redact,html,ssrf,rateLimit}.ts`.
2. **Layer Storage Dual-Driver:** `sql/001_init.sql` (dengan `ENABLE ROW LEVEL SECURITY` di ke-4 tabel), `src/db/{repository,postgres,sqlite,index}.ts` (dengan `withLoginLock` berbasis transaksi atomik kompatibel Supavisor Pooler & TLS).
3. **Klien & Normalizer MAGMA:** `src/magma/{mockUpstream,normalizers,capParser,client}.ts` (mode `mock`, `hybrid`, dan `live`).
4. **Routes & Push Worker:** `src/routes/{volcano,area,location,hazard,media,push,v3}.ts`, `src/worker/pushWorker.ts`, `src/app.ts`, `src/index.ts`.
5. **Deploy & Kepatuhan:** `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `scripts/nda-purge.{ts,sql}`, `docs/SBOM-DAN-LISENSI-BACKEND.md`, `docs/AI-DISCLOSURE-BACKEND.md`, `README.md`.
6. **Gerbang Verifikasi Otomatis (Wajib Semua Hijau):**
   - `npm run typecheck` → exit code `0`.
   - `npm test` (`vitest run`) →
     - Validasi **seluruh 18 schema di `contracts/v0.2.1/*.schema.json`** dengan `Ajv2020` + `ajv-formats` (*catatan: `pesan-push.schema.json` memakai `"format": "starts_with"`, daftarkan custom format `ajv.addFormat('starts_with', () => true)` agar `pattern: "^\\/.*"` tetap tervalidasi penuh!*).
     - Verifikasi `v0.3` (pastikan `tren-gempa` bebas persentil/rata-rata/regex-km).
     - Verifikasi seluruh skenario keamanan (SSRF push & gambar, `web.push.apple.com`, redaksi log kredensial/UUID/GPS, pembulatan `0,05°`, lock `1 login/jam`, stale fallback `meta.basi: true`, dan fail-closed production).
   - `npm audit --omit=dev` → **0 vulnerabilities**.
   - **Smoke Test Live Server (`PORT=4000`):** Jalankan server pada port `4000` dan verifikasi respons nyata dari `/api/kesehatan`, `/api/gunung-api?minLevel=2`, `/api/gunung-api/MER`, `/api/wilayah/provinsi`, `POST /api/cek-lokasi`, `/api/push/kunci-publik`, serta endpoint `v0.3` utama.
