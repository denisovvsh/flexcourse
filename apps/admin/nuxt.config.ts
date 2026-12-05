const apiTarget = (process.env.NUXT_API_TARGET || "http://127.0.0.1:3000").replace(/\/+$/, "").replace(/\/api$/, "");
const DESCRIPTION =
  "ИИ-агент в Telegram предлагает график оплаты курса по правилам школы, ученик меняет даты словами и платит частями, хоть по одному уроку. Деньги через MCP ЮKassa, суммы проверяет код.";

export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: "2025-07-15",
  devtools: { enabled: false },
  telemetry: false,
  modules: ["@nuxt/ui"],

  app: {
    head: {
      title: "Flexcourse — оплата курса в темпе ученика",
      htmlAttrs: { lang: "ru" },
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "description", content: DESCRIPTION },
        { property: "og:type", content: "website" },
        { property: "og:url", content: "https://flexcourse.ru/" },
        { property: "og:title", content: "Flexcourse — оплата курса в темпе ученика" },
        { property: "og:description", content: DESCRIPTION },
        { property: "og:image", content: "https://flexcourse.ru/og.jpg" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "theme-color", content: "#020617" },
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
