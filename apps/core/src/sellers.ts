import { eq } from "drizzle-orm";
import { Api } from "grammy";
import { sellers, type McpCapabilities } from "@flexcourse/db";
import { config } from "./config.js";
import { decryptOrNull, encrypt, randomToken } from "./crypto.js";
import { db } from "./db.js";
import { connectionFor, dropConnection, type McpConnection, type McpTool } from "./mcp/client.js";
import { capabilitiesFromTools } from "./mcp/payments.js";

export type SellerRow = typeof sellers.$inferSelect;

export const BOT_COMMANDS = [
  { command: "start", description: "Начать" },
  { command: "my", description: "Мой график и доступ" },
  { command: "lessons", description: "Мои уроки" },
  { command: "stop_autopay", description: "Отключить автосписания" },
  { command: "help", description: "Помощь" },
];

export async function getSeller(id: string): Promise<SellerRow | undefined> {
  return db.query.sellers.findFirst({ where: eq(sellers.id, id) });
}

export function botToken(seller: SellerRow): string | null {
  return decryptOrNull(seller.botTokenEnc, `${seller.id}:bot`);
}

export function webhookSecret(seller: SellerRow): string | null {
  return decryptOrNull(seller.webhookSecretEnc, `${seller.id}:webhook`);
}

export function mcpToken(seller: SellerRow): string | null {
  return decryptOrNull(seller.mcpTokenEnc, `${seller.id}:mcp`);
}

export function openRouterKey(seller: SellerRow): string | null {
  return decryptOrNull(seller.openrouterKeyEnc, `${seller.id}:llm`);
}

export function mcpFor(seller: SellerRow): McpConnection | null {
  const token = mcpToken(seller);
  return token ? connectionFor(seller.id, token) : null;
}

export function telegramApi(seller: SellerRow): Api | null {
  const token = botToken(seller);
  return token ? new Api(token, { apiRoot: config.TELEGRAM_API_BASE }) : null;
}

export async function saveSecrets(seller: SellerRow, input: { botToken?: string; mcpToken?: string; openRouterKey?: string }): Promise<void> {
  const patch: Partial<typeof sellers.$inferInsert> = { updatedAt: new Date() };
  if (input.botToken) {
    patch.botTokenEnc = encrypt(input.botToken.trim(), `${seller.id}:bot`);
    patch.botStatus = "unchecked";
  }
  if (input.mcpToken) {
    patch.mcpTokenEnc = encrypt(input.mcpToken.trim(), `${seller.id}:mcp`);
    patch.mcpStatus = "unchecked";
    dropConnection(seller.id);
  }
  if (input.openRouterKey) {
    patch.openrouterKeyEnc = encrypt(input.openRouterKey.trim(), `${seller.id}:llm`);
    patch.llmStatus = "unchecked";
  }
  await db.update(sellers).set(patch).where(eq(sellers.id, seller.id));
}

export type CheckResult = { ok: boolean; status: string; detail: string };

export async function checkBot(seller: SellerRow): Promise<CheckResult> {
  const api = telegramApi(seller);
  if (!api) return { ok: false, status: "missing", detail: "токен бота не задан" };
  try {
    const me = await api.getMe();
    let secret = webhookSecret(seller);
    const patch: Partial<typeof sellers.$inferInsert> = { botUsername: me.username, botId: me.id, updatedAt: new Date() };
    if (!secret) {
      secret = randomToken(24);
      patch.webhookSecretEnc = encrypt(secret, `${seller.id}:webhook`);
    }
    if (config.TELEGRAM_MODE === "webhook") {
      await api.setWebhook(`${config.PUBLIC_BASE_URL}/tg/${seller.id}`, {
        secret_token: secret,
        allowed_updates: ["message", "callback_query", "chat_member", "my_chat_member"],
        drop_pending_updates: false,
      });
    } else if (config.TELEGRAM_MODE === "polling") {
      await api.deleteWebhook();
    }
    await api.setMyCommands(BOT_COMMANDS);
    patch.botStatus = "ok";
    await db.update(sellers).set(patch).where(eq(sellers.id, seller.id));
    return { ok: true, status: "ok", detail: `@${me.username}` };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await db.update(sellers).set({ botStatus: "error", updatedAt: new Date() }).where(eq(sellers.id, seller.id));
    return { ok: false, status: "error", detail: detail.slice(0, 200) };
  }
}

export async function checkMcp(seller: SellerRow): Promise<CheckResult & { capabilities?: McpCapabilities; tools?: McpTool[] }> {
  const connection = mcpFor(seller);
  if (!connection) return { ok: false, status: "missing", detail: "токен MCP не задан" };
  try {
    const tools = await connection.listTools();
    const capabilities = capabilitiesFromTools(tools);
    const chargeMode = capabilities.savePaymentMethod && capabilities.paymentMethodId ? "auto" : "link";
    await db
      .update(sellers)
      .set({ mcpStatus: "ok", mcpTools: tools, mcpCapabilities: capabilities, chargeMode, updatedAt: new Date() })
      .where(eq(sellers.id, seller.id));
    return { ok: true, status: "ok", detail: `${tools.length} инструментов, режим ${chargeMode === "auto" ? "автосписания" : "ссылки"}`, capabilities, tools };
  } catch (error) {
    dropConnection(seller.id);
    const detail = error instanceof Error ? error.message : String(error);
    await db.update(sellers).set({ mcpStatus: "error", updatedAt: new Date() }).where(eq(sellers.id, seller.id));
    return { ok: false, status: "error", detail: detail.slice(0, 200) };
  }
}

export async function checkOpenRouter(seller: SellerRow): Promise<CheckResult> {
  const key = openRouterKey(seller);
  if (!key) return { ok: false, status: "missing", detail: "ключ OpenRouter не задан" };
  try {
    const response = await fetch(`${config.OPENROUTER_BASE_URL}/key`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    const ok = response.ok;
    const body = (await response.json().catch(() => ({}))) as { data?: { limit?: number | null; usage?: number } };
    await db.update(sellers).set({ llmStatus: ok ? "ok" : "error", updatedAt: new Date() }).where(eq(sellers.id, seller.id));
    const limit = body.data?.limit;
    return { ok, status: ok ? "ok" : "error", detail: ok ? `лимит ${limit ?? "не задан"}, израсходовано ${body.data?.usage ?? 0}` : `HTTP ${response.status}` };
  } catch (error) {
    await db.update(sellers).set({ llmStatus: "error", updatedAt: new Date() }).where(eq(sellers.id, seller.id));
    return { ok: false, status: "error", detail: error instanceof Error ? error.message : String(error) };
  }
}

export async function checkAll(seller: SellerRow) {
  const [bot, mcp, llm] = await Promise.all([checkBot(seller), checkMcp(seller), checkOpenRouter(seller)]);
  return { bot, mcp: { ok: mcp.ok, status: mcp.status, detail: mcp.detail, capabilities: mcp.capabilities }, llm };
}
