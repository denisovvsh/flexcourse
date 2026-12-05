<script setup lang="ts">
import type { Lesson } from "~/types/api";

interface LessonRow {
  key: number;
  title: string;
  body: string;
  materialUrl: string;
  modulePosition: number;
  isFree: boolean;
}

const { course, refresh } = useCourse();
const api = useApi();
const toast = useToast();

const rows = ref<LessonRow[]>([]);
const saving = ref(false);
let nextKey = 1;

function toRow(lesson: Pick<Lesson, "title" | "body" | "materialUrl" | "modulePosition" | "isFree">): LessonRow {
  return { key: nextKey++, title: lesson.title, body: lesson.body, materialUrl: lesson.materialUrl ?? "", modulePosition: lesson.modulePosition, isFree: lesson.isFree };
}

function reset() {
  rows.value = (course.value?.lessons ?? []).map(toRow);
}

watch(() => course.value?.id, reset, { immediate: true });

const moduleOptions = computed(() => (course.value?.modules ?? []).map((module) => ({ value: module.position, label: `${module.position}. ${module.title}` })));

// То же правило, что у бота (priceLessons в shared): цена части поровну между её платными уроками до рубля, остаток последнему.
const prices = computed(() => {
  const result = new Map<number, number>();
  for (const module of course.value?.modules ?? []) {
    const paid = rows.value.filter((row) => row.modulePosition === module.position && !row.isFree);
    const base = paid.length ? Math.floor(module.priceKop / paid.length / 100) * 100 : 0;
    paid.forEach((row, index) => result.set(row.key, index === paid.length - 1 ? module.priceKop - base * (paid.length - 1) : base));
  }
  return result;
});

function urlValid(value: string): boolean {
  return !value.trim() || /^https?:\/\/\S+$/i.test(value.trim());
}

const valid = computed(() => rows.value.every((row) => row.title.trim() && urlValid(row.materialUrl) && moduleOptions.value.some((option) => option.value === row.modulePosition)));

const serialized = computed(() =>
  rows.value.map((row) => ({ title: row.title.trim(), body: row.body, materialUrl: row.materialUrl.trim() || null, modulePosition: row.modulePosition, isFree: row.isFree })),
);

const dirty = computed(() => {
  const original = (course.value?.lessons ?? []).map((lesson) => ({ title: lesson.title, body: lesson.body, materialUrl: lesson.materialUrl ?? null, modulePosition: lesson.modulePosition, isFree: lesson.isFree }));
  return JSON.stringify(original) !== JSON.stringify(serialized.value);
});

function add() {
  const lastModule = rows.value[rows.value.length - 1]?.modulePosition ?? moduleOptions.value[0]?.value ?? 1;
  rows.value = [...rows.value, toRow({ title: `Урок ${rows.value.length + 1}`, body: "", materialUrl: null, modulePosition: lastModule, isFree: false })];
}

function remove(index: number) {
  rows.value = rows.value.filter((_, position) => position !== index);
}

function move(index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= rows.value.length) return;
  const next = [...rows.value];
  [next[index], next[target]] = [next[target]!, next[index]!];
  rows.value = next;
}

async function save() {
  if (!course.value || !valid.value || !dirty.value || saving.value) return;
  saving.value = true;
  try {
    await api.put<Lesson[]>(`/api/courses/${course.value.id}/lessons`, { lessons: serialized.value });
    await refresh();
    reset();
    toast.add({ title: "Уроки сохранены", color: "green", icon: "i-heroicons-check-circle" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-4">
    <p class="text-sm text-gray-500">
      Платный урок открывается, когда за него внесены деньги: клиент покупает уроки по одному или оплачивает часть целиком. Цена урока — цена части поровну между её платными уроками.
      Бесплатные уроки текущей части видны всем, бесплатные уроки следующей — после оплаты предыдущей части. Материалы — ссылкой, файлы не загружаются.
    </p>

    <p v-if="!rows.length" class="rounded-lg border border-dashed border-gray-300 py-10 text-center text-sm text-gray-500">Уроков пока нет</p>

    <div v-for="(row, index) in rows" :key="row.key" class="rounded-lg border border-gray-200 p-4">
      <div class="flex flex-wrap items-start gap-3">
        <span class="mt-1.5 w-6 shrink-0 text-sm font-medium text-gray-400 tabular">{{ index + 1 }}</span>
        <div class="grid min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
          <UFormGroup label="Название" :error="row.title.trim() ? undefined : 'Обязательное поле'">
            <UInput v-model="row.title" maxlength="200" />
          </UFormGroup>
          <UFormGroup label="Часть курса">
            <USelect v-model.number="row.modulePosition" :options="moduleOptions" />
            <div class="mt-2 flex items-center justify-between gap-2">
              <UCheckbox v-model="row.isFree" label="Бесплатный урок" />
              <span class="text-xs tabular text-gray-500">{{ row.isFree ? "бесплатно" : prices.has(row.key) ? formatRub(prices.get(row.key)!) : "" }}</span>
            </div>
          </UFormGroup>
          <UFormGroup label="Текст" class="md:col-span-2">
            <UTextarea v-model="row.body" :rows="2" autoresize maxlength="4000" />
          </UFormGroup>
          <UFormGroup label="Ссылка на материал" class="md:col-span-2" :error="urlValid(row.materialUrl) ? undefined : 'Нужна ссылка http(s)://…'">
            <UInput v-model="row.materialUrl" placeholder="https://…" maxlength="500" />
          </UFormGroup>
        </div>
        <div class="flex shrink-0 flex-col gap-1">
          <UButton color="gray" variant="ghost" size="xs" icon="i-heroicons-arrow-up" :disabled="index === 0" aria-label="Выше" @click="move(index, -1)" />
          <UButton color="gray" variant="ghost" size="xs" icon="i-heroicons-arrow-down" :disabled="index === rows.length - 1" aria-label="Ниже" @click="move(index, 1)" />
          <UButton color="red" variant="ghost" size="xs" icon="i-heroicons-trash" aria-label="Удалить урок" @click="remove(index)" />
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-4">
      <UButton color="gray" variant="soft" icon="i-heroicons-plus" :disabled="rows.length >= 200 || !moduleOptions.length" @click="add">Добавить урок</UButton>
      <div class="flex gap-2">
        <UButton color="gray" variant="ghost" :disabled="!dirty || saving" @click="reset">Отменить</UButton>
        <UButton :loading="saving" :disabled="!dirty || !valid" @click="save">Сохранить уроки</UButton>
      </div>
    </div>
  </div>
</template>
