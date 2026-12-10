/**
 * Mock Upstream bergaya mentah MAGMA Open API v2 (untuk mode `mock` & unit test).
 * Sengaja mencakup seluruh 15 quirk MAGMA v2 (Pag-A/B/C, jam 12-21-00, tanggal d-m-Y,
 * volcano_advisory terpisah, titik pesisir null, tsunami.tahun numerik, nama tidak cocok,
 * CAP XML Atom/VONA/VEN dengan <polygon>) agar normalizer asli selalu teruji penuh.
 */

export const MOCK_VOLCANO_LIST = [
  {
    ga_code: "LWK",
    smithsonian_id: 264180,
    ga_nama_gapi: "Lewotobi Laki-laki",
    ga_kab_gapi: "Flores Timur",
    ga_prov_gapi: "Nusa Tenggara Timur",
    ga_koter_gapi: "Larantuka",
    ga_elev_gapi: 1584,
    ga_lat_gapi: -8.542,
    ga_lon_gapi: 122.775,
    ga_status: 4,
    has_vona: true,
    url: "https://magma.esdm.go.id/v1/gunung-api/informasi-letusan",
    since: { date: "2026-12-07", timezone_type: 8, timezone: "Asia/Makassar" },
  },
  {
    ga_code: "MER",
    smithsonian_id: 263250,
    ga_nama_gapi: "Merapi",
    ga_kab_gapi: "Sleman, Magelang, Boyolali, Klaten",
    ga_prov_gapi: "DI Yogyakarta, Jawa Tengah",
    ga_koter_gapi: "Yogyakarta",
    ga_elev_gapi: 2968,
    ga_lat_gapi: -7.542,
    ga_lon_gapi: 110.446,
    ga_status: 3,
    has_vona: false,
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan",
    since: { date: "2026-11-04", timezone_type: 7, timezone: "Asia/Jakarta" },
  },
  {
    ga_code: "SMR",
    smithsonian_id: 263300,
    ga_nama_gapi: "Semeru",
    ga_kab_gapi: "Lumajang, Malang",
    ga_prov_gapi: "Jawa Timur",
    ga_koter_gapi: "Lumajang",
    ga_elev_gapi: 3676,
    ga_lat_gapi: -8.108,
    ga_lon_gapi: 112.92,
    ga_status: 3,
    has_vona: true,
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan",
    since: { date: "2026-12-05", timezone_type: 7, timezone: "Asia/Jakarta" },
  },
  {
    ga_code: "KRA",
    smithsonian_id: 262000,
    ga_nama_gapi: "Anak Krakatau",
    ga_kab_gapi: "Lampung Selatan",
    ga_prov_gapi: "Lampung",
    ga_koter_gapi: "Kalianda",
    ga_elev_gapi: 157,
    ga_lat_gapi: -6.102,
    ga_lon_gapi: 105.423,
    ga_status: 2,
    has_vona: false,
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan",
    since: { date: "2026-10-12", timezone_type: 7, timezone: "Asia/Jakarta" },
  },
  {
    ga_code: "AGU",
    smithsonian_id: 264020,
    ga_nama_gapi: "Agung",
    ga_kab_gapi: "Karangasem",
    ga_prov_gapi: "Bali",
    ga_koter_gapi: "Amlapura",
    ga_elev_gapi: 3142,
    ga_lat_gapi: -8.343,
    ga_lon_gapi: 115.508,
    ga_status: 1,
    has_vona: false,
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan",
    since: { date: "2026-03-01", timezone_type: 8, timezone: "Asia/Makassar" },
  },
];

export const MOCK_STATUS_DATE = {
  url: "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
  latest: [
    {
      level: 4,
      status: "Level IV (Awas)",
      jumlah: 1,
      daftar_gunungapi: [{ name: "Lewotobi Laki-laki", date: "2026-12-07" }],
    },
    {
      level: 3,
      status: "Level III (Siaga)",
      jumlah: 2,
      daftar_gunungapi: [
        { name: "Merapi", date: "2026-11-04" },
        { name: "Semeru", date: "2026-12-05" },
      ],
    },
    {
      level: 2,
      status: "Level II (Waspada)",
      jumlah: 2,
      daftar_gunungapi: [
        { name: "Anak Krakatau", date: "2026-10-12" },
        // Quirk #13: sengaja tidak ada di MOCK_VOLCANO_LIST untuk uji kode: null
        { name: "Gunung Tanpa Kode", date: "2026-11-20" },
      ],
    },
    {
      level: 1,
      status: "Level I (Normal)",
      jumlah: 1,
      daftar_gunungapi: [{ name: "Agung", date: "2026-03-01" }],
    },
  ],
};

export const MOCK_VAR_ALL = [
  {
    gunung_api: {
      code: "MER",
      nama: "Merapi",
      status: 3,
      koordinat: { latitude: -7.542, longitude: 110.446 },
      elevation: 2968,
    },
    laporan_terakhir: {
      noticenumber: "202612100600",
      tanggal: "2026-12-10",
      dibuat_oleh: "Pos Pengamatan Gunung Merapi - Kaliurang",
      visual: {
        deskripsi: "Gunung api terlihat jelas hingga tertutup kabut 0-II.",
        lainnya: "Asap kawah putih tipis tinggi 50 m di atas puncak.",
        foto: "https://vsi.esdm.go.id/gallery/merapi-20261210.jpg",
      },
      klimatologi: {
        deskripsi: "Cuaca cerah hingga berawan, angin lemah ke arah barat.",
      },
      gempa: {
        deskripsi: [
          "45 kali gempa Guguran dengan amplitudo 3-18 mm dan lama gempa 25-110 detik.",
          "3 kali gempa Hembusan dengan amplitudo 2-6 mm.",
          "1 kali gempa Vulkanik Dangkal dengan amplitudo 15 mm.",
          "2 kali gempa Tektonik Lokal dengan amplitudo 8 mm.",
        ],
        grafik: "", // Quirk #2: selalu ""
      },
      rekomendasi:
        '<ol><li>Potensi bahaya saat ini berupa guguran lava dan awan panas pada sektor selatan-barat daya meliputi Sungai Boyong sejauh maksimal 5 km.</li><li>Pada sektor tenggara meliputi Sungai Woro sejauh maksimal 3 km dan Sungai Gendol 5 km.</li><li>Masyarakat agar mewaspadai bahaya lahar saat terjadi hujan di seputar Gunung Merapi.</li></ol><script>alert("xss")</script>',
    },
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan/MER",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/laporan/MER" },
  },
  {
    gunung_api: {
      code: "LWK",
      nama: "Lewotobi Laki-laki",
      status: 4,
      koordinat: { latitude: -8.542, longitude: 122.775 },
      elevation: 1584,
    },
    laporan_terakhir: {
      noticenumber: "202612100600",
      tanggal: "2026-12-10",
      dibuat_oleh: "Pos Pengamatan Gunung Lewotobi Laki-laki",
      visual: {
        deskripsi: "Teramati kolom abu kelabu setinggi 1.200 m di atas puncak.",
        lainnya: "-",
        foto: "https://magma.vsi.esdm.go.id/img/lwk-20261210.jpg",
      },
      klimatologi: { deskripsi: "Cuaca berawan, angin sedang ke arah barat." },
      gempa: {
        deskripsi: [
          "18 kali gempa Guguran dengan amplitudo 4-15 mm.",
          "12 kali gempa Hembusan dengan amplitudo 5-20 mm.",
          "4 kali gempa Vulkanik Dalam dengan amplitudo 12 mm.",
        ],
        grafik: "",
      },
      rekomendasi:
        "<ol><li>Masyarakat tidak melakukan aktivitas apa pun dalam radius 7 km dari pusat erupsi Gunung Lewotobi Laki-laki.</li></ol>",
    },
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan/LWK",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/laporan/LWK" },
  },
  {
    gunung_api: {
      code: "SMR",
      nama: "Semeru",
      status: 3,
      koordinat: { latitude: -8.108, longitude: 112.92 },
      elevation: 3676,
    },
    laporan_terakhir: {
      noticenumber: "202612100600",
      tanggal: "2026-12-10",
      dibuat_oleh: "Pos Pengamatan Gunung Semeru - Gunung Sawur",
      visual: {
        deskripsi: "Gunung api terlihat jelas, teramati letusan asap putih kelabu.",
        lainnya: "-",
        foto: null,
      },
      klimatologi: { deskripsi: "Cerah hingga berawan." },
      gempa: {
        deskripsi: ["22 kali gempa Guguran.", "9 kali gempa Hembusan."],
        grafik: "",
      },
      rekomendasi:
        "<ol><li>Tidak melakukan aktivitas apa pun di sektor tenggara sepanjang Besuk Kobokan sejauh 13 km dari puncak.</li></ol>",
    },
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan/SMR",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/laporan/SMR" },
  },
  {
    gunung_api: {
      code: "KRA",
      nama: "Anak Krakatau",
      status: 2,
      koordinat: { latitude: -6.102, longitude: 105.423 },
      elevation: 157,
    },
    laporan_terakhir: {
      noticenumber: "202612092400",
      tanggal: "2026-12-09",
      dibuat_oleh: "Pos Pengamatan Gunung Anak Krakatau - Pasauran",
      visual: {
        deskripsi: "Gunung api terlihat jelas hingga tertutup kabut 0-III.",
        lainnya: "Asap kawah tidak teramati.",
        foto: null,
      },
      klimatologi: { deskripsi: "Cuaca cerah hingga berawan, angin lemah ke arah utara." },
      gempa: {
        deskripsi: ["1 kali gempa Vulkanik Dangkal dengan amplitudo 32.0 mm."],
        grafik: "",
      },
      rekomendasi:
        "<ol><li>Masyarakat dan pengunjung tidak diperbolehkan memasuki wilayah dalam radius 2 km dari kawah aktif.</li></ol>",
    },
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan/KRA",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/laporan/KRA" },
  },
  {
    gunung_api: {
      code: "AGU",
      nama: "Agung",
      status: 1,
      koordinat: { latitude: -8.343, longitude: 115.508 },
      elevation: 3142,
    },
    laporan_terakhir: {
      noticenumber: "202612092400",
      tanggal: "2026-12-09",
      dibuat_oleh: "Pos Pengamatan Gunung Agung - Rendang",
      visual: { deskripsi: "Gunung terlihat jelas.", lainnya: "-", foto: null },
      klimatologi: { deskripsi: "Cerah, angin tenang." },
      gempa: { deskripsi: ["1 kali gempa Tektonik Lokal."], grafik: "" },
      rekomendasi:
        "<ol><li>Masyarakat di sekitar Gunung Agung dapat beraktivitas normal.</li></ol>",
    },
    url: "https://magma.esdm.go.id/v1/gunung-api/laporan/AGU",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/laporan/AGU" },
  },
];

export const MOCK_VAR_FILTER_MER = {
  // Quirk #3 Pag-B datar
  current_page: 1,
  last_page: 1,
  per_page: 15,
  total: 3,
  data: [
    MOCK_VAR_ALL[0],
    {
      gunung_api: { code: "MER", nama: "Merapi", status: 3 },
      laporan_terakhir: {
        noticenumber: "202612091800",
        tanggal: "2026-12-09",
        dibuat_oleh: "Pos Pengamatan Gunung Merapi - Kaliurang",
        visual: { deskripsi: "Terlihat jelas.", lainnya: "-", foto: null },
        klimatologi: { deskripsi: "Berawan." },
        gempa: {
          deskripsi: [
            "38 kali gempa Guguran dengan amplitudo 3-16 mm.",
            "2 kali gempa Hembusan.",
            "1 kali gempa Vulkanik Dalam.",
          ],
          grafik: "",
        },
        rekomendasi: "<ol><li>Jauhi radius 5 km Sungai Boyong.</li></ol>",
      },
    },
    {
      gunung_api: { code: "MER", nama: "Merapi", status: 2 },
      laporan_terakhir: {
        noticenumber: "202612082400",
        tanggal: "2026-12-08",
        dibuat_oleh: "Pos Pengamatan Gunung Merapi - Babadan",
        visual: { deskripsi: "Berkabut.", lainnya: "-", foto: null },
        klimatologi: { deskripsi: "Hujan ringan." },
        gempa: {
          deskripsi: ["29 kali gempa Guguran.", "4 kali gempa Hembusan."],
          grafik: "",
        },
        rekomendasi: "<ol><li>Waspadai lahar hujan.</li></ol>",
      },
    },
  ],
};

export const MOCK_VEN_ITEMS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    code_ga: "LWK",
    nama_gunung_api: "Lewotobi Laki-laki",
    latitude: -8.542,
    longitude: 122.775,
    elevation: 1584,
    local_date: "2026-12-09",
    local_time: "21:14:00",
    local_datetime: "2026-12-09 21:14:00",
    time_zone: "WITA",
    iso_datetime: "2026-12-09T13:14:00Z",
    foto: "https://vsi.esdm.go.id/gallery/ven-lwk.jpg",
    tingkat_aktivitas: "Level IV (Awas)",
    rekomendasi:
      "Masyarakat tidak melakukan aktivitas apa pun dalam radius 7 km dari pusat erupsi.",
    deskripsi: {
      visual: "Tinggi kolom abu teramati 1.500 m di atas puncak, berwarna kelabu.",
      instrumental: "Terekam di seismogram dengan amplitudo maksimum 47 mm dan durasi 62 detik.",
    },
    pelapor: "Pos Pengamatan Lewotobi",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/informasi-letusan" },
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    code_ga: "MER",
    nama_gunung_api: "Merapi",
    latitude: -7.542,
    longitude: 110.446,
    elevation: 2968,
    local_date: "2026-12-08",
    local_time: "14:20:00",
    local_datetime: "2026-12-08 14:20:00",
    time_zone: "WIB",
    iso_datetime: "2026-12-08T07:20:00Z",
    foto: null,
    tingkat_aktivitas: "Level III (Siaga)",
    rekomendasi: "Masyarakat menjauhi alur sungai berhulu Merapi sejauh 5 km.",
    deskripsi: {
      visual: "Awan panas guguran mengarah ke barat daya sejauh 2.000 m.",
      instrumental: "Amplitudo 35 mm durasi 120 detik.",
    },
    pelapor: "BPPTKG Yogyakarta",
    share: { url: "https://magma.esdm.go.id/v1/gunung-api/informasi-letusan" },
  },
];

export const MOCK_VONA_ITEMS = [
  {
    uuid: "33333333-3333-4333-8333-333333333333",
    noticenumber: "2026LWK51",
    issued: "2026-12-09 21:30:00",
    issued_utc: "2026-12-09 13:30:00",
    code_id: "LWK",
    smithsonian_id: 264180,
    volcano: "Lewotobi Laki-laki",
    cu_code: "ORANGE",
    prev_code: "YELLOW",
    vch_other: "West",
    description:
      "Volcanic ash cloud observed at 3,084 m above sea level moving to the West.",
    volcano_information: { code: "LWK", name: "Lewotobi Laki-laki" },
    share: { url: "https://magma.esdm.go.id/v1/vona" },
  },
  {
    uuid: "44444444-4444-4444-8444-444444444444",
    noticenumber: "2026MER12",
    issued: "2026-12-08 14:35:00",
    issued_utc: "2026-12-08 07:35:00",
    code_id: "MER",
    smithsonian_id: 263250,
    volcano: "Merapi",
    cu_code: "ORANGE",
    prev_code: "YELLOW",
    vch_other: "Southwest",
    description: "Ash plume moving Southwest toward Magelang.",
    volcano_information: { code: "MER", name: "Merapi" },
    share: { url: "https://magma.esdm.go.id/v1/vona" },
  },
  {
    uuid: "55555555-5555-4555-8555-555555555555",
    noticenumber: "2026MER11",
    issued: "2026-11-20 09:00:00",
    issued_utc: "2026-11-20 02:00:00",
    code_id: "MER",
    smithsonian_id: 263250,
    volcano: "Merapi",
    cu_code: "YELLOW",
    prev_code: "GREEN",
    vch_other: "West",
    description: "Weak ash emission drifting West.",
    volcano_information: { code: "MER", name: "Merapi" },
    share: { url: "https://magma.esdm.go.id/v1/vona" },
  },
];

export const MOCK_HELICORDER: Record<string, unknown> = {
  MER: {
    success: true,
    data: {
      total: 1,
      offset: 0,
      limit: 1,
      data: [
        {
          id: "hel-mer-1",
          volcano_code: "MER",
          volcano_name: "Merapi",
          scnl: "MEPAS_EHZ_VG_00",
          station: "MEPAS (Pasarbubar)",
          channel: "EHZ",
          preview: {
            url: "https://vsi.esdm.go.id/helicorder/MEPAS_EHZ_VG_00.png",
            original_file_name: "MEPAS_EHZ_VG_00.png",
          },
        },
      ],
    },
  },
};

export const MOCK_VISUAL: Record<string, unknown> = {
  MER: {
    success: true,
    data: {
      total: 2,
      offset: 0,
      limit: 20,
      data: [
        {
          id: "MER:KLG:CCTV:0",
          volcano_code: "MER",
          volcano_name: "Merapi",
          station: "Kaliurang",
          sensor: "CCTV",
          captured_at: "2026-12-10T14:18:00+07:00",
          urls: ["https://vsi.esdm.go.id/visual/merapi-klg-cctv.jpg"],
        },
        {
          id: "MER:BBD:THERMAL:0",
          volcano_code: "MER",
          volcano_name: "Merapi",
          station: "Babadan",
          sensor: "THERMAL",
          captured_at: "2026-12-10T14:15:00+07:00",
          urls: ["https://magma.vsi.esdm.go.id/visual/merapi-bbd-thermal.jpg"],
        },
      ],
    },
  },
};

export const MOCK_PRESS_RELEASES = [
  {
    id: "66666666-6666-4666-8666-666666666666",
    title: "Laporan Aktivitas Mingguan Gunung Merapi Periode 1–7 Desember 2026",
    route: "laporan-mingguan-merapi-des-2026",
    letter_number: "123/BGV.01/2026",
    date: "2026-12-08T03:00:00Z",
    author: "BPPTKG PVMBG",
    volcano: { code: "MER", name: "Merapi" },
    thumbnail: "https://vsi.esdm.go.id/press/merapi-thumb.jpg",
    detail_url: "https://magma.esdm.go.id/v1/press-release/laporan-mingguan-merapi-des-2026",
    content:
      "<p>Aktivitas Gunung Merapi masih berada pada <strong>Level III (Siaga)</strong>.</p><script>evil()</script>",
    categories: ["Gunung Api"],
    tags: ["Merapi", "Siaga"],
    documents: [
      {
        name: "Lampiran PDF Resmi",
        url: "https://magma.esdm.go.id/files/merapi-des-2026.pdf",
      },
    ],
    maps: [
      {
        name: "Peta KRB Merapi",
        url: "https://vsi.esdm.go.id/press/krb-merapi.png",
        caption: "Peta Kawasan Rawan Bencana Gunung Merapi",
      },
    ],
    images: [
      {
        name: "Kubah Lava Barat Daya",
        url: "https://vsi.esdm.go.id/press/kubah-merapi.jpg",
        caption: "Pengamatan visual kubah lava",
      },
    ],
  },
];

export const MOCK_EARTHQUAKES = [
  {
    id: "77777777-7777-4777-8777-777777777777",
    judul: "Tanggapan Kejadian Gempa Bumi Selatan Bantul M 5.1",
    deskripsi: "<p>Gempa bumi terjadi di selatan Bantul dengan mekanisme sesar naik.</p>",
    rekomendasi:
      "<ol><li>Masyarakat diimbau tetap tenang dan mengikuti arahan BPBD setempat.</li></ol>",
    date: "2026-12-10",
    local_datetime: "2026-12-10 09:12:44",
    time_zone: "WIB",
    iso_datetime: "2026-12-10T09:12:44+07:00",
    magnitude: 5.1,
    kedalaman: 10,
    latitude: -8.31,
    longitude: 110.12,
    lokasi: "Samudra Hindia, selatan Bantul",
    kota_terdekat: "Bantul",
    intensitas: "III MMI",
    berpotensi_tsunami: false,
    thumbnail: "https://vsi.esdm.go.id/gempa/bantul-m51.png",
    share: { url: "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian" },
  },
  {
    id: "88888888-8888-4888-8888-888888888888",
    judul: "Tanggapan Kejadian Gempa Bumi Laut Maluku M 6.4",
    deskripsi: "<p>Gempa bumi tektonik dangkal di Laut Maluku.</p>",
    rekomendasi: "<p>Waspadai kemungkinan gempa susulan.</p>",
    date: "2026-12-09",
    local_datetime: "2026-12-09 18:45:10",
    time_zone: "WIB",
    iso_datetime: "2026-12-09T18:45:10+07:00",
    magnitude: 6.4,
    kedalaman: 15,
    latitude: 0.42,
    longitude: 126.15,
    lokasi: "Laut Maluku",
    kota_terdekat: "Ternate",
    intensitas: null,
    berpotensi_tsunami: true,
    thumbnail: null,
    share: { url: "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian" },
  },
];

export const MOCK_GROUND_MOVEMENTS = [
  {
    id: "99999999-9999-4999-8999-999999999999",
    judul: "Tanggapan Gerakan Tanah di Kec. Cangkringan, Kab. Sleman",
    pelapor: "Tim Tanggap Darurat PVMBG",
    local_datetime: "2026-12-08 16:30:00",
    updated_at: "2026-12-09 08:00:00",
    time_zone: "WIB",
    iso_datetime: "2026-12-08T16:30:00+07:00",
    latitude: -7.61,
    longitude: 110.45,
    provinsi: "DI Yogyakarta",
    kabupaten_kota: "Sleman",
    kecamatan: "Cangkringan",
    kelurahan: "Umbulharjo",
    deskripsi:
      "Longsoran tebing setinggi 4 meter menutup sebagian jalan desa setelah hujan deras. Lokasi termasuk Zona Kerentanan Gerakan Tanah Menengah hingga Tinggi.",
    kerentanan: null,
    rekomendasi: null,
    thumbnail: "https://vsi.esdm.go.id/gt/sleman-cangkringan.jpg",
    share: { url: "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian" },
  },
];

// Quirk #4, #5, #6: ground-movement/:id tanpa koordinat & wilayah, kerentanan: [], jam 16-30-00
export const MOCK_GROUND_MOVEMENT_DETAIL: Record<string, unknown> = {
  "99999999-9999-4999-8999-999999999999": {
    success: true,
    data: {
      laporan: {
        id: "99999999-9999-4999-8999-999999999999",
        peta: null,
        pelapor: "Tim Tanggap Darurat PVMBG",
        judul: "Tanggapan Gerakan Tanah di Kec. Cangkringan, Kab. Sleman",
        local_date: "2026-12-08",
        local_time: "16-30-00",
        local_datetime: "2026-12-08 16-30-00",
        time_zone: "WIB",
        iso_datetime: "2026-12-08T16:30:00+07:00",
        updated_at: "2026-12-09 08:00:00",
        tingkat_kerentanan: [],
        deskripsi:
          "<p>Longsoran tebing setinggi 4 meter menutup sebagian jalan desa setelah hujan deras. Berdasarkan peta PVMBG, lokasi masuk dalam Zona Kerentanan Gerakan Tanah Menengah hingga Tinggi.</p>",
        foto_kejadian: "https://vsi.esdm.go.id/gt/sleman-cangkringan.jpg",
        foto_sosialisasi: null,
      },
      rekomendasi: null,
      share: { url: "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian" },
    },
  },
};

export const MOCK_PROVINCES = [
  { id: "34", name: "DI YOGYAKARTA" },
  { id: "35", name: "JAWA TIMUR" },
  { id: "53", name: "NUSA TENGGARA TIMUR" },
];

export const MOCK_CITIES: Record<string, Array<{ id: string; name: string }>> = {
  "34": [
    { id: "3404", name: "KABUPATEN SLEMAN" },
    { id: "3402", name: "KABUPATEN BANTUL" },
    { id: "3471", name: "KOTA YOGYAKARTA" },
  ],
  "35": [{ id: "3508", name: "KABUPATEN LUMAJANG" }],
  "53": [{ id: "5306", name: "KABUPATEN FLORES TIMUR" }],
};

export const MOCK_DISTRICTS: Record<string, Array<{ id: string; name: string }>> = {
  "3404": [
    { id: "340409", name: "CANGKRINGAN" },
    { id: "340408", name: "PAKEM" },
    { id: "340410", name: "TURI" },
    { id: "340401", name: "DEPOK" },
  ],
  "3402": [{ id: "340201", name: "BANTUL" }],
  "3471": [{ id: "347101", name: "GONDOKUSUMAN" }],
  "3508": [{ id: "350817", name: "PRONOJIWO" }],
  "5306": [{ id: "530608", name: "WULANGGITANG" }],
};

export const MOCK_HOME_ESDM = {
  gunung_api: {
    original: [
      {
        level: 4,
        status: "Level IV (Awas)",
        jumlah: 1,
        daftar_gunungapi: [{ name: "Lewotobi Laki-laki", date: "07-12-2026" }], // Quirk #7: d-m-Y
      },
      {
        level: 3,
        status: "Level III (Siaga)",
        jumlah: 2,
        daftar_gunungapi: [
          { name: "Merapi", date: "04-11-2026" },
          { name: "Semeru", date: "05-12-2026" },
        ],
      },
    ],
  },
  gerakan_tanah: {
    lokasi: "Kec. Cangkringan, Kab. Sleman, DI Yogyakarta",
    date: "08-12-2026",
    url: "https://magma.esdm.go.id/v1/gerakan-tanah",
    zone: "WIB",
  },
  gempa_bumi: {
    lokasi: "Samudra Hindia, selatan Bantul",
    date: "10-12-2026",
    url: "https://magma.esdm.go.id/v1/gempabumi-tsunami",
    zone: "WIB",
  },
};

export const MOCK_REKTEK = {
  lapsus: {
    date: "2026-12-08",
    context: "Laporan Aktivitas Mingguan Gunung Merapi",
    url: "https://magma.esdm.go.id/v1/press-release/laporan-mingguan-merapi-des-2026",
  },
  "gerakan-tanah": {
    date: "2026-12-08",
    context: "Tanggapan Gerakan Tanah di Kec. Cangkringan, Sleman",
    url: "https://magma.esdm.go.id/v1/gerakan-tanah",
  },
  "analisis-geologi": {
    date: "2026-12-10",
    context: "Kajian Kejadian Gempa Bumi Selatan Bantul M 5.1",
    url: "https://magma.esdm.go.id/v1/gempabumi-tsunami",
  },
};

export const MOCK_STATISTICS = {
  var: 294,
  ven: 14,
  vona: 19,
};

export const MOCK_CAP_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>urn:magma:cap:feed</id>
  <title>MAGMA Indonesia CAP Feed</title>
  <updated>2026-12-10T07:00:00Z</updated>
  <entry>
    <id>urn:magma:vona:2026LWK51</id>
    <title>VONA Lewotobi Laki-laki ORANGE</title>
    <updated>2026-12-09T13:30:00Z</updated>
    <link rel="alternate" type="application/cap+xml" href="https://vsi.esdm.go.id/data/api/public/cap/vona/2026LWK51" />
  </entry>
  <entry>
    <id>urn:magma:ven:22222222-2222-4222-8222-222222222222</id>
    <title>VEN Merapi Eruption Notice</title>
    <updated>2026-12-08T07:20:00Z</updated>
    <link rel="alternate" type="application/cap+xml" href="https://vsi.esdm.go.id/data/api/public/cap/ven/22222222-2222-4222-8222-222222222222" />
  </entry>
</feed>`;

export const MOCK_CAP_VONA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>2026LWK51</identifier>
  <sender>vona@vsi.esdm.go.id</sender>
  <sent>2026-12-09T13:30:00+00:00</sent>
  <info>
    <language>en-US</language>
    <event>Volcanic Ash</event>
    <headline>VONA Lewotobi Laki-laki ORANGE</headline>
    <description>Volcanic ash cloud observed at 3,084 m ASL moving West.</description>
    <instruction>Avoid volcanic ash fall area.</instruction>
    <parameter><valueName>aviation_color_code</valueName><value>ORANGE</value></parameter>
    <parameter><valueName>ash_height_m</valueName><value>1500</value></parameter>
    <parameter><valueName>ash_direction</valueName><value>West</value></parameter>
    <area>
      <areaDesc>Lewotobi Laki-laki, Flores Timur</areaDesc>
      <circle>-8.542,122.775 25</circle>
      <geocode><valueName>smithsonian</valueName><value>264180</value></geocode>
    </area>
  </info>
</alert>`;

export const MOCK_CAP_VEN_MER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>22222222-2222-4222-8222-222222222222</identifier>
  <sender>ven@vsi.esdm.go.id</sender>
  <sent>2026-12-08T14:20:00+07:00</sent>
  <info>
    <language>id-ID</language>
    <event>Volcanic Eruption</event>
    <headline>Letusan Gunung Merapi</headline>
    <description>Terjadi awan panas guguran Gunung Merapi mengarah ke barat daya.</description>
    <instruction>Masyarakat menjauhi sektor selatan-barat daya sejauh 5 km.</instruction>
    <parameter><valueName>alert_level</valueName><value>Level III (Siaga)</value></parameter>
    <area>
      <areaDesc>Merapi, Sleman</areaDesc>
      <polygon>-7.542,110.446 -7.585,110.410 -7.595,110.446 -7.542,110.446</polygon>
      <geocode><valueName>smithsonian</valueName><value>263250</value></geocode>
    </area>
  </info>
</alert>`;

export function getMockMyLocation(lat: number, lng: number): Record<string, unknown> {
  // Titik pesisir untuk menguji Quirk #14 (provinsi/kab_kota null & tsunami.tahun numerik)
  if (lat <= -8.0 && lng >= 109.5 && lng <= 111.0) {
    return {
      success: true,
      data: {
        provinsi: null,
        kab_kota: null,
        volcano: null,
        volcano_advisory: {
          namobj: "Pemodelan Lahar Merapi",
          remark: "Area pemodelan aliran, survei deliniasi akurat masih berlangsung.",
          indga: 0,
        },
        ground_movement: null,
        earthquake: { kelas: "Menengah", namobj: "MMI VI-VII" },
        tsunami: { unsur: "Tinggi", wilayah: "Pantai Selatan DIY", tahun: 2024 },
      },
    };
  }

  // Dekat Merapi (Cangkringan / Magelang)
  if (lat >= -7.75 && lat <= -7.35 && lng >= 110.2 && lng <= 110.65) {
    return {
      success: true,
      data: {
        provinsi: "DI YOGYAKARTA",
        kab_kota: "KABUPATEN SLEMAN",
        volcano: {
          id: 1,
          namobj: "Merapi",
          remark: "Kawasan Rawan Bencana II Gunung Merapi",
          indga: 2,
        },
        volcano_advisory: null,
        ground_movement: {
          unsur: "Tinggi",
          keterangan: "Zona kerentanan gerakan tanah tinggi",
        },
        earthquake: {
          kelas: "Kawasan Rawan Bencana Gempabumi Menengah",
          namobj: "MMI VI-VII",
        },
        tsunami: null,
      },
    };
  }

  // Titik di luar semua zona (mis. Jakarta)
  return {
    success: true,
    data: {
      provinsi: "DKI JAKARTA",
      kab_kota: "KOTA JAKARTA PUSAT",
      volcano: null,
      volcano_advisory: null,
      ground_movement: null,
      earthquake: {
        kelas: "Kawasan Rawan Bencana Gempabumi Rendah",
        namobj: "MMI < VI",
      },
      tsunami: null,
    },
  };
}
