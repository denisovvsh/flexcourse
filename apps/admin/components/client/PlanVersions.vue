<script setup lang="ts">
import type { Plan, ScheduleItem } from "~/types/api";

const props = defineProps<{ plans: Plan[]; scheduleItems: ScheduleItem[] }>();

const sorted = computed(() => [...props.plans].sort((a, b) => a.version - b.version));
const showAll = ref(false);
const visible = computed(() => (showAll.value ? sorted.value : sorted.value.slice(-2)));

function statusesFor(plan: Plan): Record<number, string> {
  const result: Record<number, string> = {};
  for (const item of props.scheduleItems) if (item.planId === plan.id) result[item.seq] = item.status;
  return result;
}

function previousOf(plan: Plan): Plan | null {
  const index = sorted.value.findIndex((item) => item.id === plan.id);
  return index > 0 ? sorted.value[index - 1]! : null;
}

function caption(plan: Plan): string | null {
  if (sorted.value.length < 2) return null;
  const last = sorted.value[sorted.value.length - 1]!;
  const beforeLast = sorted.value[sorted.value.length - 2]!;
  if (plan.id === last.id) return "стало";
  if (plan.id === beforeLast.id) return "было";
  return null;
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">График оплаты</h2>
        <UButton v-if="sorted.length > 2" color="gray" variant="link" size="xs" :padded="false" @click="showAll = !showAll">
          {{ showAll ? "Только последние две версии" : `Все версии: ${sorted.length}` }}
        </UButton>
      </div>
    </template>
    <p v-if="!sorted.length" class="text-sm text-gray-500">График ещё не согласован: бот обсуждает его с клиентом.</p>
    <div v-else class="grid gap-4" :class="visible.length > 1 ? 'sm:grid-cols-2' : ''">
      <div v-for="plan in visible" :key="plan.id" class="min-w-0 rounded-lg border p-3" :class="caption(plan) === 'стало' ? 'border-primary-200 bg-primary-50/30' : 'border-gray-200'">
        <div class="mb-2 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-baseline gap-2">
              <span v-if="caption(plan)" class="text-xs font-semibold uppercase tracking-wide" :class="caption(plan) === 'стало' ? 'text-primary-700' : 'text-gray-400'">{{ caption(plan) }}</span>
              <span class="font-medium">v{{ plan.version }}</span>
            </div>
            <span class="text-xs text-gray-500">{{ planKind(plan.kind) }}</span>
          </div>
          <UBadge :color="planStatus(plan.status).color" variant="subtle" size="xs" class="shrink-0">{{ planStatus(plan.status).label }}</UBadge>
        </div>
        <CoursePlanItemsTable :items="plan.items" :statuses="statusesFor(plan)" :compare-to="previousOf(plan)?.items ?? null" />
      </div>
    </div>
  </UCard>
</template>
