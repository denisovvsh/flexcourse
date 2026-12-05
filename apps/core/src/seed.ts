import { readFileSync } from "node:fs";
import { rubToKop } from "@flexcourse/shared";
import { Store, defaultPace } from "./store.js";
import { newId } from "./crypto.js";

const root = new URL("../../../doc-sources/seed/", import.meta.url);
const store = new Store();
store.load();
if (store.db.accounts.length === 0) {
  store.createAccount("Демо", process.env.SEED_LOGIN_TOKEN || "demo-flexcourse-token");
}
const account = store.db.accounts[0]!;
for (const file of ["school.json", "tutor.json"]) {
  const data = JSON.parse(readFileSync(new URL(file, root), "utf8")) as {
    seller: { name: string };
    course: {
      code: string;
      title: string;
      description: string;
      price_rub: number;
      modules: { position: number; title: string; price_rub: number }[];
      lessons: { position: number; title: string; body: string; material_url: string }[];
    };
    policies: { pace: { source_text: string; policy_expected: ReturnType<typeof defaultPace> } };
  };
  let seller = store.db.sellers.find((item) => item.accountId === account.id && item.name === data.seller.name);
  if (!seller) seller = store.addSeller(account.id, data.seller.name);
  seller.isDemo = true;
  seller.mcpToken = seller.mcpToken || "fake";
  seller.mcpTools = ["create_payment", "get_payment", "get_payments_list", "create_refund", "get_receipts"];
  if (!store.db.courses.some((course) => course.sellerId === seller!.id && course.code === data.course.code)) {
    store.db.courses.push({
      id: newId(),
      sellerId: seller.id,
      code: data.course.code,
      title: data.course.title,
      description: data.course.description,
      story: data.course.description,
      coverUrl: "",
      priceKop: rubToKop(data.course.price_rub),
      modules: data.course.modules.map((module) => ({
        position: module.position,
        title: module.title,
        priceKop: rubToKop(module.price_rub),
      })),
      lessons: data.course.lessons.map((lesson) => ({
        position: lesson.position,
        title: lesson.title,
        body: lesson.body,
        materialUrl: lesson.material_url,
      })),
      pace: data.policies.pace.policy_expected,
      paceText: data.policies.pace.source_text,
      chatId: "",
      isDemo: true,
    });
  }
}
store.save();
console.log("seed готов, токен входа демо: значение SEED_LOGIN_TOKEN или demo-flexcourse-token");
