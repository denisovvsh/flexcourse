import { and, eq } from "drizzle-orm";
import { clients, consents, conversations, enrollments, lessons, plans } from "@flexcourse/db";
import { formatRub } from "@flexcourse/shared";
import { formatDay } from "../clock.js";
import { encrypt } from "../crypto.js";
import { db } from "../db.js";
import { normalizePhone } from "../mcp/payments.js";
import { newStepId } from "../mcplog.js";
import type { SellerRow } from "../sellers.js";
import { askContact, eventTurn } from "../agent/loop.js";
import { gateCreatePayment, gateCreateRefund, nextPayableItem } from "../agent/gate.js";
import { lessonsKeyboard, markLessonOpened, openedLessons } from "../domain/access.js";
import { activatePlan } from "../domain/plans.js";
import { activeEnrollment, conversationOf, latestEnrollment, loadCourse, paidModulesOf, type ClientRow } from "../domain/context.js";
import { clientPhone } from "../domain/payments.js";
import { sendToClient } from "./send.js";

async function planForClient(planId: string, client: ClientRow) {
  const plan = await db.query.plans.findFirst({ where: eq(plans.id, planId) });
  if (!plan) return null;
  const enrollment = await db.query.enrollments.findFirst({ where: and(eq(enrollments.id, plan.enrollmentId), eq(enrollments.clientId, client.id)) });
  return enrollment ? { plan, enrollment } : null;
}

async function startFirstPayment(seller: SellerRow, client: ClientRow, courseId: string): Promise<void> {
  await eventTurn({
    seller,
    client,
    courseId,
    event: "Клиент нажал кнопку согласия с графиком и оставил контакт для чека. Вызови create_payment на сумму первого платежа графика и коротко скажи, что ссылка ниже.",
    fallback: async (ctx) => {
      const item = await nextPayableItem(ctx.enrollment);
      if (!item) return null;
      const result = await gateCreatePayment(ctx, { amount: { value: (item.amountKop / 100).toFixed(2), currency: "RUB" } }, "code");
      return result.ok ? `Ссылка на оплату ${formatRub(item.amountKop)} ниже.` : "Не получилось создать ссылку на оплату, школа уже видит это и ответит здесь.";
    },
  });
}

export async function onConsent(seller: SellerRow, client: ClientRow, planId: string): Promise<string> {
  const found = await planForClient(planId, client);
  if (!found || found.plan.status !== "pending_client" || found.plan.kind !== "initial") return "Этот график уже неактуален.";
  const activated = await activatePlan(planId);
  if (!activated) return "Этот график уже неактуален.";
  const stepId = newStepId();
  await db.insert(consents).values({ enrollmentId: found.enrollment.id, planId, kind: found.enrollment.chargeMode === "auto" ? "recurring" : "schedule" });
  await db.update(enrollments).set({ consentStepId: stepId }).where(eq(enrollments.id, found.enrollment.id));
  if (seller.mcpCapabilities?.receipt && !clientPhone(client)) {
    await db.update(conversations).set({ state: { ...(await conversationOf(client)).state, awaiting: "contact" } }).where(eq(conversations.clientId, client.id));
    await askContact(seller, client);
    return "Согласие сохранено.";
  }
  await startFirstPayment(seller, client, found.enrollment.courseId);
  return "Согласие сохранено.";
}

export async function onContact(seller: SellerRow, client: ClientRow, phoneRaw: string): Promise<void> {
  const phone = normalizePhone(phoneRaw);
  if (!phone) {
    await sendToClient(seller, client, "Не получилось прочитать номер. Нажмите кнопку «Отправить телефон для чека» ещё раз.");
    return;
  }
  await db.update(clients).set({ phoneEnc: encrypt(phone, `${client.id}:phone`) }).where(eq(clients.id, client.id));
  const conversation = await conversationOf(client);
  await db.update(conversations).set({ state: { ...conversation.state, awaiting: null } }).where(eq(conversations.clientId, client.id));
  await sendToClient(seller, client, "Телефон для чека сохранён.", { keyboard: { remove_keyboard: true } });
  const courseId = conversation.state.courseId;
  if (!courseId) return;
  const enrollment = await activeEnrollment(client.id, courseId);
  if (enrollment?.status === "awaiting_first_payment" && enrollment.consentStepId) {
    await startFirstPayment(seller, { ...client, phoneEnc: encrypt(phone, `${client.id}:phone`) }, courseId);
  }
}

export async function onAcceptPlan(seller: SellerRow, client: ClientRow, planId: string): Promise<string> {
  const found = await planForClient(planId, client);
  if (!found || found.plan.status !== "pending_client" || found.plan.kind !== "revision") return "Этот график уже неактуален.";
  const activated = await activatePlan(planId);
  if (!activated) return "Этот график уже неактуален.";
  const lines = activated.plan.items.map((item) => `${formatDay(item.dueDate)}: ${item.modules.length === 1 ? `модуль ${item.modules[0]}` : `модули ${item.modules.join(", ")}`}, ${formatRub(item.amountKop)}`);
  await sendToClient(seller, client, `Новый график принят:\n${lines.join("\n")}\nСуммы те же. За сутки до списания напомню.`);
  return "График принят.";
}

export async function onRefundRequest(seller: SellerRow, client: ClientRow, quoteId: string): Promise<string> {
  const conversation = await conversationOf(client);
  const quote = conversation.state.refundQuote;
  if (!quote || quote.id !== quoteId) return "Расчёт устарел, попросите посчитать заново.";
  await db.update(conversations).set({ state: { ...conversation.state, refundQuote: { ...quote, confirmed: true } } }).where(eq(conversations.clientId, client.id));
  const enrollment = await db.query.enrollments.findFirst({ where: eq(enrollments.id, quote.enrollmentId) });
  if (!enrollment) return "Запись не найдена.";
  await eventTurn({
    seller,
    client,
    courseId: enrollment.courseId,
    event: `Клиент подтвердил кнопкой заявку на возврат ${formatRub(quote.refundKop)}. Вызови create_refund на сумму ${(quote.refundKop / 100).toFixed(2)} RUB и скажи, что решение за владельцем.`,
    fallback: async (ctx) => {
      const result = await gateCreateRefund(ctx, { amount: { value: (quote.refundKop / 100).toFixed(2), currency: "RUB" } }, "code");
      return result.ok ? `Заявку на возврат ${formatRub(quote.refundKop)} передал владельцу. Деньги уйдут после его решения.` : "Заявка уже у владельца.";
    },
  });
  return "Заявка отправлена.";
}

export async function onPayNow(seller: SellerRow, client: ClientRow, courseId: string): Promise<string> {
  await eventTurn({
    seller,
    client,
    courseId,
    event: "Клиент нажал «Оплатить сейчас». Вызови create_payment на сумму ближайшего неоплаченного платежа графика и скажи, что ссылка ниже.",
    fallback: async (ctx) => {
      const item = await nextPayableItem(ctx.enrollment);
      if (!item) return "Неоплаченных платежей нет.";
      const result = await gateCreatePayment(ctx, { amount: { value: (item.amountKop / 100).toFixed(2), currency: "RUB" } }, "code");
      return result.ok ? `Ссылка на оплату ${formatRub(item.amountKop)} ниже.` : String(result.reason ?? "Не получилось создать ссылку.");
    },
  });
  return "Готовлю ссылку.";
}

/** Открывает урок оплаченного модуля. Оплаченное остаётся доступным и во время паузы доступа. */
export async function onLesson(seller: SellerRow, client: ClientRow, courseId: string, position: number): Promise<{ ok: boolean; note: string }> {
  const enrollment = await latestEnrollment(client.id, courseId);
  const lesson = await db.query.lessons.findFirst({ where: and(eq(lessons.courseId, courseId), eq(lessons.position, position)) });
  if (!enrollment || !lesson) return { ok: false, note: "Урок недоступен." };
  const paid = await paidModulesOf(enrollment.id);
  if (!paid.includes(lesson.modulePosition)) return { ok: false, note: `Урок ${lesson.position} откроется после оплаты модуля ${lesson.modulePosition}.` };
  if (enrollment.status === "refunded" && !(await openedLessons(enrollment.id)).has(position)) {
    return { ok: false, note: "После возврата доступны только уроки, которые вы уже открыли." };
  }
  await markLessonOpened(enrollment.id, position);
  await sendToClient(seller, client, `Урок ${lesson.position}. ${lesson.title}\n${lesson.body}${lesson.materialUrl ? `\n${lesson.materialUrl}` : ""}`);
  return { ok: true, note: `Урок ${lesson.position}` };
}

/** Все уроки оплаченных модулей одним списком, открытые отмечены. */
export async function showLessons(seller: SellerRow, client: ClientRow, courseId: string): Promise<void> {
  const enrollment = await latestEnrollment(client.id, courseId);
  const bundle = await loadCourse(courseId);
  if (!enrollment || !bundle) {
    await sendToClient(seller, client, "Уроки появятся после оплаты первого модуля.");
    return;
  }
  const paid = await paidModulesOf(enrollment.id);
  const opened = await openedLessons(enrollment.id);
  const visible = enrollment.status === "refunded" ? { ...bundle, lessons: bundle.lessons.filter((lesson) => opened.has(lesson.position)) } : bundle;
  const keyboard = lessonsKeyboard(visible, paid, opened);
  if (!keyboard) {
    await sendToClient(seller, client, "Уроки появятся после оплаты первого модуля.");
    return;
  }
  const locked = bundle.modules.filter((module) => !paid.includes(module.position)).map((module) => module.position);
  const tail = locked.length ? `\nМодул${locked.length === 1 ? "ь" : "и"} ${locked.join(", ")} откро${locked.length === 1 ? "ется" : "ются"} после оплаты.` : "";
  await sendToClient(seller, client, `Ваши уроки. Нажмите, чтобы открыть, открытые отмечены ✓.${tail}`, { keyboard });
}
