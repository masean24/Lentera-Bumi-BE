import { XMLParser } from "fast-xml-parser";
import { afterEach, describe, expect, it } from "vitest";
import { createContractValidator, createTestApp } from "./helpers.js";

const xmlChecker = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  trimValues: true,
});

describe("Kontrak v0.5 — Data Terbuka BMKG (CAP & TEWS) & Open Atom 1.0 Feed", () => {
  const v02Validator = createContractValidator();
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("GET /api/bmkg/peringatan-cuaca memisahkan meta.sumber='BMKG', menyaring wilayah CAP, mengembalikan [] bila tidak ada, dan memblokir tautan non-bmkg.go.id", async () => {
    const mockRss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Peringatan Dini Cuaca BMKG</title>
    <lastBuildDate>Sat, 12 Dec 2026 16:00:00 +0000</lastBuildDate>
    <item>
      <title>Hujan Lebat disertai Petir di DI Yogyakarta</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/DIY001_alert.xml</link>
      <description>Hujan lebat di Sleman dan Kulon Progo.</description>
      <guid>cap-diy-001</guid>
      <pubDate>Sat, 12 Dec 2026 23:00:00 +0700</pubDate>
    </item>
    <item>
      <title>Hujan Lebat disertai Petir di Bengkulu</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/BKL002_alert.xml</link>
      <description>Hujan lebat di sebagian wilayah Bengkulu, khususnya KOTA PADANG, SELUPU REJANG.</description>
      <guid>cap-bkl-002</guid>
      <pubDate>Sat, 12 Dec 2026 23:10:00 +0700</pubDate>
    </item>
  </channel>
</rss>`;

    const mockCapDiy = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>2.49.0.1.360.0.2026.12.12.DIY</identifier>
  <sent>2026-12-12T23:00:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat dan Petir</event>
    <severity>Severe</severity>
    <effective>2026-12-12T23:00:00+07:00</effective>
    <expires>2099-12-31T23:59:00+07:00</expires>
    <headline>Hujan Lebat disertai Petir di DI Yogyakarta</headline>
    <description>&lt;b&gt;Hujan lebat&lt;/b&gt; berpotensi di Sleman dan Kulon Progo.</description>
    <web>https://evil.example.com/phishing</web>
    <area>
      <areaDesc>Sleman, Kulon Progo</areaDesc>
    </area>
  </info>
</alert>`;

    const mockCapBkl = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>2.49.0.1.360.0.2026.12.12.BKL</identifier>
  <sent>2026-12-12T23:10:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat dan Petir</event>
    <severity>Moderate</severity>
    <effective>2026-12-12T23:20:00+07:00</effective>
    <expires>2099-12-31T23:59:00+07:00</expires>
    <headline>Hujan Lebat disertai Petir di Bengkulu</headline>
    <description>Hujan lebat di sebagian wilayah Bengkulu, khususnya SELUPU REJANG.</description>
    <web>https://nowcasting.bmkg.go.id/infografis/CBK/2026/12/12/infografis.jpg</web>
    <area>
      <areaDesc>Bengkulu</areaDesc>
    </area>
  </info>
</alert>`;

    const ctx = await createTestApp({
      bmkgFetchImpl: async (input) => {
        const u = String(input);
        if (u.includes("DIY001_alert.xml")) {
          return new Response(mockCapDiy, { status: 200 });
        }
        if (u.includes("BKL002_alert.xml")) {
          return new Response(mockCapBkl, { status: 200 });
        }
        return new Response(mockRss, { status: 200 });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // 1. Cocok kabupaten Sleman
    const rSleman = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca?kabupaten=Kabupaten%20Sleman&provinsi=DI%20Yogyakarta",
    });
    expect(rSleman.statusCode).toBe(200);
    const bSleman = rSleman.json();
    expect(bSleman.meta.sumber).toBe("BMKG");
    expect(bSleman.meta.tautanSumber).toBe("https://www.bmkg.go.id");
    expect(bSleman.data.peringatan.length).toBe(1);
    const p0 = bSleman.data.peringatan[0];
    expect(p0.tingkat).toBe("Severe");
    expect(p0.wilayah).toEqual(["Sleman", "Kulon Progo"]);
    expect(p0.deskripsi).not.toContain("<");
    // Tautan non-bmkg.go.id di <web> harus diabaikan & fallback ke URL *.bmkg.go.id
    expect(p0.tautan).toMatch(/^https:\/\/(?:[a-z0-9-]+\.)*bmkg\.go\.id\//);

    // 2. Cocok model CAP asli BMKG (<areaDesc> berisi nama provinsi)
    const rBkl = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca?kabupaten=Rejang%20Lebong&provinsi=Bengkulu",
    });
    expect(rBkl.statusCode).toBe(200);
    const bBkl = rBkl.json();
    expect(bBkl.meta.sumber).toBe("BMKG");
    expect(bBkl.data.peringatan.length).toBe(1);
    expect(bBkl.data.peringatan[0].tautan).toBe(
      "https://nowcasting.bmkg.go.id/infografis/CBK/2026/12/12/infografis.jpg",
    );

    // 3. Wilayah tanpa peringatan aktif -> 200 dengan peringatan: [] (bukan galat)
    const rKosong = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca?kabupaten=Lumajang&provinsi=Jawa%20Timur",
    });
    expect(rKosong.statusCode).toBe(200);
    expect(rKosong.json().data.peringatan).toEqual([]);
    expect(rKosong.json().meta.sumber).toBe("BMKG");

    // 4. Tanpa parameter -> 400
    const rBad = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca",
    });
    expect(rBad.statusCode).toBe(400);
    v02Validator.assertMatches("respons-gagal.schema.json", rBad.json());
  });

  it("GET /api/bmkg/gempa-terkini mengembalikan data TEWS BMKG apa adanya dengan meta.sumber='BMKG'", async () => {
    const ctx = await createTestApp({
      bmkgFetchImpl: async () =>
        new Response(
          JSON.stringify({
            Infogempa: {
              gempa: {
                DateTime: "2026-12-12T11:20:37+00:00",
                Magnitude: "5.4",
                Kedalaman: "10 km",
                Wilayah: "111 km Tenggara MELONGUANE-SULUT",
                Potensi: "Tidak berpotensi tsunami",
                Dirasakan: "",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/gempa-terkini",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta.sumber).toBe("BMKG");
    expect(body.meta.tautanSumber).toBe("https://www.bmkg.go.id");
    expect(body.data.waktu).toBe("2026-12-12T11:20:37+00:00");
    expect(body.data.magnitudo).toBe(5.4);
    expect(body.data.kedalamanKm).toBe(10);
    expect(body.data.wilayah).toBe("111 km Tenggara MELONGUANE-SULUT");
    expect(body.data.potensi).toBe("Tidak berpotensi tsunami");
    expect(body.data.dirasakan).toBeNull();
    expect(body.data.tautan).toMatch(/^https:\/\/(?:[a-z0-9-]+\.)*bmkg\.go\.id/);
  });

  it("GET /api/feed/kabar.xml menghasilkan Atom 1.0 valid (<= 30 entri) dengan atribusi & disclaimer wajib di setiap summary", async () => {
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/feed/kabar.xml",
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/atom+xml; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("public, max-age=300");

    const parsed = xmlChecker.parse(res.body) as {
      feed?: {
        "@_xmlns"?: string;
        title?: string;
        entry?: Array<{
          id?: string;
          title?: string;
          updated?: string;
          link?: { "@_href"?: string };
          summary?: string | { "#text"?: string };
        }>;
      };
    };

    expect(parsed.feed?.["@_xmlns"]).toBe("http://www.w3.org/2005/Atom");
    const entries = Array.isArray(parsed.feed?.entry)
      ? parsed.feed!.entry
      : parsed.feed?.entry
        ? [parsed.feed.entry]
        : [];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThanOrEqual(30);

    for (const e of entries) {
      const summaryText =
        typeof e.summary === "string" ? e.summary : String(e.summary?.["#text"] ?? "");
      expect(summaryText).toContain("Sumber: MAGMA Indonesia, PVMBG. Bukan kanal peringatan resmi.");
      expect(String(e.link?.["@_href"] ?? "")).toMatch(/^https:\/\/lenterabumi\.web\.id\/(gunung-api|kabar)\//);
      expect(Number.isNaN(Date.parse(String(e.updated ?? "")))).toBe(false);
    }
  });

  it("v0.6.0: GET /api/bmkg/peringatan-cuaca/peta mengekstrak poligon GeoJSON CAP BMKG (<area><polygon>) dengan atribusi terpisah 'BMKG'", async () => {
    const mockRss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <lastBuildDate>Sun, 13 Dec 2026 11:00:00 +0000</lastBuildDate>
    <item>
      <title>Hujan Lebat disertai Petir di DI Yogyakarta</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/DIY999_alert.xml</link>
      <description>Hujan lebat di Sleman.</description>
      <guid>cap-diy-999</guid>
      <pubDate>Sun, 13 Dec 2026 18:00:00 +0700</pubDate>
    </item>
    <item>
      <title>Hujan Lebat di Riau</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/RIA999_alert.xml</link>
      <description>Hujan lebat di Riau.</description>
      <guid>cap-ria-999</guid>
      <pubDate>Sun, 13 Dec 2026 18:05:00 +0700</pubDate>
    </item>
  </channel>
</rss>`;

    const mockCapDiy = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>cap-diy-999</identifier>
  <sent>2026-12-13T18:00:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat dan Petir</event>
    <severity>Severe</severity>
    <effective>2026-12-13T18:00:00+07:00</effective>
    <expires>2099-12-31T23:59:00+07:00</expires>
    <headline>Hujan Lebat disertai Petir di DI Yogyakarta</headline>
    <description>Hujan lebat di Sleman dan Bantul.</description>
    <web>https://nowcasting.bmkg.go.id/infografis/DIY/alert.jpg</web>
    <area>
      <areaDesc>DI Yogyakarta</areaDesc>
      <polygon>-7.600,110.300 -7.600,110.500 -7.800,110.500 -7.800,110.300 -7.600,110.300</polygon>
    </area>
  </info>
</alert>`;

    const mockCapRiau = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>cap-ria-999</identifier>
  <sent>2026-12-13T18:05:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat</event>
    <severity>Moderate</severity>
    <effective>2026-12-13T18:05:00+07:00</effective>
    <expires>2099-12-31T23:59:00+07:00</expires>
    <headline>Hujan Lebat di Riau</headline>
    <description>Hujan lebat di sebagian wilayah Riau.</description>
    <area>
      <areaDesc>Riau</areaDesc>
      <polygon>-0.486,102.600 -0.515,102.510 -0.449,102.512 -0.486,102.600</polygon>
      <polygon>0.100,101.200 0.200,101.300 0.150,101.400</polygon>
    </area>
  </info>
</alert>`;

    const ctx = await createTestApp({
      bmkgFetchImpl: async (input) => {
        const u = String(input);
        if (u.includes("DIY999_alert.xml")) return new Response(mockCapDiy, { status: 200 });
        if (u.includes("RIA999_alert.xml")) return new Response(mockCapRiau, { status: 200 });
        return new Response(mockRss, { status: 200 });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // 1. Seluruh poligon aktif se-Indonesia
    const resAll = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca/peta",
    });
    expect(resAll.statusCode).toBe(200);
    const bodyAll = resAll.json();
    expect(bodyAll.meta.sumber).toBe("BMKG");
    expect(bodyAll.data.totalAktif).toBe(2);
    expect(bodyAll.data.peringatan.length).toBe(2);

    const diy = bodyAll.data.peringatan.find((p: { id: string }) => p.id === "cap-diy-999");
    expect(diy.poligon.length).toBe(1);
    expect(diy.poligon[0].type).toBe("Polygon");
    // GeoJSON urutan [lng, lat] dan ring tertutup!
    expect(diy.poligon[0].coordinates[0][0]).toEqual([110.3, -7.6]);
    expect(diy.poligon[0].coordinates[0][0]).toEqual(
      diy.poligon[0].coordinates[0][diy.poligon[0].coordinates[0].length - 1],
    );

    const riau = bodyAll.data.peringatan.find((p: { id: string }) => p.id === "cap-ria-999");
    expect(riau.poligon.length).toBe(2);
    // Poligon kedua yang belum tertutup di XML harus otomatis ditutup!
    const ring2 = riau.poligon[1].coordinates[0];
    expect(ring2[0]).toEqual(ring2[ring2.length - 1]);

    // 2. Filter opsional ?provinsi=DIY (pakai alias provinsi, 0 fetch baru)
    const resDiy = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca/peta?provinsi=DIY",
    });
    expect(resDiy.statusCode).toBe(200);
    expect(resDiy.json().data.totalAktif).toBe(1);
    expect(resDiy.json().data.peringatan[0].id).toBe("cap-diy-999");

    // 3. Parameter query asing ditolak 400
    const resBad = await ctx.app.inject({
      method: "GET",
      url: "/api/bmkg/peringatan-cuaca/peta?lat=-7.5",
    });
    expect(resBad.statusCode).toBe(400);
    v02Validator.assertMatches("respons-gagal.schema.json", resBad.json());
  });
});
