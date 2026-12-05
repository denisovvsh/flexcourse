import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { approvals, conversations, enrollments, events, payments, plans, scheduleItems } from "@flexcourse/db";
import {
  formatRub,
  isIsoDate,
  refundQuote,
  reviewCreatePayment,
  reviewRefund,
  valueToKop,
  type DraftItem,
  type RefundMethod,
} from "@flexcourse/shared";
import { InlineKeyboard } from "../bot/send.js";
import { db } from "../db.js";
import { parsePayment } from "../mcp/payments.js";
import { logStep, newStepId } from "../mcplog.js";
import { mcpFor, type SellerRow } from "../sellers.js";
import { conversationOf, currentPlan, paidModulesOf, type ClientRow, type CourseBundle, type EnrollmentRow, type ItemRow } from "../domain/context.js";
import { activePaymentFor, applyPaymentStatus, clientPhone, executePayment, logContext, type PaymentKind } from "../domain/payments.js";
import { createDraft, getPlan, markPlan, requestPlanApproval } from "../domain/plans.js";
import { notifyOwner } from "../domain/owner.js";
import { stateCard } from "./card.js";

export type TurnUi = {
  keyboard?: InlineKeyboard;
  extra: { text: string; keyboard?: InlineKeyboard }[];
  requestContact: boolean;
  handoff: boolean;
  linkPaymentId?: string;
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
  const active = item ? await activePaymentFor(item.id) : undefined;
  if (active && active.status !== "succeeded" && active.confirmationUrl) {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: "на этот платёж графика уже есть активная ссылка, второй платёж не создан" });
    ctx.ui.keyboard = new InlineKeyboard().url(`Оплатить ${formatRub(active.amountKop)}`, active.confirmationUrl);
    ctx.ui.linkPaymentId = active.id;
    return { ok: false, code: "DUPLICATE", reason: "ссылка на этот платёж уже есть, система покажет её кнопкой" };
  }
  const decision = reviewCreatePayment({
    requestedKop,
    expectedKop: item?.amountKop ?? null,
    planActive: Boolean(item),
    consentGiven: Boolean(enrollment.consentStepId),
    contactKnown: !ctx.seller.mcpCapabilities?.receipt || Boolean(clientPhone(ctx.client)),
    activePayment: Boolean(active),
    requireConsent: true,
  });
  if (!decision.allow) {
    await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: `отклонено: ${decision.reason}` });
    if (decision.code === "NO_CONTACT") ctx.ui.requestContact = true;
    return { ok: false, code: decision.code, reason: decision.reason, expected: item ? (item.amountKop / 100).toFixed(2) : null };
  }
  const paidBefore = (await paidModulesOf(enrollment.id)).length;
  const savedCard = enrollment.chargeMode === "auto" && Boolean(enrollment.paymentMethodId) && ["failed", "rescue", "unpaid"].includes(item!.status);
  const kind: PaymentKind = paidBefore === 0 && item!.seq === 1 ? "first" : "pay_now";
  await logStep(log, {
    phase: "code_decision",
    actor: "code",
    tool: "create_payment",
    status: "allowed",
    summary: `сумма равна платежу ${item!.seq} графика (${formatRub(item!.amountKop)}), активного платежа нет; код добавит чек и ключ`,
  });
  const result = await executePayment({ ...ctx, actor, stepId, refStepId: ctx.refStepId }, item!, kind, { savedMethod: kind === "pay_now" && savedCard });
  if (!result.ok) {
    if (result.code !== "MCP_ERROR") {
      await logStep(log, { phase: "code_decision", actor: "code", tool: "create_payment", status: "rejected", summary: `до MCP не дошло: ${result.reason}` });
    }
    return { ok: false, code: result.code, reason: result.reason };
  }
  if (kind === "first" && !enrollment.consentStepId) await db.update(enrollments).set({ consentStepId: stepId }).where(eq(enrollments.id, enrollment.id));
  if (result.confirmationUrl) {
    ctx.ui.keyboard = new InlineKeyboard().url(`Оплатить ${formatRub(item!.amountKop)}`, result.confirmationUrl);
    ctx.ui.linkPaymentId = result.payment.id;
  }
  return {
    ok: true,
    status: result.status,
    amount: formatRub(item!.amountKop),
    modules: item!.modulePositions,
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
  const paidModules = await paidModulesOf(enrollment.id);
  const succeeded = await db.select().from(payments).where(and(eq(payments.enrollmentId, enrollment.id), eq(payments.status, "succeeded")));
  const opened = await db.query.lessonProgress.findMany({ where: (table, { eq: equal }) => equal(table.enrollmentId, enrollment.id) });
  return refundQuote({
    totalKop: ctx.bundle.course.priceKop,
    modules: ctx.bundle.modules.map((module) => ({
      position: module.position,
      priceKop: module.priceKop,
      units: module.units,
      lessons: ctx.bundle.lessons.filter((lesson) => lesson.modulePosition === module.position).map((lesson) => lesson.position),
    })),
    paidModules,
    payments: succeeded.map((payment) => ({ id: payment.id, amountKop: payment.amountKop, refundedKop: 0, paidAt: payment.updatedAt.toISOString() })),
    openedLessons: opened.map((row) => row.lessonPosition),
    totalLessons: ctx.bundle.lessons.length,
    durationWeeks: ctx.bundle.course.durationWeeks,
    accessStartedAt: enrollment.accessStartedAt?.toISOString() ?? null,
    now: ctx.now.toISOString(),
    method: ctx.bundle.course.refundMethod as RefundMethod,
    refundedKop: enrollment.refundedKop,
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
      });
    }
    case "propose_plan": {
      const draft = await getPlan(String(args.draft_id ?? ""));
      if (!draft || draft.enrollmentId !== ctx.enrollment.id || draft.status !== "draft") return json({ ok: false, reason: "нет такого черновика" });
      const validation = draft.validation as { withinPolicy?: boolean };
      if (!validation.withinPolicy) return json({ ok: false, reason: "график вне правил: предложи другие даты или request_owner_approval" });
      await db.update(plans).set({ status: "rejected" }).where(and(eq(plans.enrollmentId, ctx.enrollment.id), eq(plans.status, "pending_client")));
      await markPlan(draft.id, "pending_client");
      const label =
        draft.kind === "revision" ? "Принять новый график" : ctx.enrollment.chargeMode === "auto" ? "Согласен на списания по графику" : "Согласен с графиком";
      ctx.ui.keyboard = new InlineKeyboard().text(label, `${draft.kind === "revision" ? "accept_plan" : "consent"}:${draft.id}`);
      await db.insert(events).values({ sellerId: ctx.seller.id, courseId: ctx.bundle.course.id, enrollmentId: ctx.enrollment.id, type: draft.kind === "revision" ? "plan_revision_pending" : "plan_pending_client", data: { planId: draft.id } });
      return json({ ok: true, note: `Кнопка «${label}» появится под твоим сообщением. Перечисли даты и суммы из validate_plan и попроси нажать кнопку.` });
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
