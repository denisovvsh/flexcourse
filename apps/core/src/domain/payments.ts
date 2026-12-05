import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";
import { clients, enrollments, events, payments, plans, receipts, rescueCases, scheduleItems } from "@flexcourse/db";
import { allocatePayment, formatRub, kopToValue, lessonsLabel, type PaymentLine } from "@flexcourse/shared";
import { nowFor } from "../clock.js";
import { decryptOrNull } from "../crypto.js";
import { db, isUniqueViolation } from "../db.js";
import { buildReceipt, findPaymentByKey, makeOurKey, parsePayment, paymentDescription, type ParsedPayment } from "../mcp/payments.js";
import { logStep, type LogContext } from "../mcplog.js";
import { getSeller, mcpFor, type SellerRow } from "../sellers.js";
import { InlineKeyboard, retireMessage, sendToClient } from "../bot/send.js";
import { lessonsKeyboard, openedLessons, sendInvite } from "./access.js";
import { accessOf, dueKop, loadCourse, netPaidOf, priceLessonsOf, priceModules, type ClientRow, type CourseBundle, type EnrollmentRow, type ItemRow } from "./context.js";

export type PaymentRow = typeof payments.$inferSelect;
export type PaymentKind = "first" | "recurring" | "link" | "pay_now" | "lessons";

export type ExecContext = {
  seller: SellerRow;
  bundle: CourseBundle;
  client: ClientRow;
  enrollment: EnrollmentRow;
  actor: "model" | "scheduler" | "code" | "owner";
  stepId: string;
  refStepId?: string | null;
};

export type ExecResult =
  | { ok: true; payment: PaymentRow; status: string; confirmationUrl: string | null; additions: string[] }
  | { ok: false; code: string; reason: string; payment?: PaymentRow };

export function clientPhone(client: ClientRow): string | null {
  return decryptOrNull(client.phoneEnc, `${client.id}:phone`);
}

export function logContext(ctx: Pick<ExecContext, "seller" | "bundle" | "client" | "enrollment" | "stepId" | "refStepId">): LogContext {
  const via = mcpFor(ctx.seller)?.via ?? "mcp";
  return {
    sellerId: ctx.seller.id,
    courseId: ctx.bundle.course.id,
    clientId: ctx.client.id,
    enrollmentId: ctx.enrollment.id,
    stepId: ctx.stepId,
    refStepId: ctx.refStepId ?? null,
    via,
  };
}

/** Платёж в обработке по пункту графика. Успешные не мешают: пункт могут оплачивать по урокам, остаток считает dueKop. */
export async function activePaymentFor(itemId: string): Promise<PaymentRow | undefined> {
  return db.query.payments.findFirst({
    where: and(eq(payments.scheduleItemId, itemId), inArray(payments.status, ["creating", "pending", "unknown"])),
  });
}

/** Статусы, по которым ещё может прийти оплата: заменённую ссылку клиент мог открыть раньше и оплатить. */
export const OPEN_PAYMENT = ["creating", "pending", "unknown", "replaced"];

/**
 * Клиент выбрал другую сумму, пока висит ссылка: сообщение со старой ссылкой убирается, платёж помечается replaced
 * и продолжает опрашиваться. false — заменить нельзя: ссылки ещё нет или платёж уже сменил статус.
 */
export async function replacePayment(seller: SellerRow, client: ClientRow, payment: PaymentRow): Promise<boolean> {
  if (!payment.confirmationUrl) return false;
  const [replaced] = await db
    .update(payments)
    .set({ status: "replaced", updatedAt: new Date() })
    .where(and(eq(payments.id, payment.id), eq(payments.status, "pending")))
    .returning();
  if (!replaced) return false;
  await retireMessage(seller, client, replaced.linkMessageId);
  return true;
}

/** Запоминает сообщение со ссылкой на оплату; прежнее сообщение с той же ссылкой убирается. */
export async function rememberLinkMessage(seller: SellerRow, client: ClientRow, paymentId: string, messageId: number | null): Promise<void> {
  if (!messageId) return;
  const payment = await db.query.payments.findFirst({ where: eq(payments.id, paymentId) });
  if (!payment) return;
  if (payment.linkMessageId && payment.linkMessageId !== messageId) await retireMessage(seller, client, payment.linkMessageId);
  if (payment.status === "succeeded" || payment.status === "canceled") {
    await retireMessage(seller, client, messageId);
    return;
  }
  await db.update(payments).set({ linkMessageId: messageId }).where(eq(payments.id, paymentId));
}

export function moduleLabel(modules: number[]): string {
  return modules.length === 1 ? `модуль ${modules[0]}` : `модули ${modules.join(", ")}`;
}

/** Строки платежа по частям и урокам с учётом уже внесённого; сумма строк равна сумме платежа. */
export function paymentLines(bundle: CourseBundle, netKop: number, amountKop: number): PaymentLine[] {
  return allocatePayment(priceModules(bundle), priceLessonsOf(bundle), netKop, amountKop);
}

/** «модуль 1», «модуль 1, уроки 2–3», «модуль 2, доплата». */
export function lineLabel(line: PaymentLine): string {
  if (line.whole) return `модуль ${line.module}`;
  return line.lessons.length ? `модуль ${line.module}, ${lessonsLabel(line.lessons)}` : `модуль ${line.module}, доплата`;
}

export function paymentLabel(lines: PaymentLine[]): string {
  const whole = lines.filter((line) => line.whole).map((line) => line.module);
  const parts = lines.filter((line) => !line.whole).map(lineLabel);
  return [...(whole.length ? [moduleLabel(whole)] : []), ...parts].join(" и ") || "курс";
}

export function receiptLines(bundle: CourseBundle, netKop: number, amountKop: number): { description: string; amountKop: number }[] {
  const itemName = bundle.course.receiptItemName || bundle.course.title;
  return paymentLines(bundle, netKop, amountKop).map((line) => ({ description: `${itemName}, ${lineLabel(line)}`, amountKop: line.amountKop }));
}

/** Готовит аргументы, резервирует строку платежа и вызывает create_payment в MCP магазина продавца. */
export async function executePayment(
  ctx: ExecContext,
  item: ItemRow,
  kind: PaymentKind,
  options: { savedMethod?: boolean; amountKop?: number } = {},
): Promise<ExecResult> {
  const connection = mcpFor(ctx.seller);
  if (!connection) return { ok: false, code: "NO_MCP", reason: "у продавца не подключён магазин" };
  const caps = ctx.seller.mcpCapabilities;
  const phone = clientPhone(ctx.client);
  const useSaved = kind === "recurring" || Boolean(options.savedMethod);
  if (caps?.receipt && !phone) return { ok: false, code: "NO_CONTACT", reason: "нет контакта для чека" };
  if (useSaved && !ctx.enrollment.paymentMethodId) return { ok: false, code: "NO_METHOD", reason: "карта не сохранена" };
  const amountKop = options.amountKop ?? dueKop(item);
  if (amountKop <= 0) return { ok: false, code: "NOTHING_DUE", reason: "по этому пункту графика всё внесено" };

  const [{ attempts } = { attempts: 0 }] = await db.select({ attempts: count() }).from(payments).where(eq(payments.scheduleItemId, item.id));
  const ourKey = makeOurKey(ctx.enrollment.number, item.seq, attempts);
  const plan = await db.query.plans.findFirst({ where: eq(plans.id, item.planId) });
  const total = plan?.items.length ?? item.seq;
  let payment: PaymentRow;
  try {
    [payment] = (await db
      .insert(payments)
      .values({
        sellerId: ctx.seller.id,
        enrollmentId: ctx.enrollment.id,
        scheduleItemId: item.id,
        kind,
        amountKop,
        status: "creating",
        ourKey,
        stepId: ctx.stepId,
      })
      .returning()) as [PaymentRow];
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, code: "DUPLICATE", reason: "на этот платёж графика уже есть активный платёж" };
    throw error;
  }

  const additions: string[] = ["описание с ключом записи"];
  const args: Record<string, unknown> = {
    amount: { value: kopToValue(amountKop), currency: "RUB" },
    description: paymentDescription(ctx.bundle.course.title, item.seq, total, ctx.enrollment.number, ourKey),
  };
  if (caps?.receipt && phone) {
    args.receipt = buildReceipt({
      phone,
      taxSystemCode: ctx.seller.taxSystemCode,
      vatCode: ctx.bundle.course.vatCode,
      paymentSubject: ctx.bundle.course.paymentSubject,
      paymentMode: ctx.bundle.course.paymentMode,
      items: receiptLines(ctx.bundle, await netPaidOf(ctx.enrollment), amountKop),
    });
    additions.push("чек с контактом из формы");
  }
  if (useSaved) {
    args.payment_method_id = ctx.enrollment.paymentMethodId;
    additions.push("сохранённый способ оплаты");
  } else if (ctx.enrollment.chargeMode === "auto" && caps?.savePaymentMethod) {
    args.save_payment_method = "required";
    additions.push("сохранение карты для списаний по графику");
  }

  const result = await connection.callTool("create_payment", args);
  const log = logContext(ctx);
  if (result.timeout) {
    await db.update(payments).set({ status: "unknown", nextPollAt: new Date(Date.now() + 10_000), updatedAt: new Date() }).where(eq(payments.id, payment.id));
    await logStep(log, { phase: "mcp_response", actor: ctx.actor, tool: "create_payment", status: "unknown", summary: "таймаут: статус проверим сверкой по ключу, повторный платёж не создаём", durationMs: result.durationMs });
    return { ok: true, payment: { ...payment, status: "unknown" }, status: "unknown", confirmationUrl: null, additions };
  }
  const parsed = parsePayment(result.data);
  if (!result.ok || !parsed) {
    await db.update(payments).set({ status: "failed", updatedAt: new Date() }).where(eq(payments.id, payment.id));
    await logStep(log, { phase: "mcp_response", actor: ctx.actor, tool: "create_payment", status: "error", summary: (result.error ?? "ответ без платежа").slice(0, 300), durationMs: result.durationMs });
    return { ok: false, code: "MCP_ERROR", reason: result.error ?? "MCP вернул ошибку", payment };
  }
  const [updated] = await db
    .update(payments)
    .set({
      ykId: parsed.id,
      status: "pending",
      confirmationUrl: parsed.confirmationUrl,
      nextPollAt: new Date(Date.now() + 15_000),
      pollUntil: new Date(Date.now() + 2 * 3600_000),
      updatedAt: new Date(),
    })
    .where(eq(payments.id, payment.id))
    .returning();
  await logStep(log, {
    phase: "mcp_response",
    actor: ctx.actor,
    tool: "create_payment",
    args: { id: parsed.id, status: parsed.status },
    status: parsed.status,
    summary: `${formatRub(amountKop)}, ${parsed.status}${parsed.confirmationUrl ? ", ссылка на оплату" : ""}`,
    durationMs: result.durationMs,
  });
  if (parsed.status === "succeeded" || parsed.status === "canceled") await applyPaymentStatus(updated!.id, parsed);
  return { ok: true, payment: updated!, status: parsed.status, confirmationUrl: parsed.confirmationUrl, additions };
}

/** Применяет статус из MCP. Переходы идемпотентны: повторный опрос ничего не делает дважды. */
export async function applyPaymentStatus(paymentId: string, parsed: ParsedPayment): Promise<void> {
  if (parsed.status === "succeeded") return handleSucceeded(paymentId, parsed);
  if (parsed.status === "canceled") return handleCanceled(paymentId);
  await db.update(payments).set({ status: "pending", ykId: parsed.id, updatedAt: new Date() }).where(and(eq(payments.id, paymentId), inArray(payments.status, ["creating", "unknown", "pending"])));
}

async function loadForPayment(payment: PaymentRow) {
  const seller = await getSeller(payment.sellerId);
  const enrollment = await db.query.enrollments.findFirst({ where: eq(enrollments.id, payment.enrollmentId) });
  if (!seller || !enrollment) return null;
  const [bundle, client] = await Promise.all([
    loadCourse(enrollment.courseId),
    db.query.clients.findFirst({ where: eq(clients.id, enrollment.clientId) }),
  ]);
  if (!bundle || !client) return null;
  return { seller, enrollment, bundle, client };
}

async function handleSucceeded(paymentId: string, parsed: ParsedPayment): Promise<void> {
  const outcome = await db.transaction(async (tx) => {
    const [payment] = await tx
      .update(payments)
      .set({ status: "succeeded", ykId: parsed.id, paymentMethodId: parsed.paymentMethodId, nextPollAt: null, updatedAt: new Date() })
      .where(and(eq(payments.id, paymentId), inArray(payments.status, OPEN_PAYMENT)))
      .returning();
    if (!payment) return null;
    const [enrollment] = await tx.select().from(enrollments).where(eq(enrollments.id, payment.enrollmentId)).for("update");
    let item: ItemRow | undefined;
    let settled = true;
    if (payment.scheduleItemId) {
      const [current] = await tx.select().from(scheduleItems).where(eq(scheduleItems.id, payment.scheduleItemId));
      const paidKop = (current?.paidKop ?? 0) + payment.amountKop;
      settled = !current || paidKop >= current.amountKop;
      [item] = await tx
        .update(scheduleItems)
        .set({ paidKop: current ? Math.min(paidKop, current.amountKop) : paidKop, ...(settled ? { status: "paid", nextRetryAt: null } : {}) })
        .where(eq(scheduleItems.id, payment.scheduleItemId))
        .returning();
      // Оплатили и заменённую ссылку, и новую: излишек уменьшает следующие платежи графика, а не теряется.
      let excess = current ? paidKop - current.amountKop : 0;
      if (current && excess > 0) {
        const following = await tx
          .select()
          .from(scheduleItems)
          .where(and(eq(scheduleItems.planId, current.planId), gt(scheduleItems.seq, current.seq), inArray(scheduleItems.status, ["scheduled", "notified", "failed", "rescue", "unpaid"])))
          .orderBy(asc(scheduleItems.seq));
        for (const next of following) {
          const take = Math.min(excess, next.amountKop - next.paidKop);
          if (take <= 0) continue;
          excess -= take;
          const nextPaid = next.paidKop + take;
          await tx
            .update(scheduleItems)
            .set({ paidKop: nextPaid, ...(nextPaid >= next.amountKop ? { status: "paid", nextRetryAt: null } : {}) })
            .where(eq(scheduleItems.id, next.id));
          if (excess <= 0) break;
        }
      }
    }
    const wasPaused = Boolean(enrollment!.accessPausedAt);
    const starting = ["negotiating", "awaiting_first_payment"].includes(enrollment!.status);
    const [updated] = await tx
      .update(enrollments)
      .set({
        paidKop: sql`${enrollments.paidKop} + ${payment.amountKop}`,
        // Купленный урок не закрывает отказ по плановому платежу: пауза и статус снимаются, когда пункт оплачен целиком.
        ...(settled || starting ? { status: "active" } : {}),
        ...(settled ? { accessPausedAt: null } : {}),
        accessStartedAt: enrollment!.accessStartedAt ?? new Date(),
        ...(parsed.paymentMethodId && payment.kind !== "recurring" ? { paymentMethodId: parsed.paymentMethodId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(enrollments.id, payment.enrollmentId))
      .returning();
    let savedVia: string | null = null;
    if (item && settled) {
      const open = await tx
        .select()
        .from(rescueCases)
        .where(and(eq(rescueCases.enrollmentId, payment.enrollmentId), inArray(rescueCases.status, ["open", "rescheduled"])));
      const failedItems = open.length
        ? await tx.select().from(scheduleItems).where(inArray(scheduleItems.id, open.map((row) => row.scheduleItemId)))
        : [];
      for (const rescue of open) {
        const failed = failedItems.find((row) => row.id === rescue.scheduleItemId);
        if (!failed || !failed.modulePositions.some((position) => item!.modulePositions.includes(position))) continue;
        savedVia = rescue.status === "rescheduled" ? "conversation" : payment.kind === "pay_now" ? "button" : "retry";
        await tx
          .update(rescueCases)
          .set({ status: "resolved", savedKop: payment.amountKop, savedVia, resolvedAt: new Date() })
          .where(eq(rescueCases.id, rescue.id));
      }
      const remaining = await tx
        .select({ n: count() })
        .from(scheduleItems)
        .where(and(eq(scheduleItems.planId, item.planId), inArray(scheduleItems.status, ["scheduled", "notified", "charging", "failed", "rescue", "unpaid"])));
      if (!remaining[0]?.n) {
        await tx.update(plans).set({ status: "completed" }).where(eq(plans.id, item.planId));
      }
    }
    await tx.insert(events).values({
      sellerId: payment.sellerId,
      courseId: updated!.courseId,
      enrollmentId: payment.enrollmentId,
      type: savedVia ? "payment_saved" : "payment_succeeded",
      data: { paymentId: payment.id, amountKop: payment.amountKop, seq: item?.seq ?? null, savedVia },
    });
    return { payment, item, wasPaused: wasPaused && settled, enrollment: updated! };
  });
  if (!outcome) return;
  const loaded = await loadForPayment(outcome.payment);
  if (!loaded) return;
  const { seller, bundle, client } = loaded;
  await retireMessage(seller, client, outcome.payment.linkMessageId);
  await fetchReceipts(seller, outcome.payment, outcome.payment.ykId ?? parsed.id);
  const access = await accessOf(outcome.enrollment, bundle);
  const lines = paymentLines(bundle, access.netKop - outcome.payment.amountKop, outcome.payment.amountKop);
  const opened = await openedLessons(outcome.enrollment.id);
  const touched = new Set(lines.map((line) => line.module));
  const visible = bundle.lessons.filter(
    (lesson) => touched.has(lesson.modulePosition) && (access.coveredLessons.includes(lesson.position) || access.freeLessons.includes(lesson.position) || opened.has(lesson.position)),
  );
  const keyboard = lessonsKeyboard({ ...bundle, lessons: visible }, [...touched], opened);
  const what = paymentLabel(lines);
  const tail = keyboard ? " Уроки открыты ниже." : "";
  const text =
    outcome.payment.kind === "recurring"
      ? `Списал ${formatRub(outcome.payment.amountKop)} за ${what} с сохранённой карты. Чек отправлен.${tail}`
      : `Платёж прошёл: ${formatRub(outcome.payment.amountKop)} за ${what}. Чек отправлен.${tail}`;
  await sendToClient(seller, client, text, { keyboard });
  const firstAccess = outcome.payment.kind === "first" || outcome.wasPaused;
  if (firstAccess) {
    const invited = await sendInvite(seller, client, outcome.enrollment, outcome.wasPaused ? "Доступ возвращён." : "Добро пожаловать в поток.");
    if (!invited && outcome.payment.kind === "first") {
      await sendToClient(seller, client, "Доступ к курсу отмечен у школы. Уроки приходят сюда, в личку.");
    }
  }
}

async function handleCanceled(paymentId: string): Promise<void> {
  const [replaced] = await db
    .update(payments)
    .set({ status: "canceled", nextPollAt: null, updatedAt: new Date() })
    .where(and(eq(payments.id, paymentId), eq(payments.status, "replaced")))
    .returning();
  // Заменённая ссылка истекла: клиент уже получил другую, сообщать и спасать нечего.
  if (replaced) return;
  const [payment] = await db
    .update(payments)
    .set({ status: "canceled", nextPollAt: null, updatedAt: new Date() })
    .where(and(eq(payments.id, paymentId), inArray(payments.status, ["creating", "pending", "unknown"])))
    .returning();
  if (!payment || !payment.scheduleItemId) return;
  const loaded = await loadForPayment(payment);
  if (!loaded) return;
  const { seller, bundle, client, enrollment } = loaded;
  await retireMessage(seller, client, payment.linkMessageId);
  const item = await db.query.scheduleItems.findFirst({ where: eq(scheduleItems.id, payment.scheduleItemId) });
  if (!item) return;

  if (payment.kind === "first" || payment.kind === "lessons") {
    await sendToClient(seller, client, `Оплата ${formatRub(payment.amountKop)} не прошла. Можно попробовать ещё раз той же или другой картой.`, {
      keyboard:
        payment.kind === "lessons"
          ? new InlineKeyboard().text("Мои уроки", `lessons:${bundle.course.id}`)
          : new InlineKeyboard().text(`Оплатить ${formatRub(payment.amountKop)}`, `pay_now:${item.id}`),
    });
    return;
  }

  const now = nowFor(seller);
  const attempts = item.attempts + 1;
  const retryHours = bundle.pace.rescue.retry_hours;
  const nextRetry = attempts <= retryHours.length ? new Date(now.getTime() + retryHours[attempts - 1]! * 3600_000) : null;
  const lastRetryMs = (retryHours[retryHours.length - 1] ?? 0) * 3600_000;
  const rescueUntil = item.rescueUntil ?? new Date(now.getTime() + Math.max(bundle.pace.rescue.rescue_days * 86_400_000, lastRetryMs + 12 * 3600_000));
  await db.update(scheduleItems).set({ status: "failed", attempts, nextRetryAt: nextRetry, rescueUntil }).where(eq(scheduleItems.id, item.id));
  await db.update(enrollments).set({ status: "attention", updatedAt: new Date() }).where(and(eq(enrollments.id, enrollment.id), inArray(enrollments.status, ["active", "awaiting_first_payment"])));
  const [rescue] = await db.insert(rescueCases).values({ enrollmentId: enrollment.id, scheduleItemId: item.id, amountKop: payment.amountKop }).onConflictDoNothing().returning();
  await db.insert(events).values({
    sellerId: seller.id,
    courseId: bundle.course.id,
    enrollmentId: enrollment.id,
    type: "charge_failed",
    data: { seq: item.seq, modules: item.modulePositions, attempt: attempts, amountKop: payment.amountKop },
    virtualAt: now,
  });
  if (rescue) {
    const { proactiveTurn } = await import("../agent/loop.js");
    await proactiveTurn({
      seller,
      client,
      courseId: bundle.course.id,
      event: `Банк отклонил списание ${formatRub(payment.amountKop)} за ${moduleLabel(item.modulePositions)} (платёж ${item.seq} графика). Напиши клиенту первым: спокойно сообщи об отказе, без обвинений, и предложи перенести дату внутри правил курса, оплатить сейчас по ссылке или сменить карту. Даты проверяй через validate_plan.`,
      fallback: `Списание ${formatRub(payment.amountKop)} за ${moduleLabel(item.modulePositions)} не прошло. Платёж можно перенести: назовите удобную дату, я проверю её по правилам курса. Или оплатите сейчас кнопкой.`,
      keyboard: new InlineKeyboard().text(`Оплатить ${formatRub(payment.amountKop)} сейчас`, `pay_now:${item.id}`),
      refStepId: payment.stepId,
    });
  }
}

export async function fetchReceipts(seller: SellerRow, payment: PaymentRow, ykId: string): Promise<void> {
  const connection = mcpFor(seller);
  if (!connection || !seller.mcpCapabilities?.receipts) return;
  const result = await connection.callTool("get_receipts", { payment_id: ykId });
  const items = Array.isArray(result.data?.items) ? (result.data!.items as Record<string, unknown>[]) : [];
  for (const receipt of items) {
    if (typeof receipt.id !== "string") continue;
    await db
      .insert(receipts)
      .values({ paymentId: payment.id, ykReceiptId: receipt.id, type: "payment", status: String(receipt.status ?? "pending"), data: receipt })
      .onConflictDoUpdate({ target: receipts.ykReceiptId, set: { status: String(receipt.status ?? "pending"), data: receipt } });
  }
}

/** Опрос статуса и сверка потерянных ответов. Вызывает worker. */
export async function pollPayment(payment: PaymentRow): Promise<void> {
  const seller = await getSeller(payment.sellerId);
  const connection = seller ? mcpFor(seller) : null;
  if (!seller || !connection) return;
  if (payment.status === "unknown" || (payment.status === "creating" && !payment.ykId)) {
    const found = await findPaymentByKey(connection, payment.ourKey, payment.amountKop, payment.createdAt);
    if (found === "error") {
      await db.update(payments).set({ nextPollAt: new Date(Date.now() + 30_000) }).where(eq(payments.id, payment.id));
      return;
    }
    if (!found) {
      const age = Date.now() - payment.createdAt.getTime();
      if (age > 90_000) await db.update(payments).set({ status: "failed", nextPollAt: null, updatedAt: new Date() }).where(eq(payments.id, payment.id));
      else await db.update(payments).set({ nextPollAt: new Date(Date.now() + 30_000) }).where(eq(payments.id, payment.id));
      return;
    }
    await db.update(payments).set({ ykId: found.id, confirmationUrl: found.confirmationUrl, status: "pending" }).where(eq(payments.id, payment.id));
    return applyPaymentStatus(payment.id, found);
  }
  if (!payment.ykId) return;
  const result = await connection.callTool("get_payment", { id: payment.ykId });
  const parsed = parsePayment(result.data);
  const age = Date.now() - payment.createdAt.getTime();
  const next = age < 5 * 60_000 ? 15_000 : 60_000;
  if (!parsed) {
    await db.update(payments).set({ nextPollAt: new Date(Date.now() + next) }).where(eq(payments.id, payment.id));
    return;
  }
  if (parsed.status === "pending" || parsed.status === "waiting_for_capture") {
    const expired = payment.pollUntil && payment.pollUntil.getTime() < Date.now();
    await db.update(payments).set({ nextPollAt: expired ? null : new Date(Date.now() + next) }).where(eq(payments.id, payment.id));
    return;
  }
  await applyPaymentStatus(payment.id, parsed);
}
