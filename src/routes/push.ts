import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { StoredPushSubscription } from "../db/repository.js";
import { buildMeta, roundCoord005, toWibIso } from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import { sha256Hex } from "../security/crypto.js";
import { type DnsLookupFn, validatePushEndpointUrl } from "../security/ssrf.js";
import {
  AppError,
  type JenisKabar,
  type Langganan,
  type LokasiLangganan,
  type Respons,
} from "../types.js";

const jenisItemSchema = z.enum([
  "gunung-api",
  "gempa",
  "abu-vulkanik",
  "gerakan-tanah",
]);

const jenisArraySchema = z
  .array(jenisItemSchema)
  .min(1, "Pilih minimal satu jenis kabar")
  .max(4, "Maksimal empat jenis kabar")
  .refine((arr) => new Set(arr).size === arr.length, {
    message: "Jenis kabar tidak boleh duplikat",
  });

const lokasiTitikSchema = z
  .object({
    jenis: z.literal("titik"),
    lat: z.number().min(-11.5).max(6.5),
    lng: z.number().min(94.5).max(141.5),
  })
  .strict();

const lokasiKecamatanSchema = z
  .object({
    jenis: z.literal("kecamatan"),
    idKecamatan: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[0-9A-Za-z_-]+$/, "ID kecamatan tidak valid"),
  })
  .strict();

const lokasiSchema = z.union([lokasiTitikSchema, lokasiKecamatanSchema]);

const buatLanggananBodySchema = z
  .object({
    langgananPush: z
      .object({
        endpoint: z.string().trim().min(1).max(2048),
        keys: z
          .object({
            p256dh: z.string().trim().min(1).max(200),
            auth: z.string().trim().min(1).max(200),
          })
          .strict(),
      })
      .strict(),
    lokasi: lokasiSchema,
    jenis: jenisArraySchema,
  })
  .strict();

const ubahLanggananBodySchema = z
  .object({
    jenis: jenisArraySchema.optional(),
    lokasi: lokasiSchema.optional(),
  })
  .strict()
  .refine((obj) => obj.jenis !== undefined || obj.lokasi !== undefined, {
    message: "Minimal satu field (jenis atau lokasi) wajib disertakan",
  });

const uuidParamSchema = z.object({
  id: z.string().uuid("ID langganan tidak valid"),
});

function toTitleCaseRegion(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((w) => {
      if (w === "di" || w === "dki") return w.toUpperCase();
      if (w === "kabupaten") return "Kab.";
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(" ");
}

function toPublicLangganan(record: StoredPushSubscription): Langganan {
  return {
    id: record.id,
    wilayah: record.wilayah,
    ringkasanZona: record.ringkasanZona,
    jenis: record.jenis as JenisKabar[],
    menerimaGempa: record.menerimaGempa,
    dibuat: record.dibuat,
    kabarTerakhir:
      record.kabarTerakhirJudul && record.kabarTerakhirWaktu
        ? {
            judul: record.kabarTerakhirJudul,
            waktu: record.kabarTerakhirWaktu,
          }
        : null,
  };
}

interface ResolvedLokasiMeta {
  lokasiJenis: "titik" | "kecamatan";
  latRounded: number | null;
  lngRounded: number | null;
  idKecamatan: string | null;
  kabupaten: string | null;
  provinsi: string | null;
  wilayah: string;
  ringkasanZona: string | null;
  krbVolcanoCode: string | null;
  krbVolcanoName: string | null;
  krbTingkat: number | null;
  inTsunamiZone: boolean;
  menerimaGempa: boolean;
}

async function resolveLokasiForSubscription(
  service: MagmaService,
  lokasi: LokasiLangganan,
): Promise<ResolvedLokasiMeta> {
  if (lokasi.jenis === "kecamatan") {
    const dist = await service.resolveDistrictById(lokasi.idKecamatan);
    return {
      lokasiJenis: "kecamatan",
      latRounded: null,
      lngRounded: null,
      idKecamatan: dist.idKecamatan,
      kabupaten: dist.kabupaten,
      provinsi: dist.provinsi,
      wilayah: `Kec. ${toTitleCaseRegion(dist.kecamatan)}, ${toTitleCaseRegion(dist.kabupaten)}`,
      ringkasanZona: null,
      krbVolcanoCode: null,
      krbVolcanoName: null,
      krbTingkat: null,
      inTsunamiZone: false,
      menerimaGempa: false, // Jalur kecamatan tidak punya koordinat (PRD R11)
    };
  }

  // Jalur GPS: bulatkan ke 0,05° (~5 km) SEBELUM disimpan! Koordinat tepat tidak pernah disimpan.
  const latRounded = roundCoord005(lokasi.lat);
  const lngRounded = roundCoord005(lokasi.lng);

  let kabupaten = "";
  let provinsi = "";
  let ringkasanZona: string | null = null;
  let krbVolcanoCode: string | null = null;
  let krbVolcanoName: string | null = null;
  let krbTingkat: number | null = null;
  let inTsunamiZone = false;

  try {
    const { hasil } = await service.checkLocationPoint({
      lat: lokasi.lat,
      lng: lokasi.lng,
    });
    kabupaten = hasil.kabupaten;
    provinsi = hasil.provinsi;

    const parts: string[] = [];
    if (hasil.krb) {
      const roman =
        hasil.krb.tingkat === 3 ? "III" : hasil.krb.tingkat === 2 ? "II" : "I";
      krbTingkat = hasil.krb.tingkat;
      krbVolcanoCode = hasil.krb.gunung?.kode ?? null;
      krbVolcanoName = hasil.krb.gunung?.nama ?? null;
      parts.push(
        `KRB ${roman}${krbVolcanoName ? ` ${krbVolcanoName}` : ""}`,
      );
    }
    if (hasil.gerakanTanah) {
      parts.push(
        `kerentanan gerakan tanah ${hasil.gerakanTanah.tingkat.toLowerCase()}`,
      );
    }
    if (hasil.tsunami) {
      inTsunamiZone = true;
      parts.push(`zona tsunami ${hasil.tsunami.tingkat.toLowerCase()}`);
    }
    ringkasanZona = parts.length > 0 ? parts.join(" · ") : null;
  } catch {
    // Jika layanan cek lokasi sementara tidak tersedia, tetap simpan langganan dengan titik bulat
  }

  const wilayah =
    kabupaten && provinsi
      ? `${toTitleCaseRegion(kabupaten)}, ${toTitleCaseRegion(provinsi)}`
      : kabupaten
        ? toTitleCaseRegion(kabupaten)
        : provinsi
          ? toTitleCaseRegion(provinsi)
          : "Lokasi terpantau (jalur GPS)";

  return {
    lokasiJenis: "titik",
    latRounded,
    lngRounded,
    idKecamatan: null,
    kabupaten: kabupaten || null,
    provinsi: provinsi || null,
    wilayah,
    ringkasanZona,
    krbVolcanoCode,
    krbVolcanoName,
    krbTingkat,
    inTsunamiZone,
    menerimaGempa: true, // Kapabilitas lokasi jalur titik/GPS (KONTRAK-API §3.7)
  };
}

export interface PushRouteOptions {
  dnsLookup?: DnsLookupFn;
}

export function registerPushRoutes(
  app: FastifyInstance,
  service: MagmaService,
  options: PushRouteOptions = {},
): void {
  const pushMeta = () =>
    buildMeta({
      diperbaruiSumber: null,
      diambil: toWibIso(),
      basi: false,
      tautanSumber: "https://magma.esdm.go.id",
    });

  // GET /api/push/kunci-publik
  app.get("/api/push/kunci-publik", async (_req, reply) => {
    const response: Respons<{ kunci: string }> = {
      data: { kunci: service.appConfig.vapidPublicKey },
      meta: pushMeta(),
    };
    return reply
      .header("Cache-Control", "public, max-age=3600")
      .status(200)
      .send(response);
  });

  // POST /api/push/langganan
  app.post("/api/push/langganan", async (req, reply) => {
    const parsed = buatLanggananBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Data langganan notifikasi tidak sah.",
      );
    }

    const endpointValidation = await validatePushEndpointUrl(
      parsed.data.langgananPush.endpoint,
      options.dnsLookup,
    );
    if (!endpointValidation.ok) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        endpointValidation.reason ?? "Endpoint layanan push tidak diizinkan.",
      );
    }

    const resolved = await resolveLokasiForSubscription(
      service,
      parsed.data.lokasi,
    );
    const nowIso = toWibIso();
    const id = crypto.randomUUID();
    const endpointHash = sha256Hex(parsed.data.langgananPush.endpoint);

    const { record, created } = await service.repository.upsertSubscription({
      id,
      endpointHash,
      endpoint: parsed.data.langgananPush.endpoint,
      p256dh: parsed.data.langgananPush.keys.p256dh,
      authKey: parsed.data.langgananPush.keys.auth,
      ...resolved,
      jenis: parsed.data.jenis,
      nowIso,
    });

    const response: Respons<Langganan> = {
      data: toPublicLangganan(record),
      meta: pushMeta(),
    };

    return reply
      .header("Location", `/api/push/langganan/${record.id}`)
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(created ? 201 : 200)
      .send(response);
  });

  // GET /api/push/langganan/:id
  app.get("/api/push/langganan/:id", async (req, reply) => {
    const parsed = uuidParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "ID langganan tidak valid.");
    }

    const record = await service.repository.getSubscriptionById(parsed.data.id);
    if (!record) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Langganan notifikasi tidak ditemukan.");
    }

    await service.repository.touchSubscription(record.id, toWibIso());

    const response: Respons<Langganan> = {
      data: toPublicLangganan(record),
      meta: pushMeta(),
    };
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(200)
      .send(response);
  });

  // PATCH /api/push/langganan/:id
  app.patch("/api/push/langganan/:id", async (req, reply) => {
    const paramsParsed = uuidParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "ID langganan tidak valid.");
    }

    const bodyParsed = ubahLanggananBodySchema.safeParse(req.body);
    if (!bodyParsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Perubahan langganan tidak sah. Sertakan minimal jenis atau lokasi.",
      );
    }

    const existing = await service.repository.getSubscriptionById(paramsParsed.data.id);
    if (!existing) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Langganan notifikasi tidak ditemukan.");
    }

    const lokasiPatch = bodyParsed.data.lokasi
      ? await resolveLokasiForSubscription(service, bodyParsed.data.lokasi)
      : {};

    const updated = await service.repository.updateSubscription(existing.id, {
      ...lokasiPatch,
      ...(bodyParsed.data.jenis ? { jenis: bodyParsed.data.jenis } : {}),
      nowIso: toWibIso(),
    });

    if (!updated) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Langganan notifikasi tidak ditemukan.");
    }

    const response: Respons<Langganan> = {
      data: toPublicLangganan(updated),
      meta: pushMeta(),
    };
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(200)
      .send(response);
  });

  // DELETE /api/push/langganan/:id (204 tanpa body, hapus seketika)
  app.delete("/api/push/langganan/:id", async (req, reply) => {
    const parsed = uuidParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "ID langganan tidak valid.");
    }

    const deleted = await service.repository.deleteSubscriptionById(parsed.data.id);
    if (!deleted) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Langganan notifikasi tidak ditemukan.");
    }

    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .status(204)
      .send();
  });
}
