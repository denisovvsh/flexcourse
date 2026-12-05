<script setup lang="ts">
import type { McpLogEntry } from "~/types/api";

defineProps<{ entry: Pick<McpLogEntry, "actor" | "phase" | "tool" | "status" | "summary" | "via" | "durationMs" | "createdAt"> }>();
</script>

<template>
  <div class="py-2">
    <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <span class="font-mono text-gray-400 tabular">{{ formatTime(entry.createdAt, undefined, true) }}</span>
      <UBadge :color="logActor(entry.actor).color" variant="soft" size="xs">{{ logActor(entry.actor).label }}</UBadge>
      <span class="text-gray-500">{{ logPhase(entry.phase) }}</span>
      <code class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-gray-800">{{ entry.tool }}</code>
      <UBadge :color="logStatusColor(entry.status)" variant="subtle" size="xs" class="font-mono">{{ entry.status }}</UBadge>
      <UBadge v-if="entry.via === 'fake'" color="gray" variant="outline" size="xs">fake</UBadge>
      <span v-if="entry.durationMs" class="text-gray-400">{{ formatDuration(entry.durationMs) }}</span>
    </div>
    <p class="mt-1 whitespace-pre-wrap break-words text-sm text-gray-800">{{ entry.summary }}</p>
  </div>
</template>
