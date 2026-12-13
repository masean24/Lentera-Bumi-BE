import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { MOCK_STATUS_DATE, MOCK_VOLCANO_LIST } from "../src/magma/mockUpstream.js";
import { normalizePressReleaseDetail } from "../src/magma/normalizers.js";
import { summarizeOriginHazards } from "../src/routes/evakuasi.js";
import { sanitizeHtmlSafe, sanitizePressReleaseHtml } from "../src/security/html.js";
import type { HasilCekTitik } from "../src/types.js";
import {
  CONTRACTS_V04_DIR,
  createContractValidator,
  createTestApp,
} from "./helpers.js";

function utcDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function makeVarRow(params: {
  kode: string;
  nama: string;
  status: number;
  tanggal: string;
  slot: "0600" | "1200" | "1800" | "2400";
  guguran?: number;
  foto?: string | null;
}) {
  const ymd = params.tanggal.replace(/-/g, "");
  return {
    gunung_api: { code: params.kode, nama: params.nama, status: params.status },
    laporan_terakhir: {
      noticenumber: `${ymd}${params.slot}`,
      tanggal: params.tanggal,
      dibuat_oleh: `Pos Pengamatan ${params.nama}`,
      visual: {
        deskripsi: "Gunung api terlihat jelas.",
        lainnya: "-",
        foto: params.foto ?? null,
      },
      klimatologi: { deskripsi: "Cerah." },
      gempa: {
        deskripsi: [`${params.guguran ?? 5} kali gempa Guguran.`],
        grafik: "",
      },
      rekomendasi: "<ol><li>Patuhi rekomendasi PVMBG.</li></ol>",
    },
  };
}

describe("Perbaikan Audit BE v0.6.1", () => {
  const v02Validator = createContractValidator();
  const v04Validator = createContractValidator(CONTRACTS_V04_DIR);
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("1. [P0] /api/laporan-khusus/:route menerima slug >116 hingga 200 char (200 OK) dan >256 char mengembalikan RespGagal (bukan raw 414 Fastify)", async () => {
    const longSlug159 =
      "press-release-perkembangan-aktivitas-gunung-awu-provinsi-sulawesi-utara-periode-pengamatan-mingguan-desember-2026-tingkat-aktivitas-level-iii-siaga-resmi-pvmbg";
    expect(longSlug159.length).toBeGreaterThan(116);
    expect(longSlug159.length).toBeLessThanOrEqual(200);

    const ctx = await createTestApp({
      configOverrides: { magmaMode: "live", magmaBearerToken: "tok-test-pr" },
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.includes(`/api/v2/press-release/${longSlug159}`)) {
          return new Response(
            JSON.stringify({
              data: {
                id: "pr-awu-long-1",
                title: "Perkembangan Aktivitas Gunung Awu",
                route: longSlug159,
                letter_number: "99/BGV.01/2026",
                date: "2026-12-12T03:00:00Z",
                author: "PVMBG",
                volcano: { code: "AWU", name: "Awu" },
                thumbnail: "https://vsi.esdm.go.id/press/awu.jpg",
                content:
                  '<h2 onclick="evil()">Ringkasan Evaluasi</h2><p>Status <strong>Level III</strong>.</p><table border="1"><thead><tr><th style="color:red">Parameter</th><th>Nilai</th></tr></thead><tbody><tr><td>Guguran</td><td>12</td></tr></tbody></table><script>alert(1)</script>',
                categories: ["Gunung Api"],
                tags: ["Awu"],
                documents: [],
                maps: [],
                images: [],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Slug 159 karakter (>100 default Fastify & >116 live artikel) -> 200 OK + HTML tabel/heading aman
    const okRes = await ctx.app.inject({
      method: "GET",
      url: `/api/laporan-khusus/${longSlug159}`,
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = okRes.json();
    expect(okBody.data.route).toBe(longSlug159);
    expect(okBody.data.contentHtml).toContain("<h2>Ringkasan Evaluasi</h2>");
    expect(okBody.data.contentHtml).toContain("<table><thead><tr><th>Parameter</th><th>Nilai</th></tr></thead><tbody><tr><td>Guguran</td><td>12</td></tr></tbody></table>");
    expect(okBody.data.contentHtml).not.toContain("<script>");
    expect(okBody.data.contentHtml).not.toContain("onclick");
    expect(okBody.data.contentHtml).not.toContain("border=");
    expect(okBody.data.contentHtml).not.toContain("style=");

    // Slug 210 karakter (>200 routeSlugSchema, <=256 router maxParamLength) -> 400 RespGagal
    const slug210 = "a".repeat(210);
    const res210 = await ctx.app.inject({
      method: "GET",
      url: `/api/laporan-khusus/${slug210}`,
    });
    expect(res210.statusCode).toBe(400);
    v02Validator.assertMatches("respons-gagal.schema.json", res210.json());
    expect(res210.json().galat.kode).toBe("MASUKAN_TIDAK_SAH");
    expect(res210.json().galat.pesan).toContain("Slug laporan khusus");

    // Slug 300 karakter (>256 Fastify maxParamLength) -> RespGagal terstandarisasi lewat frameworkErrors
    const slug300 = "b".repeat(300);
    const res300 = await ctx.app.inject({
      method: "GET",
      url: `/api/laporan-khusus/${slug300}`,
    });
    expect(res300.statusCode).toBe(400);
    v02Validator.assertMatches("respons-gagal.schema.json", res300.json());
    expect(res300.json().galat.kode).toBe("MASUKAN_TIDAK_SAH");
    expect(res300.json().galat.pesan).toContain("Parameter URL melebihi panjang maksimum");
  });

  it("2. [P1] POST /api/evakuasi/titik-aman (jalan-kaki) memakai OSRM_FOOT_BASE_URL, menjaga guard > 2.2 m/s -> null, & fallback aman bila foot OSRM gagal", async () => {
    const cfg = loadConfig({ NODE_ENV: "test" });
    expect(cfg.osrmFootBaseUrl).toBe("https://routing.openstreetmap.de/routed-foot");
    expect(cfg.osrmBaseUrl).toBe("https://router.project-osrm.org");

    const customCfg = loadConfig({
      NODE_ENV: "test",
      OSRM_FOOT_BASE_URL: "https://foot.example.org/routed-foot/",
    });
    expect(customCfg.osrmFootBaseUrl).toBe("https://foot.example.org/routed-foot");

    // A. OSRM foot mengembalikan kecepatan jalan kaki realistis (4000 m / 2880 dtk = 1,39 m/s <= 2,2)
    const calledUrlsA: string[] = [];
    const ctxWalkOk = await createTestApp({
      evakuasiFetchImpl: async (input) => {
        const u = String(input);
        calledUrlsA.push(u);
        if (u.includes("routed-foot/route/v1/foot/")) {
          return new Response(
            JSON.stringify({
              code: "Ok",
              routes: [
                {
                  distance: 4000,
                  duration: 2880, // 48 menit (~5 km/jam)
                  geometry: {
                    type: "LineString",
                    coordinates: [
                      [110.44, -7.58],
                      [110.48, -7.62],
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    cleanups.push(async () => {
      await ctxWalkOk.app.close();
      await ctxWalkOk.repo.close();
    });

    const resWalkOk = await ctxWalkOk.app.inject({
      method: "POST",
      url: "/api/evakuasi/titik-aman",
      payload: { lat: -7.58, lng: 110.44, mode: "jalan-kaki" },
    });
    expect(resWalkOk.statusCode).toBe(200);
    const bodyWalkOk = resWalkOk.json();
    v04Validator.assertMatches("POST.evakuasi.titik-aman.schema.json", bodyWalkOk);
    expect(calledUrlsA.some((u) => u.startsWith("https://routing.openstreetmap.de/routed-foot/route/v1/foot/"))).toBe(true);
    expect(calledUrlsA.some((u) => u.startsWith("https://router.project-osrm.org/route/v1/"))).toBe(false);
    expect(bodyWalkOk.data.ruteUtama.sumberRouting).toBe("OSRM (OpenStreetMap)");
    expect(bodyWalkOk.data.ruteUtama.jarakKm).toBe(4);
    expect(bodyWalkOk.data.ruteUtama.estimasiMenit).toBe(48);

    // B. Sanity guard: OSRM foot error -> fallback ke OSRM_BASE_URL yang membalas kecepatan mobil (16500 m / 1260 dtk = 13,1 m/s > 2,2) -> estimasiMenit wajib null!
    const calledUrlsB: string[] = [];
    const ctxWalkFallbackGuard = await createTestApp({
      evakuasiFetchImpl: async (input) => {
        const u = String(input);
        calledUrlsB.push(u);
        if (u.includes("routing.openstreetmap.de/routed-foot")) {
          return new Response("Service Unavailable", { status: 503 });
        }
        if (u.includes("router.project-osrm.org/route/v1/foot/")) {
          return new Response(
            JSON.stringify({
              code: "Ok",
              routes: [
                {
                  distance: 16500,
                  duration: 1260, // 21 menit -> ~47 km/jam (mustahil jalan kaki!)
                  geometry: {
                    type: "LineString",
                    coordinates: [
                      [110.44, -7.58],
                      [110.52, -7.66],
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    cleanups.push(async () => {
      await ctxWalkFallbackGuard.app.close();
      await ctxWalkFallbackGuard.repo.close();
    });

    const resWalkGuard = await ctxWalkFallbackGuard.app.inject({
      method: "POST",
      url: "/api/evakuasi/titik-aman",
      payload: { lat: -7.58, lng: 110.44, mode: "jalan-kaki" },
    });
    expect(resWalkGuard.statusCode).toBe(200);
    const bodyWalkGuard = resWalkGuard.json();
    v04Validator.assertMatches("POST.evakuasi.titik-aman.schema.json", bodyWalkGuard);
    expect(calledUrlsB.some((u) => u.includes("routing.openstreetmap.de/routed-foot"))).toBe(true);
    expect(calledUrlsB.some((u) => u.includes("router.project-osrm.org/route/v1/foot/"))).toBe(true);
    expect(bodyWalkGuard.data.ruteUtama.sumberRouting).toBe("OSRM (OpenStreetMap)");
    expect(bodyWalkGuard.data.ruteUtama.jarakKm).toBe(16.5);
    expect(bodyWalkGuard.data.ruteUtama.estimasiMenit).toBeNull();
  });

  it("3. [P1] tren-gempa: transisi=[] bila status konstan, paginasi berbatas maks 4 halaman + cache per halaman, & berhenti dini di cutoffDateStr", async () => {
    const requestedVarPages: number[] = [];
    const ctx = await createTestApp({
      configOverrides: { magmaMode: "live", magmaBearerToken: "tok-test-tren" },
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.pathname.endsWith("/api/v2/volcano/list")) {
          return new Response(JSON.stringify(MOCK_VOLCANO_LIST), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/list/status-date")) {
          return new Response(JSON.stringify(MOCK_STATUS_DATE), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/var/MER")) {
          const page = Number(u.searchParams.get("page") ?? "1");
          requestedVarPages.push(page);
          // 6 halaman total, tiap halaman 4 hari berturut-turut, semua Level 3 (status konstan!)
          const baseOffset = (page - 1) * 4;
          const items = [0, 1, 2, 3].map((idx) =>
            makeVarRow({
              kode: "MER",
              nama: "Merapi",
              status: 3,
              tanggal: utcDaysAgo(baseOffset + idx),
              slot: "1200",
              guguran: 10 + page,
            }),
          );
          return new Response(
            JSON.stringify({
              data: items,
              meta: { current_page: page, last_page: 6, total: 24 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        // Visual / helicorder / ven kosong agar fokus ke VAR
        return new Response(JSON.stringify({ data: [], meta: { current_page: 1, last_page: 0, total: 0 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // A. hari=30 -> ambil maksimal 4 halaman (p1..p4), mencakup 16 hari, & transisi=[] karena semua Level 3
    const res30 = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/tren-gempa?hari=30",
    });
    expect(res30.statusCode).toBe(200);
    const body30 = res30.json();
    expect(requestedVarPages).toEqual([1, 2, 3, 4]);
    expect(body30.data.jumlahGuguranPerHari.length).toBe(16);
    expect(body30.data.riwayatStatus.transisi).toEqual([]);

    // Pastikan setiap halaman tersimpan di cache DB dengan kunci v2:volcano:var:MER:p{1..4}
    for (const p of [1, 2, 3, 4]) {
      const cached = await ctx.repo.getCache(`v2:volcano:var:MER:p${p}`);
      expect(cached).not.toBeNull();
    }
    expect(await ctx.repo.getCache("v2:volcano:var:MER:p5")).toBeNull();

    // B. Berhenti dini di cutoffDateStr: hari=2 dengan halaman 1 berisi hari 0..3 -> hanya fetch halaman 1!
    const earlyPages: number[] = [];
    const ctxEarly = await createTestApp({
      configOverrides: { magmaMode: "live", magmaBearerToken: "tok-test-early" },
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.pathname.endsWith("/api/v2/volcano/list")) {
          return new Response(JSON.stringify(MOCK_VOLCANO_LIST), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/list/status-date")) {
          return new Response(JSON.stringify(MOCK_STATUS_DATE), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/var/SMR")) {
          const page = Number(u.searchParams.get("page") ?? "1");
          earlyPages.push(page);
          const items = [0, 1, 2, 3].map((idx) =>
            makeVarRow({
              kode: "SMR",
              nama: "Semeru",
              status: idx >= 2 ? 2 : 3, // perubahan nyata Level 2 -> Level 3
              tanggal: utcDaysAgo(idx),
              slot: "1200",
            }),
          );
          return new Response(
            JSON.stringify({
              data: items,
              meta: { current_page: page, last_page: 5, total: 20 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ data: [], meta: { current_page: 1, last_page: 0, total: 0 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    cleanups.push(async () => {
      await ctxEarly.app.close();
      await ctxEarly.repo.close();
    });

    const res2 = await ctxEarly.app.inject({
      method: "GET",
      url: "/api/gunung-api/SMR/tren-gempa?hari=2",
    });
    expect(res2.statusCode).toBe(200);
    expect(earlyPages).toEqual([1]); // Berhenti dini karena item hari ke-3 < cutoffDateStr!
    // Perubahan status nyata (Level 2 -> Level 3 dalam jendela 2 hari) tetap dipertahankan!
    expect(res2.json().data.riwayatStatus.transisi.length).toBe(2);
    expect(res2.json().data.riwayatStatus.transisi[0].level.angka).toBe(2);
    expect(res2.json().data.riwayatStatus.transisi[1].level.angka).toBe(3);
  });

  it("4. [P1] mawar-abu: paginasi berbatas maks 5 halaman (75 VONA), cache 24 jam, & berhenti dini di totalPages", async () => {
    const requestedVonaPages: number[] = [];
    const ctx = await createTestApp({
      configOverrides: { magmaMode: "live", magmaBearerToken: "tok-test-vona" },
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.pathname.endsWith("/api/v2/volcano/list")) {
          return new Response(JSON.stringify(MOCK_VOLCANO_LIST), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/list/status-date")) {
          return new Response(JSON.stringify(MOCK_STATUS_DATE), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/vona/filter")) {
          const code = u.searchParams.get("code");
          const page = Number(u.searchParams.get("page") ?? "1");
          requestedVonaPages.push(page);
          const lastPage = code === "SMR" ? 7 : 2;
          const items = Array.from({ length: 15 }, (_, idx) => ({
            uuid: `${code}-p${page}-${idx}`,
            noticenumber: `2026${code}${page}${idx}`,
            cu_code: idx % 3 === 0 ? "ORANGE" : "YELLOW",
            vch_other: idx % 2 === 0 ? "Southwest" : "West",
            description: "Ash plume observed.",
          }));
          return new Response(
            JSON.stringify({
              data: items,
              meta: { current_page: page, last_page: lastPage, total: lastPage * 15 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // SMR punya 7 halaman -> dibatasi tepat 5 halaman = 75 VONA
    const resSmr = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/SMR/mawar-abu",
    });
    expect(resSmr.statusCode).toBe(200);
    expect(requestedVonaPages).toEqual([1, 2, 3, 4, 5]);
    expect(resSmr.json().data.totalVona).toBe(75);
    expect(await ctx.repo.getCache("v2:volcano:vona:mawar-abu:SMR")).not.toBeNull();
    expect(await ctx.repo.getCache("v2:volcano:vona:mawar-abu:SMR:p5")).not.toBeNull();
    expect(await ctx.repo.getCache("v2:volcano:vona:mawar-abu:SMR:p6")).toBeNull();

    // Panggilan kedua sepenuhnya dari cache (0 panggilan upstream tambahan)
    requestedVonaPages.length = 0;
    const resSmrCached = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/SMR/mawar-abu",
    });
    expect(resSmrCached.statusCode).toBe(200);
    expect(requestedVonaPages).toEqual([]);
    expect(resSmrCached.json().data.totalVona).toBe(75);

    // MER hanya punya 2 halaman -> berhenti dini di halaman 2 = 30 VONA
    const resMer = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/mawar-abu",
    });
    expect(resMer.statusCode).toBe(200);
    expect(requestedVonaPages).toEqual([1, 2]);
    expect(resMer.json().data.totalVona).toBe(30);
  });

  it("5. [P1] sanitizePressReleaseHtml mempertahankan h2-h4 & table tanpa atribut/skrip, sementara sanitizeHtmlSafe VAR tetap ketat", () => {
    const rawHtml =
      '<h2 class="title" onclick="xss()">Evaluasi</h2><h3>Detail</h3><h4>Catatan</h4>' +
      '<table border="1" style="width:100%"><thead><tr><th colspan="2">Kolom</th></tr></thead>' +
      '<tbody><tr><td onclick="bad()">Isi <strong>penting</strong> &amp; <em>miring</em><br>baris</td></tr></tbody></table>' +
      '<ul><li>Butir</li></ul><script>alert("xss")</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">tautan</a>';

    const prClean = sanitizePressReleaseHtml(rawHtml);
    expect(prClean).toContain("<h2>Evaluasi</h2><h3>Detail</h3><h4>Catatan</h4>");
    expect(prClean).toContain(
      "<table><thead><tr><th>Kolom</th></tr></thead><tbody><tr><td>Isi <strong>penting</strong> &amp; <em>miring</em><br />baris</td></tr></tbody></table>",
    );
    expect(prClean).toContain("<ul><li>Butir</li></ul>");
    expect(prClean).not.toContain("<script");
    expect(prClean).not.toContain("<img");
    expect(prClean).not.toContain("<a ");
    expect(prClean).not.toContain("onclick");
    expect(prClean).not.toContain("style=");
    expect(prClean).not.toContain("border=");
    expect(prClean).not.toContain("colspan=");
    expect(prClean).not.toContain("javascript:");

    // sanitizeHtmlSafe (untuk VAR) tetap membuang h2-h4 dan table
    const varClean = sanitizeHtmlSafe(rawHtml);
    expect(varClean).not.toContain("<h2>");
    expect(varClean).not.toContain("<table>");
    expect(varClean).toContain("<strong>penting</strong>");
    expect(varClean).toContain("<ul><li>Butir</li></ul>");

    // normalizePressReleaseDetail memakai sanitizePressReleaseHtml
    const detail = normalizePressReleaseDetail(
      {
        id: "pr-1",
        route: "uji-tabel",
        title: "Uji Tabel",
        date: "2026-12-13",
        content: "<h2>Judul</h2><table><tbody><tr><td>Sel</td></tr></tbody></table><script>bad()</script>",
      },
      ["vsi.esdm.go.id"],
    );
    expect(detail.contentHtml).toBe("<h2>Judul</h2><table><tbody><tr><td>Sel</td></tr></tbody></table>");
  });

  it("6. [P2] bahayaAsal tidak menduplikasi prefiks KRB/Zona Tsunami/Pemodelan, & GET /api/gunung-api/:kode/laporan memverifikasi foto 404 -> null", async () => {
    // A. Deduplikasi prefiks bahayaAsal
    const hasilRedundan: HasilCekTitik = {
      jenis: "titik",
      provinsi: "JAWA BARAT",
      kabupaten: "KOTA BANDUNG",
      krb: null,
      pemodelan: {
        nama: "Pemodelan Lahar Merapi",
        keterangan: "Area pemodelan",
      },
      gerakanTanah: {
        tingkat: "Zona Kerentanan Gerakan Tanah Tinggi",
        keterangan: "Keterangan asli PVMBG",
      },
      gempa: {
        kelas: "Kawasan Rawan Bencana Gempabumi Tinggi",
        keterangan: "> VIII MMI",
      },
      tsunami: {
        tingkat: "KRB Tsunami Rendah",
        wilayah: "Cilacap",
        tahun: "2024",
      },
      gunungTerdekat: [],
      rekomendasiHtml: null,
    };

    const sumRedundan = summarizeOriginHazards(hasilRedundan);
    expect(sumRedundan.asalDalamZonaBahaya).toBe(true);
    expect(sumRedundan.bahayaAsal).toEqual([
      "Pemodelan Lahar Merapi (bukan KRB)",
      "KRB Tsunami Rendah (Cilacap)",
      "Zona Kerentanan Gerakan Tanah Tinggi",
      "Kawasan Rawan Bencana Gempabumi Tinggi",
    ]);

    // Nilai singkat tanpa prefiks tetap mendapat prefiks yang jelas
    const hasilSingkat: HasilCekTitik = {
      jenis: "titik",
      provinsi: "DI YOGYAKARTA",
      kabupaten: "KABUPATEN BANTUL",
      krb: null,
      pemodelan: { nama: "Lahar Merapi", keterangan: "Area pemodelan" },
      gerakanTanah: { tingkat: "Tinggi", keterangan: "" },
      gempa: { kelas: "Tinggi", keterangan: "" },
      tsunami: { tingkat: "Tinggi", wilayah: "Pantai Selatan DIY", tahun: "2024" },
      gunungTerdekat: [],
      rekomendasiHtml: null,
    };
    const sumSingkat = summarizeOriginHazards(hasilSingkat);
    expect(sumSingkat.bahayaAsal).toEqual([
      "Pemodelan Lahar Merapi (bukan KRB)",
      "Zona Tsunami Tinggi (Pantai Selatan DIY)",
      "Kerentanan Gerakan Tanah Tinggi",
      "KRB Gempabumi Tinggi",
    ]);

    // B. Verifikasi HEAD foto pada GET /api/gunung-api/:kode/laporan (404 -> null, 200 -> /api/gambar, cache 10 mnt)
    const headCalls: string[] = [];
    const ctxLap = await createTestApp({
      configOverrides: { magmaMode: "live", magmaBearerToken: "tok-test-lap" },
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.pathname.endsWith("/api/v2/volcano/list")) {
          return new Response(JSON.stringify(MOCK_VOLCANO_LIST), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/list/status-date")) {
          return new Response(JSON.stringify(MOCK_STATUS_DATE), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.pathname.endsWith("/api/v2/volcano/var/MER")) {
          return new Response(
            JSON.stringify({
              data: [
                makeVarRow({
                  kode: "MER",
                  nama: "Merapi",
                  status: 3,
                  tanggal: "2026-12-13",
                  slot: "0600",
                  foto: "https://magma.vsi.esdm.go.id/img/ga/MER/missing-404.png",
                }),
                makeVarRow({
                  kode: "MER",
                  nama: "Merapi",
                  status: 3,
                  tanggal: "2026-12-12",
                  slot: "2400",
                  foto: "https://magma.vsi.esdm.go.id/img/ga/MER/valid-ok.jpg",
                }),
              ],
              meta: { current_page: 1, last_page: 1, total: 2 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
      headFetchImpl: async (input) => {
        const u = String(input);
        headCalls.push(u);
        if (u.includes("missing-404")) {
          return new Response(null, { status: 404 });
        }
        return new Response(null, {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": "54321" },
        });
      },
    });
    cleanups.push(async () => {
      await ctxLap.app.close();
      await ctxLap.repo.close();
    });

    const resLap1 = await ctxLap.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/laporan?halaman=1",
    });
    expect(resLap1.statusCode).toBe(200);
    const items1 = resLap1.json().data.item;
    expect(items1.length).toBe(2);
    expect(items1[0].foto).toBeNull();
    expect(items1[1].foto).toBe(
      `/api/gambar?u=${encodeURIComponent("https://magma.vsi.esdm.go.id/img/ga/MER/valid-ok.jpg")}`,
    );
    expect(headCalls.length).toBe(2);

    // Panggilan kedua memakai cache verifyImageExists 10 menit -> 0 HEAD tambahan!
    const resLap2 = await ctxLap.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER/laporan?halaman=1",
    });
    expect(resLap2.statusCode).toBe(200);
    expect(resLap2.json().data.item[0].foto).toBeNull();
    expect(headCalls.length).toBe(2);
  });
});
