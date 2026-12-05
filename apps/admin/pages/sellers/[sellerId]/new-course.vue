<script setup lang="ts">
import type { Course, CourseDraft, ParseResponse, RefundMethod, Seller } from "~/types/api";
import type { PartRow } from "~/utils/parts";

useHead({ title: "Новый курс — Flexcourse" });

const SAMPLES = [
  {
    label: "Студия йоги",
    phrase: "Студия йоги: абонемент на 8 недель, 16 занятий, 9 600 рублей. Хотим, чтобы платили по два занятия вперёд, раз в неделю.",
  },
  {
    label: "Курсы вождения",
    phrase: "Курсы вождения, если клиент задержит платёж, начисляем 1% в день и штраф 2 000 рублей.",
  },
];

const route = useRoute();
const api = useApi();
const toast = useToast();
const { upsert } = useSellers();
const { load: loadCourses } = useSellerCourses();
const activeSeller = useActiveSeller();

const sellerId = computed(() => String(route.params.sellerId));
const seller = ref<Seller | null>(null);

const phrase = ref("");
const phraseInput = ref<{ textarea?: HTMLTextAreaElement } | null>(null);
const parsing = ref(false);
const startedAt = ref(0);
const now = ref(0);
const elapsedMs = ref<number | null>(null);
const parseError = ref<{ code: string; message: string } | null>(null);
let ticker: ReturnType<typeof setInterval> | null = null;

const parsedPhrase = ref("");
const draft = ref<CourseDraft | null>(null);
const title = ref("");
const description = ref("");
const priceRub = ref<number | string>(0);
const durationWeeks = ref<number | string>(8);
const parts = ref<PartRow[]>([]);
const refundMethodValue = ref<RefundMethod>("proportional_max");
const receiptItemName = ref("");
const vatCode = ref(1);
const needsGroup = ref<"yes" | "no">("no");
const saving = ref(false);

const stopwatch = computed(() => {
  const ms = parsing.value ? now.value - startedAt.value : (elapsedMs.value ?? 0);
  return `${(Math.max(0, ms) / 1000).toFixed(1).replace(".", ",")} с`;
});

const errorView = computed(() => {
  const error = parseError.value;
  if (!error) return null;
  const colon = error.message.indexOf(":");
  if (error.code !== "UNSUPPORTED_TERM" || colon < 0) return { title: error.message, detail: null };
  const detail = error.message.slice(colon + 1).trim();
  return { title: error.message.slice(0, colon), detail: detail.charAt(0).toUpperCase() + detail.slice(1) };
});

const otherQuestions = computed(() => (draft.value?.must_ask ?? []).filter((question) => !/ндс/i.test(question) && !/групп|telegram|телеграм/i.test(question)));

const partsOk = computed(() => partsMatch(parts.value, priceRub.value));
const canSave = computed(
  () =>
    Boolean(draft.value) &&
    partsOk.value &&
    title.value.trim().length >= 2 &&
    receiptItemName.value.trim().length > 0 &&
    Number.isInteger(Number(durationWeeks.value)) &&
    Number(durationWeeks.value) >= 1 &&
    Number(durationWeeks.value) <= 104,
);

onMounted(async () => {
  activeSeller.value = sellerId.value;
  try {
    seller.value = await api.get<Seller>(`/api/sellers/${sellerId.value}`, { silent: true });
  } catch {
    seller.value = null;
  }
});

onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker);
});

function useSample(sample: string) {
  phrase.value = sample;
  parseError.value = null;
  nextTick(() => phraseInput.value?.textarea?.focus());
}

function applyDraft(value: CourseDraft) {
  draft.value = value;
  title.value = value.title;
  description.value = value.description ?? "";
  priceRub.value = value.price_rub;
  durationWeeks.value = value.duration_weeks;
  parts.value = [...value.modules]
    .sort((a, b) => a.position - b.position)
    .map((module) => ({ title: module.title, priceRub: module.price_rub, units: module.units ?? 1 }));
  refundMethodValue.value = value.refund_method;
  receiptItemName.value = value.receipt?.item_name ?? value.title.slice(0, 128);
  vatCode.value = 1;
  needsGroup.value = value.access?.kind === "chat" ? "yes" : "no";
}

async function parse() {
  const text = phrase.value.trim();
  if (text.length < 10 || parsing.value) return;
  parsing.value = true;
  parseError.value = null;
  draft.value = null;
  elapsedMs.value = null;
  startedAt.value = Date.now();
  now.value = startedAt.value;
  ticker = setInterval(() => {
    now.value = Date.now();
  }, 100);
  try {
    const result = await api.post<ParseResponse>(`/api/sellers/${sellerId.value}/courses/parse`, { phrase: text }, { silent: true });
    elapsedMs.value = result.elapsedMs;
    parsedPhrase.value = text;
    applyDraft(result.draft);
  } catch (error) {
    elapsedMs.value = Date.now() - startedAt.value;
    parseError.value = isApiError(error) ? { code: error.code, message: error.message } : { code: "ERROR", message: "Не получилось разобрать фразу" };
  } finally {
    if (ticker) clearInterval(ticker);
    ticker = null;
    parsing.value = false;
  }
}

async function save() {
  if (!draft.value || !canSave.value || saving.value) return;
  saving.value = true;
  try {
    const body = {
      phrase: parsedPhrase.value,
      vatCode: vatCode.value,
      draft: {
        ...draft.value,
        title: title.value.trim(),
        description: description.value,
        price_rub: Number(priceRub.value),
        duration_weeks: Number(durationWeeks.value),
        modules: parts.value.map((row, index) => ({
          position: index + 1,
          title: row.title.trim(),
          price_rub: Number(row.priceRub),
          units: Number(row.units) || 1,
        })),
        refund_method: refundMethodValue.value,
        access: { kind: needsGroup.value === "yes" ? "chat" : "none" },
        receipt: {
          payment_subject: "service",
          payment_mode: "full_payment",
          ...draft.value.receipt,
          item_name: receiptItemName.value.trim().slice(0, 128),
        },
      },
    };
    const course = await api.post<Course>(`/api/sellers/${sellerId.value}/courses`, body);
    toast.add({ title: "Курс сохранён", description: course.title, color: "green", icon: "i-heroicons-check-circle" });
    const list = await loadCourses(sellerId.value, { silent: true }).catch(() => null);
    if (seller.value && list) upsert({ ...seller.value, courseCount: list.length });
    await navigateTo(`/courses/${course.id}/course`);
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6">
    <div>
      <NuxtLink :to="`/sellers/${sellerId}`" class="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
        <UIcon name="i-heroicons-chevron-left-20-solid" class="h-4 w-4" />
        {{ seller?.name ?? "Продавец" }}
      </NuxtLink>
      <h1 class="mt-1 text-2xl font-semibold tracking-tight">Новый курс</h1>
      <p class="mt-1 text-sm text-gray-500">Модель разберёт фразу в черновик: части, цены, правила темпа и возврата. Вы проверяете и сохраняете.</p>
    </div>

    <UCard>
      <form class="space-y-4" @submit.prevent="parse">
        <UFormGroup label="Опишите курс одной фразой">
          <UTextarea
            ref="phraseInput"
            v-model="phrase"
            :rows="3"
            autoresize
            maxlength="1500"
            size="lg"
            placeholder="Например: онлайн-курс Python на 8 недель, 4 модуля по 9 000 рублей, платить можно по модулю раз в неделю или две"
            @keydown.ctrl.enter="parse"
            @keydown.meta.enter="parse"
          />
        </UFormGroup>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-gray-500">Примеры:</span>
          <UButton v-for="sample in SAMPLES" :key="sample.label" color="gray" variant="soft" size="xs" :disabled="parsing" @click="useSample(sample.phrase)">
            {{ sample.label }}
          </UButton>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
          <div class="flex items-center gap-2 text-sm text-gray-500">
            <template v-if="parsing || elapsedMs !== null">
              <UIcon name="i-heroicons-clock" class="h-4 w-4" :class="parsing ? 'animate-pulse text-primary-600' : ''" />
              <span class="font-mono tabular" :class="parsing ? 'text-gray-900' : ''">{{ stopwatch }}</span>
              <span v-if="parsing">модель разбирает фразу…</span>
              <span v-else-if="draft">черновик готов</span>
            </template>
          </div>
          <UButton type="submit" size="lg" icon="i-heroicons-sparkles" :loading="parsing" :disabled="phrase.trim().length < 10">
            Разобрать
          </UButton>
        </div>
      </form>
    </UCard>

    <div v-if="parseError && errorView" class="rounded-xl border border-red-200 bg-red-50 p-5" role="alert">
      <div class="flex items-start gap-3">
        <UIcon name="i-heroicons-no-symbol" class="mt-0.5 h-7 w-7 shrink-0 text-red-600" />
        <div class="min-w-0">
          <p class="text-xl font-semibold text-red-800">{{ errorView.title }}</p>
          <p v-if="errorView.detail" class="mt-1 text-sm text-red-800">{{ errorView.detail }}</p>
          <p v-if="parseError.code === 'UNSUPPORTED_TERM'" class="mt-2 text-sm text-red-700">
            Flexcourse делит цену курса на части и только двигает даты. Сумма частей всегда равна цене курса.
          </p>
          <UButton v-if="parseError.code === 'NO_LLM_KEY'" :to="`/sellers/${sellerId}`" color="red" variant="soft" size="sm" class="mt-3">
            Перейти к ключам продавца
          </UButton>
        </div>
      </div>
    </div>

    <UCard v-if="draft">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">Черновик курса</h2>
          <UBadge color="amber" variant="subtle">проверьте перед сохранением</UBadge>
        </div>
      </template>

      <div class="space-y-8">
        <section class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-[1fr_11rem_9rem]">
            <UFormGroup label="Название">
              <UInput v-model="title" maxlength="160" />
            </UFormGroup>
            <UFormGroup label="Цена курса, ₽">
              <UInput v-model.number="priceRub" type="number" min="1" step="1" :ui="{ base: 'tabular' }" />
            </UFormGroup>
            <UFormGroup label="Недель">
              <UInput v-model.number="durationWeeks" type="number" min="1" max="104" step="1" />
            </UFormGroup>
          </div>
          <UFormGroup label="Описание">
            <UTextarea v-model="description" :rows="2" autoresize maxlength="2000" />
          </UFormGroup>
        </section>

        <section>
          <h3 class="mb-3 text-sm font-semibold text-gray-900">Части курса</h3>
          <CoursePartsEditor v-model="parts" :total-rub="priceRub" />
        </section>

        <section>
          <h3 class="mb-3 text-sm font-semibold text-gray-900">Правила темпа</h3>
          <CoursePaceSummary :pace="draft.pace" />
          <p class="mt-2 text-xs text-gray-500">Числа можно поправить после сохранения во вкладке «Правила».</p>
        </section>

        <section class="grid gap-4 sm:grid-cols-2">
          <UFormGroup label="Как считать возврат">
            <USelect v-model="refundMethodValue" :options="REFUND_METHODS" />
          </UFormGroup>
          <UFormGroup label="Позиция в чеке" :help="`${receiptItemName.length} из 128 символов`">
            <UInput v-model="receiptItemName" maxlength="128" />
          </UFormGroup>
        </section>

        <section class="rounded-lg bg-gray-50 p-4">
          <h3 class="text-sm font-semibold text-gray-900">Решает владелец</h3>
          <p class="mt-0.5 text-sm text-gray-500">Эти вопросы модель не решает за вас.</p>
          <div class="mt-4 grid gap-5 sm:grid-cols-2">
            <UFormGroup label="Ставка НДС">
              <USelect v-model.number="vatCode" :options="VAT_OPTIONS" />
            </UFormGroup>
            <UFormGroup label="Нужна ли группа в Telegram" help="Группу и права бота настроите во вкладке «Группа»">
              <div class="flex gap-2 pt-1">
                <UButton :color="needsGroup === 'yes' ? 'primary' : 'gray'" :variant="needsGroup === 'yes' ? 'solid' : 'soft'" size="sm" @click="needsGroup = 'yes'">
                  Да
                </UButton>
                <UButton :color="needsGroup === 'no' ? 'primary' : 'gray'" :variant="needsGroup === 'no' ? 'solid' : 'soft'" size="sm" @click="needsGroup = 'no'">
                  Нет
                </UButton>
              </div>
            </UFormGroup>
          </div>
          <ul v-if="otherQuestions.length" class="mt-4 space-y-1 text-sm text-gray-700">
            <li v-for="question in otherQuestions" :key="question" class="flex items-start gap-2">
              <UIcon name="i-heroicons-question-mark-circle" class="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
              <span>{{ question }}</span>
            </li>
          </ul>
        </section>
      </div>

      <template #footer>
        <div class="flex flex-wrap items-center justify-end gap-3">
          <span v-if="!partsOk" class="text-sm text-red-600">Сумма частей должна совпасть с ценой курса</span>
          <UButton size="lg" icon="i-heroicons-check" :loading="saving" :disabled="!canSave" @click="save">
            Проверил, сохранить
          </UButton>
        </div>
      </template>
    </UCard>
  </div>
</template>
