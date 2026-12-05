import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { simulate, type LevelAConfig, type Strategy, type SyntheticClient } from "../../metrics/levelA.js";
import { requireAccount } from "../auth.js";

const data = JSON.parse(readFileSync(new URL("../../../../../seed/synthetic_clients.json", import.meta.url), "utf8")) as {
  meta: { level_a: LevelAConfig };
  clients: SyntheticClient[];
};

const LABELS: Record<Strategy, string> = {
  B0: "Календарь 0/30/60/90, повторы",
  B0P_strict: "Автоплатёж строгий: старт в день 0, повторы и ссылка",
  B0P_flexible: "Автоплатёж гибкий: старт, когда хватает денег",
  B1: "График под даты выплат, без разговора",
  B2: "График и перенос разговором (идеальный собеседник)",
};

export async function metricsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/metrics/level-a", async (request) => {
    requireAccount(request);
    const lines = (Object.keys(LABELS) as Strategy[]).map((strategy) => {
      const { perClient: _perClient, ...summary } = simulate(data.clients, data.meta.level_a, strategy);
      return { ...summary, label: LABELS[strategy] };
    });
    const { perClient: _half, ...half } = simulate(data.clients, data.meta.level_a, "B2", 0.5);
    return {
      note: "Тестовые данные: 20 синтетических клиентов, расчёт кодом без модели. Не продажи и не прогноз.",
      lines: [...lines, { ...half, label: "График и перенос разговором, разговор спасает половину случаев (f = 0,5)" }],
    };
  });
}
