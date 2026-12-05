import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { enrollments, plans, rescueCases, scheduleItems, sellers } from "@flexcourse/db";
import { chargeMoment, setClock } from "./clock.js";
import { db } from "./db.js";
import { buildServer } from "./http/server.js";
import { pollPayment } from "./domain/payments.js";
import { gateCreatePayment, type TurnContext } from "./agent/gate.js";
import { loadCourse } from "./domain/context.js";
import { tick } from "./scheduler/tick.js";
import { callback, contact, lastSent, llm, makeSeller, privateText, resetDb, startStubs, stopStubs } from "./test/harness.js";

let app: FastifyInstance;
const IRINA = 6001;

beforeAll(async () => {
  await startStubs();
  app = await buildServer();
});
afterAll(async () => {
  await app.close();
  await stopStubs();
});
beforeEach(resetDb);

const hook = (sellerId: string, update: unknown) =>
  app.inject({ method: "POST", url: `/tg/${sellerId}`, headers: { "x-telegram-bot-api-secret-token": "hook-secret" }, payload: update as object });

async function setVirtual(sellerId: string, at: Date) {
  await db.update(sellers).set({ isDemo: true, demoClock: setClock(at, 1, true) }).where(eq(sellers.id, sellerId));
}

async function unpause(sellerId: string, at: Date) {
  await db.update(sellers).set({ isDemo: true, demoClock: setClock(at, 1, false) }).where(eq(sellers.id, sellerId));
}

describe("планировщик и спасение платежа", () => {
  it("предупреждение, автосписание, отказ, модель пишет первой, перенос в правилах и «спасено разговором»", async () => {
    const fixture = await makeSeller();
    const { seller, course, fake } = fixture;
    await hook(seller.id, privateText(IRINA, "/start"));
    await hook(seller.id, contact(IRINA, "+79000000000"));
    const client = (await db.query.clients.findFirst())!;
    const bundle = (await loadCourse(course.id))!;
    const start = "2026-12-14";
    const day = (n: number) => new Date(Date.parse(`${start}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const started = (await db.query.enrollments.findFirst({ where: eq(enrollments.clientId, client.id) }))!;
    await db.delete(plans).where(eq(plans.enrollmentId, started.id));
    const [enrollment] = await db
      .update(enrollments)
      .set({ chargeMode: "auto", consentStepId: "00000000-0000-0000-0000-000000000009", status: "awaiting_first_payment" })
      .where(eq(enrollments.id, started.id))
      .returning();
    const items = [0, 7, 14, 21].map((offset, index) => ({ seq: index + 1, modules: [index + 1], dueDate: day(offset), amountKop: 900_000 }));
    const [plan] = await db.insert(plans).values({ enrollmentId: enrollment!.id, version: 1, status: "active", items, validation: { ok: true, withinPolicy: true } }).returning();
    await db.insert(scheduleItems).values(items.map((item) => ({ planId: plan!.id, enrollmentId: enrollment!.id, seq: item.seq, modulePositions: item.modules, amountKop: item.amountKop, dueDate: item.dueDate })));
    await db.update(enrollments).set({ currentPlanId: plan!.id }).where(eq(enrollments.id, enrollment!.id));
    await setVirtual(seller.id, new Date(`${start}T03:00:00Z`));
    const freshSeller = (await db.query.sellers.findFirst({ where: eq(sellers.id, seller.id) }))!;
    const ctx: TurnContext = {
      seller: freshSeller,
      bundle,
      client,
      enrollment: (await db.query.enrollments.findFirst({ where: eq(enrollments.id, enrollment!.id) }))!,
      today: start,
      now: new Date(`${start}T03:00:00Z`),
      ui: { extra: [], requestContact: false, handoff: false },
    };
    await gateCreatePayment(ctx, { amount: { value: "9000.00", currency: "RUB" } }, "model");
    const first = (await db.query.payments.findFirst())!;
    fake!.pay(first.ykId!, "succeeded");
    await pollPayment(first);

    const tz = "Asia/Novosibirsk";
    const charge2 = chargeMoment(day(7), tz, 10);
    await unpause(seller.id, new Date(charge2.getTime() - 20 * 3600_000));
    await tick();
    expect(lastSent()?.payload.text).toMatch(/Напоминаю/);
    await unpause(seller.id, new Date(charge2.getTime() + 60_000));
    await tick();
    const afterSecond = (await db.query.enrollments.findFirst({ where: eq(enrollments.id, enrollment!.id) }))!;
    expect(afterSecond.paidKop).toBe(1_800_000);

    fake!.declinedMethods.add(afterSecond.paymentMethodId!);
    const charge3 = chargeMoment(day(14), tz, 10);
    await unpause(seller.id, new Date(charge3.getTime() - 20 * 3600_000));
    await tick();
    const llmBefore = llm.requests.length;
    await unpause(seller.id, new Date(charge3.getTime() + 60_000));
    await tick();
    const failed = await db.query.scheduleItems.findFirst({ where: and(eq(scheduleItems.enrollmentId, enrollment!.id), eq(scheduleItems.status, "failed")) });
    expect(failed?.seq).toBe(3);
    expect(await db.select().from(rescueCases)).toHaveLength(1);
    expect(llm.requests.length).toBeGreaterThan(llmBefore);
    expect(JSON.stringify(llm.requests[llm.requests.length - 1])).toContain("Банк отклонил");
    expect(JSON.stringify(lastSent()?.payload.reply_markup ?? {})).toContain("pay_now");

    llm.queue.push({ tool_calls: [{ name: "validate_plan", args: { items: [{ due_date: day(16), modules: [3] }, { due_date: day(24), modules: [4] }] } }] });
    llm.queue.push({ content: "__wait__" });
    await hook(seller.id, privateText(IRINA, "Карту заблокировали, давайте модуль 3 через два дня"));
    const draft = await db.query.plans.findFirst({ where: and(eq(plans.enrollmentId, enrollment!.id), eq(plans.status, "draft")) });
    expect((draft!.validation as { withinPolicy: boolean }).withinPolicy).toBe(true);
    llm.queue.push({ tool_calls: [{ name: "propose_plan", args: { draft_id: draft!.id } }] }, { content: "Перенос укладывается в правила. Принять новый график?" });
    await hook(seller.id, privateText(IRINA, "Да"));
    expect(JSON.stringify(lastSent()?.payload.reply_markup ?? {})).toContain(`accept_plan:${draft!.id}`);
    await hook(seller.id, callback(IRINA, `accept_plan:${draft!.id}`));
    const v2 = (await db.query.enrollments.findFirst({ where: eq(enrollments.id, enrollment!.id) }))!;
    expect(v2.currentPlanId).toBe(draft!.id);
    expect(v2.pausesUsed).toBe(1);

    fake!.declinedMethods.clear();
    const charge3b = chargeMoment(day(16), tz, 10);
    await unpause(seller.id, new Date(charge3b.getTime() - 20 * 3600_000));
    await tick();
    await unpause(seller.id, new Date(charge3b.getTime() + 60_000));
    await tick();
    const rescue = (await db.query.rescueCases.findFirst())!;
    expect(rescue.status).toBe("resolved");
    expect(rescue.savedVia).toBe("conversation");
    expect(rescue.savedKop).toBe(900_000);
  });
});
