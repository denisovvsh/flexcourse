<template>
  <div class="flex min-h-screen flex-col">
    <header class="flex h-14 items-center gap-3 px-4 sm:px-6">
      <AppLogo to="/" />
      <TestDataBadge />
    </header>
    <main class="flex flex-1 items-start justify-center px-4 pb-16 pt-10 sm:items-center sm:pt-0">
      <slot />
    </main>
  </div>
</template>
