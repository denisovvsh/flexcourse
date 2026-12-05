<script setup lang="ts">
const stack = ["Gemma 4 31B · OpenRouter", "MCP ЮKassa", "grammY", "Fastify", "PostgreSQL · Drizzle", "Nuxt 3 · Nuxt UI", "pii-guard", "Docker"];

const tryIt = [
  "Откройте демо-бота и выберите курс",
  "Бот сразу пришлёт график — поменяйте дату словами или нажмите «Согласен»",
  "Оплатите тестовой картой 5555 5555 5555 4444, срок и CVC любые",
  "Урок откроется в чате, а в кабинете появятся три строки журнала",
];
</script>

<template>
  <section class="bg-white py-24 sm:py-28">
    <div class="mx-auto max-w-7xl px-5 sm:px-8">
      <div data-reveal class="relative overflow-hidden rounded-[2.5rem] bg-slate-950 px-6 py-14 text-white sm:px-12 lg:px-16 lg:py-20">
        <div class="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-emerald-500/30 blur-[100px]" />
        <div class="pointer-events-none absolute -bottom-32 left-10 h-96 w-96 rounded-full bg-indigo-500/20 blur-[100px]" />
        <div class="relative grid gap-12 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 class="text-3xl font-extrabold tracking-tight sm:text-5xl">Посмотрите сами<br><span class="hero-gradient">за две минуты</span></h2>
            <div class="mt-8 flex flex-wrap gap-3">
              <a
                :href="LANDING_LINKS.bot"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 rounded-full bg-emerald-400 px-6 py-3.5 font-bold text-slate-950 transition hover:bg-emerald-300"
              >
                Открыть демо-бота
                <UIcon name="i-heroicons-arrow-up-right" class="h-4 w-4" />
              </a>
              <a
                :href="LANDING_LINKS.tour"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 rounded-full border border-white/20 px-6 py-3.5 font-semibold transition hover:bg-white/10"
              >
                Кабинет по шагам
                <UIcon name="i-heroicons-photo" class="h-4 w-4" />
              </a>
              <a
                :href="LANDING_LINKS.github"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 rounded-full border border-white/20 px-6 py-3.5 font-semibold transition hover:bg-white/10"
              >
                Код на GitHub
                <UIcon name="i-heroicons-code-bracket" class="h-4 w-4" />
              </a>
            </div>
            <div class="mt-10 flex flex-wrap gap-2">
              <span v-for="item in stack" :key="item" class="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300">{{ item }}</span>
            </div>
          </div>
          <ol class="space-y-3">
            <li v-for="(step, index) in tryIt" :key="step" class="flex items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-4">
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 font-mono text-sm font-bold text-emerald-300">{{ index + 1 }}</span>
              <span class="pt-1 text-slate-200">{{ step }}</span>
            </li>
          </ol>
        </div>
      </div>
    </div>
  </section>
</template>
