import type { AppConfig } from "../config.js";
import { PostgresRepository } from "./postgres.js";
import type { StorageRepository } from "./repository.js";
import { SqliteRepository } from "./sqlite.js";

export type {
  AuthTokenRecord,
  CacheEntry,
  NdaPurgeSummary,
  StorageRepository,
  StoredPushSubscription,
  UpdatePushSubscriptionInput,
  UpsertPushSubscriptionInput,
} from "./repository.js";

export function createRepository(config: AppConfig): StorageRepository {
  if (config.databaseUrl && config.databaseUrl.trim().length > 0) {
    return new PostgresRepository(
      config.databaseUrl,
      config.databaseSsl,
      config.databaseSslCa,
    );
  }
  return new SqliteRepository(config.sqlitePath);
}
