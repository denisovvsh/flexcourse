/** Блоки с атрибутом data-reveal плавно появляются, когда доходят до экрана. */
export function useReveal() {
  let observer: IntersectionObserver | null = null;
  onMounted(() => {
    const items = document.querySelectorAll<HTMLElement>("[data-reveal]");
    if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      items.forEach((item) => item.classList.add("revealed"));
      return;
    }
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("revealed");
          observer?.unobserve(entry.target);
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    items.forEach((item) => observer!.observe(item));
  });
  onBeforeUnmount(() => observer?.disconnect());
}
