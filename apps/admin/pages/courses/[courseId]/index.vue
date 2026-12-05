<script setup lang="ts">
definePageMeta({
  middleware: [(to) => navigateTo(`/courses/${String(to.params.courseId)}/today`, { replace: true })],
});
</script>

<template>
  <div />
</template>
