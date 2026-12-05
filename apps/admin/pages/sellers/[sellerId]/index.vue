<script setup lang="ts">
import type { Course, CourseDetails, Seller } from "~/types/api";

const route = useRoute();
const api = useApi();
const { upsert, refresh: refreshSellers } = useSellers();
const { bySeller, load: loadCourses } = useSellerCourses();
const activeSeller = useActiveSeller();

const sellerId = computed(() => String(route.params.sellerId));
const seller = ref<Seller | null>(null);
const courses = ref<Course[] | null>(null);
const partCounts = ref<Record<string, number>>({});
const notFound = ref(false);
const deleteSellerOpen = ref(false);
const courseToDelete = ref<Course | null>(null);
const deleteCourseOpen = computed({
  get: () => Boolean(courseToDelete.value),
  set: (value: boolean) => {
    if (!value) courseToDelete.value = null;
  },
});

async function onSellerDeleted() {
  const { [sellerId.value]: _removed, ...rest } = bySeller.value;
  bySeller.value = rest;
  activeSeller.value = null;
  await refreshSellers().catch(() => undefined);
  await navigateTo("/cabinet", { replace: true });
}

useHead({ title: computed(() => (seller.value ? `${seller.value.name} — Flexcourse` : "Продавец — Flexcourse")) });

function onUpdated(next: Seller) {
  seller.value = { ...next, courseCount: next.courseCount ?? seller.value?.courseCount ?? null };
  upsert(next);
}

async function loadPartCounts(list: Course[]) {
  const entries = await Promise.all(
    list.map(async (course) => {
      try {
        const details = await api.get<CourseDetails>(`/api/courses/${course.id}`, { silent: true });
        return [course.id, details.modules.length] as const;
      } catch {
        return null;
      }
    }),
  );
  const counts: Record<string, number> = {};
  for (const entry of entries) if (entry) counts[entry[0]] = entry[1];
  partCounts.value = counts;
}

async function load() {
  activeSeller.value = sellerId.value;
  try {
    const [fresh, list] = await Promise.all([api.get<Seller>(`/api/sellers/${sellerId.value}`, { silent: true }), loadCourses(sellerId.value, { silent: true })]);
    seller.value = { ...fresh, courseCount: list.length };
    upsert(seller.value);
    courses.value = list;
    void loadPartCounts(list);
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound.value = true;
    else useToast().add({ title: isApiError(error) ? error.message : "Не удалось загрузить продавца", color: "red" });
  }
}

onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UCard v-if="notFound" class="mx-auto max-w-lg text-center">
      <h1 class="text-lg font-semibold">Продавец не найден</h1>
      <p class="mt-1 text-sm text-gray-500">Возможно, он принадлежит другому аккаунту.</p>
      <UButton to="/cabinet" class="mt-4" color="gray">В кабинет</UButton>
    </UCard>

    <div v-else-if="!seller" class="space-y-4">
      <USkeleton class="h-8 w-64" />
      <div class="grid gap-4 lg:grid-cols-2">
        <USkeleton class="h-72" />
        <USkeleton class="h-72" />
      </div>
    </div>

    <div v-else class="space-y-6">
      <div class="flex flex-wrap items-center gap-3">
        <h1 class="text-2xl font-semibold tracking-tight">{{ seller.name }}</h1>
        <UBadge v-if="seller.isDemo" color="amber" variant="subtle">демо-продавец</UBadge>
        <UButton class="ml-auto" color="red" variant="ghost" icon="i-heroicons-trash" @click="deleteSellerOpen = true">Удалить продавца</UButton>
      </div>
      <DeleteConfirmModal
        v-model="deleteSellerOpen"
        kind="seller"
        :name="seller.name"
        :summary-url="`/api/sellers/${seller.id}/removal`"
        :delete-url="`/api/sellers/${seller.id}`"
        @deleted="onSellerDeleted"
      />

      <div class="grid items-start gap-6 lg:grid-cols-2">
        <div class="space-y-6">
          <SellerKeysCard :seller="seller" @updated="onUpdated" />
        </div>
        <div class="space-y-6">
          <SellerCapabilities :seller="seller" />
          <SellerProfileCard :seller="seller" @updated="onUpdated" />
        </div>
      </div>

      <section>
        <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 class="text-lg font-semibold">Курсы</h2>
          <UButton :to="`/sellers/${seller.id}/new-course`" icon="i-heroicons-plus">Добавить курс</UButton>
        </div>
        <div v-if="!courses" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <USkeleton v-for="index in 3" :key="index" class="h-32" />
        </div>
        <UCard v-else-if="!courses.length" class="text-center">
          <p class="text-sm text-gray-500">Курсов пока нет. Опишите курс одной фразой, остальное кабинет разберёт сам.</p>
          <UButton :to="`/sellers/${seller.id}/new-course`" class="mt-4" icon="i-heroicons-plus">Добавить курс</UButton>
        </UCard>
        <div v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <div v-for="course in courses" :key="course.id" class="relative">
            <NuxtLink :to="`/courses/${course.id}/today`" class="group block h-full">
              <UCard class="h-full overflow-hidden transition-shadow group-hover:shadow-md" :ui="{ body: { base: 'flex h-full flex-col' } }">
                <img
                  v-if="course.cover"
                  :src="course.cover.url"
                  alt=""
                  class="-mx-4 -mt-4 mb-4 aspect-video w-[calc(100%+2rem)] max-w-none object-cover sm:-mx-5 sm:-mt-5 sm:w-[calc(100%+2.5rem)]"
                >
                <div class="flex items-start justify-between gap-2 pr-8">
                  <h3 class="font-medium leading-snug text-gray-900 group-hover:text-primary-700">{{ course.title }}</h3>
                  <UBadge v-if="course.isDemo" color="amber" variant="subtle" size="xs" class="shrink-0">демо</UBadge>
                </div>
                <div class="mt-auto flex items-end justify-between gap-2 pt-4">
                  <span class="text-xl font-semibold tabular">{{ formatRub(course.priceKop) }}</span>
                  <span class="text-sm text-gray-500">
                    {{ partCounts[course.id] !== undefined ? countWord(partCounts[course.id]!, ["часть", "части", "частей"]) : "…" }}
                  </span>
                </div>
              </UCard>
            </NuxtLink>
            <UButton
              class="absolute right-3 top-3 bg-white/85 backdrop-blur hover:bg-white"
              color="gray"
              variant="ghost"
              size="xs"
              icon="i-heroicons-trash"
              :aria-label="`Удалить курс «${course.title}»`"
              @click="courseToDelete = course"
            />
          </div>
        </div>
        <DeleteConfirmModal
          v-if="courseToDelete"
          v-model="deleteCourseOpen"
          kind="course"
          :name="courseToDelete.title"
          :summary-url="`/api/courses/${courseToDelete.id}/removal`"
          :delete-url="`/api/courses/${courseToDelete.id}`"
          @deleted="load"
        />
      </section>
    </div>
  </div>
</template>
