<script setup lang="ts">
import type { ClientListRow } from "~/types/api";

const { courseId } = useCourse();
const api = useApi();

const clients = ref<ClientListRow[] | null>(null);
const search = ref("");

const poll = usePolling(async () => {
  clients.value = await api.get<ClientListRow[]>(`/api/courses/${courseId.value}/clients`, { silent: true });
}, 5000);

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  const list = clients.value ?? [];
  if (!query) return list;
  return list.filter((row) => row.name.toLowerCase().includes(query) || (row.username ?? "").toLowerCase().includes(query) || String(row.number).includes(query));
});

const columns = [
  { key: "name", label: "Клиент" },
  { key: "number", label: "Номер" },
  { key: "paid", label: "Оплачено" },
  { key: "status", label: "Статус" },
  { key: "nextDue", label: "Следующий платёж" },
];

function open(row: ClientListRow) {
  void navigateTo(`/courses/${courseId.value}/clients/${row.clientId}`);
}
</script>

<template>
  <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <h2 class="font-semibold">Клиенты</h2>
          <UBadge v-if="clients" color="gray" variant="soft" size="xs">{{ clients.length }}</UBadge>
          <span v-if="poll.failing.value" class="text-sm text-amber-600">нет связи, повторяем…</span>
        </div>
        <UInput v-model="search" icon="i-heroicons-magnifying-glass" placeholder="Имя, @ник или номер" size="sm" class="w-full sm:w-64" />
      </div>
    </template>
    <UTable
      :rows="filtered"
      :columns="columns"
      :loading="!clients"
      :loading-state="{ icon: 'i-heroicons-arrow-path-20-solid', label: 'Загрузка…' }"
      :empty-state="{ icon: 'i-heroicons-users', label: search ? 'Никого не нашли' : 'Клиентов пока нет: они появятся, когда напишут боту' }"
      @select="open"
    >
      <template #name-data="{ row }">
        <div class="min-w-0">
          <p class="font-medium text-gray-900">{{ row.name }}</p>
          <p v-if="row.username" class="text-xs text-gray-500">@{{ row.username }}</p>
        </div>
      </template>
      <template #number-data="{ row }">
        <span class="text-gray-500 tabular">№{{ row.number }}</span>
      </template>
      <template #paid-data="{ row }">
        <span class="tabular">
          <b class="font-medium text-gray-900">{{ formatRub(row.paidKop) }}</b>
          <span class="text-gray-500"> из {{ formatRub(row.priceKop) }}</span>
        </span>
        <p v-if="row.refundedKop" class="text-xs text-violet-600 tabular">возвращено {{ formatRub(row.refundedKop) }}</p>
      </template>
      <template #status-data="{ row }">
        <div class="flex flex-wrap items-center gap-1">
          <UBadge :color="enrollmentStatus(row.status).color" variant="subtle" size="xs">{{ enrollmentStatus(row.status).label }}</UBadge>
          <UBadge v-if="row.accessPaused && row.status !== 'paused'" color="orange" variant="outline" size="xs">чат закрыт</UBadge>
        </div>
      </template>
      <template #nextDue-data="{ row }">
        <span v-if="row.nextDue" class="tabular">
          {{ formatDay(row.nextDue.date) }}
          <span class="text-gray-500">· {{ formatRub(row.nextDue.amountKop) }}</span>
        </span>
        <span v-else class="text-gray-400">—</span>
      </template>
    </UTable>
  </UCard>
</template>
