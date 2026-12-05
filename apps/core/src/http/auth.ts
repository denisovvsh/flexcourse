import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { accounts, courses, sellers, sessions } from "@flexcourse/db";
import { config } from "../config.js";
import { hmac, randomToken } from "../crypto.js";
import { db } from "../db.js";
import { HttpError, notFound } from "./errors.js";

export type Account = typeof accounts.$inferSelect;

declare module "fastify" {
  interface FastifyRequest {
    account?: Account;
  }
}

const COOKIE = "sid";

export async function accountFromRequest(request: FastifyRequest): Promise<Account | undefined> {
  const token = request.cookies[COOKIE];
  if (!token) return undefined;
  const row = await db.query.sessions.findFirst({
    where: and(eq(sessions.tokenHash, hmac(token)), gt(sessions.expiresAt, new Date())),
  });
  if (!row) return undefined;
  return db.query.accounts.findFirst({ where: eq(accounts.id, row.accountId) });
}

export function requireAccount(request: FastifyRequest): Account {
  if (!request.account) throw new HttpError(401, "UNAUTHORIZED", "Войдите по токену");
  return request.account;
}

export async function sellerOf(request: FastifyRequest, sellerId: string) {
  const account = requireAccount(request);
  if (!z.string().uuid().safeParse(sellerId).success) throw notFound("Нет продавца");
  const seller = await db.query.sellers.findFirst({ where: and(eq(sellers.id, sellerId), eq(sellers.accountId, account.id)) });
  if (!seller) throw notFound("Нет продавца");
  return seller;
}

export async function courseOf(request: FastifyRequest, courseId: string) {
  const account = requireAccount(request);
  if (!z.string().uuid().safeParse(courseId).success) throw notFound("Нет курса");
  const course = await db.query.courses.findFirst({ where: eq(courses.id, courseId) });
  if (!course) throw notFound("Нет курса");
  const seller = await db.query.sellers.findFirst({ where: and(eq(sellers.id, course.sellerId), eq(sellers.accountId, account.id)) });
  if (!seller) throw notFound("Нет курса");
  return { course, seller };
}

export async function startSession(reply: FastifyReply, accountId: string): Promise<void> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 86_400_000);
  await db.insert(sessions).values({ accountId, tokenHash: hmac(token), expiresAt });
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.isProduction,
    expires: expiresAt,
  });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = z.object({ token: z.string().min(8).max(200) }).safeParse(request.body);
      if (!body.success) throw new HttpError(401, "BAD_TOKEN", "Токен не подошёл");
      const account = await db.query.accounts.findFirst({ where: eq(accounts.loginTokenHash, hmac(body.data.token.trim())) });
      if (!account) throw new HttpError(401, "BAD_TOKEN", "Токен не подошёл");
      await startSession(reply, account.id);
      return { id: account.id, name: account.name, timezone: account.timezone };
    },
  );

  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies[COOKIE];
    if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hmac(token)));
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (request) => {
    const account = requireAccount(request);
    return { id: account.id, name: account.name, timezone: account.timezone, ownerTgId: account.ownerTgId };
  });
}
