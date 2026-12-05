import { llmCalls } from "@flexcourse/db";
import { config } from "./config.js";
import { db } from "./db.js";

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type LlmResult =
  | { ok: true; message: { content: string | null; tool_calls?: ToolCall[] }; model: string; usage: { prompt_tokens: number; completion_tokens: number; cost?: number } }
  | { ok: false; status: number; error: string };

async function once(key: string, model: string, body: Record<string, unknown>): Promise<LlmResult> {
  try {
    const response = await fetch(`${config.OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": config.PUBLIC_BASE_URL,
        "X-Title": "Flexcourse",
      },
      body: JSON.stringify({ ...body, model, provider: { require_parameters: true }, usage: { include: true } }),
      signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => null)) as {
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      model?: string;
      error?: { message?: string };
    } | null;
    if (!response.ok || !json?.choices?.[0]?.message) {
      return { ok: false, status: response.status, error: json?.error?.message ?? `HTTP ${response.status}` };
    }
    return {
      ok: true,
      message: { content: json.choices[0].message.content ?? null, tool_calls: json.choices[0].message.tool_calls },
      model: json.model ?? model,
      usage: { prompt_tokens: json.usage?.prompt_tokens ?? 0, completion_tokens: json.usage?.completion_tokens ?? 0, cost: json.usage?.cost },
    };
  } catch (error) {
    return { ok: false, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Вызов OpenRouter: основная модель, один повтор, затем запасная. Расход пишем из usage ответа. */
export async function chat(input: {
  key: string;
  sellerId: string;
  clientId?: string | null;
  courseId?: string | null;
  purpose: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: "auto" | { type: "function"; function: { name: string } };
  temperature?: number;
  maxTokens?: number;
}): Promise<LlmResult> {
  const body: Record<string, unknown> = {
    messages: input.messages,
    temperature: input.temperature ?? 0.2,
    max_tokens: input.maxTokens ?? 700,
    ...(input.tools?.length ? { tools: input.tools, tool_choice: input.toolChoice ?? "auto" } : {}),
  };
  const started = Date.now();
  let result = await once(input.key, config.LLM_MODEL, body);
  if (!result.ok && (result.status === 0 || result.status === 429 || result.status >= 500)) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    result = await once(input.key, config.LLM_MODEL, body);
    if (!result.ok && (result.status === 0 || result.status === 429 || result.status >= 500 || result.status === 404)) {
      result = await once(input.key, config.LLM_FALLBACK_MODEL, body);
    }
  }
  await db.insert(llmCalls).values({
    sellerId: input.sellerId,
    clientId: input.clientId ?? null,
    courseId: input.courseId ?? null,
    purpose: input.purpose,
    model: result.ok ? result.model : config.LLM_MODEL,
    tokensIn: result.ok ? result.usage.prompt_tokens : 0,
    tokensOut: result.ok ? result.usage.completion_tokens : 0,
    costUsd: result.ok && result.usage.cost !== undefined ? String(result.usage.cost) : null,
    toolsCalled: result.ok ? (result.message.tool_calls ?? []).map((call) => call.function.name) : [],
    durationMs: Date.now() - started,
    ok: result.ok,
    error: result.ok ? null : result.error.slice(0, 300),
  });
  return result;
}
