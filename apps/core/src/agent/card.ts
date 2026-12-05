import { and, desc, eq, inArray } from "drizzle-orm";
import { approvals, lessonProgress, payments, plans, rescueCases } from "@flexcourse/db";
import { formatRub, lessonOffers, lessonsLabel, type PacePolicy } from "@flexcourse/shared";
import { db } from "../db.js";
import type { SellerRow } from "../sellers.js";
import { accessOf, aheadOffers, currentPlan, dueKop, modulesLabel, type CourseBundle, type EnrollmentRow } from "../domain/context.js";

export function paceSummary(pace: PacePolicy): string {
  return [
    `между платежами от ${pace.min_gap_days} до ${pace.max_gap_days} дн.`,
    `весь курс не дольше ${pace.max_total_span_days} дн. от первого платежа`,
    `первый платёж не позже чем через ${pace.first_payment_max_delay_days} дн.`,
    pace.allow_merge_modules ? `в одном платеже до ${pace.max_modules_per_payment} модулей` : "в одном платеже один модуль",
    `переносов без владельца: ${pace.pause.max_pauses_per_enrollment} (первый до ${pace.pause.max_pause_days} дн., следующий до ${pace.pause.second_pause_max_days} дн.)`,
    `при отказе карты повтор через ${pace.rescue.retry_hours.join(" и ")} ч, затем ${pace.rescue.rescue_days} дн. на договорённость, потом пауза доступа`,
  ].join("; ");
}

const ITEM_STATUS: Record<string, string> = {
  scheduled: "запланирован",
  notified: "предупредили",
  charging: "идёт оплата",
  paid: "оплачен",
  failed: "банк отклонил",
  rescue: "ждём договорённости",
  unpaid: "не оплачен, доступ на паузе",
  carried: "перенесён",
  cancelled: "отменён",
  refunded: "возвращён, удержанное засчитано",
};

const UNPAID = ["scheduled", "notified", "failed", "rescue", "unpaid", "charging"];

export async function stateCard(seller: SellerRow, bundle: CourseBundle, enrollment: EnrollmentRow, today: string): Promise<Record<string, unknown>> {
  const [plan, access, lastPayment, pending, rescue, opened, pendingPlan] = await Promise.all([
    currentPlan(enrollment),
    accessOf(enrollment, bundle),
    db.query.payments.findFirst({ where: eq(payments.enrollmentId, enrollment.id), orderBy: [desc(payments.createdAt)] }),
    db.query.approvals.findFirst({ where: and(eq(approvals.enrollmentId, enrollment.id), eq(approvals.status, "pending")) }),
    db.query.rescueCases.findFirst({ where: and(eq(rescueCases.enrollmentId, enrollment.id), inArray(rescueCases.status, ["open", "rescheduled"])) }),
    db.select().from(lessonProgress).where(eq(lessonProgress.enrollmentId, enrollment.id)),
    db.query.plans.findFirst({ where: and(eq(plans.enrollmentId, enrollment.id), eq(plans.status, "pending_client")), orderBy: [desc(plans.version)] }),
  ]);
  const active = plan?.plan.status === "active" ? plan : null;
  const next = active?.items.find((item) => UNPAID.includes(item.status));
  const current = access.currentModule;
  const covered = current !== null ? (access.coveredKop[current] ?? 0) : 0;
  const offers =
    next && enrollment.consentStepId && current !== null && next.modulePositions.includes(current)
      ? lessonOffers(access).filter((offer) => offer.amountKop < dueKop(next))
      : [];
  const ahead = active && next && enrollment.consentStepId && next.status !== "charging" ? aheadOffers(active.items, next) : [];
  const freeTitles = bundle.lessons.filter((lesson) => access.freeLessons.includes(lesson.position)).map((lesson) => `Урок ${lesson.position}. ${lesson.title}`);
  return {
    today,
    course: {
      title: bundle.course.title,
      price: formatRub(bundle.course.priceKop),
      modules: bundle.modules.map((module) => ({ position: module.position, title: module.title, price: formatRub(module.priceKop) })),
      rules: paceSummary(bundle.pace),
    },
    enrollment: {
      number: enrollment.number,
      status: enrollment.status,
      charge_mode: enrollment.chargeMode === "auto" ? "автосписание с сохранённой карты" : "ссылка на каждый платёж",
      paid: formatRub(access.netKop),
      ...(enrollment.refundedKop ? { refunded: formatRub(enrollment.refundedKop) } : {}),
      paid_modules: access.paidModules,
      ...(covered ? { current_part: `За модуль ${current} внесено ${formatRub(covered)}, осталось ${formatRub(access.currentRemainingKop)}. Суммы графика это учитывают.` } : {}),
      ...(enrollment.status === "refunded"
        ? { if_client_returns: "Деньги возвращены. Если клиент хочет продолжить, вызови default_plan: код составит график на неоплаченное и сам зачтёт уже внесённое." }
        : {}),
      consent_given: Boolean(enrollment.consentStepId),
      pauses_used: enrollment.pausesUsed,
      access: enrollment.accessPausedAt ? "на паузе до оплаты" : enrollment.accessStartedAt ? "открыт" : "ещё не открыт",
      lessons_opened: opened.length,
    },
    lessons: {
      open_by_payment: access.coveredLessons.length,
      free_available: freeTitles,
      ...(access.nextLessons[0] ? { next_lesson_price: formatRub(access.nextLessons[0].priceKop) } : {}),
      buy_now: offers.map((offer) => ({ what: lessonsLabel(offer.lessons), amount: formatRub(offer.amountKop), amount_value: (offer.amountKop / 100).toFixed(2) })),
    },
    pay_ahead: ahead.map((offer) => ({ what: `${modulesLabel(offer.modules)} целиком`, amount: formatRub(offer.amountKop), amount_value: (offer.amountKop / 100).toFixed(2) })),
    plan: plan
      ? {
          version: plan.plan.version,
          status: plan.plan.status,
          items: plan.items
            .filter((item) => item.status !== "carried")
            .map((item) => ({
              seq: item.seq,
              date: item.dueDate,
              modules: item.modulePositions,
              amount: formatRub(dueKop(item)),
              ...(item.paidKop && item.status !== "paid" ? { already_paid: formatRub(item.paidKop) } : {}),
              status: ITEM_STATUS[item.status] ?? item.status,
            })),
          next_payment: next ? { seq: next.seq, date: next.dueDate, amount: formatRub(dueKop(next)), amount_value: (dueKop(next) / 100).toFixed(2), status: ITEM_STATUS[next.status] } : null,
        }
      : null,
    plan_waiting_client_button: pendingPlan ? { draft_id: pendingPlan.id, version: pendingPlan.version } : null,
    last_payment: lastPayment ? { id: lastPayment.ykId, status: lastPayment.status, amount: formatRub(lastPayment.amountKop) } : null,
    waiting_owner: pending ? { kind: pending.kind, summary: pending.summary } : null,
    rescue: rescue ? { amount: formatRub(rescue.amountKop), status: rescue.status } : null,
    seller: seller.name,
  };
}
