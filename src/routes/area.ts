import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { MagmaService } from "../magma/service.js";
import { AppError, type Respons, type Wilayah } from "../types.js";

const idQuerySchema = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z_-]{1,32}$/, "ID wilayah tidak valid");

export function registerAreaRoutes(app: FastifyInstance, service: MagmaService): void {
  // GET /api/wilayah/provinsi
  app.get("/api/wilayah/provinsi", async (_req, reply) => {
    const { items, meta } = await service.getProvinces();
    const response: Respons<Wilayah[]> = { data: items, meta };
    return reply.status(200).send(response);
  });

  // GET /api/wilayah/kabupaten?provinsi={id}
  app.get("/api/wilayah/kabupaten", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const parsed = idQuerySchema.safeParse(q.provinsi);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter query 'provinsi' wajib diisi dengan ID provinsi yang sah.",
      );
    }
    const { items, meta } = await service.getCities(parsed.data);
    const response: Respons<Wilayah[]> = { data: items, meta };
    return reply.status(200).send(response);
  });

  // GET /api/wilayah/kecamatan?kabupaten={id}
  app.get("/api/wilayah/kecamatan", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const parsed = idQuerySchema.safeParse(q.kabupaten);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter query 'kabupaten' wajib diisi dengan ID kabupaten/kota yang sah.",
      );
    }
    const { items, meta } = await service.getDistricts(parsed.data);
    const response: Respons<Wilayah[]> = { data: items, meta };
    return reply.status(200).send(response);
  });
}
