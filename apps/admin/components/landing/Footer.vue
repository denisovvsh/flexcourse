<template>
  <footer class="border-t border-slate-200 bg-white">
    <div class="mx-auto flex max-w-7xl flex-col gap-6 px-5 py-10 text-sm text-slate-500 sm:px-8 md:flex-row md:items-center md:justify-between">
      <div class="flex items-center gap-3">
        <img src="/favicon.svg" alt="" class="h-7 w-7">
        <div>
          <p class="font-bold text-slate-900">Flexcourse</p>
          <p>Хакатон «Агентизация платежей с MCP ЮKassa», 2026</p>
        </div>
      </div>
      <p class="max-w-md md:text-center">Все данные тестовые: тестовый магазин ЮKassa, вымышленные школа, ученики и суммы.</p>
      <div class="flex gap-5">
        <a :href="LANDING_LINKS.github" target="_blank" rel="noopener noreferrer" class="hover:text-slate-900">GitHub</a>
        <a :href="LANDING_LINKS.tour" target="_blank" rel="noopener noreferrer" class="hover:text-slate-900">Кабинет по шагам</a>
        <NuxtLink to="/login" class="hover:text-slate-900">Вход</NuxtLink>
      </div>
    </div>
  </footer>
</template>
