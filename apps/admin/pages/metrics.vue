<script setup lang="ts">
type Line = {
  strategy: string;
  label: string;
  clients: number;
  completed: number;
  completionPct: number;
  paidRub: number;
  totalRub: number;
  atRiskRub: number;
  savedRub: number;
  savedPct: number;
  medianDaysToPay: number | null;
  ownerMinutes: [number, number];
};

const api = useApi();
const data = ref<{ note: string; lines: Line[] } | null>(null);
const rub = (value: number) => formatRub(value * 100);

onMounted(async () => {
  data.value = await api.get<{ note: string; lines: Line[] }>("/api/metrics/level-a");
});

const columns = [
  { key: "label", label: "Линия" },
  { key: "completed", label: "Завершили" },
  { key: "paidRub", label: "Собрано" },
  { key: "atRiskRub", label: "Под угрозой" },
  { key: "savedRub", label: "Спасено из сорванных" },
  { key: "medianDaysToPay", label: "Дней до оплаты после отказа" },
];
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
    <div>
      <h1 class="text-xl font-semibold">Метрики на синтетических клиентах</h1>
      <p class="mt-1 text-sm text-gray-500">{{ data?.note ?? "Считаем…" }}</p>
    </div>
    <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
      <UTable :rows="data?.lines ?? []" :columns="columns" :loading="!data">
        <template #label-data="{ row }">
          <div class="max-w-xs whitespace-normal">
            <span class="font-mono text-xs text-gray-400">{{ row.strategy }}</span>
            <p class="text-sm text-gray-900">{{ row.label }}</p>
          </div>
        </template>
        <template #completed-data="{ row }">
          <span class="tabular">{{ row.completed }} из {{ row.clients }} ({{ row.completionPct }}%)</span>
        </template>
        <template #paidRub-data="{ row }">
          <span class="tabular">{{ rub(row.paidRub) }}</span>
        </template>
        <template #atRiskRub-data="{ row }">
          <span class="tabular">{{ rub(row.atRiskRub) }}</span>
        </template>
        <template #savedRub-data="{ row }">
          <span class="tabular">{{ rub(row.savedRub) }} ({{ row.savedPct }}%)</span>
        </template>
        <template #medianDaysToPay-data="{ row }">
          <span class="tabular">{{ row.medianDaysToPay ?? "—" }}</span>
        </template>
      </UTable>
    </UCard>
    <p class="text-sm text-gray-500">
      Числа посчитал код, без модели. Базовые линии B0P — честный автоплатёж с повторами и ссылкой. Минуты владельца в разговоре — допущение 5–10 минут на диалог, не замер.
    </p>
  </div>
</template>
