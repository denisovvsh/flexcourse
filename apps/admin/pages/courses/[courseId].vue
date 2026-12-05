<script setup lang="ts">
import type { Approval, CourseDetails } from "~/types/api";

const route = useRoute();
const api = useApi();
const activeSeller = useActiveSeller();

const courseId = computed(() => String(route.params.courseId));
const course = ref<CourseDetails | null>(null);
const pendingApprovals = ref(0);
const notFound = ref(false);
const loadFailed = ref(false);
const deleteOpen = ref(false);

async function onDeleted() {
  const sellerId = course.value?.sellerId;
  if (!sellerId) return navigateTo("/cabinet", { replace: true });
  await Promise.all([useSellerCourses().load(sellerId, { silent: true }), useSellers().refresh()]).catch(() => undefined);
  await navigateTo(`/sellers/${sellerId}`, { replace: true });
}

useHead({ title: computed(() => (course.value ? `${course.value.title} — Flexcourse` : "Курс — Flexcourse")) });

async function refresh() {
  try {
    course.value = await api.get<CourseDetails>(`/api/courses/${courseId.value}`, { silent: true });
    activeSeller.value = course.value.sellerId;
    loadFailed.value = false;
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound.value = true;
    else if (!course.value) loadFailed.value = true;
  }
}

const approvalsPoll = usePolling(async () => {
  const list = await api.get<Approval[]>(`/api/courses/${courseId.value}/approvals`, { query: { status: "pending" }, silent: true });
  pendingApprovals.value = list.length;
}, 4000);

provideCourse({
  courseId,
  course,
  pendingApprovals,
  refresh,
  refreshApprovals: approvalsPoll.refresh,
});

onMounted(refresh);

const links = computed(() => {
  const base = `/courses/${courseId.value}`;
  return [
    { label: "Сегодня", to: `${base}/today`, icon: "i-heroicons-sun" },
    { label: "Клиенты", to: `${base}/clients`, icon: "i-heroicons-users" },
    {
      label: "Одобрения",
      to: `${base}/approvals`,
      icon: "i-heroicons-hand-raised",
      badge: pendingApprovals.value ? { label: String(pendingApprovals.value), color: "amber" as const, variant: "solid" as const } : undefined,
    },
    { label: "Платежи", to: `${base}/payments`, icon: "i-heroicons-banknotes" },
    { label: "Курс", to: `${base}/course`, icon: "i-heroicons-academic-cap" },
    { label: "Журнал", to: `${base}/journal`, icon: "i-heroicons-queue-list" },
  ];
});
</script>

<template>
  <div class="mx-auto max-w-7xl">
    <UCard v-if="notFound" class="mx-auto max-w-lg text-center">
      <h1 class="text-lg font-semibold">Курс не найден</h1>
      <p class="mt-1 text-sm text-gray-500">Возможно, он принадлежит другому аккаунту.</p>
      <UButton to="/cabinet" class="mt-4" color="gray">В кабинет</UButton>
    </UCard>

    <UCard v-else-if="loadFailed" class="mx-auto max-w-lg text-center">
      <h1 class="text-lg font-semibold">Не удалось загрузить курс</h1>
      <p class="mt-1 text-sm text-gray-500">Проверьте, что API запущен.</p>
      <UButton class="mt-4" color="gray" icon="i-heroicons-arrow-path" @click="refresh">Повторить</UButton>
    </UCard>

    <template v-else>
      <header class="mb-1">
        <div v-if="course" class="flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0">
            <NuxtLink :to="`/sellers/${course.sellerId}`" class="text-sm text-gray-500 hover:text-gray-700">{{ course.sellerName }}</NuxtLink>
            <div class="mt-0.5 flex flex-wrap items-center gap-2">
              <h1 class="text-2xl font-semibold tracking-tight">{{ course.title }}</h1>
              <UBadge v-if="course.isDemo" color="amber" variant="subtle">демо-курс</UBadge>
            </div>
            <p class="mt-1 text-sm text-gray-500">
              {{ formatRub(course.priceKop) }} · {{ countWord(course.modules.length, ["часть", "части", "частей"]) }} · {{ countWord(course.durationWeeks, ["неделя", "недели", "недель"]) }}
            </p>
          </div>
          <div class="flex flex-col items-start gap-1 sm:items-end">
            <template v-if="course.deepLink">
              <UButton :to="course.deepLink" target="_blank" rel="noopener noreferrer" color="gray" variant="solid" icon="i-heroicons-paper-airplane" trailing-icon="i-heroicons-arrow-top-right-on-square">
                Открыть бота
              </UButton>
              <code class="max-w-full truncate font-mono text-xs text-gray-500">{{ course.deepLink.replace("https://", "") }}</code>
            </template>
            <UBadge v-else color="gray" variant="subtle">бот продавца не подключён</UBadge>
            <UButton color="red" variant="ghost" size="xs" icon="i-heroicons-trash" @click="deleteOpen = true">Удалить курс</UButton>
          </div>
        </div>
        <DeleteConfirmModal
          v-if="course"
          v-model="deleteOpen"
          kind="course"
          :name="course.title"
          :summary-url="`/api/courses/${course.id}/removal`"
          :delete-url="`/api/courses/${course.id}`"
          @deleted="onDeleted"
        />
        <div v-else class="space-y-2">
          <USkeleton class="h-4 w-32" />
          <USkeleton class="h-8 w-80" />
        </div>
      </header>

      <div class="-mx-4 mb-6 overflow-x-auto border-b border-gray-200 px-4 sm:mx-0 sm:px-0">
        <UHorizontalNavigation :links="links" class="min-w-max" />
      </div>

      <NuxtPage v-if="course" />
      <div v-else class="grid gap-4 sm:grid-cols-4">
        <USkeleton v-for="index in 4" :key="index" class="h-24" />
      </div>
    </template>
  </div>
</template>
