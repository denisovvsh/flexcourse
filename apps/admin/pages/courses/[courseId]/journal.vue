<script setup lang="ts">
import type { LlmCall, McpLogEntry } from "~/types/api";

const MAX_ROWS = 400;

const { courseId } = useCourse();
const api = useApi();

const mcp = shallowRef<McpLogEntry[] | null>(null);
const llm = shallowRef<LlmCall[] | null>(null);
const view = ref<"mcp" | "llm">("mcp");

function merge<T extends { id: number }>(current: T[] | null, fresh: T[]): T[] {
  if (!fresh.length) return current ?? [];
  const known = new Set((current ?? []).map((row) => row.id));
  const next = [...fresh.filter((row) => !known.has(row.id)), ...(current ?? [])].sort((a, b) => b.id - a.id);
  return next.slice(0, MAX_ROWS);
}

const poll = usePolling(async () => {
  const [mcpFresh, llmFresh] = await Promise.all([
    api.get<McpLogEntry[]>(`/api/courses/${courseId.value}/logs`, { query: { kind: "mcp", after: mcp.value?.[0]?.id ?? 0 }, silent: true }),
    api.get<LlmCall[]>(`/api/courses/${courseId.value}/logs`, { query: { kind: "llm", after: llm.value?.[0]?.id ?? 0 }, silent: true }),
  ]);
  mcp.value = merge(mcp.value, mcpFresh);
  llm.value = merge(llm.value, llmFresh);
}, 2000);

const llmTotals = computed(() => {
  const rows = llm.value ?? [];
  return {
    tokensIn: rows.reduce((sum, row) => sum + row.tokensIn, 0),
    tokensOut: rows.reduce((sum, row) => sum + row.tokensOut, 0),
    cost: rows.reduce((sum, row) => sum + (Number(row.costUsd) || 0), 0),
  };
});

const PURPOSES: Record<string, string> = {
  onboarding_compile: "разбор фразы курса",
  client_dialog: "диалог с клиентом",
};
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex rounded-lg bg-gray-100 p-1 xl:hidden">
        <button
          v-for="tab in ([{ key: 'mcp', label: 'MCP' }, { key: 'llm', label: 'Модель' }] as const)"
          :key="tab.key"
          type="button"
          class="rounded-md px-3 py-1.5 text-sm font-medium"
          :class="view === tab.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'"
          @click="view = tab.key"
        >
          {{ tab.label }}
        </button>
      </div>
      <p class="text-sm text-gray-500">Последние записи курса, новые сверху. Обновляется каждые 2 секунды.</p>
      <span v-if="poll.failing.value" class="text-sm text-amber-600">нет связи, повторяем…</span>
    </div>

    <div class="grid items-start gap-6 xl:grid-cols-2">
      <UCard :class="view === 'mcp' ? '' : 'hidden xl:block'" :ui="{ body: { padding: 'p-0 sm:p-0' } }">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold">Журнал MCP</h2>
            <UBadge color="gray" variant="soft" size="xs">{{ mcp?.length ?? 0 }}</UBadge>
          </div>
        </template>
        <div class="max-h-[70vh] overflow-y-auto px-4">
          <div v-if="!mcp" class="space-y-3 py-4">
            <USkeleton v-for="index in 4" :key="index" class="h-12" />
          </div>
          <p v-else-if="!mcp.length" class="py-12 text-center text-sm text-gray-400">Записей пока нет</p>
          <div v-else class="divide-y divide-gray-100">
            <div v-for="entry in mcp" :key="entry.id">
              <McpLogRow :entry="entry" />
            </div>
          </div>
        </div>
      </UCard>

      <UCard :class="view === 'llm' ? '' : 'hidden xl:block'" :ui="{ body: { padding: 'p-0 sm:p-0' } }">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-semibold">Вызовы модели</h2>
            <span class="text-xs text-gray-500 tabular">
              вход {{ formatNumber(llmTotals.tokensIn) }} · выход {{ formatNumber(llmTotals.tokensOut) }} · {{ formatUsd(llmTotals.cost) }}
            </span>
          </div>
        </template>
        <div class="max-h-[70vh] overflow-y-auto px-4">
          <div v-if="!llm" class="space-y-3 py-4">
            <USkeleton v-for="index in 4" :key="index" class="h-12" />
          </div>
          <p v-else-if="!llm.length" class="py-12 text-center text-sm text-gray-400">Вызовов пока нет</p>
          <ul v-else class="divide-y divide-gray-100">
            <li v-for="call in llm" :key="call.id" class="py-2.5">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span class="font-mono text-gray-400 tabular">{{ formatDateTimeShort(call.createdAt) }}</span>
                <UBadge :color="call.ok ? 'green' : 'red'" variant="subtle" size="xs">{{ call.ok ? "ok" : "ошибка" }}</UBadge>
                <code class="font-mono text-[11px] text-gray-700">{{ call.model }}</code>
                <span class="text-gray-500">{{ PURPOSES[call.purpose] ?? call.purpose }}</span>
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span class="tabular"><span class="text-gray-500">вход</span> {{ formatNumber(call.tokensIn) }}</span>
                <span class="tabular"><span class="text-gray-500">выход</span> {{ formatNumber(call.tokensOut) }}</span>
                <span class="tabular">{{ formatUsd(call.costUsd) }}</span>
                <span class="text-gray-500 tabular">{{ formatDuration(call.durationMs) }}</span>
              </div>
              <div v-if="call.toolsCalled.length" class="mt-1.5 flex flex-wrap gap-1">
                <code v-for="(tool, index) in call.toolsCalled" :key="index" class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-gray-700">{{ tool }}</code>
              </div>
              <p v-if="call.error" class="mt-1 break-words text-xs text-red-600">{{ call.error }}</p>
            </li>
          </ul>
        </div>
      </UCard>
    </div>
  </div>
</template>
