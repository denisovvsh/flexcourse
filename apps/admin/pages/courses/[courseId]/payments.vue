<script setup lang="ts">
import type { Payment, Receipt, Refund } from "~/types/api";
import type { BadgeColor } from "~/utils/labels";

type Kind = "payments" | "refunds" | "receipts";

interface Row {
  id: string;
  createdAt: string;
  client: string;
  number: number | null;
  amountKop: number | null;
  status: { label: string; color: BadgeColor };
  note: string;
  ykId: string | null;
}

const { courseId } = useCourse();
const api = useApi();

const TABS: { key: Kind; label: string }[] = [
  { key: "payments", label: "Платежи" },
  { key: "refunds", label: "Возвраты" },
  { key: "receipts", label: "Чеки" },
];

const kind = ref<Kind>("payments");
const payments = ref<Payment[] | null>(null);
const refunds = ref<Refund[] | null>(null);
const receipts = ref<Receipt[] | null>(null);

const poll = usePolling(async () => {
  const [paymentList, refundList, receiptList] = await Promise.all([
    api.get<Payment[]>(`/api/courses/${courseId.value}/payments`, { query: { type: "payments" }, silent: true }),
    api.get<Refund[]>(`/api/courses/${courseId.value}/payments`, { query: { type: "refunds" }, silent: true }),
    api.get<Receipt[]>(`/api/courses/${courseId.value}/payments`, { query: { type: "receipts" }, silent: true }),
  ]);
  payments.value = paymentList;
  refunds.value = refundList;
  receipts.value = receiptList;
}, 5000);

const loaded = computed(() => payments.value !== null);

const rows = computed<Row[]>(() => {
  if (kind.value === "payments") {
    return (payments.value ?? []).map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
      client: payment.clientName || "Клиент",
      number: payment.number ?? null,
      amountKop: payment.amountKop,
      status: paymentStatus(payment.status),
      note: paymentKind(payment.kind),
      ykId: payment.ykId,
    }));
  }
  if (kind.value === "refunds") {
    return (refunds.value ?? []).map((refund) => ({
      id: refund.id,
      createdAt: refund.createdAt,
      client: refund.clientName || "Клиент",
      number: refund.number ?? null,
      amountKop: refund.amountKop,
      status: refundStatus(refund.status),
      note: "возврат",
      ykId: refund.ykId,
    }));
  }
  const paymentById = new Map((payments.value ?? []).map((payment) => [payment.id, payment]));
  const refundById = new Map((refunds.value ?? []).map((refund) => [refund.id, refund]));
  return (receipts.value ?? []).map((receipt) => {
    const source = receipt.paymentId ? paymentById.get(receipt.paymentId) : receipt.refundId ? refundById.get(receipt.refundId) : undefined;
    return {
      id: receipt.id,
      createdAt: receipt.createdAt,
      client: source?.clientName || "—",
      number: source?.number ?? null,
      amountKop: source?.amountKop ?? null,
      status: receiptStatus(receipt.status),
      note: receiptType(receipt.type),
      ykId: receipt.ykReceiptId,
    };
  });
});

const totals = computed(() => {
  const succeeded = (payments.value ?? []).filter((payment) => payment.status === "succeeded").reduce((sum, payment) => sum + payment.amountKop, 0);
  const refunded = (refunds.value ?? []).filter((refund) => refund.status === "succeeded").reduce((sum, refund) => sum + refund.amountKop, 0);
  return { succeeded, refunded };
});

const columns = computed(() => [
  { key: "createdAt", label: "Дата" },
  { key: "client", label: "Клиент" },
  { key: "amount", label: "Сумма", class: "!text-right", rowClass: "text-right" },
  { key: "note", label: kind.value === "receipts" ? "Тип" : kind.value === "payments" ? "Как" : "" },
  { key: "status", label: "Статус" },
  { key: "ykId", label: kind.value === "receipts" ? "Чек в ЮKassa" : "ID в ЮKassa" },
]);

const counts = computed(() => ({ payments: payments.value?.length ?? 0, refunds: refunds.value?.length ?? 0, receipts: receipts.value?.length ?? 0 }));
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex rounded-lg bg-gray-100 p-1">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          class="rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
          :class="kind === tab.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'"
          @click="kind = tab.key"
        >
          {{ tab.label }}
          <span class="ml-1 text-xs text-gray-400 tabular">{{ counts[tab.key] }}</span>
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-4 text-sm">
        <span v-if="poll.failing.value" class="text-amber-600">нет связи, повторяем…</span>
        <span class="text-gray-500">Прошло <b class="text-gray-900 tabular">{{ formatRub(totals.succeeded) }}</b></span>
        <span class="text-gray-500">Возвращено <b class="text-violet-700 tabular">{{ formatRub(totals.refunded) }}</b></span>
      </div>
    </div>

    <UCard :ui="{ body: { padding: 'p-0 sm:p-0' } }">
      <UTable
        :rows="rows"
        :columns="columns"
        :loading="!loaded"
        :loading-state="{ icon: 'i-heroicons-arrow-path-20-solid', label: 'Загрузка…' }"
        :empty-state="{ icon: 'i-heroicons-banknotes', label: kind === 'payments' ? 'Платежей пока нет' : kind === 'refunds' ? 'Возвратов пока нет' : 'Чеков пока нет' }"
      >
        <template #createdAt-data="{ row }">
          <span class="text-gray-600 tabular">{{ formatDateTimeShort(row.createdAt) }}</span>
        </template>
        <template #client-data="{ row }">
          <span class="font-medium text-gray-900">{{ row.client }}</span>
          <span v-if="row.number" class="ml-1.5 text-xs text-gray-400">№{{ row.number }}</span>
        </template>
        <template #amount-data="{ row }">
          <span class="font-medium tabular" :class="kind === 'refunds' ? 'text-violet-700' : ''">{{ row.amountKop !== null ? formatRub(row.amountKop) : "—" }}</span>
        </template>
        <template #note-data="{ row }">
          <span class="text-gray-500">{{ row.note }}</span>
        </template>
        <template #status-data="{ row }">
          <UBadge :color="row.status.color" variant="subtle" size="xs">{{ row.status.label }}</UBadge>
        </template>
        <template #ykId-data="{ row }">
          <code v-if="row.ykId" class="font-mono text-xs text-gray-500">{{ row.ykId }}</code>
          <span v-else class="text-gray-300">—</span>
        </template>
      </UTable>
    </UCard>
  </div>
</template>
