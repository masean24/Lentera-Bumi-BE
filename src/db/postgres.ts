import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type PoolConfig } from "pg";
import type { DatabaseSslMode } from "../config.js";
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INIT_SQL_PATH = path.resolve(__dirname, "../../sql/001_init.sql");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toIsoStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function loadSslCaContent(sslCa: string | undefined): string | undefined {
  if (!sslCa || !sslCa.trim()) return undefined;
  const trimmed = sslCa.trim();
  if (trimmed.includes("BEGIN CERTIFICATE")) {
    return trimmed;
  }
  if (fs.existsSync(trimmed)) {
    return fs.readFileSync(trimmed, "utf8");
  }
  return undefined;
}

function buildPoolConfig(
  databaseUrl: string,
  sslMode: DatabaseSslMode,
  sslCa?: string,
): PoolConfig {
  let cleanConnectionString = databaseUrl;
  let shouldUseSsl = sslMode === "true";
  let isSupabaseHost = false;
  let urlSslMode: string | undefined;

  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    urlSslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    isSupabaseHost = host.endsWith(".supabase.com") || host.endsWith(".supabase.co");

    if (sslMode === "auto") {
      if (
        isSupabaseHost ||
        urlSslMode === "require" ||
        urlSslMode === "verify-full" ||
        urlSslMode === "verify-ca" ||
        urlSslMode === "prefer"
      ) {
        shouldUseSsl = true;
      }
    }

    // Hapus sslmode dari query agar objek ssl eksplisit kita tidak ditimpa pg-connection-string
    if (parsed.searchParams.has("sslmode")) {
      parsed.searchParams.delete("sslmode");
      cleanConnectionString = parsed.toString();
    }
  } catch {
    // Biarkan pg menangani URL jika parsing URL standar gagal
  }

  let sslOption: PoolConfig["ssl"];
  if (shouldUseSsl) {
    const ca = loadSslCaContent(sslCa);
    if (ca) {
      sslOption = { rejectUnauthorized: true, ca };
    } else if (urlSslMode === "verify-full" || urlSslMode === "verify-ca") {
      sslOption = { rejectUnauthorized: true };
    } else if (isSupabaseHost || urlSslMode === "require" || urlSslMode === "prefer") {
      // Sesuai semantik libpq sslmode=require untuk Supavisor/managed Postgres yang memakai Root CA internal
      sslOption = { rejectUnauthorized: false };
    } else {
      sslOption = { rejectUnauthorized: true };
    }
  }

  return {
    connectionString: cleanConnectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(sslOption ? { ssl: sslOption } : {}),
  };
}

function mapAuthRow(row: Record<string, unknown>): AuthTokenRecord {
  return {
    provider: String(row.provider),
    encryptedToken: row.encrypted_token ? String(row.encrypted_token) : null,
    tokenExpiresAt: toIsoStringOrNull(row.token_expires_at),
    lastLoginAt: toIsoStringOrNull(row.last_login_at),
    lockOwner: row.lock_owner ? String(row.lock_owner) : null,
    lockUntil: toIsoStringOrNull(row.lock_until),
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    circuitOpenUntil: toIsoStringOrNull(row.circuit_open_until),
    updatedAt: toIsoString(row.updated_at),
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
    inTsunamiZone: Boolean(row.in_tsunami_zone),
    jenis: JSON.parse(String(row.jenis_json)) as JenisKabar[],
    menerimaGempa: Boolean(row.menerima_gempa),
    dibuat: toIsoString(row.dibuat),
    lastActiveAt: toIsoString(row.last_active_at),
    kabarTerakhirJudul: row.kabar_terakhir_judul ? String(row.kabar_terakhir_judul) : null,
    kabarTerakhirWaktu: toIsoStringOrNull(row.kabar_terakhir_waktu),
  };
}

export class PostgresRepository implements StorageRepository {
  public readonly driverName = "postgres" as const;
  private readonly pool: Pool;

  constructor(databaseUrl: string, sslMode: DatabaseSslMode = "auto", sslCa?: string) {
    this.pool = new Pool(buildPoolConfig(databaseUrl, sslMode, sslCa));
  }

  public async init(): Promise<void> {
    const sql = fs.readFileSync(INIT_SQL_PATH, "utf8");
    const client = await this.pool.connect();
    try {
      await client.query(sql);
    } finally {
      client.release();
    }
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }

  public async getCache(cacheKey: string): Promise<CacheEntry | null> {
    const res = await this.pool.query(
      `SELECT cache_key, payload_json, fetched_at, source_updated_at, expires_at, tautan_sumber
       FROM cache_entries WHERE cache_key = $1`,
      [cacheKey],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      cacheKey: String(row.cache_key),
      payloadJson: String(row.payload_json),
      fetchedAt: toIsoString(row.fetched_at),
      sourceUpdatedAt: toIsoStringOrNull(row.source_updated_at),
      expiresAt: toIsoString(row.expires_at),
      tautanSumber: row.tautan_sumber ? String(row.tautan_sumber) : null,
    };
  }

  public async setCache(entry: CacheEntry): Promise<void> {
    await this.pool.query(
      `INSERT INTO cache_entries (cache_key, payload_json, fetched_at, source_updated_at, expires_at, tautan_sumber)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (cache_key) DO UPDATE SET
         payload_json = EXCLUDED.payload_json,
         fetched_at = EXCLUDED.fetched_at,
         source_updated_at = EXCLUDED.source_updated_at,
         expires_at = EXCLUDED.expires_at,
         tautan_sumber = EXCLUDED.tautan_sumber`,
      [
        entry.cacheKey,
        entry.payloadJson,
        entry.fetchedAt,
        entry.sourceUpdatedAt,
        entry.expiresAt,
        entry.tautanSumber,
      ],
    );
  }

  public async purgeExpiredCache(olderThanIso: string): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM cache_entries WHERE expires_at < $1`,
      [olderThanIso],
    );
    return res.rowCount ?? 0;
  }

  public async getAuthToken(provider: string): Promise<AuthTokenRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM auth_tokens WHERE provider = $1`,
      [provider],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? mapAuthRow(row) : null;
  }

  /**
   * Penguncian login atomik berbasis transaksi SQL + lease `lock_until` (TANPA pg_advisory_lock)
   * agar 100% aman di Supabase Supavisor Session Pooler (:5432) maupun Transaction Pooler (:6543).
   */
  public async withLoginLock<T>(
    provider: string,
    leaseMs: number,
    fn: (record: AuthTokenRecord) => Promise<T>,
  ): Promise<T> {
    const ownerId = crypto.randomUUID();
    const maxAttempts = 25;
    let acquiredRecord: AuthTokenRecord | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO auth_tokens (provider, updated_at)
           VALUES ($1, NOW())
           ON CONFLICT (provider) DO NOTHING`,
          [provider],
        );

        const sel = await client.query(
          `SELECT * FROM auth_tokens WHERE provider = $1 FOR UPDATE`,
          [provider],
        );
        const row = sel.rows[0] as Record<string, unknown>;
        const record = mapAuthRow(row);
        const now = Date.now();
        const lockUntilMs = record.lockUntil ? Date.parse(record.lockUntil) : 0;

        if (!record.lockOwner || Number.isNaN(lockUntilMs) || lockUntilMs <= now) {
          const newLockUntil = new Date(now + leaseMs).toISOString();
          await client.query(
            `UPDATE auth_tokens
             SET lock_owner = $1, lock_until = $2, updated_at = NOW()
             WHERE provider = $3`,
            [ownerId, newLockUntil, provider],
          );
          await client.query("COMMIT");
          acquiredRecord = {
            ...record,
            lockOwner: ownerId,
            lockUntil: newLockUntil,
          };
          break;
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      await sleep(200);
    }

    if (!acquiredRecord) {
      throw new Error("Gagal memperoleh kunci transaksi login MAGMA (timeout lease)");
    }

    try {
      return await fn(acquiredRecord);
    } finally {
      await this.pool
        .query(
          `UPDATE auth_tokens
           SET lock_owner = NULL, lock_until = NULL, updated_at = NOW()
           WHERE provider = $1 AND lock_owner = $2`,
          [provider, ownerId],
        )
        .catch(() => undefined);
    }
  }

  public async saveAuthTokenSuccess(
    provider: string,
    encryptedToken: string,
    tokenExpiresAtIso: string | null,
    loginAtIso: string | null,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_tokens (provider, encrypted_token, token_expires_at, last_login_at, consecutive_failures, circuit_open_until, updated_at)
       VALUES ($1, $2, $3, $4, 0, NULL, NOW())
       ON CONFLICT (provider) DO UPDATE SET
         encrypted_token = EXCLUDED.encrypted_token,
         token_expires_at = EXCLUDED.token_expires_at,
         last_login_at = EXCLUDED.last_login_at,
         consecutive_failures = 0,
         circuit_open_until = NULL,
         updated_at = NOW()`,
      [provider, encryptedToken, tokenExpiresAtIso, loginAtIso],
    );
  }

  public async recordAuthFailure(
    provider: string,
    circuitOpenUntilIso: string | null,
    nowIso: string,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_tokens (provider, consecutive_failures, circuit_open_until, updated_at)
       VALUES ($1, 1, $2, $3)
       ON CONFLICT (provider) DO UPDATE SET
         consecutive_failures = auth_tokens.consecutive_failures + 1,
         circuit_open_until = EXCLUDED.circuit_open_until,
         updated_at = EXCLUDED.updated_at`,
      [provider, circuitOpenUntilIso, nowIso],
    );
  }

  public async upsertSubscription(
    input: UpsertPushSubscriptionInput,
  ): Promise<{ record: StoredPushSubscription; created: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existingRes = await client.query(
        `SELECT * FROM push_subscriptions
         WHERE endpoint_hash = $1
         ORDER BY dibuat ASC
         FOR UPDATE`,
        [input.endpointHash],
      );
      const existingRows = existingRes.rows.map((r) =>
        mapPushRow(r as Record<string, unknown>),
      );

      const sameLocation = existingRows.find((r) =>
        input.lokasiJenis === "kecamatan"
          ? r.lokasiJenis === "kecamatan" && r.idKecamatan === input.idKecamatan
          : r.lokasiJenis === "titik" &&
            r.latRounded === input.latRounded &&
            r.lngRounded === input.lngRounded,
      );

      if (sameLocation) {
        const upd = await client.query(
          `UPDATE push_subscriptions SET
             endpoint = $1,
             p256dh = $2,
             auth_key = $3,
             lokasi_jenis = $4,
             lat_rounded = $5,
             lng_rounded = $6,
             id_kecamatan = $7,
             kabupaten = $8,
             provinsi = $9,
             wilayah = $10,
             ringkasan_zona = $11,
             krb_volcano_code = $12,
             krb_volcano_name = $13,
             krb_tingkat = $14,
             in_tsunami_zone = $15,
             jenis_json = $16,
             menerima_gempa = $17,
             last_active_at = $18
           WHERE id = $19
           RETURNING *`,
          [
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
            input.inTsunamiZone,
            JSON.stringify(input.jenis),
            input.menerimaGempa,
            input.nowIso,
            sameLocation.id,
          ],
        );
        await client.query("COMMIT");
        return {
          record: mapPushRow(upd.rows[0] as Record<string, unknown>),
          created: false,
        };
      }

      if (existingRows.length >= MAX_SUBSCRIPTIONS_PER_DEVICE) {
        await client.query("ROLLBACK");
        throw new AppError(
          400,
          "MASUKAN_TIDAK_SAH",
          `Maksimal ${MAX_SUBSCRIPTIONS_PER_DEVICE} lokasi pantauan per perangkat. Hapus salah satu lokasi terlebih dahulu.`,
        );
      }

      const ins = await client.query(
        `INSERT INTO push_subscriptions (
           id, endpoint_hash, endpoint, p256dh, auth_key,
           lokasi_jenis, lat_rounded, lng_rounded, id_kecamatan, kabupaten, provinsi,
           wilayah, ringkasan_zona, krb_volcano_code, krb_volcano_name, krb_tingkat,
           in_tsunami_zone, jenis_json, menerima_gempa, dibuat, last_active_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10, $11,
           $12, $13, $14, $15, $16,
           $17, $18, $19, $20, $21
         )
         RETURNING *`,
        [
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
          input.inTsunamiZone,
          JSON.stringify(input.jenis),
          input.menerimaGempa,
          input.nowIso,
          input.nowIso,
        ],
      );
      await client.query("COMMIT");
      return {
        record: mapPushRow(ins.rows[0] as Record<string, unknown>),
        created: true,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  public async getSubscriptionById(id: string): Promise<StoredPushSubscription | null> {
    const res = await this.pool.query(
      `SELECT * FROM push_subscriptions WHERE id = $1`,
      [id],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? mapPushRow(row) : null;
  }

  public async touchSubscription(id: string, nowIso: string): Promise<void> {
    await this.pool.query(
      `UPDATE push_subscriptions SET last_active_at = $1 WHERE id = $2`,
      [nowIso, id],
    );
  }

  public async updateSubscription(
    id: string,
    patch: UpdatePushSubscriptionInput,
  ): Promise<StoredPushSubscription | null> {
    const current = await this.getSubscriptionById(id);
    if (!current) return null;

    const res = await this.pool.query(
      `UPDATE push_subscriptions SET
         lokasi_jenis = $1,
         lat_rounded = $2,
         lng_rounded = $3,
         id_kecamatan = $4,
         kabupaten = $5,
         provinsi = $6,
         wilayah = $7,
         ringkasan_zona = $8,
         krb_volcano_code = $9,
         krb_volcano_name = $10,
         krb_tingkat = $11,
         in_tsunami_zone = $12,
         jenis_json = $13,
         menerima_gempa = $14,
         last_active_at = $15
       WHERE id = $16
       RETURNING *`,
      [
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
        patch.inTsunamiZone !== undefined ? patch.inTsunamiZone : current.inTsunamiZone,
        JSON.stringify(patch.jenis ?? current.jenis),
        patch.menerimaGempa !== undefined ? patch.menerimaGempa : current.menerimaGempa,
        patch.nowIso,
        id,
      ],
    );

    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? mapPushRow(row) : null;
  }

  public async deleteSubscriptionById(id: string): Promise<boolean> {
    const res = await this.pool.query(
      `DELETE FROM push_subscriptions WHERE id = $1`,
      [id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async deleteSubscriptionsByEndpointHash(endpointHash: string): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM push_subscriptions WHERE endpoint_hash = $1`,
      [endpointHash],
    );
    return res.rowCount ?? 0;
  }

  public async listAllSubscriptions(): Promise<StoredPushSubscription[]> {
    const res = await this.pool.query(`SELECT * FROM push_subscriptions`);
    return res.rows.map((r) => mapPushRow(r as Record<string, unknown>));
  }

  public async updateSubscriptionLastMessage(
    id: string,
    judul: string,
    waktuIso: string,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE push_subscriptions
       SET kabar_terakhir_judul = $1, kabar_terakhir_waktu = $2, last_active_at = $2
       WHERE id = $3`,
      [judul, waktuIso, id],
    );
  }

  public async purgeInactiveSubscriptions(cutoffIso: string): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM push_subscriptions WHERE last_active_at < $1`,
      [cutoffIso],
    );
    return res.rowCount ?? 0;
  }

  public async getWorkerState<T>(stateKey: string): Promise<T | null> {
    const res = await this.pool.query(
      `SELECT value_json FROM worker_state WHERE state_key = $1`,
      [stateKey],
    );
    const row = res.rows[0] as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  public async setWorkerState<T>(stateKey: string, value: T): Promise<void> {
    await this.pool.query(
      `INSERT INTO worker_state (state_key, value_json, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (state_key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_at = NOW()`,
      [stateKey, JSON.stringify(value)],
    );
  }

  public async purgeNdaData(includePush = false): Promise<NdaPurgeSummary> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const rCache = await client.query(`DELETE FROM cache_entries`);
      const rAuth = await client.query(`DELETE FROM auth_tokens`);
      const rWorker = await client.query(`DELETE FROM worker_state`);
      let pushDeleted = 0;
      if (includePush) {
        const rPush = await client.query(`DELETE FROM push_subscriptions`);
        pushDeleted = rPush.rowCount ?? 0;
      }
      await client.query("COMMIT");
      return {
        cacheEntriesDeleted: rCache.rowCount ?? 0,
        authTokensDeleted: rAuth.rowCount ?? 0,
        workerStateDeleted: rWorker.rowCount ?? 0,
        pushSubscriptionsDeleted: pushDeleted,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
