<script setup lang="ts">
import type { RemovalSummary } from "~/types/api";

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ kind: "seller" | "course"; name: string; summaryUrl: string; deleteUrl: string }>();
const emit = defineEmits<{ deleted: [] }>();

const api = useApi();
const toast = useToast();
const summary = ref<RemovalSummary | null>(null);
const failed = ref(false);
const deleting = ref(false);

const what = computed(() => (props.kind === "seller" ? "продавца" : "курс"));

async function loadSummary() {
  summary.value = null;
  failed.value = false;
  try {
    summary.value = await api.get<RemovalSummary>(props.summaryUrl, { silent: true });
  } catch {
    failed.value = true;
  }
}

watch(
  open,
  (value) => {
    if (value) void loadSummary();
  },
  { immediate: true },
);

const consequences = computed(() => {
  const value = summary.value;
  if (!value) return [];
  const lines: string[] = [];
  if (props.kind === "seller") {
    lines.push(value.courses ? `${countWord(value.courses, ["курс", "курса", "курсов"])} с частями, уроками и правилами` : "курсов у продавца нет");
  }
  lines.push(value.clients ? `${countWord(value.clients, ["клиент", "клиента", "клиентов"])}: записи, графики и переписка` : "клиентов с записями нет");
  if (value.paidPayments) lines.push(`${countWord(value.paidPayments, ["прошедший платёж", "прошедших платежа", "прошедших платежей"])} в истории кабинета`);
  if (value.scheduledPayments) lines.push(`${countWord(value.scheduledPayments, ["платёж", "платежа", "платежей"])} по графику не состо${value.scheduledPayments === 1 ? "ится" : "ятся"}`);
  return lines;
});

async function confirm() {
  if (!summary.value || summary.value.inFlight || deleting.value) return;
  deleting.value = true;
  try {
    await api.del(props.deleteUrl);
    open.value = false;
    toast.add({ title: props.kind === "seller" ? `Продавец «${props.name}» удалён` : `Курс «${props.name}» удалён`, color: "green", icon: "i-heroicons-check-circle" });
    emit("deleted");
  } catch {
    await loadSummary();
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <UModal v-model="open">
    <UCard>
      <template #header>
        <h3 class="text-base font-semibold">Удалить {{ what }} «{{ name }}»?</h3>
      </template>

      <div class="space-y-3 text-sm text-gray-700">
        <div v-if="!summary && !failed" class="space-y-2">
          <USkeleton class="h-4 w-2/3" />
          <USkeleton class="h-4 w-1/2" />
        </div>
        <p v-else-if="failed" class="text-gray-500">Не удалось посчитать, что удалится. Закройте окно и попробуйте ещё раз.</p>
        <template v-else-if="summary">
          <div>
            <p>Вместе с {{ kind === "seller" ? "ним" : "курсом" }} из кабинета удалятся:</p>
            <ul class="mt-1.5 list-disc space-y-1 pl-5">
              <li v-for="line in consequences" :key="line">{{ line }}</li>
            </ul>
          </div>
          <p class="text-gray-500">
            <template v-if="kind === 'seller'">Бот продавца отключится от кабинета.</template>
            <template v-else>Ссылка на бота для этого курса перестанет работать.</template>
            Платежи, возвраты и чеки в личном кабинете ЮKassa останутся.
          </p>
          <UAlert
            v-if="summary.inFlight"
            color="red"
            variant="subtle"
            icon="i-heroicons-exclamation-triangle"
            title="Есть платёж в обработке"
            description="Дождитесь ответа ЮKassa и удалите снова."
          />
          <p v-else class="font-medium text-gray-900">Отменить удаление нельзя.</p>
        </template>
      </div>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="gray" variant="ghost" @click="open = false">Отмена</UButton>
          <UButton color="red" icon="i-heroicons-trash" :loading="deleting" :disabled="!summary || Boolean(summary.inFlight)" @click="confirm">
            Удалить {{ what }}
          </UButton>
        </div>
      </template>
    </UCard>
  </UModal>
</template>
