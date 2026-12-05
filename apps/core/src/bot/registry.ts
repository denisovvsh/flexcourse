import { isNotNull } from "drizzle-orm";
import { Bot } from "grammy";
import type { Update } from "grammy/types";

type BotInfo = NonNullable<NonNullable<ConstructorParameters<typeof Bot>[1]>["botInfo"]>;
import { sellers } from "@flexcourse/db";
import { config } from "../config.js";
import { db } from "../db.js";
import { botToken, getSeller, type SellerRow } from "../sellers.js";
import { setupHandlers } from "./handlers.js";

type Entry = { bot: Bot; token: string; polling: boolean };
const bots = new Map<string, Entry>();

const ALLOWED_UPDATES = ["message", "callback_query", "chat_member", "my_chat_member"] as const;

async function create(seller: SellerRow, token: string, polling: boolean): Promise<Bot> {
  const botInfo: BotInfo | undefined =
    seller.botId && seller.botUsername
      ? ({
          id: seller.botId,
          is_bot: true,
          first_name: seller.name,
          username: seller.botUsername,
          can_join_groups: true,
          can_read_all_group_messages: false,
          supports_inline_queries: false,
          can_connect_to_business: false,
          has_main_web_app: false,
        } as unknown as BotInfo)
      : undefined;
  const bot = new Bot(token, { botInfo, client: { apiRoot: config.TELEGRAM_API_BASE } });
  setupHandlers(bot, seller.id, polling);
  bot.catch((error) => console.error(`бот ${seller.id}: ${error.message}`));
  if (!botInfo) await bot.init();
  return bot;
}

export async function botFor(seller: SellerRow): Promise<Bot | null> {
  const token = botToken(seller);
  if (!token) return null;
  const cached = bots.get(seller.id);
  if (cached && cached.token === token) return cached.bot;
  if (cached?.polling) await cached.bot.stop().catch(() => undefined);
  const bot = await create(seller, token, false);
  bots.set(seller.id, { bot, token, polling: false });
  return bot;
}

export async function handleWebhookUpdate(seller: SellerRow, update: Update): Promise<void> {
  const bot = await botFor(seller);
  if (bot) await bot.handleUpdate(update);
}

async function startPolling(seller: SellerRow): Promise<void> {
  const token = botToken(seller);
  if (!token) return;
  const cached = bots.get(seller.id);
  if (cached?.polling && cached.token === token) return;
  if (cached?.polling) await cached.bot.stop().catch(() => undefined);
  const bot = await create(seller, token, true);
  await bot.api.deleteWebhook().catch(() => undefined);
  bots.set(seller.id, { bot, token, polling: true });
  void bot.start({ allowed_updates: [...ALLOWED_UPDATES], drop_pending_updates: false }).catch((error) => {
    console.error(`polling ${seller.id}: ${error instanceof Error ? error.message : error}`);
    bots.delete(seller.id);
  });
}

export async function startPollingAll(): Promise<void> {
  const rows = await db.select().from(sellers).where(isNotNull(sellers.botTokenEnc));
  for (const seller of rows) await startPolling(seller).catch((error) => console.error(error));
}

/** Перечитывает бота продавца; удалённого продавца забывает. */
export async function refreshBot(sellerId: string): Promise<void> {
  const seller = await getSeller(sellerId);
  if (seller && config.TELEGRAM_MODE === "polling") {
    await startPolling(seller);
    return;
  }
  const cached = bots.get(sellerId);
  if (cached?.polling) await cached.bot.stop().catch(() => undefined);
  bots.delete(sellerId);
}

export async function stopAll(): Promise<void> {
  for (const entry of bots.values()) if (entry.polling) await entry.bot.stop().catch(() => undefined);
  bots.clear();
}
