import { config } from "./config.js";
import { pool } from "./db.js";
import { buildServer } from "./http/server.js";
import { startPollingAll, stopAll } from "./bot/registry.js";

const app = await buildServer();
await app.listen({ port: config.PORT, host: "0.0.0.0" });
if (config.TELEGRAM_MODE === "polling") await startPollingAll();

async function shutdown(): Promise<void> {
  await stopAll();
  await app.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
