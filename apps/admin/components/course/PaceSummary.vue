<script setup lang="ts">
import type { PacePolicy } from "~/types/api";

const props = defineProps<{ pace: PacePolicy }>();

const DAYS: [string, string, string] = ["день", "дня", "дней"];
const PARTS: [string, string, string] = ["часть", "части", "частей"];

function hours(value: number): string {
  if (value % 24 === 0) return countWord(value / 24, ["сутки", "суток", "суток"]);
  return countWord(value, ["час", "часа", "часов"]);
}

const lines = computed(() => {
  const pace = props.pace;
  const result: { title: string; text: string }[] = [];
  result.push({
    title: "Ритм",
    text:
      pace.min_gap_days === pace.max_gap_days
        ? `Между платежами ровно ${countWord(pace.min_gap_days, DAYS)}.`
        : `Между платежами от ${pace.min_gap_days} до ${countWord(pace.max_gap_days, DAYS)}.`,
  });
  result.push({
    title: "Срок",
    text: `Весь график укладывается в ${countWord(pace.max_total_span_days, DAYS)}, первый платёж — не позже чем через ${countWord(pace.first_payment_max_delay_days, DAYS)} после записи.`,
  });
  result.push({
    title: "Объединение",
    text:
      pace.allow_merge_modules && pace.max_modules_per_payment > 1
        ? `Можно оплатить сразу до ${countWord(pace.max_modules_per_payment, PARTS)} одним платежом.`
        : "Каждая часть оплачивается отдельным платежом.",
  });
  result.push({
    title: "Пауза",
    text:
      pace.pause.max_pauses_per_enrollment > 0
        ? `До ${countWord(pace.pause.max_pause_days, DAYS)} за раз, пауз за обучение: ${pace.pause.max_pauses_per_enrollment}` +
          (pace.pause.max_pauses_per_enrollment > 1 ? `; вторая — до ${countWord(pace.pause.second_pause_max_days, DAYS)}.` : ".")
        : "Без пауз.",
  });
  const retries = pace.rescue.retry_hours.length ? `повтор через ${pace.rescue.retry_hours.map(hours).join(" и ")}` : "без автоповтора";
  result.push({
    title: "Если платёж не прошёл",
    text: `Бот пишет клиенту и ищет решение ${countWord(pace.rescue.rescue_days, DAYS)}, ${retries}; предупреждений до паузы доступа: ${pace.rescue.warnings_before_pause}.`,
  });
  if (pace.owner_limits) {
    result.push({
      title: "С вашим одобрением",
      text: `Пауза до ${countWord(pace.owner_limits.max_pause_days, DAYS)}, график до ${countWord(pace.owner_limits.max_total_span_days, DAYS)}, пауз до ${pace.owner_limits.max_pauses}. Дальше код откажет сам.`,
    });
  }
  return result;
});
</script>

<template>
  <div>
    <dl class="space-y-2.5">
      <div v-for="line in lines" :key="line.title" class="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
        <dt class="text-sm font-medium text-gray-500">{{ line.title }}</dt>
        <dd class="text-sm text-gray-900">{{ line.text }}</dd>
      </div>
    </dl>
    <p class="mt-3 text-sm text-gray-500">Цена частей при переносе не меняется — без процентов и штрафов.</p>
  </div>
</template>
