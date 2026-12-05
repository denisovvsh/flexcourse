<script setup lang="ts">
const pains = [
  {
    icon: "i-heroicons-calendar-days",
    title: "Календарь 0 / 30 / 60 / 90",
    text: "Платёж приходит раньше зарплаты. Ученик откладывает модуль, потом перестаёт отвечать.",
    stat: "6 из 20",
    note: "доходят до конца курса",
  },
  {
    icon: "i-heroicons-credit-card",
    title: "Отказ карты",
    text: "Банк отклонил списание — школа узнаёт об этом последней, а ученик молча пропадает.",
    stat: "126 000 ₽",
    note: "под угрозой на 20 учениках",
  },
  {
    icon: "i-heroicons-chat-bubble-left-ellipsis",
    title: "Ручная рутина",
    text: "Переносы, возвраты, чеки и доступ в группу курса — в личных сообщениях владельца.",
    stat: "вручную",
    note: "без проверки сумм и прав",
  },
];
</script>

<template>
  <section class="bg-white py-24 sm:py-28">
    <div class="mx-auto max-w-7xl px-5 sm:px-8">
      <div data-reveal class="max-w-3xl">
        <p class="text-sm font-bold uppercase tracking-widest text-emerald-600">Проблема</p>
        <h2 class="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">Жёсткий график платежей теряет учеников и деньги</h2>
      </div>
      <div class="mt-14 grid gap-5 md:grid-cols-3">
        <article
          v-for="(pain, index) in pains"
          :key="pain.title"
          data-reveal
          :style="{ transitionDelay: `${index * 90}ms` }"
          class="group rounded-3xl border border-slate-200 bg-slate-50 p-7 transition hover:-translate-y-1 hover:border-slate-300 hover:bg-white hover:shadow-xl hover:shadow-slate-200/60"
        >
          <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-slate-700 shadow-sm ring-1 ring-slate-200">
            <UIcon :name="pain.icon" class="h-6 w-6" />
          </div>
          <h3 class="mt-6 text-xl font-bold text-slate-950">{{ pain.title }}</h3>
          <p class="mt-2 leading-relaxed text-slate-600">{{ pain.text }}</p>
          <p class="mt-6 border-t border-slate-200 pt-5">
            <span class="text-3xl font-extrabold text-rose-500">{{ pain.stat }}</span>
            <span class="ml-2 text-sm text-slate-500">{{ pain.note }}</span>
          </p>
        </article>
      </div>
      <p data-reveal class="mt-10 text-center text-xl font-semibold text-slate-950 sm:text-2xl">
        Flexcourse делает график гибким, а деньги — <span class="text-emerald-600">проверяемыми</span>.
      </p>
    </div>
  </section>
</template>
