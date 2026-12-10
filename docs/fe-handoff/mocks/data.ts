/**
 * DATA TIRUAN untuk pengembangan frontend. Bukan data MAGMA.
 * Bentuknya mengikuti src/kontrak dan contoh respons di dokumentasi MAGMA Open API v2.
 * Nilai level dan waktu di sini sengaja tidak mencerminkan keadaan sebenarnya.
 */
import type {
  Gempa,
  GunungApiDetail,
  GunungApiRingkas,
  HasilCekTitik,
  HasilCekWilayah,
  Langganan,
  Meta,
  TanggapanGerakanTanah,
  Wilayah,
} from "@/kontrak";
import { SUMBER } from "@/kontrak";

export const meta = (diperbaruiSumber: string | null, basi = false): Meta => ({
  sumber: SUMBER,
  diperbaruiSumber,
  diambil: "2026-12-10T14:21:03+07:00",
  basi,
  tautanSumber: "https://magma.esdm.go.id",
});

export const daftarGunungApi: GunungApiRingkas[] = [
  {
    kode: "LWK",
    nama: "Lewotobi Laki-laki",
    kabupaten: "Flores Timur",
    provinsi: "Nusa Tenggara Timur",
    titik: { lat: -8.542, lng: 122.775 },
    elevasi: 1584,
    level: { angka: 4, label: "Awas", teks: "Level IV (Awas)" },
    berlakuSejak: "2026-12-07",
    adaVona: true,
  },
  {
    kode: "MER",
    nama: "Merapi",
    kabupaten: "Sleman",
    provinsi: "DI Yogyakarta",
    titik: { lat: -7.542, lng: 110.446 },
    elevasi: 2968,
    level: { angka: 3, label: "Siaga", teks: "Level III (Siaga)" },
    berlakuSejak: "2026-11-04",
    adaVona: false,
  },
  {
    kode: "SMR",
    nama: "Semeru",
    kabupaten: "Lumajang",
    provinsi: "Jawa Timur",
    titik: { lat: -8.108, lng: 112.92 },
    elevasi: 3676,
    level: { angka: 3, label: "Siaga", teks: "Level III (Siaga)" },
    berlakuSejak: "2026-12-05",
    adaVona: true,
  },
  {
    kode: "KRA",
    nama: "Anak Krakatau",
    kabupaten: "Lampung Selatan",
    provinsi: "Lampung",
    titik: { lat: -6.102, lng: 105.423 },
    elevasi: 157,
    level: { angka: 2, label: "Waspada", teks: "Level II (Waspada)" },
    berlakuSejak: "2026-10-12",
    adaVona: false,
  },
  {
    // Contoh nama yang tidak cocok dengan volcano/list: kode null, tanpa tautan detail.
    kode: null,
    nama: "Ili Lewotolok",
    kabupaten: "Lembata",
    provinsi: "Nusa Tenggara Timur",
    titik: { lat: -8.272, lng: 123.505 },
    elevasi: 1423,
    level: { angka: 2, label: "Waspada", teks: "Level II (Waspada)" },
    berlakuSejak: null,
    adaVona: false,
  },
  {
    kode: "AGU",
    nama: "Agung",
    kabupaten: "Karangasem",
    provinsi: "Bali",
    titik: { lat: -8.343, lng: 115.508 },
    elevasi: 3142,
    level: { angka: 1, label: "Normal", teks: "Level I (Normal)" },
    berlakuSejak: "2026-03-01",
    adaVona: false,
  },
];

export const detailKra: GunungApiDetail = {
  ...daftarGunungApi[3],
  laporanTerakhir: {
    nomor: "202612042400",
    tanggal: "2026-12-04",
    periode: "00:00–24:00 WIB",
    visual: "Gunung api terlihat jelas hingga tertutup kabut 0-III. Asap kawah tidak teramati.",
    klimatologi: "Cuaca cerah hingga berawan, angin lemah hingga sedang ke arah utara dan timur laut.",
    gempa: [
      "1 kali gempa Low Frequency dengan amplitudo 8.0 mm dan lama gempa 11.0 detik.",
      "1 kali gempa Vulkanik Dangkal dengan amplitudo 32.0 mm dan lama gempa 10.0 detik.",
    ],
    rekomendasiHtml:
      "<ol><li>Masyarakat dan pengunjung tidak diperbolehkan memasuki wilayah dalam radius 2 km dari kawah aktif.</li></ol>",
    foto: null,
  },
  letusanTerakhir: null,
  vonaTerakhir: null,
  laporanKhusus: [],
  helicorder: null,
};

/** Detail tiruan untuk setiap gunung yang punya kode. Merapi dan Lewotobi diberi isi lebih lengkap. */
export function detailGunungApi(kode: string): GunungApiDetail | null {
  if (kode === "KRA") return detailKra;
  const g = daftarGunungApi.find((x) => x.kode === kode);
  if (!g) return null;
  const dasar: GunungApiDetail = {
    ...g,
    laporanTerakhir: {
      nomor: "202612100600",
      tanggal: "2026-12-10",
      periode: "00:00–06:00 WIB",
      visual: "Gunung api terlihat jelas. Asap kawah bertekanan lemah, putih, tipis, tinggi 50 m dari puncak (data tiruan).",
      klimatologi: "Cuaca cerah, angin lemah ke arah barat (data tiruan).",
      gempa: ["3 kali gempa Hembusan (data tiruan).", "1 kali gempa Vulkanik Dalam (data tiruan)."],
      rekomendasiHtml:
        "<ol><li>Masyarakat tidak beraktivitas dalam radius 3 km dari puncak (data tiruan).</li><li>Masyarakat agar mewaspadai bahaya lahar saat hujan di seputar gunung (data tiruan).</li></ol>",
      foto: null,
    },
    letusanTerakhir: null,
    vonaTerakhir: null,
    laporanKhusus: [],
    helicorder: null,
  };
  if (kode === "MER") {
    dasar.laporanTerakhir.gempa = [
      "45 kali gempa Guguran dengan amplitudo 3–18 mm (data tiruan).",
      "3 kali gempa Hybrid/Fase Banyak (data tiruan).",
      "1 kali gempa Vulkanik Dangkal (data tiruan).",
    ];
    dasar.laporanTerakhir.rekomendasiHtml =
      "<ol><li>Potensi bahaya saat ini berupa guguran lava dan awan panas pada sektor selatan–barat daya meliputi Sungai Boyong sejauh maksimal 5 km (data tiruan).</li>" +
      "<li>Pada sektor tenggara meliputi Sungai Woro sejauh maksimal 3 km dan Sungai Gendol 5 km (data tiruan).</li>" +
      "<li>Lontaran material vulkanik bila terjadi letusan eksplosif dapat menjangkau radius 3 km dari puncak (data tiruan).</li>" +
      "<li>Masyarakat agar mewaspadai bahaya lahar dan awan panas guguran terutama saat terjadi hujan di seputar Gunung Merapi (data tiruan).</li></ol>";
    dasar.laporanKhusus = [
      { judul: "Laporan Aktivitas Mingguan Gunung Merapi (data tiruan)", tanggal: "2026-12-05", tautan: "https://magma.esdm.go.id" },
    ];
  }
  if (kode === "LWK") {
    dasar.letusanTerakhir = {
      waktu: { lokal: "2026-12-09 21:14:00", zona: "WITA", iso: "2026-12-09T13:14:00Z" },
      tingkatAktivitas: "Level IV (Awas)",
      visual: "Tinggi kolom abu teramati 1.500 m di atas puncak, berwarna kelabu (data tiruan).",
      instrumental: "Terekam di seismogram dengan amplitudo maksimum 47 mm dan durasi 62 detik (data tiruan).",
      rekomendasi: "Masyarakat tidak melakukan aktivitas apa pun dalam radius 7 km dari pusat erupsi (data tiruan).",
    };
    dasar.vonaTerakhir = {
      nomor: "2026LWK51",
      terbit: { lokal: "2026-12-09 21:30:00", zona: "WITA", iso: "2026-12-09T13:30:00Z" },
      kodeWarnaPenerbangan: "ORANGE",
      ringkasan: "Abu vulkanik teramati setinggi sekitar 3.084 m di atas permukaan laut, bergerak ke barat (data tiruan).",
    };
  }
  return dasar;
}

export const gempaTerbaru: Gempa = {
  id: "tiruan-gempa-1",
  judul: "Tanggapan Kejadian Gempa Bumi (data tiruan)",
  waktuKejadian: { lokal: "2026-12-10 09:12:44", zona: "WIB", iso: "2026-12-10T02:12:44Z" },
  magnitudo: 5.1,
  kedalamanKm: 10,
  titik: { lat: -8.31, lng: 110.12 },
  lokasi: "Samudra Hindia, selatan Bantul",
  kotaTerdekat: "Bantul",
  intensitasMmi: null,
  berpotensiTsunami: false,
  deskripsiHtml: "<p>Deskripsi tiruan untuk pengembangan antarmuka.</p>",
  rekomendasiHtml: "<p>Rekomendasi tiruan untuk pengembangan antarmuka.</p>",
  peta: null,
};

export const provinsi: Wilayah[] = [
  { id: "34", nama: "DI YOGYAKARTA" },
  { id: "35", nama: "JAWA TIMUR" },
  { id: "53", nama: "NUSA TENGGARA TIMUR" },
];

export const cekTitikMerapi: HasilCekTitik = {
  jenis: "titik",
  provinsi: "JAWA TENGAH",
  kabupaten: "MAGELANG",
  krb: {
    gunung: daftarGunungApi[1],
    tingkat: 2,
    keterangan: "Kawasan Rawan Bencana II (data tiruan)",
    jarakKePuncakKm: 9.4,
  },
  pemodelan: null,
  gerakanTanah: { tingkat: "Tinggi", keterangan: "Zona kerentanan gerakan tanah tinggi (data tiruan)" },
  gempa: { kelas: "Kawasan Rawan Bencana Gempabumi Rendah", keterangan: "MMI < VI (data tiruan)" },
  tsunami: null,
  gunungTerdekat: [{ ...daftarGunungApi[1], jarakKm: 9.4 }],
  rekomendasiHtml: "<p>Rekomendasi tiruan dari VAR terbaru.</p>",
};

export const kabupaten: Record<string, Wilayah[]> = {
  "34": [
    { id: "3404", nama: "KABUPATEN SLEMAN" },
    { id: "3402", nama: "KABUPATEN BANTUL" },
    { id: "3471", nama: "KOTA YOGYAKARTA" },
  ],
  "35": [{ id: "3508", nama: "KABUPATEN LUMAJANG" }],
  "53": [{ id: "5306", nama: "KABUPATEN FLORES TIMUR" }],
};

export const kecamatan: Record<string, Wilayah[]> = {
  "3404": [
    { id: "340409", nama: "CANGKRINGAN" },
    { id: "340408", nama: "PAKEM" },
    { id: "340410", nama: "TURI" },
    { id: "340401", nama: "DEPOK" },
  ],
  "3402": [{ id: "340201", nama: "BANTUL" }],
  "3471": [{ id: "347101", nama: "GONDOKUSUMAN" }],
  "3508": [{ id: "350817", nama: "PRONOJIWO" }],
  "5306": [{ id: "530608", nama: "WULANGGITANG" }],
};

export const gerakanTanahSleman: TanggapanGerakanTanah = {
  id: "tiruan-gt-1",
  judul: "Tanggapan Gerakan Tanah di Kec. Cangkringan (data tiruan)",
  waktu: { lokal: "2026-12-08 16:30:00", zona: "WIB", iso: "2026-12-08T16:30:00+0700" },
  diperbarui: "2026-12-09 08:00:00",
  titik: { lat: -7.61, lng: 110.45 },
  provinsi: "DI Yogyakarta",
  kabupaten: "Sleman",
  kecamatan: "Cangkringan",
  kelurahan: "Umbulharjo",
  deskripsi: "Longsoran tebing setinggi 4 meter menutup sebagian jalan desa setelah hujan deras. Deskripsi tiruan untuk pengembangan antarmuka…",
  kerentanan: null,
  rekomendasi: null,
  foto: null,
};

export const cekWilayah = (idKecamatan: string): HasilCekWilayah => {
  const nama = Object.values(kecamatan).flat().find((k) => k.id === idKecamatan)?.nama ?? "TIDAK DIKENAL";
  const diSleman = idKecamatan.startsWith("3404");
  return {
    jenis: "wilayah",
    kecamatan: nama,
    kabupaten: diSleman ? "Sleman" : "Bantul",
    provinsi: "DI Yogyakarta",
    gunungApi: diSleman ? [daftarGunungApi[1]] : [],
    gerakanTanahTerbaru: diSleman ? [gerakanTanahSleman] : [],
  };
};

/** Kunci publik VAPID khusus data tiruan (pasangan privatnya sudah dibuang). Backend memakai kuncinya sendiri. */
export const kunciPublikTiruan = "BP4bn2J7cpgCg_MtHBcGxnotKPd_FcW5TYQq_vFEGhxva4WF265nC9xgq_kyEQa6A84dy_dgaxDrEKuHp5buDOg";

export const langgananTiruan = (wilayah: string, jenis: Langganan["jenis"], menerimaGempa: boolean): Langganan => ({
  id: crypto.randomUUID(),
  wilayah,
  ringkasanZona: menerimaGempa ? "KRB II Merapi · kerentanan gerakan tanah tinggi (data tiruan)" : null,
  jenis,
  menerimaGempa,
  dibuat: new Date().toISOString(),
  kabarTerakhir: null,
});
