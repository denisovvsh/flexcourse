import { env } from "./env.js";

export async function protectText(text: string, state?: unknown): Promise<{ ok: true; text: string; state: unknown } | { ok: false }> {
  try {
    const response = await fetch(`${env.piiBase}/simbyos/protect`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.piiKey ? { Authorization: `Bearer ${env.piiKey}` } : {}),
      },
      body: JSON.stringify({ parts: [{ id: "m1", text }], state: state ?? null }),
    });
    if (!response.ok) return { ok: false };
    const body = (await response.json()) as { parts?: { text?: string }[]; state?: unknown; ner_enabled?: boolean };
    if (body.ner_enabled === false) return { ok: false };
    return { ok: true, text: body.parts?.[0]?.text ?? text, state: body.state ?? null };
  } catch {
    return { ok: false };
  }
}
