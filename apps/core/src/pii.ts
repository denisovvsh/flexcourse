import { eq } from "drizzle-orm";
import { conversations, guardEvents } from "@flexcourse/db";
import { config } from "./config.js";
import { decryptOrNull, encrypt } from "./crypto.js";
import { db } from "./db.js";

export type ProtectResult = { ok: true; texts: string[]; state: unknown; masked: boolean } | { ok: false; reason: string };

async function post(path: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${config.PII_GUARD_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.PII_GUARD_API_KEY ?? ""}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.PII_GUARD_TIMEOUT_MS),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

async function withRetry(path: string, body: unknown): Promise<{ status: number; json: unknown } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await post(path, body);
      if (result.status === 200) return result;
      if (![502, 503, 504].includes(result.status)) return result;
    } catch {
      if (attempt === 1) return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return null;
}

/** Обезличивает тексты перед внешней моделью. Любой сбой означает: в модель ничего не уходит. */
export async function protect(texts: string[], state: unknown): Promise<ProtectResult> {
  if (!config.PII_GUARD_API_KEY) return { ok: false, reason: "нет ключа pii-guard" };
  const result = await withRetry("/simbyos/protect", { parts: texts.map((text, index) => ({ id: `p${index}`, text })), state: state ?? null });
  if (!result) return { ok: false, reason: "pii-guard недоступен" };
  if (result.status !== 200) return { ok: false, reason: `pii-guard HTTP ${result.status}` };
  const body = result.json as { parts?: { id?: string; text?: string }[]; state?: unknown; ner_enabled?: boolean } | null;
  if (!body || body.ner_enabled === false || !Array.isArray(body.parts) || body.parts.length !== texts.length) {
    return { ok: false, reason: "pii-guard ответил без распознавания" };
  }
  const out = body.parts.map((part) => String(part.text ?? ""));
  return { ok: true, texts: out, state: body.state ?? null, masked: out.some((text, index) => text !== texts[index]) };
}

export async function restore(texts: string[], state: unknown): Promise<{ ok: true; texts: string[] } | { ok: false }> {
  if (!texts.some((text) => text.includes("<PII"))) return { ok: true, texts };
  const result = await withRetry("/simbyos/restore", { texts, state });
  const body = result?.json as { texts?: string[] } | null | undefined;
  if (!result || result.status !== 200 || !Array.isArray(body?.texts)) return { ok: false };
  return { ok: true, texts: body!.texts.map(String) };
}

export async function loadPiiState(clientId: string): Promise<unknown> {
  const row = await db.query.conversations.findFirst({ where: eq(conversations.clientId, clientId) });
  const raw = decryptOrNull(row?.piiStateEnc, `${clientId}:pii`);
  return raw ? (JSON.parse(raw) as unknown) : null;
}

export async function savePiiState(clientId: string, state: unknown): Promise<void> {
  if (state === null || state === undefined) return;
  await db
    .update(conversations)
    .set({ piiStateEnc: encrypt(JSON.stringify(state), `${clientId}:pii`), updatedAt: new Date() })
    .where(eq(conversations.clientId, clientId));
}

export async function recordPiiEvent(sellerId: string, clientId: string, kind: "pii_masked" | "pii_unavailable", rule: string): Promise<void> {
  await db.insert(guardEvents).values({ sellerId, clientId, kind, rule, excerpt: "" });
}
