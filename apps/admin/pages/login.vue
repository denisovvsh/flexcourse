<script setup lang="ts">
import type { Account } from "~/types/api";

definePageMeta({ layout: "blank" });
useHead({ title: "Вход — Flexcourse" });

const route = useRoute();
const session = useSession();
const api = useApi();

const token = ref("");
const loading = ref(false);
const error = ref<string | null>(null);

async function submit() {
  if (!token.value.trim() || loading.value) return;
  loading.value = true;
  error.value = null;
  try {
    const account = await api.post<Account>("/api/auth/login", { token: token.value.trim() }, { silent: true });
    session.set(account);
    await useSellers().refresh().catch(() => undefined);
    await navigateTo(safeNext(route.query.next));
  } catch (raw) {
    error.value = isApiError(raw) ? raw.message : "Не удалось войти";
  } finally {
    loading.value = false;
  }
}

/** Вход по ссылке /login#token=…: часть после # не уходит на сервер и в логи, из адресной строки токен убирается сразу. */
onMounted(() => {
  const match = /^#token=([^&]+)/.exec(window.location.hash);
  if (!match) return;
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
  token.value = decodeURIComponent(match[1]!);
  void submit();
});
</script>

<template>
  <UCard class="w-full max-w-sm shadow-sm">
    <form class="space-y-5" @submit.prevent="submit">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Кабинет владельца</h1>
        <p class="mt-1 text-sm text-gray-500">Продавцы, курсы, график оплаты и журнал проверок.</p>
      </div>
      <UAlert
        v-if="session.unreachable.value && !error"
        color="amber"
        variant="subtle"
        icon="i-heroicons-exclamation-triangle"
        title="API пока не отвечает"
        description="Запустите сервер и попробуйте войти."
      />
      <UFormGroup label="Токен входа" :error="error ?? undefined">
        <UInput v-model="token" type="password" autocomplete="current-password" autofocus size="lg" placeholder="Вставьте токен" />
      </UFormGroup>
      <UButton type="submit" block size="lg" :loading="loading" :disabled="!token.trim()">
        Войти
      </UButton>
    </form>
  </UCard>
</template>
