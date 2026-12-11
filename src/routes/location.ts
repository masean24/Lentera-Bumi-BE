import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  buildMeta,
  normalizeGerakanTanahListItem,
  normalizePagA,
  volcanoMatchesKabupaten,
  volcanoMatchesProvinsi,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import {
  AppError,
  type HasilCekTitik,
  type HasilCekWilayah,
  type Respons,
  type TanggapanGerakanTanah,
} from "../types.js";

const cekLokasiBodySchema = z
  .object({
    lat: z.number().min(-11.5).max(6.5),
    lng: z.number().min(94.5).max(141.5),
  })
  .strict();

const kecamatanParamSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z_-]{4,32}$/, "ID kecamatan tidak valid"),
});

export function registerLocationRoutes(app: FastifyInstance, service: MagmaService): void {
  // POST /api/cek-lokasi — PRD R4: nol cache, nol log koordinat!
  app.post("/api/cek-lokasi", async (req, reply) => {
    const parsed = cekLokasiBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Koordinat harus berada di wilayah Indonesia (lintang -11,5 sampai 6,5; bujur 94,5 sampai 141,5).",
      );
    }

    const { hasil, meta } = await service.checkLocationPoint(parsed.data);
    const response: Respons<HasilCekTitik> = { data: hasil, meta };
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(200)
      .send(response);
  });

  // GET /api/cek-lokasi/kecamatan/:id
  app.get("/api/cek-lokasi/kecamatan/:id", async (req, reply) => {
    const parsed = kecamatanParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "ID kecamatan tidak valid.",
      );
    }

    const district = await service.resolveDistrictById(parsed.data.id);

    const [volcanoRes, gmRes] = await Promise.all([
      service.getVolcanoMaster(),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/ground-movement/filter",
          { city_id: district.idKabupaten, page: 1 },
          {
            cacheKey: `v2:ground-movement:city:${district.idKabupaten}:p1`,
            ttlMs: 10 * 60 * 1000,
            staleThresholdMs: 6 * 60 * 60 * 1000,
          },
        )
        .catch(() => null),
    ]);

    // Cocokkan multi-kabupaten (Quirk #13), lalu fallback ke provinsi yang sama sesuai PRD R5b
    let gunungApi = volcanoRes.entries
      .map((e) => e.ringkas)
      .filter((g) => volcanoMatchesKabupaten(g.kabupaten, district.kabupaten));

    if (gunungApi.length === 0) {
      gunungApi = volcanoRes.entries
        .map((e) => e.ringkas)
        .filter((g) => volcanoMatchesProvinsi(g.provinsi, district.provinsi));
    }

    let gerakanTanahTerbaru: TanggapanGerakanTanah[] = [];
    if (gmRes) {
      const pag = normalizePagA<Record<string, unknown>>(gmRes.payload, 1);
      gerakanTanahTerbaru = pag.items
        .map((item) =>
          normalizeGerakanTanahListItem(item, service.appConfig.magmaImageHosts),
        )
        .slice(0, 5); // Kontrak maxItems: 5
      await service.enrichGroundMovementKerentanan(gerakanTanahTerbaru, {
        allowUpstreamFetch: true,
        maxUpstreamFetches: 5,
      });
    }

    const data: HasilCekWilayah = {
      jenis: "wilayah",
      kecamatan: district.kecamatan,
      kabupaten: district.kabupaten,
      provinsi: district.provinsi,
      gunungApi,
      gerakanTanahTerbaru,
    };

    const meta = buildMeta({
      diperbaruiSumber: volcanoRes.meta.diperbaruiSumber,
      diambil: volcanoRes.meta.diambil,
      basi: volcanoRes.meta.basi || Boolean(gmRes?.meta.basi),
      tautanSumber: "https://magma.esdm.go.id",
    });

    const response: Respons<HasilCekWilayah> = { data, meta };
    return reply.status(200).send(response);
  });
}
