import { loadConfig } from "./config";
import { createRealtimeServer } from "./server";

async function main(): Promise<void> {
  const { config, warnings } = loadConfig();
  const server = createRealtimeServer(config);
  for (const warning of warnings) server.log.warn("config warning", { warning });
  await server.listen();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.log.info("shutting down", { signal });
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    // Live rooms are closed (players are notified, matches marked ABANDONED) and DB writes flushed.
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (err) =>
    server.log.error("unhandledRejection", { err: String(err) }),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
