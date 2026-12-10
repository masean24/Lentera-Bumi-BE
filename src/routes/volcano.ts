import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { MagmaService } from "../magma/service.js";
import { AppError, type GunungApiDetail, type GunungApiRingkas, type Respons } from "../types.js";

const listQuerySchema = z
  .object({
    minLevel: z.coerce.number().int().min(1).max(4).optional(),
  })
  .strict();

const kodeParamSchema = z.object({
  kode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{2,10}$/, "Kode gunung api tidak valid"),
});

export function registerVolcanoRoutes(app: FastifyInstance, service: MagmaService): void {
  // GET /api/gunung-api (?minLevel=1..4; TANPA ?dekat= sesuai v0.2.1!)
  app.get("/api/gunung-api", async (req, reply) => {
    const query = req.query as Record<string, unknown>;
    if ("dekat" in query) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter 'dekat' tidak didukung demi menjaga privasi koordinat warga.",
      );
    }

    const parsed = listQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter minLevel harus berupa bilangan bulat antara 1 sampai 4.",
      );
    }

    const { entries, meta } = await service.getVolcanoMaster();
    const minLevel = parsed.data.minLevel;

    const data: GunungApiRingkas[] = entries
      .map((e) => e.ringkas)
      .filter((g) => (minLevel ? g.level.angka >= minLevel : true));

    const response: Respons<GunungApiRingkas[]> = { data, meta };
    return reply.status(200).send(response);
  });

  // GET /api/gunung-api/:kode
  app.get("/api/gunung-api/:kode", async (req, reply) => {
    const parsed = kodeParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Kode gunung api tidak valid.",
      );
    }

    const kode = parsed.data.kode.toUpperCase();
    const { detail, meta } = await service.getVolcanoDetail(kode);
    const response: Respons<GunungApiDetail> = { data: detail, meta };
    return reply.status(200).send(response);
  });
}
