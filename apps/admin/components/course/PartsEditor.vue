<script setup lang="ts">
import type { PartRow } from "~/utils/parts";

const rows = defineModel<PartRow[]>({ required: true });
const props = withDefaults(defineProps<{ totalRub: number | string; disabled?: boolean; showUnits?: boolean }>(), { disabled: false, showUnits: true });

const sumKop = computed(() => partsSumKop(rows.value));
const totalKop = computed(() => rubToKop(Number(props.totalRub) || 0));
const matches = computed(() => partsMatch(rows.value, props.totalRub));
const differenceKop = computed(() => totalKop.value - sumKop.value);

function add() {
  rows.value = [...rows.value, { title: `Часть ${rows.value.length + 1}`, priceRub: 0, units: 1 }];
}

function remove(index: number) {
  rows.value = rows.value.filter((_, position) => position !== index);
}

function split() {
  if (!rows.value.length || !totalKop.value) return;
  const count = rows.value.length;
  const base = Math.floor(totalKop.value / count / 100) * 100;
  const rest = totalKop.value - base * count;
  rows.value = rows.value.map((row, index) => ({ ...row, priceRub: kopToRub(index === count - 1 ? base + rest : base) }));
}
</script>

<template>
  <div>
    <div class="overflow-x-auto rounded-lg border border-gray-200">
      <table class="min-w-full text-sm">
        <thead class="bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
          <tr>
            <th class="w-10 px-3 py-2">№</th>
            <th class="px-3 py-2">Название части</th>
            <th v-if="showUnits" class="w-28 px-3 py-2">Занятий</th>
            <th class="w-40 px-3 py-2">Цена, ₽</th>
            <th v-if="!disabled" class="w-10 px-2 py-2" />
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          <tr v-for="(row, index) in rows" :key="index">
            <td class="px-3 py-2 text-gray-500 tabular">{{ index + 1 }}</td>
            <td class="px-3 py-2">
              <UInput v-model="row.title" :disabled="disabled" maxlength="160" size="sm" />
            </td>
            <td v-if="showUnits" class="px-3 py-2">
              <UInput v-model.number="row.units" :disabled="disabled" type="number" min="1" step="1" size="sm" />
            </td>
            <td class="px-3 py-2">
              <UInput v-model.number="row.priceRub" :disabled="disabled" type="number" min="0" step="1" size="sm" :ui="{ base: 'tabular' }" />
            </td>
            <td v-if="!disabled" class="px-2 py-2 text-right">
              <UButton color="gray" variant="ghost" size="xs" icon="i-heroicons-trash" :disabled="rows.length <= 1" aria-label="Удалить часть" @click="remove(index)" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <UIcon :name="matches ? 'i-heroicons-check-circle' : 'i-heroicons-exclamation-triangle'" class="h-5 w-5" :class="matches ? 'text-green-600' : 'text-red-500'" />
        <span :class="matches ? 'text-gray-700' : 'text-red-600'">
          Сумма частей <b class="tabular">{{ formatRub(sumKop) }}</b> из <b class="tabular">{{ formatRub(totalKop) }}</b>
          <template v-if="!matches && rows.length">
            — {{
              differenceKop > 0
                ? `не хватает ${formatRub(differenceKop)}`
                : differenceKop < 0
                  ? `лишние ${formatRub(-differenceKop)}`
                  : "у каждой части нужны название, цена и число занятий"
            }}
          </template>
        </span>
      </div>
      <div v-if="!disabled" class="flex gap-2">
        <UButton color="gray" variant="ghost" size="xs" icon="i-heroicons-scale" @click="split">Поровну</UButton>
        <UButton color="gray" variant="soft" size="xs" icon="i-heroicons-plus" :disabled="rows.length >= 24" @click="add">Часть</UButton>
      </div>
    </div>
  </div>
</template>
