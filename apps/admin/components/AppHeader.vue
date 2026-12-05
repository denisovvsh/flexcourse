<script setup lang="ts">
const session = useSession();
const inviteOpen = ref(false);
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-gray-200 bg-white/90 backdrop-blur">
    <div class="flex h-14 items-center gap-3 px-4 sm:px-6">
      <AppLogo />
      <TestDataBadge />
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <UButton color="gray" variant="ghost" size="sm" icon="i-heroicons-plus" @click="inviteOpen = true">
          <span class="hidden sm:inline">Пригласить клиента</span>
        </UButton>
        <UButton to="/metrics" color="gray" variant="ghost" size="sm">Метрики</UButton>
        <span v-if="session.account.value" class="hidden truncate text-sm text-gray-500 md:inline">
          {{ session.account.value.name }}
        </span>
        <UButton color="gray" variant="ghost" size="sm" icon="i-heroicons-arrow-right-on-rectangle" aria-label="Выйти" @click="session.logout()">
          <span class="hidden sm:inline">Выйти</span>
        </UButton>
      </div>
    </div>
    <InviteClientModal v-model="inviteOpen" />
  </header>
</template>
