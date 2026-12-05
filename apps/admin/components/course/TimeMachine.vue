<script setup lang="ts">
import type { DemoFixtures, DemoState, FixturePending } from "~/types/api";

const props = defineProps<{ courseId: string }>();

const TIMEZONE = "Asia/Novosibirsk";
const CARDS: Record<FixturePending["kind"], { number: string; role: string }> = {
  pm_ok: { number: "5555 5555 5555 4444", role: "успешные списания" },
  pm_decline: { number: "5555 5555 5555 4642", role: "отказ автоплатежа" },
};

const api = useApi();
const toast = useToast();

const demo = ref<DemoState | null>(null);
const unavailable = ref(false);
const speed = ref(28800);
const action = ref<null | "prepare" | "refresh" | "start" | "pause" | "resume" | "stop" | "speed">(null);
const actionError = ref<string | null>(null);
const localPending = ref<FixturePending[] | null>(null);
const feedBox = ref<HTMLElement | null>(null);

const sync = ref<{ virtualMs: number; syncedAt: number; speed: number; paused: boolean } | null>(null);
const tick = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;

const poll = usePolling(async () => {
  try {
    const state = await api.get<DemoState>(`/api/courses/${props.courseId}/demo`, { silent: true });
    applyState(state);
  } catch (error) {
    if (isApiError(error) && error.status === 422) {
      unavailable.value = true;
      poll.stop();
    }
    throw error;
  }
}, 1000);

function applyState(state: DemoState) {
  const firstLoad = !demo.value;
  const feedGrew = (state.feed?.length ?? 0) !== (demo.value?.feed.length ?? 0);
  demo.value = state;
  if (state.clock && state.virtualNow) {
    sync.value = { virtualMs: Date.parse(state.virtualNow), syncedAt: Date.now(), speed: state.clock.speed, paused: state.clock.paused };
    if (firstLoad && runActive.value) speed.value = state.clock.speed;
  } else {
    sync.value = null;
  }
  if (state.fixtures && !state.fixtures.pending.length) localPending.value = null;
  if (feedGrew) nextTick(scrollFeed);
}

function scrollFeed() {
  const box = feedBox.value;
  if (box) box.scrollTop = box.scrollHeight;
}

onMounted(() => {
  ticker = setInterval(() => {
    tick.value = Date.now();
  }, 250);
});

onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker);
});

const run = computed(() => demo.value?.run ?? null);
const runActive = computed(() => run.value?.status === "running" || run.value?.status === "paused");
const clockPaused = computed(() => demo.value?.clock?.paused ?? true);

const virtualMs = computed(() => {
  const value = sync.value;
  if (!value) return null;
  if (value.paused) return value.virtualMs;
  const realElapsed = Math.min(Math.max(0, tick.value - value.syncedAt), 1500);
  return value.virtualMs + realElapsed * value.speed;
});

const virtualView = computed(() => {
  if (virtualMs.value === null) return null;
  const parts = zonedParts(new Date(virtualMs.value).toISOString(), TIMEZONE);
  return { day: formatDay(parts.day), weekday: parts.weekday, time: parts.time };
});

const speedLabel = computed(() => {
  const value = demo.value?.clock?.speed;
  if (!value) return null;
  const seconds = 86400 / value;
  return `1 день = ${Number.isInteger(seconds) ? seconds : seconds.toFixed(1).replace(".", ",")} с`;
});

const needsCards = computed(() => demo.value?.chargeMode === "auto");
const fixtures = computed<DemoFixtures>(() => demo.value?.fixtures ?? { pmOk: false, pmDecline: false, pending: [] });
const cardsReady = computed(() => fixtures.value.pmOk && fixtures.value.pmDecline);
const pending = computed(() => (fixtures.value.pending.length ? fixtures.value.pending : (localPending.value ?? [])));
const canStart = computed(() => !needsCards.value || cardsReady.value);

const runView = computed(() => (run.value ? runStatus(run.value.status) : null));
const waitingStep = computed(() => {
  const key = run.value?.waiting?.key;
  return key ? (demo.value?.steps.find((step) => step.key === key) ?? null) : null;
});

async function perform<T>(name: NonNullable<typeof action.value>, task: () => Promise<T>): Promise<T | null> {
  if (action.value) return null;
  action.value = name;
  actionError.value = null;
  try {
    const result = await task();
    poll.refresh();
    return result;
  } catch (error) {
    actionError.value = isApiError(error) ? error.message : "Не получилось";
    return null;
  } finally {
    action.value = null;
  }
}

async function prepare() {
  const result = await perform("prepare", () => api.post<{ pending: FixturePending[] }>(`/api/courses/${props.courseId}/demo/prepare`, {}, { silent: true }));
  if (result) localPending.value = result.pending;
}

async function refreshCards() {
  const result = await perform("refresh", () => api.post<DemoFixtures>(`/api/courses/${props.courseId}/demo/refresh`, {}, { silent: true }));
  if (!result) return;
  if (result.pmOk && result.pmDecline) toast.add({ title: "Обе карты сохранены", color: "green", icon: "i-heroicons-check-circle" });
  else toast.add({ title: "Оплата пока не пришла", description: "Оплатите обе ссылки тестовыми картами и проверьте ещё раз", color: "amber" });
}

async function start() {
  const result = await perform("start", () => api.post<{ ok: boolean; runId: string }>(`/api/courses/${props.courseId}/demo/start`, { speed: speed.value }, { silent: true }));
  if (result) toast.add({ title: "Сценарий Ирины запущен", color: "green", icon: "i-heroicons-play" });
}

function clock(name: "pause" | "resume" | "stop") {
  return perform(name, () => api.post(`/api/courses/${props.courseId}/demo/clock`, { action: name }, { silent: true }));
}

watch(speed, (value, previous) => {
  if (value === previous || !runActive.value || value === demo.value?.clock?.speed) return;
  void perform("speed", () => api.post(`/api/courses/${props.courseId}/demo/clock`, { action: "speed", speed: value }, { silent: true }));
});

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text.replace(/\s/g, ""));
    toast.add({ title: "Номер карты скопирован", timeout: 2000 });
  } catch {
    toast.add({ title: "Не удалось скопировать", color: "amber", timeout: 2000 });
  }
}
</script>

<template>
  <UCard v-if="!unavailable" :ui="{ body: { padding: 'p-0 sm:p-0' }, header: { padding: 'px-4 py-3 sm:px-5' } }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-clock" class="h-5 w-5 text-primary-600" />
          <h2 class="font-semibold">Машина времени</h2>
          <UBadge color="amber" variant="subtle" size="xs">ускоренное время</UBadge>
        </div>
        <div class="flex items-center gap-2">
          <UBadge v-if="runView" :color="runView.color" variant="subtle">{{ runView.label }}</UBadge>
          <UButton v-if="run?.clientId" :to="`/courses/${courseId}/clients/${run.clientId}`" size="xs" color="primary" variant="soft" trailing-icon="i-heroicons-arrow-right-20-solid">
            Карточка Ирины
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="!demo" class="grid gap-4 p-5 lg:grid-cols-2">
      <USkeleton class="h-40" />
      <USkeleton class="h-40" />
    </div>

    <div v-else class="grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <div class="space-y-5 border-gray-100 p-4 sm:p-5 lg:border-r">
        <div class="rounded-xl bg-gray-900 px-5 py-4 text-white">
          <div class="flex items-center justify-between text-xs uppercase tracking-wide text-gray-400">
            <span>Виртуальное время · Новосибирск</span>
            <span v-if="speedLabel" class="normal-case tracking-normal">{{ speedLabel }}</span>
          </div>
          <div v-if="virtualView" class="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
            <span class="font-mono text-5xl font-semibold tabular leading-none">{{ virtualView.time }}</span>
            <span class="pb-1 text-xl font-medium">{{ virtualView.day }}<span class="text-gray-400">, {{ virtualView.weekday }}</span></span>
          </div>
          <div v-else class="mt-2 text-lg text-gray-300">Часы ещё не запускались</div>
          <div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span class="inline-flex items-center gap-1.5">
              <span class="h-2 w-2 rounded-full" :class="clockPaused ? 'bg-amber-400' : 'animate-pulse bg-emerald-400'" />
              {{ clockPaused ? "часы на паузе" : "часы идут" }}
            </span>
            <span v-if="waitingStep" class="text-gray-400">· {{ waitingStep.label }}</span>
          </div>
        </div>

        <div v-if="needsCards" class="rounded-lg border border-gray-200 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-semibold">Демо-карты Ирины</h3>
            <UBadge :color="cardsReady ? 'green' : 'amber'" variant="subtle" size="xs">{{ cardsReady ? "готовы" : "нужно подготовить" }}</UBadge>
          </div>
          <ul class="mt-3 space-y-2 text-sm">
            <li v-for="kind in (['pm_ok', 'pm_decline'] as const)" :key="kind" class="flex flex-wrap items-center gap-2">
              <UIcon
                :name="(kind === 'pm_ok' ? fixtures.pmOk : fixtures.pmDecline) ? 'i-heroicons-check-circle' : 'i-heroicons-minus-circle'"
                class="h-5 w-5"
                :class="(kind === 'pm_ok' ? fixtures.pmOk : fixtures.pmDecline) ? 'text-green-600' : 'text-gray-300'"
              />
              <code class="font-mono text-gray-900">{{ CARDS[kind].number }}</code>
              <span class="text-gray-500">— {{ CARDS[kind].role }}</span>
            </li>
          </ul>

          <div v-if="!cardsReady" class="mt-4 space-y-3">
            <div v-if="pending.length" class="space-y-2">
              <p class="text-sm text-gray-600">Оплатите обе ссылки по 100 ₽ тестовыми картами: так магазин сохранит их для автосписаний.</p>
              <div v-for="item in pending" :key="item.paymentId" class="flex flex-wrap items-center gap-2 rounded-md bg-gray-50 px-3 py-2 text-sm">
                <UButton v-if="item.url" :to="item.url" target="_blank" rel="noopener noreferrer" size="xs" trailing-icon="i-heroicons-arrow-top-right-on-square">
                  Оплатить 100 ₽
                </UButton>
                <span class="text-gray-600">картой</span>
                <code class="font-mono">{{ CARDS[item.kind].number }}</code>
                <UButton color="gray" variant="ghost" size="2xs" icon="i-heroicons-clipboard-document" aria-label="Скопировать номер" @click="copy(CARDS[item.kind].number)" />
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <UButton color="gray" variant="solid" size="sm" icon="i-heroicons-credit-card" :loading="action === 'prepare'" :disabled="Boolean(action)" @click="prepare">
                {{ pending.length ? "Новые ссылки" : "Подготовить карты" }}
              </UButton>
              <UButton v-if="pending.length" size="sm" icon="i-heroicons-arrow-path" :loading="action === 'refresh'" :disabled="Boolean(action)" @click="refreshCards">
                Проверить оплату
              </UButton>
            </div>
          </div>
        </div>
        <p v-else class="text-sm text-gray-500">Магазин в режиме ссылки: карты готовить не нужно, Ирина получит ссылку на каждый платёж.</p>

        <div class="space-y-3">
          <div class="flex flex-wrap items-end gap-2">
            <UFormGroup label="Скорость" class="w-44">
              <USelect v-model.number="speed" :options="DEMO_SPEEDS" :disabled="action === 'start'" />
            </UFormGroup>
            <UButton size="lg" icon="i-heroicons-play" class="flex-1 justify-center sm:flex-none" :loading="action === 'start'" :disabled="!canStart || (Boolean(action) && action !== 'start')" @click="start">
              {{ runActive ? "Запустить заново" : "Прогнать сценарий Ирины" }}
            </UButton>
          </div>
          <div v-if="runActive" class="flex flex-wrap gap-2">
            <UButton v-if="clockPaused" color="gray" variant="soft" icon="i-heroicons-play" :loading="action === 'resume'" :disabled="Boolean(action)" @click="clock('resume')">
              Продолжить
            </UButton>
            <UButton v-else color="gray" variant="soft" icon="i-heroicons-pause" :loading="action === 'pause'" :disabled="Boolean(action)" @click="clock('pause')">
              Пауза
            </UButton>
            <UButton color="red" variant="soft" icon="i-heroicons-stop" :loading="action === 'stop'" :disabled="Boolean(action)" @click="clock('stop')">
              Остановить
            </UButton>
          </div>
          <p v-if="needsCards && !cardsReady" class="text-xs text-gray-500">Сценарий запустится, когда обе карты будут сохранены.</p>
          <UAlert v-if="actionError" color="red" variant="subtle" icon="i-heroicons-exclamation-triangle" :description="actionError" />
        </div>

        <div v-if="demo.planVersions.length" class="flex flex-wrap items-center gap-2 text-sm">
          <span class="text-gray-500">Графики:</span>
          <UBadge v-for="plan in demo.planVersions" :key="plan.version" :color="planStatus(plan.status).color" variant="subtle" size="xs">
            v{{ plan.version }} · {{ planStatus(plan.status).label }}
          </UBadge>
        </div>
      </div>

      <div class="flex min-w-0 flex-col border-t border-gray-100 lg:border-t-0">
        <div class="p-4 sm:p-5">
          <h3 class="text-sm font-semibold">Шаги сценария</h3>
          <ol class="mt-3 space-y-2">
            <li v-for="step in demo.steps" :key="step.key" class="flex items-start gap-2.5 text-sm">
              <UIcon
                :name="step.done ? 'i-heroicons-check-circle-20-solid' : run?.waiting?.key === step.key ? 'i-heroicons-ellipsis-horizontal-circle' : 'i-heroicons-minus-circle'"
                class="mt-0.5 h-5 w-5 shrink-0"
                :class="step.done ? 'text-green-600' : run?.waiting?.key === step.key ? 'animate-pulse text-amber-500' : 'text-gray-300'"
              />
              <div class="min-w-0">
                <p :class="step.done ? 'text-gray-900' : 'text-gray-600'">{{ step.label }}</p>
                <p class="text-xs text-gray-400">
                  {{ step.at ? formatDateTimeShort(step.at, TIMEZONE) : step.on ? eventTrigger(step.on) : "" }}
                </p>
              </div>
            </li>
          </ol>
        </div>
        <div class="flex min-h-0 flex-1 flex-col border-t border-gray-100 p-4 sm:p-5">
          <h3 class="text-sm font-semibold">Лента событий</h3>
          <div ref="feedBox" class="mt-3 max-h-72 min-h-[6rem] flex-1 overflow-y-auto">
            <p v-if="!demo.feed.length" class="text-sm text-gray-400">События появятся после запуска сценария.</p>
            <ul v-else class="space-y-1.5">
              <li v-for="(item, index) in demo.feed" :key="`${item.at}-${index}`" class="grid grid-cols-[6.5rem_1fr] gap-2 text-sm">
                <span class="font-mono text-xs leading-5 text-gray-400 tabular">{{ formatDateTimeShort(item.virtual, TIMEZONE) }}</span>
                <span class="break-words text-gray-800" :class="item.text.startsWith('СИМУЛЯЦИЯ') ? 'text-amber-700' : ''">{{ item.text }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>

    <template v-if="demo?.note" #footer>
      <p class="text-xs text-gray-500">{{ demo.note }}</p>
    </template>
  </UCard>
</template>
