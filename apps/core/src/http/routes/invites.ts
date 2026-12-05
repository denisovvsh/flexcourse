import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { accountInvites, accounts } from "@flexcourse/db";
import { config } from "../../config.js";
import { hmac, randomToken } from "../../crypto.js";
import { db } from "../../db.js";
import { requireAccount, startSession } from "../auth.js";
import { HttpError } from "../errors.js";

const TTL_DAYS = 7;
const codeSchema = z.string().regex(/^[\w-]{20,80}$/);

function inviteStatus(row: typeof accountInvites.$inferSelect): "used" | "expired" | "active" {
  if (row.usedAt) return "used";
  return row.expiresAt.getTime() < Date.now() ? "expired" : "active";
}

async function findActive(code: string) {
  const parsed = codeSchema.safeParse(code);
  if (!parsed.success) return undefined;
  return db.query.accountInvites.findFirst({
    where: and(eq(accountInvites.codeHash, hmac(parsed.data)), isNull(accountInvites.usedAt), gt(accountInvites.expiresAt, new Date())),
  });
}

export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/invites", async (request) => {
    const account = requireAccount(request);
    const rows = await db.select().from(accountInvites).where(eq(accountInvites.createdBy, account.id)).orderBy(desc(accountInvites.createdAt)).limit(50);
    return rows.map((row) => ({ id: row.id, name: row.name, status: inviteStatus(row), createdAt: row.createdAt, expiresAt: row.expiresAt, usedAt: row.usedAt }));
  });

  app.post("/api/invites", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const account = requireAccount(request);
    const { name } = z.object({ name: z.string().trim().min(2).max(120) }).parse(request.body);
    const code = randomToken(24);
    const expiresAt = new Date(Date.now() + TTL_DAYS * 86_400_000);
    await db.insert(accountInvites).values({ createdBy: account.id, name, codeHash: hmac(code), expiresAt });
    return { link: `${config.PUBLIC_BASE_URL}/join/${code}`, expiresAt };
  });

  app.get("/api/join/:code", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const invite = await findActive((request.params as { code: string }).code);
    if (!invite) throw new HttpError(410, "INVITE_GONE", "Ссылка уже использована или устарела. Попросите новую.");
    return { name: invite.name, expiresAt: invite.expiresAt };
  });

  app.post("/api/join/:code", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const code = (request.params as { code: string }).code;
    const { name } = z.object({ name: z.string().trim().min(2).max(120) }).parse(request.body);
    if (!codeSchema.safeParse(code).success) throw new HttpError(410, "INVITE_GONE", "Ссылка уже использована или устарела. Попросите новую.");
    const token = randomToken(18);
    const account = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(accountInvites)
        .set({ usedAt: new Date() })
        .where(and(eq(accountInvites.codeHash, hmac(code)), isNull(accountInvites.usedAt), gt(accountInvites.expiresAt, new Date())))
        .returning();
      if (!claimed) return null;
      const [created] = await tx.insert(accounts).values({ name, loginTokenHash: hmac(token) }).returning();
      await tx.update(accountInvites).set({ usedBy: created!.id }).where(eq(accountInvites.id, claimed.id));
      return created!;
    });
    if (!account) throw new HttpError(410, "INVITE_GONE", "Ссылка уже использована или устарела. Попросите новую.");
    await startSession(reply, account.id);
    return { account: { id: account.id, name: account.name, timezone: account.timezone }, token };
  });
}
