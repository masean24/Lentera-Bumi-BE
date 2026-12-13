import type { AppConfig } from "../config.js";
import type { StorageRepository } from "../db/repository.js";
import { isAllowedMagmaImageHostSync } from "../security/ssrf.js";
import {
  AppError,
  type GunungApiDetail,
  type HasilCekTitik,
  type KameraPengamatan,
  type Meta,
  type TanggapanGerakanTanah,
  type Titik,
  type Wilayah,
} from "../types.js";
import type { FetchLike, MagmaClient, MagmaLogger } from "./client.js";
import {
  type GroundMovementListMeta,
  type VolcanoMasterEntry,
  buildGunungApiDetail,
  buildMeta,
  mergeVolcanoListAndStatusDate,
  normalizeCekLokasiTitik,
  normalizeGerakanTanahDetail,
  normalizeGerakanTanahListItem,
  normalizeKamera,
  normalizePagA,
  normalizePagC,
  normalizeRegionToken,
  normalizeVarItem,
  toPublicMagmaWebUrl,
  toWibIso,
} from "./normalizers.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export interface ResolvedDistrict {
  idKecamatan: string;
  kecamatan: string;
  idKabupaten: string;
  kabupaten: string;
  idProvinsi: string;
  provinsi: string;
}

export class MagmaService {
  private readonly config: AppConfig;
  private readonly client: MagmaClient;
  private readonly repo: StorageRepository;
  private readonly logger: MagmaLogger;
  private readonly headFetchImpl: FetchLike;

  // Indeks terbalik wilayah, metadata gerakan tanah, & cache eksistensi foto (10 menit)
  private readonly districtIndex = new Map<string, ResolvedDistrict>();
  private readonly cityNameToId = new Map<string, string>();
  private readonly gmMetaMap = new Map<string, GroundMovementListMeta>();
  private readonly imageExistsCache = new Map<string, { exists: boolean; expiresAt: number }>();

  constructor(params: {
    config: AppConfig;
    client: MagmaClient;
    repo: StorageRepository;
    logger: MagmaLogger;
    headFetchImpl?: FetchLike;
  }) {
    this.config = params.config;
    this.client = params.client;
    this.repo = params.repo;
    this.logger = params.logger;
    this.headFetchImpl = params.headFetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  /**
   * Mengecek apakah URL gambar resmi MAGMA benar-benar ada (tidak 404/410, bukan HTML soft-404,
   * bukan berkas kosong) dengan HEAD ter-cache 10 menit tanpa Bearer token agar FE tidak menerima foto rusak.
   */
  public async verifyImageExists(rawUrl: string | null | undefined): Promise<boolean> {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    const trimmed = rawUrl.trim();
    if (!isAllowedMagmaImageHostSync(trimmed, this.config.magmaImageHosts)) {
      return false;
    }
    if (this.config.magmaMode === "mock") {
      return true;
    }

    const now = Date.now();
    const cached = this.imageExistsCache.get(trimmed);
    if (cached && cached.expiresAt > now) {
      return cached.exists;
    }

    try {
      const res = await this.headFetchImpl(trimmed, {
        method: "HEAD",
        redirect: "error",
        signal: AbortSignal.timeout(2_500),
      });
      const rawMime = (res.headers.get("content-type") ?? "")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      const contentLen = (res.headers.get("content-length") ?? "").trim();
      const isAllowedRaster =
        rawMime === "" ||
        rawMime === "image/jpeg" ||
        rawMime === "image/png" ||
        rawMime === "image/webp" ||
        rawMime === "image/gif";
      const exists =
        res.status === 405
          ? true
          : res.ok && isAllowedRaster && contentLen !== "0";

      if (this.imageExistsCache.size >= 500) {
        const oldest = this.imageExistsCache.keys().next().value;
        if (oldest) this.imageExistsCache.delete(oldest);
      }
      this.imageExistsCache.set(trimmed, { exists, expiresAt: now + 10 * MINUTE });
      return exists;
    } catch {
      // Pada gangguan jaringan sementara, jangan falsely menyembunyikan foto
      return true;
    }
  }

  public get clientInstance(): MagmaClient {
    return this.client;
  }

  public get repository(): StorageRepository {
    return this.repo;
  }

  public get appConfig(): AppConfig {
    return this.config;
  }

  /**
   * Menggabungkan volcano/list (24 jam) + 1 snapshot status-date (3 menit) — Quirk #12 & #13.
   */
  public async getVolcanoMaster(): Promise<{
    entries: VolcanoMasterEntry[];
    meta: Meta;
  }> {
    const [listRes, statusRes] = await Promise.all([
      this.client.fetchAuthJson<unknown>(
        "/api/v2/volcano/list",
        {},
        {
          cacheKey: "v2:volcano:list",
          ttlMs: 24 * HOUR,
          staleThresholdMs: 24 * HOUR,
          tautanSumber: "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
        },
      ),
      this.client.fetchAuthJson<unknown>(
        "/api/v2/volcano/list/status-date",
        {},
        {
          cacheKey: "v2:volcano:status-date",
          ttlMs: 3 * MINUTE, // Quirk #12: 1 snapshot 3 menit konsisten di seluruh endpoint
          staleThresholdMs: 15 * MINUTE, // KONTRAK §5: level gunung api basi > 15 menit
          tautanSumber: "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
        },
      ),
    ]);

    const entries = mergeVolcanoListAndStatusDate(
      listRes.payload,
      statusRes.payload,
      (unmatchedName) => {
        this.logger.warn(
          { namaGunung: unmatchedName },
          "Nama gunung di status-date tidak cocok dengan volcano/list; dikirim dengan kode=null",
        );
      },
    );

    const statusObj = (statusRes.payload ?? {}) as Record<string, unknown>;
    const tautan = toPublicMagmaWebUrl(
      statusObj.url,
      "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
    );

    return {
      entries,
      meta: buildMeta({
        diperbaruiSumber: statusRes.meta.diperbaruiSumber,
        diambil: statusRes.meta.diambil,
        basi: statusRes.meta.basi || listRes.meta.basi,
        tautanSumber: tautan,
      }),
    };
  }

  /**
   * Bulk VAR semua gunung (Quirk #15 / RISET T7: hemat kuota).
   */
  public async getAllLatestVars(): Promise<{
    byCode: Map<string, Record<string, unknown>>;
    meta: Meta;
  }> {
    const res = await this.client.fetchAuthJson<unknown>(
      "/api/v2/volcano/var",
      {},
      {
        cacheKey: "v2:volcano:var:all",
        ttlMs: 15 * MINUTE,
        staleThresholdMs: 1 * HOUR,
        tautanSumber: "https://magma.esdm.go.id/v1/gunung-api/laporan",
      },
    );

    const arr = Array.isArray(res.payload)
      ? (res.payload as Array<Record<string, unknown>>)
      : Array.isArray((res.payload as Record<string, unknown>)?.data)
        ? ((res.payload as Record<string, unknown>).data as Array<Record<string, unknown>>)
        : [];

    const byCode = new Map<string, Record<string, unknown>>();
    for (const item of arr) {
      const ga = (item.gunung_api ?? {}) as Record<string, unknown>;
      const code = String(ga.code ?? "").trim().toUpperCase();
      if (code) byCode.set(code, item);
    }

    return { byCode, meta: res.meta };
  }

  public async getLatestVarForVolcano(
    kode: string,
  ): Promise<{ rawVar: Record<string, unknown> | null; meta: Meta }> {
    const upper = kode.toUpperCase();
    try {
      const bulk = await this.getAllLatestVars();
      const found = bulk.byCode.get(upper);
      if (found) {
        return { rawVar: found, meta: bulk.meta };
      }
    } catch {
      // fallback ke endpoint per gunung
    }

    const single = await this.client.fetchAuthJson<unknown>(
      `/api/v2/volcano/var/${encodeURIComponent(upper)}`,
      { page: 1 },
      {
        cacheKey: `v2:volcano:var:${upper}:p1`,
        ttlMs: 15 * MINUTE,
        staleThresholdMs: 1 * HOUR,
        tautanSumber: `https://magma.esdm.go.id/v1/gunung-api/laporan/${upper}`,
      },
    );
    const pag = normalizePagA<Record<string, unknown>>(single.payload, 1);
    return { rawVar: pag.items[0] ?? null, meta: single.meta };
  }

  public async getVolcanoCameras(kode: string): Promise<{
    kamera: KameraPengamatan[];
    meta: Meta;
  }> {
    const upper = kode.toUpperCase();
    const res = await this.client.fetchAuthJson<unknown>(
      "/api/v2/volcano/visual",
      { volcano_code: upper, page: 0, size: 20 },
      {
        cacheKey: `v2:volcano:visual:${upper}`,
        ttlMs: 3 * MINUTE, // KONTRAK §5: kamera visual maks 3 menit
        staleThresholdMs: 3 * MINUTE,
        tautanSumber: "https://magma.esdm.go.id",
      },
    );
    const pag = normalizePagC<Record<string, unknown>>(res.payload, 0);
    const kamera = pag.items
      .map((item) => normalizeKamera(item, this.config.magmaImageHosts))
      .filter((k): k is KameraPengamatan => k !== null);
    return { kamera, meta: res.meta };
  }

  public async getVolcanoDetail(kode: string): Promise<{
    detail: GunungApiDetail;
    meta: Meta;
  }> {
    const upper = kode.toUpperCase();
    const { entries, meta: masterMeta } = await this.getVolcanoMaster();
    const master = entries.find((e) => e.ringkas.kode === upper);
    if (!master) {
      throw new AppError(
        404,
        "TIDAK_DITEMUKAN",
        `Gunung api dengan kode ${upper} tidak ditemukan.`,
      );
    }

    const [varRes, venRes, vonaRes, heliRes, prRes, camRes] = await Promise.all([
      this.getLatestVarForVolcano(upper).catch(() => null),
      this.client
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/ven/filter",
          { code: upper, page: 1 },
          {
            cacheKey: `v2:volcano:ven:filter:${upper}:p1`,
            ttlMs: 5 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
      this.client
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/vona/filter",
          { code: upper, page: 1 },
          {
            cacheKey: `v2:volcano:vona:filter:${upper}:p1`,
            ttlMs: 5 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
      this.client
        .fetchAuthJson<unknown>(
          "/api/v2/volcano/helicorder",
          { volcano_code: upper, page: 0, size: 1 },
          {
            cacheKey: `v2:volcano:helicorder:${upper}:p0`,
            ttlMs: 3 * MINUTE, // KONTRAK §5: helicorder maks 3 menit
            staleThresholdMs: 3 * MINUTE,
          },
        )
        .catch(() => null),
      this.client
        .fetchAuthJson<unknown>(
          "/api/v2/press-release",
          { volcode: upper, page: 1, limit: 5 },
          {
            cacheKey: `v2:press-release:vol:${upper}:p1`,
            ttlMs: 30 * MINUTE,
            staleThresholdMs: 1 * HOUR,
          },
        )
        .catch(() => null),
      this.config.includeKameraInDetail
        ? this.getVolcanoCameras(upper).catch(() => null)
        : Promise.resolve(null),
    ]);

    const rawVen = venRes
      ? normalizePagA<Record<string, unknown>>(venRes.payload, 1).items[0] ?? null
      : null;
    const rawVona = vonaRes
      ? normalizePagA<Record<string, unknown>>(vonaRes.payload, 1).items[0] ?? null
      : null;

    let rawHelicorderUrl: string | null = null;
    if (heliRes) {
      const heliPag = normalizePagC<Record<string, unknown>>(heliRes.payload, 0);
      const firstHeli = heliPag.items[0];
      const preview = (firstHeli?.preview ?? null) as Record<string, unknown> | null;
      if (typeof preview?.url === "string" && preview.url.trim()) {
        rawHelicorderUrl = preview.url.trim();
      }
    }

    const rawPressReleases = prRes
      ? normalizePagA<Record<string, unknown>>(prRes.payload, 1).items
      : [];

    const detail = buildGunungApiDetail({
      master,
      rawVar: varRes?.rawVar ?? null,
      rawVen,
      rawVona,
      rawPressReleases,
      rawHelicorderUrl,
      kamera: camRes?.kamera,
      includeKameraInDetail: this.config.includeKameraInDetail,
      allowedImageHosts: this.config.magmaImageHosts,
    });

    // Catatan FE #3: verifikasi foto pengamatan tidak 404 di sumber MAGMA (cache HEAD 10 menit)
    if (detail.laporanTerakhir.foto) {
      const lapObj = (varRes?.rawVar?.laporan_terakhir ?? varRes?.rawVar ?? {}) as Record<string, unknown>;
      const visObj = (lapObj.visual ?? {}) as Record<string, unknown>;
      const rawPhoto = typeof visObj.foto === "string" ? visObj.foto : null;
      if (rawPhoto && !(await this.verifyImageExists(rawPhoto))) {
        detail.laporanTerakhir.foto = null;
      }
    }

    const shareObj = (varRes?.rawVar?.share ?? null) as Record<string, unknown> | null;
    const tautan = toPublicMagmaWebUrl(
      shareObj?.url ?? master.url,
      "https://magma.esdm.go.id/v1/gunung-api/laporan",
    );

    return {
      detail,
      meta: buildMeta({
        diperbaruiSumber: varRes?.meta.diperbaruiSumber ?? masterMeta.diperbaruiSumber,
        diambil: masterMeta.diambil,
        basi: masterMeta.basi || Boolean(varRes?.meta.basi),
        tautanSumber: tautan,
      }),
    };
  }

  // ============================================================================
  // Wilayah & Reverse District Index
  // ============================================================================

  public async getProvinces(): Promise<{ items: Wilayah[]; meta: Meta }> {
    const res = await this.client.fetchAuthJson<unknown>(
      "/api/v2/area/provinces",
      {},
      {
        cacheKey: "v2:area:provinces",
        ttlMs: 24 * HOUR,
        staleThresholdMs: null, // Wilayah tidak pernah basi (KONTRAK §5)
        tautanSumber: "https://magma.esdm.go.id",
      },
    );
    const items = this.extractAreaList(res.payload);
    return { items, meta: { ...res.meta, basi: false } };
  }

  public async getCities(provinceId: string): Promise<{ items: Wilayah[]; meta: Meta }> {
    const res = await this.client.fetchAuthJson<unknown>(
      `/api/v2/area/provinces/${encodeURIComponent(provinceId)}/cities`,
      {},
      {
        cacheKey: `v2:area:cities:${provinceId}`,
        ttlMs: 24 * HOUR,
        staleThresholdMs: null,
        tautanSumber: "https://magma.esdm.go.id",
      },
    );
    const items = this.extractAreaList(res.payload);
    for (const c of items) {
      this.cityNameToId.set(normalizeRegionToken(c.nama), c.id);
    }
    return { items, meta: { ...res.meta, basi: false } };
  }

  public async getDistricts(cityId: string): Promise<{ items: Wilayah[]; meta: Meta }> {
    const res = await this.client.fetchAuthJson<unknown>(
      `/api/v2/area/cities/${encodeURIComponent(cityId)}/districts`,
      {},
      {
        cacheKey: `v2:area:districts:${cityId}`,
        ttlMs: 24 * HOUR,
        staleThresholdMs: null,
        tautanSumber: "https://magma.esdm.go.id",
      },
    );
    const items = this.extractAreaList(res.payload);
    return { items, meta: { ...res.meta, basi: false } };
  }

  public async resolveDistrictById(idKecamatan: string): Promise<ResolvedDistrict> {
    const cached = this.districtIndex.get(idKecamatan);
    if (cached) return cached;

    // Turunkan prefix provinsi (2 digit) & kabupaten (4 digit) sesuai kode Kemendagri/BPS MAGMA
    const provId = idKecamatan.slice(0, 2);
    const cityId = idKecamatan.slice(0, 4);

    if (/^\d{2}$/.test(provId) && /^\d{4}$/.test(cityId)) {
      const [provs, cities, dists] = await Promise.all([
        this.getProvinces(),
        this.getCities(provId),
        this.getDistricts(cityId),
      ]);

      const prov = provs.items.find((p) => p.id === provId);
      const city = cities.items.find((c) => c.id === cityId);
      const dist = dists.items.find((d) => d.id === idKecamatan);

      if (prov && city && dist) {
        const resolved: ResolvedDistrict = {
          idKecamatan: dist.id,
          kecamatan: dist.nama,
          idKabupaten: city.id,
          kabupaten: city.nama,
          idProvinsi: prov.id,
          provinsi: prov.nama,
        };
        this.districtIndex.set(dist.id, resolved);
        return resolved;
      }
    }

    throw new AppError(
      404,
      "TIDAK_DITEMUKAN",
      `Kecamatan dengan ID ${idKecamatan} tidak ditemukan.`,
    );
  }

  public lookupCityIdByName(name: string): string | null {
    return this.cityNameToId.get(normalizeRegionToken(name)) ?? null;
  }

  private extractAreaList(raw: unknown): Wilayah[] {
    const arr = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as Record<string, unknown>)?.data)
        ? ((raw as Record<string, unknown>).data as unknown[])
        : [];

    return arr
      .map((item) => {
        const obj = (item ?? {}) as Record<string, unknown>;
        return {
          id: String(obj.id ?? "").trim(),
          nama: String(obj.name ?? obj.nama ?? "").trim(),
        };
      })
      .filter((w) => w.id.length > 0 && w.nama.length > 0);
  }

  // ============================================================================
  // Cek Lokasi Titik (Tanpa Cache & Tanpa Log Koordinat)
  // ============================================================================

  public async checkLocationPoint(titik: Titik): Promise<{
    hasil: HasilCekTitik;
    meta: Meta;
  }> {
    const [locRes, masterRes] = await Promise.all([
      this.client.fetchMyLocationLive(titik),
      this.getVolcanoMaster(),
    ]);

    // Jika berada dalam KRB gunung api, ambil rekomendasiHtml dari VAR terbaru gunung tersebut
    const d = (locRes.payload.data ?? locRes.payload) as Record<string, unknown>;
    const rawVolcano = (d.volcano ?? null) as Record<string, unknown> | null;
    let rekomendasiHtmlForKrb: string | null = null;

    if (rawVolcano && [1, 2, 3].includes(Number(rawVolcano.indga))) {
      const prelim = normalizeCekLokasiTitik({
        titik,
        rawMyLocation: locRes.payload,
        volcanoes: masterRes.entries,
        rekomendasiHtmlForKrb: null,
      });
      const krbCode = prelim.krb?.gunung?.kode;
      if (krbCode) {
        const masterEntry = masterRes.entries.find((e) => e.ringkas.kode === krbCode);
        const varRes = await this.getLatestVarForVolcano(krbCode).catch(() => null);
        if (varRes?.rawVar) {
          const lap = normalizeVarItem(
            varRes.rawVar,
            masterEntry?.zona ?? "WIB",
            this.config.magmaImageHosts,
          );
          rekomendasiHtmlForKrb = lap.rekomendasiHtml || null;
        }
      }
    }

    const hasil = normalizeCekLokasiTitik({
      titik,
      rawMyLocation: locRes.payload,
      volcanoes: masterRes.entries,
      rekomendasiHtmlForKrb,
    });

    return {
      hasil,
      meta: buildMeta({
        diperbaruiSumber: masterRes.meta.diperbaruiSumber ?? locRes.meta.diperbaruiSumber,
        diambil: toWibIso(),
        basi: masterRes.meta.basi,
        tautanSumber: "https://magma.esdm.go.id",
      }),
    };
  }

  // ============================================================================
  // Cache Metadata Gerakan Tanah untuk Quirk #4 (ground-movement/:id)
  // ============================================================================

  public rememberGroundMovementItems(items: TanggapanGerakanTanah[]): void {
    for (const item of items) {
      if (!item.id) continue;
      if (!this.gmMetaMap.has(item.id) && this.gmMetaMap.size >= 1_000) {
        const oldest = this.gmMetaMap.keys().next().value;
        if (oldest) this.gmMetaMap.delete(oldest);
      }
      const prev = this.gmMetaMap.get(item.id);
      this.gmMetaMap.set(item.id, {
        titik: item.titik,
        provinsi: item.provinsi,
        kabupaten: item.kabupaten,
        kecamatan: item.kecamatan,
        kelurahan: item.kelurahan,
        kerentanan: item.kerentanan ?? prev?.kerentanan ?? null,
        foto: item.foto,
      });
    }
  }

  /**
   * Melengkapi `kerentanan` item daftar gerakan tanah ketika potongan 300 karakter dari list MAGMA
   * terpotong sebelum subbagian resmi "Kerentanan Gerakan Tanah".
   * Memakai cache DB (`v2:gm:detail:<id>`, TTL 6 jam — >= 30 mnt per Quirk #11 & sesuai KONTRAK §5)
   * sehingga tiap laporan diambil paling banyak 1 kali per 6 jam dan langsung siap saat detail dibuka.
   */
  public async enrichGroundMovementKerentanan(
    items: TanggapanGerakanTanah[],
    options?: { allowUpstreamFetch?: boolean; maxUpstreamFetches?: number },
  ): Promise<TanggapanGerakanTanah[]> {
    const allowUpstream =
      Boolean(options?.allowUpstreamFetch) && this.config.magmaMode !== "mock";
    const maxFetches = Math.max(0, options?.maxUpstreamFetches ?? 15);
    const toFetch: TanggapanGerakanTanah[] = [];

    for (const item of items) {
      if (item.kerentanan || !item.id) continue;

      const mem = this.gmMetaMap.get(item.id);
      if (mem?.kerentanan) {
        item.kerentanan = mem.kerentanan;
        continue;
      }

      const cached = await this.repo.getCache(`v2:gm:detail:${item.id}`).catch(() => null);
      if (cached) {
        try {
          const parsed = JSON.parse(cached.payloadJson) as Record<string, unknown>;
          const det = normalizeGerakanTanahDetail(
            parsed,
            mem ?? null,
            this.config.magmaImageHosts,
          );
          if (det.kerentanan) {
            item.kerentanan = det.kerentanan;
            continue;
          }
        } catch {
          // Abaikan cache korup
        }
      }

      if (allowUpstream && toFetch.length < maxFetches) {
        toFetch.push(item);
      }
    }

    if (toFetch.length > 0) {
      const concurrency = 4;
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < toFetch.length) {
          const current = toFetch[cursor++]!;
          try {
            const detailRes = await this.client.fetchAuthJson<Record<string, unknown>>(
              `/api/v2/ground-movement/${encodeURIComponent(current.id)}`,
              {},
              {
                cacheKey: `v2:gm:detail:${current.id}`,
                ttlMs: 6 * HOUR,
                staleThresholdMs: 6 * HOUR,
                tautanSumber: "https://magma.esdm.go.id/v1/gerakan-tanah/tanggapan-kejadian",
              },
            );
            const det = normalizeGerakanTanahDetail(
              detailRes.payload,
              this.gmMetaMap.get(current.id) ?? null,
              this.config.magmaImageHosts,
            );
            if (det.kerentanan) {
              current.kerentanan = det.kerentanan;
            }
          } catch {
            // Jangan gagalkan daftar bila 1 detail lambat/gagal
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, toFetch.length) }, () => worker()),
      );
    }

    this.rememberGroundMovementItems(items);
    return items;
  }

  public async getGroundMovementListMeta(id: string): Promise<GroundMovementListMeta | null> {
    const existing = this.gmMetaMap.get(id);
    if (existing) return existing;

    // Muat halaman 1 daftar gerakan tanah dari cache untuk melengkapi koordinat & wilayah
    try {
      const listRes = await this.client.fetchAuthJson<unknown>(
        "/api/v2/ground-movement",
        { page: 1 },
        {
          cacheKey: "v2:ground-movement:list:p1",
          ttlMs: 10 * MINUTE,
          staleThresholdMs: 6 * HOUR,
        },
      );
      const pag = normalizePagA<Record<string, unknown>>(listRes.payload, 1);
      const normalized = pag.items.map((row) =>
        normalizeGerakanTanahListItem(row, this.config.magmaImageHosts),
      );
      this.rememberGroundMovementItems(normalized);
      return this.gmMetaMap.get(id) ?? null;
    } catch {
      return null;
    }
  }
}
