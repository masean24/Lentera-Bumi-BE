export const SUMBER_RESMI = "MAGMA Indonesia, PVMBG" as const;

export type KodeGalat =
  | "MASUKAN_TIDAK_SAH"
  | "TIDAK_DITEMUKAN"
  | "TERLALU_SERING"
  | "SUMBER_TIDAK_TERSEDIA"
  | "GALAT_SERVER";

export interface Meta {
  sumber: typeof SUMBER_RESMI;
  diperbaruiSumber: string | null;
  diambil: string;
  basi: boolean;
  tautanSumber: string | null;
}

export interface Respons<T> {
  data: T;
  meta: Meta;
}

export interface RespGagal {
  galat: {
    kode: KodeGalat;
    pesan: string;
  };
}

export type LevelAngka = 1 | 2 | 3 | 4;
export type LevelLabel = "Normal" | "Waspada" | "Siaga" | "Awas";

export interface Level {
  angka: LevelAngka;
  label: LevelLabel;
  teks: string;
}

export interface Titik {
  lat: number;
  lng: number;
}

export type ZonaWaktu = "WIB" | "WITA" | "WIT";

export interface Waktu {
  lokal: string; // "YYYY-MM-DD HH:MM:SS"
  zona: ZonaWaktu;
  iso: string | null;
}

export interface GunungApiRingkas {
  kode: string | null;
  nama: string;
  kabupaten: string;
  provinsi: string;
  titik: Titik;
  elevasi: number;
  level: Level;
  berlakuSejak: string | null;
  adaVona: boolean;
  jarakKm?: number;
}

export interface LaporanTerakhir {
  nomor: string;
  tanggal: string;
  periode: string;
  visual: string;
  klimatologi: string;
  gempa: string[];
  rekomendasiHtml: string;
  foto: string | null;
}

export interface LetusanTerakhir {
  waktu: Waktu;
  tingkatAktivitas: string;
  visual: string;
  instrumental: string;
  rekomendasi: string;
}

export type KodeWarnaPenerbangan = "GREEN" | "YELLOW" | "ORANGE" | "RED";

export interface VonaTerakhir {
  nomor: string;
  terbit: Waktu;
  kodeWarnaPenerbangan: KodeWarnaPenerbangan;
  ringkasan: string;
}

export interface LaporanKhususTautan {
  judul: string;
  tanggal: string;
  tautan: string;
}

export interface KameraPengamatan {
  id: string;
  stasiun: string;
  sensor: "CCTV" | "IRCAM" | "THERMAL";
  diambil: string;
  gambar: string;
}

export interface GunungApiDetail extends GunungApiRingkas {
  laporanTerakhir: LaporanTerakhir;
  letusanTerakhir: LetusanTerakhir | null;
  vonaTerakhir: VonaTerakhir | null;
  laporanKhusus: LaporanKhususTautan[];
  helicorder: string | null;
  kamera?: KameraPengamatan[];
}

export interface Gempa {
  id: string;
  judul: string;
  waktuKejadian: Waktu;
  magnitudo: number;
  kedalamanKm: number;
  titik: Titik;
  lokasi: string;
  kotaTerdekat: string;
  intensitasMmi: string | null;
  berpotensiTsunami: boolean;
  deskripsiHtml: string;
  rekomendasiHtml: string;
  peta: string | null;
}

export interface TanggapanGerakanTanah {
  id: string;
  judul: string;
  waktu: Waktu;
  diperbarui: string;
  titik: Titik;
  provinsi: string;
  kabupaten: string;
  kecamatan: string;
  kelurahan: string;
  deskripsi: string;
  kerentanan: string | null;
  rekomendasi: string | null;
  foto: string | null;
}

export interface Wilayah {
  id: string;
  nama: string;
}

export interface HasilCekTitik {
  jenis: "titik";
  provinsi: string;
  kabupaten: string;
  krb: null | {
    gunung: GunungApiRingkas | null;
    tingkat: 1 | 2 | 3;
    keterangan: string;
    jarakKePuncakKm: number | null;
  };
  pemodelan: null | {
    nama: string;
    keterangan: string;
  };
  gerakanTanah: null | {
    tingkat: string;
    keterangan: string;
  };
  gempa: null | {
    kelas: string;
    keterangan: string;
  };
  tsunami: null | {
    tingkat: string;
    wilayah: string;
    tahun: string;
  };
  gunungTerdekat: Array<GunungApiRingkas & { jarakKm: number }>;
  rekomendasiHtml: string | null;
}

export interface HasilCekWilayah {
  jenis: "wilayah";
  kecamatan: string;
  kabupaten: string;
  provinsi: string;
  gunungApi: GunungApiRingkas[];
  gerakanTanahTerbaru: TanggapanGerakanTanah[];
}

export type JenisKabar = "gunung-api" | "gempa" | "abu-vulkanik" | "gerakan-tanah";

export type LokasiLangganan =
  | { jenis: "titik"; lat: number; lng: number }
  | { jenis: "kecamatan"; idKecamatan: string };

export interface LanggananPushPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface BuatLangganan {
  langgananPush: LanggananPushPayload;
  lokasi: LokasiLangganan;
  jenis: JenisKabar[];
}

export interface UbahLangganan {
  jenis?: JenisKabar[];
  lokasi?: LokasiLangganan;
}

export interface Langganan {
  id: string;
  wilayah: string;
  ringkasanZona: string | null;
  jenis: JenisKabar[];
  menerimaGempa: boolean;
  dibuat: string;
  kabarTerakhir: null | {
    judul: string;
    waktu: string;
  };
}

export interface PesanPush {
  judul: string;
  isi: string;
  tautan: string;
  tag: string;
  waktuSumber: string;
}

export interface DaftarBerhalaman<T> {
  item: T[];
  halaman: number;
  totalHalaman: number;
}

// ============================================================================
// Tipe Aditif v0.3 (Resmi Disetujui PM/FE — 100% Data MAGMA, Tanpa Angka Buatan)
// ============================================================================

export interface GempaHarianTercatat {
  tanggal: string; // YYYY-MM-DD
  guguran: number;
  hembusan: number;
  vulkanikDangkal: number;
  vulkanikDalam: number;
  tektonikLokal: number;
}

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface TrenGempaData {
  kode: string;
  nama: string;
  hari: number;
  posPengamatan: {
    stasiun: string[];
    pelapor: string[];
  };
  riwayatStatus: {
    berlakuSejak: string | null;
    statusSaatIni: Level;
    transisi: Array<{ tanggal: string; level: Level }>;
  };
  jumlahGuguranPerHari: GempaHarianTercatat[];
  rekomendasiHtml: string;
  poligonCapVen: GeoJsonPolygon | null;
}

export interface LaporanVarRingkas {
  nomor: string;
  tanggal: string;
  periode: string;
  level: Level;
  dibuatOleh: string;
  visual: string;
  klimatologi: string;
  gempa: string[];
  rekomendasiHtml: string;
  foto: string | null;
}

export interface LetusanItem extends LetusanTerakhir {
  id: string;
  kodeGunung: string;
  namaGunung: string;
  foto: string | null;
  pelapor: string | null;
}

export interface KabarTerbaruData {
  ringkasanGunungApi: Array<{
    level: Level;
    jumlah: number;
    daftar: Array<{ nama: string; tanggal: string | null }>;
  }>;
  gerakanTanahTerbaru: null | {
    lokasi: string;
    tanggal: string;
    zona: string | null;
    tautan: string | null;
  };
  gempaTerbaru: null | {
    lokasi: string;
    tanggal: string;
    zona: string | null;
    tautan: string | null;
  };
  rekomendasiTeknis: {
    lapsus: null | { tanggal: string; konteks: string; tautan: string | null };
    gerakanTanah: null | { tanggal: string; konteks: string; tautan: string | null };
    analisisGeologi: null | { tanggal: string; konteks: string; tautan: string | null };
  };
  letusanTerbaru: LetusanItem[];
}

export interface LaporanKhususRingkas {
  id: string;
  route: string;
  judul: string;
  nomorSurat: string | null;
  tanggal: string;
  penulis: string | null;
  gunung: null | { kode: string; nama: string };
  thumbnail: string | null;
  tautanSumber: string | null;
}

export interface LaporanKhususDetail extends LaporanKhususRingkas {
  contentHtml: string;
  kategori: string[];
  tag: string[];
  lampiran: Array<{ nama: string; url: string }>;
  peta: Array<{ nama: string; url: string; keterangan: string | null }>;
  gambar: Array<{ nama: string; url: string; keterangan: string | null }>;
}

export interface StatistikData {
  periodeHari: number;
  var: number;
  ven: number;
  vona: number;
}

export interface MawarAbuData {
  kode: string;
  nama: string;
  periodeMulai: string;
  periodeSelesai: string;
  totalVona: number;
  distribusiArah: Array<{ arah: string; jumlah: number }>;
  distribusiWarna: Array<{ warna: KodeWarnaPenerbangan; jumlah: number }>;
}

export interface KesehatanData {
  status: "ok";
  mode: "live" | "hybrid" | "mock";
  dbDriver: "postgres" | "sqlite";
  uptimeSeconds: number;
  waktu: string;
  arsipFallbackAktif?: boolean;
  sumberTerganggu?: boolean;
}

// ============================================================================
// Tipe Aditif v0.4 (Peta Layer WMS Resmi pmbgi:* & Jalur ke Titik Aman)
// ============================================================================

export const WMS_PVMBG_URL =
  "https://vsi.esdm.go.id/data/api/public/geohazard/map-layer/wms" as const;

export type IdLayerWms =
  | "krb-gunung-api"
  | "rekomendasi-gunung-api"
  | "zkgt"
  | "krb-gempa"
  | "krb-tsunami"
  | "potensi-tsunami"
  | "prakiraan-gerakan-tanah";

export type KategoriLayerWms =
  | "gunung-api"
  | "gerakan-tanah"
  | "gempa"
  | "tsunami";

export interface InfoLayerWms {
  id: IdLayerWms;
  namaLayer: string;
  judul: string;
  kategori: KategoriLayerWms;
  ringkasan: string;
  wmsUrlPublik: typeof WMS_PVMBG_URL;
  wmsUrlProxy: "/api/peta/wms";
  legendaUrl: string;
  defaultAktif: boolean;
}

export interface DaftarLayerWms {
  versiWms: "1.1.1";
  srs: "EPSG:3857";
  modeDisarankan: "direct-leaflet-getmap";
  layer: InfoLayerWms[];
}

export type ModeRute = "kendaraan" | "jalan-kaki";

export type JenisTitikAman =
  | "lapangan"
  | "balai-desa"
  | "sekolah"
  | "fasilitas-kesehatan"
  | "tempat-ibadah"
  | "titik-luar-zona";

export interface TitikAmanKandidat {
  nama: string;
  jenis: JenisTitikAman;
  titik: Titik;
  jarakGarisLurusKm: number;
  arahKompas: string;
  derajatKompas: number;
  terverifikasiAmanMagma: boolean;
  ringkasanZonaTujuan: string;
}

export interface RuteEvakuasi {
  sumberRouting: "OSRM (OpenStreetMap)" | "garis-kompas";
  mode: ModeRute;
  jarakKm: number;
  estimasiMenit: number | null;
  geometri: Array<[number, number]>;
}

export interface ArahAbuAktif {
  gunung: string;
  arah: string;
  kodeWarnaPenerbangan: KodeWarnaPenerbangan;
  terbit: string;
}

export interface SektorAman {
  arahUtama: string;
  derajat: number;
  alasan: string;
}

export interface HasilTitikAman {
  asalDalamZonaBahaya: boolean;
  bahayaAsal: string[];
  arahAbuAktif: ArahAbuAktif | null;
  sektorAman: SektorAman;
  tujuanUtama: TitikAmanKandidat;
  ruteUtama: RuteEvakuasi;
  alternatif: TitikAmanKandidat[];
  peringatan: string;
}

// ============================================================================
// Tipe Aditif v0.4.1 (Kontak Darurat BPBD Kabupaten/Provinsi untuk Siaga Rumah)
// ============================================================================

export interface KontakLembaga {
  nama: string;
  tingkat: "kabupaten" | "provinsi" | "nasional";
  telepon: string | null;
  teleponTel: string | null;
  whatsapp: string | null;
  whatsappWa: string | null;
  situsResmi: string | null;
  catatan: string;
}

export interface KontakDaruratData {
  wilayahDicari: {
    kodeKabupaten: string | null;
    kabupaten: string | null;
    provinsi: string | null;
  };
  bpbdKabupaten: KontakLembaga | null;
  bpbdProvinsi: KontakLembaga | null;
  daruratNasional: KontakLembaga[];
  sumberDirektori: string;
}

// ============================================================================
// Tipe Aditif v0.5 (Data Terbuka BMKG — Atribusi Terpisah "BMKG")
// ============================================================================

export const SUMBER_BMKG = "BMKG" as const;

export interface MetaBmkg {
  sumber: typeof SUMBER_BMKG;
  diperbaruiSumber: string | null;
  diambil: string;
  basi: boolean;
  tautanSumber: string | null;
}

export interface ResponsBmkg<T> {
  data: T;
  meta: MetaBmkg;
}

export const SUMBER_DARURAT = "Direktori Publik BPBD & BNPB" as const;

export interface MetaDarurat {
  sumber: typeof SUMBER_DARURAT;
  diperbaruiSumber: string | null;
  diambil: string;
  basi: boolean;
  tautanSumber: string | null;
}

export interface ResponsDarurat<T> {
  data: T;
  meta: MetaDarurat;
}

export type TingkatCapBmkg = "Extreme" | "Severe" | "Moderate" | "Minor" | "Unknown";

export interface PeringatanCuacaItem {
  id: string;
  judul: string;
  kejadian: string;
  tingkat: TingkatCapBmkg;
  wilayah: string[];
  berlakuMulai: string | null;
  berlakuSampai: string | null;
  deskripsi: string;
  tautan: string | null;
}

export interface PeringatanCuacaBmkgData {
  wilayahDicari: {
    kabupaten: string | null;
    provinsi: string | null;
  };
  peringatan: PeringatanCuacaItem[];
}

export interface PetaPeringatanCuacaBmkgItem extends PeringatanCuacaItem {
  poligon: GeoJsonPolygon[];
}

export interface PetaPeringatanCuacaBmkgData {
  totalAktif: number;
  peringatan: PetaPeringatanCuacaBmkgItem[];
}

export interface GempaTerkiniBmkgData {
  waktu: string;
  magnitudo: number;
  kedalamanKm: number;
  wilayah: string;
  potensi: string;
  dirasakan: string | null;
  tautan: string | null;
}

// ============================================================================
// Error terstruktur aplikasi
// ============================================================================

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly kode: KodeGalat;
  public readonly pesan: string;
  public readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    kode: KodeGalat,
    pesan: string,
    retryAfterSeconds?: number,
  ) {
    super(pesan);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.kode = kode;
    this.pesan = pesan;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
