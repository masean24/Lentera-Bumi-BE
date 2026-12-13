import { XMLParser } from "fast-xml-parser";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FetchLike } from "../magma/client.js";
import { toWibIso } from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import {
  AppError,
  SUMBER_BMKG,
  type GempaTerkiniBmkgData,
  type GeoJsonPolygon,
  type MetaBmkg,
  type PeringatanCuacaBmkgData,
  type PeringatanCuacaItem,
  type PetaPeringatanCuacaBmkgData,
  type PetaPeringatanCuacaBmkgItem,
  type ResponsBmkg,
  type TingkatCapBmkg,
} from "../types.js";

const BMKG_USER_AGENT = "LenteraBumi/0.6.0 (+https://lenterabumi.web.id)";
const BMKG_TIMEOUT_MS = 8_000;
const MAX_BMKG_MEM_CACHE = 200;
const NOWCAST_RSS_TTL_MS = 5 * 60 * 1000; // 5 menit (sopan terhadap batas 60 req/menit BMKG)
const NOWCAST_DETAIL_TTL_MS = 5 * 60 * 1000;
const NOWCAST_MAP_TTL_MS = 5 * 60 * 1000;
const NOWCAST_STALE_MS = 15 * 60 * 1000;
const AUTOGEMPA_TTL_MS = 2 * 60 * 1000; // 2 menit
const AUTOGEMPA_STALE_MS = 15 * 60 * 1000;
const MAX_CAP_DETAIL_FETCHES = 4;
const MAX_MAP_CAP_ALERTS = 18;
const MAX_POLYGONS_PER_ALERT = 25;
const MAX_VERTICES_PER_POLYGON = 64;

// Parser XML anti-XXE (Ketentuan Teknis 7.1)
const bmkgXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  trimValues: true,
  parseTagValue: false,
});

const cuacaQuerySchema = z
  .object({
    kabupaten: z.string().trim().min(2).max(80).optional(),
    provinsi: z.string().trim().min(2).max(80).optional(),
  })
  .strict();

const petaCuacaQuerySchema = z
  .object({
    provinsi: z.string().trim().min(2).max(80).optional(),
  })
  .strict();

function downsampleRing(
  ring: Array<[number, number]>,
  maxVertices: number,
): Array<[number, number]> {
  if (ring.length <= maxVertices) return ring;
  const open =
    ring[0]![0] === ring[ring.length - 1]![0] &&
    ring[0]![1] === ring[ring.length - 1]![1]
      ? ring.slice(0, -1)
      : ring;
  const keepCount = Math.max(3, maxVertices - 1);
  const step = open.length / keepCount;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < keepCount; i++) {
    const idx = Math.min(open.length - 1, Math.floor(i * step));
    out.push(open[idx]!);
  }
  out.push([out[0]![0], out[0]![1]]);
  return out;
}

export function parseBmkgCapPolygon(rawPolygon: string): GeoJsonPolygon | null {
  const rawPairs = rawPolygon.trim().split(/\s+/);
  const coords: Array<[number, number]> = [];

  for (const pair of rawPairs) {
    const parts = pair.split(",");
    if (parts.length !== 2) continue;
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -11.5 ||
      lat > 6.5 ||
      lng < 94.5 ||
      lng > 141.5
    ) {
      continue;
    }
    coords.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
  }

  if (coords.length < 3) return null;
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([first[0], first[1]]);
  }
  if (coords.length < 4) return null;

  return {
    type: "Polygon",
    coordinates: [downsampleRing(coords, MAX_VERTICES_PER_POLYGON)],
  };
}

function isValidBmkgHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host === "bmkg.go.id" || host.endsWith(".bmkg.go.id")) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function stripHtmlAndNormalizePlainText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function normalizeSeverity(raw: unknown): TingkatCapBmkg {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "extreme") return "Extreme";
  if (s === "severe") return "Severe";
  if (s === "moderate") return "Moderate";
  if (s === "minor") return "Minor";
  return "Unknown";
}

function toIsoOrNull(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  // Pertahankan ISO valid dengan offset bila sudah RFC3339, else ubah ke WIB ISO
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s)) {
    return s;
  }
  return toWibIso(new Date(ms));
}

function cleanWilayahToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\./g, " ")
    .replace(/\b(kabupaten|kab|kota|adm|administrasi|provinsi|prov)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const PROVINCE_ALIAS_GROUPS: string[][] = [
  ["di yogyakarta", "daerah istimewa yogyakarta", "diy", "yogyakarta"],
  ["dki jakarta", "jakarta", "daerah khusus ibukota jakarta"],
  ["nusa tenggara barat", "ntb"],
  ["nusa tenggara timur", "ntt"],
  ["kepulauan bangka belitung", "bangka belitung", "babel"],
  ["kepulauan riau", "kepri"],
  ["sumatera utara", "sumut"],
  ["sumatera barat", "sumbar"],
  ["sumatera selatan", "sumsel"],
  ["jawa barat", "jabar"],
  ["jawa tengah", "jateng"],
  ["jawa timur", "jatim"],
  ["sulawesi utara", "sulut"],
  ["sulawesi tengah", "sulteng"],
  ["sulawesi selatan", "sulsel"],
  ["sulawesi tenggara", "sultra"],
  ["sulawesi barat", "sulbar"],
  ["kalimantan barat", "kalbar"],
  ["kalimantan tengah", "kalteng"],
  ["kalimantan selatan", "kalsel"],
  ["kalimantan timur", "kaltim"],
  ["kalimantan utara", "kalut"],
  ["maluku utara", "malut"],
  ["aceh", "nanggroe aceh darussalam", "nad"],
];

function expandProvinceAliases(raw: string): string[] {
  const norm = cleanWilayahToken(raw);
  if (!norm) return [];
  const out = new Set<string>([norm]);
  for (const group of PROVINCE_ALIAS_GROUPS) {
    if (group.some((g) => g === norm || norm.includes(g) || g.includes(norm))) {
      for (const g of group) out.add(g);
    }
  }
  return Array.from(out);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textMentionsToken(haystack: string, token: string): boolean {
  if (!token || !haystack) return false;
  const normHay = cleanWilayahToken(haystack);
  if (!normHay) return false;
  const re = new RegExp(`(?:^|\\b)${escapeRegex(token)}(?:\\b|$)`, "i");
  return re.test(normHay);
}

interface ParsedRssItem {
  title: string;
  link: string | null;
  description: string;
  guid: string;
  pubDateIso: string | null;
}

interface ParsedRssFeed {
  lastBuildDateIso: string | null;
  items: ParsedRssItem[];
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

export function parseBmkgNowcastRss(xml: string): ParsedRssFeed {
  const doc = bmkgXmlParser.parse(xml) as {
    rss?: { channel?: Record<string, unknown> };
  };
  const ch = doc?.rss?.channel;
  if (!ch || typeof ch !== "object") {
    return { lastBuildDateIso: null, items: [] };
  }

  const lastBuildDateIso =
    toIsoOrNull(ch.lastBuildDate) ?? toIsoOrNull(ch.pubDate) ?? null;

  const rawItems = asArray(ch.item as Record<string, unknown> | Record<string, unknown>[]);
  const items: ParsedRssItem[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const title = stripHtmlAndNormalizePlainText(String(item.title ?? ""));
    const rawLink = String(item.link ?? "").trim();
    const link = isValidBmkgHttpsUrl(rawLink);
    const description = stripHtmlAndNormalizePlainText(String(item.description ?? ""));
    const rawGuid = item.guid;
    const guid =
      typeof rawGuid === "object" && rawGuid !== null && "#text" in rawGuid
        ? String((rawGuid as { "#text": unknown })["#text"] ?? "").trim()
        : String(rawGuid ?? "").trim();
    const pubDateIso = toIsoOrNull(item.pubDate);

    if (!title && !description) continue;
    items.push({
      title,
      link,
      description,
      guid: guid || link || title,
      pubDateIso,
    });
  }

  return { lastBuildDateIso, items };
}

export function parseBmkgCapAlert(
  xml: string,
  fallbackLink: string | null,
): { item: PeringatanCuacaItem; poligon: GeoJsonPolygon[]; sentIso: string | null } | null {
  const doc = bmkgXmlParser.parse(xml) as {
    alert?: Record<string, unknown>;
  };
  const alert = doc?.alert;
  if (!alert || typeof alert !== "object") return null;

  const identifier = String(alert.identifier ?? "").trim();
  const sentIso = toIsoOrNull(alert.sent);
  const infos = asArray(alert.info as Record<string, unknown> | Record<string, unknown>[]);
  const info =
    infos.find((i) => String(i?.language ?? "").toLowerCase().startsWith("id")) ?? infos[0];
  if (!info || typeof info !== "object") return null;

  const headline = stripHtmlAndNormalizePlainText(String(info.headline ?? ""));
  const event = stripHtmlAndNormalizePlainText(String(info.event ?? ""));
  const description = stripHtmlAndNormalizePlainText(String(info.description ?? ""));
  const tingkat = normalizeSeverity(info.severity);
  const berlakuMulai = toIsoOrNull(info.effective) ?? toIsoOrNull(info.onset) ?? sentIso;
  const berlakuSampai = toIsoOrNull(info.expires);

  const areas = asArray(info.area as Record<string, unknown> | Record<string, unknown>[]);
  const wilayahSet = new Set<string>();
  const poligon: GeoJsonPolygon[] = [];
  for (const a of areas) {
    const desc = stripHtmlAndNormalizePlainText(String(a?.areaDesc ?? ""));
    if (desc) {
      for (const part of desc.split(/[,;]+/)) {
        const clean = part.trim();
        if (clean) wilayahSet.add(clean);
      }
    }
    const rawPolys = asArray(a?.polygon as string | string[] | undefined);
    for (const rawPoly of rawPolys) {
      if (poligon.length >= MAX_POLYGONS_PER_ALERT) break;
      const parsedPoly = parseBmkgCapPolygon(String(rawPoly ?? ""));
      if (parsedPoly) poligon.push(parsedPoly);
    }
  }
  const wilayah = Array.from(wilayahSet);

  const webUrl = isValidBmkgHttpsUrl(String(info.web ?? ""));
  const tautan = webUrl ?? isValidBmkgHttpsUrl(fallbackLink) ?? "https://www.bmkg.go.id";

  if (!identifier && !headline && !event) return null;

  return {
    sentIso,
    poligon,
    item: {
      id: identifier || `${event}-${sentIso ?? "bmkg"}`,
      judul: headline || event || "Peringatan Dini Cuaca BMKG",
      kejadian: event || headline || "Cuaca Ekstrem",
      tingkat,
      wilayah,
      berlakuMulai,
      berlakuSampai,
      deskripsi: description,
      tautan,
    },
  };
}

export function parseBmkgAutogempaJson(raw: unknown): {
  data: GempaTerkiniBmkgData;
  sourceTimeIso: string | null;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const info = (root.Infogempa ?? root.infogempa ?? root) as Record<string, unknown>;
  const g = (info?.gempa ?? info) as Record<string, unknown>;
  if (!g || typeof g !== "object") return null;

  const waktu = toIsoOrNull(g.DateTime ?? g.dateTime ?? g.waktu);
  const magRaw = String(g.Magnitude ?? g.magnitude ?? "").replace(",", ".");
  const magnitudo = Number.parseFloat(magRaw);
  const depthRaw = String(g.Kedalaman ?? g.kedalaman ?? "").replace(",", ".");
  const kedalamanKm = Number.parseFloat(depthRaw);
  const wilayah = stripHtmlAndNormalizePlainText(String(g.Wilayah ?? g.wilayah ?? ""));
  const potensi = stripHtmlAndNormalizePlainText(String(g.Potensi ?? g.potensi ?? ""));
  const dirasakanRaw = stripHtmlAndNormalizePlainText(String(g.Dirasakan ?? g.dirasakan ?? ""));
  const dirasakan = dirasakanRaw && dirasakanRaw !== "-" ? dirasakanRaw : null;

  if (!waktu || !Number.isFinite(magnitudo) || !Number.isFinite(kedalamanKm) || !wilayah) {
    return null;
  }

  const rawTautan = typeof g.tautan === "string" ? g.tautan : null;
  const tautan = isValidBmkgHttpsUrl(rawTautan) ?? "https://www.bmkg.go.id";

  return {
    sourceTimeIso: waktu,
    data: {
      waktu,
      magnitudo,
      kedalamanKm,
      wilayah,
      potensi: potensi || "Informasi potensi tsunami lihat situs resmi BMKG",
      dirasakan,
      tautan,
    },
  };
}

const MOCK_BMKG_NOWCAST_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Peringatan Dini Cuaca BMKG</title>
    <lastBuildDate>Sat, 12 Dec 2026 09:00:00 +0000</lastBuildDate>
    <item>
      <title>Hujan Lebat disertai Petir di DI Yogyakarta</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/MOCKDIY001_alert.xml</link>
      <description>Hujan sedang hingga lebat di wilayah Sleman, Kulon Progo, dan sekitarnya.</description>
      <guid>2.49.0.1.360.0.2026.12.12.09.34.001</guid>
      <pubDate>Sat, 12 Dec 2026 16:00:00 +0700</pubDate>
    </item>
  </channel>
</rss>`;

const MOCK_BMKG_CAP_ALERT = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>2.49.0.1.360.0.2026.12.12.09.34.001</identifier>
  <sender>cuaca.ekstrem@bmkg.go.id</sender>
  <sent>2026-12-12T16:00:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat dan Petir</event>
    <severity>Moderate</severity>
    <effective>2026-12-12T16:00:00+07:00</effective>
    <expires>2099-12-31T23:59:00+07:00</expires>
    <headline>Hujan Lebat disertai Petir di DI Yogyakarta</headline>
    <description>Hujan sedang hingga lebat disertai petir berpotensi terjadi di sebagian wilayah DI Yogyakarta, khususnya Sleman dan Kulon Progo.</description>
    <web>https://www.bmkg.go.id/cuaca/peringatan-dini-cuaca</web>
    <area>
      <areaDesc>DI Yogyakarta</areaDesc>
      <polygon>-7.6000,110.3000 -7.6000,110.5000 -7.8000,110.5000 -7.8000,110.3000 -7.6000,110.3000</polygon>
    </area>
  </info>
</alert>`;

const MOCK_BMKG_AUTOGEMPA = {
  Infogempa: {
    gempa: {
      Tanggal: "12 Des 2026",
      Jam: "18:20:37 WIB",
      DateTime: "2026-12-12T11:20:37+00:00",
      Magnitude: "4.6",
      Kedalaman: "10 km",
      Wilayah: "Pusat gempa berada di darat 38 km barat daya Garut",
      Potensi: "Tidak berpotensi tsunami",
      Dirasakan: "II-III MMI Garut",
    },
  },
};

interface MemCacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

export interface BmkgRouteOptions {
  bmkgFetchImpl?: FetchLike;
}

export function registerBmkgRoutes(
  app: FastifyInstance,
  service: MagmaService,
  options: BmkgRouteOptions = {},
): void {
  const fetchImpl = options.bmkgFetchImpl ?? globalThis.fetch.bind(globalThis);
  const useMock = service.appConfig.magmaMode === "mock" && !options.bmkgFetchImpl;

  const memCache = new Map<string, MemCacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<{ value: unknown; fetchedAtMs: number; stale: boolean }>>();

  async function fetchCachedText(
    cacheKey: string,
    url: string,
    ttlMs: number,
    staleThresholdMs: number,
    mockValue: string,
  ): Promise<{ text: string; fetchedAtMs: number; stale: boolean }> {
    if (useMock) {
      return { text: mockValue, fetchedAtMs: Date.now(), stale: false };
    }

    const now = Date.now();
    const cached = memCache.get(cacheKey);
    if (cached && now - cached.fetchedAtMs < ttlMs) {
      return {
        text: cached.value as string,
        fetchedAtMs: cached.fetchedAtMs,
        stale: false,
      };
    }

    const existing = inFlight.get(cacheKey);
    if (existing) {
      const r = await existing;
      return { text: r.value as string, fetchedAtMs: r.fetchedAtMs, stale: r.stale };
    }

    const promise = (async () => {
      try {
        let targetUrl = url;
        let res = await fetchImpl(targetUrl, {
          method: "GET",
          redirect: "manual",
          headers: {
            Accept: "application/xml, application/rss+xml, application/json, text/xml, */*",
            "User-Agent": BMKG_USER_AGENT,
          },
          signal: AbortSignal.timeout(BMKG_TIMEOUT_MS),
        });
        // Izinkan maks. 1 redirect HANYA bila tujuan tetap di host resmi https://*.bmkg.go.id (anti-SSRF)
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          const safeNext = loc ? isValidBmkgHttpsUrl(new URL(loc, targetUrl).toString()) : null;
          if (!safeNext) {
            throw new Error(`Redirect non-BMKG ditolak (${res.status})`);
          }
          targetUrl = safeNext;
          res = await fetchImpl(targetUrl, {
            method: "GET",
            redirect: "error",
            headers: {
              Accept: "application/xml, application/rss+xml, application/json, text/xml, */*",
              "User-Agent": BMKG_USER_AGENT,
            },
            signal: AbortSignal.timeout(BMKG_TIMEOUT_MS),
          });
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        const fetchedAtMs = Date.now();
        if (memCache.size >= MAX_BMKG_MEM_CACHE) {
          for (const [k, v] of memCache.entries()) {
            if (fetchedAtMs - v.fetchedAtMs > staleThresholdMs) {
              memCache.delete(k);
            }
          }
          if (memCache.size >= MAX_BMKG_MEM_CACHE) {
            const oldestKey = memCache.keys().next().value;
            if (oldestKey) memCache.delete(oldestKey);
          }
        }
        memCache.set(cacheKey, { value: text, fetchedAtMs });
        return { value: text, fetchedAtMs, stale: false };
      } catch {
        if (cached) {
          const isStale = Date.now() - cached.fetchedAtMs > staleThresholdMs;
          return {
            value: cached.value,
            fetchedAtMs: cached.fetchedAtMs,
            stale: isStale || true,
          };
        }
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Layanan data terbuka BMKG sedang tidak dapat dihubungi. Silakan cek langsung di bmkg.go.id.",
        );
      } finally {
        inFlight.delete(cacheKey);
      }
    })();

    inFlight.set(cacheKey, promise);
    const r = await promise;
    return { text: r.value as string, fetchedAtMs: r.fetchedAtMs, stale: r.stale };
  }

  // 1. GET /api/bmkg/peringatan-cuaca?kabupaten=&provinsi=
  // Peringatan dini cuaca CAP v1.2 BMKG (atribusi terpisah meta.sumber = "BMKG", 0 koordinat)
  app.get("/api/bmkg/peringatan-cuaca", async (req, reply) => {
    const parsed = cuacaQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter pencarian cuaca BMKG tidak sah. Gunakan kabupaten dan/atau provinsi.",
      );
    }

    const kabupaten = parsed.data.kabupaten ?? null;
    const provinsi = parsed.data.provinsi ?? null;
    if (!kabupaten && !provinsi) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Minimal satu parameter 'kabupaten' atau 'provinsi' wajib diisi.",
      );
    }

    const kabToken = kabupaten ? cleanWilayahToken(kabupaten) : "";
    const provAliases = provinsi ? expandProvinceAliases(provinsi) : [];

    const rssRes = await fetchCachedText(
      "bmkg:nowcast:rss",
      service.appConfig.bmkgNowcastRssUrl,
      NOWCAST_RSS_TTL_MS,
      NOWCAST_STALE_MS,
      MOCK_BMKG_NOWCAST_RSS,
    );

    const rss = parseBmkgNowcastRss(rssRes.text);
    const nowMs = Date.now();

    // Saring item RSS kandidat secara sopan sebelum menarik detail CAP XML
    const candidateRssItems = rss.items.filter((it) => {
      const combined = `${it.title} ${it.description}`;
      if (kabToken && textMentionsToken(combined, kabToken)) return true;
      if (provAliases.length > 0 && provAliases.some((a) => textMentionsToken(combined, a))) {
        return true;
      }
      return false;
    });

    const matchedAlerts: PeringatanCuacaItem[] = [];
    let latestSentIso: string | null = rss.lastBuildDateIso;
    let anyStale = rssRes.stale;

    for (const rssItem of candidateRssItems.slice(0, MAX_CAP_DETAIL_FETCHES)) {
      if (!rssItem.link) continue;

      let capDetail: { item: PeringatanCuacaItem; sentIso: string | null } | null = null;
      try {
        const capRes = await fetchCachedText(
          `bmkg:nowcast:cap:${rssItem.link}`,
          rssItem.link,
          NOWCAST_DETAIL_TTL_MS,
          NOWCAST_STALE_MS,
          MOCK_BMKG_CAP_ALERT,
        );
        if (capRes.stale) anyStale = true;
        capDetail = parseBmkgCapAlert(capRes.text, rssItem.link);
      } catch {
        // Fallback aman ke informasi RSS polos bila satu berkas CAP detail gagal
        capDetail = {
          sentIso: rssItem.pubDateIso,
          item: {
            id: rssItem.guid,
            judul: rssItem.title,
            kejadian: rssItem.title,
            tingkat: "Unknown",
            wilayah: provinsi ? [provinsi] : [],
            berlakuMulai: rssItem.pubDateIso,
            berlakuSampai: null,
            deskripsi: rssItem.description,
            tautan: rssItem.link,
          },
        };
      }

      if (!capDetail) continue;
      const { item, sentIso } = capDetail;

      // Abaikan peringatan yang sudah kedaluwarsa (kecuali saat mode mock)
      if (!useMock && item.berlakuSampai) {
        const expMs = Date.parse(item.berlakuSampai);
        if (!Number.isNaN(expMs) && expMs < nowMs) continue;
      }

      // Verifikasi pencocokan wilayah:
      // 1) Jika kabupaten disebut di <areaDesc> (item.wilayah) atau <description> -> cocok langsung.
      // 2) Di CAP BMKG asli, <areaDesc> umumnya berisi nama provinsi sementara <description> berisi nama kecamatan;
      //    bila <areaDesc> cocok dengan provinsi yang dicari, sertakan apa adanya agar warga tidak melewatkan peringatan aktif.
      const areaJoined = item.wilayah.join(", ");
      const matchesKabInArea = kabToken ? textMentionsToken(areaJoined, kabToken) : false;
      const matchesKabInDesc = kabToken ? textMentionsToken(item.deskripsi, kabToken) : false;
      const matchesProvInArea =
        provAliases.length > 0 &&
        provAliases.some((a) => textMentionsToken(areaJoined, a));

      const isMatched = kabToken
        ? matchesKabInArea || matchesKabInDesc || matchesProvInArea
        : matchesProvInArea;

      if (!isMatched) continue;

      if (sentIso && (!latestSentIso || Date.parse(sentIso) > Date.parse(latestSentIso))) {
        latestSentIso = sentIso;
      }
      matchedAlerts.push(item);
    }

    const meta: MetaBmkg = {
      sumber: SUMBER_BMKG,
      diperbaruiSumber: latestSentIso,
      diambil: toWibIso(new Date(rssRes.fetchedAtMs)),
      basi: anyStale,
      tautanSumber: "https://www.bmkg.go.id",
    };

    const data: PeringatanCuacaBmkgData = {
      wilayahDicari: { kabupaten, provinsi },
      peringatan: matchedAlerts,
    };

    const response: ResponsBmkg<PeringatanCuacaBmkgData> = { data, meta };
    return reply
      .header("Cache-Control", "public, max-age=180")
      .status(200)
      .send(response);
  });

  // 1b. GET /api/bmkg/peringatan-cuaca/peta (?provinsi=)
  // Poligon resmi CAP v1.2 (<area><polygon>) untuk overlay lapisan hujan di Peta Risiko (atribusi terpisah "BMKG")
  interface CachedMapSnapshot {
    items: PetaPeringatanCuacaBmkgItem[];
    latestSentIso: string | null;
    fetchedAtMs: number;
    stale: boolean;
  }
  let mapSnapshotCache: CachedMapSnapshot | null = null;
  let mapSnapshotInFlight: Promise<CachedMapSnapshot> | null = null;

  async function getMapSnapshot(): Promise<CachedMapSnapshot> {
    const now = Date.now();
    if (!useMock && mapSnapshotCache && now - mapSnapshotCache.fetchedAtMs < NOWCAST_MAP_TTL_MS) {
      return mapSnapshotCache;
    }
    if (mapSnapshotInFlight) return mapSnapshotInFlight;

    mapSnapshotInFlight = (async (): Promise<CachedMapSnapshot> => {
      try {
        const rssRes = await fetchCachedText(
          "bmkg:nowcast:rss",
          service.appConfig.bmkgNowcastRssUrl,
          NOWCAST_RSS_TTL_MS,
          NOWCAST_STALE_MS,
          MOCK_BMKG_NOWCAST_RSS,
        );
        const rss = parseBmkgNowcastRss(rssRes.text);
        const candidates = rss.items
          .filter((it) => Boolean(it.link))
          .slice(0, MAX_MAP_CAP_ALERTS);

        const nowMs = Date.now();
        const items: PetaPeringatanCuacaBmkgItem[] = [];
        let latestSentIso: string | null = rss.lastBuildDateIso;
        let anyStale = rssRes.stale;

        // Tarik detail CAP secara sopan (konkurensi 3, jeda 80 ms, berbagi cache 5 mnt)
        let cursor = 0;
        const worker = async (): Promise<void> => {
          while (cursor < candidates.length) {
            const idx = cursor++;
            const rssItem = candidates[idx]!;
            if (!rssItem.link) continue;
            if (!useMock && idx > 0) {
              await new Promise((r) => setTimeout(r, 80));
            }
            try {
              const capRes = await fetchCachedText(
                `bmkg:nowcast:cap:${rssItem.link}`,
                rssItem.link,
                NOWCAST_DETAIL_TTL_MS,
                NOWCAST_STALE_MS,
                MOCK_BMKG_CAP_ALERT,
              );
              if (capRes.stale) anyStale = true;
              const parsed = parseBmkgCapAlert(capRes.text, rssItem.link);
              if (!parsed || parsed.poligon.length === 0) continue;

              if (!useMock && parsed.item.berlakuSampai) {
                const expMs = Date.parse(parsed.item.berlakuSampai);
                if (!Number.isNaN(expMs) && expMs < nowMs) continue;
              }

              if (
                parsed.sentIso &&
                (!latestSentIso || Date.parse(parsed.sentIso) > Date.parse(latestSentIso))
              ) {
                latestSentIso = parsed.sentIso;
              }
              items.push({
                ...parsed.item,
                poligon: parsed.poligon,
              });
            } catch {
              // Lewati 1 berkas CAP yang gagal agar lapisan peta tetap tampil
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(3, candidates.length) }, () => worker()),
        );

        const snap: CachedMapSnapshot = {
          items,
          latestSentIso,
          fetchedAtMs: rssRes.fetchedAtMs,
          stale: anyStale,
        };
        if (!useMock) {
          mapSnapshotCache = snap;
        }
        return snap;
      } catch (err) {
        if (mapSnapshotCache) {
          return { ...mapSnapshotCache, stale: true };
        }
        throw err;
      } finally {
        mapSnapshotInFlight = null;
      }
    })();

    return mapSnapshotInFlight;
  }

  app.get("/api/bmkg/peringatan-cuaca/peta", async (req, reply) => {
    const parsed = petaCuacaQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter provinsi peta cuaca BMKG tidak sah.",
      );
    }

    const snap = await getMapSnapshot();
    const provAliases = parsed.data.provinsi
      ? expandProvinceAliases(parsed.data.provinsi)
      : [];

    const filtered =
      provAliases.length > 0
        ? snap.items.filter((it) => {
            const hay = `${it.judul} ${it.wilayah.join(", ")}`;
            return provAliases.some((a) => textMentionsToken(hay, a));
          })
        : snap.items;

    const meta: MetaBmkg = {
      sumber: SUMBER_BMKG,
      diperbaruiSumber: snap.latestSentIso,
      diambil: toWibIso(new Date(snap.fetchedAtMs)),
      basi: snap.stale,
      tautanSumber: "https://www.bmkg.go.id",
    };

    const data: PetaPeringatanCuacaBmkgData = {
      totalAktif: filtered.length,
      peringatan: filtered,
    };

    const response: ResponsBmkg<PetaPeringatanCuacaBmkgData> = { data, meta };
    return reply
      .header("Cache-Control", "public, max-age=180")
      .status(200)
      .send(response);
  });

  // 2. GET /api/bmkg/gempa-terkini
  // Data gempa terkini resmi dari Data Terbuka BMKG TEWS (atribusi terpisah meta.sumber = "BMKG")
  app.get("/api/bmkg/gempa-terkini", async (_req, reply) => {
    const rawRes = await fetchCachedText(
      "bmkg:tews:autogempa",
      service.appConfig.bmkgAutogempaUrl,
      AUTOGEMPA_TTL_MS,
      AUTOGEMPA_STALE_MS,
      JSON.stringify(MOCK_BMKG_AUTOGEMPA),
    );

    let json: unknown;
    try {
      json = JSON.parse(rawRes.text);
    } catch {
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Format respons data gempa terbuka BMKG tidak valid.",
      );
    }

    const parsed = parseBmkgAutogempaJson(json);
    if (!parsed) {
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Data gempa terkini BMKG tidak lengkap.",
      );
    }

    const meta: MetaBmkg = {
      sumber: SUMBER_BMKG,
      diperbaruiSumber: parsed.sourceTimeIso,
      diambil: toWibIso(new Date(rawRes.fetchedAtMs)),
      basi: rawRes.stale,
      tautanSumber: "https://www.bmkg.go.id",
    };

    const response: ResponsBmkg<GempaTerkiniBmkgData> = {
      data: parsed.data,
      meta,
    };

    return reply
      .header("Cache-Control", "public, max-age=120")
      .status(200)
      .send(response);
  });
}
