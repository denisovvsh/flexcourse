import { readFileSync, writeFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { accounts, courseChats, courseModules, courses, lessons, runMigrations, sellers } from "@flexcourse/db";
import { parsePace, rubToKop } from "@flexcourse/shared";
import { config } from "./config.js";
import { decryptOrNull, encrypt, hmac, randomToken } from "./crypto.js";
import { db, pool } from "./db.js";

type SeedLesson = { position: number; week?: number; title: string; body: string; material_url: string; module: number };
type SeedFile = {
  seller: { name: string; timezone?: string; vat_code?: number; legend?: string };
  course: {
    code: string;
    title: string;
    description: string;
    price_rub: number;
    duration_weeks: number;
    delivery?: string;
    item_name?: string;
    receipt_model?: string;
    modules: { position: number; title: string; price_rub: number; lessons?: number[] }[];
    lessons: SeedLesson[];
  };
  policies: {
    pace: { source_text: string; policy_expected: unknown };
    refund: { policy_expected: { method: string } };
  };
};

const seedDir = new URL("../../../seed/", import.meta.url);
const readSeed = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, seedDir), "utf8")) as T;

const TONE = "На «вы», коротко и по делу, без эмодзи и давления.";

async function ensureAccount(): Promise<{ id: string; token?: string }> {
  const existing = await db.query.accounts.findFirst();
  if (existing) {
    const patch: Partial<typeof accounts.$inferInsert> = {};
    if (config.SEED_LOGIN_TOKEN && existing.loginTokenHash !== hmac(config.SEED_LOGIN_TOKEN)) patch.loginTokenHash = hmac(config.SEED_LOGIN_TOKEN);
    if (config.SEED_OWNER_TG_ID && existing.ownerTgId !== Number(config.SEED_OWNER_TG_ID)) patch.ownerTgId = Number(config.SEED_OWNER_TG_ID);
    if (Object.keys(patch).length) await db.update(accounts).set(patch).where(eq(accounts.id, existing.id));
    return { id: existing.id };
  }
  let token = config.SEED_LOGIN_TOKEN;
  if (!token) {
    if (config.isProduction) throw new Error("SEED_LOGIN_TOKEN обязателен в production");
    token = randomToken(18);
  }
  const [row] = await db
    .insert(accounts)
    .values({
      name: "Демо-аккаунт",
      loginTokenHash: hmac(token),
      ownerTgId: config.SEED_OWNER_TG_ID ? Number(config.SEED_OWNER_TG_ID) : null,
    })
    .returning();
  return { id: row!.id, token: config.SEED_LOGIN_TOKEN ? undefined : token };
}

async function ensureSeller(accountId: string, name: string, secrets: { bot?: string; mcp?: string; llm?: string }) {
  let seller = await db.query.sellers.findFirst({ where: and(eq(sellers.accountId, accountId), eq(sellers.name, name)) });
  if (!seller) {
    [seller] = await db.insert(sellers).values({ accountId, name, tone: TONE, isDemo: true }).returning();
  }
  const id = seller!.id;
  const patch: Partial<typeof sellers.$inferInsert> = {};
  const changed = (stored: string | null, aad: string, next?: string) => Boolean(next) && decryptOrNull(stored, aad) !== next;
  if (changed(seller!.botTokenEnc, `${id}:bot`, secrets.bot)) {
    patch.botTokenEnc = encrypt(secrets.bot!, `${id}:bot`);
    patch.botStatus = "unchecked";
  }
  if (changed(seller!.mcpTokenEnc, `${id}:mcp`, secrets.mcp)) {
    patch.mcpTokenEnc = encrypt(secrets.mcp!, `${id}:mcp`);
    patch.mcpStatus = "unchecked";
  }
  if (changed(seller!.openrouterKeyEnc, `${id}:llm`, secrets.llm)) {
    patch.openrouterKeyEnc = encrypt(secrets.llm!, `${id}:llm`);
    patch.llmStatus = "unchecked";
  }
  if (Object.keys(patch).length) await db.update(sellers).set(patch).where(eq(sellers.id, id));
  return id;
}

async function ensureCourse(
  sellerId: string,
  data: SeedFile["course"],
  extra: { pace: unknown; paceText: string; refundMethod: string; vatCode: number; isDemo: boolean; chatId?: string },
) {
  const found = await db.query.courses.findFirst({ where: and(eq(courses.sellerId, sellerId), eq(courses.code, data.code)) });
  if (found) {
    if (found.isDemo !== extra.isDemo) await db.update(courses).set({ isDemo: extra.isDemo }).where(eq(courses.id, found.id));
    return found.id;
  }
  const pace = parsePace(extra.pace);
  const [course] = await db
    .insert(courses)
    .values({
      sellerId,
      code: data.code,
      title: data.title,
      description: data.description,
      story: data.description,
      priceKop: rubToKop(data.price_rub),
      durationWeeks: data.duration_weeks,
      delivery: data.delivery ?? "chat_and_lessons",
      refundMethod: extra.refundMethod,
      pacePolicy: pace as unknown as Record<string, unknown>,
      paceText: extra.paceText,
      vatCode: extra.vatCode,
      paymentMode: data.receipt_model === "full_prepayment" ? "full_prepayment" : "full_payment",
      receiptItemName: (data.item_name ?? data.title).slice(0, 128),
      isDemo: extra.isDemo,
    })
    .returning();
  const courseId = course!.id;
  await db.insert(courseModules).values(
    data.modules.map((module) => ({ courseId, position: module.position, title: module.title, priceKop: rubToKop(module.price_rub) })),
  );
  await db.insert(lessons).values(
    data.lessons.map((lesson) => ({
      courseId,
      modulePosition: lesson.module,
      position: lesson.position,
      week: lesson.week ?? null,
      title: lesson.title,
      body: lesson.body,
      materialUrl: lesson.material_url,
    })),
  );
  if (extra.chatId) {
    await db.insert(courseChats).values({ courseId, tgChatId: Number(extra.chatId) }).onConflictDoNothing();
  }
  return courseId;
}

async function main() {
  await runMigrations(config.DATABASE_URL);
  const account = await ensureAccount();
  const school = readSeed<SeedFile>("school.json");
  const tutor = readSeed<SeedFile>("tutor.json");
  const sim = readSeed<{ course: { code: string; title: string; description: string }; sim_policy: Record<string, unknown> }>("demo_sim.json");

  const schoolId = await ensureSeller(account.id, school.seller.name, {
    bot: config.SEED_SCHOOL_BOT_TOKEN,
    mcp: config.SEED_MCP_TOKEN,
    llm: config.SEED_OPENROUTER_KEY,
  });
  await ensureCourse(schoolId, school.course, {
    pace: school.policies.pace.policy_expected,
    paceText: school.policies.pace.source_text,
    refundMethod: school.policies.refund.policy_expected.method,
    vatCode: school.seller.vat_code ?? 1,
    isDemo: false,
    chatId: config.SEED_SCHOOL_CHAT_ID,
  });
  const { note: _note, ...simPolicy } = sim.sim_policy;
  await ensureCourse(
    schoolId,
    { ...school.course, code: sim.course.code, title: sim.course.title, description: sim.course.description },
    {
      pace: simPolicy,
      paceText: "Демо-поток с ускоренным временем: интервалы 3–14 дней, весь курс до 21 дня, один перенос до 7 дней без владельца.",
      refundMethod: "proportional_max",
      vatCode: school.seller.vat_code ?? 1,
      isDemo: true,
      chatId: process.env.SEED_SCHOOL_SIM_CHAT_ID,
    },
  );

  const tutorId = await ensureSeller(account.id, tutor.seller.name, {
    bot: config.SEED_TUTOR_BOT_TOKEN,
    mcp: config.SEED_TUTOR_MCP_TOKEN ?? config.SEED_MCP_TOKEN,
    llm: config.SEED_OPENROUTER_KEY,
  });
  await ensureCourse(tutorId, tutor.course, {
    pace: tutor.policies.pace.policy_expected,
    paceText: tutor.policies.pace.source_text,
    refundMethod: tutor.policies.refund.policy_expected.method,
    vatCode: tutor.seller.vat_code ?? 1,
    isDemo: false,
  });

  console.log("seed готов: аккаунт, школа (курс и демо-поток), репетитор.");
  if (account.token) {
    const file = new URL("../../../seed-login-token.txt", import.meta.url);
    writeFileSync(file, `${account.token}\n`, { mode: 0o600 });
    console.log(`Токен входа записан в ${file.pathname} (файл в .gitignore, в базе только хэш).`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
