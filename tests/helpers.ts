import fs from "node:fs";
import path from "node:path";
import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { buildApp, type BuildAppOptions, type BuiltApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { SqliteRepository } from "../src/db/sqlite.js";
import type { DnsLookupFn } from "../src/security/ssrf.js";

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;
const addFormats = addFormatsModule.default ?? addFormatsModule;

export const CONTRACTS_DIR = path.resolve(process.cwd(), "contracts/v0.2.1");
export const CONTRACTS_V04_DIR = path.resolve(process.cwd(), "contracts/v0.4");

export function createContractValidator(dir: string = CONTRACTS_DIR) {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: false,
  });
  addFormats(ajv);
  // Catatan MASTER-PLAN §7.6: pesan-push & GET.peta.layer memakai format "starts_with" + pattern "^\\/.*"
  ajv.addFormat("starts_with", () => true);

  const schemaFiles = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".schema.json"))
    .sort();

  const validators = new Map<string, ReturnType<typeof ajv.compile>>();
  for (const file of schemaFiles) {
    const raw = fs.readFileSync(path.join(dir, file), "utf8");
    const schema = JSON.parse(raw) as Record<string, unknown>;
    validators.set(file, ajv.compile(schema));
  }

  return {
    schemaFiles,
    assertMatches(schemaFile: string, data: unknown): void {
      const validate = validators.get(schemaFile);
      if (!validate) {
        throw new Error(`Schema ${schemaFile} tidak ditemukan di ${dir}`);
      }
      const ok = validate(data);
      if (!ok) {
        throw new Error(
          `Validasi schema ${schemaFile} GAGAL:\n${JSON.stringify(validate.errors, null, 2)}\nPayload:\n${JSON.stringify(data, null, 2)}`,
        );
      }
    },
  };
}

export const defaultPublicDnsMock: DnsLookupFn = async (hostname) => {
  const lower = hostname.toLowerCase();
  if (lower.includes("private") || lower.includes("local") || lower.includes("internal")) {
    return [{ address: "127.0.0.1", family: 4 }];
  }
  return [{ address: "93.184.216.34", family: 4 }];
};

export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base = loadConfig({
    NODE_ENV: "test",
    PORT: "4000",
    HOST: "127.0.0.1",
    LOG_LEVEL: "silent",
    MAGMA_MODE: "mock",
    DATABASE_URL: "",
    SQLITE_PATH: ":memory:",
    ENABLE_PUSH_WORKER: "false",
    INCLUDE_KAMERA_IN_DETAIL: "false",
    TOKEN_ENCRYPTION_KEY: "test-encryption-key-at-least-32-chars-long-0001",
    MAGMA_APP_ID: "test-app-id-1234",
    MAGMA_SECRET_KEY: "test-secret-key-5678",
  });
  return { ...base, ...overrides };
}

export async function createTestApp(
  overrides: Partial<BuildAppOptions> & { configOverrides?: Partial<AppConfig> } = {},
): Promise<BuiltApp & { repo: SqliteRepository }> {
  const config = createTestConfig(overrides.configOverrides);
  const repo = new SqliteRepository(":memory:");
  await repo.init();
  const built = await buildApp({
    config,
    repo,
    dnsLookup: overrides.dnsLookup ?? defaultPublicDnsMock,
    fetchImpl: overrides.fetchImpl,
    headFetchImpl: overrides.headFetchImpl,
    mediaFetchImpl: overrides.mediaFetchImpl,
    wmsFetchImpl: overrides.wmsFetchImpl,
    evakuasiFetchImpl: overrides.evakuasiFetchImpl,
    bmkgFetchImpl: overrides.bmkgFetchImpl,
    sendPush: overrides.sendPush,
    rateLimiter: overrides.rateLimiter,
    rateLimitOverrides: overrides.rateLimitOverrides,
  });
  return { ...built, repo };
}
