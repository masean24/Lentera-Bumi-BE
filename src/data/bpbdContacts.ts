import type { KontakLembaga } from "../types.js";

/**
 * Direktori nomor kontak darurat BPBD resmi (terverifikasi dari situs pemerintah .go.id & BNPB).
 * Kode wilayah 4-digit mengikuti kode BPS yang digunakan oleh endpoint `/api/wilayah/kabupaten` MAGMA.
 * Tidak ada nomor karangan/tebakan: bila kabupaten belum terdaftar, sistem menampilkan BPBD Provinsi
 * (jika tersedia) dan nomor darurat nasional 112 / 117 / 115 / 119.
 */

export const SUMBER_DIREKTORI_BPBD =
  "Direktori publik situs resmi BPBD pemerintah daerah (.go.id) dan BNPB";

export const DARURAT_NASIONAL: KontakLembaga[] = [
  {
    nama: "Panggilan Darurat Nasional",
    tingkat: "nasional",
    telepon: "112",
    teleponTel: "112",
    whatsapp: null,
    whatsappWa: null,
    situsResmi: "https://layanan112.komdigi.go.id",
    catatan: "Bebas pulsa 24 jam (terhubung layanan kedaruratan daerah).",
  },
  {
    nama: "Call Center BNPB",
    tingkat: "nasional",
    telepon: "117",
    teleponTel: "117",
    whatsapp: null,
    whatsappWa: null,
    situsResmi: "https://bnpb.go.id",
    catatan: "Badan Nasional Penanggulangan Bencana.",
  },
  {
    nama: "Basarnas (SAR)",
    tingkat: "nasional",
    telepon: "115",
    teleponTel: "115",
    whatsapp: null,
    whatsappWa: null,
    situsResmi: "https://basarnas.go.id",
    catatan: "Pencarian dan pertolongan darurat.",
  },
  {
    nama: "Ambulans / Kegawatdaruratan Medis",
    tingkat: "nasional",
    telepon: "119",
    teleponTel: "119",
    whatsapp: null,
    whatsappWa: null,
    situsResmi: "https://kemkes.go.id",
    catatan: "Layanan medis darurat Kementerian Kesehatan.",
  },
];

interface BpbdEntry {
  kode: string; // 2-digit provinsi atau 4-digit kabupaten (BPS sesuai MAGMA)
  kodeProvinsi: string;
  namaWilayah: string;
  alias: string[];
  kontak: KontakLembaga;
}

const BPBD_PROVINSI: BpbdEntry[] = [
  {
    kode: "11",
    kodeProvinsi: "11",
    namaWilayah: "Aceh",
    alias: ["aceh", "nanggroe aceh darussalam", "nad"],
    kontak: {
      nama: "BPBA (BPBD Provinsi Aceh)",
      tingkat: "provinsi",
      telepon: "(0651) 34783",
      teleponTel: "+6265134783",
      whatsapp: "0813-6066-9111",
      whatsappWa: "6281360669111",
      situsResmi: "https://bpba.acehprov.go.id",
      catatan: "Pusdalops PB BPBA Provinsi Aceh.",
    },
  },
  {
    kode: "12",
    kodeProvinsi: "12",
    namaWilayah: "Sumatera Utara",
    alias: ["sumatera utara", "sumut"],
    kontak: {
      nama: "BPBD Provinsi Sumatera Utara",
      tingkat: "provinsi",
      telepon: "(061) 8468469",
      teleponTel: "+62618468469",
      whatsapp: "0811-6221-733",
      whatsappWa: "628116221733",
      situsResmi: "https://bpbd.sumutprov.go.id",
      catatan: "Pusdalops BPBD Prov. Sumatera Utara (24 jam).",
    },
  },
  {
    kode: "13",
    kodeProvinsi: "13",
    namaWilayah: "Sumatera Barat",
    alias: ["sumatera barat", "sumbar"],
    kontak: {
      nama: "BPBD Provinsi Sumatera Barat",
      tingkat: "provinsi",
      telepon: "(0751) 713943",
      teleponTel: "+62751713943",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbd.sumbarprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Sumatera Barat.",
    },
  },
  {
    kode: "15",
    kodeProvinsi: "15",
    namaWilayah: "Jambi",
    alias: ["jambi"],
    kontak: {
      nama: "BPBD Provinsi Jambi",
      tingkat: "provinsi",
      telepon: "(0741) 5913258",
      teleponTel: "+627415913258",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://jambiprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Jambi (alternatif: (0741) 62057).",
    },
  },
  {
    kode: "17",
    kodeProvinsi: "17",
    namaWilayah: "Bengkulu",
    alias: ["bengkulu"],
    kontak: {
      nama: "BPBD Provinsi Bengkulu",
      tingkat: "provinsi",
      telepon: "(0736) 349674",
      teleponTel: "+62736349674",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bengkuluprov.go.id",
      catatan: "Kantor & Pusdalops BPBD Prov. Bengkulu.",
    },
  },
  {
    kode: "18",
    kodeProvinsi: "18",
    namaWilayah: "Lampung",
    alias: ["lampung"],
    kontak: {
      nama: "BPBD Provinsi Lampung",
      tingkat: "provinsi",
      telepon: "(0721) 240766",
      teleponTel: "+62721240766",
      whatsapp: "0853-3336-8989",
      whatsappWa: "6285333368989",
      situsResmi: "https://www.lampungprov.go.id",
      catatan: "Pusdalops BPBD Prov. Lampung.",
    },
  },
  {
    kode: "31",
    kodeProvinsi: "31",
    namaWilayah: "DKI Jakarta",
    alias: ["dki jakarta", "jakarta"],
    kontak: {
      nama: "BPBD Provinsi DKI Jakarta",
      tingkat: "provinsi",
      telepon: "(021) 6344766",
      teleponTel: "+62216344766",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbd.jakarta.go.id",
      catatan: "Pusdalops BPBD DKI Jakarta (darurat 24 jam via 112).",
    },
  },
  {
    kode: "32",
    kodeProvinsi: "32",
    namaWilayah: "Jawa Barat",
    alias: ["jawa barat", "jabar"],
    kontak: {
      nama: "BPBD Provinsi Jawa Barat",
      tingkat: "provinsi",
      telepon: "(022) 7313267",
      teleponTel: "+62227313267",
      whatsapp: "0821-2424-3629",
      whatsappWa: "6282124243629",
      situsResmi: "https://bpbd.jabarprov.go.id",
      catatan: "Call Center & Pusdalops BPBD Prov. Jawa Barat.",
    },
  },
  {
    kode: "33",
    kodeProvinsi: "33",
    namaWilayah: "Jawa Tengah",
    alias: ["jawa tengah", "jateng"],
    kontak: {
      nama: "BPBD Provinsi Jawa Tengah",
      tingkat: "provinsi",
      telepon: "(024) 3519927",
      teleponTel: "+62243519927",
      whatsapp: "0881-3809-409",
      whatsappWa: "628813809409",
      situsResmi: "https://bpbd.jatengprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Jawa Tengah.",
    },
  },
  {
    kode: "34",
    kodeProvinsi: "34",
    namaWilayah: "DI Yogyakarta",
    alias: ["di yogyakarta", "daerah istimewa yogyakarta", "diy", "yogyakarta"],
    kontak: {
      nama: "BPBD Provinsi DI Yogyakarta",
      tingkat: "provinsi",
      telepon: "(0274) 555585",
      teleponTel: "+62274555585",
      whatsapp: "0821-3855-5584",
      whatsappWa: "6282138555584",
      situsResmi: "https://bpbd.jogjaprov.go.id",
      catatan: "Pusdalops PB BPBD DIY (24 jam).",
    },
  },
  {
    kode: "35",
    kodeProvinsi: "35",
    namaWilayah: "Jawa Timur",
    alias: ["jawa timur", "jatim"],
    kontak: {
      nama: "BPBD Provinsi Jawa Timur",
      tingkat: "provinsi",
      telepon: "(031) 8550222",
      teleponTel: "+62318550222",
      whatsapp: "0812-3178-0000",
      whatsappWa: "6281231780000",
      situsResmi: "https://bpbd.jatimprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Jawa Timur.",
    },
  },
  {
    kode: "36",
    kodeProvinsi: "36",
    namaWilayah: "Banten",
    alias: ["banten"],
    kontak: {
      nama: "BPBD Provinsi Banten",
      tingkat: "provinsi",
      telepon: "(0254) 7921283",
      teleponTel: "+622547921283",
      whatsapp: "0851-1781-4505",
      whatsappWa: "6285117814505",
      situsResmi: "https://bantenprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Banten.",
    },
  },
  {
    kode: "51",
    kodeProvinsi: "51",
    namaWilayah: "Bali",
    alias: ["bali"],
    kontak: {
      nama: "BPBD Provinsi Bali",
      tingkat: "provinsi",
      telepon: "(0361) 245397",
      teleponTel: "+62361245397",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbd.baliprov.go.id",
      catatan: "Pusdalops PB BPBD Prov. Bali.",
    },
  },
  {
    kode: "52",
    kodeProvinsi: "52",
    namaWilayah: "Nusa Tenggara Barat",
    alias: ["nusa tenggara barat", "ntb"],
    kontak: {
      nama: "BPBD Provinsi Nusa Tenggara Barat",
      tingkat: "provinsi",
      telepon: "(0370) 646972",
      teleponTel: "+62370646972",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://siaga.ntbprov.go.id",
      catatan: "Pusdalops BPBD Prov. NTB (darurat juga via 112).",
    },
  },
  {
    kode: "53",
    kodeProvinsi: "53",
    namaWilayah: "Nusa Tenggara Timur",
    alias: ["nusa tenggara timur", "ntt"],
    kontak: {
      nama: "BPBD Provinsi Nusa Tenggara Timur",
      tingkat: "provinsi",
      telepon: "(0380) 823617",
      teleponTel: "+62380823617",
      whatsapp: "0811-3844-777",
      whatsappWa: "628113844777",
      situsResmi: "https://bpbd.nttprov.go.id",
      catatan: "Pusdalops BPBD Prov. NTT.",
    },
  },
  {
    kode: "71",
    kodeProvinsi: "71",
    namaWilayah: "Sulawesi Utara",
    alias: ["sulawesi utara", "sulut"],
    kontak: {
      nama: "BPBD Provinsi Sulawesi Utara",
      tingkat: "provinsi",
      telepon: "(0431) 844093",
      teleponTel: "+62431844093",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://sulutprov.go.id",
      catatan: "Kantor & Pusdalops BPBD Prov. Sulawesi Utara.",
    },
  },
  {
    kode: "72",
    kodeProvinsi: "72",
    namaWilayah: "Sulawesi Tengah",
    alias: ["sulawesi tengah", "sulteng"],
    kontak: {
      nama: "BPBD Provinsi Sulawesi Tengah",
      tingkat: "provinsi",
      telepon: "(0451) 421766",
      teleponTel: "+62451421766",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://sultengprov.go.id",
      catatan: "Kantor & Pusdalops BPBD Prov. Sulawesi Tengah.",
    },
  },
  {
    kode: "82",
    kodeProvinsi: "82",
    namaWilayah: "Maluku Utara",
    alias: ["maluku utara", "malut"],
    kontak: {
      nama: "BPBD Provinsi Maluku Utara",
      tingkat: "provinsi",
      telepon: "(0921) 6230008",
      teleponTel: "+629216230008",
      whatsapp: "0822-9653-0405",
      whatsappWa: "6282296530405",
      situsResmi: "https://malutprov.go.id",
      catatan: "Pusdalops BPBD Prov. Maluku Utara.",
    },
  },
];

const BPBD_KABUPATEN: BpbdEntry[] = [
  // DI Yogyakarta (Merapi & pesisir selatan)
  {
    kode: "3404",
    kodeProvinsi: "34",
    namaWilayah: "Kabupaten Sleman",
    alias: ["sleman"],
    kontak: {
      nama: "BPBD Kabupaten Sleman",
      tingkat: "kabupaten",
      telepon: "0821-2510-1212",
      teleponTel: "+6282125101212",
      whatsapp: "0821-2510-1212",
      whatsappWa: "6282125101212",
      situsResmi: "https://bpbd.slemankab.go.id",
      catatan: "Call Center / Pusdalops 24 jam (telepon kantor: (0274) 868504).",
    },
  },
  {
    kode: "3402",
    kodeProvinsi: "34",
    namaWilayah: "Kabupaten Bantul",
    alias: ["bantul"],
    kontak: {
      nama: "BPBD Kabupaten Bantul",
      tingkat: "kabupaten",
      telepon: "(0274) 6462100",
      teleponTel: "+622746462100",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbd.bantulkab.go.id",
      catatan: "Call Center / Pusdalops BPBD Kab. Bantul (kantor: (0274) 368222).",
    },
  },
  {
    kode: "3401",
    kodeProvinsi: "34",
    namaWilayah: "Kabupaten Kulon Progo",
    alias: ["kulon progo", "kulonprogo"],
    kontak: {
      nama: "BPBD Kabupaten Kulon Progo",
      tingkat: "kabupaten",
      telepon: "(0274) 773710",
      teleponTel: "+62274773710",
      whatsapp: "0811-2501-1222",
      whatsappWa: "6281125011222",
      situsResmi: "https://bpbd.kulonprogokab.go.id",
      catatan: "Pusdalops BPBD Kab. Kulon Progo.",
    },
  },
  {
    kode: "3403",
    kodeProvinsi: "34",
    namaWilayah: "Kabupaten Gunungkidul",
    alias: ["gunungkidul", "gunung kidul"],
    kontak: {
      nama: "BPBD Kabupaten Gunungkidul",
      tingkat: "kabupaten",
      telepon: "(0274) 394091",
      teleponTel: "+62274394091",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbd.gunungkidulkab.go.id",
      catatan: "Call Center & Pusdalops BPBD Kab. Gunungkidul.",
    },
  },

  // Jawa Tengah (Merapi, Dieng, Slamet)
  {
    kode: "3308",
    kodeProvinsi: "33",
    namaWilayah: "Kabupaten Magelang",
    alias: ["magelang"],
    kontak: {
      nama: "BPBD Kabupaten Magelang",
      tingkat: "kabupaten",
      telepon: "(0293) 789999",
      teleponTel: "+62293789999",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://magelangkab.go.id",
      catatan: "Call Center / Pusdalops PB Kab. Magelang (kantor: (0293) 789182).",
    },
  },
  {
    kode: "3309",
    kodeProvinsi: "33",
    namaWilayah: "Kabupaten Boyolali",
    alias: ["boyolali"],
    kontak: {
      nama: "BPBD Kabupaten Boyolali",
      tingkat: "kabupaten",
      telepon: "0811-295-0033",
      teleponTel: "+628112950033",
      whatsapp: "0811-295-0033",
      whatsappWa: "628112950033",
      situsResmi: "https://bpbd.boyolali.go.id",
      catatan: "Call Center / Pusdalops BPBD Kab. Boyolali (kantor: (0276) 329554).",
    },
  },
  {
    kode: "3310",
    kodeProvinsi: "33",
    namaWilayah: "Kabupaten Klaten",
    alias: ["klaten"],
    kontak: {
      nama: "BPBD Kabupaten Klaten",
      tingkat: "kabupaten",
      telepon: "(0272) 328564",
      teleponTel: "+62272328564",
      whatsapp: "0821-3660-8024",
      whatsappWa: "6282136608024",
      situsResmi: "https://bpbd.klaten.go.id",
      catatan: "Layanan Aduan & Pusdalops BPBD Kab. Klaten.",
    },
  },
  {
    kode: "3307",
    kodeProvinsi: "33",
    namaWilayah: "Kabupaten Wonosobo",
    alias: ["wonosobo"],
    kontak: {
      nama: "BPBD Kabupaten Wonosobo",
      tingkat: "kabupaten",
      telepon: "(0286) 322908",
      teleponTel: "+62286322908",
      whatsapp: "0813-1111-6976",
      whatsappWa: "6281311116976",
      situsResmi: "https://wonosobokab.go.id",
      catatan: "Pusdalops BPBD Kab. Wonosobo.",
    },
  },
  {
    kode: "3304",
    kodeProvinsi: "33",
    namaWilayah: "Kabupaten Banjarnegara",
    alias: ["banjarnegara"],
    kontak: {
      nama: "BPBD Kabupaten Banjarnegara",
      tingkat: "kabupaten",
      telepon: "(0286) 591812",
      teleponTel: "+62286591812",
      whatsapp: "0812-2648-2247",
      whatsappWa: "6281226482247",
      situsResmi: "https://bpbd.jatengprov.go.id",
      catatan: "Pusdalops PB Kab. Banjarnegara.",
    },
  },

  // Jawa Timur (Semeru, Bromo, Kelud, Raung, Ijen)
  {
    kode: "3508",
    kodeProvinsi: "35",
    namaWilayah: "Kabupaten Lumajang",
    alias: ["lumajang"],
    kontak: {
      nama: "BPBD Kabupaten Lumajang",
      tingkat: "kabupaten",
      telepon: "0812-3457-0077",
      teleponTel: "+6281234570077",
      whatsapp: "0812-3457-0077",
      whatsappWa: "6281234570077",
      situsResmi: "https://bpbd.jatimprov.go.id",
      catatan: "Call Center / WA Pusdalops BPBD Lumajang (Radio HT Repeater 162.130 MHz).",
    },
  },
  {
    kode: "3507",
    kodeProvinsi: "35",
    namaWilayah: "Kabupaten Malang",
    alias: ["malang"],
    kontak: {
      nama: "BPBD Kabupaten Malang",
      tingkat: "kabupaten",
      telepon: "(0341) 392121",
      teleponTel: "+62341392121",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://malangkab.go.id",
      catatan: "Telepon Pusdalops BPBD Kab. Malang (terhubung juga 112).",
    },
  },
  {
    kode: "3506",
    kodeProvinsi: "35",
    namaWilayah: "Kabupaten Kediri",
    alias: ["kediri"],
    kontak: {
      nama: "BPBD Kabupaten Kediri",
      tingkat: "kabupaten",
      telepon: "(0354) 697085",
      teleponTel: "+62354697085",
      whatsapp: "0852-5918-6866",
      whatsappWa: "6285259186866",
      situsResmi: "https://bpbd.jatimprov.go.id",
      catatan: "Pusdalops BPBD Kab. Kediri (terhubung juga 112).",
    },
  },
  {
    kode: "3505",
    kodeProvinsi: "35",
    namaWilayah: "Kabupaten Blitar",
    alias: ["blitar"],
    kontak: {
      nama: "BPBD Kabupaten Blitar",
      tingkat: "kabupaten",
      telepon: "(0342) 692819",
      teleponTel: "+62342692819",
      whatsapp: "0813-3622-2244",
      whatsappWa: "6281336222244",
      situsResmi: "https://blitarkab.go.id",
      catatan: "Pusdalops BPBD Kab. Blitar (terhubung Blitar Siap 112).",
    },
  },
  {
    kode: "3510",
    kodeProvinsi: "35",
    namaWilayah: "Kabupaten Banyuwangi",
    alias: ["banyuwangi"],
    kontak: {
      nama: "BPBD Kabupaten Banyuwangi",
      tingkat: "kabupaten",
      telepon: "(0333) 415567",
      teleponTel: "+62333415567",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://banyuwangikab.go.id",
      catatan: "Posko BPBD Kab. Banyuwangi (terhubung juga 112).",
    },
  },

  // Jawa Barat (Tangkuban Parahu, Guntur, Papandayan, Galunggung, Gede, Salak)
  {
    kode: "3204",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Bandung",
    alias: ["bandung"],
    kontak: {
      nama: "BPBD Kabupaten Bandung",
      tingkat: "kabupaten",
      telepon: "(022) 85872591",
      teleponTel: "+622285872591",
      whatsapp: "0851-6290-1129",
      whatsappWa: "6285162901129",
      situsResmi: "https://bpbd.jabarprov.go.id",
      catatan: "Call Center / WA Pusdalops BPBD Kab. Bandung.",
    },
  },
  {
    kode: "3205",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Garut",
    alias: ["garut"],
    kontak: {
      nama: "BPBD Kabupaten Garut",
      tingkat: "kabupaten",
      telepon: "(0262) 242746",
      teleponTel: "+62262242746",
      whatsapp: "0852-2061-1117",
      whatsappWa: "6285220611117",
      situsResmi: "https://sigap-bpbd.garutkab.go.id",
      catatan: "Pusdalops 24 jam BPBD Kab. Garut.",
    },
  },
  {
    kode: "3203",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Cianjur",
    alias: ["cianjur"],
    kontak: {
      nama: "BPBD Kabupaten Cianjur",
      tingkat: "kabupaten",
      telepon: "(0263) 2912416",
      teleponTel: "+622632912416",
      whatsapp: "0811-2220-5252",
      whatsappWa: "6281122205252",
      situsResmi: "https://bpbd.cianjurkab.go.id",
      catatan: "Pusdalops BPBD Kab. Cianjur (darurat terpadu bebas pulsa via 112).",
    },
  },
  {
    kode: "3202",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Sukabumi",
    alias: ["sukabumi"],
    kontak: {
      nama: "BPBD Kabupaten Sukabumi",
      tingkat: "kabupaten",
      telepon: "(0266) 63232717",
      teleponTel: "+6226663232717",
      whatsapp: "0822-4614-5371",
      whatsappWa: "6282246145371",
      situsResmi: "https://bpbd.jabarprov.go.id",
      catatan: "Pusdalops & Hotline Darurat BPBD Kab. Sukabumi.",
    },
  },
  {
    kode: "3201",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Bogor",
    alias: ["bogor"],
    kontak: {
      nama: "BPBD Kabupaten Bogor",
      tingkat: "kabupaten",
      telepon: "(021) 8791-4800",
      teleponTel: "+622187914800",
      whatsapp: "0812-1010-9002",
      whatsappWa: "6281210109002",
      situsResmi: "https://bogorkab.go.id",
      catatan: "Pusdalops BPBD Kab. Bogor (terhubung Bogor Siaga 112).",
    },
  },
  {
    kode: "3206",
    kodeProvinsi: "32",
    namaWilayah: "Kabupaten Tasikmalaya",
    alias: ["tasikmalaya"],
    kontak: {
      nama: "BPBD Kabupaten Tasikmalaya",
      tingkat: "kabupaten",
      telepon: "(0265) 334111",
      teleponTel: "+62265334111",
      whatsapp: "0821-2059-4513",
      whatsappWa: "6282120594513",
      situsResmi: "https://bpbd.jabarprov.go.id",
      catatan: "Call Center & Pusdalops BPBD Kab. Tasikmalaya.",
    },
  },

  // Sumatera, Banten, Bali, NTB, NTT, Sulawesi Utara, Maluku Utara
  {
    kode: "1211",
    kodeProvinsi: "12",
    namaWilayah: "Kabupaten Karo",
    alias: ["karo"],
    kontak: {
      nama: "BPBD Kabupaten Karo",
      tingkat: "kabupaten",
      telepon: "(0628) 20038",
      teleponTel: "+6262820038",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://karokab.go.id",
      catatan: "Kontak resmi Pemkab/BPBD Kab. Karo (darurat juga via 112).",
    },
  },
  {
    kode: "1305",
    kodeProvinsi: "13",
    namaWilayah: "Kabupaten Tanah Datar",
    alias: ["tanah datar"],
    kontak: {
      nama: "BPBD Kabupaten Tanah Datar",
      tingkat: "kabupaten",
      telepon: "(0752) 574647",
      teleponTel: "+62752574647",
      whatsapp: "0823-8750-2902",
      whatsappWa: "6282387502902",
      situsResmi: "https://tanahdatar.go.id",
      catatan: "Pusdalops & layanan aduan BPBD Kab. Tanah Datar (sekitar G. Marapi).",
    },
  },
  {
    kode: "1375",
    kodeProvinsi: "13",
    namaWilayah: "Kota Bukittinggi",
    alias: ["bukittinggi"],
    kontak: {
      nama: "BPBD Kota Bukittinggi",
      tingkat: "kabupaten",
      telepon: "(0752) 32382",
      teleponTel: "+6275232382",
      whatsapp: "0823-8681-5110",
      whatsappWa: "6282386815110",
      situsResmi: "https://bpbd.sumbarprov.go.id",
      catatan: "Posko BPBD Kota Bukittinggi (darurat 24 jam via 112).",
    },
  },
  {
    kode: "1371",
    kodeProvinsi: "13",
    namaWilayah: "Kota Padang",
    alias: ["padang"],
    kontak: {
      nama: "BPBD Kota Padang",
      tingkat: "kabupaten",
      telepon: "(0751) 778775",
      teleponTel: "+62751778775",
      whatsapp: "0858-9152-2181",
      whatsappWa: "6285891522181",
      situsResmi: "https://padang.go.id",
      catatan: "Pusdalops BPBD Kota Padang (darurat 24 jam via 112).",
    },
  },
  {
    kode: "1303",
    kodeProvinsi: "13",
    namaWilayah: "Kabupaten Solok",
    alias: ["solok"],
    kontak: {
      nama: "BPBD Kabupaten Solok",
      tingkat: "kabupaten",
      telepon: "(0755) 3232235",
      teleponTel: "+627553232235",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://solokkab.go.id",
      catatan: "Telepon kantor BPBD Kab. Solok (sekitar G. Talang).",
    },
  },
  {
    kode: "1501",
    kodeProvinsi: "15",
    namaWilayah: "Kabupaten Kerinci",
    alias: ["kerinci"],
    kontak: {
      nama: "BPBD / Pemkab Kerinci",
      tingkat: "kabupaten",
      telepon: "(0748) 21095",
      teleponTel: "+6274821095",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://kerincikab.go.id",
      catatan: "Kontak resmi Pemkab Kerinci (sekitar G. Kerinci; darurat terpadu via 112).",
    },
  },
  {
    kode: "1803",
    kodeProvinsi: "18",
    namaWilayah: "Kabupaten Lampung Selatan",
    alias: ["lampung selatan"],
    kontak: {
      nama: "BPBD Kabupaten Lampung Selatan",
      tingkat: "kabupaten",
      telepon: "0823-5892-4600",
      teleponTel: "+6282358924600",
      whatsapp: "0823-5892-4600",
      whatsappWa: "6282358924600",
      situsResmi: "https://www.lampungselatankab.go.id",
      catatan: "Call Center BPBD Kab. Lampung Selatan (sekitar G. Anak Krakatau).",
    },
  },
  {
    kode: "3601",
    kodeProvinsi: "36",
    namaWilayah: "Kabupaten Pandeglang",
    alias: ["pandeglang"],
    kontak: {
      nama: "BPBD Kabupaten Pandeglang",
      tingkat: "kabupaten",
      telepon: "(0253) 201113",
      teleponTel: "+62253201113",
      whatsapp: "0811-1383-112",
      whatsappWa: "628111383112",
      situsResmi: "https://bantenprov.go.id",
      catatan: "Pusdalops BPBD Kab. Pandeglang (pesisir Selat Sunda).",
    },
  },
  {
    kode: "3602",
    kodeProvinsi: "36",
    namaWilayah: "Kabupaten Lebak",
    alias: ["lebak"],
    kontak: {
      nama: "BPBD Kabupaten Lebak",
      tingkat: "kabupaten",
      telepon: "0815-1184-9583",
      teleponTel: "+6281511849583",
      whatsapp: "0815-1184-9583",
      whatsappWa: "6281511849583",
      situsResmi: "https://lebakkab.go.id",
      catatan: "Call Center BPBD Kab. Lebak (terhubung Lebak Siaga 112).",
    },
  },
  {
    kode: "3604",
    kodeProvinsi: "36",
    namaWilayah: "Kabupaten Serang",
    alias: ["serang"],
    kontak: {
      nama: "BPBD Kabupaten Serang",
      tingkat: "kabupaten",
      telepon: "(0254) 200135",
      teleponTel: "+62254200135",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://serangkab.go.id",
      catatan: "Pusdalops BPBD Kab. Serang (alternatif: (0254) 200113).",
    },
  },
  {
    kode: "5106",
    kodeProvinsi: "51",
    namaWilayah: "Kabupaten Bangli",
    alias: ["bangli"],
    kontak: {
      nama: "BPBD Kabupaten Bangli",
      tingkat: "kabupaten",
      telepon: "(0366) 91448",
      teleponTel: "+6236691448",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://bpbddamkar.banglikab.go.id",
      catatan: "Posko BPBD Kab. Bangli (sekitar G. Batur).",
    },
  },
  {
    kode: "5107",
    kodeProvinsi: "51",
    namaWilayah: "Kabupaten Karangasem",
    alias: ["karangasem", "karang asem"],
    kontak: {
      nama: "BPBD Kabupaten Karangasem",
      tingkat: "kabupaten",
      telepon: "(0363) 22173",
      teleponTel: "+6236322173",
      whatsapp: "0812-3711-174",
      whatsappWa: "628123711174",
      situsResmi: "https://karangasemkab.go.id",
      catatan: "Pusdalops BPBD Kab. Karangasem (sekitar G. Agung).",
    },
  },
  {
    kode: "5203",
    kodeProvinsi: "52",
    namaWilayah: "Kabupaten Lombok Timur",
    alias: ["lombok timur"],
    kontak: {
      nama: "BPBD Kabupaten Lombok Timur",
      tingkat: "kabupaten",
      telepon: "0877-7876-0555",
      teleponTel: "+6287778760555",
      whatsapp: "0877-7876-0555",
      whatsappWa: "6287778760555",
      situsResmi: "https://portal.lomboktimurkab.go.id",
      catatan: "Hotline BPBD Kab. Lombok Timur (sekitar G. Rinjani; juga via 112).",
    },
  },
  {
    kode: "5205",
    kodeProvinsi: "52",
    namaWilayah: "Kabupaten Dompu",
    alias: ["dompu"],
    kontak: {
      nama: "BPBD Kabupaten Dompu",
      tingkat: "kabupaten",
      telepon: "0853-3828-2230",
      teleponTel: "+6285338282230",
      whatsapp: "0853-3828-2230",
      whatsappWa: "6285338282230",
      situsResmi: "https://siaga.ntbprov.go.id",
      catatan: "Hotline Pusdalops BPBD Kab. Dompu (sekitar G. Tambora).",
    },
  },
  {
    kode: "5206",
    kodeProvinsi: "52",
    namaWilayah: "Kabupaten Bima",
    alias: ["bima"],
    kontak: {
      nama: "BPBD Kabupaten Bima",
      tingkat: "kabupaten",
      telepon: "0821-4751-4934",
      teleponTel: "+6282147514934",
      whatsapp: "0821-4751-4934",
      whatsappWa: "6282147514934",
      situsResmi: "https://bimakab.go.id",
      catatan: "Hotline Pusdalops BPBD Kab. Bima (sekitar G. Sangeangapi).",
    },
  },
  {
    kode: "5308",
    kodeProvinsi: "53",
    namaWilayah: "Kabupaten Lembata",
    alias: ["lembata"],
    kontak: {
      nama: "BPBD / Pemkab Lembata",
      tingkat: "kabupaten",
      telepon: "(0383) 2343335",
      teleponTel: "+623832343335",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://lembatakab.go.id",
      catatan: "Kontak resmi Pemkab Lembata (sekitar G. Ili Lewotolok).",
    },
  },
  {
    kode: "5309",
    kodeProvinsi: "53",
    namaWilayah: "Kabupaten Flores Timur",
    alias: ["flores timur", "flotim"],
    kontak: {
      nama: "BPBD Kabupaten Flores Timur",
      tingkat: "kabupaten",
      telepon: "(0383) 21555",
      teleponTel: "+6238321555",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://florestimurkab.go.id",
      catatan: "Telepon resmi Pemkab/BPBD Flores Timur (sekitar G. Lewotobi Laki-laki).",
    },
  },
  {
    kode: "5310",
    kodeProvinsi: "53",
    namaWilayah: "Kabupaten Sikka",
    alias: ["sikka"],
    kontak: {
      nama: "BPBD Kabupaten Sikka",
      tingkat: "kabupaten",
      telepon: "0851-8385-5768",
      teleponTel: "+6285183855768",
      whatsapp: "0851-8385-5768",
      whatsappWa: "6285183855768",
      situsResmi: "https://sikkakab.go.id",
      catatan: "Call Center / WA BPBD Kab. Sikka (terhubung juga 112).",
    },
  },
  {
    kode: "7173",
    kodeProvinsi: "71",
    namaWilayah: "Kota Tomohon",
    alias: ["tomohon"],
    kontak: {
      nama: "BPBD Kota Tomohon",
      tingkat: "kabupaten",
      telepon: "(0431) 355309",
      teleponTel: "+62431355309",
      whatsapp: null,
      whatsappWa: null,
      situsResmi: "https://tomohon.go.id",
      catatan: "Posko Siaga BPBD Kota Tomohon (sekitar G. Lokon; juga via 112).",
    },
  },
  {
    kode: "8201",
    kodeProvinsi: "82",
    namaWilayah: "Kabupaten Halmahera Barat",
    alias: ["halmahera barat", "halbar"],
    kontak: {
      nama: "BPBD Kabupaten Halmahera Barat",
      tingkat: "kabupaten",
      telepon: "(0922) 2223339",
      teleponTel: "+629222223339",
      whatsapp: "0822-9177-7440",
      whatsappWa: "6282291777440",
      situsResmi: "https://halbarkab.go.id",
      catatan: "Kontak resmi BPBD / Pemkab Halmahera Barat (sekitar G. Ibu).",
    },
  },
];

function cleanRegionName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\./g, " ")
    .replace(/\b(kabupaten|kab|kota|adm|administrasi|provinsi|prov)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectAdminKind(
  rawCode: string,
  rawName: string | null | undefined,
): "kota" | "kabupaten" | null {
  const name = String(rawName ?? "").trim();
  if (/^kota\b/i.test(name)) return "kota";
  if (/^kab(?:upaten)?\.?\b/i.test(name)) return "kabupaten";
  // Standar kode BPS/Kemendagri: digit ke-3 & ke-4 >= 70 menandakan Kota otonom (mis. 3273 Kota Bandung)
  if (rawCode.length >= 4) {
    const suffix = Number(rawCode.slice(2, 4));
    if (Number.isInteger(suffix) && suffix >= 70) return "kota";
    if (Number.isInteger(suffix) && suffix > 0 && suffix < 70) return "kabupaten";
  }
  return null;
}

function entryAdminKind(entry: BpbdEntry): "kota" | "kabupaten" {
  return /^kota\b/i.test(entry.namaWilayah.trim()) ? "kota" : "kabupaten";
}

export function lookupBpbdContacts(params: {
  kodeKabupaten?: string | null;
  kabupaten?: string | null;
  provinsi?: string | null;
}): {
  bpbdKabupaten: KontakLembaga | null;
  bpbdProvinsi: KontakLembaga | null;
} {
  const rawCode = (params.kodeKabupaten ?? "").replace(/[^0-9]/g, "");
  const kodeKab4 = rawCode.length >= 4 ? rawCode.slice(0, 4) : null;
  let kodeProv2 = rawCode.length >= 2 ? rawCode.slice(0, 2) : null;
  const inputAdminKind = detectAdminKind(rawCode, params.kabupaten);

  let matchedKab: BpbdEntry | null = null;
  if (kodeKab4) {
    matchedKab = BPBD_KABUPATEN.find((e) => e.kode === kodeKab4) ?? null;
  }

  if (!matchedKab && params.kabupaten) {
    const target = cleanRegionName(params.kabupaten);
    const targetNoSpace = target.replace(/\s+/g, "");
    if (target) {
      matchedKab =
        BPBD_KABUPATEN.find((e) => {
          // Jangan pernah mencocokkan "Kota X" (mis. Kota Bandung 3273) ke "Kabupaten X" (3204) atau sebaliknya
          if (inputAdminKind && entryAdminKind(e) !== inputAdminKind) {
            return false;
          }
          return e.alias.some(
            (a) => a === target || a.replace(/\s+/g, "") === targetNoSpace,
          );
        }) ?? null;
    }
  }

  if (matchedKab && !kodeProv2) {
    kodeProv2 = matchedKab.kodeProvinsi;
  }

  let matchedProv: BpbdEntry | null = null;
  if (kodeProv2) {
    matchedProv = BPBD_PROVINSI.find((e) => e.kode === kodeProv2) ?? null;
  }

  if (!matchedProv && params.provinsi) {
    const targetProv = cleanRegionName(params.provinsi);
    const targetProvNoSpace = targetProv.replace(/\s+/g, "");
    if (targetProv) {
      matchedProv =
        BPBD_PROVINSI.find((e) =>
          e.alias.some(
            (a) =>
              a === targetProv ||
              a.replace(/\s+/g, "") === targetProvNoSpace ||
              targetProv.includes(a),
          ),
        ) ?? null;
    }
  }

  return {
    bpbdKabupaten: matchedKab?.kontak ?? null,
    bpbdProvinsi: matchedProv?.kontak ?? null,
  };
}
