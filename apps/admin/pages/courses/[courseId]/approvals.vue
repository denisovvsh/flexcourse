<script setup lang="ts">
import type { Approval } from "~/types/api";

const { courseId, refreshApprovals } = useCourse();
const api = useApi();

const approvals = ref<Approval[] | null>(null);
const showDecided = ref(false);

const poll = usePolling(async () => {
  approvals.value = await api.get<Approval[]>(`/api/courses/${courseId.value}/approvals`, { query: { status: "all" }, silent: true });
}, 3000);

const pending = computed(() => (approvals.value ?? []).filter((approval) => approval.status === "pending"));
const decided = computed(() => (approvals.value ?? []).filter((approval) => approval.status !== "pending"));

function onDecided() {
  poll.refresh();
  refreshApprovals();
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h2 class="text-lg font-semibold">Ждут вашего решения</h2>
        <p class="text-sm text-gray-500">Деньги уходят только после вашей кнопки. Код ещё раз сверяет сумму с расчётом.</p>
      </div>
      <span v-if="poll.failing.value" class="text-sm text-amber-600">нет связи, повторяем…</span>
    </div>

    <div v-if="!approvals" class="space-y-4">
      <USkeleton v-for="index in 2" :key="index" class="h-40" />
    </div>

    <UCard v-else-if="!pending.length" class="text-center">
      <UIcon name="i-heroicons-check-badge" class="mx-auto h-10 w-10 text-green-500" />
      <p class="mt-2 font-medium">Решать нечего</p>
      <p class="text-sm text-gray-500">Здесь появятся возвраты и графики, которые выходят за правила курса.</p>
    </UCard>

    <div v-else class="space-y-4">
      <UCard v-for="approval in pending" :key="approval.id">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <UBadge :color="approvalKind(approval.kind).color" variant="subtle">{{ approvalKind(approval.kind).label }}</UBadge>
              <NuxtLink :to="`/courses/${courseId}/clients/${approval.clientId}`" class="font-medium text-gray-900 hover:text-primary-700">
                {{ approval.clientName || "Клиент" }}
              </NuxtLink>
              <span class="text-sm text-gray-400">№{{ approval.number }}</span>
            </div>
            <p class="mt-0.5 text-xs text-gray-500">{{ formatDateTime(approval.createdAt) }}</p>
          </div>
          <p v-if="approval.kind === 'refund' && approval.amountKop" class="text-2xl font-semibold text-violet-700 tabular">{{ formatRub(approval.amountKop) }}</p>
        </div>

        <p class="mt-3 whitespace-pre-wrap break-words text-sm text-gray-800">{{ approval.summary }}</p>

        <div v-if="approval.kind === 'plan'" class="mt-4 grid gap-4 md:grid-cols-2">
          <div class="rounded-lg border border-gray-200 p-3">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">было</p>
            <CoursePlanItemsTable v-if="approval.before" :items="approval.before.items" />
            <p v-else class="text-sm text-gray-500">Действующего графика нет</p>
          </div>
          <div class="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-700">стало</p>
            <CoursePlanItemsTable v-if="approval.after" :items="approval.after.items" :compare-to="approval.before?.items ?? null" />
            <ul v-if="approval.after?.violations.length" class="mt-3 space-y-1">
              <li v-for="(violation, index) in approval.after.violations" :key="index" class="flex items-start gap-1.5 text-sm" :class="violation.severity === 'hard' ? 'text-red-600' : 'text-amber-700'">
                <UIcon name="i-heroicons-exclamation-triangle" class="mt-0.5 h-4 w-4 shrink-0" />
                <span>{{ violation.message }}</span>
              </li>
            </ul>
          </div>
        </div>

        <template #footer>
          <ApprovalActions :approval="approval" size="lg" @decided="onDecided" />
        </template>
      </UCard>
    </div>

    <div v-if="decided.length">
      <UButton color="gray" variant="ghost" :trailing-icon="showDecided ? 'i-heroicons-chevron-up-20-solid' : 'i-heroicons-chevron-down-20-solid'" @click="showDecided = !showDecided">
        Решённые: {{ decided.length }}
      </UButton>
      <UCard v-if="showDecided" class="mt-2" :ui="{ body: { padding: 'p-0 sm:p-0' } }">
        <ul class="divide-y divide-gray-100">
          <li v-for="approval in decided" :key="approval.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm sm:px-5">
            <UBadge :color="approvalKind(approval.kind).color" variant="subtle" size="xs">{{ approvalKind(approval.kind).label }}</UBadge>
            <NuxtLink :to="`/courses/${courseId}/clients/${approval.clientId}`" class="font-medium hover:text-primary-700">{{ approval.clientName || "Клиент" }}</NuxtLink>
            <span class="min-w-0 flex-1 truncate text-gray-500">{{ approval.summary }}</span>
            <span v-if="approval.amountKop" class="tabular">{{ formatRub(approval.amountKop) }}</span>
            <UBadge :color="approvalStatus(approval.status).color" variant="subtle" size="xs">{{ approvalStatus(approval.status).label }}</UBadge>
          </li>
        </ul>
      </UCard>
    </div>
  </div>
</template>
