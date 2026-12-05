import { and, eq } from "drizzle-orm";
import { GrammyError, InlineKeyboard, InputFile, type Keyboard } from "grammy";
import { clients, courseCovers, messages } from "@flexcourse/db";
import { db } from "../db.js";
import { telegramApi, type SellerRow } from "../sellers.js";
import type { ClientRow } from "../domain/context.js";

export type SendOptions = {
  author?: "bot" | "owner" | "system";
  keyboard?: InlineKeyboard | Keyboard | { remove_keyboard: true };
  bodyProtected?: string | null;
  record?: boolean;
};

/** Сообщение клиенту в личку бота продавца. В группу бот не пишет никогда. Возвращает id сообщения в Telegram или null. */
export async function sendToClient(seller: SellerRow, client: ClientRow, text: string, options: SendOptions = {}): Promise<number | null> {
  const body = text.trim().slice(0, 3900);
  if (!body) return null;
  let messageId: number | null = null;
  const api = client.tgUserId > 0 ? telegramApi(seller) : null;
  if (api && !client.isBlocked) {
    try {
      const sent = await api.sendMessage(client.tgUserId, body, {
        link_preview_options: { is_disabled: true },
        ...(options.keyboard ? { reply_markup: options.keyboard } : {}),
      });
      messageId = sent.message_id;
    } catch (error) {
      if (error instanceof GrammyError && error.error_code === 403) {
        await db.update(clients).set({ isBlocked: true }).where(eq(clients.id, client.id));
      }
    }
  }
  if (options.record !== false) {
    await db.insert(messages).values({
      sellerId: seller.id,
      clientId: client.id,
      direction: "out",
      author: options.author ?? "bot",
      body,
      bodyProtected: options.bodyProtected ?? null,
    });
  }
  return messageId;
}

/**
 * Обложка курса фото в личку, подпись — до 1024 символов. Файл загружается в Telegram один раз, дальше уходит по file_id этого бота.
 * false — обложки нет или Telegram не принял фото: тогда отправляйте текстом.
 */
export async function sendCover(seller: SellerRow, client: ClientRow, courseId: string, caption: string, options: { keyboard?: InlineKeyboard } = {}): Promise<boolean> {
  const api = client.tgUserId > 0 && !client.isBlocked ? telegramApi(seller) : null;
  if (!api) return false;
  const [cover] = await db.select({ tgFileId: courseCovers.tgFileId, updatedAt: courseCovers.updatedAt }).from(courseCovers).where(eq(courseCovers.courseId, courseId));
  if (!cover) return false;
  const upload = async () => {
    const [row] = await db.select({ image: courseCovers.image }).from(courseCovers).where(eq(courseCovers.courseId, courseId));
    return row ? new InputFile(row.image, "cover.jpg") : null;
  };
  const body = caption.slice(0, 1024);
  try {
    const photo = cover.tgFileId ?? (await upload());
    if (!photo) return false;
    const sent = await api.sendPhoto(client.tgUserId, photo, { caption: body, ...(options.keyboard ? { reply_markup: options.keyboard } : {}) });
    const fileId = sent.photo?.[sent.photo.length - 1]?.file_id;
    if (fileId && fileId !== cover.tgFileId) {
      await db.update(courseCovers).set({ tgFileId: fileId }).where(and(eq(courseCovers.courseId, courseId), eq(courseCovers.updatedAt, cover.updatedAt)));
    }
  } catch {
    return false;
  }
  await db.insert(messages).values({ sellerId: seller.id, clientId: client.id, direction: "out", author: "bot", body: `[обложка] ${body}`, bodyProtected: body });
  return true;
}

/** Убирает сообщение со ссылкой на оплату: удалить можно 48 часов, позже снимаем кнопку. */
export async function retireMessage(seller: SellerRow, client: ClientRow, messageId: number | null): Promise<void> {
  const api = client.tgUserId > 0 ? telegramApi(seller) : null;
  if (!api || !messageId) return;
  try {
    await api.deleteMessage(client.tgUserId, messageId);
  } catch {
    await api.editMessageReplyMarkup(client.tgUserId, messageId, { reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
  }
}

export async function recordIncoming(seller: SellerRow, client: ClientRow, text: string, bodyProtected?: string | null): Promise<void> {
  await db.insert(messages).values({ sellerId: seller.id, clientId: client.id, direction: "in", author: "client", body: text.slice(0, 4000), bodyProtected: bodyProtected ?? null });
}

export { InlineKeyboard };
