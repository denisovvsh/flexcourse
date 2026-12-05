<script setup lang="ts">
const steps = [
  {
    icon: "i-heroicons-sparkles",
    who: "Владелец школы",
    title: "Курс одной фразой",
    text: "«8 недель, 4 модуля по 9 000 ₽, первый сразу». Модель раскладывает фразу на части, уроки и правила темпа, код проверяет, что сумма частей равна цене и нет процентов и штрафов.",
    chip: "3 секунды на черновик",
  },
  {
    icon: "i-heroicons-calendar",
    who: "Ученик в Telegram",
    title: "График сразу и в своём темпе",
    text: "Выбрал курс — получил график по правилам школы с кнопкой согласия. Даты меняет словами, платит частями, хоть по одному уроку. Бесплатные уроки открыты без оплаты.",
    chip: "оплаченный урок открывается сразу",
  },
  {
    icon: "i-heroicons-banknotes",
    who: "MCP ЮKassa",
    title: "Оплата, чек, автосписания",
    text: "Первый платёж — ссылкой с чеком и сохранением карты. Дальше списания по графику сами, напоминание за сутки. Телефон для чека — кнопкой Telegram, мимо модели.",
    chip: "create_payment · get_receipts",
  },
  {
    icon: "i-heroicons-lifebuoy",
    who: "Агент и владелец",
    title: "Спасение и честный возврат",
    text: "Банк отклонил списание — агент пишет первым и переносит дату внутри правил: «спасено разговором». Возврат считается по пройденной доле и уходит только после кнопки владельца.",
    chip: "create_refund после кнопки",
  },
];
</script>

<template>
  <section id="how" class="scroll-mt-16 bg-slate-50 py-24 sm:py-28">
    <div class="mx-auto max-w-7xl px-5 sm:px-8">
      <div data-reveal class="mx-auto max-w-3xl text-center">
        <p class="text-sm font-bold uppercase tracking-widest text-emerald-600">Как это работает</p>
        <h2 class="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">Четыре шага от фразы владельца до оплаченного урока</h2>
      </div>
      <ol class="relative mt-16 grid gap-6 lg:grid-cols-4">
        <div class="pointer-events-none absolute left-0 right-0 top-[2.2rem] hidden h-px bg-gradient-to-r from-emerald-200 via-emerald-400 to-amber-300 lg:block" />
        <li
          v-for="(step, index) in steps"
          :key="step.title"
          data-reveal
          :style="{ transitionDelay: `${index * 110}ms` }"
          class="relative flex flex-col rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <div class="flex items-center gap-3">
            <span class="relative z-10 flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-lg">
              <UIcon :name="step.icon" class="h-5 w-5" />
            </span>
            <span class="font-mono text-sm font-bold text-slate-300">0{{ index + 1 }}</span>
          </div>
          <p class="mt-5 text-xs font-bold uppercase tracking-wider text-emerald-600">{{ step.who }}</p>
          <h3 class="mt-1.5 text-xl font-bold text-slate-950">{{ step.title }}</h3>
          <p class="mt-3 flex-1 text-[15px] leading-relaxed text-slate-600">{{ step.text }}</p>
          <p class="mt-5 inline-flex self-start rounded-full bg-slate-100 px-3 py-1 font-mono text-xs text-slate-600">{{ step.chip }}</p>
        </li>
      </ol>
    </div>
  </section>
</template>
