<script setup lang="ts">
const sections = [
  { id: "how", label: "Как работает" },
  { id: "guard", label: "Деньги и код" },
  { id: "features", label: "Возможности" },
  { id: "numbers", label: "Цифры" },
];
</script>

<template>
  <header class="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-slate-950/95 backdrop-blur-xl">
    <nav class="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8">
      <a href="#top" class="flex items-center gap-2.5 text-white">
        <img src="/favicon.svg" alt="" class="h-8 w-8">
        <span class="text-lg font-bold tracking-tight">Flexcourse</span>
      </a>
      <div class="hidden flex-1 items-center justify-center gap-8 text-sm text-slate-300 lg:flex">
        <a v-for="section in sections" :key="section.id" :href="`#${section.id}`" class="transition-colors hover:text-white">{{ section.label }}</a>
      </div>
      <div class="ml-auto flex items-center gap-2 lg:ml-0">
        <a
          :href="LANDING_LINKS.bot"
          target="_blank"
          rel="noopener noreferrer"
          class="hidden rounded-full px-4 py-2 text-sm font-semibold text-slate-200 transition-colors hover:text-white sm:inline-flex"
        >
          Демо-бот
        </a>
        <NuxtLink to="/login" class="inline-flex rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-50">
          Кабинет
        </NuxtLink>
      </div>
    </nav>
  </header>
</template>
