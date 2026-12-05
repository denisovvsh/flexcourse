import { readFileSync } from "node:fs";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { courses, enrollments, events, lessons, payments, plans, rescueCases, sellers, simRuns } from "@flexcourse/db";
import { db } from "./db.js";
import { getSeller } from "./sellers.js";
import { loadCourse } from "./domain/context.js";
import { activatePlan, createDraft } from "./domain/plans.js";
import { onPayNow } from "./bot/actions.js";
import { tick } from "./scheduler/tick.js";
import { simTick, startRun } from "./sim/irina.js";
import { llm, makeSeller, resetDb, startStubs, stopStubs } from "./test/harness.js";

const scenario = JSON.parse(readFileSync(new URL("../../../seed/demo_sim.json", import.meta.url), "utf8")) as { sim_policy: Record<string, unknown> };

beforeAll(startStubs);
afterAll(stopStubs);
beforeEach(resetDb);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => Promise<boolean>, label: string, maxMs = 25_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    await simTick();
    await tick();
    await simTick();
    if (await check()) return;
    await sleep(150);
  }
  throw new Error(`не дождались: ${label}`);
}

describe("машина времени: сценарий Ирины", () => {
  it("автосписания, отказ, перенос, повторный отказ, пауза доступа и оплата кнопкой", async () => {
    process.env.SEED_SIM_CLIENT_TG_ID = "7001";
    const { seller, course, fake } = await makeSeller();
    const { note: _note, ...simPolicy } = scenario.sim_policy;
    await db.update(sellers).set({ isDemo: true }).where(eq(sellers.id, seller.id));
    await db.update(courses).set({ isDemo: true, pacePolicy: simPolicy }).where(eq(courses.id, course.id));
    await db.insert(simRuns).values({ sellerId: seller.id, courseId: course.id, status: "fixtures", data: { pmOk: "pm_ok_card", pmDecline: "pm_bad_card" } });
    fake!.declinedMethods.add("pm_bad_card");

    const started = await startRun((await getSeller(seller.id))!, course.id, 86_400);
    expect(started.ok).toBe(true);
    const enrollmentId = async () => (await db.query.enrollments.findFirst({ where: and(eq(enrollments.courseId, course.id), eq(enrollments.isSim, true)), orderBy: [desc(enrollments.createdAt)] }))!;

    await until(async () => (await enrollmentId()).paidKop === 1_800_000, "оплачены модули 1 и 2");
    expect((await db.select().from(lessons).where(eq(lessons.courseId, course.id))).length).toBe(12);

    await until(async () => Boolean(await db.query.rescueCases.findFirst()), "отказ по модулю 3");
    const enrollment = await enrollmentId();
    const failedEvent = await db.query.events.findFirst({ where: eq(events.type, "charge_failed") });
    expect(failedEvent?.data).toMatchObject({ seq: 3 });
    const pausedSeller = (await getSeller(seller.id))!;
    expect(pausedSeller.demoClock?.paused).toBe(true);

    const bundle = (await loadCourse(course.id))!;
    const { draft, result } = await createDraft({
      enrollment,
      bundle,
      items: [{ dueDate: "2026-12-22", modules: [3] }, { dueDate: "2026-12-26", modules: [4] }],
      today: "2026-12-20",
      stepId: "00000000-0000-0000-0000-000000000042",
    });
    expect(result.withinPolicy).toBe(true);
    await activatePlan(draft.id);
    await until(async () => (await enrollmentId()).paidKop === 2_700_000, "модуль 3 оплачен после переноса");
    const rescued = (await db.query.rescueCases.findFirst())!;
    expect(rescued.savedVia).toBe("conversation");

    await until(async () => (await enrollmentId()).status === "paused", "пауза доступа после второго отказа", 30_000);
    const declined = await db.select().from(payments).where(and(eq(payments.enrollmentId, enrollment.id), eq(payments.status, "canceled")));
    expect(declined.length).toBe(3);

    await until(async () => (await db.select().from(simRuns).where(eq(simRuns.status, "running"))).some((run) => ((run.data as { done: string[] }).done ?? []).includes("swap_ok_after_pause")), "карта обновлена после паузы", 10_000);
    await sleep(3500);
    await simTick();
    llm.queue.push({ tool_calls: [{ name: "create_payment", args: { amount: { value: "9000.00", currency: "RUB" } } }] }, { content: "Оплатил." });
    const client = (await db.query.clients.findFirst({ where: (table, { eq: equal }) => equal(table.tgUserId, 7001) }))!;
    await onPayNow((await getSeller(seller.id))!, client, course.id);
    const final = await enrollmentId();
    expect(final.paidKop).toBe(3_600_000);
    expect(final.status).toBe("active");
    expect(final.accessPausedAt).toBeNull();
    const saved = await db.select().from(rescueCases).where(eq(rescueCases.status, "resolved"));
    expect(saved.map((row) => row.savedVia).sort()).toEqual(["button", "conversation"]);
    expect(saved.reduce((sum, row) => sum + row.savedKop, 0)).toBe(1_800_000);
    expect((await db.select().from(plans).where(eq(plans.enrollmentId, enrollment.id))).filter((plan) => plan.status !== "draft").length).toBe(2);
  }, 90_000);
});
