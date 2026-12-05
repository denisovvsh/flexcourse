import { isNotNull, or } from "drizzle-orm";
import { sellers } from "@flexcourse/db";
import { config } from "./config.js";
import { db, pool } from "./db.js";
import { buildServer } from "./http/server.js";
import { checkBot, checkMcp } from "./sellers.js";
import { startPollingAll, stopAll } from "./bot/registry.js";

const app = await buildServer();
await app.listen({ port: config.PORT, host: "0.0.0.0" });

/** После деплоя или seed: вебхук с секретом и возможности магазина настраиваются без ручной кнопки. */
async function initSellers(): Promise<void> {
  const rows = await db.select().from(sellers).where(or(isNotNull(sellers.botTokenEnc), isNotNull(sellers.mcpTokenEnc)));
  for (const seller of rows) {
    if (seller.botTokenEnc && config.TELEGRAM_MODE !== "off" && seller.botStatus !== "ok") {
      const result = await checkBot(seller);
      app.log.info({ sellerId: seller.id, ok: result.ok, detail: result.detail }, "проверка бота");
    }
    if (seller.mcpTokenEnc && seller.mcpStatus !== "ok") {
      const result = await checkMcp(seller);
      app.log.info({ sellerId: seller.id, ok: result.ok, detail: result.detail }, "проверка магазина");
    }
  }
}

await initSellers().catch((error) => app.log.error({ err: error }, "проверка продавцов при старте"));
if (config.TELEGRAM_MODE === "polling") await startPollingAll();

async function shutdown(): Promise<void> {
  await stopAll();
  await app.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
