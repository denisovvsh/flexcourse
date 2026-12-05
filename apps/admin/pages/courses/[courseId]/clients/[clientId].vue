<script setup lang="ts">
import type { ClientCard } from "~/types/api";

const route = useRoute();
const api = useApi();
const { courseId, course, refreshApprovals } = useCourse();

const clientId = computed(() => String(route.params.clientId));
const card = ref<ClientCard | null>(null);
const notFound = ref(false);

useHead({ title: computed(() => (card.value ? `${card.value.client.name || "Клиент"} — Flexcourse` : "Клиент — Flexcourse")) });

const poll = usePolling(async () => {
  try {
    card.value = await api.get<ClientCard>(`/api/clients/${clientId.value}`, { query: { courseId: courseId.value }, silent: true });
  } catch (error) {
    if (isApiError(error) && error.status === 404) {
      notFound.value = true;
      poll.stop();
    }
    throw error;
  }
}, 2000);

const enrollment = computed(() => card.value?.enrollment ?? null);
const status = computed(() => (enrollment.value ? enrollmentStatus(enrollment.value.status) : null));
const pendingApprovals = computed(() => (card.value?.approvals ?? []).filter((approval) => approval.status === "pending"));
const priceKop = computed(() => course.value?.priceKop ?? 0);

function onDecided() {
  poll.refresh();
  refreshApprovals();
}
</script>

<template>
  <div class="space-y-5">
    <NuxtLink :to="`/courses/${courseId}/clients`" class="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
      <UIcon name="i-heroicons-chevron-left-20-solid" class="h-4 w-4" />
      Клиенты
    </NuxtLink>

    <UCard v-if="notFound" class="text-center">
      <p class="text-sm text-gray-500">Клиент не найден.</p>
    </UCard>

    <template v-else-if="card">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-xl font-semibold tracking-tight">{{ card.client.name || "Клиент" }}</h2>
            <span v-if="card.client.username" class="text-sm text-gray-500">@{{ card.client.username }}</span>
            <UBadge v-if="status" :color="status.color" variant="subtle">{{ status.label }}</UBadge>
            <UBadge v-if="card.client.isBlocked" color="red" variant="outline" size="xs">остановил бота</UBadge>
            <UBadge v-if="enrollment?.accessPausedAt" color="orange" variant="outline" size="xs">чат курса закрыт</UBadge>
          </div>
          <p class="mt-1 text-sm text-gray-500">
            <template v-if="enrollment">
              Запись №{{ enrollment.number }} · {{ CHARGE_MODE[enrollment.chargeMode] ?? enrollment.chargeMode }}
              · телефон для чеков {{ card.client.hasPhone ? "есть" : "не указан" }}
            </template>
            <template v-else>Клиент ещё не записан на этот курс</template>
          </p>
        </div>
        <div v-if="enrollment" class="sm:text-right">
          <p class="text-sm text-gray-500">Оплачено</p>
          <p class="text-xl font-semibold tabular">
            {{ formatRub(enrollment.paidKop) }} <span class="text-base font-normal text-gray-400">из {{ formatRub(priceKop) }}</span>
          </p>
          <p v-if="enrollment.refundedKop" class="text-sm text-violet-600 tabular">возвращено {{ formatRub(enrollment.refundedKop) }}</p>
        </div>
      </div>

      <div class="grid gap-6 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
        <div class="min-w-0 space-y-4 lg:col-start-1">
          <ClientChat
            :client-id="card.client.id"
            :messages="card.messages"
            :handoff="card.client.handoff"
            :is-blocked="card.client.isBlocked"
            :bot-username="card.seller.botUsername"
            @changed="poll.refresh()"
          />

          <div v-for="approval in pendingApprovals" :key="approval.id" class="rounded-xl border p-4" :class="approval.kind === 'refund' ? 'border-violet-200 bg-violet-50' : 'border-amber-200 bg-amber-50'">
            <div class="flex items-center gap-2">
              <UBadge :color="approvalKind(approval.kind).color" variant="solid" size="xs">{{ approvalKind(approval.kind).label }}</UBadge>
              <span class="text-sm font-medium">ждёт вашего решения</span>
            </div>
            <p class="mt-2 whitespace-pre-wrap break-words text-sm text-gray-800">{{ approval.summary }}</p>
            <ApprovalActions class="mt-3" :approval="approval" size="xl" @decided="onDecided" />
          </div>
        </div>

        <div class="min-w-0 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-[calc(100vh-6.5rem)] lg:self-start">
          <ClientMcpLog :client-id="card.client.id" />
        </div>

        <div class="min-w-0 space-y-6 lg:col-start-1">
          <UCard>
            <template #header>
              <h2 class="font-semibold">Модель в этом диалоге</h2>
            </template>
            <dl class="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <dt class="text-xs text-gray-500">Токены на входе</dt>
                <dd class="mt-0.5 text-lg font-semibold tabular">{{ formatNumber(card.tokens.in) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-500">Токены на выходе</dt>
                <dd class="mt-0.5 text-lg font-semibold tabular">{{ formatNumber(card.tokens.out) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-500">Вызовов модели</dt>
                <dd class="mt-0.5 text-lg font-semibold tabular">{{ formatNumber(card.tokens.calls) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-500">Стоимость</dt>
                <dd class="mt-0.5 text-lg font-semibold tabular">{{ formatUsd(card.tokens.costUsd) }}</dd>
              </div>
            </dl>
          </UCard>

          <ClientPlanVersions :plans="card.plans" :schedule-items="card.scheduleItems" />

          <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
            <template #header>
              <h2 class="font-semibold">Платежи и возвраты</h2>
            </template>
            <p v-if="!card.payments.length && !card.refunds.length" class="px-5 py-6 text-sm text-gray-500">Платежей пока не было.</p>
            <ul v-else class="divide-y divide-gray-100">
              <li v-for="payment in card.payments" :key="payment.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm sm:px-5">
                <span class="w-28 shrink-0 text-gray-500 tabular">{{ formatDateTimeShort(payment.createdAt) }}</span>
                <span class="font-medium tabular">{{ formatRub(payment.amountKop) }}</span>
                <span class="text-gray-500">{{ paymentKind(payment.kind) }}</span>
                <UBadge :color="paymentStatus(payment.status).color" variant="subtle" size="xs">{{ paymentStatus(payment.status).label }}</UBadge>
                <code v-if="payment.ykId" class="ml-auto truncate font-mono text-xs text-gray-400">{{ payment.ykId }}</code>
              </li>
              <li v-for="refund in card.refunds" :key="refund.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 bg-violet-50/40 px-4 py-2.5 text-sm sm:px-5">
                <span class="w-28 shrink-0 text-gray-500 tabular">{{ formatDateTimeShort(refund.createdAt) }}</span>
                <span class="font-medium text-violet-700 tabular">−{{ formatRub(refund.amountKop) }}</span>
                <span class="text-gray-500">возврат</span>
                <UBadge :color="refundStatus(refund.status).color" variant="subtle" size="xs">{{ refundStatus(refund.status).label }}</UBadge>
                <code v-if="refund.ykId" class="ml-auto truncate font-mono text-xs text-gray-400">{{ refund.ykId }}</code>
              </li>
            </ul>
          </UCard>
        </div>
      </div>
    </template>

    <div v-else class="grid gap-6 lg:grid-cols-2">
      <USkeleton class="h-[30rem]" />
      <USkeleton class="h-[30rem]" />
    </div>
  </div>
</template>
