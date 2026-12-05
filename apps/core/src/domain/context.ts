import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import {
  accounts,
  clients,
  conversations,
  courseModules,
  courses,
  enrollments,
  lessons,
  plans,
  scheduleItems,
  type ConversationState,
} from "@flexcourse/db";
import { parsePace, type PacePolicy } from "@flexcourse/shared";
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

export async function setConversationState(clientId: string, patch: Partial<ConversationState>): Promise<void> {
  const current = await db.query.conversations.findFirst({ where: eq(conversations.clientId, clientId) });
  await db
    .update(conversations)
    .set({ state: { ...(current?.state ?? {}), ...patch }, updatedAt: new Date() })
    .where(eq(conversations.clientId, clientId));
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

export async function ensureEnrollment(seller: SellerRow, client: ClientRow, course: CourseRow): Promise<EnrollmentRow> {
  const found = await activeEnrollment(client.id, course.id);
  if (found) return found;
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

export async function paidModulesOf(enrollmentId: string): Promise<number[]> {
  const rows = await db
    .select({ modules: scheduleItems.modulePositions })
    .from(scheduleItems)
    .where(and(eq(scheduleItems.enrollmentId, enrollmentId), eq(scheduleItems.status, "paid")));
  return [...new Set(rows.flatMap((row) => row.modules))].sort((a, b) => a - b);
}

export async function itemsByIds(ids: string[]): Promise<ItemRow[]> {
  if (!ids.length) return [];
  return db.select().from(scheduleItems).where(inArray(scheduleItems.id, ids));
}
