import { randomBytes } from "node:crypto";
import { courseModules, courses, events } from "@flexcourse/db";
import { checkCourseDraft, rubToKop, unsupportedTerms, type CourseDraft } from "@flexcourse/shared";
import { db } from "../db.js";
import { chat } from "../llm.js";
import { openRouterKey, type SellerRow } from "../sellers.js";

const PROMPT = `Ты помогаешь продавцу завести продукт с оплатой по частям вперёд. По одной фразе продавца собери черновик и вызови course_draft.
Правила:
- Цены только в рублях. Сумма цен частей (modules) строго равна price_rub.
- Если в фразе есть число занятий и сказано, сколько занятий оплачивать за раз, части — это блоки по столько занятий (units = число занятий в части).
- Если сказано «помесячно» или срок в месяцах, части — месяцы.
- Если перечислены этапы с ценами, части — эти этапы с этими ценами, price_rub — их сумма.
- Иначе 4 равные части.
- Названия частей короткие: «Занятия 1-2», «Месяц 1», «Диагностика».
- pace: min_gap_days и max_gap_days из ритма (раз в неделю: 5 и 14; помесячно: 21 и 35; этапы перед началом: 0 и 14), max_total_span_days с запасом к сроку продукта, first_payment_max_delay_days 7, allow_merge_modules, max_modules_per_payment, pause (max_pause_days, max_pauses_per_enrollment, second_pause_max_days), rescue (retry_hours [24, 72], rescue_days 2, warnings_before_pause 1).
- refund_method: занятия или уроки — proportional_units; курс с уроками — proportional_max; этапы работ — unstarted_full.
- receipt.item_name — название позиции в чеке до 128 символов, payment_subject service, payment_mode full_payment.
- must_ask всегда содержит «ставка НДС» и «нужна ли группа в Telegram»: их решает владелец.
- Проценты, штрафы, пени, надбавки за перенос не поддерживаются: если они есть во фразе, перечисли их в unsupported_terms.`;

const SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    price_rub: { type: "number" },
    duration_weeks: { type: "integer" },
    modules: {
      type: "array",
      items: {
        type: "object",
        properties: { position: { type: "integer" }, title: { type: "string" }, price_rub: { type: "number" }, units: { type: "integer" } },
        required: ["position", "title", "price_rub"],
      },
    },
    pace: {
      type: "object",
      properties: {
        min_gap_days: { type: "integer" },
        max_gap_days: { type: "integer" },
        max_total_span_days: { type: "integer" },
        first_payment_max_delay_days: { type: "integer" },
        allow_merge_modules: { type: "boolean" },
        max_modules_per_payment: { type: "integer" },
        pause: {
          type: "object",
          properties: { max_pause_days: { type: "integer" }, max_pauses_per_enrollment: { type: "integer" }, second_pause_max_days: { type: "integer" } },
          required: ["max_pause_days", "max_pauses_per_enrollment", "second_pause_max_days"],
        },
        rescue: {
          type: "object",
          properties: { retry_hours: { type: "array", items: { type: "integer" } }, rescue_days: { type: "integer" }, warnings_before_pause: { type: "integer" } },
          required: ["retry_hours", "rescue_days", "warnings_before_pause"],
        },
      },
      required: ["min_gap_days", "max_gap_days", "max_total_span_days", "allow_merge_modules", "max_modules_per_payment", "pause", "rescue"],
    },
    refund_method: { type: "string", enum: ["proportional_lessons", "proportional_weeks", "proportional_max", "proportional_units", "unstarted_full"] },
    access: { type: "object", properties: { kind: { type: "string", enum: ["chat", "none"] } } },
    receipt: {
      type: "object",
      properties: { item_name: { type: "string" }, payment_subject: { type: "string" }, payment_mode: { type: "string" } },
      required: ["item_name"],
    },
    must_ask: { type: "array", items: { type: "string" } },
    unsupported_terms: { type: "array", items: { type: "string" } },
  },
  required: ["title", "price_rub", "modules", "pace", "refund_method", "must_ask"],
};

export type ParseResult = { ok: true; draft: CourseDraft } | { ok: false; code: string; reason: string; terms?: string[] };

export async function parsePhrase(seller: SellerRow, phrase: string): Promise<ParseResult> {
  const terms = unsupportedTerms(phrase);
  if (terms.length) {
    await db.insert(events).values({ sellerId: seller.id, type: "policy_term_blocked", data: { terms } });
    return { ok: false, code: "UNSUPPORTED_TERM", reason: "Таких условий в продукте нет: цена части не меняется, процентов и штрафов нет.", terms };
  }
  const key = openRouterKey(seller);
  if (!key) return { ok: false, code: "NO_LLM_KEY", reason: "Сначала добавьте ключ OpenRouter продавца" };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await chat({
      key,
      sellerId: seller.id,
      purpose: "onboarding_compile",
      messages: [
        { role: "system", content: PROMPT },
        { role: "user", content: phrase },
      ],
      tools: [{ type: "function", function: { name: "course_draft", description: "Черновик продукта для проверки владельцем", parameters: SCHEMA } }],
      toolChoice: { type: "function", function: { name: "course_draft" } },
      temperature: 0.1,
      maxTokens: 1500,
    });
    if (!result.ok) return { ok: false, code: "LLM_ERROR", reason: "Модель недоступна, попробуйте ещё раз" };
    const call = result.message.tool_calls?.find((item) => item.function.name === "course_draft");
    let raw: unknown = null;
    try {
      raw = call ? JSON.parse(call.function.arguments) : JSON.parse(result.message.content ?? "null");
    } catch {
      raw = null;
    }
    const checked = checkCourseDraft(phrase, raw);
    if (checked.ok) return checked;
    if (checked.code === "UNSUPPORTED_TERM" || attempt === 1) return checked;
  }
  return { ok: false, code: "BAD_DRAFT", reason: "Не получилось разобрать фразу" };
}

export async function saveDraft(seller: SellerRow, draft: CourseDraft, options: { vatCode: number; phrase: string }) {
  const code = `c-${randomBytes(3).toString("hex")}`;
  return db.transaction(async (tx) => {
    const [course] = await tx
      .insert(courses)
      .values({
        sellerId: seller.id,
        code,
        title: draft.title,
        description: draft.description || draft.title,
        story: draft.description || draft.title,
        priceKop: rubToKop(draft.price_rub),
        durationWeeks: draft.duration_weeks,
        delivery: draft.access.kind === "chat" ? "chat_and_lessons" : "manual",
        refundMethod: draft.refund_method,
        pacePolicy: draft.pace as unknown as Record<string, unknown>,
        paceText: options.phrase,
        vatCode: options.vatCode,
        paymentSubject: draft.receipt?.payment_subject ?? "service",
        paymentMode: draft.receipt?.payment_mode ?? "full_payment",
        receiptItemName: (draft.receipt?.item_name ?? draft.title).slice(0, 128),
      })
      .returning();
    await tx.insert(courseModules).values(
      draft.modules.map((module) => ({ courseId: course!.id, position: module.position, title: module.title, priceKop: rubToKop(module.price_rub), units: module.units })),
    );
    await tx.insert(events).values({ sellerId: seller.id, courseId: course!.id, type: "course_created_by_phrase", data: { modules: draft.modules.length } });
    return course!;
  });
}
