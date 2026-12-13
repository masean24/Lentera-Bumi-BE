import {
  sanitizeHtmlSafe,
  sanitizePressReleaseHtml,
  stripHtmlToText,
} from "../security/html.js";
import { isAllowedMagmaImageHostSync } from "../security/ssrf.js";
import {
  SUMBER_RESMI,
  type Gempa,
  type GempaHarianTercatat,
  type GunungApiDetail,
  type GunungApiRingkas,
  type HasilCekTitik,
  type KameraPengamatan,
  type KodeWarnaPenerbangan,
  type LaporanKhususDetail,
  type LaporanKhususRingkas,
  type LaporanKhususTautan,
  type LaporanTerakhir,
  type LaporanVarRingkas,
  type LetusanItem,
  type LetusanTerakhir,
  type Level,
  type LevelAngka,
  type LevelLabel,
  type Meta,
  type TanggapanGerakanTanah,
  type Titik,
  type VonaTerakhir,
  type Waktu,
  type ZonaWaktu,
} from "../types.js";

// ============================================================================
// Utilitas Waktu, Zona, & Geografi
// ============================================================================

export function toWibIso(date: Date = new Date()): string {
  const offsetMs = 7 * 60 * 60 * 1000;
  const local = new Date(date.getTime() + offsetMs);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, "0");
  const d = String(local.getUTCDate()).padStart(2, "0");
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  const ss = String(local.getUTCSeconds()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`;
}

export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function formatWibDate(date: Date): string {
  return toWibIso(date).slice(0, 10);
}

export function zoneFromTimezoneType(tzType: unknown): ZonaWaktu {
  const n = Number(tzType);
  if (n === 8) return "WITA";
  if (n === 9) return "WIT";
  return "WIB";
}

export function normalizeZonaWaktu(raw: unknown, fallback: ZonaWaktu = "WIB"): ZonaWaktu {
  const s = String(raw ?? "")
    .trim()
    .toUpperCase();
  if (s === "WITA" || s.includes("MAKASSAR") || s.includes("+08")) return "WITA";
  if (s === "WIT" || s.includes("JAYAPURA") || s.includes("+09")) return "WIT";
  if (s === "WIB" || s.includes("JAKARTA") || s.includes("+07")) return "WIB";
  return fallback;
}

export function zonaOffsetHours(zona: ZonaWaktu): number {
  if (zona === "WITA") return 8;
  if (zona === "WIT") return 9;
  return 7;
}

export function zonaOffsetString(zona: ZonaWaktu): string {
  if (zona === "WITA") return "+08:00";
  if (zona === "WIT") return "+09:00";
  return "+07:00";
}

/**
 * Quirk #6: ground-movement/:id menulis jam dengan tanda hubung (mis. "12-21-00" atau "2026-12-08 12-21-00").
 * Menormalkan selalu menjadi format persis "YYYY-MM-DD HH:MM:SS".
 */
export function normalizeLocalDateTime(
  rawDatetime: unknown,
  rawDate?: unknown,
  rawTime?: unknown,
): string {
  let s = String(rawDatetime ?? "").trim();
  if (!s && rawDate) {
    const d = normalizeDateOnly(rawDate) ?? String(rawDate).trim();
    const t = String(rawTime ?? "00:00:00").trim();
    s = `${d} ${t}`;
  }
  if (!s) return "1970-01-01 00:00:00";

  // Tangani ISO seperti "2026-12-08T12:21:00+07:00" atau "2026-12-08T12:21:00Z"
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2})[:-](\d{2})(?:[:-](\d{2}))?/);
  if (isoMatch) {
    return `${isoMatch[1]} ${isoMatch[2]}:${isoMatch[3]}:${isoMatch[4] ?? "00"}`;
  }

  // Tangani d-m-Y HH:MM:SS atau d-m-Y HH-MM-SS
  const dmyMatch = s.match(/^(\d{2})-(\d{2})-(\d{4})(?:[T ](\d{2})[:-](\d{2})(?:[:-](\d{2}))?)?/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]} ${dmyMatch[4] ?? "00"}:${dmyMatch[5] ?? "00"}:${dmyMatch[6] ?? "00"}`;
  }

  // Tangani tanggal saja YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s} 00:00:00`;
  }

  return s.replace(/(\d{2})-(\d{2})-(\d{2})$/, "$1:$2:$3");
}

/**
 * Quirk #7: home/esdm menulis tanggal d-m-Y ("07-12-2026").
 * Menormalkan semua tanggal tanpa jam menjadi "YYYY-MM-DD".
 */
export function normalizeDateOnly(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;

  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;

  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;

  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return toWibIso(new Date(parsed)).slice(0, 10);
  }
  return null;
}

export function normalizeIsoTimestamp(raw: unknown, fallbackZona: ZonaWaktu = "WIB"): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  // Jika sudah punya offset atau Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    // Normalkan +0700 -> +07:00
    return s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  }
  // Jika berbentuk "YYYY-MM-DD HH:MM:SS"
  const local = normalizeLocalDateTime(s);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(local)) {
    return `${local.replace(" ", "T")}${zonaOffsetString(fallbackZona)}`;
  }
  const ms = Date.parse(s);
  if (!Number.isNaN(ms)) {
    return toWibIso(new Date(ms));
  }
  return null;
}

/**
 * Quirk #10: VONA tidak punya field time_zone — konversi issued_utc ke zona waktu gunung
 * dalam format persis "YYYY-MM-DD HH:MM:SS".
 */
export function convertUtcToLocalWaktu(issuedUtc: unknown, zona: ZonaWaktu): Waktu {
  const s = String(issuedUtc ?? "").trim();
  let utcMs = NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    utcMs = Date.parse(s.replace(" ", "T") + "Z");
  } else {
    utcMs = Date.parse(s);
  }
  if (Number.isNaN(utcMs)) {
    return {
      lokal: normalizeLocalDateTime(s),
      zona,
      iso: null,
    };
  }
  const offsetMs = zonaOffsetHours(zona) * 3600 * 1000;
  const shifted = new Date(utcMs + offsetMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  const ss = String(shifted.getUTCSeconds()).padStart(2, "0");
  return {
    lokal: `${y}-${m}-${d} ${hh}:${mm}:${ss}`,
    zona,
    iso: new Date(utcMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/**
 * Quirk #9: laporanTerakhir.periode tidak ada di JSON VAR — turunkan dari akhiran noticenumber + zona gunung.
 */
export function deriveVarPeriode(noticenumber: unknown, zona: ZonaWaktu): string {
  const s = String(noticenumber ?? "").trim();
  const suffix = s.slice(-4);
  if (suffix === "0600") return `00:00–06:00 ${zona}`;
  if (suffix === "1200") return `06:00–12:00 ${zona}`;
  if (suffix === "1800") return `12:00–18:00 ${zona}`;
  if (suffix === "2400") return `00:00–24:00 ${zona}`;
  return `00:00–24:00 ${zona}`;
}

export function buildMeta(params: {
  diperbaruiSumber: string | null;
  diambil: string;
  basi: boolean;
  tautanSumber?: string | null;
}): Meta {
  return {
    sumber: SUMBER_RESMI,
    diperbaruiSumber: params.diperbaruiSumber,
    diambil: params.diambil,
    basi: params.basi,
    tautanSumber: params.tautanSumber ?? "https://magma.esdm.go.id",
  };
}

export function roundCoord005(value: number): number {
  return Math.round(value * 20) / 20;
}

export function haversineKm(a: Titik, b: Titik): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

export function parseIndoTitik(
  rawLat: unknown,
  rawLng: unknown,
  fallback: Titik = { lat: -2.5, lng: 118.0 },
): Titik {
  const parseAxis = (raw: unknown): number => {
    if (typeof raw === "number") return raw;
    const str = String(raw ?? "")
      .trim()
      .replace(",", ".");
    const num = parseFloat(str);
    if (!Number.isFinite(num)) return NaN;
    if (/\b(?:LS|S)\b/i.test(str) && num > 0) return -num;
    if (/\b(?:BB|W)\b/i.test(str) && num > 0) return -num;
    return num;
  };
  let lat = parseAxis(rawLat);
  let lng = parseAxis(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return fallback;
  }
  // Jaga agar selalu valid terhadap batas skema Indonesia (-11.5..6.5, 94.5..141.5)
  if (lat < -11.5 || lat > 6.5 || lng < 94.5 || lng > 141.5) {
    lat = Math.min(6.5, Math.max(-11.5, lat));
    lng = Math.min(141.5, Math.max(94.5, lng));
  }
  return { lat, lng };
}

export function toProxyImageUrl(
  rawUrl: unknown,
  allowedHosts: string[],
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!isAllowedMagmaImageHostSync(trimmed, allowedHosts)) {
    return null;
  }
  return `/api/gambar?u=${encodeURIComponent(trimmed)}`;
}

/**
 * Memastikan tautanSumber yang tampil ke warga selalu berupa halaman web publik MAGMA/ESDM,
 * bukan endpoint API internal terproteksi (/api/v2/...) yang membalas 401 di browser warga.
 */
export function toPublicMagmaWebUrl(
  rawUrl: unknown,
  fallback = "https://magma.esdm.go.id",
): string {
  if (typeof rawUrl !== "string") return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return fallback;
    const host = parsed.hostname.toLowerCase();
    const isOfficialHost =
      host === "magma.esdm.go.id" ||
      host === "magma.vsi.esdm.go.id" ||
      host === "vsi.esdm.go.id";
    if (!isOfficialHost) return fallback;
    if (/\/api\/(?:v\d+|public)\b/i.test(parsed.pathname)) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

// ============================================================================
// Normalisasi Level Gunung Api (Ketentuan Teknis 8.2 & Quirk #12)
// ============================================================================

const LEVEL_MAP: Record<LevelAngka, { label: LevelLabel; defaultTeks: string }> = {
  1: { label: "Normal", defaultTeks: "Level I (Normal)" },
  2: { label: "Waspada", defaultTeks: "Level II (Waspada)" },
  3: { label: "Siaga", defaultTeks: "Level III (Siaga)" },
  4: { label: "Awas", defaultTeks: "Level IV (Awas)" },
};

export function normalizeLevel(rawLevel: unknown, rawTeks?: unknown): Level {
  let angkaNum = Number(rawLevel);
  const teksStr = typeof rawTeks === "string" ? rawTeks.trim() : "";

  if (![1, 2, 3, 4].includes(angkaNum)) {
    const upper = `${String(rawLevel ?? "")} ${teksStr}`.toUpperCase();
    if (upper.includes("IV") || upper.includes("AWAS")) angkaNum = 4;
    else if (upper.includes("III") || upper.includes("SIAGA")) angkaNum = 3;
    else if (upper.includes("II") || upper.includes("WASPADA")) angkaNum = 2;
    else angkaNum = 1;
  }

  const angka = angkaNum as LevelAngka;
  const def = LEVEL_MAP[angka];
  return {
    angka,
    label: def.label,
    // Salin teks persis dari MAGMA bila ada (Ketentuan Teknis 8.2)
    teks: teksStr || def.defaultTeks,
  };
}

// ============================================================================
// Quirk #13: Normalisasi Nama Gunung Api & Pencocokan Multi-Kabupaten
// ============================================================================

const VOLCANO_NAME_ALIASES: Record<string, string> = {
  "gunung merapi": "merapi",
  "g merapi": "merapi",
  "gunung semeru": "semeru",
  "g semeru": "semeru",
  "krakatau": "anak krakatau",
  "tangkuban perahu": "tangkuban parahu",
  "ile lewotolok": "ili lewotolok",
  "ili lewotolok": "ili lewotolok",
  "ile boleng": "ili boleng",
  "ile werung": "ili werung",
};

export function normalizeVolcanoNameKey(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^(?:gunung|gn\.?|g\.)\s+/i, "")
    .replace(/\bile\b/g, "ili")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  return VOLCANO_NAME_ALIASES[cleaned] ?? cleaned;
}

export function normalizeRegionToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^(?:kabupaten|kab\.?|kota|daerah istimewa|provinsi|prov\.?)\s+/i, "")
    .replace(/\bd\.?\s*i\.?\s*yogyakarta\b/g, "yogyakarta")
    .replace(/\bdki\s+jakarta\b/g, "jakarta")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function splitMultiKabupaten(rawKab: string): string[] {
  return rawKab
    .split(/[,;/]|\bdan\b/i)
    .map((part) => normalizeRegionToken(part))
    .filter((part) => part.length > 0);
}

export function volcanoMatchesKabupaten(volcanoKab: string, targetKab: string): boolean {
  const target = normalizeRegionToken(targetKab);
  if (!target) return false;
  const tokens = splitMultiKabupaten(volcanoKab);
  return tokens.some((tok) => tok === target || tok.includes(target) || target.includes(tok));
}

export function volcanoMatchesProvinsi(volcanoProv: string, targetProv: string): boolean {
  const target = normalizeRegionToken(targetProv);
  if (!target) return false;
  const tokens = splitMultiKabupaten(volcanoProv);
  return tokens.some((tok) => tok === target || tok.includes(target) || target.includes(tok));
}

// ============================================================================
// Quirk #3: Normalisasi 3 Format Paginasi MAGMA (Pag-A, Pag-B, Pag-C)
// ============================================================================

export interface NormalizedPagination<T> {
  items: T[];
  page: number; // selalu 1-indexed
  totalPages: number;
  total: number;
}

export function normalizePagA<T>(raw: unknown, fallbackPage = 1): NormalizedPagination<T> {
  if (Array.isArray(raw)) {
    return { items: raw as T[], page: fallbackPage, totalPages: raw.length > 0 ? 1 : 0, total: raw.length };
  }
  const obj = (raw ?? {}) as Record<string, unknown>;
  const items = Array.isArray(obj.data) ? (obj.data as T[]) : [];
  const meta = (obj.meta ?? {}) as Record<string, unknown>;
  const page = Math.max(1, Number(meta.current_page ?? obj.current_page ?? fallbackPage) || fallbackPage);
  const totalPages = Math.max(0, Number(meta.last_page ?? obj.last_page ?? (items.length > 0 ? page : 0)) || 0);
  const total = Math.max(items.length, Number(meta.total ?? obj.total ?? items.length) || 0);
  return { items, page, totalPages, total };
}

export function normalizePagB<T>(raw: unknown, fallbackPage = 1): NormalizedPagination<T> {
  // Pag-B datar (volcano/var/filter): data, current_page, last_page, total langsung di root
  const obj = (raw ?? {}) as Record<string, unknown>;
  const items = Array.isArray(obj.data) ? (obj.data as T[]) : [];
  const page = Math.max(1, Number(obj.current_page ?? fallbackPage) || fallbackPage);
  const totalPages = Math.max(0, Number(obj.last_page ?? (items.length > 0 ? page : 0)) || 0);
  const total = Math.max(items.length, Number(obj.total ?? items.length) || 0);
  return { items, page, totalPages, total };
}

export function normalizePagC<T>(raw: unknown, requestedPage0 = 0): NormalizedPagination<T> {
  // Pag-C 0-indexed (volcano/visual & volcano/helicorder): { success, data: { total, offset, limit, data: [...] } }
  const outer = (raw ?? {}) as Record<string, unknown>;
  const inner = (outer.data ?? outer) as Record<string, unknown>;
  const items = Array.isArray(inner.data) ? (inner.data as T[]) : [];
  const total = Math.max(items.length, Number(inner.total ?? items.length) || 0);
  const limit = Math.max(1, Number(inner.limit ?? 10) || 10);
  const offset = Math.max(0, Number(inner.offset ?? requestedPage0 * limit) || 0);
  const page = Math.floor(offset / limit) + 1;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return { items, page, totalPages, total };
}

// ============================================================================
// Normalizer Entitas Utama v0.2.1
// ============================================================================

export interface VolcanoMasterEntry {
  ringkas: GunungApiRingkas;
  smithsonianId: number | null;
  zona: ZonaWaktu;
  url: string | null;
}

/**
 * Menggabungkan volcano/list (metadata, koordinat, kode) dengan 1 snapshot status-date (TTL 3 menit)
 * sesuai Quirk #12 & #13. Nama yang tidak cocok tetap dipertahankan dengan kode: null.
 */
export function mergeVolcanoListAndStatusDate(
  rawList: unknown,
  rawStatusDate: unknown,
  onUnmatched?: (name: string) => void,
): VolcanoMasterEntry[] {
  const listArr: Array<Record<string, unknown>> = Array.isArray(rawList)
    ? (rawList as Array<Record<string, unknown>>)
    : Array.isArray((rawList as Record<string, unknown>)?.data)
      ? ((rawList as Record<string, unknown>).data as Array<Record<string, unknown>>)
      : [];

  const byNormName = new Map<string, Record<string, unknown>>();
  const matchedListKeys = new Set<string>();

  for (const item of listArr) {
    const name = String(item.ga_nama_gapi ?? item.nama ?? "").trim();
    if (!name) continue;
    byNormName.set(normalizeVolcanoNameKey(name), item);
  }

  const statusObj = (rawStatusDate ?? {}) as Record<string, unknown>;
  const latestGroups = Array.isArray(statusObj.latest)
    ? (statusObj.latest as Array<Record<string, unknown>>)
    : [];

  const merged: VolcanoMasterEntry[] = [];

  for (const grp of latestGroups) {
    const level = normalizeLevel(grp.level, grp.status);
    const volcanoes = Array.isArray(grp.daftar_gunungapi)
      ? grp.daftar_gunungapi
      : [];

    for (const entry of volcanoes) {
      const entryName =
        typeof entry === "string"
          ? entry.trim()
          : String((entry as Record<string, unknown>).name ?? "").trim();
      if (!entryName) continue;

      const entryDate =
        typeof entry === "object" && entry !== null
          ? normalizeDateOnly((entry as Record<string, unknown>).date)
          : null;

      const normKey = normalizeVolcanoNameKey(entryName);
      const listRow = byNormName.get(normKey);

      if (listRow) {
        matchedListKeys.add(normKey);
        const sinceObj = (listRow.since ?? {}) as Record<string, unknown>;
        const zona = zoneFromTimezoneType(sinceObj.timezone_type);
        const berlakuSejak = entryDate ?? normalizeDateOnly(sinceObj.date);
        const kodeRaw = String(listRow.ga_code ?? "").trim().toUpperCase();

        merged.push({
          ringkas: {
            kode: kodeRaw || null,
            nama: String(listRow.ga_nama_gapi ?? entryName).trim(),
            kabupaten: String(listRow.ga_kab_gapi ?? "").trim(),
            provinsi: String(listRow.ga_prov_gapi ?? "").trim(),
            titik: parseIndoTitik(listRow.ga_lat_gapi, listRow.ga_lon_gapi),
            elevasi: Number(listRow.ga_elev_gapi ?? 0) || 0,
            level,
            berlakuSejak,
            adaVona: Boolean(listRow.has_vona),
          },
          smithsonianId:
            listRow.smithsonian_id !== undefined && listRow.smithsonian_id !== null
              ? Number(listRow.smithsonian_id) || null
              : null,
          zona,
          url:
            typeof listRow.url === "string"
              ? toPublicMagmaWebUrl(listRow.url, "") || null
              : null,
        });
      } else {
        // Quirk #13 & PRD R3: log ketidakcocokan dan tetap tampilkan dengan kode: null
        onUnmatched?.(entryName);
        merged.push({
          ringkas: {
            kode: null,
            nama: entryName,
            kabupaten: "",
            provinsi: "",
            titik: { lat: -2.5, lng: 118.0 },
            elevasi: 0,
            level,
            berlakuSejak: entryDate,
            adaVona: false,
          },
          smithsonianId: null,
          zona: "WIB",
          url: null,
        });
      }
    }
  }

  // Tambahkan gunung dari volcano/list yang belum muncul di status-date (fallback aman)
  for (const [normKey, listRow] of byNormName.entries()) {
    if (matchedListKeys.has(normKey)) continue;
    const sinceObj = (listRow.since ?? {}) as Record<string, unknown>;
    const zona = zoneFromTimezoneType(sinceObj.timezone_type);
    const kodeRaw = String(listRow.ga_code ?? "").trim().toUpperCase();
    merged.push({
      ringkas: {
        kode: kodeRaw || null,
        nama: String(listRow.ga_nama_gapi ?? "").trim(),
        kabupaten: String(listRow.ga_kab_gapi ?? "").trim(),
        provinsi: String(listRow.ga_prov_gapi ?? "").trim(),
        titik: parseIndoTitik(listRow.ga_lat_gapi, listRow.ga_lon_gapi),
        elevasi: Number(listRow.ga_elev_gapi ?? 0) || 0,
        level: normalizeLevel(listRow.ga_status),
        berlakuSejak: normalizeDateOnly(sinceObj.date),
        adaVona: Boolean(listRow.has_vona),
      },
      smithsonianId:
        listRow.smithsonian_id !== undefined && listRow.smithsonian_id !== null
          ? Number(listRow.smithsonian_id) || null
          : null,
      zona,
      url:
        typeof listRow.url === "string"
          ? toPublicMagmaWebUrl(listRow.url, "") || null
          : null,
    });
  }

  // Urutkan level tertinggi dahulu, lalu alfabetis nama
  merged.sort((a, b) => {
    if (b.ringkas.level.angka !== a.ringkas.level.angka) {
      return b.ringkas.level.angka - a.ringkas.level.angka;
    }
    return a.ringkas.nama.localeCompare(b.ringkas.nama, "id");
  });

  return merged;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Mengonversi rekomendasi gunung api dari MAGMA (yang sering berupa teks polos bernomor
 * "1. ... 2. ... 3. ..." atau "Rekomendasi\n1. ...") menjadi HTML <ol><li> tersanitasi
 * tanpa mengubah kata-kata resmi PVMBG (HANDOFF-BACKEND §3 & KONTRAK v0.2.3).
 */
export function formatRekomendasiHtml(rawRek: unknown): string {
  if (Array.isArray(rawRek)) {
    const items = rawRek
      .map((item) => stripHtmlToText(String(item)))
      .filter(Boolean);
    if (items.length === 0) return "";
    return sanitizeHtmlSafe(
      `<ol>${items.map((i) => `<li>${escapeHtmlText(i)}</li>`).join("")}</ol>`,
    );
  }

  if (typeof rawRek !== "string") return "";
  const trimmed = rawRek.trim();
  if (!trimmed) return "";

  // Jika sumber sudah memakai daftar HTML <ol>/<ul>/<li>, langsung sanitasi ketat
  if (/<(?:ol|ul|li)\b/i.test(trimmed)) {
    return sanitizeHtmlSafe(trimmed);
  }

  // Normalkan teks polos (atau HTML sederhana tanpa daftar) agar nomor 1. 2. 3. terdeteksi
  const plain = /<[a-z][\s\S]*>/i.test(trimmed)
    ? stripHtmlToText(trimmed)
    : trimmed.replace(/\r\n?/g, "\n");

  // Temukan posisi awal butir bernomor berurutan 1., 2., 3., ...
  const markerRegex = /(?:^|\n|\s)(\d{1,2})\.\s+(?=\S)/g;
  const markers: Array<{ num: number; matchStart: number; contentStart: number }> = [];
  let expected = 1;
  let m: RegExpExecArray | null;

  while ((m = markerRegex.exec(plain)) !== null) {
    const num = Number(m[1]);
    if (num === expected) {
      const numStr = `${m[1]}.`;
      const idxInMatch = m[0].indexOf(numStr);
      const matchStart = m.index + idxInMatch;
      const contentStart = m.index + m[0].length;
      markers.push({ num, matchStart, contentStart });
      expected += 1;
    }
  }

  if (markers.length >= 1) {
    const rawIntro = plain.slice(0, markers[0]!.matchStart).trim();
    const introClean = rawIntro.replace(/^rekomendasi\s*:?\s*$/i, "").trim();

    const listItems: string[] = [];
    for (let i = 0; i < markers.length; i++) {
      const start = markers[i]!.contentStart;
      const end = i + 1 < markers.length ? markers[i + 1]!.matchStart : plain.length;
      const itemText = plain
        .slice(start, end)
        .replace(/\s*\n+\s*/g, " ")
        .trim();
      if (itemText) {
        listItems.push(`<li>${escapeHtmlText(itemText)}</li>`);
      }
    }

    if (listItems.length > 0) {
      const introHtml = introClean ? `<p>${escapeHtmlText(introClean)}</p>` : "";
      return sanitizeHtmlSafe(`${introHtml}<ol>${listItems.join("")}</ol>`);
    }
  }

  // Fallback untuk teks tanpa penomoran
  const paragraphs = plain
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "";
  return sanitizeHtmlSafe(
    paragraphs.map((p) => `<p>${escapeHtmlText(p)}</p>`).join(""),
  );
}

export function normalizeVarItem(
  rawVar: Record<string, unknown> | null | undefined,
  zona: ZonaWaktu,
  allowedImageHosts: string[],
): LaporanTerakhir {
  if (!rawVar) {
    return {
      nomor: "",
      tanggal: "",
      periode: deriveVarPeriode("", zona),
      visual: "",
      klimatologi: "",
      gempa: [],
      rekomendasiHtml: "",
      foto: null,
    };
  }
  const lap = (rawVar.laporan_terakhir ?? rawVar) as Record<string, unknown>;
  const nomor = String(lap.noticenumber ?? "").trim();
  const tanggal =
    normalizeDateOnly(lap.tanggal) ??
    (nomor.length >= 8
      ? `${nomor.slice(0, 4)}-${nomor.slice(4, 6)}-${nomor.slice(6, 8)}`
      : "");

  const visualObj = (lap.visual ?? {}) as Record<string, unknown>;
  const visualDesk =
    typeof lap.visual === "string"
      ? lap.visual.trim()
      : [visualObj.deskripsi, visualObj.lainnya]
          .filter((v) => typeof v === "string" && v.trim().length > 0 && v.trim() !== "-")
          .map((v) => String(v).trim())
          .join(" ");

  const klimObj = (lap.klimatologi ?? {}) as Record<string, unknown>;
  const klimatologi =
    typeof lap.klimatologi === "string"
      ? lap.klimatologi.trim()
      : String(klimObj.deskripsi ?? "").trim();

  const gempaObj = (lap.gempa ?? {}) as Record<string, unknown>;
  const rawGempaDesk = gempaObj.deskripsi;
  const gempa: string[] = Array.isArray(rawGempaDesk)
    ? rawGempaDesk.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawGempaDesk === "string" && rawGempaDesk.trim()
      ? [rawGempaDesk.trim()]
      : [];

  return {
    nomor,
    tanggal,
    periode: deriveVarPeriode(nomor, zona),
    visual: stripHtmlToText(visualDesk),
    klimatologi: stripHtmlToText(klimatologi),
    gempa,
    rekomendasiHtml: formatRekomendasiHtml(lap.rekomendasi),
    foto: toProxyImageUrl(visualObj.foto, allowedImageHosts),
  };
}

export function normalizeVarRingkas(
  rawVar: Record<string, unknown>,
  zona: ZonaWaktu,
  allowedImageHosts: string[],
): LaporanVarRingkas {
  const base = normalizeVarItem(rawVar, zona, allowedImageHosts);
  const ga = (rawVar.gunung_api ?? {}) as Record<string, unknown>;
  const lap = (rawVar.laporan_terakhir ?? rawVar) as Record<string, unknown>;
  return {
    ...base,
    level: normalizeLevel(ga.status, ga.status_teks),
    dibuatOleh: String(lap.dibuat_oleh ?? "").trim(),
  };
}

export function normalizeVenToLetusanTerakhir(
  rawVen: Record<string, unknown> | null | undefined,
): LetusanTerakhir | null {
  if (!rawVen) return null;
  const zona = normalizeZonaWaktu(rawVen.time_zone, "WIB");
  const lokal = normalizeLocalDateTime(
    rawVen.local_datetime,
    rawVen.local_date,
    rawVen.local_time,
  );
  const iso = normalizeIsoTimestamp(rawVen.iso_datetime, zona);
  const desk = (rawVen.deskripsi ?? {}) as Record<string, unknown>;

  return {
    waktu: { lokal, zona, iso },
    tingkatAktivitas: String(rawVen.tingkat_aktivitas ?? "").trim(),
    visual: stripHtmlToText(String(desk.visual ?? "")),
    instrumental: stripHtmlToText(String(desk.instrumental ?? "")),
    rekomendasi: stripHtmlToText(String(rawVen.rekomendasi ?? "")),
  };
}

export function normalizeVenToLetusanItem(
  rawVen: Record<string, unknown>,
  allowedImageHosts: string[],
): LetusanItem {
  const base = normalizeVenToLetusanTerakhir(rawVen)!;
  return {
    ...base,
    id: String(rawVen.id ?? "").trim(),
    kodeGunung: String(rawVen.code_ga ?? "").trim().toUpperCase(),
    namaGunung: String(rawVen.nama_gunung_api ?? "").trim(),
    foto: toProxyImageUrl(rawVen.foto, allowedImageHosts),
    pelapor: rawVen.pelapor ? String(rawVen.pelapor).trim() : null,
  };
}

const VALID_AVIATION_COLORS = new Set<KodeWarnaPenerbangan>([
  "GREEN",
  "YELLOW",
  "ORANGE",
  "RED",
]);

export function normalizeVonaTerakhir(
  rawVona: Record<string, unknown> | null | undefined,
  zona: ZonaWaktu,
): VonaTerakhir | null {
  if (!rawVona) return null;
  const cu = String(rawVona.cu_code ?? "")
    .trim()
    .toUpperCase() as KodeWarnaPenerbangan;
  if (!VALID_AVIATION_COLORS.has(cu)) return null;

  const terbit = convertUtcToLocalWaktu(rawVona.issued_utc ?? rawVona.issued, zona);
  const ringkasan = stripHtmlToText(
    String(rawVona.description ?? rawVona.remarks ?? ""),
  );

  return {
    nomor: String(rawVona.noticenumber ?? rawVona.uuid ?? "").trim(),
    terbit,
    kodeWarnaPenerbangan: cu,
    ringkasan,
  };
}

export function normalizePressReleaseTautan(
  rawItem: Record<string, unknown>,
): LaporanKhususTautan {
  const judul = String(rawItem.title ?? "").trim();
  const tanggal = normalizeDateOnly(rawItem.date) ?? "";
  const rawUrl = String(rawItem.detail_url ?? "").trim();
  const route = String(rawItem.route ?? "").trim();
  const fallbackUrl = route
    ? `https://magma.esdm.go.id/v1/press-release/${encodeURIComponent(route)}`
    : "https://magma.esdm.go.id";
  const tautan = toPublicMagmaWebUrl(rawUrl, fallbackUrl);
  return { judul, tanggal, tautan };
}

export function normalizeKamera(
  rawItem: Record<string, unknown>,
  allowedImageHosts: string[],
): KameraPengamatan | null {
  const urls = Array.isArray(rawItem.urls) ? rawItem.urls : [];
  const firstUrl = urls.find((u) => typeof u === "string" && u.trim().length > 0) as
    | string
    | undefined;
  const proxied = toProxyImageUrl(firstUrl, allowedImageHosts);
  if (!proxied) return null;

  const rawSensor = String(rawItem.sensor ?? "CCTV").trim().toUpperCase();
  const sensor: KameraPengamatan["sensor"] =
    rawSensor === "IRCAM" || rawSensor === "THERMAL" ? rawSensor : "CCTV";

  return {
    id: String(rawItem.id ?? "").trim(),
    stasiun: String(rawItem.station ?? "").trim(),
    sensor,
    diambil: normalizeIsoTimestamp(rawItem.captured_at, "WIB") ?? toWibIso(),
    gambar: proxied,
  };
}

export function buildGunungApiDetail(params: {
  master: VolcanoMasterEntry;
  rawVar: Record<string, unknown> | null;
  rawVen: Record<string, unknown> | null;
  rawVona: Record<string, unknown> | null;
  rawPressReleases: Array<Record<string, unknown>>;
  rawHelicorderUrl: string | null;
  kamera?: KameraPengamatan[];
  includeKameraInDetail: boolean;
  allowedImageHosts: string[];
}): GunungApiDetail {
  const detail: GunungApiDetail = {
    ...params.master.ringkas,
    laporanTerakhir: normalizeVarItem(
      params.rawVar,
      params.master.zona,
      params.allowedImageHosts,
    ),
    letusanTerakhir: normalizeVenToLetusanTerakhir(params.rawVen),
    vonaTerakhir: normalizeVonaTerakhir(params.rawVona, params.master.zona),
    laporanKhusus: params.rawPressReleases
      .slice(0, 5)
      .map(normalizePressReleaseTautan),
    helicorder: toProxyImageUrl(params.rawHelicorderUrl, params.allowedImageHosts),
  };

  // Jaga kompatibilitas 100% schema v0.2.1 (additionalProperties: false) saat false
  if (params.includeKameraInDetail && params.kamera) {
    detail.kamera = params.kamera;
  }

  return detail;
}

// ============================================================================
// Normalizer Gempa & Gerakan Tanah
// ============================================================================

function parseBooleanLoose(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  const s = String(raw ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "ya" || s === "yes";
}

export function normalizeGempa(
  raw: Record<string, unknown>,
  allowedImageHosts: string[],
): Gempa {
  const lokal = normalizeLocalDateTime(raw.local_datetime ?? raw.date);
  const zona: ZonaWaktu = "WIB"; // KONTRAK-API §3.2: gempa selalu WIB
  const iso = normalizeIsoTimestamp(raw.iso_datetime ?? lokal, zona);

  const rawMmi = raw.intensitas;
  const intensitasMmi =
    rawMmi !== null &&
    rawMmi !== undefined &&
    String(rawMmi).trim() !== "" &&
    String(rawMmi).trim() !== "-"
      ? String(rawMmi).trim()
      : null;

  return {
    id: String(raw.id ?? "").trim(),
    judul: String(raw.judul ?? "").trim(),
    waktuKejadian: { lokal, zona, iso },
    magnitudo: parseFloat(String(raw.magnitude ?? 0)) || 0,
    kedalamanKm: parseFloat(String(raw.kedalaman ?? 0)) || 0,
    titik: parseIndoTitik(raw.latitude, raw.longitude),
    lokasi: String(raw.lokasi ?? "").trim(),
    kotaTerdekat: String(raw.kota_terdekat ?? "").trim(),
    intensitasMmi,
    berpotensiTsunami: parseBooleanLoose(raw.berpotensi_tsunami),
    deskripsiHtml: sanitizeHtmlSafe(String(raw.deskripsi ?? "")),
    rekomendasiHtml: sanitizeHtmlSafe(String(raw.rekomendasi ?? "")),
    peta: toProxyImageUrl(raw.thumbnail ?? raw.peta, allowedImageHosts),
  };
}

const LEVEL_TOKEN_PATTERN =
  "(?:sangat\\s+rendah|rendah|menengah|tinggi)";
const LEVEL_RANGE_PATTERN =
  `(${LEVEL_TOKEN_PATTERN}(?:\\s*(?:[-–—]|hingga|sampai(?:\\s+dengan)?|s\\.?\\/?d\\.?|\\/)\\s*${LEVEL_TOKEN_PATTERN})?)`;

const DIRECT_KERENTANAN_RE = new RegExp(
  `^(?:zona\\s+kerentanan\\s+gerakan\\s+tanah\\s+)?${LEVEL_RANGE_PATTERN}$`,
  "i",
);

const EMBEDDED_KERENTANAN_RE = new RegExp(
  `(?:zona|tingkat)\\s+kerentanan\\s+gerakan\\s+tanah(?:[^.\\n]{0,45}?)\\b${LEVEL_RANGE_PATTERN}\\b`,
  "i",
);

function formatKerentananLevelPhrase(rawPhrase: string): string {
  const normalizedSep = rawPhrase
    .trim()
    .replace(/\s*(?:[-–—]|sampai(?:\s+dengan)?|s\.?\/?d\.?|\/)\s*/gi, " hingga ")
    .replace(/\s+/g, " ");

  return normalizedSep
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower === "hingga") return "hingga";
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Quirk #5 & KONTRAK-API v0.2.3 §3.3:
 * Mengembalikan HANYA tingkat kerentanan singkat yang eksplisit tertulis di sumber
 * (mis. "Rendah", "Menengah", "Tinggi", "Menengah hingga Tinggi").
 * Kutipan panjang kondisi daerah / morfologi / geologi dikembalikan sebagai null; tidak pernah menebak.
 */
export function extractDeterministicKerentanan(htmlOrText: string | null | undefined): string | null {
  if (!htmlOrText || typeof htmlOrText !== "string") return null;
  const text = stripHtmlToText(htmlOrText).replace(/\s+/g, " ").trim();
  if (!text) return null;

  // 1. Jika string sudah berupa label singkat resmi (mis. "Menengah hingga Tinggi" atau "Zona kerentanan gerakan tanah tinggi")
  if (text.length <= 80) {
    const direct = text.match(DIRECT_KERENTANAN_RE);
    if (direct?.[1]) {
      return formatKerentananLevelPhrase(direct[1]);
    }
  }

  // 2. Jika berada di dalam laporan HTML/teks yang secara eksplisit menyebut "Zona/Tingkat Kerentanan Gerakan Tanah <tingkat>"
  const embedded = text.match(EMBEDDED_KERENTANAN_RE);
  if (embedded?.[1]) {
    return formatKerentananLevelPhrase(embedded[1]);
  }

  // 3. Jika hanya berisi kutipan morfologi/geologi tanpa pernyataan tingkat kerentanan -> null
  return null;
}

export interface GroundMovementListMeta {
  titik: Titik;
  provinsi: string;
  kabupaten: string;
  kecamatan: string;
  kelurahan: string;
  kerentanan: string | null;
  foto: string | null;
}

function pickMoreSpecificKerentanan(
  primary: string | null,
  secondary: string | null,
): string | null {
  if (!primary) return secondary;
  if (!secondary) return primary;
  const primaryIsRange = primary.includes(" hingga ");
  const secondaryIsRange = secondary.includes(" hingga ");
  if (secondaryIsRange && !primaryIsRange) return secondary;
  return primary;
}

export function normalizeGerakanTanahListItem(
  raw: Record<string, unknown>,
  allowedImageHosts: string[],
): TanggapanGerakanTanah {
  const zona = normalizeZonaWaktu(raw.time_zone, "WIB");
  const lokal = normalizeLocalDateTime(raw.local_datetime);
  const iso = normalizeIsoTimestamp(raw.iso_datetime ?? lokal, zona);
  const deskripsi = stripHtmlToText(String(raw.deskripsi ?? ""));
  const rawKerText = typeof raw.kerentanan === "string" ? raw.kerentanan : null;
  const rawRek = raw.rekomendasi ? stripHtmlToText(String(raw.rekomendasi)) : "";
  const kerentanan = pickMoreSpecificKerentanan(
    pickMoreSpecificKerentanan(
      extractDeterministicKerentanan(rawKerText),
      extractDeterministicKerentanan(rawRek),
    ),
    extractDeterministicKerentanan(deskripsi),
  );

  return {
    id: String(raw.id ?? "").trim(),
    judul: String(raw.judul ?? "").trim(),
    waktu: { lokal, zona, iso },
    diperbarui: normalizeLocalDateTime(raw.updated_at ?? lokal),
    titik: parseIndoTitik(raw.latitude, raw.longitude),
    provinsi: String(raw.provinsi ?? "").trim(),
    kabupaten: String(raw.kabupaten_kota ?? raw.kabupaten ?? "").trim(),
    kecamatan: String(raw.kecamatan ?? "").trim(),
    kelurahan: String(raw.kelurahan ?? "").trim(),
    deskripsi,
    kerentanan,
    rekomendasi: rawRek || null,
    foto: toProxyImageUrl(raw.thumbnail ?? raw.foto_kejadian, allowedImageHosts),
  };
}

/**
 * Quirk #4, #5, #6: ground-movement/:id tidak punya koordinat & wilayah, kerentanan [], jam tanda hubung.
 */
export function normalizeGerakanTanahDetail(
  rawDetailWrapper: Record<string, unknown>,
  listMeta: GroundMovementListMeta | null,
  allowedImageHosts: string[],
): TanggapanGerakanTanah {
  const inner = (rawDetailWrapper.data ?? rawDetailWrapper) as Record<string, unknown>;
  const lap = (inner.laporan ?? inner) as Record<string, unknown>;
  const zona = normalizeZonaWaktu(lap.time_zone, "WIB");
  const lokal = normalizeLocalDateTime(
    lap.local_datetime,
    lap.local_date,
    lap.local_time,
  );
  const iso = normalizeIsoTimestamp(lap.iso_datetime ?? lokal, zona);

  const rawDeskHtml = String(lap.deskripsi ?? "");
  const deskripsi = stripHtmlToText(rawDeskHtml);

  let rekomendasi: string | null = null;
  if (Array.isArray(inner.rekomendasi) && inner.rekomendasi.length > 0) {
    const cleaned = inner.rekomendasi
      .map((r) => stripHtmlToText(String(r)))
      .filter(Boolean);
    rekomendasi = cleaned.length > 0 ? cleaned.join("\n") : null;
  } else if (typeof inner.rekomendasi === "string" && inner.rekomendasi.trim()) {
    rekomendasi = stripHtmlToText(inner.rekomendasi) || null;
  }

  let kerentanan: string | null = null;
  if (Array.isArray(lap.tingkat_kerentanan) && lap.tingkat_kerentanan.length > 0) {
    const joined = lap.tingkat_kerentanan
      .map((x) => extractDeterministicKerentanan(String(x)))
      .filter((x): x is string => Boolean(x));
    kerentanan = joined.length > 0 ? Array.from(new Set(joined)).join(", ") : null;
  }
  if (!kerentanan) {
    kerentanan =
      pickMoreSpecificKerentanan(
        extractDeterministicKerentanan(rekomendasi),
        extractDeterministicKerentanan(rawDeskHtml),
      ) ??
      extractDeterministicKerentanan(listMeta?.kerentanan) ??
      null;
  }

  const rawFoto =
    (typeof lap.foto_kejadian === "string" && lap.foto_kejadian) ||
    (typeof lap.foto_sosialisasi === "string" && lap.foto_sosialisasi) ||
    null;

  return {
    id: String(lap.id ?? "").trim(),
    judul: String(lap.judul ?? "").trim(),
    waktu: { lokal, zona, iso },
    diperbarui: normalizeLocalDateTime(lap.updated_at ?? lokal),
    titik:
      lap.latitude !== undefined && lap.longitude !== undefined
        ? parseIndoTitik(lap.latitude, lap.longitude)
        : (listMeta?.titik ?? { lat: -2.5, lng: 118.0 }),
    provinsi: String(lap.provinsi ?? listMeta?.provinsi ?? "").trim(),
    kabupaten: String(lap.kabupaten_kota ?? listMeta?.kabupaten ?? "").trim(),
    kecamatan: String(lap.kecamatan ?? listMeta?.kecamatan ?? "").trim(),
    kelurahan: String(lap.kelurahan ?? listMeta?.kelurahan ?? "").trim(),
    deskripsi,
    kerentanan,
    rekomendasi,
    foto: toProxyImageUrl(rawFoto, allowedImageHosts) ?? listMeta?.foto ?? null,
  };
}

// ============================================================================
// Normalizer Cek Lokasi Titik (POST /api/cek-lokasi — Quirk #14 & PRD R5a)
// ============================================================================

export function normalizeCekLokasiTitik(params: {
  titik: Titik;
  rawMyLocation: Record<string, unknown>;
  volcanoes: VolcanoMasterEntry[];
  rekomendasiHtmlForKrb: string | null;
}): HasilCekTitik {
  const d = (params.rawMyLocation.data ?? params.rawMyLocation) as Record<string, unknown>;

  // Quirk #14: aman terhadap provinsi/kab_kota bernilai null di pesisir/laut
  const provinsi = d.provinsi !== null && d.provinsi !== undefined ? String(d.provinsi).trim() : "";
  const kabupaten = d.kab_kota !== null && d.kab_kota !== undefined ? String(d.kab_kota).trim() : "";

  const rawVolcano = (d.volcano ?? null) as Record<string, unknown> | null;
  let krb: HasilCekTitik["krb"] = null;
  if (rawVolcano && typeof rawVolcano === "object") {
    const indga = Number(rawVolcano.indga);
    if (indga === 1 || indga === 2 || indga === 3) {
      const namobj = String(rawVolcano.namobj ?? "").trim();
      const normName = normalizeVolcanoNameKey(namobj);
      const matched = params.volcanoes.find(
        (v) => normalizeVolcanoNameKey(v.ringkas.nama) === normName,
      );
      const jarakKePuncakKm = matched
        ? haversineKm(params.titik, matched.ringkas.titik)
        : null;
      krb = {
        gunung: matched ? { ...matched.ringkas } : null,
        tingkat: indga,
        keterangan: String(rawVolcano.remark ?? "").trim(),
        jarakKePuncakKm,
      };
    }
  }

  // Pisahkan tegas volcano_advisory (pemodelan) dari KRB!
  const rawAdv = (d.volcano_advisory ?? null) as Record<string, unknown> | null;
  const pemodelan: HasilCekTitik["pemodelan"] =
    rawAdv && typeof rawAdv === "object" && (rawAdv.namobj || rawAdv.remark)
      ? {
          nama: String(rawAdv.namobj ?? "").trim(),
          keterangan: String(rawAdv.remark ?? "").trim(),
        }
      : null;

  const rawGm = (d.ground_movement ?? null) as Record<string, unknown> | null;
  const gerakanTanah: HasilCekTitik["gerakanTanah"] =
    rawGm && typeof rawGm === "object" && (rawGm.unsur || rawGm.keterangan)
      ? {
          tingkat: String(rawGm.unsur ?? "").trim(),
          keterangan: String(rawGm.keterangan ?? "").trim(),
        }
      : null;

  const rawEq = (d.earthquake ?? null) as Record<string, unknown> | null;
  const gempa: HasilCekTitik["gempa"] =
    rawEq && typeof rawEq === "object" && (rawEq.kelas || rawEq.namobj)
      ? {
          kelas: String(rawEq.kelas ?? "").trim(),
          keterangan: String(rawEq.namobj ?? "").trim(),
        }
      : null;

  // Quirk #14: paksa tsunami.tahun menjadi string
  const rawTs = (d.tsunami ?? null) as Record<string, unknown> | null;
  const tsunami: HasilCekTitik["tsunami"] =
    rawTs && typeof rawTs === "object" && (rawTs.unsur || rawTs.wilayah)
      ? {
          tingkat: String(rawTs.unsur ?? "").trim(),
          wilayah: String(rawTs.wilayah ?? "").trim(),
          tahun:
            rawTs.tahun !== null && rawTs.tahun !== undefined
              ? String(rawTs.tahun).trim()
              : "",
        }
      : null;

  // 3 gunung api terdekat dengan jarakKm (hanya gunung yang punya koordinat asli / kode)
  const gunungTerdekat = params.volcanoes
    .filter((v) => v.ringkas.kode !== null)
    .map((v) => ({
      ...v.ringkas,
      jarakKm: haversineKm(params.titik, v.ringkas.titik),
    }))
    .sort((a, b) => a.jarakKm - b.jarakKm)
    .slice(0, 3);

  return {
    jenis: "titik",
    provinsi,
    kabupaten,
    krb,
    pemodelan,
    gerakanTanah,
    gempa,
    tsunami,
    gunungTerdekat,
    rekomendasiHtml: krb ? params.rekomendasiHtmlForKrb : null,
  };
}

// ============================================================================
// Normalizer Aditif v0.3 (100% Murni Data Resmi MAGMA — Tanpa Angka Buatan)
// ============================================================================

/**
 * Murni parsing jumlah gempa tercatat per hari dari gempa.deskripsi[] pada VAR.
 * TANPA persentil, TANPA rata-rata 7 vs 30 hari, TANPA skor buatan.
 */
export function parseDailySeismicFromVars(
  rawVars: Array<Record<string, unknown>>,
): GempaHarianTercatat[] {
  const byDate = new Map<string, GempaHarianTercatat>();

  for (const item of rawVars) {
    const lap = (item.laporan_terakhir ?? item) as Record<string, unknown>;
    const nomor = String(lap.noticenumber ?? "").trim();
    const tanggal =
      normalizeDateOnly(lap.tanggal) ??
      (nomor.length >= 8
        ? `${nomor.slice(0, 4)}-${nomor.slice(4, 6)}-${nomor.slice(6, 8)}`
        : null);
    if (!tanggal) continue;

    let bucket = byDate.get(tanggal);
    if (!bucket) {
      bucket = {
        tanggal,
        guguran: 0,
        hembusan: 0,
        vulkanikDangkal: 0,
        vulkanikDalam: 0,
        tektonikLokal: 0,
      };
      byDate.set(tanggal, bucket);
    }

    const gempaObj = (lap.gempa ?? {}) as Record<string, unknown>;
    const lines = Array.isArray(gempaObj.deskripsi)
      ? gempaObj.deskripsi.map(String)
      : typeof gempaObj.deskripsi === "string"
        ? [gempaObj.deskripsi]
        : [];

    for (const line of lines) {
      const m = line.match(/(\d+)\s*kali\s+gempa\s+([^.,;]+)/i);
      if (!m) continue;
      const count = Number(m[1]);
      if (!Number.isFinite(count)) continue;
      const kind = m[2]!.toLowerCase();

      if (kind.includes("guguran")) bucket.guguran += count;
      else if (kind.includes("hembusan")) bucket.hembusan += count;
      else if (kind.includes("vulkanik dangkal")) bucket.vulkanikDangkal += count;
      else if (kind.includes("vulkanik dalam")) bucket.vulkanikDalam += count;
      else if (kind.includes("tektonik lokal")) bucket.tektonikLokal += count;
    }
  }

  return Array.from(byDate.values()).sort((a, b) =>
    a.tanggal.localeCompare(b.tanggal),
  );
}

// Pola lengkap untuk teks bebas (description): tanpa huruf tunggal n/s/e/w agar tidak salah tangkap koordinat ("7.54 S, 110.44 E") atau "N/A"
const COMPASS_PATTERNS_FULL: Array<{ label: string; regex: RegExp }> = [
  { label: "Timur Laut", regex: /\b(?:timur\s+laut|northeast|north-east|ne)\b/i },
  { label: "Tenggara", regex: /\b(?:tenggara|southeast|south-east|se)\b/i },
  { label: "Barat Daya", regex: /\b(?:barat\s+daya|southwest|south-west|sw)\b/i },
  { label: "Barat Laut", regex: /\b(?:barat\s+laut|northwest|north-west|nw)\b/i },
  { label: "Utara", regex: /\b(?:utara|north)\b/i },
  { label: "Timur", regex: /\b(?:timur|east)\b/i },
  { label: "Selatan", regex: /\b(?:selatan|south)\b/i },
  { label: "Barat", regex: /\b(?:barat|west)\b/i },
];

// Pola singkat termasuk n/s/e/w KHUSUS untuk field terstruktur vch_other VONA
const COMPASS_PATTERNS_SHORT: Array<{ label: string; regex: RegExp }> = [
  ...COMPASS_PATTERNS_FULL.slice(0, 4),
  { label: "Utara", regex: /\b(?:utara|north|n)\b/i },
  { label: "Timur", regex: /\b(?:timur|east|e)\b/i },
  { label: "Selatan", regex: /\b(?:selatan|south|s)\b/i },
  { label: "Barat", regex: /\b(?:barat|west|w)\b/i },
];

function matchCompassDirections(
  source: string,
  patterns: Array<{ label: string; regex: RegExp }>,
): string[] {
  if (!source.trim() || /\bnot\s+observed\b|\btidak\s+teramati\b/i.test(source)) {
    return [];
  }
  const matched: string[] = [];
  let remaining = source;
  // Periksa arah 2-kata dahulu agar "Timur Laut" tidak terhitung sebagai "Timur"
  for (const pat of patterns) {
    if (pat.regex.test(remaining)) {
      matched.push(pat.label);
      remaining = remaining.replace(new RegExp(pat.regex.source, "gi"), " ");
    }
  }
  return matched;
}

/**
 * Murni distribusi arah & warna VONA tercatat secara historis (tanpa label aman/tidak aman).
 */
export function aggregateMawarAbuFromVona(
  rawVonas: Array<Record<string, unknown>>,
): {
  distribusiArah: Array<{ arah: string; jumlah: number }>;
  distribusiWarna: Array<{ warna: KodeWarnaPenerbangan; jumlah: number }>;
} {
  const arahCounts = new Map<string, number>();
  const warnaCounts = new Map<KodeWarnaPenerbangan, number>([
    ["GREEN", 0],
    ["YELLOW", 0],
    ["ORANGE", 0],
    ["RED", 0],
  ]);

  for (const item of rawVonas) {
    const cu = String(item.cu_code ?? "")
      .trim()
      .toUpperCase() as KodeWarnaPenerbangan;
    if (VALID_AVIATION_COLORS.has(cu)) {
      warnaCounts.set(cu, (warnaCounts.get(cu) ?? 0) + 1);
    }

    const vchOther = String(item.vch_other ?? "").trim();
    const description = String(item.description ?? "").trim();
    // Prioritaskan field terstruktur vch_other; bila kosong baru pindai description dengan pola kata penuh
    const dirs =
      matchCompassDirections(vchOther, COMPASS_PATTERNS_SHORT).length > 0
        ? matchCompassDirections(vchOther, COMPASS_PATTERNS_SHORT)
        : matchCompassDirections(description, COMPASS_PATTERNS_FULL);

    if (dirs.length > 0) {
      for (const dir of dirs) {
        arahCounts.set(dir, (arahCounts.get(dir) ?? 0) + 1);
      }
    } else {
      arahCounts.set("Tidak Tercatat", (arahCounts.get("Tidak Tercatat") ?? 0) + 1);
    }
  }

  const distribusiArah = Array.from(arahCounts.entries())
    .map(([arah, jumlah]) => ({ arah, jumlah }))
    .sort((a, b) => b.jumlah - a.jumlah);

  const distribusiWarna = (["RED", "ORANGE", "YELLOW", "GREEN"] as KodeWarnaPenerbangan[]).map(
    (warna) => ({
      warna,
      jumlah: warnaCounts.get(warna) ?? 0,
    }),
  );

  return { distribusiArah, distribusiWarna };
}

export function normalizePressReleaseRingkas(
  raw: Record<string, unknown>,
  allowedImageHosts: string[],
): LaporanKhususRingkas {
  const vol = (raw.volcano ?? null) as Record<string, unknown> | null;
  const route = String(raw.route ?? "").trim();
  const fallbackUrl = route
    ? `https://magma.esdm.go.id/v1/press-release/${encodeURIComponent(route)}`
    : "";
  const detailUrl = toPublicMagmaWebUrl(raw.detail_url, fallbackUrl) || null;

  return {
    id: String(raw.id ?? route).trim(),
    route,
    judul: String(raw.title ?? "").trim(),
    nomorSurat: raw.letter_number ? String(raw.letter_number).trim() : null,
    tanggal: normalizeDateOnly(raw.date) ?? "",
    penulis: raw.author ? String(raw.author).trim() : null,
    gunung:
      vol && (vol.code || vol.name)
        ? {
            kode: String(vol.code ?? "").trim().toUpperCase(),
            nama: String(vol.name ?? "").trim(),
          }
        : null,
    thumbnail: toProxyImageUrl(raw.thumbnail, allowedImageHosts),
    tautanSumber: detailUrl,
  };
}

export function normalizePressReleaseDetail(
  raw: Record<string, unknown>,
  allowedImageHosts: string[],
): LaporanKhususDetail {
  const base = normalizePressReleaseRingkas(raw, allowedImageHosts);
  const toStringList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .map((x) => (typeof x === "string" ? x : String((x as Record<string, unknown>)?.name ?? "")))
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  const documents = Array.isArray(raw.documents)
    ? (raw.documents as Array<Record<string, unknown>>)
        .map((d) => ({
          nama: String(d.name ?? d.title ?? "Dokumen").trim(),
          url: String(d.url ?? "").trim(),
        }))
        .filter((d) => d.url.startsWith("https://"))
    : [];

  const mapMediaList = (val: unknown) =>
    Array.isArray(val)
      ? (val as Array<Record<string, unknown>>)
          .map((m) => {
            const rawUrl = String(m.url ?? "").trim();
            const proxied = toProxyImageUrl(rawUrl, allowedImageHosts);
            const url = proxied ?? (rawUrl.startsWith("https://") ? rawUrl : "");
            return {
              nama: String(m.name ?? "").trim(),
              url,
              keterangan: m.caption ? String(m.caption).trim() : null,
            };
          })
          .filter((m) => m.url.length > 0)
      : [];

  return {
    ...base,
    contentHtml: sanitizePressReleaseHtml(String(raw.content ?? "")),
    kategori: toStringList(raw.categories),
    tag: toStringList(raw.tags),
    lampiran: documents,
    peta: mapMediaList(raw.maps),
    gambar: mapMediaList(raw.images),
  };
}
