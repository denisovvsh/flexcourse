<script setup lang="ts">
import type { CourseModule } from "~/types/api";
import type { PartRow } from "~/utils/parts";

const { course, refresh } = useCourse();
const api = useApi();
const toast = useToast();

const priceRub = ref<number | string>(0);
const rows = ref<PartRow[]>([]);
const saving = ref(false);

function reset() {
  const value = course.value;
  if (!value) return;
  priceRub.value = kopToRub(value.priceKop);
  rows.value = value.modules.map((module) => ({ title: module.title, priceRub: kopToRub(module.priceKop), units: module.units }));
}

watch(() => course.value?.id, reset, { immediate: true });

const matches = computed(() => partsMatch(rows.value, priceRub.value));
const dirty = computed(() => {
  const value = course.value;
  if (!value) return false;
  if (rubToKop(Number(priceRub.value) || 0) !== value.priceKop || rows.value.length !== value.modules.length) return true;
  return rows.value.some((row, index) => {
    const module = value.modules[index]!;
    return row.title !== module.title || rubToKop(Number(row.priceRub) || 0) !== module.priceKop || Number(row.units) !== module.units;
  });
});

async function save() {
  if (!course.value || !matches.value || !dirty.value || saving.value) return;
  saving.value = true;
  try {
    await api.put<CourseModule[]>(`/api/courses/${course.value.id}/modules`, {
      priceRub: Number(priceRub.value),
      modules: rows.value.map((row) => ({ title: row.title.trim(), priceRub: Number(row.priceRub), units: Number(row.units) || 1 })),
    });
    await refresh();
    reset();
    toast.add({ title: "Части сохранены", color: "green", icon: "i-heroicons-check-circle" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <UFormGroup label="Цена курса, ₽" class="w-48">
        <UInput v-model.number="priceRub" type="number" min="1" step="1" size="lg" :ui="{ base: 'tabular font-semibold' }" />
      </UFormGroup>
      <p class="max-w-md text-sm text-gray-500">
        Клиент платит за части вперёд. Цена части фиксирована: при переносе даты сумма не меняется. После первой записи части менять нельзя.
      </p>
    </div>

    <CoursePartsEditor v-model="rows" :total-rub="priceRub" />

    <div class="flex justify-end gap-2 border-t border-gray-100 pt-4">
      <UButton color="gray" variant="ghost" :disabled="!dirty || saving" @click="reset">Отменить</UButton>
      <UButton :loading="saving" :disabled="!dirty || !matches" @click="save">Сохранить части</UButton>
    </div>
  </div>
</template>
