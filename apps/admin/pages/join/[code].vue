<script setup lang="ts">
import type { Account } from "~/types/api";

definePageMeta({ layout: "blank" });
useHead({ title: "Приглашение — Flexcourse" });

const route = useRoute();
const api = useApi();
const session = useSession();
const code = computed(() => String(route.params.code ?? ""));

const invite = ref<{ name: string; expiresAt: string } | null>(null);
const gone = ref<string | null>(null);
const name = ref("");
const saving = ref(false);
const token = ref<string | null>(null);
const copied = ref(false);

onMounted(async () => {
  try {
    invite.value = await api.get<{ name: string; expiresAt: string }>(`/api/join/${code.value}`, { silent: true });
    name.value = invite.value.name;
  } catch (raw) {
    gone.value = isApiError(raw) ? raw.message : "Ссылка недоступна";
  }
});

async function create() {
  if (name.value.trim().length < 2 || saving.value) return;
  saving.value = true;
  try {
    const result = await api.post<{ account: Account; token: string }>(`/api/join/${code.value}`, { name: name.value.trim() });
    session.set(result.account);
    token.value = result.token;
  } catch (raw) {
    if (isApiError(raw) && raw.status === 410) gone.value = raw.message;
  } finally {
    saving.value = false;
  }
}

async function copy() {
  if (!token.value) return;
  await navigator.clipboard.writeText(token.value).catch(() => undefined);
  copied.value = true;
}
</script>

<template>
  <UCard class="w-full max-w-md shadow-sm">
    <div v-if="gone" class="space-y-3">
      <h1 class="text-xl font-semibold tracking-tight">Приглашение недоступно</h1>
      <p class="text-sm text-gray-600">{{ gone }}</p>
      <UButton to="/login" color="gray" variant="soft">Ко входу</UButton>
    </div>

    <div v-else-if="token" class="space-y-4">
      <h1 class="text-xl font-semibold tracking-tight">Кабинет создан</h1>
      <p class="text-sm text-gray-600">
        Это ваш токен входа. Сохраните его: по нему вы входите в кабинет, мы храним только его хэш и показать ещё раз не сможем.
      </p>
      <div class="flex items-center gap-2">
        <code class="flex-1 break-all rounded-lg bg-gray-100 px-3 py-2 font-mono text-sm text-gray-900">{{ token }}</code>
        <UButton color="gray" variant="soft" :icon="copied ? 'i-heroicons-check' : undefined" @click="copy">
          {{ copied ? "Скопировано" : "Скопировать" }}
        </UButton>
      </div>
      <UButton block size="lg" to="/cabinet">Перейти в кабинет</UButton>
    </div>

    <form v-else-if="invite" class="space-y-5" @submit.prevent="create">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Свой кабинет Flexcourse</h1>
        <p class="mt-1 text-sm text-gray-500">
          Вас пригласили подключить оплату курсов по графику через свой Telegram-бот и свой магазин ЮKassa. Разработка не нужна.
        </p>
      </div>
      <UFormGroup label="Как к вам обращаться" help="Имя или название бизнеса, его видите только вы">
        <UInput v-model="name" size="lg" maxlength="120" autofocus />
      </UFormGroup>
      <UButton type="submit" block size="lg" :loading="saving" :disabled="name.trim().length < 2">
        Создать кабинет
      </UButton>
    </form>

    <div v-else class="space-y-3">
      <USkeleton class="h-6 w-2/3" />
      <USkeleton class="h-20" />
    </div>
  </UCard>
</template>
