import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { simulate, type LevelAConfig, type SyntheticClient } from "./levelA.js";

type Reference = { completed: number; paid_rub: number; at_risk_rub: number; saved_rub: number };
const data = JSON.parse(readFileSync(new URL("../../../../seed/synthetic_clients.json", import.meta.url), "utf8")) as {
  meta: { level_a: LevelAConfig; expected_reference: Record<"B0" | "B1" | "B2", Reference> & { per_client: Record<string, { id: string; modules_paid: number }[]> } };
  clients: SyntheticClient[];
};

describe("метрики уровня A против эталона seed", () => {
  for (const strategy of ["B0", "B1", "B2"] as const) {
    it(`${strategy} совпадает с эталоном по итогам и по каждому клиенту`, () => {
      const result = simulate(data.clients, data.meta.level_a, strategy);
      const reference = data.meta.expected_reference[strategy];
      expect([result.completed, result.paidRub, result.atRiskRub, result.savedRub]).toEqual([reference.completed, reference.paid_rub, reference.at_risk_rub, reference.saved_rub]);
      const perClient = data.meta.expected_reference.per_client[strategy]!;
      expect(result.perClient.map((row) => row.modulesPaid)).toEqual(perClient.map((row) => row.modules_paid));
    });
  }

  it("честные базовые линии совпадают с оценками ТЗ 20.3.1", () => {
    const strict = simulate(data.clients, data.meta.level_a, "B0P_strict");
    const flexible = simulate(data.clients, data.meta.level_a, "B0P_flexible");
    expect([strict.completed, strict.paidRub]).toEqual([7, 297_000]);
    expect([flexible.completed, flexible.paidRub]).toEqual([15, 594_000]);
  });
});
