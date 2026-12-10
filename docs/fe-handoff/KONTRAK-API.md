# Kontrak API internal — Lentera Bumi

> Kesepakatan antara **frontend** (halaman dan komponen) dan **backend** (proxy MAGMA, cache, push) di dua repo terpisah.
> Versi 0.2.3, 10 Desember 2026. Perubahan kontrak harus disepakati kedua pihak, lalu dicatat di Riwayat di akhir dokumen.
> Rujukan: dokumen kebutuhan produk internal (R1–R13), MAGMA Open API v2.

## 1. Repo, alur, dan kepemilikan

| Repo | Pemilik | Isi |
| --- | --- | --- |
| `lentera-bumi` | Frontend | Next.js: halaman, komponen, PWA, push sisi klien, `src/kontrak` (skema Zod), `mocks/` |
| Backend (repo terpisah) | Backend | Semua endpoint `/api/*` di dokumen ini, klien MAGMA, PostgreSQL (Supabase), tugas terjadwal, pengiriman web-push |

Alur permintaan:

```
Browser / PWA ──> https://<frontend>/api/...  ──(Next.js rewrites)──> BACKEND_URL/api/...  ──> MAGMA
```

Aturan:
- Frontend hanya memanggil `/api/*` di origin-nya sendiri, dan Next.js meneruskannya ke `BACKEND_URL` (`next.config.ts`). Tidak perlu CORS, dan alamat backend tidak muncul di kode klien. Backend cukup bisa dijangkau dari server frontend.
- Path endpoint di backend sama persis dengan dokumen ini, termasuk awalan `/api`.
- **Kontrak:** sumber kebenaran adalah dokumen ini dan skema Zod di `src/kontrak` repo frontend. Versi yang bisa dipakai bahasa apa pun ada di `docs/kontrak/*.schema.json` (JSON Schema 2020-12, dibuat dengan `npm run kontrak:ekspor`). Backend memvalidasi respons terhadap skema itu, misalnya di tes. Setiap perubahan: ubah dokumen dan skema, ekspor ulang, catat di Riwayat, kabari backend.
- **IP warga:** karena lewat proxy, backend melihat IP server frontend. Untuk rate limit per IP, backend membaca `X-Forwarded-For` dan hanya memercayainya bila permintaan datang dari server frontend. Next.js meneruskan header ini apa adanya tetapi tidak mengisinya sendiri (sudah diuji 10 Des 2026). Karena itu, di depan frontend harus ada reverse proxy HTTPS (mis. Caddy atau nginx) yang **menimpa** `X-Forwarded-For` dengan IP asli warga. Tanpa itu, warga bisa memalsukan header ini untuk menghindari rate limit.
- **Rahasia:** App ID dan Secret Key MAGMA, kunci privat VAPID, dan kredensial basis data (connection string, kunci `anon` dan `service_role` Supabase) hanya ada di backend. Frontend mengambil kunci publik VAPID lewat `GET /api/push/kunci-publik`.
- **Basis data:** PostgreSQL di Supabase Cloud (region Singapura), dipakai **hanya sebagai PostgreSQL**. Backend terhubung lewat connection string dengan driver Postgres standar, bukan `supabase-js`. Auth, Realtime, Storage, Edge Functions, dan Data API (PostgREST) tidak dipakai. Aplikasi harus tetap jalan di Supabase self-host atau PostgreSQL biasa (Ketentuan Teknis angka 10). Frontend tidak pernah terhubung ke basis data.
- **Header keamanan:** header halaman (CSP, Permissions-Policy, dll.) diurus frontend. Header respons API diurus backend.
- **Mode tiruan:** `NEXT_PUBLIC_API_TIRUAN=1` membuat `src/klien/` membaca `mocks/` tanpa memanggil backend. Dimatikan saat demo.

Struktur repo frontend:

```
src/
  app/(situs)/   halaman
  komponen/      komponen UI, termasuk <Atribusi> dan <LabelLevel>
  klien/         pemanggil /api dan saklar data tiruan (satu-satunya tempat fetch)
  kontrak/       skema Zod semua permintaan dan respons
mocks/           data tiruan berbentuk persis kontrak
docs/kontrak/    JSON Schema hasil ekspor, untuk backend
```

## 2. Bentuk umum

### 2.1 Respons berhasil

```ts
type Respons<T> = {
  data: T;
  meta: Meta;
};

type Meta = {
  sumber: "MAGMA Indonesia, PVMBG";   // selalu teks ini, untuk komponen <Atribusi>
  diperbaruiSumber: string | null;    // ISO 8601 + offset, waktu terbit/pembaruan dari MAGMA
  diambil: string;                    // ISO 8601, kapan server kita mengambil dari MAGMA
  basi: boolean;                      // true bila melewati ambang kesegaran (§5); frontend menampilkan "Data lama"
  tautanSumber: string | null;        // halaman MAGMA Indonesia terkait (share.url), untuk "Lihat di MAGMA"
};
```

### 2.2 Respons gagal

```ts
type RespGagal = {
  galat: {
    kode: "MASUKAN_TIDAK_SAH" | "TIDAK_DITEMUKAN" | "TERLALU_SERING" | "SUMBER_TIDAK_TERSEDIA" | "GALAT_SERVER";
    pesan: string;            // teks Indonesia yang aman ditampilkan ke warga
  };
};
```

| HTTP | `kode` | Kapan | Perilaku frontend |
| --- | --- | --- | --- |
| 400 | `MASUKAN_TIDAK_SAH` | Validasi Zod gagal | Pesan di dekat kolom terkait |
| 404 | `TIDAK_DITEMUKAN` | Kode gunung, id gempa, atau id langganan tidak ada | Keadaan kosong |
| 429 | `TERLALU_SERING` | Rate limit per IP di server kita; header `Retry-After` | "Coba lagi dalam N detik" |
| 503 | `SUMBER_TIDAK_TERSEDIA` | MAGMA gagal **dan** tidak ada cache | Keadaan gagal dengan tombol coba lagi |
| 500 | `GALAT_SERVER` | Lainnya | Keadaan gagal umum |

MAGMA gagal tetapi cache ada → **200** dengan `meta.basi = true`, bukan galat.

### 2.3 Tipe dasar

```ts
type Level = {
  angka: 1 | 2 | 3 | 4;
  label: "Normal" | "Waspada" | "Siaga" | "Awas";
  teks: string;                 // persis dari MAGMA, mis. "Level III (Siaga)"
};

type Titik = { lat: number; lng: number };

type Waktu = {
  lokal: string;                // "2026-12-05 12:39:00", persis dari sumber
  zona: "WIB" | "WITA" | "WIT";
  iso: string | null;           // ISO 8601 bila sumber menyediakannya
};
```

Teks dari MAGMA (`rekomendasi`, `deskripsi`) diteruskan apa adanya. Bila sumbernya HTML, backend membersihkannya dengan sanitizer berdaftar putih (`p`, `br`, `ol`, `ul`, `li`, `strong`, `em`) dan mengirimnya di field berakhiran `Html`. Frontend tidak menyuntikkan HTML lain.

## 3. Endpoint

### 3.1 Gunung api

**`GET /api/gunung-api`** → `Respons<GunungApiRingkas[]>`

Sumber: `volcano/list` digabung `volcano/list/status-date` lewat nama (PRD R3).

```ts
type GunungApiRingkas = {
  kode: string;                 // ga_code, mis. "MER"; null bila nama tidak cocok (lihat catatan)
  nama: string;
  kabupaten: string;
  provinsi: string;
  titik: Titik;
  elevasi: number;              // mdpl
  level: Level;
  berlakuSejak: string | null;  // "2026-12-07" dari status-date
  adaVona: boolean;
};
```

Query opsional: `?minLevel=2`. Tidak ada `?dekat=`: koordinat warga tidak boleh lewat query string karena bisa tercatat di log proxy. Frontend mengurutkan berdasarkan jarak di klien memakai `titik`, dan `jarakKm` tidak dikirim di endpoint ini.
Catatan: gunung yang namanya tidak cocok tetap dikirim dengan `kode: null`, dan frontend menampilkannya tanpa tautan detail.

**`GET /api/gunung-api/{kode}`** → `Respons<GunungApiDetail>`

Sumber: VAR terbaru (`volcano/var/{code}`), VEN dan VONA terbaru gunung itu, `press-release?volcode=`.

```ts
type GunungApiDetail = GunungApiRingkas & {
  laporanTerakhir: {
    nomor: string;              // noticenumber
    tanggal: string;            // "2026-12-04"
    periode: string;            // mis. "00:00–24:00 WIB"
    visual: string;
    klimatologi: string;
    gempa: string[];
    rekomendasiHtml: string;    // sudah disanitasi
    foto: string | null;        // lewat proxy gambar §3.6
  };
  letusanTerakhir: null | {
    waktu: Waktu;
    tingkatAktivitas: string;   // teks persis, mis. "Level III (Siaga)"
    visual: string;
    instrumental: string;
    rekomendasi: string;
  };
  vonaTerakhir: null | {
    nomor: string;              // noticenumber
    terbit: Waktu;
    kodeWarnaPenerbangan: "GREEN" | "YELLOW" | "ORANGE" | "RED";  // cu_code; BUKAN level gunung api
    ringkasan: string;          // description
  };
  laporanKhusus: { judul: string; tanggal: string; tautan: string }[];
  helicorder: string | null;    // URL gambar lewat proxy §3.6
};
```

Penting untuk frontend: `kodeWarnaPenerbangan` (VONA) adalah kode penerbangan, terpisah dari `level`. Keduanya tidak boleh ditampilkan dengan gaya yang sama.

### 3.2 Gempa bumi

**`GET /api/gempa?halaman=1`** → `Respons<{ item: Gempa[]; halaman: number; totalHalaman: number }>`
**`GET /api/gempa/terbaru`** → `Respons<Gempa>`
**`GET /api/gempa/{id}`** → `Respons<Gempa>`

Sumber: `earthquake-tsunami`, `/latest`, `/{id}`.

```ts
type Gempa = {
  id: string;
  judul: string;
  waktuKejadian: Waktu;         // local_datetime, selalu WIB
  magnitudo: number;
  kedalamanKm: number;
  titik: Titik;
  lokasi: string;
  kotaTerdekat: string;
  intensitasMmi: string | null; // sering null
  berpotensiTsunami: boolean;
  deskripsiHtml: string;
  rekomendasiHtml: string;
  peta: string | null;          // thumbnail lewat proxy §3.6
};
```

`meta.diperbaruiSumber` diisi waktu kajian bila tersedia. Frontend menampilkan waktu kejadian dan waktu kajian secara terpisah (PRD R7).

### 3.3 Gerakan tanah

**`GET /api/gerakan-tanah?halaman=1&kabupaten=SLEMAN`** → `Respons<{ item: TanggapanGerakanTanah[]; halaman: number; totalHalaman: number }>`
**`GET /api/gerakan-tanah/{id}`** → `Respons<TanggapanGerakanTanah>`

```ts
type TanggapanGerakanTanah = {
  id: string;
  judul: string;
  waktu: Waktu;
  diperbarui: string;           // updated_at
  titik: Titik;
  provinsi: string; kabupaten: string; kecamatan: string; kelurahan: string;
  deskripsi: string;            // ≤ 300 karakter + "…" dari sumber
  kerentanan: string | null;    // tingkat singkat dari sumber, mis. "Menengah hingga Tinggi"; null bila tidak disebut
  rekomendasi: string | null;   // null → frontend menulis "Kajian lapangan berjalan"
  foto: string | null;
};
```

`kerentanan` hanya berisi tingkat kerentanan yang disalin dari sumber: `"Rendah"`, `"Menengah"`, `"Tinggi"`, `"Menengah hingga Tinggi"`, atau bentuk panjang seperti `"Zona kerentanan gerakan tanah tinggi"`. Bila sumber tidak menyebut tingkatnya, kirim `null`; jangan menebak dari teks laporan. Kutipan kondisi daerah, morfologi, atau geologi tidak boleh masuk ke field ini. Frontend menampilkan teks lain sebagai "Belum dinilai".

### 3.4 Wilayah

| Endpoint | Respons |
| --- | --- |
| `GET /api/wilayah/provinsi` | `Respons<{ id: string; nama: string }[]>` |
| `GET /api/wilayah/kabupaten?provinsi={id}` | `Respons<{ id: string; nama: string }[]>` |
| `GET /api/wilayah/kecamatan?kabupaten={id}` | `Respons<{ id: string; nama: string }[]>` |

Tidak ada koordinat (sumber tidak menyediakannya). Nama dikirim apa adanya (huruf kapital), dan frontend yang menampilkannya dalam huruf judul.

### 3.5 Cek Lokasi

**`POST /api/cek-lokasi`** dengan body `{ lat: number, lng: number }` → `Respons<HasilCekTitik>`

Validasi: lintang −11,5 sampai 6,5 dan bujur 94,5 sampai 141,5. Koordinat tidak dicatat di log. Respons ini tidak di-cache.

```ts
type HasilCekTitik = {
  jenis: "titik";
  provinsi: string;
  kabupaten: string;
  krb: null | {
    gunung: GunungApiRingkas | null;   // hasil pencocokan namobj
    tingkat: 1 | 2 | 3;                // indga
    keterangan: string;                // remark
    jarakKePuncakKm: number | null;
  };
  pemodelan: null | {                  // volcano_advisory; BUKAN KRB
    nama: string;
    keterangan: string;                // remark, memuat "survei deliniasi akurat masih berlangsung"
  };
  gerakanTanah: null | { tingkat: string; keterangan: string };  // unsur, keterangan
  gempa: null | { kelas: string; keterangan: string };           // kelas, namobj
  tsunami: null | { tingkat: string; wilayah: string; tahun: string };
  gunungTerdekat: (GunungApiRingkas & { jarakKm: number })[];    // 3 terdekat, untuk lokasi di luar zona
  rekomendasiHtml: string | null;      // dari VAR terbaru gunung KRB
};
```

**`GET /api/cek-lokasi/kecamatan/{id}`** → `Respons<HasilCekWilayah>`

```ts
type HasilCekWilayah = {
  jenis: "wilayah";                    // tingkat kabupaten; frontend wajib menampilkan keterangan + ajakan GPS
  kecamatan: string; kabupaten: string; provinsi: string;
  gunungApi: GunungApiRingkas[];       // di kabupaten/provinsi yang sama
  gerakanTanahTerbaru: TanggapanGerakanTanah[];   // maks. 5, di kabupaten itu
};
```

### 3.6 Proxy gambar

**`GET /api/gambar?u={url}`** → berkas gambar

Hanya untuk URL dengan host MAGMA yang ada di daftar putih (`vsi.esdm.go.id`, `magma.vsi.esdm.go.id`). Cache 10 menit. Dipakai untuk foto VAR, peta gempa, dan helicorder, supaya halaman tidak memanggil host MAGMA langsung dan header CSP tetap ketat.

### 3.7 Push notifikasi

| Endpoint | Body | Respons |
| --- | --- | --- |
| `GET /api/push/kunci-publik` | — | `Respons<{ kunci: string }>` (kunci publik VAPID) |
| `POST /api/push/langganan` | `BuatLangganan` | `Respons<Langganan>` + header `Location` |
| `GET /api/push/langganan/{id}` | — | `Respons<Langganan>` |
| `PATCH /api/push/langganan/{id}` | `{ jenis?: JenisKabar[]; lokasi?: LokasiLangganan }` | `Respons<Langganan>` |
| `DELETE /api/push/langganan/{id}` | — | `204`, data langsung dihapus |

```ts
type JenisKabar = "gunung-api" | "gempa" | "abu-vulkanik" | "gerakan-tanah";

type LokasiLangganan =
  | { jenis: "titik"; lat: number; lng: number }        // server membulatkan ke 0,05° sebelum menyimpan
  | { jenis: "kecamatan"; idKecamatan: string };

type BuatLangganan = {
  langgananPush: { endpoint: string; keys: { p256dh: string; auth: string } };  // PushSubscription.toJSON()
  lokasi: LokasiLangganan;
  jenis: JenisKabar[];
};

type Langganan = {
  id: string;                   // UUID acak; frontend menyimpannya di localStorage sebagai kunci akses
  wilayah: string;              // "Kec. Cangkringan, Kab. Sleman"
  ringkasanZona: string | null; // "KRB II Merapi · kerentanan gerakan tanah menengah"
  jenis: JenisKabar[];
  menerimaGempa: boolean;       // false untuk langganan jenis kecamatan (PRD R11)
  dibuat: string;
  kabarTerakhir: null | { judul: string; waktu: string };
};
```

Respons tidak pernah memuat titik, baik yang tepat maupun yang dibulatkan.

**Isi pesan push** (dikirim backend, dibaca service worker frontend):

```ts
type PesanPush = {
  judul: string;                // "Merapi naik ke Level III (Siaga)"
  isi: string;                  // wajib memuat sumber, jam terbit, dan "Bukan kanal peringatan resmi."
  tautan: string;               // path internal, mis. "/gunung-api/MER"
  tag: string;                  // untuk mencegah notifikasi ganda, mis. "level-MER-3"
  waktuSumber: string;          // ISO
};
```

## 4. Hal yang diurus frontend (tidak dikirim backend)

- Teks penjelasan warga ("Apa artinya", langkah siaga). Teks ini statis dan bukan data MAGMA.
- Kalimat judul Cek Lokasi, dibentuk dari template berdasarkan `HasilCekTitik`.
- Label "Data lama · [jam]" dari `meta.basi` dan `meta.diperbaruiSumber`.
- Cache offline di service worker: data `/api/*` memakai strategi network-first, lalu cache cadangan.

## 5. Ambang kesegaran (`meta.basi`)

| Data | Ditandai basi bila `diambil` lebih lama dari |
| --- | --- |
| Level gunung api, gempa terbaru | 15 menit |
| Detail gunung api, VEN, VONA | 1 jam |
| Gambar helicorder (cache server) | 3 menit; dokumentasi MAGMA melarang cache lebih dari beberapa menit |
| Gerakan tanah | 6 jam |
| Wilayah | Tidak pernah basi |

Service worker juga menilai kesegaran di sisi klien saat offline, memakai `meta.diambil` yang tersimpan.

## 6. Urutan kerja yang disarankan

1. **Bersama, hari ini:** baca dokumen ini dan `docs/kontrak/*.schema.json`, sepakati perubahan bila ada.
2. **Frontend:** bangun halaman di atas `mocks/` dengan `NEXT_PUBLIC_API_TIRUAN=1`.
3. **Backend:** implementasikan endpoint satu per satu dan uji responsnya terhadap JSON Schema.
4. **Penyatuan:** jalankan backend, isi `BACKEND_URL`, lalu matikan mode tiruan.

## Riwayat

| Versi | Tanggal | Perubahan |
| --- | --- | --- |
| 0.1 | 10 Des 2026 | Draf pertama |
| 0.2 | 10 Des 2026 | Backend dipindah ke repo terpisah dengan PostgreSQL lokal. Frontend meneruskan `/api/*` lewat Next.js rewrites. Ekspor JSON Schema untuk backend. |
| 0.2.1 | 10 Des 2026 | Hasil diskusi dengan backend: `?dekat=` dihapus (jarak dihitung di klien), cache helicorder maks. 3 menit. JSON Schema tidak berubah. |
| 0.2.2 | 10 Des 2026 | Basis data memakai PostgreSQL di Supabase, hanya sebagai PostgreSQL. Endpoint dan JSON Schema tidak berubah. |
| 0.2.3 | 10 Des 2026 | Hasil uji dengan data asli: `kerentanan` gerakan tanah ditegaskan berisi tingkat singkat dari sumber atau `null`, bukan kutipan laporan. Bentuk field dan JSON Schema tidak berubah. |
