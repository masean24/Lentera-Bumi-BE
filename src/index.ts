import { buildApp } from "./app.js";
import { loadConfig, loadDotEnvFile } from "./config.js";
import { createRepository } from "./db/index.js";
import { createRedactedErrorSummary } from "./security/redact.js";

async function main(): Promise<void> {
  loadDotEnvFile();
  const config = loadConfig(process.env);
  const repo = createRepository(config);

  await repo.init();

  const { app, worker } = await buildApp({ config, repo });

  if (config.enablePushWorker) {
    worker.start();
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Menerima sinyal berhenti; menutup layanan dengan bersih");
    worker.stop();
    await app.close().catch(() => undefined);
    await repo.close().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      host: config.host,
      port: config.port,
      mode: config.magmaMode,
      dbDriver: repo.driverName,
      pushWorker: config.enablePushWorker,
    },
    "Lentera Bumi Backend siap melayani permintaan",
  );
}

main().catch((err) => {
  console.error(
    "Gagal menjalankan Lentera Bumi Backend:",
    JSON.stringify(createRedactedErrorSummary(err)),
  );
  process.exit(1);
});
