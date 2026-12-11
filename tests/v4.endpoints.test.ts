import { afterEach, describe, expect, it } from "vitest";
import { getPrakiraanLayerInfo, isAllowedWmsLayer } from "../src/routes/peta.js";
import {
  CONTRACTS_V04_DIR,
  createContractValidator,
  createTestApp,
} from "./helpers.js";

const TINY_VALID_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Kontrak v0.4 — Peta Layer WMS Resmi pmbgi:* & Jalur ke Titik Aman", () => {
  const v04Validator = createContractValidator(CONTRACTS_V04_DIR);
  const v02Validator = createContractValidator();
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("GET /api/peta/layer lolos Ajv2020 GET.peta.layer.schema.json & otomatis mundur 1 bulan bila prakiraan bulan berjalan belum terbit", async () => {
    expect(v04Validator.schemaFiles).toContain("GET.peta.layer.schema.json");

    // 1. Mode mock standar -> 7 layer resmi
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({ method: "GET", url: "/api/peta/layer" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    v04Validator.assertMatches("GET.peta.layer.schema.json", body);
    expect(body.data.layer.length).toBe(7);
    expect(body.data.modeDisarankan).toBe("direct-leaflet-getmap");

    // 2. Uji fallback bulan lalu bila prakiraan bulan berjalan 404 di GeoServer
    const currPrak = getPrakiraanLayerInfo(new Date(), 0);
    const prevPrak = getPrakiraanLayerInfo(new Date(), 1);
    expect(isAllowedWmsLayer(currPrak.namaLayer)).toBe(true);
    expect(isAllowedWmsLayer(prevPrak.namaLayer)).toBe(true);
    expect(isAllowedWmsLayer("stakeholder_pvmbg:Jabar_Zonasi")).toBe(false);
    expect(isAllowedWmsLayer("KRB_GA_2023_KSP")).toBe(false);

    const ctxFallback = await createTestApp({
      wmsFetchImpl: async (input) => {
        const u = decodeURIComponent(String(input));
        if (u.includes(currPrak.namaLayer)) {
          return new Response("<ServiceException>Layer not defined</ServiceException>", {
            status: 404,
            headers: { "content-type": "application/xml" },
          });
        }
        return new Response(new Uint8Array(TINY_VALID_PNG), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      },
    });
    cleanups.push(async () => {
      await ctxFallback.app.close();
      await ctxFallback.repo.close();
    });

    const resFb = await ctxFallback.app.inject({ method: "GET", url: "/api/peta/layer" });
    expect(resFb.statusCode).toBe(200);
    const bodyFb = resFb.json();
    v04Validator.assertMatches("GET.peta.layer.schema.json", bodyFb);
    const prakItem = bodyFb.data.layer.find(
      (l: { id: string }) => l.id === "prakiraan-gerakan-tanah",
    );
    expect(prakItem.namaLayer).toBe(prevPrak.namaLayer);
    expect(prakItem.judul).toBe(prevPrak.judul);
  });

  it("GET /api/peta/wms melayani GetLegendGraphic + X-Diperbarui-Sumber + ETag 304, dan menolak GetCapabilities / GetMap / GetFeatureInfo / layer asing", async () => {
    let upstreamCalls = 0;
    const ctx = await createTestApp({
      wmsFetchImpl: async (_input, init) => {
        upstreamCalls += 1;
        expect(init?.redirect).toBe("error");
        expect(JSON.stringify(init?.headers ?? {})).not.toMatch(/authorization|bearer/i);
        return new Response(new Uint8Array(TINY_VALID_PNG), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const urlOk = "/api/peta/wms?request=GetLegendGraphic&layer=pmbgi:KRB_GA_2023_KSP";
    const r1 = await ctx.app.inject({ method: "GET", url: urlOk });
    expect(r1.statusCode).toBe(200);
    expect(r1.headers["content-type"]).toBe("image/png");
    expect(r1.headers["cache-control"]).toBe("public, max-age=86400");
    expect(r1.headers["x-content-type-options"]).toBe("nosniff");
    expect(r1.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(typeof r1.headers["x-diperbarui-sumber"]).toBe("string");
    expect(String(r1.headers["x-diperbarui-sumber"]).length).toBeGreaterThan(10);
    expect(upstreamCalls).toBe(1);

    // Request kedua dari cache + 304 via ETag (0 tambahan call upstream)
    const etag = String(r1.headers.etag);
    const r304 = await ctx.app.inject({
      method: "GET",
      url: urlOk,
      headers: { "if-none-match": etag },
    });
    expect(r304.statusCode).toBe(304);
    expect(typeof r304.headers["x-diperbarui-sumber"]).toBe("string");
    expect(upstreamCalls).toBe(1);

    // Tolak GetCapabilities (403)
    const rCap = await ctx.app.inject({
      method: "GET",
      url: "/api/peta/wms?request=GetCapabilities",
    });
    expect(rCap.statusCode).toBe(403);
    v02Validator.assertMatches("respons-gagal.schema.json", rCap.json());

    // Tolak GetMap & GetFeatureInfo (400 — GetMap langsung di Leaflet, klik titik pakai POST /api/cek-lokasi)
    const rMap = await ctx.app.inject({
      method: "GET",
      url: "/api/peta/wms?request=GetMap&layers=pmbgi:KRB_GA_2023_KSP",
    });
    expect(rMap.statusCode).toBe(400);

    const rFi = await ctx.app.inject({
      method: "GET",
      url: "/api/peta/wms?request=GetFeatureInfo&layers=pmbgi:zkgt_indonesia",
    });
    expect(rFi.statusCode).toBe(400);

    // Tolak layer tanpa workspace & workspace di luar pmbgi (403)
    const rNoWs = await ctx.app.inject({
      method: "GET",
      url: "/api/peta/wms?request=GetLegendGraphic&layer=KRB_GA_2023_KSP",
    });
    expect(rNoWs.statusCode).toBe(403);

    const rOtherWs = await ctx.app.inject({
      method: "GET",
      url: "/api/peta/wms?request=GetLegendGraphic&layer=stakeholder_pvmbg:Jabar_Zonasi",
    });
    expect(rOtherWs.statusCode).toBe(403);
  });

  it("POST /api/evakuasi/titik-aman lolos Ajv2020 (kendaraan + jalan-kaki), sadar arah abu VONA, OSRM + fallback garis-kompas, nol cache koordinat", async () => {
    const reqBody = { lat: -7.58, lng: 110.44, mode: "kendaraan" as const };
    v04Validator.assertMatches("POST.evakuasi.titik-aman.body.schema.json", reqBody);

    // 1. Uji dengan mock Overpass + OSRM sukses
    const ctxOsrm = await createTestApp({
      evakuasiFetchImpl: async (input) => {
        const u = String(input);
        if (u.includes("overpass")) {
          return new Response(
            JSON.stringify({
              elements: [
                {
                  lat: -7.62,
                  lon: 110.52,
                  tags: { name: "Lapangan Manisrenggo", leisure: "pitch" },
                },
                {
                  lat: -7.64,
                  lon: 110.53,
                  tags: { name: "Balai Desa Borangan", amenity: "townhall" },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            code: "Ok",
            routes: [
              {
                distance: 11450,
                duration: 1260,
                geometry: {
                  type: "LineString",
                  coordinates: [
                    [110.44, -7.58],
                    [110.48, -7.6],
                    [110.52, -7.62],
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    cleanups.push(async () => {
      await ctxOsrm.app.close();
      await ctxOsrm.repo.close();
    });

    const resOsrm = await ctxOsrm.app.inject({
      method: "POST",
      url: "/api/evakuasi/titik-aman",
      payload: reqBody,
    });
    expect(resOsrm.statusCode).toBe(200);
    expect(resOsrm.headers["cache-control"]).toBe("no-store");
    expect(resOsrm.headers["referrer-policy"]).toBe("no-referrer");

    const bodyOsrm = resOsrm.json();
    v04Validator.assertMatches("POST.evakuasi.titik-aman.schema.json", bodyOsrm);
    expect(bodyOsrm.data.asalDalamZonaBahaya).toBe(true);
    expect(bodyOsrm.data.bahayaAsal.some((b: string) => b.includes("KRB II Merapi"))).toBe(true);
    // Mock VONA Merapi bergerak Barat Daya -> arahAbuAktif terdeteksi & sektorAman menghindar ke Tenggara
    expect(bodyOsrm.data.arahAbuAktif?.arah).toBe("Barat Daya");
    expect(bodyOsrm.data.sektorAman.arahUtama).toBe("Tenggara");
    expect(bodyOsrm.data.ruteUtama.sumberRouting).toBe("OSRM (OpenStreetMap)");
    expect(bodyOsrm.data.ruteUtama.geometri[0]).toEqual([110.44, -7.58]);
    expect(bodyOsrm.data.alternatif.length).toBeLessThanOrEqual(2);
    expect(bodyOsrm.data.peringatan.toLowerCase()).toContain("bukan jalur evakuasi resmi");

    // 2. Uji fallback garis-kompas + mode jalan-kaki & titik pesisir tsunami
    const ctxFallback = await createTestApp();
    cleanups.push(async () => {
      await ctxFallback.app.close();
      await ctxFallback.repo.close();
    });

    const walkBody = { lat: -8.1, lng: 110.3, mode: "jalan-kaki" as const };
    v04Validator.assertMatches("POST.evakuasi.titik-aman.body.schema.json", walkBody);

    const resWalk = await ctxFallback.app.inject({
      method: "POST",
      url: "/api/evakuasi/titik-aman",
      payload: walkBody,
    });
    expect(resWalk.statusCode).toBe(200);
    expect(resWalk.headers["cache-control"]).toBe("no-store");
    const bodyWalk = resWalk.json();
    v04Validator.assertMatches("POST.evakuasi.titik-aman.schema.json", bodyWalk);
    expect(bodyWalk.data.asalDalamZonaBahaya).toBe(true);
    expect(bodyWalk.data.ruteUtama.sumberRouting).toBe("garis-kompas");
    expect(bodyWalk.data.ruteUtama.mode).toBe("jalan-kaki");
    expect(bodyWalk.data.ruteUtama.estimasiMenit).toBeNull();
    expect(bodyWalk.data.alternatif.length).toBeLessThanOrEqual(2);

    // 3. Tolak koordinat di luar Indonesia (400)
    const resBad = await ctxFallback.app.inject({
      method: "POST",
      url: "/api/evakuasi/titik-aman",
      payload: { lat: 35.6, lng: 139.7 },
    });
    expect(resBad.statusCode).toBe(400);
    v02Validator.assertMatches("respons-gagal.schema.json", resBad.json());
  });
});
