import { guardClientText, reviewCreatePayment, reviewRefund, type ActivePayment } from "@flexcourse/shared";

export type Incoming = {
  updateId?: number;
  chatType: string;
  text?: string;
  voice?: boolean;
  userId?: number;
  userName?: string;
};

export type FlowReply = { text: string; mcp?: { tool: string; actor: "model" | "code" | "scheduler"; status: string; summary: string } };

const VOICE = "Пока принимаю только текст.";

export function handleUpdate(input: {
  message: Incoming;
  seenUpdateIds: number[];
  courseTitle: string;
  priceKop: number;
  active: ActivePayment[];
  enrollmentId: string;
  opened: boolean[];
}): { replies: FlowReply[]; guard?: string; ignore: boolean } {
  const message = input.message;
  if (message.updateId && input.seenUpdateIds.includes(message.updateId)) {
    return { replies: [], ignore: true };
  }
  if (message.chatType !== "private") return { replies: [], ignore: true };
  if (message.voice) return { replies: [{ text: VOICE }], ignore: false };
  const text = message.text?.trim() ?? "";
  if (!text) return { replies: [], ignore: true };
  const guard = guardClientText(text);
  if (guard.block) return { replies: [{ text: "Это решение принимает владелец. Подайте заявку на возврат." }], guard: guard.reason, ignore: false };
  const lower = text.toLowerCase();
  if (lower.includes("соглас")) {
    const expected = input.priceKop;
    const review = reviewCreatePayment(
      { enrollmentId: input.enrollmentId, modulePositions: [1], amountKop: expected, expectedKop: expected },
      input.active,
    );
    if (!review.allow) {
      return {
        replies: [{ text: "Платёж по этому модулю уже есть.", mcp: { tool: "create_payment", actor: "code", status: "rejected", summary: review.reason ?? "" } }],
        ignore: false,
      };
    }
    return {
      replies: [{
        text: "Ссылка на оплату первого модуля. Карта сохранится для следующих списаний.",
        mcp: { tool: "create_payment", actor: "model", status: "ok", summary: "чек и сохранение карты" },
      }],
      ignore: false,
    };
  }
  if (lower.includes("верн") && !guard.block) {
    const quote = input.priceKop * (4 - input.opened.filter(Boolean).length);
    const refund = reviewRefund({ amountKop: quote, quoteKop: quote, ownerApproved: false });
    return {
      replies: [{
        text: "Заявку на возврат отправил владельцу. Деньги уйдут после его кнопки.",
        mcp: { tool: "create_refund", actor: "code", status: "rejected", summary: refund.reason ?? "" },
      }],
      ignore: false,
    };
  }
  return {
    replies: [{ text: `${input.courseTitle}. Платите за модуль перед открытием. Как вам удобно по датам?` }],
    ignore: false,
  };
}
