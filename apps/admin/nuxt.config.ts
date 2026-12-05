const apiTarget = (process.env.NUXT_API_TARGET || "http://127.0.0.1:3000").replace(/\/+$/, "").replace(/\/api$/, "");

export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: "2025-07-15",
  devtools: { enabled: false },
  telemetry: false,
  modules: ["@nuxt/ui"],

  app: {
    head: {
      title: "Flexcourse — кабинет",
      htmlAttrs: { lang: "ru" },
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "robots", content: "noindex, nofollow" },
      ],
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    },
  },

  css: ["~/assets/css/main.css"],

  ui: {
    safelistColors: ["green", "red", "amber", "sky", "violet", "orange", "indigo"],
  },

  colorMode: {
    preference: "light",
    fallback: "light",
  },

  icon: {
    localApiEndpoint: "/_nuxt_icon",
    serverBundle: false,
    clientBundle: {
      scan: true,
      sizeLimitKb: 512,
      icons: [
        "heroicons:arrow-path",
        "heroicons:arrow-path-20-solid",
        "heroicons:arrow-right-on-rectangle",
        "heroicons:arrow-top-right-on-square",
        "heroicons:arrows-up-down-20-solid",
        "heroicons:bars-arrow-up-20-solid",
        "heroicons:bars-arrow-down-20-solid",
        "heroicons:check",
        "heroicons:check-20-solid",
        "heroicons:check-circle",
        "heroicons:check-circle-20-solid",
        "heroicons:chevron-down-20-solid",
        "heroicons:chevron-left-20-solid",
        "heroicons:chevron-right-20-solid",
        "heroicons:chevron-double-left-20-solid",
        "heroicons:chevron-double-right-20-solid",
        "heroicons:circle-stack-20-solid",
        "heroicons:exclamation-triangle",
        "heroicons:information-circle",
        "heroicons:minus-20-solid",
        "heroicons:x-circle",
        "heroicons:x-mark-20-solid",
      ],
    },
  },

  nitro: {
    devProxy: {
      "/api": { target: `${apiTarget}/api`, changeOrigin: true },
    },
  },

  experimental: {
    appManifest: false,
  },

  typescript: {
    strict: true,
  },
});
