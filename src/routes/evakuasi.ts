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

const OVERPASS_TIMEOUT_MS = 3_500;
const OSRM_TIMEOUT_MS = 4_000;
const MAX_VERIFIED_CANDIDATES = 3; // Sopan & anti-burst CSIRT ESDM
const MAX_ROUTE_POINTS = 180;

const PERINGATAN_RESMI =
  "Panduan navigasi pembantu untuk menjauhi zona bahaya tercatat PVMBG. Bukan jalur evakuasi resmi BPBD/BNPB; selalu ikuti rambu evakuasi dan arahan petugas di lapangan.";

const permintaanTitikAmanSchema = z
  .object({
    lat: z.number().min(-11.5).max(6.5),
    lng: z.number().min(94.5).max(141.5),
    mode: z.enum(["kendaraan", "jalan-kaki"]).optional(),
  })
  .strict();

const COMPASS_8: Array<{ label: string; deg: number; regex: RegExp }> = [
  { label: "Timur Laut", deg: 45, regex: /\b(?:timur\s+laut|northeast|north-east|ne)\b/i },
  { label: "Tenggara", deg: 135, regex: /\b(?:tenggara|southeast|south-east|se)\b/i },
  { label: "Barat Daya", deg: 225, regex: /\b(?:barat\s+daya|southwest|south-west|sw)\b/i },
  { label: "Barat Laut", deg: 315, regex: /\b(?:barat\s+laut|northwest|north-west|nw)\b/i },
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

function extractCompassFromVonaText(text: string): { label: string; deg: number } | null {
  if (!text) return null;
  if (/\bnot\s+observed\b|\btidak\s+teramati\b/i.test(text)) {
    return null;
  }
  for (const item of COMPASS_8) {
    if (item.regex.test(text)) {
      return { label: item.label, deg: item.deg };
    }
  }
  return null;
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

function summarizeOriginHazards(hasil: HasilCekTitik): {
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
    bahayaAsal.push(`Pemodelan ${hasil.pemodelan.nama} (bukan KRB)`);
  }
  if (hasil.tsunami) {
    inDanger = true;
    bahayaAsal.push(
      `Zona Tsunami ${hasil.tsunami.tingkat}${hasil.tsunami.wilayah ? ` (${hasil.tsunami.wilayah})` : ""}`,
    );
  }
  if (hasil.gerakanTanah) {
    const sev = groundMovementSeverity(hasil.gerakanTanah.tingkat);
    if (sev >= 2) inDanger = true;
    bahayaAsal.push(`Kerentanan Gerakan Tanah ${hasil.gerakanTanah.tingkat}`);
  }
  if (hasil.gempa && /tinggi/i.test(hasil.gempa.kelas)) {
    bahayaAsal.push(`KRB Gempabumi ${hasil.gempa.kelas}`);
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
    parts.push(`Zona tsunami ${String(ts?.unsur ?? "").trim()}`);
  }

  if (gmTingkat) {
    parts.push(`Kerentanan gerakan tanah ${gmTingkat.toLowerCase()}`);
  } else {
    parts.push("Di luar zona kerentanan gerakan tanah tinggi");
  }

  // Kriteria deterministik terverifikasi lebih aman berdasarkan data resmi MAGMA:
  const volcanoOk = originHasil.krb
    ? volIndga === 0 || volIndga < originHasil.krb.tingkat
    : volIndga === 0;
  const tsunamiOk = !hasTsunami;
  const gmOk = originGmSev >= 3 ? destGmSev < 3 : destGmSev < 3;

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

function classifyOsmTags(tags: Record<string, unknown>): JenisTitikAman | null {
  const leisure = String(tags.leisure ?? "").toLowerCase();
  const amenity = String(tags.amenity ?? "").toLowerCase();
  const office = String(tags.office ?? "").toLowerCase();

  if (["pitch", "park", "stadium", "recreation_ground"].includes(leisure)) {
    return "lapangan";
  }
  if (["townhall", "community_centre"].includes(amenity) || office === "government") {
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
  return null;
}

async function fetchOsmSafePois(params: {
  overpassBaseUrl: string;
  fetchImpl: FetchLike;
  origin: Titik;
  searchCenter: Titik;
  searchRadiusM: number;
  safeBearing: number;
  minDistKm: number;
}): Promise<RawPoiCandidate[]> {
  const query = `[out:json][timeout:4];(
    nwr(around:${params.searchRadiusM},${params.searchCenter.lat},${params.searchCenter.lng})["leisure"~"^(pitch|park|stadium)$"]["name"];
    nwr(around:${params.searchRadiusM},${params.searchCenter.lat},${params.searchCenter.lng})["amenity"~"^(townhall|community_centre|school|hospital|clinic|place_of_worship)$"]["name"];
  );out center 25;`;

  try {
    const res = await params.fetchImpl(params.overpassBaseUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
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

    const seenNames = new Set<string>();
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
        !nama ||
        lat < -11.5 ||
        lat > 6.5 ||
        lng < 94.5 ||
        lng > 141.5
      ) {
        continue;
      }

      const jenis = classifyOsmTags(tags);
      if (!jenis) continue;

      const normName = nama.toLowerCase();
      if (seenNames.has(normName)) continue;

      const pt: Titik = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
      const jarakKm = haversineKm(params.origin, pt);
      if (jarakKm < params.minDistKm || jarakKm > 25) continue;

      const brng = bearingDeg(params.origin, pt);
      if (angularDiffDeg(brng, params.safeBearing) > 85) continue;

      seenNames.add(normName);
      results.push({ nama, jenis, titik: pt, jarakKm, bearing: brng });
    }

    // Prioritaskan lapangan/balai-desa/sekolah/faskes lalu terdekat di sektor aman
    const typeRank: Record<JenisTitikAman, number> = {
      lapangan: 1,
      "balai-desa": 2,
      sekolah: 3,
      "fasilitas-kesehatan": 4,
      "tempat-ibadah": 5,
      "titik-luar-zona": 6,
    };

    results.sort((a, b) => {
      const diffA = angularDiffDeg(a.bearing, params.safeBearing);
      const diffB = angularDiffDeg(b.bearing, params.safeBearing);
      const scoreA = typeRank[a.jenis] * 2 + diffA / 30 + a.jarakKm / 5;
      const scoreB = typeRank[b.jenis] * 2 + diffB / 30 + b.jarakKm / 5;
      return scoreA - scoreB;
    });

    return results.slice(0, 4);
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
  const url = `${params.osrmBaseUrl}/route/v1/${profile}/${params.origin.lng},${params.origin.lat};${params.dest.lng},${params.dest.lat}?overview=simplified&geometries=geojson`;

  try {
    const res = await params.fetchImpl(url, {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
    });
    if (!res.ok) return fallback;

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
      return fallback;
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
    if (validCoords.length < 2) return fallback;

    const jarakKm =
      typeof route.distance === "number" && Number.isFinite(route.distance)
        ? Math.max(0, Math.round((route.distance / 1000) * 10) / 10)
        : straightKm;
    const estimasiMenit =
      typeof route.duration === "number" && Number.isFinite(route.duration)
        ? Math.max(1, Math.round(route.duration / 60))
        : null;

    return {
      sumberRouting: "OSRM (OpenStreetMap)",
      mode: params.mode,
      jarakKm,
      estimasiMenit,
      geometri: downsampleCoordinates(validCoords, MAX_ROUTE_POINTS),
    };
  } catch {
    return fallback;
  }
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
          const dirSource = `${String(rawVona.vch_other ?? "")} ${String(rawVona.description ?? "")}`;
          const compass = extractCompassFromVonaText(dirSource);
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
            ? 6.0
            : 10.0
          : originHasil.krb.tingkat === 2
            ? mode === "jalan-kaki"
              ? 4.5
              : 8.0
            : mode === "jalan-kaki"
              ? 3.5
              : 6.0;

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

    // 4. Cari kandidat titik kumpul nyata dari OpenStreetMap (Overpass) + fallback sektor aman
    const searchCenter = destinationPoint(origin, safeBearing, escapeDistKm);
    const minDistKm = asalDalamZonaBahaya ? 1.2 : 0.4;

    const osmPois = useExternalNetwork
      ? await fetchOsmSafePois({
          overpassBaseUrl: service.appConfig.overpassBaseUrl,
          fetchImpl: externalFetch,
          origin,
          searchCenter,
          searchRadiusM: Math.round(Math.min(4500, Math.max(2000, escapeDistKm * 550))),
          safeBearing,
          minDistKm,
        })
      : [];

    const fallbackBearings = originHasil.tsunami
      ? [safeBearing, normalizeDeg(safeBearing + 90), normalizeDeg(safeBearing - 90)]
      : [safeBearing, normalizeDeg(safeBearing + 35), normalizeDeg(safeBearing - 35)];

    const fallbackCandidates: RawPoiCandidate[] = fallbackBearings.map((deg, idx) => {
      const dist = idx === 0 ? escapeDistKm : escapeDistKm * 1.15;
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

    // Gabungkan maks 3 kandidat (prioritaskan 2 POI OSM nyata + 1 fallback sektor aman)
    const shortlist: RawPoiCandidate[] = [];
    for (const p of osmPois.slice(0, 2)) shortlist.push(p);
    for (const fb of fallbackCandidates) {
      if (shortlist.length >= MAX_VERIFIED_CANDIDATES) break;
      shortlist.push(fb);
    }

    // 5. Verifikasi kandidat secara BERURUTAN (anti-burst CSIRT) ke MAGMA my-location
    const evaluated: TitikAmanKandidat[] = [];
    for (let i = 0; i < shortlist.length; i++) {
      const cand = shortlist[i]!;
      let verifiedSafe = false;
      let zoneSummary = "Belum terverifikasi ke layanan zonasi PVMBG";

      if (i > 0 && service.appConfig.magmaMode !== "mock") {
        await new Promise((r) => setTimeout(r, 120));
      }

      try {
        const destRes = await service.clientInstance.fetchMyLocationLive(cand.titik);
        const evalRes = evaluateDestinationSafety(originHasil, destRes.payload);
        verifiedSafe = evalRes.safe;
        zoneSummary = evalRes.summary;
      } catch {
        verifiedSafe = false;
        zoneSummary = "Verifikasi zonasi PVMBG sementara tidak tersedia";
      }

      evaluated.push({
        nama: cand.nama,
        jenis: cand.jenis,
        titik: cand.titik,
        jarakGarisLurusKm: cand.jarakKm,
        arahKompas: degToCompassId(cand.bearing),
        derajatKompas: normalizeDeg(cand.bearing),
        terverifikasiAmanMagma: verifiedSafe,
        ringkasanZonaTujuan: zoneSummary,
      });
    }

    // Urutkan: terverifikasi aman MAGMA dulu -> fasilitas publik bernama -> jarak terdekat
    evaluated.sort((a, b) => {
      if (a.terverifikasiAmanMagma !== b.terverifikasiAmanMagma) {
        return a.terverifikasiAmanMagma ? -1 : 1;
      }
      const aNamed = a.jenis !== "titik-luar-zona";
      const bNamed = b.jenis !== "titik-luar-zona";
      if (aNamed !== bNamed) return aNamed ? -1 : 1;
      return a.jarakGarisLurusKm - b.jarakGarisLurusKm;
    });

    const tujuanUtama = evaluated[0]!;
    const alternatif = evaluated.slice(1, 3); // Kontrak maxItems: 2

    // Selaraskan sektorAman dengan arah terverifikasi bila tsunami/non-gunung menemukan arah aman lebih jelas
    const finalBearing =
      originHasil.tsunami && tujuanUtama.terverifikasiAmanMagma
        ? tujuanUtama.derajatKompas
        : normalizeDeg(safeBearing);

    // 6. Hitung rute jalan via OSRM open-source (fallback garis-kompas bila lambat/offline)
    const ruteUtama: RuteEvakuasi = useExternalNetwork
      ? await fetchOsrmRoute({
          osrmBaseUrl: service.appConfig.osrmBaseUrl,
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
