# Kontrak API internal — Lentera Bumi

> Kesepakatan antara **frontend** (halaman dan komponen) dan **backend** (proxy MAGMA, cache, push) di dua repo terpisah.
> Versi 0.3, 11 Desember 2026. Perubahan kontrak harus disepakati kedua pihak, lalu dicatat di Riwayat di akhir dokumen.
> Rujukan: dokumen kebutuhan produk internal (R1–R13), MAGMA Open API v2.

## 1. Repo, alur, dan kepemilikan

| Repo | Pemilik | Isi |
| --- | --- | --- |
| `lentera-bumi` | Frontend | Next.js: halaman, komponen, PWA, push sisi klien, `src/kontrak` (skema Zod), `mocks/` |
| Backend (repo terpisah) | Backend | Semua endpoint `/api/*` di dokumen ini, klien MAGMA, PostgreSQL (Supabase), tugas terjadwal, pengiriman web-push |

Alur permintaan:

```
Browser / PWA ──> https://<frontend>/api/...  ──(proxy Next.js)──> BACKEND_URL/api/...  ──> MAGMA
```

Aturan:
- Frontend hanya memanggil `/api/*` di origin-nya sendiri, dan proxy di server Next.js meneruskannya ke `BACKEND_URL` (`src/app/api/[...path]/route.ts`) dengan header `X-Internal-Proxy-Secret` dan `X-Client-IP`. Tidak perlu CORS, dan alamat backend tidak muncul di kode klien. Backend cukup bisa dijangkau dari server frontend.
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

Teks dari MAGMA (`rekomendasi`, `deskripsi`) diteruskan apa adanya. Bila sumbernya HTML, backend membersihkannya dengan sanitizer berdaftar putih (`p`, `br`, `ol`, `ul`, `li`, `strong`, `em`; khusus `contentHtml` pada detail laporan khusus juga mengizinkan `h2`, `h3`, `h4`, `table`, `thead`, `tbody`, `tr`, `th`, `td` tanpa atribut maupun skema URL) dan mengirimnya di field berakhiran `Html`. Frontend tidak menyuntikkan HTML lain.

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

**`GET /api/gunung-api/{kode}/tren-gempa?hari=30`** → `Respons<TrenGempa>` (v0.3)

Sumber: laporan harian (VAR) gunung itu selama `hari` terakhir. `hari` 1–90, default 30; di luar itu `400 MASUKAN_TIDAK_SAH`.

```ts
type JumlahHarian = {
  tanggal: string;              // "2026-12-07"
  guguran: number;              // bilangan bulat ≥ 0
  hembusan: number;
  vulkanikDangkal: number;
  vulkanikDalam: number;
  tektonikLokal: number;
};

type TrenGempa = {
  kode: string;
  nama: string;
  hari: number;
  posPengamatan: { stasiun: string[]; pelapor: string[] };
  riwayatStatus: {
    berlakuSejak: string | null;
    statusSaatIni: Level;
    transisi: { tanggal: string; level: Level }[];   // urut dari yang terlama
  };
  jumlahGuguranPerHari: JumlahHarian[];               // urut dari yang terlama; boleh kosong
  rekomendasiHtml: string | null;                     // sudah disanitasi
  poligonCapVen: null | { type: "Polygon"; coordinates: number[][][] };  // GeoJSON CAP VEN
};
```

Angka per hari adalah **jumlah kejadian tercatat**, bukan tingkat bahaya. Frontend menampilkannya apa adanya tanpa tren, rata-rata, atau prakiraan. Nama `pelapor` tidak ditampilkan.

**`GET /api/gunung-api/{kode}/kamera`** → `Respons<Kamera[]>` (v0.3)

```ts
type Kamera = {
  id: string;                   // mis. "SMR:GLD1:CCTV:0"
  stasiun: string;              // mis. "GLD1"
  sensor: string;               // "CCTV" | "IRCAM" | "THERMAL"
  diambil: string;              // ISO 8601
  gambar: string;               // lewat proxy gambar §3.6
};
```

Gunung tanpa kamera membalas `data: []`. Frontend tidak menampilkan bagian kamera bila daftarnya kosong. Kode gunung tak dikenal → `404 TIDAK_DITEMUKAN`.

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

### 3.8 Statistik dan mawar abu (v0.3)

**`GET /api/statistik?periode=7`** → `Respons<Statistik>` (periode 1–365 hari, cache 1 jam)

**`GET /api/gunung-api/{kode}/mawar-abu`** → `Respons<MawarAbu>` (VONA satu tahun terakhir, cache 24 jam)

```ts
type Statistik = { periodeHari: number; var: number; ven: number; vona: number };

type MawarAbu = {
  kode: string; nama: string;
  periodeMulai: string; periodeSelesai: string;   // "2025-12-11", UTC
  totalVona: number;
  distribusiArah: { arah: string; jumlah: number }[];   // 8 mata angin atau "Tidak Tercatat"
  distribusiWarna: { warna: "GREEN" | "YELLOW" | "ORANGE" | "RED"; jumlah: number }[];
};
```

Mawar abu adalah catatan sejarah. Frontend menyebutnya "arah sebaran abu tercatat", tidak pernah sebagai prakiraan arah abu berikutnya.

### 3.9 Peta zona resmi PVMBG (v0.4)

**`GET /api/peta/layer`** → `Respons<DaftarLayerWms>`

Tujuh lapisan WMS resmi di workspace `pmbgi` (dikonfirmasi panitia, 11 Des 2026): `KRB_GA_2023_KSP`, `ga_rek`, `zkgt_indonesia`, `krb_gempa_bumi_indonesia`, `krb_tsunami_indonesia`, `peta_potensi_tsunami_indonesia`, dan `prakiraan_{tahun}_{bulan}` (bulan tanpa nol di depan).

```ts
type InfoLayerWms = {
  id: "krb-gunung-api" | "rekomendasi-gunung-api" | "zkgt" | "krb-gempa" | "krb-tsunami" | "potensi-tsunami" | "prakiraan-gerakan-tanah";
  namaLayer: string;          // "pmbgi:..." persis nama GeoServer
  judul: string;
  kategori: "gunung-api" | "gerakan-tanah" | "gempa" | "tsunami";
  ringkasan: string;          // satu kalimat bahasa warga
  wmsUrlPublik: "https://vsi.esdm.go.id/data/api/public/geohazard/map-layer/wms";
  wmsUrlProxy: "/api/peta/wms";
  legendaUrl: string;         // "/api/peta/wms?request=GetLegendGraphic&layer=pmbgi:..."
  defaultAktif: boolean;
};

type DaftarLayerWms = {
  versiWms: "1.1.1"; srs: "EPSG:3857";
  modeDisarankan: "direct-leaflet-getmap";
  layer: InfoLayerWms[];
};
```

**`GET /api/peta/wms?request=GetLegendGraphic&layer=pmbgi:...`** → `image/png`, cache 24 jam di backend. Backend menolak `GetCapabilities`, layer tanpa workspace, dan layer di luar tujuh lapisan di atas.

Cara frontend memakainya:

- **Ubin `GetMap` diambil langsung oleh Leaflet dari `wmsUrlPublik`** (disetujui panitia), supaya beban ubin tersebar ke IP warga dan IP server tidak berisiko diblokir CSIRT ESDM. Host itu hanya ditambahkan ke `img-src` CSP; `connect-src` tetap `'self'`.
- Opsi hemat permintaan: `updateWhenIdle: true`, `updateWhenZooming: false`, `keepBuffer: 1`, `tiled: true`, `minZoom: 6`.
- Bila `GET /api/peta/layer` gagal, frontend memakai daftar yang sama di `src/klien/lapisan-wms.ts`. Bila ubin prakiraan bulan berjalan terus gagal, frontend mundur satu bulan dan menyebutnya.
- **Inspeksi titik memakai `POST /api/cek-lokasi`, bukan `GetFeatureInfo`.** `GetFeatureInfo` membawa koordinat di query string, sedangkan koordinat titik peta tidak boleh masuk URL (PRD R4).

### 3.10 Jalur ke titik aman (v0.4)

**`POST /api/evakuasi/titik-aman`** → `Respons<HasilTitikAman>`

Koordinat hanya di body. Backend menjawab dengan `Cache-Control: no-store` dan tidak menyimpan, mencatat, atau meng-cache koordinat, sama seperti `POST /api/cek-lokasi`. Fitur ini disetujui panitia sebagai data baru yang tidak mengubah makna zona bahaya; isinya bukan prakiraan.

```ts
type PermintaanTitikAman = { lat: number; lng: number; mode?: "kendaraan" | "jalan-kaki" };  // default "kendaraan"

type TitikAmanKandidat = {
  nama: string;
  jenis: "lapangan" | "balai-desa" | "sekolah" | "fasilitas-kesehatan" | "tempat-ibadah" | "titik-luar-zona";
  titik: { lat: number; lng: number };
  jarakGarisLurusKm: number;
  arahKompas: string;              // "Tenggara"
  derajatKompas: number;           // 0..359 dari utara
  terverifikasiAmanMagma: boolean; // tujuan sudah dicek ulang ke my-location MAGMA
  ringkasanZonaTujuan: string;
};

type RuteEvakuasi = {
  sumberRouting: "OSRM (OpenStreetMap)" | "garis-kompas";
  mode: "kendaraan" | "jalan-kaki";
  jarakKm: number;
  estimasiMenit: number | null;
  geometri: [number, number][];    // [lng, lat]
};

type HasilTitikAman = {
  asalDalamZonaBahaya: boolean;
  bahayaAsal: string[];            // salinan status resmi di titik asal
  arahAbuAktif: null | { gunung: string; arah: string; kodeWarnaPenerbangan: "GREEN" | "YELLOW" | "ORANGE" | "RED"; terbit: string };
  sektorAman: { arahUtama: string; derajat: number; alasan: string };
  tujuanUtama: TitikAmanKandidat;
  ruteUtama: RuteEvakuasi;
  alternatif: TitikAmanKandidat[]; // maks. 2
  peringatan: string;              // wajib ditampilkan: bukan jalur evakuasi resmi BPBD/BNPB
};
```

Frontend menampilkan `peringatan` apa adanya, sumber rute (OSRM dan data jalan OpenStreetMap, ODbL), dan atribusi MAGMA. Kartu Siaga Keluarga yang dibuat dari hasil ini tidak memuat koordinat.

### 3.11 Kontak darurat BPBD per kabupaten/provinsi (v0.4.1)

**`GET /api/darurat/kontak`** → `Respons<KontakDaruratData>` (cache 24 jam, 0 koordinat, 0 kuota MAGMA)

Parameter query opsional:
- `kodeKabupaten` — kode wilayah 4 digit kabupaten atau 6 digit kecamatan sesuai `/api/wilayah/kabupaten` MAGMA (mis. `3404` atau `340409` untuk Sleman)
- `kabupaten` — nama kabupaten/kota dari `POST /api/cek-lokasi` (mis. `SLEMAN`, `KABUPATEN FLORES TIMUR`)
- `provinsi` — nama provinsi untuk cadangan BPBD Provinsi bila kabupaten belum terdaftar

```ts
type KontakLembaga = {
  nama: string;
  tingkat: "kabupaten" | "provinsi" | "nasional";
  telepon: string | null;       // mis. "0821-2510-1212" atau "(0293) 789999"
  teleponTel: string | null;    // siap href="tel:...", mis. "+6282125101212"
  whatsapp: string | null;      // nomor WhatsApp resmi bila tersedia
  whatsappWa: string | null;    // digit siap https://wa.me/62...
  situsResmi: string | null;    // portal .go.id resmi
  catatan: string;
};

type KontakDaruratData = {
  wilayahDicari: {
    kodeKabupaten: string | null;
    kabupaten: string | null;
    provinsi: string | null;
  };
  bpbdKabupaten: KontakLembaga | null;
  bpbdProvinsi: KontakLembaga | null;
  daruratNasional: KontakLembaga[]; // 112, 117 (BNPB), 115 (Basarnas), 119 (Kemenkes)
  sumberDirektori: string;
};
```

Hanya nomor resmi yang diverifikasi dari situs `.go.id` / BNPB yang disertakan; bila kabupaten belum ada di direktori, `bpbdKabupaten` bernilai `null` dan frontend menampilkan `bpbdProvinsi` (jika ada) beserta `daruratNasional`.

### 3.12 Data Terbuka BMKG & Open Atom 1.0 Feed (v0.5)

Seluruh endpoint BMKG ditempatkan di namespace `/api/bmkg/*` (tidak di `/api/gempa/*` agar tidak bentrok dengan `/api/gempa/:id`), tanpa koordinat warga, tanpa ringkasan/skor buatan, dan **selalu** memakai `meta.sumber = "BMKG"` (terpisah mutlak dari `"MAGMA Indonesia, PVMBG"`). Seluruh `tautan` divalidasi ketat `https://*.bmkg.go.id`.

* **`GET /api/bmkg/peringatan-cuaca?kabupaten=&provinsi=`** → `ResponsBmkg<PeringatanCuacaBmkgData>` (cache 5 menit)
  * Sumber: Peringatan Dini Cuaca Ekstrem CAP v1.2 BMKG (`https://www.bmkg.go.id/alerts/nowcast/id`).
  * Bila tidak ada peringatan aktif untuk wilayah tersebut, mengembalikan `200 OK` dengan `peringatan: []`.
* **`GET /api/bmkg/peringatan-cuaca/peta` (`?provinsi=` opsional)** → `ResponsBmkg<PetaPeringatanCuacaBmkgData>` (cache 5 menit, v0.6.0)
  * Mengekstrak poligon resmi `<area><polygon>` dari CAP v1.2 BMKG menjadi GeoJSON `Polygon` (`coordinates: [lng, lat][][]`, maks. 25 poligon/peringatan & maks. 64 titik/ring, ring otomatis tertutup) untuk overlay lapisan hujan di Peta Risiko.
  * Mengembalikan `{ totalAktif: number, peringatan: Array<PeringatanCuacaItem & { poligon: GeoJsonPolygon[] }> }` dengan `meta.sumber = "BMKG"` (terpisah mutlak dari PVMBG).
* **`GET /api/bmkg/gempa-terkini`** → `ResponsBmkg<GempaTerkiniBmkgData>` (cache 2 menit)
  * Sumber: Data Terbuka Gempabumi BMKG TEWS (`https://www.bmkg.go.id/publik/gempa`).
  * Field: `{ waktu, magnitudo, kedalamanKm, wilayah, potensi, dirasakan: string | null, tautan: string | null }`.
* **`GET /api/feed/kabar.xml`** → `application/atom+xml; charset=utf-8` (`Cache-Control: public, max-age=300`)
  * Feed Atom 1.0 standar (maks. 30 entri terbaru) gabungan status gunung api aktif di atas Normal dan laporan khusus PVMBG; setiap `<summary>` diakhiri `"Sumber: MAGMA Indonesia, PVMBG. Bukan kanal peringatan resmi."`.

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
| 0.3 | 11 Des 2026 | Frontend mulai memakai dua endpoint tambahan backend: `GET /api/gunung-api/{kode}/tren-gempa` dan `GET /api/gunung-api/{kode}/kamera`. Dua JSON Schema baru. Endpoint v0.2 tidak berubah. |
| 0.3.1 | 11 Des 2026 | Frontend memakai `GET /api/kabar-terbaru` (hanya `letusanTerbaru`), `GET /api/laporan-khusus` dan `GET /api/laporan-khusus/{route}` untuk Kabar bencana. Tiga JSON Schema baru; endpoint lain tidak berubah. |
| 0.4 | 11 Des 2026 | Frontend memakai `GET /api/statistik` dan `GET /api/gunung-api/{kode}/mawar-abu` (v0.3, §3.8). Tiga endpoint baru: `GET /api/peta/layer`, `GET /api/peta/wms` (legenda), dan `POST /api/evakuasi/titik-aman` (§3.9–3.10). Lima JSON Schema baru. Endpoint lain tidak berubah. |
| 0.4.1 | 12 Des 2026 | Mendukung Siaga Rumah: peningkatan pencarian tempat umum bernama `POST /api/evakuasi/titik-aman` lewat Photon (Apache-2.0) + Overpass fallback dan verifikasi ketat semua kandidat ke MAGMA; penambahan endpoint aditif `GET /api/darurat/kontak` (nomor BPBD kabupaten/provinsi terverifikasi `.go.id`); pembaruan teks push level gunung ke nama mode Siaga Rumah dengan tautan `/rumah`. |
| 0.5 | 12 Des 2026 | Opsi 3: tambah `GET /api/bmkg/peringatan-cuaca` (CAP v1.2 BMKG), `GET /api/bmkg/gempa-terkini` (TEWS BMKG) dengan atribusi terpisah `meta.sumber = "BMKG"`, dan `GET /api/feed/kabar.xml` (Atom 1.0, 30 entri terbaru PVMBG). |
| 0.5.1 | 13 Des 2026 | Audit & hardening: pemisahan Kota vs Kabupaten di `/api/darurat/kontak`, pencegahan tautan `/api/v2/` pada `meta.tautanSumber`, `kamera.diambil` non-null, perbaikan pemulihan `MAGMA_BEARER_TOKEN`, antrean serial Nominatim, dan upgrade `vitest` 5.1.2 (0 CVE pada `npm audit` maupun `--omit=dev`). |
| 0.6.0 | 13 Des 2026 | Multi-rumah Web Push (melepas `UNIQUE(endpoint_hash)` dengan migrasi idempoten hingga maks. 3 lokasi pantauan per perangkat + pembersihan massal `404/410 Gone`) dan penambahan endpoint aditif `GET /api/bmkg/peringatan-cuaca/peta` berisi poligon GeoJSON resmi `<area><polygon>` CAP v1.2 BMKG. |
| 0.6.1 | 13 Des 2026 | Perbaikan audit live kompatibel-mundur: `routerOptions.maxParamLength: 256` + `frameworkErrors` `RespGagal` & slug `/api/laporan-khusus/:route` hingga 200 karakter; `OSRM_FOOT_BASE_URL` (FOSSGIS foot, BSD-2-Clause) + guard kecepatan jalan kaki `> 2,2 m/s -> estimasiMenit: null`; `riwayatStatus.transisi: []` saat level konstan + paginasi berbatas `tren-gempa` (maks. 4 hal) & `mawar-abu` (maks. 5 hal); `sanitizePressReleaseHtml` (`h2–h4`, `table` tanpa atribut/skrip) khusus detail laporan khusus; deduplikasi prefiks `bahayaAsal` & verifikasi HEAD foto pada `/api/gunung-api/:kode/laporan`. |
