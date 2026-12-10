import dns from "node:dns/promises";
import net from "node:net";

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true, verbatim: true });
};

const MAX_URL_LENGTH = 2048;

const EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

const SUBDOMAIN_PUSH_PATTERNS = [
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.push\.apple\.com$/,
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.notify\.windows\.com$/,
];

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

function isIpv4PrivateOrSpecial(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && ((n >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && ((n >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4+)
  return false;
}

function expandIpv6ToHextets(ip: string): number[] | null {
  const clean = ip.toLowerCase().split("%")[0] ?? "";
  // Tangani IPv4-embedded IPv6 seperti ::ffff:127.0.0.1
  const lastColon = clean.lastIndexOf(":");
  let normalized = clean;
  if (clean.includes(".") && lastColon >= 0) {
    const ipv4Part = clean.slice(lastColon + 1);
    const v4 = ipv4ToInt(ipv4Part);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    normalized = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = normalized.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const right = sides[1] ? sides[1].split(":").filter(Boolean) : [];

  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && missing !== 0) return null;
  if (sides.length === 2 && missing < 1) return null;

  const full = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => "0"),
    ...right,
  ];
  if (full.length !== 8) return null;

  const nums: number[] = [];
  for (const hex of full) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return null;
    nums.push(parseInt(hex, 16));
  }
  return nums;
}

export function isPrivateOrSpecialIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    return isIpv4PrivateOrSpecial(ip);
  }
  if (family === 6) {
    const h = expandIpv6ToHextets(ip);
    if (!h) return true;
    const isAllZero = h.every((x) => x === 0);
    if (isAllZero) return true; // ::
    // ::1 loopback
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true;
    // ::ffff:0:0/96 IPv4-mapped
    if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
      const hi = h[6]!;
      const lo = h[7]!;
      const v4 = `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
      return isIpv4PrivateOrSpecial(v4);
    }
    const first = h[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (first === 0x2001 && h[1] === 0x0db8) return true; // documentation
    return false;
  }
  return true;
}

export function isAllowedPushHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (EXACT_PUSH_HOSTS.has(lower)) return true;
  return SUBDOMAIN_PUSH_PATTERNS.some((re) => re.test(lower));
}

export interface UrlValidationResult {
  ok: boolean;
  url?: URL;
  reason?: string;
}

async function validateBaseHttpsUrl(
  rawUrl: string,
  hostCheck: (hostname: string) => boolean,
  hostErrMsg: string,
  lookup: DnsLookupFn,
): Promise<UrlValidationResult> {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
    return { ok: false, reason: "Panjang URL melebihi batas maksimum" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Format URL tidak valid" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "URL wajib menggunakan skema https://" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "URL tidak boleh memuat kredensial" };
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return { ok: false, reason: "Port tidak standar tidak diizinkan" };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (net.isIP(hostname) !== 0) {
    return { ok: false, reason: "Alamat IP langsung tidak diizinkan" };
  }
  if (!hostCheck(hostname)) {
    return { ok: false, reason: hostErrMsg };
  }

  try {
    const records = await lookup(hostname);
    if (!records || records.length === 0) {
      return { ok: false, reason: "Resolusi DNS gagal" };
    }
    for (const rec of records) {
      if (isPrivateOrSpecialIp(rec.address)) {
        return { ok: false, reason: "Host mengarah ke alamat jaringan privat" };
      }
    }
  } catch {
    return { ok: false, reason: "Host tidak dapat diresolusi" };
  }

  return { ok: true, url: parsed };
}

/**
 * Validasi anti-blind-SSRF untuk Web Push endpoint (Ketentuan Teknis 7.1).
 */
export async function validatePushEndpointUrl(
  rawUrl: string,
  lookup: DnsLookupFn = defaultDnsLookup,
): Promise<UrlValidationResult> {
  return validateBaseHttpsUrl(
    rawUrl,
    isAllowedPushHost,
    "Host layanan push tidak masuk daftar resmi",
    lookup,
  );
}

/**
 * Validasi anti-SSRF untuk proxy gambar /api/gambar?u= (Ketentuan Teknis 5.1 & 7.1).
 */
export async function validateMagmaImageUrl(
  rawUrl: string,
  allowedHosts: string[],
  lookup: DnsLookupFn = defaultDnsLookup,
): Promise<UrlValidationResult> {
  const allowedSet = new Set(allowedHosts.map((h) => h.toLowerCase()));
  return validateBaseHttpsUrl(
    rawUrl,
    (host) => allowedSet.has(host),
    "Host gambar bukan sumber resmi MAGMA",
    lookup,
  );
}

export function isAllowedMagmaImageHostSync(
  rawUrl: string | null | undefined,
  allowedHosts: string[],
): boolean {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username !== "" || parsed.password !== "") return false;
    if (parsed.port !== "" && parsed.port !== "443") return false;
    return allowedHosts.includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}
