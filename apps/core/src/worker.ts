import pino from "pino";
import { config } from "./config.js";
import { pool } from "./db.js";
import { tick } from "./scheduler/tick.js";
import { simTick } from "./sim/irina.js";

const log = pino({ level: config.LOG_LEVEL, name: "worker" });
let stopping = false;
let running = false;

async function loop(): Promise<void> {
  if (stopping || running) return;
  running = true;
  try {
    await simTick();
    await tick();
    await simTick();
  } catch (error) {
    log.error({ err: error }, "тик планировщика");
  } finally {
    running = false;
  }
}

const timer = setInterval(() => void loop(), config.WORKER_TICK_MS);
log.info({ tickMs: config.WORKER_TICK_MS }, "worker запущен: расписание списаний ведёт Flexcourse, не MCP");

async function shutdown(): Promise<void> {
  stopping = true;
  clearInterval(timer);
  while (running) await new Promise((resolve) => setTimeout(resolve, 100));
  await pool.end();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
