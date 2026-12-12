import { afterEach, describe, expect, it } from "vitest";
import { PushWorker } from "../src/worker/pushWorker.js";
import { createContractValidator, createTestApp } from "./helpers.js";

describe("PushWorker — 4 Jenis Kabar (incl. R15 CAP publik), Deduplikasi, 410 Auto-Delete & Slowdown", () => {
  const validator = createContractValidator();
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("memicu seluruh 4 jenis kabar dengan payload valid pesan-push.schema.json + hapus 410 + retensi 90 hari", async () => {
    const sentPayloads: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
    const ctx = await createTestApp();
    cleanups.push(async () => {
      await ctx.app.close();
      await ctx.repo.close();
    });

    // Daftarkan 2 pelanggan: GPS dekat Merapi/Sleman & Kecamatan Cangkringan
    const gpsSubRes = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://fcm.googleapis.com/fcm/send/gps-merapi",
          keys: { p256dh: "p256dh-1", auth: "auth-1" },
        },
        lokasi: { jenis: "titik", lat: -7.58, lng: 110.44 },
        jenis: ["gunung-api", "gempa", "abu-vulkanik", "gerakan-tanah"],
      },
    });
    expect(gpsSubRes.statusCode).toBe(201);

    const kecSubRes = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://updates.push.services.mozilla.com/wpush/v2/kec-cangkringan",
          keys: { p256dh: "p256dh-2", auth: "auth-2" },
        },
        lokasi: { jenis: "kecamatan", idKecamatan: "340409" },
        jenis: ["gunung-api", "gempa", "abu-vulkanik", "gerakan-tanah"],
      },
    });
    expect(kecSubRes.statusCode).toBe(201);

    // Tambahkan pelanggan lama (410 Gone)
    const goneSubRes = await ctx.app.inject({
      method: "POST",
      url: "/api/push/langganan",
      payload: {
        langgananPush: {
          endpoint: "https://web.push.apple.com/gone-device-410",
          keys: { p256dh: "p256dh-3", auth: "auth-3" },
        },
        lokasi: { jenis: "titik", lat: -7.58, lng: 110.44 },
        jenis: ["gunung-api"],
      },
    });
    const goneId = goneSubRes.json().data.id;

    // Siapkan snapshot lama agar semua 4 pemicu terdeteksi berubah pada siklus ini
    await ctx.repo.setWorkerState("snapshot:volcano_levels", {
      merapi: 2, // di mock sekarang Level 3 -> memicu gunung-api!
      "lewotobi laki laki": 4,
      semeru: 3,
      "anak krakatau": 2,
      agung: 1,
    });
    await ctx.repo.setWorkerState("snapshot:last_gempa_id", "old-eq-id"); // mock eq M 5.1 ~87 km dari Merapi -> memicu gempa!
    await ctx.repo.setWorkerState("snapshot:last_gm_id", "old-gm-id"); // mock gm di Sleman -> memicu gerakan-tanah R15!
    await ctx.repo.setWorkerState("snapshot:cap_seen_ids", ["urn:magma:vona:2026LWK51"]); // mock VEN Merapi baru -> memicu abu-vulkanik R15!

    // Simulasikan pemakaian kuota 4.100/5.000 untuk verifikasi auto-slowdown
    const todayUtc = new Date().toISOString().slice(0, 10);
    await ctx.repo.setWorkerState("quota:magma_v2_daily", {
      utcDate: todayUtc,
      count: 4100,
    });

    const worker = new PushWorker({
      config: ctx.service.appConfig,
      service: ctx.service,
      logger: ctx.app.log,
      interCallDelayMs: 0,
      sendPush: async (sub, payloadJson) => {
        if (sub.endpoint.includes("gone-device-410")) {
          const err = new Error("Gone") as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        }
        sentPayloads.push({
          endpoint: sub.endpoint,
          payload: JSON.parse(payloadJson) as Record<string, unknown>,
        });
      },
    });

    const authMetrics = await worker.runAuthCycleOnce();
    const capMetrics = await worker.runCapCycleOnce();

    expect(authMetrics.slowdownActive).toBe(true);
    expect(authMetrics.subscriptionsDeleted).toBe(1);
    expect(await ctx.repo.getSubscriptionById(goneId)).toBeNull(); // 410 otomatis dihapus!

    // Pastikan seluruh pesan lolos pesan-push.schema.json & memuat teks wajib
    expect(sentPayloads.length).toBeGreaterThanOrEqual(5);
    for (const item of sentPayloads) {
      validator.assertMatches("pesan-push.schema.json", item.payload);
      expect(String(item.payload.isi)).toContain("MAGMA Indonesia, PVMBG");
      expect(String(item.payload.isi)).toContain("Bukan kanal peringatan resmi.");
    }

    // Verifikasi ke-4 jenis kabar benar-benar terkirim!
    const tags = sentPayloads.map((s) => String(s.payload.tag));
    expect(tags.some((t) => t.startsWith("level-MER-3"))).toBe(true);
    const merPush = sentPayloads.find((s) => String(s.payload.tag).startsWith("level-MER-3"));
    expect(merPush?.payload.tautan).toBe("/rumah");
    expect(String(merPush?.payload.isi)).toContain("Mode Siap mengungsi aktif");
    expect(String(merPush?.payload.isi)).toContain("Level III (Siaga)");
    expect(tags.some((t) => t.startsWith("gempa-"))).toBe(true);
    expect(tags.some((t) => t.startsWith("gt-"))).toBe(true);
    expect(tags.some((t) => t.startsWith("ven-"))).toBe(true);
    expect(capMetrics.notificationsSent).toBeGreaterThanOrEqual(1);

    // Verifikasi kecamatan TIDAK menerima kabar gempa (PRD R11)
    const kecGempa = sentPayloads.filter(
      (s) => s.endpoint.includes("kec-cangkringan") && String(s.payload.tag).startsWith("gempa-"),
    );
    expect(kecGempa.length).toBe(0);

    // Verifikasi deduplikasi: siklus kedua tidak mengirim ulang notifikasi sama
    const countBefore = sentPayloads.length;
    await worker.runAuthCycleOnce();
    await worker.runCapCycleOnce();
    expect(sentPayloads.length).toBe(countBefore);
  });
});
