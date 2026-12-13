import fs from "node:fs";
import path from "node:path";
import webPush from "web-push";
import { z } from "zod";

export type MagmaMode = "live" | "hybrid" | "mock";
export type DatabaseSslMode = "auto" | "true" | "false";

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  magmaBaseUrl: string;
  magmaMode: MagmaMode;
  magmaAppId: string;
  magmaSecretKey: string;
  magmaBearerToken: string;
  tokenEncryptionKey: string;
  databaseUrl: string;
  databaseSsl: DatabaseSslMode;
  databaseSslCa: string;
  sqlitePath: string;
  vapidSubject: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  trustedProxyIps: string[];
  internalProxySecret: string;
  magmaImageHosts: string[];
  osrmBaseUrl: string;
  osrmFootBaseUrl: string;
  nominatimBaseUrl: string;
  overpassBaseUrl: string;
  photonBaseUrl: string;
  bmkgNowcastRssUrl: string;
  bmkgAutogempaUrl: string;
  publicSiteUrl: string;
  includeKameraInDetail: boolean;
  enablePushWorker: boolean;
  archiveFallbackEnabled: boolean;
  pushAuthPollIntervalMs: number;
  pushCapPollIntervalMs: number;
}

const DEV_FALLBACK_ENC_KEY =
  "lentera-bumi-dev-only-encryption-key-never-for-production-32bytes";

let cachedDevVapid: { publicKey: string; privateKey: string } | null = null;

function getDevVapidKeys(): { publicKey: string; privateKey: string } {
  if (!cachedDevVapid) {
    cachedDevVapid = webPush.generateVAPIDKeys();
  }
  return cachedDevVapid;
}

/**
 * Memuat file .env lokal tanpa menimpa process.env yang sudah diset.
 * Tidak pernah mencetak nilai rahasia.
 */
export function loadDotEnvFile(envPath = path.resolve(process.cwd(), ".env")): void {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

function parseBool(raw: string | undefined, defaultVal: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return defaultVal;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "true" || lowered === "1" || lowered === "yes") return true;
  if (lowered === "false" || lowered === "0" || lowered === "no") return false;
  return defaultVal;
}

function parseCsvList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || raw.trim() === "") return fallback;
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  MAGMA_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://"), {
      message: "MAGMA_BASE_URL wajib menggunakan HTTPS",
    })
    .default("https://vsi.esdm.go.id/data"),
  MAGMA_MODE: z.enum(["live", "hybrid", "mock"]).default("live"),
  MAGMA_APP_ID: z.string().trim().default(""),
  MAGMA_SECRET_KEY: z.string().trim().default(""),
  MAGMA_BEARER_TOKEN: z.string().trim().default(""),
  TOKEN_ENCRYPTION_KEY: z.string().trim().default(""),
  DATABASE_URL: z.string().trim().default(""),
  DATABASE_SSL: z.enum(["auto", "true", "false"]).default("auto"),
  DATABASE_SSL_CA: z.string().trim().default(""),
  SQLITE_PATH: z.string().trim().min(1).default("./data/lentera-bumi.sqlite"),
  VAPID_SUBJECT: z.string().trim().min(1).default("mailto:admin@lentera-bumi.local"),
  VAPID_PUBLIC_KEY: z.string().trim().default(""),
  VAPID_PRIVATE_KEY: z.string().trim().default(""),
  TRUSTED_PROXY_IPS: z.string().optional(),
  INTERNAL_PROXY_SECRET: z.string().trim().default(""),
  MAGMA_IMAGE_HOSTS: z.string().optional(),
  OSRM_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "OSRM_BASE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://router.project-osrm.org"),
  OSRM_FOOT_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "OSRM_FOOT_BASE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://routing.openstreetmap.de/routed-foot"),
  NOMINATIM_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "NOMINATIM_BASE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://nominatim.openstreetmap.org/search"),
  OVERPASS_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "OVERPASS_BASE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://overpass-api.de/api/interpreter"),
  PHOTON_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "PHOTON_BASE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://photon.komoot.io/api"),
  BMKG_NOWCAST_RSS_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://"), {
      message: "BMKG_NOWCAST_RSS_URL wajib menggunakan HTTPS",
    })
    .default("https://www.bmkg.go.id/alerts/nowcast/id"),
  BMKG_AUTOGEMPA_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://"), {
      message: "BMKG_AUTOGEMPA_URL wajib menggunakan HTTPS",
    })
    .default("https://www.bmkg.go.id/publik/gempa"),
  PUBLIC_SITE_URL: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "PUBLIC_SITE_URL harus berupa URL HTTP/HTTPS",
    })
    .default("https://lenterabumi.web.id"),
  INCLUDE_KAMERA_IN_DETAIL: z.string().optional(),
  ENABLE_PUSH_WORKER: z.string().optional(),
  ARCHIVE_FALLBACK_ENABLED: z.string().optional(),
  PUSH_AUTH_POLL_INTERVAL_MS: z.coerce.number().int().min(10000).default(240000),
  PUSH_CAP_POLL_INTERVAL_MS: z.coerce.number().int().min(10000).default(60000),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawEnvSchema.parse({
    NODE_ENV: env.NODE_ENV || undefined,
    PORT: env.PORT || undefined,
    HOST: env.HOST || undefined,
    LOG_LEVEL: env.LOG_LEVEL || undefined,
    MAGMA_BASE_URL: env.MAGMA_BASE_URL || undefined,
    MAGMA_MODE: env.MAGMA_MODE || undefined,
    MAGMA_APP_ID: env.MAGMA_APP_ID ?? "",
    MAGMA_SECRET_KEY: env.MAGMA_SECRET_KEY ?? "",
    MAGMA_BEARER_TOKEN: env.MAGMA_BEARER_TOKEN ?? "",
    TOKEN_ENCRYPTION_KEY: env.TOKEN_ENCRYPTION_KEY ?? "",
    DATABASE_URL: env.DATABASE_URL ?? "",
    DATABASE_SSL: env.DATABASE_SSL || undefined,
    DATABASE_SSL_CA: env.DATABASE_SSL_CA ?? "",
    SQLITE_PATH: env.SQLITE_PATH || undefined,
    VAPID_SUBJECT: env.VAPID_SUBJECT || undefined,
    VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY ?? "",
    VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY ?? "",
    TRUSTED_PROXY_IPS: env.TRUSTED_PROXY_IPS,
    INTERNAL_PROXY_SECRET: env.INTERNAL_PROXY_SECRET ?? "",
    MAGMA_IMAGE_HOSTS: env.MAGMA_IMAGE_HOSTS,
    OSRM_BASE_URL: env.OSRM_BASE_URL || undefined,
    OSRM_FOOT_BASE_URL: env.OSRM_FOOT_BASE_URL || undefined,
    NOMINATIM_BASE_URL: env.NOMINATIM_BASE_URL || undefined,
    OVERPASS_BASE_URL: env.OVERPASS_BASE_URL || undefined,
    PHOTON_BASE_URL: env.PHOTON_BASE_URL || undefined,
    BMKG_NOWCAST_RSS_URL: env.BMKG_NOWCAST_RSS_URL || undefined,
    BMKG_AUTOGEMPA_URL: env.BMKG_AUTOGEMPA_URL || undefined,
    PUBLIC_SITE_URL: env.PUBLIC_SITE_URL || undefined,
    INCLUDE_KAMERA_IN_DETAIL: env.INCLUDE_KAMERA_IN_DETAIL,
    ENABLE_PUSH_WORKER: env.ENABLE_PUSH_WORKER,
    ARCHIVE_FALLBACK_ENABLED: env.ARCHIVE_FALLBACK_ENABLED,
    PUSH_AUTH_POLL_INTERVAL_MS: env.PUSH_AUTH_POLL_INTERVAL_MS || undefined,
    PUSH_CAP_POLL_INTERVAL_MS: env.PUSH_CAP_POLL_INTERVAL_MS || undefined,
  });

  // Kill-Switch Anti-Mock Production (Ketentuan Teknis 8.6 & Keamanan Audit 7%)
  if (parsed.NODE_ENV === "production") {
    const errors: string[] = [];
    if (parsed.MAGMA_MODE !== "live") {
      errors.push("MAGMA_MODE wajib 'live' saat NODE_ENV=production");
    }
    if (!parsed.MAGMA_APP_ID) {
      errors.push("MAGMA_APP_ID wajib diisi saat production");
    }
    if (!parsed.MAGMA_SECRET_KEY) {
      errors.push("MAGMA_SECRET_KEY wajib diisi saat production");
    }
    if (parsed.TOKEN_ENCRYPTION_KEY.length < 32) {
      errors.push("TOKEN_ENCRYPTION_KEY minimal 32 karakter saat production");
    }
    if (!parsed.VAPID_PUBLIC_KEY || !parsed.VAPID_PRIVATE_KEY) {
      errors.push("VAPID_PUBLIC_KEY dan VAPID_PRIVATE_KEY wajib diisi saat production");
    }
    if (
      !parsed.VAPID_SUBJECT.startsWith("mailto:") &&
      !parsed.VAPID_SUBJECT.startsWith("https://")
    ) {
      errors.push("VAPID_SUBJECT wajib diawali mailto: atau https://");
    }
    if (errors.length > 0) {
      throw new Error(
        `Konfigurasi produksi tidak memenuhi syarat keamanan (fail-closed): ${errors.join("; ")}`,
      );
    }
  }

  let vapidPublicKey = parsed.VAPID_PUBLIC_KEY;
  let vapidPrivateKey = parsed.VAPID_PRIVATE_KEY;
  if (!vapidPublicKey || !vapidPrivateKey) {
    const generated = getDevVapidKeys();
    vapidPublicKey = generated.publicKey;
    vapidPrivateKey = generated.privateKey;
  }

  const tokenEncryptionKey =
    parsed.TOKEN_ENCRYPTION_KEY.length >= 16
      ? parsed.TOKEN_ENCRYPTION_KEY
      : DEV_FALLBACK_ENC_KEY;

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    host: parsed.HOST,
    logLevel: parsed.LOG_LEVEL,
    magmaBaseUrl: parsed.MAGMA_BASE_URL.replace(/\/+$/, ""),
    magmaMode: parsed.MAGMA_MODE,
    magmaAppId: parsed.MAGMA_APP_ID,
    magmaSecretKey: parsed.MAGMA_SECRET_KEY,
    magmaBearerToken: parsed.MAGMA_BEARER_TOKEN,
    tokenEncryptionKey,
    databaseUrl: parsed.DATABASE_URL,
    databaseSsl: parsed.DATABASE_SSL,
    databaseSslCa: parsed.DATABASE_SSL_CA,
    sqlitePath: parsed.SQLITE_PATH,
    vapidSubject: parsed.VAPID_SUBJECT,
    vapidPublicKey,
    vapidPrivateKey,
    trustedProxyIps: parseCsvList(parsed.TRUSTED_PROXY_IPS, [
      "127.0.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "10.0.0.0/8",
      "172.16.0.0/12",
    ]),
    internalProxySecret: parsed.INTERNAL_PROXY_SECRET,
    magmaImageHosts: parseCsvList(parsed.MAGMA_IMAGE_HOSTS, [
      "vsi.esdm.go.id",
      "magma.vsi.esdm.go.id",
      "magma.esdm.go.id",
    ]).map((h) => h.toLowerCase()),
    osrmBaseUrl: parsed.OSRM_BASE_URL.replace(/\/+$/, ""),
    osrmFootBaseUrl: parsed.OSRM_FOOT_BASE_URL.replace(/\/+$/, ""),
    nominatimBaseUrl: parsed.NOMINATIM_BASE_URL.replace(/\/+$/, ""),
    overpassBaseUrl: parsed.OVERPASS_BASE_URL.replace(/\/+$/, ""),
    photonBaseUrl: parsed.PHOTON_BASE_URL.replace(/\/+$/, ""),
    bmkgNowcastRssUrl: parsed.BMKG_NOWCAST_RSS_URL.replace(/\/+$/, ""),
    bmkgAutogempaUrl: parsed.BMKG_AUTOGEMPA_URL,
    publicSiteUrl: parsed.PUBLIC_SITE_URL.replace(/\/+$/, ""),
    includeKameraInDetail: parseBool(parsed.INCLUDE_KAMERA_IN_DETAIL, false),
    enablePushWorker: parseBool(parsed.ENABLE_PUSH_WORKER, true),
    // Default aktif di development & production (arahan panitia 13 Des 2026: fallback arsip berlabel
    // saat API tidak terjangkau / kredensial nonaktif pasca batas pengembangan), default false di test.
    archiveFallbackEnabled: parseBool(
      parsed.ARCHIVE_FALLBACK_ENABLED,
      parsed.NODE_ENV !== "test",
    ),
    pushAuthPollIntervalMs: parsed.PUSH_AUTH_POLL_INTERVAL_MS,
    pushCapPollIntervalMs: parsed.PUSH_CAP_POLL_INTERVAL_MS,
  };
}
