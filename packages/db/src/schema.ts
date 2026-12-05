import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const kop = (name: string) => bigint(name, { mode: "number" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const accounts = pgTable("accounts", {
  id: id(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Novosibirsk"),
  loginTokenHash: text("login_token_hash").notNull().unique(),
  ownerTgId: bigint("owner_tg_id", { mode: "number" }),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  id: id(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const accountInvites = pgTable("account_invites", {
  id: id(),
  createdBy: uuid("created_by").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  codeHash: text("code_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedBy: uuid("used_by").references(() => accounts.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export type DemoClock = { anchorReal: string; anchorVirtual: string; speed: number; paused: boolean };
export type McpCapabilities = {
  tools: string[];
  savePaymentMethod: boolean;
  paymentMethodId: boolean;
  receipt: boolean;
  refund: boolean;
  receipts: boolean;
  checkedAt: string;
};

export const sellers = pgTable("sellers", {
  id: id(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tone: text("tone").notNull().default(""),
  botTokenEnc: text("bot_token_enc"),
  botUsername: text("bot_username"),
  botId: bigint("bot_id", { mode: "number" }),
  webhookSecretEnc: text("webhook_secret_enc"),
  botStatus: text("bot_status").notNull().default("missing"),
  mcpTokenEnc: text("mcp_token_enc"),
  mcpStatus: text("mcp_status").notNull().default("missing"),
  mcpTools: jsonb("mcp_tools").$type<unknown[]>().notNull().default([]),
  mcpCapabilities: jsonb("mcp_capabilities").$type<McpCapabilities | null>(),
  openrouterKeyEnc: text("openrouter_key_enc"),
  llmStatus: text("llm_status").notNull().default("missing"),
  chargeMode: text("charge_mode").notNull().default("link"),
  taxSystemCode: integer("tax_system_code").notNull().default(1),
  isDemo: boolean("is_demo").notNull().default(false),
  demoClock: jsonb("demo_clock").$type<DemoClock | null>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const courses = pgTable(
  "courses",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    story: text("story").notNull().default(""),
    priceKop: kop("price_kop").notNull(),
    durationWeeks: integer("duration_weeks").notNull().default(8),
    delivery: text("delivery").notNull().default("chat_and_lessons"),
    refundMethod: text("refund_method").notNull().default("proportional_max"),
    pacePolicy: jsonb("pace_policy").$type<Record<string, unknown>>().notNull(),
    paceText: text("pace_text").notNull().default(""),
    vatCode: integer("vat_code").notNull().default(1),
    paymentSubject: text("payment_subject").notNull().default("service"),
    paymentMode: text("payment_mode").notNull().default("full_payment"),
    receiptItemName: text("receipt_item_name").notNull().default(""),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("courses_seller_code_uq").on(t.sellerId, t.code), check("courses_price_pos", sql`${t.priceKop} > 0`)],
);

export const courseModules = pgTable(
  "course_modules",
  {
    id: id(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    priceKop: kop("price_kop").notNull(),
    units: integer("units").notNull().default(1),
  },
  (t) => [uniqueIndex("course_modules_pos_uq").on(t.courseId, t.position), check("course_modules_price_pos", sql`${t.priceKop} > 0`)],
);

export const lessons = pgTable(
  "lessons",
  {
    id: id(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    modulePosition: integer("module_position").notNull(),
    position: integer("position").notNull(),
    week: integer("week"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    materialUrl: text("material_url"),
    isFree: boolean("is_free").notNull().default(false),
  },
  (t) => [uniqueIndex("lessons_pos_uq").on(t.courseId, t.position)],
);

/** Обложка курса, уже обрезанная в кабинете: JPEG от 640×360 до 1280×720. Отдельно от курса, чтобы картинка не читалась с каждым запросом курса. */
export const courseCovers = pgTable("course_covers", {
  courseId: uuid("course_id").primaryKey().references(() => courses.id, { onDelete: "cascade" }),
  image: bytea("image").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  /** file_id фото у бота продавца: повторно файл в Telegram не загружается. */
  tgFileId: text("tg_file_id"),
  updatedAt: updatedAt(),
});

export const courseChats = pgTable("course_chats", {
  courseId: uuid("course_id").primaryKey().references(() => courses.id, { onDelete: "cascade" }),
  tgChatId: bigint("tg_chat_id", { mode: "number" }).notNull(),
  title: text("title"),
  botCanInvite: boolean("bot_can_invite").notNull().default(false),
  botCanRestrict: boolean("bot_can_restrict").notNull().default(false),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
});

export const clients = pgTable(
  "clients",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    tgUserId: bigint("tg_user_id", { mode: "number" }).notNull(),
    tgUsername: text("tg_username"),
    firstName: text("first_name").notNull().default(""),
    phoneEnc: text("phone_enc"),
    isBlocked: boolean("is_blocked").notNull().default(false),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("clients_seller_tg_uq").on(t.sellerId, t.tgUserId)],
);

export type RefundQuoteState = {
  id: string;
  enrollmentId: string;
  refundKop: number;
  parts: { paymentId: string; amountKop: number }[];
  explanation: string;
  createdAt: string;
  confirmed?: boolean;
};

export type ConversationState = {
  courseId?: string;
  awaiting?: "contact" | null;
  strikes?: string[];
  refundQuote?: RefundQuoteState | null;
};

export const conversations = pgTable("conversations", {
  clientId: uuid("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
  piiStateEnc: text("pii_state_enc"),
  handoff: boolean("handoff").notNull().default(false),
  state: jsonb("state").$type<ConversationState>().notNull().default({}),
  updatedAt: updatedAt(),
});

export const enrollments = pgTable(
  "enrollments",
  {
    id: id(),
    number: bigserial("number", { mode: "number" }).notNull(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("negotiating"),
    chargeMode: text("charge_mode").notNull().default("link"),
    paymentMethodId: text("payment_method_id"),
    paidKop: kop("paid_kop").notNull().default(0),
    refundedKop: kop("refunded_kop").notNull().default(0),
    accessStartedAt: timestamp("access_started_at", { withTimezone: true }),
    accessPausedAt: timestamp("access_paused_at", { withTimezone: true }),
    currentPlanId: uuid("current_plan_id"),
    pausesUsed: integer("pauses_used").notNull().default(0),
    consentStepId: uuid("consent_step_id"),
    isSim: boolean("is_sim").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("enrollments_active_uq")
      .on(t.clientId, t.courseId)
      .where(sql`${t.status} not in ('refunded','cancelled','completed')`),
    check(
      "enrollments_status_chk",
      sql`${t.status} in ('negotiating','awaiting_first_payment','active','attention','paused','refund_pending','refunded','completed','cancelled')`,
    ),
  ],
);

export const consents = pgTable("consents", {
  id: id(),
  enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").notNull(),
  kind: text("kind").notNull().default("recurring"),
  givenAt: timestamp("given_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const plans = pgTable(
  "plans",
  {
    id: id(),
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    kind: text("kind").notNull().default("initial"),
    status: text("status").notNull().default("draft"),
    reason: text("reason"),
    items: jsonb("items").$type<{ seq: number; modules: number[]; dueDate: string; amountKop: number }[]>().notNull(),
    validation: jsonb("validation").$type<Record<string, unknown>>().notNull(),
    stepId: uuid("step_id"),
    createdAt: createdAt(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("plans_version_uq").on(t.enrollmentId, t.version),
    uniqueIndex("plans_one_active_uq").on(t.enrollmentId).where(sql`${t.status} = 'active'`),
    check(
      "plans_status_chk",
      sql`${t.status} in ('draft','pending_client','pending_owner','active','superseded','rejected','completed')`,
    ),
  ],
);

export const scheduleItems = pgTable(
  "schedule_items",
  {
    id: id(),
    planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    modulePositions: integer("module_positions").array().notNull(),
    amountKop: kop("amount_kop").notNull(),
    /** Внесено по этому пункту покупками уроков; плановое списание берёт остаток. */
    paidKop: kop("paid_kop").notNull().default(0),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    status: text("status").notNull().default("scheduled"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    rescueUntil: timestamp("rescue_until", { withTimezone: true }),
    warningsSent: integer("warnings_sent").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("schedule_items_seq_uq").on(t.planId, t.seq),
    index("schedule_items_due_idx").on(t.status, t.dueDate),
    check(
      "schedule_items_status_chk",
      sql`${t.status} in ('scheduled','notified','charging','paid','failed','rescue','unpaid','carried','cancelled','refunded')`,
    ),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    scheduleItemId: uuid("schedule_item_id").references(() => scheduleItems.id),
    kind: text("kind").notNull(),
    amountKop: kop("amount_kop").notNull(),
    status: text("status").notNull().default("creating"),
    ourKey: text("our_key").notNull().unique(),
    ykId: text("yk_id"),
    confirmationUrl: text("confirmation_url"),
    paymentMethodId: text("payment_method_id"),
    linkMessageId: bigint("link_message_id", { mode: "number" }),
    stepId: uuid("step_id"),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true }),
    pollUntil: timestamp("poll_until", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Один платёж в обработке на пункт графика; успешных может быть несколько, когда пункт оплачивают по урокам.
    uniqueIndex("payments_active_uq")
      .on(t.scheduleItemId)
      .where(sql`${t.status} in ('creating','pending','unknown')`),
    // replaced — ссылку заменили другой суммой; платёж ещё опрашивается: если клиент всё же оплатит, деньги зачтутся.
    check("payments_status_chk", sql`${t.status} in ('creating','pending','succeeded','canceled','unknown','failed','replaced')`),
    check("payments_amount_pos", sql`${t.amountKop} > 0`),
  ],
);

export const approvals = pgTable(
  "approvals",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    amountKop: kop("amount_kop"),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("approvals_pending_uq").on(t.enrollmentId, t.kind).where(sql`${t.status} = 'pending'`),
    check("approvals_status_chk", sql`${t.status} in ('pending','approved','rejected','expired')`),
  ],
);

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    approvalId: uuid("approval_id").notNull().references(() => approvals.id),
    paymentId: uuid("payment_id").notNull().references(() => payments.id),
    amountKop: kop("amount_kop").notNull(),
    status: text("status").notNull().default("creating"),
    ykId: text("yk_id"),
    stepId: uuid("step_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("refunds_approval_payment_uq").on(t.approvalId, t.paymentId),
    check("refunds_status_chk", sql`${t.status} in ('creating','pending','succeeded','canceled','unknown','failed')`),
  ],
);

export const receipts = pgTable("receipts", {
  id: id(),
  paymentId: uuid("payment_id").references(() => payments.id),
  refundId: uuid("refund_id").references(() => refunds.id),
  ykReceiptId: text("yk_receipt_id").unique(),
  type: text("type").notNull(),
  status: text("status").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export const rescueCases = pgTable("rescue_cases", {
  id: id(),
  enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
  scheduleItemId: uuid("schedule_item_id").notNull().unique().references(() => scheduleItems.id),
  amountKop: kop("amount_kop").notNull(),
  status: text("status").notNull().default("open"),
  savedKop: kop("saved_kop").notNull().default(0),
  savedVia: text("saved_via"),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

export const inviteLinks = pgTable("invite_links", {
  id: id(),
  courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
  enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
  link: text("link").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const chatMemberships = pgTable(
  "chat_memberships",
  {
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.clientId] })],
);

export const lessonProgress = pgTable(
  "lesson_progress",
  {
    enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    lessonPosition: integer("lesson_position").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.enrollmentId, t.lessonPosition] })],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    author: text("author").notNull(),
    body: text("body").notNull(),
    bodyProtected: text("body_protected"),
    createdAt: createdAt(),
  },
  (t) => [index("messages_client_idx").on(t.clientId, t.createdAt)],
);

export const tgUpdates = pgTable(
  "tg_updates",
  {
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    updateId: bigint("update_id", { mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sellerId, t.updateId] })],
);

export const llmCalls = pgTable("llm_calls", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
  courseId: uuid("course_id"),
  purpose: text("purpose").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
  toolsCalled: jsonb("tools_called").$type<string[]>().notNull().default([]),
  durationMs: integer("duration_ms").notNull().default(0),
  ok: boolean("ok").notNull(),
  error: text("error"),
  createdAt: createdAt(),
});

export const mcpLog = pgTable(
  "mcp_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    courseId: uuid("course_id"),
    clientId: uuid("client_id"),
    enrollmentId: uuid("enrollment_id"),
    stepId: uuid("step_id").notNull(),
    refStepId: uuid("ref_step_id"),
    phase: text("phase").notNull(),
    actor: text("actor").notNull(),
    tool: text("tool").notNull(),
    args: jsonb("args").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull(),
    summary: text("summary").notNull(),
    via: text("via").notNull().default("mcp"),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [
    index("mcp_log_client_idx").on(t.clientId, t.id),
    index("mcp_log_course_idx").on(t.courseId, t.id),
    check("mcp_log_phase_chk", sql`${t.phase} in ('model_request','code_decision','mcp_response')`),
  ],
);

export const guardEvents = pgTable("guard_events", {
  id: id(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
  clientId: uuid("client_id"),
  kind: text("kind").notNull(),
  rule: text("rule").notNull(),
  excerpt: text("excerpt").notNull().default(""),
  createdAt: createdAt(),
});

export const events = pgTable(
  "events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    courseId: uuid("course_id"),
    enrollmentId: uuid("enrollment_id"),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    virtualAt: timestamp("virtual_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("events_course_idx").on(t.courseId, t.id)],
);

export const simRuns = pgTable(
  "sim_runs",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("running"),
    stepIndex: integer("step_index").notNull().default(0),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sim_runs_one_running_uq").on(t.sellerId).where(sql`${t.status} in ('running','paused')`)],
);
