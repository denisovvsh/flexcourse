<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    label: string;
    value: string;
    hint?: string;
    icon: string;
    tone?: "green" | "amber" | "violet" | "orange" | "gray";
    to?: string;
  }>(),
  { hint: undefined, tone: "gray", to: undefined },
);

const TONES = {
  green: { icon: "bg-green-50 text-green-600", value: "text-green-700" },
  amber: { icon: "bg-amber-50 text-amber-600", value: "text-amber-700" },
  violet: { icon: "bg-violet-50 text-violet-600", value: "text-violet-700" },
  orange: { icon: "bg-orange-50 text-orange-600", value: "text-orange-700" },
  gray: { icon: "bg-gray-100 text-gray-600", value: "text-gray-900" },
} as const;

const tone = computed(() => TONES[props.tone]);
const NuxtLink = resolveComponent("NuxtLink");
</script>

<template>
  <component :is="to ? NuxtLink : 'div'" :to="to" class="block rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-200 transition-shadow sm:p-5" :class="to ? 'hover:shadow-md' : ''">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-sm font-medium text-gray-500">{{ label }}</p>
        <p class="mt-1.5 text-2xl font-semibold tracking-tight tabular" :class="tone.value">{{ value }}</p>
        <p v-if="hint" class="mt-1 text-xs text-gray-500">{{ hint }}</p>
      </div>
      <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" :class="tone.icon">
        <UIcon :name="icon" class="h-5 w-5" />
      </span>
    </div>
  </component>
</template>
