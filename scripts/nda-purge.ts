import { loadConfig, loadDotEnvFile } from "../src/config.js";
import { createRepository } from "../src/db/index.js";
import { createRedactedErrorSummary } from "../src/security/redact.js";

async function run(): Promise<void> {
  const args = process.argv.slice(2);
  const includePush = args.includes("--include-push");
  const sqliteFlagIdx = args.indexOf("--sqlite");
  const explicitSqlitePath =
    sqliteFlagIdx >= 0 && args[sqliteFlagIdx + 1] ? args[sqliteFlagIdx + 1]! : null;

  if (!explicitSqlitePath) {
    loadDotEnvFile();
  }

  // Izinkan jalan tanpa validasi kill-switch production agar skrip purge tetap bisa
  // dijalankan setelah kredensial MAGMA/VAPID dicabut pasca kompetisi.
  const purgeEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    MAGMA_MODE: "mock",
    ...(explicitSqlitePath
      ? { DATABASE_URL: "", SQLITE_PATH: explicitSqlitePath }
      : {}),
  };
  const config = loadConfig(purgeEnv);
  const repo = createRepository(config);

  await repo.init();
  try {
    const summary = await repo.purgeNdaData(includePush);
    console.log(
      JSON.stringify(
        {
          status: "PURGED",
          driver: repo.driverName,
          includePush,
          deleted: summary,
          catatan:
            repo.driverName === "postgres"
              ? "Seluruh cache_entries, auth_tokens, dan worker_state telah dimusnahkan. Untuk Supabase Cloud, lanjutkan dengan menghapus project sementara di dashboard Supabase (NDA Pasal 7(1))."
              : "Seluruh cache_entries, auth_tokens, dan worker_state SQLite lokal telah dimusnahkan (NDA Pasal 7(1)).",
        },
        null,
        2,
      ),
    );
  } finally {
    await repo.close();
  }
}

run().catch((err) => {
  console.error(
    "Gagal menjalankan nda:purge:",
    JSON.stringify(createRedactedErrorSummary(err)),
  );
  process.exit(1);
});
