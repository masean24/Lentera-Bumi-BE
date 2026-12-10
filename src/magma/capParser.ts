import { XMLParser } from "fast-xml-parser";
import type { GeoJsonPolygon } from "../types.js";

/**
 * Parser XML CAP v1.2 & Atom Feed anti-XXE (processEntities: false)
 * sesuai checklist keamanan audit 7% (MASTER-PLAN-BACKEND §6.10).
 */
const safeXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  allowBooleanAttributes: false,
  parseTagValue: false,
  trimValues: true,
  isArray: (tagName) =>
    ["entry", "info", "parameter", "area", "geocode", "polygon", "circle", "link"].includes(
      tagName,
    ),
});

export interface CapFeedEntry {
  id: string;
  title: string;
  updated: string;
  link: string;
  kind: "vona" | "ven" | "unknown";
  noticeOrUuid: string | null;
}

export interface CapCircle {
  lat: number;
  lng: number;
  radiusKm: number;
}

export interface CapAlertData {
  identifier: string;
  sender: string;
  sent: string;
  event: string;
  headline: string;
  description: string;
  instruction: string;
  parameters: Record<string, string>;
  smithsonianId: number | null;
  areaDesc: string | null;
  circle: CapCircle | null;
  polygon: GeoJsonPolygon | null;
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function asText(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (typeof val === "number") return String(val);
  if (val && typeof val === "object" && "#text" in val) {
    return String((val as Record<string, unknown>)["#text"] ?? "").trim();
  }
  return "";
}

/**
 * Mengurai Atom Feed dari GET /api/public/cap/feed.
 */
export function parseCapFeed(xml: string): CapFeedEntry[] {
  if (!xml || !xml.trim()) return [];
  let doc: { feed?: { entry?: Array<Record<string, unknown>> } };
  try {
    doc = safeXmlParser.parse(xml) as {
      feed?: { entry?: Array<Record<string, unknown>> };
    };
  } catch {
    return [];
  }
  const entries = asArray(doc?.feed?.entry);
  const results: CapFeedEntry[] = [];

  for (const entry of entries) {
    const id = asText(entry.id);
    const title = asText(entry.title);
    const updated = asText(entry.updated);
    const links = asArray<unknown>(entry.link);
    let href = "";
    for (const lnk of links) {
      if (typeof lnk === "string") {
        href = lnk.trim();
        break;
      }
      if (lnk && typeof lnk === "object") {
        const lnkObj = lnk as Record<string, unknown>;
        const candidate = asText(lnkObj["@_href"]);
        if (candidate) {
          href = candidate;
          if (asText(lnkObj["@_type"]).includes("xml") || candidate.includes("/cap/")) {
            break;
          }
        }
      }
    }

    let kind: CapFeedEntry["kind"] = "unknown";
    let noticeOrUuid: string | null = null;
    const vonaMatch = href.match(/\/cap\/vona\/([^/?#]+)/i);
    const venMatch = href.match(/\/cap\/ven\/([^/?#]+)/i);
    if (vonaMatch?.[1]) {
      kind = "vona";
      noticeOrUuid = decodeURIComponent(vonaMatch[1]);
    } else if (venMatch?.[1]) {
      kind = "ven";
      noticeOrUuid = decodeURIComponent(venMatch[1]);
    } else if (/vona|ash|abu/i.test(title)) {
      kind = "vona";
    } else if (/ven|eruption|letusan|erupsi/i.test(title)) {
      kind = "ven";
    }

    if (id || href) {
      results.push({
        id: id || href,
        title,
        updated,
        link: href,
        kind,
        noticeOrUuid,
      });
    }
  }

  return results;
}

/**
 * Mengurai string poligon CAP v1.2 ("lat,lng lat,lng ...") menjadi GeoJSON Polygon ([lng, lat]).
 * Murni konversi koordinat resmi CAP tanpa manipulasi/regex teks rekomendasi.
 */
export function parseCapPolygonToGeoJson(rawPolygon: string): GeoJsonPolygon | null {
  const pairs = rawPolygon
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(","))
    .filter((parts) => parts.length === 2)
    .map(([latStr, lngStr]) => [Number(lngStr), Number(latStr)] as [number, number])
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

  if (pairs.length < 3) return null;

  const first = pairs[0]!;
  const last = pairs[pairs.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) {
    pairs.push([first[0], first[1]]);
  }
  if (pairs.length < 4) return null;

  return {
    type: "Polygon",
    coordinates: [pairs],
  };
}

export function parseCapCircle(rawCircle: string): CapCircle | null {
  const parts = rawCircle.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const coords = parts[0]!.split(",");
  if (coords.length !== 2) return null;
  const lat = Number(coords[0]);
  const lng = Number(coords[1]);
  const radiusKm = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusKm)) {
    return null;
  }
  return { lat, lng, radiusKm };
}

/**
 * Mengurai XML CAP v1.2 <alert> dari /api/public/cap/vona/* atau /api/public/cap/ven/*.
 */
export function parseCapAlert(xml: string): CapAlertData | null {
  if (!xml || !xml.trim()) return null;
  let doc: { alert?: Record<string, unknown> };
  try {
    doc = safeXmlParser.parse(xml) as {
      alert?: Record<string, unknown>;
    };
  } catch {
    return null;
  }
  const alert = doc?.alert;
  if (!alert) return null;

  const infos = asArray(alert.info as Record<string, unknown> | Array<Record<string, unknown>>);
  // Prioritaskan info berbahasa Indonesia bila tersedia, lalu info pertama
  const info =
    infos.find((i) => /^id/i.test(asText(i.language))) ?? infos[0] ?? {};

  const parameters: Record<string, string> = {};
  for (const p of asArray(info.parameter as Record<string, unknown> | Array<Record<string, unknown>>)) {
    const name = asText(p.valueName);
    const val = asText(p.value);
    if (name) {
      parameters[name.toLowerCase()] = val;
    }
  }

  let smithsonianId: number | null = null;
  let areaDesc: string | null = null;
  let circle: CapCircle | null = null;
  let polygon: GeoJsonPolygon | null = null;

  for (const area of asArray(info.area as Record<string, unknown> | Array<Record<string, unknown>>)) {
    if (!areaDesc) {
      const desc = asText(area.areaDesc);
      if (desc) areaDesc = desc;
    }
    for (const g of asArray(area.geocode as Record<string, unknown> | Array<Record<string, unknown>>)) {
      const name = asText(g.valueName).toLowerCase();
      const val = asText(g.value);
      if (name.includes("smithsonian") && val) {
        const num = Number(val);
        if (Number.isInteger(num)) smithsonianId = num;
      }
    }
    if (!circle) {
      for (const c of asArray(area.circle as unknown)) {
        const parsed = parseCapCircle(asText(c));
        if (parsed) {
          circle = parsed;
          break;
        }
      }
    }
    if (!polygon) {
      for (const poly of asArray(area.polygon as unknown)) {
        const parsed = parseCapPolygonToGeoJson(asText(poly));
        if (parsed) {
          polygon = parsed;
          break;
        }
      }
    }
  }

  return {
    identifier: asText(alert.identifier),
    sender: asText(alert.sender),
    sent: asText(alert.sent),
    event: asText(info.event),
    headline: asText(info.headline),
    description: asText(info.description),
    instruction: asText(info.instruction),
    parameters,
    smithsonianId,
    areaDesc,
    circle,
    polygon,
  };
}
