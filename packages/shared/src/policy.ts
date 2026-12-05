import { z } from "zod";

const days = z.number().int().min(0).max(3650);

export const PacePolicySchema = z
  .object({
    min_gap_days: days,
    max_gap_days: days,
    max_total_span_days: days,
    first_payment_max_delay_days: days.default(14),
    allow_merge_modules: z.boolean(),
    max_modules_per_payment: z.number().int().min(1).max(24),
    pause: z.object({
      max_pause_days: days,
      max_pauses_per_enrollment: z.number().int().min(0).max(12),
      second_pause_max_days: days,
    }),
    rescue: z.object({
      retry_hours: z.array(z.number().int().min(1).max(24 * 30)).max(6),
      rescue_days: days,
      warnings_before_pause: z.number().int().min(0).max(10),
    }),
    owner_limits: z
      .object({
        max_pause_days: days,
        max_total_span_days: days,
        max_pauses: z.number().int().min(0).max(24),
      })
      .optional(),
  })
  .transform((policy) => ({
    ...policy,
    owner_limits: policy.owner_limits ?? {
      max_pause_days: Math.max(policy.pause.max_pause_days * 2, policy.pause.max_pause_days),
      max_total_span_days: Math.round(policy.max_total_span_days * 1.5),
      max_pauses: policy.pause.max_pauses_per_enrollment + 1,
    },
  }))
  .refine((policy) => policy.min_gap_days <= policy.max_gap_days, { message: "min_gap_days больше max_gap_days" });

export type PacePolicy = z.output<typeof PacePolicySchema>;

export const RefundMethodSchema = z.enum([
  "proportional_lessons",
  "proportional_weeks",
  "proportional_max",
  "proportional_units",
  "unstarted_full",
]);
export type RefundMethod = z.infer<typeof RefundMethodSchema>;

export function defaultPace(): PacePolicy {
  return PacePolicySchema.parse({
    min_gap_days: 7,
    max_gap_days: 31,
    max_total_span_days: 120,
    first_payment_max_delay_days: 14,
    allow_merge_modules: true,
    max_modules_per_payment: 2,
    pause: { max_pause_days: 30, max_pauses_per_enrollment: 2, second_pause_max_days: 14 },
    rescue: { retry_hours: [24, 72], rescue_days: 3, warnings_before_pause: 2 },
    owner_limits: { max_pause_days: 60, max_total_span_days: 180, max_pauses: 3 },
  });
}

export function parsePace(raw: unknown): PacePolicy {
  return PacePolicySchema.parse(raw);
}
