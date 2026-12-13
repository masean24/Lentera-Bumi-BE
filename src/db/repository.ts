import type { JenisKabar } from "../types.js";

export const MAX_SUBSCRIPTIONS_PER_DEVICE = 3;

export interface CacheEntry {
  cacheKey: string;
  payloadJson: string;
  fetchedAt: string; // ISO
  sourceUpdatedAt: string | null; // ISO
  expiresAt: string; // ISO
  tautanSumber: string | null;
}

export interface AuthTokenRecord {
  provider: string;
  encryptedToken: string | null;
  tokenExpiresAt: string | null;
  lastLoginAt: string | null;
  lockOwner: string | null;
  lockUntil: string | null;
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
  updatedAt: string;
}

export interface StoredPushSubscription {
  id: string;
  endpointHash: string;
  endpoint: string;
  p256dh: string;
  authKey: string;
  lokasiJenis: "titik" | "kecamatan";
  latRounded: number | null;
  lngRounded: number | null;
  idKecamatan: string | null;
  kabupaten: string | null;
  provinsi: string | null;
  wilayah: string;
  ringkasanZona: string | null;
  krbVolcanoCode: string | null;
  krbVolcanoName: string | null;
  krbTingkat: number | null;
  inTsunamiZone: boolean;
  jenis: JenisKabar[];
  menerimaGempa: boolean;
  dibuat: string;
  lastActiveAt: string;
  kabarTerakhirJudul: string | null;
  kabarTerakhirWaktu: string | null;
}

export interface UpsertPushSubscriptionInput {
  id: string;
  endpointHash: string;
  endpoint: string;
  p256dh: string;
  authKey: string;
  lokasiJenis: "titik" | "kecamatan";
  latRounded: number | null;
  lngRounded: number | null;
  idKecamatan: string | null;
  kabupaten: string | null;
  provinsi: string | null;
  wilayah: string;
  ringkasanZona: string | null;
  krbVolcanoCode: string | null;
  krbVolcanoName: string | null;
  krbTingkat: number | null;
  inTsunamiZone: boolean;
  jenis: JenisKabar[];
  menerimaGempa: boolean;
  nowIso: string;
}

export interface UpdatePushSubscriptionInput {
  lokasiJenis?: "titik" | "kecamatan";
  latRounded?: number | null;
  lngRounded?: number | null;
  idKecamatan?: string | null;
  kabupaten?: string | null;
  provinsi?: string | null;
  wilayah?: string;
  ringkasanZona?: string | null;
  krbVolcanoCode?: string | null;
  krbVolcanoName?: string | null;
  krbTingkat?: number | null;
  inTsunamiZone?: boolean;
  jenis?: JenisKabar[];
  menerimaGempa?: boolean;
  nowIso: string;
}

export interface NdaPurgeSummary {
  cacheEntriesDeleted: number;
  authTokensDeleted: number;
  workerStateDeleted: number;
  pushSubscriptionsDeleted: number;
}

export interface StorageRepository {
  readonly driverName: "postgres" | "sqlite";

  init(): Promise<void>;
  close(): Promise<void>;

  // Cache
  getCache(cacheKey: string): Promise<CacheEntry | null>;
  setCache(entry: CacheEntry): Promise<void>;
  purgeExpiredCache(olderThanIso: string): Promise<number>;

  // Auth Token & Atomic Login Lock (kompatibel Supavisor Pooler :5432 & :6543)
  getAuthToken(provider: string): Promise<AuthTokenRecord | null>;
  withLoginLock<T>(
    provider: string,
    leaseMs: number,
    fn: (record: AuthTokenRecord) => Promise<T>,
  ): Promise<T>;
  saveAuthTokenSuccess(
    provider: string,
    encryptedToken: string,
    tokenExpiresAtIso: string | null,
    loginAtIso: string | null,
  ): Promise<void>;
  recordAuthFailure(
    provider: string,
    circuitOpenUntilIso: string | null,
    nowIso: string,
  ): Promise<void>;

  // Push Subscriptions
  upsertSubscription(
    input: UpsertPushSubscriptionInput,
  ): Promise<{ record: StoredPushSubscription; created: boolean }>;
  getSubscriptionById(id: string): Promise<StoredPushSubscription | null>;
  touchSubscription(id: string, nowIso: string): Promise<void>;
  updateSubscription(
    id: string,
    patch: UpdatePushSubscriptionInput,
  ): Promise<StoredPushSubscription | null>;
  deleteSubscriptionById(id: string): Promise<boolean>;
  deleteSubscriptionsByEndpointHash(endpointHash: string): Promise<number>;
  listAllSubscriptions(): Promise<StoredPushSubscription[]>;
  updateSubscriptionLastMessage(
    id: string,
    judul: string,
    waktuIso: string,
  ): Promise<void>;
  purgeInactiveSubscriptions(cutoffIso: string): Promise<number>;

  // Worker State
  getWorkerState<T>(stateKey: string): Promise<T | null>;
  setWorkerState<T>(stateKey: string, value: T): Promise<void>;

  // NDA H+7 Purge
  purgeNdaData(includePush?: boolean): Promise<NdaPurgeSummary>;
}
