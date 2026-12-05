import { describe, expect, it } from "vitest";
import { refundQuote, type RefundModule, type RefundPayment } from "./refund.js";

const schoolModules: RefundModule[] = [
  { position: 1, priceKop: 900_000, lessons: [1, 2, 3] },
  { position: 2, priceKop: 900_000, lessons: [4, 5, 6] },
  { position: 3, priceKop: 900_000, lessons: [7, 8, 9] },
  { position: 4, priceKop: 900_000, lessons: [10, 11, 12] },
];
const start = "2026-12-14T10:00:00Z";
const afterDays = (days: number) => new Date(Date.parse(start) + days * 86_400_000).toISOString();
const pays = (count: number, amountKop = 900_000): RefundPayment[] =>
  Array.from({ length: count }, (_, index) => ({ id: `p${index + 1}`, amountKop, refundedKop: 0, paidAt: afterDays(index * 3) }));

function school(paidModules: number[], openedLessons: number[], days: number, expensesKop = 0) {
  return refundQuote({
    totalKop: 3_600_000,
    modules: schoolModules,
    paidModules,
    payments: pays(paidModules.length),
    openedLessons,
    totalLessons: 12,
    durationWeeks: 8,
    accessStartedAt: start,
    now: afterDays(days),
    method: "proportional_max",
    expensesKop,
  });
}

describe("refundQuote, таблица 13.2", () => {
  it("Ирина: оплачено 36 000, открыт модуль 1, 15 дней: возврат 27 000 тремя частями", () => {
    const quote = school([1, 2, 3, 4], [1, 2], 15);
    expect(quote.shareByWeeksPct).toBe(25);
    expect(quote.costConsumedKop).toBe(900_000);
    expect(quote.refundKop).toBe(2_700_000);
    expect(quote.parts).toEqual([
      { paymentId: "p4", amountKop: 900_000 },
      { paymentId: "p3", amountKop: 900_000 },
      { paymentId: "p2", amountKop: 900_000 },
    ]);
  });

  it("оплачено 9 000, модуль 1, 2 урока, 1 неделя: возврат 3 000, а не 27 000", () => {
    const quote = school([1], [1, 2], 7);
    expect(quote.costByShareKop).toBe(600_000);
    expect(quote.refundKop).toBe(300_000);
  });

  it("оплачено 27 000, модули 1 и 2 открыты, 4 недели: возврат 9 000", () => {
    expect(school([1, 2, 3], [1, 2, 3, 4, 5, 6], 28).refundKop).toBe(900_000);
  });

  it("все 12 уроков открыты: NOTHING_TO_REFUND", () => {
    const quote = school([1, 2, 3, 4], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 56);
    expect(quote.allowed).toBe(false);
    expect(quote.reason).toBe("NOTHING_TO_REFUND");
  });

  it("подтверждённые расходы 1 500: возврат 3 000", () => {
    const quote = school([1], [1], 7, 150_000);
    expect(quote.costConsumedKop).toBe(450_000);
    expect(quote.expensesKop).toBe(150_000);
    expect(quote.refundKop).toBe(300_000);
  });

  const tutorModules: RefundModule[] = [
    { position: 1, priceKop: 400_000, lessons: [1, 2, 3] },
    { position: 2, priceKop: 400_000, lessons: [4, 5, 6] },
    { position: 3, priceKop: 400_000, lessons: [7, 8, 9] },
    { position: 4, priceKop: 400_000, lessons: [10, 11, 12] },
    { position: 5, priceKop: 400_000, lessons: [13, 14] },
    { position: 6, priceKop: 400_000, lessons: [15, 16] },
  ];
  const tutor = (paidModules: number[], openedLessons: number[]) =>
    refundQuote({
      totalKop: 2_400_000,
      modules: tutorModules,
      paidModules,
      payments: pays(paidModules.length, 400_000),
      openedLessons,
      totalLessons: 16,
      durationWeeks: 8,
      accessStartedAt: start,
      now: afterDays(10),
      method: "proportional_lessons",
    });

  it("репетитор: оплачено 12 000, 4 урока: возврат 6 000", () => {
    expect(tutor([1, 2, 3], [1, 2, 3, 4]).refundKop).toBe(600_000);
  });

  it("репетитор: оплачено 8 000, 6 уроков: возврат 0", () => {
    expect(tutor([1, 2], [1, 2, 3, 4, 5, 6]).refundKop).toBe(0);
  });

  describe("повторный возврат после возвращения", () => {
    const lessonsQuote = (paidModules: number[], payments: RefundPayment[], openedLessons: number[]) =>
      refundQuote({
        totalKop: 3_600_000,
        modules: schoolModules,
        paidModules,
        payments,
        openedLessons,
        totalLessons: 12,
        durationWeeks: 8,
        accessStartedAt: start,
        now: afterDays(10),
        method: "proportional_lessons",
        refundedKop: 600_000,
        creditKop: 300_000,
      });
    const first = { id: "p1", amountKop: 900_000, refundedKop: 600_000, paidAt: afterDays(0) };
    const topUp = { id: "p2", amountKop: 600_000, refundedKop: 0, paidAt: afterDays(5) };

    it("доплата ещё не прошла: удержанные 3 000 не возвращаются", () => {
      const quote = lessonsQuote([], [first], [1]);
      expect(quote.refundKop).toBe(0);
      expect(quote.explanation).toMatch(/уже возвращено 6 000/);
    });

    it("доплатил 6 000 и сразу вернул: возвращается доплата, не больше", () => {
      const quote = lessonsQuote([1], [first, topUp], [1]);
      expect(quote.refundKop).toBe(600_000);
      expect(quote.parts).toEqual([{ paymentId: "p2", amountKop: 600_000 }]);
    });

    it("доплатил и прошёл весь модуль 1: вернуть нечего", () => {
      expect(lessonsQuote([1], [first, topUp], [1, 2, 3]).refundKop).toBe(0);
    });
  });

  it("мастерская: оплачено 7 500, начат этап 1: возврат 6 000", () => {
    const quote = refundQuote({
      totalKop: 1_000_000,
      modules: [
        { position: 1, priceKop: 150_000, lessons: [] },
        { position: 2, priceKop: 600_000, lessons: [] },
        { position: 3, priceKop: 250_000, lessons: [] },
      ],
      paidModules: [1, 2],
      payments: [
        { id: "a", amountKop: 150_000, refundedKop: 0, paidAt: afterDays(0) },
        { id: "b", amountKop: 600_000, refundedKop: 0, paidAt: afterDays(1) },
      ],
      openedLessons: [],
      startedModules: [1],
      totalLessons: 0,
      durationWeeks: 4,
      accessStartedAt: start,
      now: afterDays(2),
      method: "unstarted_full",
    });
    expect(quote.refundKop).toBe(600_000);
  });
});
