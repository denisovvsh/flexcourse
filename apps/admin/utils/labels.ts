import type { KeyStatus, LogActor, LogPhase, MessageAuthor, RefundMethod } from "~/types/api";

export type BadgeColor = "green" | "red" | "amber" | "gray" | "sky" | "violet" | "primary" | "orange";

export interface StatusView {
  label: string;
  color: BadgeColor;
}

const TEXT_CLASS: Record<BadgeColor, string> = {
  green: "text-green-600",
  red: "text-red-600",
  amber: "text-amber-600",
  gray: "text-gray-400",
  sky: "text-sky-600",
  violet: "text-violet-600",
  primary: "text-primary-600",
  orange: "text-orange-600",
};

export const statusTextClass = (color: BadgeColor) => TEXT_CLASS[color];

function lookup(table: Record<string, StatusView>, value: string | null | undefined): StatusView {
  if (!value) return { label: "—", color: "gray" };
  return table[value] ?? { label: value, color: "gray" };
}

const ENROLLMENT_STATUS: Record<string, StatusView> = {
  negotiating: { label: "договариваемся", color: "sky" },
  awaiting_first_payment: { label: "ждём первый платёж", color: "amber" },
  active: { label: "идёт по графику", color: "green" },
  attention: { label: "платёж не прошёл", color: "red" },
  paused: { label: "доступ на паузе", color: "orange" },
  refund_pending: { label: "возврат у владельца", color: "violet" },
  refunded: { label: "возврат оформлен", color: "gray" },
  completed: { label: "курс оплачен", color: "primary" },
  cancelled: { label: "отменена", color: "gray" },
};

export const enrollmentStatus = (value: string | null | undefined) => lookup(ENROLLMENT_STATUS, value);

const SCHEDULE_ITEM_STATUS: Record<string, StatusView> = {
  scheduled: { label: "запланирован", color: "gray" },
  notified: { label: "напомнили", color: "sky" },
  charging: { label: "списываем", color: "amber" },
  paid: { label: "оплачен", color: "green" },
  failed: { label: "не прошёл", color: "red" },
  rescue: { label: "ищем решение", color: "amber" },
  unpaid: { label: "не оплачен", color: "red" },
  carried: { label: "перенесён", color: "gray" },
  cancelled: { label: "отменён", color: "gray" },
  refunded: { label: "возвращён, остаток засчитан", color: "violet" },
};

export const scheduleItemStatus = (value: string | null | undefined) => lookup(SCHEDULE_ITEM_STATUS, value);

const PAYMENT_STATUS: Record<string, StatusView> = {
  creating: { label: "создаётся", color: "gray" },
  pending: { label: "ждёт оплаты", color: "amber" },
  waiting_for_capture: { label: "ждёт подтверждения", color: "amber" },
  succeeded: { label: "прошёл", color: "green" },
  canceled: { label: "отклонён", color: "red" },
  unknown: { label: "уточняем статус", color: "amber" },
  failed: { label: "ошибка", color: "red" },
};

export const paymentStatus = (value: string | null | undefined) => lookup(PAYMENT_STATUS, value);

const REFUND_STATUS: Record<string, StatusView> = {
  ...PAYMENT_STATUS,
  pending: { label: "в обработке", color: "amber" },
  succeeded: { label: "оформлен", color: "green" },
};

export const refundStatus = (value: string | null | undefined) => lookup(REFUND_STATUS, value);

const RECEIPT_STATUS: Record<string, StatusView> = {
  pending: { label: "формируется", color: "amber" },
  succeeded: { label: "зарегистрирован", color: "green" },
  canceled: { label: "не зарегистрирован", color: "red" },
};

export const receiptStatus = (value: string | null | undefined) => lookup(RECEIPT_STATUS, value);

const RECEIPT_TYPE: Record<string, string> = {
  payment: "приход",
  refund: "возврат прихода",
};

export const receiptType = (value: string) => RECEIPT_TYPE[value] ?? value;

const PAYMENT_KIND: Record<string, string> = {
  first: "первый платёж",
  recurring: "автосписание",
  link: "по ссылке",
  pay_now: "кнопка «оплатить сейчас»",
};

export const paymentKind = (value: string) => PAYMENT_KIND[value] ?? value;

const PLAN_STATUS: Record<string, StatusView> = {
  draft: { label: "черновик", color: "gray" },
  pending_client: { label: "ждёт клиента", color: "sky" },
  pending_owner: { label: "ждёт владельца", color: "violet" },
  active: { label: "действует", color: "green" },
  superseded: { label: "заменён", color: "gray" },
  rejected: { label: "отклонён", color: "red" },
  completed: { label: "выполнен", color: "primary" },
};

export const planStatus = (value: string | null | undefined) => lookup(PLAN_STATUS, value);

const PLAN_KIND: Record<string, string> = {
  initial: "первый график",
  revision: "новый график",
};

export const planKind = (value: string) => PLAN_KIND[value] ?? value;

const APPROVAL_KIND: Record<string, StatusView> = {
  refund: { label: "возврат", color: "violet" },
  plan: { label: "график вне правил", color: "amber" },
};

export const approvalKind = (value: string) => lookup(APPROVAL_KIND, value);

const APPROVAL_STATUS: Record<string, StatusView> = {
  pending: { label: "ждёт решения", color: "amber" },
  approved: { label: "разрешено", color: "green" },
  rejected: { label: "отклонено", color: "red" },
  expired: { label: "истекло", color: "gray" },
};

export const approvalStatus = (value: string | null | undefined) => lookup(APPROVAL_STATUS, value);

const KEY_STATUS: Record<KeyStatus, StatusView> = {
  missing: { label: "не задан", color: "gray" },
  unchecked: { label: "не проверен", color: "amber" },
  ok: { label: "работает", color: "green" },
  error: { label: "ошибка", color: "red" },
};

export const keyStatus = (value: string | null | undefined) => lookup(KEY_STATUS, value);

const LOG_ACTOR: Record<LogActor, StatusView> = {
  model: { label: "модель", color: "violet" },
  code: { label: "код", color: "sky" },
  scheduler: { label: "планировщик", color: "orange" },
  owner: { label: "владелец", color: "primary" },
};

export const logActor = (value: string) => lookup(LOG_ACTOR, value);

const LOG_PHASE: Record<LogPhase, string> = {
  model_request: "запрос модели",
  code_decision: "решение кода",
  mcp_response: "ответ ЮKassa",
};

export const logPhase = (value: string) => LOG_PHASE[value as LogPhase] ?? value;

const GREEN_STATUSES = new Set(["ok", "allowed", "succeeded", "pending", "within_policy", "quoted", "approved", "active"]);
const RED_STATUSES = new Set(["rejected", "error", "canceled", "failed", "declined"]);
const AMBER_STATUSES = new Set(["held", "unknown", "needs_owner", "waiting_owner", "waiting_for_capture"]);

export function logStatusColor(status: string): BadgeColor {
  if (GREEN_STATUSES.has(status)) return "green";
  if (RED_STATUSES.has(status)) return "red";
  if (AMBER_STATUSES.has(status)) return "amber";
  return "gray";
}

const MESSAGE_AUTHOR: Record<MessageAuthor, string> = {
  client: "Клиент",
  bot: "Бот",
  owner: "Владелец",
  system: "Система",
};

export const messageAuthor = (value: MessageAuthor) => MESSAGE_AUTHOR[value] ?? value;

export const REFUND_METHODS: { value: RefundMethod; label: string }[] = [
  { value: "proportional_units", label: "пропорционально пройденным занятиям" },
  { value: "proportional_lessons", label: "пропорционально открытым урокам" },
  { value: "proportional_weeks", label: "пропорционально прошедшим неделям" },
  { value: "proportional_max", label: "по большей доле: недели или уроки" },
  { value: "unstarted_full", label: "неначатые части возвращаются полностью" },
];

export const refundMethod = (value: string) => REFUND_METHODS.find((item) => item.value === value)?.label ?? value;

export const VAT_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "без НДС" },
  { value: 2, label: "НДС 0%" },
  { value: 7, label: "НДС 5%" },
  { value: 8, label: "НДС 7%" },
  { value: 3, label: "НДС 10%" },
  { value: 4, label: "НДС 20%" },
  { value: 11, label: "НДС 22%" },
];

export const vatLabel = (value: number) => VAT_OPTIONS.find((item) => item.value === value)?.label ?? `код ${value}`;

export const TAX_SYSTEMS: { value: number; label: string }[] = [
  { value: 1, label: "ОСН" },
  { value: 2, label: "УСН «доходы»" },
  { value: 3, label: "УСН «доходы минус расходы»" },
  { value: 5, label: "ЕСХН" },
  { value: 6, label: "Патент" },
];

export const CHARGE_MODE: Record<string, string> = {
  auto: "автосписание",
  link: "ссылка на каждый платёж",
};

const RUN_STATUS: Record<string, StatusView> = {
  running: { label: "сценарий идёт", color: "green" },
  paused: { label: "на паузе", color: "amber" },
  finished: { label: "сценарий завершён", color: "primary" },
  aborted: { label: "остановлен", color: "gray" },
};

export const runStatus = (value: string | null | undefined) => lookup(RUN_STATUS, value);

export const DEMO_SPEEDS: { value: number; label: string }[] = [
  { value: 8640, label: "1 день = 10 с" },
  { value: 17280, label: "1 день = 5 с" },
  { value: 28800, label: "1 день = 3 с" },
  { value: 86400, label: "1 день = 1 с" },
];

const EVENT_TRIGGERS: Record<string, string> = {
  payment_succeeded: "после оплаты",
  charge_failed: "после отказа банка",
  plan_revision_pending: "когда агент предложит график",
  plan_revision_activated: "когда новый график принят",
  access_paused: "когда доступ встанет на паузу",
  approval_pending: "когда заявка придёт владельцу",
  refund_succeeded: "после возврата",
  pay_now: "после нажатия «оплатить сейчас»",
};

export function eventTrigger(trigger: string): string {
  const [type = "", arg] = trigger.split(":");
  const label = EVENT_TRIGGERS[type] ?? type;
  return arg ? `${label} (платёж ${arg})` : label;
}
