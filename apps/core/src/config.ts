import { readFileSync } from "node:fs";
import { z } from "zod";

function loadDotEnv(): void {
  try {
    const raw = readFileSync(new URL("../../../.env", import.meta.url), "utf8");
    for (const line of raw.split("\n")) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]!] !== undefined) continue;
      process.env[match[1]!] = match[2]!.replace(/^["']|["']$/g, "");
    }
  } catch {
    // в контейнере переменные приходят из env_file
  }
}

if (process.env.NODE_ENV !== "test") loadDotEnv();

const optional = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() ? value.trim() : undefined));

const Schema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().default(3000),
    LOG_LEVEL: z.string().default("info"),
    SITE_DOMAIN: z.string().default("flexcourse.ru"),
    PUBLIC_BASE_URL: z.string().url().default("http://127.0.0.1:3000"),
    DATABASE_URL: z.string().min(1),
    DATABASE_HOST: optional,
    APP_ENCRYPTION_KEY: optional,
    SESSION_SECRET: optional,
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).default(14),
    PII_GUARD_BASE_URL: z.string().url().default("https://pii-guard.simbyos.ru"),
    PII_GUARD_API_KEY: optional,
    PII_GUARD_TIMEOUT_MS: z.coerce.number().int().default(125_000),
    OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
    LLM_MODEL: z.string().default("google/gemma-4-31b-it"),
    LLM_FALLBACK_MODEL: z.string().default("google/gemma-4-26b-a4b-it"),
    LLM_TIMEOUT_MS: z.coerce.number().int().default(30_000),
    MCP_URL: z.string().url().default("https://mcp.yookassa.ru/hackathon"),
    MCP_TIMEOUT_MS: z.coerce.number().int().default(15_000),
    TELEGRAM_MODE: z.enum(["webhook", "polling", "off"]).default("webhook"),
    TELEGRAM_API_BASE: z.string().url().default("https://api.telegram.org"),
    CHARGE_NOTICE_HOURS: z.coerce.number().int().default(24),
    CHARGE_HOUR_LOCAL: z.coerce.number().int().min(0).max(23).default(10),
    INVITE_TTL_HOURS: z.coerce.number().int().default(24),
    WORKER_TICK_MS: z.coerce.number().int().min(200).default(2000),
    DEMO_MODE: z
      .string()
      .optional()
      .transform((value) => value === "true" || value === "1"),
    SEED_LOGIN_TOKEN: optional,
    SEED_MCP_TOKEN: optional,
    SEED_SCHOOL_BOT_TOKEN: optional,
    SEED_TUTOR_BOT_TOKEN: optional,
    SEED_TUTOR_MCP_TOKEN: optional,
    SEED_OPENROUTER_KEY: optional,
    SEED_SCHOOL_CHAT_ID: optional,
    SEED_OWNER_TG_ID: optional,
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== "production") return;
    for (const key of ["APP_ENCRYPTION_KEY", "SESSION_SECRET", "PII_GUARD_API_KEY"] as const) {
      if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: "обязателен в production" });
    }
  });

const parsed = Schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
  throw new Error(`Конфигурация: ${issues}`);
}

const devKey = "flexcourse-dev-only-key-not-for-production";

/** В compose хост базы — имя сервиса postgres, поэтому один .env подходит и локально, и в контейнерах. */
function databaseUrl(url: string, host?: string): string {
  if (!host) return url;
  const parsedUrl = new URL(url);
  parsedUrl.hostname = host;
  return parsedUrl.toString();
}

export const config = {
  ...parsed.data,
  DATABASE_URL: databaseUrl(parsed.data.DATABASE_URL, parsed.data.DATABASE_HOST),
  APP_ENCRYPTION_KEY: parsed.data.APP_ENCRYPTION_KEY ?? devKey,
  SESSION_SECRET: parsed.data.SESSION_SECRET ?? `${devKey}-session`,
  isProduction: parsed.data.NODE_ENV === "production",
};

export type Config = typeof config;
