# PRD — Lentera Bumi

| | |
| --- | --- |
| **Produk** | Lentera Bumi: aplikasi web dan PWA yang menerjemahkan data resmi MAGMA menjadi panduan berbasis lokasi untuk warga |
| **Kompetisi** | MAGMA API Hackathon 2026 (PVMBG, Badan Geologi, Kementerian ESDM) |
| **Versi dokumen** | 1.4, 10 Desember 2026 (lihat Riwayat revisi di akhir) |
| **Status** | Draf untuk implementasi |
| **Desain** | Figma `Xlyw8pMtlYYFjry2cYTxlc`: halaman 00 Sistem Desain, 02 Desktop, 03 Prototipe, 04 Mobile |
| **Rujukan** | MAGMA Open API v2 (Postman), Peraturan dan Ketentuan Teknis MAGMA API Hack 2026, `docs/ATRIBUSI-DAN-LISENSI.md`, `docs/KONTRAK-API.md` |

---

## 1. Masalah

Data bencana geologi resmi dari PVMBG sudah terbuka lewat MAGMA. Namun data itu disajikan untuk pembaca teknis: kode gunung api, laporan VAR, peta zonasi, dan kajian gempa. Warga yang tinggal di dekat gunung api atau di lereng rawan longsor sulit menjawab tiga pertanyaan dasar: **"Apakah rumah saya di zona bahaya? Bagaimana kondisinya sekarang? Apa yang harus saya lakukan?"**

Saat status berubah, warga biasanya tahu dari pesan berantai yang tidak jelas sumbernya, bukan dari data resmi. Akibatnya respons warga terlambat, terjadi kepanikan, atau hoaks menyebar. PVMBG sendiri pernah menerbitkan laporan khusus untuk meluruskan hoaks.

Produk serupa sudah ada. **InaRISK** (BNPB) menampilkan risiko per lokasi, dan **MAGMA Indonesia** menampilkan status gunung api untuk pembaca teknis. Lentera Bumi berbeda karena:

1. Menggabungkan zona resmi di titik warga dengan status terkini dalam satu kalimat jawaban, misalnya "Rumah Anda masuk KRB II Merapi, yang sedang Siaga."
2. Data resmi diterjemahkan ke bahasa awam beserta langkah yang perlu dilakukan, tanpa mengubah datanya.
3. Kabar hanya dikirim untuk lokasi yang dipantau warga, dengan data pribadi yang disimpan seminimal mungkin.
4. Panduan siaga tetap bisa dibuka tanpa sinyal.

## 2. Tujuan

| # | Tujuan | Ukuran berhasil |
| --- | --- | --- |
| G1 | Warga paham risiko di lokasinya dengan cepat | Dari membuka Beranda sampai melihat hasil Cek Lokasi dalam **≤ 3 interaksi dan ≤ 10 detik** di ponsel kelas menengah dengan 4G |
| G2 | Data selalu sama dengan sumber resmi | **100%** status dan level yang tampil cocok dengan MAGMA saat dicocokkan juri; 0 tampilan tanpa sumber, waktu, dan pernyataan bukan kanal resmi |
| G3 | Pemanfaatan API MAGMA luas dan benar (bobot 20%) | **≥ 12 endpoint** terdokumentasi dipakai di fitur nyata; **0 pelanggaran** batas penggunaan (429) selama demo |
| G4 | Warga terkabari perubahan untuk lokasinya | Notifikasi terkirim **≤ 5 menit** setelah data baru terbit di MAGMA, untuk perubahan level gunung api dan kajian gempa |
| G5 | Tetap berguna di perangkat dan jaringan lemah | Lighthouse mobile: Performance **≥ 85**, Accessibility **≥ 95**, PWA dapat dipasang; Panduan Siaga terbuka tanpa jaringan |

## 3. Di luar cakupan

| Tidak dibuat | Alasan |
| --- | --- |
| Prakiraan, ramalan, atau penilaian status buatan sendiri | Dilarang Ketentuan Teknis 8. Kita hanya meneruskan dan menjelaskan data resmi. |
| Pencarian alamat bebas atau geocoding | Tidak ada endpoint geocoding di MAGMA. Layanan geocoding pihak ketiga menambah risiko lisensi dan privasi. Diganti pilihan kecamatan resmi dan GPS. |
| Akun, login, atau profil pengguna | Tidak diperlukan untuk tujuan inti dan menambah permukaan keamanan. Langganan notifikasi terikat ke perangkat. |
| Aplikasi native, Firebase, atau layanan notifikasi proprietary | Butuh izin tertulis panitia. Web Push standar sudah cukup. |
| Kontak dan lokasi titik kumpul BPBD sebagai data terstruktur | Bukan data MAGMA dan belum ada sumber terbuka berlisensi jelas. Diganti tautan ke situs BPBD setempat. |
| CMS artikel dan fitur komentar | Tidak sebanding dengan waktu 3 hari. Artikel ditulis statis (MDX) bila sempat. |

## 4. Persona dan cerita pengguna

**P1 · Warga di sekitar gunung api** (misalnya Kec. Cangkringan, Sleman)
- Sebagai warga di lereng gunung api, saya ingin tahu apakah rumah saya masuk Kawasan Rawan Bencana dan apa status gunungnya sekarang, supaya saya tahu perlu bersiap atau tidak.
- Sebagai warga, saya ingin dikabari saat level gunung api di dekat saya berubah, supaya saya tidak bergantung pada pesan berantai.
- Sebagai warga, saya ingin rekomendasi resmi PVMBG (radius dan sektor bahaya) dalam bahasa yang saya pahami, supaya saya tahu batas aman.
- Sebagai warga saat sinyal hilang, saya ingin tetap bisa membuka panduan siaga dan nomor darurat, supaya saya tetap tahu langkah pertama.

**P2 · Warga di zona rawan longsor atau gempa**
- Sebagai warga di daerah perbukitan, saya ingin tahu tingkat kerentanan gerakan tanah di lokasi saya, supaya saya waspada saat hujan lebat.
- Sebagai warga, saya ingin melihat tanggapan PVMBG atas kejadian longsor terbaru di kabupaten saya, supaya saya tahu rekomendasinya.
- Sebagai warga yang baru merasakan gempa, saya ingin melihat kajian PVMBG beserta potensi tsunaminya, supaya saya tahu apakah perlu menjauh dari pantai.

**P3 · Perantau atau keluarga yang memantau kampung halaman**
- Sebagai perantau, saya ingin memantau kampung orang tua saya tanpa membagikan lokasi saya sendiri, supaya saya bisa mengingatkan mereka.
- Di P0, ini didukung lewat pilihan kecamatan dengan cakupan tingkat kabupaten. Zona tepat di rumah orang tua butuh fitur pilih titik di peta (R19, P1).

**Keadaan tepi yang wajib ditangani**
- Lokasi di luar semua zona: jawabannya tetap jelas, misalnya "Di luar zona yang dipetakan", tanpa memberi kesan aman mutlak.
- Hanya ada data pemodelan (`volcano_advisory`): tampil dengan label "Pemodelan · bukan KRB" dan keterangan "survei deliniasi akurat masih berlangsung".
- API MAGMA lambat, gagal, atau terkena batas (429): tampilkan data cache dengan jamnya, atau keadaan gagal yang jujur.
- Data cache kedaluwarsa: diberi label "Data lama" dan tidak ditampilkan sebagai kondisi terkini.
- Izin GPS ditolak: arahkan ke pilihan kecamatan, dan jelaskan bahwa hasilnya hanya tingkat kabupaten.
- Titik GPS berada di perbatasan zona: tampilkan zona sesuai jawaban API apa adanya, dan sebut bahwa zona dihitung untuk titik itu saja.
- Izin notifikasi ditolak, atau iPhone belum memasang PWA: jelaskan cara mengaktifkannya.

## 5. Kebutuhan

### P0 · Wajib ada saat pengumpulan

**R1 · Backend proxy MAGMA**
- Semua panggilan `/api/v2/**` hanya dilakukan di server backend (repo terpisah). Endpoint publik (Location Awareness, CAP, WMS) juga lewat server.
- Token didapat dari login `app_id` dan `secret_key` (variabel lingkungan), disimpan di server, dan dipakai ulang. Login maksimal 1 kali per jam, dengan pengaman lokal agar tidak pernah login dua kali dalam satu jam.
- Cache sisi server untuk setiap endpoint, dengan masa simpan sesuai frekuensi perubahan datanya (lihat Lampiran A). Setiap respons membawa `fetchedAt` dan `sourceUpdatedAt`.
- Saat menerima 429, hormati `Retry-After` dan sajikan data cache. Tidak ada percobaan ulang beruntun.
- Kriteria terima:
  - [ ] `grep` pada bundel klien tidak menemukan `secret_key`, token, atau host `vsi.esdm.go.id/data/api/v2`.
  - [ ] Log server menunjukkan paling banyak 1 login per jam.
  - [ ] Tidak ada permintaan ke MAGMA dengan jeda di bawah 3 detik untuk endpoint yang sama.
  - [ ] Tersedia `.env.example` tanpa nilai rahasia.

**R2 · Atribusi dan kesegaran data** (berlaku di semua tampilan data)
- Setiap tampilan memuat: "Sumber: MAGMA Indonesia, PVMBG", waktu terbit atau pembaruan dari sumber, dan "Lentera Bumi bukan kanal peringatan resmi PVMBG".
- Level gunung api ditampilkan persis dari sumber: angka Romawi, nama level, dan warna. Status tidak pernah ditunjukkan dengan warna saja.
- Data melewati ambang kesegaran: label "Data lama · [jam]" dan teks bahwa status bisa sudah berubah.
- Kriteria terima: komponen `<Atribusi>` dipakai di setiap halaman data, dan uji snapshot gagal bila komponen ini tidak ada.

**R3 · Beranda**
- Kolom kecamatan dengan tombol GPS, daftar gunung api Level II ke atas dari `volcano/list/status`, kajian gempa terbaru, dan ringkasan tanggapan gerakan tanah terbaru.
- `volcano/list/status` hanya berisi nama gunung per level. Nama itu digabung dengan `volcano/list` (kode, kabupaten, provinsi, koordinat) dengan pencocokan nama yang dinormalisasi. Nama yang tidak cocok dicatat di log dan tetap ditampilkan tanpa tautan detail, tidak disembunyikan.
- Kriteria terima: Given data `volcano/list/status` tersedia, When Beranda dibuka, Then gunung api Level III dan IV tampil paling atas, lengkap dengan level, nama, wilayah, dan waktu berlaku dari `status-date`.

**R4 · Pemilihan lokasi**

Ada dua jalur, dengan tingkat ketelitian yang berbeda dan dinyatakan jelas ke warga:

| Jalur | Masukan | Hasil |
| --- | --- | --- |
| **GPS** (utama) | Geolocation API di perangkat | Titik tepat. Zona bahaya dari Location Awareness (R5a). |
| **Kecamatan** (cadangan) | Combobox provinsi → kab/kota → kecamatan dari Wilayah Administratif | Tingkat kabupaten saja (R5b). Endpoint wilayah tidak menyertakan koordinat, jadi zona di titik tertentu tidak bisa dihitung. |

- Daftar wilayah di-cache di server sampai 7 hari dan disaring di perangkat saat mengetik.
- Koordinat GPS dikirim ke server kita, lalu diteruskan ke Location Awareness. Koordinat tidak disimpan dan tidak dicatat di log, kecuali versi yang dibulatkan untuk langganan notifikasi (R11).
- Kriteria terima:
  - [ ] Nama kecamatan kembar ditampilkan bersama kabupatennya.
  - [ ] Combobox bisa dipakai dengan papan ketik (panah, Enter, Esc).
  - [ ] Koordinat tepat tidak muncul di log server maupun basis data.
  - [ ] Hasil jalur kecamatan selalu diberi keterangan "Ringkasan tingkat kabupaten. Untuk zona di rumah Anda, pakai GPS."

**R5 · Cek Lokasi**

*R5a · Dari titik GPS*
- Memanggil Location Awareness dengan `lat` dan `lng` yang sudah divalidasi dalam rentang API (lintang −11,5 sampai 6,5; bujur 94,5 sampai 141,5).
- Menampilkan:
  - KRB gunung api (`indga` 1–3, `namobj`, `remark`).
  - Kerentanan gerakan tanah (`unsur`, `keterangan`).
  - Kelas rawan gempa (`kelas`, `namobj`).
  - Zona tsunami (`unsur`, `wilayah`, `tahun`).
  - Pemodelan (`volcano_advisory`), dengan label "Pemodelan · bukan KRB" dan `remark`-nya.
- KRB digabung dengan:
  - Status terkini gunung api terkait.
  - Jarak ke puncak, dari koordinat di `volcano/list`.
  - Rekomendasi resmi dari VAR terbaru.
- Lokasi di luar semua zona tetap menampilkan gunung api terdekat dan statusnya.

*R5b · Dari pilihan kecamatan*
- Menampilkan:
  - Gunung api di kabupaten atau provinsi yang sama (`ga_kab_gapi`, `ga_prov_gapi` di `volcano/list`) beserta statusnya.
  - Tanggapan gerakan tanah terbaru di kabupaten itu (`kabupaten_kota` di `ground-movement`).
- Tidak menampilkan zona KRB, kerentanan, gempa, atau tsunami. Sebagai gantinya ada ajakan memakai GPS.

- Kriteria terima:
  - [ ] Field `null` tampil "Di luar zona yang dipetakan", tidak pernah "aman".
  - [ ] `volcano_advisory` tidak pernah tampil sebagai KRB.
  - [ ] Kalimat judul dibentuk dari template berdasarkan data, bukan teks bebas.
  - [ ] Jalur kecamatan tidak pernah menampilkan tingkat KRB.

**R6 · Gunung Api: daftar dan detail**
- Daftar dari `volcano/list/status`, bisa disaring Di atas Normal, Terdekat, atau Semua.
- Detail per gunung:
  - VAR terbaru (laporan aktivitas per gunung), berisi rekomendasi dan visual.
  - VEN terkini bila ada.
  - VONA terkini.
  - Gambar helicorder (render lewat proxy).
  - Laporan khusus terkait (`press-release?volcode=`).
- Kriteria terima: level dan rekomendasi identik dengan VAR terakhir, termasuk nomor laporan dan waktunya.

**R7 · Gempa Bumi**
- Daftar dan detail kajian gempa dari `earthquake-tsunami` dan `/latest`: magnitudo, lokasi, kedalaman, MMI, potensi tsunami, waktu kejadian, dan waktu kajian.
- Teks menjelaskan bahwa ini kajian PVMBG yang terbit setelah kejadian.
- Kriteria terima: waktu kejadian dan waktu kajian ditampilkan terpisah.

**R8 · Gerakan Tanah**
- Daftar tanggapan kejadian dari `ground-movement` dan `/latest`: lokasi (provinsi, kabupaten, kecamatan, kelurahan), waktu dengan zona waktunya (WIB, WITA, atau WIT), deskripsi, kerentanan, dan rekomendasi. Teks dipotong 300 karakter sesuai API, dengan tautan ke detail.
- `rekomendasi` bernilai `null` ditampilkan sebagai "Kajian lapangan berjalan", bukan dikosongkan.
- Zona kerentanan di lokasi warga dari Location Awareness.
- Tidak ada prakiraan bulanan.

**R9 · Panduan Siaga** (konten statis, ditulis sendiri dengan sumber dicantumkan)
- Isi: saat erupsi, hujan abu, gempa, tanah retak atau longsor, tas siaga, dan nomor darurat 112.
- Kriteria terima: semua halaman panduan tersedia offline setelah kunjungan pertama, dan tombol `tel:112` berfungsi.

**R10 · PWA dan offline**
- Manifest, ikon, dan service worker (Serwist).
- Strategi cache:
  - Panduan dan aset: cache-first.
  - Data API: network-first dengan cadangan cache dan label "Data lama".
- Banner offline.
- Kriteria terima:
  - [ ] Bisa dipasang di Android (Chrome) dan iOS 16.4+ (Tambah ke Layar Utama).
  - [ ] Dalam mode pesawat, Beranda menampilkan status terakhir berlabel "Data lama" dan Panduan bisa dibuka.

**R11 · Pantau lokasi dan push notifikasi** (cakupan P0: level gunung api dan kajian gempa)
- Web Push standar dengan VAPID dan pustaka `web-push`. Kunci privat VAPID ada di variabel lingkungan.
- Izin notifikasi diminta hanya setelah warga mengetuk "Pantau lokasi ini".
- Yang disimpan per langganan:
  - Objek langganan push.
  - Kode wilayah (kecamatan bila dipilih, kabupaten dari `kab_kota` bila lewat GPS).
  - Ringkasan zona: kode gunung api KRB, tingkat KRB, kelas gerakan tanah.
  - **Titik yang dibulatkan ke 0,05° (± 5 km)**, hanya untuk langganan lewat GPS. Gunanya menghitung jarak ke episenter gempa dan ke gunung api terdekat.
    *Keputusan 10 Des 2026: disetujui pemilik produk. Pembulatan dilakukan di server sebelum disimpan; titik tepat tidak pernah ditulis ke basis data atau log.*
  - Jenis kabar yang dipilih.
  - Waktu dibuat.
- Tidak disimpan: koordinat tepat, nama, nomor telepon, alamat IP.
- Data langganan dihapus otomatis 90 hari setelah tidak aktif, atau seketika saat warga berhenti berlangganan.
- Pekerja terjadwal di server membandingkan data baru dengan snapshot sebelumnya:

  | Pemicu | Sumber dan jadwal | Dikirim ke |
  | --- | --- | --- |
  | Level gunung api berubah | `volcano/list/status` digabung `volcano/list`, tiap 2 menit; dibandingkan per nama gunung | Pemantau yang KRB-nya di gunung itu, titiknya ≤ 25 km dari puncak, atau kabupatennya sama dengan kabupaten gunung |
  | Kajian gempa baru (`id` belum pernah terlihat) | `earthquake-tsunami/latest`, tiap 2 menit | Pemantau lewat GPS yang titik bulatnya ≤ 150 km dari episenter. Bila `berpotensi_tsunami` = `true`, juga semua pemantau di zona tsunami. Langganan jalur kecamatan tidak menerima kabar gempa (tidak ada titik untuk menghitung jarak). |

  Radius 25 km dan 150 km adalah nilai awal dan disebut terang-terangan di layar Pantau. Kolom `intensitas` (MMI) sering `null` dan tidak berlaku per kabupaten, jadi tidak dipakai sebagai pemicu.
- Isi notifikasi selalu memuat sumber, jam terbit dari MAGMA, dan "Bukan kanal peringatan resmi". Contoh di layar M07 Figma.
- Pengaturan: ubah jenis kabar, ubah lokasi, dan "Berhenti dan hapus data saya", yang menghapus baris langganan seketika.
- Kriteria terima:
  - [ ] Given langganan Merapi aktif, When level Merapi di data berubah, Then notifikasi tiba ≤ 5 menit dan berisi level baru persis seperti sumber.
  - [ ] Langganan yang ditolak push service (404 atau 410) dihapus otomatis.
  - [ ] Tidak ada notifikasi ganda untuk perubahan yang sama.

**R12 · Keamanan dan kepatuhan teknis** (bagian dari 7% aspek keamanan)
- HTTPS di demo daring.
- Validasi semua masukan dengan Zod: koordinat dalam batas Indonesia, kode wilayah, dan isi langganan.
- Endpoint publik kita dibatasi lajunya per IP.
- Header keamanan: CSP, `X-Content-Type-Options`, `Referrer-Policy`.
- Tidak ada fungsi unggah berkas dan tidak ada halaman admin.
- `npm audit` dijalankan dan hasilnya dilampirkan di dokumentasi.
- Kriteria terima: `npm audit --omit=dev` tanpa temuan high atau critical, atau setiap temuan dijelaskan alasannya.

**R13 · Dokumentasi pengumpulan**
- README berisi:
  - Deskripsi dan masalah yang diselesaikan.
  - Fitur.
  - Pemanfaatan API MAGMA (tabel endpoint).
  - Teknologi.
  - Cara instalasi.
  - Atribusi dan lisensi (dari `docs/ATRIBUSI-DAN-LISENSI.md`).
  - Pernyataan penggunaan AI.
  - Hasil `npm audit`.
- Ditambah video demo.

### P1 · Penting, dikerjakan bila P0 selesai

- **R14 · Peta Risiko:** Leaflet dengan basemap OpenStreetMap dan lapisan WMS PVMBG lewat proxy, plus penanda gunung api. *Bergantung pada nama layer WMS (Q1).*
- **R15 · Notifikasi tambahan:** VONA dan VEN dideteksi dari feed CAP (publik, tanpa token, tidak memakai kuota `/api/v2`), ditambah tanggapan gerakan tanah baru di kabupaten pemantau.
- **R16 · Halaman Tentang Data:** cara kerja, daftar endpoint, frekuensi pembaruan, dan batasan data.
- **R17 · Artikel dan strategi warga:** 3–5 artikel statis (MDX) dengan sumber dicantumkan, plus laporan khusus PVMBG dari `press-release`.
- **R18 · Statistik Geohazard Dashboard** di Tentang Data (`geohazard-dashboard/statistics`).
- **R19 · Pilih titik di peta:** cara ketiga menentukan lokasi tanpa GPS. Warga menggeser peta dan mengetuk titik rumahnya, lalu hasilnya sama dengan R5a. Ini menutup kebutuhan perantau (P3) dan warga yang menolak izin GPS. Memakai peta dari R14.

### P2 · Untuk dipertimbangkan nanti (arsitektur jangan menghalangi)

- Memantau lebih dari satu lokasi per perangkat. Skema langganan dibuat satu perangkat ke banyak lokasi sejak awal.
- Bahasa daerah dan bahasa Inggris (i18n). Teks antarmuka sudah dipisah dari komponen.
- Integrasi kanal lain (WhatsApp atau SMS lewat mitra resmi) dengan format CAP.
- Dasbor untuk pemda atau relawan.

## 6. Arsitektur ringkas

```
Browser / PWA ──HTTPS──> Frontend: Next.js (App Router, TypeScript)
                          │  halaman, PWA, src/kontrak (Zod)
                          └─ rewrites /api/* ──> Backend (repo terpisah)
                                                  ├─ endpoint /api/* ← validasi, rate limit per IP (X-Forwarded-For)
                                                  ├─ klien MAGMA: token, cache, Retry-After
                                                  ├─ tugas terjadwal: bandingkan data → kirim web-push
                                                  └─ PostgreSQL lokal: cache, langganan, snapshot status
MAGMA: /api/v2/** (Bearer) · /public/geohazard/* · /public/cap/*
```

| Bagian | Pilihan | Lisensi |
| --- | --- | --- |
| Kerangka | Next.js, React, TypeScript | MIT / Apache-2.0 |
| Gaya | CSS Modules dengan token dari Figma (Warm Brown, Gerak) | — |
| Validasi | Zod | MIT |
| Basis data dan cache | PostgreSQL, berjalan lokal di server backend | PostgreSQL License |
| PWA | Serwist | MIT |
| Push | web-push (VAPID) | MPL-2.0 |
| Backend: kerangka, driver basis data, penjadwal | Ditentukan tim backend; wajib open source | [isi] |
| Peta (P1) | Leaflet dengan tile OpenStreetMap | BSD-2 / ODbL |
| Ikon | lucide-react | ISC |
| Huruf | Fraunces, Plus Jakarta Sans, IBM Plex Mono, di-host sendiri | OFL 1.1 |

**Pembagian kerja** (dua repo, kontrak di `docs/KONTRAK-API.md`):

| Frontend (repo `lentera-bumi`) | Backend (repo terpisah) |
| --- | --- |
| Halaman, komponen, `src/klien`, `mocks/`, PWA (manifest, service worker), push sisi klien, GPS, combobox, peta, header keamanan halaman | Endpoint `/api/*`, klien MAGMA, token, cache, PostgreSQL, tugas terjadwal, pengiriman web-push, rate limit, header keamanan API |
| R2 (tampilan), R3, R4 (antarmuka), R5 (tampilan), R6–R10, R11 (izin dan langganan di perangkat), R14, R16–R17, R19 | R1, R2 (`meta`), R4 dan R5 (data), R11 (penyimpanan dan pengiriman), R12 (sisi API), R15, R18 |

Skema kontrak ada di `src/kontrak/` repo frontend (Zod) dan diekspor ke `docs/kontrak/*.schema.json` untuk backend. Frontend meneruskan `/api/*` ke backend lewat Next.js rewrites, jadi tidak perlu CORS. R13 dokumentasi dikerjakan bersama; README tiap repo menjelaskan cara menjalankannya.

Untuk demo dibutuhkan dua layanan: frontend Next.js dengan HTTPS, dan backend beserta PostgreSQL yang berjalan terus (untuk tugas terjadwal). Backend tidak perlu dibuka ke publik, cukup bisa dijangkau dari server frontend. Pilihannya masih pertanyaan terbuka Q3.

## 7. Ukuran keberhasilan

**Indikator cepat** (diukur saat uji internal dan demo, 13 Desember)
- Waktu sampai jawaban di Cek Lokasi ≤ 10 detik (median 5 percobaan, ponsel kelas menengah, throttling 4G Lighthouse).
- Persentase tampilan data yang lolos cek atribusi: 100%.
- Jumlah permintaan ke `/api/v2` per hari: ≤ 3.000 (60% dari kuota). Dipantau lewat penghitung di log server.
- Jeda notifikasi: data terbit → notifikasi tiba ≤ 5 menit. Diuji dengan simulasi perubahan snapshot.
- Lighthouse mobile: Performance ≥ 85, Accessibility ≥ 95, Best Practices ≥ 95.

**Indikator jangka panjang** (bila dilanjutkan PVMBG)
- Jumlah perangkat yang memantau lokasi di kabupaten berstatus Siaga atau Awas.
- Proporsi pengunjung yang membuka Panduan Siaga setelah Cek Lokasi.
- Jumlah langganan yang dihentikan dalam 7 hari, sebagai tanda notifikasi terlalu bising.

## 8. Pertanyaan terbuka

| # | Pertanyaan | Ditanyakan ke | Menghambat? |
| --- | --- | --- | --- |
| Q1 | Nama lengkap layer WMS untuk KRB, kerentanan gerakan tanah, gempa, dan tsunami | Panitia / PVMBG | Ya, untuk R14 (P1) |
| Q2 | Apakah jalur Web Push bawaan browser (server Google, Apple, Mozilla) dianggap komponen platform dan boleh dipakai tanpa izin tertulis? | Panitia, lewat kanal resmi | Ya, untuk R11. Tanyakan hari ini. |
| Q3 | Di mana frontend (HTTPS) dan backend dengan PostgreSQL di-host untuk demo, dan bagaimana keduanya terhubung? Apakah layanan hosting komersial dianggap runtime proprietary? | Tim / panitia | Ya, sebelum hari ke-3 |
| Q4 | Apakah PVMBG keberatan bila pencocokan gunung api memakai nama (karena `volcano/list/status` tidak menyertakan kode)? Adakah endpoint resmi yang memberi level per kode gunung? | Panitia / PVMBG | Tidak. Pencocokan nama dipakai sementara dengan log ketidakcocokan. |
| Q5 | Kapan kredensial App ID dan Secret Key diterima tim? | Panitia | Ya. Sementara pakai data tiruan dari contoh respons dokumentasi. |
| Q6 | Radius awal notifikasi (25 km untuk gunung api, 150 km untuk gempa) perlu dicek ke rekomendasi PVMBG atau BPBD. | Tim / panitia | Tidak |
| Q7 | Apakah pemakaian tile OpenStreetMap publik untuk demo sesuai kebijakan pemakaian OSM, atau perlu penyedia tile lain yang terbuka? | Engineering | Tidak (P1) |

**Sudah terjawab dari dokumentasi API** (dicek 10 Desember 2026):
- Endpoint kecamatan (`area/cities/{id}/districts`) hanya berisi `id` dan `name`, tanpa koordinat. Akibatnya Cek Lokasi tanpa GPS dibatasi ke tingkat kabupaten (R5b), dan pilih titik di peta ditambahkan (R19).
- Waktu kajian gempa selalu WIB (`time_zone` = `WIB`). Tanggapan gerakan tanah membawa `time_zone` sendiri (WIB, WITA, atau WIT). Filter tanggal memakai UTC. Tampilan mengikuti zona waktu dari tiap respons.
- `volcano/list` menyertakan kode, kabupaten, provinsi, koordinat, dan `ga_status`. `volcano/list/status` hanya berisi nama per level.
- `intensitas` (MMI) pada kajian gempa sering `null`.

## 9. Jadwal dan fase

Tenggat keras: **pengumpulan sebelum 14 Desember 2026**. Kredensial nonaktif setelah masa pengembangan, kecuali untuk finalis.

| Hari | Tanggal | Target |
| --- | --- | --- |
| H0 | 10 Des | Scaffold Next.js dan token desain; R1 proxy, token, cache; R2 komponen atribusi; R3 Beranda; R6 daftar gunung api. Data tiruan bila kredensial belum ada. |
| H1 | 11 Des | R4 pemilihan lokasi; R5 Cek Lokasi; R6 detail gunung api; R7 Gempa; R8 Gerakan Tanah; R10 PWA dasar |
| H2 | 12 Des | R11 push (langganan, worker, pengaturan); R9 Panduan; R12 keamanan; P1 bila sempat (R14, R15) |
| H3 | 13 Des | Uji di perangkat nyata, perbaikan, Lighthouse, `npm audit`, R13 README, video demo, deploy HTTPS |
| — | sebelum 14 Des | Pengumpulan |

**Urutan potong bila waktu habis:** R17 Artikel → R18 Statistik → R19 Pilih titik → R14 Peta → R15 notifikasi tambahan → helicorder dan visual di R6. R1–R5 dan R10–R13 tidak boleh dipotong.

## 10. Perubahan desain yang dibutuhkan

Revisi ini mengubah beberapa janji di desain Figma. Baris bertanda **Sudah diubah** selesai pada 10 Des 2026; sisanya disesuaikan saat implementasi:

| Layar | Teks sekarang | Perlu jadi |
| --- | --- | --- |
| Mobile M04 Pantau, M06 Pengaturan | "Yang kami simpan hanya kecamatan dan zona bahayanya, bukan koordinat Anda." | "Kami menyimpan wilayah, zona bahaya, dan titik yang dibulatkan ± 5 km, bukan lokasi tepat Anda." **Sudah diubah.** |
| Mobile M04, M06 · baris Gempa bumi | "Gempa dirasakan atau M 5+ dalam 100 km" | "Kajian gempa dalam 150 km dari titik Anda" **Sudah diubah.** |
| Desktop 01 dan Mobile M01 · teks bantuan kolom lokasi | "Lokasi hanya dipakai untuk mencocokkan zona … tidak disimpan." | Tetap, ditambah satu kalimat: "Pilihan kecamatan memberi ringkasan tingkat kabupaten." |
| Desktop 08 dan Mobile M02 · Cek Lokasi | Hanya ada versi hasil dari GPS | Tambah keadaan hasil dari kecamatan (R5b) dengan ajakan memakai GPS |

---

## Lampiran A · Pemakaian endpoint dan anggaran kuota

Kuota `/api/v2`: 60 permintaan per menit dan 5.000 per hari per `app_id`. Endpoint `/public/*` tidak memakai kuota ini; Location Awareness dibatasi 60 per detik per IP.

| Endpoint | Fitur | Masa cache | Pemicu atau jadwal | Perkiraan per hari |
| --- | --- | --- | --- | --- |
| `POST /login/stakeholder` | Token | Sepanjang langganan | Hanya bila token tidak ada atau ditolak | ≤ 1 |
| `GET /v2/volcano/list/status` | Beranda, daftar, notifikasi | 2 menit | Worker tiap 2 menit | 720 |
| `GET /v2/volcano/list/status-date` | Waktu berlaku level | 10 menit | Saat diminta | ≤ 144 |
| `GET /v2/volcano/list` | Koordinat gunung, jarak | 24 jam | Saat diminta | ≤ 2 |
| `GET /v2/volcano/var/{code}` | Detail gunung, rekomendasi | 15 menit | Saat diminta, per gunung | ≤ 400 |
| `GET /v2/volcano/ven/latest` | Detail gunung | 5 menit | Saat diminta | ≤ 288 |
| `GET /v2/volcano/vona` (terkini) | Detail gunung | 5 menit | Saat diminta | ≤ 288 |
| `GET /v2/volcano/helicorder` | Detail gunung (gambar) | 3 menit | Saat diminta | ≤ 200 |
| `GET /v2/volcano/visual` | Detail gunung | 15 menit | Saat diminta | ≤ 150 |
| `GET /v2/earthquake-tsunami/latest` | Beranda, notifikasi | 2 menit | Worker tiap 2 menit | 720 |
| `GET /v2/earthquake-tsunami` | Daftar gempa | 5 menit | Saat diminta | ≤ 288 |
| `GET /v2/ground-movement/latest` dan daftar | Gerakan Tanah | 10 menit | Saat diminta | ≤ 288 |
| `GET /v2/press-release` | Laporan khusus | 30 menit | Saat diminta | ≤ 48 |
| `GET /v2/area/provinces`, `/cities`, `/districts` | Pemilihan lokasi | 7 hari | Saat diminta | ≤ 50 |
| `GET /v2/geohazard-dashboard/statistics` (P1) | Tentang Data | 1 jam | Saat diminta | ≤ 24 |
| `GET /public/geohazard/my-location` | Cek Lokasi | Tidak di-cache (berisi koordinat) | Per pengecekan warga | — |
| `GET /public/geohazard/map-layer/wms` (P1) | Peta Risiko | 1 jam per tile | Saat diminta | — |
| `GET /public/cap/feed` (P1) | Notifikasi VONA dan VEN | 1 menit | Worker tiap 1 menit | — |
| **Total `/api/v2`** | | | | **≈ 3.600 batas atas** (di bawah 5.000) |

Angka "saat diminta" adalah batas atas karena cache server membuat banyak pengunjung berbagi satu permintaan. Bila penghitung harian melewati 4.000, worker memperlambat jadwalnya menjadi tiap 5 menit.

## Lampiran B · Pemetaan layar desain ke kebutuhan

| Layar Figma | Kebutuhan |
| --- | --- |
| Desktop 01 Beranda · Mobile M01 | R3, R4 |
| Desktop 08 Cek Lokasi · Mobile M02 | R5 |
| Desktop 03–04 Gunung Api, Detail Merapi · Mobile M03 | R6 |
| Desktop 05 Gempa Bumi | R7 |
| Desktop 06 Gerakan Tanah | R8 |
| Desktop 07 Panduan Siaga · Mobile M08 | R9, R10 |
| Mobile M04–M07 | R11 |
| Desktop 12 Keadaan layar | R2 (data lama, gagal, kosong) |
| Desktop 02 Peta Risiko | R14, R19 |
| Desktop 09 Tentang Data | R16 |
| Desktop 10–11 Artikel | R17 |

## Riwayat revisi

| Versi | Tanggal | Perubahan |
| --- | --- | --- |
| 1.0 | 10 Des 2026 | Draf pertama |
| 1.1 | 10 Des 2026 | Klaim dicocokkan dengan dokumentasi API. Cek Lokasi dibagi jalur GPS (zona tepat) dan kecamatan (tingkat kabupaten), karena endpoint kecamatan tidak berisi koordinat. Pemicu notifikasi gempa memakai jarak dari titik yang dibulatkan ± 5 km, bukan MMI per kabupaten. Pencocokan nama gunung api antara `volcano/list/status` dan `volcano/list`. "Kajian lapangan berjalan" untuk rekomendasi gerakan tanah yang `null`. Retensi langganan 90 hari. Tambah R19 Pilih titik di peta (P1) dan bagian Perubahan desain. |
| 1.2 | 10 Des 2026 | Penyimpanan titik yang dibulatkan ± 5 km disetujui. Teks privasi dan baris gempa di Figma M04 dan M06 sudah diubah, termasuk retensi 90 hari di M06. |
| 1.3 | 10 Des 2026 | Pembagian kerja frontend dan backend dalam satu repo, dengan rujukan ke `docs/KONTRAK-API.md`. |
| 1.4 | 10 Des 2026 | Backend di repo terpisah dengan PostgreSQL lokal, menggantikan SQLite dan node-cron. Frontend meneruskan `/api/*` lewat rewrites. Pembagian kerja dan Q3 diperbarui. |
