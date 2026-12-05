import { createServer, type IncomingMessage, type Server } from "node:http";
import { sql } from "drizzle-orm";
import { accounts, courseModules, courses, lessons, runMigrations, sellers } from "@flexcourse/db";
import { defaultPace } from "@flexcourse/shared";
import { config } from "../config.js";
import { encrypt, hmac } from "../crypto.js";
import { db } from "../db.js";
import { connectionFor } from "../mcp/client.js";
import { FAKE_TOOLS, type FakeMcp } from "../mcp/fake.js";
import { capabilitiesFromTools } from "../mcp/payments.js";
import type { ChatMessage, ToolCall } from "../llm.js";

export const TG_PORT = 18081;
export const PII_PORT = 18082;
export const LLM_PORT = 18083;

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return Object.fromEntries(new URLSearchParams(raw));
  }
}

function listen(port: number, handler: (path: string, payload: unknown) => unknown): Promise<Server> {
  const server = createServer(async (req, res) => {
    const payload = await body(req);
    const result = await handler(req.url ?? "", payload);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

export type TgCall = { method: string; payload: Record<string, unknown> };
export const telegram = { calls: [] as TgCall[] };

export type LlmScript = { content?: string; tool_calls?: { name: string; args: unknown }[] };
export const llm = { requests: [] as ChatMessage[][], queue: [] as LlmScript[], down: false };
export const pii = { down: false, calls: 0 };

const PHONE = /\+?\d[\d\s-]{9,}\d/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;

let servers: Server[] = [];

export async function startStubs(): Promise<void> {
  servers = await Promise.all([
    listen(TG_PORT, (path, payload) => {
      const method = path.split("/").pop() ?? "";
      telegram.calls.push({ method, payload: payload as Record<string, unknown> });
      if (method === "sendMessage") {
        const data = payload as { chat_id: number; text: string };
        return { ok: true, result: { message_id: telegram.calls.length, date: 0, chat: { id: data.chat_id, type: "private" }, text: data.text } };
      }
      if (method === "sendPhoto") {
        return { ok: true, result: { message_id: telegram.calls.length, date: 0, chat: { id: 0, type: "private" }, photo: [{ file_id: "cover-file-id", file_unique_id: "u1", width: 1280, height: 720 }] } };
      }
      if (method === "createChatInviteLink") return { ok: true, result: { invite_link: `https://t.me/+test${telegram.calls.length}`, creator: { id: 1, is_bot: true, first_name: "bot" }, creates_join_request: false, is_primary: false, is_revoked: false } };
      return { ok: true, result: true };
    }),
    listen(PII_PORT, (path, payload) => {
      pii.calls += 1;
      if (pii.down) return { detail: "down" };
      if (path.endsWith("/protect")) {
        const data = payload as { parts: { id: string; text: string }[] };
        let n = 0;
        return {
          parts: data.parts.map((part) => ({ id: part.id, text: part.text.replace(EMAIL, () => `<PII type="EMAIL" id="${++n}" />`).replace(PHONE, () => `<PII type="PHONE_NUMBER" id="${++n}" />`) })),
          state: { v: 1 },
          ner_enabled: true,
        };
      }
      const data = payload as { texts: string[] };
      return { texts: data.texts.map((text) => text.replace(/<PII[^>]*\/>/g, "•••")) };
    }),
    listen(LLM_PORT, (_path, payload) => {
      const data = payload as { messages: ChatMessage[] };
      llm.requests.push(data.messages);
      if (llm.down) return { error: { message: "down" } };
      const next = llm.queue.shift() ?? { content: "Хорошо." };
      const toolCalls: ToolCall[] | undefined = next.tool_calls?.map((call, index) => ({
        id: `call_${llm.requests.length}_${index}`,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }));
      return {
        model: config.LLM_MODEL,
        choices: [{ message: { content: next.content ?? null, ...(toolCalls ? { tool_calls: toolCalls } : {}) } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0001 },
      };
    }),
  ]);
}

export async function stopStubs(): Promise<void> {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
}

export async function resetDb(): Promise<void> {
  await runMigrations(config.DATABASE_URL);
  await db.execute(sql`truncate accounts, sellers, tg_updates, mcp_log, llm_calls, guard_events, events cascade`);
  telegram.calls.length = 0;
  llm.requests.length = 0;
  llm.queue.length = 0;
  llm.down = false;
  pii.down = false;
  pii.calls = 0;
}

export async function makeSeller(options: { mcp?: "fake" | null; chargeMode?: "auto" | "link"; accountToken?: string } = {}) {
  const [account] = await db.insert(accounts).values({ name: "Тест", loginTokenHash: hmac(options.accountToken ?? "test-login-token") }).returning();
  const [seller] = await db.insert(sellers).values({ accountId: account!.id, name: "Школа", tone: "на «вы»", botId: 777, botUsername: "school_test_bot", botStatus: "ok" }).returning();
  const id = seller!.id;
  const tools = FAKE_TOOLS;
  await db
    .update(sellers)
    .set({
      botTokenEnc: encrypt("777:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz", `${id}:bot`),
      webhookSecretEnc: encrypt("hook-secret", `${id}:webhook`),
      openrouterKeyEnc: encrypt("or-test-key", `${id}:llm`),
      ...(options.mcp === null ? {} : { mcpTokenEnc: encrypt("fake", `${id}:mcp`), mcpStatus: "ok", mcpTools: tools, mcpCapabilities: capabilitiesFromTools(tools) }),
      chargeMode: options.chargeMode ?? "auto",
    })
    .where(sql`id = ${id}`);
  const [course] = await db
    .insert(courses)
    .values({
      sellerId: id,
      code: "py",
      title: "Python с нуля",
      description: "Курс",
      priceKop: 3_600_000,
      pacePolicy: defaultPace() as unknown as Record<string, unknown>,
      receiptItemName: "Онлайн-курс Python",
    })
    .returning();
  await db.insert(courseModules).values([1, 2, 3, 4].map((position) => ({ courseId: course!.id, position, title: `Модуль ${position}`, priceKop: 900_000 })));
  await db.insert(lessons).values(
    Array.from({ length: 12 }, (_, index) => ({ courseId: course!.id, position: index + 1, modulePosition: Math.floor(index / 3) + 1, title: `Урок ${index + 1}` })),
  );
  const fresh = await db.query.sellers.findFirst({ where: (table, { eq }) => eq(table.id, id) });
  return { account: account!, seller: fresh!, course: course!, fake: (options.mcp === null ? null : connectionFor(id, "fake")) as FakeMcp | null };
}

let updateId = 1000;
export function privateText(fromId: number, text: string) {
  updateId += 1;
  return {
    update_id: updateId,
    message: { message_id: updateId, date: 0, chat: { id: fromId, type: "private", first_name: "Ирина" }, from: { id: fromId, is_bot: false, first_name: "Ирина" }, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) },
  };
}

export function groupText(chatId: number, fromId: number, text: string) {
  updateId += 1;
  return { update_id: updateId, message: { message_id: updateId, date: 0, chat: { id: chatId, type: "supergroup", title: "Поток" }, from: { id: fromId, is_bot: false, first_name: "Павел" }, text } };
}

export function voice(fromId: number) {
  updateId += 1;
  return { update_id: updateId, message: { message_id: updateId, date: 0, chat: { id: fromId, type: "private", first_name: "Ирина" }, from: { id: fromId, is_bot: false, first_name: "Ирина" }, voice: { file_id: "v", file_unique_id: "v", duration: 3 } } };
}

export function contact(fromId: number, phone: string) {
  updateId += 1;
  return { update_id: updateId, message: { message_id: updateId, date: 0, chat: { id: fromId, type: "private", first_name: "Ирина" }, from: { id: fromId, is_bot: false, first_name: "Ирина" }, contact: { phone_number: phone, first_name: "Ирина", user_id: fromId } } };
}

export function callback(fromId: number, data: string, replyMarkup?: unknown) {
  updateId += 1;
  return {
    update_id: updateId,
    callback_query: {
      id: `cb${updateId}`,
      chat_instance: "x",
      from: { id: fromId, is_bot: false, first_name: "Ирина" },
      message: { message_id: 1, date: 0, chat: { id: fromId, type: "private", first_name: "Ирина" }, text: "x", ...(replyMarkup ? { reply_markup: replyMarkup } : {}) },
      data,
    },
  };
}

export const sent = () => telegram.calls.filter((call) => call.method === "sendMessage");
export const lastSent = () => sent()[sent().length - 1];
