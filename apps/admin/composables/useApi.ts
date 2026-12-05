import type { ApiErrorBody } from "~/types/api";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Query = Record<string, string | number | boolean | undefined | null>;

export interface ApiRequestOptions {
  query?: Query;
  silent?: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface FetchFailure {
  response?: { status?: number };
  statusCode?: number;
  data?: ApiErrorBody;
}

const NETWORK_MESSAGE = "Сервер не отвечает. Проверьте, что API запущен.";

function toApiError(raw: unknown): ApiError {
  const failure = (raw ?? {}) as FetchFailure;
  const status = failure.response?.status ?? failure.statusCode ?? 0;
  const body = failure.data?.error;
  if (body?.message) return new ApiError(status, body.code ?? "ERROR", body.message);
  if (!status || status >= 502) return new ApiError(status, "NETWORK", NETWORK_MESSAGE);
  return new ApiError(status, "HTTP", `Ошибка ${status}`);
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function useApi() {
  const toast = useToast();
  const router = useRouter();

  async function request<T>(method: Method, path: string, body?: unknown, options: ApiRequestOptions = {}): Promise<T> {
    try {
      return await $fetch<T>(path, {
        method,
        body: body === undefined ? undefined : (body as Record<string, unknown>),
        query: options.query,
        credentials: "include",
        headers: { "X-Requested-With": "flexcourse" },
      });
    } catch (raw) {
      const error = toApiError(raw);
      if (error.status === 401 && path !== "/api/auth/login") {
        useSession().clear();
        const current = router.currentRoute.value;
        if (bare(current.path) !== "/login") await navigateTo({ path: "/login", query: { next: current.fullPath } });
        throw error;
      }
      if (!options.silent) toast.add({ title: error.message, color: "red", icon: "i-heroicons-exclamation-triangle", timeout: 6000 });
      throw error;
    }
  }

  return {
    get: <T>(path: string, options?: ApiRequestOptions) => request<T>("GET", path, undefined, options),
    post: <T>(path: string, body: unknown = {}, options?: ApiRequestOptions) => request<T>("POST", path, body, options),
    put: <T>(path: string, body: unknown, options?: ApiRequestOptions) => request<T>("PUT", path, body, options),
    patch: <T>(path: string, body: unknown, options?: ApiRequestOptions) => request<T>("PATCH", path, body, options),
    del: <T>(path: string, options?: ApiRequestOptions) => request<T>("DELETE", path, undefined, options),
    /** Файл телом запроса как есть, Content-Type берётся из blob.type. */
    upload: <T>(path: string, blob: Blob, options?: ApiRequestOptions) => request<T>("PUT", path, blob, options),
  };
}
