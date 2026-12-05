<script setup lang="ts">
import type { McpCapabilities, Seller } from "~/types/api";

const props = defineProps<{ seller: Seller }>();

const ITEMS: { key: keyof Omit<McpCapabilities, "tools" | "checkedAt">; label: string }[] = [
  { key: "savePaymentMethod", label: "сохранение карты" },
  { key: "paymentMethodId", label: "списание по сохранённой карте" },
  { key: "receipt", label: "чек" },
  { key: "refund", label: "возврат" },
  { key: "receipts", label: "чеки" },
];

const capabilities = computed(() => props.seller.capabilities);
const showTools = ref(false);
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">Возможности магазина</h2>
        <UBadge :color="seller.chargeMode === 'auto' ? 'primary' : 'sky'" variant="subtle">
          {{ CHARGE_MODE[seller.chargeMode] ?? seller.chargeMode }}
        </UBadge>
      </div>
    </template>

    <div v-if="capabilities" class="space-y-4">
      <div class="grid gap-2.5 sm:grid-cols-2">
        <UCheckbox
          v-for="item in ITEMS"
          :key="item.key"
          :model-value="capabilities[item.key]"
          :label="item.label"
          disabled
          :ui="{ wrapper: 'items-center', base: 'disabled:opacity-100 disabled:cursor-default', label: 'text-sm text-gray-700', inner: 'ms-2.5' }"
        />
      </div>
      <p class="text-sm text-gray-500">
        <template v-if="seller.chargeMode === 'auto'">
          Магазин умеет списывать по сохранённой карте: платежи по графику проходят сами, клиент получает напоминание за сутки.
        </template>
        <template v-else>
          Списания по сохранённой карте нет: на каждый платёж бот присылает клиенту ссылку.
        </template>
      </p>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-xs text-gray-500">
        <span>Проверено {{ formatDateTime(capabilities.checkedAt) }}</span>
        <UButton v-if="capabilities.tools.length" color="gray" variant="link" size="xs" :padded="false" @click="showTools = !showTools">
          {{ showTools ? "Скрыть инструменты" : `Инструменты MCP: ${capabilities.tools.length}` }}
        </UButton>
      </div>
      <div v-if="showTools" class="flex flex-wrap gap-1.5">
        <code v-for="tool in capabilities.tools" :key="tool" class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-gray-700">{{ tool }}</code>
      </div>
    </div>
    <p v-else class="text-sm text-gray-500">
      Добавьте токен MCP и нажмите «Сохранить и проверить»: кабинет спросит у ЮKassa список инструментов и покажет, что умеет магазин.
    </p>
  </UCard>
</template>
