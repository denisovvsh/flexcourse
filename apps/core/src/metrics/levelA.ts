import { createHash } from "node:crypto";

export type SyntheticClient = {
  id: string;
  label: string;
  budget_now_rub: number;
  income_days: number[];
  spendable_per_payday_rub: number;
  shock: {
    month?: number;
    delay_days?: number;
    budget_drop?: number;
    exit?: boolean;
    jitter_days?: number;
    card_fail?: string;
    reject_menu?: boolean;
  } | null;
};

export type LevelAConfig = { price_rub: number; modules: number; horizon_days: number; min_gap_days: number; max_gap_days: number; start_delay_days: number };

export type Strategy = "B0" | "B0P_strict" | "B0P_flexible" | "B1" | "B2";

export type ClientResult = {
  id: string;
  completed: boolean;
  modulesPaid: number;
  paidRub: number;
  atRiskRub: number;
  savedRub: number;
  daysToPay: number[];
  rescues: number;
};

export type StrategyResult = {
  strategy: Strategy;
  clients: number;
  completed: number;
  completionPct: number;
  paidRub: number;
  totalRub: number;
  atRiskRub: number;
  savedRub: number;
  savedPct: number;
  medianDaysToPay: number | null;
  ownerMinutes: [number, number];
  perClient: ClientResult[];
};

const SPAN_LIMIT = 120;
const PAUSES = [30, 14];

function incomeByDay(client: SyntheticClient, horizon: number): number[] {
  const income = new Array<number>(horizon + 60).fill(0);
  const shock = client.shock ?? {};
  for (let month = 1; month <= Math.ceil(horizon / 30) + 1; month += 1) {
    if (shock.exit && shock.month && month >= shock.month) break;
    for (const day of client.income_days) {
      let shift = 0;
      if (shock.month === month && shock.delay_days) shift += shock.delay_days;
      if (shock.jitter_days && month > 1) shift += month % 2 === 0 ? shock.jitter_days : -shock.jitter_days;
      const index = (month - 1) * 30 + (day - 1) + shift;
      if (index < 0 || index >= income.length) continue;
      const factor = shock.month === month && shock.budget_drop !== undefined ? shock.budget_drop : 1;
      income[index]! += client.spendable_per_payday_rub * factor;
    }
  }
  return income;
}

class Wallet {
  private readonly cumulative: number[];
  paid = 0;
  constructor(client: SyntheticClient, horizon: number) {
    const income = incomeByDay(client, horizon);
    this.cumulative = [];
    let total = client.budget_now_rub;
    for (const amount of income) {
      total += amount;
      this.cumulative.push(total);
    }
  }
  cash(day: number): number {
    const index = Math.min(Math.max(day, 0), this.cumulative.length - 1);
    return this.cumulative[index]! - this.paid;
  }
  firstDayWith(amount: number, from: number, to: number, extraPaid = 0): number | null {
    for (let day = Math.max(0, from); day <= to; day += 1) if (this.cumulative[Math.min(day, this.cumulative.length - 1)]! - this.paid - extraPaid >= amount) return day;
    return null;
  }
}

function exited(client: SyntheticClient, day: number): boolean {
  const shock = client.shock;
  return Boolean(shock?.exit && shock.month && day >= (shock.month - 1) * 30);
}

function fraction(id: string, module: number): number {
  return createHash("sha256").update(`${id}:${module}`).digest()[0]! / 256;
}

/** Подбор графика под выплаты клиента: первая дата с деньгами внутри интервалов правил, иначе последняя допустимая дата интервала. */
export function fitPlan(client: SyntheticClient, config: LevelAConfig): number[] {
  const wallet = new Wallet({ ...client, shock: null }, config.horizon_days);
  const price = config.price_rub;
  const dates: number[] = [];
  let reserved = 0;
  for (let module = 0; module < config.modules; module += 1) {
    const from = module === 0 ? 0 : dates[module - 1]! + config.min_gap_days;
    const to = module === 0 ? config.start_delay_days : dates[module - 1]! + config.max_gap_days;
    const day = wallet.firstDayWith(price, from, to, reserved) ?? to;
    if (dates.length && day - dates[0]! > SPAN_LIMIT) break;
    dates.push(day);
    reserved += price;
  }
  return dates;
}

function run(client: SyntheticClient, config: LevelAConfig, strategy: Strategy, f: number): ClientResult {
  const wallet = new Wallet(client, config.horizon_days);
  const price = config.price_rub;
  const result: ClientResult = { id: client.id, completed: false, modulesPaid: 0, paidRub: 0, atRiskRub: 0, savedRub: 0, daysToPay: [], rescues: 0 };
  let dues: number[];
  if (strategy === "B0") dues = [0, 30, 60, 90];
  else if (strategy === "B0P_strict") dues = [0, 30, 60, 90];
  else if (strategy === "B0P_flexible") {
    const start = wallet.firstDayWith(price, 0, config.start_delay_days);
    if (start === null) return result;
    dues = [0, 30, 60, 90].map((offset) => start + offset);
  } else {
    dues = fitPlan(client, config);
    if (!dues.length) return result;
  }

  let pausesUsed = 0;
  let cardFailUsed = false;
  for (let module = 0; module < dues.length; module += 1) {
    const due = dues[module]!;
    const attempts =
      strategy === "B0P_strict" || strategy === "B0P_flexible"
        ? module === 0
          ? [0]
          : [0, 1, 3, 5, 7]
        : [0, 1, 3];
    let paidDay: number | null = null;
    let firstFail: number | null = null;
    for (const offset of attempts) {
      const day = due + offset;
      if (exited(client, day)) break;
      const cardFail = client.shock?.card_fail && module === 1 && !cardFailUsed;
      if (cardFail) cardFailUsed = true;
      if (!cardFail && wallet.cash(day) >= price) {
        paidDay = day;
        break;
      }
      firstFail ??= day;
    }
    if (paidDay === null && (strategy === "B0P_strict" || strategy === "B0P_flexible") && module > 0) {
      const day = wallet.firstDayWith(price, due + 8, due + 14);
      if (day !== null && !exited(client, day)) paidDay = day;
    }
    if (paidDay === null && strategy === "B2" && firstFail !== null && pausesUsed < PAUSES.length && fraction(client.id, module) < f) {
      const day = wallet.firstDayWith(price, due + 1, due + PAUSES[pausesUsed]!);
      if (day !== null && !exited(client, day)) {
        const shift = day - due;
        pausesUsed += 1;
        result.rescues += 1;
        paidDay = day;
        for (let next = module + 1; next < dues.length; next += 1) dues[next]! += shift;
      }
    }
    if (firstFail !== null) result.atRiskRub += price;
    if (paidDay === null) break;
    wallet.paid += price;
    result.modulesPaid += 1;
    result.paidRub += price;
    if (firstFail !== null) {
      result.savedRub += price;
      result.daysToPay.push(paidDay - firstFail);
    }
  }
  result.completed = result.modulesPaid === config.modules;
  return result;
}

export function simulate(clients: SyntheticClient[], config: LevelAConfig, strategy: Strategy, f = 1): StrategyResult {
  const perClient = clients.map((client) => run(client, config, strategy, f));
  const completed = perClient.filter((row) => row.completed).length;
  const paidRub = perClient.reduce((sum, row) => sum + row.paidRub, 0);
  const atRiskRub = perClient.reduce((sum, row) => sum + row.atRiskRub, 0);
  const savedRub = perClient.reduce((sum, row) => sum + row.savedRub, 0);
  const days = perClient.flatMap((row) => row.daysToPay).sort((a, b) => a - b);
  const rescues = perClient.reduce((sum, row) => sum + row.rescues, 0);
  return {
    strategy,
    clients: clients.length,
    completed,
    completionPct: Math.round((completed / clients.length) * 100),
    paidRub,
    totalRub: clients.length * config.price_rub * config.modules,
    atRiskRub,
    savedRub,
    savedPct: atRiskRub ? Math.round((savedRub / atRiskRub) * 100) : 0,
    medianDaysToPay: days.length ? days[Math.floor(days.length / 2)]! : null,
    ownerMinutes: [rescues * 5, rescues * 10],
    perClient,
  };
}
