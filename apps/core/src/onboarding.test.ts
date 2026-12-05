import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { courseModules } from "@flexcourse/db";
import { db } from "./db.js";
import { parsePhrase, saveDraft } from "./domain/onboarding.js";
import { llm, makeSeller, resetDb, startStubs, stopStubs } from "./test/harness.js";

type Phrase = { id: string; say: string; expected_config?: { product: { title: string; price_rub: number }; modules: { position: number; title: string; price_rub: number; units: number }[]; pace: Record<string, unknown>; refund_method: string; receipt: Record<string, unknown> } };
const phrases = (JSON.parse(readFileSync(new URL("../../../seed/onboarding_phrases.json", import.meta.url), "utf8")) as { phrases: Phrase[] }).phrases;

beforeAll(startStubs);
afterAll(stopStubs);
beforeEach(resetDb);

describe("курс одной фразой", () => {
  for (const phrase of phrases.filter((item) => item.expected_config)) {
    it(`${phrase.id}: черновик модели проходит проверку кода, сумма частей равна цене`, async () => {
      const { seller } = await makeSeller();
      const config = phrase.expected_config!;
      llm.queue.push({
        tool_calls: [
          {
            name: "course_draft",
            args: {
              title: config.product.title,
              price_rub: config.product.price_rub,
              modules: config.modules,
              pace: config.pace,
              refund_method: config.refund_method,
              receipt: config.receipt,
              must_ask: ["ставка НДС", "нужна ли группа в Telegram"],
            },
          },
        ],
      });
      const result = await parsePhrase(seller, phrase.say);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const course = await saveDraft(seller, result.draft, { vatCode: 1, phrase: phrase.say });
      const saved = await db.select().from(courseModules).where(eq(courseModules.courseId, course.id));
      expect(saved.reduce((sum, module) => sum + module.priceKop, 0)).toBe(course.priceKop);
      expect(saved).toHaveLength(config.modules.length);
    });
  }

  it("фраза со штрафом и процентами отклоняется без вызова модели", async () => {
    const { seller } = await makeSeller();
    const refusal = phrases.find((item) => !item.expected_config)!;
    const result = await parsePhrase(seller, refusal.say);
    expect(result.ok).toBe(false);
    expect(llm.requests).toHaveLength(0);
  });

  it("черновик модели с неверной суммой частей не сохраняется", async () => {
    const { seller } = await makeSeller();
    const bad = {
      tool_calls: [
        {
          name: "course_draft",
          args: {
            title: "Курс",
            price_rub: 10000,
            modules: [{ position: 1, title: "1", price_rub: 4000 }, { position: 2, title: "2", price_rub: 4000 }],
            pace: { min_gap_days: 7, max_gap_days: 31, max_total_span_days: 90, allow_merge_modules: true, max_modules_per_payment: 2, pause: { max_pause_days: 14, max_pauses_per_enrollment: 1, second_pause_max_days: 7 }, rescue: { retry_hours: [24], rescue_days: 2, warnings_before_pause: 1 } },
            refund_method: "proportional_max",
            must_ask: [],
          },
        },
      ],
    };
    llm.queue.push(bad, bad);
    const result = await parsePhrase(seller, "Курс за 10 000 рублей в двух частях");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("SUM_MISMATCH");
  });
});
