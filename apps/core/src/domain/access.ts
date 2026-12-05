import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { chatMemberships, courseChats, enrollments, events, inviteLinks, lessonProgress } from "@flexcourse/db";
import { config } from "../config.js";
import { db } from "../db.js";
import { InlineKeyboard, sendToClient } from "../bot/send.js";
import { telegramApi, type SellerRow } from "../sellers.js";
import { netPaidOf, type ClientRow, type CourseBundle, type EnrollmentRow } from "./context.js";

async function setMembership(courseId: string, clientId: string, status: string): Promise<void> {
  await db
    .insert(chatMemberships)
    .values({ courseId, clientId, status })
    .onConflictDoUpdate({ target: [chatMemberships.courseId, chatMemberships.clientId], set: { status, updatedAt: new Date() } });
}

/** Одноразовая ссылка в группу курса уходит в личку. В саму группу бот не пишет. */
export async function sendInvite(seller: SellerRow, client: ClientRow, enrollment: EnrollmentRow, prefix: string): Promise<boolean> {
  const chat = await db.query.courseChats.findFirst({ where: eq(courseChats.courseId, enrollment.courseId) });
  const api = telegramApi(seller);
  if (!chat || !api || client.tgUserId <= 0) return false;
  try {
    await api.unbanChatMember(chat.tgChatId, client.tgUserId, { only_if_banned: true }).catch(() => undefined);
    const expiresAt = new Date(Date.now() + config.INVITE_TTL_HOURS * 3600_000);
    const link = await api.createChatInviteLink(chat.tgChatId, {
      member_limit: 1,
      expire_date: Math.floor(expiresAt.getTime() / 1000),
      name: `Запись №${enrollment.number}`,
    });
    await db.insert(inviteLinks).values({ courseId: enrollment.courseId, enrollmentId: enrollment.id, link: link.invite_link, expiresAt });
    await setMembership(enrollment.courseId, client.id, "invited");
    await sendToClient(seller, client, `${prefix}\n\nСсылка в чат курса, одноразовая, действует ${config.INVITE_TTL_HOURS} ч:\n${link.invite_link}`);
    return true;
  } catch {
    return false;
  }
}

/** Пауза доступа: исключить и сразу разбанить, чтобы человек мог вернуться по новой ссылке. */
export async function pauseAccess(seller: SellerRow, client: ClientRow, enrollment: EnrollmentRow, reason: "unpaid" | "refund"): Promise<void> {
  await db.update(enrollments).set({ accessPausedAt: new Date(), updatedAt: new Date() }).where(eq(enrollments.id, enrollment.id));
  const chat = await db.query.courseChats.findFirst({ where: eq(courseChats.courseId, enrollment.courseId) });
  const api = telegramApi(seller);
  if (chat && api && client.tgUserId > 0) {
    try {
      await api.banChatMember(chat.tgChatId, client.tgUserId, { until_date: Math.floor(Date.now() / 1000) + 60 });
      await api.unbanChatMember(chat.tgChatId, client.tgUserId, { only_if_banned: true });
    } catch {
      // прав нет или человек уже вышел: доступ всё равно отмечен как приостановленный
    }
    await setMembership(enrollment.courseId, client.id, "removed");
  }
  await db.insert(events).values({ sellerId: seller.id, courseId: enrollment.courseId, enrollmentId: enrollment.id, type: "access_paused", data: { reason } });
}

export async function isAllowedMember(courseId: string, clientId: string): Promise<boolean> {
  const enrollment = await db.query.enrollments.findFirst({
    where: and(eq(enrollments.courseId, courseId), eq(enrollments.clientId, clientId), inArray(enrollments.status, ["active", "attention"]), isNull(enrollments.accessPausedAt)),
  });
  if (!enrollment) return false;
  return (await netPaidOf(enrollment)) > 0;
}

export async function hasFreshInvite(courseId: string, enrollmentId: string): Promise<boolean> {
  const row = await db.query.inviteLinks.findFirst({
    where: and(eq(inviteLinks.courseId, courseId), eq(inviteLinks.enrollmentId, enrollmentId), gt(inviteLinks.expiresAt, new Date())),
  });
  return Boolean(row);
}

export const OPENED_MARK = "✓ ";

export function lessonsKeyboard(bundle: CourseBundle, modules: number[], opened: Set<number> = new Set()): InlineKeyboard | undefined {
  const list = bundle.lessons.filter((lesson) => modules.includes(lesson.modulePosition));
  if (!list.length) return undefined;
  const keyboard = new InlineKeyboard();
  list.forEach((lesson, index) => {
    const free = lesson.isFree ? " · бесплатно" : "";
    const label = `${opened.has(lesson.position) ? OPENED_MARK : ""}Урок ${lesson.position}. ${lesson.title}`.slice(0, 60 - free.length) + free;
    keyboard.text(label, `lesson:${bundle.course.id}:${lesson.position}`);
    if (index < list.length - 1) keyboard.row();
  });
  return keyboard;
}

export async function openedLessons(enrollmentId: string): Promise<Set<number>> {
  const rows = await db.select().from(lessonProgress).where(eq(lessonProgress.enrollmentId, enrollmentId));
  return new Set(rows.map((row) => row.lessonPosition));
}

export async function markLessonOpened(enrollmentId: string, position: number): Promise<void> {
  await db.insert(lessonProgress).values({ enrollmentId, lessonPosition: position }).onConflictDoNothing();
}
