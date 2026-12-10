# Serah terima ke backend — Lentera Bumi

> Untuk: tim backend (repo terpisah, PostgreSQL lokal).
> Dari: frontend, 10 Desember 2026. Keadaan frontend: branch `main` repo `lentera-bumi`.
> Masa pengembangan 10–13 Desember, pengumpulan sebelum 14 Desember 2026.

Frontend sudah jalan penuh di atas data tiruan. Halaman Beranda, Cek Lokasi, Pantau lokasi, dan detail gunung api sudah memanggil `/api/*` sesuai kontrak. Yang belum ada adalah backend yang benar-benar mengambil data dari MAGMA. Tanpa itu aplikasi belum memenuhi syarat wajib lomba ("wajib memanfaatkan API MAGMA"), jadi backend adalah jalur kritis.

Dokumen ini tidak mengulang kontrak. Bentuk setiap endpoint ada di **`docs/KONTRAK-API.md`**. Dokumen ini menjelaskan urutan kerja, hal yang mudah salah, dan cara menguji bersama frontend.

## 1. Bahan di repo frontend

| Berkas | Gunanya untuk backend |
| --- | --- |
| `docs/KONTRAK-API.md` | Sumber kebenaran: path, query, body, bentuk respons, kode galat, ambang `basi` |
| `docs/kontrak/*.schema.json` | 18 JSON Schema (draft 2020-12), bisa dipakai di bahasa apa pun untuk menguji respons |
| `mocks/data.ts` | Contoh respons yang sudah lolos validasi frontend. Tiru bentuknya, bukan nilainya |
| `src/klien/api.ts` | Persis endpoint dan query apa yang dipanggil frontend |
| `docs/PRD.md` | R1 (proxy MAGMA), R2 (atribusi), R11 (push), R12 (keamanan), Lampiran A (masa cache) |

Setiap respons divalidasi frontend dengan Zod. Respons yang tidak cocok dengan skema akan gagal, dan halaman menampilkan keadaan galat. Satu field salah tipe sudah cukup untuk membuat halaman tidak tampil.

## 2. Urutan pengerjaan

### Tahap 1: inti demo (paling penting)

| Endpoint | Dipakai di | Catatan |
| --- | --- | --- |
| `GET /api/gunung-api?minLevel=2` | Beranda | Gabungan `volcano/list` dan `volcano/list/status-date` lewat nama. Nama yang tidak cocok tetap dikirim dengan `kode: null` |
| `GET /api/gunung-api/{kode}` | Detail gunung api | Kode diterima huruf besar (`MER`). Kode tidak dikenal → 404 `TIDAK_DITEMUKAN` |
| `GET /api/wilayah/provinsi`, `/kabupaten?provinsi=`, `/kecamatan?kabupaten=` | Cek Lokasi (pilih kecamatan) | Nama apa adanya (huruf kapital); frontend yang mengubah ke huruf judul |
| `POST /api/cek-lokasi` | Cek Lokasi (GPS) | Location Awareness. Tidak di-cache, koordinat tidak boleh masuk log |
| `GET /api/cek-lokasi/kecamatan/{id}` | Cek Lokasi (kecamatan) | Ringkasan tingkat kabupaten, `gerakanTanahTerbaru` maks. 5 |

### Tahap 2: Pantau lokasi (push)

| Endpoint / tugas | Catatan |
| --- | --- |
| `GET /api/push/kunci-publik` | Kunci publik VAPID |
| `POST /api/push/langganan` | Bulatkan titik ke 0,05° **sebelum** menyimpan. Respons tanpa titik |
| `DELETE /api/push/langganan/{id}` | Balas `204` tanpa body, hapus baris seketika |
| Pekerja terjadwal | Pemicu level gunung api dan kajian gempa, lihat §4 |

### Tahap 3: halaman yang menyusul di frontend

`GET /api/gempa`, `/api/gempa/terbaru`, `/api/gempa/{id}`, `GET /api/gerakan-tanah`, `/api/gerakan-tanah/{id}`, `GET` dan `PATCH /api/push/langganan/{id}`, `GET /api/gambar?u=`. Query `?dekat=` sudah dihapus dari kontrak (v0.2.1); jarak dihitung di frontend. Frontend sudah punya pemanggilnya, tetapi halamannya belum dibangun. Kerjakan setelah Tahap 1 dan 2.

## 3. Hal yang mudah salah

**Bentuk umum**
- Setiap respons berhasil berbentuk `{ data, meta }`. `meta.sumber` harus persis `"MAGMA Indonesia, PVMBG"`, karena skema memakai nilai literal.
- `meta.diperbaruiSumber` dan `meta.diambil` memakai ISO 8601 dengan offset, misalnya `2026-12-10T14:00:00+07:00`.
- Bila MAGMA gagal tetapi cache ada, balas **200 dengan `meta.basi: true`**, bukan galat. Galat 503 hanya bila cache juga kosong.
- Galat selalu berbentuk JSON `{ "galat": { "kode", "pesan" } }` dengan `pesan` berbahasa Indonesia yang aman dibaca warga. Respons 429 menyertakan header `Retry-After`.

**Akurasi data (aturan lomba, bisa membuat tidak lolos penilaian)**
- `level.teks` disalin persis dari MAGMA. Level tidak boleh diubah, ditafsirkan, atau diperkirakan. Panitia akan mencocokkan status di aplikasi dengan MAGMA.
- `pemodelan` (dari `volcano_advisory`) **bukan** KRB. Jangan isi `krb` dari data pemodelan.
- `kodeWarnaPenerbangan` (VONA `cu_code`) adalah kode penerbangan, terpisah dari level gunung api.

**Waktu**
- `Waktu.lokal` harus string persis `"YYYY-MM-DD HH:MM:SS"` dari sumber. Frontend membaca tanggal dari 10 karakter pertama dan jam dari karakter ke-12 sampai ke-16.
- Gempa selalu WIB. Gerakan tanah membawa `time_zone` sendiri (WIB, WITA, atau WIT). Isi `zona` dari situ, jangan diasumsikan.
- Tanggal tanpa jam (`berlakuSejak`, `laporanTerakhir.tanggal`, `laporanKhusus[].tanggal`) memakai format `"YYYY-MM-DD"`.

**HTML dan tautan**
- Field berakhiran `Html` dibersihkan di backend dengan daftar putih `p`, `br`, `ol`, `ul`, `li`, `strong`, `em`. Frontend membersihkannya sekali lagi sebagai lapisan kedua.
- Pertahankan struktur `<ol><li>` pada rekomendasi VAR. Frontend memecah tiap `<li>` menjadi kartu bernomor tanpa mengubah teksnya.
- `foto`, `helicorder`, dan `peta` dikirim sebagai path relatif proxy kita, `"/api/gambar?u=<url-ter-encode>"`. Frontend hanya memasang path itu atau tautan `https`. Alamat lain diabaikan.

**Cek Lokasi**
- Batas validasi: lintang −11,5 sampai 6,5, bujur 94,5 sampai 141,5. Di luar itu balas 400 `MASUKAN_TIDAK_SAH`.
- Koordinat tidak ditulis ke log, basis data, atau cache.

## 4. Push notifikasi

**Penyimpanan** (PRD R11, sudah disetujui pemilik produk)
- Disimpan: objek langganan push, kode wilayah, ringkasan zona, titik yang **dibulatkan ke 0,05°** (khusus jalur GPS), jenis kabar, waktu dibuat, dan waktu terakhir aktif.
- Tidak disimpan: koordinat tepat, nama, nomor telepon, alamat IP.
- Langganan yang tidak aktif selama 90 hari dihapus otomatis. Langganan yang ditolak push service (404 atau 410) dihapus seketika.

**Pemicu P0** (tiap 2 menit; jeda antar-permintaan ke MAGMA jauh di atas batas minimal 3 detik)

| Pemicu | Dikirim ke |
| --- | --- |
| Level gunung api berubah (bandingkan snapshot per nama gunung) | Pemantau yang KRB-nya di gunung itu, titiknya ≤ 25 km dari puncak, atau kabupatennya sama |
| Kajian gempa baru (`id` belum pernah terlihat) | Pemantau jalur GPS yang titiknya ≤ 150 km dari episenter. Bila berpotensi tsunami, juga semua pemantau di zona tsunami |

Langganan jalur kecamatan tidak menerima kabar gempa (`menerimaGempa: false`), karena tidak ada titik untuk menghitung jarak.

**Isi pesan** mengikuti `PesanPush` (`docs/kontrak/pesan-push.schema.json`):
- `isi` wajib memuat sumber, jam terbit dari MAGMA, dan "Bukan kanal peringatan resmi."
- `tautan` harus diawali `/`. Service worker menolak alamat luar.
- `tag` dipakai untuk mencegah notifikasi ganda, misalnya `level-MER-3`.

**Perlu diputuskan bersama:** layar Pantau di frontend sudah menampilkan sakelar *Abu vulkanik* dan *Gerakan tanah*. Pemicu keduanya adalah P1 (PRD R15). Backend tetap menerima dan menyimpan kedua jenis itu. Bila R15 tidak sempat dikerjakan sebelum 13 Desember, kabari frontend supaya kedua sakelar disembunyikan, agar aplikasi tidak menjanjikan kabar yang tidak pernah dikirim.

## 5. Aturan lomba yang mengikat backend

- [ ] App ID, Secret Key, dan token MAGMA hanya ada di variabel lingkungan server. Tidak pernah ada di repo, riwayat git, atau respons API.
- [ ] Login ke MAGMA maksimal 1 kali per jam. Token disimpan dan dipakai ulang, dengan pengaman agar tidak login dua kali dalam satu jam.
- [ ] Cache di sisi server untuk setiap endpoint. Tidak ada polling dengan jeda di bawah 3 detik. Saat menerima 429, hormati `Retry-After` dan sajikan cache.
- [ ] Hanya memanggil endpoint yang ada di dokumentasi resmi. Tidak ada pemindaian, fuzzing, atau brute force.
- [ ] Repo backend punya `.env.example` tanpa nilai rahasia.
- [ ] Semua masukan divalidasi. Tidak ada fungsi unggah berkas dan tidak ada fungsi admin tanpa autentikasi.
- [ ] Rate limit per IP. IP asli diambil dari `X-Forwarded-For`, yang hanya dipercaya bila permintaan datang dari server frontend (lihat KONTRAK §1).
- [ ] Hasil pemindaian dependensi (`npm audit`, `pip-audit`, atau sejenisnya, sesuai bahasa backend) disertakan untuk dokumentasi.
- [ ] Daftar komponen backend (nama, versi, sumber, lisensi) dikirim ke frontend untuk digabung ke `docs/ATRIBUSI-DAN-LISENSI.md`. Semua komponen harus open source, termasuk PostgreSQL.
- [ ] Pemakaian asisten AI di backend dicatat untuk pernyataan AI di README.

## 6. Cara menguji bersama frontend

1. Jalankan backend, misalnya di `http://localhost:4000`. Path harus diawali `/api`.
2. Di repo frontend, ubah `.env.local`:
   ```
   NEXT_PUBLIC_API_TIRUAN=0
   BACKEND_URL=http://localhost:4000
   ```
3. Jalankan ulang `npm run dev`. `BACKEND_URL` dan `NEXT_PUBLIC_API_TIRUAN` hanya dibaca saat server mulai, jadi perubahan baru berlaku setelah restart.
4. Buka halaman berikut di browser:
   - `http://localhost:3000/` untuk daftar gunung api
   - `/gunung-api/MER` untuk detail
   - `/cek-lokasi` untuk pilihan kecamatan dan GPS
5. Bila halaman menampilkan galat, buka konsol browser. Pesan `ZodError` menyebut path field yang tidak cocok, misalnya `data.0.level.angka`.

Untuk menguji tanpa frontend, validasi respons terhadap `docs/kontrak/*.schema.json` di tes backend. Contoh: respons `GET /api/gunung-api` divalidasi dengan `GET.gunung-api.schema.json`. Pustaka seperti `ajv` (Node) atau `jsonschema` (Python) sudah mendukung draft 2020-12.

## 7. Deploy demo

Ada dua layanan:
1. **Frontend Next.js** di belakang reverse proxy HTTPS (Caddy atau nginx). Proxy ini harus **menimpa** `X-Forwarded-For` dengan IP asli warga.
2. **Backend dan PostgreSQL**, berjalan terus karena ada pekerja terjadwal.

Backend tidak perlu dibuka ke publik, cukup bisa dijangkau dari server frontend lewat `BACKEND_URL`. Tempat hosting belum diputuskan (PRD Q3).

## 8. Yang perlu dijawab backend

| # | Pertanyaan | Dibutuhkan untuk |
| --- | --- | --- |
| B1 | Bahasa dan kerangka backend, beserta pustaka web-push yang dipakai? | Daftar lisensi, README |
| B2 | Kapan Tahap 1 bisa diuji bersama frontend? | Jadwal penyatuan |
| B3 | Apakah `id` kecamatan dari endpoint area MAGMA stabil dan bisa dipakai langsung di URL? | `/cek-lokasi?kecamatan=` dan langganan |
| B4 | `?kabupaten=` di gerakan tanah memakai nama (`SLEMAN`) atau id? Kontrak sekarang memakai nama | Halaman Gerakan Tanah |
| B5 | Apakah R15 (VONA dan gerakan tanah lewat push) sempat dikerjakan? | Sakelar di layar Pantau (§4) |
| B6 | Di mana backend dan PostgreSQL dijalankan saat demo? | PRD Q3, HTTPS |

Pertanyaan ke panitia yang masih terbuka dan berdampak ke backend: Q2 (apakah jalur Web Push bawaan browser boleh dipakai), Q4 (pencocokan gunung api lewat nama), dan Q5 (kapan kredensial diterima).

Data berikut ada di desain Figma tetapi belum ada di kontrak: riwayat status, pos pengamatan, jumlah guguran per hari, dan radius sektor bahaya. Kalau MAGMA menyediakannya lewat endpoint resmi, usulkan penambahan kontrak. Kalau tidak, frontend tidak akan menampilkannya.

## 9. Definisi selesai untuk Tahap 1

- [ ] Kelima endpoint Tahap 1 lolos validasi terhadap JSON Schema-nya.
- [ ] Frontend dengan `NEXT_PUBLIC_API_TIRUAN=0` menampilkan Beranda, detail gunung api, dan kedua jalur Cek Lokasi tanpa galat.
- [ ] Level di aplikasi sama persis dengan magma.esdm.go.id untuk setidaknya tiga gunung yang dicek manual.
- [ ] Log menunjukkan paling banyak 1 login MAGMA per jam, dan tidak ada koordinat yang tercatat.
- [ ] MAGMA dimatikan atau tidak terjangkau → frontend tetap tampil dengan label "Data lama".
