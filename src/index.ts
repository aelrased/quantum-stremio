import { configFromEnv } from "./core/config.js";
import { createHttp } from "./core/http.js";
import { createLogger } from "./core/logger.js";
import { buildServer } from "./server/app.js";
import { startDebridHostRefresh } from "./sources/hosters/debrid-hosts.js";
import { USER_AGENT, VERSION } from "./version.js";

const logger = createLogger({ module: "quantum" });
const envConfig = configFromEnv();
const port = Number(process.env.PORT ?? 7010);
const host = process.env.HOST ?? "0.0.0.0";

const app = buildServer({ logger, envConfig, scheduleIndexRefresh: true });

// Keep the debrid↔host pairing truthful: Real-Debrid, TorBox and AllDebrid publish
// host lists that change without notice, and a stale map shows streams no account can open.
startDebridHostRefresh(createHttp(), logger);

async function main(): Promise<void> {
  await app.listen({ port, host });
  logger.info(
    {
      version: VERSION,
      agent: USER_AGENT,
      port,
      host,
      debrid: Object.keys(envConfig.debrid),
      newznab: envConfig.newznab?.map((indexer) => indexer.name) ?? [],
      prowlarr: Boolean(envConfig.prowlarr),
      adult: {
        tpdb: Boolean(envConfig.adult?.tpdb),
        stashdb: Boolean(envConfig.adult?.stashdb?.key),
      },
      node: process.version,
    },
    "Quantum is ready",
  );
  console.log(`\n  Quantum ${VERSION} → http://localhost:${port}/manifest.json`);
  console.log(`  Configure → http://localhost:${port}/configure\n`);
  if (!Object.keys(envConfig.debrid).length) {
    console.log("  No debrid keys configured: streams fall back to P2P torrents.\n");
  }
}

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  try {
    await app.close();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main().catch((error) => {
  logger.error({ err: String(error) }, "failed to start");
  process.exit(1);
});
