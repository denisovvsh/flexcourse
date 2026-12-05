export default defineNuxtRouteMiddleware(async (to) => {
  if (to.path === "/" || to.path.startsWith("/join/")) return;

  const session = useSession();
  if (!session.checked.value) await session.load();

  if (to.path === "/login") {
    if (session.account.value && !to.hash.startsWith("#token=")) return navigateTo(safeNext(to.query.next));
    return;
  }

  if (!session.account.value) {
    return navigateTo({ path: "/login", query: to.fullPath === "/cabinet" ? {} : { next: to.fullPath } });
  }
});
