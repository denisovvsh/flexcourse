import type { FastifyInstance } from "fastify";
import type { Update } from "grammy/types";
import { z } from "zod";
import { config } from "../../config.js";
import { safeEqual } from "../../crypto.js";
import { getSeller, webhookSecret } from "../../sellers.js";
import { markUpdate } from "../../bot/handlers.js";
import { handleWebhookUpdate } from "../../bot/registry.js";

export async function telegramRoutes(app: FastifyInstance): Promise<void> {
  app.post("/tg/:sellerId", async (request, reply) => {
    const { sellerId } = request.params as { sellerId: string };
    if (!z.string().uuid().safeParse(sellerId).success) return reply.code(404).send({ ok: false });
    const seller = await getSeller(sellerId);
    if (!seller) return reply.code(404).send({ ok: false });
    const expected = webhookSecret(seller);
    const header = request.headers["x-telegram-bot-api-secret-token"];
    if (!expected || typeof header !== "string" || !safeEqual(header, expected)) return reply.code(401).send({ ok: false });
    const update = request.body as Update;
    if (!update || typeof update.update_id !== "number") return reply.code(400).send({ ok: false });
    if (!(await markUpdate(seller.id, update.update_id))) return { ok: true, duplicate: true };
    const work = handleWebhookUpdate(seller, update).catch((error) => request.log.error({ err: error }, "обработка апдейта"));
    if (config.NODE_ENV === "test") await work;
    return { ok: true };
  });
}
