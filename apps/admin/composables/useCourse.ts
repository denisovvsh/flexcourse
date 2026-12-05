import type { InjectionKey } from "vue";
import type { CourseDetails } from "~/types/api";

export interface CourseContext {
  courseId: ComputedRef<string>;
  course: Ref<CourseDetails | null>;
  pendingApprovals: Ref<number>;
  refresh: () => Promise<void>;
  refreshApprovals: () => void;
}

const COURSE_KEY: InjectionKey<CourseContext> = Symbol("course");

export function provideCourse(context: CourseContext) {
  provide(COURSE_KEY, context);
}

export function useCourse(): CourseContext {
  const context = inject(COURSE_KEY);
  if (!context) throw new Error("useCourse вызван вне страницы курса");
  return context;
}
