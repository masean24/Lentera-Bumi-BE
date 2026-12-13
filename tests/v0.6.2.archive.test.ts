import { describe, expect, it } from "vitest";
import { createTestApp } from "./helpers.js";
import { MOCK_STATUS_DATE, MOCK_VOLCANO_LIST } from "../src/magma/mockUpstream.js";

describe("v0.6.2 Arsip Snapshot Fallback & Ketahanan Pasca-Nonaktif API Key", () => {
  it("1. Saat API key ditolak 401/403, endpoint dengan cache DB menyajikan data arsip asli (200 + meta.basi=true) dan tidak menghapus cache lama", async () => {
    let loginAttempts = 0;
    const { app, repo, worker } = await createTestApp({
      configOverrides: {
        magmaMode: "live",
        archiveFallbackEnabled: true,
      },
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/api/login/stakeholder")) {
          loginAttempts++;
          return new Response(JSON.stringify({ message: "API key expired" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("Upstream Down", { status: 503 });
      },
    });

    try {
      // Seed cache DB seolah sudah di-warm 10 hari lalu (lebih dari 7 hari) dengan data asli
      const oldIso = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
      const expiredIso = new Date(Date.now() - 60 * 1000).toISOString();
      await repo.setCache({
        cacheKey: "v2:volcano:list",
        payloadJson: JSON.stringify(MOCK_VOLCANO_LIST),
        fetchedAt: oldIso,
        sourceUpdatedAt: "2026-12-13T18:00:00+07:00",
        expiresAt: expiredIso,
        tautanSumber: "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
      });
      await repo.setCache({
        cacheKey: "v2:volcano:status-date",
        payloadJson: JSON.stringify(MOCK_STATUS_DATE),
        fetchedAt: oldIso,
        sourceUpdatedAt: "2026-12-13T18:00:00+07:00",
        expiresAt: expiredIso,
        tautanSumber: "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas",
      });

      const res = await app.inject({ method: "GET", url: "/api/gunung-api" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.length).toBeGreaterThan(0);
      expect(body.meta.basi).toBe(true);
      expect(body.meta.diperbaruiSumber).toBe("2026-12-13T18:00:00+07:00");
      expect(loginAttempts).toBe(1);

      // Permintaan berikutnya langsung memakai circuit breaker 30 menit (tanpa login ulang)
      const res2 = await app.inject({ method: "GET", url: "/api/gunung-api" });
      expect(res2.statusCode).toBe(200);
      expect(res2.json().meta.basi).toBe(true);
      expect(loginAttempts).toBe(1);

      // GET /api/kesehatan melaporkan arsipFallbackAktif=true & sumberTerganggu=true
      const health = await app.inject({ method: "GET", url: "/api/kesehatan" });
      expect(health.statusCode).toBe(200);
      expect(health.json().arsipFallbackAktif).toBe(true);
      expect(health.json().sumberTerganggu).toBe(true);

      // PushWorker tidak menghapus cache >7 hari saat upstream terganggu & tidak mengirim push basi
      const metrics = await worker.runAuthCycleOnce();
      expect(metrics.notificationsSent).toBe(0);
      const stillCached = await repo.getCache("v2:volcano:status-date");
      expect(stillCached).not.toBeNull();
    } finally {
      await app.close();
    }
  });

  it("2. Cold-start DB kosong + API key mati + archiveFallbackEnabled=true tetap 200 dengan meta.basi=true (tanpa mengotori DB cache)", async () => {
    const { app, repo } = await createTestApp({
      configOverrides: {
        magmaMode: "live",
        archiveFallbackEnabled: true,
      },
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });

    try {
      const resGunung = await app.inject({ method: "GET", url: "/api/gunung-api" });
      expect(resGunung.statusCode).toBe(200);
      expect(resGunung.json().meta.basi).toBe(true);

      // Pastikan fallback arsip TIDAK ditulis ke cache_entries agar pemulihan live tetap instan
      expect(await repo.getCache("v2:volcano:status-date")).toBeNull();

      // Detail, kamera, tren-gempa, dan mawar-abu gunung yang belum di-cache tetap 200 + basi=true
      const resCam = await app.inject({ method: "GET", url: "/api/gunung-api/MER/kamera" });
      expect(resCam.statusCode).toBe(200);
      expect(resCam.json().meta.basi).toBe(true);

      const resMawar = await app.inject({ method: "GET", url: "/api/gunung-api/MER/mawar-abu" });
      expect(resMawar.statusCode).toBe(200);
      expect(resMawar.json().meta.basi).toBe(true);

      const resTren = await app.inject({ method: "GET", url: "/api/gunung-api/MER/tren-gempa?hari=30" });
      expect(resTren.statusCode).toBe(200);
      expect(resTren.json().meta.basi).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("3. POST /api/cek-lokasi saat server publik my-location tidak terjangkau tetap 200 dengan meta.basi=true dan 0 koordinat masuk DB", async () => {
    const { app, repo } = await createTestApp({
      configOverrides: {
        magmaMode: "live",
        archiveFallbackEnabled: true,
      },
      fetchImpl: async () => new Response("Service Unavailable", { status: 503 }),
    });

    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/cek-lokasi",
        payload: { lat: -7.542, lng: 110.446 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.meta.basi).toBe(true);
      expect(body.data.gunungTerdekat.length).toBeGreaterThan(0);

      // Pastikan tidak ada koordinat masuk DB cache
      expect(await repo.getCache("my-location")).toBeNull();
    } finally {
      await app.close();
    }
  });
});
