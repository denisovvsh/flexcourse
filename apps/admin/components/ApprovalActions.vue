<script setup lang="ts">
import type { ApprovalDecision, ApprovalKind } from "~/types/api";

const props = withDefaults(
  defineProps<{
    approval: { id: string; kind: ApprovalKind; amountKop: number | null };
    size?: "sm" | "md" | "lg" | "xl";
  }>(),
  { size: "md" },
);
const emit = defineEmits<{ decided: [decision: "approved" | "rejected"] }>();

const api = useApi();
const toast = useToast();
const busy = ref<null | "approve" | "reject">(null);
const finished = ref(false);

const approveLabel = computed(() => {
  if (props.approval.kind === "refund") return props.approval.amountKop ? `Вернуть ${formatRub(props.approval.amountKop)}` : "Вернуть";
  return "Разрешить";
});

async function decide(kind: "approve" | "reject") {
  if (busy.value || finished.value) return;
  busy.value = kind;
  try {
    const result = await api.post<ApprovalDecision>(`/api/approvals/${props.approval.id}/${kind}`, {}, { silent: true });
    finished.value = true;
    toast.add(
      kind === "approve"
        ? { title: props.approval.kind === "refund" ? "Возврат отправлен в ЮKassa" : "График разрешён", description: result.summary, color: "green", icon: "i-heroicons-check-circle" }
        : { title: "Заявка отклонена", color: "gray" },
    );
    emit("decided", kind === "approve" ? "approved" : "rejected");
  } catch (error) {
    if (isApiError(error) && error.code === "ALREADY_DECIDED") {
      finished.value = true;
      toast.add({ title: "Заявка уже решена", color: "gray" });
      emit("decided", kind === "approve" ? "approved" : "rejected");
      return;
    }
    toast.add({ title: isApiError(error) ? error.message : "Не получилось", color: "red", icon: "i-heroicons-exclamation-triangle" });
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <UButton
      :size="size"
      :color="approval.kind === 'refund' ? 'violet' : 'primary'"
      icon="i-heroicons-check"
      :loading="busy === 'approve'"
      :disabled="Boolean(busy) || finished"
      @click="decide('approve')"
    >
      {{ approveLabel }}
    </UButton>
    <UButton :size="size" color="gray" variant="soft" :loading="busy === 'reject'" :disabled="Boolean(busy) || finished" @click="decide('reject')">
      Отклонить
    </UButton>
  </div>
</template>
