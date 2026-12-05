import { and, eq, inArray, max, sql } from "drizzle-orm";
import { approvals, enrollments, events, plans, rescueCases, scheduleItems } from "@flexcourse/db";
import { validatePlan, type DraftItem, type ValidatePlanResult } from "@flexcourse/shared";
import { db } from "../db.js";
import { accessOf, currentPlan, priceModules, type CourseBundle, type EnrollmentRow, type PlanRow } from "./context.js";

const UNPAID_ITEM = ["scheduled", "notified", "failed", "rescue", "unpaid"];

export async function lastPaidDate(enrollmentId: string): Promise<{ first: string | null; last: string | null }> {
  const rows = await db
    .select({ due: scheduleItems.dueDate })
    .from(scheduleItems)
    .where(and(eq(scheduleItems.enrollmentId, enrollmentId), eq(scheduleItems.status, "paid")))
    .orderBy(scheduleItems.dueDate);
  return { first: rows[0]?.due ?? null, last: rows[rows.length - 1]?.due ?? null };
}

export async function createDraft(input: {
  enrollment: EnrollmentRow;
  bundle: CourseBundle;
  items: DraftItem[];
  today: string;
  stepId: string;
  reason?: string;
}): Promise<{ draft: PlanRow; result: ValidatePlanResult }> {
  const access = await accessOf(input.enrollment, input.bundle);
  const current = await currentPlan(input.enrollment);
  const kind: "initial" | "revision" = current?.plan.status === "active" ? "revision" : "initial";
  const paidDates = input.enrollment.status === "refunded" ? { first: null, last: null } : await lastPaidDate(input.enrollment.id);
  const previousPlan = current?.items.filter((item) => UNPAID_ITEM.includes(item.status)).map((item) => ({ dueDate: item.dueDate, modules: item.modulePositions }));
  const partial = access.currentModule !== null ? (access.coveredKop[access.currentModule] ?? 0) : 0;
  const result = validatePlan({
    modules: priceModules(input.bundle),
    paidModules: [],
    creditKop: access.netKop,
    items: input.items,
    pace: input.bundle.pace,
    today: input.today,
    kind,
    firstPaymentDate: paidDates.first,
    lastPaidDate: paidDates.last,
    previousPlan,
    pausesUsed: input.enrollment.pausesUsed,
  });
  const [{ version } = { version: 0 }] = await db
    .select({ version: max(plans.version) })
    .from(plans)
    .where(eq(plans.enrollmentId, input.enrollment.id));
  const [draft] = await db
    .insert(plans)
    .values({
      enrollmentId: input.enrollment.id,
      version: (version ?? 0) + 1,
      kind,
      status: "draft",
      reason: input.reason ?? null,
      items: result.normalized,
      validation: {
        ok: result.ok,
        withinPolicy: result.withinPolicy,
        violations: result.violations,
        shiftDays: result.shiftDays,
        countsAsPause: result.countsAsPause,
        ...(partial ? { partial: { module: access.currentModule, kop: partial } } : {}),
      },
      stepId: input.stepId,
    })
    .returning();
  return { draft: draft!, result };
}

export async function getPlan(planId: string): Promise<PlanRow | undefined> {
  return db.query.plans.findFirst({ where: eq(plans.id, planId) });
}

export async function markPlan(planId: string, status: "pending_client" | "pending_owner" | "rejected"): Promise<void> {
  await db.update(plans).set({ status }).where(eq(plans.id, planId));
}

/**
 * Делает план активным: старый уходит в superseded, неоплаченные пункты старого — в carried.
 * Если запись была в возврате, клиент вернулся: оплаченные пункты прошлого периода становятся refunded,
 * их удержанный остаток уже засчитан в суммы нового графика.
 */
export async function activatePlan(planId: string): Promise<{ plan: PlanRow; enrollment: EnrollmentRow } | null> {
  return db.transaction(async (tx) => {
    const plan = await tx.query.plans.findFirst({ where: eq(plans.id, planId) });
    if (!plan || !["draft", "pending_client", "pending_owner"].includes(plan.status)) return null;
    const [enrollment] = await tx.select().from(enrollments).where(eq(enrollments.id, plan.enrollmentId)).for("update");
    if (!enrollment) return null;
    const returning = enrollment.status === "refunded";
    if (returning) {
      await tx
        .update(scheduleItems)
        .set({ status: "refunded" })
        .where(and(eq(scheduleItems.enrollmentId, enrollment.id), eq(scheduleItems.status, "paid")));
    }
    if (enrollment.currentPlanId) {
      await tx.update(plans).set({ status: "superseded" }).where(and(eq(plans.id, enrollment.currentPlanId), eq(plans.status, "active")));
      await tx
        .update(scheduleItems)
        .set({ status: "carried" })
        .where(and(eq(scheduleItems.planId, enrollment.currentPlanId), inArray(scheduleItems.status, UNPAID_ITEM)));
    }
    await tx.update(plans).set({ status: "active", activatedAt: new Date() }).where(eq(plans.id, plan.id));
    if (plan.items.length) {
      await tx.insert(scheduleItems).values(
        plan.items.map((item) => ({
          planId: plan.id,
          enrollmentId: enrollment.id,
          seq: item.seq,
          modulePositions: item.modules,
          amountKop: item.amountKop,
          dueDate: item.dueDate,
        })),
      );
    }
    const validation = plan.validation as { countsAsPause?: boolean };
    const nextStatus = plan.kind === "initial" ? "awaiting_first_payment" : enrollment.status === "attention" ? "active" : enrollment.status;
    const [updated] = await tx
      .update(enrollments)
      .set({
        currentPlanId: plan.id,
        status: nextStatus,
        pausesUsed: returning ? 0 : validation.countsAsPause ? sql`${enrollments.pausesUsed} + 1` : enrollments.pausesUsed,
        updatedAt: new Date(),
      })
      .where(eq(enrollments.id, enrollment.id))
      .returning();
    if (plan.kind === "revision") {
      await tx
        .update(rescueCases)
        .set({ status: "rescheduled" })
        .where(and(eq(rescueCases.enrollmentId, enrollment.id), eq(rescueCases.status, "open")));
    }
    await tx.insert(events).values({
      sellerId: enrollment.sellerId,
      courseId: enrollment.courseId,
      enrollmentId: enrollment.id,
      type: plan.kind === "initial" ? "plan_activated" : "plan_revision_activated",
      data: { planId: plan.id, version: plan.version, ...(returning ? { returnedAfterRefund: true } : {}) },
    });
    return { plan: { ...plan, status: "active" }, enrollment: updated! };
  });
}

export async function requestPlanApproval(input: { draft: PlanRow; enrollment: EnrollmentRow; reason: string }): Promise<{ ok: boolean; approvalId?: string }> {
  const [row] = await db
    .insert(approvals)
    .values({
      sellerId: input.enrollment.sellerId,
      courseId: input.enrollment.courseId,
      enrollmentId: input.enrollment.id,
      kind: "plan",
      summary: input.reason.slice(0, 500),
      payload: { planId: input.draft.id },
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return { ok: false };
  await markPlan(input.draft.id, "pending_owner");
  return { ok: true, approvalId: row.id };
}
