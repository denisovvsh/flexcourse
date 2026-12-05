import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import {
  accountInvites,
  chatMemberships,
  clients,
  courseChats,
  courses,
  events,
  guardEvents,
  llmCalls,
  mcpLog,
  sellers,
  simRuns,
  tgUpdates,
} from "@flexcourse/db";
import { db } from "./db.js";
import { purgeMoney } from "./domain/removal.js";
import { telegramApi, type SellerRow } from "./sellers.js";

export type SeedSeller = { name: string; codes: string[] };
export type ResetSummary = { clients: number; payments: number; refunds: number; sellers: number; courses: number };

/** Исключить из групп курсов всех, кого туда впускал бот, и сразу разбанить: после сброса вход только через новую оплату. */
async function removeFromChats(own: SellerRow[]): Promise<void> {
  for (const seller of own) {
    const api = telegramApi(seller);
    if (!api) continue;
    const members = await db
      .select({ chatId: courseChats.tgChatId, userId: clients.tgUserId })
      .from(chatMemberships)
      .innerJoin(courses, eq(courses.id, chatMemberships.courseId))
      .innerJoin(courseChats, eq(courseChats.courseId, courses.id))
      .innerJoin(clients, eq(clients.id, chatMemberships.clientId))
      .where(and(eq(courses.sellerId, seller.id), ne(chatMemberships.status, "removed")));
    for (const member of members) {
      if (member.userId <= 0) continue;
      try {
        await api.banChatMember(member.chatId, member.userId, { until_date: Math.floor(Date.now() / 1000) + 60 });
        await api.unbanChatMember(member.chatId, member.userId, { only_if_banned: true });
      } catch {
        // владельца группы или администратора бот исключить не может, это не мешает сбросу
      }
    }
  }
}

/**
 * Возвращает аккаунт сида к первому наполнению: клиенты, переписка, графики, платежи, возвраты, чеки, журналы,
 * прогоны машины времени и приглашения удаляются. Продавцы сида остаются с ключами, поэтому адрес вебхука /tg/<id>
 * не меняется; добавленные вручную продавцы и курсы удаляются. Содержимое курсов сида перезаписывает сам сид.
 */
export async function resetSeedAccount(accountId: string, keep: SeedSeller[], tone: string): Promise<ResetSummary> {
  const own = await db.select().from(sellers).where(eq(sellers.accountId, accountId));
  const ids = own.map((seller) => seller.id);
  const summary: ResetSummary = { clients: 0, payments: 0, refunds: 0, sellers: 0, courses: 0 };
  if (!ids.length) return summary;
  await removeFromChats(own);
  await db.transaction(async (tx) => {
    Object.assign(summary, await purgeMoney(tx, { sellerIds: ids }));
    summary.clients = (await tx.delete(clients).where(inArray(clients.sellerId, ids)).returning({ id: clients.id })).length;
    for (const table of [mcpLog, llmCalls, guardEvents, events, simRuns, tgUpdates]) {
      await tx.delete(table).where(inArray(table.sellerId, ids));
    }

    const kept = own.filter((seller) => keep.some((item) => item.name === seller.name));
    const dropped = own.filter((seller) => !kept.includes(seller));
    if (dropped.length) await tx.delete(sellers).where(inArray(sellers.id, dropped.map((seller) => seller.id)));
    summary.sellers = dropped.length;
    for (const seller of kept) {
      const codes = keep.find((item) => item.name === seller.name)!.codes;
      const removed = await tx
        .delete(courses)
        .where(and(eq(courses.sellerId, seller.id), notInArray(courses.code, codes)))
        .returning({ id: courses.id });
      summary.courses += removed.length;
    }
    if (kept.length) {
      await tx
        .update(sellers)
        .set({ tone, taxSystemCode: 1, demoClock: null, updatedAt: new Date() })
        .where(inArray(sellers.id, kept.map((seller) => seller.id)));
    }
    await tx.delete(accountInvites).where(eq(accountInvites.createdBy, accountId));
  });
  return summary;
}
