import { readFileSync, writeFileSync } from "node:fs";
import { simulate, type LevelAConfig, type Strategy, type StrategyResult, type SyntheticClient } from "./metrics/levelA.js";

type Reference = { completed: number; paid_rub: number; at_risk_rub: number; saved_rub: number };
const data = JSON.parse(readFileSync(new URL("../../../seed/synthetic_clients.json", import.meta.url), "utf8")) as {
  meta: { level_a: LevelAConfig; expected_reference: Record<string, Reference> & { per_client: Record<string, { id: string; modules_paid: number }[]> } };
  clients: SyntheticClient[];
};

const strategies: [Strategy, string][] = [
  ["B0", "Календарь 0/30/60/90, повторы +1 и +3"],
  ["B0P_strict", "Автоплатёж строгий: старт только в день 0, повторы и ссылка до +14"],
  ["B0P_flexible", "Автоплатёж гибкий: старт, когда хватает денег, повторы и ссылка"],
  ["B1", "График под даты выплат (fitPlan + validatePlan), без разговора"],
  ["B2", "B1 и перенос разговором при отказе (f = 1, идеальный собеседник)"],
];

const results: StrategyResult[] = strategies.map(([strategy]) => simulate(data.clients, data.meta.level_a, strategy));
const half = simulate(data.clients, data.meta.level_a, "B2", 0.5);
const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

const lines = [
  "# Метрики уровня A (синтетические данные)",
  "",
  "Тестовые данные, не продажи. 20 синтетических клиентов из `seed/synthetic_clients.json`, курс 36 000 ₽ из 4 модулей, горизонт 180 дней. Расчёт без модели: `apps/core/src/metrics/levelA.ts`, запуск `pnpm metrics:sim`.",
  "",
  "| Линия | Завершили | Собрано | Под угрозой | Спасено из сорванных | Медиана дней до оплаты после отказа |",
  "|---|---|---|---|---|---|",
  ...results.map((result, index) => `| ${result.strategy}: ${strategies[index]![1]} | ${result.completed} из ${result.clients} (${result.completionPct}%) | ${rub(result.paidRub)} из ${rub(result.totalRub)} | ${rub(result.atRiskRub)} | ${rub(result.savedRub)} (${result.savedPct}%) | ${result.medianDaysToPay ?? "—"} |`),
  `| B2 при f = 0,5 (разговор спасает половину случаев) | ${half.completed} из ${half.clients} (${half.completionPct}%) | ${rub(half.paidRub)} | ${rub(half.atRiskRub)} | ${rub(half.savedRub)} (${half.savedPct}%) | ${half.medianDaysToPay ?? "—"} |`,
  "",
  `Минуты владельца, которые B2 снимает при допущении 5–10 минут на диалог: ${results[4]!.ownerMinutes[0]}–${results[4]!.ownerMinutes[1]} мин на 20 клиентов (допущение, не замер).`,
  "",
  "## Сверка с эталоном seed",
  "",
  "| Линия | Код: завершили / собрано / под угрозой / спасено | Эталон |",
  "|---|---|---|",
];
for (const result of results) {
  const reference = data.meta.expected_reference[result.strategy];
  if (!reference) continue;
  lines.push(`| ${result.strategy} | ${result.completed} / ${rub(result.paidRub)} / ${rub(result.atRiskRub)} / ${rub(result.savedRub)} | ${reference.completed} / ${rub(reference.paid_rub)} / ${rub(reference.at_risk_rub)} / ${rub(reference.saved_rub)} |`);
}
lines.push("", "Модулей оплачено по клиентам (код → эталон), где расходится:", "");
for (const result of results) {
  const reference = data.meta.expected_reference.per_client[result.strategy];
  if (!reference) continue;
  const diffs = result.perClient
    .map((row) => ({ row, ref: reference.find((item) => item.id === row.id) }))
    .filter(({ row, ref }) => ref && ref.modules_paid !== row.modulesPaid)
    .map(({ row, ref }) => `${row.id} ${row.modulesPaid}→${ref!.modules_paid}`);
  lines.push(`- ${result.strategy}: ${diffs.length ? diffs.join(", ") : "совпадает"}`);
}
lines.push(
  "",
  "Трактовка шоков, которую seed не описывает дословно: `budget_drop` — множитель выплаты месяца (0,4 = 40% выплаты, 0 = выплаты нет), `jitter_days` сдвигает выплаты со второго месяца: чётные месяцы позже, нечётные раньше, `card_fail` роняет первую попытку списания модуля 2, график B1 подбирается по номинальным датам выплат, а исполняется по фактическим. Если в интервале правил денег не хватает, `fitPlan` ставит последнюю допустимую дату: B1 на ней срывается, B2 переносит разговором в пределах пауз 30 и 14 дней. Seed не подгоняли; в питче называем только числа из этой таблицы с подписью «тестовые данные».",
);

const [, , flexible, b1, b2] = results;
lines.push(
  "",
  "## Вывод для питча",
  "",
  `График под выплаты без разговора (B1, ${b1!.completionPct}%) ${b1!.completionPct < flexible!.completionPct ? "уступает" : "не уступает"} гибкому автоплатежу (${flexible!.completionPct}%) по доле завершивших. С разговором при идеальном собеседнике (B2) — ${b2!.completionPct}%, при f = 0,5 — ${half.completionPct}%. Поэтому по доле завершивших преимущество не заявляем: тезис питча — сорванные платежи (вариант Б раздела 40.2): из ${rub(b2!.atRiskRub)} под угрозой разговор возвращает ${rub(b2!.savedRub)}, медиана ${b2!.medianDaysToPay ?? "—"} дн. до оплаты после отказа. Данные синтетические, это проверка логики, а не прогноз.`,
);

writeFileSync(new URL("../../../docs/metrics.md", import.meta.url), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
