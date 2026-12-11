import type { FastifyInstance } from "fastify";
import type { FetchLike } from "../magma/client.js";
import { buildMeta, toWibIso } from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import { sha256Hex } from "../security/crypto.js";
import {
  AppError,
  type DaftarLayerWms,
  type InfoLayerWms,
  type Respons,
  WMS_PVMBG_URL,
} from "../types.js";

const HOUR = 60 * 60 * 1000;
const LEGEND_CACHE_TTL_MS = 24 * HOUR;
const PRAKIRAAN_PROBE_TTL_MS = 6 * HOUR;
const LEGEND_FETCH_TIMEOUT_MS = 8_000;
const MAX_LEGEND_BYTES = 1 * 1024 * 1024; // 1 MB

const NAMA_BULAN_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

// 1x1 PNG sah untuk mode mock/vitest
const MOCK_LEGEND_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const FIXED_ALLOWED_LAYERS = new Set<string>([
  "pmbgi:KRB_GA_2023_KSP",
  "pmbgi:ga_rek",
  "pmbgi:zkgt_indonesia",
  "pmbgi:krb_gempa_bumi_indonesia",
  "pmbgi:krb_tsunami_indonesia",
  "pmbgi:peta_potensi_tsunami_indonesia",
]);

export interface PrakiraanLayerInfo {
  namaLayer: string;
  tahun: number;
  bulan: number;
  judul: string;
}

/**
 * Menghitung nama layer prakiraan gerakan tanah bulanan PVMBG pada zona WIB:
 * `pmbgi:prakiraan_{tahun}_{bulan}` (bulan tanpa leading zero: 1..12).
 */
export function getPrakiraanLayerInfo(
  sekarang: Date = new Date(),
  mundurBulan = 0,
): PrakiraanLayerInfo {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "numeric",
  }).formatToParts(sekarang);
  const yearNow = Number(parts.find((p) => p.type === "year")?.value) || 2026;
  const monthNow = Number(parts.find((p) => p.type === "month")?.value) || 12;
  const idx = yearNow * 12 + (monthNow - 1) - mundurBulan;
  const tahun = Math.floor(idx / 12);
  const bulan = (idx % 12) + 1;
  return {
    namaLayer: `pmbgi:prakiraan_${tahun}_${bulan}`,
    tahun,
    bulan,
    judul: `Prakiraan Gerakan Tanah (${NAMA_BULAN_ID[bulan - 1] ?? String(bulan)} ${tahun})`,
  };
}

/**
 * Whitelist ketat 7 layer resmi workspace `pmbgi` (konfirmasi panitia 11 Des 2026).
 * Untuk prakiraan bulanan, mengizinkan bulan berjalan hingga 2 bulan ke belakang
 * agar mekanisme fallback bulan lalu (FE maupun BE) tetap lolos tanpa membuka enumerasi bebas.
 */
export function isAllowedWmsLayer(
  layer: string,
  sekarang: Date = new Date(),
): boolean {
  if (!/^pmbgi:[A-Za-z0-9_]+$/.test(layer)) return false;
  if (FIXED_ALLOWED_LAYERS.has(layer)) return true;
  for (let back = 0; back <= 2; back++) {
    if (layer === getPrakiraanLayerInfo(sekarang, back).namaLayer) {
      return true;
    }
  }
  return false;
}

function isPngMagicBytes(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

interface CachedLegend {
  body: Buffer;
  etag: string;
  updatedAt: string;
  expiresAt: number;
}

export interface PetaRouteOptions {
  wmsFetchImpl?: FetchLike;
}

export function registerPetaRoutes(
  app: FastifyInstance,
  service: MagmaService,
  options: PetaRouteOptions = {},
): void {
  const fetchImpl = options.wmsFetchImpl ?? globalThis.fetch.bind(globalThis);
  const legendMemCache = new Map<string, CachedLegend>();
  let resolvedPrakiraanCache: {
    info: PrakiraanLayerInfo;
    updatedAt: string;
    expiresAt: number;
  } | null = null;

  const getLegendPng = async (
    layer: string,
  ): Promise<{ body: Buffer; etag: string; updatedAt: string }> => {
    const now = Date.now();
    const mem = legendMemCache.get(layer);
    if (mem && mem.expiresAt > now) {
      return { body: mem.body, etag: mem.etag, updatedAt: mem.updatedAt };
    }

    if (service.appConfig.magmaMode === "mock" && !options.wmsFetchImpl) {
      const updatedAt = toWibIso();
      const etag = `"${sha256Hex(MOCK_LEGEND_PNG.toString("base64")).slice(0, 16)}"`;
      legendMemCache.set(layer, {
        body: MOCK_LEGEND_PNG,
        etag,
        updatedAt,
        expiresAt: now + LEGEND_CACHE_TTL_MS,
      });
      return { body: MOCK_LEGEND_PNG, etag, updatedAt };
    }

    // Cek cache persisten DB (24 jam) agar restart container tidak menembak ulang GeoServer
    const dbCacheKey = `pub:wms:legend:${layer}`;
    const dbEntry = await service.repository.getCache(dbCacheKey).catch(() => null);
    if (dbEntry) {
      const dbExpiresMs = Date.parse(dbEntry.expiresAt);
      if (Number.isFinite(dbExpiresMs) && dbExpiresMs > now) {
        try {
          const parsed = JSON.parse(dbEntry.payloadJson) as { pngBase64?: string };
          if (parsed.pngBase64) {
            const buf = Buffer.from(parsed.pngBase64, "base64");
            if (isPngMagicBytes(buf)) {
              const etag = `"${sha256Hex(parsed.pngBase64).slice(0, 16)}"`;
              const updatedAt = dbEntry.sourceUpdatedAt ?? dbEntry.fetchedAt;
              legendMemCache.set(layer, {
                body: buf,
                etag,
                updatedAt,
                expiresAt: dbExpiresMs,
              });
              return { body: buf, etag, updatedAt };
            }
          }
        } catch {
          // lanjut ambil segar
        }
      }
    }

    const upstreamUrl = new URL(`${service.appConfig.magmaBaseUrl}/api/public/geohazard/map-layer/wms`);
    upstreamUrl.searchParams.set("service", "WMS");
    upstreamUrl.searchParams.set("version", "1.1.1");
    upstreamUrl.searchParams.set("request", "GetLegendGraphic");
    upstreamUrl.searchParams.set("layer", layer);
    upstreamUrl.searchParams.set("format", "image/png");

    try {
      // Publik tanpa Bearer token, redirect:'error', timeout 8 detik
      const res = await fetchImpl(upstreamUrl.toString(), {
        method: "GET",
        redirect: "error",
        headers: { Accept: "image/png" },
        signal: AbortSignal.timeout(LEGEND_FETCH_TIMEOUT_MS),
      });

      if (!res.ok) {
        throw new Error(`WMS legend status ${res.status}`);
      }

      const rawMime = (res.headers.get("content-type") ?? "")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (rawMime && rawMime !== "image/png") {
        throw new Error(`WMS legend non-PNG content-type: ${rawMime}`);
      }

      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.byteLength === 0 || arr.byteLength > MAX_LEGEND_BYTES) {
        throw new Error(`WMS legend size invalid: ${arr.byteLength}`);
      }

      const body = Buffer.from(arr);
      if (!isPngMagicBytes(body)) {
        throw new Error("WMS legend magic bytes bukan PNG");
      }

      const nowIso = toWibIso();
      const base64 = body.toString("base64");
      const etag = `"${sha256Hex(base64).slice(0, 16)}"`;
      const expiresAtMs = now + LEGEND_CACHE_TTL_MS;

      legendMemCache.set(layer, {
        body,
        etag,
        updatedAt: nowIso,
        expiresAt: expiresAtMs,
      });

      await service.repository
        .setCache({
          cacheKey: dbCacheKey,
          payloadJson: JSON.stringify({ pngBase64: base64 }),
          fetchedAt: nowIso,
          sourceUpdatedAt: nowIso,
          expiresAt: new Date(expiresAtMs).toISOString(),
          tautanSumber: "https://magma.esdm.go.id",
        })
        .catch(() => undefined);

      return { body, etag, updatedAt: nowIso };
    } catch {
      // Stale fallback aman jika cache lama ada di DB/memori
      if (dbEntry) {
        try {
          const parsed = JSON.parse(dbEntry.payloadJson) as { pngBase64?: string };
          if (parsed.pngBase64) {
            const buf = Buffer.from(parsed.pngBase64, "base64");
            if (isPngMagicBytes(buf)) {
              const etag = `"${sha256Hex(parsed.pngBase64).slice(0, 16)}"`;
              const updatedAt = dbEntry.sourceUpdatedAt ?? dbEntry.fetchedAt;
              return { body: buf, etag, updatedAt };
            }
          }
        } catch {
          // abaikan
        }
      }
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Gambar legenda lapisan peta PVMBG belum tersedia saat ini.",
      );
    }
  };

  /**
   * Memastikan layer prakiraan bulanan aktif tersedia di GeoServer; jika bulan berjalan
   * belum terbit (GeoServer menolak / bukan PNG), mundur 1 bulan otomatis (ter-cache 6 jam).
   */
  const resolveActivePrakiraan = async (): Promise<{
    info: PrakiraanLayerInfo;
    updatedAt: string;
  }> => {
    const now = Date.now();
    if (resolvedPrakiraanCache && resolvedPrakiraanCache.expiresAt > now) {
      return {
        info: resolvedPrakiraanCache.info,
        updatedAt: resolvedPrakiraanCache.updatedAt,
      };
    }

    const currentInfo = getPrakiraanLayerInfo(new Date(), 0);
    if (service.appConfig.magmaMode === "mock" && !options.wmsFetchImpl) {
      const updatedAt = toWibIso();
      resolvedPrakiraanCache = {
        info: currentInfo,
        updatedAt,
        expiresAt: now + PRAKIRAAN_PROBE_TTL_MS,
      };
      return { info: currentInfo, updatedAt };
    }

    try {
      const res = await getLegendPng(currentInfo.namaLayer);
      resolvedPrakiraanCache = {
        info: currentInfo,
        updatedAt: res.updatedAt,
        expiresAt: now + PRAKIRAAN_PROBE_TTL_MS,
      };
      return { info: currentInfo, updatedAt: res.updatedAt };
    } catch {
      // Coba mundur 1 bulan (mis. di awal bulan sebelum prakiraan baru terbit)
      const prevInfo = getPrakiraanLayerInfo(new Date(), 1);
      try {
        const prevRes = await getLegendPng(prevInfo.namaLayer);
        resolvedPrakiraanCache = {
          info: prevInfo,
          updatedAt: prevRes.updatedAt,
          expiresAt: now + PRAKIRAAN_PROBE_TTL_MS,
        };
        return { info: prevInfo, updatedAt: prevRes.updatedAt };
      } catch {
        // Jika GeoServer sedang timeout total, kembalikan bulan berjalan tanpa gagal 503
        const updatedAt = toWibIso();
        return { info: currentInfo, updatedAt };
      }
    }
  };

  const makeLayerItem = (
    item: Omit<InfoLayerWms, "wmsUrlPublik" | "wmsUrlProxy" | "legendaUrl">,
  ): InfoLayerWms => ({
    ...item,
    wmsUrlPublik: WMS_PVMBG_URL,
    wmsUrlProxy: "/api/peta/wms",
    legendaUrl: `/api/peta/wms?request=GetLegendGraphic&layer=${item.namaLayer}`,
  });

  // GET /api/peta/layer — Daftar 7 layer resmi PVMBG (Kontrak v0.4 §3.9)
  app.get("/api/peta/layer", async (_req, reply) => {
    const { info: prakiraan, updatedAt } = await resolveActivePrakiraan();

    const layer: InfoLayerWms[] = [
      makeLayerItem({
        id: "krb-gunung-api",
        namaLayer: "pmbgi:KRB_GA_2023_KSP",
        judul: "KRB Gunung Api",
        kategori: "gunung-api",
        ringkasan:
          "Kawasan Rawan Bencana gunung api: makin tinggi angkanya, makin dekat ke sumber bahaya.",
        defaultAktif: true,
      }),
      makeLayerItem({
        id: "rekomendasi-gunung-api",
        namaLayer: "pmbgi:ga_rek",
        judul: "Zona Rekomendasi Gunung Api",
        kategori: "gunung-api",
        ringkasan:
          "Radius dan sektor yang direkomendasikan PVMBG untuk tidak dimasuki sesuai level saat ini.",
        defaultAktif: false,
      }),
      makeLayerItem({
        id: "zkgt",
        namaLayer: "pmbgi:zkgt_indonesia",
        judul: "Zona Kerentanan Gerakan Tanah",
        kategori: "gerakan-tanah",
        ringkasan: "Seberapa mudah lereng di suatu tempat bergerak atau longsor.",
        defaultAktif: false,
      }),
      makeLayerItem({
        id: "prakiraan-gerakan-tanah",
        namaLayer: prakiraan.namaLayer,
        judul: prakiraan.judul,
        kategori: "gerakan-tanah",
        ringkasan:
          "Prakiraan potensi gerakan tanah bulanan resmi PVMBG berdasarkan kondisi geologi dan curah hujan.",
        defaultAktif: false,
      }),
      makeLayerItem({
        id: "krb-gempa",
        namaLayer: "pmbgi:krb_gempa_bumi_indonesia",
        judul: "KRB Gempa Bumi",
        kategori: "gempa",
        ringkasan:
          "Wilayah yang berpotensi mengalami guncangan kuat bila terjadi gempa bumi.",
        defaultAktif: false,
      }),
      makeLayerItem({
        id: "krb-tsunami",
        namaLayer: "pmbgi:krb_tsunami_indonesia",
        judul: "KRB Tsunami",
        kategori: "tsunami",
        ringkasan: "Kawasan pesisir yang rawan terlanda tsunami.",
        defaultAktif: false,
      }),
      makeLayerItem({
        id: "potensi-tsunami",
        namaLayer: "pmbgi:peta_potensi_tsunami_indonesia",
        judul: "Potensi Tsunami",
        kategori: "tsunami",
        ringkasan: "Garis pantai yang berpotensi tsunami beserta tingkatannya.",
        defaultAktif: false,
      }),
    ];

    const data: DaftarLayerWms = {
      versiWms: "1.1.1",
      srs: "EPSG:3857",
      modeDisarankan: "direct-leaflet-getmap",
      layer,
    };

    const response: Respons<DaftarLayerWms> = {
      data,
      meta: buildMeta({
        diperbaruiSumber: updatedAt,
        diambil: toWibIso(),
        basi: false,
        tautanSumber: "https://magma.esdm.go.id",
      }),
    };

    return reply
      .header("Cache-Control", "public, max-age=3600")
      .status(200)
      .send(response);
  });

  // GET /api/peta/wms?request=GetLegendGraphic&layer=pmbgi:... (Kontrak v0.4 §3.9)
  // Hanya melayani GetLegendGraphic (cache 24 jam). GetCapabilities ditolak 403;
  // GetMap langsung dari Leaflet ke wmsUrlPublik (anti-blokir CSIRT); inspeksi titik lewat POST /api/cek-lokasi (PRD R4).
  app.get("/api/peta/wms", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const rawReq = String(q.request ?? "").trim();
    const reqLower = rawReq.toLowerCase();

    if (reqLower === "getcapabilities") {
      throw new AppError(
        403,
        "MASUKAN_TIDAK_SAH",
        "Operasi GetCapabilities tidak diizinkan.",
      );
    }

    if (reqLower !== "getlegendgraphic") {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Proxy /api/peta/wms hanya melayani request=GetLegendGraphic. Untuk ubin peta gunakan URL WMS publik, dan untuk inspeksi titik gunakan POST /api/cek-lokasi.",
      );
    }

    const rawLayer = String(q.layer ?? "").trim();
    if (!rawLayer || !isAllowedWmsLayer(rawLayer)) {
      throw new AppError(
        403,
        "MASUKAN_TIDAK_SAH",
        "Layer wajib memakai workspace resmi pmbgi: dan termasuk tujuh lapisan yang diizinkan.",
      );
    }

    const legend = await getLegendPng(rawLayer);
    const ifNoneMatch = req.headers["if-none-match"];
    if (ifNoneMatch && ifNoneMatch === legend.etag) {
      return reply
        .header("ETag", legend.etag)
        .header("Cache-Control", "public, max-age=86400")
        .header("X-Diperbarui-Sumber", legend.updatedAt)
        .status(304)
        .send();
    }

    return reply
      .header("Content-Type", "image/png")
      .header("ETag", legend.etag)
      .header("Cache-Control", "public, max-age=86400")
      .header("X-Diperbarui-Sumber", legend.updatedAt)
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'")
      .header("Cross-Origin-Resource-Policy", "same-origin")
      .status(200)
      .send(legend.body);
  });
}
