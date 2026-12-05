import { and, asc, count, eq, isNull } from "drizzle-orm";
import { type Bot, type Context, InlineKeyboard } from "grammy";
import { consents, courseChats, courseModules, courses, enrollments, events, inviteLinks, tgUpdates } from "@flexcourse/db";
import { formatRub } from "@flexcourse/shared";
import { formatDay } from "../clock.js";
import { db } from "../db.js";
import { getSeller, telegramApi, type SellerRow } from "../sellers.js";
import { clientTurn } from "../agent/loop.js";
import { hasFreshInvite, isAllowedMember, OPENED_MARK } from "../domain/access.js";
import { activeEnrollment, conversationOf, currentPlan, dueKop, latestEnrollment, setConversationState, upsertClient, type ClientRow } from "../domain/context.js";
import { offerDefaultPlan, onAcceptPlan, onBuy, onConsent, onContact, onLesson, onPayNow, onRefundRequest, RETURN_HINT, showLessons } from "./actions.js";
import { recordIncoming, sendCover, sendToClient } from "./send.js";

export const VOICE_REPLY = "Пока принимаю только текст. Напишите, пожалуйста, сообщением.";

export async function markUpdate(sellerId: string, updateId: number): Promise<boolean> {
  const rows = await db.insert(tgUpdates).values({ sellerId, updateId }).onConflictDoNothing().returning();
  return rows.length > 0;
}

/** Курсы для витрины бота. Демо-поток машины времени открывается только ссылкой c_<код> или сценарием. */
async function sellerCourses(sellerId: string) {
  return db
    .select()
    .from(courses)
    .where(and(eq(courses.sellerId, sellerId), eq(courses.isDemo, false)))
    .orderBy(asc(courses.createdAt));
}

async function introduceCourse(seller: SellerRow, client: ClientRow, courseId: string, options: { cover?: boolean } = {}): Promise<void> {
  const course = await db.query.courses.findFirst({ where: eq(courses.id, courseId) });
  if (!course) return;
  await setConversationState(client.id, { courseId });
  await offerDefaultPlan(seller, client, courseId, options);
}

async function selectedCourse(seller: SellerRow, client: ClientRow): Promise<string | null> {
  const conversation = await conversationOf(client);
  if (conversation.state.courseId) return conversation.state.courseId;
  const list = await sellerCourses(seller.id);
  if (list.length === 1) {
    await setConversationState(client.id, { courseId: list[0]!.id });
    return list[0]!.id;
  }
  return null;
}

async function offerCourses(seller: SellerRow, client: ClientRow): Promise<void> {
  const list = await sellerCourses(seller.id);
  if (!list.length) {
    await sendToClient(seller, client, "Курсы скоро появятся. Напишите позже.");
    return;
  }
  await sendToClient(
    seller,
    client,
    `Здравствуйте! Я помощник «${seller.name}». Выберите курс — сразу пришлю график оплаты по правилам курса. Платить можно частями, хоть по одному уроку.`,
    { bodyProtected: `Бот предложил выбрать курс: ${list.map((course) => `«${course.title}»`).join(", ")}.` },
  );
  for (const course of list) {
    const [{ modules } = { modules: 0 }] = await db.select({ modules: count() }).from(courseModules).where(eq(courseModules.courseId, course.id));
    const parts = `${modules} модул${modules === 1 ? "ь" : modules > 1 && modules < 5 ? "я" : "ей"}`;
    const caption = `«${course.title}»\n${course.description}\n\n${formatRub(course.priceKop)} · ${parts} · ${course.durationWeeks} нед.`;
    const keyboard = new InlineKeyboard().text("Выбрать этот курс", `course:${course.id}`);
    if (!(await sendCover(seller, client, course.id, caption, { keyboard }))) await sendToClient(seller, client, caption, { keyboard });
  }
}

async function statusText(client: ClientRow, courseId: string): Promise<string> {
  const enrollment = await latestEnrollment(client.id, courseId);
  if (enrollment?.status === "refunded") {
    return `Запись №${enrollment.number}: возврат ${formatRub(enrollment.refundedKop)} оформлен, открытые уроки остаются у вас (/lessons). ${RETURN_HINT}`;
  }
  if (!enrollment || ["cancelled", "completed"].includes(enrollment.status)) return "Записи на курс пока нет. Напишите, как вам удобно платить, и я подберу график.";
  const plan = await currentPlan(enrollment);
  const paid = enrollment.refundedKop
    ? `Оплачено ${formatRub(enrollment.paidKop - enrollment.refundedKop)} с учётом возврата ${formatRub(enrollment.refundedKop)}.`
    : `Оплачено ${formatRub(enrollment.paidKop)}.`;
  const lines = [`Запись №${enrollment.number}. ${paid}`];
  if (plan) {
    for (const item of plan.items.filter((row) => row.status !== "carried")) {
      const what = item.modulePositions.length === 1 ? `модуль ${item.modulePositions[0]}` : `модули ${item.modulePositions.join(", ")}`;
      const state =
        item.status === "paid"
          ? `${formatRub(item.amountKop)}, оплачен`
          : `${formatRub(dueKop(item))}${item.paidKop ? ` (уже внесено ${formatRub(item.paidKop)})` : ""}, ${item.status === "failed" ? "не прошёл" : "по графику"}`;
      lines.push(`${formatDay(item.dueDate)}: ${what}, ${state}`);
    }
  }
  lines.push(enrollment.chargeMode === "auto" ? "Списание с сохранённой карты, за сутки напомню." : "Перед каждым платежом пришлю ссылку.");
  if (enrollment.accessPausedAt) lines.push("Доступ к следующему модулю и чату на паузе до оплаты. Оплаченное остаётся.");
  return lines.join("\n");
}

async function handleChatMember(ctx: Context, sellerId: string): Promise<void> {
  const update = ctx.chatMember;
  if (!update) return;
  const seller = await getSeller(sellerId);
  if (!seller) return;
  const chat = await db
    .select({ courseId: courseChats.courseId })
    .from(courseChats)
    .innerJoin(courses, eq(courses.id, courseChats.courseId))
    .where(and(eq(courseChats.tgChatId, update.chat.id), eq(courses.sellerId, sellerId)));
  const courseId = chat[0]?.courseId;
  if (!courseId) return;
  const user = update.new_chat_member.user;
  const joined = ["member", "restricted"].includes(update.new_chat_member.status) && ["left", "kicked"].includes(update.old_chat_member.status);
  if (!joined || user.is_bot) return;
  const client = await upsertClient(sellerId, user);
  const allowed = await isAllowedMember(courseId, client.id);
  if (!allowed) {
    const api = telegramApi(seller);
    await api?.banChatMember(update.chat.id, user.id, { until_date: Math.floor(Date.now() / 1000) + 60 }).catch(() => undefined);
    await api?.unbanChatMember(update.chat.id, user.id, { only_if_banned: true }).catch(() => undefined);
    await db.insert(events).values({ sellerId, courseId, type: "foreign_join", data: { clientId: client.id } });
    return;
  }
  const enrollment = await activeEnrollment(client.id, courseId);
  if (enrollment && update.invite_link?.invite_link) {
    await db
      .update(inviteLinks)
      .set({ usedAt: new Date() })
      .where(and(eq(inviteLinks.enrollmentId, enrollment.id), eq(inviteLinks.link, update.invite_link.invite_link), isNull(inviteLinks.usedAt)));
    if (await hasFreshInvite(courseId, enrollment.id)) {
      await telegramApi(seller)?.revokeChatInviteLink(update.chat.id, update.invite_link.invite_link).catch(() => undefined);
    }
  }
}

async function handleMyChatMember(ctx: Context, sellerId: string): Promise<void> {
  const update = ctx.myChatMember;
  if (!update) return;
  const member = update.new_chat_member as { status: string; can_invite_users?: boolean; can_restrict_members?: boolean };
  const rows = await db
    .select({ courseId: courseChats.courseId })
    .from(courseChats)
    .innerJoin(courses, eq(courses.id, courseChats.courseId))
    .where(and(eq(courseChats.tgChatId, update.chat.id), eq(courses.sellerId, sellerId)));
  for (const row of rows) {
    await db
      .update(courseChats)
      .set({
        title: "title" in update.chat ? update.chat.title : null,
        botCanInvite: member.status === "administrator" && Boolean(member.can_invite_users),
        botCanRestrict: member.status === "administrator" && Boolean(member.can_restrict_members),
        checkedAt: new Date(),
      })
      .where(eq(courseChats.courseId, row.courseId));
  }
}

export function setupHandlers(bot: Bot, sellerId: string, dedupe: boolean): void {
  if (dedupe) {
    bot.use(async (ctx, next) => {
      if (await markUpdate(sellerId, ctx.update.update_id)) await next();
    });
  }

  bot.on("chat_member", (ctx) => handleChatMember(ctx, sellerId));
  bot.on("my_chat_member", (ctx) => handleMyChatMember(ctx, sellerId));

  // В группах бот молчит: ни ответов, ни команд, ни передачи текста в модель.
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type === "private") await next();
  });
  bot.on("callback_query", async (ctx, next) => {
    if (!ctx.chat || ctx.chat.type === "private") await next();
    else await ctx.answerCallbackQuery();
  });

  const context = async (ctx: Context) => {
    const seller = await getSeller(sellerId);
    if (!seller || !ctx.from) return null;
    const client = await upsertClient(sellerId, ctx.from);
    return { seller, client };
  };

  bot.command("start", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    const payload = ctx.match?.trim() ?? "";
    await recordIncoming(found.seller, found.client, `/start ${payload}`.trim(), `/start`);
    if (payload.startsWith("c_")) {
      const course = await db.query.courses.findFirst({ where: and(eq(courses.sellerId, sellerId), eq(courses.code, payload.slice(2))) });
      if (course) return introduceCourse(found.seller, found.client, course.id);
    }
    const list = await sellerCourses(sellerId);
    if (list.length === 1) return introduceCourse(found.seller, found.client, list[0]!.id);
    await setConversationState(found.client.id, { courseId: undefined });
    return offerCourses(found.seller, found.client);
  });

  bot.command("help", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    await sendToClient(found.seller, found.client, "Я помогаю оплатить курс по модулям в удобном темпе, можно частями — хоть по одному уроку. /my — график и доступ, /lessons — уроки и покупка следующих, /stop_autopay — отключить автосписания. Даты платежей можно поменять: просто напишите, когда удобно.");
  });

  bot.command("my", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    const courseId = await selectedCourse(found.seller, found.client);
    if (!courseId) return offerCourses(found.seller, found.client);
    await sendToClient(found.seller, found.client, await statusText(found.client, courseId), {
      keyboard: new InlineKeyboard().text("Мои уроки", `lessons:${courseId}`),
    });
  });

  bot.command("lessons", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    const courseId = await selectedCourse(found.seller, found.client);
    if (!courseId) return offerCourses(found.seller, found.client);
    await showLessons(found.seller, found.client, courseId);
  });

  bot.command("stop_autopay", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    const courseId = await selectedCourse(found.seller, found.client);
    const enrollment = courseId ? await activeEnrollment(found.client.id, courseId) : undefined;
    if (!enrollment) return void (await sendToClient(found.seller, found.client, "Автосписаний нет."));
    await db.update(enrollments).set({ chargeMode: "link", updatedAt: new Date() }).where(eq(enrollments.id, enrollment.id));
    await db.update(consents).set({ revokedAt: new Date() }).where(and(eq(consents.enrollmentId, enrollment.id), isNull(consents.revokedAt)));
    await sendToClient(found.seller, found.client, "Автосписания отключены. Перед каждым платежом пришлю ссылку на оплату.");
  });

  bot.on("message:contact", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    if (ctx.message.contact.user_id !== ctx.from.id) {
      return void (await sendToClient(found.seller, found.client, "Нужен ваш собственный номер: нажмите кнопку «Отправить телефон для чека»."));
    }
    await onContact(found.seller, found.client, ctx.message.contact.phone_number);
  });

  bot.on(["message:voice", "message:audio", "message:video_note"], async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    await recordIncoming(found.seller, found.client, "[голосовое сообщение]", null);
    await sendToClient(found.seller, found.client, VOICE_REPLY);
  });

  bot.on("message:text", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    const courseId = await selectedCourse(found.seller, found.client);
    if (!courseId) {
      await recordIncoming(found.seller, found.client, ctx.message.text, null);
      return offerCourses(found.seller, found.client);
    }
    await ctx.replyWithChatAction("typing").catch(() => undefined);
    await clientTurn({ seller: found.seller, client: found.client, courseId, userText: ctx.message.text.slice(0, 2000) });
  });

  bot.on("message", async (ctx) => {
    const found = await context(ctx);
    if (!found) return;
    await sendToClient(found.seller, found.client, VOICE_REPLY);
  });

  bot.on("callback_query:data", async (ctx) => {
    const found = await context(ctx);
    if (!found) return void (await ctx.answerCallbackQuery());
    const [action, id, extra] = ctx.callbackQuery.data.split(":");
    let note = "";
    const courseId = (await conversationOf(found.client)).state.courseId;
    if (action === "course" && id) {
      await ctx.answerCallbackQuery();
      return introduceCourse(found.seller, found.client, id, { cover: false });
    }
    // Список уроков, кнопка «Мои уроки» и покупка урока многоразовые: клавиатуру под ними не трогаем.
    if (action === "lessons" && id) {
      await ctx.answerCallbackQuery().catch(() => undefined);
      return showLessons(found.seller, found.client, id);
    }
    if (action === "buy" && id && extra) {
      await ctx.answerCallbackQuery({ text: "Готовлю ссылку" }).catch(() => undefined);
      return onBuy(found.seller, found.client, id, extra);
    }
    if (action === "lesson" && id && extra) {
      const result = await onLesson(found.seller, found.client, id, Number(extra));
      await ctx.answerCallbackQuery({ text: result.note }).catch(() => undefined);
      if (!result.ok) return void (await sendToClient(found.seller, found.client, result.note));
      const rows = ctx.callbackQuery.message?.reply_markup?.inline_keyboard;
      if (rows) {
        const marked = rows.map((row) =>
          row.map((button) =>
            "callback_data" in button && button.callback_data === ctx.callbackQuery.data && !button.text.startsWith(OPENED_MARK)
              ? { ...button, text: `${OPENED_MARK}${button.text}`.slice(0, 64) }
              : button,
          ),
        );
        await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: marked } }).catch(() => undefined);
      }
      return;
    }
    await ctx.answerCallbackQuery({ text: "Принято" }).catch(() => undefined);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    if (action === "consent" && id) note = await onConsent(found.seller, found.client, id);
    else if (action === "accept_plan" && id) note = await onAcceptPlan(found.seller, found.client, id);
    else if (action === "refund_req" && id) note = await onRefundRequest(found.seller, found.client, id);
    else if (action === "pay_now" && courseId) note = await onPayNow(found.seller, found.client, courseId);
    if (note && !["Согласие сохранено.", "Заявка отправлена.", "Готовлю ссылку.", "График принят."].includes(note)) {
      await sendToClient(found.seller, found.client, note);
    }
  });
}
