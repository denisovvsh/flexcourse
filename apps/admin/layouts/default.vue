<template>
  <div class="min-h-screen">
    <AppHeader />
    <div class="lg:flex">
      <SellerSidebar />
      <main class="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        <slot />
      </main>
    </div>
  </div>
</template>
