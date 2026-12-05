<script setup lang="ts">
const route = useRoute();
const { sellers, loaded, ensure } = useSellers();
const { bySeller, load: loadCourses } = useSellerCourses();
const activeSeller = useActiveSeller();
const addOpen = ref(false);

const routeSellerId = computed(() => (typeof route.params.sellerId === "string" ? route.params.sellerId : null));
const routeCourseId = computed(() => (typeof route.params.courseId === "string" ? route.params.courseId : null));
const currentSellerId = computed(() => routeSellerId.value ?? (routeCourseId.value ? activeSeller.value : null));
const currentCourses = computed(() => (currentSellerId.value ? (bySeller.value[currentSellerId.value] ?? []) : []));

onMounted(() => {
  ensure().catch(() => undefined);
});

watch(
  currentSellerId,
  (sellerId) => {
    if (sellerId) loadCourses(sellerId, { silent: true }).catch(() => undefined);
  },
  { immediate: true },
);
</script>

<template>
  <aside class="border-b border-gray-200 bg-white lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:w-72 lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r">
    <div class="flex items-center gap-2 overflow-x-auto px-4 py-2.5 lg:hidden">
      <UButton
        v-for="seller in sellers"
        :key="seller.id"
        :to="`/sellers/${seller.id}`"
        size="sm"
        :color="seller.id === currentSellerId ? 'primary' : 'gray'"
        :variant="seller.id === currentSellerId ? 'soft' : 'ghost'"
        class="shrink-0"
      >
        {{ seller.name }}
      </UButton>
      <UButton size="sm" color="primary" variant="outline" icon="i-heroicons-plus" class="shrink-0" @click="addOpen = true">
        Добавить продавца
      </UButton>
    </div>

    <div class="hidden h-full flex-col lg:flex">
      <div class="px-5 pb-2 pt-5 text-xs font-semibold uppercase tracking-wide text-gray-400">
        Продавцы
      </div>
      <nav class="flex-1 space-y-1 px-3">
        <template v-if="!loaded">
          <USkeleton v-for="index in 3" :key="index" class="mx-2 my-2 h-10" />
        </template>
        <p v-else-if="!sellers.length" class="px-2 py-3 text-sm text-gray-500">
          Продавцов пока нет. Добавьте первого: у каждого свой бот, свой магазин и свои курсы.
        </p>
        <div v-for="seller in sellers" :key="seller.id">
          <NuxtLink
            :to="`/sellers/${seller.id}`"
            class="group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors"
            :class="seller.id === currentSellerId ? 'bg-primary-50 text-primary-800' : 'text-gray-700 hover:bg-gray-50'"
          >
            <span
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold"
              :class="seller.id === currentSellerId ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'"
            >
              {{ seller.name.slice(0, 1).toUpperCase() }}
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ seller.name }}</span>
              <span class="block truncate text-xs text-gray-500">
                {{ seller.botUsername ? `@${seller.botUsername}` : "бот не подключён" }}
              </span>
            </span>
            <UBadge v-if="seller.courseCount" color="gray" variant="soft" size="xs">{{ seller.courseCount }}</UBadge>
          </NuxtLink>
          <div v-if="seller.id === currentSellerId && currentCourses.length" class="mb-2 ml-[1.625rem] mt-1 space-y-0.5 border-l border-gray-200 pl-3">
            <NuxtLink
              v-for="course in currentCourses"
              :key="course.id"
              :to="`/courses/${course.id}/today`"
              class="block truncate rounded-md px-2 py-1.5 text-sm"
              :class="course.id === routeCourseId ? 'bg-gray-100 font-medium text-gray-900' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'"
            >
              {{ course.title }}
            </NuxtLink>
          </div>
        </div>
      </nav>
      <div class="border-t border-gray-100 p-4">
        <UButton block color="primary" variant="soft" icon="i-heroicons-plus" @click="addOpen = true">
          Добавить продавца
        </UButton>
      </div>
    </div>

    <SellerCreateModal v-model="addOpen" />
  </aside>
</template>
