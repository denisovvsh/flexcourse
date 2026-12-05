<script setup lang="ts">
const route = useRoute();
const router = useRouter();

const TABS = [
  { key: "description", label: "Описание" },
  { key: "parts", label: "Части" },
  { key: "lessons", label: "Уроки" },
  { key: "rules", label: "Правила" },
  { key: "group", label: "Группа" },
] as const;

const selected = computed({
  get: () => Math.max(0, TABS.findIndex((tab) => tab.key === route.query.tab)),
  set: (index: number) => {
    void router.replace({ query: { ...route.query, tab: TABS[index]?.key ?? TABS[0].key } });
  },
});
</script>

<template>
  <UCard>
    <UTabs v-model="selected" :items="TABS.map((tab) => ({ label: tab.label }))" :ui="{ wrapper: 'space-y-6' }">
      <template #item="{ index }">
        <CourseEditorDescription v-if="index === 0" />
        <CourseEditorParts v-else-if="index === 1" />
        <CourseEditorLessons v-else-if="index === 2" />
        <CourseEditorPolicy v-else-if="index === 3" />
        <CourseEditorChat v-else />
      </template>
    </UTabs>
  </UCard>
</template>
