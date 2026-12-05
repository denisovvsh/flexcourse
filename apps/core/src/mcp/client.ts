import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { config } from "../config.js";
import { FakeMcp } from "./fake.js";

export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };

export type ToolResult = {
  ok: boolean;
  timeout: boolean;
  data: Record<string, unknown> | null;
  text: string;
  error?: string;
  durationMs: number;
  via: "mcp" | "fake";
};

export interface McpConnection {
  via: "mcp" | "fake";
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  close(): Promise<void>;
}

export const FAKE_TOKEN = "fake";

function parseEnvelope(result: { content?: unknown; structuredContent?: unknown; isError?: unknown }): {
  data: Record<string, unknown> | null;
  text: string;
  isError: boolean;
} {
  const parts = Array.isArray(result.content) ? (result.content as { type?: string; text?: string }[]) : [];
  const text = parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text!)
    .join("\n");
  let data: Record<string, unknown> | null = null;
  if (result.structuredContent && typeof result.structuredContent === "object") {
    data = result.structuredContent as Record<string, unknown>;
  } else if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object") data = parsed as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  return { data, text, isError: result.isError === true };
}

class SdkConnection implements McpConnection {
  via = "mcp" as const;
  private client: Client | null = null;

  constructor(
    private readonly token: string,
    private readonly url: string = config.MCP_URL,
  ) {}

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    const transport = new StreamableHTTPClientTransport(new URL(this.url), {
      requestInit: { headers: { Authorization: `Bearer ${this.token}` } },
    });
    const client = new Client({ name: "flexcourse", version: "0.1.0" });
    await client.connect(transport, { timeout: config.MCP_TIMEOUT_MS });
    this.client = client;
    return client;
  }

  async listTools(): Promise<McpTool[]> {
    const client = await this.connect();
    const { tools } = await client.listTools(undefined, { timeout: config.MCP_TIMEOUT_MS });
    return tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema as Record<string, unknown> }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const started = Date.now();
    try {
      const client = await this.connect();
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: config.MCP_TIMEOUT_MS });
      const envelope = parseEnvelope(result as { content?: unknown; structuredContent?: unknown; isError?: unknown });
      return {
        ok: !envelope.isError,
        timeout: false,
        data: envelope.data,
        text: envelope.text.slice(0, 2000),
        ...(envelope.isError ? { error: envelope.text.slice(0, 500) || "MCP_TOOL_ERROR" } : {}),
        durationMs: Date.now() - started,
        via: "mcp",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const timeout = /timed? ?out|RequestTimeout|-32001/i.test(message);
      if (!timeout) await this.close();
      return { ok: false, timeout, data: null, text: "", error: message.slice(0, 500), durationMs: Date.now() - started, via: "mcp" };
    }
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client) await client.close().catch(() => undefined);
  }
}

const cache = new Map<string, { token: string; connection: McpConnection; createdAt: number }>();
const TTL_MS = 10 * 60_000;

export function connectionFor(cacheKey: string, token: string, url?: string): McpConnection {
  if (token === FAKE_TOKEN && config.isProduction) throw new Error("фейковый MCP в production запрещён");
  const cached = cache.get(cacheKey);
  if (cached && cached.token === token && Date.now() - cached.createdAt < TTL_MS) return cached.connection;
  if (cached) void cached.connection.close();
  const connection: McpConnection = token === FAKE_TOKEN ? new FakeMcp() : new SdkConnection(token, url);
  cache.set(cacheKey, { token, connection, createdAt: Date.now() });
  return connection;
}

export function dropConnection(cacheKey: string): void {
  const cached = cache.get(cacheKey);
  if (cached) void cached.connection.close();
  cache.delete(cacheKey);
}

export { parseEnvelope };
