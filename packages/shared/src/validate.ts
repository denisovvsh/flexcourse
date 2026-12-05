import { daysBetween, isIsoDate, shiftDate } from "./dates.js";
import type { PacePolicy } from "./policy.js";

export type ViolationCode =
  | "BAD_DATE"
  | "TOO_MANY_ITEMS"
  | "COVERAGE"
  | "ORDER"
  | "DATE_IN_PAST"
  | "FIRST_LATE"
  | "MERGE"
  | "GAP"
  | "SPAN"
  | "PAUSE_TOO_LONG"
  | "PAUSE_LIMIT";

export type Violation = { code: ViolationCode; severity: "hard" | "soft"; message: string };

export type DraftItem = { dueDate: string; modules: number[] };
export type PlanItem = { seq: number; dueDate: string; modules: number[]; amountKop: number };

export type ValidatePlanInput = {
  modules: { position: number; priceKop: number }[];
  paidModules: number[];
  /** Удержано при прошлом возврате за пройденное: засчитывается в модули по порядку. */
  creditKop?: number;
  items: DraftItem[];
  pace: PacePolicy;
  today: string;
  kind: "initial" | "revision";
  firstPaymentDate?: string | null;
  lastPaidDate?: string | null;
  previousPlan?: DraftItem[];
  pausesUsed?: number;
};

export type ValidatePlanResult = {
  ok: boolean;
  withinPolicy: boolean;
  violations: Violation[];
  normalized: PlanItem[];
  totalKop: number;
  shiftDays: number;
  countsAsPause: boolean;
  credit: CreditSplit;
};

export type CreditSplit = {
  /** Оплаченные модули вместе с модулями, которые зачёт покрыл целиком. */
  paid: number[];
  covered: number[];
  /** Модуль, цена которого уменьшается на остаток зачёта. */
  discount: { position: number; kop: number } | null;
};

/**
 * Раскладывает зачёт по модулям по порядку. Модуль, уже оплаченный по графику, забирает свою часть зачёта:
 * так зачёт не применяется второй раз после того, как доплата за модуль прошла.
 */
export function applyCredit(modules: { position: number; priceKop: number }[], paidModules: number[], creditKop: number): CreditSplit {
  const paid = new Set(paidModules);
  const covered: number[] = [];
  let discount: CreditSplit["discount"] = null;
  let left = Math.max(0, creditKop);
  for (const module of [...modules].sort((a, b) => a.position - b.position)) {
    if (left <= 0) break;
    const take = Math.min(left, module.priceKop);
    left -= take;
    if (paid.has(module.position)) continue;
    if (take === module.priceKop) covered.push(module.position);
    else discount = { position: module.position, kop: take };
  }
  return { paid: [...new Set([...paidModules, ...covered])].sort((a, b) => a - b), covered, discount };
}

const MAX_ITEMS = 24;

export function validatePlan(input: ValidatePlanInput): ValidatePlanResult {
  const violations: Violation[] = [];
  const hard = (code: ViolationCode, message: string) => violations.push({ code, severity: "hard", message });
  const soft = (code: ViolationCode, message: string) => violations.push({ code, severity: "soft", message });
  const credit = applyCredit(input.modules, input.paidModules, input.creditKop ?? 0);
  const prices = new Map(input.modules.map((module) => [module.position, module.priceKop]));
  if (credit.discount) prices.set(credit.discount.position, prices.get(credit.discount.position)! - credit.discount.kop);
  const pace = input.pace;

  const done = (normalized: PlanItem[], shiftDays = 0, countsAsPause = false): ValidatePlanResult => {
    const ok = !violations.some((violation) => violation.severity === "hard");
    return {
      ok,
      withinPolicy: ok && violations.length === 0,
      violations,
      normalized,
      totalKop: normalized.reduce((sum, item) => sum + item.amountKop, 0),
      shiftDays,
      countsAsPause,
      credit,
    };
  };

  if (!isIsoDate(input.today)) {
    hard("BAD_DATE", "некорректная текущая дата");
    return done([]);
  }
  if (input.items.length === 0 || input.items.length > MAX_ITEMS) {
    hard("TOO_MANY_ITEMS", `в графике от 1 до ${MAX_ITEMS} платежей`);
    return done([]);
  }
  for (const item of input.items) {
    if (!isIsoDate(item.dueDate)) {
      hard("BAD_DATE", `дата «${String(item.dueDate)}» не в формате ГГГГ-ММ-ДД`);
      return done([]);
    }
    if (!Array.isArray(item.modules) || item.modules.some((position) => !Number.isInteger(position))) {
      hard("COVERAGE", "номера модулей должны быть целыми числами");
      return done([]);
    }
  }

  const byDate = new Map<string, number[]>();
  for (const item of input.items) byDate.set(item.dueDate, [...(byDate.get(item.dueDate) ?? []), ...item.modules]);
  const sorted = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dueDate, modules]) => ({ dueDate, modules: [...modules].sort((a, b) => a - b) }));

  const paid = new Set(credit.paid);
  const unpaid = input.modules.map((module) => module.position).filter((position) => !paid.has(position));
  const seen = new Map<number, number>();
  for (const item of sorted) {
    for (const position of item.modules) seen.set(position, (seen.get(position) ?? 0) + 1);
  }
  for (const position of seen.keys()) {
    if (!prices.has(position)) hard("COVERAGE", `модуля ${position} нет в курсе`);
    else if (paid.has(position)) hard("COVERAGE", `модуль ${position} уже оплачен`);
  }
  for (const [position, count] of seen) if (count > 1) hard("COVERAGE", `модуль ${position} встречается ${count} раза`);
  for (const position of unpaid) if (!seen.has(position)) hard("COVERAGE", `в графике нет модуля ${position}`);
  for (let index = 1; index < sorted.length; index += 1) {
    const before = Math.max(...sorted[index - 1]!.modules);
    const after = Math.min(...sorted[index]!.modules);
    if (after < before) hard("ORDER", "модули оплачиваются по порядку: более поздний модуль не может идти раньше");
  }

  const normalized: PlanItem[] = sorted.map((item, index) => ({
    seq: index + 1,
    dueDate: item.dueDate,
    modules: item.modules,
    amountKop: item.modules.reduce((sum, position) => sum + (prices.get(position) ?? 0), 0),
  }));

  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  if (normalized.some((item) => item.dueDate < input.today)) hard("DATE_IN_PAST", "дата платежа уже прошла");
  if (input.kind === "initial" && daysBetween(input.today, first.dueDate) > pace.first_payment_max_delay_days) {
    soft("FIRST_LATE", `первый платёж позже чем через ${pace.first_payment_max_delay_days} дн.`);
  }

  for (const item of normalized) {
    if (item.modules.length > 1 && !pace.allow_merge_modules) soft("MERGE", "несколько модулей в одном платеже правила не разрешают");
    else if (item.modules.length > pace.max_modules_per_payment) {
      soft("MERGE", `в одном платеже не больше ${pace.max_modules_per_payment} модулей`);
    }
  }

  const gapDates = [
    ...(input.kind === "revision" && input.lastPaidDate && isIsoDate(input.lastPaidDate) ? [input.lastPaidDate] : []),
    ...normalized.map((item) => item.dueDate),
  ];
  for (let index = 1; index < gapDates.length; index += 1) {
    const gap = daysBetween(gapDates[index - 1]!, gapDates[index]!);
    if (gap < pace.min_gap_days || gap > pace.max_gap_days) {
      soft("GAP", `между платежами ${gap} дн., правила: от ${pace.min_gap_days} до ${pace.max_gap_days}`);
      break;
    }
  }

  const start = input.firstPaymentDate && isIsoDate(input.firstPaymentDate) ? input.firstPaymentDate : first.dueDate;
  const span = daysBetween(start, last.dueDate);
  if (span > pace.owner_limits.max_total_span_days) {
    hard("SPAN", `курс растягивается на ${span} дн., предел ${pace.owner_limits.max_total_span_days}`);
  } else if (span > pace.max_total_span_days) {
    soft("SPAN", `курс растягивается на ${span} дн., правила: до ${pace.max_total_span_days}`);
  }

  let shiftDays = 0;
  let countsAsPause = false;
  if (input.kind === "revision" && input.previousPlan?.length) {
    const previousDue = new Map<number, string>();
    for (const item of input.previousPlan) {
      if (isIsoDate(item.dueDate)) for (const position of item.modules) previousDue.set(position, item.dueDate);
    }
    const earliest = normalized[0]!;
    const before = earliest.modules.map((position) => previousDue.get(position)).filter((value): value is string => Boolean(value));
    if (before.length) shiftDays = Math.max(0, daysBetween(before.sort()[0]!, earliest.dueDate));
    if (shiftDays > 0) {
      countsAsPause = true;
      const used = input.pausesUsed ?? 0;
      const limit = used === 0 ? pace.pause.max_pause_days : pace.pause.second_pause_max_days;
      if (shiftDays > pace.owner_limits.max_pause_days) {
        hard("PAUSE_TOO_LONG", `перенос на ${shiftDays} дн. больше предела ${pace.owner_limits.max_pause_days}`);
      } else if (shiftDays > limit) {
        soft("PAUSE_TOO_LONG", `перенос на ${shiftDays} дн., без владельца до ${limit}`);
      }
      if (used >= pace.owner_limits.max_pauses) hard("PAUSE_LIMIT", `переносов уже ${used}, предел ${pace.owner_limits.max_pauses}`);
      else if (used >= pace.pause.max_pauses_per_enrollment) soft("PAUSE_LIMIT", `переносов уже ${used}, без владельца до ${pace.pause.max_pauses_per_enrollment}`);
    }
  }

  return done(normalized, shiftDays, countsAsPause);
}

export function planFromDates(today: string, modules: number[], gapDays: number): DraftItem[] {
  return modules.map((position, index) => ({ dueDate: shiftDate(today, index * gapDays), modules: [position] }));
}
