const NBSP = "\u00a0";
const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

let displayTimezone = "Asia/Novosibirsk";

export function setDisplayTimezone(timezone: string | null | undefined): void {
  if (timezone) displayTimezone = timezone;
}

function groupDigits(value: number): string {
  return String(Math.abs(Math.trunc(value))).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value < 0 ? "−" : ""}${groupDigits(value)}`;
}

export function formatRub(kop: number | null | undefined): string {
  if (kop === null || kop === undefined || !Number.isFinite(kop)) return "—";
  const negative = kop < 0;
  const abs = Math.abs(Math.round(kop));
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  const fractionPart = fraction ? `,${String(fraction).padStart(2, "0")}` : "";
  return `${negative ? "−" : ""}${groupDigits(whole)}${fractionPart}${NBSP}₽`;
}

export function rubToKop(rub: number): number {
  return Math.round(rub * 100);
}

export function kopToRub(kop: number): number {
  return Math.round(kop) / 100;
}

function parseDay(date: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
}

export function formatDay(date: string | null | undefined): string {
  if (!date) return "—";
  const parts = parseDay(date);
  if (!parts) return date;
  return `${parts.day}${NBSP}${MONTHS_GENITIVE[parts.month]}`;
}

export function formatDayShort(date: string | null | undefined): string {
  if (!date) return "—";
  const parts = parseDay(date);
  if (!parts) return date;
  return `${parts.day}${NBSP}${MONTHS_SHORT[parts.month]}`;
}

function zoned(iso: string, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(iso))) map[part.type] = part.value;
  return {
    day: `${map.year}-${map.month}-${map.day}`,
    time: `${map.hour}:${map.minute}`,
    seconds: map.second ?? "00",
    weekday: map.weekday ?? "",
  };
}

const WEEKDAYS: Record<string, string> = { Mon: "пн", Tue: "вт", Wed: "ср", Thu: "чт", Fri: "пт", Sat: "сб", Sun: "вс" };

function validIso(iso: string | null | undefined): iso is string {
  return Boolean(iso) && !Number.isNaN(Date.parse(iso as string));
}

export function formatDateTime(iso: string | null | undefined, timezone = displayTimezone): string {
  if (!validIso(iso)) return "—";
  const value = zoned(iso, timezone);
  return `${formatDay(value.day)}, ${value.time}`;
}

export function formatDateTimeShort(iso: string | null | undefined, timezone = displayTimezone): string {
  if (!validIso(iso)) return "—";
  const value = zoned(iso, timezone);
  return `${formatDayShort(value.day)}, ${value.time}`;
}

export function formatTime(iso: string | null | undefined, timezone = displayTimezone, withSeconds = false): string {
  if (!validIso(iso)) return "—";
  const value = zoned(iso, timezone);
  return withSeconds ? `${value.time}:${value.seconds}` : value.time;
}

export function zonedParts(iso: string, timezone = displayTimezone): { day: string; time: string; weekday: string } {
  const value = zoned(iso, timezone);
  return { day: value.day, time: value.time, weekday: WEEKDAYS[value.weekday] ?? value.weekday };
}

export function formatUsd(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return "—";
  return `$${amount.toFixed(amount !== 0 && amount < 0.01 ? 5 : 4)}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}${NBSP}мс`;
  return `${(ms / 1000).toFixed(1).replace(".", ",")}${NBSP}с`;
}

export function plural(count: number, forms: [string, string, string]): string {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

export function countWord(count: number, forms: [string, string, string]): string {
  return `${formatNumber(count)}${NBSP}${plural(count, forms)}`;
}

export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : "";
}
