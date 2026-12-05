import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { sellers } from "@flexcourse/db";
import { db, pool } from "./db.js";
import { parsePhrase } from "./domain/onboarding.js";

type Phrase = { id: string; say: string; expected_config?: { product: { price_rub: number }; modules: { price_rub: number }[] } };
const phrases = (JSON.parse(readFileSync(new URL("../../../seed/onboarding_phrases.json", import.meta.url), "utf8")) as { phrases: Phrase[] }).phrases;

const sellerName = process.argv[2] ?? "Онлайн-школа «Код с нуля»";
const seller = await db.query.sellers.findFirst({ where: eq(sellers.name, sellerName) });
if (!seller) {
  console.log(`Нет продавца «${sellerName}» с ключом модели`);
  process.exit(1);
}
for (const phrase of phrases) {
  const started = Date.now();
  const result = await parsePhrase(seller, phrase.say);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!result.ok) {
    console.log(`${phrase.id}: отказ (${result.code}) ${result.reason} — ожидали ${phrase.expected_config ? "черновик" : "отказ"}, ${seconds} с`);
    continue;
  }
  const expected = phrase.expected_config;
  const modules = result.draft.modules.map((module) => module.price_rub);
  const match = expected && expected.product.price_rub === result.draft.price_rub && expected.modules.length === modules.length && expected.modules.every((module, index) => module.price_rub === modules[index]);
  console.log(`${phrase.id}: ${result.draft.price_rub} ₽, части ${modules.join(" + ")} — ${match ? "совпало с эталоном" : "отличается от эталона"}, ${seconds} с`);
}
await pool.end();
