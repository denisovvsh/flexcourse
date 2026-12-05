import { readFileSync } from "node:fs";
import { and, asc, eq, gt, inArray, max } from "drizzle-orm";
import { clients, conversations, enrollments, events, plans, sellers, simRuns } from "@flexcourse/db";
import { formatRub } from "@flexcourse/shared";
import { InlineKeyboard, sendToClient } from "../bot/send.js";
import { pauseClock, resumeClock, setClock, virtualNow } from "../clock.js";
import { config } from "../config.js";
import { encrypt } from "../crypto.js";
import { db } from "../db.js";
import { buildReceipt, parsePayment } from "../mcp/payments.js";
import { logStep, newStepId } from "../mcplog.js";
import { getSeller, mcpFor, type SellerRow } from "../sellers.js";
import { markLessonOpened } from "../domain/access.js";
import { conversationOf, ensureEnrollment, loadCourse, setConversationState, type ClientRow } from "../domain/context.js";
import { activatePlan, createDraft } from "../domain/plans.js";
import { executePayment, rememberLinkMessage } from "../domain/payments.js";
import { nextPayableItem } from "../agent/gate.js";

type Step = {
  key: string;
  at?: string;
  on?: string;
  do: "start_first_charge" | "open_lessons" | "swap_card" | "wait_for";
  to?: "pm_ok" | "pm_decline";
  lessons?: number[];
  until?: string;
  timeout_real_sec?: number;
  delay_real_sec?: number;
  notify_client?: boolean;
  client_text?: string;
  label: string;
};

type Scenario = {
  clock: { start_virtual: string; default_speed: number };
  plan_v1: { due: string; modules: number[] }[];
  steps: Step[];
  expected: Record<string, unknown>;
};

export type Fixtures = {
  pmOk?: string;
  pmDecline?: string;
  pending?: { kind: "pm_ok" | "pm_decline"; paymentId: string; url: string | null }[];
};

export type RunData = {
  enrollmentId?: string;
  clientId?: string;
  done: string[];
  lastEventId: number;
  waiting?: { key: string; until: string; deadline: number } | null;
  delayed?: { key: string; at: number }[];
  feed: { at: string; virtual: string; text: string }[];
  fixtures?: Fixtures;
};

const scenario = JSON.parse(readFileSync(new URL("../../../../seed/demo_sim.json", import.meta.url), "utf8")) as Scenario;
export const SIM_COURSE_CODE = "PY-SIM";
export const SIM_EXPECTED = scenario.expected;
export const SIM_STEPS = scenario.steps.map((step) => ({ key: step.key, label: step.label, at: step.at ?? null, on: step.on ?? null }));
const DEMO_PHONE = "79000000000";

function feed(data: RunData, seller: SellerRow, text: string): void {
  const virtual = seller.demoClock ? virtualNow(seller.demoClock).toISOString() : new Date().toISOString();
  data.feed.push({ at: new Date().toISOString(), virtual, text });
  if (data.feed.length > 200) data.feed.shift();
}

async function saveRun(runId: string, patch: Partial<typeof simRuns.$inferInsert>): Promise<void> {
  await db.update(simRuns).set({ ...patch, updatedAt: new Date() }).where(eq(simRuns.id, runId));
}

async function setSellerClock(sellerId: string, clock: SellerRow["demoClock"]): Promise<void> {
  await db.update(sellers).set({ demoClock: clock, updatedAt: new Date() }).where(eq(sellers.id, sellerId));
}

export async function fixturesOf(sellerId: string): Promise<{ id: string; data: Fixtures } | null> {
  const row = await db.query.simRuns.findFirst({ where: and(eq(simRuns.sellerId, sellerId), eq(simRuns.status, "fixtures")) });
  return row ? { id: row.id, data: row.data as Fixtures } : null;
}

/** Подготовка двух сохранённых карт настоящими платежами по 100 ₽ в тестовом магазине. */
export async function prepareFixtures(seller: SellerRow, courseId: string): Promise<Fixtures> {
  const connection = mcpFor(seller);
  if (!connection) throw new Error("у продавца не подключён магазин");
  const existing = await fixturesOf(seller.id);
  const data: Fixtures = existing?.data ?? {};
  data.pending = [];
  for (const kind of ["pm_ok", "pm_decline"] as const) {
    const stepId = newStepId();
    const args: Record<string, unknown> = {
      amount: { value: "100.00", currency: "RUB" },
      description: `Flexcourse демо: подготовка карты ${kind === "pm_ok" ? "*4444" : "*4642"}`,
      save_payment_method: "required",
      ...(seller.mcpCapabilities?.receipt
        ? { receipt: buildReceipt({ phone: DEMO_PHONE, taxSystemCode: seller.taxSystemCode, vatCode: 1, paymentSubject: "service", paymentMode: "full_payment", items: [{ description: "Подготовка демо-стенда Flexcourse", amountKop: 10_000 }] }) }
        : {}),
    };
    const result = await connection.callTool("create_payment", args);
    const parsed = parsePayment(result.data);
    await logStep({ sellerId: seller.id, courseId, stepId, via: connection.via }, { phase: "mcp_response", actor: "code", tool: "create_payment", status: parsed?.status ?? "error", summary: `подготовка демо-карты ${kind}: ${parsed ? "ссылка создана" : result.error ?? "ошибка"}` });
    if (parsed) data.pending.push({ kind, paymentId: parsed.id, url: parsed.confirmationUrl });
  }
  if (existing) await saveRun(existing.id, { data });
  else await db.insert(simRuns).values({ sellerId: seller.id, courseId, status: "fixtures", data });
  return data;
}

export async function refreshFixtures(seller: SellerRow): Promise<Fixtures | null> {
  const row = await fixturesOf(seller.id);
  if (!row || !row.data.pending?.length) return row?.data ?? null;
  const connection = mcpFor(seller);
  if (!connection) return row.data;
  const data = row.data;
  for (const pending of [...(data.pending ?? [])]) {
    const result = await connection.callTool("get_payment", { id: pending.paymentId });
    const parsed = parsePayment(result.data);
    if (parsed?.status === "succeeded" && parsed.paymentMethodId) {
      if (pending.kind === "pm_ok") data.pmOk = parsed.paymentMethodId;
      else data.pmDecline = parsed.paymentMethodId;
      data.pending = data.pending!.filter((item) => item.paymentId !== pending.paymentId);
    }
  }
  await saveRun(row.id, { data });
  return data;
}

async function demoClient(seller: SellerRow): Promise<ClientRow | null> {
  const tgId = process.env.SEED_SIM_CLIENT_TG_ID ? Number(process.env.SEED_SIM_CLIENT_TG_ID) : null;
  if (!tgId) return null;
  const [row] = await db
    .insert(clients)
    .values({ sellerId: seller.id, tgUserId: tgId, firstName: "Ирина", isDemo: true })
    .onConflictDoUpdate({ target: [clients.sellerId, clients.tgUserId], set: { isDemo: true } })
    .returning();
  if (row && !row.phoneEnc) {
    await db.update(clients).set({ phoneEnc: encrypt(DEMO_PHONE, `${row.id}:phone`) }).where(eq(clients.id, row.id));
    return { ...row, phoneEnc: encrypt(DEMO_PHONE, `${row.id}:phone`) };
  }
  return row ?? null;
}

export async function startRun(seller: SellerRow, courseId: string, speed?: number): Promise<{ ok: true; runId: string } | { ok: false; reason: string }> {
  if (!config.DEMO_MODE) return { ok: false, reason: "машина времени выключена: DEMO_MODE=false" };
  if (!seller.isDemo) return { ok: false, reason: "машина времени есть только у демо-продавца" };
  const bundle = await loadCourse(courseId);
  if (!bundle || !bundle.course.isDemo) return { ok: false, reason: "сценарий запускается только на демо-курсе" };
  const client = await demoClient(seller);
  if (!client) return { ok: false, reason: "задайте SEED_SIM_CLIENT_TG_ID: Telegram id аккаунта, который играет Ирину, и напишите боту /start с него" };
  const fixtures = await refreshFixtures(seller);
  const auto = seller.chargeMode === "auto";
  if (auto && (!fixtures?.pmOk || !fixtures?.pmDecline)) return { ok: false, reason: "сначала подготовьте две карты: кнопка «Подготовить карты» и оплата двух ссылок" };

  await db
    .update(simRuns)
    .set({ status: "aborted", updatedAt: new Date() })
    .where(and(eq(simRuns.sellerId, seller.id), inArray(simRuns.status, ["running", "paused"])));
  await db
    .update(enrollments)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(enrollments.clientId, client.id), eq(enrollments.courseId, courseId), inArray(enrollments.status, ["negotiating", "awaiting_first_payment", "active", "attention", "paused", "refund_pending"])));

  const start = new Date(scenario.clock.start_virtual);
  const clock = setClock(new Date(start.getTime() - 60_000), speed ?? scenario.clock.default_speed, true);
  await setSellerClock(seller.id, clock);
  const freshSeller = (await getSeller(seller.id))!;
  await conversationOf(client);
  await setConversationState(client.id, { courseId, awaiting: null, refundQuote: null });
  await db.update(conversations).set({ handoff: false }).where(eq(conversations.clientId, client.id));
  const enrollment = await ensureEnrollment(freshSeller, client, bundle.course);
  if (auto) await db.update(enrollments).set({ chargeMode: "auto", paymentMethodId: fixtures!.pmOk }).where(eq(enrollments.id, enrollment.id));
  const stepId = newStepId();
  const { draft, result } = await createDraft({
    enrollment,
    bundle,
    items: scenario.plan_v1.map((item) => ({ dueDate: item.due.slice(0, 10), modules: item.modules })),
    today: scenario.clock.start_virtual.slice(0, 10),
    stepId,
    reason: "график v1 из сценария Ирины",
  });
  if (!result.ok) return { ok: false, reason: `график v1 не прошёл проверку: ${result.violations.map((violation) => violation.message).join("; ")}` };
  await activatePlan(draft.id);
  await db.update(enrollments).set({ consentStepId: stepId }).where(eq(enrollments.id, enrollment.id));
  const [last] = await db.select({ id: max(events.id) }).from(events).where(eq(events.sellerId, seller.id));
  const data: RunData = { enrollmentId: enrollment.id, clientId: client.id, done: [], lastEventId: last?.id ?? 0, feed: [], waiting: null, delayed: [], fixtures: fixtures ?? undefined };
  feed(data, freshSeller, `Старт сценария: график v1 (${scenario.plan_v1.map((item) => item.due.slice(5, 10)).join(", ")}), режим ${auto ? "автосписания" : "ссылки"}`);
  const [run] = await db.insert(simRuns).values({ sellerId: seller.id, courseId, status: "running", data }).returning();
  await setSellerClock(seller.id, resumeClock(clock));
  await db.insert(events).values({ sellerId: seller.id, courseId, enrollmentId: enrollment.id, type: "sim_started", data: { runId: run!.id } });
  return { ok: true, runId: run!.id };
}

async function runStep(seller: SellerRow, run: typeof simRuns.$inferSelect, data: RunData, step: Step): Promise<void> {
  const enrollment = data.enrollmentId ? await db.query.enrollments.findFirst({ where: eq(enrollments.id, data.enrollmentId) }) : undefined;
  const client = data.clientId ? await db.query.clients.findFirst({ where: eq(clients.id, data.clientId) }) : undefined;
  if (!enrollment || !client) return;
  if (step.do === "start_first_charge") {
    const bundle = (await loadCourse(run.courseId))!;
    const item = await nextPayableItem(enrollment);
    if (!item) return;
    const auto = enrollment.chargeMode === "auto" && enrollment.paymentMethodId;
    const result = await executePayment(
      { seller, bundle, client, enrollment, actor: "scheduler", stepId: newStepId(), refStepId: enrollment.consentStepId },
      item,
      auto ? "recurring" : "first",
    );
    if (result.ok && !auto && result.confirmationUrl) {
      const messageId = await sendToClient(seller, client, `Ссылка на оплату модуля 1, ${formatRub(item.amountKop)}.`, {
        keyboard: new InlineKeyboard().url(`Оплатить ${formatRub(item.amountKop)}`, result.confirmationUrl),
      });
      await rememberLinkMessage(seller, client, result.payment.id, messageId);
    }
    feed(data, seller, `${step.label}: ${result.ok ? result.status : result.reason}`);
    return;
  }
  if (step.do === "open_lessons") {
    for (const lesson of step.lessons ?? []) await markLessonOpened(enrollment.id, lesson);
    feed(data, seller, step.label);
    return;
  }
  if (step.do === "swap_card") {
    if (enrollment.chargeMode !== "auto") {
      feed(data, seller, `${step.label}: пропущено в режиме ссылки`);
      return;
    }
    const methodId = step.to === "pm_decline" ? data.fixtures?.pmDecline : data.fixtures?.pmOk;
    if (methodId) await db.update(enrollments).set({ paymentMethodId: methodId }).where(eq(enrollments.id, enrollment.id));
    feed(data, seller, `СИМУЛЯЦИЯ. ${step.label}`);
    if (step.notify_client && step.client_text) {
      const item = await nextPayableItem({ ...enrollment, paymentMethodId: methodId ?? enrollment.paymentMethodId });
      await sendToClient(seller, client, step.client_text, item ? { keyboard: new InlineKeyboard().text(`Оплатить ${formatRub(item.amountKop)} сейчас`, `pay_now:${item.id}`) } : {});
    }
    return;
  }
  if (step.do === "wait_for" && step.until) {
    data.waiting = { key: step.key, until: step.until, deadline: Date.now() + (step.timeout_real_sec ?? 90) * 1000 };
    if (seller.demoClock) await setSellerClock(seller.id, pauseClock(seller.demoClock));
    feed(data, seller, `${step.label} (часы на паузе)`);
  }
}

function matches(trigger: string, event: { type: string; data: Record<string, unknown> }): boolean {
  const [type, arg] = trigger.split(":");
  if (type !== event.type) return false;
  if (!arg) return true;
  return String(event.data.seq ?? event.data.kind ?? "") === arg;
}

/** Шаг раннера: срабатывает из worker. Те же платежи и планировщик, что и в бою, меняется только ход времени. */
export async function simTick(): Promise<void> {
  const runs = await db.select().from(simRuns).where(inArray(simRuns.status, ["running", "paused"]));
  for (const run of runs) {
    const seller = await getSeller(run.sellerId);
    if (!seller?.demoClock) continue;
    const data = run.data as RunData;
    const now = virtualNow(seller.demoClock);
    const newEvents = await db
      .select()
      .from(events)
      .where(and(eq(events.sellerId, seller.id), gt(events.id, data.lastEventId)))
      .orderBy(asc(events.id));
    for (const event of newEvents) {
      data.lastEventId = event.id;
      if (event.enrollmentId && event.enrollmentId !== data.enrollmentId) continue;
      const labels: Record<string, string> = {
        payment_succeeded: `Платёж прошёл: ${formatRub(Number(event.data.amountKop ?? 0))}`,
        payment_saved: `Спасено ${formatRub(Number(event.data.amountKop ?? 0))} (${event.data.savedVia === "conversation" ? "разговором" : event.data.savedVia === "button" ? "кнопкой клиента" : "повтором"})`,
        charge_failed: `Банк отклонил списание за платёж ${String(event.data.seq ?? "")}`,
        plan_revision_pending: "Агент предложил новый график",
        plan_revision_activated: "Новый график принят",
        access_paused: "Доступ к чату на паузе",
        approval_pending: "Заявка ждёт владельца",
        refund_succeeded: `Возврат ${formatRub(Number(event.data.amountKop ?? 0))} оформлен`,
      };
      if (labels[event.type]) feed(data, seller, labels[event.type]!);
      if (data.waiting && matches(data.waiting.until, event)) {
        data.waiting = null;
        const fresh = (await getSeller(seller.id))!;
        if (fresh.demoClock) await setSellerClock(seller.id, resumeClock(fresh.demoClock));
        feed(data, seller, "Часы снова идут");
      }
      for (const step of scenario.steps) {
        if (!step.on || data.done.includes(step.key) || !matches(step.on, event)) continue;
        data.done.push(step.key);
        if (step.delay_real_sec) (data.delayed ??= []).push({ key: step.key, at: Date.now() + step.delay_real_sec * 1000 });
        else await runStep((await getSeller(seller.id))!, run, data, step);
      }
      if (event.type === "refund_succeeded") {
        data.waiting = null;
        await setSellerClock(seller.id, pauseClock((await getSeller(seller.id))!.demoClock!));
        feed(data, seller, "Сценарий завершён");
        await saveRun(run.id, { status: "finished", data });
      }
    }
    for (const delayed of [...(data.delayed ?? [])]) {
      if (Date.now() < delayed.at) continue;
      data.delayed = data.delayed!.filter((item) => item.key !== delayed.key);
      const step = scenario.steps.find((item) => item.key === delayed.key);
      if (step) await runStep((await getSeller(seller.id))!, run, data, step);
    }
    if (data.waiting && Date.now() > data.waiting.deadline) {
      data.waiting = null;
      const fresh = (await getSeller(seller.id))!;
      if (fresh.demoClock) await setSellerClock(seller.id, resumeClock(fresh.demoClock));
      feed(data, seller, "Ожидание вышло, часы снова идут");
    }
    if (!seller.demoClock.paused) {
      for (const step of scenario.steps) {
        if (!step.at || data.done.includes(step.key) || now < new Date(step.at)) continue;
        data.done.push(step.key);
        await runStep((await getSeller(seller.id))!, run, data, step);
      }
    }
    const current = await db.query.simRuns.findFirst({ where: eq(simRuns.id, run.id) });
    if (current && ["running", "paused"].includes(current.status)) await saveRun(run.id, { data });
  }
}

export async function controlClock(seller: SellerRow, action: "pause" | "resume" | "speed" | "stop", speed?: number): Promise<void> {
  if (!seller.demoClock) return;
  if (action === "pause") await setSellerClock(seller.id, pauseClock(seller.demoClock));
  if (action === "resume") await setSellerClock(seller.id, resumeClock(seller.demoClock));
  if (action === "speed" && speed) {
    const now = virtualNow(seller.demoClock);
    await setSellerClock(seller.id, setClock(now, speed, seller.demoClock.paused));
  }
  if (action === "stop") {
    await setSellerClock(seller.id, pauseClock(seller.demoClock));
    await db.update(simRuns).set({ status: "aborted", updatedAt: new Date() }).where(and(eq(simRuns.sellerId, seller.id), inArray(simRuns.status, ["running", "paused"])));
  }
}

export async function runState(sellerId: string, courseId: string) {
  const run = await db.query.simRuns.findFirst({
    where: and(eq(simRuns.sellerId, sellerId), eq(simRuns.courseId, courseId), inArray(simRuns.status, ["running", "paused", "finished", "aborted"])),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
  });
  const planVersions = run && (run.data as RunData).enrollmentId
    ? await db.select({ version: plans.version, status: plans.status }).from(plans).where(eq(plans.enrollmentId, (run.data as RunData).enrollmentId!))
    : [];
  return { run, planVersions };
}