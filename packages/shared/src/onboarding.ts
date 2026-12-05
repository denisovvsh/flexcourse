import { z } from "zod";
import { unsupportedTerms } from "./lexicon.js";
import { rubToKop } from "./money.js";
import { PacePolicySchema, RefundMethodSchema } from "./policy.js";

export const CourseDraftSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(2000).default(""),
  price_rub: z.number().positive(),
  duration_weeks: z.number().int().min(1).max(104).default(8),
  modules: z
    .array(
      z.object({
        position: z.number().int().min(1),
        title: z.string().min(1).max(160),
        price_rub: z.number().positive(),
        units: z.number().int().min(1).default(1),
      }),
    )
    .min(1)
    .max(24),
  pace: PacePolicySchema,
  refund_method: RefundMethodSchema.default("proportional_max"),
  access: z.object({ kind: z.enum(["chat", "none"]).default("none") }).default({ kind: "none" }),
  receipt: z
    .object({
      item_name: z.string().min(1).max(128),
      payment_subject: z.enum(["service", "commodity", "job"]).default("service"),
      payment_mode: z.enum(["full_payment", "full_prepayment"]).default("full_payment"),
    })
    .optional(),
  must_ask: z.array(z.string()).default([]),
  unsupported_terms: z.array(z.string()).default([]),
});

export type CourseDraft = z.output<typeof CourseDraftSchema>;

export type DraftCheck = { ok: true; draft: CourseDraft } | { ok: false; code: string; reason: string; terms?: string[] };

export function checkCourseDraft(phrase: string, raw: unknown): DraftCheck {
  const terms = unsupportedTerms(phrase);
  if (terms.length) {
    return { ok: false, code: "UNSUPPORTED_TERM", reason: "Таких условий в продукте нет: цена модуля не меняется, процентов и штрафов нет.", terms };
  }
  const parsed = CourseDraftSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: "BAD_DRAFT", reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
  }
  const draft = parsed.data;
  if (draft.unsupported_terms.length) {
    return { ok: false, code: "UNSUPPORTED_TERM", reason: "Таких условий в продукте нет: цена модуля не меняется, процентов и штрафов нет.", terms: draft.unsupported_terms };
  }
  const positions = draft.modules.map((module) => module.position).sort((a, b) => a - b);
  if (positions.some((position, index) => position !== index + 1)) {
    return { ok: false, code: "BAD_POSITIONS", reason: "номера частей должны идти подряд с 1" };
  }
  const sum = draft.modules.reduce((total, module) => total + rubToKop(module.price_rub), 0);
  if (sum !== rubToKop(draft.price_rub)) {
    return { ok: false, code: "SUM_MISMATCH", reason: `сумма частей ${sum / 100} ₽ не равна цене курса ${draft.price_rub} ₽` };
  }
  return { ok: true, draft: { ...draft, modules: [...draft.modules].sort((a, b) => a.position - b.position) } };
}

export function partsMatchCourse(partKop: number[], courseKop: number): boolean {
  return partKop.length > 0 && partKop.every((value) => value > 0) && partKop.reduce((sum, value) => sum + value, 0) === courseKop;
}
