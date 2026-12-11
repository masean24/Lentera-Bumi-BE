import net from "node:net";

interface CidrEntry {
  family: 4 | 6;
  raw: string;
  ipv4Net?: number;
  ipv4Mask?: number;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function normalizeIp(ip: string | undefined): string {
  if (!ip) return "";
  const trimmed = ip.trim();
  if (trimmed.startsWith("::ffff:")) {
    const v4 = trimmed.slice(7);
    if (net.isIP(v4) === 4) return v4;
  }
  return trimmed;
}

function parseTrustedEntries(list: string[]): CidrEntry[] {
  const entries: CidrEntry[] = [];
  for (const rawItem of list) {
    const item = rawItem.trim();
    if (!item) continue;
    if (item.includes("/")) {
      const [baseRaw, prefixRaw] = item.split("/");
      const base = normalizeIp(baseRaw);
      const prefix = Number(prefixRaw);
      if (net.isIP(base) === 4 && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const baseInt = ipv4ToInt(base);
        if (baseInt !== null) {
          const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
          entries.push({
            family: 4,
            raw: item,
            ipv4Net: (baseInt & mask) >>> 0,
            ipv4Mask: mask,
          });
        }
      }
    } else {
      const norm = normalizeIp(item);
      const fam = net.isIP(norm);
      if (fam === 4) {
        const v4 = ipv4ToInt(norm);
        if (v4 !== null) {
          entries.push({ family: 4, raw: norm, ipv4Net: v4, ipv4Mask: 0xffffffff });
        }
      } else if (fam === 6) {
        entries.push({ family: 6, raw: norm.toLowerCase() });
      }
    }
  }
  return entries;
}

export class TrustedProxyMatcher {
  private readonly entries: CidrEntry[];

  constructor(trustedIps: string[]) {
    this.entries = parseTrustedEntries(trustedIps);
  }

  public isTrusted(remoteAddress: string | undefined): boolean {
    const norm = normalizeIp(remoteAddress);
    if (!norm) return false;
    const fam = net.isIP(norm);
    if (fam === 4) {
      const ipInt = ipv4ToInt(norm);
      if (ipInt === null) return false;
      return this.entries.some(
        (e) =>
          e.family === 4 &&
          e.ipv4Net !== undefined &&
          e.ipv4Mask !== undefined &&
          ((ipInt & e.ipv4Mask) >>> 0) === e.ipv4Net,
      );
    }
    if (fam === 6) {
      const lower = norm.toLowerCase();
      return this.entries.some((e) => e.family === 6 && e.raw === lower);
    }
    return false;
  }

  /**
   * Mengekstrak IP klien nyata:
   * - Hanya percaya X-Client-IP atau X-Forwarded-For jika request terautentikasi dengan
   *   X-Internal-Proxy-Secret dari server Frontend (trustProxyOverride = true), atau
   *   jika socket berasal dari TRUSTED_PROXY_IPS (khusus X-Forwarded-For).
   * - X-Client-IP diprioritaskan saat trustProxyOverride = true agar tidak terpengaruh
   *   penambahan hop IP server FE oleh Cloudflare/Traefik pada X-Forwarded-For.
   */
  public resolveClientIp(
    remoteAddress: string | undefined,
    xForwardedFor: string | string[] | undefined,
    trustProxyOverride = false,
    trustedClientIpHeader?: string | string[] | undefined,
  ): string {
    const directIp = normalizeIp(remoteAddress) || "unknown";
    if (!trustProxyOverride && !this.isTrusted(remoteAddress)) {
      return directIp;
    }

    if (trustProxyOverride && trustedClientIpHeader) {
      const rawClient = Array.isArray(trustedClientIpHeader)
        ? trustedClientIpHeader[0]
        : trustedClientIpHeader;
      const firstToken = rawClient?.split(",")[0];
      const normClient = normalizeIp(firstToken);
      if (normClient && net.isIP(normClient) !== 0) {
        return normClient;
      }
    }

    const headerVal = Array.isArray(xForwardedFor)
      ? xForwardedFor.join(",")
      : xForwardedFor;
    if (!headerVal || headerVal.trim() === "") {
      return directIp;
    }

    // Ambil hop terluar yang bukan proxy terpercaya (tahan pemalsuan XFF oleh klien)
    const hops = headerVal
      .split(",")
      .map((h) => normalizeIp(h))
      .filter((h) => net.isIP(h) !== 0);

    if (hops.length === 0) return directIp;

    for (let i = hops.length - 1; i >= 0; i--) {
      const hop = hops[i]!;
      if (!this.isTrusted(hop)) {
        return hop;
      }
    }
    return hops[0]!;
  }
}

interface BucketState {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class IpRateLimiter {
  private readonly buckets = new Map<string, BucketState>();
  private readonly maxEntries: number;
  private lastSweepAt = Date.now();

  constructor(maxEntries = 20_000) {
    this.maxEntries = maxEntries;
  }

  public check(
    bucketName: string,
    clientIp: string,
    limit: number,
    windowMs: number,
    nowMs = Date.now(),
  ): RateLimitResult {
    if (nowMs - this.lastSweepAt > 60_000 || this.buckets.size > this.maxEntries) {
      this.sweep(nowMs);
    }

    const key = `${bucketName}:${clientIp}`;
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      const resetAt = nowMs + windowMs;
      this.buckets.set(key, { count: 1, resetAt });
      return {
        allowed: true,
        remaining: Math.max(0, limit - 1),
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      };
    }

    if (existing.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - existing.count),
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
    };
  }

  public reset(): void {
    this.buckets.clear();
  }

  private sweep(nowMs: number): void {
    this.lastSweepAt = nowMs;
    for (const [k, v] of this.buckets.entries()) {
      if (v.resetAt <= nowMs) {
        this.buckets.delete(k);
      }
    }
    // Jika masih penuh (serangan IP acak), buang entri tertua secara aman
    if (this.buckets.size > this.maxEntries) {
      const dropCount = this.buckets.size - Math.floor(this.maxEntries * 0.8);
      let dropped = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        dropped += 1;
        if (dropped >= dropCount) break;
      }
    }
  }
}
