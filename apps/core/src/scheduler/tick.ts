import { and, asc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { clients, enrollments, events, payments, plans, scheduleItems, sellers } from "@flexcourse/db";
import { formatRub } from "@flexcourse/shared";
import { InlineKeyboard, sendToClient } from "../bot/send.js";
import { chargeMoment, formatDay, nowFor } from "../clock.js";
import { config } from "../config.js";
import { db, tryAdvisoryLock } from "../db.js";
import { newStepId } from "../mcplog.js";
import type { SellerRow } from "../sellers.js";
import { pauseAccess } from "../domain/access.js";
import { loadCourse, timezoneOf, type ClientRow, type EnrollmentRow, type ItemRow } from "../domain/context.js";
import { activePaymentFor, executePayment, moduleLabel, pollPayment, rememberLinkMessage } from "../domain/payments.js";

export async function pollDuePayments(): Promise<void> {
  const due = await db
    .select()
    .from(payments)
    .where(
      and(
        inArray(payments.status, ["pending", "unknown", "creating"]),
        or(lte(payments.nextPollAt, new Date()), and(eq(payments.status, "creating"), lte(payments.createdAt, new Date(Date.now() - 60_000)))),
      ),
    )
    .limit(25);
  for (const payment of due) {
    await tryAdvisoryLock(`payment:${payment.id}`, () => pollPayment(payment)).catch((error) => console.error("опрос платежа", error));
  }
}

type Row = { item: ItemRow; enrollment: EnrollmentRow; client: ClientRow };

async function itemsFor(seller: SellerRow): Promise<Row[]> {
  return db
    .select({ item: scheduleItems, enrollment: enrollments, client: clients })
    .from(scheduleItems)
    .innerJoin(plans, eq(plans.id, scheduleItems.planId))
    .innerJoin(enrollments, eq(enrollments.id, scheduleItems.enrollmentId))
    .innerJoin(clients, eq(clients.id, enrollments.clientId))
    .where(
      and(
        eq(enrollments.sellerId, seller.id),
        eq(plans.status, "active"),
        inArray(scheduleItems.status, ["scheduled", "notified", "failed", "rescue"]),
        inArray(enrollments.status, ["active", "attention", "paused"]),
      ),
    )
    .orderBy(asc(scheduleItems.dueDate));
}

async function transition(itemId: string, from: string[], to: string, patch: Partial<typeof scheduleItems.$inferInsert> = {}): Promise<boolean> {
  const rows = await db
    .update(scheduleItems)
    .set({ status: to, ...patch })
    .where(and(eq(scheduleItems.id, itemId), inArray(scheduleItems.status, from)))
    .returning({ id: scheduleItems.id });
  return rows.length > 0;
}

async function charge(seller: SellerRow, row: Row, retry: boolean): Promise<void> {
  const bundle = await loadCourse(row.enrollment.courseId);
  if (!bundle) return;
  if (await activePaymentFor(row.item.id)) return;
  const auto = row.enrollment.chargeMode === "auto" && Boolean(row.enrollment.paymentMethodId);
  if (!(await transition(row.item.id, retry ? ["failed", "rescue"] : ["scheduled", "notified"], "charging", { nextRetryAt: null }))) return;
  const stepId = newStepId();
  const result = await executePayment(
    { seller, bundle, client: row.client, enrollment: row.enrollment, actor: "scheduler", stepId, refStepId: row.enrollment.consentStepId },
    row.item,
    auto ? "recurring" : "link",
  );
  if (!result.ok) {
    await transition(row.item.id, ["charging"], retry ? "failed" : "notified", retry ? { nextRetryAt: new Date(nowFor(seller).getTime() + 3600_000) } : {});
    return;
  }
  if (result.confirmationUrl) {
    const text = auto
      ? `Банк попросил подтвердить списание ${formatRub(row.item.amountKop)} за ${moduleLabel(row.item.modulePositions)} по графику. Подтвердите по кнопке, это займёт минуту.`
      : `Сегодня платёж по графику: ${formatRub(row.item.amountKop)} за ${moduleLabel(row.item.modulePositions)}. Оплатить можно по кнопке.`;
    const messageId = await sendToClient(seller, row.client, text, {
      keyboard: new InlineKeyboard().url(auto ? "Подтвердить оплату" : `Оплатить ${formatRub(row.item.amountKop)}`, result.confirmationUrl),
    });
    await rememberLinkMessage(seller, row.client, result.payment.id, messageId);
  }
}

async function processSeller(seller: SellerRow): Promise<void> {
  const now = nowFor(seller);
  const timezone = await timezoneOf(seller);
  const rows = await itemsFor(seller);
  for (const row of rows) {
    const { item, enrollment } = row;
    if (enrollment.paidKop === 0) continue;
    const chargeAt = chargeMoment(item.dueDate, timezone, config.CHARGE_HOUR_LOCAL);
    const noticeAt = new Date(chargeAt.getTime() - config.CHARGE_NOTICE_HOURS * 3600_000);

    if (item.status === "scheduled" && now >= noticeAt && now < chargeAt) {
      const auto = enrollment.chargeMode === "auto" && Boolean(enrollment.paymentMethodId);
      const text = auto
        ? `Напоминаю: ${formatDay(item.dueDate)} в ${config.CHARGE_HOUR_LOCAL}:00 спишу ${formatRub(item.amountKop)} за ${moduleLabel(item.modulePositions)} с сохранённой карты. Если нужно перенести, напишите.`
        : `Напоминаю: ${formatDay(item.dueDate)} платёж ${formatRub(item.amountKop)} за ${moduleLabel(item.modulePositions)}. В этот день пришлю ссылку.`;
      if (await transition(item.id, ["scheduled"], "notified", { notifiedAt: new Date() })) {
        const delivered = await sendToClient(seller, row.client, text);
        if (delivered === null) await db.insert(events).values({ sellerId: seller.id, courseId: enrollment.courseId, enrollmentId: enrollment.id, type: "notice_not_delivered", data: { seq: item.seq }, virtualAt: now });
      }
      continue;
    }
    if ((item.status === "scheduled" || item.status === "notified") && now >= chargeAt) {
      await charge(seller, row, false);
      continue;
    }
    if (item.status === "failed" && item.nextRetryAt && now >= item.nextRetryAt && enrollment.chargeMode === "auto" && enrollment.paymentMethodId) {
      await charge(seller, row, true);
      continue;
    }
    if ((item.status === "failed" || item.status === "rescue") && item.rescueUntil) {
      const bundle = await loadCourse(enrollment.courseId);
      if (!bundle) continue;
      const warnings = bundle.pace.rescue.warnings_before_pause;
      const window = bundle.pace.rescue.rescue_days * 86_400_000;
      if (now >= item.rescueUntil) {
        if (!(await transition(item.id, ["failed", "rescue"], "unpaid"))) continue;
        await db.update(enrollments).set({ status: "paused", updatedAt: new Date() }).where(eq(enrollments.id, enrollment.id));
        await pauseAccess(seller, row.client, enrollment, "unpaid");
        await sendToClient(
          seller,
          row.client,
          `Оплата ${formatRub(item.amountKop)} за ${moduleLabel(item.modulePositions)} не пришла, поэтому доступ к следующему модулю и чату курса на паузе до оплаты. Оплаченное остаётся, без процентов и штрафов. Оплатить можно сейчас кнопкой.`,
          { keyboard: new InlineKeyboard().text(`Оплатить ${formatRub(item.amountKop)} сейчас`, `pay_now:${item.id}`) },
        );
        continue;
      }
      if (item.warningsSent < warnings) {
        const warnAt = new Date(item.rescueUntil.getTime() - (window * (warnings - item.warningsSent)) / (warnings + 1));
        if (now >= warnAt && !item.nextRetryAt) {
          await db.update(scheduleItems).set({ warningsSent: item.warningsSent + 1, status: "rescue" }).where(eq(scheduleItems.id, item.id));
          await sendToClient(
            seller,
            row.client,
            `Платёж ${formatRub(item.amountKop)} за ${moduleLabel(item.modulePositions)} пока не прошёл. Если не договоримся до ${formatDay(item.rescueUntil.toISOString().slice(0, 10))}, доступ к следующему модулю встанет на паузу. Можно перенести дату или оплатить сейчас.`,
            { keyboard: new InlineKeyboard().text(`Оплатить ${formatRub(item.amountKop)} сейчас`, `pay_now:${item.id}`) },
          );
        }
      }
    }
  }
}

export async function tick(): Promise<void> {
  await tryAdvisoryLock("worker-tick", async () => {
    await pollDuePayments();
    const active = await db.select().from(sellers).where(and(isNotNull(sellers.mcpTokenEnc), sql`true`));
    for (const seller of active) {
      if (seller.isDemo && seller.demoClock?.paused) continue;
      await processSeller(seller).catch((error) => console.error(`планировщик ${seller.id}`, error));
    }
  });
}
