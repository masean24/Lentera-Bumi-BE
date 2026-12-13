import type { AppConfig } from "../config.js";
import type { StorageRepository } from "../db/repository.js";
import { decryptSecret, encryptSecret } from "../security/crypto.js";
import { createRedactedErrorSummary, redactUrl } from "../security/redact.js";
import { AppError, type Meta, type Titik } from "../types.js";
import {
  MOCK_CAP_FEED_XML,
  MOCK_CAP_VEN_MER_XML,
  MOCK_CAP_VONA_XML,
  MOCK_CITIES,
  MOCK_DISTRICTS,
  MOCK_EARTHQUAKES,
  MOCK_GROUND_MOVEMENTS,
  MOCK_GROUND_MOVEMENT_DETAIL,
  MOCK_HELICORDER,
  MOCK_HOME_ESDM,
  MOCK_PRESS_RELEASES,
  MOCK_PROVINCES,
  MOCK_REKTEK,
  MOCK_STATISTICS,
  MOCK_STATUS_DATE,
  MOCK_VAR_ALL,
  MOCK_VAR_FILTER_MER,
  MOCK_VEN_ITEMS,
  MOCK_VISUAL,
  MOCK_VOLCANO_LIST,
  MOCK_VONA_ITEMS,
  getMockMyLocation,
} from "./mockUpstream.js";
import { buildMeta, toWibIso } from "./normalizers.js";

const MAGMA_PROVIDER = "magma";
const MIN_UPSTREAM_INTERVAL_MS = 3_500; // Ketentuan Teknis 3.4: larangan polling < 3 detik
const LOGIN_COOLDOWN_MS = 60 * 60 * 1000; // Batas resmi: maks 1 login sukses / jam
const CIRCUIT_BREAKER_MS = 30 * 60 * 1000; // Tahan retry 30 menit pada 401/403 (<= 2/jam, jauh di bawah 10 gagal/jam)
const UPSTREAM_TIMEOUT_MS = 12_000;
const ARCHIVE_FALLBACK_ISO = "2026-12-13T18:00:00+07:00";

export interface CachedFetchResult<T> {
  payload: T;
  meta: Meta;
  fromCache: boolean;
}

export interface FetchPolicy {
  cacheKey: string;
  ttlMs: number;
  staleThresholdMs: number | null; // null = tidak pernah basi (Wilayah)
  tautanSumber?: string;
  extractSourceUpdatedAt?: (payload: unknown) => string | null;
}

export interface MagmaLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

interface QuotaState {
  utcDate: string;
  count: number;
}

/**
 * Antrean batas laju untuk GET /api/public/geohazard/my-location (maks 40 req/detik,
 * melindungi batas 60 req/detik per IP MAGMA — Quirk #15). Tidak menyimpan cache/koordinat.
 */
class SlidingWindowQueue {
  private readonly timestamps: number[] = [];
  private readonly maxPerSecond: number;
  private chain: Promise<void> = Promise.resolve();

  constructor(maxPerSecond = 40) {
    this.maxPerSecond = maxPerSecond;
  }

  public async run<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.chain;
    this.chain = new Promise<void>((r) => {
      release = r;
    });

    await prev;
    try {
      const now = Date.now();
      while (this.timestamps.length > 0 && now - this.timestamps[0]! >= 1000) {
        this.timestamps.shift();
      }
      if (this.timestamps.length >= this.maxPerSecond) {
        const waitMs = Math.max(25, 1000 - (now - this.timestamps[0]!));
        await new Promise((r) => setTimeout(r, waitMs));
      }
      this.timestamps.push(Date.now());
    } finally {
      release();
    }

    return task();
  }
}

export class MagmaClient {
  private readonly config: AppConfig;
  private readonly repo: StorageRepository;
  private readonly logger: MagmaLogger;
  private readonly fetchImpl: FetchLike;
  private readonly inFlight = new Map<string, Promise<CachedFetchResult<unknown>>>();
  private readonly lastUpstreamCallAt = new Map<string, number>();
  private readonly myLocationQueue = new SlidingWindowQueue(40);
  private rateLimitCooldownUntilMs = 0;
  private upstreamAuthDegradedUntilMs = 0;
  private envSeedTokenConsumed = false;

  public isUpstreamDegraded(): boolean {
    return Date.now() < this.upstreamAuthDegradedUntilMs;
  }

  constructor(params: {
    config: AppConfig;
    repo: StorageRepository;
    logger: MagmaLogger;
    fetchImpl?: FetchLike;
  }) {
    this.config = params.config;
    this.repo = params.repo;
    this.logger = params.logger;
    this.fetchImpl = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async getDailyAuthQuotaCount(): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    const state = await this.repo.getWorkerState<QuotaState>("quota:magma_v2_daily");
    if (!state || state.utcDate !== today) return 0;
    return state.count;
  }

  private async incrementDailyAuthQuota(): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    const current = await this.repo.getWorkerState<QuotaState>("quota:magma_v2_daily");
    const nextCount = current && current.utcDate === today ? current.count + 1 : 1;
    await this.repo.setWorkerState<QuotaState>("quota:magma_v2_daily", {
      utcDate: today,
      count: nextCount,
    });
    if (nextCount === 4000) {
      this.logger.warn(
        { count: nextCount },
        "Pemakaian kuota harian /api/v2 mencapai 4.000/5.000 — auto-slowdown worker aktif",
      );
    }
    return nextCount;
  }

  private isStale(fetchedAtIso: string, staleThresholdMs: number | null, forcedStale: boolean): boolean {
    if (staleThresholdMs === null) return false;
    if (forcedStale) return true;
    const fetchedMs = Date.parse(fetchedAtIso);
    if (Number.isNaN(fetchedMs)) return true;
    return Date.now() - fetchedMs > staleThresholdMs;
  }

  private parseRetryAfterSeconds(header: string | null): number {
    if (!header) return 60;
    const asNum = Number(header.trim());
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.min(3600, Math.ceil(asNum));
    }
    const asDate = Date.parse(header);
    if (!Number.isNaN(asDate)) {
      return Math.min(3600, Math.max(5, Math.ceil((asDate - Date.now()) / 1000)));
    }
    return 60;
  }

  /**
   * Mengambil Bearer token aktif dari cache DB (AES-256-GCM) atau login 1x/jam melalui atomic lock.
   */
  public async getValidBearerToken(forceRefresh = false): Promise<string> {
    // 1. Cek token tersimpan di DB dulu tanpa lock (jalur cepat)
    if (forceRefresh) {
      // Token sebelumnya (termasuk seed MAGMA_BEARER_TOKEN) ditolak 401; jangan seed ulang token env lama
      this.envSeedTokenConsumed = true;
    } else {
      const existing = await this.repo.getAuthToken(MAGMA_PROVIDER);
      if (existing?.encryptedToken) {
        const expMs = existing.tokenExpiresAt ? Date.parse(existing.tokenExpiresAt) : Infinity;
        if (expMs > Date.now() + 60_000) {
          const decrypted = decryptSecret(
            existing.encryptedToken,
            this.config.tokenEncryptionKey,
          );
          if (decrypted) return decrypted;
        }
      }
      // Fallback opsional: seed token dari MAGMA_BEARER_TOKEN HANYA saat DB belum punya token
      // dan tanpa mengisi last_login_at agar jika token env kedaluwarsa, auto-login tidak tertahan cooldown 1 jam.
      if (!existing?.encryptedToken && this.config.magmaBearerToken && !this.envSeedTokenConsumed) {
        this.envSeedTokenConsumed = true;
        const enc = encryptSecret(
          this.config.magmaBearerToken,
          this.config.tokenEncryptionKey,
        );
        await this.repo.saveAuthTokenSuccess(
          MAGMA_PROVIDER,
          enc,
          new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
          null,
        );
        return this.config.magmaBearerToken;
      }
    }

    // 2. Perlu login -> proteksi atomic transaction lock (kompatibel Supavisor Pooler)
    return this.repo.withLoginLock(MAGMA_PROVIDER, 30_000, async (record) => {
      const now = Date.now();

      // Double-check setelah memperoleh lock (mungkin proses lain baru selesai login!)
      if (!forceRefresh && record.encryptedToken) {
        const expMs = record.tokenExpiresAt ? Date.parse(record.tokenExpiresAt) : Infinity;
        if (expMs > now + 60_000) {
          const decrypted = decryptSecret(
            record.encryptedToken,
            this.config.tokenEncryptionKey,
          );
          if (decrypted) return decrypted;
        }
      }

      // Cek circuit breaker (401/403/429 sebelumnya)
      if (record.circuitOpenUntil) {
        const openUntilMs = Date.parse(record.circuitOpenUntil);
        if (!Number.isNaN(openUntilMs) && openUntilMs > now) {
          this.upstreamAuthDegradedUntilMs = Math.max(
            this.upstreamAuthDegradedUntilMs,
            openUntilMs,
          );
          throw new AppError(
            503,
            "SUMBER_TIDAK_TERSEDIA",
            "Koneksi autentikasi ke sumber MAGMA sedang ditunda sementara.",
          );
        }
      }

      // Enforce batas keras MAGMA: maksimal 1 login sukses / jam
      if (record.lastLoginAt) {
        const lastLoginMs = Date.parse(record.lastLoginAt);
        if (!Number.isNaN(lastLoginMs) && now - lastLoginMs < LOGIN_COOLDOWN_MS) {
          // Jika masih ada token yang bisa didekripsi, pakai ulang
          if (record.encryptedToken) {
            const decrypted = decryptSecret(
              record.encryptedToken,
              this.config.tokenEncryptionKey,
            );
            if (decrypted && !forceRefresh) return decrypted;
          }
          throw new AppError(
            503,
            "SUMBER_TIDAK_TERSEDIA",
            "Batas autentikasi ke sumber MAGMA (1 kali per jam) sedang aktif.",
          );
        }
      }

      if (!this.config.magmaAppId || !this.config.magmaSecretKey) {
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Kredensial MAGMA belum dikonfigurasi pada server.",
        );
      }

      // Panggil POST /api/login/stakeholder (URL tidak pernah dicatat di log!)
      const loginUrl = new URL(`${this.config.magmaBaseUrl}/api/login/stakeholder`);
      loginUrl.searchParams.set("app_id", this.config.magmaAppId);
      loginUrl.searchParams.set("secret_key", this.config.magmaSecretKey);

      let res: Response;
      try {
        res = await this.fetchImpl(loginUrl.toString(), {
          method: "POST",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
      } catch (err) {
        this.logger.error(
          { err: createRedactedErrorSummary(err), endpoint: "/api/login/stakeholder" },
          "Gagal menghubungi endpoint login MAGMA",
        );
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Sumber data MAGMA sedang tidak dapat dijangkau.",
        );
      }

      if (res.status === 401 || res.status === 403) {
        const openUntilMs = now + CIRCUIT_BREAKER_MS;
        const openUntil = new Date(openUntilMs).toISOString();
        this.upstreamAuthDegradedUntilMs = Math.max(
          this.upstreamAuthDegradedUntilMs,
          openUntilMs,
        );
        await this.repo.recordAuthFailure(
          MAGMA_PROVIDER,
          openUntil,
          new Date(now).toISOString(),
        );
        this.logger.error(
          { status: res.status, endpoint: "/api/login/stakeholder" },
          "Autentikasi MAGMA ditolak; circuit-breaker diaktifkan 30 menit",
        );
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Layanan sumber data sedang mengalami kendala autentikasi.",
        );
      }

      if (res.status === 429) {
        const retrySec = this.parseRetryAfterSeconds(res.headers.get("retry-after"));
        const openUntilMs = now + retrySec * 1000;
        const openUntil = new Date(openUntilMs).toISOString();
        this.upstreamAuthDegradedUntilMs = Math.max(
          this.upstreamAuthDegradedUntilMs,
          openUntilMs,
        );
        await this.repo.recordAuthFailure(
          MAGMA_PROVIDER,
          openUntil,
          new Date(now).toISOString(),
        );
        this.logger.warn(
          { status: 429, retrySec, endpoint: "/api/login/stakeholder" },
          "Rate limit login MAGMA; menghormati Retry-After",
        );
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Sumber data MAGMA sedang membatasi permintaan sementara.",
        );
      }

      if (!res.ok) {
        this.logger.error(
          { status: res.status, endpoint: "/api/login/stakeholder" },
          "Respons tidak diharapkan dari endpoint login MAGMA",
        );
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Sumber data MAGMA sedang mengalami gangguan.",
        );
      }

      const body = (await res.json()) as Record<string, unknown>;
      const nested = (body.data ?? body) as Record<string, unknown>;
      const token = String(nested.token ?? "").trim();
      if (!token) {
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Respons autentikasi dari sumber MAGMA tidak lengkap.",
        );
      }

      // Hitung waktu kedaluwarsa token (expired_at / days_remaining)
      let expiresAtIso: string | null = null;
      const daysRem = Number(nested.days_remaining);
      if (typeof nested.expired_at === "string" && nested.expired_at.trim()) {
        const rawExp = nested.expired_at.trim();
        const isoCandidate = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawExp)
          ? rawExp
          : `${rawExp.replace(" ", "T")}Z`;
        const parsed = Date.parse(isoCandidate);
        if (!Number.isNaN(parsed)) {
          expiresAtIso = new Date(parsed).toISOString();
        }
      }
      if (!expiresAtIso && Number.isFinite(daysRem) && daysRem > 0) {
        expiresAtIso = new Date(now + daysRem * 24 * 3600 * 1000).toISOString();
      }
      if (!expiresAtIso) {
        expiresAtIso = new Date(now + 24 * 3600 * 1000).toISOString();
      }

      const encrypted = encryptSecret(token, this.config.tokenEncryptionKey);
      await this.repo.saveAuthTokenSuccess(
        MAGMA_PROVIDER,
        encrypted,
        expiresAtIso,
        new Date(now).toISOString(),
      );
      this.upstreamAuthDegradedUntilMs = 0;
      this.logger.info(
        { endpoint: "/api/login/stakeholder", expiresAt: expiresAtIso },
        "Login MAGMA berhasil dan token tersimpan terenkripsi (AES-256-GCM)",
      );
      return token;
    });
  }

  /**
   * Mengambil endpoint /api/v2/** (membutuhkan Bearer token) dengan cache DB,
   * single-flight coalescing, anti-polling >= 3,5 detik, dan stale fallback (meta.basi = true).
   */
  public async fetchAuthJson<T>(
    apiPath: string,
    query: Record<string, string | number | undefined>,
    policy: FetchPolicy,
  ): Promise<CachedFetchResult<T>> {
    return this.fetchWithCache<T>(
      policy,
      async () => {
        if (this.config.magmaMode === "mock" || this.config.magmaMode === "hybrid") {
          return this.resolveMockV2(apiPath, query) as T;
        }
        return this.performLiveAuthRequest<T>(apiPath, query);
      },
      () => {
        if (!this.config.archiveFallbackEnabled) return null;
        try {
          return this.resolveMockV2(apiPath, query) as T;
        } catch {
          return null;
        }
      },
    );
  }

  /**
   * Mengambil endpoint publik CAP XML (/api/public/cap/**, tanpa Bearer token, 0 kuota).
   */
  public async fetchPublicXml(
    apiPath: string,
    policy: FetchPolicy,
  ): Promise<CachedFetchResult<string>> {
    return this.fetchWithCache<string>(
      policy,
      async () => {
        if (this.config.magmaMode === "mock") {
          return this.resolveMockCapXml(apiPath);
        }
        const url = `${this.config.magmaBaseUrl}${apiPath}`;
        const res = await this.fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/xml, application/atom+xml, text/xml" },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw new AppError(
            res.status === 404 ? 404 : 503,
            res.status === 404 ? "TIDAK_DITEMUKAN" : "SUMBER_TIDAK_TERSEDIA",
            "Feed peringatan CAP MAGMA tidak tersedia.",
          );
        }
        return res.text();
      },
      () => {
        if (!this.config.archiveFallbackEnabled) return null;
        try {
          return this.resolveMockCapXml(apiPath);
        } catch {
          return null;
        }
      },
    );
  }

  /**
   * GET /api/public/geohazard/my-location?lat=&lng=
   * PRD R4: DILARANG KERAS masuk cache, DB, ataupun log!
   * Quirk #15: antrean <= 40 req/detik menuju batas 60 req/detik per IP MAGMA.
   * Endpoint ini publik (tanpa API key); bila server publik PVMBG tetap tidak terjangkau
   * dan ARCHIVE_FALLBACK_ENABLED=true, kembalikan arsip contoh dengan meta.basi=true.
   */
  public async fetchMyLocationLive(titik: Titik): Promise<{
    payload: Record<string, unknown>;
    meta: Meta;
  }> {
    let usedArchiveFallback = false;
    const payload = await this.myLocationQueue.run(async () => {
      if (this.config.magmaMode === "mock") {
        return getMockMyLocation(titik.lat, titik.lng);
      }

      const url = new URL(`${this.config.magmaBaseUrl}/api/public/geohazard/my-location`);
      url.searchParams.set("lat", String(titik.lat));
      url.searchParams.set("lng", String(titik.lng));

      let res: Response;
      try {
        res = await this.fetchImpl(url.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
      } catch (err) {
        this.logger.error(
          { err: createRedactedErrorSummary(err), endpoint: "/api/public/geohazard/my-location" },
          "Gagal menghubungi layanan cek lokasi MAGMA",
        );
        if (this.config.archiveFallbackEnabled) {
          usedArchiveFallback = true;
          return getMockMyLocation(titik.lat, titik.lng);
        }
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Layanan cek lokasi MAGMA sedang tidak dapat dijangkau.",
        );
      }

      if (res.status === 429) {
        throw new AppError(
          429,
          "TERLALU_SERING",
          "Layanan cek lokasi sedang padat. Silakan coba lagi beberapa saat.",
          this.parseRetryAfterSeconds(res.headers.get("retry-after")),
        );
      }
      if (!res.ok) {
        if (this.config.archiveFallbackEnabled) {
          this.logger.warn(
            { status: res.status, endpoint: "/api/public/geohazard/my-location" },
            "Layanan my-location MAGMA gagal; menyajikan arsip contoh dengan meta.basi=true",
          );
          usedArchiveFallback = true;
          return getMockMyLocation(titik.lat, titik.lng);
        }
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Layanan cek lokasi MAGMA sedang mengalami gangguan.",
        );
      }
      return (await res.json()) as Record<string, unknown>;
    });

    const nowIso = toWibIso();
    return {
      payload,
      meta: buildMeta({
        diperbaruiSumber: usedArchiveFallback ? ARCHIVE_FALLBACK_ISO : nowIso,
        diambil: usedArchiveFallback ? ARCHIVE_FALLBACK_ISO : nowIso,
        basi: usedArchiveFallback,
        tautanSumber: "https://magma.esdm.go.id",
      }),
    };
  }

  private async fetchWithCache<T>(
    policy: FetchPolicy,
    fetcher: () => Promise<T>,
    archiveFallback?: () => T | null,
  ): Promise<CachedFetchResult<T>> {
    const now = Date.now();
    const cached = await this.repo.getCache(policy.cacheKey);

    if (cached) {
      const expiresMs = Date.parse(cached.expiresAt);
      if (!Number.isNaN(expiresMs) && expiresMs > now) {
        const parsed = JSON.parse(cached.payloadJson) as T;
        return {
          payload: parsed,
          meta: buildMeta({
            diperbaruiSumber: cached.sourceUpdatedAt,
            diambil: cached.fetchedAt,
            basi: this.isStale(cached.fetchedAt, policy.staleThresholdMs, false),
            tautanSumber: cached.tautanSumber ?? policy.tautanSumber ?? "https://magma.esdm.go.id",
          }),
          fromCache: true,
        };
      }
    }

    // Anti-polling < 3.5 detik per cacheKey bila cache masih tersedia
    const lastCall = this.lastUpstreamCallAt.get(policy.cacheKey) ?? 0;
    if (
      cached &&
      (now - lastCall < MIN_UPSTREAM_INTERVAL_MS || now < this.rateLimitCooldownUntilMs)
    ) {
      const parsed = JSON.parse(cached.payloadJson) as T;
      return {
        payload: parsed,
        meta: buildMeta({
          diperbaruiSumber: cached.sourceUpdatedAt,
          diambil: cached.fetchedAt,
          basi: true,
          tautanSumber: cached.tautanSumber ?? policy.tautanSumber ?? "https://magma.esdm.go.id",
        }),
        fromCache: true,
      };
    }

    // Single-flight coalescing
    const active = this.inFlight.get(policy.cacheKey);
    if (active) {
      return active as Promise<CachedFetchResult<T>>;
    }

    const work = (async (): Promise<CachedFetchResult<T>> => {
      if (this.lastUpstreamCallAt.size >= 2_000) {
        const cutoff = Date.now() - 60_000;
        for (const [k, ts] of this.lastUpstreamCallAt.entries()) {
          if (ts < cutoff) this.lastUpstreamCallAt.delete(k);
        }
        if (this.lastUpstreamCallAt.size >= 2_000) {
          const oldest = this.lastUpstreamCallAt.keys().next().value;
          if (oldest) this.lastUpstreamCallAt.delete(oldest);
        }
      }
      this.lastUpstreamCallAt.set(policy.cacheKey, Date.now());
      try {
        const fresh = await fetcher();
        const fetchedAt = toWibIso();
        const sourceUpdatedAt = policy.extractSourceUpdatedAt
          ? policy.extractSourceUpdatedAt(fresh)
          : fetchedAt;
        const expiresAt = new Date(Date.now() + policy.ttlMs).toISOString();
        const tautanSumber = policy.tautanSumber ?? "https://magma.esdm.go.id";

        await this.repo.setCache({
          cacheKey: policy.cacheKey,
          payloadJson: JSON.stringify(fresh),
          fetchedAt,
          sourceUpdatedAt,
          expiresAt,
          tautanSumber,
        });

        return {
          payload: fresh,
          meta: buildMeta({
            diperbaruiSumber: sourceUpdatedAt,
            diambil: fetchedAt,
            basi: false,
            tautanSumber,
          }),
          fromCache: false,
        };
      } catch (err) {
        // Jangan fallback ke cache untuk 404 resource tidak ditemukan
        if (err instanceof AppError && err.statusCode === 404) {
          throw err;
        }
        // Ketentuan Teknis 3.4 & 8.4: bila MAGMA gagal tetapi cache ada, balas HTTP 200 dengan meta.basi = true!
        if (cached) {
          this.logger.warn(
            { cacheKey: policy.cacheKey, err: createRedactedErrorSummary(err) },
            "Upstream MAGMA gagal; menyajikan data cache dengan meta.basi=true",
          );
          const parsed = JSON.parse(cached.payloadJson) as T;
          return {
            payload: parsed,
            meta: buildMeta({
              diperbaruiSumber: cached.sourceUpdatedAt,
              diambil: cached.fetchedAt,
              basi: policy.staleThresholdMs === null ? false : true,
              tautanSumber: cached.tautanSumber ?? policy.tautanSumber ?? "https://magma.esdm.go.id",
            }),
            fromCache: true,
          };
        }

        // Layer 3 (arahan panitia 13 Des 2026): bila cache DB belum ada & ARCHIVE_FALLBACK_ENABLED=true,
        // sajikan example/archive response dengan meta.basi=true (TIDAK disimpan ke DB cache agar pemulihan live instan).
        if (archiveFallback) {
          const fallbackPayload = archiveFallback();
          if (fallbackPayload !== null) {
            this.logger.warn(
              { cacheKey: policy.cacheKey, err: createRedactedErrorSummary(err) },
              "Upstream MAGMA gagal dan cache DB kosong; menyajikan arsip contoh dengan meta.basi=true",
            );
            return {
              payload: fallbackPayload,
              meta: buildMeta({
                diperbaruiSumber: ARCHIVE_FALLBACK_ISO,
                diambil: ARCHIVE_FALLBACK_ISO,
                basi: true,
                tautanSumber: policy.tautanSumber ?? "https://magma.esdm.go.id",
              }),
              fromCache: true,
            };
          }
        }

        if (err instanceof AppError) throw err;
        throw new AppError(
          503,
          "SUMBER_TIDAK_TERSEDIA",
          "Sumber data MAGMA sedang tidak tersedia dan belum ada data cadangan.",
        );
      } finally {
        this.inFlight.delete(policy.cacheKey);
      }
    })();

    this.inFlight.set(policy.cacheKey, work as Promise<CachedFetchResult<unknown>>);
    return work;
  }

  private async performLiveAuthRequest<T>(
    apiPath: string,
    query: Record<string, string | number | undefined>,
    retriedAfter401 = false,
  ): Promise<T> {
    if (Date.now() < this.rateLimitCooldownUntilMs) {
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Menghormati jeda batas permintaan MAGMA.",
      );
    }

    const token = await this.getValidBearerToken(retriedAfter401);
    const url = new URL(`${this.config.magmaBaseUrl}${apiPath}`);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }

    await this.incrementDailyAuthQuota();

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.error(
        { url: redactUrl(url.toString()), err: createRedactedErrorSummary(err) },
        "Gagal menghubungi endpoint MAGMA v2",
      );
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Sumber data MAGMA sedang tidak dapat dijangkau.",
      );
    }

    if (res.status === 401 && !retriedAfter401) {
      // Coba 1x refresh token (tetap tunduk pada cooldown 1 login/jam & circuit breaker)
      return this.performLiveAuthRequest<T>(apiPath, query, true);
    }

    if (res.status === 429) {
      const retrySec = this.parseRetryAfterSeconds(res.headers.get("retry-after"));
      this.rateLimitCooldownUntilMs = Date.now() + retrySec * 1000;
      this.logger.warn(
        { url: redactUrl(url.toString()), retrySec },
        "MAGMA membalas 429; menghentikan permintaan selama Retry-After",
      );
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Batas permintaan ke sumber data sedang aktif.",
        retrySec,
      );
    }

    if (res.status === 404) {
      throw new AppError(404, "TIDAK_DITEMUKAN", "Data tidak ditemukan pada sumber MAGMA.");
    }

    if (!res.ok) {
      this.logger.warn(
        { url: redactUrl(url.toString()), status: res.status },
        "Respons galat dari endpoint MAGMA v2",
      );
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Sumber data MAGMA sedang mengalami gangguan.",
      );
    }

    return (await res.json()) as T;
  }

  private resolveMockV2(
    apiPath: string,
    query: Record<string, string | number | undefined>,
  ): unknown {
    if (apiPath === "/api/v2/volcano/list") return MOCK_VOLCANO_LIST;
    if (apiPath === "/api/v2/volcano/list/status-date") return MOCK_STATUS_DATE;
    if (apiPath === "/api/v2/volcano/list/status") return MOCK_STATUS_DATE;
    if (apiPath === "/api/v2/volcano/var") return MOCK_VAR_ALL;

    if (apiPath === "/api/v2/volcano/var/filter") {
      const code = String(query.code ?? "").toUpperCase();
      if (code === "MER") return MOCK_VAR_FILTER_MER;
      const found = MOCK_VAR_ALL.filter((v) => v.gunung_api.code === code);
      return { current_page: 1, last_page: 1, per_page: 15, total: found.length, data: found };
    }

    const varByCode = apiPath.match(/^\/api\/v2\/volcano\/var\/([A-Z0-9]+)$/i);
    if (varByCode) {
      const code = varByCode[1]!.toUpperCase();
      const items =
        code === "MER"
          ? MOCK_VAR_FILTER_MER.data
          : MOCK_VAR_ALL.filter((v) => v.gunung_api.code === code);
      return {
        data: items,
        meta: { current_page: Number(query.page ?? 1), last_page: 1, total: items.length },
      };
    }

    if (apiPath === "/api/v2/volcano/ven") {
      return {
        data: MOCK_VEN_ITEMS,
        meta: { current_page: Number(query.page ?? 1), last_page: 1, total: MOCK_VEN_ITEMS.length },
      };
    }

    if (apiPath === "/api/v2/volcano/ven/filter") {
      const code = String(query.code ?? "").toUpperCase();
      const filtered = MOCK_VEN_ITEMS.filter((v) => v.code_ga === code);
      return {
        data: filtered,
        meta: { current_page: Number(query.page ?? 1), last_page: filtered.length > 0 ? 1 : 0, total: filtered.length },
      };
    }

    if (apiPath === "/api/v2/volcano/vona/filter") {
      const code = String(query.code ?? "").toUpperCase();
      const filtered = MOCK_VONA_ITEMS.filter((v) => v.code_id === code);
      return {
        data: filtered,
        meta: { current_page: Number(query.page ?? 1), last_page: filtered.length > 0 ? 1 : 0, total: filtered.length },
      };
    }

    if (apiPath === "/api/v2/volcano/helicorder") {
      const code = String(query.volcano_code ?? "").toUpperCase();
      return (
        MOCK_HELICORDER[code] ?? {
          success: true,
          data: { total: 0, offset: 0, limit: 1, data: [] },
        }
      );
    }

    if (apiPath === "/api/v2/volcano/visual") {
      const code = String(query.volcano_code ?? "").toUpperCase();
      return (
        MOCK_VISUAL[code] ?? {
          success: true,
          data: { total: 0, offset: 0, limit: 20, data: [] },
        }
      );
    }

    if (apiPath === "/api/v2/press-release") {
      const volcode = String(query.volcode ?? "").toUpperCase();
      const search = String(query.search ?? "").toLowerCase();
      const filtered = MOCK_PRESS_RELEASES.filter((p) => {
        if (volcode && p.volcano?.code !== volcode) return false;
        if (search && !p.title.toLowerCase().includes(search)) return false;
        return true;
      });
      return {
        data: filtered,
        meta: { current_page: Number(query.page ?? 1), last_page: filtered.length > 0 ? 1 : 0, total: filtered.length },
      };
    }

    const prDetail = apiPath.match(/^\/api\/v2\/press-release\/([^/]+)$/);
    if (prDetail) {
      const route = decodeURIComponent(prDetail[1]!);
      const found = MOCK_PRESS_RELEASES.find((p) => p.route === route);
      if (!found) {
        throw new AppError(404, "TIDAK_DITEMUKAN", "Laporan khusus tidak ditemukan.");
      }
      return { success: true, data: found };
    }

    if (apiPath === "/api/v2/earthquake-tsunami" || apiPath === "/api/v2/earthquake-tsunami/filter") {
      const search = String(query.search ?? "").toLowerCase();
      const filtered = MOCK_EARTHQUAKES.filter((e) =>
        search
          ? e.judul.toLowerCase().includes(search) ||
            e.lokasi.toLowerCase().includes(search) ||
            e.kota_terdekat.toLowerCase().includes(search)
          : true,
      );
      return {
        data: filtered,
        meta: { current_page: Number(query.page ?? 1), last_page: filtered.length > 0 ? 1 : 0, total: filtered.length },
      };
    }

    if (apiPath === "/api/v2/earthquake-tsunami/latest") {
      return { success: true, data: MOCK_EARTHQUAKES[0] };
    }

    const eqDetail = apiPath.match(/^\/api\/v2\/earthquake-tsunami\/([^/]+)$/);
    if (eqDetail) {
      const id = decodeURIComponent(eqDetail[1]!);
      const found = MOCK_EARTHQUAKES.find((e) => e.id === id);
      if (!found) {
        throw new AppError(404, "TIDAK_DITEMUKAN", "Kajian gempa tidak ditemukan.");
      }
      return { success: true, data: found };
    }

    if (apiPath === "/api/v2/ground-movement" || apiPath === "/api/v2/ground-movement/filter") {
      const search = String(query.search ?? "").toLowerCase();
      const cityId = String(query.city_id ?? "");
      const filtered = MOCK_GROUND_MOVEMENTS.filter((g) => {
        if (cityId && cityId !== "3404") return false;
        if (
          search &&
          !g.judul.toLowerCase().includes(search) &&
          !g.kabupaten_kota.toLowerCase().includes(search)
        ) {
          return false;
        }
        return true;
      });
      return {
        data: filtered,
        meta: { current_page: Number(query.page ?? 1), last_page: filtered.length > 0 ? 1 : 0, total: filtered.length },
      };
    }

    if (apiPath === "/api/v2/ground-movement/latest") {
      return MOCK_GROUND_MOVEMENT_DETAIL["99999999-9999-4999-8999-999999999999"];
    }

    const gmDetail = apiPath.match(/^\/api\/v2\/ground-movement\/([^/]+)$/);
    if (gmDetail) {
      const id = decodeURIComponent(gmDetail[1]!);
      const found = MOCK_GROUND_MOVEMENT_DETAIL[id];
      if (!found) {
        throw new AppError(404, "TIDAK_DITEMUKAN", "Tanggapan gerakan tanah tidak ditemukan.");
      }
      return found;
    }

    if (apiPath === "/api/v2/area/provinces") {
      return { success: true, data: MOCK_PROVINCES };
    }

    const citiesMatch = apiPath.match(/^\/api\/v2\/area\/provinces\/([^/]+)\/cities$/);
    if (citiesMatch) {
      const provId = decodeURIComponent(citiesMatch[1]!);
      return { success: true, data: MOCK_CITIES[provId] ?? [] };
    }

    const distMatch = apiPath.match(/^\/api\/v2\/area\/cities\/([^/]+)\/districts$/);
    if (distMatch) {
      const cityId = decodeURIComponent(distMatch[1]!);
      return { success: true, data: MOCK_DISTRICTS[cityId] ?? [] };
    }

    if (apiPath === "/api/v2/home/esdm") return MOCK_HOME_ESDM;
    if (apiPath === "/api/v2/geohazard-dashboard/rektek") return MOCK_REKTEK;
    if (apiPath === "/api/v2/geohazard-dashboard/statistics") return MOCK_STATISTICS;

    throw new AppError(404, "TIDAK_DITEMUKAN", "Endpoint mock tidak dikenal.");
  }

  private resolveMockCapXml(apiPath: string): string {
    if (apiPath === "/api/public/cap/feed") return MOCK_CAP_FEED_XML;
    if (apiPath.startsWith("/api/public/cap/vona/")) return MOCK_CAP_VONA_XML;
    if (apiPath.startsWith("/api/public/cap/ven/22222222-2222-4222-8222-222222222222")) {
      return MOCK_CAP_VEN_MER_XML;
    }
    throw new AppError(404, "TIDAK_DITEMUKAN", "Dokumen CAP tidak ditemukan.");
  }
}
