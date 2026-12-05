export function usePolling(task: () => Promise<unknown>, intervalMs: number, enabled?: Ref<boolean> | ComputedRef<boolean>) {
  const failing = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = true;
  let inFlight = false;
  let rerun = false;

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = stopped ? null : setTimeout(tick, intervalMs);
  }

  async function tick() {
    if (stopped) return;
    if (inFlight) {
      rerun = true;
      return;
    }
    const active = document.visibilityState !== "hidden" && (enabled ? enabled.value : true);
    if (active) {
      inFlight = true;
      try {
        await task();
        failing.value = false;
      } catch {
        failing.value = true;
      } finally {
        inFlight = false;
      }
    }
    if (rerun) {
      rerun = false;
      void tick();
      return;
    }
    schedule();
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    void tick();
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function refresh() {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    void tick();
  }

  function onVisible() {
    if (document.visibilityState === "visible") refresh();
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", onVisible);
    start();
  });

  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", onVisible);
    stop();
  });

  if (enabled) {
    watch(enabled, (value) => {
      if (value) refresh();
    });
  }

  return { failing, refresh, stop, start };
}
