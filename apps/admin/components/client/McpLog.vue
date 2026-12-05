<script setup lang="ts">
import type { McpLogEntry } from "~/types/api";

const props = defineProps<{ clientId: string }>();

const MAX_ENTRIES = 1500;

const api = useApi();
const entries = shallowRef<McpLogEntry[]>([]);
const lastId = ref(0);
const loaded = ref(false);
const scroller = ref<HTMLElement | null>(null);

const poll = usePolling(async () => {
  const fresh = await api.get<McpLogEntry[]>(`/api/clients/${props.clientId}/log`, { query: { after: lastId.value }, silent: true });
  loaded.value = true;
  if (!fresh.length) return;
  const stick = nearBottom();
  const known = new Set(entries.value.map((entry) => entry.id));
  const added = fresh.filter((entry) => !known.has(entry.id));
  if (!added.length) return;
  const next = [...entries.value, ...added].sort((a, b) => a.id - b.id);
  entries.value = next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
  lastId.value = Math.max(lastId.value, ...added.map((entry) => entry.id));
  await nextTick();
  if (stick) scrollToBottom();
}, 1000);

const groups = computed(() => {
  const order: string[] = [];
  const byStep = new Map<string, McpLogEntry[]>();
  for (const entry of entries.value) {
    const list = byStep.get(entry.stepId);
    if (list) list.push(entry);
    else {
      byStep.set(entry.stepId, [entry]);
      order.push(entry.stepId);
    }
  }
  return order.map((stepId) => {
    const list = byStep.get(stepId)!;
    return { stepId, refStepId: list.find((entry) => entry.refStepId)?.refStepId ?? null, entries: list, last: list[list.length - 1]! };
  });
});

function nearBottom(): boolean {
  const box = scroller.value;
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 160;
}

function scrollToBottom() {
  const box = scroller.value;
  if (box) box.scrollTop = box.scrollHeight;
}

function groupTone(status: string): string {
  const color = logStatusColor(status);
  if (color === "red") return "border-l-red-400";
  if (color === "amber") return "border-l-amber-400";
  if (color === "green") return "border-l-green-400";
  return "border-l-gray-300";
}
</script>

<template>
  <UCard class="flex h-full flex-col" :ui="{ body: { base: 'flex-1 min-h-0', padding: 'p-0 sm:p-0' } }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="relative flex h-2.5 w-2.5">
            <span v-if="!poll.failing.value" class="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" />
            <span class="relative inline-flex h-2.5 w-2.5 rounded-full" :class="poll.failing.value ? 'bg-amber-400' : 'bg-green-500'" />
          </span>
          <h2 class="font-semibold">Журнал MCP</h2>
          <UBadge color="gray" variant="soft" size="xs">{{ entries.length }}</UBadge>
        </div>
        <span class="text-xs text-gray-500">{{ poll.failing.value ? "нет связи, повторяем…" : "обновляется каждую секунду" }}</span>
      </div>
      <p class="mt-1 text-xs text-gray-500">Модель просит, код проверяет по правилам, ЮKassa отвечает. Токены и полные ответы не показываем.</p>
    </template>

    <div ref="scroller" class="h-[60vh] overflow-y-auto px-4 py-3 lg:h-full">
      <div v-if="!loaded" class="space-y-3">
        <USkeleton v-for="index in 4" :key="index" class="h-14" />
      </div>
      <p v-else-if="!groups.length" class="py-16 text-center text-sm text-gray-400">
        Обращений к деньгам по этому клиенту пока не было
      </p>
      <div v-else class="space-y-3">
        <section v-for="group in groups" :key="group.stepId" class="rounded-lg border border-l-4 border-gray-200 bg-white px-3" :class="groupTone(group.last.status)">
          <div class="flex flex-wrap items-center gap-x-2 border-b border-gray-100 py-1.5 text-[11px] text-gray-400">
            <span>шаг <code class="font-mono">{{ shortId(group.stepId) }}</code></span>
            <span v-if="group.refStepId">· основание: шаг <code class="font-mono">{{ shortId(group.refStepId) }}</code></span>
          </div>
          <div class="divide-y divide-gray-100">
            <McpLogRow v-for="entry in group.entries" :key="entry.id" :entry="entry" />
          </div>
        </section>
      </div>
    </div>
  </UCard>
</template>
