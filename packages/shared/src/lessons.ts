import { shiftDate } from "./dates.js";
import type { PacePolicy } from "./policy.js";
import type { DraftItem } from "./validate.js";

export type PriceModule = { position: number; priceKop: number };
export type PriceLessonInput = { position: number; modulePosition: number; isFree?: boolean };
export type PricedLesson = { position: number; module: number; priceKop: number; isFree: boolean };

/** Цена части делится поровну между её платными уроками, до рубля; остаток достаётся последнему платному уроку. */
export function priceLessons(modules: PriceModule[], lessons: PriceLessonInput[]): PricedLesson[] {
  const result: PricedLesson[] = [];
  for (const module of [...modules].sort((a, b) => a.position - b.position)) {
    const own = lessons.filter((lesson) => lesson.modulePosition === module.position).sort((a, b) => a.position - b.position);
    const paidCount = own.filter((lesson) => !lesson.isFree).length;
    const base = paidCount ? Math.floor(module.priceKop / paidCount / 100) * 100 : 0;
    let index = 0;
    for (const lesson of own) {
      if (lesson.isFree) {
        result.push({ position: lesson.position, module: module.position, priceKop: 0, isFree: true });
        continue;
      }
      index += 1;
      const priceKop = index === paidCount ? module.priceKop - base * (paidCount - 1) : base;
      result.push({ position: lesson.position, module: module.position, priceKop, isFree: false });
    }
  }
  return result;
}

export type LessonAccess = {
  /** Сколько внесено в каждую часть. */
  coveredKop: Record<number, number>;
  /** Части, оплаченные целиком. */
  paidModules: number[];
  /** Первая часть, оплаченная не целиком; null — курс оплачен. */
  currentModule: number | null;
  currentRemainingKop: number;
  /** Платные уроки, на которые хватило денег. */
  coveredLessons: number[];
  /** Бесплатные уроки текущей и пройденных частей. */
  freeLessons: number[];
  /** Неоплаченные уроки текущей части по порядку: первый может быть дешевле, если часть его цены уже внесена. */
  nextLessons: { position: number; priceKop: number }[];
};

/** Внесённые деньги ложатся на части и их платные уроки по порядку. */
export function lessonAccess(modules: PriceModule[], lessons: PriceLessonInput[], netKop: number): LessonAccess {
  const priced = priceLessons(modules, lessons);
  const access: LessonAccess = { coveredKop: {}, paidModules: [], currentModule: null, currentRemainingKop: 0, coveredLessons: [], freeLessons: [], nextLessons: [] };
  let left = Math.max(0, netKop);
  for (const module of [...modules].sort((a, b) => a.position - b.position)) {
    const take = Math.min(left, module.priceKop);
    left -= take;
    access.coveredKop[module.position] = take;
    const current = take < module.priceKop && access.currentModule === null;
    if (take === module.priceKop) access.paidModules.push(module.position);
    if (current) {
      access.currentModule = module.position;
      access.currentRemainingKop = module.priceKop - take;
    }
    let spent = 0;
    let blocked = false;
    for (const lesson of priced.filter((item) => item.module === module.position && !item.isFree)) {
      if (!blocked && spent + lesson.priceKop <= take) {
        access.coveredLessons.push(lesson.position);
        spent += lesson.priceKop;
        continue;
      }
      blocked = true;
      if (current) {
        access.nextLessons.push({ position: lesson.position, priceKop: lesson.priceKop - (access.nextLessons.length ? 0 : take - spent) });
      }
    }
  }
  access.freeLessons = priced
    .filter((lesson) => lesson.isFree && (access.currentModule === null || lesson.module <= access.currentModule))
    .map((lesson) => lesson.position);
  return access;
}

/** Суммы, на которые можно купить уроки текущей части вперёд: один урок, два, … до конца части. */
export function lessonOffers(access: LessonAccess): { count: number; amountKop: number; lessons: number[] }[] {
  let total = 0;
  return access.nextLessons.map((lesson, index) => {
    total += lesson.priceKop;
    return { count: index + 1, amountKop: total, lessons: access.nextLessons.slice(0, index + 1).map((item) => item.position) };
  });
}

export type PaymentLine = { module: number; amountKop: number; lessons: number[]; whole: boolean };

/** Раскладка платежа по частям и урокам с учётом уже внесённого: для чека и сообщения клиенту. */
export function allocatePayment(modules: PriceModule[], lessons: PriceLessonInput[], netKop: number, amountKop: number): PaymentLine[] {
  const before = lessonAccess(modules, lessons, netKop);
  const after = lessonAccess(modules, lessons, netKop + amountKop);
  const lines: PaymentLine[] = [];
  for (const module of [...modules].sort((a, b) => a.position - b.position)) {
    const delta = (after.coveredKop[module.position] ?? 0) - (before.coveredKop[module.position] ?? 0);
    if (delta <= 0) continue;
    const opened = after.coveredLessons.filter((position) => !before.coveredLessons.includes(position));
    const own = new Set(lessons.filter((lesson) => lesson.modulePosition === module.position).map((lesson) => lesson.position));
    lines.push({
      module: module.position,
      amountKop: delta,
      lessons: opened.filter((position) => own.has(position)),
      whole: (before.coveredKop[module.position] ?? 0) === 0 && delta === module.priceKop,
    });
  }
  return lines;
}

/** «урок 2», «уроки 2–3», «уроки 2, 4». */
export function lessonsLabel(positions: number[]): string {
  if (!positions.length) return "";
  const sorted = [...positions].sort((a, b) => a - b);
  if (sorted.length === 1) return `урок ${sorted[0]}`;
  const consecutive = sorted.every((value, index) => index === 0 || value === sorted[index - 1]! + 1);
  return consecutive ? `уроки ${sorted[0]}–${sorted[sorted.length - 1]}` : `уроки ${sorted.join(", ")}`;
}

/**
 * График по умолчанию: первая часть сегодня, остальные с шагом длительность курса / число частей,
 * в пределах интервала и общего срока из правил.
 */
export function defaultPlanDates(today: string, modules: number[], pace: PacePolicy, durationWeeks: number): DraftItem[] {
  if (!modules.length) return [];
  const natural = Math.round((Math.max(1, durationWeeks) * 7) / modules.length);
  let gap = Math.min(pace.max_gap_days, Math.max(pace.min_gap_days, natural));
  if (modules.length > 1) gap = Math.max(pace.min_gap_days, Math.min(gap, Math.floor(pace.max_total_span_days / (modules.length - 1))));
  return modules.map((position, index) => ({ dueDate: shiftDate(today, index * gap), modules: [position] }));
}
