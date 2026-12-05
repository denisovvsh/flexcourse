import { env } from "./env.js";

export type McpResult = { ok: boolean; status: string; summary: string; raw: unknown };

export async function callMcp(token: string, name: string, args: Record<string, unknown>): Promise<McpResult> {
  if (!token || token === "fake") {
    return fakeMcp(name, args);
  }
  const response = await fetch(env.mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const raw = await response.json().catch(() => ({ status: response.status }));
  return {
    ok: response.ok,
    status: response.ok ? "ok" : "error",
    summary: `${name} ${response.status}`,
    raw,
  };
}

export function fakeMcp(name: string, args: Record<string, unknown>): McpResult {
  if (name === "create_payment") {
    const id = `pay_${String(args.description ?? "x").slice(-8)}`;
    return {
      ok: true,
      status: "pending",
      summary: `ссылка на ${String(args.amount && (args.amount as { value?: string }).value)}`,
      raw: {
        id,
        status: "pending",
        confirmation_url: `https://yoomoney.ru/checkout/payments/v2/contract?orderId=${id}`,
        payment_method_id: args.payment_method_id ?? `pm_${id}`,
      },
    };
  }
  if (name === "create_refund") {
    return { ok: true, status: "succeeded", summary: "возврат создан", raw: { id: "rf_1", status: "succeeded" } };
  }
  if (name === "get_payments_list") {
    return { ok: true, status: "ok", summary: "список без дублей", raw: { items: [] } };
  }
  return { ok: true, status: "ok", summary: name, raw: { status: "succeeded" } };
}

export async function toolsList(token: string): Promise<string[]> {
  if (!token) return [];
  const response = await fetch(env.mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const raw = (await response.json().catch(() => ({}))) as {
    result?: { tools?: { name: string }[] };
  };
  return raw.result?.tools?.map((tool) => tool.name) ?? [];
}
