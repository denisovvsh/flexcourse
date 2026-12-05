<script setup lang="ts">
type Invite = { id: string; name: string; status: "active" | "used" | "expired"; createdAt: string; expiresAt: string; usedAt: string | null };

const open = defineModel<boolean>({ required: true });
const api = useApi();
const name = ref("");
const saving = ref(false);
const link = ref<string | null>(null);
const copied = ref(false);
const invites = ref<Invite[]>([]);

const STATUS: Record<Invite["status"], { label: string; color: "amber" | "green" | "gray" }> = {
  active: { label: "ждёт клиента", color: "amber" },
  used: { label: "кабинет создан", color: "green" },
  expired: { label: "истекла", color: "gray" },
};

async function loadInvites() {
  invites.value = await api.get<Invite[]>("/api/invites", { silent: true }).catch(() => []);
}

watch(open, (value) => {
  if (!value) return;
  name.value = "";
  link.value = null;
  copied.value = false;
  void loadInvites();
});

async function submit() {
  if (name.value.trim().length < 2 || saving.value) return;
  saving.value = true;
  try {
    const result = await api.post<{ link: string; expiresAt: string }>("/api/invites", { name: name.value.trim() });
    link.value = result.link;
    copied.value = false;
    await loadInvites();
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}

async function copy() {
  if (!link.value) return;
  await navigator.clipboard.writeText(link.value).catch(() => undefined);
  copied.value = true;
}
</script>

<template>
  <UModal v-model="open">
    <UCard>
      <template #header>
        <h3 class="text-base font-semibold">Пригласить клиента</h3>
        <p class="mt-1 text-sm text-gray-500">
          Клиент ЮKassa получит свой отдельный кабинет: свои продавцы, боты, магазин и курсы. Ваших данных он не увидит, вы — его.
        </p>
      </template>

      <form v-if="!link" class="space-y-4" @submit.prevent="submit">
        <UFormGroup label="Кого приглашаете" help="Имя или название бизнеса, например «Студия йоги «Лотос»»">
          <UInput v-model="name" autofocus maxlength="120" placeholder="Название клиента" />
        </UFormGroup>
        <div class="flex justify-end gap-2">
          <UButton color="gray" variant="ghost" @click="open = false">Отмена</UButton>
          <UButton type="submit" :loading="saving" :disabled="name.trim().length < 2">Создать ссылку</UButton>
        </div>
      </form>

      <div v-else class="space-y-3">
        <p class="text-sm text-gray-600">Отправьте ссылку клиенту. Она одноразовая и действует 7 дней. Токен входа клиент получит сам, вы его не узнаете.</p>
        <div class="flex items-center gap-2">
          <code class="flex-1 break-all rounded-lg bg-gray-100 px-3 py-2 font-mono text-xs text-gray-900">{{ link }}</code>
          <UButton color="gray" variant="soft" :icon="copied ? 'i-heroicons-check' : undefined" @click="copy">
            {{ copied ? "Скопировано" : "Скопировать" }}
          </UButton>
        </div>
        <div class="flex justify-end">
          <UButton color="gray" variant="ghost" @click="link = null">Ещё одно приглашение</UButton>
        </div>
      </div>

      <template v-if="invites.length" #footer>
        <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Приглашения</p>
        <ul class="max-h-48 space-y-1.5 overflow-y-auto">
          <li v-for="invite in invites" :key="invite.id" class="flex items-center justify-between gap-2 text-sm">
            <span class="truncate text-gray-700">{{ invite.name }}</span>
            <UBadge :color="STATUS[invite.status].color" variant="subtle" size="xs">{{ STATUS[invite.status].label }}</UBadge>
          </li>
        </ul>
      </template>
    </UCard>
  </UModal>
</template>
