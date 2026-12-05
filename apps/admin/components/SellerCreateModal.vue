<script setup lang="ts">
const open = defineModel<boolean>({ required: true });
const { create } = useSellers();
const name = ref("");
const saving = ref(false);

const valid = computed(() => name.value.trim().length >= 2);

watch(open, (value) => {
  if (value) name.value = "";
});

async function submit() {
  if (!valid.value || saving.value) return;
  saving.value = true;
  try {
    const seller = await create(name.value.trim());
    open.value = false;
    await navigateTo(`/sellers/${seller.id}`);
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UModal v-model="open">
    <form @submit.prevent="submit">
      <UCard>
        <template #header>
          <h3 class="text-base font-semibold">Новый продавец</h3>
          <p class="mt-1 text-sm text-gray-500">
            У продавца будет свой бот в Telegram, свой тестовый магазин ЮKassa и свой ключ OpenRouter. Ключи добавите на следующем шаге.
          </p>
        </template>
        <UFormGroup label="Название" help="Например, «Школа программирования» или «Студия йоги»">
          <UInput v-model="name" autofocus placeholder="Название продавца" maxlength="120" />
        </UFormGroup>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton color="gray" variant="ghost" @click="open = false">Отмена</UButton>
            <UButton type="submit" :loading="saving" :disabled="!valid">Создать</UButton>
          </div>
        </template>
      </UCard>
    </form>
  </UModal>
</template>
