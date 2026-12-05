import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { config } from "./config.js";
import { connectionFor } from "./mcp/client.js";
import { buildReceipt, capabilitiesFromTools, parsePayment } from "./mcp/payments.js";

const token = config.SEED_MCP_TOKEN;
if (!token) {
  console.log("SEED_MCP_TOKEN пуст: добавьте MCP-токен тестового магазина в .env и повторите.");
  process.exit(1);
}

const stateFile = new URL("../../../data/mcp-check.json", import.meta.url);
type State = { firstPaymentId?: string; paymentMethodId?: string; chargePaymentId?: string };
const loadState = (): State => {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8")) as State;
  } catch {
    return {};
  }
};
const saveState = (state: State) => {
  mkdirSync(new URL("../../../data/", import.meta.url), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
};

const connection = connectionFor("mcp-check", token);
const args = new Set(process.argv.slice(2));
const phone = process.env.MCP_CHECK_PHONE ?? "79000000000";
const receipt = (amountKop: number, description: string) =>
  buildReceipt({ phone, taxSystemCode: 1, vatCode: 1, paymentSubject: "service", paymentMode: "full_payment", items: [{ description, amountKop }] });

async function waitFinal(paymentId: string, maxSec: number) {
  for (let elapsed = 0; elapsed <= maxSec; elapsed += 5) {
    const result = await connection.callTool("get_payment", { id: paymentId });
    const payment = parsePayment(result.data);
    if (payment && payment.status !== "pending") return payment;
    process.stdout.write(".");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  return null;
}

const tools = await connection.listTools();
const capabilities = capabilitiesFromTools(tools);
writeFileSync(new URL("../../../docs/mcp-tools.json", import.meta.url), JSON.stringify({ checkedAt: capabilities.checkedAt, url: config.MCP_URL, tools }, null, 2));
console.log(`tools/list: ${tools.map((tool) => tool.name).join(", ")}`);
console.log(
  `create_payment: save_payment_method=${capabilities.savePaymentMethod}, payment_method_id=${capabilities.paymentMethodId}, receipt=${capabilities.receipt}; create_refund=${capabilities.refund}; get_receipts=${capabilities.receipts}`,
);
console.log(`Режим списаний: ${capabilities.savePaymentMethod && capabilities.paymentMethodId ? "auto (автосписание)" : "link (ссылка на каждый платёж)"}`);
console.log("Схемы записаны в docs/mcp-tools.json");

const state = loadState();

if (args.has("--pay")) {
  const result = await connection.callTool("create_payment", {
    amount: { value: "100.00", currency: "RUB" },
    description: `Flexcourse проверка MCP ${Date.now()}`,
    ...(capabilities.savePaymentMethod ? { save_payment_method: "required" } : {}),
    ...(capabilities.receipt ? { receipt: receipt(10_000, "Проверка оплаты Flexcourse") } : {}),
  });
  const payment = parsePayment(result.data);
  if (!payment) {
    console.log(`create_payment не удался: ${result.error ?? result.text}`);
    process.exit(1);
  }
  state.firstPaymentId = payment.id;
  saveState(state);
  console.log(`Платёж ${payment.id}, статус ${payment.status}. Откройте и оплатите тестовой картой:\n${payment.confirmationUrl}`);
  const final = await waitFinal(payment.id, 600);
  console.log(`\nИтог: ${final?.status ?? "не дождались"}, payment_method_id ${final?.paymentMethodId ? "получен" : "нет"}`);
  if (final?.paymentMethodId) {
    state.paymentMethodId = final.paymentMethodId;
    saveState(state);
  }
}

if (args.has("--charge")) {
  if (!state.paymentMethodId) {
    console.log("Нет сохранённого способа оплаты: сначала --pay");
    process.exit(1);
  }
  const result = await connection.callTool("create_payment", {
    amount: { value: "100.00", currency: "RUB" },
    description: `Flexcourse проверка автосписания ${Date.now()}`,
    payment_method_id: state.paymentMethodId,
    ...(capabilities.receipt ? { receipt: receipt(10_000, "Проверка автосписания Flexcourse") } : {}),
  });
  const payment = parsePayment(result.data);
  console.log(`Автосписание: ${payment ? `${payment.id}, статус ${payment.status}` : result.error ?? result.text}`);
  if (payment?.confirmationUrl) console.log("Банк требует подтверждения (3-D Secure): для автоплатежей сохраняйте карту без 3-D Secure, например 5555 5555 5555 4444.");
  if (payment) {
    state.chargePaymentId = payment.id;
    saveState(state);
    if (payment.status === "pending") console.log(`Итог: ${(await waitFinal(payment.id, 120))?.status ?? "не дождались"}`);
  }
}

if (args.has("--refund")) {
  if (!state.firstPaymentId) {
    console.log("Нет платежа для возврата: сначала --pay");
    process.exit(1);
  }
  const result = await connection.callTool("create_refund", {
    payment_id: state.firstPaymentId,
    amount: { value: "10.00", currency: "RUB" },
    description: "Flexcourse проверка возврата",
    ...(capabilities.receipt ? { receipt: receipt(1_000, "Возврат по проверке Flexcourse") } : {}),
  });
  console.log(`create_refund: ${result.ok ? JSON.stringify(result.data) : result.error ?? result.text}`);
}

if (args.has("--receipts") && state.firstPaymentId) {
  const result = await connection.callTool("get_receipts", { payment_id: state.firstPaymentId });
  console.log(`get_receipts: ${result.ok ? JSON.stringify(result.data).slice(0, 600) : result.error ?? result.text}`);
}

await connection.close();
