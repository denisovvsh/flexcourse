import { and, countDistinct, eq, inArray } from "drizzle-orm";
import { courses, enrollments, events, llmCalls, mcpLog, payments, receipts, refunds, scheduleItems, sellers } from "@flexcourse/db";
import { db } from "../db.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type RemovalScope = { sellerIds: string[] } | { courseIds: string[] };

const IN_FLIGHT = ["creating", "pending", "unknown", "replaced"];
const UNPAID = ["scheduled", "notified", "charging", "failed", "rescue", "unpaid"];

async function paymentIdsOf(tx: Tx, scope: RemovalScope): Promise<string[]> {
  const rows =
    "sellerIds" in scope
      ? await tx.select({ id: payments.id }).from(payments).where(inArray(payments.sellerId, scope.sellerIds))
      : await tx
          .select({ id: payments.id })
          .from(payments)
          .innerJoin(enrollments, eq(enrollments.id, payments.enrollmentId))
          .where(inArray(enrollments.courseId, scope.courseIds));
  return rows.map((row) => row.id);
}

/** Чеки, возвраты и платежи удаляются явно и первыми: у их внешних ключей нет каскада. */
export async function purgeMoney(tx: Tx, scope: RemovalScope): Promise<{ payments: number; refunds: number }> {
  const paymentIds = await paymentIdsOf(tx, scope);
  if (!paymentIds.length) return { payments: 0, refunds: 0 };
  const refundIds = (await tx.select({ id: refunds.id }).from(refunds).where(inArray(refunds.paymentId, paymentIds))).map((row) => row.id);
  if (refundIds.length) {
    await tx.delete(receipts).where(inArray(receipts.refundId, refundIds));
    await tx.delete(refunds).where(inArray(refunds.id, refundIds));
  }
  await tx.delete(receipts).where(inArray(receipts.paymentId, paymentIds));
  await tx.delete(payments).where(inArray(payments.id, paymentIds));
  return { payments: paymentIds.length, refunds: refundIds.length };
}

export type RemovalSummary = { courses: number; clients: number; paidPayments: number; scheduledPayments: number; inFlight: number };

/** Что пропадёт из кабинета: показывается в окне подтверждения до удаления. */
export async function removalSummary(scope: RemovalScope): Promise<RemovalSummary> {
  const courseIds =
    "courseIds" in scope
      ? scope.courseIds
      : (await db.select({ id: courses.id }).from(courses).where(inArray(courses.sellerId, scope.sellerIds))).map((row) => row.id);
  const summary: RemovalSummary = { courses: courseIds.length, clients: 0, paidPayments: 0, scheduledPayments: 0, inFlight: 0 };
  if (!courseIds.length) return summary;
  const byCourse = inArray(enrollments.courseId, courseIds);
  const [clientRow] = await db.select({ n: countDistinct(enrollments.clientId) }).from(enrollments).where(byCourse);
  const moneyRows = await db
    .select({ status: payments.status, n: countDistinct(payments.id) })
    .from(payments)
    .innerJoin(enrollments, eq(enrollments.id, payments.enrollmentId))
    .where(byCourse)
    .groupBy(payments.status);
  const [scheduledRow] = await db
    .select({ n: countDistinct(scheduleItems.id) })
    .from(scheduleItems)
    .innerJoin(enrollments, eq(enrollments.id, scheduleItems.enrollmentId))
    .where(and(byCourse, inArray(scheduleItems.status, UNPAID)));
  summary.clients = clientRow?.n ?? 0;
  summary.scheduledPayments = scheduledRow?.n ?? 0;
  for (const row of moneyRows) {
    if (row.status === "succeeded") summary.paidPayments += row.n;
    if (IN_FLIGHT.includes(row.status)) summary.inFlight += row.n;
  }
  return summary;
}

/** Курс со всеми записями, графиками, платежами и журналами. Строки журналов привязаны к курсу без внешнего ключа. */
export async function removeCourse(courseId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await purgeMoney(tx, { courseIds: [courseId] });
    for (const table of [events, mcpLog, llmCalls]) await tx.delete(table).where(eq(table.courseId, courseId));
    await tx.delete(courses).where(eq(courses.id, courseId));
  });
}

/** Продавец с курсами, клиентами, перепиской, платежами и журналами: остальное снимает каскад по продавцу. */
export async function removeSeller(sellerId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await purgeMoney(tx, { sellerIds: [sellerId] });
    await tx.delete(sellers).where(eq(sellers.id, sellerId));
  });
}
