<script setup lang="ts">
const lines = [
  { code: "B0", name: "Календарь 0 / 30 / 60 / 90", done: 6, collected: "288 000 ₽", tone: "bg-slate-300" },
  { code: "B0P", name: "Автоплатёж, когда хватает денег", done: 15, collected: "594 000 ₽", tone: "bg-sky-400" },
  { code: "B2", name: "График под даты выплат и перенос разговором", done: 17, collected: "684 000 ₽", tone: "bg-emerald-500", best: true },
];
</script>

<template>
  <section id="numbers" class="scroll-mt-16 bg-slate-50 py-24 sm:py-28">
    <div class="mx-auto grid max-w-7xl gap-14 px-5 sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
      <div data-reveal>
        <p class="text-sm font-bold uppercase tracking-widest text-emerald-600">Цифры</p>
        <h2 class="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">В 2,8 раза больше учеников доходят до конца</h2>
        <p class="mt-5 text-lg leading-relaxed text-slate-600">
          Двадцать синтетических учеников с разными датами выплат и отказами карт прогнали через одни и те же правила курса. Расчёт делает код, без модели.
        </p>
        <a :href="LANDING_LINKS.metrics" target="_blank" rel="noopener noreferrer" class="mt-6 inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:text-emerald-800">
          Как считали
          <UIcon name="i-heroicons-arrow-up-right" class="h-4 w-4" />
        </a>
      </div>

      <div data-reveal class="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/60 sm:p-8">
        <div v-for="line in lines" :key="line.code" class="border-b border-slate-100 py-5 first:pt-0 last:border-0 last:pb-0">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <p class="font-semibold text-slate-950">
              <span class="mr-2 font-mono text-xs text-slate-400">{{ line.code }}</span>{{ line.name }}
            </p>
            <p class="text-sm text-slate-500">собрано <span class="font-bold text-slate-950">{{ line.collected }}</span></p>
          </div>
          <div class="mt-3 flex items-center gap-4">
            <div class="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div class="bar-grow h-full rounded-full" :class="line.tone" :style="{ width: `${(line.done / 20) * 100}%` }" />
            </div>
            <p class="w-24 text-right text-sm tabular" :class="line.best ? 'font-extrabold text-emerald-600' : 'font-semibold text-slate-700'">
              {{ line.done }} из 20
            </p>
          </div>
        </div>
        <p class="mt-6 rounded-2xl bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-800">Тестовые данные: синтетические ученики, не продажи и не прогноз.</p>
      </div>
    </div>
  </section>
</template>
