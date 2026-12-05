import { randomBytes } from "node:crypto";
import type { McpCapabilities } from "@flexcourse/db";
import { kopToValue, valueToKop } from "@flexcourse/shared";
import type { McpConnection, McpTool } from "./client.js";

const BASE32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeOurKey(enrollmentNumber: number, seq: number, attempt: number): string {
  const tail = Array.from(randomBytes(4), (byte) => BASE32[byte % BASE32.length]).join("");
  return `GR-${enrollmentNumber}-${seq}-${attempt}-${tail}`;
}

export function paymentDescription(courseTitle: string, seq: number, total: number, enrollmentNumber: number, ourKey: string): string {
  const tail = `, платёж ${seq}/${total}, запись №${enrollmentNumber} ${ourKey}`;
  const room = 128 - tail.length - "Курс «»".length;
  const title = courseTitle.length > room ? `${courseTitle.slice(0, Math.max(10, room - 1))}…` : courseTitle;
  return `Курс «${title}»${tail}`.slice(0, 128);
}

export type ReceiptInput = {
  phone: string;
  taxSystemCode: number;
  vatCode: number;
  paymentSubject: string;
  paymentMode: string;
  items: { description: string; amountKop: number }[];
};

export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) return `7${digits.slice(1)}`;
  if (digits.length === 10) return `7${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export function buildReceipt(input: ReceiptInput): Record<string, unknown> {
  return {
    customer: { phone: input.phone },
    tax_system_code: input.taxSystemCode,
    internet: true,
    items: input.items.map((item) => ({
      description: item.description.slice(0, 128),
      quantity: 1,
      measure: "piece",
      vat_code: input.vatCode,
      payment_subject: input.paymentSubject,
      payment_mode: input.paymentMode,
      amount: { value: kopToValue(item.amountKop), currency: "RUB" },
    })),
  };
}

export type ParsedPayment = {
  id: string;
  status: string;
  amountKop: number;
  confirmationUrl: string | null;
  paymentMethodId: string | null;
  description: string;
  createdAt: string | null;
};

export function parsePayment(data: Record<string, unknown> | null): ParsedPayment | null {
  if (!data || typeof data.id !== "string") return null;
  const amount = data.amount as { value?: string } | undefined;
  const confirmation = data.confirmation as { confirmation_url?: string } | undefined;
  return {
    id: data.id,
    status: typeof data.status === "string" ? data.status : "unknown",
    amountKop: amount?.value ? valueToKop(amount.value) : 0,
    confirmationUrl:
      typeof data.confirmation_url === "string" ? data.confirmation_url : typeof confirmation?.confirmation_url === "string" ? confirmation.confirmation_url : null,
    paymentMethodId:
      typeof data.payment_method_id === "string"
        ? data.payment_method_id
        : typeof (data.payment_method as { id?: string } | undefined)?.id === "string"
          ? (data.payment_method as { id: string }).id
          : null,
    description: typeof data.description === "string" ? data.description : "",
    createdAt: typeof data.created_at === "string" ? data.created_at : null,
  };
}

/** Ищет платёж по нашему ключу в описании, когда ответ create_payment потерян (таймаут). */
export async function findPaymentByKey(connection: McpConnection, ourKey: string, amountKop: number, createdAt: Date): Promise<ParsedPayment | null | "error"> {
  const result = await connection.callTool("get_payments_list", {
    created_at_gte: new Date(createdAt.getTime() - 2 * 60_000).toISOString(),
    limit: 100,
  });
  if (!result.ok) return "error";
  const items = Array.isArray(result.data?.items) ? (result.data!.items as Record<string, unknown>[]) : [];
  for (const item of items) {
    const parsed = parsePayment(item);
    if (parsed && parsed.description.includes(ourKey) && parsed.amountKop === amountKop) return parsed;
  }
  return null;
}

function hasProperty(tool: McpTool | undefined, property: string): boolean {
  const properties = (tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties;
  return Boolean(properties && property in properties);
}

export function capabilitiesFromTools(tools: McpTool[]): McpCapabilities {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const create = byName.get("create_payment");
  return {
    tools: tools.map((tool) => tool.name),
    savePaymentMethod: hasProperty(create, "save_payment_method"),
    paymentMethodId: hasProperty(create, "payment_method_id"),
    receipt: hasProperty(create, "receipt"),
    refund: byName.has("create_refund"),
    receipts: byName.has("get_receipts"),
    checkedAt: new Date().toISOString(),
  };
}
