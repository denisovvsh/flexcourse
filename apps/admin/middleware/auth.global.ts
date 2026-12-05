export default defineNuxtRouteMiddleware(async (to) => {
  if (to.path.startsWith("/join/")) return;

  const session = useSession();
  if (!session.checked.value) await session.load();

  if (to.path === "/login") {
    if (session.account.value) return navigateTo(safeNext(to.query.next));
    return;
  }

  if (!session.account.value) {
    return navigateTo({ path: "/login", query: to.fullPath === "/" ? {} : { next: to.fullPath } });
  }
});
