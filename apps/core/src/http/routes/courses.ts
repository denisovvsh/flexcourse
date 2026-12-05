import { and, asc, count, desc, eq, inArray, sql, sum } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  approvals,
  clients,
  courseChats,
  courseCovers,
  courseModules,
  courses,
  enrollments,
  lessons,
  llmCalls,
  mcpLog,
  payments,
  receipts,
  refunds,
  rescueCases,
  scheduleItems,
} from "@flexcourse/db";
import { CourseDraftSchema, PacePolicySchema, RefundMethodSchema, forbiddenHits, partsMatchCourse, rubToKop } from "@flexcourse/shared";
import { localDate, nowFor } from "../../clock.js";
import { db } from "../../db.js";
import { telegramApi } from "../../sellers.js";
import { dueKop, loadCourse, timezoneOf } from "../../domain/context.js";
import { parsePhrase, saveDraft } from "../../domain/onboarding.js";
import { removalSummary, removeCourse } from "../../domain/removal.js";
import { COVER, coverMeta, coverPath, coverProblem, jpegSize } from "../../domain/cover.js";
import { courseOf, sellerOf } from "../auth.js";
import { conflict, notFound, unprocessable } from "../errors.js";
import { IN_FLIGHT_MESSAGE } from "./sellers.js";

export async function courseRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/sellers/:sellerId/courses", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const rows = await db.select().from(courses).where(eq(courses.sellerId, seller.id)).orderBy(asc(courses.createdAt));
    const covers = rows.length
      ? await db
          .select({ courseId: courseCovers.courseId, width: courseCovers.width, height: courseCovers.height, updatedAt: courseCovers.updatedAt })
          .from(courseCovers)
          .where(inArray(courseCovers.courseId, rows.map((row) => row.id)))
      : [];
    return rows.map((row) => {
      const cover = covers.find((item) => item.courseId === row.id);
      return { ...row, cover: cover ? { width: cover.width, height: cover.height, url: coverPath(row.id, cover.updatedAt) } : null };
    });
  });

  app.post("/api/sellers/:sellerId/courses/parse", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const { phrase } = z.object({ phrase: z.string().trim().min(10).max(1500) }).parse(request.body);
    const started = Date.now();
    const result = await parsePhrase(seller, phrase);
    if (!result.ok) throw unprocessable(result.reason + (result.terms?.length ? ` (${result.terms.join(", ")})` : ""), result.code);
    return { draft: result.draft, elapsedMs: Date.now() - started };
  });

  app.post("/api/sellers/:sellerId/courses", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const body = z.object({ phrase: z.string().max(1500).default(""), draft: CourseDraftSchema, vatCode: z.number().int().min(1).max(12).default(1) }).parse(request.body);
    const total = body.draft.modules.reduce((acc, module) => acc + rubToKop(module.price_rub), 0);
    if (total !== rubToKop(body.draft.price_rub)) throw unprocessable("Сумма частей не равна цене курса", "SUM_MISMATCH");
    const hits = forbiddenHits(`${body.draft.title} ${body.draft.description}`);
    if (hits.length) throw unprocessable(`В тексте курса слова, которых нет в продукте: ${hits.join(", ")}`, "LEXICON");
    return saveDraft(seller, body.draft, { vatCode: body.vatCode, phrase: body.phrase });
  });

  app.get("/api/courses/:courseId", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const bundle = (await loadCourse(course.id))!;
    const chat = await db.query.courseChats.findFirst({ where: eq(courseChats.courseId, course.id) });
    const cover = await coverMeta(course.id);
    return {
      ...course,
      sellerName: seller.name,
      botUsername: seller.botUsername,
      deepLink: seller.botUsername ? `https://t.me/${seller.botUsername}?start=c_${course.code}` : null,
      modules: bundle.modules,
      lessons: bundle.lessons,
      chat: chat ?? null,
      cover: cover ? { width: cover.width, height: cover.height, url: coverPath(course.id, cover.updatedAt) } : null,
    };
  });

  // Обложку кабинет присылает уже обрезанной: тело запроса — сам JPEG, без base64.
  app.addContentTypeParser("image/jpeg", { parseAs: "buffer", bodyLimit: COVER.maxBytes }, (_request, body, done) => done(null, body));

  app.put("/api/courses/:courseId/cover", { bodyLimit: COVER.maxBytes }, async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const image = request.body;
    const size = Buffer.isBuffer(image) ? jpegSize(image) : null;
    if (!size) throw unprocessable("Нужна картинка JPEG", "COVER_TYPE");
    const problem = coverProblem(size);
    if (problem) throw unprocessable(problem, "COVER_SIZE");
    const values = { image: image as Buffer, width: size.width, height: size.height, tgFileId: null, updatedAt: new Date() };
    await db.insert(courseCovers).values({ courseId: course.id, ...values }).onConflictDoUpdate({ target: courseCovers.courseId, set: values });
    return { width: size.width, height: size.height, url: coverPath(course.id, values.updatedAt) };
  });

  app.get("/api/courses/:courseId/cover", async (request, reply) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const [row] = await db.select({ image: courseCovers.image }).from(courseCovers).where(eq(courseCovers.courseId, course.id));
    if (!row) throw notFound("Обложки нет");
    return reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=31536000, immutable").send(row.image);
  });

  app.delete("/api/courses/:courseId/cover", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    await db.delete(courseCovers).where(eq(courseCovers.courseId, course.id));
    return { ok: true };
  });

  app.get("/api/courses/:courseId/removal", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    return removalSummary({ courseIds: [course.id] });
  });

  app.delete("/api/courses/:courseId", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    if ((await removalSummary({ courseIds: [course.id] })).inFlight) throw conflict(IN_FLIGHT_MESSAGE, "PAYMENT_IN_FLIGHT");
    await removeCourse(course.id);
    return { ok: true, sellerId: course.sellerId };
  });

  app.patch("/api/courses/:courseId", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z
      .object({
        title: z.string().trim().min(2).max(160).optional(),
        description: z.string().max(4000).optional(),
        story: z.string().max(4000).optional(),
        vatCode: z.number().int().min(1).max(12).optional(),
        receiptItemName: z.string().min(1).max(128).optional(),
        refundMethod: RefundMethodSchema.optional(),
        durationWeeks: z.number().int().min(1).max(104).optional(),
      })
      .parse(request.body);
    const hits = forbiddenHits(`${body.title ?? ""} ${body.description ?? ""} ${body.story ?? ""}`);
    if (hits.length) throw unprocessable(`Слова, которых нет в продукте: ${hits.join(", ")}`, "LEXICON");
    const [updated] = await db.update(courses).set(body).where(eq(courses.id, course.id)).returning();
    return updated;
  });

  app.put("/api/courses/:courseId/modules", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z
      .object({ priceRub: z.number().positive(), modules: z.array(z.object({ title: z.string().min(1).max(160), priceRub: z.number().positive(), units: z.number().int().min(1).default(1) })).min(1).max(24) })
      .parse(request.body);
    const kops = body.modules.map((module) => rubToKop(module.priceRub));
    if (!partsMatchCourse(kops, rubToKop(body.priceRub))) throw unprocessable("Сумма частей не равна цене курса", "SUM_MISMATCH");
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(enrollments).where(eq(enrollments.courseId, course.id));
    if (n > 0) throw unprocessable("У курса уже есть записи: части менять нельзя, создайте новый курс", "HAS_ENROLLMENTS");
    await db.transaction(async (tx) => {
      await tx.delete(courseModules).where(eq(courseModules.courseId, course.id));
      await tx.insert(courseModules).values(body.modules.map((module, index) => ({ courseId: course.id, position: index + 1, title: module.title, priceKop: kops[index]!, units: module.units })));
      await tx.update(courses).set({ priceKop: rubToKop(body.priceRub) }).where(eq(courses.id, course.id));
    });
    return (await loadCourse(course.id))!.modules;
  });

  app.put("/api/courses/:courseId/lessons", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z
      .object({
        lessons: z
          .array(
            z.object({
              title: z.string().min(1).max(200),
              body: z.string().max(4000).default(""),
              materialUrl: z.string().url().max(500).nullable().optional(),
              modulePosition: z.number().int().min(1),
              isFree: z.boolean().default(false),
            }),
          )
          .max(200),
      })
      .parse(request.body);
    await db.transaction(async (tx) => {
      await tx.delete(lessons).where(eq(lessons.courseId, course.id));
      if (body.lessons.length) {
        await tx.insert(lessons).values(
          body.lessons.map((lesson, index) => ({
            courseId: course.id,
            position: index + 1,
            title: lesson.title,
            body: lesson.body,
            materialUrl: lesson.materialUrl ?? null,
            modulePosition: lesson.modulePosition,
            isFree: lesson.isFree,
          })),
        );
      }
    });
    return (await loadCourse(course.id))!.lessons;
  });

  app.put("/api/courses/:courseId/policy", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z.object({ pace: PacePolicySchema, paceText: z.string().max(4000).optional() }).parse(request.body);
    const [updated] = await db
      .update(courses)
      .set({ pacePolicy: body.pace as unknown as Record<string, unknown>, ...(body.paceText !== undefined ? { paceText: body.paceText } : {}) })
      .where(eq(courses.id, course.id))
      .returning();
    return updated;
  });

  app.put("/api/courses/:courseId/chat", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const body = z.object({ chatId: z.union([z.string().regex(/^-?\d+$/), z.number().int()]).nullable() }).parse(request.body);
    if (body.chatId === null) {
      await db.delete(courseChats).where(eq(courseChats.courseId, course.id));
      return { chat: null };
    }
    const chatId = Number(body.chatId);
    const api = telegramApi(seller);
    let title: string | null = null;
    let canInvite = false;
    let canRestrict = false;
    if (api && seller.botId) {
      try {
        const chat = await api.getChat(chatId);
        title = "title" in chat ? (chat.title ?? null) : null;
        const member = (await api.getChatMember(chatId, seller.botId)) as { status: string; can_invite_users?: boolean; can_restrict_members?: boolean };
        canInvite = member.status === "administrator" && Boolean(member.can_invite_users);
        canRestrict = member.status === "administrator" && Boolean(member.can_restrict_members);
      } catch {
        throw unprocessable("Бот не видит эту группу: добавьте его администратором с правами приглашать и блокировать", "CHAT_UNAVAILABLE");
      }
    }
    const values = { courseId: course.id, tgChatId: chatId, title, botCanInvite: canInvite, botCanRestrict: canRestrict, checkedAt: new Date() };
    await db.insert(courseChats).values(values).onConflictDoUpdate({ target: courseChats.courseId, set: values });
    return { chat: values, warning: canInvite && canRestrict ? null : "У бота нет прав приглашать и блокировать: доступ в группу работать не будет" };
  });

  app.get("/api/courses/:courseId/today", async (request) => {
    const { course, seller } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const timezone = await timezoneOf(seller);
    const now = nowFor(seller);
    const today = localDate(now, timezone);
    const upcoming = await db
      .select({ item: scheduleItems, enrollment: enrollments, client: clients })
      .from(scheduleItems)
      .innerJoin(enrollments, eq(enrollments.id, scheduleItems.enrollmentId))
      .innerJoin(clients, eq(clients.id, enrollments.clientId))
      .where(and(eq(enrollments.courseId, course.id), inArray(scheduleItems.status, ["scheduled", "notified", "charging", "failed", "rescue", "unpaid"])))
      .orderBy(asc(scheduleItems.dueDate))
      .limit(30);
    const [pendingApprovals, saved, paused] = await Promise.all([
      db.select({ n: count() }).from(approvals).where(and(eq(approvals.courseId, course.id), eq(approvals.status, "pending"))),
      db
        .select({ total: sum(rescueCases.savedKop), atRisk: sum(rescueCases.amountKop) })
        .from(rescueCases)
        .innerJoin(enrollments, eq(enrollments.id, rescueCases.enrollmentId))
        .where(eq(enrollments.courseId, course.id)),
      db.select({ n: count() }).from(enrollments).where(and(eq(enrollments.courseId, course.id), sql`${enrollments.accessPausedAt} is not null`)),
    ]);
    return {
      today,
      now: now.toISOString(),
      demoClock: seller.isDemo ? seller.demoClock : null,
      isDemoCourse: course.isDemo,
      upcoming: upcoming.map((row) => ({
        itemId: row.item.id,
        clientId: row.client.id,
        clientName: row.client.firstName,
        enrollmentNumber: row.enrollment.number,
        dueDate: row.item.dueDate,
        amountKop: dueKop(row.item),
        modules: row.item.modulePositions,
        status: row.item.status,
      })),
      pendingApprovals: pendingApprovals[0]?.n ?? 0,
      savedKop: Number(saved[0]?.total ?? 0),
      atRiskKop: Number(saved[0]?.atRisk ?? 0),
      pausedAccess: paused[0]?.n ?? 0,
    };
  });

  app.get("/api/courses/:courseId/clients", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const rows = await db
      .select({ enrollment: enrollments, client: clients })
      .from(enrollments)
      .innerJoin(clients, eq(clients.id, enrollments.clientId))
      .where(eq(enrollments.courseId, course.id))
      .orderBy(desc(enrollments.updatedAt));
    const next = rows.length
      ? await db
          .select()
          .from(scheduleItems)
          .where(and(inArray(scheduleItems.enrollmentId, rows.map((row) => row.enrollment.id)), inArray(scheduleItems.status, ["scheduled", "notified", "charging", "failed", "rescue", "unpaid"])))
          .orderBy(asc(scheduleItems.dueDate))
      : [];
    return rows.map((row) => {
      const upcoming = next.find((item) => item.enrollmentId === row.enrollment.id);
      return {
        clientId: row.client.id,
        enrollmentId: row.enrollment.id,
        number: row.enrollment.number,
        name: row.client.firstName || row.client.tgUsername || "Клиент",
        username: row.client.tgUsername,
        status: row.enrollment.status,
        paidKop: row.enrollment.paidKop,
        refundedKop: row.enrollment.refundedKop,
        priceKop: course.priceKop,
        accessPaused: Boolean(row.enrollment.accessPausedAt),
        nextDue: upcoming ? { date: upcoming.dueDate, amountKop: dueKop(upcoming), status: upcoming.status } : null,
      };
    });
  });

  app.get("/api/courses/:courseId/payments", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const { type } = z.object({ type: z.enum(["payments", "refunds", "receipts"]).default("payments") }).parse(request.query);
    const base = db.select({ id: enrollments.id }).from(enrollments).where(eq(enrollments.courseId, course.id));
    if (type === "payments") {
      return db
        .select({ payment: payments, clientName: clients.firstName, number: enrollments.number })
        .from(payments)
        .innerJoin(enrollments, eq(enrollments.id, payments.enrollmentId))
        .innerJoin(clients, eq(clients.id, enrollments.clientId))
        .where(inArray(payments.enrollmentId, base))
        .orderBy(desc(payments.createdAt))
        .then((rows) => rows.map((row) => ({ ...row.payment, confirmationUrl: undefined, paymentMethodId: undefined, clientName: row.clientName, number: row.number })));
    }
    if (type === "refunds") {
      return db
        .select({ refund: refunds, clientName: clients.firstName, number: enrollments.number })
        .from(refunds)
        .innerJoin(enrollments, eq(enrollments.id, refunds.enrollmentId))
        .innerJoin(clients, eq(clients.id, enrollments.clientId))
        .where(inArray(refunds.enrollmentId, base))
        .orderBy(desc(refunds.createdAt))
        .then((rows) => rows.map((row) => ({ ...row.refund, clientName: row.clientName, number: row.number })));
    }
    const paymentIds = db.select({ id: payments.id }).from(payments).where(inArray(payments.enrollmentId, base));
    const refundIds = db.select({ id: refunds.id }).from(refunds).where(inArray(refunds.enrollmentId, base));
    return db
      .select()
      .from(receipts)
      .where(sql`${receipts.paymentId} in (${paymentIds}) or ${receipts.refundId} in (${refundIds})`)
      .orderBy(desc(receipts.createdAt));
  });

  app.get("/api/courses/:courseId/logs", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const { kind, after } = z.object({ kind: z.enum(["mcp", "llm"]).default("mcp"), after: z.coerce.number().int().default(0) }).parse(request.query);
    if (kind === "mcp") {
      return db.select().from(mcpLog).where(and(eq(mcpLog.courseId, course.id), sql`${mcpLog.id} > ${after}`)).orderBy(desc(mcpLog.id)).limit(200);
    }
    return db.select().from(llmCalls).where(and(eq(llmCalls.courseId, course.id), sql`${llmCalls.id} > ${after}`)).orderBy(desc(llmCalls.id)).limit(200);
  });
}
