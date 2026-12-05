import { and, desc, eq, isNotNull } from "drizzle-orm";
import { clients, consents, conversations, enrollments, plans } from "@flexcourse/db";
import { formatRub, kopToValue, lessonsLabel } from "@flexcourse/shared";
import { formatDay } from "../clock.js";
import { encrypt } from "../crypto.js";
import { db } from "../db.js";
import { normalizePhone } from "../mcp/payments.js";
import { logStep, newStepId } from "../mcplog.js";
import type { SellerRow } from "../sellers.js";
import { askContact, codeTurn, eventTurn } from "../agent/loop.js";
import { buyOffers, consentFirstNote, gateCreatePayment, gateCreateRefund, nextPayableItem, proposeDefaultPlan } from "../agent/gate.js";
import { lessonsKeyboard, markLessonOpened, openedLessons } from "../domain/access.js";
import { activatePlan } from "../domain/plans.js";
import {
  accessOf,
  activeEnrollment,
  conversationOf,
  currentPlan,
  dueKop,
  ensureEnrollment,
  latestEnrollment,
  loadCourse,
  type Access,
  type ClientRow,
  type LessonRow,
} from "../domain/context.js";
import { clientPhone, logContext } from "../domain/payments.js";
import { InlineKeyboard, sendCover, sendToClient } from "./send.js";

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
    event:
      "Клиент нажал кнопку согласия с графиком и оставил контакт для чека. Если в разговоре договорились начать с отдельных уроков, вызови create_payment на сумму из lessons.buy_now, иначе — на сумму первого платежа графика (next_payment.amount_value). Коротко скажи, за что ссылка и на какую сумму.",
    ensure: {
      check: (ctx) => Boolean(ctx.ui.paymentStarted || ctx.ui.linkPaymentId),
      onMiss: (ctx) =>
        logStep(logContext({ ...ctx, stepId: newStepId(), refStepId: ctx.refStepId }), {
          phase: "code_decision",
          actor: "code",
          tool: "create_payment",
          status: "fallback",
          summary: "модель ответила без create_payment: её ответ не отправлен, ссылку выставляет код",
        }),
    },
    fallback: async (ctx) => {
      const item = await nextPayableItem(ctx.enrollment);
      if (!item) return null;
      const result = await gateCreatePayment(ctx, { amount: { value: kopToValue(dueKop(item)), currency: "RUB" } }, "code");
      if (ctx.ui.linkPaymentId) return `Ссылка на оплату ${String(result.amount)} ниже.`;
      if (result.ok) return `Платёж ${String(result.amount)} создан, чек придёт сюда.`;
      return "Не получилось создать ссылку на оплату, школа уже видит это и ответит здесь.";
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
  const waiting = await db.query.enrollments.findFirst({
    where: and(eq(enrollments.clientId, client.id), eq(enrollments.status, "awaiting_first_payment"), isNotNull(enrollments.consentStepId)),
    orderBy: desc(enrollments.updatedAt),
  });
  const courseId = conversation.state.courseId ?? waiting?.courseId;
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
      const result = await gateCreatePayment(ctx, { amount: { value: (dueKop(item) / 100).toFixed(2), currency: "RUB" } }, "code");
      return result.ok ? `Ссылка на оплату ${formatRub(dueKop(item))} ниже.` : String(result.reason ?? "Не получилось создать ссылку.");
    },
  });
  return "Готовлю ссылку.";
}

export const RETURN_HINT = "Чтобы продолжить курс, напишите: подберу график, оплаченное за пройденное засчитаю.";

/** Курс выбран: описание, график по умолчанию по правилам курса и кнопка согласия — сразу, без модели. */
export async function offerDefaultPlan(seller: SellerRow, client: ClientRow, courseId: string, options: { cover?: boolean } = {}): Promise<void> {
  await codeTurn({ seller, client, courseId }, async (ctx) => {
    const course = ctx.bundle.course;
    // Из карточки выбора курса клиент уже видел обложку и описание: повторяем только название.
    const fromCard = options.cover === false;
    const head = fromCard ? `«${course.title}»` : `«${course.title}»\n${course.description}`;
    if (!fromCard) await sendCover(seller, client, courseId, `«${course.title}»`);
    if ((await currentPlan(ctx.enrollment))?.plan.status === "active") return `${head}\n\nУ вас уже есть график: /my. Уроки: /lessons.`;
    const offer = await proposeDefaultPlan(ctx);
    if (!offer.ok) {
      return `${head}\n\nМодуль оплачивается перед открытием, в вашем темпе внутри правил курса, без процентов и штрафов. Как вам удобно по датам?`;
    }
    if (offer.freeLessons.length && ctx.ui.keyboard) ctx.ui.keyboard.row().text("Бесплатные уроки", `lessons:${courseId}`);
    const lines = offer.items.map((item) => `${formatDay(item.dueDate)}: ${item.modules.length === 1 ? `модуль ${item.modules[0]}` : `модули ${item.modules.join(", ")}`} — ${formatRub(item.amountKop)}`);
    return [
      head,
      "",
      "Предлагаю график по правилам курса:",
      ...lines,
      `Итого ${formatRub(offer.totalKop)}, без процентов и штрафов.${offer.partNote ? ` ${offer.partNote}` : ""}`,
      "",
      "Это график по умолчанию. Даты следующих платежей можно поменять под себя: напишите, когда удобно. Курс проходите в своём темпе и платите частями, хоть по одному уроку.",
      ...(offer.freeLessons.length ? ["", `Бесплатно, без оплаты: ${offer.freeLessons.join("; ")}.`] : []),
      "",
      consentFirstNote(offer.label, offer.lessonKop),
    ].join("\n");
  });
}

/** Кнопка «Купить урок» или «Оплатить модуль целиком»: ссылку создаёт код через того же Стража, без модели. */
export async function onBuy(seller: SellerRow, client: ClientRow, courseId: string, which: string): Promise<void> {
  await codeTurn({ seller, client, courseId }, async (ctx) => {
    const item = await nextPayableItem(ctx.enrollment);
    if (!item || !ctx.enrollment.consentStepId) return "Чтобы покупать уроки, сначала примите график: нажмите кнопку согласия под ним или напишите /start.";
    const offers = await buyOffers(ctx, item);
    const offer = which === "1" ? offers[0] : offers[offers.length - 1];
    const amountKop = offer?.amountKop ?? dueKop(item);
    const result = await gateCreatePayment(ctx, { amount: { value: (amountKop / 100).toFixed(2), currency: "RUB" } }, "code");
    if (!result.ok) return String(result.reason ?? "Не получилось создать ссылку.");
    return `Ссылка на оплату ${formatRub(amountKop)}${offer ? ` за ${lessonsLabel(offer.lessons)}` : ""} ниже. После оплаты уроки откроются здесь.`;
  });
}

function lockedNote(lesson: LessonRow, access: Access, refunded: boolean): string {
  if (refunded) return `После возврата доступны уроки, которые вы уже открыли. ${RETURN_HINT}`;
  if (lesson.isFree) return `Бесплатный урок ${lesson.position} откроется, когда будет оплачен модуль ${lesson.modulePosition - 1}.`;
  if (lesson.modulePosition === access.currentModule) return `Урок ${lesson.position} можно купить отдельно: /lessons.`;
  return `Урок ${lesson.position} откроется после оплаты модуля ${lesson.modulePosition}.`;
}

/** Открывает урок: оплаченный, бесплатный из текущей или пройденной части или уже открытый раньше (он доступен всегда). */
export async function onLesson(seller: SellerRow, client: ClientRow, courseId: string, position: number): Promise<{ ok: boolean; note: string }> {
  const bundle = await loadCourse(courseId);
  const lesson = bundle?.lessons.find((item) => item.position === position);
  if (!bundle || !lesson) return { ok: false, note: "Урок недоступен." };
  let enrollment = await latestEnrollment(client.id, courseId);
  const opened = enrollment ? await openedLessons(enrollment.id) : new Set<number>();
  if (!opened.has(position)) {
    const access = await accessOf(enrollment, bundle);
    const refunded = enrollment?.status === "refunded";
    const allowed = access.freeLessons.includes(position) || (!refunded && access.coveredLessons.includes(position));
    if (!allowed) return { ok: false, note: lockedNote(lesson, access, refunded) };
  }
  enrollment ??= await ensureEnrollment(seller, client, bundle.course, { reuseRefunded: true });
  await markLessonOpened(enrollment.id, position);
  await sendToClient(seller, client, `Урок ${lesson.position}. ${lesson.title}\n${lesson.body}${lesson.materialUrl ? `\n${lesson.materialUrl}` : ""}`);
  return { ok: true, note: `Урок ${lesson.position}` };
}

/** Все доступные уроки одним списком (открытые отмечены) и кнопки покупки следующих уроков текущей части. */
export async function showLessons(seller: SellerRow, client: ClientRow, courseId: string): Promise<void> {
  const bundle = await loadCourse(courseId);
  if (!bundle) return;
  const enrollment = await latestEnrollment(client.id, courseId);
  const refunded = enrollment?.status === "refunded";
  const access = await accessOf(enrollment, bundle);
  const opened = enrollment ? await openedLessons(enrollment.id) : new Set<number>();
  const visible = bundle.lessons.filter(
    (lesson) => opened.has(lesson.position) || access.freeLessons.includes(lesson.position) || (!refunded && access.coveredLessons.includes(lesson.position)),
  );
  const keyboard = lessonsKeyboard({ ...bundle, lessons: visible }, [...new Set(visible.map((lesson) => lesson.modulePosition))], opened) ?? new InlineKeyboard();
  const item = enrollment && !refunded && enrollment.consentStepId ? await nextPayableItem(enrollment) : null;
  const offers = item ? await buyOffers({ bundle, enrollment: enrollment! }, item) : [];
  if (offers.length) {
    const first = offers[0]!;
    const rest = offers[offers.length - 1]!;
    keyboard.row().text(`Купить ${lessonsLabel(first.lessons)} — ${formatRub(first.amountKop)}`.slice(0, 60), `buy:${courseId}:1`);
    if (offers.length > 1) keyboard.row().text(`Оплатить модуль ${access.currentModule} целиком — ${formatRub(rest.amountKop)}`.slice(0, 60), `buy:${courseId}:all`);
  }
  if (!visible.length && !offers.length) {
    await sendToClient(seller, client, refunded ? RETURN_HINT : "Уроки появятся после оплаты первого модуля. Можно начать с одного урока: напишите, и я пришлю ссылку.");
    return;
  }
  const locked = bundle.modules.filter((module) => !access.paidModules.includes(module.position)).map((module) => module.position);
  const tail = refunded
    ? `\n${RETURN_HINT}`
    : offers.length
      ? "\nСледующие уроки можно покупать по одному или оплатить модуль целиком."
      : locked.length
        ? `\nМодул${locked.length === 1 ? "ь" : "и"} ${locked.join(", ")} откро${locked.length === 1 ? "ется" : "ются"} после оплаты.`
        : "";
  await sendToClient(seller, client, `Ваши уроки. Нажмите, чтобы открыть, открытые отмечены ✓.${tail}`, { keyboard });
}

