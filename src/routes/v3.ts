import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseCapAlert } from "../magma/capParser.js";
import {
  aggregateMawarAbuFromVona,
  buildMeta,
  formatUtcDate,
  normalizeDateOnly,
  normalizeLevel,
  normalizePagA,
  normalizePagB,
  normalizePagC,
  normalizePressReleaseDetail,
  normalizePressReleaseRingkas,
  normalizeVarItem,
  normalizeVarRingkas,
  normalizeVenToLetusanItem,
  parseDailySeismicFromVars,
  toPublicMagmaWebUrl,
  toWibIso,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import {
  AppError,
  type DaftarBerhalaman,
  type GeoJsonPolygon,
  type KabarTerbaruData,
  type KameraPengamatan,
  type KesehatanData,
  type LaporanKhususDetail,
  type LaporanKhususRingkas,
  type LaporanVarRingkas,
  type LetusanItem,
  type Level,
  type MawarAbuData,
  type Respons,
  type StatistikData,
  type TrenGempaData,
} from "../types.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const TREN_VAR_MAX_PAGES = 4;
const TREN_VAR_PAGE_DELAY_MS = 120;
const MAWAR_ABU_MAX_PAGES = 5;
const MAWAR_ABU_PAGE_DELAY_MS = 150;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractVarDate(rawVar: Record<string, unknown>): string | null {
  const lap = (rawVar.laporan_terakhir ?? rawVar) as Record<string, unknown>;
  const nomor = String(lap.noticenumber ?? "").trim();
  return (
    normalizeDateOnly(lap.tanggal) ??
    (nomor.length >= 8
      ? `${nomor.slice(0, 4)}-${nomor.slice(4, 6)}-${nomor.slice(6, 8)}`
      : null)
  );
}

const kodeParamSchema = z.object({
  kode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{2,10}$/, "Kode gunung api tidak valid"),
});

const trenQuerySchema = z.object({
  hari: z.coerce.number().int().min(1).max(90).default(30),
});

const pageAndDateQuerySchema = z.object({
  halaman: z.coerce.number().int().min(1).max(1000).default(1),
  dari: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  sampai: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const lapsusQuerySchema = z.object({
  halaman: z.coerce.number().int().min(1).max(1000).default(1),
  gunung: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{2,10}$/)
    .optional(),
  cari: z.string().trim().max(100).optional(),
  dari: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  sampai: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const routeSlugSchema = z.object({
  route: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,200}$/, "Slug laporan khusus tidak valid"),
});

const statistikQuerySchema = z.object({
  periode: z.coerce.number().int().min(1).max(365).default(7),
});

export function registerV3Routes(app: FastifyInstance, service: MagmaService): void {
  const startedAtMs = Date.now();

  // 1. GET /api/gunung-api/:kode/tren-gempa?hari=30 (maks 90)
  // Murni angka tercatat per hari, TANPA persentil, TANPA rata-rata 7 vs 30, TANPA regex km.
  app.get("/api/gunung-api/:kode/tren-gempa", async (req, reply) => {
    const pParsed = kodeParamSchema.safeParse(req.params);
    const qParsed = trenQuerySchema.safeParse(req.query);
    if (!pParsed.success || !qParsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Kode gunung atau parameter hari (1–90) tidak valid.",
      );
    }

    const kode = pParsed.data.kode.toUpperCase();
    const hari = qParsed.data.hari;

    const { entries, meta: masterMeta } = await service.getVolcanoMaster();
    const master = entries.find((e) => e.ringkas.kode === kode);
    if (!master) {
      throw new AppError(
        404,
        "TIDAK_DITEMUKAN",
        `Gunung api dengan kode ${kode} tidak ditemukan.`,
      );
    }

    // Pakai /api/v2/volcano/var/:code?page=1 (mencakup VAR hari ini & bebas 422 "Date must be before today")
    const cutoffDateStr = formatUtcDate(new Date(Date.now() - hari * 24 * HOUR));

    const [varListRes, visualRes, heliRes, venRes] = await Promise.all([
      service.clientInstance
        .fetchAuthJson<unknown>(
          `/api/v2/volcano/var/${encodeURIComponent(kode)}`,
          { page: 1 },
          {
            cacheKey: `v2:volcano:var:${kode}:p1`,
            ttlMs: 15 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/visual",
          { volcano_code: kode, page: 0, size: 20 },
          {
            cacheKey: `v2:volcano:visual:${kode}`,
            ttlMs: 3 * MINUTE,
            staleThresholdMs: 3 * MINUTE,
          },
        )
        .catch(() => null),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/helicorder",
          { volcano_code: kode, page: 0, size: 20 },
          {
            cacheKey: `v2:volcano:helicorder:${kode}:list`,
            ttlMs: 3 * MINUTE,
            staleThresholdMs: 3 * MINUTE,
          },
        )
        .catch(() => null),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/ven/filter",
          { code: kode, page: 1 },
          {
            cacheKey: `v2:volcano:ven:filter:${kode}:p1`,
            ttlMs: 5 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
    ]);

    const allRawVarItems: Array<Record<string, unknown>> = [];
    const seenNotice = new Set<string>();
    const appendUniqueVars = (items: Array<Record<string, unknown>>): void => {
      for (const item of items) {
        const lap = (item.laporan_terakhir ?? item) as Record<string, unknown>;
        const notice = String(lap.noticenumber ?? "").trim();
        if (notice) {
          if (seenNotice.has(notice)) continue;
          seenNotice.add(notice);
        }
        allRawVarItems.push(item);
      }
    };
    const hasItemBeforeCutoff = (items: Array<Record<string, unknown>>): boolean =>
      items.some((v) => {
        const tgl = extractVarDate(v);
        return Boolean(tgl && tgl < cutoffDateStr);
      });

    let anyVarBasi = Boolean(varListRes?.meta.basi);
    if (varListRes) {
      const pag1 = normalizePagA<Record<string, unknown>>(varListRes.payload, 1);
      appendUniqueVars(pag1.items);

      let totalPages = pag1.totalPages;
      let prevFromCache = varListRes.fromCache;

      if (
        pag1.items.length > 0 &&
        totalPages > 1 &&
        !hasItemBeforeCutoff(pag1.items)
      ) {
        for (let p = 2; p <= TREN_VAR_MAX_PAGES && p <= totalPages; p++) {
          if (!prevFromCache && service.appConfig.magmaMode !== "mock") {
            await sleepMs(TREN_VAR_PAGE_DELAY_MS);
          }
          const pageRes = await service.clientInstance
            .fetchAuthJson<unknown>(
              `/api/v2/volcano/var/${encodeURIComponent(kode)}`,
              { page: p },
              {
                cacheKey: `v2:volcano:var:${kode}:p${p}`,
                ttlMs: 15 * MINUTE,
                staleThresholdMs: 1 * HOUR,
              },
            )
            .catch(() => null);
          if (!pageRes) break;
          prevFromCache = pageRes.fromCache;
          if (pageRes.meta.basi) anyVarBasi = true;
          const pagePag = normalizePagA<Record<string, unknown>>(pageRes.payload, p);
          if (pagePag.totalPages > 0) {
            totalPages = pagePag.totalPages;
          }
          if (pagePag.items.length === 0) break;
          appendUniqueVars(pagePag.items);
          if (hasItemBeforeCutoff(pagePag.items)) break;
        }
      }
    }

    // Fallback arsip dari cache bulk VAR (seluruh 69 gunung) bila /var/:kode belum ter-cache saat API nonaktif
    if (allRawVarItems.length === 0) {
      const bulkVars = await service.getAllLatestVars().catch(() => null);
      const fromBulk = bulkVars?.byCode.get(kode);
      if (fromBulk) {
        appendUniqueVars([fromBulk]);
        if (bulkVars?.meta.basi) anyVarBasi = true;
      }
    }

    const varItems = allRawVarItems.filter((v) => {
      const tgl = extractVarDate(v);
      return !tgl || tgl >= cutoffDateStr;
    });

    // Pos pengamatan: gabungan stasiun visual, helicorder, & pelapor VAR
    const stasiunSet = new Set<string>();
    const pelaporSet = new Set<string>();

    if (visualRes) {
      for (const item of normalizePagC<Record<string, unknown>>(visualRes.payload, 0).items) {
        const s = String(item.station ?? "").trim();
        if (s) stasiunSet.add(s);
      }
    }
    if (heliRes) {
      for (const item of normalizePagC<Record<string, unknown>>(heliRes.payload, 0).items) {
        const s = String(item.station ?? "").trim();
        if (s) stasiunSet.add(s);
      }
    }
    for (const v of varItems) {
      const lap = (v.laporan_terakhir ?? v) as Record<string, unknown>;
      const pembuatRaw = String(lap.dibuat_oleh ?? "").trim();
      if (pembuatRaw) {
        for (const p of pembuatRaw.split("#")) {
          const clean = p.trim();
          if (clean) pelaporSet.add(clean);
        }
      }
    }

    // Transisi status tercatat murni dari urutan kronologis VAR
    const chronVars = [...varItems].sort((a, b) => {
      const la = (a.laporan_terakhir ?? a) as Record<string, unknown>;
      const lb = (b.laporan_terakhir ?? b) as Record<string, unknown>;
      const na = String(la.noticenumber ?? "").trim() || (extractVarDate(a) ?? "");
      const nb = String(lb.noticenumber ?? "").trim() || (extractVarDate(b) ?? "");
      return na.localeCompare(nb);
    });
    const rawTransisi: Array<{ tanggal: string; level: Level }> = [];
    let prevAngka: number | null = null;
    for (const v of chronVars) {
      const ga = (v.gunung_api ?? {}) as Record<string, unknown>;
      const tanggal = extractVarDate(v);
      if (!tanggal || ga.status === undefined) continue;
      const lvl = normalizeLevel(ga.status, ga.status_teks);
      if (prevAngka !== lvl.angka) {
        rawTransisi.push({ tanggal, level: lvl });
        prevAngka = lvl.angka;
      }
    }
    // Bila seluruh VAR di jendela memiliki level sama (tidak ada perubahan status nyata), kirim []
    const transisi = rawTransisi.length >= 2 ? rawTransisi : [];

    const jumlahGuguranPerHari = parseDailySeismicFromVars(varItems);

    const latestVar = varItems[0] ?? (await service.getLatestVarForVolcano(kode).catch(() => null))?.rawVar ?? null;
    const rekomendasiHtml = normalizeVarItem(
      latestVar,
      master.zona,
      service.appConfig.magmaImageHosts,
    ).rekomendasiHtml;

    // Poligon resmi dari CAP VEN XML (publik, 0 kuota) bila ada
    let poligonCapVen: GeoJsonPolygon | null = null;
    if (venRes) {
      const latestVen = normalizePagA<Record<string, unknown>>(venRes.payload, 1).items[0];
      const venId = latestVen?.id ? String(latestVen.id).trim() : "";
      if (venId && /^[0-9A-Za-z-]+$/.test(venId)) {
        const capRes = await service.clientInstance
          .fetchPublicXml(`/api/public/cap/ven/${encodeURIComponent(venId)}`, {
            cacheKey: `pub:cap:ven:${venId}`,
            ttlMs: 10 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          })
          .catch(() => null);
        if (capRes) {
          const parsedCap = parseCapAlert(capRes.payload);
          poligonCapVen = parsedCap?.polygon ?? null;
        }
      }
    }

    const data: TrenGempaData = {
      kode,
      nama: master.ringkas.nama,
      hari,
      posPengamatan: {
        stasiun: Array.from(stasiunSet),
        pelapor: Array.from(pelaporSet),
      },
      riwayatStatus: {
        berlakuSejak: master.ringkas.berlakuSejak,
        statusSaatIni: master.ringkas.level,
        transisi,
      },
      jumlahGuguranPerHari,
      rekomendasiHtml,
      poligonCapVen,
    };

    const response: Respons<TrenGempaData> = {
      data,
      meta: buildMeta({
        diperbaruiSumber: varListRes?.meta.diperbaruiSumber ?? masterMeta.diperbaruiSumber,
        diambil: masterMeta.diambil,
        basi: masterMeta.basi || anyVarBasi,
        tautanSumber: toPublicMagmaWebUrl(
          master.url,
          "https://magma.esdm.go.id/v1/gunung-api/laporan",
        ),
      }),
    };
    return reply.status(200).send(response);
  });

  // 2. GET /api/gunung-api/:kode/kamera
  app.get("/api/gunung-api/:kode/kamera", async (req, reply) => {
    const parsed = kodeParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Kode gunung api tidak valid.");
    }
    const kode = parsed.data.kode.toUpperCase();
    const { entries, meta: masterMeta } = await service.getVolcanoMaster();
    if (!entries.some((e) => e.ringkas.kode === kode)) {
      throw new AppError(
        404,
        "TIDAK_DITEMUKAN",
        `Gunung api dengan kode ${kode} tidak ditemukan.`,
      );
    }

    try {
      const { kamera, meta } = await service.getVolcanoCameras(kode);
      const response: Respons<KameraPengamatan[]> = { data: kamera, meta };
      return reply.status(200).send(response);
    } catch (err) {
      if (
        service.appConfig.archiveFallbackEnabled &&
        !(err instanceof AppError && err.statusCode === 404)
      ) {
        const response: Respons<KameraPengamatan[]> = {
          data: [],
          meta: { ...masterMeta, basi: true },
        };
        return reply.status(200).send(response);
      }
      throw err;
    }
  });

  // 3a. GET /api/gunung-api/:kode/laporan?halaman=1 (&dari=&sampai= UTC)
  app.get("/api/gunung-api/:kode/laporan", async (req, reply) => {
    const pParsed = kodeParamSchema.safeParse(req.params);
    const qParsed = pageAndDateQuerySchema.safeParse(req.query);
    if (!pParsed.success || !qParsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Parameter riwayat laporan tidak valid.");
    }

    const kode = pParsed.data.kode.toUpperCase();
    const { halaman, dari, sampai } = qParsed.data;
    const { entries } = await service.getVolcanoMaster();
    const master = entries.find((e) => e.ringkas.kode === kode);
    if (!master) {
      throw new AppError(404, "TIDAK_DITEMUKAN", `Gunung api ${kode} tidak ditemukan.`);
    }

    const hasDates = Boolean(dari || sampai);
    const todayUtc = formatUtcDate(new Date());
    // MAGMA var/filter menolak end_date >= hari ini (422 "Date must be before today")
    const safeEndDate = sampai && sampai < todayUtc ? sampai : undefined;
    const res = await service.clientInstance.fetchAuthJson<unknown>(
      hasDates ? "/api/v2/volcano/var/filter" : `/api/v2/volcano/var/${encodeURIComponent(kode)}`,
      hasDates
        ? { code: kode, start_date: dari, end_date: safeEndDate, page: halaman }
        : { page: halaman },
      {
        cacheKey: hasDates
          ? `v2:volcano:var:filter:${kode}:${dari ?? ""}:${safeEndDate ?? ""}:p${halaman}`
          : `v2:volcano:var:${kode}:p${halaman}`,
        ttlMs: 15 * MINUTE,
        staleThresholdMs: 1 * HOUR,
      },
    );

    const pag = hasDates
      ? normalizePagB<Record<string, unknown>>(res.payload, halaman)
      : normalizePagA<Record<string, unknown>>(res.payload, halaman);

    const pairs = pag.items.map((row) => {
      const normalized = normalizeVarRingkas(row, master.zona, service.appConfig.magmaImageHosts);
      const lapObj = (row.laporan_terakhir ?? row) as Record<string, unknown>;
      const visObj = (lapObj.visual ?? {}) as Record<string, unknown>;
      const rawPhoto = typeof visObj.foto === "string" ? visObj.foto.trim() : null;
      return { item: normalized, rawPhoto };
    });

    // Verifikasi eksistensi foto via HEAD ter-cache 10 menit (0 kuota Bearer MAGMA, konkurensi terbatas)
    const toVerify = pairs.filter((p) => p.item.foto && p.rawPhoto);
    if (toVerify.length > 0) {
      const concurrency = 4;
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < toVerify.length) {
          const current = toVerify[cursor++]!;
          if (!(await service.verifyImageExists(current.rawPhoto))) {
            current.item.foto = null;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, toVerify.length) }, () => worker()),
      );
    }

    const item = pairs.map((p) => p.item);

    const response: Respons<DaftarBerhalaman<LaporanVarRingkas>> = {
      data: { item, halaman: pag.page, totalHalaman: pag.totalPages },
      meta: res.meta,
    };
    return reply.status(200).send(response);
  });

  // 3b. GET /api/gunung-api/:kode/letusan?halaman=1 (&dari=&sampai= UTC)
  app.get("/api/gunung-api/:kode/letusan", async (req, reply) => {
    const pParsed = kodeParamSchema.safeParse(req.params);
    const qParsed = pageAndDateQuerySchema.safeParse(req.query);
    if (!pParsed.success || !qParsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Parameter riwayat letusan tidak valid.");
    }

    const kode = pParsed.data.kode.toUpperCase();
    const { halaman, dari, sampai } = qParsed.data;
    const { entries } = await service.getVolcanoMaster();
    if (!entries.some((e) => e.ringkas.kode === kode)) {
      throw new AppError(404, "TIDAK_DITEMUKAN", `Gunung api ${kode} tidak ditemukan.`);
    }

    const todayUtc = formatUtcDate(new Date());
    const safeEndDate = sampai && sampai < todayUtc ? sampai : undefined;
    const res = await service.clientInstance.fetchAuthJson<unknown>(
      "/api/v2/volcano/ven/filter",
      { code: kode, start_date: dari, end_date: safeEndDate, page: halaman },
      {
        cacheKey: `v2:volcano:ven:filter:${kode}:${dari ?? ""}:${safeEndDate ?? ""}:p${halaman}`,
        ttlMs: 5 * MINUTE,
        staleThresholdMs: 1 * HOUR,
      },
    );

    const pag = normalizePagA<Record<string, unknown>>(res.payload, halaman);
    const item = pag.items.map((row) =>
      normalizeVenToLetusanItem(row, service.appConfig.magmaImageHosts),
    );

    const response: Respons<DaftarBerhalaman<LetusanItem>> = {
      data: { item, halaman: pag.page, totalHalaman: pag.totalPages },
      meta: res.meta,
    };
    return reply.status(200).send(response);
  });

  // 4. GET /api/kabar-terbaru (home/esdm + rektek + ven terbaru)
  app.get("/api/kabar-terbaru", async (_req, reply) => {
    const [homeRes, rektekRes, venRes] = await Promise.all([
      service.clientInstance.fetchAuthJson<Record<string, unknown>>(
        "/api/v2/home/esdm",
        {},
        {
          cacheKey: "v2:home:esdm",
          ttlMs: 5 * MINUTE,
          staleThresholdMs: 15 * MINUTE,
        },
      ),
      service.clientInstance
        .fetchAuthJson<Record<string, unknown>>(
          "/api/v2/geohazard-dashboard/rektek",
          {},
          {
            cacheKey: "v2:dashboard:rektek",
            ttlMs: 5 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/ven",
          { page: 1 },
          {
            cacheKey: "v2:volcano:ven:p1",
            ttlMs: 5 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
    ]);

    const gaObj = (homeRes.payload.gunung_api ?? {}) as Record<string, unknown>;
    const original = Array.isArray(gaObj.original)
      ? (gaObj.original as Array<Record<string, unknown>>)
      : [];

    const ringkasanGunungApi = original.map((grp) => ({
      level: normalizeLevel(grp.level, grp.status),
      jumlah: Number(grp.jumlah ?? 0) || 0,
      daftar: Array.isArray(grp.daftar_gunungapi)
        ? (grp.daftar_gunungapi as Array<Record<string, unknown>>).map((g) => ({
            nama: String(g.name ?? "").trim(),
            tanggal: normalizeDateOnly(g.date), // Quirk #7: d-m-Y -> YYYY-MM-DD
          }))
        : [],
    }));

    const mapHomeNotice = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return null;
      const o = raw as Record<string, unknown>;
      return {
        lokasi: String(o.lokasi ?? "").trim(),
        tanggal: normalizeDateOnly(o.date) ?? String(o.date ?? "").trim(),
        zona: o.zone ? String(o.zone).trim() : null,
        tautan: typeof o.url === "string" ? toPublicMagmaWebUrl(o.url, "") || null : null,
      };
    };

    const mapRektekItem = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return null;
      const o = raw as Record<string, unknown>;
      return {
        tanggal: normalizeDateOnly(o.date) ?? String(o.date ?? "").trim(),
        konteks: String(o.context ?? "").trim(),
        tautan: typeof o.url === "string" ? toPublicMagmaWebUrl(o.url, "") || null : null,
      };
    };

    const rek = rektekRes?.payload ?? {};
    const venPag = venRes
      ? normalizePagA<Record<string, unknown>>(venRes.payload, 1).items.slice(0, 5)
      : [];

    const data: KabarTerbaruData = {
      ringkasanGunungApi,
      gerakanTanahTerbaru: mapHomeNotice(homeRes.payload.gerakan_tanah),
      gempaTerbaru: mapHomeNotice(homeRes.payload.gempa_bumi),
      rekomendasiTeknis: {
        lapsus: mapRektekItem(rek["lapsus"]),
        gerakanTanah: mapRektekItem(rek["gerakan-tanah"]),
        analisisGeologi: mapRektekItem(rek["analisis-geologi"]),
      },
      letusanTerbaru: venPag.map((v) =>
        normalizeVenToLetusanItem(v, service.appConfig.magmaImageHosts),
      ),
    };

    const response: Respons<KabarTerbaruData> = {
      data,
      meta: buildMeta({
        diperbaruiSumber: homeRes.meta.diperbaruiSumber,
        diambil: homeRes.meta.diambil,
        basi: homeRes.meta.basi || Boolean(rektekRes?.meta.basi),
        tautanSumber: "https://magma.esdm.go.id",
      }),
    };
    return reply.status(200).send(response);
  });

  // 5a. GET /api/laporan-khusus (?halaman=1&gunung=&cari=&dari=&sampai=)
  app.get("/api/laporan-khusus", async (req, reply) => {
    const parsed = lapsusQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Parameter laporan khusus tidak valid.");
    }

    const { halaman, gunung, cari, dari, sampai } = parsed.data;
    const volcode = gunung?.toUpperCase();
    const res = await service.clientInstance.fetchAuthJson<unknown>(
      "/api/v2/press-release",
      {
        page: halaman,
        limit: 15,
        volcode,
        search: cari,
        start_date: dari,
        end_date: sampai,
      },
      {
        cacheKey: `v2:press-release:list:p${halaman}:v${volcode ?? ""}:q${(cari ?? "").toLowerCase()}:d${dari ?? ""}:s${sampai ?? ""}`,
        ttlMs: 30 * MINUTE,
        staleThresholdMs: 1 * HOUR,
        tautanSumber: "https://magma.esdm.go.id/v1/press-release",
      },
    );

    const pag = normalizePagA<Record<string, unknown>>(res.payload, halaman);
    const item = pag.items.map((row) =>
      normalizePressReleaseRingkas(row, service.appConfig.magmaImageHosts),
    );

    const response: Respons<DaftarBerhalaman<LaporanKhususRingkas>> = {
      data: { item, halaman: pag.page, totalHalaman: pag.totalPages },
      meta: res.meta,
    };
    return reply.status(200).send(response);
  });

  // 5b. GET /api/laporan-khusus/:route (cache >= 30 menit — Quirk #11!)
  app.get("/api/laporan-khusus/:route", async (req, reply) => {
    const parsed = routeSlugSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Slug laporan khusus tidak valid.");
    }

    const res = await service.clientInstance.fetchAuthJson<Record<string, unknown>>(
      `/api/v2/press-release/${encodeURIComponent(parsed.data.route)}`,
      {},
      {
        cacheKey: `v2:press-release:detail:${parsed.data.route}`,
        ttlMs: 30 * MINUTE, // RISET T4: press-release/:route menaikkan hit MAGMA
        staleThresholdMs: 6 * HOUR,
        tautanSumber: `https://magma.esdm.go.id/v1/press-release/${encodeURIComponent(parsed.data.route)}`,
      },
    );

    const inner = (res.payload.data ?? res.payload) as Record<string, unknown>;
    if (!inner || !inner.route) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Laporan khusus tidak ditemukan.");
    }

    const detail = normalizePressReleaseDetail(inner, service.appConfig.magmaImageHosts);
    const response: Respons<LaporanKhususDetail> = {
      data: detail,
      meta: buildMeta({
        diperbaruiSumber: res.meta.diperbaruiSumber,
        diambil: res.meta.diambil,
        basi: res.meta.basi,
        tautanSumber: detail.tautanSumber ?? res.meta.tautanSumber,
      }),
    };
    return reply.status(200).send(response);
  });

  // 6. GET /api/statistik?periode=7
  app.get("/api/statistik", async (req, reply) => {
    const parsed = statistikQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter periode harus bilangan bulat 1 sampai 365 hari.",
      );
    }

    const periode = parsed.data.periode;
    const res = await service.clientInstance.fetchAuthJson<Record<string, unknown>>(
      "/api/v2/geohazard-dashboard/statistics",
      { period: periode },
      {
        cacheKey: `v2:dashboard:statistics:${periode}`,
        ttlMs: 1 * HOUR,
        staleThresholdMs: 6 * HOUR,
        tautanSumber: "https://magma.esdm.go.id",
      },
    );

    const inner = (res.payload.data ?? res.payload) as Record<string, unknown>;
    const data: StatistikData = {
      periodeHari: periode,
      var: Number(inner.var ?? 0) || 0,
      ven: Number(inner.ven ?? 0) || 0,
      vona: Number(inner.vona ?? 0) || 0,
    };

    const response: Respons<StatistikData> = { data, meta: res.meta };
    return reply.status(200).send(response);
  });

  // 7. GET /api/gunung-api/:kode/mawar-abu (distribusi historis VONA 1 tahun, cache 24 jam)
  app.get("/api/gunung-api/:kode/mawar-abu", async (req, reply) => {
    const parsed = kodeParamSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new AppError(400, "MASUKAN_TIDAK_SAH", "Kode gunung api tidak valid.");
    }

    const kode = parsed.data.kode.toUpperCase();
    const { entries, meta: masterMeta } = await service.getVolcanoMaster();
    const master = entries.find((e) => e.ringkas.kode === kode);
    if (!master) {
      throw new AppError(404, "TIDAK_DITEMUKAN", `Gunung api ${kode} tidak ditemukan.`);
    }

    const endDate = new Date();
    const startDate = new Date(endDate.getTime() - 365 * 24 * HOUR);
    const startStr = formatUtcDate(startDate);
    const endStr = formatUtcDate(endDate);

    // Jangan kirim end_date=today karena MAGMA memvalidasi end_date < today (422)
    let res;
    try {
      res = await service.clientInstance.fetchAuthJson<unknown>(
        "/api/v2/volcano/vona/filter",
        { code: kode, start_date: startStr, page: 1 },
        {
          cacheKey: `v2:volcano:vona:mawar-abu:${kode}`,
          ttlMs: 24 * HOUR, // Cache 24 jam per gunung
          staleThresholdMs: 24 * HOUR,
          tautanSumber: "https://magma.esdm.go.id/v1/vona",
        },
      );
    } catch (err) {
      if (
        service.appConfig.archiveFallbackEnabled &&
        !(err instanceof AppError && err.statusCode === 404)
      ) {
        const emptyData: MawarAbuData = {
          kode,
          nama: master.ringkas.nama,
          periodeMulai: startStr,
          periodeSelesai: endStr,
          totalVona: 0,
          distribusiArah: [],
          distribusiWarna: [],
        };
        const response: Respons<MawarAbuData> = {
          data: emptyData,
          meta: { ...masterMeta, basi: true, tautanSumber: "https://magma.esdm.go.id/v1/vona" },
        };
        return reply.status(200).send(response);
      }
      throw err;
    }

    const pag1 = normalizePagA<Record<string, unknown>>(res.payload, 1);
    const allVonaItems: Array<Record<string, unknown>> = [];
    const seenVona = new Set<string>();
    const appendUniqueVonas = (items: Array<Record<string, unknown>>): void => {
      for (const item of items) {
        const key = String(item.uuid ?? item.noticenumber ?? "").trim();
        if (key) {
          if (seenVona.has(key)) continue;
          seenVona.add(key);
        }
        allVonaItems.push(item);
      }
    };
    appendUniqueVonas(pag1.items);

    let totalPages = pag1.totalPages;
    let prevFromCache = res.fromCache;
    let anyBasi = res.meta.basi;

    if (pag1.items.length > 0 && totalPages > 1) {
      for (let p = 2; p <= MAWAR_ABU_MAX_PAGES && p <= totalPages; p++) {
        if (!prevFromCache && service.appConfig.magmaMode !== "mock") {
          await sleepMs(MAWAR_ABU_PAGE_DELAY_MS);
        }
        const pageRes = await service.clientInstance
          .fetchAuthJson<unknown>(
            "/api/v2/volcano/vona/filter",
            { code: kode, start_date: startStr, page: p },
            {
              cacheKey: `v2:volcano:vona:mawar-abu:${kode}:p${p}`,
              ttlMs: 24 * HOUR, // Cache 24 jam per halaman
              staleThresholdMs: 24 * HOUR,
              tautanSumber: "https://magma.esdm.go.id/v1/vona",
            },
          )
          .catch(() => null);
        if (!pageRes) break;
        prevFromCache = pageRes.fromCache;
        if (pageRes.meta.basi) anyBasi = true;
        const pagePag = normalizePagA<Record<string, unknown>>(pageRes.payload, p);
        if (pagePag.totalPages > 0) {
          totalPages = pagePag.totalPages;
        }
        if (pagePag.items.length === 0) break;
        appendUniqueVonas(pagePag.items);
      }
    }

    const { distribusiArah, distribusiWarna } = aggregateMawarAbuFromVona(allVonaItems);

    const data: MawarAbuData = {
      kode,
      nama: master.ringkas.nama,
      periodeMulai: startStr,
      periodeSelesai: endStr,
      totalVona: allVonaItems.length,
      distribusiArah,
      distribusiWarna,
    };

    const response: Respons<MawarAbuData> = {
      data,
      meta: { ...res.meta, basi: anyBasi },
    };
    return reply.status(200).send(response);
  });

  // 8. GET /api/kesehatan (Healthcheck Coolify & CI — tanpa bocor rahasia)
  app.get("/api/kesehatan", async (_req, reply) => {
    const data: KesehatanData = {
      status: "ok",
      mode: service.appConfig.magmaMode,
      dbDriver: service.repository.driverName,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      waktu: toWibIso(),
      arsipFallbackAktif: service.appConfig.archiveFallbackEnabled,
      sumberTerganggu: service.clientInstance.isUpstreamDegraded(),
    };
    return reply.header("Cache-Control", "no-store").status(200).send(data);
  });
}
