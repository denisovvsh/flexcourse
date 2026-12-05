import type { Account, ApiErrorBody } from "~/types/api";

export function useSession() {
  const account = useState<Account | null>("session-account", () => null);
  const checked = useState<boolean>("session-checked", () => false);
  const unreachable = useState<boolean>("session-unreachable", () => false);

  function set(value: Account) {
    account.value = value;
    checked.value = true;
    unreachable.value = false;
    setDisplayTimezone(value.timezone);
  }

  function clear() {
    account.value = null;
    checked.value = true;
    useState("sellers-loaded").value = false;
  }

  async function load(): Promise<Account | null> {
    try {
      set(await $fetch<Account>("/api/me", { credentials: "include", headers: { "X-Requested-With": "flexcourse" } }));
    } catch (raw) {
      const failure = raw as { response?: { status?: number }; data?: ApiErrorBody };
      const status = failure.response?.status ?? 0;
      unreachable.value = status === 0 || status >= 502;
      account.value = null;
      checked.value = true;
    }
    return account.value;
  }

  async function logout() {
    await useApi()
      .post("/api/auth/logout", {}, { silent: true })
      .catch(() => undefined);
    clear();
    await navigateTo("/login");
  }

  return { account, checked, unreachable, set, clear, load, logout };
}

/** Путь без слеша на конце: статика отдаёт страницы и как /login, и как /login/. */
export function bare(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

export function safeNext(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/login") || value === "/") return "/cabinet";
  return value;
}
