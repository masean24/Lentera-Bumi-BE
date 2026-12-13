import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  buildMeta,
  normalizeDateOnly,
  normalizeGempa,
  normalizeGerakanTanahDetail,
  normalizeGerakanTanahListItem,
  normalizePagA,
  normalizeRegionToken,
  toPublicMagmaWebUrl,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import {
  AppError,
  type DaftarBerhalaman,
  type Gempa,
  type Respons,
  type TanggapanGerakanTanah,
} from "../types.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const gempaQuerySchema = z.object({
  halaman: z.coerce.number().int().min(1).max(1000).default(1),
  cari: z.string().trim().max(100).optional(),
  dari: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  sampai: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
});

const gerakanTanahQuerySchema = z.object({
  halaman: z.coerce.number().int().min(1).max(1000).default(1),
  kabupaten: z.string().trim().max(100).optional(),
  provinsi: z.string().trim().max(100).optional(),
  cari: z.string().trim().max(100).optional(),
});

const safeIdParamSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z_-]{1,80}$/, "ID tidak valid"),
});

export function registerHazardRoutes(app: FastifyInstance, service: MagmaService): void {
  // GET /api/gempa (?halaman=1&cari=&dari=&sampai=) — filter dalam WIB (Quirk #8)
  app.get("/api/gempa", async (req, reply) => {
    const parsed = gempaQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter pencarian gempa tidak valid.",
      );
    }

    const { halaman, cari, dari, sampai } = parsed.data;
    const hasFilter = Boolean(cari || dari || sampai);
    const apiPath = hasFilter
      ? "/api/v2/earthquake-tsunami/filter"
      : "/api/v2/earthquake-tsunami";
    const query: Record<string, string | number | undefined> = {
      page: halaman,
      ...(cari ? { search: cari } : {}),
      ...(dari ? { start_date: normalizeDateOnly(dari) ?? dari } : {}),
      ...(sampai ? { end_date: normalizeDateOnly(sampai) ?? sampai } : {}),
    };

    const cacheKey = hasFilter
      ? `v2:eq:filter:p${halaman}:q${(cari ?? "").toLowerCase()}:d${dari ?? ""}:s${sampai ?? ""}`
      : `v2:eq:list:p${halaman}`;

    const res = await service.clientInstance.fetchAuthJson<unknown>(apiPath, query, {
      cacheKey,
      ttlMs: 5 * MINUTE,
      staleThresholdMs: 1 * HOUR,
      tautanSumber: "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian",
    });

    const pag = normalizePagA<Record<string, unknown>>(res.payload, halaman);
    const item = pag.items.map((row) =>
      normalizeGempa(row, service.appConfig.magmaImageHosts),
    );

    const response: Respons<DaftarBerhalaman<Gempa>> = {
      data: {
        item,
        halaman: pag.page,
        totalHalaman: pag.totalPages,
      },
      meta: res.meta,
    };
    return reply.status(200).send(response);
  });

  // GET /api/gempa/terbaru
  app.get("/api/gempa/terbaru", async (_req, reply) => {
    const res = await service.clientInstance.fetchAuthJson<unknown>(
      "/api/v2/earthquake-tsunami/latest",
      {},
      {
        cacheKey: "v2:eq:latest",
        ttlMs: 2 * MINUTE,
        staleThresholdMs: 15 * MINUTE, // KONTRAK §5: gempa terbaru basi > 15 menit
        tautanSumber: "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian",
      },
    );

    const obj = (res.payload ?? {}) as Record<string, unknown>;
    const inner = (obj.data ?? obj) as Record<string, unknown>;
    if (!inner || !inner.id) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Kajian gempa terbaru tidak tersedia.");
    }

    const gempa = normalizeGempa(inner, service.appConfig.magmaImageHosts);
    const shareObj = (inner.share ?? null) as Record<string, unknown> | null;
    const response: Respons<Gempa> = {
      data: gempa,
      meta: buildMeta({
        diperbaruiSumber: gempa.waktuKejadian.iso ?? res.meta.diperbaruiSumber,
        diambil: res.meta.diambil,
        basi: res.meta.basi,
        tautanSumber: toPublicMagmaWebUrl(
          shareObj?.url,
          res.meta.tautanSumber ?? "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian",
        ),
      }),
    };
    return reply.status(200).send(response);
  });

  // GET /api/gempa/:id
  app.get("/api/gempa/:id", async (req, reply) => {
    const parsed = safeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "ID gempa tidak valid.");
    }

    const res = await service.clientInstance.fetchAuthJson<unknown>(
      `/api/v2/earthquake-tsunami/${encodeURIComponent(parsed.data.id)}`,
      {},
      {
        cacheKey: `v2:eq:detail:${parsed.data.id}`,
        ttlMs: 10 * MINUTE,
        staleThresholdMs: 1 * HOUR,
        tautanSumber: "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian",
      },
    );

    const obj = (res.payload ?? {}) as Record<string, unknown>;
    const inner = (obj.data ?? obj) as Record<string, unknown>;
    if (!inner || !inner.id) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Kajian gempa tidak ditemukan.");
    }

    const gempa = normalizeGempa(inner, service.appConfig.magmaImageHosts);
    const shareObj = (inner.share ?? null) as Record<string, unknown> | null;
    const response: Respons<Gempa> = {
      data: gempa,
      meta: buildMeta({
        diperbaruiSumber: gempa.waktuKejadian.iso ?? res.meta.diperbaruiSumber,
        diambil: res.meta.diambil,
        basi: res.meta.basi,
        tautanSumber: toPublicMagmaWebUrl(
          shareObj?.url,
          res.meta.tautanSumber ?? "https://magma.esdm.go.id/v1/gempabumi-tsunami/kajian-kejadian",
        ),
      }),
    };
    return reply.status(200).send(response);
  });

  // GET /api/gerakan-tanah (?halaman=1&kabupaten=SLEMAN|3404&provinsi=&cari=)
  app.get("/api/gerakan-tanah", async (req, reply) => {
    const parsed = gerakanTanahQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter pencarian gerakan tanah tidak valid.",
      );
    }

    const { halaman, kabupaten, provinsi, cari } = parsed.data;
    let cityId: string | undefined;
    let provinceId: string | undefined;
    let searchTerm = cari;
    let clientKabFilter: string | undefined;

    if (kabupaten) {
      if (/^\d{4}$/.test(kabupaten)) {
        cityId = kabupaten;
      } else {
        const mappedId = service.lookupCityIdByName(kabupaten);
        if (mappedId) {
          cityId = mappedId;
        } else {
          clientKabFilter = normalizeRegionToken(kabupaten);
          searchTerm = searchTerm ? `${searchTerm} ${kabupaten}` : kabupaten;
        }
      }
    }

    if (provinsi) {
      if (/^\d{2}$/.test(provinsi)) {
        provinceId = provinsi;
      } else {
        searchTerm = searchTerm ? `${searchTerm} ${provinsi}` : provinsi;
      }
    }

    const hasFilter = Boolean(cityId || provinceId || searchTerm);
    const apiPath = hasFilter
      ? "/api/v2/ground-movement/filter"
      : "/api/v2/ground-movement";
    const query: Record<string, string | number | undefined> = {
      page: halaman,
      ...(cityId ? { city_id: cityId } : {}),
      ...(provinceId ? { province_id: provinceId } : {}),
      ...(searchTerm ? { search: searchTerm } : {}),
    };

    const cacheKey = hasFilter
      ? `v2:gm:filter:p${halaman}:c${cityId ?? ""}:pr${provinceId ?? ""}:q${(searchTerm ?? "").toLowerCase()}`
      : `v2:gm:list:p${halaman}`;

    const res = await service.clientInstance.fetchAuthJson<unknown>(apiPath, query, {
      cacheKey,
      ttlMs: 10 * MINUTE,
      staleThresholdMs: 6 * HOUR, // KONTRAK §5: gerakan tanah basi > 6 jam
      tautanSumber: "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian",
    });

    const pag = normalizePagA<Record<string, unknown>>(res.payload, halaman);
    let item = pag.items.map((row) =>
      normalizeGerakanTanahListItem(row, service.appConfig.magmaImageHosts),
    );
    await service.enrichGroundMovementKerentanan(item, {
      allowUpstreamFetch: halaman <= 2,
      maxUpstreamFetches: 15,
    });

    if (clientKabFilter) {
      const exact = item.filter((g) =>
        normalizeRegionToken(g.kabupaten).includes(clientKabFilter!),
      );
      if (exact.length > 0) item = exact;
    }

    const response: Respons<DaftarBerhalaman<TanggapanGerakanTanah>> = {
      data: {
        item,
        halaman: pag.page,
        totalHalaman: pag.totalPages,
      },
      meta: res.meta,
    };
    return reply.status(200).send(response);
  });

  // GET /api/gerakan-tanah/:id (Quirk #4, #5, #6, #11 — cache >= 30 menit!)
  app.get("/api/gerakan-tanah/:id", async (req, reply) => {
    const parsed = safeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "ID tanggapan gerakan tanah tidak valid.",
      );
    }

    const [detailRes, listMeta] = await Promise.all([
      service.clientInstance.fetchAuthJson<Record<string, unknown>>(
        `/api/v2/ground-movement/${encodeURIComponent(parsed.data.id)}`,
        {},
        {
          cacheKey: `v2:gm:detail:${parsed.data.id}`,
          ttlMs: 6 * HOUR, // RISET T4 / Quirk #11 (>= 30 mnt) & KONTRAK §5 (6 jam) — berbagi cache dengan list enrichment
          staleThresholdMs: 6 * HOUR,
          tautanSumber: "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian",
        },
      ),
      service.getGroundMovementListMeta(parsed.data.id),
    ]);

    const normalized = normalizeGerakanTanahDetail(
      detailRes.payload,
      listMeta,
      service.appConfig.magmaImageHosts,
    );

    if (!normalized.id) {
      throw new AppError(
        404,
        "TIDAK_DITEMUKAN",
        "Tanggapan gerakan tanah tidak ditemukan.",
      );
    }

    const inner = (detailRes.payload.data ?? detailRes.payload) as Record<string, unknown>;
    const shareObj = (inner.share ?? null) as Record<string, unknown> | null;

    const response: Respons<TanggapanGerakanTanah> = {
      data: normalized,
      meta: buildMeta({
        diperbaruiSumber: normalized.waktu.iso ?? detailRes.meta.diperbaruiSumber,
        diambil: detailRes.meta.diambil,
        basi: detailRes.meta.basi,
        tautanSumber: toPublicMagmaWebUrl(
          shareObj?.url,
          detailRes.meta.tautanSumber ?? "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian",
        ),
      }),
    };
    return reply.status(200).send(response);
  });
}
