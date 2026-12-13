import helmet from "@fastify/helmet";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import type { AppConfig } from "./config.js";
import type { StorageRepository } from "./db/repository.js";
import { type FetchLike, MagmaClient } from "./magma/client.js";
import { MagmaService } from "./magma/service.js";
import { registerAreaRoutes } from "./routes/area.js";
import { registerBmkgRoutes } from "./routes/bmkg.js";
import { registerDaruratRoutes } from "./routes/darurat.js";
import { registerEvakuasiRoutes } from "./routes/evakuasi.js";
import { registerFeedRoutes } from "./routes/feed.js";
import { registerHazardRoutes } from "./routes/hazard.js";
import { registerLocationRoutes } from "./routes/location.js";
import { registerMediaRoutes } from "./routes/media.js";
import { registerPetaRoutes } from "./routes/peta.js";
import { registerPushRoutes } from "./routes/push.js";
import { registerV3Routes } from "./routes/v3.js";
import { registerVolcanoRoutes } from "./routes/volcano.js";
import { timingSafeEqualStr } from "./security/crypto.js";
import { IpRateLimiter, TrustedProxyMatcher } from "./security/rateLimit.js";
import {
  PINO_REDACT_PATHS,
  createRedactedErrorSummary,
  redactUrl,
} from "./security/redact.js";
import type { DnsLookupFn } from "./security/ssrf.js";
import { AppError, type RespGagal } from "./types.js";
import { PushWorker, type WebPushSender } from "./worker/pushWorker.js";

export interface BuildAppOptions {
  config: AppConfig;
  repo: StorageRepository;
  fetchImpl?: FetchLike;
  headFetchImpl?: FetchLike;
  mediaFetchImpl?: FetchLike;
  wmsFetchImpl?: FetchLike;
  evakuasiFetchImpl?: FetchLike;
  bmkgFetchImpl?: FetchLike;
  dnsLookup?: DnsLookupFn;
  sendPush?: WebPushSender;
  rateLimiter?: IpRateLimiter;
  rateLimitOverrides?: {
    generalPerMin?: number;
    locationPerMin?: number;
    pushPerMin?: number;
    mediaPerMin?: number;
  };
}

export interface BuiltApp {
  app: FastifyInstance;
  service: MagmaService;
  client: MagmaClient;
  worker: PushWorker;
  rateLimiter: IpRateLimiter;
}

function getBucketPolicy(
  urlPath: string,
  overrides?: BuildAppOptions["rateLimitOverrides"],
): { bucket: string; limit: number; windowMs: number } {
  if (urlPath === "/api/cek-lokasi") {
    return {
      bucket: "cek-lokasi",
      limit: overrides?.locationPerMin ?? 30,
      windowMs: 60_000,
    };
  }
  if (urlPath === "/api/evakuasi/titik-aman") {
    return {
      bucket: "evakuasi",
      limit: overrides?.locationPerMin ?? 20,
      windowMs: 60_000,
    };
  }
  if (urlPath.startsWith("/api/push/langganan")) {
    return {
      bucket: "push",
      limit: overrides?.pushPerMin ?? 20,
      windowMs: 60_000,
    };
  }
  if (urlPath === "/api/gambar") {
    return {
      bucket: "media",
      limit: overrides?.mediaPerMin ?? 60,
      windowMs: 60_000,
    };
  }
  return {
    bucket: "general",
    limit: overrides?.generalPerMin ?? 120,
    windowMs: 60_000,
  };
}

export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const { config, repo } = options;

  const app = Fastify({
    bodyLimit: 65_536, // 64 KB — nol upload berkas (Ketentuan Teknis 7.1)
    routerOptions: {
      maxParamLength: 256, // Dukung slug laporan khusus panjang (selaras FE ROUTE_SAH 200 char)
    },
    frameworkErrors(err, _req, reply) {
      const r = reply as unknown as FastifyReply;
      if (err.code === "FST_ERR_MAX_PARAM_LENGTH") {
        const body: RespGagal = {
          galat: {
            kode: "MASUKAN_TIDAK_SAH",
            pesan: "Parameter URL melebihi panjang maksimum yang diizinkan.",
          },
        };
        r.status(400).send(body);
        return;
      }
      if (err.code === "FST_ERR_BAD_URL") {
        const body: RespGagal = {
          galat: {
            kode: "MASUKAN_TIDAK_SAH",
            pesan: "Format URL permintaan tidak valid.",
          },
        };
        r.status(400).send(body);
        return;
      }
      const body: RespGagal = {
        galat: {
          kode: "GALAT_SERVER",
          pesan: "Terjadi gangguan sementara pada server. Silakan coba lagi.",
        },
      };
      r.status(500).send(body);
    },
    logger: {
      level: config.logLevel,
      redact: {
        paths: PINO_REDACT_PATHS,
        censor: "[REDACTED]",
      },
      serializers: {
        req(req) {
          return {
            method: req.method,
            url: redactUrl(req.url),
          };
        },
        res(res) {
          return {
            statusCode: res.statusCode,
          };
        },
        err(err) {
          return {
            ...createRedactedErrorSummary(err),
            stack: "",
          };
        },
      },
    },
  });

  // Header keamanan HTTP menyeluruh (@fastify/helmet — Ketentuan Teknis 7.1)
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: "no-referrer" },
    hsts: config.nodeEnv === "production",
    crossOriginResourcePolicy: { policy: "same-origin" },
  });

  const proxyMatcher = new TrustedProxyMatcher(config.trustedProxyIps);
  const rateLimiter = options.rateLimiter ?? new IpRateLimiter();

  // Hook keamanan: opsional INTERNAL_PROXY_SECRET + Rate Limiting per IP terpercaya
  app.addHook("onRequest", async (req, reply) => {
    const pathname = (req.url.split("?")[0] ?? "/").trim();

    // Izinkan healthcheck internal Coolify tanpa memicu proxy secret/rate limit ketat
    if (pathname === "/api/kesehatan") {
      return;
    }

    // Opsional header rahasia internal jika INTERNAL_PROXY_SECRET dikonfigurasi:
    // 1) Mengunci backend dari akses publik langsung (403)
    // 2) Memvalidasi secara kriptografis bahwa X-Forwarded-For berasal dari server Frontend sah
    let proxySecretVerified = false;
    if (config.internalProxySecret) {
      const provided = String(req.headers["x-internal-proxy-secret"] ?? "");
      if (!provided || !timingSafeEqualStr(provided, config.internalProxySecret)) {
        const body: RespGagal = {
          galat: {
            kode: "MASUKAN_TIDAK_SAH",
            pesan: "Permintaan tidak melalui proxy internal yang sah.",
          },
        };
        return reply.status(403).send(body);
      }
      proxySecretVerified = true;
    }

    const clientIp = proxyMatcher.resolveClientIp(
      req.socket.remoteAddress,
      req.headers["x-forwarded-for"],
      proxySecretVerified,
      req.headers["x-client-ip"],
    );
    const policy = getBucketPolicy(pathname, options.rateLimitOverrides);
    const check = rateLimiter.check(policy.bucket, clientIp, policy.limit, policy.windowMs);

    if (!check.allowed) {
      const body: RespGagal = {
        galat: {
          kode: "TERLALU_SERING",
          pesan: `Terlalu banyak permintaan. Coba lagi dalam ${check.retryAfterSeconds} detik.`,
        },
      };
      return reply
        .header("Retry-After", String(check.retryAfterSeconds))
        .status(429)
        .send(body);
    }
  });

  const client = new MagmaClient({
    config,
    repo,
    logger: app.log,
    fetchImpl: options.fetchImpl,
  });

  const service = new MagmaService({
    config,
    client,
    repo,
    logger: app.log,
    headFetchImpl: options.headFetchImpl,
  });

  const worker = new PushWorker({
    config,
    service,
    logger: app.log,
    sendPush: options.sendPush,
  });

  // Registrasi seluruh rute v0.2.1 (Tahap 1, 2, 3), aditif v0.3, & v0.4 (WMS & Evakuasi)
  registerVolcanoRoutes(app, service);
  registerAreaRoutes(app, service);
  registerLocationRoutes(app, service);
  registerHazardRoutes(app, service);
  registerMediaRoutes(app, {
    config,
    fetchImpl: options.mediaFetchImpl ?? options.fetchImpl,
    dnsLookup: options.dnsLookup,
  });
  registerPushRoutes(app, service, { dnsLookup: options.dnsLookup });
  registerV3Routes(app, service);
  registerPetaRoutes(app, service, { wmsFetchImpl: options.wmsFetchImpl });
  registerEvakuasiRoutes(app, service, {
    externalFetchImpl: options.evakuasiFetchImpl,
  });
  registerDaruratRoutes(app);
  registerBmkgRoutes(app, service, { bmkgFetchImpl: options.bmkgFetchImpl });
  registerFeedRoutes(app, service);

  // 404 terstandarisasi sesuai respons-gagal.schema.json
  app.setNotFoundHandler((_req, reply) => {
    const body: RespGagal = {
      galat: {
        kode: "TIDAK_DITEMUKAN",
        pesan: "Endpoint yang diminta tidak ditemukan.",
      },
    };
    return reply.status(404).send(body);
  });

  // Error handler terpusat — tanpa membocorkan stack trace / kredensial / URL rahasia
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      if (err.retryAfterSeconds !== undefined) {
        reply.header("Retry-After", String(err.retryAfterSeconds));
      }
      const body: RespGagal = {
        galat: {
          kode: err.kode,
          pesan: err.pesan,
        },
      };
      return reply.status(err.statusCode).send(body);
    }

    const fastifyErr = err as { statusCode?: number; code?: string };
    if (fastifyErr?.statusCode === 400 || fastifyErr?.code === "FST_ERR_CTP_INVALID_JSON_BODY") {
      const body: RespGagal = {
        galat: {
          kode: "MASUKAN_TIDAK_SAH",
          pesan: "Format permintaan JSON tidak valid.",
        },
      };
      return reply.status(400).send(body);
    }

    if (fastifyErr?.statusCode === 413) {
      const body: RespGagal = {
        galat: {
          kode: "MASUKAN_TIDAK_SAH",
          pesan: "Ukuran payload permintaan melebihi batas maksimum.",
        },
      };
      return reply.status(400).send(body);
    }

    app.log.error(
      { err: createRedactedErrorSummary(err) },
      "Galat internal tak terduga pada server",
    );
    const body: RespGagal = {
      galat: {
        kode: "GALAT_SERVER",
        pesan: "Terjadi gangguan sementara pada server. Silakan coba lagi.",
      },
    };
    return reply.status(500).send(body);
  });

  return { app, service, client, worker, rateLimiter };
}
