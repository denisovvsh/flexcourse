<script setup lang="ts">
withDefaults(defineProps<{ to?: string }>(), { to: "/cabinet" });
</script>

<template>
  <NuxtLink :to="to" class="flex shrink-0 items-center gap-2 font-semibold tracking-tight text-gray-900">
    <img src="/favicon.svg" alt="" class="h-7 w-7">
    <span>Flexcourse</span>
  </NuxtLink>
</template>
