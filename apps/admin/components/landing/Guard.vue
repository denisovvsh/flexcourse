<script setup lang="ts">
type Row = { actor: "модель" | "код" | "владелец" | "ЮKassa"; phase: string; tool: string; status: string; text: string };

const ACTOR: Record<Row["actor"], string> = {
  модель: "bg-violet-500/15 text-violet-300 ring-violet-400/30",
  код: "bg-sky-500/15 text-sky-300 ring-sky-400/30",
  владелец: "bg-amber-500/15 text-amber-300 ring-amber-400/30",
  ЮKassa: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30",
};

const journals: { title: string; rows: Row[] }[] = [
  {
    title: "Платёж по графику",
    rows: [
      { actor: "модель", phase: "запрос", tool: "create_payment", status: "requested", text: "модель просит платёж 9 000 ₽" },
      { actor: "код", phase: "решение", tool: "create_payment", status: "allowed", text: "сумма равна платежу 1 графика, активного платежа нет, согласие есть; код добавит чек и ключ" },
      { actor: "ЮKassa", phase: "ответ", tool: "create_payment", status: "succeeded", text: "9 000 ₽ · 1,1 с · чек отправлен" },
    ],
  },
  {
    title: "Возврат по пройденной доле",
    rows: [
      { actor: "код", phase: "расчёт", tool: "refund_quote", status: "quoted", text: "пройдено по урокам 8,3%: удерживается 3 000 ₽, вернётся 6 000 ₽" },
      { actor: "модель", phase: "запрос", tool: "create_refund", status: "requested", text: "модель просит вернуть 6 000 ₽" },
      { actor: "код", phase: "решение", tool: "create_refund", status: "held", text: "сумма равна расчёту, вызов ждёт кнопки владельца и в MCP не ушёл" },
      { actor: "владелец", phase: "кнопка", tool: "create_refund", status: "allowed", text: "«Вернуть 6 000 ₽» в кабинете" },
      { actor: "ЮKassa", phase: "ответ", tool: "create_refund", status: "succeeded", text: "возврат 6 000 ₽ с чеком · 1,7 с" },
    ],
  },
];

const checks = [
  "Сумма — только платёж графика или цена целых уроков",
  "Один платёж в обработке на пункт графика",
  "Согласие с графиком — кнопкой ученика",
  "Телефон для чека — кнопкой Telegram, мимо модели",
  "Возврат — по формуле и только после кнопки владельца",
  "Телефоны и почты обезличены до модели",
];

const tools = ["create_payment", "get_payment", "get_payments", "create_refund", "get_receipts"];
</script>

<template>
  <section id="guard" class="relative scroll-mt-16 overflow-hidden bg-slate-950 py-24 text-white sm:py-28">
    <div class="pointer-events-none absolute -right-40 top-0 h-[480px] w-[480px] rounded-full bg-sky-500/15 blur-[120px]" />
    <div class="pointer-events-none absolute -left-40 bottom-0 h-[420px] w-[420px] rounded-full bg-violet-500/15 blur-[120px]" />
    <div class="relative mx-auto max-w-7xl px-5 sm:px-8">
      <div data-reveal class="max-w-3xl">
        <p class="text-sm font-bold uppercase tracking-widest text-sky-300">Деньги и код</p>
        <h2 class="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Модель предлагает — код решает</h2>
        <p class="mt-5 text-lg leading-relaxed text-slate-300">
          Агент на Gemma 4 31B сам выбирает инструмент ЮKassa по имени из MCP. Но в магазин вызов уходит только через Стража: код сверяет сумму с графиком, согласие, контакт для чека и права. Каждый денежный шаг оставляет строки в журнале с общим номером — их видно в кабинете.
        </p>
      </div>

      <div class="mt-14 grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <div class="space-y-6">
          <div
            v-for="(journal, index) in journals"
            :key="journal.title"
            data-reveal
            :style="{ transitionDelay: `${index * 120}ms` }"
            class="rounded-3xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur sm:p-6"
          >
            <div class="mb-4 flex items-center justify-between">
              <p class="font-semibold text-white">{{ journal.title }}</p>
              <p class="font-mono text-xs text-slate-500">журнал MCP · один шаг</p>
            </div>
            <ul class="space-y-2.5">
              <li v-for="(row, rowIndex) in journal.rows" :key="rowIndex" class="rounded-2xl bg-slate-900/80 px-4 py-3 ring-1 ring-white/5">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <span class="rounded-full px-2 py-0.5 font-semibold ring-1" :class="ACTOR[row.actor]">{{ row.actor }}</span>
                  <span class="text-slate-400">{{ row.phase }}</span>
                  <span class="rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-slate-300">{{ row.tool }}</span>
                  <span class="ml-auto font-mono text-slate-400">{{ row.status }}</span>
                </div>
                <p class="mt-1.5 text-sm text-slate-200">{{ row.text }}</p>
              </li>
            </ul>
          </div>
        </div>

        <aside data-reveal class="flex flex-col gap-6">
          <div class="rounded-3xl border border-white/10 bg-gradient-to-b from-sky-500/10 to-transparent p-6">
            <p class="flex items-center gap-2 font-semibold"><UIcon name="i-heroicons-shield-check" class="h-5 w-5 text-sky-300" />Что проверяет Страж</p>
            <ul class="mt-5 space-y-3.5">
              <li v-for="check in checks" :key="check" class="flex gap-3 text-sm leading-snug text-slate-300">
                <UIcon name="i-heroicons-check-circle" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                {{ check }}
              </li>
            </ul>
          </div>
          <div class="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
            <p class="font-semibold">Инструменты MCP ЮKassa</p>
            <div class="mt-4 flex flex-wrap gap-2">
              <span v-for="tool in tools" :key="tool" class="rounded-lg bg-emerald-500/10 px-2.5 py-1 font-mono text-xs text-emerald-300 ring-1 ring-emerald-400/20">{{ tool }}</span>
            </div>
            <p class="mt-4 text-sm text-slate-400">Список берётся из живого <span class="font-mono text-slate-300">tools/list</span> магазина: если магазин не умеет сохранять карту, режим сам становится «ссылка на каждый платёж».</p>
          </div>
        </aside>
      </div>
    </div>
  </section>
</template>
