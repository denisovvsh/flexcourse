<script setup lang="ts">
import type { NuxtError } from "#app";

const props = defineProps<{ error: NuxtError }>();

const notFound = computed(() => props.error.statusCode === 404);

function home() {
  void clearError({ redirect: "/" });
}
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
    <AppLogo />
    <h1 class="text-2xl font-semibold tracking-tight">{{ notFound ? "Страница не найдена" : "Что-то пошло не так" }}</h1>
    <p class="max-w-md text-sm text-gray-500">
      {{ notFound ? "Такого адреса в кабинете нет." : "Обновите страницу. Если ошибка повторится, проверьте, что API запущен." }}
    </p>
    <UButton color="gray" @click="home">На главную</UButton>
  </div>
</template>
