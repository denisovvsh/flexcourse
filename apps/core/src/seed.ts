import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { accounts, courseChats, courseCovers, courseModules, courses, lessons, runMigrations, sellers } from "@flexcourse/db";
import { parsePace, rubToKop } from "@flexcourse/shared";
import { config } from "./config.js";
import { decryptOrNull, encrypt, hmac, randomToken } from "./crypto.js";
import { db, pool } from "./db.js";
import { jpegSize } from "./domain/cover.js";
import { resetSeedAccount } from "./seed-reset.js";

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

/** Флаг запуска, а не настройка .env: иначе каждый прогон сида стирал бы историю. */
const RESET = process.argv.includes("--reset") || process.env.SEED_RESET === "1";

/** Демо-аккаунт — самый ранний: кабинеты, созданные по приглашениям, появляются после него и сид их не трогает. */
async function ensureAccount(): Promise<{ id: string; token?: string }> {
  const existing = await db.query.accounts.findFirst({ orderBy: (table, { asc }) => [asc(table.createdAt)] });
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

/** Обложка из seed/covers/<код>.jpg, если у курса ещё нет своей: загруженную владельцем сид не трогает. */
async function ensureCover(courseId: string, code: string) {
  const file = new URL(`covers/${code}.jpg`, seedDir);
  if (!existsSync(file)) return;
  if (await db.query.courseCovers.findFirst({ columns: { courseId: true }, where: eq(courseCovers.courseId, courseId) })) return;
  const image = readFileSync(file);
  const size = jpegSize(image);
  if (!size) return;
  await db.insert(courseCovers).values({ courseId, image, width: size.width, height: size.height }).onConflictDoNothing();
}

/** Курс из файла сида. При сбросе существующий курс перезаписывается на месте: id и привязка группы не меняются. */
async function ensureCourse(
  sellerId: string,
  data: SeedFile["course"],
  extra: { pace: unknown; paceText: string; refundMethod: string; vatCode: number; isDemo: boolean; chatId?: string },
) {
  const found = await db.query.courses.findFirst({ where: and(eq(courses.sellerId, sellerId), eq(courses.code, data.code)) });
  if (found && !RESET) {
    if (found.isDemo !== extra.isDemo) await db.update(courses).set({ isDemo: extra.isDemo }).where(eq(courses.id, found.id));
    await ensureCover(found.id, data.code);
    return found.id;
  }
  const values = {
    sellerId,
    code: data.code,
    title: data.title,
    description: data.description,
    story: data.description,
    priceKop: rubToKop(data.price_rub),
    durationWeeks: data.duration_weeks,
    delivery: data.delivery ?? "chat_and_lessons",
    refundMethod: extra.refundMethod,
    pacePolicy: parsePace(extra.pace) as unknown as Record<string, unknown>,
    paceText: extra.paceText,
    vatCode: extra.vatCode,
    paymentSubject: "service",
    paymentMode: data.receipt_model === "full_prepayment" ? "full_prepayment" : "full_payment",
    receiptItemName: (data.item_name ?? data.title).slice(0, 128),
    isDemo: extra.isDemo,
  };
  let courseId: string;
  if (found) {
    courseId = found.id;
    await db.update(courses).set(values).where(eq(courses.id, courseId));
    await db.delete(courseModules).where(eq(courseModules.courseId, courseId));
    await db.delete(lessons).where(eq(lessons.courseId, courseId));
    await db.delete(courseCovers).where(eq(courseCovers.courseId, courseId));
  } else {
    const [course] = await db.insert(courses).values(values).returning();
    courseId = course!.id;
  }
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
  await ensureCover(courseId, data.code);
  return courseId;
}

/** Второй курс продавца: правила темпа и возврата берутся из его файла, курс без группы. */
function sameRules(main: SeedFile) {
  return {
    pace: main.policies.pace.policy_expected,
    paceText: main.policies.pace.source_text,
    refundMethod: main.policies.refund.policy_expected.method,
    vatCode: main.seller.vat_code ?? 1,
    isDemo: false,
  };
}

async function main() {
  await runMigrations(config.DATABASE_URL);
  const account = await ensureAccount();
  const school = readSeed<SeedFile>("school.json");
  const tutor = readSeed<SeedFile>("tutor.json");
  const schoolSecond = readSeed<Pick<SeedFile, "course">>("school_sql.json");
  const tutorSecond = readSeed<Pick<SeedFile, "course">>("tutor_oge.json");
  const sim = readSeed<{ course: { code: string; title: string; description: string }; sim_policy: Record<string, unknown> }>("demo_sim.json");
  if (RESET) {
    const removed = await resetSeedAccount(
      account.id,
      [
        { name: school.seller.name, codes: [school.course.code, schoolSecond.course.code, sim.course.code] },
        { name: tutor.seller.name, codes: [tutor.course.code, tutorSecond.course.code] },
      ],
      TONE,
    );
    console.log(
      `сброс: удалено клиентов ${removed.clients}, платежей ${removed.payments}, возвратов ${removed.refunds}, ` +
        `лишних продавцов ${removed.sellers}, лишних курсов ${removed.courses}; переписка, журналы и приглашения очищены.`,
    );
  }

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
  await ensureCourse(schoolId, schoolSecond.course, sameRules(school));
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
  await ensureCourse(tutorId, tutorSecond.course, sameRules(tutor));

  console.log(
    RESET
      ? "seed готов: кабинет как после установки — школа (два курса и демо-поток) и репетитор (два курса), с обложками и без истории."
      : "seed готов: аккаунт, школа (два курса и демо-поток), репетитор (два курса), обложки курсов.",
  );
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
