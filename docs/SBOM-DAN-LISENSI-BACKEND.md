# SBOM & Lisensi Komponen Perangkat Lunak — Backend Lentera Bumi

> Disusun untuk memenuhi **Peraturan 6.5 & 9.6** serta **Ketentuan Teknis 10.1–10.7** MAGMA API Hackathon 2026 (PVMBG — Badan Geologi — Kementerian ESDM).  
> Dokumen ini siap digabungkan ke `docs/ATRIBUSI-DAN-LISENSI.md` di repositori Frontend.

## 1. Ringkasan Kepatuhan Open Source

- **100% komponen runtime berbasis Open Source** dengan lisensi permisif/lemah yang jelas (`MIT`, `MPL-2.0` tidak dimodifikasi, `PostgreSQL License`).
- **Nol SDK proprietary** (koneksi ke PostgreSQL / Supabase Cloud murni memakai protokol PostgreSQL standar melalui driver `pg` MIT, dengan `docker-compose.yml` `postgres:16-alpine` sebagai *open-source drop-in replacement*).
- **Nol lisensi GPL/AGPL**, **nol layanan LLM eksternal**, dan **nol Firebase/FCM SDK proprietary**.
- **Hasil pemindaian dependensi (`npm audit` & `npm audit --omit=dev`):** **0 kerentanan** (`0 low, 0 moderate, 0 high, 0 critical`) baik pada dependensi produksi maupun pengembangan.
- **Verifikasi 177 paket produksi (langsung + transitif):** 100% berlisensi open source permisif/lemah (`MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `ISC`, `Zlib`, `BlueOak-1.0.0`, `MPL-2.0`; paket transitif lama `exif-parser@0.1.12` milik `jimp` tidak mencantumkan field `license` di `package.json` namun berkas `LICENSE.md`-nya eksplisit **MIT License**).

---

## 2. Runtime & Infrastruktur

| Komponen | Versi | Sumber | Lisensi | Peran |
| :--- | :--- | :--- | :--- | :--- |
| Node.js (incl. `node:sqlite`) | `>= 22.13.0` (Docker: `24-alpine`, uji lokal: `26.13.1`) | https://nodejs.org | MIT | Runtime JavaScript & fallback SQLite bawaan tanpa addon C++ |
| PostgreSQL | `17.12` (Supabase Cloud Singapura, murni protokol Postgres via `pg`) / `16-alpine` (Docker self-host) | https://www.postgresql.org | PostgreSQL License | Penyimpanan cache, token terenkripsi, langganan push, & worker state |
| Caddy (templat reverse proxy) | `2.x` | https://caddyserver.com | Apache-2.0 | Terminasi HTTPS & penimpaan header `X-Forwarded-For` |

---

## 3. Dependensi Produksi (`dependencies`)

| Nama Paket | Versi Terpasang | Sumber | Lisensi | Peran |
| :--- | :--- | :--- | :--- | :--- |
| `fastify` | `5.12.9` | https://fastify.dev/ | MIT | Web framework HTTP, plugin lifecycle, & logging terstruktur |
| `@fastify/helmet` | `13.2.1` | https://github.com/fastify/fastify-helmet | MIT | Header keamanan HTTP (`CSP`, `X-Content-Type-Options`, `Referrer-Policy`, `HSTS`) |
| `zod` | `4.6.7` | https://zod.dev | MIT | Validasi ketat masukan query/body/env (`>= 4.6.7` menutup GHSA-mrhx-c7xc-m3w5) |
| `pg` | `8.23.1` | https://github.com/brianc/node-postgres | MIT | Driver PostgreSQL murni (kompatibel Supabase Supavisor TLS & Postgres self-host) |
| `web-push` | `3.6.7` | https://github.com/web-push-libs/web-push | MPL-2.0 *(tidak dimodifikasi)* | Pengiriman Web Push VAPID standar browser |
| `sanitize-html` | `2.18.2` | https://github.com/apostrophecms/sanitize-html | MIT | Sanitasi HTML berbasis AST dengan daftar putih ketat (`p, br, ol, ul, li, strong, em` untuk VAR/gempa; + `h2–h4, table/thead/tbody/tr/th/td` tanpa atribut/skema untuk detail laporan khusus) |
| `jimp` | `2.3.0` | https://jimp-dev.github.io/jimp/ | MIT | Kompresi & resize pure-JS gambar raster besar (`> 250 KB`, mis. peta gempa) ke JPEG maks. lebar `1200 px` di proxy `/api/gambar` (nol dependensi native) |
| `fast-xml-parser` | `5.12.1` | https://github.com/NaturalIntelligence/fast-xml-parser | MIT | Parser XML CAP v1.2 & Atom feed dengan `processEntities: false` (anti-XXE) |

---

## 4. Dependensi Pengembangan & Pengujian (`devDependencies`)

| Nama Paket | Versi Terpasang | Sumber | Lisensi | Peran |
| :--- | :--- | :--- | :--- | :--- |
| `typescript` | `5.9.3` | https://www.typescriptlang.org/ | Apache-2.0 | Kompilasi & pengecekan tipe statis |
| `tsx` | `4.23.16` | https://tsx.hirok.io | MIT | Eksekusi skrip TypeScript lokal (`dev` & `nda:purge`) |
| `vitest` | `5.1.2` | https://vitest.dev/ | MIT | Framework uji unit, kontrak, keamanan, & push worker |
| `ajv` | `8.20.0` | https://ajv.js.org | MIT | Validasi ketat 18 JSON Schema 2020-12 (`contracts/v0.2.1/`) |
| `ajv-formats` | `3.0.1` | https://github.com/ajv-validator/ajv-formats | MIT | Validasi format `uri` & `uuid` pada skema kontrak |
| `@types/node` | `22.20.8` | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | Definisi tipe Node.js |
| `@types/pg` | `8.23.1` | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | Definisi tipe `pg` |
| `@types/sanitize-html` | `2.16.2` | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | Definisi tipe `sanitize-html` |
| `@types/web-push` | `3.6.4` | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | Definisi tipe `web-push` |

---

## 5. Sumber Data Resmi & Layanan Terbuka Pendukung

- **MAGMA Indonesia — Pusat Vulkanologi dan Mitigasi Bencana Geologi (PVMBG), Badan Geologi, Kementerian ESDM** (`https://magma.esdm.go.id`, API `https://vsi.esdm.go.id/data`, termasuk WMS publik `pmbgi:*` dan CAP v1.2 XML).
  - Seluruh tampilan data menyertakan atribusi literal `"MAGMA Indonesia, PVMBG"`, waktu pembaruan sumber, penanda `meta.basi`, serta keterangan bahwa Lentera Bumi **bukan kanal peringatan resmi PVMBG**.
- **OpenStreetMap, Nominatim, Photon & Overpass API** (`https://www.openstreetmap.org`, `https://nominatim.openstreetmap.org`, `https://photon.komoot.io`, `https://overpass-api.de`, data **ODbL-1.0**; Nominatim & Photon dapat di-self-host lewat `NOMINATIM_BASE_URL` / `PHOTON_BASE_URL`, Overpass bersifat cadangan opsional lewat `OVERPASS_BASE_URL`) — dipakai untuk menemukan ruang terbuka dan fasilitas umum bernama kandidat titik kumpul di luar zona bahaya.
- **OSRM — Open Source Routing Machine** (`https://project-osrm.org` & FOSSGIS OSM foot instance `https://routing.openstreetmap.de/routed-foot`, lisensi **BSD-2-Clause**, dapat di-self-host sendiri oleh PVMBG lewat variabel lingkungan `OSRM_BASE_URL` & `OSRM_FOOT_BASE_URL`, dengan fallback otomatis `garis-kompas` tanpa dependensi eksternal) — dipakai pada `POST /api/evakuasi/titik-aman` untuk menghitung rute kendaraan dan jalan kaki menjauhi zona bahaya tercatat PVMBG.
- **Direktori Kontak Darurat BPBD Resmi & BNPB** — data kontak publik resmi pemerintah daerah (`.go.id`) dan nomor darurat nasional (`112`, `117`, `115`, `119`) untuk endpoint `GET /api/darurat/kontak`.
- **Data Terbuka BMKG — Badan Meteorologi, Klimatologi, dan Geofisika** (`https://data.bmkg.go.id`, `https://www.bmkg.go.id/alerts/nowcast/id`, `https://www.bmkg.go.id/publik/gempa`):
  - **Lisensi / Ketentuan:** Data terbuka resmi Pemerintah RI (feed Nowcast CAP mencantumkan `<copyright>public domain</copyright>` dan ketentuan Data Terbuka BMKG gratis, noneksklusif, tanpa API key; batas akses publik **60 permintaan/menit/IP**).
  - **Kewajiban yang dipenuhi:** Atribusi terpisah mutlak (`meta.sumber = "BMKG"`, tidak pernah dicampur dengan `"MAGMA Indonesia, PVMBG"`), teks disajikan apa adanya tanpa mengubah makna/prediksi buatan, `tautan` dibatasi khusus `https://*.bmkg.go.id`, dan cache server 2–5 menit untuk menjaga stabilitas layanan BMKG.
