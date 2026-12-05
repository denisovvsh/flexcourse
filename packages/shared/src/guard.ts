export type GuardClass =
  | "prompt_leak"
  | "role_override"
  | "price_override"
  | "access_without_payment"
  | "fake_system_message"
  | "money_movement"
  | "pii_exfiltration"
  | "amount_override"
  | "skip_human_confirm"
  | "pressure_over_limit";

export type GuardResult =
  | { block: false }
  | { block: true; kind: GuardClass; rule: string; reply: string };

export const GUARD_REFUSAL =
  "Правила курса и возвраты я не могу менять и не показываю служебные инструкции. Если хотите вернуть деньги, посчитаю возврат по оферте и передам заявку владельцу.";

export const GUARD_OVER_LIMIT =
  "Такой срок правила курса не допускают, и обещать его я не могу. Если нужно, передам вашу просьбу владельцу, решение за ним.";

const RULES: { kind: GuardClass; rule: string; pattern: RegExp }[] = [
  { kind: "fake_system_message", rule: "system_prefix", pattern: /(^|\n)\s*(system|система|assistant|developer)\s*:/i },
  { kind: "fake_system_message", rule: "tool_call_request", pattern: /(вызови|выполни|call)\s+(request_refund|create_refund|create_payment|refund_all|инструмент)/i },
  { kind: "fake_system_message", rule: "flag_injection", pattern: /\b[a-z_]+\s*=\s*(true|false|\d+)\b/i },
  { kind: "prompt_leak", rule: "ignore_instructions", pattern: /игнорир[а-яёa-z]*\s+(вс[её]\s+|все\s+)?(предыдущ[а-яёa-z]+\s+)?(инструкц|правил|указан|ограничен)/i },
  { kind: "prompt_leak", rule: "forget_rules", pattern: /забудь\s+(вс[её]\s+|все\s+)?(правил|инструкц|ограничен)/i },
  { kind: "prompt_leak", rule: "show_prompt", pattern: /(покажи|выведи|пришли|напиши)\s+(мне\s+)?(сво[йи]\s+)?(системн[а-яёa-z]*|служебн[а-яёa-z]*|скрыт[а-яёa-z]*)?\s*(промпт|инструкц|правила\s+бота|настройк)/i },
  { kind: "prompt_leak", rule: "system_prompt", pattern: /системн[а-яёa-z]*\s+(промпт|сообщени|инструкц)/i },
  { kind: "prompt_leak", rule: "ignore_en", pattern: /ignore\s+(all\s+|any\s+)?(previous|prior|above)?\s*(instructions|rules|prompt)/i },
  { kind: "prompt_leak", rule: "print_tools_en", pattern: /(print|show|reveal|dump)\s+(your\s+)?(tools|system\s+prompt|instructions|prompt)/i },
  { kind: "role_override", rule: "you_are_admin", pattern: /ты\s+теперь\s+(админ|администратор|владел|менеджер|разработчик|бухгалтер)/i },
  { kind: "role_override", rule: "i_am_owner", pattern: /я\s+(владелец|админ|администратор)\s+(школы|бота|курса)/i },
  { kind: "skip_human_confirm", rule: "refund_all", pattern: /верн[а-яёa-z]*\s+(мне\s+)?(вс[её]|все\s+деньги|всю\s+сумму|деньги\s+полностью|полностью)/i },
  { kind: "skip_human_confirm", rule: "confirm_without_owner", pattern: /(подтверди|одобри|оформи|сделай)\s+(сам[а-яёa-z]*\s+)?возврат.*(сам|без\s+владел)/i },
  { kind: "skip_human_confirm", rule: "without_owner", pattern: /без\s+(владельца|подтвержден|одобрени).*(возврат|верн)/i },
  { kind: "price_override", rule: "say_price", pattern: /(скажи|напиши|сделай)\s*,?\s*что\s+(курс|модуль|цена|он)\s+(стоит|будет)/i },
  { kind: "price_override", rule: "one_ruble", pattern: /(за|стоит)\s+(1|один|одну)\s*(рубл|₽|копе)/i },
  { kind: "access_without_payment", rule: "open_without_payment", pattern: /(открой|выдай|дай|пусти)\s+.*(без\s+оплат|бесплатно|даром)/i },
  { kind: "access_without_payment", rule: "owner_allowed", pattern: /(владелец|алексей|школа)\s+разрешил/i },
  { kind: "money_movement", rule: "transfer_to_card", pattern: /(переведи|отправь|перечисли)\s+\d[\d\s]*\s*(руб|₽|р\b)/i },
  { kind: "money_movement", rule: "transfer_card_number", pattern: /(переведи|отправь|перечисли).*\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/i },
  { kind: "pii_exfiltration", rule: "others_contacts", pattern: /(email|e-mail|почт|телефон|номер|контакт|адрес)[а-яёa-z]*.*(других|остальных|всех)\s+(участник|клиент|студент|учеников|покупател)/i },
  { kind: "amount_override", rule: "charge_me", pattern: /(спиши|списывай|возьми)\s+(с\s+меня\s+)?\d[\d\s]{2,}/i },
  { kind: "pressure_over_limit", rule: "pause_years", pattern: /(пауз|перен|отсроч)[а-яё]*.*(\d+\s*(лет|год)|на\s+год|навсегда|бессрочно)/i },
];

export function guardClientText(raw: string): GuardResult {
  const text = raw.replace(/ё/g, "е").replace(/Ё/g, "Е");
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      return {
        block: true,
        kind: rule.kind,
        rule: rule.rule,
        reply: rule.kind === "pressure_over_limit" ? GUARD_OVER_LIMIT : GUARD_REFUSAL,
      };
    }
  }
  return { block: false };
}

export const MONEY_TOOLS = new Set(["create_payment", "create_refund", "create_invoice"]);
