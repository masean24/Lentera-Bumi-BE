import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FetchLike } from "../magma/client.js";
import {
  buildMeta,
  haversineKm,
  normalizePagA,
  normalizeVonaTerakhir,
  toWibIso,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import {
  AppError,
  type ArahAbuAktif,
  type HasilCekTitik,
  type HasilTitikAman,
  type JenisTitikAman,
  type ModeRute,
  type Respons,
  type RuteEvakuasi,
  type Titik,
  type TitikAmanKandidat,
} from "../types.js";

const NOMINATIM_TIMEOUT_MS = 4_500;
const NOMINATIM_MIN_GAP_MS = 1_050; // Patuhi kebijakan penggunaan OSM Nominatim (maks 1 req/detik)
const PHOTON_TIMEOUT_MS = 2_800;
const OVERPASS_TIMEOUT_MS = 2_800;
const OSRM_TIMEOUT_MS = 4_500;
const MAX_WALKING_SPEED_MPS = 2.2; // ~7,92 km/jam — cegah ETA kecepatan mobil pada rute jalan kaki
const TARGET_VERIFIED_CANDIDATES = 3; // 1 tujuanUtama + 2 alternatif (kontrak v0.4)
const MAX_MAGMA_VERIFY_CHECKS = 6; // Sopan & anti-burst CSIRT ESDM (jeda 120 ms antar cek)
const MAX_ROUTE_POINTS = 180;
const OSM_USER_AGENT = "LenteraBumi/0.6.1 (+https://lenterabumi.web.id; mailto:admin@lenterabumi.web.id)";
const PUBLIC_POI_CELL_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // Cache 6 jam khusus daftar gedung publik OSM per grid kasar 0,1° (~11 km), BUKAN koordinat warga!
const MAX_PUBLIC_POI_CELLS = 200;

interface PublicPoiRecord {
  nama: string;
  jenis: JenisTitikAman;
  titik: Titik;
}

const publicPoiCellCache = new Map<string, { fetchedAt: number; items: PublicPoiRecord[] }>();
let nominatimChain: Promise<void> = Promise.resolve();
let lastNominatimCallMs = 0;

async function waitForNominatimSlot(): Promise<void> {
  let release!: () => void;
  const prev = nominatimChain;
  nominatimChain = new Promise<void>((r) => {
    release = r;
  });

  await prev;
  try {
    const wait = lastNominatimCallMs + NOMINATIM_MIN_GAP_MS - Date.now();
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    lastNominatimCallMs = Date.now();
  } finally {
    release();
  }
}

const PERINGATAN_RESMI =
  "Panduan navigasi pembantu untuk menjauhi zona bahaya tercatat PVMBG. Bukan jalur evakuasi resmi BPBD/BNPB; selalu ikuti rambu evakuasi dan arahan petugas di lapangan.";

const permintaanTitikAmanSchema = z
  .object({
    lat: z.number().min(-11.5).max(6.5),
    lng: z.number().min(94.5).max(141.5),
    mode: z.enum(["kendaraan", "jalan-kaki"]).optional(),
  })
  .strict();

const COMPASS_8_FULL: Array<{ label: string; deg: number; regex: RegExp }> = [
  { label: "Timur Laut", deg: 45, regex: /\b(?:timur\s+laut|northeast|north-east|ne)\b/i },
  { label: "Tenggara", deg: 135, regex: /\b(?:tenggara|southeast|south-east|se)\b/i },
  { label: "Barat Daya", deg: 225, regex: /\b(?:barat\s+daya|southwest|south-west|sw)\b/i },
  { label: "Barat Laut", deg: 315, regex: /\b(?:barat\s+laut|northwest|north-west|nw)\b/i },
  { label: "Utara", deg: 0, regex: /\b(?:utara|north)\b/i },
  { label: "Timur", deg: 90, regex: /\b(?:timur|east)\b/i },
  { label: "Selatan", deg: 180, regex: /\b(?:selatan|south)\b/i },
  { label: "Barat", deg: 270, regex: /\b(?:barat|west)\b/i },
];

const COMPASS_8_SHORT: Array<{ label: string; deg: number; regex: RegExp }> = [
  ...COMPASS_8_FULL.slice(0, 4),
  { label: "Utara", deg: 0, regex: /\b(?:utara|north|n)\b/i },
  { label: "Timur", deg: 90, regex: /\b(?:timur|east|e)\b/i },
  { label: "Selatan", deg: 180, regex: /\b(?:selatan|south|s)\b/i },
  { label: "Barat", deg: 270, regex: /\b(?:barat|west|w)\b/i },
];

const COMPASS_LABELS_ORDER = [
  "Utara",
  "Timur Laut",
  "Timur",
  "Tenggara",
  "Selatan",
  "Barat Daya",
  "Barat",
  "Barat Laut",
] as const;

export function normalizeDeg(deg: number): number {
  const n = ((Math.round(deg) % 360) + 360) % 360;
  return n === 360 ? 0 : n;
}

export function bearingDeg(from: Titik, to: Titik): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeDeg(toDeg(Math.atan2(y, x)));
}

export function degToCompassId(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 45) % 8;
  return COMPASS_LABELS_ORDER[idx]!;
}

export function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 360) % 360);
  return diff > 180 ? 360 - diff : diff;
}

export function destinationPoint(
  from: Titik,
  azimuthDeg: number,
  distanceKm: number,
): Titik {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lng1 = toRad(from.lng);
  const brng = toRad(azimuthDeg);
  const d = distanceKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );

  // Jaga agar selalu berada di dalam batas valid skema Indonesia
  const lat = Math.min(6.49, Math.max(-11.49, Number(toDeg(lat2).toFixed(5))));
  const lng = Math.min(141.49, Math.max(94.51, Number(toDeg(lng2).toFixed(5))));
  return { lat, lng };
}

function extractCompassFromVonaFields(
  vchOther: string,
  description: string,
): { label: string; deg: number } | null {
  const tryMatch = (
    text: string,
    patterns: Array<{ label: string; deg: number; regex: RegExp }>,
  ): { label: string; deg: number } | null => {
    const clean = text.trim();
    if (!clean || /\bnot\s+observed\b|\btidak\s+teramati\b/i.test(clean)) {
      return null;
    }
    for (const item of patterns) {
      if (item.regex.test(clean)) {
        return { label: item.label, deg: item.deg };
      }
    }
    return null;
  };

  return (
    tryMatch(vchOther, COMPASS_8_SHORT) ??
    tryMatch(description, COMPASS_8_FULL)
  );
}

function romanKrb(tingkat: 1 | 2 | 3): string {
  return tingkat === 3 ? "III" : tingkat === 2 ? "II" : "I";
}

function groundMovementSeverity(tingkat: string | null | undefined): number {
  const lower = String(tingkat ?? "").toLowerCase();
  if (!lower) return 0;
  if (lower.includes("tinggi")) return 3;
  if (lower.includes("menengah")) return 2;
  if (lower.includes("sangat rendah")) return 0;
  if (lower.includes("rendah")) return 1;
  return 1;
}

export function summarizeOriginHazards(hasil: HasilCekTitik): {
  asalDalamZonaBahaya: boolean;
  bahayaAsal: string[];
} {
  const bahayaAsal: string[] = [];
  let inDanger = false;

  if (hasil.krb) {
    inDanger = true;
    const namaGunung = hasil.krb.gunung?.nama ?? "";
    bahayaAsal.push(
      `KRB ${romanKrb(hasil.krb.tingkat)}${namaGunung ? ` ${namaGunung}` : ""}`,
    );
  }
  if (hasil.pemodelan) {
    inDanger = true;
    const nama = hasil.pemodelan.nama.trim();
    const pemodelanLabel = /^pemodelan\b/i.test(nama) ? nama : `Pemodelan ${nama}`;
    bahayaAsal.push(`${pemodelanLabel} (bukan KRB)`);
  }
  if (hasil.tsunami) {
    inDanger = true;
    const tingkat = hasil.tsunami.tingkat.trim();
    const tsunamiLabel = /^(?:zona\s+tsunami|krb\s+tsunami|kawasan\s+rawan\s+bencana\s+tsunami)\b/i.test(
      tingkat,
    )
      ? tingkat
      : `Zona Tsunami ${tingkat}`;
    bahayaAsal.push(
      `${tsunamiLabel}${hasil.tsunami.wilayah ? ` (${hasil.tsunami.wilayah})` : ""}`,
    );
  }
  if (hasil.gerakanTanah) {
    const sev = groundMovementSeverity(hasil.gerakanTanah.tingkat);
    if (sev >= 2) inDanger = true;
    const tingkat = hasil.gerakanTanah.tingkat.trim();
    const gmLabel = /^(?:zona\s+)?kerentanan\s+gerakan\s+tanah\b/i.test(tingkat)
      ? tingkat
      : `Kerentanan Gerakan Tanah ${tingkat}`;
    bahayaAsal.push(gmLabel);
  }
  if (hasil.gempa && /tinggi/i.test(hasil.gempa.kelas)) {
    const kelas = hasil.gempa.kelas.trim();
    const gempaLabel = /^(?:kawasan\s+rawan\s+bencana|krb)\b/i.test(kelas)
      ? kelas
      : `KRB Gempabumi ${kelas}`;
    bahayaAsal.push(gempaLabel);
  }

  return { asalDalamZonaBahaya: inDanger, bahayaAsal };
}

function evaluateDestinationSafety(
  originHasil: HasilCekTitik,
  destRaw: Record<string, unknown>,
): { safe: boolean; summary: string } {
  const d = (destRaw.data ?? destRaw) as Record<string, unknown>;
  const vol = (d.volcano ?? null) as Record<string, unknown> | null;
  const volIndga = vol && [1, 2, 3].includes(Number(vol.indga)) ? Number(vol.indga) : 0;
  const ts = (d.tsunami ?? null) as Record<string, unknown> | null;
  const hasTsunami = Boolean(ts && (ts.unsur || ts.wilayah));
  const gm = (d.ground_movement ?? null) as Record<string, unknown> | null;
  const gmTingkat = gm && gm.unsur ? String(gm.unsur).trim() : null;
  const destGmSev = groundMovementSeverity(gmTingkat);
  const originGmSev = groundMovementSeverity(originHasil.gerakanTanah?.tingkat);

  const parts: string[] = [];
  if (volIndga === 0) {
    parts.push("Di luar KRB Gunung Api");
  } else {
    const volName = String(vol?.namobj ?? "").trim();
    parts.push(
      `KRB ${romanKrb(volIndga as 1 | 2 | 3)}${volName ? ` ${volName}` : ""}`,
    );
  }

  if (!hasTsunami) {
    if (originHasil.tsunami) parts.push("Di luar zona tsunami");
  } else {
    const tsRaw = String(ts?.unsur ?? "").trim();
    const tsLabel = /^(?:zona\s+tsunami|krb\s+tsunami|kawasan\s+rawan\s+bencana\s+tsunami)\b/i.test(
      tsRaw,
    )
      ? tsRaw
      : `Zona tsunami ${tsRaw}`;
    parts.push(tsLabel);
  }

  if (gmTingkat) {
    const gmLabel = /^(?:zona\s+)?kerentanan\s+gerakan\s+tanah\b/i.test(gmTingkat)
      ? gmTingkat
      : `Kerentanan gerakan tanah ${gmTingkat.toLowerCase()}`;
    parts.push(gmLabel);
  } else {
    parts.push("Di luar zona kerentanan gerakan tanah tinggi");
  }

  // Kriteria deterministik terverifikasi di luar zona bahaya berdasarkan data resmi MAGMA:
  // Memastikan tujuan benar-benar di luar KRB gunung api (indga === 0), di luar tsunami,
  // dan di luar kerentanan gerakan tanah tinggi.
  const volcanoOk = volIndga === 0;
  const tsunamiOk = !hasTsunami;
  const gmOk = destGmSev < 3 && (originGmSev >= 3 ? destGmSev < 3 : true);

  return {
    safe: volcanoOk && tsunamiOk && gmOk,
    summary: parts.join(" · "),
  };
}

interface RawPoiCandidate {
  nama: string;
  jenis: JenisTitikAman;
  titik: Titik;
  jarakKm: number;
  bearing: number;
}

const GENERIC_PLACE_NAMES = new Set([
  "masjid",
  "mushola",
  "musholla",
  "gereja",
  "lapangan",
  "lapangan rt",
  "lapangan bola",
  "lapangan sepak bola",
  "lapangan basket",
  "lapangan voli",
  "lapangan bulu tangkis",
  "lapangan badminton",
  "lapangan tenis",
  "lapangan futsal",
  "lapangan bermain",
  "balai",
  "balai desa",
  "kantor",
  "kantor desa",
  "puskesmas",
  "klinik",
  "sekolah",
  "sd",
  "smp",
  "sma",
  "taman",
  "park",
]);

function isMeaningfulPlaceName(name: string): boolean {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 4) return false;
  const lower = clean.toLowerCase();
  if (GENERIC_PLACE_NAMES.has(lower)) return false;
  // Tolak nama generik 1 kata saja seperti "Masjid" / "Lapangan"
  const words = lower.split(" ").filter((w) => w.length > 0);
  if (words.length === 1 && clean.length < 9) return false;
  return true;
}

function classifyOsmTags(tags: Record<string, unknown>, nameHint = ""): JenisTitikAman | null {
  const leisure = String(tags.leisure ?? "").toLowerCase();
  const amenity = String(tags.amenity ?? "").toLowerCase();
  const office = String(tags.office ?? "").toLowerCase();
  const emergency = String(tags.emergency ?? "").toLowerCase();
  const building = String(tags.building ?? "").toLowerCase();
  const lowerName = nameHint.toLowerCase();

  if (emergency === "assembly_point") {
    return "lapangan";
  }
  if (["pitch", "park", "stadium", "recreation_ground", "common"].includes(leisure)) {
    return "lapangan";
  }
  if (
    ["townhall", "community_centre", "social_facility"].includes(amenity) ||
    office === "government"
  ) {
    return "balai-desa";
  }
  if (["school", "college", "university"].includes(amenity)) {
    return "sekolah";
  }
  if (["hospital", "clinic", "doctors"].includes(amenity)) {
    return "fasilitas-kesehatan";
  }
  if (amenity === "place_of_worship") {
    return "tempat-ibadah";
  }
  // Fallback nama Indonesia untuk bangunan publik / ruang terbuka OSM (non-jalan)
  const category = String(tags.category ?? "").toLowerCase();
  if (category === "highway" || category === "boundary" || category === "waterway") {
    return null;
  }
  if (/(^|\b)(balai\s+desa|balai\s+dusun|balai\s+kalurahan|balai\s+warga|kantor\s+desa|kantor\s+kelurahan|kantor\s+kalurahan|kantor\s+kecamatan|kantor\s+kapanewon|kantor\s+wali\s+nagari|barak\s+pengungsian)/i.test(lowerName)) {
    return "balai-desa";
  }
  if (/(^|\b)(lapangan|alun[\s-]alun|stadion|gor\s+)/i.test(lowerName) && !/bermain|parkir|golf/i.test(lowerName)) {
    return "lapangan";
  }
  if (/(^|\b)(puskesmas|rumah\s+sakit|rsud|klinik)/i.test(lowerName)) {
    return "fasilitas-kesehatan";
  }
  if (/(^|\b)(sdn|sd\s+negeri|sd\s+muhammadiyah|smpn|smp\s+|sman|sma\s+|smk\s+|madrasah)/i.test(lowerName)) {
    return "sekolah";
  }
  if (building === "public" || building === "civic" || building === "government") {
    return "balai-desa";
  }
  return null;
}

function computeIndonesiaBbox(
  center: Titik,
  radiusKm: number,
): { south: number; west: number; north: number; east: number } {
  const latDelta = radiusKm / 111;
  const cosLat = Math.max(0.2, Math.cos((center.lat * Math.PI) / 180));
  const lngDelta = radiusKm / (111 * cosLat);
  return {
    south: Number(Math.max(-11.49, center.lat - latDelta).toFixed(4)),
    north: Number(Math.min(6.49, center.lat + latDelta).toFixed(4)),
    west: Number(Math.max(94.51, center.lng - lngDelta).toFixed(4)),
    east: Number(Math.min(141.49, center.lng + lngDelta).toFixed(4)),
  };
}

function rankAndDiversifyPois(
  rawList: RawPoiCandidate[],
  safeBearing: number,
  targetDistKm: number,
  limit = 6,
): RawPoiCandidate[] {
  const typeRank: Record<JenisTitikAman, number> = {
    "balai-desa": 1,
    lapangan: 1.2,
    "fasilitas-kesehatan": 1.6,
    sekolah: 2.0,
    "tempat-ibadah": 2.8,
    "titik-luar-zona": 6,
  };

  // Deduplikasi nama
  const byName = new Map<string, RawPoiCandidate>();
  for (const item of rawList) {
    const key = item.nama.toLowerCase().replace(/\s+/g, " ").trim();
    const existing = byName.get(key);
    if (!existing || item.jarakKm < existing.jarakKm) {
      byName.set(key, item);
    }
  }

  const deduped = Array.from(byName.values());
  deduped.sort((a, b) => {
    const diffA = angularDiffDeg(a.bearing, safeBearing);
    const diffB = angularDiffDeg(b.bearing, safeBearing);
    // Beri sedikit preferensi jarak dekat targetDistKm (di luar KRB) agar tidak terlalu dekat bahaya maupun terlalu jauh
    const distPenaltyA = Math.abs(a.jarakKm - targetDistKm) / 6;
    const distPenaltyB = Math.abs(b.jarakKm - targetDistKm) / 6;
    const scoreA = typeRank[a.jenis] * 2.2 + diffA / 28 + distPenaltyA;
    const scoreB = typeRank[b.jenis] * 2.2 + diffB / 28 + distPenaltyB;
    return scoreA - scoreB;
  });

  // Pastikan keragaman spasial (minimal terpisah 0,7 km) dan jenis fasilitas bervariasi
  const chosen: RawPoiCandidate[] = [];
  const chosenTypes = new Map<JenisTitikAman, number>();

  for (const cand of deduped) {
    if (chosen.length >= limit) break;
    const tooClose = chosen.some((c) => haversineKm(c.titik, cand.titik) < 0.7);
    if (tooClose) continue;
    const typeCount = chosenTypes.get(cand.jenis) ?? 0;
    // Batasi maks 2 kandidat per jenis pada putaran pertama agar variasi balai desa/lapangan/puskesmas/sekolah muncul
    if (typeCount >= 2 && deduped.length > limit) continue;
    chosen.push(cand);
    chosenTypes.set(cand.jenis, typeCount + 1);
  }

  if (chosen.length < limit) {
    for (const cand of deduped) {
      if (chosen.length >= limit) break;
      if (chosen.includes(cand)) continue;
      const tooClose = chosen.some((c) => haversineKm(c.titik, cand.titik) < 0.4);
      if (tooClose) continue;
      chosen.push(cand);
    }
  }

  return chosen;
}

/**
 * Pencarian POI fasilitas umum OpenStreetMap lewat OSM Nominatim (ODbL, self-hostable via NOMINATIM_BASE_URL).
 * Mematuhi kebijakan OSM Nominatim: maks 1 req/detik, User-Agent jelas, dan cache daftar gedung publik
 * per sel grid kasar 0,1° (~11 km) — tidak pernah menyimpan koordinat warga.
 */
async function fetchNominatimPublicPois(params: {
  nominatimBaseUrl: string;
  fetchImpl: FetchLike;
  searchCenter: Titik;
  searchRadiusKm: number;
  allowCache: boolean;
}): Promise<PublicPoiRecord[]> {
  // Bulatkan pusat kotak pencarian ke grid kasar 0,1° (~11 km) agar cache hanya berisi daftar fasilitas umum publik
  const gridCenter: Titik = {
    lat: Number((Math.round(params.searchCenter.lat * 10) / 10).toFixed(1)),
    lng: Number((Math.round(params.searchCenter.lng * 10) / 10).toFixed(1)),
  };
  const cellKey = `${params.nominatimBaseUrl}|${gridCenter.lat},${gridCenter.lng}`;

  if (params.allowCache) {
    const cached = publicPoiCellCache.get(cellKey);
    if (cached && Date.now() - cached.fetchedAt < PUBLIC_POI_CELL_CACHE_TTL_MS) {
      return cached.items;
    }
  }

  const bbox = computeIndonesiaBbox(gridCenter, Math.max(9, params.searchRadiusKm));
  // Nominatim viewbox format: left(west),top(north),right(east),bottom(south)
  const viewbox = `${bbox.west},${bbox.north},${bbox.east},${bbox.south}`;
  const terms = ["balai desa", "lapangan", "puskesmas"];
  const fallbackTerms = ["kantor desa", "kantor kecamatan", "masjid"];

  const out: PublicPoiRecord[] = [];
  const seen = new Set<string>();

  const queryTerm = async (term: string): Promise<void> => {
    if (params.allowCache) {
      await waitForNominatimSlot();
    }
    const sp = new URLSearchParams({
      format: "jsonv2",
      q: term,
      viewbox,
      bounded: "1",
      limit: "6",
    });
    const url = `${params.nominatimBaseUrl}?${sp.toString()}`;
    try {
      const res = await params.fetchImpl(url, {
        method: "GET",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "User-Agent": OSM_USER_AGENT,
        },
        signal: AbortSignal.timeout(NOMINATIM_TIMEOUT_MS),
      });
      if (!res.ok) return;
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) return;

      for (const raw of rows) {
        if (!raw || typeof raw !== "object") continue;
        const r = raw as Record<string, unknown>;
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        const nama = String(r.name ?? "").trim();
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          lat < -11.5 ||
          lat > 6.5 ||
          lng < 94.5 ||
          lng > 141.5 ||
          !isMeaningfulPlaceName(nama)
        ) {
          continue;
        }
        const category = String(r.category ?? "").toLowerCase();
        const type = String(r.type ?? "").toLowerCase();
        const fakeTags: Record<string, unknown> = { category };
        if (category && type) fakeTags[category] = type;
        const jenis = classifyOsmTags(fakeTags, nama);
        if (!jenis) continue;

        const key = nama.toLowerCase().replace(/\s+/g, " ");
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          nama,
          jenis,
          titik: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
        });
      }
    } catch {
      // Abaikan gangguan sementara pada satu kata kunci
    }
  };

  for (const t of terms) {
    await queryTerm(t);
  }
  if (out.length < 4) {
    for (const t of fallbackTerms) {
      if (out.length >= 6) break;
      await queryTerm(t);
    }
  }

  if (params.allowCache && out.length > 0) {
    if (publicPoiCellCache.size >= MAX_PUBLIC_POI_CELLS) {
      const oldestKey = publicPoiCellCache.keys().next().value;
      if (oldestKey) publicPoiCellCache.delete(oldestKey);
    }
    publicPoiCellCache.set(cellKey, { fetchedAt: Date.now(), items: out });
  }

  return out;
}

function filterPublicPoisForOrigin(
  records: PublicPoiRecord[],
  params: {
    origin: Titik;
    hazardCenter: Titik | null;
    safeBearing: number;
    minDistKm: number;
    maxDistKm: number;
  },
): RawPoiCandidate[] {
  const originHazardDist = params.hazardCenter
    ? haversineKm(params.hazardCenter, params.origin)
    : null;
  const out: RawPoiCandidate[] = [];

  for (const rec of records) {
    const jarakKm = haversineKm(params.origin, rec.titik);
    if (jarakKm < params.minDistKm || jarakKm > params.maxDistKm) continue;

    const brng = bearingDeg(params.origin, rec.titik);
    if (angularDiffDeg(brng, params.safeBearing) > 85) continue;

    if (params.hazardCenter && originHazardDist !== null) {
      const candHazardDist = haversineKm(params.hazardCenter, rec.titik);
      if (candHazardDist < originHazardDist + 1.0) continue;
    }

    out.push({
      nama: rec.nama,
      jenis: rec.jenis,
      titik: rec.titik,
      jarakKm,
      bearing: brng,
    });
  }
  return out;
}

/**
 * Pencarian POI cadangan lewat Photon (Apache-2.0, data ODbL, 1 panggilan sopan agar tidak kena limit IP).
 */
async function fetchPhotonSafePois(params: {
  photonBaseUrl: string;
  fetchImpl: FetchLike;
  origin: Titik;
  hazardCenter: Titik | null;
  searchCenter: Titik;
  searchRadiusKm: number;
  safeBearing: number;
  minDistKm: number;
  maxDistKm: number;
}): Promise<RawPoiCandidate[]> {
  const bbox = computeIndonesiaBbox(params.searchCenter, params.searchRadiusKm);
  const bboxStr = `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;
  const basePhoton = params.photonBaseUrl.replace(/\/+$/, "");

  const sp = new URLSearchParams();
  sp.set("q", "balai");
  sp.set("bbox", bboxStr);
  sp.set("lat", String(params.searchCenter.lat));
  sp.set("lon", String(params.searchCenter.lng));
  sp.set("limit", "8");
  sp.append("osm_tag", "amenity:townhall");
  sp.append("osm_tag", "office:government");
  sp.append("osm_tag", "leisure:pitch");
  sp.append("osm_tag", "leisure:park");
  sp.append("osm_tag", "amenity:clinic");

  try {
    const res = await params.fetchImpl(`${basePhoton}/?${sp.toString()}`, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "User-Agent": OSM_USER_AGENT,
      },
      signal: AbortSignal.timeout(PHOTON_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: unknown };
        properties?: Record<string, unknown>;
      }>;
    };
    if (!Array.isArray(json.features)) return [];

    const records: PublicPoiRecord[] = [];
    for (const f of json.features) {
      const coords = f.geometry?.coordinates;
      if (
        !Array.isArray(coords) ||
        coords.length < 2 ||
        typeof coords[0] !== "number" ||
        typeof coords[1] !== "number"
      ) {
        continue;
      }
      const lng = coords[0];
      const lat = coords[1];
      const props = f.properties ?? {};
      const nama = String(props.name ?? "").trim();
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -11.5 ||
        lat > 6.5 ||
        lng < 94.5 ||
        lng > 141.5 ||
        !isMeaningfulPlaceName(nama)
      ) {
        continue;
      }
      const osmKey = String(props.osm_key ?? "");
      const osmVal = String(props.osm_value ?? "");
      const fakeTags: Record<string, unknown> = {};
      if (osmKey && osmVal) fakeTags[osmKey] = osmVal;
      const jenis = classifyOsmTags(fakeTags, nama);
      if (!jenis) continue;
      records.push({
        nama,
        jenis,
        titik: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
      });
    }

    return filterPublicPoisForOrigin(records, params);
  } catch {
    return [];
  }
}

async function fetchOsmSafePois(params: {
  overpassBaseUrl: string;
  fetchImpl: FetchLike;
  origin: Titik;
  hazardCenter: Titik | null;
  searchCenter: Titik;
  searchRadiusKm: number;
  safeBearing: number;
  minDistKm: number;
  maxDistKm: number;
  abortSignal?: AbortSignal;
}): Promise<RawPoiCandidate[]> {
  const bbox = computeIndonesiaBbox(params.searchCenter, Math.min(6, params.searchRadiusKm));
  const bboxStr = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const originHazardDist = params.hazardCenter
    ? haversineKm(params.hazardCenter, params.origin)
    : null;

  // Menggunakan BBOX (jauh lebih cepat dari around:) dengan node+way fasilitas umum Indonesia
  const query = `[out:json][timeout:4];(
    nw["emergency"="assembly_point"](${bboxStr});
    nw["leisure"~"^(pitch|park|stadium|recreation_ground)$"]["name"](${bboxStr});
    nw["amenity"~"^(townhall|community_centre|social_facility|school|hospital|clinic|place_of_worship)$"]["name"](${bboxStr});
    nw["office"="government"]["name"](${bboxStr});
  );out center qt 25;`;

  const timeoutSig = AbortSignal.timeout(OVERPASS_TIMEOUT_MS);
  const combinedSignal = params.abortSignal
    ? AbortSignal.any([timeoutSig, params.abortSignal])
    : timeoutSig;

  try {
    const res = await params.fetchImpl(params.overpassBaseUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json, */*",
        "User-Agent": OSM_USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: combinedSignal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      elements?: Array<{
        lat?: number;
        lon?: number;
        center?: { lat?: number; lon?: number };
        tags?: Record<string, unknown>;
      }>;
    };

    const results: RawPoiCandidate[] = [];

    for (const el of json.elements ?? []) {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      const tags = el.tags ?? {};
      const nama = String(tags.name ?? "").trim();
      if (
        typeof lat !== "number" ||
        typeof lng !== "number" ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        !isMeaningfulPlaceName(nama) ||
        lat < -11.5 ||
        lat > 6.5 ||
        lng < 94.5 ||
        lng > 141.5
      ) {
        continue;
      }

      const jenis = classifyOsmTags(tags, nama);
      if (!jenis) continue;

      const pt: Titik = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
      const jarakKm = haversineKm(params.origin, pt);
      if (jarakKm < params.minDistKm || jarakKm > params.maxDistKm) continue;

      const brng = bearingDeg(params.origin, pt);
      if (angularDiffDeg(brng, params.safeBearing) > 85) continue;

      if (params.hazardCenter && originHazardDist !== null) {
        const candHazardDist = haversineKm(params.hazardCenter, pt);
        if (candHazardDist < originHazardDist + 1.0) continue;
      }

      results.push({ nama, jenis, titik: pt, jarakKm, bearing: brng });
    }

    return results;
  } catch {
    return [];
  }
}

function downsampleCoordinates(
  coords: Array<[number, number]>,
  maxPoints: number,
): Array<[number, number]> {
  if (coords.length <= maxPoints) return coords;
  const out: Array<[number, number]> = [coords[0]!];
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(coords[Math.round(i * step)]!);
  }
  out.push(coords[coords.length - 1]!);
  return out;
}

async function fetchOsrmRoute(params: {
  osrmBaseUrl: string;
  osrmFootBaseUrl: string;
  fetchImpl: FetchLike;
  origin: Titik;
  dest: Titik;
  mode: ModeRute;
}): Promise<RuteEvakuasi> {
  const straightKm = haversineKm(params.origin, params.dest);
  const fallback: RuteEvakuasi = {
    sumberRouting: "garis-kompas",
    mode: params.mode,
    jarakKm: straightKm,
    estimasiMenit: null,
    geometri: [
      [params.origin.lng, params.origin.lat],
      [params.dest.lng, params.dest.lat],
    ],
  };

  const profile = params.mode === "jalan-kaki" ? "foot" : "driving";
  const candidateBaseUrls =
    params.mode === "jalan-kaki"
      ? [params.osrmFootBaseUrl, params.osrmBaseUrl].filter(
          (u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx,
        )
      : [params.osrmBaseUrl];

  for (const baseUrl of candidateBaseUrls) {
    const url = `${baseUrl}/route/v1/${profile}/${params.origin.lng},${params.origin.lat};${params.dest.lng},${params.dest.lat}?overview=simplified&geometries=geojson`;

    try {
      const res = await params.fetchImpl(url, {
        method: "GET",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "User-Agent": OSM_USER_AGENT,
        },
        signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
      });
      if (!res.ok) continue;

      const json = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: unknown };
        }>;
      };

      const route = json.routes?.[0];
      const rawCoords = route?.geometry?.coordinates;
      if (
        json.code !== "Ok" ||
        !route ||
        !Array.isArray(rawCoords) ||
        rawCoords.length < 2
      ) {
        continue;
      }

      const validCoords: Array<[number, number]> = [];
      for (const pair of rawCoords) {
        if (
          Array.isArray(pair) &&
          pair.length >= 2 &&
          typeof pair[0] === "number" &&
          typeof pair[1] === "number" &&
          Number.isFinite(pair[0]) &&
          Number.isFinite(pair[1])
        ) {
          validCoords.push([Number(pair[0].toFixed(5)), Number(pair[1].toFixed(5))]);
        }
      }
      if (validCoords.length < 2) continue;

      const distanceMeters =
        typeof route.distance === "number" && Number.isFinite(route.distance)
          ? route.distance
          : straightKm * 1000;
      const jarakKm =
        typeof route.distance === "number" && Number.isFinite(route.distance)
          ? Math.max(0, Math.round((route.distance / 1000) * 10) / 10)
          : straightKm;

      let estimasiMenit: number | null =
        typeof route.duration === "number" &&
        Number.isFinite(route.duration) &&
        route.duration > 0
          ? Math.max(1, Math.round(route.duration / 60))
          : null;

      // Sanity guard wajib: tolak ETA jalan kaki bila kecepatan tersirat > 2,2 m/s (> ~8 km/jam)
      // (mis. fallback ke instance OSRM publik yang hanya melayani profil berkendara).
      if (
        params.mode === "jalan-kaki" &&
        estimasiMenit !== null &&
        typeof route.duration === "number" &&
        route.duration > 0 &&
        distanceMeters / route.duration > MAX_WALKING_SPEED_MPS
      ) {
        estimasiMenit = null;
      }

      return {
        sumberRouting: "OSRM (OpenStreetMap)",
        mode: params.mode,
        jarakKm,
        estimasiMenit,
        geometri: downsampleCoordinates(validCoords, MAX_ROUTE_POINTS),
      };
    } catch {
      continue;
    }
  }

  return fallback;
}

export interface EvakuasiRouteOptions {
  externalFetchImpl?: FetchLike;
}

export function registerEvakuasiRoutes(
  app: FastifyInstance,
  service: MagmaService,
  options: EvakuasiRouteOptions = {},
): void {
  const externalFetch = options.externalFetchImpl ?? globalThis.fetch.bind(globalThis);
  const useExternalNetwork =
    service.appConfig.magmaMode !== "mock" || Boolean(options.externalFetchImpl);

  // POST /api/evakuasi/titik-aman — Kontrak v0.4 §3.10
  // Koordinat hanya di body POST; NOL cache & NOL log koordinat (PRD R4).
  app.post("/api/evakuasi/titik-aman", async (req, reply) => {
    const parsed = permintaanTitikAmanSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Koordinat harus berada di wilayah Indonesia (lintang -11,5 sampai 6,5; bujur 94,5 sampai 141,5) dengan mode 'kendaraan' atau 'jalan-kaki'.",
      );
    }

    const origin: Titik = { lat: parsed.data.lat, lng: parsed.data.lng };
    const mode: ModeRute = parsed.data.mode ?? "kendaraan";

    // 1. Cek status bahaya resmi di titik asal via MAGMA my-location (nol cache/log)
    const { hasil: originHasil, meta: originMeta } =
      await service.checkLocationPoint(origin);
    const { asalDalamZonaBahaya, bahayaAsal } = summarizeOriginHazards(originHasil);

    // 2. Cek arah abu VONA terkini pada gunung KRB atau gunung terdekat <= 50 km
    const focusVolcano =
      originHasil.krb?.gunung ??
      (originHasil.gunungTerdekat[0] && originHasil.gunungTerdekat[0].jarakKm <= 50
        ? originHasil.gunungTerdekat[0]
        : null);

    let arahAbuAktif: ArahAbuAktif | null = null;
    let ashBearingDeg: number | null = null;

    if (focusVolcano?.kode) {
      const vonaRes = await service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/vona/filter",
          { code: focusVolcano.kode, page: 1 },
          {
            cacheKey: `v2:volcano:vona:filter:${focusVolcano.kode}:p1`,
            ttlMs: 5 * 60 * 1000,
            staleThresholdMs: 60 * 60 * 1000,
          },
        )
        .catch(() => null);

      if (vonaRes) {
        const rawVona =
          normalizePagA<Record<string, unknown>>(vonaRes.payload, 1).items[0] ?? null;
        if (rawVona) {
          const masterEntries = (await service.getVolcanoMaster().catch(() => null))?.entries;
          const zona =
            masterEntries?.find((e) => e.ringkas.kode === focusVolcano.kode)?.zona ?? "WIB";
          const normVona = normalizeVonaTerakhir(rawVona, zona);
          const compass = extractCompassFromVonaFields(
            String(rawVona.vch_other ?? ""),
            String(rawVona.description ?? ""),
          );
          if (normVona && compass) {
            ashBearingDeg = compass.deg;
            arahAbuAktif = {
              gunung: focusVolcano.nama,
              arah: compass.label,
              kodeWarnaPenerbangan: normVona.kodeWarnaPenerbangan,
              terbit: normVona.terbit.iso ?? `${normVona.terbit.lokal} ${normVona.terbit.zona}`,
            };
          }
        }
      }
    }

    // 3. Hitung sektor arah aman deterministik (menjauhi puncak/zona & hindari arah abu VONA)
    let safeBearing = 180;
    let alasan =
      "Mengarah ke ruang terbuka atau fasilitas publik terdekat di luar zona bahaya tercatat PVMBG.";
    let escapeDistKm = mode === "jalan-kaki" ? 3.5 : 6.0;

    if (originHasil.krb) {
      const krbGunung = originHasil.krb.gunung ?? originHasil.gunungTerdekat[0] ?? null;
      escapeDistKm =
        originHasil.krb.tingkat === 3
          ? mode === "jalan-kaki"
            ? 7.0
            : 12.0
          : originHasil.krb.tingkat === 2
            ? mode === "jalan-kaki"
              ? 5.5
              : 9.5
            : mode === "jalan-kaki"
              ? 4.0
              : 7.0;

      if (krbGunung) {
        // Menjauhi puncak gunung
        safeBearing = bearingDeg(krbGunung.titik, origin);
        if (ashBearingDeg !== null && angularDiffDeg(safeBearing, ashBearingDeg) < 60) {
          // Belokkan menyamping dari arah angin abu aktif sambil tetap menjauhi puncak
          const plus75 = normalizeDeg(safeBearing + 75);
          const minus75 = normalizeDeg(safeBearing - 75);
          safeBearing =
            angularDiffDeg(plus75, ashBearingDeg) >= angularDiffDeg(minus75, ashBearingDeg)
              ? plus75
              : minus75;
          alasan = `Menjauhi puncak Gunung ${krbGunung.nama} dan menghindari sektor sebaran abu VONA terkini (${arahAbuAktif!.arah}).`;
        } else if (arahAbuAktif) {
          alasan = `Menjauhi puncak Gunung ${krbGunung.nama} serta tidak searah dengan sebaran abu VONA terkini (${arahAbuAktif.arah}).`;
        } else {
          alasan = `Menjauhi puncak Gunung ${krbGunung.nama} menuju kawasan di luar KRB ${romanKrb(originHasil.krb.tingkat)}.`;
        }
      }
    } else if (originHasil.tsunami) {
      escapeDistKm = mode === "jalan-kaki" ? 2.5 : 4.5;
      // Jika ada gunung/daratan referensi di belakang pesisir, gunakan sebagai vektor awal ke pedalaman
      const inlandRef = originHasil.gunungTerdekat[0];
      safeBearing = inlandRef ? bearingDeg(origin, inlandRef.titik) : 0;
      alasan =
        "Menjauhi kawasan pesisir rawan tsunami menuju area daratan lebih tinggi di luar zona bahaya tsunami.";
    } else if (originHasil.pemodelan && focusVolcano) {
      escapeDistKm = mode === "jalan-kaki" ? 3.5 : 6.0;
      safeBearing = bearingDeg(focusVolcano.titik, origin);
      alasan = `Menjauhi area pemodelan ${originHasil.pemodelan.nama} dan puncak Gunung ${focusVolcano.nama}.`;
    } else if (
      focusVolcano &&
      focusVolcano.jarakKm !== undefined &&
      focusVolcano.jarakKm <= 30
    ) {
      escapeDistKm = mode === "jalan-kaki" ? 2.5 : 5.0;
      safeBearing = bearingDeg(focusVolcano.titik, origin);
      alasan = `Menjauhi lereng Gunung ${focusVolcano.nama} menuju ruang terbuka atau fasilitas publik terdekat.`;
    } else {
      escapeDistKm = mode === "jalan-kaki" ? 2.0 : 4.0;
      safeBearing = 0;
      alasan = asalDalamZonaBahaya
        ? "Mengarah ke ruang terbuka atau fasilitas publik terdekat di luar zona kerentanan gerakan tanah tinggi."
        : "Lokasi asal berada di luar zona bahaya tinggi; ditampilkan titik kumpul terbuka terdekat sebagai referensi siaga.";
    }

    // 4. Cari kandidat titik kumpul nyata dari OpenStreetMap (Photon Apache-2.0 + Overpass fallback)
    const hazardCenter = originHasil.krb
      ? (originHasil.krb.gunung?.titik ?? originHasil.gunungTerdekat[0]?.titik ?? null)
      : originHasil.pemodelan && focusVolcano
        ? focusVolcano.titik
        : null;

    const searchCenter = destinationPoint(origin, safeBearing, escapeDistKm * 1.1);
    const searchRadiusKm = Math.min(10, Math.max(4.5, escapeDistKm * 0.85));
    const minDistKm = originHasil.krb
      ? mode === "jalan-kaki"
        ? 2.0
        : 3.0
      : asalDalamZonaBahaya
        ? 1.2
        : 0.4;
    const maxDistKm = mode === "jalan-kaki" ? 18 : 30;

    let rawNamedPois: RawPoiCandidate[] = [];
    if (useExternalNetwork) {
      const allowCellCache = !options.externalFetchImpl;
      // 1. Utamakan OSM Nominatim (patuh 1 req/dtk + cache sel publik 11 km)
      const nominatimRecords = await fetchNominatimPublicPois({
        nominatimBaseUrl: service.appConfig.nominatimBaseUrl,
        fetchImpl: externalFetch,
        searchCenter,
        searchRadiusKm,
        allowCache: allowCellCache,
      });
      rawNamedPois = filterPublicPoisForOrigin(nominatimRecords, {
        origin,
        hazardCenter,
        safeBearing,
        minDistKm,
        maxDistKm,
      });

      // 2. Cadangan Photon (1 panggilan sopan) & Overpass hanya bila Nominatim < 4 kandidat
      if (rawNamedPois.length < 4) {
        const [photonPois, overpassPois] = await Promise.all([
          fetchPhotonSafePois({
            photonBaseUrl: service.appConfig.photonBaseUrl,
            fetchImpl: externalFetch,
            origin,
            hazardCenter,
            searchCenter,
            searchRadiusKm,
            safeBearing,
            minDistKm,
            maxDistKm,
          }),
          fetchOsmSafePois({
            overpassBaseUrl: service.appConfig.overpassBaseUrl,
            fetchImpl: externalFetch,
            origin,
            hazardCenter,
            searchCenter,
            searchRadiusKm,
            safeBearing,
            minDistKm,
            maxDistKm,
          }),
        ]);
        rawNamedPois = [...rawNamedPois, ...photonPois, ...overpassPois];
      }
    }

    const osmPois = rankAndDiversifyPois(rawNamedPois, safeBearing, escapeDistKm, 5);

    const fallbackBearings = originHasil.tsunami
      ? [safeBearing, normalizeDeg(safeBearing + 90), normalizeDeg(safeBearing - 90)]
      : [safeBearing, normalizeDeg(safeBearing + 30), normalizeDeg(safeBearing - 30)];

    const fallbackCandidates: RawPoiCandidate[] = fallbackBearings.map((deg, idx) => {
      const dist = idx === 0 ? escapeDistKm * 1.25 : idx === 1 ? escapeDistKm * 1.55 : escapeDistKm * 1.85;
      const pt = destinationPoint(origin, deg, dist);
      const arah = degToCompassId(deg);
      return {
        nama: `Area Luar Zona Bahaya (Sektor ${arah})`,
        jenis: "titik-luar-zona",
        titik: pt,
        jarakKm: haversineKm(origin, pt),
        bearing: deg,
      };
    });

    // Antrean kandidat: prioritaskan tempat umum bernama dulu, lalu titik cadangan lebih jauh
    const verificationQueue: RawPoiCandidate[] = [...osmPois, ...fallbackCandidates];

    // 5. Verifikasi kandidat secara BERURUTAN (anti-burst CSIRT) ke MAGMA my-location
    // Berhenti segera setelah mendapat 3 kandidat yang terverifikasi di luar zona bahaya!
    const verifiedSafe: TitikAmanKandidat[] = [];
    const verifiedOther: TitikAmanKandidat[] = [];
    let checksPerformed = 0;

    for (const cand of verificationQueue) {
      if (verifiedSafe.length >= TARGET_VERIFIED_CANDIDATES) break;
      if (checksPerformed >= MAX_MAGMA_VERIFY_CHECKS) break;

      if (checksPerformed > 0 && service.appConfig.magmaMode !== "mock") {
        await new Promise((r) => setTimeout(r, 120));
      }
      checksPerformed += 1;

      let isSafe = false;
      let zoneSummary = "Belum terverifikasi ke layanan zonasi PVMBG";

      try {
        const destRes = await service.clientInstance.fetchMyLocationLive(cand.titik);
        const evalRes = evaluateDestinationSafety(originHasil, destRes.payload);
        isSafe = evalRes.safe;
        zoneSummary = evalRes.summary;
      } catch {
        isSafe = false;
        zoneSummary = "Verifikasi zonasi PVMBG sementara tidak tersedia";
      }

      const item: TitikAmanKandidat = {
        nama: cand.nama,
        jenis: cand.jenis,
        titik: cand.titik,
        jarakGarisLurusKm: cand.jarakKm,
        arahKompas: degToCompassId(cand.bearing),
        derajatKompas: normalizeDeg(cand.bearing),
        terverifikasiAmanMagma: isSafe,
        ringkasanZonaTujuan: zoneSummary,
      };

      if (isSafe) {
        verifiedSafe.push(item);
      } else {
        verifiedOther.push(item);
      }
    }

    const sortCandidates = (list: TitikAmanKandidat[]): void => {
      list.sort((a, b) => {
        if (a.terverifikasiAmanMagma !== b.terverifikasiAmanMagma) {
          return a.terverifikasiAmanMagma ? -1 : 1;
        }
        const aNamed = a.jenis !== "titik-luar-zona";
        const bNamed = b.jenis !== "titik-luar-zona";
        if (aNamed !== bNamed) return aNamed ? -1 : 1;
        return a.jarakGarisLurusKm - b.jarakGarisLurusKm;
      });
    };

    // Jika ada kandidat yang terverifikasi di luar zona bahaya, JANGAN tampilkan kandidat tidak terverifikasi
    const finalList = verifiedSafe.length > 0 ? verifiedSafe : verifiedOther;
    sortCandidates(finalList);

    const tujuanUtama = finalList[0]!;
    const alternatif = finalList.slice(1, 3); // Kontrak maxItems: 2

    // Selaraskan sektorAman dengan arah terverifikasi bila tsunami/non-gunung menemukan arah aman lebih jelas
    const finalBearing =
      originHasil.tsunami && tujuanUtama.terverifikasiAmanMagma
        ? tujuanUtama.derajatKompas
        : normalizeDeg(safeBearing);

    // 6. Hitung rute jalan via OSRM open-source (fallback garis-kompas bila lambat/offline)
    const ruteUtama: RuteEvakuasi = useExternalNetwork
      ? await fetchOsrmRoute({
          osrmBaseUrl: service.appConfig.osrmBaseUrl,
          osrmFootBaseUrl: service.appConfig.osrmFootBaseUrl,
          fetchImpl: externalFetch,
          origin,
          dest: tujuanUtama.titik,
          mode,
        })
      : {
          sumberRouting: "garis-kompas",
          mode,
          jarakKm: tujuanUtama.jarakGarisLurusKm,
          estimasiMenit: null,
          geometri: [
            [origin.lng, origin.lat],
            [tujuanUtama.titik.lng, tujuanUtama.titik.lat],
          ],
        };

    const data: HasilTitikAman = {
      asalDalamZonaBahaya,
      bahayaAsal,
      arahAbuAktif,
      sektorAman: {
        arahUtama: degToCompassId(finalBearing),
        derajat: finalBearing,
        alasan,
      },
      tujuanUtama,
      ruteUtama,
      alternatif,
      peringatan: PERINGATAN_RESMI,
    };

    const response: Respons<HasilTitikAman> = {
      data,
      meta: buildMeta({
        diperbaruiSumber: originMeta.diperbaruiSumber,
        diambil: toWibIso(),
        basi: originMeta.basi,
        tautanSumber: "https://magma.esdm.go.id",
      }),
    };

    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(200)
      .send(response);
  });
}
