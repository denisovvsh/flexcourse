import type { ToolDef } from "../llm.js";
import { FAKE_TOOLS } from "../mcp/fake.js";
import type { McpTool } from "../mcp/client.js";

/** Инструменты MCP, которые видит модель в разговоре с клиентом. Список платежей магазина ей не отдаём: там чужие клиенты. */
export const MODEL_MCP_TOOLS = ["create_payment", "get_payment", "create_refund", "get_receipts"] as const;

/** Поля, которые заполняет код: чек с контактом из формы, сохранённая карта, платёж для возврата. */
const SERVER_FIELDS: Record<string, string[]> = {
  create_payment: ["receipt", "payment_method_id", "save_payment_method", "gateway_id", "confirmation", "metadata", "capture"],
  create_refund: ["receipt", "payment_id"],
};

const NOTES: Record<string, string> = {
  create_payment:
    "Создаёт платёж в ЮKassa: на сумму ближайшего платежа принятого графика (next_payment.amount_value), на покупку уроков текущей части (lessons.buy_now[].amount_value) или на оплату вперёд нескольких модулей (pay_ahead[].amount_value). Чек, ключ записи и сохранение карты добавляет система. Вызывай только после согласия клиента (кнопка); если consent_given = true, согласие уже есть.",
  get_payment: "Статус платежа ЮKassa по id из карточки состояния.",
  create_refund:
    "Заявка на возврат на сумму из refund_quote. Деньги уйдут только после кнопки владельца, платежи и чек подставит система. Вызывай после того, как клиент подтвердил заявку кнопкой.",
  get_receipts: "Чеки по платежу (payment_id из карточки состояния).",
};

function stripSchema(name: string, schema: Record<string, unknown>): Record<string, unknown> {
  const drop = new Set(SERVER_FIELDS[name] ?? []);
  const properties = { ...((schema.properties as Record<string, unknown> | undefined) ?? {}) };
  for (const key of drop) delete properties[key];
  const required = Array.isArray(schema.required) ? (schema.required as string[]).filter((key) => !drop.has(key)) : undefined;
  return { type: "object", properties, ...(required?.length ? { required } : {}) };
}

export function mcpToolDefs(sellerTools: unknown[]): ToolDef[] {
  const source = (sellerTools as McpTool[]).length ? (sellerTools as McpTool[]) : FAKE_TOOLS;
  return source
    .filter((tool) => (MODEL_MCP_TOOLS as readonly string[]).includes(tool.name))
    .map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.name,
        description: `${NOTES[tool.name] ?? ""} ${tool.description ?? ""}`.trim().slice(0, 900),
        parameters: stripSchema(tool.name, tool.inputSchema ?? { type: "object", properties: {} }),
      },
    }));
}

const itemsSchema = {
  type: "array",
  minItems: 1,
  maxItems: 24,
  items: {
    type: "object",
    properties: {
      due_date: { type: "string", description: "Дата платежа ГГГГ-ММ-ДД" },
      modules: { type: "array", items: { type: "integer" }, description: "Номера модулей, которые оплачиваются в эту дату" },
    },
    required: ["due_date", "modules"],
  },
};

export const INTERNAL_TOOLS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "get_status",
      description: "Карточка состояния клиента: оплачено, график, ближайший платёж, паузы, доступ. Без персональных данных.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "default_plan",
      description:
        "Код сам составляет график по умолчанию по правилам курса (первая часть сегодня, дальше ровный шаг), проверяет его и показывает кнопку согласия. Вызывай, когда графика ещё нет. Уже внесённое код засчитывает сам.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "validate_plan",
      description:
        "Проверяет график по правилам курса и считает суммы. Передай даты для всех неоплаченных модулей. Возвращает draft_id, within_policy и нарушения. Суммы считает код.",
      parameters: { type: "object", properties: { items: itemsSchema, reason: { type: "string" } }, required: ["items"] },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_plan",
      description: "Показывает клиенту проверенный график с кнопкой согласия. Только для draft_id с within_policy = true.",
      parameters: { type: "object", properties: { draft_id: { type: "string" } }, required: ["draft_id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "request_owner_approval",
      description: "Отправляет владельцу график, который проходит жёсткие проверки, но выходит за мягкие правила. Обещать решение нельзя.",
      parameters: { type: "object", properties: { draft_id: { type: "string" }, reason: { type: "string" } }, required: ["draft_id", "reason"] },
    },
  },
  {
    type: "function",
    function: {
      name: "refund_quote",
      description: "Считает возврат по правилам курса (по пройденной доле). Перескажи расчёт клиенту, кнопку подтверждения система покажет сама.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "handoff",
      description: "Передаёт разговор владельцу, если вопрос вне правил или клиент настаивает.",
      parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
    },
  },
];
