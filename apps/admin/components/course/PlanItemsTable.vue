<script setup lang="ts">
import type { PlanItem } from "~/types/api";

const props = withDefaults(
  defineProps<{
    items: PlanItem[];
    statuses?: Record<number, string>;
    compareTo?: PlanItem[] | null;
  }>(),
  { statuses: () => ({}), compareTo: null },
);

const previousDates = computed(() => {
  const map = new Map<number, string>();
  for (const item of props.compareTo ?? []) for (const position of item.modules) map.set(position, item.dueDate);
  return map;
});

function changed(item: PlanItem): boolean {
  if (!props.compareTo) return false;
  return item.modules.some((position) => previousDates.value.has(position) && previousDates.value.get(position) !== item.dueDate);
}

const total = computed(() => props.items.reduce((sum, item) => sum + item.amountKop, 0));
</script>

<template>
  <table class="w-full text-sm">
    <thead class="text-left text-xs text-gray-500">
      <tr>
        <th class="w-6 py-1.5 pr-2 font-medium">№</th>
        <th class="py-1.5 pr-2 font-medium">Дата</th>
        <th class="py-1.5 pr-2 font-medium">Части</th>
        <th class="py-1.5 text-right font-medium">Сумма</th>
      </tr>
    </thead>
    <tbody class="divide-y divide-gray-100">
      <tr v-for="item in items" :key="item.seq" class="align-top">
        <td class="py-1.5 pr-2 text-gray-400 tabular">{{ item.seq }}</td>
        <td class="py-1.5 pr-2">
          <span class="whitespace-nowrap tabular" :class="changed(item) ? 'font-medium text-amber-700' : ''">{{ formatDay(item.dueDate) }}</span>
          <span v-if="statuses[item.seq]" class="block text-xs" :class="statusTextClass(scheduleItemStatus(statuses[item.seq]).color)">
            {{ scheduleItemStatus(statuses[item.seq]).label }}
          </span>
        </td>
        <td class="py-1.5 pr-2 text-gray-600">{{ item.modules.join(", ") }}</td>
        <td class="whitespace-nowrap py-1.5 text-right font-medium tabular">{{ formatRub(item.amountKop) }}</td>
      </tr>
    </tbody>
    <tfoot>
      <tr class="border-t border-gray-200">
        <td colspan="3" class="pt-1.5 text-xs text-gray-500">Итого</td>
        <td class="whitespace-nowrap pt-1.5 text-right font-semibold tabular">{{ formatRub(total) }}</td>
      </tr>
    </tfoot>
  </table>
</template>
