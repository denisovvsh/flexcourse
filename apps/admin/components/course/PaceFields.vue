<script setup lang="ts">
import type { PacePolicy } from "~/types/api";

const pace = defineModel<PacePolicy>({ required: true });

interface NumberField {
  id?: string;
  label: string;
  get: (value: PacePolicy) => number;
  set: (value: PacePolicy, next: number) => void;
}

const GROUPS: { title: string; retry?: boolean; fields: NumberField[] }[] = [
  {
    title: "Ритм и срок",
    fields: [
      { label: "Минимум дней между платежами", get: (p) => p.min_gap_days, set: (p, v) => (p.min_gap_days = v) },
      { id: "max_gap", label: "Максимум дней между платежами", get: (p) => p.max_gap_days, set: (p, v) => (p.max_gap_days = v) },
      { label: "Весь график, дней", get: (p) => p.max_total_span_days, set: (p, v) => (p.max_total_span_days = v) },
      { label: "Первый платёж не позже, дней", get: (p) => p.first_payment_max_delay_days, set: (p, v) => (p.first_payment_max_delay_days = v) },
    ],
  },
  {
    title: "Пауза",
    fields: [
      { label: "Первая пауза до, дней", get: (p) => p.pause.max_pause_days, set: (p, v) => (p.pause.max_pause_days = v) },
      { label: "Пауз за обучение", get: (p) => p.pause.max_pauses_per_enrollment, set: (p, v) => (p.pause.max_pauses_per_enrollment = v) },
      { label: "Вторая пауза до, дней", get: (p) => p.pause.second_pause_max_days, set: (p, v) => (p.pause.second_pause_max_days = v) },
    ],
  },
  {
    title: "Если платёж не прошёл",
    retry: true,
    fields: [
      { label: "Дней на решение", get: (p) => p.rescue.rescue_days, set: (p, v) => (p.rescue.rescue_days = v) },
      { label: "Предупреждений до паузы доступа", get: (p) => p.rescue.warnings_before_pause, set: (p, v) => (p.rescue.warnings_before_pause = v) },
    ],
  },
];

const OWNER_FIELDS: NumberField[] = [
  { label: "Пауза до, дней", get: (p) => p.owner_limits?.max_pause_days ?? 0, set: (p, v) => ownerLimits(p) && (p.owner_limits!.max_pause_days = v) },
  { label: "Весь график до, дней", get: (p) => p.owner_limits?.max_total_span_days ?? 0, set: (p, v) => ownerLimits(p) && (p.owner_limits!.max_total_span_days = v) },
  { label: "Пауз до", get: (p) => p.owner_limits?.max_pauses ?? 0, set: (p, v) => ownerLimits(p) && (p.owner_limits!.max_pauses = v) },
];

function ownerLimits(value: PacePolicy): boolean {
  value.owner_limits ??= { max_pause_days: value.pause.max_pause_days * 2, max_total_span_days: Math.round(value.max_total_span_days * 1.5), max_pauses: value.pause.max_pauses_per_enrollment + 1 };
  return true;
}

function update(field: NumberField, raw: string | number) {
  const parsed = Math.max(0, Math.trunc(Number(raw)));
  field.set(pace.value, Number.isFinite(parsed) ? parsed : 0);
}

const retryText = ref("");

watch(
  () => pace.value.rescue.retry_hours,
  (hours) => {
    const current = parseRetry(retryText.value);
    if (current.join(",") !== hours.join(",")) retryText.value = hours.join(", ");
  },
  { immediate: true },
);

function parseRetry(text: string): number[] {
  return text
    .split(/[,;\s]+/)
    .map((part) => Math.trunc(Number(part)))
    .filter((value) => Number.isFinite(value) && value >= 1 && value <= 720)
    .slice(0, 6);
}

function updateRetry(text: string) {
  retryText.value = text;
  pace.value.rescue.retry_hours = parseRetry(text);
}

const gapError = computed(() => (pace.value.min_gap_days > pace.value.max_gap_days ? "Минимум больше максимума" : undefined));
</script>

<template>
  <div class="space-y-6">
    <section v-for="group in GROUPS" :key="group.title">
      <h4 class="mb-3 text-sm font-semibold text-gray-900">{{ group.title }}</h4>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormGroup v-for="field in group.fields" :key="field.label" :label="field.label" :error="field.id === 'max_gap' ? gapError : undefined">
          <UInput type="number" min="0" step="1" :model-value="field.get(pace)" @update:model-value="update(field, $event)" />
        </UFormGroup>
        <UFormGroup v-if="group.retry" label="Повтор списания через, часов" help="Через запятую, например 24, 72">
          <UInput :model-value="retryText" @update:model-value="updateRetry(String($event))" />
        </UFormGroup>
      </div>
    </section>

    <section>
      <h4 class="mb-3 text-sm font-semibold text-gray-900">Объединение частей</h4>
      <div class="grid items-end gap-3 sm:grid-cols-2">
        <div class="flex items-center gap-3 py-2">
          <UToggle v-model="pace.allow_merge_modules" />
          <span class="text-sm text-gray-700">Можно оплатить несколько частей одним платежом</span>
        </div>
        <UFormGroup label="Частей в одном платеже, максимум">
          <UInput
            type="number"
            min="1"
            step="1"
            :disabled="!pace.allow_merge_modules"
            :model-value="pace.max_modules_per_payment"
            @update:model-value="pace.max_modules_per_payment = Math.max(1, Math.trunc(Number($event)) || 1)"
          />
        </UFormGroup>
      </div>
    </section>

    <section>
      <h4 class="text-sm font-semibold text-gray-900">С вашим одобрением</h4>
      <p class="mb-3 mt-0.5 text-xs text-gray-500">Вне правил, но в этих пределах график уходит вам на одобрение. Дальше код отказывает сам.</p>
      <div class="grid gap-3 sm:grid-cols-3">
        <UFormGroup v-for="field in OWNER_FIELDS" :key="field.label" :label="field.label">
          <UInput type="number" min="0" step="1" :model-value="field.get(pace)" @update:model-value="update(field, $event)" />
        </UFormGroup>
      </div>
    </section>
  </div>
</template>
