import { and, asc, eq, inArray, isNotNull, notInArray, sum } from "drizzle-orm";
import {
  accounts,
  clients,
  conversations,
  courseModules,
  courses,
  enrollments,
  lessons,
  payments,
  plans,
  scheduleItems,
  type ConversationState,
} from "@flexcourse/db";
import { lessonAccess, parsePace, type LessonAccess, type PacePolicy } from "@flexcourse/shared";
import { db } from "../db.js";
import type { SellerRow } from "../sellers.js";

export type CourseRow = typeof courses.$inferSelect;
export type ClientRow = typeof clients.$inferSelect;
export type EnrollmentRow = typeof enrollments.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;
export type ItemRow = typeof scheduleItems.$inferSelect;
export type ModuleRow = typeof courseModules.$inferSelect;
export type LessonRow = typeof lessons.$inferSelect;

export type CourseBundle = { course: CourseRow; modules: ModuleRow[]; lessons: LessonRow[]; pace: PacePolicy };

export async function loadCourse(courseId: string): Promise<CourseBundle | null> {
  const course = await db.query.courses.findFirst({ where: eq(courses.id, courseId) });
  if (!course) return null;
  const [moduleRows, lessonRows] = await Promise.all([
    db.select().from(courseModules).where(eq(courseModules.courseId, courseId)).orderBy(asc(courseModules.position)),
    db.select().from(lessons).where(eq(lessons.courseId, courseId)).orderBy(asc(lessons.position)),
  ]);
  return { course, modules: moduleRows, lessons: lessonRows, pace: parsePace(course.pacePolicy) };
}

export async function timezoneOf(seller: SellerRow): Promise<string> {
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, seller.accountId) });
  return account?.timezone ?? "Asia/Novosibirsk";
}

export async function upsertClient(sellerId: string, from: { id: number; first_name?: string; username?: string }): Promise<ClientRow> {
  const [row] = await db
    .insert(clients)
    .values({ sellerId, tgUserId: from.id, firstName: from.first_name ?? "", tgUsername: from.username ?? null })
    .onConflictDoUpdate({
      target: [clients.sellerId, clients.tgUserId],
      set: { firstName: from.first_name ?? "", tgUsername: from.username ?? null, isBlocked: false },
    })
    .returning();
  return row!;
}

export async function conversationOf(client: ClientRow) {
  const found = await db.query.conversations.findFirst({ where: eq(conversations.clientId, client.id) });
  if (found) return found;
  const [row] = await db.insert(conversations).values({ clientId: client.id, sellerId: client.sellerId }).onConflictDoNothing().returning();
  return row ?? (await db.query.conversations.findFirst({ where: eq(conversations.clientId, client.id) }))!;
}

export async function setConversationState(client: ClientRow, patch: Partial<ConversationState>): Promise<void> {
  const current = await conversationOf(client);
  await db
    .update(conversations)
    .set({ state: { ...current.state, ...patch }, updatedAt: new Date() })
    .where(eq(conversations.clientId, client.id));
}

const CLOSED = ["refunded", "cancelled", "completed"];

export async function activeEnrollment(clientId: string, courseId: string): Promise<EnrollmentRow | undefined> {
  return db.query.enrollments.findFirst({
    where: and(eq(enrollments.clientId, clientId), eq(enrollments.courseId, courseId), notInArray(enrollments.status, CLOSED)),
  });
}

export async function latestEnrollment(clientId: string, courseId: string): Promise<EnrollmentRow | undefined> {
  return (await activeEnrollment(clientId, courseId)) ??
    db.query.enrollments.findFirst({
      where: and(eq(enrollments.clientId, clientId), eq(enrollments.courseId, courseId)),
      orderBy: (table, { desc }) => [desc(table.createdAt)],
    });
}

/**
 * Запись для разговора о курсе. С reuseRefunded после возврата возвращается та же запись: если клиент передумает,
 * её график продолжится с зачётом удержанного, а не начнётся с полной цены в новой записи.
 */
export async function ensureEnrollment(seller: SellerRow, client: ClientRow, course: CourseRow, options: { reuseRefunded?: boolean } = {}): Promise<EnrollmentRow> {
  const found = await activeEnrollment(client.id, course.id);
  if (found) return found;
  if (options.reuseRefunded) {
    const latest = await latestEnrollment(client.id, course.id);
    if (latest?.status === "refunded") return latest;
  }
  const [row] = await db
    .insert(enrollments)
    .values({ sellerId: seller.id, courseId: course.id, clientId: client.id, chargeMode: seller.chargeMode, isSim: course.isDemo })
    .onConflictDoNothing()
    .returning();
  return row ?? (await activeEnrollment(client.id, course.id))!;
}

export async function currentPlan(enrollment: EnrollmentRow): Promise<{ plan: PlanRow; items: ItemRow[] } | null> {
  if (!enrollment.currentPlanId) return null;
  const plan = await db.query.plans.findFirst({ where: eq(plans.id, enrollment.currentPlanId) });
  if (!plan) return null;
  const items = await db.select().from(scheduleItems).where(eq(scheduleItems.planId, plan.id)).orderBy(asc(scheduleItems.seq));
  return { plan, items };
}

/**
 * Удержано при прошлых возвратах за пройденное. Пока запись в статусе refunded, это весь остаток оплаты;
 * после возвращения — оплаты пунктов, помеченных refunded, за вычетом всех возвратов.
 */
export async function creditOf(enrollment: EnrollmentRow): Promise<number> {
  if (enrollment.status === "refunded") return Math.max(0, enrollment.paidKop - enrollment.refundedKop);
  if (!enrollment.refundedKop) return 0;
  const [row] = await db
    .select({ total: sum(payments.amountKop) })
    .from(payments)
    .innerJoin(scheduleItems, eq(payments.scheduleItemId, scheduleItems.id))
    .where(and(eq(payments.enrollmentId, enrollment.id), eq(payments.status, "succeeded"), eq(scheduleItems.status, "refunded")));
  return Math.max(0, Number(row?.total ?? 0) - enrollment.refundedKop);
}

/** Внесено по записи: успешные платежи по пунктам графика за вычетом возвратов. */
export async function netPaidOf(enrollment: EnrollmentRow): Promise<number> {
  const [row] = await db
    .select({ total: sum(payments.amountKop) })
    .from(payments)
    .where(and(eq(payments.enrollmentId, enrollment.id), eq(payments.status, "succeeded"), isNotNull(payments.scheduleItemId)));
  return Math.max(0, Number(row?.total ?? 0) - enrollment.refundedKop);
}

export const priceModules = (bundle: CourseBundle) => bundle.modules.map((module) => ({ position: module.position, priceKop: module.priceKop }));
export const priceLessonsOf = (bundle: CourseBundle) => bundle.lessons.map((lesson) => ({ position: lesson.position, modulePosition: lesson.modulePosition, isFree: lesson.isFree }));

export type Access = LessonAccess & { netKop: number };

/** Что открыто клиенту: внесённые деньги по порядку ложатся на части и уроки, бесплатные уроки — до текущей части. */
export async function accessOf(enrollment: EnrollmentRow | null | undefined, bundle: CourseBundle): Promise<Access> {
  const netKop = enrollment ? await netPaidOf(enrollment) : 0;
  return { ...lessonAccess(priceModules(bundle), priceLessonsOf(bundle), netKop), netKop };
}

/** Остаток к оплате по пункту графика: часть могли внести покупкой уроков. */
export const dueKop = (item: Pick<ItemRow, "amountKop" | "paidKop">) => item.amountKop - item.paidKop;

const PAYABLE_AHEAD = ["scheduled", "notified", "failed", "rescue", "unpaid"];

/**
 * Оплата вперёд целыми частями без смены графика: ближайший платёж плюс следующие подряд. Излишек сверх ближайшего
 * платежа handleSucceeded раскладывает на следующие пункты, поэтому их не спишут второй раз.
 */
export function aheadOffers(items: ItemRow[], next: ItemRow): { amountKop: number; modules: number[] }[] {
  const following = items.filter((item) => item.seq > next.seq).sort((a, b) => a.seq - b.seq);
  const offers: { amountKop: number; modules: number[] }[] = [];
  let amountKop = dueKop(next);
  const modules = [...next.modulePositions];
  for (const item of following) {
    if (!PAYABLE_AHEAD.includes(item.status)) break;
    amountKop += dueKop(item);
    modules.push(...item.modulePositions);
    offers.push({ amountKop, modules: [...modules] });
  }
  return offers;
}

export function modulesLabel(modules: number[]): string {
  const sorted = [...modules].sort((a, b) => a - b);
  if (sorted.length === 1) return `модуль ${sorted[0]}`;
  const contiguous = sorted.every((value, index) => index === 0 || value === sorted[index - 1]! + 1);
  return contiguous ? `модули ${sorted[0]}–${sorted.at(-1)}` : `модули ${sorted.join(", ")}`;
}

export async function itemsByIds(ids: string[]): Promise<ItemRow[]> {
  if (!ids.length) return [];
  return db.select().from(scheduleItems).where(inArray(scheduleItems.id, ids));
}
