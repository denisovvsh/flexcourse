import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { config } from "../config.js";
import { pool } from "../db.js";
import { accountFromRequest, authRoutes } from "./auth.js";
import { HttpError, sendError } from "./errors.js";
import { approvalRoutes } from "./routes/approvals.js";
import { clientRoutes } from "./routes/clients.js";
import { courseRoutes } from "./routes/courses.js";
import { demoRoutes } from "./routes/demo.js";
import { inviteRoutes } from "./routes/invites.js";
import { metricsRoutes } from "./routes/metrics.js";
import { sellerRoutes } from "./routes/sellers.js";
import { telegramRoutes } from "./routes/telegram.js";

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL, redact: ["req.headers.cookie", "req.headers.authorization", "req.headers[\"x-telegram-bot-api-secret-token\"]"] },
    bodyLimit: 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "same-origin" } });
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute", allowList: (request) => request.url.startsWith("/tg/") });

  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/")) return;
    if (request.method !== "GET" && request.headers["x-requested-with"] !== "flexcourse") {
      return reply.code(403).send({ error: { code: "CSRF", message: "Запрос без заголовка кабинета" } });
    }
    request.account = await accountFromRequest(request);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return sendError(reply, error);
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION", message: error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: { code: "REQUEST", message: (error as Error).message } });
    request.log.error({ err: error }, "необработанная ошибка");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Внутренняя ошибка" } });
  });

  app.get("/healthz", async () => ({ ok: true, service: "flexcourse-core" }));
  app.get("/readyz", async (_request, reply) => {
    try {
      await pool.query("select 1");
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  await app.register(authRoutes);
  await app.register(sellerRoutes);
  await app.register(courseRoutes);
  await app.register(clientRoutes);
  await app.register(approvalRoutes);
  await app.register(demoRoutes);
  await app.register(metricsRoutes);
  await app.register(inviteRoutes);
  await app.register(telegramRoutes);
  return app;
}
