<script setup lang="ts">
import type { CourseCover } from "~/types/api";

const props = defineProps<{ courseId: string; cover: CourseCover | null }>();
const emit = defineEmits<{ changed: [] }>();

// Те же пределы проверяет сервер (domain/cover.ts): 16:9, до 1280×720, не меньше 640×360, до 1 МБ.
const COVER = { width: 1280, height: 720, minWidth: 640, minHeight: 360, maxBytes: 1000 * 1024, maxFileBytes: 15 * 1024 * 1024 };
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const STAGE_MAX_HEIGHT = 420;

const api = useApi();
const toast = useToast();
const fileInput = ref<HTMLInputElement | null>(null);
const host = ref<HTMLDivElement | null>(null);
const hostWidth = ref(0);
const open = ref(false);
const source = shallowRef<HTMLImageElement | null>(null);
const sourceUrl = ref<string | null>(null);
const frame = reactive({ width: 0, height: 0 });
const zoom = ref(1);
const minZoom = ref(1);
const pos = reactive({ x: 0, y: 0 });
const saving = ref(false);
const removing = ref(false);

const cropWidth = computed(() => frame.width / zoom.value);
const cropHeight = computed(() => frame.height / zoom.value);
const scale = computed(() => (source.value && hostWidth.value ? Math.min(hostWidth.value / source.value.naturalWidth, STAGE_MAX_HEIGHT / source.value.naturalHeight) : 0));
const stageStyle = computed(() => (source.value ? { width: `${source.value.naturalWidth * scale.value}px`, height: `${source.value.naturalHeight * scale.value}px` } : {}));
const frameStyle = computed(() => ({
  left: `${pos.x * scale.value}px`,
  top: `${pos.y * scale.value}px`,
  width: `${cropWidth.value * scale.value}px`,
  height: `${cropHeight.value * scale.value}px`,
  boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.55)",
}));
const smaller = computed(() => frame.width < COVER.width || frame.height < COVER.height);

function fail(title: string) {
  toast.add({ title, color: "red", icon: "i-heroicons-exclamation-triangle", timeout: 7000 });
}

function releaseSource() {
  if (sourceUrl.value) URL.revokeObjectURL(sourceUrl.value);
  sourceUrl.value = null;
  source.value = null;
}

function clamp() {
  if (!source.value) return;
  pos.x = Math.min(Math.max(0, pos.x), source.value.naturalWidth - cropWidth.value);
  pos.y = Math.min(Math.max(0, pos.y), source.value.naturalHeight - cropHeight.value);
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (!TYPES.includes(file.type)) return fail("Нужна картинка JPG, PNG или WebP");
  if (file.size > COVER.maxFileBytes) return fail("Файл больше 15 МБ");
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
  } catch {
    URL.revokeObjectURL(url);
    return fail("Не удалось прочитать картинку");
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width < COVER.minWidth || height < COVER.minHeight) {
    URL.revokeObjectURL(url);
    return fail(`Картинка ${width}×${height}: нужна не меньше ${COVER.minWidth}×${COVER.minHeight}, лучше всего ${COVER.width}×${COVER.height}`);
  }
  releaseSource();
  sourceUrl.value = url;
  source.value = image;
  frame.width = Math.min(COVER.width, width);
  frame.height = Math.min(COVER.height, height);
  minZoom.value = Math.max(frame.width / width, frame.height / height);
  zoom.value = minZoom.value;
  pos.x = (width - cropWidth.value) / 2;
  pos.y = (height - cropHeight.value) / 2;
  open.value = true;
}

/** Масштаб меняется вокруг центра рамки. */
function setZoom(value: number | string) {
  const centerX = pos.x + cropWidth.value / 2;
  const centerY = pos.y + cropHeight.value / 2;
  zoom.value = Number(value);
  pos.x = centerX - cropWidth.value / 2;
  pos.y = centerY - cropHeight.value / 2;
  clamp();
}

let observer: ResizeObserver | null = null;
watch(host, (element) => {
  observer?.disconnect();
  if (!element) return;
  observer = new ResizeObserver(([entry]) => {
    hostWidth.value = entry?.contentRect.width ?? 0;
  });
  observer.observe(element);
});
watch(open, (value) => {
  if (!value && !saving.value) releaseSource();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  releaseSource();
});

let drag: { startX: number; startY: number; x: number; y: number } | null = null;

function onPointerDown(event: PointerEvent) {
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag = { startX: event.clientX, startY: event.clientY, x: pos.x, y: pos.y };
}

function onPointerMove(event: PointerEvent) {
  if (!drag || !scale.value) return;
  pos.x = drag.x + (event.clientX - drag.startX) / scale.value;
  pos.y = drag.y + (event.clientY - drag.startY) / scale.value;
  clamp();
}

function onPointerUp() {
  drag = null;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function onKey(event: KeyboardEvent) {
  const direction = ARROWS[event.key];
  if (!direction || !scale.value) return;
  event.preventDefault();
  const step = (event.shiftKey ? 50 : 10) / scale.value;
  pos.x += direction[0] * step;
  pos.y += direction[1] * step;
  clamp();
}

async function render(): Promise<Blob | null> {
  if (!source.value) return null;
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source.value, pos.x, pos.y, cropWidth.value, cropHeight.value, 0, 0, frame.width, frame.height);
  for (const quality of [0.9, 0.82, 0.74, 0.66]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= COVER.maxBytes) return blob;
  }
  return null;
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    const blob = await render();
    if (!blob) return fail("Не получилось сжать обложку до 1 МБ, выберите другую картинку");
    await api.upload(`/api/courses/${props.courseId}/cover`, blob);
    toast.add({ title: "Обложка сохранена", color: "green", icon: "i-heroicons-check-circle" });
    open.value = false;
    releaseSource();
    emit("changed");
  } catch {
    return;
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (removing.value) return;
  removing.value = true;
  try {
    await api.del(`/api/courses/${props.courseId}/cover`);
    emit("changed");
  } catch {
    return;
  } finally {
    removing.value = false;
  }
}
</script>

<template>
  <div class="space-y-2">
    <p class="text-sm font-medium text-gray-700">Обложка</p>
    <div class="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-gray-100">
      <img v-if="cover" :src="cover.url" alt="Обложка курса" class="h-full w-full object-cover">
      <span v-else class="px-4 text-center text-xs text-gray-400">Без обложки</span>
    </div>
    <p class="text-xs text-gray-500">
      JPG, PNG или WebP не меньше {{ COVER.minWidth }}×{{ COVER.minHeight }}. Лучше всего {{ COVER.width }}×{{ COVER.height }} (16:9): так обложка хорошо смотрится в Telegram, бот присылает её перед описанием курса.
      <template v-if="cover">Сейчас {{ cover.width }}×{{ cover.height }}.</template>
    </p>
    <div class="flex flex-wrap gap-2">
      <UButton size="sm" color="gray" icon="i-heroicons-photo" @click="fileInput?.click()">{{ cover ? "Заменить" : "Загрузить обложку" }}</UButton>
      <UButton v-if="cover" size="sm" color="red" variant="ghost" icon="i-heroicons-trash" :loading="removing" @click="remove">Удалить</UButton>
    </div>
    <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" class="hidden" @change="onFile">

    <UModal v-model="open" :ui="{ width: 'sm:max-w-3xl' }">
      <UCard>
        <template #header>
          <h3 class="text-base font-semibold">Область обложки</h3>
          <p class="mt-1 text-sm text-gray-500">
            Перетащите рамку на нужную часть картинки<template v-if="minZoom < 1">, ползунком меняйте масштаб</template>. В Telegram уйдёт то, что внутри рамки: {{ frame.width }}×{{ frame.height }}.
          </p>
        </template>

        <div ref="host" class="flex justify-center">
          <div v-if="sourceUrl" class="relative touch-none select-none overflow-hidden rounded-md" :style="stageStyle">
            <img :src="sourceUrl" alt="" draggable="false" class="pointer-events-none block h-full w-full">
            <div
              role="button"
              tabindex="0"
              aria-label="Рамка обложки: перетащите мышью или двигайте стрелками"
              class="absolute cursor-move rounded-sm border-2 border-white outline-none focus-visible:border-primary-400"
              :style="frameStyle"
              @keydown="onKey"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
            />
          </div>
        </div>
        <div v-if="minZoom < 1" class="mt-4 flex items-center gap-3">
          <span class="text-xs text-gray-500">Масштаб</span>
          <URange :model-value="zoom" :min="minZoom" :max="1" :step="0.005" class="flex-1" @update:model-value="setZoom" />
        </div>
        <p v-if="smaller" class="mt-3 text-xs text-gray-500">
          Картинка меньше {{ COVER.width }}×{{ COVER.height }}, поэтому берём её размер: {{ frame.width }}×{{ frame.height }}.
        </p>

        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton color="gray" variant="ghost" @click="open = false">Отмена</UButton>
            <UButton :loading="saving" icon="i-heroicons-check" @click="save">Сохранить обложку</UButton>
          </div>
        </template>
      </UCard>
    </UModal>
  </div>
</template>
