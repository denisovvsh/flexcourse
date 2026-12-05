<script setup lang="ts">
import type { Course, PacePolicy } from "~/types/api";

const { course, refresh } = useCourse();
const api = useApi();
const toast = useToast();

const pace = ref<PacePolicy | null>(null);
const saving = ref(false);

function reset() {
  pace.value = course.value ? (JSON.parse(JSON.stringify(course.value.pacePolicy)) as PacePolicy) : null;
}

watch(() => course.value?.id, reset, { immediate: true });

const dirty = computed(() => Boolean(course.value && pace.value && JSON.stringify(course.value.pacePolicy) !== JSON.stringify(pace.value)));
const valid = computed(() => Boolean(pace.value && pace.value.min_gap_days <= pace.value.max_gap_days));

async function save() {
  if (!course.value || !pace.value || !valid.value || saving.value) return;
  saving.value = true;
  try {
    await api.put<Course>(`/api/courses/${course.value.id}/policy`, { pace: pace.value });
    await refresh();
    reset();
    toast.add({ title: "Правила сохранены", color: "green", icon: "i-heroicons-check-circle" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="pace" class="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
    <div class="space-y-5">
      <div>
        <h3 class="text-sm font-semibold">Как написал владелец</h3>
        <blockquote class="mt-2 whitespace-pre-wrap break-words rounded-lg border-l-4 border-primary-300 bg-gray-50 px-4 py-3 text-sm text-gray-800">{{ course?.paceText || "Текста нет: правила заданы числами" }}</blockquote>
      </div>
      <div>
        <h3 class="mb-2 text-sm font-semibold">Как это понимает код</h3>
        <CoursePaceSummary :pace="pace" />
      </div>
    </div>
    <div>
      <CoursePaceFields v-model="pace" />
      <div class="mt-6 flex justify-end gap-2 border-t border-gray-100 pt-4">
        <UButton color="gray" variant="ghost" :disabled="!dirty || saving" @click="reset">Отменить</UButton>
        <UButton icon="i-heroicons-check" :loading="saving" :disabled="!valid" @click="save">Проверил, сохранить</UButton>
      </div>
    </div>
  </div>
</template>
