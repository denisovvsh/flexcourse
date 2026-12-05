import { describe, expect, it } from "vitest";
import { shiftDate } from "./dates.js";
import { parsePace } from "./policy.js";
import { validatePlan, type DraftItem } from "./validate.js";

const today = "2026-12-14";
const d = (days: number) => shiftDate(today, days);

const school = {
  modules: [1, 2, 3, 4].map((position) => ({ position, priceKop: 900_000 })),
  pace: parsePace({
    min_gap_days: 7,
    max_gap_days: 31,
    max_total_span_days: 120,
    first_payment_max_delay_days: 14,
    allow_merge_modules: true,
    max_modules_per_payment: 2,
    pause: { max_pause_days: 30, max_pauses_per_enrollment: 2, second_pause_max_days: 14 },
    rescue: { retry_hours: [24, 72], rescue_days: 3, warnings_before_pause: 2 },
    owner_limits: { max_pause_days: 60, max_total_span_days: 180, max_pauses: 3 },
  }),
};

const tutor = {
  modules: [1, 2, 3, 4, 5, 6].map((position) => ({ position, priceKop: 400_000 })),
  pace: parsePace({
    min_gap_days: 3,
    max_gap_days: 21,
    max_total_span_days: 100,
    first_payment_max_delay_days: 7,
    allow_merge_modules: true,
    max_modules_per_payment: 3,
    pause: { max_pause_days: 21, max_pauses_per_enrollment: 3, second_pause_max_days: 21 },
    rescue: { retry_hours: [24, 72], rescue_days: 2, warnings_before_pause: 1 },
    owner_limits: { max_pause_days: 45, max_total_span_days: 140, max_pauses: 5 },
  }),
};

function initial(items: DraftItem[], course = school) {
  return validatePlan({ ...course, paidModules: [], items, today, kind: "initial" });
}

const codes = (result: ReturnType<typeof validatePlan>) => result.violations.map((v) => `${v.severity}:${v.code}`);

describe("validatePlan, таблица 9.4 (школа)", () => {
  it("1 сегодня, 2 через 20 дней, 3 и 4 через 51: в правилах", () => {
    const result = initial([
      { dueDate: d(0), modules: [1] },
      { dueDate: d(20), modules: [2] },
      { dueDate: d(51), modules: [3, 4] },
    ]);
    expect(result.withinPolicy).toBe(true);
    expect(result.totalKop).toBe(3_600_000);
    expect(result.normalized.map((item) => item.amountKop)).toEqual([900_000, 900_000, 1_800_000]);
  });

  it("все четыре сегодня: мягкое MERGE", () => {
    const result = initial([{ dueDate: d(0), modules: [1, 2, 3, 4] }]);
    expect(result.ok).toBe(true);
    expect(result.withinPolicy).toBe(false);
    expect(codes(result)).toContain("soft:MERGE");
  });

  it("шаг 30 дней: срок 90, в правилах", () => {
    const result = initial([0, 30, 60, 90].map((offset, index) => ({ dueDate: d(offset), modules: [index + 1] })));
    expect(result.withinPolicy).toBe(true);
  });

  it("модуль 2 через 3 дня и через 45 дней: мягкое GAP", () => {
    expect(codes(initial([{ dueDate: d(0), modules: [1] }, { dueDate: d(3), modules: [2] }, { dueDate: d(20), modules: [3] }, { dueDate: d(40), modules: [4] }]))).toContain("soft:GAP");
    expect(codes(initial([{ dueDate: d(0), modules: [1] }, { dueDate: d(45), modules: [2] }, { dueDate: d(60), modules: [3] }, { dueDate: d(80), modules: [4] }]))).toContain("soft:GAP");
  });

  it("нет модуля 3: жёсткое COVERAGE", () => {
    const result = initial([{ dueDate: d(0), modules: [1] }, { dueDate: d(20), modules: [2] }, { dueDate: d(40), modules: [4] }]);
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain("hard:COVERAGE");
  });

  it("последний на 130-й день мягкий SPAN, на 200-й жёсткий", () => {
    const span130 = initial([{ dueDate: d(0), modules: [1] }, { dueDate: d(31), modules: [2] }, { dueDate: d(62), modules: [3] }, { dueDate: d(130), modules: [4] }]);
    expect(codes(span130)).toContain("soft:SPAN");
    expect(span130.ok).toBe(true);
    const span200 = initial([{ dueDate: d(0), modules: [1] }, { dueDate: d(31), modules: [2] }, { dueDate: d(62), modules: [3] }, { dueDate: d(200), modules: [4] }]);
    expect(codes(span200)).toContain("hard:SPAN");
    expect(span200.ok).toBe(false);
  });

  it("прошлая дата, мусор вместо даты и обратный порядок модулей отклоняются", () => {
    expect(codes(initial([{ dueDate: d(-1), modules: [1, 2] }, { dueDate: d(20), modules: [3, 4] }]))).toContain("hard:DATE_IN_PAST");
    expect(codes(initial([{ dueDate: "завтра", modules: [1] }, { dueDate: "потом", modules: [2, 3, 4] }]))).toContain("hard:BAD_DATE");
    expect(codes(initial([4, 3, 2, 1].map((module, index) => ({ dueDate: d(index * 10), modules: [module] }))))).toContain("hard:ORDER");
  });

  it("первый платёж позже 14 дней: мягкое FIRST_LATE", () => {
    expect(codes(initial([{ dueDate: d(20), modules: [1, 2] }, { dueDate: d(40), modules: [3, 4] }]))).toContain("soft:FIRST_LATE");
  });

  it("сумму считает код из цен модулей", () => {
    const result = initial([{ dueDate: d(0), modules: [1, 2] }, { dueDate: d(20), modules: [3, 4] }]);
    expect(result.normalized.map((item) => item.amountKop)).toEqual([1_800_000, 1_800_000]);
  });
});

describe("validatePlan, возвращение после возврата", () => {
  const steps = (modules: number[]) => modules.map((module, index) => ({ dueDate: d(index * 10), modules: [module] }));
  const back = (creditKop: number, items: DraftItem[], paidModules: number[] = []) =>
    validatePlan({ ...school, paidModules, creditKop, items, today, kind: "initial" });

  it("удержано 3 000 за урок модуля 1: доплата за модуль 1 — 6 000, остальные по цене", () => {
    const result = back(300_000, steps([1, 2, 3, 4]));
    expect(result.withinPolicy).toBe(true);
    expect(result.normalized.map((item) => item.amountKop)).toEqual([600_000, 900_000, 900_000, 900_000]);
    expect(result.totalKop).toBe(3_300_000);
    expect(result.credit.discount).toEqual({ position: 1, kop: 300_000 });
  });

  it("удержано 12 000: модуль 1 зачтён целиком, его нет в графике, модуль 2 — 6 000", () => {
    expect(codes(back(1_200_000, steps([1, 2, 3, 4])))).toContain("hard:COVERAGE");
    const result = back(1_200_000, steps([2, 3, 4]));
    expect(result.ok).toBe(true);
    expect(result.credit.covered).toEqual([1]);
    expect(result.normalized.map((item) => item.amountKop)).toEqual([600_000, 900_000, 900_000]);
  });

  it("после доплаты за модуль 1 зачёт уже израсходован: перенос остальных по полной цене", () => {
    const result = back(300_000, steps([2, 3, 4]), [1]);
    expect(result.credit.discount).toBeNull();
    expect(result.normalized.map((item) => item.amountKop)).toEqual([900_000, 900_000, 900_000]);
  });
});

describe("validatePlan, переносы (revision)", () => {
  const previous: DraftItem[] = [
    { dueDate: d(0), modules: [1] },
    { dueDate: d(20), modules: [2] },
    { dueDate: d(40), modules: [3] },
    { dueDate: d(60), modules: [4] },
  ];
  const revise = (shift3: number, shift4: number, pausesUsed: number) =>
    validatePlan({
      ...school,
      paidModules: [1, 2],
      items: [
        { dueDate: d(40 + shift3), modules: [3] },
        { dueDate: d(60 + shift4), modules: [4] },
      ],
      today: d(40),
      kind: "revision",
      firstPaymentDate: d(0),
      lastPaidDate: d(20),
      previousPlan: previous,
      pausesUsed,
    });

  it("сдвиги 2 и 3 дня, первый перенос: в правилах", () => {
    const result = revise(2, 3, 0);
    expect(result.withinPolicy).toBe(true);
    expect(result.countsAsPause).toBe(true);
    expect(result.shiftDays).toBe(2);
  });

  it("второй перенос на 20 дней: мягкое PAUSE_TOO_LONG", () => {
    expect(codes(revise(20, 20, 1))).toContain("soft:PAUSE_TOO_LONG");
  });

  it("первый перенос на 60 дней мягкий, на 61 жёсткий", () => {
    const sixty = revise(60, 60, 0);
    expect(codes(sixty)).toContain("soft:PAUSE_TOO_LONG");
    expect(codes(sixty)).not.toContain("hard:PAUSE_TOO_LONG");
    expect(codes(revise(61, 61, 0))).toContain("hard:PAUSE_TOO_LONG");
  });

  it("третий перенос мягкий PAUSE_LIMIT, четвёртый жёсткий", () => {
    expect(codes(revise(2, 2, 2))).toContain("soft:PAUSE_LIMIT");
    expect(codes(revise(2, 2, 3))).toContain("hard:PAUSE_LIMIT");
  });

  it("оплаченный модуль в новом графике отклоняется", () => {
    const result = validatePlan({
      ...school,
      paidModules: [1, 2],
      items: [{ dueDate: d(42), modules: [2, 3] }, { dueDate: d(63), modules: [4] }],
      today: d(40),
      kind: "revision",
    });
    expect(codes(result)).toContain("hard:COVERAGE");
  });
});

describe("validatePlan, репетитор", () => {
  it("шесть модулей через неделю: в правилах", () => {
    const result = initial([0, 7, 14, 21, 28, 35].map((offset, index) => ({ dueDate: d(offset), modules: [index + 1] })), tutor);
    expect(result.withinPolicy).toBe(true);
    expect(result.totalKop).toBe(2_400_000);
  });

  it("три модуля в одном платеже можно, четыре нельзя", () => {
    expect(initial([{ dueDate: d(0), modules: [1, 2, 3] }, { dueDate: d(14), modules: [4, 5, 6] }], tutor).withinPolicy).toBe(true);
    expect(codes(initial([{ dueDate: d(0), modules: [1, 2, 3, 4] }, { dueDate: d(14), modules: [5, 6] }], tutor))).toContain("soft:MERGE");
  });
});
