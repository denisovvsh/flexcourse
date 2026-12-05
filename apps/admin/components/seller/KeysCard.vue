<script setup lang="ts">
import type { CheckResult, KeyStatus, SecretKind, Seller, SellerChecksResponse } from "~/types/api";

const props = defineProps<{ seller: Seller }>();
const emit = defineEmits<{ updated: [seller: Seller] }>();

const api = useApi();
const toast = useToast();

interface KeyField {
  kind: SecretKind;
  field: "botToken" | "mcpToken" | "openRouterKey";
  status: "botStatus" | "mcpStatus" | "llmStatus";
  label: string;
  help: string;
}

const FIELDS: KeyField[] = [
  { kind: "bot", field: "botToken", status: "botStatus", label: "Токен бота Telegram", help: "Выдаёт @BotFather, вида 123456:ABC…" },
  { kind: "mcp", field: "mcpToken", status: "mcpStatus", label: "Токен MCP ЮKassa", help: "Токен тестового магазина для MCP-сервера ЮKassa" },
  { kind: "llm", field: "openRouterKey", status: "llmStatus", label: "Ключ OpenRouter", help: "Ключ, с которого бот обращается к модели Gemma" },
];

const values = reactive<Record<KeyField["field"], string>>({ botToken: "", mcpToken: "", openRouterKey: "" });
const checks = ref<Partial<Record<SecretKind, CheckResult>>>({});
const saving = ref(false);
const checking = ref(false);

watch(
  () => props.seller.id,
  () => {
    values.botToken = "";
    values.mcpToken = "";
    values.openRouterKey = "";
    checks.value = {};
  },
);

const hasInput = computed(() => FIELDS.some((item) => values[item.field].trim()));
const busy = computed(() => saving.value || checking.value);

function statusOf(item: KeyField): KeyStatus {
  return props.seller[item.status];
}

async function saveAndCheck() {
  if (!hasInput.value || busy.value) return;
  saving.value = true;
  try {
    const body: Record<string, string> = {};
    for (const item of FIELDS) {
      const value = values[item.field].trim();
      if (value) body[item.field] = value;
    }
    const result = await api.put<SellerChecksResponse>(`/api/sellers/${props.seller.id}/secrets`, body);
    checks.value = result.checks;
    for (const item of FIELDS) values[item.field] = "";
    emit("updated", result.seller);
    const failed = Object.values(result.checks).some((check) => check && !check.ok);
    toast.add(
      failed
        ? { title: "Ключи сохранены, но не все проверки прошли", color: "amber", icon: "i-heroicons-exclamation-triangle" }
        : { title: "Ключи сохранены и проверены", color: "green", icon: "i-heroicons-check-circle" },
    );
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}

async function checkAll() {
  if (busy.value) return;
  checking.value = true;
  try {
    const result = await api.post<SellerChecksResponse>(`/api/sellers/${props.seller.id}/check`);
    checks.value = result.checks;
    emit("updated", result.seller);
  } catch {
    return;
  } finally {
    checking.value = false;
  }
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="font-semibold">Ключи продавца</h2>
          <p class="mt-0.5 text-sm text-gray-500">Хранятся зашифрованными, в кабинете видны только последние символы.</p>
        </div>
        <a
          v-if="seller.botUsername"
          :href="`https://t.me/${seller.botUsername}`"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:text-primary-700"
        >
          @{{ seller.botUsername }}
          <UIcon name="i-heroicons-arrow-top-right-on-square" class="h-4 w-4" />
        </a>
      </div>
    </template>

    <form class="space-y-5" autocomplete="off" @submit.prevent="saveAndCheck">
      <div v-for="item in FIELDS" :key="item.kind">
        <div class="mb-1 flex items-center justify-between gap-2">
          <label :for="`key-${item.kind}`" class="text-sm font-medium text-gray-700">{{ item.label }}</label>
          <UBadge :color="keyStatus(statusOf(item)).color" variant="subtle" size="xs">
            {{ keyStatus(statusOf(item)).label }}
          </UBadge>
        </div>
        <UInput
          :id="`key-${item.kind}`"
          v-model="values[item.field]"
          type="password"
          autocomplete="new-password"
          :placeholder="seller[item.field] ? `${seller[item.field]} — введите новый, чтобы заменить` : 'не задан'"
          :ui="{ base: 'font-mono' }"
        />
        <p v-if="checks[item.kind]" class="mt-1.5 flex items-start gap-1.5 text-sm" :class="checks[item.kind]!.ok ? 'text-green-700' : 'text-red-600'">
          <UIcon :name="checks[item.kind]!.ok ? 'i-heroicons-check-circle' : 'i-heroicons-x-circle'" class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="break-words">{{ checks[item.kind]!.detail }}</span>
        </p>
        <p v-else class="mt-1 text-xs text-gray-500">{{ item.help }}</p>
      </div>

      <div class="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4">
        <UButton color="gray" variant="soft" icon="i-heroicons-arrow-path" :loading="checking" :disabled="saving" @click="checkAll">
          Проверить
        </UButton>
        <UButton type="submit" :loading="saving" :disabled="!hasInput || checking">
          Сохранить и проверить
        </UButton>
      </div>
    </form>
  </UCard>
</template>
