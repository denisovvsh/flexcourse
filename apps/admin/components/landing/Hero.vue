<template>
  <section id="top" class="relative overflow-hidden bg-slate-950 pb-24 pt-32 text-white sm:pt-36 lg:pb-32">
    <div class="hero-grid pointer-events-none absolute inset-0" />
    <div class="pointer-events-none absolute -left-40 top-10 h-[520px] w-[520px] rounded-full bg-emerald-500/25 blur-[120px]" />
    <div class="pointer-events-none absolute -right-32 top-48 h-[460px] w-[460px] rounded-full bg-indigo-500/20 blur-[120px]" />
    <div class="pointer-events-none absolute bottom-0 left-1/3 h-[300px] w-[600px] rounded-full bg-amber-500/10 blur-[120px]" />

    <div class="relative mx-auto grid max-w-7xl items-center gap-16 px-5 sm:px-8 lg:grid-cols-[1.15fr_0.85fr]">
      <div>
        <p class="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-emerald-200 backdrop-blur">
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Хакатон «Агентизация платежей с MCP ЮKassa» · трек «Интегратор»
        </p>
        <h1 class="mt-6 text-[2.6rem] font-extrabold leading-[1.04] tracking-tight sm:text-6xl lg:text-[4.4rem]">
          Оплата курса
          <span class="hero-gradient block">в темпе ученика</span>
        </h1>
        <p class="mt-6 max-w-xl text-lg leading-relaxed text-slate-300">
          ИИ-агент в Telegram сразу предлагает график по правилам школы. Ученик меняет даты словами — «зарплата 10&#8209;го» — и платит частями, хоть по одному уроку. Если банк отклонил списание, агент пишет первым и договаривается о новой дате.
        </p>
        <p class="mt-4 max-w-xl text-base font-semibold text-white">Деньги идут через MCP ЮKassa, а суммы и права проверяет код, не модель.</p>

        <div class="mt-9 flex flex-wrap items-center gap-3">
          <a
            :href="LANDING_LINKS.bot"
            target="_blank"
            rel="noopener noreferrer"
            class="group inline-flex items-center gap-2 rounded-full bg-emerald-400 px-6 py-3.5 text-base font-bold text-slate-950 shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-300"
          >
            Открыть демо-бота
            <UIcon name="i-heroicons-arrow-up-right" class="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </a>
          <a href="#how" class="inline-flex items-center gap-2 rounded-full border border-white/20 px-6 py-3.5 text-base font-semibold text-white transition hover:bg-white/10">
            Как это работает
            <UIcon name="i-heroicons-arrow-down" class="h-4 w-4" />
          </a>
        </div>
        <p class="mt-5 text-sm text-slate-400">Тестовый магазин ЮKassa, вымышленные школа и суммы. Карта для оплаты: 5555 5555 5555 4444.</p>

        <dl class="mt-12 grid max-w-lg grid-cols-3 gap-6 border-t border-white/10 pt-8">
          <div>
            <dt class="text-xs uppercase tracking-wider text-slate-400">Доходят до конца</dt>
            <dd class="mt-1 text-3xl font-extrabold">17<span class="text-lg text-slate-400">/20</span></dd>
          </div>
          <div>
            <dt class="text-xs uppercase tracking-wider text-slate-400">Против календаря</dt>
            <dd class="mt-1 text-3xl font-extrabold">6<span class="text-lg text-slate-400">/20</span></dd>
          </div>
          <div>
            <dt class="text-xs uppercase tracking-wider text-slate-400">Автотестов</dt>
            <dd class="mt-1 text-3xl font-extrabold">97</dd>
          </div>
        </dl>
      </div>

      <div class="relative mx-auto w-fit lg:ml-auto lg:mr-10">
        <LandingChat />
        <div class="float-slow absolute -left-52 top-24 hidden rounded-2xl border border-white/10 bg-slate-900/85 px-4 py-3 text-sm shadow-xl backdrop-blur xl:block">
          <p class="flex items-center gap-2 font-semibold text-sky-300"><UIcon name="i-heroicons-shield-check" class="h-4 w-4" />Страж</p>
          <p class="mt-0.5 text-slate-300">сумма = платежу 1 графика</p>
        </div>
        <div class="float-slow-delayed absolute -right-8 -top-6 hidden rounded-2xl border border-white/10 bg-slate-900/90 px-4 py-3 text-sm shadow-xl backdrop-blur xl:block">
          <p class="flex items-center gap-2 font-semibold text-amber-300"><UIcon name="i-heroicons-bolt" class="h-4 w-4" />MCP ЮKassa</p>
          <p class="mt-0.5 font-mono text-xs text-slate-300">create_payment · succeeded</p>
        </div>
        <div class="float-slow absolute -left-56 bottom-28 hidden rounded-2xl border border-emerald-400/30 bg-emerald-950/85 px-4 py-3 text-sm shadow-xl backdrop-blur xl:block">
          <p class="font-semibold text-emerald-300">Спасено 9 000 ₽</p>
          <p class="mt-0.5 text-emerald-100/80">разговором после отказа банка</p>
        </div>
      </div>
    </div>
  </section>
</template>
