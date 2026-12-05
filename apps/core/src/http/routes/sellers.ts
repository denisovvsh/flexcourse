import { and, asc, count, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { courses, sellers } from "@flexcourse/db";
import { mask } from "../../crypto.js";
import { db } from "../../db.js";
import { botToken, checkAll, checkBot, checkMcp, checkOpenRouter, mcpToken, openRouterKey, saveSecrets, telegramApi, type SellerRow } from "../../sellers.js";
import { refreshBot } from "../../bot/registry.js";
import { removalSummary, removeSeller } from "../../domain/removal.js";
import { dropConnection } from "../../mcp/client.js";
import { requireAccount, sellerOf } from "../auth.js";
import { conflict } from "../errors.js";

export const IN_FLIGHT_MESSAGE = "Есть платёж в обработке. Дождитесь ответа ЮKassa и удалите снова.";

export function publicSeller(seller: SellerRow, courseCount?: number) {
  return {
    id: seller.id,
    name: seller.name,
    tone: seller.tone,
    isDemo: seller.isDemo,
    botUsername: seller.botUsername,
    botToken: mask(botToken(seller)),
    mcpToken: mask(mcpToken(seller)),
    openRouterKey: mask(openRouterKey(seller)),
    botStatus: seller.botStatus,
    mcpStatus: seller.mcpStatus,
    llmStatus: seller.llmStatus,
    chargeMode: seller.chargeMode,
    capabilities: seller.mcpCapabilities,
    taxSystemCode: seller.taxSystemCode,
    courseCount: courseCount ?? null,
  };
}

export async function sellerRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/sellers", async (request) => {
    const account = requireAccount(request);
    const rows = await db.select().from(sellers).where(eq(sellers.accountId, account.id)).orderBy(asc(sellers.createdAt));
    const counts = await db.select({ sellerId: courses.sellerId, n: count() }).from(courses).groupBy(courses.sellerId);
    return rows.map((seller) => publicSeller(seller, counts.find((row) => row.sellerId === seller.id)?.n ?? 0));
  });

  app.post("/api/sellers", async (request) => {
    const account = requireAccount(request);
    const body = z.object({ name: z.string().trim().min(2).max(120) }).parse(request.body);
    const [seller] = await db.insert(sellers).values({ accountId: account.id, name: body.name }).returning();
    return publicSeller(seller!, 0);
  });

  app.get("/api/sellers/:sellerId", async (request) => publicSeller(await sellerOf(request, (request.params as { sellerId: string }).sellerId)));

  app.patch("/api/sellers/:sellerId", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const body = z
      .object({ name: z.string().trim().min(2).max(120).optional(), tone: z.string().max(1000).optional(), taxSystemCode: z.number().int().min(1).max(6).optional() })
      .parse(request.body);
    const [updated] = await db.update(sellers).set({ ...body, updatedAt: new Date() }).where(eq(sellers.id, seller.id)).returning();
    return publicSeller(updated!);
  });

  app.put("/api/sellers/:sellerId/secrets", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const body = z
      .object({
        botToken: z.string().trim().regex(/^\d+:[\w-]{30,}$/, "токен бота вида 123456:ABC...").optional().or(z.literal("")),
        mcpToken: z.string().trim().min(10).max(4000).optional().or(z.literal("")),
        openRouterKey: z.string().trim().min(10).max(400).optional().or(z.literal("")),
      })
      .parse(request.body);
    await saveSecrets(seller, { botToken: body.botToken || undefined, mcpToken: body.mcpToken || undefined, openRouterKey: body.openRouterKey || undefined });
    const fresh = (await db.query.sellers.findFirst({ where: eq(sellers.id, seller.id) }))!;
    const checks: Record<string, unknown> = {};
    if (body.botToken) {
      checks.bot = await checkBot(fresh);
      await refreshBot(seller.id);
    }
    if (body.mcpToken) checks.mcp = await checkMcp(fresh).then(({ tools: _tools, ...rest }) => rest);
    if (body.openRouterKey) checks.llm = await checkOpenRouter(fresh);
    const after = (await db.query.sellers.findFirst({ where: eq(sellers.id, seller.id) }))!;
    return { seller: publicSeller(after), checks };
  });

  app.get("/api/sellers/:sellerId/removal", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    return removalSummary({ sellerIds: [seller.id] });
  });

  app.delete("/api/sellers/:sellerId", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    if ((await removalSummary({ sellerIds: [seller.id] })).inFlight) throw conflict(IN_FLIGHT_MESSAGE, "PAYMENT_IN_FLIGHT");
    const api = telegramApi(seller);
    const botShared = seller.botId ? await db.query.sellers.findFirst({ where: and(eq(sellers.botId, seller.botId), ne(sellers.id, seller.id)) }) : undefined;
    await removeSeller(seller.id);
    await refreshBot(seller.id);
    dropConnection(seller.id);
    if (api && !botShared) await api.deleteWebhook().catch(() => undefined);
    return { ok: true };
  });

  app.post("/api/sellers/:sellerId/check", async (request) => {
    const seller = await sellerOf(request, (request.params as { sellerId: string }).sellerId);
    const checks = await checkAll(seller);
    await refreshBot(seller.id);
    const after = (await db.query.sellers.findFirst({ where: eq(sellers.id, seller.id) }))!;
    return { seller: publicSeller(after), checks };
  });
}
