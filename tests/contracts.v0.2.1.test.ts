import { afterEach, describe, expect, it } from "vitest";
import { buildPushMessage } from "../src/worker/pushWorker.js";
import { createContractValidator, createTestApp } from "./helpers.js";

describe("Kontrak v0.2.1 — Validasi 100% seluruh 18 JSON Schema (Ajv2020)", () => {
  const validator = createContractValidator();
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("memverifikasi seluruh 18 file schema tersedia dan tervalidasi penuh", async () => {
    expect(validator.schemaFiles.length).toBe(18);

    const validated = new Set<string>();
    const check = (file: string, payload: unknown) => {
      validator.assertMatches(file, payload);
      validated.add(file);
    };

    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // 1. GET.gunung-api.schema.json + meta.schema.json
    const resGunung = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api?minLevel=2",
    });
    expect(resGunung.statusCode).toBe(200);
    const bodyGunung = resGunung.json();
    check("GET.gunung-api.schema.json", bodyGunung);
    check("meta.schema.json", bodyGunung.meta);
    // Pastikan gunung tidak cocok tetap tampil dengan kode: null
    expect(bodyGunung.data.some((g: { kode: string | null }) => g.kode === null)).toBe(true);

    // 2. GET.gunung-api.kode.schema.json
    const resDetail = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/MER",
    });
    expect(resDetail.statusCode).toBe(200);
    const bodyDetail = resDetail.json();
    check("GET.gunung-api.kode.schema.json", bodyDetail);
    expect(bodyDetail.data.helicorder).toMatch(/^\/api\/gambar\?u=/);
    expect(bodyDetail.data.laporanTerakhir.foto).toMatch(/^\/api\/gambar\?u=/);
    expect(bodyDetail.data.laporanTerakhir.rekomendasiHtml).not.toContain("<script>");

    // 3. GET.wilayah.schema.json (provinsi, kabupaten, kecamatan)
    const resProv = await ctx.app.inject({ method: "GET", url: "/api/wilayah/provinsi" });
    expect(resProv.statusCode).toBe(200);
    check("GET.wilayah.schema.json", resProv.json());
    expect(resProv.json().meta.basi).toBe(false);

    const resKab = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/kabupaten?provinsi=34",
    });
    expect(resKab.statusCode).toBe(200);
    check("GET.wilayah.schema.json", resKab.json());

    const resKec = await ctx.app.inject({
      method: "GET",
      url: "/api/wilayah/kecamatan?kabupaten=3404",
    });
    expect(resKec.statusCode).toBe(200);
    check("GET.wilayah.schema.json", resKec.json());

    // 4. POST.cek-lokasi.body.schema.json & POST.cek-lokasi.schema.json
    const cekBodyMerapi = { lat: -7.58, lng: 110.44 };
    check("POST.cek-lokasi.body.schema.json", cekBodyMerapi);
    const resCek = await ctx.app.inject({
      method: "POST",
      url: "/api/cek-lokasi",
      payload: cekBodyMerapi,
    });
    expect(resCek.statusCode).toBe(200);
    const bodyCek = resCek.json();
    check("POST.cek-lokasi.schema.json", bodyCek);
    expect(bodyCek.data.krb?.tingkat).toBe(2);
    expect(bodyCek.data.gunungTerdekat.length).toBeGreaterThan(0);
    expect(bodyCek.data.gunungTerdekat.length).toBeLessThanOrEqual(3);

    // Uji titik pesisir (provinsi/kabupaten null & tsunami.tahun numerik -> string, pemodelan terpisah)
    const resCekPesisir = await ctx.app.inject({
      method: "POST",
      url: "/api/cek-lokasi",
      payload: { lat: -8.1, lng: 110.3 },
    });
    expect(resCekPesisir.statusCode).toBe(200);
    const bodyPesisir = resCekPesisir.json();
    check("POST.cek-lokasi.schema.json", bodyPesisir);
    expect(bodyPesisir.data.krb).toBeNull();
    expect(bodyPesisir.data.pemodelan?.nama).toContain("Pemodelan");
    expect(bodyPesisir.data.tsunami?.tahun).toBe("2024");

    // 5. GET.cek-lokasi.kecamatan.id.schema.json
    const resCekKec = await ctx.app.inject({
      method: "GET",
      url: "/api/cek-lokasi/kecamatan/340409",
    });
    expect(resCekKec.statusCode).toBe(200);
    const bodyCekKec = resCekKec.json();
    check("GET.cek-lokasi.kecamatan.id.schema.json", bodyCekKec);
    expect(bodyCekKec.data.gunungApi.some((g: { kode: string | null }) => g.kode === "MER")).toBe(true);
    expect(bodyCekKec.data.gerakanTanahTerbaru.length).toBeLessThanOrEqual(5);

    // 6. GET.gempa.schema.json, GET.gempa.terbaru.schema.json, GET.gempa.id.schema.json
    const resGempa = await ctx.app.inject({ method: "GET", url: "/api/gempa?halaman=1" });
    expect(resGempa.statusCode).toBe(200);
    check("GET.gempa.schema.json", resGempa.json());

    const resGempaTerbaru = await ctx.app.inject({ method: "GET", url: "/api/gempa/terbaru" });
    expect(resGempaTerbaru.statusCode).toBe(200);
    const eqId = resGempaTerbaru.json().data.id;
    check("GET.gempa.terbaru.schema.json", resGempaTerbaru.json());

    const resGempaId = await ctx.app.inject({ method: "GET", url: `/api/gempa/${eqId}` });
    expect(resGempaId.statusCode).toBe(200);
    check("GET.gempa.id.schema.json", resGempaId.json());

    // 7. GET.gerakan-tanah.schema.json & GET.gerakan-tanah.id.schema.json
    const resGt = await ctx.app.inject({
      method: "GET",
      url: "/api/gerakan-tanah?halaman=1&kabupaten=SLEMAN",
    });
    expect(resGt.statusCode).toBe(200);
    check("GET.gerakan-tanah.schema.json", resGt.json());

    const gtId = resGt.json().data.item[0].id;
    const resGtId = await ctx.app.inject({
      method: "GET",
      url: `/api/gerakan-tanah/${gtId}`,
    });
    expect(resGtId.statusCode).toBe(200);
    const bodyGtId = resGtId.json();
    check("GET.gerakan-tanah.id.schema.json", bodyGtId);
    // Quirk #4, #5, #6 & Kontrak v0.2.3 terverifikasi
    expect(bodyGtId.data.waktu.lokal).toBe("2026-12-08 16:30:00");
    expect(bodyGtId.data.kabupaten).toBe("Sleman");
    expect(bodyGtId.data.kerentanan).toBe("Menengah hingga Tinggi");

    // 8. GET.push.kunci-publik.schema.json
    const resPubKey = await ctx.app.inject({ method: "GET", url: "/api/push/kunci-publik" });
    expect(resPubKey.statusCode).toBe(200);
    check("GET.push.kunci-publik.schema.json", resPubKey.json());

    // 9. POST.push.langganan.body.schema.json & POST.push.langganan.schema.json
    const postPushBody = {
      langgananPush: {
        endpoint: "https://web.push.apple.com/Q_test_subscription_12345",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      },
      lokasi: { jenis: "titik" as const, lat: -7.581234, lng: 110.44321 },
      jenis: ["gunung-api", "gempa", "abu-vulkanik", "gerakan-tanah"] as const,
    };
    check("POST.push.langganan.body.schema.json", postPushBody);

    const resPushCreate = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: postPushBody,
    });
    expect(resPushCreate.statusCode).toBe(201);
    expect(resPushCreate.headers.location).toMatch(/^\/api\/push\/langganan\/[0-9a-f-]+$/);
    const createdSub = resPushCreate.json();
    check("POST.push.langganan.schema.json", createdSub);
    expect(createdSub.data.menerimaGempa).toBe(true);

    // 10. PATCH.push.langganan.id.body.schema.json + GET + DELETE
    const patchBody = {
      jenis: ["gunung-api", "gerakan-tanah"],
      lokasi: { jenis: "kecamatan", idKecamatan: "340409" },
    };
    check("PATCH.push.langganan.id.body.schema.json", patchBody);

    const resPushPatch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/push/langganan/${createdSub.data.id}`,
      payload: patchBody,
    });
    expect(resPushPatch.statusCode).toBe(200);
    check("POST.push.langganan.schema.json", resPushPatch.json());
    expect(resPushPatch.json().data.menerimaGempa).toBe(false);

    const resPushGet = await ctx.app.inject({
      method: "GET",
      url: `/api/push/langganan/${createdSub.data.id}`,
    });
    expect(resPushGet.statusCode).toBe(200);
    check("POST.push.langganan.schema.json", resPushGet.json());

    const resPushDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/push/langganan/${createdSub.data.id}`,
    });
    expect(resPushDelete.statusCode).toBe(204);
    expect(resPushDelete.body).toBe("");

    // 11. pesan-push.schema.json
    const pesan = buildPushMessage({
      judul: "Merapi naik ke Level IV (Awas)",
      ringkas: "Status aktivitas Gunung Merapi kini Level IV (Awas)",
      jamTerbit: "14:00 WIB",
      tautan: "/gunung-api/MER",
      tag: "level-MER-4",
      waktuSumber: "2026-12-10T14:00:00+07:00",
    });
    check("pesan-push.schema.json", pesan);

    // 12. respons-gagal.schema.json (400 & 404)
    const res404 = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api/ZZZ",
    });
    expect(res404.statusCode).toBe(404);
    check("respons-gagal.schema.json", res404.json());

    const res400 = await ctx.app.inject({
      method: "POST",
      url: "/api/cek-lokasi",
      payload: { lat: 45, lng: 110 },
    });
    expect(res400.statusCode).toBe(400);
    check("respons-gagal.schema.json", res400.json());

    // Pastikan SELURUH 18 file JSON Schema di contracts/v0.2.1/ telah tervalidasi!
    expect(Array.from(validated).sort()).toEqual(validator.schemaFiles);
  });

  it("menolak query ?dekat= pada GET /api/gunung-api (sesuai v0.2.1)", async () => {
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/gunung-api?dekat=-7.5,110.4",
    });
    expect(res.statusCode).toBe(400);
    validator.assertMatches("respons-gagal.schema.json", res.json());
  });
});
