<script setup lang="ts">
const features = [
  { icon: "i-heroicons-gift", title: "Бесплатные уроки как демо", text: "Владелец отмечает бесплатные уроки. До оплаты видны уроки первой части, следующей — после оплаты предыдущей." },
  { icon: "i-heroicons-arrow-uturn-left", title: "Возврат по формуле", text: "Доля по неделям или урокам, уже внесённое после возвращения засчитывается — и второй раз не возвращается." },
  { icon: "i-heroicons-clock", title: "Машина времени", text: "Восемь недель курса за пару минут на демо: настоящие платежи, планировщик и агент, ускорены только часы." },
  { icon: "i-heroicons-user-group", title: "Закрытая группа курса", text: "Бот присылает одноразовую ссылку после оплаты и ставит доступ на паузу, если платёж не пришёл." },
  { icon: "i-heroicons-building-office-2", title: "Кабинет на клиента ЮKassa", text: "Много продавцов в кабинете, у каждого свой бот, магазин и ключ модели. Новый клиент — по ссылке-приглашению." },
];

const lessons = [
  { title: "Урок 1. Первая программа", state: "open" },
  { title: "Урок 2. Переменные и типы", state: "open" },
  { title: "Урок 3. Условия", state: "buy" },
];
</script>

<template>
  <section id="features" class="scroll-mt-16 bg-white py-24 sm:py-28">
    <div class="mx-auto max-w-7xl px-5 sm:px-8">
      <div data-reveal class="max-w-3xl">
        <p class="text-sm font-bold uppercase tracking-widest text-emerald-600">Возможности</p>
        <h2 class="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">Гибко для ученика, прозрачно для школы</h2>
      </div>

      <div class="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-6">
        <article data-reveal class="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-500 to-teal-700 p-8 text-white lg:col-span-4 lg:row-span-2">
          <div class="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
          <UIcon name="i-heroicons-squares-plus" class="h-8 w-8" />
          <h3 class="mt-6 max-w-md text-3xl font-extrabold tracking-tight">Свой темп и оплата частями — хоть по одному уроку</h3>
          <p class="mt-4 max-w-lg text-lg leading-relaxed text-emerald-50/90">
            Цена части делится поровну между её уроками. Купленный урок открывается сразу, а плановый платёж за модуль уменьшается на внесённое. Процентов и штрафов нет.
          </p>
          <div class="mt-8 max-w-md space-y-2 rounded-2xl bg-slate-950/30 p-4 backdrop-blur">
            <div v-for="lesson in lessons" :key="lesson.title" class="flex items-center justify-between gap-3 rounded-xl bg-white/10 px-4 py-2.5 text-sm">
              <span class="flex items-center gap-2">
                <UIcon :name="lesson.state === 'open' ? 'i-heroicons-check-circle' : 'i-heroicons-lock-closed'" class="h-4 w-4" />
                {{ lesson.title }}
              </span>
              <span v-if="lesson.state === 'buy'" class="rounded-full bg-white px-3 py-1 text-xs font-bold text-emerald-700">Купить · 3 000 ₽</span>
            </div>
            <p class="px-1 pt-1 text-xs text-emerald-50/80">Плановый платёж за модуль 1: <span class="font-semibold text-white">3 000 ₽</span> вместо 9 000 ₽</p>
          </div>
        </article>

        <article
          v-for="(feature, index) in features"
          :key="feature.title"
          data-reveal
          :style="{ transitionDelay: `${(index % 3) * 80}ms` }"
          class="rounded-3xl border border-slate-200 bg-slate-50 p-6 transition hover:border-slate-300 hover:bg-white hover:shadow-lg hover:shadow-slate-200/60 lg:col-span-2"
        >
          <UIcon :name="feature.icon" class="h-7 w-7 text-emerald-600" />
          <h3 class="mt-4 text-lg font-bold text-slate-950">{{ feature.title }}</h3>
          <p class="mt-2 text-[15px] leading-relaxed text-slate-600">{{ feature.text }}</p>
        </article>
      </div>
    </div>
  </section>
</template>
