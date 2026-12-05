import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { newId, sha256 } from "./crypto.js";
import { onboardingFromPhrase, partsMatchCourse, rubToKop, type PacePolicy } from "@flexcourse/shared";

export type Seller = {
  id: string;
  accountId: string;
  name: string;
  tone: string;
  botToken: string;
  botUsername: string;
  mcpToken: string;
  mcpTools: string[];
  openRouterKey: string;
  chargeMode: "auto" | "link";
  isDemo: boolean;
};

export type Course = {
  id: string;
  sellerId: string;
  code: string;
  title: string;
  description: string;
  story: string;
  coverUrl: string;
  priceKop: number;
  modules: { position: number; title: string; priceKop: number }[];
  lessons: { position: number; title: string; body: string; materialUrl: string }[];
  pace: PacePolicy;
  paceText: string;
  chatId: string;
  isDemo: boolean;
};

export type Client = { id: string; sellerId: string; tgUserId: number; name: string };
export type Enrollment = {
  id: string;
  sellerId: string;
  courseId: string;
  clientId: string;
  status: string;
  paidKop: number;
  opened: boolean[];
  paymentMethodId: string;
  pausesUsed: number;
};
export type Payment = {
  id: string;
  enrollmentId: string;
  moduleKey: string;
  amountKop: number;
  status: "pending" | "succeeded" | "canceled";
  ourKey: string;
};
export type Message = { id: string; sellerId: string; clientId: string; direction: "in" | "out"; author: string; body: string; updateId?: number };
export type McpLog = { id: string; sellerId: string; clientId: string; tool: string; actor: string; status: string; summary: string };
export type Approval = { id: string; sellerId: string; enrollmentId: string; kind: string; summary: string; amountKop: number; status: string };

type Db = {
  accounts: { id: string; name: string; tokenHash: string }[];
  sessions: { tokenHash: string; accountId: string }[];
  sellers: Seller[];
  courses: Course[];
  clients: Client[];
  enrollments: Enrollment[];
  payments: Payment[];
  messages: Message[];
  logs: McpLog[];
  approvals: Approval[];
  llmTokens: { sellerId: string; clientId: string; tokens: number }[];
  updates: { sellerId: string; updateId: number }[];
  guard: { sellerId: string; clientId: string; reason: string }[];
};

const empty = (): Db => ({
  accounts: [],
  sessions: [],
  sellers: [],
  courses: [],
  clients: [],
  enrollments: [],
  payments: [],
  messages: [],
  logs: [],
  approvals: [],
  llmTokens: [],
  updates: [],
  guard: [],
});

const file = new URL("../../../data/store.json", import.meta.url);

export class Store {
  db: Db = empty();

  load(): void {
    try {
      this.db = JSON.parse(readFileSync(file, "utf8")) as Db;
    } catch {
      this.db = empty();
    }
  }

  save(): void {
    mkdirSync(new URL("../../../data/", import.meta.url), { recursive: true });
    writeFileSync(file, JSON.stringify(this.db, null, 2));
  }

  accountByToken(token: string) {
    const hash = sha256(token);
    return this.db.accounts.find((account) => account.tokenHash === hash);
  }

  login(token: string): string | undefined {
    const account = this.accountByToken(token);
    if (!account) return;
    const session = newId();
    this.db.sessions.push({ tokenHash: sha256(session), accountId: account.id });
    this.save();
    return session;
  }

  accountBySession(session: string) {
    const row = this.db.sessions.find((item) => item.tokenHash === sha256(session));
    return row ? this.db.accounts.find((account) => account.id === row.accountId) : undefined;
  }

  createAccount(name: string, token: string): void {
    this.db.accounts.push({ id: newId(), name, tokenHash: sha256(token) });
    this.save();
  }

  sellersOf(accountId: string): Seller[] {
    return this.db.sellers.filter((seller) => seller.accountId === accountId);
  }

  seller(accountId: string, sellerId: string): Seller | undefined {
    return this.db.sellers.find((seller) => seller.accountId === accountId && seller.id === sellerId);
  }

  addSeller(accountId: string, name: string): Seller {
    const seller: Seller = {
      id: newId(),
      accountId,
      name,
      tone: "",
      botToken: "",
      botUsername: "",
      mcpToken: "",
      mcpTools: [],
      openRouterKey: "",
      chargeMode: "auto",
      isDemo: false,
    };
    this.db.sellers.push(seller);
    this.save();
    return seller;
  }

  coursesOf(sellerId: string): Course[] {
    return this.db.courses.filter((course) => course.sellerId === sellerId);
  }

  addCourseFromPhrase(sellerId: string, phrase: string): { ok: true; course: Course } | { ok: false; reason: string } {
    const parsed = onboardingFromPhrase(phrase);
    if (!parsed.ok) return parsed;
    if (!partsMatchCourse(parsed.modules.map((module) => module.priceKop), parsed.priceKop)) {
      return { ok: false, reason: "сумма частей не сходится" };
    }
    const course: Course = {
      id: newId(),
      sellerId,
      code: `c${this.db.courses.length + 1}`,
      title: parsed.title,
      description: phrase,
      story: phrase,
      coverUrl: "",
      priceKop: parsed.priceKop,
      modules: parsed.modules.map((module, index) => ({ position: index + 1, title: module.title, priceKop: module.priceKop })),
      lessons: [],
      paceText: phrase,
      pace: defaultPace(),
      chatId: "",
      isDemo: false,
    };
    this.db.courses.push(course);
    this.save();
    return { ok: true, course };
  }

  addTokens(sellerId: string, clientId: string, tokens: number): void {
    const row = this.db.llmTokens.find((item) => item.sellerId === sellerId && item.clientId === clientId);
    if (row) row.tokens += tokens;
    else this.db.llmTokens.push({ sellerId, clientId, tokens });
    this.save();
  }
}

export function defaultPace(): PacePolicy {
  return {
    min_gap_days: 7,
    max_gap_days: 31,
    max_total_span_days: 120,
    first_payment_max_delay_days: 14,
    allow_merge_modules: true,
    max_modules_per_payment: 2,
    pause: { max_pause_days: 30, max_pauses_per_enrollment: 2, second_pause_max_days: 14 },
    rescue: { retry_hours: [24, 72], rescue_days: 3, warnings_before_pause: 2 },
    owner_limits: { max_pause_days: 60, max_total_span_days: 180, max_pauses: 3 },
  };
}

export function mask(value: string): string {
  if (!value) return "";
  return `••••${value.slice(-4)}`;
}

export { rubToKop };
