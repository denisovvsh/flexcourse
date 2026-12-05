export const env = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "",
  encryptionKey: process.env.APP_ENCRYPTION_KEY || "flexcourse-dev-key",
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://127.0.0.1:3000",
  piiBase: process.env.PII_GUARD_BASE_URL ?? "https://pii-guard.simbyos.ru",
  piiKey: process.env.PII_GUARD_API_KEY ?? "",
  openRouter: process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
  model: process.env.LLM_MODEL ?? "google/gemma-4-31b-it",
  mcpUrl: process.env.MCP_URL ?? "https://mcp.yookassa.ru/hackathon",
  mcpToken: process.env.MCP_TOKEN ?? "",
};
