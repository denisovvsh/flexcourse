<script setup lang="ts">
import type { ChatMessage } from "~/types/api";

const props = defineProps<{
  clientId: string;
  messages: ChatMessage[];
  handoff: boolean;
  isBlocked: boolean;
  botUsername: string | null;
}>();
const emit = defineEmits<{ changed: [] }>();

const api = useApi();
const toast = useToast();
const scroller = ref<HTMLElement | null>(null);
const text = ref("");
const sending = ref(false);
const switching = ref(false);
let initialScrollDone = false;

const items = computed(() => {
  const result: ({ type: "day"; key: string; label: string } | { type: "message"; key: string; message: ChatMessage })[] = [];
  let lastDay = "";
  for (const message of props.messages) {
    const day = zonedParts(message.createdAt).day;
    if (day !== lastDay) {
      result.push({ type: "day", key: `day-${day}`, label: formatDay(day) });
      lastDay = day;
    }
    result.push({ type: "message", key: message.id, message });
  }
  return result;
});

function nearBottom(): boolean {
  const box = scroller.value;
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 160;
}

function scrollToBottom(smooth = false) {
  const box = scroller.value;
  if (box) box.scrollTo({ top: box.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

watch(
  () => props.messages.length,
  async () => {
    const stick = !initialScrollDone || nearBottom();
    await nextTick();
    if (stick) scrollToBottom(initialScrollDone);
    if (props.messages.length) initialScrollDone = true;
  },
  { immediate: true },
);

async function send() {
  const body = text.value.trim();
  if (!body || sending.value) return;
  sending.value = true;
  try {
    const result = await api.post<{ ok: boolean; delivered: boolean }>(`/api/clients/${props.clientId}/reply`, { text: body });
    text.value = "";
    if (!result.delivered) {
      toast.add({ title: "Сообщение сохранено, но Telegram его не доставил", description: "Возможно, клиент остановил бота", color: "amber" });
    }
    emit("changed");
    await nextTick();
    scrollToBottom(true);
  } catch {
    return;
  } finally {
    sending.value = false;
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
}

async function toggleHandoff(value: boolean) {
  if (switching.value) return;
  switching.value = true;
  try {
    await api.post(`/api/clients/${props.clientId}/handoff`, { handoff: value });
    toast.add({ title: value ? "Бот замолчал: отвечаете вы" : "Бот снова отвечает сам", color: "gray", timeout: 2500 });
    emit("changed");
  } catch {
    return;
  } finally {
    switching.value = false;
  }
}

const BUBBLE: Record<ChatMessage["author"], string> = {
  client: "bg-gray-100 text-gray-900 rounded-bl-md",
  bot: "bg-primary-50 text-gray-900 ring-1 ring-primary-100 rounded-br-md",
  owner: "bg-indigo-600 text-white rounded-br-md",
  system: "",
};
</script>

<template>
  <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-semibold">Личный чат с ботом</h2>
          <p class="text-xs text-gray-500">
            {{ botUsername ? `@${botUsername}` : "бот продавца" }} · {{ countWord(messages.length, ["сообщение", "сообщения", "сообщений"]) }}
          </p>
        </div>
        <div class="flex items-center gap-2 text-sm">
          <span :class="handoff ? 'font-medium text-indigo-700' : 'text-gray-500'">{{ handoff ? "Отвечаете вы" : "Отвечает бот" }}</span>
          <UToggle :model-value="handoff" :disabled="switching" color="indigo" aria-label="Отвечать самому" @update:model-value="toggleHandoff" />
        </div>
      </div>
    </template>

    <div ref="scroller" class="h-[60vh] overflow-y-auto bg-white px-4 py-4 lg:h-[30rem]">
      <p v-if="!messages.length" class="py-16 text-center text-sm text-gray-400">Переписки пока нет</p>
      <template v-for="item in items" :key="item.key">
        <div v-if="item.type === 'day'" class="my-3 flex justify-center">
          <span class="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-500">{{ item.label }}</span>
        </div>
        <div v-else-if="item.message.author === 'system'" class="my-2 text-center text-xs italic text-gray-400">
          <span class="whitespace-pre-wrap break-words">{{ item.message.body }}</span>
          <span class="ml-1 not-italic">{{ formatTime(item.message.createdAt) }}</span>
        </div>
        <div v-else class="my-2 flex" :class="item.message.author === 'client' ? 'justify-start' : 'justify-end'">
          <div class="max-w-[85%] sm:max-w-[75%]">
            <div class="mb-0.5 flex items-center gap-1.5 px-1 text-xs text-gray-500" :class="item.message.author === 'client' ? '' : 'justify-end'">
              <span :class="item.message.author === 'owner' ? 'font-medium text-indigo-700' : ''">{{ messageAuthor(item.message.author) }}</span>
              <span class="text-gray-400">{{ formatTime(item.message.createdAt) }}</span>
            </div>
            <div class="whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed" :class="BUBBLE[item.message.author]">{{ item.message.body }}</div>
          </div>
        </div>
      </template>
    </div>

    <template #footer>
      <form class="flex items-end gap-2" @submit.prevent="send">
        <UTextarea
          v-model="text"
          :rows="1"
          autoresize
          :maxrows="5"
          maxlength="3000"
          class="flex-1"
          :placeholder="isBlocked ? 'Клиент остановил бота: сообщение может не дойти' : 'Ответить в личку'"
          @keydown="onKeydown"
        />
        <UButton type="submit" icon="i-heroicons-paper-airplane" :loading="sending" :disabled="!text.trim()" color="indigo">
          Отправить
        </UButton>
      </form>
    </template>
  </UCard>
</template>
