import { formatRub } from "./money.js";
import type { RefundMethod } from "./policy.js";

export type RefundModule = { position: number; priceKop: number; lessons: number[]; units?: number };
export type RefundPayment = { id: string; amountKop: number; refundedKop: number; paidAt: string };

export type RefundQuoteInput = {
  totalKop: number;
  modules: RefundModule[];
  paidModules: number[];
  payments: RefundPayment[];
  openedLessons: number[];
  /** Бесплатные уроки не считаются пройденной платной частью. */
  freeLessons?: number[];
  /** Внесено по частям при оплате по урокам: предел удержания за открытую часть — внесённое, а не её цена. */
  coveredKopByModule?: Record<number, number>;
  startedModules?: number[];
  totalLessons: number;
  durationWeeks: number;
  accessStartedAt: string | null;
  now: string;
  method: RefundMethod;
  refundedKop?: number;
  /** Удержано при прошлом возврате за пройденное: второй раз не возвращается. */
  creditKop?: number;
  expensesKop?: number;
};

export type RefundQuote = {
  allowed: boolean;
  reason?: "NOTHING_TO_REFUND";
  method: RefundMethod;
  shareByWeeksPct: number;
  shareByLessonsPct: number;
  sharePct: number;
  paidKop: number;
  costByShareKop: number;
  openedCostKop: number;
  costConsumedKop: number;
  expensesKop: number;
  refundKop: number;
  openedModules: number[];
  unopenedRefundKop: number;
  parts: { paymentId: string; amountKop: number }[];
  explanation: string;
};

const pct = (value: number) => Math.round(value * 1000) / 10;

export function refundQuote(input: RefundQuoteInput): RefundQuote {
  const paid = new Set(input.paidModules);
  const free = new Set(input.freeLessons ?? []);
  const opened = new Set(input.openedLessons.filter((lesson) => !free.has(lesson)));
  const started = new Set(input.startedModules ?? []);
  const isOpened = (module: RefundModule) => started.has(module.position) || module.lessons.some((lesson) => opened.has(lesson));
  const openedModules = input.modules.filter(isOpened).map((module) => module.position);
  const covered = input.coveredKopByModule;
  const openedCostKop = covered
    ? input.modules.filter(isOpened).reduce((sum, module) => sum + (covered[module.position] ?? 0), 0)
    : input.modules.filter((module) => paid.has(module.position) && isOpened(module)).reduce((sum, module) => sum + module.priceKop, 0);
  const paidKop = input.payments.reduce((sum, payment) => sum + payment.amountKop, 0);
  const refundedKop = input.refundedKop ?? input.payments.reduce((sum, payment) => sum + payment.refundedKop, 0);

  const weeks = input.accessStartedAt
    ? Math.floor((Date.parse(input.now) - Date.parse(input.accessStartedAt)) / (7 * 86_400_000))
    : 0;
  const weeksShare = input.durationWeeks > 0 ? Math.min(1, Math.max(0, weeks) / input.durationWeeks) : 0;
  const paidLessons = Math.max(0, input.totalLessons - free.size);
  const lessonsShare = paidLessons > 0 ? Math.min(1, opened.size / paidLessons) : 0;
  const totalUnits = input.modules.reduce((sum, module) => sum + (module.units ?? 1), 0);
  const startedUnits = input.modules.filter(isOpened).reduce((sum, module) => sum + (module.units ?? 1), 0);
  const unitsShare = totalUnits > 0 ? startedUnits / totalUnits : 0;

  const share =
    input.method === "proportional_weeks"
      ? weeksShare
      : input.method === "proportional_lessons"
        ? lessonsShare
        : input.method === "proportional_units"
          ? unitsShare
          : input.method === "proportional_max"
            ? Math.max(weeksShare, lessonsShare)
            : 0;

  const costByShareKop = input.method === "unstarted_full" ? openedCostKop : Math.round(input.totalKop * share);
  const costConsumedKop = Math.max(Math.min(costByShareKop, openedCostKop), input.creditKop ?? 0);
  const expensesKop = Math.max(0, Math.min(input.expensesKop ?? 0, paidKop - refundedKop - costConsumedKop));
  const refundKop = Math.max(0, paidKop - refundedKop - costConsumedKop - expensesKop);
  const unopenedRefundKop = input.modules
    .filter((module) => paid.has(module.position) && !isOpened(module))
    .reduce((sum, module) => sum + module.priceKop, 0);

  const parts: { paymentId: string; amountKop: number }[] = [];
  let left = refundKop;
  for (const payment of [...input.payments].sort((a, b) => b.paidAt.localeCompare(a.paidAt))) {
    if (left <= 0) break;
    const available = payment.amountKop - payment.refundedKop;
    if (available <= 0) continue;
    const amountKop = Math.min(available, left);
    parts.push({ paymentId: payment.id, amountKop });
    left -= amountKop;
  }

  const paidText = `Оплачено ${formatRub(paidKop)}` + (refundedKop ? `, уже возвращено ${formatRub(refundedKop)}` : "");
  const explanation =
    refundKop === 0
      ? `${paidText}, пройденная часть стоит ${formatRub(costConsumedKop)}. Вернуть по правилам нечего.`
      : `${paidText}. Пройдено: по неделям ${pct(weeksShare)}%, по урокам ${pct(lessonsShare)}%. ` +
        `За пройденную часть удерживается ${formatRub(costConsumedKop)}` +
        (expensesKop ? `, подтверждённые расходы ${formatRub(expensesKop)}` : "") +
        `. Вернётся ${formatRub(refundKop)}` +
        (unopenedRefundKop ? `, неоткрытые модули полностью.` : ".");

  return {
    allowed: refundKop > 0,
    ...(refundKop > 0 ? {} : { reason: "NOTHING_TO_REFUND" as const }),
    method: input.method,
    shareByWeeksPct: pct(weeksShare),
    shareByLessonsPct: pct(lessonsShare),
    sharePct: pct(input.method === "unstarted_full" ? (input.totalKop ? openedCostKop / input.totalKop : 0) : share),
    paidKop,
    costByShareKop,
    openedCostKop,
    costConsumedKop,
    expensesKop,
    refundKop,
    openedModules,
    unopenedRefundKop,
    parts,
    explanation,
  };
}
