import { describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/db/sqlite.js";
import { sha256Hex } from "../src/security/crypto.js";

describe("Pemusnahan Data NDA H+7 (purgeNdaData)", () => {
  it("menghapus cache_entries, auth_tokens, dan worker_state secara menyeluruh", async () => {
    const repo = new SqliteRepository(":memory:");
    await repo.init();
    try {
      const nowIso = new Date().toISOString();
      await repo.setCache({
        cacheKey: "v2:volcano:list",
        payloadJson: "[]",
        fetchedAt: nowIso,
        sourceUpdatedAt: nowIso,
        expiresAt: nowIso,
        tautanSumber: "https://magma.esdm.go.id",
      });
      await repo.saveAuthTokenSuccess("magma", "v1:iv:tag:ct", nowIso, nowIso);
      await repo.setWorkerState("snapshot:volcano_levels", { merapi: 3 });
      await repo.upsertSubscription({
        id: "123e4567-e89b-42d3-a456-426614174000",
        endpointHash: sha256Hex("https://web.push.apple.com/x"),
        endpoint: "https://web.push.apple.com/x",
        p256dh: "p",
        authKey: "a",
        lokasiJenis: "kecamatan",
        latRounded: null,
        lngRounded: null,
        idKecamatan: "340409",
        kabupaten: "KABUPATEN SLEMAN",
        provinsi: "DI YOGYAKARTA",
        wilayah: "Kec. Cangkringan, Kab. Sleman",
        ringkasanZona: null,
        krbVolcanoCode: null,
        krbVolcanoName: null,
        krbTingkat: null,
        inTsunamiZone: false,
        jenis: ["gunung-api"],
        menerimaGempa: false,
        nowIso,
      });

      const summary = await repo.purgeNdaData(false);
      expect(summary.cacheEntriesDeleted).toBe(1);
      expect(summary.authTokensDeleted).toBe(1);
      expect(summary.workerStateDeleted).toBe(1);
      expect(summary.pushSubscriptionsDeleted).toBe(0);

      expect(await repo.getCache("v2:volcano:list")).toBeNull();
      expect(await repo.getAuthToken("magma")).toBeNull();
      expect(await repo.getWorkerState("snapshot:volcano_levels")).toBeNull();
      expect((await repo.listAllSubscriptions()).length).toBe(1);

      const fullSummary = await repo.purgeNdaData(true);
      expect(fullSummary.pushSubscriptionsDeleted).toBe(1);
      expect((await repo.listAllSubscriptions()).length).toBe(0);
    } finally {
      await repo.close();
    }
  });
});
