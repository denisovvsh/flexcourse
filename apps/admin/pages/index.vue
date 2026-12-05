<script setup lang="ts">
useHead({ title: "Flexcourse — кабинет" });

const { refresh } = useSellers();
const state = ref<"loading" | "empty" | "failed">("loading");
const addOpen = ref(false);

async function load() {
  state.value = "loading";
  try {
    const sellers = await refresh();
    if (sellers.length) {
      await navigateTo(`/sellers/${sellers[0]!.id}`, { replace: true });
      return;
    }
    state.value = "empty";
  } catch {
    state.value = "failed";
  }
}

onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-xl py-16">
    <div v-if="state === 'loading'" class="space-y-3">
      <USkeleton class="h-8 w-1/2" />
      <USkeleton class="h-24 w-full" />
    </div>
    <UCard v-else-if="state === 'empty'" class="text-center">
      <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-50">
        <UIcon name="i-heroicons-building-storefront" class="h-6 w-6 text-primary-600" />
      </div>
      <h1 class="mt-4 text-lg font-semibold">Добавьте первого продавца</h1>
      <p class="mt-1 text-sm text-gray-500">
        Продавец — это школа или преподаватель: свой бот, свой магазин ЮKassa, свои курсы.
      </p>
      <UButton class="mt-5" icon="i-heroicons-plus" @click="addOpen = true">Добавить продавца</UButton>
      <SellerCreateModal v-model="addOpen" />
    </UCard>
    <UCard v-else class="text-center">
      <h1 class="text-lg font-semibold">Не удалось загрузить продавцов</h1>
      <p class="mt-1 text-sm text-gray-500">Проверьте, что API запущен, и повторите.</p>
      <UButton class="mt-5" color="gray" icon="i-heroicons-arrow-path" @click="load">Повторить</UButton>
    </UCard>
  </div>
</template>
