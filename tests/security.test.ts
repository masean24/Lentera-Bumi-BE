import fs from "node:fs";
import path from "node:path";
import { Jimp } from "jimp";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { SqliteRepository } from "../src/db/sqlite.js";
import { parseCapAlert } from "../src/magma/capParser.js";
import { MagmaClient } from "../src/magma/client.js";
import { MagmaService } from "../src/magma/service.js";
import { decryptSecret, encryptSecret } from "../src/security/crypto.js";
import { sanitizeHtmlSafe } from "../src/security/html.js";
import { TrustedProxyMatcher } from "../src/security/rateLimit.js";
import { redactString, redactUrl } from "../src/security/redact.js";
import { isPrivateOrSpecialIp, validatePushEndpointUrl } from "../src/security/ssrf.js";
import { createTestApp, createTestConfig, defaultPublicDnsMock } from "./helpers.js";

describe("Kontrol Keamanan Wajib (Audit 7% & Aturan MAGMA)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("1. Kill-Switch Produksi menolak start bila mode bukan live atau rahasia kosong", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        MAGMA_MODE: "mock",
        MAGMA_APP_ID: "id",
        MAGMA_SECRET_KEY: "sec",
        TOKEN_ENCRYPTION_KEY: "a".repeat(32),
        VAPID_PUBLIC_KEY: "pub",
        VAPID_PRIVATE_KEY: "priv",
      }),
    ).toThrow(/fail-closed/i);

    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        MAGMA_MODE: "live",
        MAGMA_APP_ID: "",
        MAGMA_SECRET_KEY: "",
        TOKEN_ENCRYPTION_KEY: "short",
      }),
    ).toThrow(/fail-closed/i);
  });

  it("2. Enkripsi AES-256-GCM + Penguncian 1 Login/Jam + Circuit-Breaker 401/403", async () => {
    const key = "super-strong-test-key-with-at-least-32-characters";
    const enc = encryptSecret("bearer-rahasia-magma", key);
    expect(enc).not.toContain("bearer-rahasia-magma");
    expect(decryptSecret(enc, key)).toBe("bearer-rahasia-magma");
    expect(decryptSecret(enc, "kunci-salah-00000000000000000000000")).toBeNull();

    // Uji batas 1 login/jam pada MagmaClient
    const repo = new SqliteRepository(":memory:");
    await repo.init();
    cleanups.push(() => repo.close());

    let loginCalls = 0;
    const client = new MagmaClient({
      config: createTestConfig({ magmaMode: "live" }),
      repo,
      logger: { info() {}, warn() {}, error() {} },
      fetchImpl: async () => {
        loginCalls += 1;
        return new Response(
          JSON.stringify({
            token: "tok-live-1",
            type: "Bearer",
            days_remaining: 5,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const t1 = await client.getValidBearerToken();
    const t2 = await client.getValidBearerToken();
    expect(t1).toBe("tok-live-1");
    expect(t2).toBe("tok-live-1");
    expect(loginCalls).toBe(1);

    // Paksa refresh dalam jam yang sama -> ditolak oleh aturan 1 login/jam (tidak panggil upstream lagi)
    await expect(client.getValidBearerToken(true)).rejects.toThrow(/1 kali per jam/);
    expect(loginCalls).toBe(1);

    // Uji circuit-breaker pada 401
    const repo2 = new SqliteRepository(":memory:");
    await repo2.init();
    cleanups.push(() => repo2.close());
    let failCalls = 0;
    const client401 = new MagmaClient({
      config: createTestConfig({ magmaMode: "live" }),
      repo: repo2,
      logger: { info() {}, warn() {}, error() {} },
      fetchImpl: async () => {
        failCalls += 1;
        return new Response("Unauthorized", { status: 401 });
      },
    });
    await expect(client401.getValidBearerToken()).rejects.toThrow();
    await expect(client401.getValidBearerToken()).rejects.toThrow(/ditunda/);
    expect(failCalls).toBe(1); // Circuit breaker langsung menghentikan percobaan ke-2!
  });

  it("3. sql/001_init.sql wajib mengaktifkan ENABLE ROW LEVEL SECURITY pada ke-4 tabel", () => {
    const sql = fs.readFileSync(path.resolve(process.cwd(), "sql/001_init.sql"), "utf8");
    for (const table of [
      "cache_entries",
      "auth_tokens",
      "push_subscriptions",
      "worker_state",
    ]) {
      expect(sql).toMatch(
        new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i"),
      );
    }
    expect(sql).not.toMatch(/CREATE\s+POLICY.*ON\s+.*FOR\s+.*TO\s+(anon|authenticated)/i);
  });

  it("4 & 5. Scrubbing log kredensial, GPS, dan UUID langganan push + nol cache POST /api/cek-lokasi", async () => {
    const rawLoginUrl =
      "https://vsi.esdm.go.id/data/api/login/stakeholder?app_id=my-id&secret_key=my-secret";
    const safeUrl = redactUrl(rawLoginUrl);
    expect(safeUrl).not.toContain("my-id");
    expect(safeUrl).not.toContain("my-secret");

    const safePushPath = redactUrl(
      "/api/push/langganan/123e4567-e89b-42d3-a456-426614174000?lat=-7.5&lng=110.4",
    );
    expect(safePushPath).not.toContain("123e4567-e89b-42d3-a456-426614174000");
    expect(safePushPath).not.toContain("-7.5");
    expect(redactString("Authorization: Bearer abc.def.ghi")).not.toContain("abc.def.ghi");

    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/cek-lokasi",
      payload: { lat: -7.581234, lng: 110.44321 },
    });
    expect(res.statusCode).toBe(200);
    // Pastikan tidak ada entri cache untuk my-location atau koordinat di tabel cache_entries
    const myLocCache = await ctx.repo.getCache("pub:geohazard:my-location");
    expect(myLocCache).toBeNull();

    // Uji pembulatan 0,05° SEBELUM simpan pada POST /api/push/langganan
    const pushRes = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
          keys: { p256dh: "valid-p256dh", auth: "valid-auth" },
        },
        lokasi: { jenis: "titik", lat: -7.581234, lng: 110.44321 },
        jenis: ["gunung-api"],
      },
    });
    expect(pushRes.statusCode).toBe(201);
    expect(pushRes.headers["cache-control"]).toBe("no-store");
    expect(pushRes.headers["referrer-policy"]).toBe("no-referrer");

    const subId = pushRes.json().data.id;
    // Respons publik tidak boleh memuat koordinat
    expect(JSON.stringify(pushRes.json().data)).not.toContain("-7.58");
    expect(JSON.stringify(pushRes.json().data)).not.toContain("110.44");

    const stored = await ctx.repo.getSubscriptionById(subId);
    expect(stored?.latRounded).toBe(-7.6);
    expect(stored?.lngRounded).toBe(110.45);
  });

  it("6 & 7. Anti-Blind-SSRF Web Push (incl. web.push.apple.com) & hardening PATCH/POST", async () => {
    expect(isPrivateOrSpecialIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrSpecialIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrSpecialIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrSpecialIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrSpecialIp("93.184.216.34")).toBe(false);

    const okApple = await validatePushEndpointUrl(
      "https://web.push.apple.com/Q_valid",
      defaultPublicDnsMock,
    );
    expect(okApple.ok).toBe(true);

    const okWin = await validatePushEndpointUrl(
      "https://wns2-sg2p.notify.windows.com/w/?token=abc",
      defaultPublicDnsMock,
    );
    expect(okWin.ok).toBe(true);

    const badHost = await validatePushEndpointUrl(
      "https://evil.example.com/hook",
      defaultPublicDnsMock,
    );
    expect(badHost.ok).toBe(false);

    const badHttp = await validatePushEndpointUrl(
      "http://fcm.googleapis.com/fcm/send/x",
      defaultPublicDnsMock,
    );
    expect(badHttp.ok).toBe(false);

    const badDnsPrivate = await validatePushEndpointUrl(
      "https://fcm.googleapis.com/fcm/send/x",
      async () => [{ address: "169.254.169.254", family: 4 }],
    );
    expect(badDnsPrivate.ok).toBe(false);

    // Hardening POST duplicate jenis & PATCH empty object
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const dupJenis = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://web.push.apple.com/test1",
          keys: { p256dh: "abc", auth: "def" },
        },
        lokasi: { jenis: "kecamatan", idKecamatan: "340409" },
        jenis: ["gunung-api", "gunung-api"],
      },
    });
    expect(dupJenis.statusCode).toBe(400);

    const created = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://web.push.apple.com/test2",
          keys: { p256dh: "abc", auth: "def" },
        },
        lokasi: { jenis: "kecamatan", idKecamatan: "340409" },
        jenis: ["gunung-api"],
      },
    });
    const id = created.json().data.id;

    const emptyPatch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/push/langganan/${id}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);
  });

  it("8. Anti-SSRF & Anti-XSS Proxy Media /api/gambar?u= (tolak host asing, SVG, redirect, >5MB; cek TTL 3m vs 10m)", async () => {
    const pngMagic = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    let lastInitHeaders: RequestInit["headers"];

    const ctx = await createTestApp({
      mediaFetchImpl: async (input, init) => {
        lastInitHeaders = init?.headers;
        expect(init?.redirect).toBe("error");
        const urlStr = String(input);
        if (urlStr.includes("evil.svg")) {
          return new Response("<svg onload=alert(1)></svg>", {
            status: 200,
            headers: { "content-type": "image/svg+xml" },
          });
        }
        if (urlStr.includes("huge.png")) {
          return new Response(Buffer.alloc(5 * 1024 * 1024 + 10), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        return new Response(pngMagic, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Tolak host asing
    const badHost = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://evil.com/x.png")}`,
    });
    expect(badHost.statusCode).toBe(400);

    // Tolak SVG
    const badSvg = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://vsi.esdm.go.id/evil.svg")}`,
    });
    expect(badSvg.statusCode).toBe(400);

    // Tolak > 5 MB
    const tooBig = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://vsi.esdm.go.id/huge.png")}`,
    });
    expect(tooBig.statusCode).toBe(400);

    // Valid helicorder -> max-age=180 (3 menit) + nosniff + CSP + tanpa Authorization header
    const okHeli = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://vsi.esdm.go.id/helicorder/mer.png")}`,
    });
    expect(okHeli.statusCode).toBe(200);
    expect(okHeli.headers["x-content-type-options"]).toBe("nosniff");
    expect(okHeli.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(okHeli.headers["cache-control"]).toBe("public, max-age=180");
    expect(JSON.stringify(lastInitHeaders ?? {})).not.toMatch(/authorization|bearer/i);

    // Valid foto biasa -> max-age=600 (10 menit)
    const okPhoto = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://vsi.esdm.go.id/gallery/mer.png")}`,
    });
    expect(okPhoto.statusCode).toBe(200);
    expect(okPhoto.headers["cache-control"]).toBe("public, max-age=600");
  });

  it("9 & 10. Sanitasi HTML AST dan Parser XML Anti-XXE", () => {
    const clean = sanitizeHtmlSafe(
      '<ol><li onclick="evil()">Waspada <strong>lahar</strong></li></ol><img src=x onerror=alert(1)><a href="javascript:alert(1)">klik</a>',
    );
    expect(clean).toBe("<ol><li>Waspada <strong>lahar</strong></li></ol>klik");

    const xxeXml = `<?xml version="1.0"?>
      <!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
      <alert><identifier>1</identifier><info><headline>&xxe;</headline></info></alert>`;
    // Parser anti-XXE menolak entitas eksternal dan mengembalikan null secara aman
    const parsed = parseCapAlert(xxeXml);
    expect(parsed).toBeNull();
  });

  it("11. Rate limit berbasis TRUSTED_PROXY_IPS (429 + Retry-After) & stale fallback meta.basi=true", async () => {
    const matcher = new TrustedProxyMatcher(["10.0.0.0/8", "127.0.0.1"]);
    // Untrusted socket -> abaikan X-Forwarded-For palsu
    expect(matcher.resolveClientIp("203.0.113.5", "1.2.3.4")).toBe("203.0.113.5");
    // Trusted proxy socket -> pakai IP klien dari X-Forwarded-For
    expect(matcher.resolveClientIp("10.0.1.5", "198.51.100.7")).toBe("198.51.100.7");

    const ctx = await createTestApp({
      rateLimitOverrides: { generalPerMin: 2 },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const r1 = await ctx.app.inject({ method: "GET", url: "/api/wilayah/provinsi" });
    const r2 = await ctx.app.inject({ method: "GET", url: "/api/wilayah/provinsi" });
    const r3 = await ctx.app.inject({ method: "GET", url: "/api/wilayah/provinsi" });
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(429);
    expect(Number(r3.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(r3.json().galat.kode).toBe("TERLALU_SERING");

    // Uji Stale Fallback (meta.basi = true saat MAGMA gagal tapi cache ada, dan 503 saat cache kosong)
    const repoStale = new SqliteRepository(":memory:");
    await repoStale.init();
    cleanups.push(() => repoStale.close());

    await repoStale.setCache({
      cacheKey: "v2:eq:latest",
      payloadJson: JSON.stringify({ success: true, data: { id: "cached-1", judul: "Cached" } }),
      fetchedAt: "2026-12-10T10:00:00+07:00",
      sourceUpdatedAt: "2026-12-10T10:00:00+07:00",
      expiresAt: "2026-12-10T10:02:00+07:00", // sudah kedaluwarsa
      tautanSumber: "https://magma.esdm.go.id",
    });

    const failingClient = new MagmaClient({
      config: createTestConfig({ magmaMode: "live", magmaBearerToken: "tok" }),
      repo: repoStale,
      logger: { info() {}, warn() {}, error() {} },
      fetchImpl: async () => new Response("Service Down", { status: 503 }),
    });

    const staleRes = await failingClient.fetchAuthJson(
      "/api/v2/earthquake-tsunami/latest",
      {},
      { cacheKey: "v2:eq:latest", ttlMs: 120_000, staleThresholdMs: 900_000 },
    );
    expect(staleRes.meta.basi).toBe(true);
    expect(staleRes.fromCache).toBe(true);

    // Cache kosong + upstream down -> 503 SUMBER_TIDAK_TERSEDIA
    await expect(
      failingClient.fetchAuthJson(
        "/api/v2/geohazard-dashboard/statistics",
        { period: 7 },
        { cacheKey: "v2:empty:key", ttlMs: 120_000, staleThresholdMs: 900_000 },
      ),
    ).rejects.toThrow(/tidak tersedia|gangguan/i);
  });

  it("12. INTERNAL_PROXY_SECRET mengunci akses langsung (403) dan memisahkan rate limit per IP warga", async () => {
    const secret = "rahasia-proxy-internal-lentera-bumi-2026";
    const ctx = await createTestApp({
      configOverrides: {
        internalProxySecret: secret,
        trustedProxyIps: [], // Uji bahwa trust X-Forwarded-For berlaku saat secret cocok
      },
      rateLimitOverrides: { generalPerMin: 1 },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Tanpa header rahasia -> ditolak 403 (kecuali /api/kesehatan)
    const noHeader = await ctx.app.inject({ method: "GET", url: "/api/wilayah/provinsi" });
    expect(noHeader.statusCode).toBe(403);

    const healthOk = await ctx.app.inject({ method: "GET", url: "/api/kesehatan" });
    expect(healthOk.statusCode).toBe(200);

    // Warga A (IP 198.51.100.10) dengan secret sah -> 200 lalu 429 pada request ke-2
    const a1 = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/provinsi",
      headers: {
        "x-internal-proxy-secret": secret,
        "x-forwarded-for": "198.51.100.10",
      },
    });
    expect(a1.statusCode).toBe(200);

    const a2 = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/provinsi",
      headers: {
        "x-internal-proxy-secret": secret,
        "x-forwarded-for": "198.51.100.10",
      },
    });
    expect(a2.statusCode).toBe(429);

    // Warga B (IP 203.0.113.20) tetap lolos 200 karena jatah rate limit terpisah per IP warga!
    const b1 = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/provinsi",
      headers: {
        "x-internal-proxy-secret": secret,
        "x-forwarded-for": "203.0.113.20",
      },
    });
    expect(b1.statusCode).toBe(200);

    // X-Client-IP diprioritaskan saat secret cocok meski Cloudflare/Traefik menambah IP server FE di X-Forwarded-For
    const c1 = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/provinsi",
      headers: {
        "x-internal-proxy-secret": secret,
        "x-client-ip": "198.51.100.55",
        "x-forwarded-for": "198.51.100.55, 203.0.113.20",
      },
    });
    expect(c1.statusCode).toBe(200);
    const c2 = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/provinsi",
      headers: {
        "x-internal-proxy-secret": secret,
        "x-client-ip": "198.51.100.55",
        "x-forwarded-for": "198.51.100.55, 203.0.113.99",
      },
    });
    expect(c2.statusCode).toBe(429);
  });

  it("13. Catatan FE: verifyImageExists tolak 404/HTML soft-404, proxy koreksi ekstensi .png berisi JPEG asli, & kompres PNG besar", async () => {
    // Uji HEAD 404 & soft-404 HTML -> false
    const repo = new SqliteRepository(":memory:");
    await repo.init();
    cleanups.push(() => repo.close());
    const cfg = createTestConfig({ magmaMode: "live" });
    const client = new MagmaClient({
      config: cfg,
      repo,
      logger: { info() {}, warn() {}, error() {} },
    });
    const svc = new MagmaService({
      config: cfg,
      client,
      repo,
      logger: { info() {}, warn() {}, error() {} },
      headFetchImpl: async (input) => {
        const u = String(input);
        if (u.includes("missing")) return new Response(null, { status: 404 });
        if (u.includes("soft404")) {
          return new Response(null, { status: 200, headers: { "content-type": "text/html" } });
        }
        if (u.includes("empty")) {
          return new Response(null, {
            status: 200,
            headers: { "content-type": "image/png", "content-length": "0" },
          });
        }
        return new Response(null, {
          status: 200,
          headers: { "content-type": "image/png", "content-length": "74758" },
        });
      },
    });
    expect(await svc.verifyImageExists("https://magma.vsi.esdm.go.id/img/missing.png")).toBe(false);
    expect(await svc.verifyImageExists("https://magma.vsi.esdm.go.id/img/soft404.png")).toBe(false);
    expect(await svc.verifyImageExists("https://magma.vsi.esdm.go.id/img/empty.png")).toBe(false);
    expect(await svc.verifyImageExists("https://magma.vsi.esdm.go.id/img/ok.png")).toBe(true);

    // Uji kompresi PNG besar (> 250 KB, < 5 MB, lebar 1600 px) -> JPEG lebar <= 1200 px + ETag 304
    const synth = new Jimp({ width: 1600, height: 800, color: 0xffffffff });
    for (let i = 0; i < synth.bitmap.data.length; i += 4) {
      synth.bitmap.data[i] = (i * 37) & 0xff;
      synth.bitmap.data[i + 1] = (i * 73) & 0xff;
      synth.bitmap.data[i + 2] = (i * 19) & 0xff;
      synth.bitmap.data[i + 3] = 255;
    }
    const bigPng = await synth.getBuffer("image/png");
    expect(bigPng.length).toBeGreaterThan(250 * 1024);
    expect(bigPng.length).toBeLessThan(5 * 1024 * 1024);

    const jpegMagic = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);

    const ctx = await createTestApp({
      mediaFetchImpl: async (input) => {
        const u = String(input);
        if (u.includes("MER202612102400.png")) {
          // Quirk MAGMA nyata: URL .png dengan Content-Type image/png tetapi biner JPEG asli
          return new Response(new Uint8Array(jpegMagic), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        if (u.includes("fake-html.png")) {
          // Halaman galat HTML menyamar sebagai image/png -> tetap wajib ditolak 400!
          return new Response("<html>404</html>", {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        return new Response(new Uint8Array(bigPng), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Foto MAGMA .png yang isinya JPEG sah -> lolos 200 dengan Content-Type asli image/jpeg!
    const merJpegAsPng = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://magma.vsi.esdm.go.id/img/ga/MER/MER202612102400.png")}`,
    });
    expect(merJpegAsPng.statusCode).toBe(200);
    expect(merJpegAsPng.headers["content-type"]).toBe("image/jpeg");

    // HTML yang menyamar sebagai image/png -> tetap ditolak 400!
    const fakeHtml = await ctx.app.inject({
      method: "GET",
      url: `/api/gambar?u=${encodeURIComponent("https://magma.vsi.esdm.go.id/img/fake-html.png")}`,
    });
    expect(fakeHtml.statusCode).toBe(400);

    const imgUrl = `/api/gambar?u=${encodeURIComponent("https://vsi.esdm.go.id/gempa/peta-besar.png")}`;
    const resImg = await ctx.app.inject({ method: "GET", url: imgUrl });
    expect(resImg.statusCode).toBe(200);
    expect(resImg.headers["content-type"]).toBe("image/jpeg");
    expect(resImg.rawPayload.length).toBeLessThan(bigPng.length);
    const outImg = await Jimp.fromBuffer(resImg.rawPayload);
    expect(outImg.width).toBeLessThanOrEqual(1200);

    // Uji 304 Not Modified via ETag
    const etag = String(resImg.headers.etag);
    const res304 = await ctx.app.inject({
      method: "GET",
      url: imgUrl,
      headers: { "if-none-match": etag },
    });
    expect(res304.statusCode).toBe(304);
  });

  it("14. MAGMA_BEARER_TOKEN seed yang kedaluwarsa (401) pulih lewat auto-login tanpa terjebak loop cooldown 1 jam", async () => {
    const repo = new SqliteRepository(":memory:");
    await repo.init();
    cleanups.push(() => repo.close());

    const cfg = createTestConfig({
      magmaMode: "live",
      magmaAppId: "app-test-seed",
      magmaSecretKey: "secret-test-seed",
      magmaBearerToken: "expired-env-seed-token",
    });

    let loginCalls = 0;
    const client = new MagmaClient({
      config: cfg,
      repo,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      fetchImpl: async (input, init) => {
        const u = String(input);
        if (u.includes("/api/login/stakeholder")) {
          loginCalls += 1;
          return new Response(
            JSON.stringify({
              data: {
                token: "fresh-live-token-after-401",
                expired_at: "2099-12-31T00:00:00Z",
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const auth = (init?.headers as Record<string, string>)?.Authorization ?? "";
        if (auth === "Bearer expired-env-seed-token") {
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
        }
        if (auth === "Bearer fresh-live-token-after-401") {
          return new Response(JSON.stringify({ var: 10, ven: 1, vona: 2 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("unexpected", { status: 500 });
      },
    });

    const res = await client.fetchAuthJson<{ var: number }>(
      "/api/v2/geohazard-dashboard/statistics",
      { period: 7 },
      { cacheKey: "test:seed:recovery", ttlMs: 60_000, staleThresholdMs: 60_000 },
    );

    expect(res.payload.var).toBe(10);
    expect(loginCalls).toBe(1);
    const saved = await repo.getAuthToken("magma");
    expect(decryptSecret(saved?.encryptedToken ?? "", cfg.tokenEncryptionKey)).toBe(
      "fresh-live-token-after-401",
    );
  });
});
