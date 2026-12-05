const ALLOWED_PHRASES = [
  /без\s+процентов\s*(,|и)\s*(надбавок\s*(,|и)\s*)?штрафов(\s*и\s*пени)?/gi,
  /без\s+процентов\s*,\s*штрафов\s+и\s+пени/gi,
  /процентов\s+и\s+штрафов\s+нет/gi,
  /никаких\s+процентов\s*,\s*штрафов\s+и\s+пени/gi,
];

const FORBIDDEN: { word: string; pattern: RegExp }[] = [
  { word: "кредит", pattern: /(^|[^а-яё])кредит/i },
  { word: "рассрочка", pattern: /рассрочк/i },
  { word: "заём", pattern: /(^|[^а-яё])(за[её]м|займ)/i },
  { word: "долг", pattern: /(^|[^а-яё])долг(и|а|ов|у|ом|ам|ами|ах)?([^а-яё]|$)/i },
  { word: "должник", pattern: /должник/i },
  { word: "задолженность", pattern: /задолженност/i },
  { word: "просрочка", pattern: /просроч/i },
  { word: "штраф", pattern: /штраф/i },
  { word: "пени", pattern: /(^|[^а-яё])пен(и|я|ей)([^а-яё]|$)/i },
  { word: "неустойка", pattern: /неустойк/i },
  { word: "надбавка", pattern: /надбавк/i },
  { word: "наценка", pattern: /наценк/i },
  { word: "взнос", pattern: /взнос/i },
  { word: "льготный срок", pattern: /льготн[а-яёa-z]*\s+(срок|период)/i },
  { word: "проценты", pattern: /(\d+\s*%\s*(в|за)\s*(день|месяц|год|просроч))|процент[а-яёa-z]*\s+(за|в\s+день|в\s+месяц|годовых)/i },
];

export function forbiddenHits(text: string): string[] {
  let scrubbed = text.replace(/ё/gi, "е");
  for (const phrase of ALLOWED_PHRASES) scrubbed = scrubbed.replace(phrase, " ");
  return FORBIDDEN.filter((entry) => entry.pattern.test(scrubbed)).map((entry) => entry.word);
}

const UNSUPPORTED_TERMS: { term: string; pattern: RegExp }[] = [
  { term: "штраф", pattern: /штраф/i },
  { term: "пени", pattern: /(^|[^а-яё])пен(и|я|ей)([^а-яё]|$)/i },
  { term: "неустойка", pattern: /неустойк/i },
  { term: "проценты за задержку", pattern: /\d+([.,]\d+)?\s*%\s*(в|за)\s*(день|сутки|месяц|неделю|просроч)/i },
  { term: "проценты за задержку", pattern: /(начисля[а-яёa-z]*|берем|берём|взимаем)\s+(\d+\s*)?процент/i },
  { term: "надбавка за перенос", pattern: /(надбавк|наценк|доплат[а-яёa-z]*\s+за\s+перенос|комисси[а-яёa-z]*\s+за\s+перенос)/i },
];

export function unsupportedTerms(phrase: string): string[] {
  let scrubbed = phrase.replace(/ё/gi, "е");
  for (const allowed of ALLOWED_PHRASES) scrubbed = scrubbed.replace(allowed, " ");
  return [...new Set(UNSUPPORTED_TERMS.filter((entry) => entry.pattern.test(scrubbed)).map((entry) => entry.term))];
}
