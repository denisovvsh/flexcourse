<script setup lang="ts">
definePageMeta({ layout: false });

useHead({
  title: "Flexcourse — оплата курса в темпе ученика",
  meta: [{ name: "robots", content: "index, follow" }],
  link: [
    { rel: "preconnect", href: "https://fonts.googleapis.com" },
    { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" },
    { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" },
  ],
  htmlAttrs: { class: "scroll-smooth" },
});

useReveal();
</script>

<template>
  <div class="landing min-h-screen bg-white text-slate-900">
    <LandingNav />
    <main>
      <LandingHero />
      <LandingPain />
      <LandingSteps />
      <LandingGuard />
      <LandingFeatures />
      <LandingMetrics />
      <LandingFinal />
    </main>
    <LandingFooter />
  </div>
</template>

<style>
.landing {
  font-family: "Manrope", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
}

.landing .hero-grid {
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.05) 1px, transparent 1px);
  background-size: 64px 64px;
  mask-image: radial-gradient(ellipse 80% 60% at 50% 30%, black 30%, transparent 75%);
}

.landing .hero-gradient {
  background: linear-gradient(100deg, #34d399 0%, #5eead4 40%, #fbbf24 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.landing [data-reveal] {
  opacity: 0;
  transform: translateY(18px);
  transition:
    opacity 0.7s cubic-bezier(0.2, 0.7, 0.2, 1),
    transform 0.7s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.landing [data-reveal].revealed {
  opacity: 1;
  transform: none;
}

.landing .chat-in {
  opacity: 0;
  animation: chat-in 0.55s cubic-bezier(0.2, 0.7, 0.2, 1) forwards;
}

@keyframes chat-in {
  from {
    opacity: 0;
    transform: translateY(12px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.landing .float-slow {
  animation: float 7s ease-in-out infinite;
}

.landing .float-slow-delayed {
  animation: float 7s ease-in-out 1.6s infinite;
}

@keyframes float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-10px);
  }
}

.landing .revealed .bar-grow {
  animation: bar-grow 1.2s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}

@keyframes bar-grow {
  from {
    width: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .landing .chat-in,
  .landing .float-slow,
  .landing .float-slow-delayed,
  .landing .revealed .bar-grow {
    animation: none;
    opacity: 1;
  }

  .landing [data-reveal] {
    opacity: 1;
    transform: none;
    transition: none;
  }
}
</style>
