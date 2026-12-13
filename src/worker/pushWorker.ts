import webPush from "web-push";
import type { AppConfig } from "../config.js";
import type { StoredPushSubscription } from "../db/repository.js";
import { parseCapAlert, parseCapFeed } from "../magma/capParser.js";
import type { MagmaLogger } from "../magma/client.js";
import {
  haversineKm,
  normalizeGempa,
  normalizeGerakanTanahListItem,
  normalizePagA,
  normalizeRegionToken,
  normalizeVolcanoNameKey,
  toWibIso,
  volcanoMatchesKabupaten,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import { createRedactedErrorSummary } from "../security/redact.js";
import { SUMBER_RESMI, type PesanPush, type Titik } from "../types.js";

const VOLCANO_LEVEL_RADIUS_KM = 25; // PRD R11
const EARTHQUAKE_RADIUS_KM = 150; // PRD R11
const ASH_FALL_RADIUS_KM = 50; // Keputusan R15 abu vulkanik
const LANDSLIDE_RADIUS_KM = 25; // Radius GPS gerakan tanah R15
const SUBSCRIPTION_INACTIVE_DAYS = 90; // PRD R11 retensi 90 hari
const QUOTA_SLOWDOWN_THRESHOLD = 4000; // PRD Lampiran A
const MIN_SLOWDOWN_INTERVAL_MS = 5 * 60 * 1000; // 5 menit

export type WebPushSender = (
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  },
  payloadJson: string,
) => Promise<void>;

export interface PushWorkerOptions {
  config: AppConfig;
  service: MagmaService;
  logger: MagmaLogger;
  sendPush?: WebPushSender;
  interCallDelayMs?: number;
}

export interface CycleMetrics {
  notificationsSent: number;
  subscriptionsDeleted: number;
  slowdownActive: boolean;
}

function pointInPolygon(point: Titik, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const yi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const yj = ring[j]![1]!;
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function modeSiagaRumahDariLevel(level: 1 | 2 | 3 | 4): string {
  switch (level) {
    case 4:
      return "Darurat";
    case 3:
      return "Siap mengungsi";
    case 2:
      return "Periksa";
    default:
      return "Bersiap";
  }
}

function formatWilayahRumahPush(kabupaten: string | null): string {
  if (!kabupaten || !kabupaten.trim()) return "di Siaga Rumah";
  const cleaned = kabupaten.trim().replace(/\s+/g, " ");
  const toTitle = (s: string) =>
    s
      .toLowerCase()
      .split(" ")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  if (/^kota\b/i.test(cleaned)) {
    return `untuk rumah di ${toTitle(cleaned)}`;
  }
  const withoutKab = cleaned.replace(/^kab(?:upaten)?\.?\s+/i, "");
  return `untuk rumah di Kab. ${toTitle(withoutKab)}`;
}

export function buildPushMessage(params: {
  judul: string;
  ringkas: string;
  jamTerbit: string;
  tautan: string;
  tag: string;
  waktuSumber: string;
}): PesanPush {
  const safeTautan = params.tautan.startsWith("/") ? params.tautan : "/";
  const isi = `${params.ringkas} · Sumber: ${SUMBER_RESMI} (${params.jamTerbit}). Bukan kanal peringatan resmi.`;
  return {
    judul: params.judul,
    isi,
    tautan: safeTautan,
    tag: params.tag,
    waktuSumber: params.waktuSumber,
  };
}

export class PushWorker {
  private readonly config: AppConfig;
  private readonly service: MagmaService;
  private readonly logger: MagmaLogger;
  private readonly sendPush: WebPushSender;
  private readonly interCallDelayMs: number;

  private authTimer: NodeJS.Timeout | null = null;
  private capTimer: NodeJS.Timeout | null = null;
  private running = false;
  private authBusy = false;
  private capBusy = false;

  constructor(options: PushWorkerOptions) {
    this.config = options.config;
    this.service = options.service;
    this.logger = options.logger;
    this.interCallDelayMs = options.interCallDelayMs ?? 3_500; // >= 3,5 detik sesuai Ketentuan Teknis 3.4

    if (options.sendPush) {
      this.sendPush = options.sendPush;
    } else {
      webPush.setVapidDetails(
        this.config.vapidSubject,
        this.config.vapidPublicKey,
        this.config.vapidPrivateKey,
      );
      this.sendPush = async (sub, payloadJson) => {
        await webPush.sendNotification(sub, payloadJson, { TTL: 3600, urgency: "high" });
      };
    }
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNextAuth(15_000);
    this.scheduleNextCap(20_000);
    this.logger.info(
      {
        authIntervalMs: this.config.pushAuthPollIntervalMs,
        capIntervalMs: this.config.pushCapPollIntervalMs,
      },
      "PushWorker terjadwal aktif (4 jenis kabar termasuk R15 CAP publik)",
    );
  }

  public stop(): void {
    this.running = false;
    if (this.authTimer) {
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
    if (this.capTimer) {
      clearTimeout(this.capTimer);
      this.capTimer = null;
    }
  }

  private scheduleNextAuth(delayMs: number): void {
    if (!this.running) return;
    this.authTimer = setTimeout(async () => {
      if (!this.running) return;
      let nextDelay = this.config.pushAuthPollIntervalMs;
      try {
        const res = await this.runAuthCycleOnce();
        if (res.slowdownActive) {
          nextDelay = Math.max(MIN_SLOWDOWN_INTERVAL_MS, this.config.pushAuthPollIntervalMs * 2);
        }
      } catch (err) {
        this.logger.error(
          { err: createRedactedErrorSummary(err) },
          "Siklus auth PushWorker mengalami galat",
        );
      } finally {
        this.scheduleNextAuth(nextDelay);
      }
    }, delayMs);
    this.authTimer.unref();
  }

  private scheduleNextCap(delayMs: number): void {
    if (!this.running) return;
    this.capTimer = setTimeout(async () => {
      if (!this.running) return;
      try {
        await this.runCapCycleOnce();
      } catch (err) {
        this.logger.error(
          { err: createRedactedErrorSummary(err) },
          "Siklus CAP publik PushWorker mengalami galat",
        );
      } finally {
        this.scheduleNextCap(this.config.pushCapPollIntervalMs);
      }
    }, delayMs);
    this.capTimer.unref();
  }

  private async delayBetweenCalls(): Promise<void> {
    if (this.interCallDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.interCallDelayMs));
    }
  }

  /**
   * Siklus Auth (/api/v2): cek perubahan level gunung api, kajian gempa baru,
   * tanggapan gerakan tanah baru (R15), serta pembersihan retensi 90 hari.
   */
  public async runAuthCycleOnce(): Promise<CycleMetrics> {
    if (this.authBusy) {
      return { notificationsSent: 0, subscriptionsDeleted: 0, slowdownActive: false };
    }
    this.authBusy = true;
    let notificationsSent = 0;
    let subscriptionsDeleted = 0;

    try {
      const repo = this.service.repository;
      const quotaUsed = await this.service.clientInstance.getDailyAuthQuotaCount();
      const slowdownActive = quotaUsed >= QUOTA_SLOWDOWN_THRESHOLD;

      const subscriptions = await repo.listAllSubscriptions();

      // 1. Pemicu P0: Level Gunung Api berubah
      const volcanoRes = await this.checkVolcanoLevelChanges(subscriptions);
      notificationsSent += volcanoRes.sent;
      subscriptionsDeleted += volcanoRes.deleted;

      await this.delayBetweenCalls();

      // 2. Pemicu P0: Kajian Gempa baru
      const eqRes = await this.checkLatestEarthquake(subscriptions);
      notificationsSent += eqRes.sent;
      subscriptionsDeleted += eqRes.deleted;

      await this.delayBetweenCalls();

      // 3. Pemicu P1 (R15): Tanggapan Gerakan Tanah baru (lewat ground-movement?page=1 agar tidak menaikkan hit)
      const gmRes = await this.checkLatestGroundMovement(subscriptions);
      notificationsSent += gmRes.sent;
      subscriptionsDeleted += gmRes.deleted;

      // 4. Retensi 90 hari & kebersihan cache > 7 hari
      const cutoff90d = new Date(
        Date.now() - SUBSCRIPTION_INACTIVE_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      const inactiveRemoved = await repo.purgeInactiveSubscriptions(cutoff90d);
      subscriptionsDeleted += inactiveRemoved;

      // Pertahankan arsip cache DB saat sumber MAGMA sedang tidak tersedia / kredensial nonaktif
      if (!this.service.clientInstance.isUpstreamDegraded()) {
        const cutoffCache7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        await repo.purgeExpiredCache(cutoffCache7d);
      }

      return { notificationsSent, subscriptionsDeleted, slowdownActive };
    } finally {
      this.authBusy = false;
    }
  }

  /**
   * Siklus CAP Publik (0 kuota /api/v2, setiap 60 detik):
   * Memicu R15 `abu-vulkanik` lewat /api/public/cap/feed + /cap/vona/* + /cap/ven/*.
   */
  public async runCapCycleOnce(): Promise<CycleMetrics> {
    if (this.capBusy) {
      return { notificationsSent: 0, subscriptionsDeleted: 0, slowdownActive: false };
    }
    this.capBusy = true;
    let notificationsSent = 0;
    let subscriptionsDeleted = 0;

    try {
      const repo = this.service.repository;
      const feedRes = await this.service.clientInstance.fetchPublicXml(
        "/api/public/cap/feed",
        {
          cacheKey: "pub:cap:feed",
          ttlMs: 55_000,
          staleThresholdMs: 15 * 60 * 1000,
        },
      );
      const entries = parseCapFeed(feedRes.payload);
      if (entries.length === 0) {
        return { notificationsSent: 0, subscriptionsDeleted: 0, slowdownActive: false };
      }

      const prevSeen = await repo.getWorkerState<string[]>("snapshot:cap_seen_ids");
      const currentIds = entries.map((e) => e.id);

      // Baseline awal: simpan snapshot tanpa spam notifikasi lama
      if (!prevSeen) {
        await repo.setWorkerState("snapshot:cap_seen_ids", currentIds.slice(0, 200));
        return { notificationsSent: 0, subscriptionsDeleted: 0, slowdownActive: false };
      }

      const seenSet = new Set(prevSeen);
      const newEntries = entries.filter((e) => !seenSet.has(e.id));
      if (newEntries.length === 0) {
        return { notificationsSent: 0, subscriptionsDeleted: 0, slowdownActive: false };
      }

      const subscriptions = await repo.listAllSubscriptions();
      const { entries: volcanoes } = await this.service.getVolcanoMaster();

      for (const entry of newEntries) {
        if (!entry.noticeOrUuid || (entry.kind !== "vona" && entry.kind !== "ven")) {
          continue;
        }
        await this.delayBetweenCalls();

        const detailPath =
          entry.kind === "vona"
            ? `/api/public/cap/vona/${encodeURIComponent(entry.noticeOrUuid)}`
            : `/api/public/cap/ven/${encodeURIComponent(entry.noticeOrUuid)}`;

        const alertXml = await this.service.clientInstance
          .fetchPublicXml(detailPath, {
            cacheKey: `pub:cap:${entry.kind}:${entry.noticeOrUuid}`,
            ttlMs: 10 * 60 * 1000,
            staleThresholdMs: 60 * 60 * 1000,
          })
          .catch(() => null);

        if (!alertXml) continue;
        const alert = parseCapAlert(alertXml.payload);
        if (!alert) continue;

        // Cocokkan gunung dari smithsonianId atau judul/areaDesc
        const matchedVolcano =
          volcanoes.find(
            (v) =>
              alert.smithsonianId !== null && v.smithsonianId === alert.smithsonianId,
          ) ??
          volcanoes.find((v) => {
            const hay = `${entry.title} ${alert.headline} ${alert.areaDesc ?? ""}`.toLowerCase();
            return hay.includes(v.ringkas.nama.toLowerCase());
          });

        const targets = subscriptions.filter((sub) => {
          if (!sub.jenis.includes("abu-vulkanik")) return false;
          if (matchedVolcano) {
            if (
              sub.krbVolcanoCode &&
              matchedVolcano.ringkas.kode &&
              sub.krbVolcanoCode === matchedVolcano.ringkas.kode
            ) {
              return true;
            }
            if (
              sub.kabupaten &&
              volcanoMatchesKabupaten(matchedVolcano.ringkas.kabupaten, sub.kabupaten)
            ) {
              return true;
            }
            if (sub.latRounded !== null && sub.lngRounded !== null) {
              const userPt: Titik = { lat: sub.latRounded, lng: sub.lngRounded };
              if (haversineKm(userPt, matchedVolcano.ringkas.titik) <= ASH_FALL_RADIUS_KM) {
                return true;
              }
            }
          }
          if (sub.latRounded !== null && sub.lngRounded !== null) {
            const userPt: Titik = { lat: sub.latRounded, lng: sub.lngRounded };
            if (alert.circle) {
              const d = haversineKm(userPt, {
                lat: alert.circle.lat,
                lng: alert.circle.lng,
              });
              if (d <= Math.max(ASH_FALL_RADIUS_KM, alert.circle.radiusKm)) return true;
            }
            if (alert.polygon?.coordinates[0]) {
              if (pointInPolygon(userPt, alert.polygon.coordinates[0])) return true;
            }
          }
          return false;
        });

        const volName = matchedVolcano?.ringkas.nama ?? alert.areaDesc ?? "Gunung Api";
        const color = alert.parameters["aviation_color_code"]?.toUpperCase();
        const judul =
          entry.kind === "vona"
            ? `Abu vulkanik ${volName}${color ? ` (${color})` : ""}`
            : `Informasi letusan ${volName}`;
        const ringkas = alert.description || alert.headline || entry.title;
        const waktuSumber = alert.sent || entry.updated || toWibIso();
        const jamTerbit = waktuSumber.slice(11, 16) || "terbaru";
        const tautan = matchedVolcano?.ringkas.kode
          ? `/gunung-api/${matchedVolcano.ringkas.kode}`
          : "/";
        const tag = `${entry.kind}-${entry.noticeOrUuid}`;

        const msg = buildPushMessage({
          judul,
          ringkas: ringkas.length > 140 ? `${ringkas.slice(0, 137)}…` : ringkas,
          jamTerbit,
          tautan,
          tag,
          waktuSumber,
        });

        const delivery = await this.deliverToTargets(targets, msg);
        notificationsSent += delivery.sent;
        subscriptionsDeleted += delivery.deleted;
      }

      const mergedSeen = Array.from(new Set([...currentIds, ...prevSeen])).slice(0, 200);
      await repo.setWorkerState("snapshot:cap_seen_ids", mergedSeen);

      return { notificationsSent, subscriptionsDeleted, slowdownActive: false };
    } finally {
      this.capBusy = false;
    }
  }

  private async checkVolcanoLevelChanges(
    subscriptions: StoredPushSubscription[],
  ): Promise<{ sent: number; deleted: number }> {
    const repo = this.service.repository;
    const { entries, meta } = await this.service.getVolcanoMaster();

    // Jangan kirim notifikasi perubahan status dari data arsip/kedaluwarsa (meta.basi = true)
    if (meta.basi) {
      return { sent: 0, deleted: 0 };
    }

    const currentSnapshot: Record<string, number> = {};
    for (const e of entries) {
      currentSnapshot[normalizeVolcanoNameKey(e.ringkas.nama)] = e.ringkas.level.angka;
    }

    const prevSnapshot = await repo.getWorkerState<Record<string, number>>(
      "snapshot:volcano_levels",
    );
    await repo.setWorkerState("snapshot:volcano_levels", currentSnapshot);

    if (!prevSnapshot) {
      return { sent: 0, deleted: 0 };
    }

    let sent = 0;
    let deleted = 0;

    for (const e of entries) {
      const key = normalizeVolcanoNameKey(e.ringkas.nama);
      const prevLevel = prevSnapshot[key];
      const currLevel = e.ringkas.level.angka;
      if (prevLevel === undefined || prevLevel === currLevel) continue;

      const arah = currLevel > prevLevel ? "naik ke" : "turun ke";
      const targets = subscriptions.filter((sub) => {
        if (!sub.jenis.includes("gunung-api")) return false;
        if (sub.krbVolcanoCode && e.ringkas.kode && sub.krbVolcanoCode === e.ringkas.kode) {
          return true;
        }
        if (
          sub.krbVolcanoName &&
          normalizeVolcanoNameKey(sub.krbVolcanoName) === key
        ) {
          return true;
        }
        if (sub.kabupaten && volcanoMatchesKabupaten(e.ringkas.kabupaten, sub.kabupaten)) {
          return true;
        }
        if (sub.latRounded !== null && sub.lngRounded !== null && e.ringkas.kode !== null) {
          const km = haversineKm(
            { lat: sub.latRounded, lng: sub.lngRounded },
            e.ringkas.titik,
          );
          if (km <= VOLCANO_LEVEL_RADIUS_KM) return true;
        }
        return false;
      });

      const waktuSumber = meta.diperbaruiSumber ?? meta.diambil;
      const jamTerbit = waktuSumber.slice(11, 16) || "terbaru";
      const modeNama = modeSiagaRumahDariLevel(e.ringkas.level.angka);
      const res = await this.deliverToTargets(targets, (sub) =>
        buildPushMessage({
          judul: `${e.ringkas.nama} ${arah} ${e.ringkas.level.teks}`,
          ringkas: `Status resmi ${e.ringkas.level.teks}. Mode ${modeNama} aktif ${formatWilayahRumahPush(sub.kabupaten)}`,
          jamTerbit,
          tautan: "/rumah",
          tag: `level-${e.ringkas.kode ?? key}-${currLevel}-${sub.id.slice(0, 6)}`,
          waktuSumber,
        }),
      );
      sent += res.sent;
      deleted += res.deleted;
    }

    return { sent, deleted };
  }

  private async checkLatestEarthquake(
    subscriptions: StoredPushSubscription[],
  ): Promise<{ sent: number; deleted: number }> {
    const repo = this.service.repository;
    const eqRes = await this.service.clientInstance.fetchAuthJson<Record<string, unknown>>(
      "/api/v2/earthquake-tsunami/latest",
      {},
      {
        cacheKey: "v2:eq:latest",
        ttlMs: 2 * 60 * 1000,
        staleThresholdMs: 15 * 60 * 1000,
      },
    );

    if (eqRes.meta.basi) {
      return { sent: 0, deleted: 0 };
    }

    const inner = (eqRes.payload.data ?? eqRes.payload) as Record<string, unknown>;
    if (!inner || !inner.id) return { sent: 0, deleted: 0 };

    const gempa = normalizeGempa(inner, this.service.appConfig.magmaImageHosts);
    const prevId = await repo.getWorkerState<string>("snapshot:last_gempa_id");
    await repo.setWorkerState("snapshot:last_gempa_id", gempa.id);

    if (!prevId || prevId === gempa.id) {
      return { sent: 0, deleted: 0 };
    }

    const targets = subscriptions.filter((sub) => {
      // PRD R11: Langganan kecamatan (menerimaGempa = false) tidak menerima kabar gempa
      if (!sub.menerimaGempa || !sub.jenis.includes("gempa")) return false;
      if (gempa.berpotensiTsunami && sub.inTsunamiZone) return true;
      if (sub.latRounded !== null && sub.lngRounded !== null) {
        const km = haversineKm(
          { lat: sub.latRounded, lng: sub.lngRounded },
          gempa.titik,
        );
        if (km <= EARTHQUAKE_RADIUS_KM) return true;
      }
      return false;
    });

    const jamTerbit = `${gempa.waktuKejadian.lokal.slice(11, 16)} ${gempa.waktuKejadian.zona}`;
    const tsunamiNote = gempa.berpotensiTsunami
      ? " Berpotensi tsunami — segera ikuti arahan resmi."
      : "";
    const msg = buildPushMessage({
      judul: `Kajian Gempa M ${gempa.magnitudo} · ${gempa.kotaTerdekat || gempa.lokasi}`,
      ringkas: `Kedalaman ${gempa.kedalamanKm} km di ${gempa.lokasi}.${tsunamiNote}`,
      jamTerbit,
      tautan: `/gempa/${gempa.id}`,
      tag: `gempa-${gempa.id}`,
      waktuSumber: gempa.waktuKejadian.iso ?? eqRes.meta.diambil,
    });

    return this.deliverToTargets(targets, msg);
  }

  private async checkLatestGroundMovement(
    subscriptions: StoredPushSubscription[],
  ): Promise<{ sent: number; deleted: number }> {
    const repo = this.service.repository;
    // Gunakan daftar halaman 1 (RISET T4: punya kabupaten_kota & koordinat tanpa menaikkan hit counter /latest)
    const gmRes = await this.service.clientInstance.fetchAuthJson<unknown>(
      "/api/v2/ground-movement",
      { page: 1 },
      {
        cacheKey: "v2:gm:list:p1",
        ttlMs: 10 * 60 * 1000,
        staleThresholdMs: 6 * 60 * 60 * 1000,
      },
    );
    if (gmRes.meta.basi) {
      return { sent: 0, deleted: 0 };
    }

    const pag = normalizePagA<Record<string, unknown>>(gmRes.payload, 1);
    const firstRaw = pag.items[0];
    if (!firstRaw) return { sent: 0, deleted: 0 };

    const latest = normalizeGerakanTanahListItem(
      firstRaw,
      this.service.appConfig.magmaImageHosts,
    );
    this.service.rememberGroundMovementItems([latest]);

    const prevId = await repo.getWorkerState<string>("snapshot:last_gm_id");
    await repo.setWorkerState("snapshot:last_gm_id", latest.id);

    if (!prevId || prevId === latest.id) {
      return { sent: 0, deleted: 0 };
    }

    const latestKab = normalizeRegionToken(latest.kabupaten);
    const targets = subscriptions.filter((sub) => {
      if (!sub.jenis.includes("gerakan-tanah")) return false;
      if (sub.kabupaten && latestKab) {
        const subKab = normalizeRegionToken(sub.kabupaten);
        if (subKab === latestKab || subKab.includes(latestKab) || latestKab.includes(subKab)) {
          return true;
        }
      }
      if (sub.latRounded !== null && sub.lngRounded !== null) {
        const km = haversineKm(
          { lat: sub.latRounded, lng: sub.lngRounded },
          latest.titik,
        );
        if (km <= LANDSLIDE_RADIUS_KM) return true;
      }
      return false;
    });

    const jamTerbit = `${latest.waktu.lokal.slice(11, 16)} ${latest.waktu.zona}`;
    const msg = buildPushMessage({
      judul: `Tanggapan Gerakan Tanah · ${latest.kabupaten || latest.provinsi}`,
      ringkas: `${latest.judul} di Kec. ${latest.kecamatan || "-"}, ${latest.kabupaten || "-"}`,
      jamTerbit,
      tautan: `/gerakan-tanah/${latest.id}`,
      tag: `gt-${latest.id}`,
      waktuSumber: latest.waktu.iso ?? gmRes.meta.diambil,
    });

    return this.deliverToTargets(targets, msg);
  }

  private async deliverToTargets(
    targets: StoredPushSubscription[],
    msgOrBuilder: PesanPush | ((sub: StoredPushSubscription) => PesanPush),
  ): Promise<{ sent: number; deleted: number }> {
    if (targets.length === 0) return { sent: 0, deleted: 0 };

    const repo = this.service.repository;
    const sentRegistry =
      (await repo.getWorkerState<string[]>("push:sent_dedup_keys")) ?? [];
    const sentSet = new Set(sentRegistry);

    let sent = 0;
    let deleted = 0;
    const nowIso = toWibIso();
    const deadEndpointHashes = new Set<string>();

    for (const sub of targets) {
      if (deadEndpointHashes.has(sub.endpointHash)) continue;
      const msg = typeof msgOrBuilder === "function" ? msgOrBuilder(sub) : msgOrBuilder;
      const dedupKey = `${sub.id}:${msg.tag}`;
      if (sentSet.has(dedupKey)) continue;

      try {
        await this.sendPush(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.authKey },
          },
          JSON.stringify(msg),
        );
        sent += 1;
        sentSet.add(dedupKey);
        await repo.updateSubscriptionLastMessage(sub.id, msg.judul, nowIso);
      } catch (err) {
        const statusCode =
          typeof (err as { statusCode?: number })?.statusCode === "number"
            ? (err as { statusCode: number }).statusCode
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          deadEndpointHashes.add(sub.endpointHash);
          const removed = await repo.deleteSubscriptionsByEndpointHash(sub.endpointHash);
          deleted += removed;
        } else {
          this.logger.warn(
            { err: createRedactedErrorSummary(err), statusCode },
            "Pengiriman Web Push gagal sementara",
          );
        }
      }
    }

    const updatedRegistry = Array.from(sentSet).slice(-1000);
    await repo.setWorkerState("push:sent_dedup_keys", updatedRegistry);
    return { sent, deleted };
  }
}
