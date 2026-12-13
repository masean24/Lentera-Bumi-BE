import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  DARURAT_NASIONAL,
  SUMBER_DIREKTORI_BPBD,
  lookupBpbdContacts,
} from "../data/bpbdContacts.js";
import { toWibIso } from "../magma/normalizers.js";
import {
  AppError,
  SUMBER_DARURAT,
  type KontakDaruratData,
  type ResponsDarurat,
} from "../types.js";

const kontakQuerySchema = z
  .object({
    kodeKabupaten: z
      .string()
      .trim()
      .regex(/^[0-9.]{2,10}$/, "Kode kabupaten harus berupa digit wilayah (mis. 3404 atau 340409)")
      .optional(),
    kabupaten: z.string().trim().min(2).max(80).optional(),
    provinsi: z.string().trim().min(2).max(80).optional(),
  })
  .strict();

export function registerDaruratRoutes(app: FastifyInstance): void {
  // GET /api/darurat/kontak?kodeKabupaten=3404&kabupaten=SLEMAN&provinsi=DI+YOGYAKARTA
  // Endpoint aditif ringan (0 koordinat, 0 kuota MAGMA) untuk menampilkan nomor BPBD di Siaga Rumah.
  app.get("/api/darurat/kontak", async (req, reply) => {
    const parsed = kontakQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter kontak darurat tidak sah. Gunakan kodeKabupaten (digit), kabupaten, atau provinsi.",
      );
    }

    const { kodeKabupaten, kabupaten, provinsi } = parsed.data;
    const { bpbdKabupaten, bpbdProvinsi } = lookupBpbdContacts({
      kodeKabupaten: kodeKabupaten ?? null,
      kabupaten: kabupaten ?? null,
      provinsi: provinsi ?? null,
    });

    const data: KontakDaruratData = {
      wilayahDicari: {
        kodeKabupaten: kodeKabupaten ?? null,
        kabupaten: kabupaten ?? null,
        provinsi: provinsi ?? null,
      },
      bpbdKabupaten,
      bpbdProvinsi,
      daruratNasional: DARURAT_NASIONAL,
      sumberDirektori: SUMBER_DIREKTORI_BPBD,
    };

    const response: ResponsDarurat<KontakDaruratData> = {
      data,
      meta: {
        sumber: SUMBER_DARURAT,
        diperbaruiSumber: "2026-12-12T12:00:00+07:00",
        diambil: toWibIso(),
        basi: false,
        tautanSumber: bpbdKabupaten?.situsResmi ?? bpbdProvinsi?.situsResmi ?? "https://bnpb.go.id",
      },
    };

    return reply
      .header("Cache-Control", "public, max-age=86400")
      .status(200)
      .send(response);
  });
}
