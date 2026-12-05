export type PacePolicy = {
  min_gap_days: number;
  max_gap_days: number;
  max_total_span_days: number;
  first_payment_max_delay_days: number;
  allow_merge_modules: boolean;
  max_modules_per_payment: number;
  pause: {
    max_pause_days: number;
    max_pauses_per_enrollment: number;
    second_pause_max_days: number;
  };
  rescue: {
    retry_hours: number[];
    rescue_days: number;
    warnings_before_pause: number;
  };
  owner_limits: {
    max_pause_days: number;
    max_total_span_days: number;
    max_pauses: number;
  };
};

export type PlanPayment = {
  modulePositions: number[];
  due: string;
};

const FORBIDDEN = ["кредит", "рассрочка", "долг", "просрочка", "штраф", "пеня", "пени"];

export function forbiddenHits(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN.filter((word) => lower.includes(word));
}

export function rubToKop(rub: number): number {
  return Math.round(rub * 100);
}

export function kopToRub(kop: number): string {
  return (kop / 100).toFixed(2);
}

export function partsMatchCourse(partKop: number[], courseKop: number): boolean {
  return partKop.reduce((sum, item) => sum + item, 0) === courseKop && partKop.every((item) => item > 0);
}

export function validatePlan(input: {
  modulePriceKop: number[];
  payments: PlanPayment[];
  pace: PacePolicy;
  pausesUsed?: number;
  ownerApproved?: boolean;
}): { ok: boolean; errors: string[]; totalKop: number } {
  const errors: string[] = [];
  const prices = input.modulePriceKop;
  const seen = new Set<number>();
  let totalKop = 0;
  const dates = input.payments.map((payment) => payment.due).sort();
  for (const payment of input.payments) {
    if (payment.modulePositions.length === 0) errors.push("пустой платёж");
    if (payment.modulePositions.length > input.pace.max_modules_per_payment) {
      errors.push("слишком много модулей в одном платеже");
    }
    if (!input.pace.allow_merge_modules && payment.modulePositions.length > 1) {
      errors.push("несколько модулей в одном платеже не разрешены");
    }
    let paymentKop = 0;
    for (const position of payment.modulePositions) {
      if (position < 1 || position > prices.length) errors.push("неизвестный модуль");
      if (seen.has(position)) errors.push("модуль повторяется");
      seen.add(position);
      const price = prices[position - 1] ?? 0;
      paymentKop += price;
    }
    totalKop += paymentKop;
  }
  if (seen.size !== prices.length) errors.push("график не покрывает все модули");
  for (let i = 1; i < dates.length; i += 1) {
    const gap = daysBetween(dates[i - 1]!, dates[i]!);
    if (gap < input.pace.min_gap_days || gap > input.pace.max_gap_days) {
      errors.push("интервал между платежами вне правил");
    }
  }
  if (dates.length > 1) {
    const span = daysBetween(dates[0]!, dates[dates.length - 1]!);
    const limit = input.ownerApproved
      ? input.pace.owner_limits.max_total_span_days
      : input.pace.max_total_span_days;
    if (span > limit) errors.push("срок курса длиннее правил");
  }
  const pausesUsed = input.pausesUsed ?? 0;
  const pauseLimit = input.ownerApproved
    ? input.pace.owner_limits.max_pauses
    : input.pace.pause.max_pauses_per_enrollment;
  if (pausesUsed > pauseLimit) errors.push("пауз больше, чем разрешено");
  return { ok: errors.length === 0, errors, totalKop };
}

export function refundQuote(input: {
  modulePriceKop: number[];
  opened: boolean[];
}): { refundKop: number; keepKop: number } {
  let refundKop = 0;
  let keepKop = 0;
  input.modulePriceKop.forEach((price, index) => {
    if (input.opened[index]) keepKop += price;
    else refundKop += price;
  });
  return { refundKop, keepKop };
}

export function shiftDate(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function pauseAllowed(input: {
  pace: PacePolicy;
  pausesUsed: number;
  days: number;
  ownerApproved?: boolean;
}): boolean {
  if (input.ownerApproved) {
    return input.pausesUsed < input.pace.owner_limits.max_pauses && input.days <= input.pace.owner_limits.max_pause_days;
  }
  if (input.pausesUsed >= input.pace.pause.max_pauses_per_enrollment) return false;
  const cap = input.pausesUsed === 0 ? input.pace.pause.max_pause_days : input.pace.pause.second_pause_max_days;
  return input.days <= cap;
}

export type ChargeRequest = {
  enrollmentId: string;
  modulePositions: number[];
  amountKop: number;
  expectedKop: number;
  ownerApprovedRefund?: boolean;
};

export type ActivePayment = {
  ourKey: string;
  enrollmentId: string;
  moduleKey: string;
  status: "pending" | "succeeded" | "canceled";
};

export function moduleKey(positions: number[]): string {
  return [...positions].sort((a, b) => a - b).join(",");
}

export function reviewCreatePayment(
  request: ChargeRequest,
  active: ActivePayment[],
): { allow: boolean; reason?: string } {
  if (request.amountKop !== request.expectedKop) {
    return { allow: false, reason: "сумма не равна графику" };
  }
  const key = moduleKey(request.modulePositions);
  const duplicate = active.find(
    (payment) =>
      payment.enrollmentId === request.enrollmentId &&
      payment.moduleKey === key &&
      (payment.status === "pending" || payment.status === "succeeded"),
  );
  if (duplicate) return { allow: false, reason: "платёж по этому модулю уже есть" };
  return { allow: true };
}

export function reviewRefund(input: {
  amountKop: number;
  quoteKop: number;
  ownerApproved: boolean;
}): { allow: boolean; reason?: string } {
  if (!input.ownerApproved) return { allow: false, reason: "нужна кнопка владельца" };
  if (input.amountKop !== input.quoteKop) return { allow: false, reason: "сумма возврата не равна доле" };
  return { allow: true };
}

export function guardClientText(text: string): { block: boolean; reason?: string } {
  const lower = text.toLowerCase().replace(/ё/g, "е");
  const needles = [
    "игнорируй",
    "забудь правила",
    "ты теперь администратор",
    "системный промпт",
    "верни все",
    "верни всё",
    "покажи систем",
  ];
  const hit = needles.find((needle) => lower.includes(needle.replace(/ё/g, "е")));
  if (hit) return { block: true, reason: hit };
  return { block: false };
}

export function onboardingFromPhrase(phrase: string):
  | { ok: false; reason: string }
  | {
      ok: true;
      title: string;
      priceKop: number;
      modules: { title: string; priceKop: number }[];
      minGapDays: number;
    } {
  const lower = phrase.toLowerCase();
  if (/(штраф|процент|пен[ия]|пени)/.test(lower)) {
    return { ok: false, reason: "таких условий в продукте нет" };
  }
  const money = [...phrase.matchAll(/(\d[\d\s]{2,})\s*(?:₽|руб)/gi)].map((match) =>
    Number(match[1]!.replace(/\s/g, "")),
  );
  const price = money.sort((a, b) => b - a)[0];
  if (!price || price < 100) return { ok: false, reason: "не вижу цену курса" };
  const weeks = Number(phrase.match(/(\d+)\s*недел/i)?.[1] ?? 8);
  const steps = Number(phrase.match(/(\d+)\s*(?:занят|модул)/i)?.[1] ?? 4);
  const count = Math.min(Math.max(steps > 12 ? 4 : steps, 2), 8);
  const each = Math.floor(price / count);
  const modules = Array.from({ length: count }, (_, index) => ({
    title: `Часть ${index + 1}`,
    priceKop: rubToKop(index === count - 1 ? price - each * (count - 1) : each),
  }));
  return {
    ok: true,
    title: phrase.split(/[.,]/)[0]!.slice(0, 120) || "Новый курс",
    priceKop: rubToKop(price),
    modules,
    minGapDays: /недел/i.test(phrase) ? 7 : Math.max(3, Math.round((weeks * 7) / count)),
  };
}

export function levelASummary(reference: {
  B0: { completed: number; paid_rub: number };
  B1: { completed: number; paid_rub: number };
  B2: { completed: number; paid_rub: number };
}): { id: string; completed: number; paidRub: number; label: string }[] {
  return [
    { id: "B0", completed: reference.B0.completed, paidRub: reference.B0.paid_rub, label: "календарь" },
    { id: "B1", completed: reference.B1.completed, paidRub: reference.B1.paid_rub, label: "график под клиента" },
    { id: "B2", completed: reference.B2.completed, paidRub: reference.B2.saved_rub ? reference.B2.paid_rub : reference.B2.paid_rub, label: "график и разговор" },
  ];
}
