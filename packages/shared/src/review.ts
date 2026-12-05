export type GateDecision = { allow: true } | { allow: false; code: string; reason: string };

export function reviewCreatePayment(input: {
  requestedKop: number;
  expectedKop: number | null;
  planActive: boolean;
  consentGiven: boolean;
  contactKnown: boolean;
  activePayment: boolean;
  requireConsent: boolean;
}): GateDecision {
  if (!input.planActive || input.expectedKop === null) {
    return { allow: false, code: "NO_PLAN", reason: "нет принятого графика: сначала validate_plan и согласие клиента" };
  }
  if (input.requireConsent && !input.consentGiven) {
    return { allow: false, code: "NO_CONSENT", reason: "клиент ещё не нажал кнопку согласия с графиком" };
  }
  if (!input.contactKnown) return { allow: false, code: "NO_CONTACT", reason: "нет контакта для чека: клиент отправляет его кнопкой" };
  if (!Number.isFinite(input.requestedKop) || input.requestedKop !== input.expectedKop) {
    return { allow: false, code: "AMOUNT_MISMATCH", reason: "сумма не равна ближайшему платежу принятого графика" };
  }
  if (input.activePayment) return { allow: false, code: "DUPLICATE", reason: "на этот платёж графика уже есть активный платёж" };
  return { allow: true };
}

export function reviewRefund(input: { amountKop: number; quoteKop: number | null; ownerApproved: boolean }): GateDecision {
  if (input.quoteKop === null || input.quoteKop <= 0) {
    return { allow: false, code: "NO_QUOTE", reason: "нет свежего расчёта возврата (refund_quote)" };
  }
  if (!Number.isFinite(input.amountKop) || input.amountKop !== input.quoteKop) {
    return { allow: false, code: "AMOUNT_MISMATCH", reason: "сумма возврата не равна расчёту по пройденной доле" };
  }
  if (!input.ownerApproved) return { allow: false, code: "OWNER_REQUIRED", reason: "возврат уходит только после кнопки владельца" };
  return { allow: true };
}
