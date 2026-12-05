<script setup lang="ts">
import type { Course, RefundMethod } from "~/types/api";

const { course, refresh } = useCourse();
const api = useApi();
const toast = useToast();

const form = reactive({
  title: "",
  description: "",
  story: "",
  coverUrl: "",
  receiptItemName: "",
  vatCode: 1,
  refundMethod: "proportional_max" as RefundMethod,
  durationWeeks: 8 as number | string,
});
const saving = ref(false);
const coverBroken = ref(false);

function reset() {
  const value = course.value;
  if (!value) return;
  form.title = value.title;
  form.description = value.description;
  form.story = value.story;
  form.coverUrl = value.coverUrl ?? "";
  form.receiptItemName = value.receiptItemName;
  form.vatCode = value.vatCode;
  form.refundMethod = value.refundMethod;
  form.durationWeeks = value.durationWeeks;
}

watch(() => course.value?.id, reset, { immediate: true });
watch(
  () => form.coverUrl,
  () => {
    coverBroken.value = false;
  },
);

const coverValid = computed(() => !form.coverUrl.trim() || /^https?:\/\/\S+$/i.test(form.coverUrl.trim()));
const weeksValid = computed(() => Number.isInteger(Number(form.durationWeeks)) && Number(form.durationWeeks) >= 1 && Number(form.durationWeeks) <= 104);

const patch = computed(() => {
  const value = course.value;
  if (!value) return {};
  const result: Record<string, unknown> = {};
  if (form.title.trim() !== value.title) result.title = form.title.trim();
  if (form.description !== value.description) result.description = form.description;
  if (form.story !== value.story) result.story = form.story;
  const cover = form.coverUrl.trim() || null;
  if (cover !== (value.coverUrl ?? null)) result.coverUrl = cover;
  if (form.receiptItemName.trim() !== value.receiptItemName) result.receiptItemName = form.receiptItemName.trim();
  if (form.vatCode !== value.vatCode) result.vatCode = form.vatCode;
  if (form.refundMethod !== value.refundMethod) result.refundMethod = form.refundMethod;
  if (Number(form.durationWeeks) !== value.durationWeeks) result.durationWeeks = Number(form.durationWeeks);
  return result;
});

const dirty = computed(() => Object.keys(patch.value).length > 0);
const valid = computed(() => form.title.trim().length >= 2 && form.receiptItemName.trim().length > 0 && coverValid.value && weeksValid.value);

async function save() {
  if (!course.value || !dirty.value || !valid.value || saving.value) return;
  saving.value = true;
  try {
    await api.patch<Course>(`/api/courses/${course.value.id}`, patch.value);
    await refresh();
    reset();
    toast.add({ title: "Описание сохранено", color: "green", icon: "i-heroicons-check-circle" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="space-y-6" @submit.prevent="save">
    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div class="space-y-4">
        <UFormGroup label="Название" :error="form.title.trim().length >= 2 ? undefined : 'Минимум два символа'">
          <UInput v-model="form.title" maxlength="160" />
        </UFormGroup>
        <UFormGroup label="Описание" help="Коротко о курсе: что внутри и для кого">
          <UTextarea v-model="form.description" :rows="4" autoresize maxlength="4000" />
        </UFormGroup>
        <UFormGroup label="История для бота" help="Бот рассказывает клиентам о курсе своими словами на основе этого текста">
          <UTextarea v-model="form.story" :rows="5" autoresize maxlength="4000" />
        </UFormGroup>
      </div>
      <div class="space-y-3">
        <UFormGroup label="Обложка, ссылка" :error="coverValid ? undefined : 'Нужна ссылка http(s)://…'">
          <UInput v-model="form.coverUrl" placeholder="https://…" maxlength="500" />
        </UFormGroup>
        <div class="flex h-40 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
          <img v-if="form.coverUrl && coverValid && !coverBroken" :src="form.coverUrl.trim()" alt="Обложка курса" class="h-full w-full object-cover" referrerpolicy="no-referrer" @error="coverBroken = true">
          <span v-else class="px-4 text-center text-xs text-gray-400">{{ coverBroken ? "Картинка не загрузилась" : "Без обложки" }}</span>
        </div>
      </div>
    </div>

    <div class="border-t border-gray-100 pt-5">
      <h3 class="mb-3 text-sm font-semibold">Чек и возврат</h3>
      <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <UFormGroup label="Позиция в чеке" class="md:col-span-2" :error="form.receiptItemName.trim() ? undefined : 'Обязательное поле'">
          <UInput v-model="form.receiptItemName" maxlength="128" />
        </UFormGroup>
        <UFormGroup label="Ставка НДС">
          <USelect v-model.number="form.vatCode" :options="VAT_OPTIONS" />
        </UFormGroup>
        <UFormGroup label="Длительность, недель" :error="weeksValid ? undefined : 'От 1 до 104'">
          <UInput v-model.number="form.durationWeeks" type="number" min="1" max="104" step="1" />
        </UFormGroup>
        <UFormGroup label="Как считать возврат" class="md:col-span-2">
          <USelect v-model="form.refundMethod" :options="REFUND_METHODS" />
        </UFormGroup>
      </div>
    </div>

    <div class="flex justify-end gap-2">
      <UButton color="gray" variant="ghost" :disabled="!dirty || saving" @click="reset">Отменить</UButton>
      <UButton type="submit" :loading="saving" :disabled="!dirty || !valid">Сохранить</UButton>
    </div>
  </form>
</template>
