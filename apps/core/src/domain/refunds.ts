import { and, eq, inArray, sql } from "drizzle-orm";
import { approvals, clients, enrollments, events, payments, plans, receipts, refunds, scheduleItems } from "@flexcourse/db";
import { formatRub, kopToValue, reviewRefund } from "@flexcourse/shared";
import { nowFor, localDate } from "../clock.js";
import { db } from "../db.js";
import { buildReceipt } from "../mcp/payments.js";
import { logStep, newStepId } from "../mcplog.js";
import { getSeller, mcpFor } from "../sellers.js";
import { sendToClient } from "../bot/send.js";
import { computeQuote, type TurnContext } from "../agent/gate.js";
import { pauseAccess } from "./access.js";
import { loadCourse, timezoneOf } from "./context.js";
import { activatePlan } from "./plans.js";
import { clientPhone, logContext } from "./payments.js";
import { formatDay } from "../clock.js";

type Decision = { ok: true; summary: string } | { ok: false; code: string; message: string };

async function loadApproval(approvalId: string, accountId: string) {
  const approval = await db.query.approvals.findFirst({ where: eq(approvals.id, approvalId) });
  if (!approval) return null;
  const seller = await getSeller(approval.sellerId);
  if (!seller || seller.accountId !== accountId) return null;
  const enrollment = await db.query.enrollments.findFirst({ where: eq(enrollments.id, approval.enrollmentId) });
  const bundle = enrollment ? await loadCourse(enrollment.courseId) : null;
  const client = enrollment ? await db.query.clients.findFirst({ where: eq(clients.id, enrollment.clientId) }) : undefined;
  if (!enrollment || !bundle || !client) return null;
  return { approval, seller, enrollment, bundle, client };
}

async function claim(approvalId: string, status: "approved" | "rejected") {
  const [row] = await db
    .update(approvals)
    .set({ status, decidedAt: new Date() })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, "pending")))
    .returning();
  return row;
}

export async function approve(approvalId: string, accountId: string): Promise<Decision | null> {
  const loaded = await loadApproval(approvalId, accountId);
  if (!loaded) return null;
  if (loaded.approval.status !== "pending") return { ok: false, code: "ALREADY_DECIDED", message: "Заявка уже решена" };
  if (loaded.approval.kind === "plan") return approvePlan(loaded);
  return approveRefund(loaded);
}

async function approvePlan(loaded: NonNullable<Awaited<ReturnType<typeof loadApproval>>>): Promise<Decision> {
  if (!(await claim(loaded.approval.id, "approved"))) return { ok: false, code: "ALREADY_DECIDED", message: "Заявка уже решена" };
  const planId = String(loaded.approval.payload.planId ?? "");
  const activated = await activatePlan(planId);
  if (!activated) return { ok: false, code: "PLAN_GONE", message: "График уже неактуален" };
  const lines = activated.plan.items.map((item) => `${formatDay(item.dueDate)}: ${formatRub(item.amountKop)}`);
  await sendToClient(loaded.seller, loaded.client, `Владелец согласовал новый график:\n${lines.join("\n")}\nСуммы те же.`);
  return { ok: true, summary: "график активирован" };
}

async function approveRefund(loaded: NonNullable<Awaited<ReturnType<typeof loadApproval>>>): Promise<Decision> {
  const { approval, seller, enrollment, bundle, client } = loaded;
  const connection = mcpFor(seller);
  if (!connection) return { ok: false, code: "NO_MCP", message: "Магазин продавца не подключён" };
  const timezone = await timezoneOf(seller);
  const now = nowFor(seller);
  const ctx: TurnContext = { seller, bundle, client, enrollment, now, today: localDate(now, timezone), ui: { extra: [], requestContact: false, handoff: false } };
  const quote = await computeQuote(ctx);
  const check = reviewRefund({ amountKop: approval.amountKop ?? 0, quoteKop: quote.refundKop, ownerApproved: true });
  const stepId = newStepId();
  const refStepId = typeof approval.payload.stepId === "string" ? approval.payload.stepId : null;
  const log = logContext({ seller, bundle, client, enrollment, stepId, refStepId });
  if (!check.allow) {
    await logStep(log, { phase: "code_decision", actor: "owner", tool: "create_refund", status: "rejected", summary: `кнопка владельца, но ${check.reason}: расчёт изменился (${formatRub(quote.refundKop)})` });
    return { ok: false, code: check.code, message: `Расчёт изменился: сейчас к возврату ${formatRub(quote.refundKop)}. Попросите клиента запросить возврат заново.` };
  }
  if (!(await claim(approval.id, "approved"))) return { ok: false, code: "ALREADY_DECIDED", message: "Заявка уже решена" };
  await logStep(log, { phase: "code_decision", actor: "owner", tool: "create_refund", status: "allowed", summary: `кнопка владельца; сумма ${formatRub(quote.refundKop)} равна расчёту; частей ${quote.parts.length}` });

  const phone = clientPhone(client);
  let total = 0;
  for (const part of quote.parts) {
    const payment = await db.query.payments.findFirst({ where: eq(payments.id, part.paymentId) });
    if (!payment?.ykId) continue;
    const [refund] = await db
      .insert(refunds)
      .values({ enrollmentId: enrollment.id, approvalId: approval.id, paymentId: payment.id, amountKop: part.amountKop, stepId })
      .onConflictDoNothing()
      .returning();
    if (!refund) continue;
    const args: Record<string, unknown> = {
      payment_id: payment.ykId,
      amount: { value: kopToValue(part.amountKop), currency: "RUB" },
      description: `Возврат по записи №${enrollment.number}, курс «${bundle.course.title}»`.slice(0, 250),
    };
    if (seller.mcpCapabilities?.receipt && phone) {
      args.receipt = buildReceipt({
        phone,
        taxSystemCode: seller.taxSystemCode,
        vatCode: bundle.course.vatCode,
        paymentSubject: bundle.course.paymentSubject,
        paymentMode: bundle.course.paymentMode,
        items: [{ description: `Возврат за неоткрытую часть: ${bundle.course.receiptItemName || bundle.course.title}`, amountKop: part.amountKop }],
      });
    }
    const result = await connection.callTool("create_refund", args);
    const status = result.timeout ? "unknown" : result.ok ? String(result.data?.status ?? "pending") : "failed";
    await db
      .update(refunds)
      .set({ status: ["succeeded", "pending", "canceled", "unknown", "failed"].includes(status) ? status : "pending", ykId: typeof result.data?.id === "string" ? result.data.id : null })
      .where(eq(refunds.id, refund.id));
    await logStep(log, {
      phase: "mcp_response",
      actor: "owner",
      tool: "create_refund",
      args: { payment_id: payment.ykId, amount: args.amount },
      status,
      summary: result.ok ? `возврат ${formatRub(part.amountKop)}: ${status}` : (result.error ?? "ошибка").slice(0, 200),
      durationMs: result.durationMs,
    });
    if (result.ok && status !== "canceled") {
      total += part.amountKop;
      const refundYkId = typeof result.data?.id === "string" ? result.data.id : null;
      if (refundYkId && seller.mcpCapabilities?.receipts) {
        const receiptResult = await connection.callTool("get_receipts", { refund_id: refundYkId });
        const items = Array.isArray(receiptResult.data?.items) ? (receiptResult.data!.items as Record<string, unknown>[]) : [];
        for (const item of items) {
          if (typeof item.id !== "string") continue;
          await db.insert(receipts).values({ refundId: refund.id, ykReceiptId: item.id, type: "refund", status: String(item.status ?? "pending"), data: item }).onConflictDoNothing();
        }
      }
    }
  }
  if (total === 0) return { ok: false, code: "MCP_ERROR", message: "ЮKassa не приняла возврат, подробности в журнале" };

  await db.transaction(async (tx) => {
    await tx
      .update(enrollments)
      .set({ refundedKop: sql`${enrollments.refundedKop} + ${total}`, status: "refunded", updatedAt: new Date() })
      .where(eq(enrollments.id, enrollment.id));
    if (enrollment.currentPlanId) {
      await tx
        .update(scheduleItems)
        .set({ status: "cancelled" })
        .where(and(eq(scheduleItems.planId, enrollment.currentPlanId), inArray(scheduleItems.status, ["scheduled", "notified", "failed", "rescue", "unpaid"])));
      await tx.update(plans).set({ status: "completed" }).where(eq(plans.id, enrollment.currentPlanId));
    }
    await tx.insert(events).values({ sellerId: seller.id, courseId: bundle.course.id, enrollmentId: enrollment.id, type: "refund_succeeded", data: { amountKop: total, parts: quote.parts.length } });
  });
  await pauseAccess(seller, client, enrollment, "refund");
  await sendToClient(seller, client, `Возврат ${formatRub(total)} оформлен, чеки отправлены. Открытые уроки остаются у вас. Спасибо, что были с нами.`);
  return { ok: true, summary: `возврат ${formatRub(total)}` };
}

export async function reject(approvalId: string, accountId: string): Promise<Decision | null> {
  const loaded = await loadApproval(approvalId, accountId);
  if (!loaded) return null;
  if (!(await claim(approvalId, "rejected"))) return { ok: false, code: "ALREADY_DECIDED", message: "Заявка уже решена" };
  if (loaded.approval.kind === "plan") {
    await db.update(plans).set({ status: "rejected" }).where(eq(plans.id, String(loaded.approval.payload.planId ?? "")));
    await sendToClient(loaded.seller, loaded.client, "Владелец не согласовал такой перенос. Можно подобрать даты внутри правил курса: напишите, как вам удобно.");
  } else {
    await db
      .update(enrollments)
      .set({ status: loaded.enrollment.paidKop > 0 ? "active" : "awaiting_first_payment", updatedAt: new Date() })
      .where(and(eq(enrollments.id, loaded.enrollment.id), eq(enrollments.status, "refund_pending")));
    await sendToClient(loaded.seller, loaded.client, "Владелец пока не одобрил возврат и свяжется с вами здесь.");
  }
  return { ok: true, summary: "отклонено" };
}
