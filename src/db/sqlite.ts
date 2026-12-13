import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AppError, type JenisKabar } from "../types.js";
import {
  MAX_SUBSCRIPTIONS_PER_DEVICE,
  type AuthTokenRecord,
  type CacheEntry,
  type NdaPurgeSummary,
  type StorageRepository,
  type StoredPushSubscription,
  type UpdatePushSubscriptionInput,
  type UpsertPushSubscriptionInput,
} from "./repository.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS cache_entries (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_updated_at TEXT NULL,
  expires_at TEXT NOT NULL,
  tautan_sumber TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_cache_entries_expires_at ON cache_entries (expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  provider TEXT PRIMARY KEY,
  encrypted_token TEXT NULL,
  token_expires_at TEXT NULL,
  last_login_at TEXT NULL,
  lock_owner TEXT NULL,
  lock_until TEXT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  circuit_open_until TEXT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint_hash TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  lokasi_jenis TEXT NOT NULL CHECK (lokasi_jenis IN ('titik', 'kecamatan')),
  lat_rounded REAL NULL,
  lng_rounded REAL NULL,
  id_kecamatan TEXT NULL,
  kabupaten TEXT NULL,
  provinsi TEXT NULL,
  wilayah TEXT NOT NULL,
  ringkasan_zona TEXT NULL,
  krb_volcano_code TEXT NULL,
  krb_volcano_name TEXT NULL,
  krb_tingkat INTEGER NULL,
  in_tsunami_zone INTEGER NOT NULL DEFAULT 0,
  jenis_json TEXT NOT NULL,
  menerima_gempa INTEGER NOT NULL DEFAULT 0,
  dibuat TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  kabar_terakhir_judul TEXT NULL,
  kabar_terakhir_waktu TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint_hash ON push_subscriptions (endpoint_hash);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_last_active ON push_subscriptions (last_active_at);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_krb_code ON push_subscriptions (krb_volcano_code);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_kabupaten ON push_subscriptions (kabupaten);

CREATE TABLE IF NOT EXISTS worker_state (
  state_key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

function mapAuthRow(row: Record<string, unknown>): AuthTokenRecord {
  return {
    provider: String(row.provider),
    encryptedToken: row.encrypted_token ? String(row.encrypted_token) : null,
    tokenExpiresAt: row.token_expires_at ? String(row.token_expires_at) : null,
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    lockOwner: row.lock_owner ? String(row.lock_owner) : null,
    lockUntil: row.lock_until ? String(row.lock_until) : null,
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    circuitOpenUntil: row.circuit_open_until ? String(row.circuit_open_until) : null,
    updatedAt: String(row.updated_at),
  };
}

function mapPushRow(row: Record<string, unknown>): StoredPushSubscription {
  return {
    id: String(row.id),
    endpointHash: String(row.endpoint_hash),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    authKey: String(row.auth_key),
    lokasiJenis: row.lokasi_jenis === "kecamatan" ? "kecamatan" : "titik",
    latRounded: row.lat_rounded !== null && row.lat_rounded !== undefined ? Number(row.lat_rounded) : null,
    lngRounded: row.lng_rounded !== null && row.lng_rounded !== undefined ? Number(row.lng_rounded) : null,
    idKecamatan: row.id_kecamatan ? String(row.id_kecamatan) : null,
    kabupaten: row.kabupaten ? String(row.kabupaten) : null,
    provinsi: row.provinsi ? String(row.provinsi) : null,
    wilayah: String(row.wilayah),
    ringkasanZona: row.ringkasan_zona ? String(row.ringkasan_zona) : null,
    krbVolcanoCode: row.krb_volcano_code ? String(row.krb_volcano_code) : null,
    krbVolcanoName: row.krb_volcano_name ? String(row.krb_volcano_name) : null,
    krbTingkat: row.krb_tingkat !== null && row.krb_tingkat !== undefined ? Number(row.krb_tingkat) : null,
    inTsunamiZone: Boolean(Number(row.in_tsunami_zone ?? 0)),
    jenis: JSON.parse(String(row.jenis_json)) as JenisKabar[],
    menerimaGempa: Boolean(Number(row.menerima_gempa ?? 0)),
    dibuat: String(row.dibuat),
    lastActiveAt: String(row.last_active_at),
    kabarTerakhirJudul: row.kabar_terakhir_judul ? String(row.kabar_terakhir_judul) : null,
    kabarTerakhirWaktu: row.kabar_terakhir_waktu ? String(row.kabar_terakhir_waktu) : null,
  };
}

export class SqliteRepository implements StorageRepository {
  public readonly driverName = "sqlite" as const;
  private readonly sqlitePath: string;
  private db: DatabaseSync | null = null;

  constructor(sqlitePath: string) {
    this.sqlitePath = sqlitePath;
  }

  private getDb(): DatabaseSync {
    if (!this.db) {
      throw new Error("SqliteRepository belum diinisialisasi");
    }
    return this.db;
  }

  public async init(): Promise<void> {
    if (this.sqlitePath !== ":memory:") {
      const dir = path.dirname(path.resolve(this.sqlitePath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(this.sqlitePath);
    if (this.sqlitePath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SQLITE_SCHEMA);

    // Migrasi idempoten v0.6.0 untuk berkas SQLite lokal lama yang masih memiliki UNIQUE(endpoint_hash)
    const tableInfo = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'push_subscriptions'`)
      .get() as { sql?: string } | undefined;
    if (tableInfo?.sql && /endpoint_hash\s+TEXT\s+UNIQUE/i.test(tableInfo.sql)) {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec("ALTER TABLE push_subscriptions RENAME TO push_subscriptions_v5_legacy;");
        this.db.exec(SQLITE_SCHEMA);
        this.db.exec(
          `INSERT INTO push_subscriptions SELECT * FROM push_subscriptions_v5_legacy;`,
        );
        this.db.exec("DROP TABLE push_subscriptions_v5_legacy;");
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }
  }

  public async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  public async getCache(cacheKey: string): Promise<CacheEntry | null> {
    const db = this.getDb();
    const row = db
      .prepare(
        `SELECT cache_key, payload_json, fetched_at, source_updated_at, expires_at, tautan_sumber
         FROM cache_entries WHERE cache_key = ?`,
      )
      .get(cacheKey) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      cacheKey: String(row.cache_key),
      payloadJson: String(row.payload_json),
      fetchedAt: String(row.fetched_at),
      sourceUpdatedAt: row.source_updated_at ? String(row.source_updated_at) : null,
      expiresAt: String(row.expires_at),
      tautanSumber: row.tautan_sumber ? String(row.tautan_sumber) : null,
    };
  }

  public async setCache(entry: CacheEntry): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO cache_entries (cache_key, payload_json, fetched_at, source_updated_at, expires_at, tautan_sumber)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         fetched_at = excluded.fetched_at,
         source_updated_at = excluded.source_updated_at,
         expires_at = excluded.expires_at,
         tautan_sumber = excluded.tautan_sumber`,
    ).run(
      entry.cacheKey,
      entry.payloadJson,
      entry.fetchedAt,
      entry.sourceUpdatedAt,
      entry.expiresAt,
      entry.tautanSumber,
    );
  }

  public async purgeExpiredCache(olderThanIso: string): Promise<number> {
    const db = this.getDb();
    const info = db
      .prepare(`DELETE FROM cache_entries WHERE expires_at < ?`)
      .run(olderThanIso);
    return Number(info.changes ?? 0);
  }

  public async getAuthToken(provider: string): Promise<AuthTokenRecord | null> {
    const db = this.getDb();
    const row = db
      .prepare(`SELECT * FROM auth_tokens WHERE provider = ?`)
      .get(provider) as Record<string, unknown> | undefined;
    return row ? mapAuthRow(row) : null;
  }

  public async withLoginLock<T>(
    provider: string,
    leaseMs: number,
    fn: (record: AuthTokenRecord) => Promise<T>,
  ): Promise<T> {
    const db = this.getDb();
    const ownerId = crypto.randomUUID();
    const maxAttempts = 25;
    let acquiredRecord: AuthTokenRecord | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare(
          `INSERT INTO auth_tokens (provider, updated_at)
           VALUES (?, ?)
           ON CONFLICT(provider) DO NOTHING`,
        ).run(provider, nowIso);

        const row = db
          .prepare(`SELECT * FROM auth_tokens WHERE provider = ?`)
          .get(provider) as Record<string, unknown>;
        const record = mapAuthRow(row);
        const lockUntilMs = record.lockUntil ? Date.parse(record.lockUntil) : 0;

        if (!record.lockOwner || Number.isNaN(lockUntilMs) || lockUntilMs <= now) {
          const newLockUntil = new Date(now + leaseMs).toISOString();
          db.prepare(
            `UPDATE auth_tokens SET lock_owner = ?, lock_until = ?, updated_at = ? WHERE provider = ?`,
          ).run(ownerId, newLockUntil, nowIso, provider);
          db.exec("COMMIT");
          acquiredRecord = {
            ...record,
            lockOwner: ownerId,
            lockUntil: newLockUntil,
          };
          break;
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }

      await sleep(100);
    }

    if (!acquiredRecord) {
      throw new Error("Gagal memperoleh kunci transaksi login MAGMA (timeout lease)");
    }

    try {
      return await fn(acquiredRecord);
    } finally {
      try {
        db.prepare(
          `UPDATE auth_tokens SET lock_owner = NULL, lock_until = NULL, updated_at = ?
           WHERE provider = ? AND lock_owner = ?`,
        ).run(new Date().toISOString(), provider, ownerId);
      } catch {
        // abaikan saat close
      }
    }
  }

  public async saveAuthTokenSuccess(
    provider: string,
    encryptedToken: string,
    tokenExpiresAtIso: string | null,
    loginAtIso: string | null,
  ): Promise<void> {
    const db = this.getDb();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO auth_tokens (provider, encrypted_token, token_expires_at, last_login_at, consecutive_failures, circuit_open_until, updated_at)
       VALUES (?, ?, ?, ?, 0, NULL, ?)
       ON CONFLICT(provider) DO UPDATE SET
         encrypted_token = excluded.encrypted_token,
         token_expires_at = excluded.token_expires_at,
         last_login_at = excluded.last_login_at,
         consecutive_failures = 0,
         circuit_open_until = NULL,
         updated_at = excluded.updated_at`,
    ).run(provider, encryptedToken, tokenExpiresAtIso, loginAtIso, nowIso);
  }

  public async recordAuthFailure(
    provider: string,
    circuitOpenUntilIso: string | null,
    nowIso: string,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO auth_tokens (provider, consecutive_failures, circuit_open_until, updated_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET
         consecutive_failures = auth_tokens.consecutive_failures + 1,
         circuit_open_until = excluded.circuit_open_until,
         updated_at = excluded.updated_at`,
    ).run(provider, circuitOpenUntilIso, nowIso);
  }

  public async upsertSubscription(
    input: UpsertPushSubscriptionInput,
  ): Promise<{ record: StoredPushSubscription; created: boolean }> {
    const db = this.getDb();
    const existingRows = (
      db
        .prepare(
          `SELECT * FROM push_subscriptions WHERE endpoint_hash = ? ORDER BY dibuat ASC`,
        )
        .all(input.endpointHash) as Array<Record<string, unknown>>
    ).map(mapPushRow);

    const sameLocation = existingRows.find((r) =>
      input.lokasiJenis === "kecamatan"
        ? r.lokasiJenis === "kecamatan" && r.idKecamatan === input.idKecamatan
        : r.lokasiJenis === "titik" &&
          r.latRounded === input.latRounded &&
          r.lngRounded === input.lngRounded,
    );

    if (sameLocation) {
      db.prepare(
        `UPDATE push_subscriptions SET
           endpoint = ?,
           p256dh = ?,
           auth_key = ?,
           lokasi_jenis = ?,
           lat_rounded = ?,
           lng_rounded = ?,
           id_kecamatan = ?,
           kabupaten = ?,
           provinsi = ?,
           wilayah = ?,
           ringkasan_zona = ?,
           krb_volcano_code = ?,
           krb_volcano_name = ?,
           krb_tingkat = ?,
           in_tsunami_zone = ?,
           jenis_json = ?,
           menerima_gempa = ?,
           last_active_at = ?
         WHERE id = ?`,
      ).run(
        input.endpoint,
        input.p256dh,
        input.authKey,
        input.lokasiJenis,
        input.latRounded,
        input.lngRounded,
        input.idKecamatan,
        input.kabupaten,
        input.provinsi,
        input.wilayah,
        input.ringkasanZona,
        input.krbVolcanoCode,
        input.krbVolcanoName,
        input.krbTingkat,
        input.inTsunamiZone ? 1 : 0,
        JSON.stringify(input.jenis),
        input.menerimaGempa ? 1 : 0,
        input.nowIso,
        sameLocation.id,
      );
      const row = db
        .prepare(`SELECT * FROM push_subscriptions WHERE id = ?`)
        .get(sameLocation.id) as Record<string, unknown>;
      return { record: mapPushRow(row), created: false };
    }

    if (existingRows.length >= MAX_SUBSCRIPTIONS_PER_DEVICE) {
      throw new AppError(
        400,
        "MASUKAN_TIDAK_SAH",
        `Maksimal ${MAX_SUBSCRIPTIONS_PER_DEVICE} lokasi pantauan per perangkat. Hapus salah satu lokasi terlebih dahulu.`,
      );
    }

    db.prepare(
      `INSERT INTO push_subscriptions (
         id, endpoint_hash, endpoint, p256dh, auth_key,
         lokasi_jenis, lat_rounded, lng_rounded, id_kecamatan, kabupaten, provinsi,
         wilayah, ringkasan_zona, krb_volcano_code, krb_volcano_name, krb_tingkat,
         in_tsunami_zone, jenis_json, menerima_gempa, dibuat, last_active_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.endpointHash,
      input.endpoint,
      input.p256dh,
      input.authKey,
      input.lokasiJenis,
      input.latRounded,
      input.lngRounded,
      input.idKecamatan,
      input.kabupaten,
      input.provinsi,
      input.wilayah,
      input.ringkasanZona,
      input.krbVolcanoCode,
      input.krbVolcanoName,
      input.krbTingkat,
      input.inTsunamiZone ? 1 : 0,
      JSON.stringify(input.jenis),
      input.menerimaGempa ? 1 : 0,
      input.nowIso,
      input.nowIso,
    );

    const row = db
      .prepare(`SELECT * FROM push_subscriptions WHERE id = ?`)
      .get(input.id) as Record<string, unknown>;
    return { record: mapPushRow(row), created: true };
  }

  public async getSubscriptionById(id: string): Promise<StoredPushSubscription | null> {
    const db = this.getDb();
    const row = db
      .prepare(`SELECT * FROM push_subscriptions WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapPushRow(row) : null;
  }

  public async touchSubscription(id: string, nowIso: string): Promise<void> {
    const db = this.getDb();
    db.prepare(`UPDATE push_subscriptions SET last_active_at = ? WHERE id = ?`).run(
      nowIso,
      id,
    );
  }

  public async updateSubscription(
    id: string,
    patch: UpdatePushSubscriptionInput,
  ): Promise<StoredPushSubscription | null> {
    const current = await this.getSubscriptionById(id);
    if (!current) return null;

    const db = this.getDb();
    db.prepare(
      `UPDATE push_subscriptions SET
         lokasi_jenis = ?,
         lat_rounded = ?,
         lng_rounded = ?,
         id_kecamatan = ?,
         kabupaten = ?,
         provinsi = ?,
         wilayah = ?,
         ringkasan_zona = ?,
         krb_volcano_code = ?,
         krb_volcano_name = ?,
         krb_tingkat = ?,
         in_tsunami_zone = ?,
         jenis_json = ?,
         menerima_gempa = ?,
         last_active_at = ?
       WHERE id = ?`,
    ).run(
      patch.lokasiJenis ?? current.lokasiJenis,
      patch.latRounded !== undefined ? patch.latRounded : current.latRounded,
      patch.lngRounded !== undefined ? patch.lngRounded : current.lngRounded,
      patch.idKecamatan !== undefined ? patch.idKecamatan : current.idKecamatan,
      patch.kabupaten !== undefined ? patch.kabupaten : current.kabupaten,
      patch.provinsi !== undefined ? patch.provinsi : current.provinsi,
      patch.wilayah ?? current.wilayah,
      patch.ringkasanZona !== undefined ? patch.ringkasanZona : current.ringkasanZona,
      patch.krbVolcanoCode !== undefined ? patch.krbVolcanoCode : current.krbVolcanoCode,
      patch.krbVolcanoName !== undefined ? patch.krbVolcanoName : current.krbVolcanoName,
      patch.krbTingkat !== undefined ? patch.krbTingkat : current.krbTingkat,
      (patch.inTsunamiZone !== undefined ? patch.inTsunamiZone : current.inTsunamiZone)
        ? 1
        : 0,
      JSON.stringify(patch.jenis ?? current.jenis),
      (patch.menerimaGempa !== undefined ? patch.menerimaGempa : current.menerimaGempa)
        ? 1
        : 0,
      patch.nowIso,
      id,
    );

    return this.getSubscriptionById(id);
  }

  public async deleteSubscriptionById(id: string): Promise<boolean> {
    const db = this.getDb();
    const info = db
      .prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
      .run(id);
    return Number(info.changes ?? 0) > 0;
  }

  public async deleteSubscriptionsByEndpointHash(endpointHash: string): Promise<number> {
    const db = this.getDb();
    const info = db
      .prepare(`DELETE FROM push_subscriptions WHERE endpoint_hash = ?`)
      .run(endpointHash);
    return Number(info.changes ?? 0);
  }

  public async listAllSubscriptions(): Promise<StoredPushSubscription[]> {
    const db = this.getDb();
    const rows = db
      .prepare(`SELECT * FROM push_subscriptions`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapPushRow);
  }

  public async updateSubscriptionLastMessage(
    id: string,
    judul: string,
    waktuIso: string,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `UPDATE push_subscriptions
       SET kabar_terakhir_judul = ?, kabar_terakhir_waktu = ?, last_active_at = ?
       WHERE id = ?`,
    ).run(judul, waktuIso, waktuIso, id);
  }

  public async purgeInactiveSubscriptions(cutoffIso: string): Promise<number> {
    const db = this.getDb();
    const info = db
      .prepare(`DELETE FROM push_subscriptions WHERE last_active_at < ?`)
      .run(cutoffIso);
    return Number(info.changes ?? 0);
  }

  public async getWorkerState<T>(stateKey: string): Promise<T | null> {
    const db = this.getDb();
    const row = db
      .prepare(`SELECT value_json FROM worker_state WHERE state_key = ?`)
      .get(stateKey) as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  public async setWorkerState<T>(stateKey: string, value: T): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO worker_state (state_key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(state_key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
    ).run(stateKey, JSON.stringify(value), new Date().toISOString());
  }

  public async purgeNdaData(includePush = false): Promise<NdaPurgeSummary> {
    const db = this.getDb();
    db.exec("BEGIN IMMEDIATE");
    try {
      const rCache = db.prepare(`DELETE FROM cache_entries`).run();
      const rAuth = db.prepare(`DELETE FROM auth_tokens`).run();
      const rWorker = db.prepare(`DELETE FROM worker_state`).run();
      let pushDeleted = 0;
      if (includePush) {
        const rPush = db.prepare(`DELETE FROM push_subscriptions`).run();
        pushDeleted = Number(rPush.changes ?? 0);
      }
      db.exec("COMMIT");
      return {
        cacheEntriesDeleted: Number(rCache.changes ?? 0),
        authTokensDeleted: Number(rAuth.changes ?? 0),
        workerStateDeleted: Number(rWorker.changes ?? 0),
        pushSubscriptionsDeleted: pushDeleted,
      };
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
