/**
 * Pembersihan kredensial, token, UUID langganan push, dan koordinat GPS
 * dari seluruh log, URL, dan pembungkus galat HTTP (Ketentuan Teknis 2.7–2.9, NDA Pasal 6(2), PRD R4).
 */

const SENSITIVE_QUERY_KEYS = new Set([
  "app_id",
  "secret_key",
  "token",
  "access_token",
  "authorization",
  "lat",
  "lng",
  "lon",
  "latitude",
  "longitude",
  "dekat",
]);

const SENSITIVE_OBJ_KEYS = new Set([
  "app_id",
  "secret_key",
  "magma_app_id",
  "magma_secret_key",
  "magma_bearer_token",
  "token",
  "authorization",
  "x-internal-proxy-secret",
  "cookie",
  "p256dh",
  "auth",
  "auth_key",
  "endpoint",
  "lat",
  "lng",
  "dekat",
  "vapid_private_key",
  "token_encryption_key",
  "database_url",
]);

const PUSH_PATH_UUID_RE =
  /(\/api\/push\/langganan\/)[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const SENSITIVE_QS_INLINE_RE =
  /([?&](?:app_id|secret_key|token|access_token|lat|lng|lon|latitude|longitude|dekat)=)[^&\s"'`]+/gi;

export function redactUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  let result = rawUrl.replace(PUSH_PATH_UUID_RE, "$1[REDACTED]");

  try {
    const isRelative = result.startsWith("/");
    const parsed = new URL(result, "http://internal.local");
    let modified = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[REDACTED]");
        modified = true;
      }
    }
    if (modified) {
      result = isRelative
        ? `${parsed.pathname}${parsed.search}`
        : `${parsed.origin}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    result = result.replace(SENSITIVE_QS_INLINE_RE, "$1[REDACTED]");
  }

  return result;
}

export function redactString(input: string): string {
  if (!input) return input;
  return input
    .replace(PUSH_PATH_UUID_RE, "$1[REDACTED]")
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(SENSITIVE_QS_INLINE_RE, "$1[REDACTED]");
}

export function redactObject<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, depth + 1)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_OBJ_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}

export function createRedactedErrorSummary(err: unknown): {
  type: string;
  message: string;
  code?: string;
} {
  if (err instanceof Error) {
    const rec = err as Error & { code?: string };
    return {
      type: err.name,
      message: redactString(err.message),
      ...(rec.code ? { code: String(rec.code) } : {}),
    };
  }
  return {
    type: typeof err,
    message: redactString(String(err)),
  };
}

export const PINO_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-internal-proxy-secret']",
  "headers.authorization",
  "*.app_id",
  "*.secret_key",
  "*.token",
  "*.lat",
  "*.lng",
  "*.dekat",
  "*.p256dh",
  "*.auth",
  "*.endpoint",
];
