import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectionFor } from "./client.js";
import { FakeMcp } from "./fake.js";
import { capabilitiesFromTools, findPaymentByKey, parsePayment } from "./payments.js";

let server: Server;
let url = "";
const seenAuth: string[] = [];

function buildMcp(): McpServer {
  const mcp = new McpServer({ name: "fake-yookassa", version: "1.0.0" });
  mcp.tool(
    "create_payment",
    "Создать платёж",
    {
      amount: z.object({ value: z.string(), currency: z.string() }),
      description: z.string().optional(),
      save_payment_method: z.enum(["required", "optional", "none"]).optional(),
      payment_method_id: z.string().optional(),
      receipt: z.record(z.unknown()).optional(),
    },
    async (args) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({ id: "pay-1", status: "pending", amount: args.amount, description: args.description, confirmation_url: "https://yoomoney.ru/checkout/x" }),
        },
      ],
    }),
  );
  mcp.tool("get_payment", "Получить платёж", { id: z.string() }, async () => ({ content: [{ type: "text", text: "not found" }], isError: true }));
  return mcp;
}

beforeAll(async () => {
  const transports = new Map<string, StreamableHTTPServerTransport>();
  server = createServer(async (req, res) => {
    seenAuth.push(String(req.headers.authorization ?? ""));
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    let transport = sessionId ? transports.get(sessionId) : undefined;
    if (!transport) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport!);
        },
      });
      await buildMcp().connect(transport);
    }
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hackathon`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("клиент MCP по Streamable HTTP", () => {
  it("делает initialize, держит сессию, разбирает текстовый конверт и isError", async () => {
    const connection = connectionFor("sdk-test", "secret-token", url);
    const tools = await connection.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["create_payment", "get_payment"]);
    const capabilities = capabilitiesFromTools(tools);
    expect(capabilities.savePaymentMethod && capabilities.paymentMethodId && capabilities.receipt).toBe(true);

    const created = await connection.callTool("create_payment", { amount: { value: "9000.00", currency: "RUB" }, description: "GR-1-1-0-ABCD" });
    expect(created.ok).toBe(true);
    expect(parsePayment(created.data)?.confirmationUrl).toBe("https://yoomoney.ru/checkout/x");

    const missing = await connection.callTool("get_payment", { id: "nope" });
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain("not found");
    expect(seenAuth.every((value) => value === "Bearer secret-token")).toBe(true);
    await connection.close();
  });
});

describe("сверка платежа после таймаута", () => {
  it("находит платёж по нашему ключу в описании и сумме", async () => {
    const fake = new FakeMcp();
    fake.failNext = "timeout";
    const lost = await fake.callTool("create_payment", { amount: { value: "9000.00", currency: "RUB" }, description: "Курс, платёж 1/4 GR-7-1-0-WXYZ" });
    expect(lost.timeout).toBe(true);
    const found = await findPaymentByKey(fake, "GR-7-1-0-WXYZ", 900_000, new Date());
    expect(found && found !== "error" ? found.status : null).toBe("pending");
    expect(await findPaymentByKey(fake, "GR-7-1-0-NONE", 900_000, new Date())).toBeNull();
  });
});
