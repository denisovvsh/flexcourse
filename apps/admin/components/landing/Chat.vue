<script setup lang="ts">
type Message = { from: "bot" | "client"; text?: string; cover?: boolean; buttons?: { label: string; link?: boolean }[]; time: string };

const messages: Message[] = [
  { from: "bot", cover: true, time: "10:02" },
  {
    from: "bot",
    text: "График по правилам курса:\n5 дек · 19 дек · 2 янв · 16 янв — по 9\u00a0000\u00a0₽.\nДаты можно поменять, платить — хоть по уроку.",
    buttons: [{ label: "Согласен на списания по графику" }],
    time: "10:02",
  },
  { from: "client", text: "Зарплата 10\u2011го. Модуль 2 — на 12 декабря?", time: "10:03" },
  { from: "bot", text: "Проверил по правилам — подходит: 12 дек · 9\u00a0000\u00a0₽.", buttons: [{ label: "Принять новый график" }], time: "10:03" },
  { from: "bot", text: "Платёж прошёл: 9\u00a0000\u00a0₽ за модуль 1. Чек отправлен.", buttons: [{ label: "Урок 1. Первая программа" }, { label: "Урок 2. Переменные и типы" }], time: "10:05" },
];
</script>

<template>
  <div class="relative mx-auto w-[300px] sm:w-[330px]">
    <div class="rounded-[2.6rem] border border-white/15 bg-slate-900 p-2.5 shadow-[0_40px_120px_-30px_rgba(16,185,129,0.45)]">
      <div class="overflow-hidden rounded-[2.1rem] bg-[#0e1621]">
        <div class="flex items-center gap-3 border-b border-white/5 bg-[#17212b] px-4 py-3">
          <div class="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 text-sm font-bold text-white">К</div>
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-white">Код с нуля</p>
            <p class="text-xs text-sky-300/80">бот</p>
          </div>
        </div>
        <div class="chat-scroll flex h-[520px] flex-col gap-2 overflow-hidden px-3 py-4">
          <div
            v-for="(message, index) in messages"
            :key="index"
            class="chat-in flex flex-col gap-1"
            :class="message.from === 'client' ? 'items-end' : 'items-start'"
            :style="{ animationDelay: `${0.4 + index * 0.85}s` }"
          >
            <div
              class="max-w-[88%] overflow-hidden rounded-2xl text-[12.5px] leading-snug text-slate-100"
              :class="message.from === 'client' ? 'rounded-br-md bg-[#2b5278]' : 'rounded-bl-md bg-[#182533]'"
            >
              <div v-if="message.cover" class="flex aspect-[16/8] w-[236px] flex-col justify-end bg-gradient-to-br from-emerald-500 via-teal-600 to-amber-500 p-3">
                <span class="text-lg font-extrabold leading-tight tracking-tight text-white drop-shadow">Python с нуля</span>
                <span class="text-[11px] font-medium text-white/85">8 недель · 4 модуля · бот в финале</span>
              </div>
              <p v-if="message.text" class="whitespace-pre-line px-3 py-2">
                {{ message.text }}<span class="ml-2 align-bottom text-[10px] text-slate-400">{{ message.time }}</span>
              </p>
            </div>
            <div v-if="message.buttons" class="flex w-[88%] flex-col gap-1">
              <span
                v-for="button in message.buttons"
                :key="button.label"
                class="rounded-lg bg-white/[0.07] px-3 py-1.5 text-center text-[12px] font-medium text-sky-200"
              >
                {{ button.label }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
