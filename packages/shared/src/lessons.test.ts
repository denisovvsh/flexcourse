import { describe, expect, it } from "vitest";
import { allocatePayment, defaultPlanDates, lessonAccess, lessonOffers, lessonsLabel, priceLessons } from "./lessons.js";
import { parsePace } from "./policy.js";
import { refundQuote } from "./refund.js";

const modules = [1, 2, 3, 4].map((position) => ({ position, priceKop: 900_000 }));
const lessons = Array.from({ length: 12 }, (_, index) => ({ position: index + 1, modulePosition: Math.floor(index / 3) + 1, isFree: false }));
const withFree = lessons.map((lesson) => ({ ...lesson, isFree: lesson.position === 1 || lesson.position === 4 }));

describe("цена уроков", () => {
  it("часть 9 000 на три урока — по 3 000; бесплатный урок делит цену между двумя платными", () => {
    expect(priceLessons(modules, lessons).slice(0, 3).map((lesson) => lesson.priceKop)).toEqual([300_000, 300_000, 300_000]);
    expect(priceLessons(modules, withFree).slice(0, 3).map((lesson) => lesson.priceKop)).toEqual([0, 450_000, 450_000]);
  });

  it("10 000 на три урока: по 3 333, последний 3 334 — до рубля, сумма равна цене части", () => {
    const priced = priceLessons([{ position: 1, priceKop: 1_000_000 }], lessons.slice(0, 3));
    expect(priced.map((lesson) => lesson.priceKop)).toEqual([333_300, 333_300, 333_400]);
  });
});

describe("доступ по внесённым деньгам", () => {
  it("ничего не оплачено: текущая часть 1, открыты только её бесплатные уроки", () => {
    const access = lessonAccess(modules, withFree, 0);
    expect(access).toMatchObject({ currentModule: 1, currentRemainingKop: 900_000, coveredLessons: [], freeLessons: [1] });
  });

  it("куплен один урок: он открыт, следующий стоит 3 000, до конца части 6 000", () => {
    const access = lessonAccess(modules, lessons, 300_000);
    expect(access.coveredLessons).toEqual([1]);
    expect(access.currentRemainingKop).toBe(600_000);
    expect(lessonOffers(access).map((offer) => offer.amountKop)).toEqual([300_000, 600_000]);
  });

  it("часть 1 оплачена: бесплатный урок части 2 открывается, урок 5 продаётся за 4 500", () => {
    const access = lessonAccess(modules, withFree, 900_000);
    expect(access.paidModules).toEqual([1]);
    expect(access.freeLessons).toEqual([1, 4]);
    expect(access.nextLessons[0]).toEqual({ position: 5, priceKop: 450_000 });
  });

  it("внесено 4 500 при уроках по 3 000: урок 1 открыт, урок 2 доплачивается на 1 500", () => {
    const access = lessonAccess(modules, lessons, 450_000);
    expect(access.coveredLessons).toEqual([1]);
    expect(access.nextLessons.map((lesson) => lesson.priceKop)).toEqual([150_000, 300_000]);
  });
});

describe("раскладка платежа", () => {
  it("покупка двух уроков после первого — строка «модуль 1, уроки 2–3»", () => {
    expect(allocatePayment(modules, lessons, 300_000, 600_000)).toEqual([{ module: 1, amountKop: 600_000, lessons: [2, 3], whole: false }]);
    expect(lessonsLabel([2, 3])).toBe("уроки 2–3");
    expect(lessonsLabel([2, 4])).toBe("уроки 2, 4");
  });

  it("оплата части целиком — одна строка whole", () => {
    expect(allocatePayment(modules, lessons, 900_000, 900_000)).toEqual([{ module: 2, amountKop: 900_000, lessons: [4, 5, 6], whole: true }]);
  });
});

describe("график по умолчанию", () => {
  const pace = parsePace({
    min_gap_days: 7,
    max_gap_days: 31,
    max_total_span_days: 120,
    first_payment_max_delay_days: 14,
    allow_merge_modules: true,
    max_modules_per_payment: 2,
    pause: { max_pause_days: 30, max_pauses_per_enrollment: 2, second_pause_max_days: 14 },
    rescue: { retry_hours: [24, 72], rescue_days: 3, warnings_before_pause: 2 },
    owner_limits: { max_pause_days: 60, max_total_span_days: 180, max_pauses: 3 },
  });

  it("8 недель на 4 части: первая сегодня, дальше каждые 14 дней", () => {
    expect(defaultPlanDates("2026-12-05", [1, 2, 3, 4], pace, 8).map((item) => item.dueDate)).toEqual(["2026-12-05", "2026-12-19", "2027-01-02", "2027-01-16"]);
  });

  it("короткий срок в правилах сжимает шаг, но не ниже минимального интервала", () => {
    const tight = { ...pace, max_total_span_days: 21 };
    expect(defaultPlanDates("2026-12-05", [1, 2, 3, 4], tight, 8).map((item) => item.dueDate)).toEqual(["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"]);
  });
});

describe("возврат с бесплатными уроками и покупкой по урокам", () => {
  const base = {
    totalKop: 3_600_000,
    modules: modules.map((module) => ({ ...module, lessons: lessons.filter((lesson) => lesson.modulePosition === module.position).map((lesson) => lesson.position) })),
    payments: [{ id: "p1", amountKop: 300_000, refundedKop: 0, paidAt: "2026-12-05T10:00:00Z" }],
    totalLessons: 12,
    durationWeeks: 8,
    accessStartedAt: "2026-12-05T10:00:00Z",
    now: "2026-12-06T10:00:00Z",
    method: "proportional_lessons" as const,
  };

  it("куплен и открыт урок 1 за 3 000: вернуть нечего, хотя часть 1 оплачена не целиком", () => {
    const quote = refundQuote({ ...base, paidModules: [], openedLessons: [1], coveredKopByModule: { 1: 300_000 } });
    expect(quote.refundKop).toBe(0);
  });

  it("открыт только бесплатный урок: он не удерживается, 3 000 возвращаются", () => {
    const quote = refundQuote({ ...base, paidModules: [], openedLessons: [1], freeLessons: [1], coveredKopByModule: { 1: 300_000 } });
    expect(quote.refundKop).toBe(300_000);
  });
});
