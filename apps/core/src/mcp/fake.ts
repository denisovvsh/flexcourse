import { randomUUID } from "node:crypto";
import type { McpConnection, McpTool, ToolResult } from "./client.js";

type FakePayment = {
  id: string;
  status: "pending" | "succeeded" | "canceled";
  amount: { value: string; currency: string };
  description?: string;
  payment_method_id?: string;
  created_at: string;
  save: boolean;
};

const amountSchema = {
  type: "object",
  properties: { value: { type: "string" }, currency: { type: "string" } },
  required: ["value", "currency"],
};
const receiptSchema = { type: "object", description: "Данные для чека" };

export const FAKE_TOOLS: McpTool[] = [
  {
    name: "create_payment",
    description: "Создать платёж и получить ссылку на оплату",
    inputSchema: {
      type: "object",
      properties: {
        amount: amountSchema,
        description: { type: "string", maxLength: 128 },
        save_payment_method: { type: "string", enum: ["required", "optional", "none"] },
        payment_method_id: { type: "string" },
        receipt: receiptSchema,
      },
      required: ["amount"],
    },
  },
  { name: "get_payment", description: "Получить платёж", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  {
    name: "get_payments_list",
    description: "Список платежей",
    inputSchema: { type: "object", properties: { created_at_gte: { type: "string" }, status: { type: "string" }, limit: { type: "number" } } },
  },
  {
    name: "create_refund",
    description: "Создать возврат",
    inputSchema: {
      type: "object",
      properties: { payment_id: { type: "string" }, amount: amountSchema, description: { type: "string" }, receipt: receiptSchema },
      required: ["payment_id", "amount"],
    },
  },
  { name: "get_refund", description: "Получить возврат", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  {
    name: "get_receipts",
    description: "Чеки платежа или возврата",
    inputSchema: { type: "object", properties: { payment_id: { type: "string" }, refund_id: { type: "string" } } },
  },
];

const envelope = (data: Record<string, unknown>, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
  structuredContent: data,
  isError,
});

/** Фейковый сервер MCP для тестов и симулятора. Отдаёт тот же конверт, что и настоящий сервер. */
export class FakeMcp implements McpConnection {
  via = "fake" as const;
  readonly payments = new Map<string, FakePayment>();
  readonly refunds = new Map<string, { id: string; payment_id: string; status: string; amount: { value: string; currency: string } }>();
  readonly calls: { name: string; args: Record<string, unknown> }[] = [];
  /** Способы оплаты, повторное списание с которых отклоняется (как карта 4642). */
  readonly declinedMethods = new Set<string>();
  autoSucceed = false;
  failNext: "timeout" | "error" | null = null;

  async listTools(): Promise<McpTool[]> {
    return FAKE_TOOLS;
  }

  pay(paymentId: string, outcome: "succeeded" | "canceled" = "succeeded"): void {
    const payment = this.payments.get(paymentId);
    if (!payment) throw new Error("нет платежа");
    payment.status = outcome;
    if (outcome === "succeeded" && payment.save && !payment.payment_method_id) payment.payment_method_id = `pm_${payment.id.slice(0, 8)}`;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    this.calls.push({ name, args });
    if (this.failNext) {
      const kind = this.failNext;
      this.failNext = null;
      if (kind === "timeout") {
        if (name === "create_payment") this.handle(name, args);
        return { ok: false, timeout: true, data: null, text: "", error: "Request timed out", durationMs: 15_000, via: "fake" };
      }
      return { ok: false, timeout: false, data: null, text: "", error: "MCP_TOOL_ERROR", durationMs: 5, via: "fake" };
    }
    const result = this.handle(name, args);
    return { ok: !result.isError, timeout: false, data: result.structuredContent, text: result.content[0]!.text, durationMs: 5, via: "fake", ...(result.isError ? { error: result.content[0]!.text } : {}) };
  }

  private handle(name: string, args: Record<string, unknown>) {
    const now = new Date().toISOString();
    if (name === "create_payment") {
      const amount = args.amount as { value: string; currency: string };
      const id = `fake-${randomUUID()}`;
      const methodId = typeof args.payment_method_id === "string" ? args.payment_method_id : undefined;
      const payment: FakePayment = {
        id,
        status: "pending",
        amount,
        description: args.description as string | undefined,
        created_at: now,
        save: args.save_payment_method === "required",
        ...(methodId ? { payment_method_id: methodId } : {}),
      };
      if (methodId) payment.status = this.declinedMethods.has(methodId) ? "canceled" : "succeeded";
      else if (this.autoSucceed) {
        payment.status = "succeeded";
        if (payment.save) payment.payment_method_id = `pm_${id.slice(5, 13)}`;
      }
      this.payments.set(id, payment);
      return envelope({
        id,
        status: payment.status,
        amount,
        description: payment.description,
        ...(methodId ? {} : { confirmation_url: `https://yoomoney.ru/checkout/payments/v2/contract?orderId=${id}` }),
        created_at: now,
      });
    }
    if (name === "get_payment") {
      const payment = this.payments.get(String(args.id));
      return payment ? envelope({ ...payment }) : envelope({ error: "not_found" }, true);
    }
    if (name === "get_payments_list") {
      return envelope({ items: [...this.payments.values()].map((payment) => ({ ...payment })), next_cursor: null });
    }
    if (name === "create_refund") {
      const payment = this.payments.get(String(args.payment_id));
      if (!payment || payment.status !== "succeeded") return envelope({ error: "payment_not_succeeded" }, true);
      const id = `fake-rf-${randomUUID()}`;
      const refund = { id, payment_id: payment.id, status: "succeeded", amount: args.amount as { value: string; currency: string } };
      this.refunds.set(id, refund);
      return envelope({ ...refund, created_at: now });
    }
    if (name === "get_refund") {
      const refund = this.refunds.get(String(args.id));
      return refund ? envelope({ ...refund }) : envelope({ error: "not_found" }, true);
    }
    if (name === "get_receipts") {
      const paymentId = args.payment_id ? String(args.payment_id) : undefined;
      const refundId = args.refund_id ? String(args.refund_id) : undefined;
      return envelope({
        items: [{ id: `fake-rc-${(paymentId ?? refundId ?? "x").slice(-8)}`, type: refundId ? "refund" : "payment", payment_id: paymentId, refund_id: refundId, status: "succeeded" }],
        next_cursor: null,
      });
    }
    return envelope({ error: `unknown tool ${name}` }, true);
  }

  async close(): Promise<void> {}
}
