import { eq } from "drizzle-orm";
import { accounts } from "@flexcourse/db";
import { db } from "../db.js";
import { telegramApi, type SellerRow } from "../sellers.js";

/** Уведомление владельцу в Telegram через бота этого продавца. Без персональных данных клиента. */
export async function notifyOwner(seller: SellerRow, text: string): Promise<void> {
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, seller.accountId) });
  const api = telegramApi(seller);
  if (!account?.ownerTgId || !api) return;
  await api.sendMessage(account.ownerTgId, `${seller.name}: ${text}`.slice(0, 3900)).catch(() => undefined);
}
