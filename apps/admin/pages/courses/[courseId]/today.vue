<script setup lang="ts">
import type { TodayResponse, UpcomingItem } from "~/types/api";

const { courseId, course } = useCourse();
const api = useApi();

const today = ref<TodayResponse | null>(null);

const poll = usePolling(async () => {
  today.value = await api.get<TodayResponse>(`/api/courses/${courseId.value}/today`, { silent: true });
}, 3000);

const isDemo = computed(() => Boolean(course.value?.isDemo || today.value?.isDemoCourse));

const columns = [
  { key: "client", label: "Клиент" },
  { key: "dueDate", label: "Дата" },
  { key: "amount", label: "Сумма", class: "!text-right", rowClass: "text-right" },
  { key: "modules", label: "Части" },
  { key: "status", label: "Статус" },
];

function openClient(row: UpcomingItem) {
  void navigateTo(`/courses/${courseId.value}/clients/${row.clientId}`);
}
</script>

<template>
  <div class="space-y-6">
    <CourseTimeMachine v-if="isDemo" :course-id="courseId" />

    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="text-lg font-semibold">
        Сегодня{{ today ? `, ${formatDay(today.today)}` : "" }}
      </h2>
      <span v-if="poll.failing.value" class="text-sm text-amber-600">нет связи с сервером, повторяем…</span>
      <span v-else-if="today?.demoClock" class="text-sm text-gray-500">дата по виртуальным часам</span>
    </div>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <template v-if="today">
        <StatCard label="Спасено" :value="formatRub(today.savedKop)" hint="платежи, которые сначала не прошли, а потом оплачены" icon="i-heroicons-lifebuoy" tone="green" />
        <StatCard label="Под угрозой" :value="formatRub(today.atRiskKop)" hint="сумма платежей, которые не прошли с первого раза" icon="i-heroicons-exclamation-triangle" tone="amber" />
        <StatCard
          label="Ждут одобрения"
          :value="String(today.pendingApprovals)"
          :hint="today.pendingApprovals ? 'возвраты и графики вне правил' : 'решать нечего'"
          icon="i-heroicons-hand-raised"
          tone="violet"
          :to="`/courses/${courseId}/approvals`"
        />
        <StatCard label="Доступ на паузе" :value="String(today.pausedAccess)" hint="клиенты, у которых закрыт чат курса" icon="i-heroicons-pause-circle" tone="orange" />
      </template>
      <template v-else>
        <USkeleton v-for="index in 4" :key="index" class="h-28" />
      </template>
    </div>

    <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
      <template #header>
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-semibold">Ближайшие платежи</h3>
          <span v-if="today" class="text-sm text-gray-500">{{ countWord(today.upcoming.length, ["платёж", "платежа", "платежей"]) }}</span>
        </div>
      </template>
      <UTable
        :rows="today?.upcoming ?? []"
        :columns="columns"
        :loading="!today"
        :loading-state="{ icon: 'i-heroicons-arrow-path-20-solid', label: 'Загрузка…' }"
        :empty-state="{ icon: 'i-heroicons-calendar', label: 'Впереди платежей нет' }"
        @select="openClient"
      >
        <template #client-data="{ row }">
          <span class="font-medium text-gray-900">{{ row.clientName || "Клиент" }}</span>
          <span class="ml-1.5 text-xs text-gray-400">№{{ row.enrollmentNumber }}</span>
        </template>
        <template #dueDate-data="{ row }">
          <span class="tabular">{{ formatDay(row.dueDate) }}</span>
        </template>
        <template #amount-data="{ row }">
          <span class="font-medium tabular">{{ formatRub(row.amountKop) }}</span>
        </template>
        <template #modules-data="{ row }">
          <span class="text-gray-500">{{ row.modules.join(", ") }}</span>
        </template>
        <template #status-data="{ row }">
          <UBadge :color="scheduleItemStatus(row.status).color" variant="subtle" size="xs">{{ scheduleItemStatus(row.status).label }}</UBadge>
        </template>
      </UTable>
    </UCard>
  </div>
</template>
