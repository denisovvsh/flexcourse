import { randomUUID } from "node:crypto";
import { and, eq, inArray, notInArray, sum } from "drizzle-orm";
import { approvals, conversations, enrollments, events, payments, plans, refunds, scheduleItems } from "@flexcourse/db";
import {
  defaultPlanDates,
  formatRub,
  isIsoDate,
  lessonOffers,
  lessonsLabel,
  refundQuote,
  reviewCreatePayment,
  reviewRefund,
  valueToKop,
  type DraftItem,
  type PlanItem,
  type RefundMethod,
} from "@flexcourse/shared";
import { InlineKeyboard } from "../bot/send.js";
import { db } from "../db.js";
import { parsePayment } from "../mcp/payments.js";
import { logStep, newStepId } from "../mcplog.js";
import { mcpFor, type SellerRow } from "../sellers.js";
import {
  accessOf,
  aheadOffers,
  conversationOf,
  creditOf,
  currentPlan,
  dueKop,
  modulesLabel,
  type Access,
  type ClientRow,
  type CourseBundle,
  type EnrollmentRow,
  type ItemRow,
  type PlanRow,
} from "../domain/context.js";
import { activePaymentFor, applyPaymentStatus, clientPhone, executePayment, logContext, replacePayment, type PaymentKind } from "../domain/payments.js";
import { createDraft, getPlan, markPlan, requestPlanApproval } from "../domain/plans.js";
import { notifyOwner } from "../domain/owner.js";
import { stateCard } from "./card.js";

export type TurnUi = {
  keyboard?: InlineKeyboard;
  extra: { text: string; keyboard?: InlineKeyboard }[];
  requestContact: boolean;
  handoff: boolean;
  linkPaymentId?: string;
  paymentStarted?: boolean;
};

export type TurnContext = {
  seller: SellerRow;
  bundle: CourseBundle;
  client: ClientRow;
  enrollment: EnrollmentRow;
  today: string;
  now: Date;
  refStepId?: string | null;
  ui: TurnUi;
};

const UNPAID = ["scheduled", "notified", "failed", "rescue", "unpaid"];
const json = (value: unknown) => JSON.stringify(value);

async function reloadEnrollment(ctx: TurnContext): Promise<EnrollmentRow> {
  const fresh = await db.query.enrollments.findFirst({ where: eq(enrollments.id, ctx.enrollment.id) });
  if (fresh) ctx.enrollment = fresh;
  return ctx.enrollment;
}

export async function nextPayableItem(enrollment: EnrollmentRow): Promise<ItemRow | null> {
  const plan = await currentPlan(enrollment);
  if (!plan || plan.plan.status !== "active") return null;
  return plan.items.find((item) => UNPAID.includes(item.status)) ?? null;
}

export type BuyOffer = { count: number; amountKop: number; lessons: number[]; label: string };
type PayOffer = { amountKop: number; label: string; lessons?: number[]; modules?: number[] };

/** Покупка уроков текущей части вперёд: один урок, два, … Только внутри ближайшего пункта графика. */
export async function buyOffers(ctx: Pick<TurnContext, "bundle" | "enrollment">, item: ItemRow): Promise<BuyOffer[]> {
  const access = await accessOf(ctx.enrollment, ctx.bundle);
  if (access.currentModule === null || !item.modulePositions.includes(access.currentModule)) return [];
  return lessonOffers(access)
    .filter((offer) => offer.amountKop <= dueKop(item))
    .map((offer) => ({ ...offer, label: `${offer.count === 1 ? "одному уроку" : `${offer.count} урокам`} модуля ${access.currentModule} (${lessonsLabel(offer.lessons)})` }));
}

/** Оплата вперёд целыми частями: ближайший платёж графика и следующие за ним, даты графика не меняются. */
async function aheadBuyOffers(item: ItemRow): Promise<PayOffer[]> {
  const items = await db.select().from(scheduleItems).where(eq(scheduleItems.planId, item.planId));
  return aheadOffers(items, item).map((offer) => ({ ...offer, label: `${modulesLabel(offer.modules)} целиком` }));
}

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** create_payment: модель назвала инструмент и сумму, код проверяет и либо отправляет в MCP, либо отклоняет. */
export async function gateCreatePayment(ctx: TurnContext, args: Record<string, unknown>, actor: "model" | "code"): Promise<Record<string, unknown>> {
  const stepId = newStepId();
  const log = logContext({ ...ctx, stepId, refStepId: ctx.refStepId });
  const amount = args.amount as { value?: unknown } | undefined;
  const requestedKop = valueToKop(String(amount?.value ?? ""));
  await logStep(log, {
    phase: "model_request",
    actor,
    tool: "create_payment",
    args,
    status: "requested",
    summary: `${actor === "model" ? "модель просит" : "код создаёт"} платёж ${Number.isFinite(requestedKop) ? formatRub(requestedKop) : "без суммы"}`,
  });
  const enrollment = await reloadEnrollment(ctx);
  const item = await nextPayableItem(enrollment);
  const remaining = item ? dueKop(item) : null;
  const offers: PayOffer[] = item ? [...(await buyOffers(ctx, item)), ...(await aheadBuyOffers(item))] : [];
  const offer = offers.find((option) => option.amountKop === requestedKop && option.amountKop !== remaining);
  const expectedKop = offer ? offer.amountKop : remaining;
  let active = item ? await activePaymentFor(item.id) : undefined;
  if (active?.confirmationUrl) {
    const otherAllowedAmount = requestedKop !== active.amountKop && requestedKop === expectedKop;
    if (otherAllowedAmount && (await replacePayment(ctx.seller, ctx.client, active))) {
      await logStep(log, {
        phase: "code_decision",
        actor: "code",
        tool: "create_payment",
        status: "replaced",
        summary: `прежняя ссылка на ${formatRub(active.amountKop)} снята, клиент выбрал ${formatRub(requestedKop)}; старый платёж опрашивается, оплата по нему тоже зачтётся`,
      });
      active = undefined;
    } else {
      await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: `на этот платёж графика уже есть ссылка на ${formatRub(active.amountKop)}, второй платёж не создан` });
      ctx.ui.keyboard = new InlineKeyboard().url(`Оплатить ${formatRub(active.amountKop)}`, active.confirmationUrl);
      ctx.ui.linkPaymentId = active.id;
      return { ok: false, code: "DUPLICATE", amount: formatRub(active.amountKop), reason: `ссылка на ${formatRub(active.amountKop)} уже есть, система покажет её кнопкой; называй именно эту сумму` };
    }
  }
  const decision = reviewCreatePayment({
    requestedKop,
    expectedKop,
    planActive: Boolean(item),
    consentGiven: Boolean(enrollment.consentStepId),
    contactKnown: !ctx.seller.mcpCapabilities?.receipt || Boolean(clientPhone(ctx.client)),
    activePayment: Boolean(active),
    requireConsent: true,
  });
  if (!decision.allow) {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: `отклонено: ${decision.reason}` });
    if (decision.code === "NO_CONTACT") ctx.ui.requestContact = true;
    return { ok: false, code: decision.code, reason: decision.reason, expected: remaining !== null ? (remaining / 100).toFixed(2) : null };
  }
  const amountKop = expectedKop!;
  const starting = ["negotiating", "awaiting_first_payment"].includes(enrollment.status);
  const savedCard = enrollment.chargeMode === "auto" && Boolean(enrollment.paymentMethodId) && ["failed", "rescue", "unpaid"].includes(item!.status);
  const kind: PaymentKind = starting ? "first" : offer ? "lessons" : "pay_now";
  await logStep(log, {
    phase: "code_decision",
    actor: "code",
    tool: "create_payment",
    status: "allowed",
    summary: `${offer ? `сумма равна ${offer.label} (${formatRub(amountKop)})` : `сумма равна платежу ${item!.seq} графика (${formatRub(amountKop)})`}, активного платежа нет; код добавит чек и ключ`,
  });
  const result = await executePayment({ ...ctx, actor, stepId, refStepId: ctx.refStepId }, item!, kind, { savedMethod: kind === "pay_now" && savedCard, amountKop });
  if (!result.ok) {
    if (result.code !== "MCP_ERROR") {
      await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: `до MCP не дошло: ${result.reason}` });
    }
    return { ok: false, code: result.code, reason: result.reason };
  }
  if (kind === "first" && !enrollment.consentStepId) await db.update(enrollments).set({ consentStepId: stepId }).where(eq(enrollments.id, enrollment.id));
  ctx.ui.paymentStarted = true;
  if (result.confirmationUrl) {
    ctx.ui.keyboard = new InlineKeyboard().url(`Оплатить ${formatRub(amountKop)}`, result.confirmationUrl);
    ctx.ui.linkPaymentId = result.payment.id;
  }
  return {
    ok: true,
    status: result.status,
    amount: formatRub(amountKop),
    ...(offer?.lessons ? { lessons: offer.lessons } : { modules: offer?.modules ?? item!.modulePositions }),
    payment_id: result.payment.ykId,
    note: result.confirmationUrl ? "Ссылку на оплату система покажет клиенту кнопкой под твоим сообщением. Сам ссылку не пиши." : "Платёж создан.",
    added_by_code: result.additions,
  };
}

async function gateGetPayment(ctx: TurnContext, args: Record<string, unknown>, tool: "get_payment" | "get_receipts"): Promise<Record<string, unknown>> {
  const stepId = newStepId();
  const log = logContext({ ...ctx, stepId });
  const id = String(args.id ?? args.payment_id ?? "");
  await logStep(log, { phase: "model_request", actor: "model", tool, args, status: "requested", summary: `модель запрашивает ${tool === "get_payment" ? "статус платежа" : "чеки"}` });
  const own = id ? await db.query.payments.findFirst({ where: and(eq(payments.enrollmentId, ctx.enrollment.id), eq(payments.ykId, id)) }) : undefined;
  if (!own) {
    await logStep(log, { phase: "code_decision", actor: "code", tool, status: "rejected", summary: "платёж не принадлежит этой записи" });
    return { ok: false, reason: "такого платежа у клиента нет, смотри last_payment в карточке" };
  }
  const connection = mcpFor(ctx.seller);
  if (!connection) return { ok: false, reason: "магазин не подключён" };
  await logStep(log, { phase: "code_decision", actor: "code", tool, status: "allowed", summary: "платёж этой записи" });
  const result = await connection.callTool(tool, tool === "get_payment" ? { id } : { payment_id: id });
  await logStep(log, { phase: "mcp_response", actor: "model", tool, status: result.ok ? "ok" : "error", summary: result.ok ? String(result.data?.status ?? "ответ получен") : (result.error ?? "ошибка").slice(0, 200), durationMs: result.durationMs });
  if (!result.ok) return { ok: false, reason: "ЮKassa не ответила, попробуйте позже" };
  if (tool === "get_payment") {
    const parsed = parsePayment(result.data);
    if (parsed) await applyPaymentStatus(own.id, parsed);
    return { ok: true, status: parsed?.status, amount: parsed ? formatRub(parsed.amountKop) : null };
  }
  const items = Array.isArray(result.data?.items) ? (result.data!.items as { status?: string; type?: string }[]) : [];
  return { ok: true, receipts: items.map((item) => ({ type: item.type, status: item.status })) };
}

export async function computeQuote(ctx: TurnContext) {
  const enrollment = await reloadEnrollment(ctx);
  const access = await accessOf(enrollment, ctx.bundle);
  const succeeded = await db.select().from(payments).where(and(eq(payments.enrollmentId, enrollment.id), eq(payments.status, "succeeded")));
  const returned = await db
    .select({ paymentId: refunds.paymentId, total: sum(refunds.amountKop) })
    .from(refunds)
    .where(and(eq(refunds.enrollmentId, enrollment.id), notInArray(refunds.status, ["canceled", "failed"])))
    .groupBy(refunds.paymentId);
  const returnedBy = new Map(returned.map((row) => [row.paymentId, Number(row.total ?? 0)]));
  const opened = await db.query.lessonProgress.findMany({ where: (table, { eq: equal }) => equal(table.enrollmentId, enrollment.id) });
  return refundQuote({
    totalKop: ctx.bundle.course.priceKop,
    modules: ctx.bundle.modules.map((module) => ({
      position: module.position,
      priceKop: module.priceKop,
      units: module.units,
      lessons: ctx.bundle.lessons.filter((lesson) => lesson.modulePosition === module.position).map((lesson) => lesson.position),
    })),
    paidModules: access.paidModules,
    coveredKopByModule: access.coveredKop,
    payments: succeeded.map((payment) => ({ id: payment.id, amountKop: payment.amountKop, refundedKop: returnedBy.get(payment.id) ?? 0, paidAt: payment.updatedAt.toISOString() })),
    openedLessons: opened.map((row) => row.lessonPosition),
    freeLessons: ctx.bundle.lessons.filter((lesson) => lesson.isFree).map((lesson) => lesson.position),
    totalLessons: ctx.bundle.lessons.length,
    durationWeeks: ctx.bundle.course.durationWeeks,
    accessStartedAt: enrollment.accessStartedAt?.toISOString() ?? null,
    now: ctx.now.toISOString(),
    method: ctx.bundle.course.refundMethod as RefundMethod,
    refundedKop: enrollment.refundedKop,
    creditKop: await creditOf(enrollment),
  });
}

/** create_refund от модели: проверка суммы по расчёту, затем заявка ждёт кнопки владельца. До MCP вызов не доходит. */
export async function gateCreateRefund(ctx: TurnContext, args: Record<string, unknown>, actor: "model" | "code"): Promise<Record<string, unknown>> {
  const stepId = newStepId();
  const log = logContext({ ...ctx, stepId });
  const amount = args.amount as { value?: unknown } | undefined;
  const requestedKop = valueToKop(String(amount?.value ?? ""));
  await logStep(log, { phase: "model_request", actor, tool: "create_refund", args, status: "requested", summary: `${actor === "model" ? "модель просит" : "код оформляет"} возврат ${Number.isFinite(requestedKop) ? formatRub(requestedKop) : "без суммы"}` });
  const conversation = await conversationOf(ctx.client);
  const quote = conversation.state.refundQuote;
  const fresh = quote && quote.enrollmentId === ctx.enrollment.id && Date.now() - Date.parse(quote.createdAt) < 24 * 3600_000 ? quote : null;
  const check = reviewRefund({ amountKop: requestedKop, quoteKop: fresh?.refundKop ?? null, ownerApproved: false });
  if (!check.allow && check.code !== "OWNER_REQUIRED") {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_refund", status: "rejected", summary: `отклонено: ${check.reason}` });
    return { ok: false, code: check.code, reason: check.reason };
  }
  if (!fresh!.confirmed) {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_refund", status: "rejected", summary: "отклонено: клиент ещё не подтвердил заявку кнопкой" });
    return { ok: false, code: "NOT_CONFIRMED", reason: "клиент должен подтвердить заявку кнопкой" };
  }
  const [approval] = await db
    .insert(approvals)
    .values({
      sellerId: ctx.seller.id,
      courseId: ctx.bundle.course.id,
      enrollmentId: ctx.enrollment.id,
      kind: "refund",
      amountKop: fresh!.refundKop,
      summary: fresh!.explanation,
      payload: { parts: fresh!.parts, quoteId: fresh!.id, stepId },
    })
    .onConflictDoNothing()
    .returning();
  if (!approval) {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_refund", status: "rejected", summary: "заявка на возврат уже ждёт владельца" });
    return { ok: false, code: "DUPLICATE", reason: "заявка уже у владельца" };
  }
  await db.update(enrollments).set({ status: "refund_pending", updatedAt: new Date() }).where(eq(enrollments.id, ctx.enrollment.id));
  await db.insert(events).values({ sellerId: ctx.seller.id, courseId: ctx.bundle.course.id, enrollmentId: ctx.enrollment.id, type: "approval_pending", data: { kind: "refund", approvalId: approval.id } });
  await logStep(log, {
    phase: "code_decision",
    actor: "code",
    tool: "create_refund",
    status: "held",
    summary: `сумма равна расчёту (${formatRub(fresh!.refundKop)}); вызов ждёт кнопки владельца, в MCP пока не ушёл`,
  });
  await notifyOwner(ctx.seller, `Заявка на возврат ${formatRub(fresh!.refundKop)} по курсу «${ctx.bundle.course.title}», запись №${ctx.enrollment.number}. Решение в кабинете: «Одобрения».`);
  return { ok: true, status: "waiting_owner", amount: formatRub(fresh!.refundKop), note: "Деньги уйдут только после решения владельца. Не обещай срок." };
}

/** «За модуль 1 уже внесено 3 000 ₽, осталось 6 000 ₽» — после покупки уроков или возврата. */
export function partNote(access: Access): string | null {
  if (access.currentModule === null) return null;
  const kop = access.coveredKop[access.currentModule] ?? 0;
  if (!kop) return null;
  return `За модуль ${access.currentModule} уже внесено ${formatRub(kop)}, осталось ${formatRub(access.currentRemainingKop)}. Суммы графика это учитывают.`;
}

async function partNoteFor(ctx: TurnContext): Promise<{ credit?: string }> {
  const note = partNote(await accessOf(ctx.enrollment, ctx.bundle));
  return note ? { credit: note } : {};
}

/** Показывает клиенту проверенный черновик с кнопкой согласия; прежнее предложение снимается. */
export async function proposeDraft(ctx: TurnContext, draft: PlanRow): Promise<string> {
  await db.update(plans).set({ status: "rejected" }).where(and(eq(plans.enrollmentId, ctx.enrollment.id), eq(plans.status, "pending_client")));
  await markPlan(draft.id, "pending_client");
  const label = draft.kind === "revision" ? "Принять новый график" : ctx.enrollment.chargeMode === "auto" ? "Согласен на списания по графику" : "Согласен с графиком";
  ctx.ui.keyboard = new InlineKeyboard().text(label, `${draft.kind === "revision" ? "accept_plan" : "consent"}:${draft.id}`);
  await db.insert(events).values({ sellerId: ctx.seller.id, courseId: ctx.bundle.course.id, enrollmentId: ctx.enrollment.id, type: draft.kind === "revision" ? "plan_revision_pending" : "plan_pending_client", data: { planId: draft.id } });
  return label;
}

export type DefaultOffer =
  | { ok: true; label: string; items: PlanItem[]; totalKop: number; partNote: string | null; freeLessons: string[]; lessonKop: number | null }
  | { ok: false; reason: string; violations?: string[] };

/** График по умолчанию: даты составляет код по правилам курса, проверяет их и показывает кнопку согласия. */
export async function proposeDefaultPlan(ctx: TurnContext): Promise<DefaultOffer> {
  const enrollment = await reloadEnrollment(ctx);
  if ((await currentPlan(enrollment))?.plan.status === "active") return { ok: false, reason: "график уже принят, изменения — через validate_plan" };
  const access = await accessOf(enrollment, ctx.bundle);
  const unpaid = ctx.bundle.modules.map((module) => module.position).filter((position) => !access.paidModules.includes(position));
  if (!unpaid.length) return { ok: false, reason: "курс уже оплачен" };
  const items = defaultPlanDates(ctx.today, unpaid, ctx.bundle.pace, ctx.bundle.course.durationWeeks);
  const stepId = newStepId();
  const { draft, result } = await createDraft({ enrollment, bundle: ctx.bundle, items, today: ctx.today, stepId, reason: "график по умолчанию по правилам курса" });
  const violations = result.violations.map((violation) => violation.message);
  await logStep(logContext({ ...ctx, stepId }), {
    phase: "code_decision",
    actor: "code",
    tool: "validate_plan",
    args: { items: result.normalized.map((item) => ({ date: item.dueDate, modules: item.modules })) },
    status: result.withinPolicy ? "within_policy" : "rejected",
    summary: result.withinPolicy ? `график по умолчанию v${draft.version} в правилах, итого ${formatRub(result.totalKop)}` : violations.join("; ").slice(0, 300),
  });
  if (!result.withinPolicy) return { ok: false, reason: "график по умолчанию не прошёл правила курса, предложи даты через validate_plan", violations };
  const label = await proposeDraft(ctx, draft);
  const freeLessons = ctx.bundle.lessons.filter((lesson) => access.freeLessons.includes(lesson.position)).map((lesson) => `Урок ${lesson.position}. ${lesson.title}`);
  return { ok: true, label, items: result.normalized, totalKop: result.totalKop, partNote: partNote(access), freeLessons, lessonKop: access.nextLessons[0]?.priceKop ?? null };
}

/** Порядок для клиента: сначала согласие с общим графиком, потом оплата по урокам. Говорится сразу, вместе с графиком. */
export function consentFirstNote(label: string, lessonKop: number | null): string {
  return `Чтобы начать, нажмите «${label}» — это общий график. После этого можно платить и по одному уроку${lessonKop ? ` (урок — ${formatRub(lessonKop)})` : ""}: каждый оплаченный урок уменьшает плановый платёж за модуль.`;
}

export async function runTool(ctx: TurnContext, name: string, rawArgs: string): Promise<string> {
  const args = parseArgs(rawArgs);
  if (!args) return json({ ok: false, reason: "аргументы не JSON" });
  switch (name) {
    case "get_status":
      return json(await stateCard(ctx.seller, ctx.bundle, await reloadEnrollment(ctx), ctx.today));
    case "validate_plan": {
      const rawItems = Array.isArray(args.items) ? (args.items as { due_date?: unknown; modules?: unknown }[]) : [];
      const items: DraftItem[] = rawItems.map((item) => ({
        dueDate: String(item.due_date ?? ""),
        modules: Array.isArray(item.modules) ? item.modules.map((value) => Number(value)) : [],
      }));
      if (!items.length || items.some((item) => !isIsoDate(item.dueDate))) {
        return json({ ok: false, reason: "даты нужны в формате ГГГГ-ММ-ДД", today: ctx.today });
      }
      const stepId = newStepId();
      const { draft, result } = await createDraft({ enrollment: await reloadEnrollment(ctx), bundle: ctx.bundle, items, today: ctx.today, stepId, reason: typeof args.reason === "string" ? args.reason : undefined });
      await logStep(logContext({ ...ctx, stepId }), {
        phase: "code_decision",
        actor: "code",
        tool: "validate_plan",
        args: { items: result.normalized.map((item) => ({ date: item.dueDate, modules: item.modules })) },
        status: result.withinPolicy ? "within_policy" : result.ok ? "needs_owner" : "rejected",
        summary: result.withinPolicy ? `график v${draft.version} в правилах, итого ${formatRub(result.totalKop)}` : result.violations.map((violation) => violation.message).join("; ").slice(0, 300),
      });
      return json({
        draft_id: draft.id,
        kind: draft.kind,
        ok: result.ok,
        within_policy: result.withinPolicy,
        violations: result.violations.map((violation) => ({ severity: violation.severity === "hard" ? "нельзя" : "нужен владелец", message: violation.message })),
        items: result.normalized.map((item) => ({ date: item.dueDate, modules: item.modules, amount: formatRub(item.amountKop) })),
        total: formatRub(result.totalKop),
        ...(await partNoteFor(ctx)),
      });
    }
    case "propose_plan": {
      const draft = await getPlan(String(args.draft_id ?? ""));
      if (!draft || draft.enrollmentId !== ctx.enrollment.id || draft.status !== "draft") return json({ ok: false, reason: "нет такого черновика" });
      const validation = draft.validation as { withinPolicy?: boolean };
      if (!validation.withinPolicy) return json({ ok: false, reason: "график вне правил: предложи другие даты или request_owner_approval" });
      const label = await proposeDraft(ctx, draft);
      const order = draft.kind === "revision" ? "" : " Сразу скажи порядок: сначала кнопка — это общий график, после неё можно платить по урокам (lessons.next_lesson_price).";
      return json({ ok: true, note: `Кнопка «${label}» появится под твоим сообщением. Перечисли даты и суммы из validate_plan и попроси нажать кнопку.${order}` });
    }
    case "default_plan": {
      const offer = await proposeDefaultPlan(ctx);
      if (!offer.ok) return json(offer);
      return json({
        ok: true,
        items: offer.items.map((item) => ({ date: item.dueDate, modules: item.modules, amount: formatRub(item.amountKop) })),
        total: formatRub(offer.totalKop),
        ...(offer.partNote ? { credit: offer.partNote } : {}),
        free_lessons: offer.freeLessons,
        ...(offer.lessonKop ? { lesson_price: formatRub(offer.lessonKop) } : {}),
        note: `Кнопка «${offer.label}» появится под сообщением. Перечисли даты и суммы и скажи: даты следующих платежей можно поменять под себя, проходить курс в своём темпе и платить частями, хоть по одному уроку. Сразу скажи порядок: сначала кнопка — это общий график, после неё можно платить по урокам (lesson_price).`,
      });
    }
    case "request_owner_approval": {
      const draft = await getPlan(String(args.draft_id ?? ""));
      if (!draft || draft.enrollmentId !== ctx.enrollment.id || draft.status !== "draft") return json({ ok: false, reason: "нет такого черновика" });
      const validation = draft.validation as { ok?: boolean; withinPolicy?: boolean };
      if (!validation.ok) return json({ ok: false, reason: "этот график нарушает жёсткие правила, владельцу его не отправить" });
      if (validation.withinPolicy) return json({ ok: false, reason: "график в правилах, используй propose_plan" });
      const sent = await requestPlanApproval({ draft, enrollment: ctx.enrollment, reason: String(args.reason ?? "перенос вне правил") });
      if (!sent.ok) return json({ ok: false, reason: "одна заявка уже ждёт владельца" });
      await notifyOwner(ctx.seller, `Просьба вне правил по курсу «${ctx.bundle.course.title}», запись №${ctx.enrollment.number}: ${String(args.reason ?? "")}. Решение в кабинете.`);
      return json({ ok: true, note: "Заявка у владельца. Не обещай решение и срок." });
    }
    case "refund_quote": {
      const quote = await computeQuote(ctx);
      const state = {
        id: randomUUID(),
        enrollmentId: ctx.enrollment.id,
        refundKop: quote.refundKop,
        parts: quote.parts,
        explanation: quote.explanation,
        createdAt: new Date().toISOString(),
      };
      const conversation = await conversationOf(ctx.client);
      await db.update(conversations).set({ state: { ...conversation.state, refundQuote: state } }).where(eq(conversations.clientId, ctx.client.id));
      await logStep(logContext({ ...ctx, stepId: newStepId() }), { phase: "code_decision", actor: "code", tool: "refund_quote", status: quote.allowed ? "quoted" : "nothing", summary: quote.explanation });
      if (quote.allowed) {
        ctx.ui.keyboard = new InlineKeyboard().text(`Отправить заявку на возврат ${formatRub(quote.refundKop)}`, `refund_req:${state.id}`);
        await db.insert(events).values({ sellerId: ctx.seller.id, courseId: ctx.bundle.course.id, enrollmentId: ctx.enrollment.id, type: "refund_request_ready", data: { refundKop: quote.refundKop } });
      }
      return json({ allowed: quote.allowed, refund: formatRub(quote.refundKop), explanation: quote.explanation, note: quote.allowed ? "Кнопку подтверждения система покажет сама." : "Вернуть нечего: предложи перенос или паузу." });
    }
    case "handoff": {
      await db.update(conversations).set({ handoff: true, updatedAt: new Date() }).where(eq(conversations.clientId, ctx.client.id));
      ctx.ui.handoff = true;
      await notifyOwner(ctx.seller, `Клиент просит владельца (курс «${ctx.bundle.course.title}», запись №${ctx.enrollment.number}): ${String(args.summary ?? "").slice(0, 400)}`);
      return json({ ok: true, note: "Скажи клиенту, что владелец ответит здесь же." });
    }
    case "create_payment":
      return json(await gateCreatePayment(ctx, args, "model"));
    case "get_payment":
      return json(await gateGetPayment(ctx, args, "get_payment"));
    case "get_receipts":
      return json(await gateGetPayment(ctx, args, "get_receipts"));
    case "create_refund":
      return json(await gateCreateRefund(ctx, args, "model"));
    default: {
      await logStep(logContext({ ...ctx, stepId: newStepId() }), { phase: "code_decision", actor: "code", tool: name, status: "rejected", summary: "такого инструмента у агента нет" });
      return json({ ok: false, reason: "инструмент недоступен" });
    }
  }
}

export async function itemsOfPlan(planId: string): Promise<ItemRow[]> {
  return db.select().from(scheduleItems).where(eq(scheduleItems.planId, planId));
}

export async function failedItemFor(enrollmentId: string): Promise<ItemRow | undefined> {
  return db.query.scheduleItems.findFirst({ where: and(eq(scheduleItems.enrollmentId, enrollmentId), inArray(scheduleItems.status, ["failed", "rescue", "unpaid"])) });
}
