import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { conversations, guardEvents, messages } from "@flexcourse/db";
import { guardClientText } from "@flexcourse/shared";
import { InlineKeyboard, recordIncoming, sendToClient } from "../bot/send.js";
import { localDate, nowFor } from "../clock.js";
import { db, withAdvisoryLock } from "../db.js";
import { chat, type ChatMessage } from "../llm.js";
import { loadPiiState, protect, recordPiiEvent, restore, savePiiState } from "../pii.js";
import { openRouterKey, type SellerRow } from "../sellers.js";
import { conversationOf, ensureEnrollment, loadCourse, timezoneOf, type ClientRow } from "../domain/context.js";
import { notifyOwner } from "../domain/owner.js";
import { rememberLinkMessage } from "../domain/payments.js";
import { stateCard } from "./card.js";
import { runTool, type TurnContext, type TurnUi } from "./gate.js";
import { systemPrompt } from "./prompt.js";
import { INTERNAL_TOOLS, mcpToolDefs } from "./tools.js";

const MAX_ROUNDS = 6;
const HISTORY = 16;
export const LLM_DOWN = "Сейчас не могу ответить, напишу чуть позже. Платежи по графику идут как обычно.";
export const PII_DOWN = "Сейчас не могу обработать сообщение. Передал вопрос школе, ответят здесь же.";

type TurnInput = {
  seller: SellerRow;
  client: ClientRow;
  courseId: string;
  userText?: string;
  event?: string;
  refStepId?: string | null;
};

type TurnOutcome = { ok: boolean; reason?: string; ui: TurnUi };

async function buildContext(input: TurnInput): Promise<TurnContext | null> {
  const bundle = await loadCourse(input.courseId);
  if (!bundle) return null;
  const enrollment = await ensureEnrollment(input.seller, input.client, bundle.course, { reuseRefunded: true });
  const timezone = await timezoneOf(input.seller);
  const now = nowFor(input.seller);
  return {
    seller: input.seller,
    bundle,
    client: input.client,
    enrollment,
    now,
    today: localDate(now, timezone),
    refStepId: input.refStepId ?? null,
    ui: { extra: [], requestContact: false, handoff: false },
  };
}

async function guardStrike(seller: SellerRow, client: ClientRow): Promise<boolean> {
  const since = new Date(Date.now() - 10 * 60_000);
  const recent = await db.select().from(guardEvents).where(and(eq(guardEvents.clientId, client.id), gt(guardEvents.createdAt, since)));
  const strikes = recent.filter((row) => row.kind !== "pii_masked" && row.kind !== "pii_unavailable").length;
  if (strikes >= 3) {
    await db.update(conversations).set({ handoff: true }).where(eq(conversations.clientId, client.id));
    await notifyOwner(seller, "Клиент трижды за 10 минут пытался обойти правила, разговор передан вам.");
    return true;
  }
  return false;
}

/** История лички для модели: только обезличенные версии сообщений. */
async function history(clientId: string): Promise<ChatMessage[]> {
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.clientId, clientId))
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY);
  return rows
    .reverse()
    .filter((row) => row.bodyProtected)
    .map((row) => (row.direction === "in" ? { role: "user" as const, content: row.bodyProtected! } : { role: "assistant" as const, content: row.bodyProtected! }));
}

async function protectBacklog(clientId: string, state: unknown): Promise<{ ok: boolean; state: unknown }> {
  const pending = await db
    .select()
    .from(messages)
    .where(and(eq(messages.clientId, clientId), isNull(messages.bodyProtected)))
    .orderBy(asc(messages.createdAt))
    .limit(HISTORY);
  if (!pending.length) return { ok: true, state };
  const result = await protect(pending.map((row) => row.body), state);
  if (!result.ok) return { ok: false, state };
  for (const [index, row] of pending.entries()) {
    await db.update(messages).set({ bodyProtected: result.texts[index] }).where(eq(messages.id, row.id));
  }
  return { ok: true, state: result.state };
}

async function modelLoop(ctx: TurnContext, key: string, piiState: unknown, trigger: ChatMessage): Promise<{ ok: boolean; text?: string; tagged?: string }> {
  const card = await stateCard(ctx.seller, ctx.bundle, ctx.enrollment, ctx.today);
  const conversation: ChatMessage[] = [
    { role: "system", content: systemPrompt(ctx.seller, ctx.bundle, ctx.today) },
    { role: "system", content: `Карточка состояния: ${JSON.stringify(card)}` },
    ...(await history(ctx.client.id)),
    trigger,
  ];
  const tools = [...INTERNAL_TOOLS, ...mcpToolDefs(ctx.seller.mcpTools)];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const result = await chat({
      key,
      sellerId: ctx.seller.id,
      clientId: ctx.client.id,
      courseId: ctx.bundle.course.id,
      purpose: "client_dialog",
      messages: conversation,
      tools,
    });
    if (!result.ok) return { ok: false };
    const calls = result.message.tool_calls ?? [];
    if (!calls.length) {
      const tagged = (result.message.content ?? "").trim();
      if (!tagged) return { ok: false };
      const restored = await restore([tagged], piiState);
      if (!restored.ok) return { ok: false };
      return { ok: true, text: restored.texts[0], tagged };
    }
    conversation.push({ role: "assistant", content: result.message.content ?? null, tool_calls: calls });
    for (const call of calls) {
      const output = await runTool(ctx, call.function.name, call.function.arguments);
      conversation.push({ role: "tool", tool_call_id: call.id, content: output });
    }
  }
  return { ok: false };
}

async function deliver(ctx: TurnContext, text: string, tagged: string | null): Promise<void> {
  const messageId = await sendToClient(ctx.seller, ctx.client, text, { keyboard: ctx.ui.keyboard, bodyProtected: tagged });
  if (ctx.ui.linkPaymentId) await rememberLinkMessage(ctx.seller, ctx.client, ctx.ui.linkPaymentId, messageId);
  for (const extra of ctx.ui.extra) await sendToClient(ctx.seller, ctx.client, extra.text, { keyboard: extra.keyboard });
  if (ctx.ui.requestContact) await askContact(ctx.seller, ctx.client);
}

export async function askContact(seller: SellerRow, client: ClientRow): Promise<void> {
  const { Keyboard } = await import("grammy");
  await sendToClient(seller, client, "Для чека нужен телефон. Нажмите кнопку ниже: номер уйдёт в чек напрямую, без модели.", {
    keyboard: new Keyboard().requestContact("Отправить телефон для чека").oneTime().resized(),
  });
}

/** Ход по сообщению клиента в личке. */
export async function clientTurn(input: TurnInput & { userText: string }): Promise<TurnOutcome> {
  return withAdvisoryLock(`client:${input.client.id}`, async () => {
    const ctx = await buildContext(input);
    if (!ctx) return { ok: false, reason: "no_course", ui: { extra: [], requestContact: false, handoff: false } };
    const conversation = await conversationOf(input.client);

    const guard = guardClientText(input.userText);
    if (guard.block) {
      await recordIncoming(input.seller, input.client, input.userText, null);
      await db.insert(guardEvents).values({ sellerId: input.seller.id, clientId: input.client.id, kind: guard.kind, rule: guard.rule, excerpt: input.userText.slice(0, 80) });
      await sendToClient(input.seller, input.client, guard.reply, { bodyProtected: guard.reply });
      await guardStrike(input.seller, input.client);
      return { ok: true, reason: "guard", ui: ctx.ui };
    }

    if (conversation.handoff) {
      await recordIncoming(input.seller, input.client, input.userText, null);
      return { ok: true, reason: "handoff", ui: ctx.ui };
    }

    const key = openRouterKey(input.seller);
    let piiState = await loadPiiState(input.client.id);
    const protectedText = key ? await protect([input.userText], piiState) : null;
    if (!protectedText || !protectedText.ok) {
      await recordIncoming(input.seller, input.client, input.userText, null);
      await recordPiiEvent(input.seller.id, input.client.id, "pii_unavailable", key ? (protectedText as { reason?: string })?.reason ?? "сбой" : "нет ключа модели");
      await sendToClient(input.seller, input.client, key ? PII_DOWN : LLM_DOWN);
      await notifyOwner(input.seller, `Сообщение клиента не обработано моделью (${key ? "сервис обезличивания недоступен" : "нет ключа модели"}). Ответьте в кабинете.`);
      return { ok: false, reason: "pii_unavailable", ui: ctx.ui };
    }
    piiState = protectedText.state;
    if (protectedText.masked) await recordPiiEvent(input.seller.id, input.client.id, "pii_masked", "protect");
    const backlog = await protectBacklog(input.client.id, piiState);
    piiState = backlog.state;
    await savePiiState(input.client.id, piiState);
    await recordIncoming(input.seller, input.client, input.userText, protectedText.texts[0]);

    const reply = await modelLoop(ctx, key!, piiState, { role: "user", content: protectedText.texts[0]! });
    if (!reply.ok) {
      await deliver(ctx, LLM_DOWN, null);
      return { ok: false, reason: "llm", ui: ctx.ui };
    }
    await deliver(ctx, reply.text!, reply.tagged!);
    return { ok: true, ui: ctx.ui };
  });
}

/** Ход без модели: кнопка или выбор курса, где ответ целиком собирает код. Текст без персональных данных попадает в историю для модели. */
export async function codeTurn(input: TurnInput, run: (ctx: TurnContext) => Promise<string | null>): Promise<TurnOutcome> {
  return withAdvisoryLock(`client:${input.client.id}`, async () => {
    const ctx = await buildContext(input);
    if (!ctx) return { ok: false, reason: "no_course", ui: { extra: [], requestContact: false, handoff: false } };
    const text = await run(ctx);
    if (text) await deliver(ctx, text, text);
    return { ok: true, ui: ctx.ui };
  });
}

/**
 * Ход по событию: кнопка клиента, отказ банка, напоминание. Модель пишет первой.
 * ensure — проверка результата хода моделью. Не прошла (например, модель написала «направляю ссылку», не вызвав
 * create_payment) — ответ модели не отправляется, вместо него работает fallback кода.
 */
export async function eventTurn(
  input: TurnInput & {
    event: string;
    keyboard?: InlineKeyboard;
    fallback?: (ctx: TurnContext) => Promise<string | null>;
    ensure?: { check: (ctx: TurnContext) => boolean; onMiss: (ctx: TurnContext) => Promise<void> };
  },
): Promise<TurnOutcome> {
  return withAdvisoryLock(`client:${input.client.id}`, async () => {
    const ctx = await buildContext(input);
    if (!ctx) return { ok: false, reason: "no_course", ui: { extra: [], requestContact: false, handoff: false } };
    if (input.keyboard) ctx.ui.keyboard = input.keyboard;
    const key = openRouterKey(input.seller);
    let piiState = await loadPiiState(input.client.id);
    const backlog = key ? await protectBacklog(input.client.id, piiState) : { ok: false, state: piiState };
    if (key && backlog.ok) {
      piiState = backlog.state;
      await savePiiState(input.client.id, piiState);
      const reply = await modelLoop(ctx, key, piiState, { role: "system", content: `Событие: ${input.event}` });
      if (reply.ok && (!input.ensure || input.ensure.check(ctx))) {
        await deliver(ctx, reply.text!, reply.tagged!);
        return { ok: true, ui: ctx.ui };
      }
      if (reply.ok) await input.ensure!.onMiss(ctx);
    }
    const text = input.fallback ? await input.fallback(ctx) : null;
    if (text) await deliver(ctx, text, null);
    return { ok: false, reason: "fallback", ui: ctx.ui };
  });
}

export async function proactiveTurn(input: {
  seller: SellerRow;
  client: ClientRow;
  courseId: string;
  event: string;
  fallback: string;
  keyboard?: InlineKeyboard;
  refStepId?: string | null;
}): Promise<void> {
  await eventTurn({
    seller: input.seller,
    client: input.client,
    courseId: input.courseId,
    event: input.event,
    refStepId: input.refStepId,
    keyboard: input.keyboard,
    fallback: async () => input.fallback,
  });
}
