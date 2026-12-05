<script setup lang="ts">
import type { Seller } from "~/types/api";

const props = defineProps<{ seller: Seller }>();
const emit = defineEmits<{ updated: [seller: Seller] }>();

const api = useApi();
const toast = useToast();
const name = ref("");
const tone = ref("");
const taxSystemCode = ref(1);
const saving = ref(false);

function reset() {
  name.value = props.seller.name;
  tone.value = props.seller.tone;
  taxSystemCode.value = props.seller.taxSystemCode;
}

watch(() => props.seller.id, reset, { immediate: true });

const dirty = computed(
  () => name.value.trim() !== props.seller.name || tone.value !== props.seller.tone || taxSystemCode.value !== props.seller.taxSystemCode,
);
const valid = computed(() => name.value.trim().length >= 2);

async function save() {
  if (!dirty.value || !valid.value || saving.value) return;
  saving.value = true;
  try {
    const seller = await api.patch<Seller>(`/api/sellers/${props.seller.id}`, {
      name: name.value.trim(),
      tone: tone.value,
      taxSystemCode: taxSystemCode.value,
    });
    emit("updated", seller);
    toast.add({ title: "Профиль продавца сохранён", color: "green", icon: "i-heroicons-check-circle" });
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="font-semibold">Профиль</h2>
    </template>
    <form class="space-y-4" @submit.prevent="save">
      <div class="grid gap-4 sm:grid-cols-[1fr_14rem]">
        <UFormGroup label="Название" :error="valid ? undefined : 'Минимум два символа'">
          <UInput v-model="name" maxlength="120" />
        </UFormGroup>
        <UFormGroup label="Налогообложение" help="Для чеков">
          <USelect v-model.number="taxSystemCode" :options="TAX_SYSTEMS" value-attribute="value" option-attribute="label" />
        </UFormGroup>
      </div>
      <UFormGroup label="Тон бота" help="Как бот обращается к клиентам: на «вы» или на «ты», коротко или подробно">
        <UTextarea v-model="tone" :rows="3" autoresize maxlength="1000" placeholder="Например: дружелюбно, на «вы», без лишних слов" />
      </UFormGroup>
      <div class="flex justify-end">
        <UButton type="submit" :loading="saving" :disabled="!dirty || !valid">Сохранить</UButton>
      </div>
    </form>
  </UCard>
</template>
