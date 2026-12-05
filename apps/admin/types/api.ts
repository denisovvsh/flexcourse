export type KeyStatus = "missing" | "unchecked" | "ok" | "error";
export type ChargeMode = "auto" | "link";

export interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

export interface Account {
  id: string;
  name: string;
  timezone: string;
  ownerTgId?: number | null;
}

export interface McpCapabilities {
  tools: string[];
  savePaymentMethod: boolean;
  paymentMethodId: boolean;
  receipt: boolean;
  refund: boolean;
  receipts: boolean;
  checkedAt: string;
}

export interface Seller {
  id: string;
  name: string;
  tone: string;
  isDemo: boolean;
  botUsername: string | null;
  botToken: string;
  mcpToken: string;
  openRouterKey: string;
  botStatus: KeyStatus;
  mcpStatus: KeyStatus;
  llmStatus: KeyStatus;
  chargeMode: ChargeMode;
  capabilities: McpCapabilities | null;
  taxSystemCode: number;
  courseCount: number | null;
}

/** Что пропадёт из кабинета при удалении продавца или курса. */
export interface RemovalSummary {
  courses: number;
  clients: number;
  paidPayments: number;
  scheduledPayments: number;
  inFlight: number;
}

export interface CheckResult {
  ok: boolean;
  status: string;
  detail: string;
}

export type SecretKind = "bot" | "mcp" | "llm";

export interface SellerChecksResponse {
  seller: Seller;
  checks: Partial<Record<SecretKind, CheckResult>>;
}

export type RefundMethod = "proportional_lessons" | "proportional_weeks" | "proportional_max" | "proportional_units" | "unstarted_full";

export interface PacePolicy {
  min_gap_days: number;
  max_gap_days: number;
  max_total_span_days: number;
  first_payment_max_delay_days: number;
  allow_merge_modules: boolean;
  max_modules_per_payment: number;
  pause: {
    max_pause_days: number;
    max_pauses_per_enrollment: number;
    second_pause_max_days: number;
  };
  rescue: {
    retry_hours: number[];
    rescue_days: number;
    warnings_before_pause: number;
  };
  owner_limits?: {
    max_pause_days: number;
    max_total_span_days: number;
    max_pauses: number;
  };
}

export interface Course {
  id: string;
  sellerId: string;
  code: string;
  title: string;
  description: string;
  story: string;
  priceKop: number;
  durationWeeks: number;
  delivery: string;
  refundMethod: RefundMethod;
  pacePolicy: PacePolicy;
  paceText: string;
  vatCode: number;
  paymentSubject: string;
  paymentMode: string;
  receiptItemName: string;
  isDemo: boolean;
  createdAt: string;
  cover?: CourseCover | null;
}

export interface CourseModule {
  id: string;
  courseId: string;
  position: number;
  title: string;
  priceKop: number;
  units: number;
}

export interface Lesson {
  id: string;
  courseId: string;
  modulePosition: number;
  position: number;
  week: number | null;
  title: string;
  body: string;
  materialUrl: string | null;
  isFree: boolean;
}

export interface CourseChat {
  courseId?: string;
  tgChatId: number;
  title: string | null;
  botCanInvite: boolean;
  botCanRestrict: boolean;
  checkedAt: string | null;
}

export interface CourseDetails extends Course {
  sellerName: string;
  botUsername: string | null;
  deepLink: string | null;
  modules: CourseModule[];
  lessons: Lesson[];
  chat: CourseChat | null;
  cover: CourseCover | null;
}

export interface CourseCover {
  url: string;
  width: number;
  height: number;
}

export interface DraftModule {
  position: number;
  title: string;
  price_rub: number;
  units: number;
}

export interface CourseDraft {
  title: string;
  description: string;
  price_rub: number;
  duration_weeks: number;
  modules: DraftModule[];
  pace: PacePolicy;
  refund_method: RefundMethod;
  access: { kind: "chat" | "none" };
  receipt?: { item_name: string; payment_subject: string; payment_mode: string };
  must_ask: string[];
  unsupported_terms?: string[];
}

export interface ParseResponse {
  draft: CourseDraft;
  elapsedMs: number;
}

export type EnrollmentStatus =
  | "negotiating"
  | "awaiting_first_payment"
  | "active"
  | "attention"
  | "paused"
  | "refund_pending"
  | "refunded"
  | "completed"
  | "cancelled";

export interface DemoClock {
  anchorReal: string;
  anchorVirtual: string;
  speed: number;
  paused: boolean;
}

export interface UpcomingItem {
  itemId: string;
  clientId: string;
  clientName: string;
  enrollmentNumber: number;
  dueDate: string;
  amountKop: number;
  modules: number[];
  status: string;
}

export interface TodayResponse {
  today: string;
  now: string;
  demoClock: DemoClock | null;
  isDemoCourse: boolean;
  upcoming: UpcomingItem[];
  pendingApprovals: number;
  savedKop: number;
  atRiskKop: number;
  pausedAccess: number;
}

export interface ClientListRow {
  clientId: string;
  enrollmentId: string;
  number: number;
  name: string;
  username: string | null;
  status: EnrollmentStatus;
  paidKop: number;
  refundedKop: number;
  priceKop: number;
  accessPaused: boolean;
  nextDue: { date: string; amountKop: number; status: string } | null;
}

export interface PlanItem {
  seq: number;
  dueDate: string;
  modules: number[];
  amountKop: number;
}

export interface Violation {
  code: string;
  severity: "hard" | "soft";
  message: string;
}

export type ApprovalKind = "refund" | "plan";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

export interface Approval {
  id: string;
  kind: ApprovalKind;
  status: ApprovalStatus;
  amountKop: number | null;
  summary: string;
  clientName: string;
  clientId: string;
  number: number;
  before: { items: PlanItem[] } | null;
  after: { items: PlanItem[]; violations: Violation[] } | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface ApprovalDecision {
  ok: boolean;
  summary?: string;
}

export interface Payment {
  id: string;
  kind: string;
  amountKop: number;
  status: string;
  ykId: string | null;
  createdAt: string;
  enrollmentId?: string;
  clientName?: string;
  number?: number;
}

export interface Refund {
  id: string;
  enrollmentId: string;
  approvalId: string;
  paymentId: string;
  amountKop: number;
  status: string;
  ykId: string | null;
  createdAt: string;
  clientName?: string;
  number?: number;
}

export interface Receipt {
  id: string;
  paymentId: string | null;
  refundId: string | null;
  ykReceiptId: string | null;
  type: string;
  status: string;
  createdAt: string;
}

export type LogPhase = "model_request" | "code_decision" | "mcp_response";
export type LogActor = "model" | "code" | "scheduler" | "owner";

export interface McpLogEntry {
  id: number;
  stepId: string;
  refStepId: string | null;
  phase: LogPhase;
  actor: LogActor;
  tool: string;
  status: string;
  summary: string;
  via: "mcp" | "fake";
  durationMs: number | null;
  createdAt: string;
}

export interface LlmCall {
  id: number;
  clientId: string | null;
  purpose: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: string | number | null;
  toolsCalled: string[];
  durationMs: number;
  ok: boolean;
  error: string | null;
  createdAt: string;
}

export type MessageAuthor = "client" | "bot" | "owner" | "system";

export interface ChatMessage {
  id: string;
  direction: "in" | "out";
  author: MessageAuthor;
  body: string;
  createdAt: string;
}

export interface Enrollment {
  id: string;
  number: number;
  courseId: string;
  status: EnrollmentStatus;
  chargeMode: ChargeMode;
  paidKop: number;
  refundedKop: number;
  accessPausedAt: string | null;
  currentPlanId: string | null;
  pausesUsed: number;
  createdAt: string;
}

export interface Plan {
  id: string;
  version: number;
  kind: string;
  status: string;
  items: PlanItem[];
  createdAt: string;
}

export interface ScheduleItem {
  id: string;
  planId: string;
  seq: number;
  modulePositions: number[];
  amountKop: number;
  dueDate: string;
  status: string;
}

export interface CardApproval {
  id: string;
  kind: ApprovalKind;
  status: ApprovalStatus;
  amountKop: number | null;
  summary: string;
  createdAt: string;
}

export interface ClientCard {
  client: {
    id: string;
    name: string;
    username: string | null;
    isBlocked: boolean;
    hasPhone: boolean;
    handoff: boolean;
  };
  seller: { id: string; name: string; botUsername: string | null };
  enrollment: Enrollment | null;
  messages: ChatMessage[];
  tokens: { in: number; out: number; costUsd: number; calls: number };
  plans: Plan[];
  scheduleItems: ScheduleItem[];
  payments: Payment[];
  refunds: Refund[];
  approvals: CardApproval[];
}

export interface FixturePending {
  kind: "pm_ok" | "pm_decline";
  paymentId: string;
  url: string | null;
}

export interface DemoFixtures {
  pmOk: boolean;
  pmDecline: boolean;
  pending: FixturePending[];
}

export type RunStatus = "running" | "paused" | "finished" | "aborted";

export interface DemoRun {
  id: string;
  status: RunStatus;
  createdAt: string;
  enrollmentId?: string;
  clientId?: string;
  waiting: { key: string; until: string; deadline: number } | null;
}

export interface DemoStep {
  key: string;
  label: string;
  at: string | null;
  on: string | null;
  done: boolean;
}

export interface DemoFeedItem {
  at: string;
  virtual: string;
  text: string;
}

export interface DemoState {
  chargeMode: ChargeMode;
  clock: DemoClock | null;
  virtualNow: string | null;
  fixtures: DemoFixtures | null;
  run: DemoRun | null;
  steps: DemoStep[];
  feed: DemoFeedItem[];
  planVersions: { version: number; status: string }[];
  note: string;
}
