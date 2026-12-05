<script setup lang="ts">
import type { CourseChat } from "~/types/api";

const { course, refresh } = useCourse();
const api = useApi();
const toast = useToast();

const chatId = ref("");
const saving = ref(false);
const warning = ref<string | null>(null);

function reset() {
  chatId.value = course.value?.chat ? String(course.value.chat.tgChatId) : "";
}

watch(() => course.value?.id, reset, { immediate: true });

const chat = computed(() => course.value?.chat ?? null);
const trimmed = computed(() => chatId.value.trim());
const valid = computed(() => !trimmed.value || /^-?\d+$/.test(trimmed.value));
const dirty = computed(() => trimmed.value !== (chat.value ? String(chat.value.tgChatId) : ""));

async function save() {
  if (!course.value || !valid.value || saving.value) return;
  saving.value = true;
  warning.value = null;
  try {
    const result = await api.put<{ chat: CourseChat | null; warning?: string | null }>(`/api/courses/${course.value.id}/chat`, { chatId: trimmed.value || null });
    warning.value = result.warning ?? null;
    await refresh();
    reset();
    toast.add({ title: trimmed.value ? "Группа сохранена" : "Группа отключена", color: result.warning ? "amber" : "green" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="grid gap-8 lg:grid-cols-2">
    <form class="space-y-4" @submit.prevent="save">
      <UFormGroup label="ID группы в Telegram" :error="valid ? undefined : 'Только цифры, у групп обычно с минусом: -100…'" help="Можно оставить пустым: курс будет без группы">
        <UInput v-model="chatId" placeholder="-1001234567890" :ui="{ base: 'font-mono' }" />
      </UFormGroup>
      <UAlert v-if="warning" color="amber" variant="subtle" icon="i-heroicons-exclamation-triangle" :description="warning" />
      <div class="flex justify-end gap-2">
        <UButton color="gray" variant="ghost" :disabled="!dirty || saving" @click="reset">Отменить</UButton>
        <UButton type="submit" :loading="saving" :disabled="!valid || (!dirty && !chat)">{{ dirty || !chat ? "Сохранить" : "Проверить права" }}</UButton>
      </div>
    </form>

    <div class="space-y-4">
      <div class="rounded-lg border border-gray-200 p-4">
        <h3 class="text-sm font-semibold">Группа курса</h3>
        <template v-if="chat">
          <p class="mt-2 font-medium">{{ chat.title || "Без названия" }}</p>
          <code class="font-mono text-xs text-gray-500">{{ chat.tgChatId }}</code>
          <ul class="mt-3 space-y-1.5 text-sm">
            <li class="flex items-center gap-2">
              <UIcon :name="chat.botCanInvite ? 'i-heroicons-check-circle' : 'i-heroicons-x-circle'" class="h-5 w-5" :class="chat.botCanInvite ? 'text-green-600' : 'text-red-500'" />
              бот приглашает оплативших
            </li>
            <li class="flex items-center gap-2">
              <UIcon :name="chat.botCanRestrict ? 'i-heroicons-check-circle' : 'i-heroicons-x-circle'" class="h-5 w-5" :class="chat.botCanRestrict ? 'text-green-600' : 'text-red-500'" />
              бот ставит доступ на паузу
            </li>
          </ul>
          <p v-if="chat.checkedAt" class="mt-3 text-xs text-gray-400">Проверено {{ formatDateTime(chat.checkedAt) }}</p>
        </template>
        <p v-else class="mt-2 text-sm text-gray-500">Группа не подключена.</p>
      </div>
      <div class="text-sm text-gray-500">
        <p class="font-medium text-gray-700">Как подключить</p>
        <ol class="mt-1 list-decimal space-y-1 pl-5">
          <li>Создайте приватную группу в Telegram.</li>
          <li>Добавьте бота продавца администратором с правами приглашать и блокировать участников.</li>
          <li>Вставьте ID группы и сохраните: кабинет проверит права бота.</li>
        </ol>
      </div>
    </div>
  </div>
</template>
