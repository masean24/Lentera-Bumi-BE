import type { FastifyInstance } from "fastify";
import { Jimp } from "jimp";
import type { AppConfig } from "../config.js";
import type { FetchLike } from "../magma/client.js";
import { sha256Hex } from "../security/crypto.js";
import { type DnsLookupFn, validateMagmaImageUrl } from "../security/ssrf.js";
import { AppError } from "../types.js";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const OPTIMIZE_THRESHOLD_BYTES = 250 * 1024; // Optimasi gambar > 250 KB (mis. peta gempa 2,5 MB PNG)
const MAX_OPTIMIZED_WIDTH = 1200;
const IMAGE_FETCH_TIMEOUT_MS = 5_000; // 5 detik
const MAX_CACHE_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB LRU memori
const MAX_CACHE_ITEMS = 150;

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

interface CachedImage {
  body: Buffer;
  contentType: string;
  etag: string;
  expiresAt: number;
  maxAgeSeconds: number;
}

function isShortTtlMediaUrl(url: URL): boolean {
  const lower = `${url.pathname}${url.search}`.toLowerCase();
  return (
    lower.includes("helicorder") ||
    lower.includes("data-feed") ||
    lower.includes("visual") ||
    lower.includes("cctv") ||
    lower.includes("ircam") ||
    lower.includes("thermal")
  );
}

/**
 * Mendeteksi tipe gambar raster asli dari magic bytes biner (JPEG/PNG/GIF/WebP).
 * Beberapa foto VAR MAGMA disimpan berekstensi `.png` (Content-Type: image/png)
 * namun isi biner aslinya adalah JPEG (FF D8 FF). Dengan mendeteksi MIME dari
 * magic bytes lalu mengirim Content-Type asli + X-Content-Type-Options: nosniff,
 * foto sah tetap tampil sementara berkas non-gambar (HTML/SVG/rusak) tetap ditolak 400.
 */
function detectRasterImageMime(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export interface MediaProxyOptions {
  config: AppConfig;
  fetchImpl?: FetchLike;
  dnsLookup?: DnsLookupFn;
}

export function registerMediaRoutes(
  app: FastifyInstance,
  options: MediaProxyOptions,
): void {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const cache = new Map<string, CachedImage>();
  let totalCachedBytes = 0;

  const evictIfNeeded = (incomingBytes: number) => {
    const now = Date.now();
    for (const [k, v] of cache.entries()) {
      if (v.expiresAt <= now) {
        totalCachedBytes -= v.body.length;
        cache.delete(k);
      }
    }
    while (
      cache.size > 0 &&
      (cache.size >= MAX_CACHE_ITEMS ||
        totalCachedBytes + incomingBytes > MAX_CACHE_TOTAL_BYTES)
    ) {
      const oldestKey = cache.keys().next().value;
      if (!oldestKey) break;
      const oldest = cache.get(oldestKey);
      if (oldest) totalCachedBytes -= oldest.body.length;
      cache.delete(oldestKey);
    }
  };

  // GET /api/gambar?u=<url-magma>
  app.get("/api/gambar", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const rawUrl = typeof q.u === "string" ? q.u.trim() : "";
    if (!rawUrl) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Parameter 'u' wajib diisi URL gambar resmi MAGMA.",
      );
    }

    const validation = await validateMagmaImageUrl(
      rawUrl,
      options.config.magmaImageHosts,
      options.dnsLookup,
    );
    if (!validation.ok || !validation.url) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        validation.reason ?? "URL gambar tidak diizinkan.",
      );
    }

    const normalizedUrl = validation.url.toString();
    const cached = cache.get(normalizedUrl);
    if (cached && cached.expiresAt > Date.now()) {
      const ifNoneMatch = req.headers["if-none-match"];
      if (ifNoneMatch && ifNoneMatch === cached.etag) {
        return reply
          .header("ETag", cached.etag)
          .header("Cache-Control", `public, max-age=${cached.maxAgeSeconds}`)
          .status(304)
          .send();
      }
      return reply
        .header("Content-Type", cached.contentType)
        .header("ETag", cached.etag)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .header("Cache-Control", `public, max-age=${cached.maxAgeSeconds}`)
        .status(200)
        .send(cached.body);
    }

    let upstreamRes: Response;
    try {
      // Keamanan §6.8: redirect:'error', timeout 5 dtk, JANGAN PERNAH sertakan Bearer token MAGMA!
      upstreamRes = await fetchImpl(normalizedUrl, {
        method: "GET",
        redirect: "error",
        headers: {
          Accept: "image/webp,image/png,image/jpeg,image/gif",
        },
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(
        503,
        "SUMBER_TIDAK_TERSEDIA",
        "Gambar tidak dapat diambil dari server sumber MAGMA.",
      );
    }

    if (!upstreamRes.ok) {
      throw new AppError(
        upstreamRes.status === 404 ? 404 : 503,
        upstreamRes.status === 404 ? "TIDAK_DITEMUKAN" : "SUMBER_TIDAK_TERSEDIA",
        "Gambar tidak ditemukan pada sumber MAGMA.",
      );
    }

    const rawMime = (upstreamRes.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Tipe media dari sumber bukan gambar raster yang diizinkan.",
      );
    }

    const contentLengthHeader = upstreamRes.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredLen = Number(contentLengthHeader);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
        throw new AppError(
          400,
          "MASUKAN_TIDAK_SAH",
          "Ukuran gambar melebihi batas maksimum 5 MB.",
        );
      }
    }

    // Baca body secara bertahap untuk mencegah bypass chunked > 5 MB
    const chunks: Uint8Array[] = [];
    let received = 0;
    if (upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            received += value.byteLength;
            if (received > MAX_IMAGE_BYTES) {
              await reader.cancel().catch(() => undefined);
              throw new AppError(
                400,
                "MASUKAN_TIDAK_SAH",
                "Ukuran gambar melebihi batas maksimum 5 MB.",
              );
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buf = new Uint8Array(await upstreamRes.arrayBuffer());
      if (buf.byteLength > MAX_IMAGE_BYTES) {
        throw new AppError(
          400,
          "MASUKAN_TIDAK_SAH",
          "Ukuran gambar melebihi batas maksimum 5 MB.",
        );
      }
      chunks.push(buf);
      received = buf.byteLength;
    }

    let body: Buffer = Buffer.concat(chunks);
    const detectedMime = detectRasterImageMime(body);
    if (!detectedMime) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        "Isi berkas gambar bukan format raster yang sah.",
      );
    }

    // Catatan FE #4: kecilkan gambar raster besar (> 250 KB, mis. peta gempa 2,5 MB PNG) ke JPEG <= 1200px (pure JS jimp, 100% portabel)
    let servedMime = detectedMime;
    if (
      (detectedMime === "image/png" || detectedMime === "image/jpeg") &&
      body.length > OPTIMIZE_THRESHOLD_BYTES
    ) {
      try {
        const img = await Jimp.fromBuffer(body);
        if (img.width > MAX_OPTIMIZED_WIDTH) {
          img.resize({ w: MAX_OPTIMIZED_WIDTH });
        }
        const optimized = await img.getBuffer("image/jpeg", { quality: 82 });
        if (optimized.length > 0 && optimized.length < body.length) {
          body = optimized;
          servedMime = "image/jpeg";
        }
      } catch {
        // Fallback aman ke gambar asli terverifikasi bila kompresi gagal
      }
    }

    // TTL 3 menit untuk helicorder/data-feed/visual (KONTRAK §5), 10 menit untuk foto lain
    const maxAgeSeconds = isShortTtlMediaUrl(validation.url) ? 180 : 600;
    const etag = `"${sha256Hex(body.toString("base64")).slice(0, 16)}"`;
    evictIfNeeded(body.length);
    cache.set(normalizedUrl, {
      body,
      contentType: servedMime,
      etag,
      expiresAt: Date.now() + maxAgeSeconds * 1000,
      maxAgeSeconds,
    });
    totalCachedBytes += body.length;

    return reply
      .header("Content-Type", servedMime)
      .header("ETag", etag)
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'")
      .header("Cross-Origin-Resource-Policy", "same-origin")
      .header("Cache-Control", `public, max-age=${maxAgeSeconds}`)
      .status(200)
      .send(body);
  });
}
