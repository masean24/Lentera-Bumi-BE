# Riset 44 endpoint MAGMA Open API v2 untuk Lentera Bumi

Sumber: koleksi Postman "MAGMA - OPEN API v2 (Public)" (documenter.getpostman.com/view/8106830/2sBY4Mu1rW), dibaca 10 Des 2026.
Status per endpoint dibandingkan dengan `KONTRAK-API.md` v0.2 dan PRD v1.4.

Keterangan status:
- **Dipakai**: sudah ada di kontrak atau PRD.
- **Usul**: belum dipakai, berguna untuk warga, disarankan ditambah.
- **Backend saja**: dipakai backend di belakang layar, tidak tampil sebagai fitur.
- **Lewati**: duplikat atau tidak cocok untuk warga.

## 1. Daftar lengkap

| # | Endpoint MAGMA | Isi | Status | Fitur Lentera Bumi |
| --- | --- | --- | --- | --- |
| 1 | `POST /api/login/stakeholder` | Token Bearer | Dipakai | Backend, maks. 1 login/jam |
| 2 | `GET /v2/press-release` | Daftar laporan khusus (filter `volcode`, tanggal, `search`) | Dipakai | Detail gunung: laporan khusus |
| 3 | `GET /v2/press-release/{route}` | Isi lengkap laporan khusus, lampiran peta/gambar/dokumen | **Usul** | Halaman baca laporan khusus (R17) |
| 4 | `GET /v2/volcano/list` | Kode, koordinat, elevasi, `smithsonian_id`, `since` | Dipakai | Daftar gunung, jarak |
| 5 | `GET /v2/volcano/list/status` | Jumlah gunung per level | Dipakai | Beranda, worker notifikasi |
| 6 | `GET /v2/volcano/list/status-date` | Level + tanggal berlaku | Dipakai | "Sejak tanggal …" |
| 7 | `GET /v2/home/esdm` | Ringkasan level + gerakan tanah terbaru + gempa terbaru dalam 1 panggilan | **Usul** | Beranda: kabar terbaru lintas bencana |
| 8 | `GET /v2/volcano/var` | VAR terbaru semua gunung (1 array) | Backend saja | Worker: isi cache detail sekaligus, hemat kuota |
| 9 | `GET /v2/volcano/var/{code}` | Riwayat VAR satu gunung, berhalaman | Dipakai | Detail gunung; **usul** juga untuk riwayat laporan |
| 10 | `GET /v2/volcano/var/{code}/{noticenumber}` | Satu laporan tertentu | **Usul** | Tautan tetap ke laporan lama |
| 11 | `GET /v2/volcano/var/filter` | Cari VAR per rentang tanggal | **Usul** | Riwayat laporan dengan pilihan tanggal |
| 12 | `GET /v2/volcano/ven` | Daftar letusan se-Indonesia | **Usul** | Beranda: "Letusan terbaru" |
| 13 | `GET /v2/volcano/ven/{id}` | Detail satu letusan | **Usul** | Tautan dari notifikasi letusan |
| 14 | `GET /v2/volcano/ven/latest` | Letusan terbaru **se-Indonesia** | Dipakai, **salah sasaran** | Lihat temuan T1 |
| 15 | `GET /v2/volcano/ven/filter?code=` | Letusan satu gunung | **Usul** | Detail gunung: letusan terakhir + riwayat |
| 16 | `GET /v2/volcano/vona` | Daftar VONA | Dipakai | — |
| 17 | `GET /v2/volcano/vona/{uuid}` | Satu VONA | Lewati | Cukup lewat daftar |
| 18 | `GET /v2/volcano/vona/latest` | VONA terbaru **se-Indonesia** | Dipakai, **salah sasaran** | Lihat temuan T1 |
| 19 | `GET /v2/volcano/vona/filter?code=` | VONA satu gunung | **Usul** | Detail gunung: VONA terakhir |
| 20 | `GET /v2/volcano/visual` | Daftar kamera CCTV/IRCAM/thermal + URL frame terbaru | **Usul** (ada di PRD Lampiran A, belum di kontrak) | Detail gunung: "Kamera pengamatan" |
| 21 | `GET /v2/volcano/visual/{id}/detail` | Satu kamera | **Usul** | Perbesar satu kamera |
| 22 | `GET /v2/volcano/helicorder` | Daftar seismometer + pratinjau | Dipakai | Detail gunung |
| 23 | `GET /v2/volcano/helicorder/{scnl}/detail` | Gambar helicorder ukuran penuh | **Usul** | Perbesar helicorder |
| 24 | `GET /v2/ground-movement` | Daftar tanggapan gerakan tanah | Dipakai | Halaman Gerakan Tanah |
| 25 | `GET /v2/ground-movement/{id}` | Detail lengkap (HTML, foto, rekomendasi) | Dipakai | Detail tanggapan |
| 26 | `GET /v2/ground-movement/latest` | Tanggapan terbaru | Dipakai | Beranda, notifikasi |
| 27 | `GET /v2/ground-movement/filter` | Cari per tanggal, kata, `province_id`, `city_id` | **Usul** | Filter halaman Gerakan Tanah + Cek Lokasi kecamatan; lihat T3 |
| 28 | `GET /v2/earthquake-tsunami` | Daftar kajian gempa | Dipakai | Halaman Gempa |
| 29 | `GET /v2/earthquake-tsunami/{id}` | Detail kajian | Dipakai | Detail gempa |
| 30 | `GET /v2/earthquake-tsunami/latest` | Kajian terbaru | Dipakai | Beranda, notifikasi |
| 31 | `GET /v2/earthquake-tsunami/filter` | Cari per tanggal dan wilayah | **Usul** | Pencarian di halaman Gempa |
| 32 | `GET /v2/geohazard-dashboard/gunung-api` | Sama dengan #5 | Lewati | Duplikat |
| 33 | `GET /v2/geohazard-dashboard/rektek` | Rekomendasi teknis terbaru 3 bidang | **Usul** | Beranda atau Tentang Data |
| 34 | `GET /v2/geohazard-dashboard/statistics?period=` | Jumlah VAR/VEN/VONA N hari | Dipakai (P1, R18) | Tentang Data |
| 35 | `GET /v2/area/provinces` | Provinsi | Dipakai | Pemilih lokasi |
| 36 | `GET /v2/area/provinces/{id}/cities` | Kabupaten/kota | Dipakai | Pemilih lokasi |
| 37 | `GET /v2/area/cities/{id}/districts` | Kecamatan | Dipakai | Pemilih lokasi |
| 38 | `GET /public/geohazard/my-location` | Zona bahaya di satu titik | Dipakai | Cek Lokasi |
| 39 | `GET /public/geohazard/map-layer/wms` | Tile peta GeoServer | Dipakai (P1, R14) | Peta Risiko |
| 40 | `GET /public/geohazard/map-layer/layers` | Daftar workspace WMS | Backend saja | Nama layer tetap perlu diminta resmi (Q1) |
| 41 | `GET /public/cap/vona/{noticeNumber}` | VONA format CAP XML | Backend saja | Notifikasi abu (R15) |
| 42 | `GET /public/cap/vona/latest/{smithsonianId}` | VONA terbaru satu gunung, CAP XML | Backend saja | Alternatif #19 tanpa kuota |
| 43 | `GET /public/cap/ven/{uuid}` | VEN format CAP XML | Backend saja | Notifikasi letusan (R15) |
| 44 | `GET /public/cap/feed` | Feed Atom VONA + VEN terbaru | Dipakai (P1, R15) | Worker notifikasi |

Ringkasnya: 23 sudah dipakai, 14 diusulkan, 5 untuk backend saja, 2 dilewati.

## 2. Temuan penting untuk kontrak yang sekarang

- **T1 · Letusan dan VONA "terbaru" salah sasaran.** Kontrak §3.1 mengisi `letusanTerakhir` dan `vonaTerakhir` dari `ven/latest` dan `vona/latest`. Keduanya mengembalikan satu kejadian terbaru **se-Indonesia**, bukan milik gunung yang dibuka. Yang benar: `ven/filter?code={kode}` dan `vona/filter?code={kode}` (ambil item pertama). Untuk VONA bisa juga `cap/vona/latest/{smithsonian_id}` yang tidak memakai kuota.
- **T2 · Kamera CCTV belum ada di kontrak.** PRD Lampiran A sudah menganggarkan `volcano/visual`, tapi tipe `GunungApiDetail` tidak punya ruangnya. Frame bersifat tetap per URL, jadi aman di-cache; panggil ulang endpoint untuk frame baru.
- **T3 · Filter gerakan tanah pakai ID, bukan nama.** `ground-movement/filter` menerima `province_id` dan `city_id` yang sama dengan ID wilayah #35–#37. Kontrak sekarang memakai `?kabupaten=SLEMAN` (nama). Lebih aman diganti `?kabupaten={idKabupaten}`, dan Cek Lokasi kecamatan bisa langsung memakai ID yang sudah dipilih warga.
- **T4 · Beberapa endpoint menaikkan penghitung kunjungan** (`press-release/{route}`, `ground-movement/{id}`, `ground-movement/latest`). Backend wajib meng-cache supaya kunjungan warga tidak menggelembungkan angka di MAGMA.
- **T5 · Format yang tidak seragam**, perlu dinormalkan backend:
  - `var/filter` memakai paginasi datar (tanpa `links`/`meta`).
  - `visual` dan `helicorder` mulai dari halaman 0, lainnya dari 1.
  - `ground-movement/{id}` menulis jam dengan tanda hubung (`12-21-00`).
  - `home/esdm` menulis tanggal `07-12-2026` (hari dulu).
  - Filter tanggal `start_date`/`end_date` dihitung dalam UTC, kecuali gempa (WIB).
- **T6 · Batas `my-location` 60/detik per IP.** Semua warga lewat satu IP backend, jadi batas ini dibagi bersama. Tetap jangan di-cache (berisi koordinat), tapi pasang antrean atau pembatas di backend.
- **T7 · Hemat kuota.** `volcano/var` (#8) mengembalikan VAR terbaru semua gunung dalam satu panggilan. Worker bisa memakainya tiap 15 menit untuk mengisi cache detail, sehingga ±400 panggilan `var/{code}` per hari turun drastis.

## 3. Usulan penambahan ke kontrak (v0.3)

Prioritas A (memperkaya halaman yang sudah jadi, detail gunung api):

| Endpoint internal baru | Sumber MAGMA | Tampil di |
| --- | --- | --- |
| Tambah `kamera: Kamera[]` di `GET /api/gunung-api/{kode}` | #20 | Detail gunung: kamera pengamatan |
| Perbaiki `letusanTerakhir`, `vonaTerakhir` | #15, #19 (T1) | Detail gunung |
| `GET /api/gunung-api/{kode}/laporan?halaman=` | #9 / #11 | Riwayat laporan harian |
| `GET /api/gunung-api/{kode}/letusan?halaman=` | #15 | Riwayat letusan |

Prioritas B (beranda dan halaman yang belum dibangun):

| Endpoint internal baru | Sumber MAGMA | Tampil di |
| --- | --- | --- |
| `GET /api/kabar-terbaru` | #7 atau #33, #12 | Beranda: kabar terbaru lintas bencana, letusan terbaru |
| `GET /api/gempa?cari=&dari=&sampai=` | #31 | Halaman Gempa: pencarian |
| `GET /api/gerakan-tanah?provinsi={id}&kabupaten={id}&cari=` | #27 (T3) | Halaman Gerakan Tanah: filter |
| `GET /api/laporan-khusus`, `/api/laporan-khusus/{route}` | #2, #3 | Baca laporan khusus PVMBG |
| `GET /api/statistik?periode=7` | #34 | Tentang Data |

Prioritas C (setelah pengumpulan): perbesar helicorder (#23), tautan tetap laporan lama (#10), detail letusan dari notifikasi (#13).

## 4. Anggaran kuota setelah penambahan

Perkiraan tambahan per hari dengan cache server: kamera ≤ 150 (sudah dianggarkan), riwayat laporan dan letusan ≤ 200, kabar terbaru ≤ 144, pencarian gempa dan gerakan tanah ≤ 200, laporan khusus ≤ 100. Jika worker memakai `volcano/var` (T7), penghematan ±350. Total tetap di bawah 4.000 dari batas 5.000 per hari.
