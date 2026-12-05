import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const line = readFileSync(new URL("../../.env", import.meta.url), "utf8")
      .split("\n")
      .find((row) => row.startsWith("DATABASE_URL="));
    if (line) return `${line.slice("DATABASE_URL=".length).trim()}_test`;
  } catch {
    // нет .env
  }
  return "postgres://flexcourse:flexcourse@127.0.0.1:5432/flexcourse_test";
}

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl(),
      TELEGRAM_MODE: "off",
      DEMO_MODE: "true",
      TELEGRAM_API_BASE: "http://127.0.0.1:18081",
      PII_GUARD_BASE_URL: "http://127.0.0.1:18082",
      PII_GUARD_API_KEY: "test",
      OPENROUTER_BASE_URL: "http://127.0.0.1:18083",
      MCP_TIMEOUT_MS: "3000",
      APP_ENCRYPTION_KEY: "test-encryption-key",
      SESSION_SECRET: "test-session-secret",
      LOG_LEVEL: "silent",
    },
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
