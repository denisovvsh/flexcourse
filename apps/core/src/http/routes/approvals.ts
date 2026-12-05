import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { approvals, clients, enrollments, plans } from "@flexcourse/db";
import { db } from "../../db.js";
import { approve, reject } from "../../domain/refunds.js";
import { courseOf, requireAccount } from "../auth.js";
import { HttpError, notFound } from "../errors.js";

export async function approvalRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/courses/:courseId/approvals", async (request) => {
    const { course } = await courseOf(request, (request.params as { courseId: string }).courseId);
    const { status } = z.object({ status: z.enum(["pending", "all"]).default("pending") }).parse(request.query);
    const rows = await db
      .select({ approval: approvals, clientName: clients.firstName, clientId: clients.id, number: enrollments.number, currentPlanId: enrollments.currentPlanId })
      .from(approvals)
      .innerJoin(enrollments, eq(enrollments.id, approvals.enrollmentId))
      .innerJoin(clients, eq(clients.id, enrollments.clientId))
      .where(and(eq(approvals.courseId, course.id), status === "pending" ? eq(approvals.status, "pending") : undefined))
      .orderBy(desc(approvals.createdAt));
    const out = [];
    for (const row of rows) {
      let before = null;
      let after = null;
      if (row.approval.kind === "plan") {
        const proposed = await db.query.plans.findFirst({ where: eq(plans.id, String(row.approval.payload.planId ?? "")) });
        const current = row.currentPlanId ? await db.query.plans.findFirst({ where: eq(plans.id, row.currentPlanId) }) : undefined;
        after = proposed ? { items: proposed.items, violations: (proposed.validation as { violations?: unknown }).violations ?? [] } : null;
        before = current ? { items: current.items } : null;
      }
      out.push({ ...row.approval, clientName: row.clientName, clientId: row.clientId, number: row.number, before, after });
    }
    return out;
  });

  app.post("/api/approvals/:approvalId/approve", async (request) => {
    const account = requireAccount(request);
    const { approvalId } = request.params as { approvalId: string };
    if (!z.string().uuid().safeParse(approvalId).success) throw notFound("Нет заявки");
    const result = await approve(approvalId, account.id);
    if (!result) throw notFound("Нет заявки");
    if (!result.ok) throw new HttpError(result.code === "ALREADY_DECIDED" ? 409 : 422, result.code, result.message);
    return result;
  });

  app.post("/api/approvals/:approvalId/reject", async (request) => {
    const account = requireAccount(request);
    const { approvalId } = request.params as { approvalId: string };
    if (!z.string().uuid().safeParse(approvalId).success) throw notFound("Нет заявки");
    const result = await reject(approvalId, account.id);
    if (!result) throw notFound("Нет заявки");
    if (!result.ok) throw new HttpError(409, result.code, result.message);
    return result;
  });
}
