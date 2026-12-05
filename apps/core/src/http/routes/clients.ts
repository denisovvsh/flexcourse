import { and, asc, desc, eq, sql, sum } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { approvals, clients, conversations, enrollments, llmCalls, messages, mcpLog, payments, plans, refunds, scheduleItems, sellers } from "@flexcourse/db";
import { db } from "../../db.js";
import { sendToClient } from "../../bot/send.js";
import { requireAccount } from "../auth.js";
import { notFound } from "../errors.js";

async function clientOf(request: FastifyRequest, clientId: string) {
  const account = requireAccount(request);
  if (!z.string().uuid().safeParse(clientId).success) throw notFound("Нет клиента");
  const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
  const seller = client ? await db.query.sellers.findFirst({ where: and(eq(sellers.id, client.sellerId), eq(sellers.accountId, account.id)) }) : undefined;
  if (!client || !seller) throw notFound("Нет клиента");
  return { client, seller };
}

export async function clientRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/clients/:clientId", async (request) => {
    const { client, seller } = await clientOf(request, (request.params as { clientId: string }).clientId);
    const { courseId } = z.object({ courseId: z.string().uuid().optional() }).parse(request.query);
    const enrollmentRows = await db
      .select()
      .from(enrollments)
      .where(and(eq(enrollments.clientId, client.id), courseId ? eq(enrollments.courseId, courseId) : sql`true`))
      .orderBy(desc(enrollments.createdAt));
    const enrollment = enrollmentRows[0] ?? null;
    const [messageRows, tokenRows, planRows, paymentRows, refundRows, approvalRows, conversation] = await Promise.all([
      db.select().from(messages).where(eq(messages.clientId, client.id)).orderBy(asc(messages.createdAt)).limit(300),
      db
        .select({ tokensIn: sum(llmCalls.tokensIn), tokensOut: sum(llmCalls.tokensOut), cost: sum(llmCalls.costUsd), calls: sql<number>`count(*)` })
        .from(llmCalls)
        .where(eq(llmCalls.clientId, client.id)),
      enrollment ? db.select().from(plans).where(eq(plans.enrollmentId, enrollment.id)).orderBy(asc(plans.version)) : [],
      enrollment ? db.select().from(payments).where(eq(payments.enrollmentId, enrollment.id)).orderBy(desc(payments.createdAt)) : [],
      enrollment ? db.select().from(refunds).where(eq(refunds.enrollmentId, enrollment.id)).orderBy(desc(refunds.createdAt)) : [],
      enrollment ? db.select().from(approvals).where(and(eq(approvals.enrollmentId, enrollment.id), eq(approvals.status, "pending"))) : [],
      db.query.conversations.findFirst({ where: eq(conversations.clientId, client.id) }),
    ]);
    const items = enrollment ? await db.select().from(scheduleItems).where(eq(scheduleItems.enrollmentId, enrollment.id)).orderBy(asc(scheduleItems.seq)) : [];
    return {
      client: { id: client.id, name: client.firstName, username: client.tgUsername, isBlocked: client.isBlocked, hasPhone: Boolean(client.phoneEnc), handoff: conversation?.handoff ?? false },
      seller: { id: seller.id, name: seller.name, botUsername: seller.botUsername },
      enrollment,
      messages: messageRows.map((row) => ({ id: row.id, direction: row.direction, author: row.author, body: row.body, createdAt: row.createdAt })),
      tokens: {
        in: Number(tokenRows[0]?.tokensIn ?? 0),
        out: Number(tokenRows[0]?.tokensOut ?? 0),
        costUsd: Number(tokenRows[0]?.cost ?? 0),
        calls: Number(tokenRows[0]?.calls ?? 0),
      },
      plans: planRows
        .filter((plan) => plan.status !== "draft")
        .map((plan) => ({ id: plan.id, version: plan.version, kind: plan.kind, status: plan.status, items: plan.items, createdAt: plan.createdAt })),
      scheduleItems: items,
      payments: paymentRows.map((row) => ({ id: row.id, kind: row.kind, amountKop: row.amountKop, status: row.status, ykId: row.ykId, createdAt: row.createdAt })),
      refunds: refundRows,
      approvals: approvalRows,
    };
  });

  app.get("/api/clients/:clientId/log", async (request) => {
    const { client } = await clientOf(request, (request.params as { clientId: string }).clientId);
    const { after } = z.object({ after: z.coerce.number().int().default(0) }).parse(request.query);
    const rows = await db
      .select()
      .from(mcpLog)
      .where(and(eq(mcpLog.clientId, client.id), sql`${mcpLog.id} > ${after}`))
      .orderBy(asc(mcpLog.id))
      .limit(200);
    return rows.map((row) => ({
      id: row.id,
      stepId: row.stepId,
      refStepId: row.refStepId,
      phase: row.phase,
      actor: row.actor,
      tool: row.tool,
      status: row.status,
      summary: row.summary,
      via: row.via,
      durationMs: row.durationMs,
      createdAt: row.createdAt,
    }));
  });

  app.post("/api/clients/:clientId/reply", async (request) => {
    const { client, seller } = await clientOf(request, (request.params as { clientId: string }).clientId);
    const { text } = z.object({ text: z.string().trim().min(1).max(3000) }).parse(request.body);
    const messageId = await sendToClient(seller, client, text, { author: "owner" });
    return { ok: true, delivered: messageId !== null };
  });

  app.post("/api/clients/:clientId/handoff", async (request) => {
    const { client } = await clientOf(request, (request.params as { clientId: string }).clientId);
    const { handoff } = z.object({ handoff: z.boolean() }).parse(request.body);
    await db.update(conversations).set({ handoff }).where(eq(conversations.clientId, client.id));
    return { ok: true, handoff };
  });
}
