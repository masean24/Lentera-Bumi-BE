import { afterEach, describe, expect, it } from "vitest";
import { createContractValidator, createTestApp } from "./helpers.js";

describe("Endpoint Aditif v0.3 — 100% Data Resmi MAGMA tanpa angka buatan", () => {
  const validator = createContractValidator();
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("GET /api/gunung-api/:kode/tren-gempa mengembalikan hitungan harian murni tanpa persentil/rata-rata/regex-km", async () => {
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/tren-gempa?hari=30",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    validator.assertMatches("meta.schema.json", body.meta);

    expect(body.data.kode).toBe("MER");
    expect(body.data.hari).toBe(30);
    expect(body.data.posPengamatan.stasiun).toContain("Kaliurang");
    expect(body.data.posPengamatan.pelapor.length).toBeGreaterThan(0);
    expect(body.data.riwayatStatus.transisi.length).toBeGreaterThanOrEqual(2);
    expect(body.data.jumlahGuguranPerHari.length).toBe(3);

    // Pastikan tidak ada field persentil, rata-rata 7/30 hari, skor, atau radius regex buatan
    const serialized = JSON.stringify(body.data).toLowerCase();
    expect(serialized).not.toContain("persentil");
    expect(serialized).not.toContain("percentile");
    expect(serialized).not.toContain("ratarata");
    expect(serialized).not.toContain("skor");
    expect(serialized).not.toContain("keefer");
    expect(serialized).not.toContain("radiussektor");

    // Poligon resmi dari CAP VEN XML terurai ke GeoJSON Polygon
    expect(body.data.poligonCapVen?.type).toBe("Polygon");
    expect(body.data.poligonCapVen?.coordinates[0].length).toBeGreaterThanOrEqual(4);
    expect(body.data.rekomendasiHtml).toContain("<ol>");
    expect(body.data.rekomendasiHtml).not.toContain("<script>");

    // Batas maks hari = 90
    const badRes = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/tren-gempa?hari=120",
    });
    expect(badRes.statusCode).toBe(400);
  });

  it("melayani kamera, laporan, letusan, mawar-abu, kabar-terbaru, laporan-khusus, statistik, dan kesehatan", async () => {
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Kamera
    const resCam = await ctx.app.inject({ method: "GET", url: "/api/gunung-api/MER/kamera" });
    expect(resCam.statusCode).toBe(200);
    expect(resCam.json().data.length).toBe(2);
    expect(resCam.json().data[0].gambar).toMatch(/^\/api\/gambar\?u=/);

    // Riwayat laporan & letusan
    const resLap = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/laporan?halaman=1",
    });
    expect(resLap.statusCode).toBe(200);
    expect(resLap.json().data.item.length).toBeGreaterThan(0);

    const resLet = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/letusan?halaman=1",
    });
    expect(resLet.statusCode).toBe(200);
    expect(resLet.json().data.item[0].kodeGunung).toBe("MER");

    // Mawar abu (distribusi murni tanpa label aman/tidak aman)
    const resMawar = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/mawar-abu",
    });
    expect(resMawar.statusCode).toBe(200);
    const mawar = resMawar.json().data;
    expect(mawar.totalVona).toBe(2);
    expect(mawar.distribusiArah.length).toBeGreaterThan(0);
    const mawarStr = JSON.stringify(mawar).toLowerCase();
    expect(mawarStr).not.toContain("aman");

    // Kabar terbaru (verifikasi Quirk #7 konversi d-m-Y -> YYYY-MM-DD)
    const resKabar = await ctx.app.inject({ method: "GET", url: "/api/kabar-terbaru" });
    expect(resKabar.statusCode).toBe(200);
    const kabar = resKabar.json().data;
    expect(kabar.ringkasanGunungApi[0].daftar[0].tanggal).toBe("2026-12-07");
    expect(kabar.rekomendasiTeknis.lapsus).not.toBeNull();
    expect(kabar.letusanTerbaru.length).toBeGreaterThan(0);

    // Laporan khusus list & detail
    const resLapsus = await ctx.app.inject({
      method: "GET",
      url: "/api/laporan-khusus?halaman=1&gunung=MER",
    });
    expect(resLapsus.statusCode).toBe(200);
    const slug = resLapsus.json().data.item[0].route;

    const resLapsusDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/laporan-khusus/${slug}`,
    });
    expect(resLapsusDetail.statusCode).toBe(200);
    expect(resLapsusDetail.json().data.contentHtml).toContain("<strong>");
    expect(resLapsusDetail.json().data.contentHtml).not.toContain("<script>");

    // Statistik
    const resStat = await ctx.app.inject({ method: "GET", url: "/api/statistik?periode=7" });
    expect(resStat.statusCode).toBe(200);
    expect(resStat.json().data).toEqual({ periodeHari: 7, var: 294, ven: 14, vona: 19 });

    // Kesehatan (tanpa bocoran kredensial)
    const resHealth = await ctx.app.inject({ method: "GET", url: "/api/kesehatan" });
    expect(resHealth.statusCode).toBe(200);
    const health = resHealth.json();
    expect(health.status).toBe("ok");
    expect(health.dbDriver).toBe("sqlite");
    expect(JSON.stringify(health)).not.toContain("test-secret-key");
  });

  it("menyertakan field kamera pada detail gunung hanya jika INCLUDE_KAMERA_IN_DETAIL=true", async () => {
    const ctx = await createTestApp({
      configOverrides: { includeKameraInDetail: true },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({ method: "GET", url: "/api/gunung-api/MER" });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().data.kamera)).toBe(true);
    expect(res.json().data.kamera.length).toBe(2);
  });
});
