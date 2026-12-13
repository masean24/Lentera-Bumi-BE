/**
 * Skrip penghangat arsip cache DB (Supabase PostgreSQL / SQLite) sebelum API key MAGMA
 * dinonaktifkan panitia setelah batas pengumpulan (Ketentuan Teknis 2.10 & arahan panitia 13 Des 2026).
 *
 * Cara pakai:
 *   npm run snapshot:warm
 *   WARM_BASE_URL=https://lenterabumi.web.id npm run snapshot:warm
 *
 * - Tidak memuat kredensial apa pun (memanggil endpoint publik/proxy aplikasi).
 * - Tidak mengirim/menyimpan koordinat pengguna (PRD R4 tetap utuh).
 * - Menjaga jeda sopan antar permintaan dan menghormati header Retry-After bila 429.
 */

const BASE_URL = (process.env.WARM_BASE_URL || "https://lenterabumi.web.id").replace(/\/+$/, "");
const DELAY_MS = Math.max(250, Number(process.env.WARM_DELAY_MS || "550") || 550);

const PRIORITY_VOLCANOES = [
  "AWU",
  "MER",
  "SMR",
  "KRA",
  "IBU",
  "KAR",
  "LEW",
  "SLM",
  "TKP",
  "BRO",
  "RIN",
  "SIN",
  "GNT",
  "PAP",
];

const PRIORITY_KABUPATEN_IDS = [
  "3404", // Kab. Sleman (Merapi)
  "3273", // Kota Bandung
  "3204", // Kab. Bandung
  "3301", // Kab. Cilacap
  "3508", // Kab. Lumajang (Semeru)
  "3308", // Kab. Magelang (Merapi)
  "3309", // Kab. Boyolali (Merapi)
  "3310", // Kab. Klaten (Merapi)
  "7271", // Kota Palu
  "7103", // Kab. Kep. Sangihe (Awu)
  "5107", // Kab. Karangasem (Agung)
  "5306", // Kab. Flores Timur (Lewotobi)
  "3202", // Kab. Sukabumi
  "3171", // Kota Jakarta Pusat
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let okCount = 0;
let failCount = 0;

async function warmGet<T = unknown>(endpointPath: string, attempt = 1): Promise<T | null> {
  const url = `${BASE_URL}${endpointPath}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    if (res.status === 429 && attempt <= 3) {
      const retrySec = Math.min(65, Math.max(2, Number(res.headers.get("retry-after") || "15")));
      console.log(`  [429] ${endpointPath} — menunggu ${retrySec} detik...`);
      await sleep(retrySec * 1000);
      return warmGet<T>(endpointPath, attempt + 1);
    }
    if (!res.ok) {
      failCount++;
      console.log(`  [FAIL ${res.status}] ${endpointPath}`);
      return null;
    }
    okCount++;
    return (await res.json()) as T;
  } catch (err) {
    failCount++;
    console.log(`  [ERR] ${endpointPath}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  } finally {
    await sleep(DELAY_MS);
  }
}

async function main(): Promise<void> {
  console.log(`=== Menghangatkan Arsip Cache Lentera Bumi ===`);
  console.log(`Target: ${BASE_URL} (jeda ${DELAY_MS} ms/permintaan)\n`);

  // 1. Master Gunung Api (69 gunung) & Kabar Terbaru & Statistik & Layer Peta
  const gunungRes = await warmGet<{
    data?: Array<{ kode: string | null; level?: { angka: number } }>;
  }>("/api/gunung-api");
  console.log(`[1/6] Gunung api: ${gunungRes?.data?.length ?? 0} entri`);

  await warmGet("/api/kabar-terbaru");
  await warmGet("/api/statistik?periode=7");
  await warmGet("/api/statistik?periode=1");
  await warmGet("/api/statistik?periode=30");
  await warmGet("/api/peta/layer");
  await warmGet("/api/bmkg/peringatan-cuaca/peta");
  await warmGet("/api/bmkg/gempa-terkini");
  console.log(`[2/6] Kabar terbaru, statistik (1/7/30), layer peta, & BMKG selesai`);

  // 2. Laporan Khusus (daftar + seluruh 15 detail)
  const lapsusList = await warmGet<{ data?: { item?: Array<{ route: string }> } }>(
    "/api/laporan-khusus?halaman=1",
  );
  const routes = (lapsusList?.data?.item ?? []).map((x) => x.route).filter(Boolean);
  for (const route of routes) {
    await warmGet(`/api/laporan-khusus/${encodeURIComponent(route)}`);
  }
  console.log(`[3/6] Laporan khusus: daftar + ${routes.length} detail selesai`);

  // 3. Gempa (halaman 1–2 + terbaru + 10 detail) & Gerakan Tanah (halaman 1 + 10 detail)
  const gempaP1 = await warmGet<{ data?: { item?: Array<{ id: string }> } }>("/api/gempa?halaman=1");
  await warmGet("/api/gempa?halaman=2");
  await warmGet("/api/gempa/terbaru");
  const gempaIds = (gempaP1?.data?.item ?? []).slice(0, 10).map((x) => x.id).filter(Boolean);
  for (const id of gempaIds) {
    await warmGet(`/api/gempa/${encodeURIComponent(id)}`);
  }

  const gmP1 = await warmGet<{ data?: { item?: Array<{ id: string }> } }>(
    "/api/gerakan-tanah?halaman=1",
  );
  const gmIds = (gmP1?.data?.item ?? []).slice(0, 10).map((x) => x.id).filter(Boolean);
  for (const id of gmIds) {
    await warmGet(`/api/gerakan-tanah/${encodeURIComponent(id)}`);
  }
  console.log(`[4/6] Gempa (${gempaIds.length} detail) & Gerakan Tanah (${gmIds.length} detail) selesai`);

  // 4. Gunung api prioritas (seluruh Level III–IV + gunung aktif utama)
  const highLevelCodes = (gunungRes?.data ?? [])
    .filter((g) => g.kode && (g.level?.angka ?? 1) >= 3)
    .map((g) => g.kode as string);
  const validCodes = new Set(
    (gunungRes?.data ?? []).map((g) => g.kode).filter((c): c is string => Boolean(c)),
  );
  const volcanoTargets = Array.from(
    new Set([...highLevelCodes, ...PRIORITY_VOLCANOES]),
  ).filter((c) => validCodes.size === 0 || validCodes.has(c));

  for (const kode of volcanoTargets) {
    await warmGet(`/api/gunung-api/${encodeURIComponent(kode)}`);
    await warmGet(`/api/gunung-api/${encodeURIComponent(kode)}/kamera`);
    await warmGet(`/api/gunung-api/${encodeURIComponent(kode)}/tren-gempa?hari=30`);
    await warmGet(`/api/gunung-api/${encodeURIComponent(kode)}/mawar-abu`);
  }
  console.log(`[5/6] ${volcanoTargets.length} gunung prioritas (detail, kamera, tren-gempa, mawar-abu) selesai`);

  // 5. Wilayah administratif (seluruh provinsi + kabupaten tiap provinsi + kecamatan kunci)
  const provRes = await warmGet<{ data?: Array<{ id: string }> }>("/api/wilayah/provinsi");
  const provIds = (provRes?.data ?? []).map((p) => p.id).filter(Boolean);
  for (const pid of provIds) {
    await warmGet(`/api/wilayah/provinsi/${encodeURIComponent(pid)}/kabupaten`);
  }
  for (const kid of PRIORITY_KABUPATEN_IDS) {
    await warmGet(`/api/wilayah/kabupaten/${encodeURIComponent(kid)}/kecamatan`);
  }
  console.log(
    `[6/6] Wilayah: ${provIds.length} provinsi (seluruh kabupaten) + ${PRIORITY_KABUPATEN_IDS.length} kabupaten kunci (kecamatan) selesai`,
  );

  console.log(`\n=== Selesai: ${okCount} berhasil (200 OK), ${failCount} gagal ===`);
  if (failCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Gagal menjalankan warm-cache:", err);
  process.exit(1);
});
