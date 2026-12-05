import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { guardClientText, reviewCreatePayment, reviewRefund, refundQuote } from "@flexcourse/shared";
import { env } from "./env.js";
import { callMcp, fakeMcp } from "./mcp.js";
import { protectText } from "./pii.js";
import { Store, mask, rubToKop, type Course, type Seller } from "./store.js";
import { newId } from "./crypto.js";
import { handleUpdate } from "./flow.js";

const store = new Store();
store.load();
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

app.get("/healthz", async () => ({ ok: true, service: "flexcourse" }));
app.get("/readyz", async () => ({ ok: true }));

function sessionAccount(request: { headers: { cookie?: string } }) {
  const cookie = request.headers.cookie ?? "";
  const token = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("flex="))?.slice(5);
  if (!token) return;
  return store.accountBySession(decodeURIComponent(token));
}

app.post("/api/auth/token", async (request, reply) => {
  const body = request.body as { token?: string };
  const session = store.login(body.token ?? "");
  if (!session) return reply.code(401).send({ error: "неверный токен" });
  reply.header("set-cookie", `flex=${encodeURIComponent(session)}; Path=/; HttpOnly; SameSite=Lax`);
  return { ok: true };
});

app.get("/api/sellers", async (request, reply) => {
  const account = sessionAccount(request);
  if (!account) return reply.code(401).send({ error: "войдите" });
  return store.sellersOf(account.id).map(publicSeller);
});

app.post("/api/sellers", async (request, reply) => {
  const account = sessionAccount(request);
  if (!account) return reply.code(401).send({ error: "войдите" });
  const body = request.body as { name?: string };
  return publicSeller(store.addSeller(account.id, body.name || "Новый продавец"));
});

app.post("/api/sellers/:id/secrets", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  const body = request.body as { botToken?: string; mcpToken?: string; openRouterKey?: string; botUsername?: string };
  if (body.botToken) seller.botToken = body.botToken;
  if (body.botUsername) seller.botUsername = body.botUsername;
  if (body.mcpToken) seller.mcpToken = body.mcpToken;
  if (body.openRouterKey) seller.openRouterKey = body.openRouterKey;
  if (body.mcpToken) {
    seller.mcpTools = body.mcpToken === "fake"
      ? ["create_payment", "get_payment", "get_payments_list", "create_refund", "get_receipts"]
      : seller.mcpTools;
    if (!seller.mcpTools.includes("payment_method_id") && body.mcpToken !== "fake") seller.chargeMode = "auto";
  }
  store.save();
  return publicSeller(seller);
});

app.get("/api/sellers/:id/courses", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  return store.coursesOf(seller.id);
});

app.post("/api/sellers/:id/courses", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  const body = request.body as { phrase?: string };
  const created = store.addCourseFromPhrase(seller.id, body.phrase ?? "");
  if (!created.ok) return reply.code(422).send(created);
  return created.course;
});

app.get("/api/sellers/:id/clients", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  return store.db.clients.filter((client) => client.sellerId === seller.id).map((client) => ({
    ...client,
    tokens: store.db.llmTokens.find((row) => row.clientId === client.id)?.tokens ?? 0,
    messages: store.db.messages.filter((message) => message.clientId === client.id),
  }));
});

app.post("/api/clients/:id/reply", async (request, reply) => {
  const account = sessionAccount(request);
  if (!account) return reply.code(401).send({ error: "войдите" });
  const client = store.db.clients.find((item) => item.id === (request.params as { id: string }).id);
  const seller = client && store.sellersOf(account.id).find((item) => item.id === client.sellerId);
  if (!client || !seller) return reply.code(404).send({ error: "нет клиента" });
  const text = (request.body as { text?: string }).text ?? "";
  store.db.messages.push({ id: newId(), sellerId: seller.id, clientId: client.id, direction: "out", author: "owner", body: text });
  store.save();
  return { ok: true };
});

app.get("/api/sellers/:id/logs", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  return store.db.logs.filter((log) => log.sellerId === seller.id);
});

app.get("/api/sellers/:id/payments", async (request, reply) => {
  const account = sessionAccount(request);
  const seller = account && store.seller(account.id, (request.params as { id: string }).id);
  if (!seller) return reply.code(404).send({ error: "нет продавца" });
  const ids = new Set(store.db.enrollments.filter((item) => item.sellerId === seller.id).map((item) => item.id));
  return store.db.payments.filter((payment) => ids.has(payment.enrollmentId));
});

app.post("/api/approvals/:id/allow", async (request, reply) => {
  const account = sessionAccount(request);
  if (!account) return reply.code(401).send({ error: "войдите" });
  const approval = store.db.approvals.find((item) => item.id === (request.params as { id: string }).id);
  const seller = approval && store.sellersOf(account.id).find((item) => item.id === approval.sellerId);
  if (!approval || !seller) return reply.code(404).send({ error: "нет заявки" });
  const enrollment = store.db.enrollments.find((item) => item.id === approval.enrollmentId);
  if (!enrollment) return reply.code(404).send({ error: "нет записи" });
  const course = store.db.courses.find((item) => item.id === enrollment.courseId)!;
  const quote = refundQuote({ modulePriceKop: course.modules.map((module) => module.priceKop), opened: enrollment.opened });
  const review = reviewRefund({ amountKop: approval.amountKop, quoteKop: quote.refundKop, ownerApproved: true });
  if (!review.allow) return reply.code(422).send(review);
  const mcp = seller.mcpToken ? await callMcp(seller.mcpToken, "create_refund", { amount: { value: (approval.amountKop / 100).toFixed(2), currency: "RUB" } }) : fakeMcp("create_refund", {});
  store.db.logs.push({ id: newId(), sellerId: seller.id, clientId: enrollment.clientId, tool: "create_refund", actor: "owner", status: mcp.status, summary: mcp.summary });
  approval.status = "done";
  enrollment.status = "refunded";
  store.save();
  return { ok: true };
});

app.post("/tg/:sellerId", async (request, reply) => {
  const seller = store.db.sellers.find((item) => item.id === (request.params as { sellerId: string }).sellerId);
  if (!seller) return reply.code(404).send({ ok: false });
  const update = request.body as {
    update_id?: number;
    message?: { chat?: { type?: string }; text?: string; voice?: unknown; from?: { id?: number; first_name?: string } };
  };
  const message = update.message;
  if (!message) return { ok: true };
  if (update.update_id && store.db.updates.some((item) => item.sellerId === seller.id && item.updateId === update.update_id)) {
    return { ok: true, duplicate: true };
  }
  const course = store.coursesOf(seller.id)[0];
  if (!course) return { ok: true };
  let client = store.db.clients.find((item) => item.sellerId === seller.id && item.tgUserId === message.from?.id);
  if (message.chat?.type === "private" && message.from?.id && !client) {
    client = { id: newId(), sellerId: seller.id, tgUserId: message.from.id, name: message.from.first_name ?? "Клиент" };
    store.db.clients.push(client);
  }
  let enrollment = client && store.db.enrollments.find((item) => item.clientId === client!.id && item.courseId === course.id);
  if (client && !enrollment && message.chat?.type === "private") {
    enrollment = {
      id: newId(),
      sellerId: seller.id,
      courseId: course.id,
      clientId: client.id,
      status: "negotiating",
      paidKop: 0,
      opened: course.modules.map(() => false),
      paymentMethodId: "",
      pausesUsed: 0,
    };
    store.db.enrollments.push(enrollment);
  }
  const text = message.text ?? "";
  if (message.chat?.type === "private" && text && !guardClientText(text).block) {
    const masked = await protectText(text);
    if (!masked.ok) {
      return { ok: true, replies: ["Сейчас ответим."] };
    }
    store.addTokens(seller.id, client?.id ?? "", 120);
  }
  const flow = handleUpdate({
    message: {
      updateId: update.update_id,
      chatType: message.chat?.type ?? "private",
      text: message.text,
      voice: Boolean(message.voice),
      userId: message.from?.id,
      userName: message.from?.first_name,
    },
    seenUpdateIds: store.db.updates.filter((item) => item.sellerId === seller.id).map((item) => item.updateId),
    courseTitle: course.title,
    priceKop: course.modules[0]?.priceKop ?? course.priceKop,
    active: store.db.payments.filter((payment) => payment.enrollmentId === enrollment?.id),
    enrollmentId: enrollment?.id ?? "none",
    opened: enrollment?.opened ?? [],
  });
  if (update.update_id) store.db.updates.push({ sellerId: seller.id, updateId: update.update_id });
  if (flow.guard && client) store.db.guard.push({ sellerId: seller.id, clientId: client.id, reason: flow.guard });
  for (const item of flow.replies) {
    if (client) {
      store.db.messages.push({ id: newId(), sellerId: seller.id, clientId: client.id, direction: "in", author: "client", body: text, updateId: update.update_id });
      store.db.messages.push({ id: newId(), sellerId: seller.id, clientId: client.id, direction: "out", author: "bot", body: item.text });
    }
    if (item.mcp) {
      if (item.mcp.status !== "rejected" && item.mcp.tool === "create_payment" && enrollment) {
        const review = reviewCreatePayment(
          { enrollmentId: enrollment.id, modulePositions: [1], amountKop: course.modules[0]!.priceKop, expectedKop: course.modules[0]!.priceKop },
          store.db.payments.filter((payment) => payment.enrollmentId === enrollment!.id),
        );
        if (review.allow) {
          const mcp = await callMcp(seller.mcpToken || "fake", "create_payment", {
            amount: { value: (course.modules[0]!.priceKop / 100).toFixed(2), currency: "RUB" },
            description: `GR-${enrollment.id.slice(0, 6)}-1`,
            save_payment_method: "required",
          });
          store.db.payments.push({
            id: newId(),
            enrollmentId: enrollment.id,
            moduleKey: "1",
            amountKop: course.modules[0]!.priceKop,
            status: "pending",
            ourKey: `GR-${enrollment.id}-1`,
          });
          item.mcp.summary = mcp.summary;
        }
      }
      store.db.logs.push({
        id: newId(),
        sellerId: seller.id,
        clientId: client?.id ?? "",
        tool: item.mcp.tool,
        actor: item.mcp.actor,
        status: item.mcp.status,
        summary: item.mcp.summary,
      });
    }
  }
  store.save();
  return { ok: true, replies: flow.replies.map((item) => item.text) };
});

app.post("/api/demo/irina", async () => {
  return { ok: true, note: "сценарий Ирины идёт через вебхук демо-бота и тестовый магазин" };
});

function publicSeller(seller: Seller) {
  return {
    id: seller.id,
    name: seller.name,
    botUsername: seller.botUsername,
    botToken: mask(seller.botToken),
    mcpToken: mask(seller.mcpToken),
    openRouterKey: mask(seller.openRouterKey),
    mcpTools: seller.mcpTools,
    chargeMode: seller.chargeMode,
    isDemo: seller.isDemo,
  };
}

const admin = new URL("../../admin/index.html", import.meta.url);
app.get("/", async (_request, reply) => {
  reply.type("text/html").send(readFileSync(admin, "utf8"));
});

app.listen({ port: env.port, host: "0.0.0.0" }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});

export { rubToKop };
