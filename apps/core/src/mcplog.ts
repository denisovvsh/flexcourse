import { randomUUID } from "node:crypto";
import { mcpLog } from "@flexcourse/db";
import { db } from "./db.js";

export type LogContext = {
  sellerId: string;
  courseId?: string | null;
  clientId?: string | null;
  enrollmentId?: string | null;
  stepId: string;
  refStepId?: string | null;
  via?: "mcp" | "fake";
};

export type LogPhase = "model_request" | "code_decision" | "mcp_response";

export function newStepId(): string {
  return randomUUID();
}

const SECRET_KEYS = new Set(["customer", "phone", "email", "inn", "full_name"]);

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.has(key)) out[key] = "•••";
    else if (key === "payment_method_id" && typeof inner === "string") out[key] = `••••${inner.slice(-4)}`;
    else if (key === "confirmation_url" && typeof inner === "string") out[key] = "ссылка на оплату";
    else out[key] = redact(inner);
  }
  return out;
}

export async function logStep(
  context: LogContext,
  entry: { phase: LogPhase; actor: "model" | "code" | "scheduler" | "owner"; tool: string; args?: unknown; status: string; summary: string; durationMs?: number },
): Promise<void> {
  await db.insert(mcpLog).values({
    sellerId: context.sellerId,
    courseId: context.courseId ?? null,
    clientId: context.clientId ?? null,
    enrollmentId: context.enrollmentId ?? null,
    stepId: context.stepId,
    refStepId: context.refStepId ?? null,
    phase: entry.phase,
    actor: entry.actor,
    tool: entry.tool,
    args: (redact(entry.args ?? {}) as Record<string, unknown>) ?? {},
    status: entry.status,
    summary: entry.summary.slice(0, 500),
    via: context.via ?? "mcp",
    durationMs: entry.durationMs ?? null,
  });
}
